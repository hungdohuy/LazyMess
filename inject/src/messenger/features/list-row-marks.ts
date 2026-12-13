/* --------------------------- Chat-list row marks --------------------------- */
// On each chat-list row, for layout themes (lib/list-row-marks.ts), under the
// theme-marks gate: data-chatpane-unread-count ("3", "99+", or "•" when the
// chat is unread but its messages can't be counted) and --chatpane-row-time,
// the chat's last activity as a CSS string ("9:41", "Yesterday", "Tuesday",
// "12/3/26"), and data-chatpane-row-kind ("direct" or "group", by
// Messenger's own thread types; absent when it doesn't say).
//
// One MutationObserver on the list theme-marks found ([data-chatpane-list]),
// batched per frame. Rows that change (a new message, read elsewhere, a row
// scrolled into view) are read from Messenger's database together, shortly
// after; nothing runs while the list is still. A row's marks follow its
// link, so a row Facebook reuses for another chat gets that chat's.
import { formatLocale, timeOfDay } from "../../i18n";
import { pageRequire } from "../lib/facebook-loader";
import {
  type RowState,
  readRowStates,
  rowTime,
  unreadLabel,
  untilMidnight,
  watchThreads,
} from "../lib/list-row-marks";
import { accountId, threadIdFromHref } from "../lib/threads";

const HOOKS_ATTR = "data-chatpane-theme-hooks";
const LIST_ATTR = "data-chatpane-list";
const COUNT_ATTR = "data-chatpane-unread-count";
const TIME_VAR = "--chatpane-row-time";
const KIND_ATTR = "data-chatpane-row-kind";
const ROW = '[role="row"]';
/** Rows that change together are read together. */
const READ_WAIT_MS = 150;
/** A database that isn't ready yet is asked again this often, a few times. */
const RETRY_MS = 3_000;
const RETRIES = 3;
/** Chats remembered; the list shows far fewer at once. */
const KEEP = 500;

export function initListRowMarks() {
  const root = document.documentElement;
  const hooked = () => root.hasAttribute(HOOKS_ATTR);
  // By chat; null for one Messenger's database doesn't hold (asked again
  // only when its row changes).
  const states = new Map<string, RowState | null>();
  // The chats on screen, for Messenger's notices about any chat.
  const shown = new Set<string>();
  let unwatchThreads: (() => void) | null = null;
  let watchingThreads = false;
  let watchFailures = 0;
  // Bumped when the marks go, so a watch that starts late is stopped.
  let generation = 0;
  const pending = new Set<string>();
  const touched = new Set<Element>();
  const marked = new Set<HTMLElement>();
  let list: Element | null = null;
  // A list just watched: notices for chats it didn't show went unheard, so
  // each of its chats is read again.
  let fresh = false;
  let frame = 0;
  let readTimer = 0;
  let midnightTimer = 0;
  let reading = false;
  let failures = 0;

  const apply = (row: HTMLElement, state: RowState | undefined, now: number) => {
    const count = state ? unreadLabel(state.unread) : null;
    const time = state?.activity
      ? JSON.stringify(rowTime(state.activity, now, formatLocale(), timeOfDay))
      : null;
    if (count === null) row.removeAttribute(COUNT_ATTR);
    else if (row.getAttribute(COUNT_ATTR) !== count) row.setAttribute(COUNT_ATTR, count);
    if (time === null) row.style.removeProperty(TIME_VAR);
    else if (row.style.getPropertyValue(TIME_VAR) !== time) row.style.setProperty(TIME_VAR, time);
    const kind = state?.kind ?? null;
    if (kind === null) row.removeAttribute(KIND_ATTR);
    else if (row.getAttribute(KIND_ATTR) !== kind) row.setAttribute(KIND_ATTR, kind);
    if (count !== null || time !== null || kind !== null) marked.add(row);
    else marked.delete(row);
  };

  const read = () => {
    readTimer = 0;
    const load = pageRequire();
    if (reading || !pending.size || !hooked() || !load) return;
    const ids = [...pending];
    pending.clear();
    reading = true;
    readRowStates(ids, load, accountId(document.cookie))
      .then((found) => {
        if (!found) {
          // Not ready yet: the same rows, a little later.
          if (++failures < RETRIES) {
            for (const id of ids) pending.add(id);
            readTimer = window.setTimeout(read, RETRY_MS);
          }
          return;
        }
        failures = 0;
        for (const id of ids) {
          states.delete(id);
          states.set(id, found.get(id) ?? null);
        }
        while (states.size > KEEP) states.delete(states.keys().next().value!);
        schedule();
      })
      .catch(() => {})
      .finally(() => {
        reading = false;
        if (pending.size && !readTimer) readTimer = window.setTimeout(read, READ_WAIT_MS);
      });
  };

  const mark = () => {
    frame = 0;
    if (!hooked() || !list?.isConnected) return;
    const now = Date.now();
    const seen = new Set<HTMLElement>();
    shown.clear();
    for (const link of list.querySelectorAll('a[href*="/t/"]')) {
      const id = threadIdFromHref(link.getAttribute("href"));
      const row = (link.closest(ROW) as HTMLElement | null) ?? (link as HTMLElement);
      if (!id || seen.has(row) || !list.contains(row)) continue;
      seen.add(row);
      shown.add(id);
      apply(row, states.get(id) ?? undefined, now);
      if (!states.has(id) || touched.has(row) || fresh) pending.add(id);
    }
    touched.clear();
    fresh = false;
    // Rows that left the list, or no longer hold a chat.
    for (const row of marked) if (!seen.has(row)) apply(row, undefined, now);
    if (pending.size && !readTimer) readTimer = window.setTimeout(read, READ_WAIT_MS);
    // A chat read on another device may only restyle its row: Messenger's
    // notice says so.
    const load = pageRequire();
    if (!watchingThreads && load && watchFailures < RETRIES) {
      watchingThreads = true;
      const started = generation;
      watchThreads(
        load,
        (id) => {
          if (!shown.has(id) || !hooked()) return;
          pending.add(id);
          if (!readTimer) readTimer = window.setTimeout(read, READ_WAIT_MS);
        },
        () => started === generation,
      ).then((off) => {
        if (started !== generation) off?.();
        else if (off) unwatchThreads = off;
        else {
          // Not ready, or not offered: asked again on a later change.
          watchFailures++;
          watchingThreads = false;
        }
      });
    }
    // "9:41" becomes "Yesterday" at midnight, with nothing changing on the page.
    if (marked.size && !midnightTimer)
      midnightTimer = window.setTimeout(() => {
        midnightTimer = 0;
        schedule();
      }, untilMidnight(now) + 1_000);
  };

  const schedule = () => {
    if (!frame && hooked()) frame = requestAnimationFrame(mark);
  };

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      const row = target?.closest(ROW);
      if (row) touched.add(row);
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(ROW)) touched.add(node);
        for (const inner of node.querySelectorAll(ROW)) touched.add(inner);
      }
    }
    schedule();
  });

  // The list theme-marks found: watched while the marks are on.
  const watch = () => {
    const next = hooked() ? document.querySelector(`[${LIST_ATTR}]`) : null;
    if (next === list) return;
    observer.disconnect();
    list = next;
    if (!list) return;
    fresh = true;
    observer.observe(list, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href"],
    });
    schedule();
  };

  const clear = () => {
    observer.disconnect();
    list = null;
    const now = Date.now();
    for (const row of marked) apply(row, undefined, now);
    states.clear();
    shown.clear();
    pending.clear();
    unwatchThreads?.();
    unwatchThreads = null;
    watchingThreads = false;
    watchFailures = 0;
    generation++;
    touched.clear();
    clearTimeout(readTimer);
    clearTimeout(midnightTimer);
    readTimer = 0;
    midnightTimer = 0;
  };

  // A theme turning the marks on or off, and theme-marks marking a new list.
  new MutationObserver(() => (hooked() ? watch() : clear())).observe(root, {
    subtree: true,
    attributes: true,
    attributeFilter: [HOOKS_ATTR, LIST_ATTR],
  });
}
