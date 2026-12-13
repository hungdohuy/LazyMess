/* ------------------------- Follow the newest message ------------------------- */
// While the open chat is scrolled to its newest message, it stays there as
// messages arrive and lines change height: Messenger keeps the view at the
// bottom itself, but a line that grows after it has scrolled (a theme's
// marks, a receipt, an image or link card loading) leaves the newest message
// below the fold, and Messenger then takes the view for scrolled up. Reading
// further up is never moved, and nothing moves while the log keeps its
// height: hovering a message only swaps its toolbar in.

/** How close to the bottom still counts as "at the newest message". */
const NEAR_PX = 64;
/** After the user scrolls, wheels or drags, their scrolling wins this long. */
const USER_MS = 400;

const scrollerOf = (log: Element): HTMLElement | null => {
  for (const el of log.querySelectorAll<HTMLElement>("*")) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY))
      return el;
  }
  return null;
};

export function initFollowNewest() {
  let scroller: HTMLElement | null = null;
  let pinned = true;
  let userAt = 0;
  let frame = 0;
  /** The log's content and view heights when last followed: only the
      content growing, or the view shrinking (a taller message box), moves it. */
  let height = 0;
  let view = 0;
  let chat = location.pathname;
  const resize = new ResizeObserver(() => follow());
  const mutations = new MutationObserver(() => follow());

  const distance = (el: HTMLElement) => el.scrollHeight - el.clientHeight - el.scrollTop;

  const follow = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const el = scroller;
      if (!el?.isConnected) return;
      const grew = el.scrollHeight > height || el.clientHeight < view;
      height = el.scrollHeight;
      view = el.clientHeight;
      if (!grew || !pinned || Date.now() - userAt < USER_MS) return;
      if (distance(el) > 1) el.scrollTop = el.scrollHeight;
    });
  };

  const onScroll = () => {
    if (!scroller) return;
    // Only the user's scrolling decides; ours lands at the bottom anyway.
    if (Date.now() - userAt < USER_MS) pinned = distance(scroller) <= NEAR_PX;
    else if (distance(scroller) <= NEAR_PX) pinned = true;
  };
  const onUser = () => {
    userAt = Date.now();
  };

  const attach = (el: HTMLElement) => {
    detach();
    scroller = el;
    height = el.scrollHeight;
    view = el.clientHeight;
    pinned = distance(el) <= NEAR_PX;
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onUser, { passive: true });
    el.addEventListener("touchmove", onUser, { passive: true });
    el.addEventListener("pointerdown", onUser, { passive: true });
    el.addEventListener("keydown", onUser, { passive: true });
    for (const child of el.children) resize.observe(child);
    resize.observe(el);
    mutations.observe(el, { childList: true, subtree: true });
  };
  const detach = () => {
    if (!scroller) return;
    scroller.removeEventListener("scroll", onScroll);
    scroller.removeEventListener("wheel", onUser);
    scroller.removeEventListener("touchmove", onUser);
    scroller.removeEventListener("pointerdown", onUser);
    scroller.removeEventListener("keydown", onUser);
    resize.disconnect();
    mutations.disconnect();
    scroller = null;
  };

  // Keys that scroll the page count as the user's scrolling too.
  document.addEventListener(
    "keydown",
    (event) => {
      if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"].includes(event.key))
        onUser();
    },
    { capture: true, passive: true },
  );

  // The chat's scroller is replaced when another chat opens: look again.
  setInterval(() => {
    // Another chat opens at its newest message.
    if (location.pathname !== chat) {
      chat = location.pathname;
      pinned = true;
    }
    const log = document.querySelector('[role="main"] [role="log"]');
    if (!log) return detach();
    if (scroller?.isConnected && log.contains(scroller)) {
      // New lines may have new wrappers to watch.
      for (const child of scroller.children) resize.observe(child);
      return;
    }
    const found = scrollerOf(log);
    if (found) attach(found);
  }, 1000);
}
