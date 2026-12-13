/* ----------------------------- Theme marks ------------------------------ */
// Layout themes style Messenger's parts through Chatpane's marks
// (lib/theme-marks.ts): data-chatpane-ui on the message box, the chat's header
// and the list's, and data-chatpane-list on the chat list. Finding them costs
// a little on every pass, so they only run while the theme mentions them:
// themes.rs then sets html[data-chatpane-theme-hooks]. Default and the palette
// themes cost nothing.
//
// A pass runs once a second, and after clicks (a picker opening, a chat
// switching). Typing turns like into send, so the message box is marked again
// on input. A mark that no longer fits is taken off in the same pass.
import {
  applyMarks,
  composerMarks,
  editMarks,
  headerMarks,
  listHeaderMarks,
  type Marks,
  reactionMarks,
  UI_ATTR,
} from "../lib/theme-marks";

const HOOKS_ATTR = "data-chatpane-theme-hooks";
const LIST_ATTR = "data-chatpane-list";
const PASS_MS = 1_000;

export function initThemeMarks() {
  const root = document.documentElement;
  const hooked = () => root.hasAttribute(HOOKS_ATTR);

  const clear = () => {
    for (const element of document.querySelectorAll(`[${UI_ATTR}]`))
      element.removeAttribute(UI_ATTR);
    for (const element of document.querySelectorAll(`[${LIST_ATTR}]`))
      element.removeAttribute(LIST_ATTR);
  };

  const pass = () => {
    if (document.hidden || !hooked()) return;
    const marks: Marks = new Map();
    const main = document.querySelector('[role="main"]');
    const log = main?.querySelector('[role="log"]') ?? null;
    const list = main?.parentElement?.querySelector(':scope > [role="navigation"]') ?? null;
    for (const element of document.querySelectorAll(`[${LIST_ATTR}]`)) {
      if (element !== list) element.removeAttribute(LIST_ATTR);
    }
    if (list && !list.hasAttribute(LIST_ATTR)) list.setAttribute(LIST_ATTR, "");
    if (list) listHeaderMarks(list, marks);

    // The message box has its own region (a new chat has no messages yet).
    // While a message is edited, the nearest region holds the whole chat
    // instead, and the edit is marked.
    const textbox = main?.querySelector('[role="textbox"][contenteditable="true"]');
    const region = textbox?.closest('[role="region"]');
    const composer = region && !(log && region.contains(log)) ? region : null;
    if (composer) composerMarks(composer, marks);
    else if (textbox && log) editMarks(textbox, log, marks);

    // The details beside the messages (pane-resize marks their row).
    const details = document.querySelector("[data-chatpane-chat-row]")?.children[1];
    if (details && log && !details.contains(log)) marks.set(details, "details");

    if (main && log) {
      const info = [...main.querySelectorAll('[role="button"][aria-expanded]')].find(
        (button) =>
          !log.contains(button) && !composer?.contains(button) && !details?.contains(button),
      );
      if (info) headerMarks(info, log, marks);
    }
    reactionMarks(document, marks);
    applyMarks(marks, document.querySelectorAll(`[${UI_ATTR}]`));
  };

  setInterval(pass, PASS_MS);
  // Facebook changing the address (another chat, also from the keyboard or
  // Chatpane's tabs): the new chat's parts are marked shortly, not on the
  // next second's pass.
  const soon = () => {
    if (!hooked()) return;
    requestAnimationFrame(pass);
    setTimeout(pass, 150);
    setTimeout(pass, 450);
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
  document.addEventListener(
    "click",
    () => {
      if (!hooked()) return;
      setTimeout(pass, 60);
      setTimeout(pass, 400);
    },
    { capture: true, passive: true },
  );

  let typed = 0;
  document.addEventListener(
    "input",
    (event) => {
      if (typed || !hooked() || !(event.target instanceof Element)) return;
      const composer = event.target.closest(`[${UI_ATTR}="composer"]`);
      if (!composer) return;
      typed = requestAnimationFrame(() => {
        typed = 0;
        if (!hooked()) return;
        const marks: Marks = new Map();
        composerMarks(composer, marks);
        applyMarks(marks, composer.querySelectorAll(`[${UI_ATTR}]`));
      });
    },
    { capture: true, passive: true },
  );

  // The theme changes without a reload: mark at once, or take every mark off.
  new MutationObserver(() => (hooked() ? pass() : clear())).observe(root, {
    attributes: true,
    attributeFilter: [HOOKS_ATTR],
  });
}
