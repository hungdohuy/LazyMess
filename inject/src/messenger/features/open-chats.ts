/* ------------------------------ Open chats ------------------------------ */
// Tabs for the chats kept open in this window (lib/open-chats.ts), for
// themes that look like an editor, under the theme-marks gate
// (html[data-chatpane-theme-hooks]). Hidden unless a theme shows it.
//
// A bar outside Facebook's page, on <body>: [data-chatpane-open-chats-bar]
// with --chatpane-main-left and --chatpane-main-width, where the chat
// (role="main") sits, for a theme to place it over the chat. In it one
// [data-chatpane-open-chat] per chat (aria-current="page" on the one
// showing, data-chatpane-row-kind when known), each holding a link with the
// name ([data-chatpane-open-chat-name], blurred by Hide Names & Avatars) and
// a close button ([data-chatpane-open-chat-close]). On <html>,
// data-chatpane-open-chats with the number of tabs, while there are two or
// more. A tab's link opens its chat as its row in the list would.
//
// Like an editor's preview, a chat opened with one click isn't kept: it
// gets a tab when it is double-clicked in the list, or when you send it a
// message (Enter in the message box, its send or like button).
//
// Also, on <body>, [data-chatpane-list-toggle]: a button that turns
// data-chatpane-list-hidden on <html> on and off (aria-pressed while the
// list is hidden), for a theme to hide the chat list with. Hidden unless a
// theme shows it. While the list is hidden, Cmd/Ctrl+K shows it again and
// puts the cursor in its search. A theme that doesn't show the button
// never leaves the list hidden: switching to one shows the list again.
//
// While a theme shows the tabs, Cmd/Ctrl+1–9 open the Nth tab (where there
// is one) instead of the Nth chat in the list.
import { t } from "../../i18n";
import type { ChatKind } from "../lib/message-marks";
import { closeChat, type OpenChat, openChat } from "../lib/open-chats";
import { threadIdFromHref } from "../lib/threads";
import { chatRowName, focusChatSearch } from "./conversation-actions";

const HOOKS_ATTR = "data-chatpane-theme-hooks";
const BAR_ATTR = "data-chatpane-open-chats-bar";
const COUNT_ATTR = "data-chatpane-open-chats";
const KIND_ATTR = "data-chatpane-row-kind";
const TOGGLE_ATTR = "data-chatpane-list-toggle";
const LIST_HIDDEN_ATTR = "data-chatpane-list-hidden";
const isMac = /mac/i.test(navigator.platform) || /mac/i.test(navigator.userAgent);
/** After a chat opens, its name and kind are looked for again this late. */
const LOOK_AGAIN_MS = [400, 1500, 4000];

const CHAT_LINKS = '[role="navigation"] a[href*="/t/"], [role="grid"] a[href*="/t/"]';

const kindOf = (value: string | null | undefined): ChatKind | null =>
  value === "direct" || value === "group" ? value : null;

/**
 * `act` on a press, not on the click that follows it. While the message box
 * holds text an input method is still composing (Vietnamese Telex, say),
 * macOS hands the first mouse press to the input method to finish the word,
 * and that press's click never reaches the page. So the button acts on the
 * press, or on the release when the press went to the input method; a
 * click from the keyboard (detail 0) still acts. Modified clicks on a link
 * keep their own meaning.
 */
function onPress(element: HTMLElement, act: () => void) {
  const plain = (event: MouseEvent) =>
    event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
  let pressed = false;
  element.addEventListener("pointerdown", (event) => {
    if (!plain(event)) return;
    pressed = true;
    event.preventDefault();
    event.stopPropagation();
    act();
  });
  element.addEventListener("pointerup", (event) => {
    const missed = !pressed && plain(event);
    pressed = false;
    if (!missed) return;
    event.preventDefault();
    event.stopPropagation();
    act();
  });
  element.addEventListener("click", (event) => {
    if (!plain(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.detail === 0) act();
  });
}

export function initOpenChats() {
  const root = document.documentElement;
  const hooked = () => root.hasAttribute(HOOKS_ATTR);
  let chats: OpenChat[] = [];
  let bar: HTMLElement | null = null;
  let drawn = "";
  let main: Element | null = null;
  const resize = new ResizeObserver(() => place());
  let toggle: HTMLButtonElement | null = null;

  // The chat list's button: there while the marks are on.
  const showToggle = () => {
    if (!hooked()) {
      toggle?.remove();
      toggle = null;
      root.removeAttribute(LIST_HIDDEN_ATTR);
      return;
    }
    if (!toggle) {
      toggle = document.createElement("button");
      toggle.type = "button";
      toggle.setAttribute(TOGGLE_ATTR, "");
      toggle.setAttribute("aria-label", t("page.chat_list_toggle"));
      toggle.title = t("page.chat_list_toggle");
      onPress(toggle, () => {
        const hidden = !root.hasAttribute(LIST_HIDDEN_ATTR);
        root.toggleAttribute(LIST_HIDDEN_ATTR, hidden);
        toggle?.setAttribute("aria-pressed", String(hidden));
        // The chat's width changed: the tabs follow.
        requestAnimationFrame(place);
      });
    }
    if (!toggle.isConnected) document.body.append(toggle);
    // Another theme, without the button: nothing could show the list again.
    if (!toggleShown()) root.removeAttribute(LIST_HIDDEN_ATTR);
    toggle.setAttribute("aria-pressed", String(root.hasAttribute(LIST_HIDDEN_ATTR)));
  };
  const toggleShown = () => !!toggle?.isConnected && getComputedStyle(toggle).display !== "none";
  // Themes change without a navigation: looked at now and then, cheaply.
  setInterval(() => {
    if (root.hasAttribute(LIST_HIDDEN_ATTR)) showToggle();
  }, 2000);

  const current = () => threadIdFromHref(location.pathname);
  // Thread ids are digits only, so they are safe in a selector.
  const rowLink = (id: string) =>
    document.querySelector<HTMLAnchorElement>(`[data-chatpane-list] a[href*="/t/${id}/"]`);
  // The row's name: the first text of its second column (the first is the
  // picture, which can carry a hidden "Active now"), else the row's first
  // text.
  const rowName = (link: HTMLAnchorElement) => {
    const name = link
      .querySelector(':scope > div > div > div:nth-child(2) span[dir="auto"]')
      ?.textContent?.replace(/\s+/g, " ")
      .trim();
    return name ? [...name].slice(0, 60).join("") : chatRowName(link);
  };
  const headerName = () =>
    document
      .querySelector('[role="main"] [data-chatpane-ui="chat-header"] :is(h1, h2, h3)')
      ?.textContent?.replace(/\s+/g, " ")
      .trim() ?? "";

  const look = (id: string): OpenChat => {
    const link = rowLink(id);
    const showing = id === current();
    return {
      id,
      name: (link ? rowName(link) : "") || (showing ? headerName() : ""),
      kind:
        kindOf(link?.closest('[role="row"]')?.getAttribute(KIND_ATTR)) ??
        (showing ? kindOf(root.getAttribute("data-chatpane-chat-kind")) : null),
    };
  };

  const place = () => {
    if (!bar) return;
    const next = document.querySelector('[role="main"]');
    if (next !== main) {
      resize.disconnect();
      main = next;
      if (main) resize.observe(main);
    }
    const rect = main?.getBoundingClientRect();
    bar.style.setProperty("--chatpane-main-left", `${rect?.left ?? 0}px`);
    bar.style.setProperty("--chatpane-main-width", `${rect?.width ?? 0}px`);
  };

  const go = (id: string) => {
    const link = rowLink(id);
    if (link) link.click();
    else location.assign(`/messages/t/${id}/`);
  };

  const tab = (chat: OpenChat, showing: boolean) => {
    const item = document.createElement("div");
    item.setAttribute("data-chatpane-open-chat", "");
    if (showing) item.setAttribute("aria-current", "page");
    if (chat.kind) item.setAttribute(KIND_ATTR, chat.kind);
    const link = document.createElement("a");
    link.href = `/messages/t/${chat.id}/`;
    onPress(link, () => {
      if (chat.id !== current()) go(chat.id);
    });
    const name = document.createElement("span");
    name.setAttribute("data-chatpane-open-chat-name", "");
    name.setAttribute("data-chatpane-private-identity", "");
    name.textContent = chat.name || "…";
    link.append(name);
    const close = document.createElement("button");
    close.type = "button";
    close.setAttribute("data-chatpane-open-chat-close", "");
    close.setAttribute("aria-label", t("page.window.close"));
    close.textContent = "×";
    onPress(close, () => {
      const closed = closeChat(chats, chat.id, current());
      chats = closed.chats;
      if (closed.next) go(closed.next);
      draw();
    });
    item.append(link, close);
    return item;
  };

  const draw = () => {
    const showing = current();
    if (!hooked() || chats.length < 2) {
      bar?.remove();
      bar = null;
      drawn = "";
      resize.disconnect();
      main = null;
      root.removeAttribute(COUNT_ATTR);
      return;
    }
    if (!bar) {
      bar = document.createElement("nav");
      bar.setAttribute(BAR_ATTR, "");
    }
    if (!bar.isConnected) document.body.append(bar);
    const key = JSON.stringify([showing, chats]);
    if (key !== drawn) {
      drawn = key;
      bar.replaceChildren(...chats.map((chat) => tab(chat, chat.id === showing)));
    }
    root.setAttribute(COUNT_ATTR, String(chats.length));
    place();
  };

  const sync = () => {
    showToggle();
    if (!hooked()) {
      chats = [];
      draw();
      return;
    }
    for (const chat of chats) if (!chat.name || !chat.kind) chats = openChat(chats, look(chat.id));
    draw();
  };

  // A chat kept open: given its tab (its name and kind looked for again as
  // they load).
  const keep = (id: string | null) => {
    if (!id || !hooked()) return;
    chats = openChat(chats, look(id));
    draw();
    for (const wait of LOOK_AGAIN_MS) setTimeout(sync, wait);
  };
  document.addEventListener(
    "dblclick",
    (event) => {
      const link = event.target instanceof Element ? event.target.closest(CHAT_LINKS) : null;
      if (link) keep(threadIdFromHref(link.getAttribute("href")));
    },
    { capture: true, passive: true },
  );
  // Sending: Enter in the message box with text in it (not while an input
  // method is still composing a word), or its send or like button.
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      const box =
        event.target instanceof Element
          ? event.target.closest('[role="main"] [role="textbox"][contenteditable="true"]')
          : null;
      if (box?.textContent?.trim()) keep(current());
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "click",
    (event) => {
      const button =
        event.target instanceof Element
          ? event.target.closest('[data-chatpane-ui="send"], [data-chatpane-ui="like"]')
          : null;
      if (button) keep(current());
    },
    { capture: true, passive: true },
  );

  // Before the page's own shortcuts (window, capture): Cmd/Ctrl+1–9 for the
  // tabs while they show.
  window.addEventListener(
    "keydown",
    (event) => {
      if (!hooked() || event.altKey || event.shiftKey) return;
      if (!(isMac ? event.metaKey : event.ctrlKey)) return;
      // The list hidden: shown again, with the cursor in its search.
      if (event.key === "k" && root.hasAttribute(LIST_HIDDEN_ATTR)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        root.removeAttribute(LIST_HIDDEN_ATTR);
        toggle?.setAttribute("aria-pressed", "false");
        requestAnimationFrame(() => {
          place();
          if (!focusChatSearch()) setTimeout(focusChatSearch, 100);
        });
        return;
      }
      if (!/^[1-9]$/.test(event.key) || !bar || getComputedStyle(bar).display === "none") return;
      const chat = chats[Number(event.key) - 1];
      if (!chat) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (chat.id !== current()) go(chat.id);
    },
    true,
  );
  // Names and kinds load after the chat does: looked for again, once per
  // chat opened (Facebook also replaces the address within a chat).
  let last: string | null = null;
  const opened = () => {
    sync();
    const id = current();
    if (id === last) return;
    last = id;
    for (const wait of LOOK_AGAIN_MS) setTimeout(sync, wait);
  };

  // Facebook moves between chats through the History API.
  for (const method of ["pushState", "replaceState"] as const) {
    const original = history[method];
    history[method] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const result = original.apply(this, args);
      opened();
      return result;
    };
  }
  window.addEventListener("popstate", opened);
  window.addEventListener("resize", place);
  // A theme turning the marks on or off.
  new MutationObserver(() => {
    last = null;
    opened();
  }).observe(root, { attributes: true, attributeFilter: [HOOKS_ATTR] });
  opened();
}
