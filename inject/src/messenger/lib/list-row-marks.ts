/* --------------------------- Chat-list row marks --------------------------- */
// What layout themes show on each chat-list row that Messenger draws its own
// way: how many messages are unread (WhatsApp's green count, where Messenger
// draws a dot) and when the chat was last active (Messages' "9:41",
// "Yesterday", where Messenger says "1h"), and whether the chat is a group
// (a folder in an explorer-style list, where Messenger draws only faces).
// All come from Messenger's database, never from the row's text.

import { exportHistory } from "./conversation-export";
import { type ChatKind, chatKind, type ThreadTypes } from "./message-marks";
import { type Load, readMessengerDatabase } from "./messenger-db";
import { messengerMillis, pageId } from "./page-notifications";

/** Unread messages counted per chat, at most; more show as "99+". */
export const COUNT_LIMIT = 99;

/** A chat as its list row needs it. */
export interface RowState {
  /** Unread: the number of messages, or null when none can be counted. */
  unread: number | null | false;
  /** The chat's last activity, in milliseconds since 1970. */
  activity: number | null;
  /** One-to-one or a group, by Messenger's own thread types; null for neither. */
  kind: ChatKind | null;
}

/** A message as counting needs it. */
export interface CountedMessage {
  sender: string | null;
  at: number;
  admin: boolean;
}

/**
 * Unread messages: others' messages after the chat's read watermark, newest
 * first, stopping at the watermark. Null when none can be told apart (the
 * chat is unread but Messenger holds none of its new messages).
 */
export function countUnread(
  newestFirst: readonly CountedMessage[],
  readUpTo: number,
  me: string | null,
  complete = true,
): number | null {
  let count = 0;
  for (const message of newestFirst) {
    if (message.at <= readUpTo || count > COUNT_LIMIT) return count || null;
    if (!message.admin && message.sender !== me) count++;
  }
  // Every message read is unread: when the read stopped short of the chat's
  // older messages, more may be, so the count is unknown (unless it's past
  // what a row shows anyway).
  return count > COUNT_LIMIT || complete ? count || null : null;
}

/** The row's count as a theme shows it: "3", "99+", or "•" when unread but uncounted. */
export function unreadLabel(unread: RowState["unread"]): string | null {
  if (unread === false) return null;
  if (unread === null) return "•";
  return unread > COUNT_LIMIT ? `${COUNT_LIMIT}+` : String(unread);
}

const formats = new Map<string, Intl.DateTimeFormat | Intl.RelativeTimeFormat>();
const format = <T extends Intl.DateTimeFormat | Intl.RelativeTimeFormat>(
  key: string,
  make: () => T,
): T => {
  let found = formats.get(key) as T | undefined;
  if (!found) {
    found = make();
    formats.set(key, found);
  }
  return found;
};

/**
 * When a chat was last active, as Messages and WhatsApp put it on the row:
 * the time today ("9:41"), "Yesterday", the weekday within the past week,
 * else a short date. `clock` formats times of day on the user's clock.
 */
export function rowTime(
  at: number,
  now: number,
  locale: string,
  clock: (ms: number) => string,
): string {
  const midnight = (value: number) => new Date(value).setHours(0, 0, 0, 0);
  // Rounded: a day across a DST change is 23 or 25 hours long.
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days <= 0) return clock(at);
  if (days === 1) {
    const text = format(
      `rel:${locale}`,
      () => new Intl.RelativeTimeFormat(locale, { numeric: "auto" }),
    ).format(-1, "day");
    return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
  }
  if (days < 7)
    return format(
      `day:${locale}`,
      () => new Intl.DateTimeFormat(locale, { weekday: "long" }),
    ).format(at);
  return format(
    `date:${locale}`,
    () => new Intl.DateTimeFormat(locale, { dateStyle: "short" }),
  ).format(at);
}

/** Milliseconds until the next local midnight, when "today" becomes "Yesterday". */
export function untilMidnight(now: number): number {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return next.getTime() - now;
}

/**
 * Messenger's notices when a chat's read watermark or last activity
 * changes, anywhere in the list (read on another device, a message the row
 * hasn't redrawn for yet). Resolves to the way to stop them, or null when
 * the database can't be watched or `active` says the watch is no longer
 * wanted (it may be checked long after, while the database starts).
 */
export async function watchThreads(
  load: unknown,
  onChange: (id: string) => void,
  active: () => boolean,
): Promise<(() => void) | null> {
  if (typeof load !== "function") return null;
  try {
    const singleton = (load as Load)("LSDatabaseSingleton") as {
      LSDatabaseSingleton: Promise<unknown>;
    };
    const db = (await singleton.LSDatabaseSingleton) as {
      tables?: {
        threads?: {
          subscribe?(
            onChange: (key: unknown, change?: { value?: unknown; prevValue?: unknown }) => void,
            bounds: unknown,
            fields: string[],
          ): unknown;
        };
      };
    };
    if (!active()) return null;
    const off = db?.tables?.threads?.subscribe?.(
      (_key, change) => {
        const row = (change?.value ?? change?.prevValue) as { threadKey?: unknown } | undefined;
        const id = pageId(row?.threadKey, load);
        if (id) onChange(id);
      },
      undefined,
      ["lastReadWatermarkTimestampMs", "lastActivityTimestampMs"],
    );
    return typeof off === "function" ? (off as () => void) : null;
  } catch {
    return null;
  }
}

interface Queries {
  fromTableDescending(table: unknown): {
    getKeyRange(key: unknown): { take(limit: number): unknown };
  };
  fromTableAscending(table: unknown): { getKeyRange(key: unknown): unknown };
  toArrayAsync(query: unknown): Promise<unknown>;
}

/**
 * The given chats' rows: unread (by Messenger's own test, MWPIsThreadUnread)
 * with their count, and last activity. Chats the database doesn't hold are
 * left out; null when it can't be read. Never writes to Messenger.
 */
export function readRowStates(
  ids: readonly string[],
  load: unknown,
  me: string | null,
  timeoutMs = 1500,
): Promise<Map<string, RowState> | null> {
  return readMessengerDatabase(
    load,
    async ({ db, i64, load }) => {
      const { isThreadUnreadForViewer } = load("MWPIsThreadUnread") as {
        isThreadUnreadForViewer?: (thread: unknown) => unknown;
      };
      if (typeof isThreadUnreadForViewer !== "function") {
        throw new Error("Messenger thread APIs changed");
      }
      const q = load("ReQL") as Queries;
      // Without Messenger's thread-type tests the kinds are unknown, and the
      // rest still reads.
      let types: ThreadTypes | null = null;
      try {
        types = (load("LSMessagingThreadTypeUtil") as ThreadTypes | undefined) ?? null;
      } catch {}
      const states = new Map<string, RowState>();
      for (const id of ids) {
        if (!/^\d+$/.test(id)) continue;
        const key = i64.of_string(id);
        const thread = (await db.tables.threads.get(key)) as {
          lastActivityTimestampMs?: unknown;
          lastReadWatermarkTimestampMs?: unknown;
          threadType?: unknown;
        } | null;
        if (!thread || typeof thread !== "object") continue;
        const activity = messengerMillis(thread.lastActivityTimestampMs, load) || null;
        let unread: RowState["unread"] = false;
        if (isThreadUnreadForViewer(thread) === true) {
          const messages = (await q.toArrayAsync(
            q
              .fromTableDescending((db.tables as Record<string, unknown>).messages)
              .getKeyRange(key)
              // Room for your own and admin lines among them.
              .take(2 * (COUNT_LIMIT + 1)),
          )) as { senderId?: unknown; timestampMs?: unknown; isAdminMessage?: unknown }[];
          const read = Array.isArray(messages) ? messages : [];
          // A read that never reaches the read watermark counted every unread
          // message only if the database holds the chat back to its start
          // (one loaded range, nothing before it), as the export checks.
          let whole = false;
          if (read.length < 2 * (COUNT_LIMIT + 1)) {
            try {
              const ranges = await q.toArrayAsync(
                q
                  .fromTableAscending(
                    (db.tables as Record<string, unknown>).messages_ranges_v2__generated,
                  )
                  .getKeyRange(key),
              );
              whole = exportHistory(Array.isArray(ranges) ? ranges : [], false) === "complete";
            } catch {}
          }
          unread = countUnread(
            read.map((message) => ({
              sender: pageId(message.senderId, load),
              at: messengerMillis(message.timestampMs, load) ?? 0,
              admin: message.isAdminMessage === true,
            })),
            messengerMillis(thread.lastReadWatermarkTimestampMs, load) ?? 0,
            me,
            whole,
          );
        }
        states.set(id, { unread, activity, kind: chatKind(thread.threadType, types) });
      }
      return states;
    },
    timeoutMs,
  );
}
