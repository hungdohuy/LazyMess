/* ------------------------- Clicks an input method took ------------------------- */
// While the message box holds text an input method is still composing
// (Vietnamese Telex, say), macOS hands the next mouse press to the input
// method to finish the word, and that press's click never reaches the page:
// a chat in the list then needs a second click to open. When a chat's row
// is pressed and released in place but no click follows, it is clicked
// here, so it opens on the first.
const CHAT_LINKS = '[role="navigation"] a[href*="/t/"], [role="grid"] a[href*="/t/"]';
/** How long a release waits for its own click before giving one. */
const WAIT_MS = 120;
/** A press that moved further than this was a drag, not a click. */
const SLOP_PX = 6;

const chatLink = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLAnchorElement>(CHAT_LINKS) : null;

export function initImeClicks() {
  let down: { link: HTMLAnchorElement; x: number; y: number } | null = null;
  let clicked = false;

  document.addEventListener(
    "pointerdown",
    (event) => {
      const link = event.button === 0 ? chatLink(event.target) : null;
      down = link ? { link, x: event.clientX, y: event.clientY } : null;
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "click",
    () => {
      clicked = true;
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "pointerup",
    (event) => {
      const pressed = down;
      down = null;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      const link = chatLink(event.target);
      if (!link) return;
      // A press seen here must be this link's and stay in place; a press the
      // input method took never arrived, and its release counts alone.
      if (
        pressed &&
        (pressed.link !== link ||
          Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > SLOP_PX)
      )
        return;
      clicked = false;
      setTimeout(() => {
        if (!clicked && link.isConnected) link.click();
      }, WAIT_MS);
    },
    { capture: true, passive: true },
  );
}
