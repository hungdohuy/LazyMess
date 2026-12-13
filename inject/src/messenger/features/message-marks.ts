/* ---------------------------- Message marks ----------------------------- */
// Per-message marks for layout themes (lib/message-marks.ts), under the
// theme-marks gate: html[data-chatpane-theme-hooks]. One MutationObserver on
// the open chat's log, batched per frame; nothing while the gate is off.
//
// On each message row: data-chatpane-sender ("me" or "them"),
// data-chatpane-sender-name, data-chatpane-sender-repeat, data-chatpane-time
// ("14:32"; and --chatpane-time, a CSS string on the user's clock that
// inherits into the row's parts),
// data-chatpane-reactions (with data-chatpane-bubble-box and
// data-chatpane-reactions-box on the parts that hold the bubble and the
// pills), on a run's first message data-chatpane-run-start
// with --chatpane-sender-picture and --chatpane-sender-name, and on its last
// data-chatpane-run-end. data-chatpane-line and --chatpane-line (a number,
// for counter-reset) with the message's place among those on the page,
// from 1. data-chatpane-date on a date between messages. On
// <html>: --chatpane-me-name, --chatpane-me-picture, --chatpane-me-handle,
// --chatpane-me-handle-length, and data-chatpane-chat-kind ("direct" or
// "group") while a chat is open and Messenger's database knows its kind.
//
// Hide Names & Avatars still hides: while it is on, the names and pictures
// are left out, so a theme can't show what it blurs.
import { t, timeOfDay } from "../../i18n";
import { defaultExport, type Load, pageRequire } from "../lib/facebook-loader";
import {
  type ChatKind,
  chatKind,
  chatReceipts,
  handleFor,
  MESSAGE_ROW,
  type MessageRow,
  messageMarks,
  OWN_COLUMN,
  type Participant,
  REACTION_PILL,
  type Receipt,
  type Receipts,
  type RowMarks,
  reactionBoxes,
  receiptsOff,
  SENDER_PICTURE,
  type Sent,
  sendState,
  type ThreadTypes,
} from "../lib/message-marks";
import { readMessengerDatabase } from "../lib/messenger-db";
import { nicknameMode, showNicknames } from "../lib/nicknames";
import { readConversationNotificationNames } from "../lib/notification-names";
import { messengerMillis, pageId } from "../lib/page-notifications";
import { accountId, threadIdFromHref } from "../lib/threads";

const HOOKS_ATTR = "data-chatpane-theme-hooks";
const HIDE_NAMES = "data-chatpane-hide-names";
const HIDE_AVATARS = "data-chatpane-hide-avatars";
const BUBBLE_BOX = "data-chatpane-bubble-box";
const REACTIONS_BOX = "data-chatpane-reactions-box";
const KIND_ATTR = "data-chatpane-chat-kind";
const ME_VARS = [
  "--chatpane-me-name",
  "--chatpane-me-picture",
  "--chatpane-me-handle",
  "--chatpane-me-handle-length",
] as const;
// Messenger's database holds about this many of a chat's newest messages.
const NEWEST = 1000;
const READ_EVERY_MS = 3_000;
/** After a chat opens, its log is looked for again this soon. */
const SOON_MS = [80, 200, 400, 700];
/** How often a message the database doesn't hold is asked for. */
const READ_TRIES = 3;
/** Receipts that arrive together are read once. */
const RECEIPTS_WAIT_MS = 250;
/** How often receipts are read again when Messenger offers no change notices. */
const RECEIPTS_POLL_MS = 10_000;

/** Messenger's change notice for a table row: its key and the change. */
type Notice = (key: unknown, change?: { value?: unknown; prevValue?: unknown }) => void;
const cssString = (text: string) => JSON.stringify(text);
const receiptLabel = (receipt: Receipt) =>
  receipt === "read"
    ? t("page.receipt.read")
    : receipt === "delivered"
      ? t("page.receipt.delivered")
      : t("page.receipt.sent");
const cssUrl = (url: string) => `url(${JSON.stringify(url)})`;
/** MAWVault's at-rest marker: such text is sealed, not a name. */
const VAULTED = /\d{10}##\d{10}/;

function readRow(element: Element): MessageRow {
  const picture = element.querySelector<HTMLImageElement>(SENDER_PICTURE);
  return {
    id: element.getAttribute("data-message-id"),
    date: Boolean(element.querySelector('[data-scope="date_break"]')),
    heading: Boolean(element.querySelector("h4")),
    own: [...element.children].some((part) => part.querySelector(OWN_COLUMN)),
    picture: picture?.src ? { src: picture.src, name: picture.alt.trim() } : null,
    reactions: Boolean(element.querySelector(REACTION_PILL)),
  };
}

function put(element: Element, name: string, value: string | null) {
  if (value === null) element.removeAttribute(name);
  else if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function putVar(element: HTMLElement, name: string, value: string | null) {
  if (value === null) element.style.removeProperty(name);
  else if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
}

export function initMessageMarks() {
  const root = document.documentElement;
  const hooked = () => root.hasAttribute(HOOKS_ATTR);
  let log: Element | null = null;
  let frame = 0;

  // What Messenger's database says about the open chat. A message it doesn't
  // hold yet is asked for again, a few times (an old one never comes).
  let thread: string | null = null;
  const sent = new Map<string, Sent>();
  const tries = new Map<string, number>();
  // Messages a read that worked didn't hold: older than the database keeps.
  const missing = new Set<string>();
  let readAt = 0;
  let reading = false;
  const names = new Map<string, string>();
  const namesAsked = new Set<string>();
  // The open chat's nicknames by person, read once per chat, shown where
  // Settings' Nicknames choice shows them (as the chat list does).
  let nicknames = new Map<string, string>();
  let nicknamesThread: string | null = null;
  let nicknamesGroup: boolean | undefined;
  const showingNicknames = () =>
    nicknames.size > 0 && showNicknames(nicknameMode(window.__CHATPANE_SETTINGS__), nicknamesGroup);
  /** Contact names, with nicknames over them where they show. */
  const shownNames = (): ReadonlyMap<string, string> => {
    if (!showingNicknames()) return names;
    const shown = new Map(names);
    for (const [id, nickname] of nicknames) shown.set(id, nickname);
    return shown;
  };
  const readNicknames = async (id: string, load: Load) => {
    const read = await readConversationNotificationNames(id, load, 2000);
    if (thread !== id) return;
    const found = new Map<string, string>();
    if (read) {
      nicknamesGroup = read.isGroup;
      for (const person of read.participants) {
        const nickname = person.nickname.trim();
        if (person.id && nickname && !VAULTED.test(nickname)) found.set(person.id, nickname);
      }
    }
    nicknames = found;
    schedule();
  };
  let me: {
    id: string | null;
    name: string | null;
    username: string | null;
    picture: string | null;
  } = { id: null, name: null, username: null, picture: null };
  // Your name, username and picture, once Messenger's database answers.
  let profileRead = false;
  let readingMe = false;
  // The open chat's kind and receipts, once its thread is read; asked once
  // per chat, then again whenever Messenger writes a receipt for it.
  let kind: ChatKind | null = null;
  let receipts: Receipts | null = null;
  let kindAsked = false;
  // Messenger's change notices for the open chat, while subscribed.
  let unwatch: (() => void)[] = [];
  let receiptsTimer = 0;
  // Each thread read counts up; only the newest one's answer is used.
  let threadReads = 0;
  // Bumped by Messenger's notice that a message changed: a messages read
  // started before it is stale.
  let messageNotices = 0;
  // A message's send status or unsent flag changed: read the messages again.
  let messagesChanged = false;

  const contactOf = (load: Load, id: string) =>
    readMessengerDatabase(load, ({ db, i64 }) =>
      (db.tables.contacts as { get(key: unknown): Promise<unknown> }).get(i64.of_string(id)),
    ) as Promise<{ name?: unknown; username?: unknown } | null>;

  /** Read the chat's newest messages; each of `asked` it doesn't answer counts a try. */
  const readChat = async (id: string, load: Load, asked: string[]) => {
    reading = true;
    readAt = Date.now();
    const notices = messageNotices;
    try {
      const rows = await readMessengerDatabase(
        load,
        async ({ db, i64, load }) => {
          const q = load("ReQL") as {
            fromTableDescending(table: unknown): {
              getKeyRange(key: unknown): { take(n: number): unknown };
            };
            toArrayAsync(query: unknown): Promise<unknown>;
          };
          const messages = (db.tables as Record<string, unknown>).messages;
          return q.toArrayAsync(
            q.fromTableDescending(messages).getKeyRange(i64.of_string(id)).take(NEWEST),
          );
        },
        3000,
      );
      // Another chat, or a read that started before a message changed: it
      // answers nothing (the notice has the chat read again).
      if (thread !== id || notices !== messageNotices) return;
      // A failed read (not ready, or too slow) answers nothing: the messages
      // are asked about again, at most every 3 s, without using up their tries.
      if (!Array.isArray(rows)) return;
      // Every message the read held, also one it couldn't make sense of.
      const returned = new Set<string>();
      for (const row of rows as {
        messageId?: unknown;
        senderId?: unknown;
        timestampMs?: unknown;
        sendStatusV2?: unknown;
        isAdminMessage?: unknown;
        isUnsent?: unknown;
        replySourceId?: unknown;
        replyToUserId?: unknown;
      }[]) {
        const sender = pageId(row.senderId, load);
        const at = messengerMillis(row.timestampMs, load);
        // Admin lines and unsent messages show no receipt, as in Messenger.
        const state =
          row.isAdminMessage === true || row.isUnsent === true
            ? "none"
            : sendState(messengerMillis(row.sendStatusV2, load));
        if (typeof row.messageId === "string") returned.add(row.messageId);
        const replyTo =
          typeof row.replySourceId === "string" && row.replySourceId
            ? pageId(row.replyToUserId, load)
            : null;
        if (typeof row.messageId === "string" && sender && at)
          sent.set(row.messageId, { sender, at, state, ...(replyTo ? { replyTo } : {}) });
      }
      // One the database doesn't hold is asked about a few times; one still
      // sending, until it has sent (mark keeps asking, at most every 3 s).
      for (const message of asked) {
        if (!returned.has(message)) missing.add(message);
        if (!sent.has(message)) tries.set(message, (tries.get(message) ?? 0) + 1);
      }
      // Without Messenger's change notices, receipts follow the messages.
      if (!unwatch.length) refreshReceipts(id);
    } finally {
      reading = false;
      schedule();
    }
  };

  /** The names of senders shown in the chat, one lookup each; claimed in `mark`. */
  const readNames = async (senders: string[], load: Load) => {
    let found = false;
    for (const id of senders) {
      const contact = await contactOf(load, id);
      // The database wasn't ready: ask again a while later.
      if (contact === null)
        setTimeout(() => {
          namesAsked.delete(id);
          schedule();
        }, READ_EVERY_MS);
      const name = contact?.name;
      if (typeof name === "string" && name.trim() && !VAULTED.test(name)) {
        names.set(id, name.trim());
        found = true;
      }
    }
    if (found) schedule();
  };

  const readMe = async (load: Load) => {
    const id = accountId(document.cookie);
    if (!id || readingMe) return;
    readingMe = true;
    try {
      // Null while the database isn't ready (or can't be read): the page's
      // own name still shows, and the next watch asks again for the rest.
      const contact = await contactOf(load, id);
      let name: string | null = null;
      try {
        const current = (load("CurrentUser") as { getName?(): unknown }).getName?.();
        if (typeof current === "string" && current.trim()) name = current.trim();
      } catch {}
      if (!name && typeof contact?.name === "string" && !VAULTED.test(contact.name))
        name = contact.name;
      let picture: string | null = null;
      try {
        const pictureOf = defaultExport(load("getLSMediaContactProfilePictureUrl"));
        const url = contact && typeof pictureOf === "function" ? pictureOf(contact) : null;
        if (typeof url === "string" && url.startsWith("https://")) picture = url;
      } catch {}
      const next = {
        id,
        name,
        username: typeof contact?.username === "string" ? contact.username : null,
        picture,
      };
      profileRead = contact !== null;
      if (JSON.stringify(next) === JSON.stringify(me)) return;
      me = next;
      showMe();
      schedule();
    } finally {
      readingMe = false;
    }
  };

  /**
   * The open chat's thread: its kind, and how far everyone else has got
   * (its participants' watermarks and the read-receipt settings). Asked again
   * a few times while unknown.
   */
  const readThread = async (id: string, load: Load, attempt = 1): Promise<void> => {
    const reads = ++threadReads;
    const read = await readMessengerDatabase(
      load,
      async ({ db, i64, load }) => {
        const key = i64.of_string(id);
        const found = (await db.tables.threads.get(key)) as {
          threadType?: unknown;
          memberCount?: unknown;
          readReceiptsDisabledV2?: unknown;
        } | null;
        if (!found) return null;
        const q = load("ReQL") as {
          fromTableAscending(table: unknown): { getKeyRange(key: unknown): unknown };
          toArrayAsync(query: unknown): Promise<unknown>;
        };
        const tables = db.tables as Record<string, unknown>;
        const members = (await q.toArrayAsync(
          q.fromTableAscending(tables.participants).getKeyRange(key),
        )) as {
          contactId?: unknown;
          readWatermarkTimestampMs?: unknown;
          deliveredWatermarkTimestampMs?: unknown;
        }[];
        const int = (value: unknown) => messengerMillis(value, load);
        // A read-receipt setting, as Messenger decodes it: missing is the
        // default (0), and one that can't be read is unknown.
        const setting = (value: unknown) => {
          if (value == null) return 0;
          try {
            const number = (load("LSIntEnum") as { toNumber?(value: unknown): unknown }).toNumber?.(
              value,
            );
            if (typeof number === "number" && Number.isInteger(number)) return number;
          } catch {}
          return int(value);
        };
        const meKey = me.id ? i64.of_string(me.id) : null;
        // The account's setting: its row in Messenger's privacy settings,
        // else the page's copy (useMWIsReadReceiptsDisabledForUser).
        let account: number | null = null;
        try {
          const settings = meKey
            ? ((await q.toArrayAsync(
                q.fromTableAscending(tables.messaging_privacy_settings).getKeyRange(meKey),
              )) as { readReceiptsDisabled?: unknown }[])
            : [];
          if (settings[0]) account = setting(settings[0].readReceiptsDisabled);
          else {
            const page = (
              load("MessengerWebPrivacySettings") as { read_receipts_disabled?: unknown }
            ).read_receipts_disabled;
            account = typeof page === "number" ? page : null;
          }
        } catch {}
        // Messenger's notices for this chat: a receipt moving its watermarks,
        // a read-receipt setting changing, a message's status changing.
        if (!unwatch.length && thread === id && hooked()) {
          const watch = (table: unknown, bound: unknown, fields: string[], onChange: Notice) => {
            try {
              const off = (
                table as {
                  subscribe?(onChange: Notice, bounds: unknown, fields: string[]): unknown;
                }
              ).subscribe?.(onChange, { gte: [bound], lte: [bound] }, fields);
              if (typeof off === "function") unwatch.push(off as () => void);
            } catch {}
          };
          // A notice makes any read already under way stale.
          const receiptsMoved = () => {
            threadReads++;
            refreshReceipts(id);
          };
          // A setting changed: no "read" on the old one while it's read again.
          const settingChanged = () => {
            withholdRead();
            receiptsMoved();
          };
          watch(
            tables.participants,
            key,
            ["readWatermarkTimestampMs", "deliveredWatermarkTimestampMs"],
            receiptsMoved,
          );
          watch(tables.threads, key, ["readReceiptsDisabledV2"], settingChanged);
          if (meKey)
            watch(
              tables.messaging_privacy_settings,
              meKey,
              ["readReceiptsDisabled"],
              settingChanged,
            );
          // A message sent, failed or unsent in place: it is unknown until
          // read again, so its old receipt goes at once.
          watch(tables.messages, key, ["sendStatusV2", "isUnsent"], (_key, change) => {
            const row = (change?.value ?? change?.prevValue) as { messageId?: unknown } | undefined;
            if (typeof row?.messageId === "string") {
              sent.delete(row.messageId);
              tries.delete(row.messageId);
              missing.delete(row.messageId);
            }
            messageNotices++;
            messagesChanged = true;
            schedule();
          });
        }
        const participants: Participant[] = [];
        for (const member of Array.isArray(members) ? members : []) {
          const contact = pageId(member.contactId, load);
          if (contact)
            participants.push({
              id: contact,
              read: int(member.readWatermarkTimestampMs) ?? 0,
              delivered: int(member.deliveredWatermarkTimestampMs) ?? 0,
            });
        }
        return {
          kind: chatKind(found.threadType, load("LSMessagingThreadTypeUtil") as ThreadTypes),
          receipts: chatReceipts(
            participants,
            me.id,
            int(found.memberCount),
            receiptsOff(setting(found.readReceiptsDisabledV2), account),
          ),
        };
      },
      3000,
    );
    // Another chat, or a newer read answers instead.
    if (thread !== id || reads !== threadReads) return;
    if (read == null) {
      // Not ready, or a chat Messenger hasn't stored yet: asked again a few
      // times, and meanwhile no "read" on what was known before.
      if (attempt < READ_TRIES)
        setTimeout(() => {
          // Only while it is still this chat's newest read.
          if (thread === id && reads === threadReads)
            readThread(id, load, attempt + 1).catch(() => {});
        }, READ_EVERY_MS);
      withholdRead();
      return;
    }
    kind = read.kind;
    showKind();
    if (JSON.stringify(read.receipts) !== JSON.stringify(receipts)) {
      receipts = read.receipts;
      schedule();
    }
  };

  /** Show no message as read until the receipts are read again. */
  const withholdRead = () => {
    if (!receipts || receipts.off) return;
    receipts = { ...receipts, off: true };
    schedule();
  };

  /** Read the receipts again shortly: several often arrive together. */
  const refreshReceipts = (id: string, wait = RECEIPTS_WAIT_MS) => {
    if (receiptsTimer) return;
    receiptsTimer = window.setTimeout(() => {
      receiptsTimer = 0;
      const load = pageRequire();
      if (!load || thread !== id || !hooked()) return;
      readThread(id, load)
        .catch(() => {})
        // Without Messenger's change notices nothing says a receipt moved or a
        // message was unsent, so read the chat again now and then while it's
        // open: its watermarks here, its messages through mark.
        .finally(() => {
          if (unwatch.length || thread !== id || !hooked()) return;
          messagesChanged = true;
          schedule();
          refreshReceipts(id, RECEIPTS_POLL_MS);
        });
    }, wait);
  };

  const unwatchThread = () => {
    for (const off of unwatch) {
      try {
        off();
      } catch {}
    }
    unwatch = [];
    clearTimeout(receiptsTimer);
    receiptsTimer = 0;
    receipts = null;
    messagesChanged = false;
  };

  /** One-to-one or group on <html> while the open chat's kind is known. */
  const showKind = () => put(root, KIND_ATTR, hooked() && log?.isConnected && kind ? kind : null);

  /** Your name, picture and handle on <html>, unless Hide Names & Avatars hides them. */
  const showMe = () => {
    const on = hooked();
    const hideNames = root.hasAttribute(HIDE_NAMES);
    const handle = handleFor(me.username, me.name);
    putVar(root, "--chatpane-me-name", on && !hideNames && me.name ? cssString(me.name) : null);
    putVar(root, "--chatpane-me-handle", on && !hideNames && handle ? cssString(handle) : null);
    putVar(
      root,
      "--chatpane-me-handle-length",
      on && !hideNames && handle ? String(handle.length) : null,
    );
    putVar(
      root,
      "--chatpane-me-picture",
      on && !root.hasAttribute(HIDE_AVATARS) && me.picture ? cssUrl(me.picture) : null,
    );
  };

  // Every row that carries marks, in the page or not: Facebook takes rows and
  // logs out and may put them back, and their marks must go with a theme
  // change, and their names and pictures with Hide Names & Avatars.
  const marked = new Set<HTMLElement>();
  // The boxes each row's reactions were placed with, to take their marks off.
  const boxes = new WeakMap<HTMLElement, Element[]>();

  /** Mark where a row's reaction pills sit, and unmark where they sat. */
  const markBoxes = (element: HTMLElement, reactions: boolean) => {
    const found = reactions ? reactionBoxes(element) : null;
    const next = found ? [found.bubbleBox, found.reactionsBox] : [];
    // Each mark stays only on the box that still has that role.
    for (const box of boxes.get(element) ?? []) {
      if (box !== found?.bubbleBox) box.removeAttribute(BUBBLE_BOX);
      if (box !== found?.reactionsBox) box.removeAttribute(REACTIONS_BOX);
    }
    if (found) {
      put(found.bubbleBox, BUBBLE_BOX, "");
      put(found.reactionsBox, REACTIONS_BOX, "");
      boxes.set(element, next);
    } else boxes.delete(element);
  };

  const apply = (element: HTMLElement, marks: RowMarks | null) => {
    if (marks) marked.add(element);
    else marked.delete(element);
    const hideNames = root.hasAttribute(HIDE_NAMES);
    const hideAvatars = root.hasAttribute(HIDE_AVATARS);
    put(element, "data-chatpane-sender", marks?.sender ?? null);
    put(element, "data-chatpane-sender-name", !hideNames ? (marks?.name ?? null) : null);
    put(element, "data-chatpane-sender-repeat", marks?.repeat ? "" : null);
    put(element, "data-chatpane-time", marks?.time ?? null);
    putVar(element, "--chatpane-time", marks?.at ? cssString(timeOfDay(marks.at)) : null);
    put(element, "data-chatpane-date", marks?.date ? "" : null);
    put(element, "data-chatpane-reactions", marks?.reactions ? "" : null);
    markBoxes(element, marks?.reactions ?? false);
    put(element, "data-chatpane-receipt", marks?.receipt ?? null);
    putVar(
      element,
      "--chatpane-receipt-label",
      marks?.newestOwn && marks.receipt ? cssString(receiptLabel(marks.receipt)) : null,
    );
    put(element, "data-chatpane-run-start", marks?.runStart ? "" : null);
    put(element, "data-chatpane-run-end", marks?.runEnd ? "" : null);
    const line = marks?.line != null ? String(marks.line) : null;
    put(element, "data-chatpane-line", line);
    putVar(element, "--chatpane-line", line);
    putVar(
      element,
      "--chatpane-sender-picture",
      marks?.picture && !hideAvatars ? cssUrl(marks.picture) : null,
    );
    putVar(
      element,
      "--chatpane-sender-name",
      marks?.runStart && marks.name && !hideNames ? cssString(marks.name) : null,
    );
    // Only a group's quotes need saying who wrote them.
    const quoteName = kind === "group" && !hideNames ? (marks?.quoteName ?? null) : null;
    put(element, "data-chatpane-quote-name", quoteName);
    putVar(element, "--chatpane-quote-name", quoteName ? cssString(quoteName) : null);
  };

  /** Take every mark off the rows under `scope`. */
  const clearRows = (scope: ParentNode) => {
    for (const element of scope.querySelectorAll<HTMLElement>(MESSAGE_ROW)) apply(element, null);
  };

  const mark = () => {
    frame = 0;
    if (!hooked()) return;
    // Rows that left the page lose their marks, and aren't kept.
    for (const element of marked) if (!element.isConnected) apply(element, null);
    if (!log?.isConnected) return;
    const load = pageRequire();
    const id = threadIdFromHref(location.pathname);
    if (id !== thread) {
      thread = id;
      sent.clear();
      tries.clear();
      missing.clear();
      readAt = 0;
      kind = null;
      kindAsked = false;
      nicknames = new Map();
      nicknamesThread = null;
      nicknamesGroup = undefined;
      unwatchThread();
    }
    showKind();
    me.id ??= accountId(document.cookie);
    const elements = [...log.querySelectorAll<HTMLElement>(MESSAGE_ROW)];
    const rows = elements.map(readRow);
    const marks = messageMarks(rows, {
      me: me.id,
      meName: (showingNicknames() && me.id ? nicknames.get(me.id) : undefined) ?? me.name,
      sent,
      names: shownNames(),
      receipts,
      missing,
    });
    elements.forEach((element, at) => apply(element, marks[at] ?? null));
    if (!id || !load) return;
    if (nicknamesThread !== id) {
      nicknamesThread = id;
      readNicknames(id, load).catch(() => {});
    }
    if (!kindAsked) {
      kindAsked = true;
      readThread(id, load).catch(() => {});
    }
    // Messages the database hasn't told about yet: ask again, at most every 3 s.
    const unknown = rows.filter(
      (row) =>
        row.id &&
        (sent.get(row.id)?.state === "sending" ||
          (!sent.has(row.id) && (tries.get(row.id) ?? 0) < READ_TRIES)),
    );
    // At once when Messenger said a message changed.
    if ((unknown.length || messagesChanged) && !reading) {
      const wait = messagesChanged ? 0 : READ_EVERY_MS - (Date.now() - readAt);
      messagesChanged = false;
      if (wait > 0) setTimeout(schedule, wait);
      else
        readChat(
          id,
          load,
          unknown.map((row) => row.id!),
        ).catch(() => {});
    }
    const senders = new Set<string>();
    for (const row of rows) {
      const sender = row.id ? sent.get(row.id)?.sender : undefined;
      if (sender && sender !== me.id && !namesAsked.has(sender)) senders.add(sender);
      // A reply's quoted sender is named too.
      const quoted = row.id ? sent.get(row.id)?.replyTo : undefined;
      if (quoted && quoted !== me.id && !namesAsked.has(quoted)) senders.add(quoted);
    }
    for (const sender of senders) namesAsked.add(sender);
    if (senders.size) readNames([...senders], load).catch(() => {});
  };

  const schedule = () => {
    if (!frame && hooked()) frame = requestAnimationFrame(mark);
  };
  // New rows, and rows Facebook reuses for another message or sender.
  const observer = new MutationObserver(schedule);

  const clear = () => {
    observer.disconnect();
    log = null;
    for (const element of marked) apply(element, null);
    for (const name of ME_VARS) root.style.removeProperty(name);
    root.removeAttribute(KIND_ATTR);
    unwatchThread();
    // Read the chat afresh when a theme turns the marks on again.
    thread = null;
  };

  // The open chat's log, which Facebook builds anew per chat; the old one's
  // marks go with it.
  const watch = () => {
    if (!hooked()) return;
    const load = pageRequire();
    if (load && !profileRead) readMe(load).catch(() => {});
    const next = document.hidden ? log : document.querySelector('[role="main"] [role="log"]');
    if (next === log) return;
    observer.disconnect();
    // Also when Facebook already took it out: it may put it back.
    if (log) clearRows(log);
    log = next;
    if (!log) showKind();
    if (log) {
      observer.observe(log, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-message-id", "src", "alt"],
      });
      schedule();
    }
  };
  setInterval(watch, 1000);
  // Settings' Nicknames choice changed: the names follow.
  window.addEventListener("chatpane:settings", () => schedule());
  // A chat just opened (a click, or Facebook changing the address) is
  // looked for at once and a few times shortly after, so its marks don't
  // wait for the next second's look.
  const soon = () => {
    if (!hooked()) return;
    requestAnimationFrame(watch);
    for (const wait of SOON_MS) setTimeout(watch, wait);
  };
  for (const method of ["pushState", "replaceState"] as const) {
    const original = history[method];
    history[method] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const result = original.apply(this, args);
      soon();
      return result;
    };
  }
  window.addEventListener("popstate", soon);
  document.addEventListener("click", soon, { capture: true, passive: true });

  new MutationObserver(() => {
    if (!hooked()) return clear();
    // Hide Names & Avatars changed too: names and pictures follow at once,
    // on every marked row, in the page or not.
    showMe();
    for (const element of marked) {
      if (root.hasAttribute(HIDE_NAMES)) {
        element.removeAttribute("data-chatpane-sender-name");
        element.style.removeProperty("--chatpane-sender-name");
        element.removeAttribute("data-chatpane-quote-name");
        element.style.removeProperty("--chatpane-quote-name");
      }
      if (root.hasAttribute(HIDE_AVATARS))
        element.style.removeProperty("--chatpane-sender-picture");
    }
    watch();
    schedule();
  }).observe(root, { attributes: true, attributeFilter: [HOOKS_ATTR, HIDE_NAMES, HIDE_AVATARS] });
}
