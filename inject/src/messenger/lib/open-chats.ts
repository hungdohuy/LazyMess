/* ------------------------------ Open chats ------------------------------ */
// The chats opened in this window, in the order they were first opened, for
// themes that show them as an editor's tabs. In memory only.

import type { ChatKind } from "./message-marks";

/** Tabs kept at most; opening another drops the oldest. */
export const MAX_OPEN_CHATS = 8;

export interface OpenChat {
  id: string;
  /** The chat's name as its list row or header shows it; "" until known. */
  name: string;
  kind: ChatKind | null;
}

/**
 * `chat` among the open chats: added at the end if new (dropping the oldest
 * past the limit), else its name and kind filled in where now known.
 */
export function openChat(chats: readonly OpenChat[], chat: OpenChat): OpenChat[] {
  const at = chats.findIndex((open) => open.id === chat.id);
  if (at >= 0) {
    const old = chats[at]!;
    const next = { id: old.id, name: chat.name || old.name, kind: chat.kind ?? old.kind };
    if (next.name === old.name && next.kind === old.kind) return chats as OpenChat[];
    return chats.map((open, i) => (i === at ? next : open));
  }
  const added = [...chats, chat];
  return added.length > MAX_OPEN_CHATS ? added.slice(added.length - MAX_OPEN_CHATS) : added;
}

/**
 * The open chats without `id`, and the chat to show instead when `id` was
 * the one showing: the tab to its right, else to its left, else none.
 */
export function closeChat(
  chats: readonly OpenChat[],
  id: string,
  current: string | null,
): { chats: OpenChat[]; next: string | null } {
  const at = chats.findIndex((open) => open.id === id);
  if (at < 0) return { chats: [...chats], next: null };
  const rest = chats.filter((open) => open.id !== id);
  if (id !== current) return { chats: rest, next: null };
  return { chats: rest, next: (rest[at] ?? rest[at - 1])?.id ?? null };
}
