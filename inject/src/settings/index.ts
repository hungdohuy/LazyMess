import { formatLocale, settingsText as t, settingsPlural as tn } from "../i18n";
import { invoke, listen } from "./bridge";
import {
  type BrowseState,
  browse,
  catalogThemes,
  FILTER_ORDER,
  type Filter,
  type Sort,
  thirdParty,
  yourThemes,
} from "./gallery";
import { miniature, miniColors, previewMode } from "./miniature";
import type {
  BackdropStatus,
  FoundLink,
  MessengerAccountChange,
  MessengerAccountState,
  MessengerProfile,
  Settings,
  SettingsChange,
  SoundOption,
  SourceInfo,
  Status,
  ThemeInfo,
  WindowEffect,
} from "./native-types";
import { UpdateConsentController, type UpdateUiState } from "./update-consent";

// Injected when the window is built, so the first frame is the whole page.
const BOOT = window.__CHATPANE_SETTINGS_BOOT__!;

const I18N = {
  lang: "en",
  dir: "ltr",
  strings: {},
  languages: [],
  system: "en",
  ...window.__CHATPANE_I18N__,
};
const LOCALE = formatLocale();
const byId = (id: string) => document.getElementById(id)!;
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

byId("tabs").setAttribute("aria-label", t("settings.tab.list_label"));
byId("share").textContent = t("settings.footer.share");
byId("star").textContent = t("shared.growth.star");
byId("reset").textContent = t("settings.footer.reset");
byId("check").textContent = t("settings.update.check");
byId("version").textContent = t("settings.footer.version", { version: BOOT.version }).trim();

// Per-field metadata: [key, label, hint]. Grouping into tabs is below.
const FIELDS = [
  [
    "always_on_top",
    t("settings.general.always_on_top.label"),
    t("settings.general.always_on_top.hint"),
  ],
  [
    "global_hotkey",
    t("settings.general.global_hotkey.label"),
    t("settings.general.global_hotkey.hint"),
  ],
  ["show_tray", t("settings.tray.show_tray.label"), t("settings.tray.show_tray.hint")],
  ["start_to_tray", t("settings.tray.start_to_tray.label"), t("settings.tray.start_to_tray.hint")],
  ["autostart", t("settings.tray.autostart.label"), t("settings.tray.autostart.hint")],
  [
    "hide_on_close",
    t("settings.general.hide_on_close.label"),
    t("settings.general.hide_on_close.hint"),
  ],
  [
    "unread_badge",
    t("settings.notifications.unread_badge.label"),
    t("settings.notifications.unread_badge.hint"),
  ],
  [
    "mute_notifications",
    t("settings.notifications.mute_notifications.label"),
    t("settings.notifications.mute_notifications.hint"),
  ],
  [
    "notification_sound",
    t("settings.notifications.notification_sound.label"),
    t("settings.notifications.notification_sound.hint"),
  ],
  [
    "notify_group_chats",
    t("settings.notifications.notify_group_chats.label"),
    t("settings.notifications.notify_group_chats.hint"),
  ],
  [
    "notify_reactions",
    t("settings.notifications.notify_reactions.label"),
    t("settings.notifications.notify_reactions.hint"),
  ],
  [
    "hide_notification_preview",
    t("settings.notifications.hide_notification_preview.label"),
    t("settings.notifications.hide_notification_preview.hint"),
  ],
  [
    "group_notifications_by_conversation",
    t("settings.notifications.group_by_conversation.label"),
    t("settings.notifications.group_by_conversation.hint"),
  ],
  [
    "clear_notifications_on_view",
    t("settings.notifications.clear_on_view.label"),
    t("settings.notifications.clear_on_view.hint"),
  ],
  [
    "attention_on_message",
    t("settings.notifications.attention.label"),
    t("settings.notifications.attention.hint"),
  ],
  ["hide_names", t("settings.privacy.hide_names.label"), t("settings.privacy.hide_names.hint")],
  [
    "hide_avatars",
    t("settings.privacy.hide_avatars.label"),
    t("settings.privacy.hide_avatars.hint"),
  ],
  [
    "system_emoji",
    t("settings.appearance.system_emoji.label"),
    t("settings.appearance.system_emoji.hint"),
  ],
  [
    "block_typing_indicator",
    t("settings.privacy.block_typing_indicator.label"),
    t("settings.privacy.block_typing_indicator.hint"),
  ],
  [
    "stop_media_autoplay",
    t("settings.general.stop_media_autoplay.label"),
    t("settings.general.stop_media_autoplay.hint"),
  ],
  ["menu_bar_only", t("settings.tray.menu_bar_only.label"), t("settings.tray.menu_bar_only.hint")],
  [
    "hide_menu_bar",
    t("settings.appearance.hide_menu_bar.label"),
    t("settings.appearance.hide_menu_bar.hint"),
  ],
  [
    "hide_on_minimize",
    t("settings.tray.hide_on_minimize.label"),
    t("settings.tray.hide_on_minimize.hint"),
  ],
  [
    "hide_on_focus_loss",
    t("settings.tray.hide_on_focus_loss.label"),
    t("settings.tray.hide_on_focus_loss.hint"),
  ],
  [
    "hide_taskbar_icon",
    t("settings.tray.hide_taskbar_icon.label"),
    t("settings.tray.hide_taskbar_icon.hint"),
  ],
  [
    "automatic_update_checks",
    t("settings.advanced.automatic_update_checks.label"),
    t("settings.advanced.automatic_update_checks.hint"),
  ],
  [
    "hold_failures",
    t("settings.advanced.hold_failures.label"),
    t("settings.advanced.hold_failures.hint"),
  ],
  [
    "focus_composer_on_return",
    t("settings.general.focus_composer_on_return.label"),
    t("settings.general.focus_composer_on_return.hint"),
  ],
  ["spellcheck", t("settings.general.spellcheck.label"), t("settings.general.spellcheck.hint")],
  [
    "block_telemetry",
    t("settings.privacy.block_telemetry.label"),
    t("settings.privacy.block_telemetry.hint"),
  ],
  [
    "strip_link_tracking",
    t("settings.privacy.strip_link_tracking.label"),
    t("settings.privacy.strip_link_tracking.hint"),
  ],
  ["recover_unsent_messages", t("settings.unsent.keep.label"), t("settings.unsent.keep.hint")],
  [
    "send_with_accelerator",
    t("settings.advanced.send_with_accelerator.label"),
    t("settings.advanced.send_with_accelerator.hint"),
  ],
  [
    "multi_instance",
    t("settings.advanced.multi_instance.label"),
    t("settings.advanced.multi_instance.hint"),
  ],
] as const satisfies readonly (readonly [
  Extract<SettingsChange, { value: boolean | null }>["key"] | "notification_sound",
  string,
  string,
])[];
type SwitchKey = Exclude<(typeof FIELDS)[number][0], "notification_sound">;
const FIELD_META = Object.fromEntries(
  FIELDS.map(([k, label, hint]) => [k, { label, hint }]),
) as Record<(typeof FIELDS)[number][0], { label: string; hint: string }>;

// Inline lucide-style icons (no icon dependency).
const ICONS = {
  general:
    '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  appearance:
    '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  window: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
  notifications:
    '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  advanced:
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
};

const IS_MAC = /Mac/.test(navigator.platform || navigator.userAgent);
const IS_WINDOWS = /Win/.test(navigator.platform || navigator.userAgent);
const IS_LINUX = !IS_MAC && !IS_WINDOWS && /Linux/.test(navigator.userAgent);
const runtimeCapabilities = BOOT.capabilities;

// The shared attention setting is a Dock bounce on macOS and a taskbar
// flash on Windows — same setting, per-OS wording (defined here because the
// platform flags are not available yet where FIELDS is built above).
if (IS_WINDOWS) {
  FIELD_META.attention_on_message = {
    label: t("settings.notifications.attention.label_windows"),
    hint: t("settings.notifications.attention.hint_windows"),
  };
}

type CustomRowKey = keyof typeof CUSTOM_ROWS;
type RowKey = SwitchKey | CustomRowKey;
// A tab is a stack of cards, one per group of related settings: each a
// list of fields, or the key of a section that builds its own card. A
// list left empty on this platform draws no card.
type Tab = { id: string; label: string; icon: string; cards: (CustomRowKey | RowKey[])[] };
const TABS: Tab[] = [
  {
    id: "general",
    label: t("settings.tab.general"),
    icon: ICONS.general,
    cards: [
      ["language", "messenger_language"],
      ["spellcheck", "focus_composer_on_return"],
      ["stop_media_autoplay", "download_behavior"],
      ["autostart"],
    ],
  },
  {
    id: "appearance",
    label: t("settings.tab.appearance"),
    icon: ICONS.appearance,
    cards: [
      "theme_section",
      ["accent", "app_font", "font", "system_emoji"],
      ["zoom", "nickname_scope"],
      "app_icon",
    ],
  },
  {
    id: "notifications",
    label: t("settings.tab.notifications"),
    icon: ICONS.notifications,
    cards: [
      ["mute_notifications", "do_not_disturb", "account_notice"],
      ["notification_sound", "hide_notification_preview", "notification_reaction"],
      ["notify_group_chats", "notify_reactions", "muted_conversations"],
      [
        ...(IS_MAC ? (["group_notifications_by_conversation"] as const) : []),
        ...(IS_MAC || IS_WINDOWS
          ? (["clear_notifications_on_view", "attention_on_message"] as const)
          : []),
      ],
      ["unread_badge", "badge_mode"],
      ["test_notification"],
    ],
  },
  {
    id: "account",
    label: t("settings.tab.account"),
    icon: ICONS.account,
    cards: [
      "profile",
      ["active_status", "read_receipts", "account_notice", "block_typing_indicator"],
      ["hide_names", "hide_avatars"],
      ["block_telemetry", "strip_link_tracking"],
      ["recover_unsent_messages", "unsent_retention_days", "unsent_messages_kept"],
    ],
  },
  {
    id: "window",
    label: t("settings.tab.window"),
    icon: ICONS.window,
    cards: [
      [
        "always_on_top",
        "global_hotkey",
        "hide_on_close",
        // Windows: the native menu bar never shows next to LazyMess's
        // window buttons (src-tauri/src/title_bar.rs), so nothing to hide.
        ...(IS_LINUX ? (["hide_menu_bar"] as const) : []),
      ],
      [
        "show_tray",
        ...(IS_MAC || IS_LINUX || IS_WINDOWS ? (["tray_icon_style"] as const) : []),
        ...(IS_MAC ? (["menu_bar_only"] as const) : []),
        ...(IS_WINDOWS ? (["hide_taskbar_icon"] as const) : []),
        "start_to_tray",
      ],
      IS_WINDOWS ? ["hide_on_minimize", "hide_on_focus_loss"] : [],
    ],
  },
  {
    id: "advanced",
    label: t("settings.tab.advanced"),
    icon: ICONS.advanced,
    cards: [
      ["automatic_update_checks", "update_check_hours"],
      ["send_with_accelerator", "multi_instance"],
      ["custom_css"],
      ["open_logs", "hold_failures"],
    ],
  },
];

let activeTab = "general";
try {
  // LazyMess was called Carrier; move the remembered tab to the new key.
  const legacyTab = localStorage.getItem("carrier:settingsTab");
  if (legacyTab !== null) {
    if (localStorage.getItem("chatpane:settingsTab") === null) {
      localStorage.setItem("chatpane:settingsTab", legacyTab);
    }
    localStorage.removeItem("carrier:settingsTab");
  }
  let saved = localStorage.getItem("chatpane:settingsTab");
  // Privacy joined Account, and Tray & Startup became Window & Tray.
  if (saved === "privacy") saved = "account";
  else if (saved === "tray") saved = "window";
  if (saved && TABS.some((tab) => tab.id === saved)) activeTab = saved;
} catch (_) {}

let settings: Settings = BOOT.settings;
// The footer line shows the update state's message (an offered update, the
// debug build's instructions). Other messages replace it, and with
// `clearAfter` they give way to it again.
let updateStatus = "";
let statusTimer: ReturnType<typeof setTimeout> | undefined;
function setStatus(message: string, clearAfter?: number) {
  clearTimeout(statusTimer);
  byId("status").textContent = message || updateStatus;
  if (message && clearAfter) statusTimer = setTimeout(() => setStatus(""), clearAfter);
}

function svgIcon(inner: string) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = inner;
  return svg;
}

// Start on System Startup as the OS reports it ("on", "off" or
// "needs-approval"). Reading it also corrects the stored setting.
let autostartStatus: Status | null = null;
async function readAutostartStatus() {
  try {
    return await invoke("autostart_status");
  } catch (e) {
    console.error(e);
    return null;
  }
}

async function refresh() {
  try {
    const status = await readAutostartStatus();
    const fresh = await invoke("get_settings");
    // Focusing the window runs this between a click's mousedown and
    // mouseup; re-rendering unchanged settings would swap the clicked
    // element out and swallow the click.
    if (status === autostartStatus && JSON.stringify(fresh) === JSON.stringify(settings)) return;
    autostartStatus = status;
    settings = fresh;
    render();
  } catch (e) {
    console.error(e);
  }
}

let pendingSave = Promise.resolve();
function persist(change: SettingsChange) {
  pendingSave = pendingSave.then(() => saveSetting(change));
  return pendingSave;
}

async function saveSetting(change: SettingsChange) {
  try {
    settings = await invoke("update_setting", { change });
    if (change.key === "recover_unsent_messages" || change.key === "unsent_retention_days") {
      void refreshUnsentKept();
    }
    if (change.key === "autostart") {
      autostartStatus = await readAutostartStatus();
      settings = await invoke("get_settings");
    }
    render();
    setStatus(t("settings.status.saved"), 1200);
  } catch (error) {
    setStatus(errorMessage(error));
    console.error(error);
    await refresh();
    // A failed save can leave a control toggled even when the snapshot matches.
    render();
  }
}

// A row's left side: its label and hint.
function rowText(label: string, hint?: string) {
  const text = document.createElement("div");
  text.className = "text";
  const name = document.createElement("div");
  name.className = "label";
  name.textContent = label;
  text.append(name);
  if (hint) {
    const line = document.createElement("div");
    line.className = "hint";
    line.textContent = hint;
    text.append(line);
  }
  return text;
}

// A row with a button on the right.
function buttonRow(
  label: string,
  hint: string,
  buttonText: string,
  onClick: (button: HTMLButtonElement, row: HTMLDivElement) => unknown,
) {
  const row = document.createElement("div");
  row.className = "row";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "secondary";
  btn.textContent = buttonText;
  btn.onclick = () => onClick(btn, row);
  row.append(rowText(label, hint), btn);
  return row;
}

function switchInput(checked: boolean) {
  const input = document.createElement("input");
  input.type = "checkbox";
  input.className = "switch";
  input.setAttribute("role", "switch");
  input.checked = checked;
  return input;
}

// Each option keeps its typed value; DOM strings are only the selection key.
function selectRow<Value extends string | number>(
  current: Value | null | undefined,
  fallback: Value,
  options: readonly (readonly [Value, string])[],
  label: string,
  hint: string,
  disabled: boolean,
  onPick: (value: Value) => unknown,
) {
  const row = el("label", "row");
  const select = document.createElement("select");
  for (const [value, text] of options) {
    const option = el("option", "", text);
    option.value = String(value);
    option.selected = String(current || fallback) === String(value);
    select.append(option);
  }
  select.disabled = disabled;
  select.onchange = () => {
    const option = options.find(([value]) => String(value) === select.value);
    if (option) onPick(option[0]);
  };
  row.append(rowText(label, hint), select);
  return row;
}

// ----- Appearance: theme gallery, accent color, font, app icon -----

let themes: ThemeInfo[] | null = null;
let fonts: string[] | null = null; // installed font families
let themeNotice: { kind: "error" | "ok"; text: string } | null = null; // { kind: "error" | "ok", text }

const ACCENTS = [
  ["#0866ff", t("settings.appearance.accent.blue")],
  ["#8a3ffc", t("settings.appearance.accent.purple")],
  ["#e0427a", t("settings.appearance.accent.pink")],
  ["#e5484d", t("settings.appearance.accent.red")],
  ["#f27a1a", t("settings.appearance.accent.orange")],
  ["#2ea44f", t("settings.appearance.accent.green")],
  ["#0f9d9a", t("settings.appearance.accent.teal")],
] as const;

async function loadThemes() {
  try {
    themes = await invoke("list_themes");
  } catch (e) {
    themes = [];
    console.error(e);
  }
}

function pageIsDark() {
  if (settings.theme === "dark") return true;
  if (settings.theme === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

// An end time in milliseconds: the time today, else the weekday and time.
function untilTime(ms: number) {
  const end = new Date(ms);
  const options: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
  if (end.toDateString() !== new Date().toDateString()) options.weekday = "short";
  return end.toLocaleString(LOCALE, options);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function segmented<Value extends string>(
  label: string,
  options: readonly (readonly [Value, string])[],
  current: Value,
  onPick: (value: Value) => unknown,
) {
  const seg = el("div", "seg");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-label", label);
  for (const [value, text] of options) {
    const b = el("button", "", text);
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(value === current));
    b.onclick = () => value !== current && onPick(value);
    seg.append(b);
  }
  return seg;
}

// A card with a title, and a control on the title's right.
function titledCard(title: string, control?: Node) {
  const card = el("section", "card");
  const head = el("div", "card-head");
  const heading = el("h2", "card-title", title);
  heading.style.margin = "0";
  head.append(heading);
  if (control) head.append(control);
  card.append(head);
  return card;
}

function checkMark() {
  const check = el("span", "check");
  check.innerHTML =
    '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return check;
}

// Catalog themes' screenshots as data URLs, by `<mode>:<id>`, fetched as
// their cards scroll into view; null when a theme has none. A miniature
// stands in until then.
const shots = new Map<string, string | null>();
const shotsWanted: string[] = [];
const shotsLoading = new Set<string>();
const shotObserver =
  "IntersectionObserver" in window
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            shotObserver?.unobserve(entry.target);
            wantShot((entry.target as HTMLElement).dataset.shot!);
          }
        },
        { rootMargin: "200px" },
      )
    : null;

function wantShot(key: string) {
  if (shots.has(key) || shotsLoading.has(key) || shotsWanted.includes(key)) return;
  shotsWanted.push(key);
  void loadShots();
}

// A few at a time, so a long list doesn't queue every request at once.
async function loadShots() {
  while (shotsLoading.size < 3 && shotsWanted.length) {
    const key = shotsWanted.shift()!;
    shotsLoading.add(key);
    const [mode, ...id] = key.split(":");
    try {
      shots.set(
        key,
        await invoke("catalog_theme_preview", { id: id.join(":"), dark: mode === "dark" }),
      );
    } catch (error) {
      shots.set(key, null);
      console.error(error);
    }
    shotsLoading.delete(key);
    const shot = shots.get(key);
    if (shot) {
      for (const box of document.querySelectorAll<HTMLElement>(
        `[data-shot="${CSS.escape(key)}"]`,
      )) {
        box.querySelector(".mini")?.replaceWith(screenshot(shot));
      }
    }
  }
}

// Stop watching previews that are about to be thrown away; the observer would
// otherwise keep each one, and its miniature, until it scrolled into view.
function forgetPreviews(root: ParentNode) {
  if (!shotObserver) return;
  for (const box of root.querySelectorAll("[data-shot]")) shotObserver.unobserve(box);
}

function screenshot(src: string) {
  const img = el("img", "shot");
  img.src = src;
  img.alt = "";
  return img;
}

// A theme's preview: its catalog screenshot once there is one, otherwise a
// miniature Messenger in its colors (miniature.ts). Cards fetch the
// screenshot as they scroll into view, the expanded preview `now`.
function themePreview(theme: ThemeInfo, dark: boolean, now = false) {
  const box = el("span", "preview");
  const key = `${previewMode(theme, dark)}:${theme.id}`;
  const shot = shots.get(key);
  if (shot) {
    box.append(screenshot(shot));
  } else {
    box.append(miniature(miniColors(theme, dark, settings.accent_color)));
    if (theme.source.kind === "catalog" && shot === undefined) {
      box.dataset.shot = key;
      if (shotObserver && !now) shotObserver.observe(box);
      else wantShot(key);
    }
  }
  return box;
}

const ICON_SVG = {
  // A small checkerboard: the theme has a translucent design (#533).
  translucent:
    '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4.5 4.5h3.5V8H4.5zM8 8h3.5v3.5H8z" fill="currentColor"/></svg>',
  expand:
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  grid: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>',
  add: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
};

// The translucent mark after a theme's name, named for screen readers.
function translucentMark() {
  const mark = el("span", "translucent-mark");
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", t("settings.appearance.theme.translucent"));
  mark.title = t("settings.appearance.theme.translucent");
  mark.innerHTML = ICON_SVG.translucent;
  return mark;
}

// Show a dialog over Settings. However it closes (Esc, its close button or
// a click on the backdrop), it goes away at once, and focus goes to `focus`
// after the browser has put it back where it was before the dialog opened,
// which isn't always the control that opened it (WebKit doesn't focus a
// clicked button). Returns the function that closes it.
function showDialog(
  dialog: HTMLDialogElement,
  onClose: () => void,
  focus: () => HTMLElement | null,
) {
  let closed = false;
  let backdrop: HTMLElement | null = null;
  const close = () => {
    if (closed) return;
    closed = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    backdrop?.remove();
    onClose();
    setTimeout(() => focus()?.focus());
  };
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("close", close);
  // A click on the backdrop lands on the dialog itself.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  document.body.append(dialog);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else {
    // WebKit before Safari 15.4 (macOS 10.15 as it shipped) has no <dialog>:
    // show it over the page and a backdrop that takes the clicks, keep Tab
    // inside it, and close it on Esc.
    dialog.setAttribute("open", "");
    dialog.classList.add("no-modal");
    backdrop = el("div", "dialog-backdrop");
    backdrop.onclick = close;
    dialog.before(backdrop);
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
      else if (event.key === "Tab") keepTabInside(dialog, event);
    });
  }
  return close;
}

// Tab and Shift+Tab wrap around inside a dialog shown without showModal().
function keepTabInside(dialog: HTMLElement, event: KeyboardEvent) {
  const stops = [
    ...dialog.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], [tabindex]"),
  ].filter(
    (stop) =>
      stop.tabIndex >= 0 && !stop.hasAttribute("disabled") && stop.getClientRects().length > 0,
  );
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) return;
  const edge = event.shiftKey ? first : last;
  if (document.activeElement === edge || !dialog.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

function closeButton(onClick: () => void) {
  const close = el("button", "dialog-close");
  close.type = "button";
  close.title = t("settings.window.close");
  close.setAttribute("aria-label", close.title);
  close.innerHTML = ICON_SVG.close;
  close.onclick = onClick;
  return close;
}

// Rebuilds part of the page and puts focus back on the control that had it
// (by its data-focus key), so keyboard users keep their place.
function keepFocus(root: HTMLElement, rebuild: () => void) {
  const active = document.activeElement as HTMLElement | null;
  const key = active && root.contains(active) ? active.dataset.focus : undefined;
  rebuild();
  if (key && !root.contains(document.activeElement)) {
    root.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`)?.focus();
  }
}

// Catalog themes being downloaded; their cards say so.
const downloading = new Map<string, { succeeded: boolean }>();

// Use a theme. A catalog theme downloads first (theme_store.rs); like every
// save it waits for the ones before it, so the last click wins.
function chooseTheme(theme: ThemeInfo) {
  if (theme.source.kind !== "catalog") return persist({ key: "color_theme", value: theme.id });
  const queued = downloading.get(theme.id);
  if (queued) {
    // Reuse the download, but keep this click after any intervening saves.
    pendingSave = pendingSave.then(async () => {
      if (queued.succeeded) await saveSetting({ key: "color_theme", value: theme.id });
    });
    return pendingSave;
  }
  const download = { succeeded: false };
  downloading.set(theme.id, download);
  render();
  pendingSave = pendingSave.then(async () => {
    try {
      const chosen = await invoke("choose_catalog_theme", { id: theme.id });
      download.succeeded = true;
      settings = chosen.settings;
      themeNotice = chosen.notice ? { kind: "error", text: chosen.notice } : null;
      setStatus(t("settings.status.saved"), 1200);
    } catch (error) {
      themeNotice = { kind: "error", text: errorMessage(error) };
    }
    downloading.delete(theme.id);
    await loadThemes();
    render();
  });
  return pendingSave;
}

// The line under a card's picture: the name, the translucent mark and,
// for themes that aren't built in, who made it.
function themeName(theme: ThemeInfo) {
  const name = el("span", "name", theme.name);
  if (theme.translucent) name.append(" ", translucentMark());
  if (theme.source.kind !== "builtIn") {
    const from = thirdParty(theme);
    const byline = [
      theme.author
        ? t("settings.appearance.theme.author", { author: theme.author })
        : from
          ? ""
          : t("settings.appearance.theme.added_by_you"),
      from ? t("settings.appearance.theme.from", { source: from }) : "",
    ];
    name.append(" ", el("span", "by", byline.filter(Boolean).join(" · ")));
  }
  return name;
}

// A theme's card: click to use it, with an expand button in its corner.
function themeTile(theme: ThemeInfo, dark: boolean) {
  const tile = el("div", "theme-tile");
  const card = el("button", "theme-card");
  card.type = "button";
  card.setAttribute("role", "radio");
  card.dataset.focus = `card:${theme.id}`;
  const selected = (settings.color_theme || "default") === theme.id;
  card.setAttribute("aria-checked", String(selected));
  const otherMode = !!theme.mode && theme.mode !== (dark ? "dark" : "light");
  if (otherMode || !theme.available) card.classList.add("unavailable");
  // Needs a newer LazyMess: shown and previewable, but it can't be used.
  if (!theme.available) card.setAttribute("aria-disabled", "true");
  const preview = themePreview(theme, dark);
  let state = "";
  if (!theme.available) state = t("settings.appearance.theme.needs_newer");
  else if (downloading.has(theme.id)) state = t("settings.appearance.theme.downloading");
  else if (theme.mode === "dark") state = t("settings.appearance.theme.dark_only");
  else if (theme.mode === "light") state = t("settings.appearance.theme.light_only");
  if (state) preview.append(el("span", "pill", state));
  if (selected) preview.append(checkMark());
  card.append(preview, themeName(theme));
  if (!otherMode) card.title = theme.name;
  else if (theme.mode === "dark")
    card.title = t("settings.appearance.theme.dark_only_title", { name: theme.name });
  else card.title = t("settings.appearance.theme.light_only_title", { name: theme.name });
  card.onclick = () => {
    if (theme.available) void chooseTheme(theme);
  };

  const expand = el("button", "expand");
  expand.type = "button";
  expand.tabIndex = -1;
  expand.dataset.focus = `expand:${theme.id}`;
  expand.title = t("settings.appearance.theme.expand", { name: theme.name });
  expand.setAttribute("aria-label", expand.title);
  expand.innerHTML = ICON_SVG.expand;
  expand.onclick = () => openExpanded(theme, expand);
  tile.append(card, expand);
  return tile;
}

// A grid of theme cards is one radio group with one Tab stop: the arrow
// keys move between cards (choosing one takes Enter or Space, since it
// may download), and Tab goes on to that card's expand button.
function rovingCards(grid: HTMLElement) {
  const cards = [...grid.querySelectorAll<HTMLButtonElement>(".theme-card[role=radio]")];
  if (!cards.length) return;
  const activate = (card: HTMLButtonElement) => {
    for (const other of cards) {
      other.tabIndex = other === card ? 0 : -1;
      other.parentElement!.querySelector<HTMLElement>(".expand")!.tabIndex =
        other === card ? 0 : -1;
    }
  };
  activate(cards.find((card) => card.getAttribute("aria-checked") === "true") ?? cards[0]!);
  grid.addEventListener("focusin", (event) => {
    const card = (event.target as HTMLElement)
      .closest(".theme-tile")
      ?.querySelector<HTMLButtonElement>(".theme-card");
    if (card && cards.includes(card)) activate(card);
  });
  grid.onkeydown = (event) => {
    const at = cards.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const [next, previous] =
      I18N.dir === "rtl" ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
    let target: HTMLButtonElement | undefined;
    if (event.key === next) target = cards[at + 1];
    else if (event.key === previous) target = cards[at - 1];
    else if (event.key === "Home") target = cards[0];
    else if (event.key === "End") target = cards.at(-1);
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      // The nearest card in the row below or above.
      const tile = (card: HTMLButtonElement) => card.parentElement!;
      const here = tile(cards[at]!);
      const rows = [...new Set(cards.map((card) => tile(card).offsetTop))].sort((a, b) => a - b);
      const row = rows[rows.indexOf(here.offsetTop) + (event.key === "ArrowDown" ? 1 : -1)];
      if (row === undefined) return;
      const distance = (card: HTMLButtonElement) =>
        Math.abs(tile(card).offsetLeft - here.offsetLeft);
      target = cards
        .filter((card) => tile(card).offsetTop === row)
        .sort((a, b) => distance(a) - distance(b))[0];
    } else return;
    event.preventDefault();
    target?.focus();
  };
}

function themeGrid(list: readonly ThemeInfo[], dark: boolean, label: string) {
  const grid = el("div", "theme-grid");
  grid.setAttribute("role", "radiogroup");
  grid.setAttribute("aria-label", label);
  for (const theme of list) grid.append(themeTile(theme, dark));
  return grid;
}

function themeNoticeBox() {
  if (!themeNotice) return null;
  const notice = el("div", `notice ${themeNotice.kind}`);
  notice.setAttribute("role", themeNotice.kind === "error" ? "alert" : "status");
  notice.append(el("span", "", themeNotice.text));
  const dismiss = el("button", "link-button", t("settings.appearance.theme.dismiss"));
  dismiss.type = "button";
  dismiss.onclick = () => {
    themeNotice = null;
    render();
  };
  notice.append(dismiss);
  return notice;
}

// ----- The Browse sheet: the catalogs' themes, over Settings -----

const browseState: BrowseState = { query: "", sort: "catalog", filter: "all", source: "" };
// The catalogs themes come from, for the sources menu; read as the sheet opens.
let sources: SourceInfo[] = [];

async function loadSources() {
  try {
    sources = await invoke("list_theme_sources");
  } catch (error) {
    console.error(error);
  }
  renderSheet();
}
// Settings asks for the catalogs' indexes when the gallery first shows and
// whenever the Browse sheet opens; native fetches one only when its copy is
// a day old. One request at a time.
let catalogRefresh: Promise<void> | null = null;
let galleryShown = false;
let catalogsLoading = false;
let catalogError = "";

function refreshCatalogs() {
  catalogRefresh ??= (async () => {
    catalogsLoading = true;
    try {
      await invoke("refresh_theme_catalogs");
      catalogError = "";
    } catch (error) {
      catalogError = errorMessage(error);
    }
    // Read the list again rather than use the returned one, which a download
    // that finished meanwhile may have outdated. Also after an error: other
    // catalogs may have been refreshed.
    await loadThemes();
    catalogsLoading = false;
    catalogRefresh = null;
    render();
  })();
  return catalogRefresh;
}

interface Sheet {
  dialog: HTMLDialogElement;
  search: HTMLInputElement;
  sources: HTMLElement;
  chips: HTMLElement;
  notices: HTMLElement;
  grid: HTMLElement;
  empty: HTMLElement;
}
let sheet: Sheet | null = null;

const FILTER_LABELS: Record<Filter, string> = {
  all: t("settings.appearance.theme.browse.all"),
  both: t("settings.appearance.theme.browse.both"),
  dark: t("settings.appearance.theme.dark_only"),
  translucent: t("settings.appearance.theme.translucent"),
  downloaded: t("settings.appearance.theme.browse.downloaded"),
};

function filterChip(filter: Filter, count: number) {
  const chip = el("button", "chip");
  chip.type = "button";
  chip.dataset.focus = `chip:${filter}`;
  chip.setAttribute("aria-pressed", String(browseState.filter === filter));
  chip.append(el("span", "", FILTER_LABELS[filter]));
  if (filter === "translucent") {
    const mark = el("span", "translucent-mark");
    mark.innerHTML = ICON_SVG.translucent;
    chip.append(mark);
  }
  chip.append(el("span", "count", count.toLocaleString(LOCALE)));
  chip.onclick = () => {
    browseState.filter = filter;
    renderSheet();
  };
  return chip;
}

function openSheet() {
  if (sheet) return;
  const dialog = el("dialog", "sheet");
  dialog.setAttribute("aria-labelledby", "sheet-title");
  const inner = el("div", "sheet-inner");
  const head = el("div", "sheet-head");
  const title = el("h2", "", t("settings.appearance.theme.browse.title"));
  title.id = "sheet-title";
  head.append(
    title,
    closeButton(() => close()),
  );

  const tools = el("div", "sheet-tools");
  const search = el("input", "search");
  search.type = "search";
  search.autocomplete = "off";
  search.spellcheck = false;
  search.value = browseState.query;
  search.oninput = () => {
    browseState.query = search.value;
    renderSheet();
  };
  const sort = el("select");
  sort.setAttribute("aria-label", t("settings.appearance.theme.browse.sort"));
  for (const [value, text] of [
    ["catalog", t("settings.appearance.theme.browse.sort_catalog")],
    ["newest", t("settings.appearance.theme.browse.sort_newest")],
    ["name", t("settings.appearance.theme.browse.sort_name")],
  ] as const) {
    const option = el("option", "", text);
    option.value = value;
    option.selected = browseState.sort === value;
    sort.append(option);
  }
  sort.onchange = () => {
    browseState.sort = sort.value as Sort;
    renderSheet();
  };
  const sourcesBox = el("div", "sources");
  const addLink = el("button", "secondary", t("settings.appearance.theme.browse.add_link"));
  addLink.type = "button";
  addLink.dataset.focus = "add-link";
  addLink.onclick = () => openAddDialog("add-link");
  tools.append(search, sort, sourcesBox, addLink);

  const chips = el("div", "chips");
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", t("settings.appearance.theme.browse.filter"));
  const body = el("div", "sheet-body");
  const notices = el("div");
  const empty = el("p", "sheet-empty");
  empty.setAttribute("role", "status");
  const grid = el("div");
  body.append(notices, grid, empty);
  inner.append(
    head,
    el("p", "sheet-intro", t("settings.appearance.theme.browse.intro")),
    tools,
    chips,
    body,
  );
  dialog.append(inner);
  sheet = { dialog, search, sources: sourcesBox, chips, notices, grid, empty };
  // A click elsewhere closes the sources menu.
  dialog.addEventListener("pointerdown", (event) => {
    if (!sourcesOpen || sourcesBox.contains(event.target as Node)) return;
    // Hide it in place: redrawing would replace what is being clicked.
    sourcesOpen = false;
    sourcesBox.querySelector<HTMLElement>(".sources-menu")!.hidden = true;
    sourcesBox.querySelector(".sources-button")!.setAttribute("aria-expanded", "false");
  });
  renderSheet();
  const close = showDialog(
    dialog,
    () => {
      forgetPreviews(dialog);
      sheet = null;
    },
    () => document.querySelector<HTMLElement>('[data-focus="browse"]'),
  );
  search.focus();
  void refreshCatalogs();
  void loadSources();
}

// The sources menu: show every source's themes or one's, and remove the
// collections added from a link.
let sourcesOpen = false;

async function removeSource(source: SourceInfo) {
  try {
    settings = await invoke("remove_theme_source", { id: source.id });
    if (browseState.source === source.id) browseState.source = "";
    themeNotice = {
      kind: "ok",
      text: t("settings.appearance.theme.browse.removed_source", { name: source.name }),
    };
    await loadThemes();
    await loadSources();
  } catch (error) {
    themeNotice = { kind: "error", text: errorMessage(error) };
  }
  render();
}

function sourcesMenu(box: HTMLElement) {
  const current = sources.find((source) => source.id === browseState.source);
  const button = el(
    "button",
    "sources-button",
    current?.name ?? t("settings.appearance.theme.browse.all_sources"),
  );
  button.type = "button";
  button.dataset.focus = "sources";
  button.setAttribute("aria-expanded", String(sourcesOpen));
  button.setAttribute("aria-controls", "sources-menu");
  button.onclick = () => {
    sourcesOpen = !sourcesOpen;
    renderSheet();
    if (sourcesOpen) box.querySelector<HTMLElement>('.sources-menu [aria-pressed="true"]')?.focus();
  };
  const menu = el("div", "sources-menu");
  menu.id = "sources-menu";
  menu.hidden = !sourcesOpen;
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", t("settings.appearance.theme.browse.sources"));
  const choice = (id: string, name: string) => {
    const pick = el("button", "source-pick", name);
    pick.type = "button";
    pick.dataset.focus = `source:${id}`;
    pick.setAttribute("aria-pressed", String(browseState.source === id));
    pick.onclick = () => {
      browseState.source = id;
      sourcesOpen = false;
      renderSheet();
      box.querySelector<HTMLElement>(".sources-button")?.focus();
    };
    return pick;
  };
  menu.append(choice("", t("settings.appearance.theme.browse.all_sources")));
  for (const source of sources) {
    const row = el("div", "source-row");
    row.append(choice(source.id, source.name));
    if (source.added) {
      const remove = el(
        "button",
        "link-button",
        t("settings.appearance.theme.browse.remove_source"),
      );
      remove.type = "button";
      remove.dataset.focus = `remove:${source.id}`;
      remove.setAttribute(
        "aria-label",
        t("settings.appearance.theme.remove", { name: source.name }),
      );
      remove.onclick = () => removeSource(source);
      row.append(remove);
    }
    menu.append(row);
  }
  // Esc closes the menu, not the sheet.
  box.onkeydown = (event) => {
    if (event.key !== "Escape" || !sourcesOpen) return;
    event.preventDefault();
    event.stopPropagation();
    sourcesOpen = false;
    renderSheet();
    box.querySelector<HTMLElement>(".sources-button")?.focus();
  };
  box.replaceChildren(button, menu);
}

function renderSheet() {
  if (!sheet) return;
  const current = sheet;
  const { total, counts, shown } = browse(themes ?? [], browseState, LOCALE);
  current.search.placeholder = tn("settings.appearance.theme.browse.search", total);
  current.search.setAttribute("aria-label", current.search.placeholder);
  keepFocus(current.dialog, () => {
    sourcesMenu(current.sources);
    current.chips.replaceChildren(
      ...FILTER_ORDER.map((filter) => filterChip(filter, counts[filter])),
    );
    const notices: HTMLElement[] = [];
    if (catalogError) {
      const notice = el("div", "notice error");
      notice.setAttribute("role", "alert");
      notice.append(el("span", "", catalogError));
      notices.push(notice);
    }
    const notice = themeNoticeBox();
    if (notice) notices.push(notice);
    current.notices.replaceChildren(...notices);
    const grid = themeGrid(shown, pageIsDark(), t("settings.appearance.theme.browse.title"));
    forgetPreviews(current.grid);
    current.grid.replaceWith(grid);
    current.grid = grid;
    rovingCards(grid);
  });
  current.empty.hidden = shown.length > 0;
  current.empty.textContent = catalogsLoading
    ? t("settings.appearance.theme.browse.loading")
    : browseState.query.trim()
      ? t("settings.appearance.theme.browse.no_match")
      : t("settings.appearance.theme.browse.empty");
}

// ----- The expanded preview: a bigger picture and what the theme is -----

function openExpanded(theme: ThemeInfo, opener: HTMLElement) {
  // Focus goes back to the expand button, or its replacement after a redraw.
  const container = opener.closest("dialog") ?? byId("rows");
  const key = opener.dataset.focus!;
  let dark = theme.mode ? theme.mode === "dark" : pageIsDark();
  const dialog = el("dialog", "expanded");
  dialog.setAttribute("aria-labelledby", "expanded-title");
  const inner = el("div", "expanded-inner");
  const frame = el("div", "expanded-frame");
  const draw = () => frame.replaceChildren(themePreview(theme, dark, true));
  draw();
  const title = el("h2", "", theme.name);
  title.id = "expanded-title";
  if (theme.translucent) title.append(" ", translucentMark());
  const facts: string[] = [];
  if (theme.source.kind !== "builtIn" && theme.author)
    facts.push(t("settings.appearance.theme.author", { author: theme.author }));
  const from = thirdParty(theme);
  if (from) facts.push(t("settings.appearance.theme.from", { source: from }));
  if (theme.bytes) {
    facts.push(
      new Intl.NumberFormat(LOCALE, {
        style: "unit",
        unit: "kilobyte",
        unitDisplay: "short",
        maximumFractionDigits: 0,
      }).format(Math.max(1, Math.round(theme.bytes / 1024))),
    );
  }
  const text = el("div", "expanded-text");
  text.append(title);
  if (facts.length) text.append(el("p", "expanded-facts", facts.join(" · ")));
  if (theme.description) text.append(el("p", "", theme.description));
  if (theme.translucent) {
    const line = el("p", "expanded-translucent");
    line.append(
      translucentMark(),
      el("span", "", t("settings.appearance.theme.translucent_design")),
    );
    line.firstElementChild!.removeAttribute("role");
    line.firstElementChild!.setAttribute("aria-hidden", "true");
    text.append(line);
  }
  const foot = el("div", "expanded-foot");
  const modes = el("div");
  const drawModes = () => {
    if (theme.mode) {
      modes.replaceChildren(
        el(
          "span",
          "hint",
          theme.mode === "dark"
            ? t("settings.appearance.theme.dark_only")
            : t("settings.appearance.theme.light_only"),
        ),
      );
      return;
    }
    const seg = segmented(
      t("settings.appearance.theme.preview_mode"),
      [
        ["light", t("settings.appearance.theme.mode.light")],
        ["dark", t("settings.appearance.theme.mode.dark")],
      ],
      dark ? "dark" : "light",
      (value) => {
        dark = value === "dark";
        draw();
        drawModes();
        modes.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
      },
    );
    modes.replaceChildren(seg);
  };
  drawModes();
  const use = el("button", "action", t("settings.appearance.theme.use"));
  use.type = "button";
  use.disabled = !theme.available;
  if (!theme.available) use.textContent = t("settings.appearance.theme.needs_newer");
  use.onclick = () => {
    close();
    void chooseTheme(theme);
  };
  foot.append(modes, use);
  inner.append(
    closeButton(() => close()),
    frame,
    text,
    foot,
  );
  dialog.append(inner);
  const close = showDialog(
    dialog,
    () => {},
    () =>
      opener.isConnected
        ? opener
        : container.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`),
  );
  (use.disabled ? inner.querySelector<HTMLElement>(".dialog-close") : use)?.focus();
}

// ----- Add a theme: from a link, or a file -----

// Paste a link, see what it holds, then add it: a theme, or a collection
// whose themes join the Browse sheet (theme_links.rs).
function openAddDialog(opener: string) {
  const container = sheet?.dialog ?? byId("rows");
  const dialog = el("dialog", "add-dialog");
  dialog.setAttribute("aria-labelledby", "add-title");
  const inner = el("div", "add-inner");
  const title = el("h2", "", t("settings.appearance.theme.link.title"));
  title.id = "add-title";
  const input = el("input", "link-input");
  input.type = "url";
  // Links read left to right in every language.
  input.dir = "ltr";
  input.placeholder = "https://github.com/…";
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", t("settings.appearance.theme.link.label"));
  const result = el("div", "add-result");
  result.setAttribute("role", "status");
  const file = el("button", "link-button", t("settings.appearance.theme.link.file"));
  file.type = "button";
  file.onclick = () => {
    close();
    void addTheme();
  };
  const cancel = el("button", "secondary", t("settings.appearance.theme.link.cancel"));
  cancel.type = "button";
  cancel.onclick = () => close();
  const add = el("button", "action", t("settings.appearance.theme.link.add_theme"));
  add.type = "button";
  add.disabled = true;
  const foot = el("div", "add-foot");
  const buttons = el("div", "row-controls");
  buttons.append(cancel, add);
  foot.append(file, buttons);
  inner.append(
    title,
    el("p", "add-intro", t("settings.appearance.theme.link.intro")),
    input,
    result,
    el("p", "add-note", t("settings.appearance.theme.link.note")),
    foot,
  );
  dialog.append(inner);

  // What the link holds, once native has looked; stale answers are dropped.
  let found: { link: string; what: FoundLink } | null = null;
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const showError = (message: string) => {
    const notice = el("div", "notice error");
    notice.append(el("span", "", message));
    result.replaceChildren(notice);
  };
  const look = async () => {
    clearTimeout(timer);
    const link = input.value.trim();
    if (link === found?.link) return;
    found = null;
    add.disabled = true;
    if (!link) {
      result.replaceChildren();
      return;
    }
    const ask = ++asked;
    result.replaceChildren(el("p", "hint", t("settings.appearance.theme.link.looking")));
    try {
      const what = await invoke("inspect_theme_link", { link });
      if (ask !== asked) return;
      found = { link, what };
      result.replaceChildren(foundBox(what));
      add.textContent =
        what.kind === "collection"
          ? t("settings.appearance.theme.link.add_collection")
          : t("settings.appearance.theme.link.add_theme");
      add.disabled = false;
    } catch (error) {
      if (ask === asked) showError(errorMessage(error));
    }
  };
  const addLink = async () => {
    // Only what the dialog shows for the link in the field.
    if (!found || found.link !== input.value.trim()) return;
    const { link } = found;
    add.disabled = true;
    input.disabled = true;
    try {
      const added = await invoke("add_theme_link", { link });
      // Closed while adding: what was added is kept, and nothing else changes.
      if (closed) {
        await loadThemes();
        render();
        return;
      }
      close();
      if (added.kind === "theme") {
        await loadThemes();
        themeNotice = {
          kind: "ok",
          text: t("settings.appearance.theme.link.added_theme", { name: added.name }),
        };
        await persist({ key: "color_theme", value: added.id });
        return;
      }
      themeNotice = {
        kind: "ok",
        text: t("settings.appearance.theme.link.added_collection", { name: added.name }),
      };
      await loadThemes();
      // Show the collection's themes.
      Object.assign(browseState, { source: added.id, query: "", filter: "all" });
      if (sheet) {
        sheet.search.value = "";
        await loadSources();
      } else openSheet();
      render();
    } catch (error) {
      if (closed) {
        themeNotice = { kind: "error", text: errorMessage(error) };
        render();
        return;
      }
      showError(errorMessage(error));
      input.disabled = false;
      add.disabled = false;
    }
  };
  input.oninput = () => {
    // What was found was for the old text, and so is any answer on its way.
    asked += 1;
    found = null;
    add.disabled = true;
    result.replaceChildren();
    clearTimeout(timer);
    timer = setTimeout(look, 600);
  };
  input.onkeydown = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (found?.link === input.value.trim()) void addLink();
    else void look();
  };
  add.onclick = addLink;
  const close = showDialog(
    dialog,
    () => {
      closed = true;
      clearTimeout(timer);
    },
    () => container.querySelector<HTMLElement>(`[data-focus="${CSS.escape(opener)}"]`),
  );
  input.focus();
}

// What a link holds: its kind, where it is from, and a few previews.
function foundBox(what: FoundLink) {
  const box = el("div", "found");
  const head = el("p", "found-head");
  head.append(
    el(
      "b",
      "",
      what.kind === "collection"
        ? t("settings.appearance.theme.link.collection")
        : t("settings.appearance.theme.link.theme"),
    ),
  );
  const facts = [what.source];
  if (what.kind === "collection")
    facts.push(tn("settings.appearance.theme.link.count", what.count));
  for (const fact of facts) head.append(" · ", el("span", "", fact));
  const previews = el("div", "found-previews");
  const dark = pageIsDark();
  for (const theme of what.kind === "collection" ? what.themes : [what.theme]) {
    const item = el("figure", "found-theme");
    const preview = el("span", "preview");
    preview.append(miniature(miniColors(theme, dark, settings.accent_color)));
    item.append(preview, el("figcaption", "", theme.name));
    previews.append(item);
  }
  box.append(head, previews);
  return box;
}

async function addTheme() {
  try {
    const id = await invoke("add_theme");
    if (!id) return;
    await loadThemes();
    const added = themes?.find((theme) => theme.id === id);
    themeNotice = {
      kind: "ok",
      text: added
        ? t("settings.appearance.theme.added", { name: added.name })
        : t("settings.appearance.theme.added_unnamed"),
    };
    await persist({ key: "color_theme", value: id });
  } catch (e) {
    themeNotice = { kind: "error", text: errorMessage(e) };
    render();
  }
}

async function removeTheme(theme: ThemeInfo) {
  try {
    await invoke("remove_theme", { id: theme.id });
    await loadThemes();
    themeNotice = {
      kind: "ok",
      text: t("settings.appearance.theme.removed", { name: theme.name }),
    };
    if ((settings.color_theme || "default") === theme.id)
      await persist({ key: "color_theme", value: "default" });
    else render();
  } catch (e) {
    themeNotice = { kind: "error", text: errorMessage(e) };
    render();
  }
}

function browseCard(more: number) {
  const card = el("button", "theme-card theme-browse");
  card.type = "button";
  card.dataset.focus = "browse";
  const box = el("span", "preview");
  if (more > 0) {
    box.append(
      el("span", "count", more.toLocaleString(LOCALE)),
      el("span", "", tn("settings.appearance.theme.more_themes", more)),
    );
  } else {
    box.innerHTML = ICON_SVG.grid;
  }
  card.append(box, el("span", "name", t("settings.appearance.theme.browse")));
  card.onclick = openSheet;
  return card;
}

// ----- Translucent window (#531): the switch and the Windows effect -----

// What the system can show; native code sends changes (backdrop.rs).
let backdrop: BackdropStatus = BOOT.backdrop;

// Microsoft's names for its materials, the same in every language.
const EFFECT_NAMES: Record<WindowEffect, string> = {
  mica: "Mica",
  mica_alt: "Mica Alt",
  acrylic: "Acrylic",
};

// Stands in for `{icon}` in a hint until the translucent mark takes its place.
const MARK = "\u0000";

// A hint with the translucent mark where its text has MARK.
function markedHint(text: string) {
  const hint = el("div", "hint");
  text.split(MARK).forEach((part, at) => {
    if (at) hint.append(translucentMark());
    hint.append(part);
  });
  return hint;
}

// Why the switch can't make windows translucent now: the system first, then
// the selected theme (backdrop.rs decides the same way). A failed effect
// leaves the switch usable, since turning it off and on again tries again.
function translucentBlocker(selected: ThemeInfo | undefined) {
  const system = {
    transparency_off: IS_MAC
      ? t("settings.appearance.translucent.transparency_off_mac")
      : t("settings.appearance.translucent.transparency_off_windows"),
    system_too_old: IS_MAC
      ? t("settings.appearance.translucent.too_old_mac")
      : t("settings.appearance.translucent.too_old_windows"),
    x11: t("settings.appearance.translucent.x11"),
    no_blur: t("settings.appearance.translucent.no_blur"),
    unsupported: t("settings.appearance.translucent.unsupported"),
  };
  const reason = backdrop.unavailable;
  if (reason && reason !== "failed") return { hint: system[reason], blocks: true };
  // The chosen theme's file is gone (removed outside LazyMess, or a catalog
  // theme no longer downloaded): Messenger's own look shows, solid.
  if (!selected?.downloaded) {
    return { hint: t("settings.appearance.translucent.hint", { icon: MARK }), blocks: true };
  }
  if (!selected.translucent) {
    const name = selected.name;
    return {
      hint: t("settings.appearance.translucent.no_design", { name, icon: MARK }),
      blocks: true,
    };
  }
  // A theme limited to light or dark doesn't apply in the other mode.
  if (selected.mode && selected.mode !== (pageIsDark() ? "dark" : "light")) {
    const name = selected.name;
    const only =
      selected.mode === "dark"
        ? t("settings.appearance.theme.dark_only_title", { name })
        : t("settings.appearance.theme.light_only_title", { name });
    return { hint: only, blocks: true };
  }
  if (reason === "failed")
    return { hint: t("settings.appearance.translucent.failed"), blocks: false };
  return null;
}

function translucentRows(selected: ThemeInfo | undefined) {
  const blocker = translucentBlocker(selected);
  const blocked = !!blocker?.blocks;
  const row = el("label", "row");
  // Shown off while it can't apply; the setting itself stays on.
  const input = switchInput(settings.translucent_window && !blocked);
  input.disabled = blocked;
  input.dataset.focus = "translucent";
  input.onchange = () => persist({ key: "translucent_window", value: input.checked });
  const text = rowText(t("settings.appearance.translucent.label"));
  text.append(
    markedHint(blocker?.hint ?? t("settings.appearance.translucent.hint", { icon: MARK })),
  );
  row.append(text, input);
  // Windows 11 offers a choice; elsewhere the system has one effect.
  if (backdrop.effects.length < 2) return [row];
  const effect = selectRow(
    settings.window_effect,
    backdrop.effects[0]!,
    backdrop.effects.map((value) => [value, EFFECT_NAMES[value]] as const),
    t("settings.appearance.translucent.effect.label"),
    t("settings.appearance.translucent.effect.hint"),
    blocked || !settings.translucent_window,
    (value) => persist({ key: "window_effect", value }),
  );
  effect.querySelector("select")!.dataset.focus = "effect";
  return [row, effect];
}

function themeSection() {
  const wrap = titledCard(
    t("settings.appearance.theme.title"),
    segmented(
      t("settings.appearance.theme.mode_label"),
      [
        ["system", t("settings.appearance.theme.mode.system")],
        ["light", t("settings.appearance.theme.mode.light")],
        ["dark", t("settings.appearance.theme.mode.dark")],
      ],
      settings.theme,
      (value) => persist({ key: "theme", value }),
    ),
  );
  if (!themes) {
    loadThemes().then(render);
    return wrap;
  }
  // The Browse card's count comes from the catalogs' indexes.
  if (!galleryShown) {
    galleryShown = true;
    void refreshCatalogs();
  }
  const dark = pageIsDark();
  const selected = themes.find((theme) => theme.id === (settings.color_theme || "default"));

  // Your themes; the catalog is one click away in the Browse sheet.
  const grid = themeGrid(yourThemes(themes, LOCALE), dark, t("settings.appearance.theme.title"));
  const more = catalogThemes(themes).filter((theme) => !theme.downloaded).length;
  grid.append(browseCard(more));
  const add = el("button", "theme-card theme-add");
  add.type = "button";
  add.dataset.focus = "add";
  const addPreview = el("span", "preview");
  addPreview.innerHTML = ICON_SVG.add;
  addPreview.append(el("span", "", t("settings.appearance.theme.add_theme")));
  add.append(addPreview);
  add.onclick = () => openAddDialog(add.dataset.focus!);
  grid.append(add);
  rovingCards(grid);

  const links = el("div", "theme-links");
  const folder = el("button", "link-button", t("settings.appearance.theme.open_folder"));
  folder.type = "button";
  folder.onclick = () => invoke("open_themes_folder").catch((e) => setStatus(String(e)));
  links.append(folder);
  const guide = el("button", "link-button", t("settings.appearance.theme.guide"));
  guide.type = "button";
  guide.onclick = () => invoke("open_theme_guide").catch((e) => setStatus(String(e)));
  links.append(guide);
  if (selected?.downloaded && selected.source.kind !== "builtIn") {
    const remove = el(
      "button",
      "link-button",
      t("settings.appearance.theme.remove", { name: selected.name }),
    );
    remove.type = "button";
    remove.onclick = () => removeTheme(selected);
    links.append(remove);
  }
  links.append(el("span", "hint", t("settings.appearance.theme.custom_css_note")));
  wrap.append(grid, ...translucentRows(selected), links);
  const notice = themeNoticeBox();
  if (notice) wrap.append(notice);
  return wrap;
}

function accentPicker() {
  const box = el("div", "row");
  const row = el("div", "swatches");
  row.setAttribute("role", "radiogroup");
  row.setAttribute("aria-label", t("settings.appearance.accent.label"));
  const current = (settings.accent_color || "").toLowerCase();
  const swatch = (className: string, color: string, name: string, value: string) => {
    const b = el("button", `swatch ${className}`);
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", name);
    b.title = name;
    if (color) b.style.background = color;
    b.setAttribute("aria-checked", String(value === current));
    b.onclick = () => persist({ key: "accent_color", value: value });
    return b;
  };
  row.append(swatch("theme-accent", "", t("settings.appearance.accent.theme"), ""));
  for (const [color, name] of ACCENTS) row.append(swatch("", color, name, color));
  const isCustom = current && !ACCENTS.some(([color]) => color === current);
  const custom = swatch(
    "custom",
    isCustom ? current : "",
    t("settings.appearance.accent.custom"),
    isCustom ? current : "custom",
  );
  const input = document.createElement("input");
  input.type = "color";
  input.value = current || "#0866ff";
  input.hidden = true;
  input.onchange = () => persist({ key: "accent_color", value: input.value.toLowerCase() });
  custom.onclick = () => input.click();
  row.append(custom, input);
  box.append(
    rowText(t("settings.appearance.accent.label"), t("settings.appearance.accent.hint")),
    row,
  );
  return box;
}

// A font row: the first choice, empty, follows the theme (the message font
// follows the app font first).
function appFontPicker() {
  return fontRow(
    "app_font",
    t("settings.appearance.app_font.label"),
    t("settings.appearance.app_font.hint"),
  );
}

function fontPicker() {
  return fontRow(
    "message_font",
    t("settings.appearance.font.label"),
    t("settings.appearance.font.hint"),
  );
}

function fontRow(key: "message_font" | "app_font", label: string, hint: string) {
  const box = el("label", "row");
  const select = document.createElement("select");
  select.setAttribute("aria-label", label);
  const current = settings[key] || "";
  const options: [string, string][] = [["", t("settings.appearance.font.follow_theme")]];
  for (const family of fonts || []) options.push([family, family]);
  if (current && !(fonts || []).includes(current)) options.push([current, current]);
  for (const [value, text] of options) {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = text;
    o.selected = value === current;
    select.append(o);
  }
  if (!fonts) {
    fonts = [];
    invoke("list_fonts")
      .then((list) => {
        fonts = list;
        render();
      })
      .catch((e) => console.error(e));
  }
  select.onchange = () => persist({ key, value: select.value });
  box.append(rowText(label, hint), select);
  return box;
}

const APP_ICONS = [
  ["color-light", t("settings.appearance.app_icon.color")],
  ["color-dark", t("settings.appearance.app_icon.color_dark")],
  ["mono-light", t("settings.appearance.app_icon.mono")],
  ["mono-dark", t("settings.appearance.app_icon.mono_dark")],
] as const;

// One row of icon tiles; picking one saves it to `key`.
function iconTiles(key: "app_icon" | "app_icon_dark", label: string) {
  const tiles = el("div", "icon-tiles");
  tiles.setAttribute("role", "radiogroup");
  tiles.setAttribute("aria-label", label);
  for (const [icon, name] of APP_ICONS) {
    const tile = el("button", "icon-tile");
    tile.type = "button";
    tile.setAttribute("role", "radio");
    tile.setAttribute("aria-checked", String(settings[key] === icon));
    const img = document.createElement("img");
    img.src = `app-icons/${icon}.png`;
    img.alt = "";
    tile.append(img, el("span", "", name));
    tile.onclick = () => persist({ key, value: icon });
    tiles.append(tile);
  }
  return tiles;
}

// The icon you pick is the icon you get. With a different icon in dark
// mode, each mode has its own row; any pair works.
function appIconSection() {
  const card = el("section", "card");
  const body = el("div", "icon-card");
  const left = el("div");
  const title = el("h2", "card-title", t("settings.appearance.app_icon.title"));
  title.style.margin = "0";
  const toggle = el("label", "icon-switch");
  const perMode = !!settings.app_icon_dark;
  const input = switchInput(perMode);
  // Turning it on starts dark mode at the picked icon's dark version.
  input.onchange = () => persist({ key: "app_icon_dark_mode", value: input.checked });
  toggle.append(input, el("span", "", t("settings.appearance.app_icon.per_mode")));
  left.append(title, toggle);

  const rows = el("div", "icon-rows");
  if (perMode) {
    rows.append(
      el("div", "mode", t("settings.appearance.app_icon.light_mode")),
      iconTiles("app_icon", t("settings.appearance.app_icon.light_label")),
    );
    rows.append(
      el("div", "mode", t("settings.appearance.app_icon.dark_mode")),
      iconTiles("app_icon_dark", t("settings.appearance.app_icon.dark_label")),
    );
  } else {
    rows.append(iconTiles("app_icon", t("settings.appearance.app_icon.title")));
  }
  body.append(left, rows);
  card.append(body);
  if (IS_LINUX) {
    card.append(el("div", "section-hint", t("settings.appearance.app_icon.linux_hint")));
  }
  return card;
}

// Page zoom — the same 10% steps as the Cmd/Ctrl+−/=/0 keyboard zoom
// (30–200%). A hand-edited off-step value is shown as an extra option so
// the select never displays a wrong level.
function zoomRow() {
  const percent = new Intl.NumberFormat(LOCALE, { style: "percent" });
  const options: [number, string][] = [];
  for (let z = 30; z <= 200; z += 10) options.push([z, percent.format(z / 100)]);
  const current = Number(settings.zoom) || 100;
  if (!options.some(([v]) => Number(v) === current)) {
    options.push([current, percent.format(current / 100)]);
    options.sort((a, b) => Number(a[0]) - Number(b[0]));
  }
  return selectRow(
    settings.zoom,
    100,
    options,
    t("settings.appearance.zoom.label"),
    t("settings.appearance.zoom.hint"),
    false,
    (value) => persist({ key: "zoom", value }),
  );
}

// Muted conversations: a three-way policy. Older installs only have the
// on/off switch, which maps to "ignore" (on) or "include" (off).
function mutedConversationsRow() {
  const current =
    settings.muted_conversations ||
    (settings.ignore_muted_conversations === false ? "include" : "ignore");
  return selectRow(
    settings.muted_conversations,
    current,
    [
      ["ignore", t("settings.notifications.muted_conversations.ignore")],
      ["badge", t("settings.notifications.muted_conversations.badge")],
      ["include", t("settings.notifications.muted_conversations.include")],
    ],
    t("settings.notifications.muted_conversations.label"),
    t("settings.notifications.muted_conversations.hint"),
    false,
    (value) => persist({ key: "muted_conversations", value }),
  );
}

// Notification sound: Off, the system default, the OS's own sounds and
// the ones added with Choose file… (Ref #363, #446).
let sounds: SoundOption[] | null = null; // [{ label, sound }] from the backend, read once per window
const soundValue = (sound: import("./native-types").NotificationSound) => JSON.stringify(sound);
function notificationSoundRow() {
  const row = el("div", "row");
  const select = document.createElement("select");
  select.id = "message-sound";
  select.setAttribute("aria-label", t("settings.notifications.notification_sound.label"));
  const current =
    settings.notification_sound_choice ??
    (settings.notification_sound === false ? "off" : "default");
  const options: [import("./native-types").NotificationSound | "choose", string][] = [
    ["off", t("settings.notifications.notification_sound.off")],
    ["default", t("settings.notifications.notification_sound.default")],
    ["messenger", t("settings.notifications.notification_sound.messenger")],
  ];
  for (const { label, sound } of sounds || []) options.push([sound, label]);
  options.push(["choose", t("settings.notifications.notification_sound.choose")]);
  for (const [sound, label] of options) {
    const o = document.createElement("option");
    o.value = sound === "choose" ? "choose" : soundValue(sound);
    o.textContent = label;
    select.append(o);
  }
  // A saved sound that has gone plays the system default.
  select.value = soundValue(current);
  if (select.value !== soundValue(current)) select.value = soundValue("default");
  const shown = select.value;
  const selectedSound = () => {
    const choice = options.find(
      ([sound]) => sound !== "choose" && soundValue(sound) === select.value,
    )?.[0];
    return choice && choice !== "choose" ? choice : null;
  };
  if (!sounds) {
    sounds = [];
    invoke("notification_sounds")
      .then((list) => {
        sounds = list;
        render();
      })
      .catch((e) => console.error(e));
  }
  select.onchange = async () => {
    if (select.value !== "choose") {
      const sound = selectedSound();
      if (sound === "messenger") {
        // Copy Messenger's sound from its page first; keep the current
        // sound when that fails.
        select.disabled = true;
        try {
          await invoke("copy_messenger_sound");
        } catch (e) {
          select.value = shown;
          select.disabled = false;
          setStatus(errorMessage(e));
          return;
        }
      }
      if (sound) await persist({ key: "notification_sound_choice", value: sound });
      return;
    }
    select.value = shown;
    try {
      const picked = await invoke("choose_notification_sound");
      if (!picked) return;
      sounds = null; // list the added sound
      await persist({ key: "notification_sound_choice", value: picked });
    } catch (e) {
      setStatus(errorMessage(e));
    }
  };
  const preview = el("button", "secondary", t("settings.notifications.notification_sound.preview"));
  preview.type = "button";
  preview.disabled = shown === soundValue("off");
  preview.onclick = () => {
    const sound = selectedSound();
    if (sound)
      invoke("preview_notification_sound", { sound }).catch((e) => setStatus(errorMessage(e)));
  };
  const controls = el("div", "row-controls");
  controls.append(select, preview);
  const { label, hint } = FIELD_META.notification_sound;
  row.append(rowText(label, hint), controls);
  return row;
}

// The reaction a notification's React button adds: Messenger's defaults.
function notificationReactionRow() {
  return selectRow(
    settings.notification_reaction,
    "👍",
    [
      ["👍", "👍"],
      ["\u2764", "\u2764\ufe0f"],
      ["😆", "😆"],
      ["😮", "😮"],
      ["😢", "😢"],
      ["😡", "😡"],
    ],
    t("settings.notifications.notification_reaction.label"),
    t("settings.notifications.notification_reaction.hint"),
    false,
    (value) => persist({ key: "notification_reaction", value }),
  );
}

// How often automatic update checks run; only meaningful while they are on.
function updateCheckHoursRow() {
  return selectRow(
    settings.update_check_hours,
    4,
    [
      [1, t("settings.advanced.update_check_hours.hourly")],
      [4, t("settings.advanced.update_check_hours.four_hours")],
      [24, t("settings.advanced.update_check_hours.daily")],
    ],
    t("settings.advanced.update_check_hours.label"),
    t("settings.advanced.update_check_hours.hint"),
    !settings.automatic_update_checks || !runtimeCapabilities.automaticUpdateChecks,
    (value) => persist({ key: "update_check_hours", value }),
  );
}

// How long kept unsent messages stay. Mirrors RETENTION_DAYS in
// src-tauri/src/unsent_messages.rs.
function unsentRetentionRow() {
  return selectRow(
    settings.unsent_retention_days,
    7,
    [
      [7, t("settings.unsent.retention.week")],
      [30, t("settings.unsent.retention.month")],
    ],
    t("settings.unsent.retention.label"),
    t("settings.unsent.retention.hint"),
    !settings.recover_unsent_messages,
    (value) => persist({ key: "unsent_retention_days", value }),
  );
}

// How many unsent messages are kept, read when the Account tab shows.
let unsentKept: number | null = null;
// The row on screen, updated in place: redrawing the tab when the count
// arrives could swallow a click on another control (see refresh()).
let unsentKeptRowShown: HTMLDivElement | null = null;
async function refreshUnsentKept() {
  try {
    unsentKept = await invoke("unsent_messages_count");
  } catch (error) {
    console.error(error);
    unsentKept = null;
  }
  if (unsentKeptRowShown) showUnsentKept(unsentKeptRowShown);
}

function showUnsentKept(row: HTMLDivElement) {
  row.querySelector(".hint")!.textContent =
    unsentKept === null
      ? t("settings.unsent.kept.hint")
      : unsentKept === 0
        ? t("settings.unsent.kept.none")
        : t("settings.unsent.kept.count", { count: unsentKept });
  row.querySelector("button")!.disabled = !settings.recover_unsent_messages || unsentKept === 0;
}

function unsentKeptRow() {
  const row = buttonRow(
    t("settings.unsent.kept.label"),
    t("settings.unsent.kept.hint"),
    t("settings.unsent.kept.delete"),
    async (button) => {
      button.disabled = true;
      try {
        if (await invoke("delete_unsent_messages")) {
          setStatus(t("settings.unsent.kept.deleted"), 2000);
        }
      } catch (error) {
        setStatus(errorMessage(error));
      }
      await refreshUnsentKept();
    },
  );
  showUnsentKept(row);
  unsentKeptRowShown = row;
  return row;
}

// Badge counts mode — only meaningful while the unread badge is on.
function badgeModeRow() {
  return selectRow(
    settings.badge_mode,
    "messages",
    [
      ["messages", t("settings.notifications.badge_mode.messages")],
      ["conversations", t("settings.notifications.badge_mode.conversations")],
      ["dot", t("settings.notifications.badge_mode.dot")],
    ],
    t("settings.notifications.badge_mode.label"),
    t("settings.notifications.badge_mode.hint"),
    !settings.unread_badge,
    (value) => persist({ key: "badge_mode", value }),
  );
}

function downloadBehaviorRow() {
  return selectRow(
    settings.download_behavior,
    "downloads",
    [
      ["downloads", t("settings.general.download_behavior.downloads")],
      ["ask", t("settings.general.download_behavior.ask")],
    ],
    t("settings.general.download_behavior.label"),
    t("settings.general.download_behavior.hint"),
    false,
    (value) => persist({ key: "download_behavior", value }),
  );
}

// LazyMess's own language. It is chosen at launch, so a choice that
// resolves to another language than the running one offers a restart.
function languageRow() {
  const current = settings.language || "system";
  const system = I18N.languages.find(({ code }) => code === I18N.system);
  const select = document.createElement("select");
  select.setAttribute("aria-label", t("settings.general.language.label"));
  const options: [string, string][] = [
    [
      "system",
      t("settings.general.language.system", { language: system ? system.name : I18N.system }),
    ],
  ];
  for (const { code, name } of I18N.languages) options.push([code, name]);
  for (const [value, text] of options) {
    const o = el("option", "", text);
    o.value = value;
    if (value !== "system") o.lang = value;
    o.selected = value === current;
    select.append(o);
  }
  select.onchange = () => persist({ key: "language", value: select.value });
  const controls = el("div", "row-controls");
  controls.append(select);
  const pending = (current === "system" ? I18N.system : current) !== I18N.lang;
  if (pending) {
    const restart = el("button", "secondary", t("settings.general.language.restart"));
    restart.type = "button";
    restart.onclick = () => invoke("restart_app").catch((e) => setStatus(errorMessage(e)));
    controls.append(restart);
  }
  const hint = pending
    ? t("settings.general.language.restart_hint")
    : t("settings.general.language.hint");
  const row = el("div", "row");
  row.append(rowText(t("settings.general.language.label"), hint), controls);
  return row;
}

// Messenger's own language is the Facebook account's, changed only in
// Facebook's settings. Rust opens them and reloads Messenger after.
function messengerLanguageRow() {
  return markSynced(
    buttonRow(
      t("settings.general.messenger_language.label"),
      t("settings.general.messenger_language.hint"),
      t("settings.general.messenger_language.change"),
      () => invoke("open_facebook_language").catch((e) => setStatus(errorMessage(e))),
    ),
  );
}

function trayIconStyleRow() {
  return selectRow(
    settings.tray_icon_style,
    "color",
    [
      ["color", t("settings.tray.tray_icon_style.color")],
      ["symbolic", t("settings.tray.tray_icon_style.symbolic")],
    ],
    t("settings.tray.tray_icon_style.label"),
    IS_MAC ? t("settings.tray.tray_icon_style.hint_mac") : t("settings.tray.tray_icon_style.hint"),
    false,
    (value) => persist({ key: "tray_icon_style", value }),
  );
}

function nicknameScope(current: Partial<Settings>): NonNullable<Settings["nickname_scope"]> {
  return (
    current.nickname_scope ||
    (current.show_nicknames === false ? "off" : current.nicknames_group_only ? "groups" : "all")
  );
}

// `nickname_scope` names where nicknames still show.
function nicknameRow() {
  return selectRow(
    settings.nickname_scope,
    nicknameScope(settings),
    [
      ["all", t("settings.appearance.nickname_scope.all")],
      ["groups", t("settings.appearance.nickname_scope.groups")],
      ["direct", t("settings.appearance.nickname_scope.direct")],
      ["off", t("settings.appearance.nickname_scope.off")],
    ],
    t("settings.appearance.nickname_scope.label"),
    t("settings.appearance.nickname_scope.hint"),
    false,
    (value) => persist({ key: "nickname_scope", value }),
  );
}

function switchRow(key: SwitchKey) {
  const meta = FIELD_META[key];
  const row = document.createElement("label");
  row.className = "row";
  // Hide Names / Hide Avatars fall back to the older combined switch.
  const cb = switchInput(
    key === "hide_names" || key === "hide_avatars"
      ? (settings[key] ?? settings.hide_names_avatars) === true
      : !!settings[key],
  );
  const trayRequired =
    IS_WINDOWS &&
    (settings.hide_on_minimize || settings.hide_on_focus_loss || settings.hide_taskbar_icon);
  const runtimeUnavailable =
    (key === "multi_instance" && !runtimeCapabilities.multiInstance) ||
    (key === "autostart" && !runtimeCapabilities.autostart) ||
    (key === "automatic_update_checks" && !runtimeCapabilities.automaticUpdateChecks);
  if ((key === "show_tray" && trayRequired) || runtimeUnavailable) {
    cb.disabled = true;
  }
  // FIELDS is restricted to boolean wire variants; TypeScript cannot keep
  // the discriminant correlated when the key is a union.
  cb.onchange = () => persist({ key, value: cb.checked } as SettingsChange);
  let hint = meta.hint;
  const pausedUntil = settings.notifications_paused_until;
  if (key === "mute_notifications" && typeof pausedUntil === "number" && pausedUntil > Date.now()) {
    hint = t("settings.notifications.mute_notifications.paused", { time: untilTime(pausedUntil) });
  } else if (key === "show_tray" && trayRequired) {
    hint = t("settings.tray.show_tray.required_hint");
  } else if (runtimeUnavailable) {
    if (key === "automatic_update_checks" && runtimeCapabilities.debug) {
      hint = t("settings.unavailable.debug_updates");
    } else if (key === "multi_instance") {
      hint = t("settings.unavailable.snap_single_instance");
    } else if (runtimeCapabilities.snap) {
      hint =
        key === "autostart"
          ? t("settings.unavailable.snap_autostart")
          : t("settings.unavailable.snap_managed");
    } else {
      hint = t("settings.unavailable.environment");
    }
  }
  row.append(rowText(meta.label, hint), cb);
  return row;
}

// Switch to a tab (no-op re-render if already active) and, when asked,
// move focus to its button — used by keyboard nav so focus follows the
// selection across the re-render that rebuilds the buttons.
function selectTab(id: string, focus: boolean) {
  if (id !== activeTab) {
    activeTab = id;
    try {
      localStorage.setItem("chatpane:settingsTab", id);
    } catch (_) {}
    render();
    if (id === "account") void refreshUnsentKept();
  }
  if (focus) {
    const el = byId(`tab-${id}`);
    if (el) el.focus();
  }
}

// ARIA tablist keyboard support: Left/Right move between tabs (wrapping,
// in the visual order, so mirrored for right-to-left languages),
// Home/End jump to the first/last. Activation follows focus (automatic
// activation — switching panels is cheap). Other keys fall through.
function onTabKeydown(e: KeyboardEvent, id: string) {
  const i = TABS.findIndex((tab) => tab.id === id);
  if (i < 0) return;
  const [next, previous] =
    I18N.dir === "rtl" ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
  let j = null;
  if (e.key === next) j = (i + 1) % TABS.length;
  else if (e.key === previous) j = (i - 1 + TABS.length) % TABS.length;
  else if (e.key === "Home") j = 0;
  else if (e.key === "End") j = TABS.length - 1;
  if (j === null) return;
  e.preventDefault();
  selectTab(TABS[j]!.id, true);
}

function renderTabs() {
  const nav = byId("tabs");
  nav.innerHTML = "";
  for (const tab of TABS) {
    const active = tab.id === activeTab;
    const b = document.createElement("button");
    b.type = "button";
    b.className = `tab${active ? " active" : ""}`;
    b.id = `tab-${tab.id}`;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(active));
    b.setAttribute("aria-controls", "rows");
    // Roving tabindex: only the active tab is in the Tab order; the arrow
    // keys move focus among the rest.
    b.tabIndex = active ? 0 : -1;
    b.appendChild(svgIcon(tab.icon));
    const lbl = document.createElement("span");
    lbl.className = "lbl";
    lbl.textContent = tab.label;
    b.appendChild(lbl);
    b.onclick = () => selectTab(tab.id, false);
    b.onkeydown = (e) => onTabKeydown(e, tab.id);
    nav.appendChild(b);
  }
  // The single shared panel is labelled by whichever tab is selected.
  byId("rows").setAttribute("aria-labelledby", `tab-${activeTab}`);
}

function testNotificationRow() {
  return buttonRow(
    t("settings.notifications.test.label"),
    t("settings.notifications.test.hint"),
    t("settings.notifications.test.send"),
    async (btn, row) => {
      const hint = row.querySelector<HTMLElement>(".hint")!;
      hint.setAttribute("role", "status");
      btn.disabled = true;
      hint.textContent = t("settings.notifications.test.sending");
      try {
        hint.textContent = await invoke("send_test_notification");
      } catch (e) {
        hint.textContent = errorMessage(e);
      } finally {
        btn.disabled = false;
      }
    },
  );
}

// macOS registers the login item but opens it at login only once the
// user allows it in Login Items.
function autostartRow() {
  const row = switchRow("autostart");
  if (autostartStatus !== "needs-approval") return row;
  const rows = document.createDocumentFragment();
  rows.append(
    row,
    buttonRow(
      t("settings.tray.autostart.approval.label"),
      t("settings.tray.autostart.approval.hint"),
      t("settings.tray.autostart.approval.open"),
      () => invoke("open_login_items").catch(console.error),
    ),
  );
  return rows;
}

// LazyMess logs warnings and page-integration failures to a file; this
// opens its folder so the log is easy to attach to a bug report.
function openLogsRow() {
  return buttonRow(
    t("settings.advanced.logs.label"),
    t("settings.advanced.logs.hint"),
    t("settings.advanced.logs.open"),
    async () => {
      try {
        await invoke("open_log_folder");
      } catch (e) {
        setStatus(t("settings.advanced.logs.open_failed"));
        console.error(e);
      }
    },
  );
}

function customCssRow() {
  return buttonRow(
    t("settings.advanced.custom_css.label"),
    t("settings.advanced.custom_css.hint"),
    t("settings.advanced.custom_css.open"),
    async () => {
      try {
        await invoke("open_custom_css");
        setStatus(t("settings.advanced.custom_css.opened"));
      } catch (e) {
        setStatus(t("settings.advanced.custom_css.open_failed"));
        console.error(e);
      }
    },
  );
}

// ----- Account: Messenger's own account settings (Ref #358) -----
// Read and changed through the Messenger page, which reports the state
// Messenger has afterwards.
const messengerAccount: { state: MessengerAccountState | null; error: string; loading: boolean } = {
  state: null,
  error: "",
  loading: false,
};

// The signed-in account's name and picture: undefined until Messenger first
// answers, null when it couldn't (asked again with the account settings).
let profile: MessengerProfile | null | undefined;
let profileLoading = false;

async function loadProfile() {
  if (profileLoading || profile) return;
  profileLoading = true;
  try {
    profile = await invoke("messenger_profile");
  } catch (e) {
    profile = null;
    console.error(e);
  } finally {
    profileLoading = false;
    if (activeTab === "account") renderBody();
  }
}

// The account's picture and name, and Log Out with the menu's confirmation.
function profileSection() {
  const card = el("section", "card profile");
  let avatar: HTMLElement;
  if (profile?.picture) {
    const picture = el("img", "avatar");
    picture.alt = "";
    // Native passes only a checked PNG data URL.
    picture.src = profile.picture;
    avatar = picture;
  } else {
    avatar = el("div", "avatar");
    avatar.append(svgIcon(ICONS.account));
  }
  const name = profile === undefined ? "" : profile?.name || t("settings.account.profile.unknown");
  const logOut = el("button", "secondary", t("settings.account.log_out"));
  logOut.type = "button";
  logOut.onclick = () => invoke("log_out").catch((e) => setStatus(errorMessage(e)));
  card.append(avatar, el("div", "name", name), logOut);
  return card;
}

// Whether the open tab shows Messenger's account settings, which every such
// tab follows with account_notice.
function showsAccount() {
  const tab = TABS.find((entry) => entry.id === activeTab);
  return !!tab?.cards.some((card) => Array.isArray(card) && card.includes("account_notice"));
}

// Reading shown settings again keeps them usable and redraws only on news,
// like refresh(): focusing the window runs it between a click's mousedown
// and mouseup. Changes made meanwhile wait here for it.
let quietRead = false;
const queuedAccountChanges: MessengerAccountChange[] = [];

// Whether the account rows wait for Messenger.
const accountBusy = () => messengerAccount.loading && !quietRead;

async function loadMessengerAccount(change?: MessengerAccountChange) {
  if (!change) loadProfile();
  if (messengerAccount.loading) {
    if (change) queuedAccountChanges.push(change);
    return;
  }
  quietRead = !change && messengerAccount.state !== null;
  const before = JSON.stringify(messengerAccount);
  messengerAccount.loading = true;
  messengerAccount.error = "";
  if (!quietRead && showsAccount()) renderBody();
  try {
    messengerAccount.state = change
      ? await invoke("set_messenger_account", { change })
      : await invoke("messenger_account");
  } catch (e) {
    messengerAccount.error = errorMessage(e);
  } finally {
    messengerAccount.loading = false;
    const next = queuedAccountChanges.shift();
    if (next) loadMessengerAccount(next);
    else if (showsAccount() && (!quietRead || JSON.stringify(messengerAccount) !== before))
      renderBody();
  }
}

// Marks a setting stored in the Facebook account, which Messenger applies
// on every device; the tooltip says so in full.
function markSynced<Row extends HTMLElement>(row: Row) {
  const chip = el("span", "sync-chip", t("settings.account.sync_chip"));
  chip.title = t("settings.account.sync_tip");
  chip.prepend(svgIcon(ICONS.cloud));
  row.querySelector(".label")!.append(chip);
  return row;
}

// The hint while Messenger hasn't answered yet: the first row drawn asks it.
// A failed read keeps the usual hint, and account_notice shows the error.
function accountWaitingHint(hint: string) {
  const { loading, error } = messengerAccount;
  if (!loading && !error) queueMicrotask(() => loadMessengerAccount());
  return error ? hint : t("settings.account.loading");
}

function accountToggleRow(setting: "activeStatus" | "readReceipts", label: string, hint: string) {
  const state = messengerAccount.state;
  const value = state ? state[setting] : null;
  const row = el("label", "row");
  const cb = switchInput(value === true);
  cb.disabled = value === null || accountBusy();
  cb.onchange = () => loadMessengerAccount({ setting, value: cb.checked });
  if (!state) hint = accountWaitingHint(hint);
  else if (value === null) hint = t("settings.account.not_reported");
  row.append(rowText(label, hint), cb);
  return markSynced(row);
}

function activeStatusRow() {
  return accountToggleRow(
    "activeStatus",
    t("settings.account.active_status.label"),
    t("settings.account.active_status.hint"),
  );
}

function readReceiptsRow() {
  return accountToggleRow(
    "readReceipts",
    t("settings.account.read_receipts.label"),
    t("settings.account.read_receipts.hint"),
  );
}

// A failed read or change of Messenger's account settings, with Try Again.
function accountNotice() {
  const { error } = messengerAccount;
  if (!error) return document.createDocumentFragment();
  const notice = el("div", "notice error");
  notice.setAttribute("role", "alert");
  notice.append(el("span", "", error));
  const retry = el("button", "link-button", t("settings.account.retry"));
  retry.type = "button";
  retry.onclick = () => loadMessengerAccount();
  notice.append(retry);
  return notice;
}

function dndRow() {
  const state = messengerAccount.state;
  const until = state ? state.dndUntil : null;
  const row = el("label", "row");
  const sel = document.createElement("select");
  const options: [string, string][] = [
    ["0", t("settings.account.dnd.off")],
    ["60", t("settings.account.dnd.one_hour")],
    ["480", t("settings.account.dnd.eight_hours")],
    ["1440", t("settings.account.dnd.day")],
    ["-1", t("settings.account.dnd.until_off")],
  ];
  let current = until === -1 ? "-1" : "0";
  let hint = t("settings.account.dnd.hint");
  if (!state) {
    hint = accountWaitingHint(hint);
  } else if (until === null) {
    hint = t("settings.account.dnd.not_reported");
  } else if (until === -1) {
    hint = t("settings.account.dnd.on_until_off_hint");
  } else if (until !== null && until * 1000 > Date.now()) {
    current = "on";
    options.unshift(["on", t("settings.account.dnd.on_until", { time: untilTime(until * 1000) })]);
    hint = t("settings.account.dnd.on_until_time_hint");
  }
  for (const [value, text] of options) {
    const option = el("option", "", text);
    option.value = value;
    option.selected = value === current;
    option.hidden = value === "on";
    sel.append(option);
  }
  sel.disabled = until === null || accountBusy();
  sel.onchange = () => {
    if (sel.value !== "on")
      loadMessengerAccount({ setting: "doNotDisturb", value: Number(sel.value) });
  };
  row.append(rowText(t("settings.account.dnd.label"), hint), sel);
  return markSynced(row);
}

// Fields with their own builder; every other field is a switch. The
// sections (theme, app icon, profile) build a whole card.
const CUSTOM_ROWS = {
  language: languageRow,
  messenger_language: messengerLanguageRow,
  theme_section: themeSection,
  app_icon: appIconSection,
  accent: accentPicker,
  app_font: appFontPicker,
  font: fontPicker,
  zoom: zoomRow,
  badge_mode: badgeModeRow,
  muted_conversations: mutedConversationsRow,
  notification_reaction: notificationReactionRow,
  notification_sound: notificationSoundRow,
  update_check_hours: updateCheckHoursRow,
  unsent_retention_days: unsentRetentionRow,
  unsent_messages_kept: unsentKeptRow,
  download_behavior: downloadBehaviorRow,
  tray_icon_style: trayIconStyleRow,
  autostart: autostartRow,
  custom_css: customCssRow,
  open_logs: openLogsRow,
  test_notification: testNotificationRow,
  nickname_scope: nicknameRow,
  profile: profileSection,
  active_status: activeStatusRow,
  read_receipts: readReceiptsRow,
  do_not_disturb: dndRow,
  account_notice: accountNotice,
};

function isCustomRow(key: RowKey): key is CustomRowKey {
  // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn needs Safari 15.4; macOS 10.15 ships older WebKit.
  return Object.prototype.hasOwnProperty.call(CUSTOM_ROWS, key);
}

function renderBody() {
  const root = byId("rows");
  forgetPreviews(root);
  root.innerHTML = "";
  const tab = TABS.find((entry) => entry.id === activeTab) || TABS[0]!;
  for (const entry of tab.cards) {
    if (typeof entry === "string") {
      root.appendChild(CUSTOM_ROWS[entry]());
      continue;
    }
    if (entry.length === 0) continue;
    const card = document.createElement("section");
    card.className = "card";
    for (const key of entry) {
      card.appendChild(isCustomRow(key) ? CUSTOM_ROWS[key]() : switchRow(key));
    }
    root.appendChild(card);
  }
}

function render() {
  renderTabs();
  keepFocus(byId("rows"), renderBody);
  renderSheet();
}

byId("share").onclick = async (e) => {
  e.preventDefault();
  try {
    await invoke("copy_share_message");
    setStatus(t("shared.growth.copied"), 3000);
  } catch (err) {
    setStatus(errorMessage(err));
  }
};
byId("star").onclick = (e) => {
  e.preventDefault();
  invoke("open_github").catch(console.error);
};
byId("reset").onclick = (event) => {
  event.preventDefault();
  pendingSave = pendingSave.then(async () => {
    try {
      settings = await invoke("reset_settings");
      render();
      setStatus(t("settings.status.reset"), 1200);
    } catch (error) {
      setStatus(errorMessage(error));
      console.error(error);
      await refresh();
    }
  });
};

// Pick up changes made elsewhere (e.g. the View menu) when refocused.
window.addEventListener("focus", refresh);
// And unsent messages kept since.
window.addEventListener("focus", () => {
  if (activeTab === "account") void refreshUnsentKept();
});
// And Messenger account changes made on another device.
window.addEventListener("focus", () => {
  if (showsAccount() && messengerAccount.state) loadMessengerAccount();
});
// A newer discovery may have replaced or cleared the offered update.
window.addEventListener("focus", () => {
  updateController.refresh().catch(() => {});
});

// What the system can show behind a translucent window, as it changes
// (backdrop.rs), and once more in case it changed before Settings listened.
async function refreshBackdrop() {
  try {
    const status = await invoke("backdrop_status");
    if (JSON.stringify(status) === JSON.stringify(backdrop)) return;
    backdrop = status;
    if (activeTab === "appearance") render();
  } catch (error) {
    console.error(error);
  }
}
listen("chatpane:backdrop", refreshBackdrop).then(refreshBackdrop, console.error);
// The theme cards and the switch follow light or dark, which follows the OS
// while Theme is System.
window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
  if (settings.theme === "system" && activeTab === "appearance") render();
});

const updateButton = byId("check") as HTMLButtonElement;
// The pending update's own release notes, as plain text, while one is offered.
const notesBox = byId("update-notes");
let notesVersion = "";
async function showReleaseNotes(state: UpdateUiState) {
  if (state.phase !== "available" || !state.version) {
    notesBox.hidden = true;
    notesVersion = "";
    return;
  }
  if (notesVersion === state.version) return;
  notesVersion = state.version;
  let notes = null;
  try {
    // Native returns notes only while it still offers this version.
    notes = await invoke("update_release_notes", { version: state.version });
  } catch (_) {}
  if (notesVersion !== state.version) return;
  if (typeof notes !== "string" || !notes) {
    notesBox.hidden = true;
    return;
  }
  notesBox.querySelector("summary")!.textContent = t("settings.update.notes_summary", {
    version: state.version,
  });
  notesBox.querySelector(".update-notes-text")!.textContent = notes;
  notesBox.hidden = false;
}
const updateController = new UpdateConsentController(
  (command) => invoke(command),
  (state) => {
    updateButton.textContent = state.buttonLabel;
    updateButton.disabled = state.busy;
    updateStatus = state.status;
    setStatus(state.status);
    showReleaseNotes(state);
  },
);
updateButton.onclick = async () => {
  try {
    await updateController.activate();
  } catch (e) {
    updateController.fail(e);
    console.error(e);
  }
};

render();
// The OS's Start on System Startup state, which may also correct the setting.
refresh();
if (activeTab === "account") void refreshUnsentKept();
updateController
  .initialize(
    BOOT.install_mode
      ? { installMode: BOOT.install_mode, discovered: BOOT.discovered_update }
      : undefined,
  )
  .catch((e) => {
    updateController.fail(e);
    console.error(e);
  });
