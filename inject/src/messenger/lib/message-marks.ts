/* ---------------------------- Message marks ----------------------------- */
// Marks on each message for layout themes that draw messages without
// bubbles: lines with the sender and the time (Terminal), or runs with the
// sender's picture and name over the first message (Slack). Prior art:
// darkpiv's fork (github.com/darkpiv/fmess) and lyng148's Slack theme
// (github.com/lyng148/fmess/pull/1), both MIT; notice in lib/typing-block.ts.
//
// Nothing here reads Facebook's text, which is translated ("You sent"): who
// sent a message comes from Messenger's database or, for one it no longer
// holds, from your rows' read-receipt column; names from Messenger's contacts
// and the sender pictures.

/** A message row in the open chat's log; a date between messages is one too. */
export const MESSAGE_ROW = '[data-scope="messages_table"]';
/** Your rows' read-receipt column, first in one of a row's parts. */
export const OWN_COLUMN =
  ':scope > [role="presentation"]:first-child > [role="presentation"] > [role="none"]';
/** The sender's picture, beside the last message of their run. */
export const SENDER_PICTURE = '[role="button"] > img[style*="border-radius: 50%"]';
export const REACTION_PILL = '[role="button"] > span > div[role="none"] > div > div > span > img';
/** A message's bubble: the box around its text. */
export const BUBBLE = '[role="none"] > div:not([role]) > [role="presentation"]';

/** What one row shows, read from the page. */
export interface MessageRow {
  /** Its message id; null for a row without one (a date). */
  id: string | null;
  /** A date between messages: it ends a run. */
  date: boolean;
  /** Messenger's heading over the first message of each run (for screen readers). */
  heading: boolean;
  /** Your read-receipt column is in the row. */
  own: boolean;
  /** The sender's picture in the row, with its alt text: their name. */
  picture: { src: string; name: string } | null;
  /** Reaction pills under the message. */
  reactions: boolean;
}

/** Where a message is on its way, by Messenger's send status. */
export type SendState = "sending" | "sent" | "failed" | "none";

/** What Messenger's database says about a message. */
export interface Sent {
  sender: string;
  /** Milliseconds since 1970. */
  at: number;
  /** "none" for a message that shows no receipt (an admin line, an unsent message). */
  state?: SendState;
  /** On a reply: who sent the message it quotes. */
  replyTo?: string;
}

/** How far your message has got, as chat apps tick it: ✓, ✓✓, blue ✓✓. */
export type Receipt = "sent" | "delivered" | "read";

/** The open chat's receipts: how far everyone else has got. */
export interface Receipts {
  /** Up to when everyone else has read the chat (milliseconds); 0 if someone hasn't. */
  read: number;
  /** Up to when everyone else has the messages, read or not. */
  delivered: number;
  /** Read receipts are off for this chat: Messenger then shows no one's. */
  off: boolean;
}

export interface MessageContext {
  /** The account's id. */
  me: string | null;
  meName: string | null;
  /** By message id. */
  sent: ReadonlyMap<string, Sent>;
  /** Contact names by id. */
  names: ReadonlyMap<string, string>;
  /** Null until Messenger's database has answered for the chat. */
  receipts?: Receipts | null;
  /** Message ids a read of the database that worked didn't hold. */
  missing?: { has(id: string): boolean };
}

/** The marks a row gets; null and false ones are left off. */
export interface RowMarks {
  sender: "me" | "them" | null;
  name: string | null;
  repeat: boolean;
  /** "14:32", local, 24-hour. */
  time: string | null;
  /** When it was sent, in milliseconds since 1970, for the user's clock. */
  at: number | null;
  /** On your messages, once the chat's receipts are known. */
  receipt: Receipt | null;
  /** Your newest message in the log, where an app spells its receipt out. */
  newestOwn: boolean;
  date: boolean;
  reactions: boolean;
  runStart: boolean;
  /** The last message of a run: the next one is someone else's, a date, or none. */
  runEnd: boolean;
  /** On the first message of someone else's run: their picture's URL. */
  picture: string | null;
  /** The message's place among those on the page, from 1; null for a date. */
  line: number | null;
  /** On a reply: the name of whoever sent the message it quotes. */
  quoteName: string | null;
}

/** A time of day as "14:32", local and 24-hour. */
export function clock(ms: number): string {
  const at = new Date(ms);
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/**
 * The marks for each row, in the log's order. A run is one sender's
 * messages in a row as Messenger groups them: it starts each with a
 * heading, and a date or a change of sender in its database ends one. A
 * message repeats the one before when they have the same sender, whatever
 * Messenger's grouping (it starts a new run after a pause too).
 */
export function messageMarks(rows: readonly MessageRow[], context: MessageContext): RowMarks[] {
  const marks: RowMarks[] = rows.map((row) => ({
    sender: null,
    name: null,
    repeat: false,
    time: null,
    at: null,
    receipt: null,
    newestOwn: false,
    date: row.date,
    reactions: false,
    runStart: false,
    runEnd: false,
    picture: null,
    line: null,
    quoteName: null,
  }));
  // Messages counted down the page (not dates, which have no id).
  let lines = 0;
  rows.forEach((row, at) => {
    if (row.id && !row.date) marks[at]!.line = ++lines;
    const replyTo = row.id ? context.sent.get(row.id)?.replyTo : undefined;
    if (replyTo)
      marks[at]!.quoteName =
        (replyTo === context.me ? context.meName : context.names.get(replyTo)) || null;
  });
  // Who sent each message: "me", someone's id, or their run's when unknown.
  const who: (string | null)[] = rows.map(() => null);
  let run: number[] = [];
  let runSender: string | null = null;
  let runs = 0;
  const close = () => {
    let sender: string | null = null;
    let own = false;
    let picture: MessageRow["picture"] = null;
    for (const at of run) {
      const row = rows[at]!;
      sender ??= (row.id && context.sent.get(row.id)?.sender) || null;
      own ||= row.own;
      picture = row.picture ?? picture;
    }
    // The database knows; a read-receipt column is only on some of your rows.
    if (sender !== null && context.me !== null) own = sender === context.me;
    const name = own
      ? context.meName
      : ((sender !== null ? context.names.get(sender) : undefined) ?? picture?.name ?? null);
    const unknown = `run ${runs++}`;
    run.forEach((at, index) => {
      const row = rows[at]!;
      const sent = row.id ? context.sent.get(row.id) : undefined;
      who[at] = own ? "me" : (sent?.sender ?? sender ?? unknown);
      Object.assign(marks[at]!, {
        sender: own ? "me" : "them",
        name: name || null,
        time: sent ? clock(sent.at) : null,
        at: sent?.at ?? null,
        reactions: row.reactions,
        runStart: index === 0,
        runEnd: index === run.length - 1,
        picture: index === 0 && !own ? (picture?.src ?? null) : null,
      });
    });
    run = [];
    runSender = null;
  };
  rows.forEach((row, at) => {
    if (row.date || !row.id) {
      close();
      return;
    }
    // Your read-receipt column also separates runs when this message has
    // fallen out of the database. Missing columns say nothing about ownership.
    const sender = context.sent.get(row.id)?.sender ?? (row.own ? context.me : null);
    if (row.heading || (sender && runSender && sender !== runSender)) close();
    run.push(at);
    runSender ??= sender;
  });
  close();
  rows.forEach((_, at) => {
    marks[at]!.repeat = at > 0 && who[at] !== null && who[at] === who[at - 1];
  });
  // Receipts only move forward: a message older than the database holds (one
  // it was asked about and doesn't hold, above the oldest it does) has got at
  // least as far as a later one of yours. Any other unknown one gets none.
  const receipts = context.receipts;
  const oldestKnown = rows.findIndex((row) => row.id && context.sent.has(row.id));
  let floor: Receipt | null = null;
  let newest = true;
  for (let at = rows.length - 1; receipts && at >= 0; at--) {
    const mark = marks[at]!;
    if (mark.sender !== "me") continue;
    mark.newestOwn = newest;
    newest = false;
    const id = rows[at]!.id;
    const sent = id ? context.sent.get(id) : undefined;
    mark.receipt = sent
      ? receiptFor(sent, receipts)
      : id && at < oldestKnown && context.missing?.has(id)
        ? floor
        : null;
    if (RECEIPT_ORDER.indexOf(mark.receipt) > RECEIPT_ORDER.indexOf(floor)) floor = mark.receipt;
  }
  return marks;
}

const RECEIPT_ORDER = [null, "sent", "delivered", "read"] as const;

/**
 * One message's receipt, as Messenger works it out (MWPMessageRowCalculateStatus):
 * read once everyone else has read past it, unless read receipts are off;
 * delivered once everyone has it (reading counts, as in Messenger); else
 * sent once the server has it. None while sending, after a failure, and for
 * lines that show none.
 */
export function receiptFor(sent: Sent, receipts: Receipts): Receipt | null {
  if (sent.state === "sending" || sent.state === "failed" || sent.state === "none") return null;
  if (!receipts.off && sent.at <= receipts.read) return "read";
  if (sent.at <= Math.max(receipts.read, receipts.delivered)) return "delivered";
  return sent.state === "sent" ? "sent" : null;
}

/** Messenger's send status (LSMessageSendStatus, and 6 for an encrypted message the server took). */
export function sendState(status: number | null): SendState | undefined {
  if (status === 1) return "sending";
  if (status === 2 || status === 6) return "sent";
  if (status === 4 || status === 5) return "failed";
  return undefined;
}

/** A member of the chat and how far they have got, from Messenger's participants. */
export interface Participant {
  id: string;
  read: number;
  delivered: number;
}

/**
 * The chat's receipts from its members: the least anyone else has read or
 * received. Null when there is no one else, or Messenger holds fewer
 * members than the group has (a large group it loads lazily), so a
 * message is never read by "everyone" who isn't known.
 */
export function chatReceipts(
  members: readonly Participant[],
  me: string | null,
  memberCount: number | null,
  off: boolean,
): Receipts | null {
  const others = members.filter((member) => member.id !== me);
  if (me === null || !others.length) return null;
  if (memberCount !== null && members.length < memberCount) return null;
  return {
    read: Math.min(...others.map((member) => member.read)),
    delivered: Math.min(...others.map((member) => Math.max(member.read, member.delivered))),
    off,
  };
}

/**
 * Whether read receipts are off for a chat, Messenger's rule
 * (useMWIsReadReceiptsDisabledForThread): the chat's own setting when it has
 * one, else the account's (0 default, 1 off, 2 on). A setting that can't be
 * read (null) counts as off, so "read" only shows when it's allowed.
 */
export function receiptsOff(chat: number | null, account: number | null): boolean {
  if (chat !== 0) return chat !== 2;
  return account !== 0 && account !== 2;
}

/** A one-to-one chat or a group, as themes tell them apart. */
export type ChatKind = "direct" | "group";

/** Messenger's own thread-type tests (`LSMessagingThreadTypeUtil`). */
export interface ThreadTypes {
  isOneToOne?(threadType: unknown): unknown;
  isGroup?(threadType: unknown): unknown;
}

/**
 * A chat's kind from its thread type, by Messenger's own tests, so new
 * encrypted or community types count as Messenger counts them. Null for
 * kinds that are neither (pages, channels) and when the tests are missing.
 */
export function chatKind(threadType: unknown, types: ThreadTypes | null): ChatKind | null {
  if (threadType == null || !types) return null;
  try {
    if (types.isOneToOne?.(threadType) === true) return "direct";
    if (types.isGroup?.(threadType) === true) return "group";
  } catch {}
  return null;
}

/**
 * Where a message's reaction pills sit: the nearest box that holds both the
 * bubble and the pills, and its child that holds the pills. Messenger nests
 * the pills differently in one-to-one chats and groups, so they are found
 * from the pill up. Null without a text bubble or pills.
 */
export function reactionBoxes(row: Element): { bubbleBox: Element; reactionsBox: Element } | null {
  const pill = row.querySelector(REACTION_PILL);
  const bubble = row.querySelector(BUBBLE);
  if (!pill || !bubble) return null;
  let box: Element = pill;
  while (box.parentElement && box.parentElement !== row && !box.parentElement.contains(bubble))
    box = box.parentElement;
  const bubbleBox = box.parentElement;
  // The row itself is no box: its reactions would sit at its top, not the bubble's.
  return bubbleBox && bubbleBox !== row ? { bubbleBox, reactionsBox: box } : null;
}

/**
 * The handle a theme shows for you (an IRC-style nick): your Facebook
 * username, else your name lower-cased without accents or spaces. At most 24
 * characters.
 */
export function handleFor(username: string | null, name: string | null): string | null {
  const plain = username && /^[\w.]+$/.test(username) ? username : null;
  const fromName = name?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, "");
  return (plain ?? fromName)?.slice(0, 24) || null;
}
