/* ----------------------------- Theme marks ------------------------------ */
// LazyMess's own names for the parts of Messenger that layout themes style:
// `data-chatpane-ui` marks, found by where things are and by their icons,
// never by Facebook's labels, which are translated. Adapted from fMess's
// 09-marks.js and the record-bar mark of toanbku/fmess#50
// (github.com/toanbku/fmess, MIT; notice in lib/typing-block.ts).

export const UI_ATTR = "data-chatpane-ui";

export type UiMark =
  | "composer"
  | "composer-bar"
  | "reply-text"
  | "reply-title"
  | "reply-quote"
  | "composer-field"
  | "composer-tools"
  | "voice-clip"
  | "attach"
  | "sticker"
  | "gif"
  | "emoji"
  | "like"
  | "send"
  | "more-actions"
  | "record-bar"
  | "record-play"
  | "record-stop"
  | "record-cancel"
  | "edit-composer"
  | "edit-bar"
  | "edit-cancel"
  | "edit-box"
  | "edit-field"
  | "edit-emoji"
  | "edit-done"
  | "chat-header"
  | "info"
  | "audio-call"
  | "video-call"
  | "details"
  | "list-header"
  | "list-menu"
  | "reactions"
  | "more-emojis";

export type Marks = Map<Element, UiMark>;

// Facebook's 16×16 circle icons (the cross, the plus of more actions) share
// their outer circle; the cross's own path follows it.
const RECORD_CANCEL = "M8 .5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zm2.78 4.72";
// How each composer icon's path starts. One breaks when Facebook redraws that
// icon; its button then counts as more-actions.
const COMPOSER_ICONS: readonly (readonly [string, UiMark])[] = [
  ["M102 926.75 102 929", "voice-clip"],
  ["M8 .5A3.5 3.5 0 0 0 4.5 4", "voice-clip"],
  ["M7 4.25a1.25 1.25 0 1 1-2.5 0", "attach"],
  ["M8.305 1h-.61c-1.368", "sticker"],
  ["M7.695 1h.61c1.367", "gif"],
  [RECORD_CANCEL, "record-cancel"],
  ["M16.6915026,12.4744748", "send"],
  // Replaying a recorded clip (its pause icon has no entry).
  ["M10 25.5v-15a1.5 1.5 0 012.17-1.34l15 7.5a1.5", "record-play"],
  ["M99.825 918.322", "attach"],
  ["M106.617 923.049", "sticker"],
  ["M460.25 1079a", "gif"],
  ["M210.5,405 C209.121", "emoji"],
];
// Messenger's own like button; a chat's own like is an emoji picture.
const THUMBS_UP = "M16,9.1c";

/** What the composer's classifier needs to know about one of its buttons. */
export interface ComposerButton {
  /** The start of its icon's path, "" when it has none. */
  path: string;
  /** It draws an icon (svg). */
  svg: boolean;
  /** It shows a picture (a chat's own like emoji). */
  picture: boolean;
  /** It sits in the message field (the emoji button). */
  inField: boolean;
  /** It sits in the composer's last part, which holds like, or send once there is text. */
  inTail: boolean;
  /** A voice clip is being recorded or replayed. */
  recording: boolean;
}

/** The mark of a button in the message box, or null for one it leaves alone. */
export function composerButtonMark(button: ComposerButton): UiMark | null {
  const icon = COMPOSER_ICONS.find(([start]) => button.path.startsWith(start))?.[1];
  if (icon) return icon;
  // The stop button of a recording draws a square, which has no path.
  if (!button.path && button.svg) return "record-stop";
  if (button.inTail) return button.picture || button.path.startsWith(THUMBS_UP) ? "like" : "send";
  if (button.inField) return null;
  // The play button of a recorded clip turns into pause, which isn't listed.
  return button.recording ? "record-play" : "more-actions";
}

const BUTTON = '[role="button"]';
const pathOf = (button: Element) => button.querySelector("svg path")?.getAttribute("d") ?? "";

/** The message box: the box itself, the bar above it and its parts. */
export function composerMarks(composer: Element, marks: Marks): void {
  marks.set(composer, "composer");
  // The bar above the box while replying, or with a link's preview.
  const bar = composer.previousElementSibling;
  if (bar) marks.set(bar, "composer-bar");
  // Replying: in the bar, a block holds the title's row (an h3) and the
  // quoted message after it. Marked so that a theme needn't find it with a
  // :has() left of a combinator, which restyles the whole chat in WebKit
  // whenever a message arrives.
  const title = bar?.querySelector("h3")?.parentElement;
  if (title?.parentElement && title !== bar && title.parentElement !== bar) {
    marks.set(title.parentElement, "reply-text");
    marks.set(title, "reply-title");
    if (title.nextElementSibling) marks.set(title.nextElementSibling, "reply-quote");
  }
  const parts = [...composer.children];
  const field = parts.find((part) => part.querySelector('[role="textbox"]')) ?? null;
  if (field) marks.set(field, "composer-field");
  let tail: Element | null = null;
  for (const part of parts) if (part.tagName === "SPAN") tail = part;
  const fieldAt = field ? parts.indexOf(field) : parts.length;
  parts.forEach((part, at) => {
    if (part === field || part === tail || at > fieldAt) return;
    // While recording, a bar with the clip's timer takes the tools' place.
    if (part.querySelector('[role="timer"]')) marks.set(part, "record-bar");
    else if (part.querySelector(BUTTON)) marks.set(part, "composer-tools");
  });
  const buttons = [...composer.querySelectorAll(BUTTON)];
  const recording = buttons.some((button) => pathOf(button).startsWith(RECORD_CANCEL));
  for (const button of buttons) {
    const name = composerButtonMark({
      path: pathOf(button),
      svg: Boolean(button.querySelector("svg")),
      picture: Boolean(button.querySelector("img")),
      inField: Boolean(field?.contains(button)),
      inTail: Boolean(tail?.contains(button)),
      recording,
    });
    if (name) marks.set(button, name);
  }
}

/** The lowest box around `element`, inside the chat, with a button that isn't in `element`. */
function aroundWithButton(element: Element, log: Element): Element | null {
  for (let box = element.parentElement; box && !box.contains(log); box = box.parentElement) {
    for (const button of box.querySelectorAll(BUTTON)) if (!element.contains(button)) return box;
  }
  return null;
}

/**
 * Editing a message: Facebook's box for the edit has no region and is two
 * rows, a bar (the title and cancel) and the box (the field with its text
 * and emoji button, and ✓ beside it). Found from the text outwards, each step
 * the next box with another button in it. Returns the edit's panel, or null.
 */
export function editMarks(textbox: Element, log: Element, marks: Marks): Element | null {
  const field = aroundWithButton(textbox, log);
  const row = field && aroundWithButton(field, log);
  const panel = row && aroundWithButton(row, log);
  if (!field || !panel || panel.children.length !== 2) return null;
  const box = [...panel.children].find((child) => child.contains(row)) ?? null;
  const bar = [...panel.children].find((child) => child !== box) ?? null;
  if (!box || !bar) return null;
  marks.set(panel, "edit-composer");
  marks.set(bar, "edit-bar");
  marks.set(box, "edit-box");
  marks.set(field, "edit-field");
  for (const button of panel.querySelectorAll(BUTTON)) {
    marks.set(
      button,
      field.contains(button) ? "edit-emoji" : box.contains(button) ? "edit-done" : "edit-cancel",
    );
  }
  return panel;
}

/**
 * The chat's header: its button with aria-expanded shows the details, and
 * the calls are the two icon buttons before it. Found by order, not by where
 * they show, so a theme that hides one keeps its mark.
 */
export function headerMarks(info: Element, log: Element, marks: Marks): void {
  let header = info;
  while (header.parentElement && !header.parentElement.contains(log)) header = header.parentElement;
  marks.set(header, "chat-header");
  marks.set(info, "info");
  const buttons = [...header.querySelectorAll(BUTTON)];
  const calls = buttons
    .slice(0, buttons.indexOf(info))
    .filter((button) => pathOf(button))
    .slice(-2);
  if (calls.length === 2) {
    marks.set(calls[0]!, "audio-call");
    marks.set(calls[1]!, "video-call");
  }
}

/**
 * The row above the chat list with its title, ⋯ and new message: the box
 * around the title and the new-message link, and the wrappers that hold
 * only it, up to the row's full width.
 */
export function listHeaderMarks(list: Element, marks: Marks): void {
  const title = list.querySelector("h1");
  let header = list.querySelector('a[href="/messages/new/"]');
  while (header && title && header !== list && !header.contains(title)) {
    header = header.parentElement;
  }
  if (!header || !title || header === list) return;
  while (
    header.parentElement &&
    header.parentElement !== list &&
    header.parentElement.children.length === 1
  ) {
    header = header.parentElement;
  }
  marks.set(header, "list-header");
  const menu = header.querySelector(`${BUTTON}[aria-haspopup="menu"]`);
  if (menu) marks.set(menu, "list-menu");
}

/** The reaction picker: a menu of emoji pictures, opened by a click outside the chat. */
export function reactionMarks(root: ParentNode, marks: Marks): void {
  for (const menu of root.querySelectorAll('[role="menu"]')) {
    if (!menu.querySelector('[role="menuitemradio"] img[alt]')) continue;
    marks.set(menu, "reactions");
    const more = menu.querySelector(BUTTON);
    if (more) marks.set(more, "more-emojis");
  }
}

/**
 * Put `marks` on the page, and take the mark off every element in `marked`
 * that no longer gets one, so a theme's look doesn't stay where Facebook
 * reused an element.
 */
export function applyMarks(marks: Marks, marked: Iterable<Element>): void {
  for (const element of marked) if (!marks.has(element)) element.removeAttribute(UI_ATTR);
  for (const [element, name] of marks) {
    if (element.getAttribute(UI_ATTR) !== name) element.setAttribute(UI_ATTR, name);
  }
}
