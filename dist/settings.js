/*
 * GENERATED FILE — DO NOT EDIT.
 * Source: inject/src/settings/index.ts (bundled by inject/build.ts via `bun run build:inject`).
 */
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // inject/src/i18n.ts
  var ENGLISH = { lang: "en", dir: "ltr", strings: {} };
  function current() {
    return globalThis.__CHATPANE_I18N__ ?? ENGLISH;
  }
  function formatLocale() {
    const { lang } = current();
    if (lang.includes("-")) return lang;
    return globalThis.navigator?.languages?.find((tag) => tag.split("-")[0] === lang) ?? lang;
  }
  function fill(text2, vars) {
    if (!vars) return text2;
    const locale = formatLocale();
    return text2.replace(/\{(\w+)\}/g, (match, name) => {
      const value = vars[name];
      if (value === void 0) return match;
      return typeof value === "number" ? value.toLocaleString(locale) : value;
    });
  }
  function text(key, vars) {
    return fill(current().strings[key] ?? key, vars);
  }
  var pluralRules = /* @__PURE__ */ new Map();
  function plural(key, count, vars) {
    const { lang, strings } = current();
    let rules = pluralRules.get(lang);
    if (!rules) {
      rules = new Intl.PluralRules(lang);
      pluralRules.set(lang, rules);
    }
    const form = strings[`${key}#${rules.select(count)}`] ?? strings[`${key}#other`] ?? key;
    return fill(form, { count, ...vars });
  }
  var settingsText = text;
  var settingsPlural = plural;

  // inject/src/settings/bridge.ts
  function invoke(command, ...args) {
    const bridge = window.__TAURI_INTERNALS__;
    return bridge.invoke(command, args[0]);
  }
  function listen(event, handler) {
    const bridge = window.__TAURI_INTERNALS__;
    return bridge.invoke("plugin:event|listen", {
      event,
      target: { kind: "Any" },
      handler: bridge.transformCallback(() => handler())
    });
  }

  // inject/src/settings/gallery.ts
  var FILTERS = {
    all: () => true,
    both: (theme) => !theme.mode,
    dark: (theme) => theme.mode === "dark",
    translucent: (theme) => theme.translucent,
    downloaded: (theme) => theme.downloaded
  };
  var FILTER_ORDER = Object.keys(FILTERS);
  var isCatalog = (theme) => theme.source.kind === "catalog";
  function thirdParty({ source }) {
    if (source.kind === "catalog") return source.added ? source.name : null;
    return source.kind === "imported" ? source.from : null;
  }
  function catalogThemes(themes2) {
    return themes2.filter(isCatalog);
  }
  function yourThemes(themes2, locale) {
    const byName = new Intl.Collator(locale).compare;
    const sorted = (list) => list.sort((a, b) => byName(a.name, b.name));
    const own = ({ source }) => source.kind === "catalog" && !source.added;
    return [
      ...themes2.filter((theme) => theme.source.kind === "builtIn"),
      ...sorted(themes2.filter((theme) => own(theme) && theme.downloaded)),
      ...sorted(
        themes2.filter(
          (theme) => theme.source.kind === "imported" || theme.source.kind === "catalog" && theme.source.added && theme.downloaded
        )
      )
    ];
  }
  var fold = (text2) => text2.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
  function matches(theme, query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const haystack = fold([theme.name, theme.author ?? "", theme.description ?? ""].join("\n"));
    return words.every((word) => haystack.includes(word));
  }
  function browse(themes2, state, locale) {
    const all = catalogThemes(themes2).filter(
      ({ source }) => !state.source || source.kind === "catalog" && source.id === state.source
    );
    const found = all.filter((theme) => matches(theme, state.query));
    const counts = Object.fromEntries(
      FILTER_ORDER.map((filter) => [filter, found.filter(FILTERS[filter]).length])
    );
    const shown2 = found.filter(FILTERS[state.filter]);
    if (state.sort === "newest") shown2.reverse();
    else if (state.sort === "name") {
      const byName = new Intl.Collator(locale).compare;
      shown2.sort((a, b) => byName(a.name, b.name));
    }
    return { total: all.length, counts, shown: shown2 };
  }

  // inject/src/settings/miniature.ts
  var MESSENGER = {
    light: {
      wash: "#f0f2f5",
      page: "#ffffff",
      chat: "#ffffff",
      field: "#f0f2f5",
      line: "rgba(0, 0, 0, 0.1)",
      selected: "#ebf5ff",
      text: "#080809",
      text2: "#65686c",
      out: "#0866ff",
      outText: "#ffffff",
      in: "#f0f0f0",
      inText: "#1c1e21"
    },
    dark: {
      wash: "#1c1c1d",
      page: "#242526",
      chat: "#242526",
      field: "#333334",
      line: "rgba(255, 255, 255, 0.1)",
      selected: "#3a3a3a",
      text: "#e2e5e9",
      text2: "#b0b3b8",
      out: "#0866ff",
      outText: "#ffffff",
      in: "#303030",
      inText: "#e4e6eb"
    }
  };
  function parse(color) {
    const hex = /^#([0-9a-f]{3,8})$/i.exec(color)?.[1];
    if (hex && hex.length !== 5 && hex.length !== 7) {
      const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
      const [r2 = 0, g2 = 0, b2 = 0, a2 = 255] = (full.match(/../g) ?? []).map(
        (pair) => parseInt(pair, 16)
      );
      return [r2, g2, b2, a2 / 255];
    }
    const parts = /^rgba?\(([^)]*)\)$/i.exec(color)?.[1]?.split(/[\s,/]+/).filter(Boolean);
    if (!parts || parts.length < 3) return null;
    const read = (part, scale) => Math.min(
      scale,
      Math.max(0, part.endsWith("%") ? parseFloat(part) / 100 * scale : parseFloat(part))
    );
    const [r = 0, g = 0, b = 0] = parts.slice(0, 3).map((part) => read(part, 255));
    const a = parts[3] === void 0 ? 1 : read(parts[3], 1);
    return [r, g, b, a].some(Number.isNaN) ? null : [r, g, b, a];
  }
  var over = (under, [r, g, b, a]) => [r, g, b].map((value, i) => value * a + under[i] * (1 - a));
  function shown(color, layers, mode) {
    const fg = parse(color);
    if (!fg) return null;
    const below = layers.map(parse).reduce(
      (under, layer) => layer ? over(under, layer) : under,
      [...parse(MESSENGER[mode].page)]
    );
    return over(below, fg);
  }
  function isDark(color, mode, layers = []) {
    const rgb = shown(color, layers, mode);
    if (!rgb) return mode === "dark";
    const [r = 0, g = 0, b = 0] = rgb.map((value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b <= 0.179;
  }
  function textOn(background, layers, mode, secondary = false) {
    const scheme = MESSENGER[isDark(background, mode, layers) ? "dark" : "light"];
    return secondary ? scheme.text2 : scheme.text;
  }
  function previewMode(theme, dark) {
    return theme.mode ?? (dark ? "dark" : "light");
  }
  function miniColors(theme, dark, accent) {
    const mode = previewMode(theme, dark);
    const base = MESSENGER[mode];
    const tokens = theme.palette?.[mode] ?? {};
    const preview = theme.preview;
    const page = tokens.page ?? preview?.[1] ?? base.page;
    const chat = tokens.chat ?? preview?.[2] ?? tokens.page ?? base.chat;
    const incoming = tokens.in ?? preview?.[4] ?? base.in;
    const out = accent || (tokens.out ?? tokens.brand ?? preview?.[3] ?? base.out);
    const wash = tokens.wash ?? preview?.[0] ?? base.wash;
    const darkPage = isDark(page, mode, [wash]);
    const field = tokens.field ?? (darkPage ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.05)");
    return {
      wash,
      page,
      chat,
      field,
      line: tokens.line ?? (darkPage ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.1)"),
      selected: tokens.brandSoft ?? tokens.hover ?? field,
      text: tokens.text ?? textOn(page, [wash], mode),
      text2: tokens.text2 ?? textOn(page, [wash], mode, true),
      out,
      outText: !accent && tokens.outText || (isDark(out, mode, [wash, chat]) ? "#ffffff" : "#000000"),
      in: incoming,
      inText: tokens.inText ?? textOn(incoming, [wash, chat], mode)
    };
  }
  var CSS_NAMES = {
    wash: "--wash",
    page: "--page",
    chat: "--chat",
    field: "--field",
    line: "--line",
    selected: "--selected",
    text: "--text",
    text2: "--text-2",
    out: "--out",
    outText: "--out-text",
    in: "--in",
    inText: "--in-text"
  };
  var template = null;
  function span(className, text2 = "") {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text2;
    return node;
  }
  function buildTemplate() {
    const mini = span("mini");
    mini.setAttribute("aria-hidden", "true");
    const list = span("m-list");
    list.append(
      span("m-title", settingsText("settings.preview.chats")),
      span("m-search", settingsText("settings.preview.search"))
    );
    const rows = [
      ["mom", settingsText("settings.preview.name.mom"), settingsText("settings.preview.last.mom")],
      ["alex", settingsText("settings.preview.name.alex"), "🎉🎉🎉"],
      ["maya", settingsText("settings.preview.name.crew"), settingsText("settings.preview.last.crew")],
      ["nana", settingsText("settings.preview.name.nana"), settingsText("settings.preview.last.nana")],
      ["sam", settingsText("settings.preview.name.sam"), settingsText("settings.preview.last.sam")]
    ];
    for (const [avatar, name, last] of rows) {
      const row = span(avatar === "mom" ? "m-row on" : "m-row");
      const text2 = span("m-text");
      text2.append(span("m-name", name), span("m-last", last));
      row.append(span(`m-av av-${avatar}`), text2);
      list.append(row);
    }
    const chat = span("m-chat");
    const head = span("m-head");
    head.append(span("m-av av-mom"), span("m-name", settingsText("settings.preview.name.mom")));
    const log = span("m-log");
    log.append(
      span("m-msg in", settingsText("settings.preview.message.dinner")),
      span("m-msg out", settingsText("settings.preview.message.bring")),
      span("m-msg in", settingsText("settings.preview.message.yourself")),
      span("m-msg out", settingsText("settings.preview.message.brownies"))
    );
    const composer = span("m-composer");
    composer.append(span("m-field"));
    chat.append(head, log, composer);
    mini.append(list, chat);
    return mini;
  }
  function miniature(colors) {
    template ?? (template = buildTemplate());
    const mini = template.cloneNode(true);
    for (const [key, name] of Object.entries(CSS_NAMES)) {
      mini.style.setProperty(name, colors[key]);
    }
    return mini;
  }

  // inject/src/settings/update-consent.ts
  function parseInstallMode(value) {
    if (typeof value !== "object" || value === null || !("kind" in value)) {
      throw new Error("missing update install mode");
    }
    if (value.kind === "built-in") return { kind: "built-in" };
    if ((value.kind === "manual" || value.kind === "debug") && "buttonLabel" in value && typeof value.buttonLabel === "string" && value.buttonLabel && "instructions" in value && typeof value.instructions === "string" && value.instructions) {
      return {
        kind: value.kind,
        buttonLabel: value.buttonLabel,
        instructions: value.instructions
      };
    }
    throw new Error("invalid update install mode");
  }
  var checkLabel = () => settingsText("settings.update.check");
  var installLabel = (version) => settingsText("settings.update.install", { version });
  function availableState(version, installMode, opened = false) {
    if (installMode.kind !== "manual") {
      return {
        phase: "available",
        buttonLabel: installLabel(version),
        status: settingsText("settings.update.available", { version }),
        busy: false,
        version
      };
    }
    const { buttonLabel, instructions } = installMode;
    return {
      phase: "available",
      buttonLabel,
      status: opened ? settingsText("settings.update.page_opened_with_instructions", { instructions }) : settingsText("settings.update.available_with_instructions", { version, instructions }),
      busy: false,
      version
    };
  }
  function failureDetail(error) {
    const raw = error instanceof Error ? error.message : typeof error === "string" ? error : String(error ?? "");
    return raw.replace(/\s+/g, " ").trim().slice(0, 240);
  }
  var UpdateConsentController = class {
    constructor(invoke2, onState = () => {
    }) {
      __publicField(this, "invoke", invoke2);
      __publicField(this, "onState", onState);
      __publicField(this, "version", "");
      __publicField(this, "phase", "idle");
      __publicField(this, "installMode", null);
    }
    publish(state) {
      this.phase = state.phase;
      this.onState(state);
      return state;
    }
    /** `known` is what native code already had when the window was built; with
     * it, the state is published before this returns its promise. */
    async initialize(known) {
      const [rawInstallMode, discovered] = known ? [known.installMode, known.discovered] : await Promise.all([this.invoke("update_install_mode"), this.invoke("discovered_update")]);
      this.installMode = parseInstallMode(rawInstallMode);
      if (this.installMode.kind === "debug") {
        return this.publish({
          phase: "idle",
          buttonLabel: this.installMode.buttonLabel,
          status: this.installMode.instructions,
          busy: false
        });
      }
      if (typeof discovered === "string" && discovered) {
        this.version = discovered;
        return this.publish(availableState(discovered, this.installMode));
      }
      this.version = "";
      return this.publish({
        phase: "idle",
        buttonLabel: checkLabel(),
        status: "",
        busy: false
      });
    }
    operationActive() {
      return this.phase === "checking" || this.phase === "installing" || this.phase === "opening-manual";
    }
    /**
     * Re-read the retained discovery (Settings regaining focus): show a newer
     * offer, or go back to "Check for updates" when it was cleared. Never
     * interrupts a check or install, including one that starts during the read.
     * Returns null when nothing changed.
     */
    async refresh() {
      if (!this.installMode || this.installMode.kind === "debug" || this.operationActive()) {
        return null;
      }
      const discovered = await this.invoke("discovered_update");
      if (this.operationActive()) return null;
      const version = typeof discovered === "string" ? discovered : "";
      if (version === this.version) return null;
      this.version = version;
      if (version) return this.publish(availableState(version, this.installMode));
      return this.publish({
        phase: "idle",
        buttonLabel: checkLabel(),
        status: "",
        busy: false
      });
    }
    async activate() {
      if (!this.installMode) throw new Error("update controller was not initialized");
      if (this.installMode.kind === "debug") {
        await this.invoke("open_manual_update");
        return this.publish({
          phase: "idle",
          buttonLabel: this.installMode.buttonLabel,
          status: this.installMode.instructions,
          busy: false
        });
      }
      if (!this.version) {
        this.publish({
          phase: "checking",
          buttonLabel: checkLabel(),
          status: settingsText("settings.update.checking"),
          busy: true
        });
        const result = String(await this.invoke("check_for_updates"));
        if (result === "up-to-date") {
          return this.publish({
            phase: "up-to-date",
            buttonLabel: checkLabel(),
            status: settingsText("settings.update.up_to_date"),
            busy: false
          });
        }
        this.version = result.startsWith("available:") ? result.slice(10) : "";
        if (!this.version) throw new Error(`unexpected update-check result: ${result}`);
        return this.publish(availableState(this.version, this.installMode));
      }
      this.publish(availableState(this.version, this.installMode));
      if (this.installMode.kind === "manual") {
        this.publish({
          phase: "opening-manual",
          buttonLabel: this.installMode.buttonLabel,
          status: settingsText("settings.update.opening_manual"),
          busy: true,
          version: this.version
        });
        await this.invoke("open_manual_update");
        return this.publish(availableState(this.version, this.installMode, true));
      }
      this.publish({
        phase: "installing",
        buttonLabel: installLabel(this.version),
        status: settingsText("settings.update.installing"),
        busy: true,
        version: this.version
      });
      const installResult = String(await this.invoke("install_update"));
      if (installResult === "up-to-date") {
        this.version = "";
        return this.publish({
          phase: "up-to-date",
          buttonLabel: checkLabel(),
          status: settingsText("settings.update.already_up_to_date"),
          busy: false
        });
      }
      return this.publish(availableState(this.version, this.installMode));
    }
    fail(error) {
      const detail = failureDetail(error);
      let status;
      if (this.phase === "installing") {
        status = detail ? settingsText("settings.update.install_failed_detail", { detail }) : settingsText("settings.update.install_failed");
      } else if (this.phase === "opening-manual") {
        status = detail ? settingsText("settings.update.open_failed_detail", { detail }) : settingsText("settings.update.open_failed");
      } else {
        status = detail ? settingsText("settings.update.check_failed_detail", { detail }) : settingsText("settings.update.check_failed");
      }
      return this.publish({
        phase: this.version ? "available" : "idle",
        buttonLabel: this.version && this.installMode?.kind === "manual" ? this.installMode.buttonLabel : this.version ? installLabel(this.version) : checkLabel(),
        status,
        busy: false,
        version: this.version || void 0
      });
    }
  };

  // inject/src/settings/index.ts
  var BOOT = window.__CHATPANE_SETTINGS_BOOT__;
  var I18N = {
    lang: "en",
    dir: "ltr",
    strings: {},
    languages: [],
    system: "en",
    ...window.__CHATPANE_I18N__
  };
  var LOCALE = formatLocale();
  var byId = (id) => document.getElementById(id);
  var errorMessage = (error) => error instanceof Error ? error.message : String(error);
  byId("tabs").setAttribute("aria-label", settingsText("settings.tab.list_label"));
  byId("share").textContent = settingsText("settings.footer.share");
  byId("star").textContent = settingsText("shared.growth.star");
  byId("reset").textContent = settingsText("settings.footer.reset");
  byId("check").textContent = settingsText("settings.update.check");
  byId("version").textContent = settingsText("settings.footer.version", { version: BOOT.version }).trim();
  var FIELDS = [
    [
      "always_on_top",
      settingsText("settings.general.always_on_top.label"),
      settingsText("settings.general.always_on_top.hint")
    ],
    [
      "global_hotkey",
      settingsText("settings.general.global_hotkey.label"),
      settingsText("settings.general.global_hotkey.hint")
    ],
    ["show_tray", settingsText("settings.tray.show_tray.label"), settingsText("settings.tray.show_tray.hint")],
    ["start_to_tray", settingsText("settings.tray.start_to_tray.label"), settingsText("settings.tray.start_to_tray.hint")],
    ["autostart", settingsText("settings.tray.autostart.label"), settingsText("settings.tray.autostart.hint")],
    [
      "hide_on_close",
      settingsText("settings.general.hide_on_close.label"),
      settingsText("settings.general.hide_on_close.hint")
    ],
    [
      "unread_badge",
      settingsText("settings.notifications.unread_badge.label"),
      settingsText("settings.notifications.unread_badge.hint")
    ],
    [
      "mute_notifications",
      settingsText("settings.notifications.mute_notifications.label"),
      settingsText("settings.notifications.mute_notifications.hint")
    ],
    [
      "notification_sound",
      settingsText("settings.notifications.notification_sound.label"),
      settingsText("settings.notifications.notification_sound.hint")
    ],
    [
      "notify_group_chats",
      settingsText("settings.notifications.notify_group_chats.label"),
      settingsText("settings.notifications.notify_group_chats.hint")
    ],
    [
      "notify_reactions",
      settingsText("settings.notifications.notify_reactions.label"),
      settingsText("settings.notifications.notify_reactions.hint")
    ],
    [
      "hide_notification_preview",
      settingsText("settings.notifications.hide_notification_preview.label"),
      settingsText("settings.notifications.hide_notification_preview.hint")
    ],
    [
      "group_notifications_by_conversation",
      settingsText("settings.notifications.group_by_conversation.label"),
      settingsText("settings.notifications.group_by_conversation.hint")
    ],
    [
      "clear_notifications_on_view",
      settingsText("settings.notifications.clear_on_view.label"),
      settingsText("settings.notifications.clear_on_view.hint")
    ],
    [
      "attention_on_message",
      settingsText("settings.notifications.attention.label"),
      settingsText("settings.notifications.attention.hint")
    ],
    ["hide_names", settingsText("settings.privacy.hide_names.label"), settingsText("settings.privacy.hide_names.hint")],
    [
      "hide_avatars",
      settingsText("settings.privacy.hide_avatars.label"),
      settingsText("settings.privacy.hide_avatars.hint")
    ],
    [
      "system_emoji",
      settingsText("settings.appearance.system_emoji.label"),
      settingsText("settings.appearance.system_emoji.hint")
    ],
    [
      "block_typing_indicator",
      settingsText("settings.privacy.block_typing_indicator.label"),
      settingsText("settings.privacy.block_typing_indicator.hint")
    ],
    [
      "stop_media_autoplay",
      settingsText("settings.general.stop_media_autoplay.label"),
      settingsText("settings.general.stop_media_autoplay.hint")
    ],
    ["menu_bar_only", settingsText("settings.tray.menu_bar_only.label"), settingsText("settings.tray.menu_bar_only.hint")],
    [
      "hide_menu_bar",
      settingsText("settings.appearance.hide_menu_bar.label"),
      settingsText("settings.appearance.hide_menu_bar.hint")
    ],
    [
      "hide_on_minimize",
      settingsText("settings.tray.hide_on_minimize.label"),
      settingsText("settings.tray.hide_on_minimize.hint")
    ],
    [
      "hide_on_focus_loss",
      settingsText("settings.tray.hide_on_focus_loss.label"),
      settingsText("settings.tray.hide_on_focus_loss.hint")
    ],
    [
      "hide_taskbar_icon",
      settingsText("settings.tray.hide_taskbar_icon.label"),
      settingsText("settings.tray.hide_taskbar_icon.hint")
    ],
    [
      "automatic_update_checks",
      settingsText("settings.advanced.automatic_update_checks.label"),
      settingsText("settings.advanced.automatic_update_checks.hint")
    ],
    [
      "hold_failures",
      settingsText("settings.advanced.hold_failures.label"),
      settingsText("settings.advanced.hold_failures.hint")
    ],
    [
      "focus_composer_on_return",
      settingsText("settings.general.focus_composer_on_return.label"),
      settingsText("settings.general.focus_composer_on_return.hint")
    ],
    ["spellcheck", settingsText("settings.general.spellcheck.label"), settingsText("settings.general.spellcheck.hint")],
    [
      "block_telemetry",
      settingsText("settings.privacy.block_telemetry.label"),
      settingsText("settings.privacy.block_telemetry.hint")
    ],
    [
      "strip_link_tracking",
      settingsText("settings.privacy.strip_link_tracking.label"),
      settingsText("settings.privacy.strip_link_tracking.hint")
    ],
    ["recover_unsent_messages", settingsText("settings.unsent.keep.label"), settingsText("settings.unsent.keep.hint")],
    [
      "send_with_accelerator",
      settingsText("settings.advanced.send_with_accelerator.label"),
      settingsText("settings.advanced.send_with_accelerator.hint")
    ],
    [
      "multi_instance",
      settingsText("settings.advanced.multi_instance.label"),
      settingsText("settings.advanced.multi_instance.hint")
    ]
  ];
  var FIELD_META = Object.fromEntries(
    FIELDS.map(([k, label, hint]) => [k, { label, hint }])
  );
  var ICONS = {
    general: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
    appearance: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    window: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
    notifications: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
    advanced: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>'
  };
  var IS_MAC = /Mac/.test(navigator.platform || navigator.userAgent);
  var IS_WINDOWS = /Win/.test(navigator.platform || navigator.userAgent);
  var IS_LINUX = !IS_MAC && !IS_WINDOWS && /Linux/.test(navigator.userAgent);
  var runtimeCapabilities = BOOT.capabilities;
  if (IS_WINDOWS) {
    FIELD_META.attention_on_message = {
      label: settingsText("settings.notifications.attention.label_windows"),
      hint: settingsText("settings.notifications.attention.hint_windows")
    };
  }
  var TABS = [
    {
      id: "general",
      label: settingsText("settings.tab.general"),
      icon: ICONS.general,
      cards: [
        ["language", "messenger_language"],
        ["spellcheck", "focus_composer_on_return"],
        ["stop_media_autoplay", "download_behavior"],
        ["autostart"]
      ]
    },
    {
      id: "appearance",
      label: settingsText("settings.tab.appearance"),
      icon: ICONS.appearance,
      cards: [
        "theme_section",
        ["accent", "app_font", "font", "system_emoji"],
        ["zoom", "nickname_scope"],
        "app_icon"
      ]
    },
    {
      id: "notifications",
      label: settingsText("settings.tab.notifications"),
      icon: ICONS.notifications,
      cards: [
        ["mute_notifications", "do_not_disturb", "account_notice"],
        ["notification_sound", "hide_notification_preview", "notification_reaction"],
        ["notify_group_chats", "notify_reactions", "muted_conversations"],
        [
          ...IS_MAC ? ["group_notifications_by_conversation"] : [],
          ...IS_MAC || IS_WINDOWS ? ["clear_notifications_on_view", "attention_on_message"] : []
        ],
        ["unread_badge", "badge_mode"],
        ["test_notification"]
      ]
    },
    {
      id: "account",
      label: settingsText("settings.tab.account"),
      icon: ICONS.account,
      cards: [
        "profile",
        ["active_status", "read_receipts", "account_notice", "block_typing_indicator"],
        ["hide_names", "hide_avatars"],
        ["block_telemetry", "strip_link_tracking"],
        ["recover_unsent_messages", "unsent_retention_days", "unsent_messages_kept"]
      ]
    },
    {
      id: "window",
      label: settingsText("settings.tab.window"),
      icon: ICONS.window,
      cards: [
        [
          "always_on_top",
          "global_hotkey",
          "hide_on_close",
          // Windows: the native menu bar never shows next to Chatpane's
          // window buttons (src-tauri/src/title_bar.rs), so nothing to hide.
          ...IS_LINUX ? ["hide_menu_bar"] : []
        ],
        [
          "show_tray",
          ...IS_MAC || IS_LINUX || IS_WINDOWS ? ["tray_icon_style"] : [],
          ...IS_MAC ? ["menu_bar_only"] : [],
          ...IS_WINDOWS ? ["hide_taskbar_icon"] : [],
          "start_to_tray"
        ],
        IS_WINDOWS ? ["hide_on_minimize", "hide_on_focus_loss"] : []
      ]
    },
    {
      id: "advanced",
      label: settingsText("settings.tab.advanced"),
      icon: ICONS.advanced,
      cards: [
        ["automatic_update_checks", "update_check_hours"],
        ["send_with_accelerator", "multi_instance"],
        ["custom_css"],
        ["open_logs", "hold_failures"]
      ]
    }
  ];
  var activeTab = "general";
  try {
    const legacyTab = localStorage.getItem("carrier:settingsTab");
    if (legacyTab !== null) {
      if (localStorage.getItem("chatpane:settingsTab") === null) {
        localStorage.setItem("chatpane:settingsTab", legacyTab);
      }
      localStorage.removeItem("carrier:settingsTab");
    }
    let saved = localStorage.getItem("chatpane:settingsTab");
    if (saved === "privacy") saved = "account";
    else if (saved === "tray") saved = "window";
    if (saved && TABS.some((tab) => tab.id === saved)) activeTab = saved;
  } catch (_) {
  }
  var settings = BOOT.settings;
  var updateStatus = "";
  var statusTimer;
  function setStatus(message, clearAfter) {
    clearTimeout(statusTimer);
    byId("status").textContent = message || updateStatus;
    if (message && clearAfter) statusTimer = setTimeout(() => setStatus(""), clearAfter);
  }
  function svgIcon(inner) {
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
  var autostartStatus = null;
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
      if (status === autostartStatus && JSON.stringify(fresh) === JSON.stringify(settings)) return;
      autostartStatus = status;
      settings = fresh;
      render();
    } catch (e) {
      console.error(e);
    }
  }
  var pendingSave = Promise.resolve();
  function persist(change) {
    pendingSave = pendingSave.then(() => saveSetting(change));
    return pendingSave;
  }
  async function saveSetting(change) {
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
      setStatus(settingsText("settings.status.saved"), 1200);
    } catch (error) {
      setStatus(errorMessage(error));
      console.error(error);
      await refresh();
      render();
    }
  }
  function rowText(label, hint) {
    const text2 = document.createElement("div");
    text2.className = "text";
    const name = document.createElement("div");
    name.className = "label";
    name.textContent = label;
    text2.append(name);
    if (hint) {
      const line = document.createElement("div");
      line.className = "hint";
      line.textContent = hint;
      text2.append(line);
    }
    return text2;
  }
  function buttonRow(label, hint, buttonText, onClick) {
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
  function switchInput(checked) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "switch";
    input.setAttribute("role", "switch");
    input.checked = checked;
    return input;
  }
  function selectRow(current2, fallback, options, label, hint, disabled, onPick) {
    const row = el("label", "row");
    const select = document.createElement("select");
    for (const [value, text2] of options) {
      const option = el("option", "", text2);
      option.value = String(value);
      option.selected = String(current2 || fallback) === String(value);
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
  var themes = null;
  var fonts = null;
  var themeNotice = null;
  var ACCENTS = [
    ["#0866ff", settingsText("settings.appearance.accent.blue")],
    ["#8a3ffc", settingsText("settings.appearance.accent.purple")],
    ["#e0427a", settingsText("settings.appearance.accent.pink")],
    ["#e5484d", settingsText("settings.appearance.accent.red")],
    ["#f27a1a", settingsText("settings.appearance.accent.orange")],
    ["#2ea44f", settingsText("settings.appearance.accent.green")],
    ["#0f9d9a", settingsText("settings.appearance.accent.teal")]
  ];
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
  function untilTime(ms) {
    const end = new Date(ms);
    const options = { hour: "2-digit", minute: "2-digit" };
    if (end.toDateString() !== (/* @__PURE__ */ new Date()).toDateString()) options.weekday = "short";
    return end.toLocaleString(LOCALE, options);
  }
  function el(tag, className = "", text2 = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text2 !== void 0) node.textContent = text2;
    return node;
  }
  function segmented(label, options, current2, onPick) {
    const seg = el("div", "seg");
    seg.setAttribute("role", "radiogroup");
    seg.setAttribute("aria-label", label);
    for (const [value, text2] of options) {
      const b = el("button", "", text2);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(value === current2));
      b.onclick = () => value !== current2 && onPick(value);
      seg.append(b);
    }
    return seg;
  }
  function titledCard(title, control) {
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
    check.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return check;
  }
  var shots = /* @__PURE__ */ new Map();
  var shotsWanted = [];
  var shotsLoading = /* @__PURE__ */ new Set();
  var shotObserver = "IntersectionObserver" in window ? new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        shotObserver?.unobserve(entry.target);
        wantShot(entry.target.dataset.shot);
      }
    },
    { rootMargin: "200px" }
  ) : null;
  function wantShot(key) {
    if (shots.has(key) || shotsLoading.has(key) || shotsWanted.includes(key)) return;
    shotsWanted.push(key);
    void loadShots();
  }
  async function loadShots() {
    while (shotsLoading.size < 3 && shotsWanted.length) {
      const key = shotsWanted.shift();
      shotsLoading.add(key);
      const [mode, ...id] = key.split(":");
      try {
        shots.set(
          key,
          await invoke("catalog_theme_preview", { id: id.join(":"), dark: mode === "dark" })
        );
      } catch (error) {
        shots.set(key, null);
        console.error(error);
      }
      shotsLoading.delete(key);
      const shot = shots.get(key);
      if (shot) {
        for (const box of document.querySelectorAll(
          `[data-shot="${CSS.escape(key)}"]`
        )) {
          box.querySelector(".mini")?.replaceWith(screenshot(shot));
        }
      }
    }
  }
  function forgetPreviews(root) {
    if (!shotObserver) return;
    for (const box of root.querySelectorAll("[data-shot]")) shotObserver.unobserve(box);
  }
  function screenshot(src) {
    const img = el("img", "shot");
    img.src = src;
    img.alt = "";
    return img;
  }
  function themePreview(theme, dark, now = false) {
    const box = el("span", "preview");
    const key = `${previewMode(theme, dark)}:${theme.id}`;
    const shot = shots.get(key);
    if (shot) {
      box.append(screenshot(shot));
    } else {
      box.append(miniature(miniColors(theme, dark, settings.accent_color)));
      if (theme.source.kind === "catalog" && shot === void 0) {
        box.dataset.shot = key;
        if (shotObserver && !now) shotObserver.observe(box);
        else wantShot(key);
      }
    }
    return box;
  }
  var ICON_SVG = {
    // A small checkerboard: the theme has a translucent design (#533).
    translucent: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4.5 4.5h3.5V8H4.5zM8 8h3.5v3.5H8z" fill="currentColor"/></svg>',
    expand: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    grid: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>',
    add: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
  };
  function translucentMark() {
    const mark = el("span", "translucent-mark");
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", settingsText("settings.appearance.theme.translucent"));
    mark.title = settingsText("settings.appearance.theme.translucent");
    mark.innerHTML = ICON_SVG.translucent;
    return mark;
  }
  function showDialog(dialog, onClose, focus) {
    let closed = false;
    let backdrop2 = null;
    const close = () => {
      if (closed) return;
      closed = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      backdrop2?.remove();
      onClose();
      setTimeout(() => focus()?.focus());
    };
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener("close", close);
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) close();
    });
    document.body.append(dialog);
    if (typeof dialog.showModal === "function") dialog.showModal();
    else {
      dialog.setAttribute("open", "");
      dialog.classList.add("no-modal");
      backdrop2 = el("div", "dialog-backdrop");
      backdrop2.onclick = close;
      dialog.before(backdrop2);
      dialog.addEventListener("keydown", (event) => {
        if (event.key === "Escape") close();
        else if (event.key === "Tab") keepTabInside(dialog, event);
      });
    }
    return close;
  }
  function keepTabInside(dialog, event) {
    const stops = [
      ...dialog.querySelectorAll("button, input, select, textarea, a[href], [tabindex]")
    ].filter(
      (stop) => stop.tabIndex >= 0 && !stop.hasAttribute("disabled") && stop.getClientRects().length > 0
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
  function closeButton(onClick) {
    const close = el("button", "dialog-close");
    close.type = "button";
    close.title = settingsText("settings.window.close");
    close.setAttribute("aria-label", close.title);
    close.innerHTML = ICON_SVG.close;
    close.onclick = onClick;
    return close;
  }
  function keepFocus(root, rebuild) {
    const active = document.activeElement;
    const key = active && root.contains(active) ? active.dataset.focus : void 0;
    rebuild();
    if (key && !root.contains(document.activeElement)) {
      root.querySelector(`[data-focus="${CSS.escape(key)}"]`)?.focus();
    }
  }
  var downloading = /* @__PURE__ */ new Map();
  function chooseTheme(theme) {
    if (theme.source.kind !== "catalog") return persist({ key: "color_theme", value: theme.id });
    const queued = downloading.get(theme.id);
    if (queued) {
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
        setStatus(settingsText("settings.status.saved"), 1200);
      } catch (error) {
        themeNotice = { kind: "error", text: errorMessage(error) };
      }
      downloading.delete(theme.id);
      await loadThemes();
      render();
    });
    return pendingSave;
  }
  function themeName(theme) {
    const name = el("span", "name", theme.name);
    if (theme.translucent) name.append(" ", translucentMark());
    if (theme.source.kind !== "builtIn") {
      const from = thirdParty(theme);
      const byline = [
        theme.author ? settingsText("settings.appearance.theme.author", { author: theme.author }) : from ? "" : settingsText("settings.appearance.theme.added_by_you"),
        from ? settingsText("settings.appearance.theme.from", { source: from }) : ""
      ];
      name.append(" ", el("span", "by", byline.filter(Boolean).join(" · ")));
    }
    return name;
  }
  function themeTile(theme, dark) {
    const tile = el("div", "theme-tile");
    const card = el("button", "theme-card");
    card.type = "button";
    card.setAttribute("role", "radio");
    card.dataset.focus = `card:${theme.id}`;
    const selected = (settings.color_theme || "default") === theme.id;
    card.setAttribute("aria-checked", String(selected));
    const otherMode = !!theme.mode && theme.mode !== (dark ? "dark" : "light");
    if (otherMode || !theme.available) card.classList.add("unavailable");
    if (!theme.available) card.setAttribute("aria-disabled", "true");
    const preview = themePreview(theme, dark);
    let state = "";
    if (!theme.available) state = settingsText("settings.appearance.theme.needs_newer");
    else if (downloading.has(theme.id)) state = settingsText("settings.appearance.theme.downloading");
    else if (theme.mode === "dark") state = settingsText("settings.appearance.theme.dark_only");
    else if (theme.mode === "light") state = settingsText("settings.appearance.theme.light_only");
    if (state) preview.append(el("span", "pill", state));
    if (selected) preview.append(checkMark());
    card.append(preview, themeName(theme));
    if (!otherMode) card.title = theme.name;
    else if (theme.mode === "dark")
      card.title = settingsText("settings.appearance.theme.dark_only_title", { name: theme.name });
    else card.title = settingsText("settings.appearance.theme.light_only_title", { name: theme.name });
    card.onclick = () => {
      if (theme.available) void chooseTheme(theme);
    };
    const expand = el("button", "expand");
    expand.type = "button";
    expand.tabIndex = -1;
    expand.dataset.focus = `expand:${theme.id}`;
    expand.title = settingsText("settings.appearance.theme.expand", { name: theme.name });
    expand.setAttribute("aria-label", expand.title);
    expand.innerHTML = ICON_SVG.expand;
    expand.onclick = () => openExpanded(theme, expand);
    tile.append(card, expand);
    return tile;
  }
  function rovingCards(grid) {
    const cards = [...grid.querySelectorAll(".theme-card[role=radio]")];
    if (!cards.length) return;
    const activate = (card) => {
      for (const other of cards) {
        other.tabIndex = other === card ? 0 : -1;
        other.parentElement.querySelector(".expand").tabIndex = other === card ? 0 : -1;
      }
    };
    activate(cards.find((card) => card.getAttribute("aria-checked") === "true") ?? cards[0]);
    grid.addEventListener("focusin", (event) => {
      const card = event.target.closest(".theme-tile")?.querySelector(".theme-card");
      if (card && cards.includes(card)) activate(card);
    });
    grid.onkeydown = (event) => {
      const at = cards.indexOf(event.target);
      if (at < 0) return;
      const [next, previous] = I18N.dir === "rtl" ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
      let target;
      if (event.key === next) target = cards[at + 1];
      else if (event.key === previous) target = cards[at - 1];
      else if (event.key === "Home") target = cards[0];
      else if (event.key === "End") target = cards.at(-1);
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const tile = (card) => card.parentElement;
        const here = tile(cards[at]);
        const rows = [...new Set(cards.map((card) => tile(card).offsetTop))].sort((a, b) => a - b);
        const row = rows[rows.indexOf(here.offsetTop) + (event.key === "ArrowDown" ? 1 : -1)];
        if (row === void 0) return;
        const distance = (card) => Math.abs(tile(card).offsetLeft - here.offsetLeft);
        target = cards.filter((card) => tile(card).offsetTop === row).sort((a, b) => distance(a) - distance(b))[0];
      } else return;
      event.preventDefault();
      target?.focus();
    };
  }
  function themeGrid(list, dark, label) {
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
    const dismiss = el("button", "link-button", settingsText("settings.appearance.theme.dismiss"));
    dismiss.type = "button";
    dismiss.onclick = () => {
      themeNotice = null;
      render();
    };
    notice.append(dismiss);
    return notice;
  }
  var browseState = { query: "", sort: "catalog", filter: "all", source: "" };
  var sources = [];
  async function loadSources() {
    try {
      sources = await invoke("list_theme_sources");
    } catch (error) {
      console.error(error);
    }
    renderSheet();
  }
  var catalogRefresh = null;
  var galleryShown = false;
  var catalogsLoading = false;
  var catalogError = "";
  function refreshCatalogs() {
    catalogRefresh ?? (catalogRefresh = (async () => {
      catalogsLoading = true;
      try {
        await invoke("refresh_theme_catalogs");
        catalogError = "";
      } catch (error) {
        catalogError = errorMessage(error);
      }
      await loadThemes();
      catalogsLoading = false;
      catalogRefresh = null;
      render();
    })());
    return catalogRefresh;
  }
  var sheet = null;
  var FILTER_LABELS = {
    all: settingsText("settings.appearance.theme.browse.all"),
    both: settingsText("settings.appearance.theme.browse.both"),
    dark: settingsText("settings.appearance.theme.dark_only"),
    translucent: settingsText("settings.appearance.theme.translucent"),
    downloaded: settingsText("settings.appearance.theme.browse.downloaded")
  };
  function filterChip(filter, count) {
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
    const title = el("h2", "", settingsText("settings.appearance.theme.browse.title"));
    title.id = "sheet-title";
    head.append(
      title,
      closeButton(() => close())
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
    sort.setAttribute("aria-label", settingsText("settings.appearance.theme.browse.sort"));
    for (const [value, text2] of [
      ["catalog", settingsText("settings.appearance.theme.browse.sort_catalog")],
      ["newest", settingsText("settings.appearance.theme.browse.sort_newest")],
      ["name", settingsText("settings.appearance.theme.browse.sort_name")]
    ]) {
      const option = el("option", "", text2);
      option.value = value;
      option.selected = browseState.sort === value;
      sort.append(option);
    }
    sort.onchange = () => {
      browseState.sort = sort.value;
      renderSheet();
    };
    const sourcesBox = el("div", "sources");
    const addLink = el("button", "secondary", settingsText("settings.appearance.theme.browse.add_link"));
    addLink.type = "button";
    addLink.dataset.focus = "add-link";
    addLink.onclick = () => openAddDialog("add-link");
    tools.append(search, sort, sourcesBox, addLink);
    const chips = el("div", "chips");
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", settingsText("settings.appearance.theme.browse.filter"));
    const body = el("div", "sheet-body");
    const notices = el("div");
    const empty = el("p", "sheet-empty");
    empty.setAttribute("role", "status");
    const grid = el("div");
    body.append(notices, grid, empty);
    inner.append(
      head,
      el("p", "sheet-intro", settingsText("settings.appearance.theme.browse.intro")),
      tools,
      chips,
      body
    );
    dialog.append(inner);
    sheet = { dialog, search, sources: sourcesBox, chips, notices, grid, empty };
    dialog.addEventListener("pointerdown", (event) => {
      if (!sourcesOpen || sourcesBox.contains(event.target)) return;
      sourcesOpen = false;
      sourcesBox.querySelector(".sources-menu").hidden = true;
      sourcesBox.querySelector(".sources-button").setAttribute("aria-expanded", "false");
    });
    renderSheet();
    const close = showDialog(
      dialog,
      () => {
        forgetPreviews(dialog);
        sheet = null;
      },
      () => document.querySelector('[data-focus="browse"]')
    );
    search.focus();
    void refreshCatalogs();
    void loadSources();
  }
  var sourcesOpen = false;
  async function removeSource(source) {
    try {
      settings = await invoke("remove_theme_source", { id: source.id });
      if (browseState.source === source.id) browseState.source = "";
      themeNotice = {
        kind: "ok",
        text: settingsText("settings.appearance.theme.browse.removed_source", { name: source.name })
      };
      await loadThemes();
      await loadSources();
    } catch (error) {
      themeNotice = { kind: "error", text: errorMessage(error) };
    }
    render();
  }
  function sourcesMenu(box) {
    const current2 = sources.find((source) => source.id === browseState.source);
    const button = el(
      "button",
      "sources-button",
      current2?.name ?? settingsText("settings.appearance.theme.browse.all_sources")
    );
    button.type = "button";
    button.dataset.focus = "sources";
    button.setAttribute("aria-expanded", String(sourcesOpen));
    button.setAttribute("aria-controls", "sources-menu");
    button.onclick = () => {
      sourcesOpen = !sourcesOpen;
      renderSheet();
      if (sourcesOpen) box.querySelector('.sources-menu [aria-pressed="true"]')?.focus();
    };
    const menu = el("div", "sources-menu");
    menu.id = "sources-menu";
    menu.hidden = !sourcesOpen;
    menu.setAttribute("role", "group");
    menu.setAttribute("aria-label", settingsText("settings.appearance.theme.browse.sources"));
    const choice = (id, name) => {
      const pick = el("button", "source-pick", name);
      pick.type = "button";
      pick.dataset.focus = `source:${id}`;
      pick.setAttribute("aria-pressed", String(browseState.source === id));
      pick.onclick = () => {
        browseState.source = id;
        sourcesOpen = false;
        renderSheet();
        box.querySelector(".sources-button")?.focus();
      };
      return pick;
    };
    menu.append(choice("", settingsText("settings.appearance.theme.browse.all_sources")));
    for (const source of sources) {
      const row = el("div", "source-row");
      row.append(choice(source.id, source.name));
      if (source.added) {
        const remove = el(
          "button",
          "link-button",
          settingsText("settings.appearance.theme.browse.remove_source")
        );
        remove.type = "button";
        remove.dataset.focus = `remove:${source.id}`;
        remove.setAttribute(
          "aria-label",
          settingsText("settings.appearance.theme.remove", { name: source.name })
        );
        remove.onclick = () => removeSource(source);
        row.append(remove);
      }
      menu.append(row);
    }
    box.onkeydown = (event) => {
      if (event.key !== "Escape" || !sourcesOpen) return;
      event.preventDefault();
      event.stopPropagation();
      sourcesOpen = false;
      renderSheet();
      box.querySelector(".sources-button")?.focus();
    };
    box.replaceChildren(button, menu);
  }
  function renderSheet() {
    if (!sheet) return;
    const current2 = sheet;
    const { total, counts, shown: shown2 } = browse(themes ?? [], browseState, LOCALE);
    current2.search.placeholder = settingsPlural("settings.appearance.theme.browse.search", total);
    current2.search.setAttribute("aria-label", current2.search.placeholder);
    keepFocus(current2.dialog, () => {
      sourcesMenu(current2.sources);
      current2.chips.replaceChildren(
        ...FILTER_ORDER.map((filter) => filterChip(filter, counts[filter]))
      );
      const notices = [];
      if (catalogError) {
        const notice2 = el("div", "notice error");
        notice2.setAttribute("role", "alert");
        notice2.append(el("span", "", catalogError));
        notices.push(notice2);
      }
      const notice = themeNoticeBox();
      if (notice) notices.push(notice);
      current2.notices.replaceChildren(...notices);
      const grid = themeGrid(shown2, pageIsDark(), settingsText("settings.appearance.theme.browse.title"));
      forgetPreviews(current2.grid);
      current2.grid.replaceWith(grid);
      current2.grid = grid;
      rovingCards(grid);
    });
    current2.empty.hidden = shown2.length > 0;
    current2.empty.textContent = catalogsLoading ? settingsText("settings.appearance.theme.browse.loading") : browseState.query.trim() ? settingsText("settings.appearance.theme.browse.no_match") : settingsText("settings.appearance.theme.browse.empty");
  }
  function openExpanded(theme, opener) {
    const container = opener.closest("dialog") ?? byId("rows");
    const key = opener.dataset.focus;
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
    const facts = [];
    if (theme.source.kind !== "builtIn" && theme.author)
      facts.push(settingsText("settings.appearance.theme.author", { author: theme.author }));
    const from = thirdParty(theme);
    if (from) facts.push(settingsText("settings.appearance.theme.from", { source: from }));
    if (theme.bytes) {
      facts.push(
        new Intl.NumberFormat(LOCALE, {
          style: "unit",
          unit: "kilobyte",
          unitDisplay: "short",
          maximumFractionDigits: 0
        }).format(Math.max(1, Math.round(theme.bytes / 1024)))
      );
    }
    const text2 = el("div", "expanded-text");
    text2.append(title);
    if (facts.length) text2.append(el("p", "expanded-facts", facts.join(" · ")));
    if (theme.description) text2.append(el("p", "", theme.description));
    if (theme.translucent) {
      const line = el("p", "expanded-translucent");
      line.append(
        translucentMark(),
        el("span", "", settingsText("settings.appearance.theme.translucent_design"))
      );
      line.firstElementChild.removeAttribute("role");
      line.firstElementChild.setAttribute("aria-hidden", "true");
      text2.append(line);
    }
    const foot = el("div", "expanded-foot");
    const modes = el("div");
    const drawModes = () => {
      if (theme.mode) {
        modes.replaceChildren(
          el(
            "span",
            "hint",
            theme.mode === "dark" ? settingsText("settings.appearance.theme.dark_only") : settingsText("settings.appearance.theme.light_only")
          )
        );
        return;
      }
      const seg = segmented(
        settingsText("settings.appearance.theme.preview_mode"),
        [
          ["light", settingsText("settings.appearance.theme.mode.light")],
          ["dark", settingsText("settings.appearance.theme.mode.dark")]
        ],
        dark ? "dark" : "light",
        (value) => {
          dark = value === "dark";
          draw();
          drawModes();
          modes.querySelector('[aria-checked="true"]')?.focus();
        }
      );
      modes.replaceChildren(seg);
    };
    drawModes();
    const use = el("button", "action", settingsText("settings.appearance.theme.use"));
    use.type = "button";
    use.disabled = !theme.available;
    if (!theme.available) use.textContent = settingsText("settings.appearance.theme.needs_newer");
    use.onclick = () => {
      close();
      void chooseTheme(theme);
    };
    foot.append(modes, use);
    inner.append(
      closeButton(() => close()),
      frame,
      text2,
      foot
    );
    dialog.append(inner);
    const close = showDialog(
      dialog,
      () => {
      },
      () => opener.isConnected ? opener : container.querySelector(`[data-focus="${CSS.escape(key)}"]`)
    );
    (use.disabled ? inner.querySelector(".dialog-close") : use)?.focus();
  }
  function openAddDialog(opener) {
    const container = sheet?.dialog ?? byId("rows");
    const dialog = el("dialog", "add-dialog");
    dialog.setAttribute("aria-labelledby", "add-title");
    const inner = el("div", "add-inner");
    const title = el("h2", "", settingsText("settings.appearance.theme.link.title"));
    title.id = "add-title";
    const input = el("input", "link-input");
    input.type = "url";
    input.dir = "ltr";
    input.placeholder = "https://github.com/…";
    input.spellcheck = false;
    input.autocomplete = "off";
    input.setAttribute("aria-label", settingsText("settings.appearance.theme.link.label"));
    const result = el("div", "add-result");
    result.setAttribute("role", "status");
    const file = el("button", "link-button", settingsText("settings.appearance.theme.link.file"));
    file.type = "button";
    file.onclick = () => {
      close();
      void addTheme();
    };
    const cancel = el("button", "secondary", settingsText("settings.appearance.theme.link.cancel"));
    cancel.type = "button";
    cancel.onclick = () => close();
    const add = el("button", "action", settingsText("settings.appearance.theme.link.add_theme"));
    add.type = "button";
    add.disabled = true;
    const foot = el("div", "add-foot");
    const buttons = el("div", "row-controls");
    buttons.append(cancel, add);
    foot.append(file, buttons);
    inner.append(
      title,
      el("p", "add-intro", settingsText("settings.appearance.theme.link.intro")),
      input,
      result,
      el("p", "add-note", settingsText("settings.appearance.theme.link.note")),
      foot
    );
    dialog.append(inner);
    let found = null;
    let asked = 0;
    let timer;
    let closed = false;
    const showError = (message) => {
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
      result.replaceChildren(el("p", "hint", settingsText("settings.appearance.theme.link.looking")));
      try {
        const what = await invoke("inspect_theme_link", { link });
        if (ask !== asked) return;
        found = { link, what };
        result.replaceChildren(foundBox(what));
        add.textContent = what.kind === "collection" ? settingsText("settings.appearance.theme.link.add_collection") : settingsText("settings.appearance.theme.link.add_theme");
        add.disabled = false;
      } catch (error) {
        if (ask === asked) showError(errorMessage(error));
      }
    };
    const addLink = async () => {
      if (!found || found.link !== input.value.trim()) return;
      const { link } = found;
      add.disabled = true;
      input.disabled = true;
      try {
        const added = await invoke("add_theme_link", { link });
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
            text: settingsText("settings.appearance.theme.link.added_theme", { name: added.name })
          };
          await persist({ key: "color_theme", value: added.id });
          return;
        }
        themeNotice = {
          kind: "ok",
          text: settingsText("settings.appearance.theme.link.added_collection", { name: added.name })
        };
        await loadThemes();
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
      () => container.querySelector(`[data-focus="${CSS.escape(opener)}"]`)
    );
    input.focus();
  }
  function foundBox(what) {
    const box = el("div", "found");
    const head = el("p", "found-head");
    head.append(
      el(
        "b",
        "",
        what.kind === "collection" ? settingsText("settings.appearance.theme.link.collection") : settingsText("settings.appearance.theme.link.theme")
      )
    );
    const facts = [what.source];
    if (what.kind === "collection")
      facts.push(settingsPlural("settings.appearance.theme.link.count", what.count));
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
        text: added ? settingsText("settings.appearance.theme.added", { name: added.name }) : settingsText("settings.appearance.theme.added_unnamed")
      };
      await persist({ key: "color_theme", value: id });
    } catch (e) {
      themeNotice = { kind: "error", text: errorMessage(e) };
      render();
    }
  }
  async function removeTheme(theme) {
    try {
      await invoke("remove_theme", { id: theme.id });
      await loadThemes();
      themeNotice = {
        kind: "ok",
        text: settingsText("settings.appearance.theme.removed", { name: theme.name })
      };
      if ((settings.color_theme || "default") === theme.id)
        await persist({ key: "color_theme", value: "default" });
      else render();
    } catch (e) {
      themeNotice = { kind: "error", text: errorMessage(e) };
      render();
    }
  }
  function browseCard(more) {
    const card = el("button", "theme-card theme-browse");
    card.type = "button";
    card.dataset.focus = "browse";
    const box = el("span", "preview");
    if (more > 0) {
      box.append(
        el("span", "count", more.toLocaleString(LOCALE)),
        el("span", "", settingsPlural("settings.appearance.theme.more_themes", more))
      );
    } else {
      box.innerHTML = ICON_SVG.grid;
    }
    card.append(box, el("span", "name", settingsText("settings.appearance.theme.browse")));
    card.onclick = openSheet;
    return card;
  }
  var backdrop = BOOT.backdrop;
  var EFFECT_NAMES = {
    mica: "Mica",
    mica_alt: "Mica Alt",
    acrylic: "Acrylic"
  };
  var MARK = "\0";
  function markedHint(text2) {
    const hint = el("div", "hint");
    text2.split(MARK).forEach((part, at) => {
      if (at) hint.append(translucentMark());
      hint.append(part);
    });
    return hint;
  }
  function translucentBlocker(selected) {
    const system = {
      transparency_off: IS_MAC ? settingsText("settings.appearance.translucent.transparency_off_mac") : settingsText("settings.appearance.translucent.transparency_off_windows"),
      system_too_old: IS_MAC ? settingsText("settings.appearance.translucent.too_old_mac") : settingsText("settings.appearance.translucent.too_old_windows"),
      x11: settingsText("settings.appearance.translucent.x11"),
      no_blur: settingsText("settings.appearance.translucent.no_blur"),
      unsupported: settingsText("settings.appearance.translucent.unsupported")
    };
    const reason = backdrop.unavailable;
    if (reason && reason !== "failed") return { hint: system[reason], blocks: true };
    if (!selected?.downloaded) {
      return { hint: settingsText("settings.appearance.translucent.hint", { icon: MARK }), blocks: true };
    }
    if (!selected.translucent) {
      const name = selected.name;
      return {
        hint: settingsText("settings.appearance.translucent.no_design", { name, icon: MARK }),
        blocks: true
      };
    }
    if (selected.mode && selected.mode !== (pageIsDark() ? "dark" : "light")) {
      const name = selected.name;
      const only = selected.mode === "dark" ? settingsText("settings.appearance.theme.dark_only_title", { name }) : settingsText("settings.appearance.theme.light_only_title", { name });
      return { hint: only, blocks: true };
    }
    if (reason === "failed")
      return { hint: settingsText("settings.appearance.translucent.failed"), blocks: false };
    return null;
  }
  function translucentRows(selected) {
    const blocker = translucentBlocker(selected);
    const blocked = !!blocker?.blocks;
    const row = el("label", "row");
    const input = switchInput(settings.translucent_window && !blocked);
    input.disabled = blocked;
    input.dataset.focus = "translucent";
    input.onchange = () => persist({ key: "translucent_window", value: input.checked });
    const text2 = rowText(settingsText("settings.appearance.translucent.label"));
    text2.append(
      markedHint(blocker?.hint ?? settingsText("settings.appearance.translucent.hint", { icon: MARK }))
    );
    row.append(text2, input);
    if (backdrop.effects.length < 2) return [row];
    const effect = selectRow(
      settings.window_effect,
      backdrop.effects[0],
      backdrop.effects.map((value) => [value, EFFECT_NAMES[value]]),
      settingsText("settings.appearance.translucent.effect.label"),
      settingsText("settings.appearance.translucent.effect.hint"),
      blocked || !settings.translucent_window,
      (value) => persist({ key: "window_effect", value })
    );
    effect.querySelector("select").dataset.focus = "effect";
    return [row, effect];
  }
  function themeSection() {
    const wrap = titledCard(
      settingsText("settings.appearance.theme.title"),
      segmented(
        settingsText("settings.appearance.theme.mode_label"),
        [
          ["system", settingsText("settings.appearance.theme.mode.system")],
          ["light", settingsText("settings.appearance.theme.mode.light")],
          ["dark", settingsText("settings.appearance.theme.mode.dark")]
        ],
        settings.theme,
        (value) => persist({ key: "theme", value })
      )
    );
    if (!themes) {
      loadThemes().then(render);
      return wrap;
    }
    if (!galleryShown) {
      galleryShown = true;
      void refreshCatalogs();
    }
    const dark = pageIsDark();
    const selected = themes.find((theme) => theme.id === (settings.color_theme || "default"));
    const grid = themeGrid(yourThemes(themes, LOCALE), dark, settingsText("settings.appearance.theme.title"));
    const more = catalogThemes(themes).filter((theme) => !theme.downloaded).length;
    grid.append(browseCard(more));
    const add = el("button", "theme-card theme-add");
    add.type = "button";
    add.dataset.focus = "add";
    const addPreview = el("span", "preview");
    addPreview.innerHTML = ICON_SVG.add;
    addPreview.append(el("span", "", settingsText("settings.appearance.theme.add_theme")));
    add.append(addPreview);
    add.onclick = () => openAddDialog(add.dataset.focus);
    grid.append(add);
    rovingCards(grid);
    const links = el("div", "theme-links");
    const folder = el("button", "link-button", settingsText("settings.appearance.theme.open_folder"));
    folder.type = "button";
    folder.onclick = () => invoke("open_themes_folder").catch((e) => setStatus(String(e)));
    links.append(folder);
    const guide = el("button", "link-button", settingsText("settings.appearance.theme.guide"));
    guide.type = "button";
    guide.onclick = () => invoke("open_theme_guide").catch((e) => setStatus(String(e)));
    links.append(guide);
    if (selected?.downloaded && selected.source.kind !== "builtIn") {
      const remove = el(
        "button",
        "link-button",
        settingsText("settings.appearance.theme.remove", { name: selected.name })
      );
      remove.type = "button";
      remove.onclick = () => removeTheme(selected);
      links.append(remove);
    }
    links.append(el("span", "hint", settingsText("settings.appearance.theme.custom_css_note")));
    wrap.append(grid, ...translucentRows(selected), links);
    const notice = themeNoticeBox();
    if (notice) wrap.append(notice);
    return wrap;
  }
  function accentPicker() {
    const box = el("div", "row");
    const row = el("div", "swatches");
    row.setAttribute("role", "radiogroup");
    row.setAttribute("aria-label", settingsText("settings.appearance.accent.label"));
    const current2 = (settings.accent_color || "").toLowerCase();
    const swatch = (className, color, name, value) => {
      const b = el("button", `swatch ${className}`);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-label", name);
      b.title = name;
      if (color) b.style.background = color;
      b.setAttribute("aria-checked", String(value === current2));
      b.onclick = () => persist({ key: "accent_color", value });
      return b;
    };
    row.append(swatch("theme-accent", "", settingsText("settings.appearance.accent.theme"), ""));
    for (const [color, name] of ACCENTS) row.append(swatch("", color, name, color));
    const isCustom = current2 && !ACCENTS.some(([color]) => color === current2);
    const custom = swatch(
      "custom",
      isCustom ? current2 : "",
      settingsText("settings.appearance.accent.custom"),
      isCustom ? current2 : "custom"
    );
    const input = document.createElement("input");
    input.type = "color";
    input.value = current2 || "#0866ff";
    input.hidden = true;
    input.onchange = () => persist({ key: "accent_color", value: input.value.toLowerCase() });
    custom.onclick = () => input.click();
    row.append(custom, input);
    box.append(
      rowText(settingsText("settings.appearance.accent.label"), settingsText("settings.appearance.accent.hint")),
      row
    );
    return box;
  }
  function appFontPicker() {
    return fontRow(
      "app_font",
      settingsText("settings.appearance.app_font.label"),
      settingsText("settings.appearance.app_font.hint")
    );
  }
  function fontPicker() {
    return fontRow(
      "message_font",
      settingsText("settings.appearance.font.label"),
      settingsText("settings.appearance.font.hint")
    );
  }
  function fontRow(key, label, hint) {
    const box = el("label", "row");
    const select = document.createElement("select");
    select.setAttribute("aria-label", label);
    const current2 = settings[key] || "";
    const options = [["", settingsText("settings.appearance.font.follow_theme")]];
    for (const family of fonts || []) options.push([family, family]);
    if (current2 && !(fonts || []).includes(current2)) options.push([current2, current2]);
    for (const [value, text2] of options) {
      const o = document.createElement("option");
      o.value = value;
      o.textContent = text2;
      o.selected = value === current2;
      select.append(o);
    }
    if (!fonts) {
      fonts = [];
      invoke("list_fonts").then((list) => {
        fonts = list;
        render();
      }).catch((e) => console.error(e));
    }
    select.onchange = () => persist({ key, value: select.value });
    box.append(rowText(label, hint), select);
    return box;
  }
  var APP_ICONS = [
    ["color-light", settingsText("settings.appearance.app_icon.color")],
    ["color-dark", settingsText("settings.appearance.app_icon.color_dark")],
    ["mono-light", settingsText("settings.appearance.app_icon.mono")],
    ["mono-dark", settingsText("settings.appearance.app_icon.mono_dark")]
  ];
  function iconTiles(key, label) {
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
  function appIconSection() {
    const card = el("section", "card");
    const body = el("div", "icon-card");
    const left = el("div");
    const title = el("h2", "card-title", settingsText("settings.appearance.app_icon.title"));
    title.style.margin = "0";
    const toggle = el("label", "icon-switch");
    const perMode = !!settings.app_icon_dark;
    const input = switchInput(perMode);
    input.onchange = () => persist({ key: "app_icon_dark_mode", value: input.checked });
    toggle.append(input, el("span", "", settingsText("settings.appearance.app_icon.per_mode")));
    left.append(title, toggle);
    const rows = el("div", "icon-rows");
    if (perMode) {
      rows.append(
        el("div", "mode", settingsText("settings.appearance.app_icon.light_mode")),
        iconTiles("app_icon", settingsText("settings.appearance.app_icon.light_label"))
      );
      rows.append(
        el("div", "mode", settingsText("settings.appearance.app_icon.dark_mode")),
        iconTiles("app_icon_dark", settingsText("settings.appearance.app_icon.dark_label"))
      );
    } else {
      rows.append(iconTiles("app_icon", settingsText("settings.appearance.app_icon.title")));
    }
    body.append(left, rows);
    card.append(body);
    if (IS_LINUX) {
      card.append(el("div", "section-hint", settingsText("settings.appearance.app_icon.linux_hint")));
    }
    return card;
  }
  function zoomRow() {
    const percent = new Intl.NumberFormat(LOCALE, { style: "percent" });
    const options = [];
    for (let z = 30; z <= 200; z += 10) options.push([z, percent.format(z / 100)]);
    const current2 = Number(settings.zoom) || 100;
    if (!options.some(([v]) => Number(v) === current2)) {
      options.push([current2, percent.format(current2 / 100)]);
      options.sort((a, b) => Number(a[0]) - Number(b[0]));
    }
    return selectRow(
      settings.zoom,
      100,
      options,
      settingsText("settings.appearance.zoom.label"),
      settingsText("settings.appearance.zoom.hint"),
      false,
      (value) => persist({ key: "zoom", value })
    );
  }
  function mutedConversationsRow() {
    const current2 = settings.muted_conversations || (settings.ignore_muted_conversations === false ? "include" : "ignore");
    return selectRow(
      settings.muted_conversations,
      current2,
      [
        ["ignore", settingsText("settings.notifications.muted_conversations.ignore")],
        ["badge", settingsText("settings.notifications.muted_conversations.badge")],
        ["include", settingsText("settings.notifications.muted_conversations.include")]
      ],
      settingsText("settings.notifications.muted_conversations.label"),
      settingsText("settings.notifications.muted_conversations.hint"),
      false,
      (value) => persist({ key: "muted_conversations", value })
    );
  }
  var sounds = null;
  var soundValue = (sound) => JSON.stringify(sound);
  function notificationSoundRow() {
    const row = el("div", "row");
    const select = document.createElement("select");
    select.id = "message-sound";
    select.setAttribute("aria-label", settingsText("settings.notifications.notification_sound.label"));
    const current2 = settings.notification_sound_choice ?? (settings.notification_sound === false ? "off" : "default");
    const options = [
      ["off", settingsText("settings.notifications.notification_sound.off")],
      ["default", settingsText("settings.notifications.notification_sound.default")],
      ["messenger", settingsText("settings.notifications.notification_sound.messenger")]
    ];
    for (const { label: label2, sound } of sounds || []) options.push([sound, label2]);
    options.push(["choose", settingsText("settings.notifications.notification_sound.choose")]);
    for (const [sound, label2] of options) {
      const o = document.createElement("option");
      o.value = sound === "choose" ? "choose" : soundValue(sound);
      o.textContent = label2;
      select.append(o);
    }
    select.value = soundValue(current2);
    if (select.value !== soundValue(current2)) select.value = soundValue("default");
    const shown2 = select.value;
    const selectedSound = () => {
      const choice = options.find(
        ([sound]) => sound !== "choose" && soundValue(sound) === select.value
      )?.[0];
      return choice && choice !== "choose" ? choice : null;
    };
    if (!sounds) {
      sounds = [];
      invoke("notification_sounds").then((list) => {
        sounds = list;
        render();
      }).catch((e) => console.error(e));
    }
    select.onchange = async () => {
      if (select.value !== "choose") {
        const sound = selectedSound();
        if (sound === "messenger") {
          select.disabled = true;
          try {
            await invoke("copy_messenger_sound");
          } catch (e) {
            select.value = shown2;
            select.disabled = false;
            setStatus(errorMessage(e));
            return;
          }
        }
        if (sound) await persist({ key: "notification_sound_choice", value: sound });
        return;
      }
      select.value = shown2;
      try {
        const picked = await invoke("choose_notification_sound");
        if (!picked) return;
        sounds = null;
        await persist({ key: "notification_sound_choice", value: picked });
      } catch (e) {
        setStatus(errorMessage(e));
      }
    };
    const preview = el("button", "secondary", settingsText("settings.notifications.notification_sound.preview"));
    preview.type = "button";
    preview.disabled = shown2 === soundValue("off");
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
  function notificationReactionRow() {
    return selectRow(
      settings.notification_reaction,
      "👍",
      [
        ["👍", "👍"],
        ["❤", "❤️"],
        ["😆", "😆"],
        ["😮", "😮"],
        ["😢", "😢"],
        ["😡", "😡"]
      ],
      settingsText("settings.notifications.notification_reaction.label"),
      settingsText("settings.notifications.notification_reaction.hint"),
      false,
      (value) => persist({ key: "notification_reaction", value })
    );
  }
  function updateCheckHoursRow() {
    return selectRow(
      settings.update_check_hours,
      4,
      [
        [1, settingsText("settings.advanced.update_check_hours.hourly")],
        [4, settingsText("settings.advanced.update_check_hours.four_hours")],
        [24, settingsText("settings.advanced.update_check_hours.daily")]
      ],
      settingsText("settings.advanced.update_check_hours.label"),
      settingsText("settings.advanced.update_check_hours.hint"),
      !settings.automatic_update_checks || !runtimeCapabilities.automaticUpdateChecks,
      (value) => persist({ key: "update_check_hours", value })
    );
  }
  function unsentRetentionRow() {
    return selectRow(
      settings.unsent_retention_days,
      7,
      [
        [7, settingsText("settings.unsent.retention.week")],
        [30, settingsText("settings.unsent.retention.month")]
      ],
      settingsText("settings.unsent.retention.label"),
      settingsText("settings.unsent.retention.hint"),
      !settings.recover_unsent_messages,
      (value) => persist({ key: "unsent_retention_days", value })
    );
  }
  var unsentKept = null;
  var unsentKeptRowShown = null;
  async function refreshUnsentKept() {
    try {
      unsentKept = await invoke("unsent_messages_count");
    } catch (error) {
      console.error(error);
      unsentKept = null;
    }
    if (unsentKeptRowShown) showUnsentKept(unsentKeptRowShown);
  }
  function showUnsentKept(row) {
    row.querySelector(".hint").textContent = unsentKept === null ? settingsText("settings.unsent.kept.hint") : unsentKept === 0 ? settingsText("settings.unsent.kept.none") : settingsText("settings.unsent.kept.count", { count: unsentKept });
    row.querySelector("button").disabled = !settings.recover_unsent_messages || unsentKept === 0;
  }
  function unsentKeptRow() {
    const row = buttonRow(
      settingsText("settings.unsent.kept.label"),
      settingsText("settings.unsent.kept.hint"),
      settingsText("settings.unsent.kept.delete"),
      async (button) => {
        button.disabled = true;
        try {
          if (await invoke("delete_unsent_messages")) {
            setStatus(settingsText("settings.unsent.kept.deleted"), 2e3);
          }
        } catch (error) {
          setStatus(errorMessage(error));
        }
        await refreshUnsentKept();
      }
    );
    showUnsentKept(row);
    unsentKeptRowShown = row;
    return row;
  }
  function badgeModeRow() {
    return selectRow(
      settings.badge_mode,
      "messages",
      [
        ["messages", settingsText("settings.notifications.badge_mode.messages")],
        ["conversations", settingsText("settings.notifications.badge_mode.conversations")],
        ["dot", settingsText("settings.notifications.badge_mode.dot")]
      ],
      settingsText("settings.notifications.badge_mode.label"),
      settingsText("settings.notifications.badge_mode.hint"),
      !settings.unread_badge,
      (value) => persist({ key: "badge_mode", value })
    );
  }
  function downloadBehaviorRow() {
    return selectRow(
      settings.download_behavior,
      "downloads",
      [
        ["downloads", settingsText("settings.general.download_behavior.downloads")],
        ["ask", settingsText("settings.general.download_behavior.ask")]
      ],
      settingsText("settings.general.download_behavior.label"),
      settingsText("settings.general.download_behavior.hint"),
      false,
      (value) => persist({ key: "download_behavior", value })
    );
  }
  function languageRow() {
    const current2 = settings.language || "system";
    const system = I18N.languages.find(({ code }) => code === I18N.system);
    const select = document.createElement("select");
    select.setAttribute("aria-label", settingsText("settings.general.language.label"));
    const options = [
      [
        "system",
        settingsText("settings.general.language.system", { language: system ? system.name : I18N.system })
      ]
    ];
    for (const { code, name } of I18N.languages) options.push([code, name]);
    for (const [value, text2] of options) {
      const o = el("option", "", text2);
      o.value = value;
      if (value !== "system") o.lang = value;
      o.selected = value === current2;
      select.append(o);
    }
    select.onchange = () => persist({ key: "language", value: select.value });
    const controls = el("div", "row-controls");
    controls.append(select);
    const pending = (current2 === "system" ? I18N.system : current2) !== I18N.lang;
    if (pending) {
      const restart = el("button", "secondary", settingsText("settings.general.language.restart"));
      restart.type = "button";
      restart.onclick = () => invoke("restart_app").catch((e) => setStatus(errorMessage(e)));
      controls.append(restart);
    }
    const hint = pending ? settingsText("settings.general.language.restart_hint") : settingsText("settings.general.language.hint");
    const row = el("div", "row");
    row.append(rowText(settingsText("settings.general.language.label"), hint), controls);
    return row;
  }
  function messengerLanguageRow() {
    return markSynced(
      buttonRow(
        settingsText("settings.general.messenger_language.label"),
        settingsText("settings.general.messenger_language.hint"),
        settingsText("settings.general.messenger_language.change"),
        () => invoke("open_facebook_language").catch((e) => setStatus(errorMessage(e)))
      )
    );
  }
  function trayIconStyleRow() {
    return selectRow(
      settings.tray_icon_style,
      "color",
      [
        ["color", settingsText("settings.tray.tray_icon_style.color")],
        ["symbolic", settingsText("settings.tray.tray_icon_style.symbolic")]
      ],
      settingsText("settings.tray.tray_icon_style.label"),
      IS_MAC ? settingsText("settings.tray.tray_icon_style.hint_mac") : settingsText("settings.tray.tray_icon_style.hint"),
      false,
      (value) => persist({ key: "tray_icon_style", value })
    );
  }
  function nicknameScope(current2) {
    return current2.nickname_scope || (current2.show_nicknames === false ? "off" : current2.nicknames_group_only ? "groups" : "all");
  }
  function nicknameRow() {
    return selectRow(
      settings.nickname_scope,
      nicknameScope(settings),
      [
        ["all", settingsText("settings.appearance.nickname_scope.all")],
        ["groups", settingsText("settings.appearance.nickname_scope.groups")],
        ["direct", settingsText("settings.appearance.nickname_scope.direct")],
        ["off", settingsText("settings.appearance.nickname_scope.off")]
      ],
      settingsText("settings.appearance.nickname_scope.label"),
      settingsText("settings.appearance.nickname_scope.hint"),
      false,
      (value) => persist({ key: "nickname_scope", value })
    );
  }
  function switchRow(key) {
    const meta = FIELD_META[key];
    const row = document.createElement("label");
    row.className = "row";
    const cb = switchInput(
      key === "hide_names" || key === "hide_avatars" ? (settings[key] ?? settings.hide_names_avatars) === true : !!settings[key]
    );
    const trayRequired = IS_WINDOWS && (settings.hide_on_minimize || settings.hide_on_focus_loss || settings.hide_taskbar_icon);
    const runtimeUnavailable = key === "multi_instance" && !runtimeCapabilities.multiInstance || key === "autostart" && !runtimeCapabilities.autostart || key === "automatic_update_checks" && !runtimeCapabilities.automaticUpdateChecks;
    if (key === "show_tray" && trayRequired || runtimeUnavailable) {
      cb.disabled = true;
    }
    cb.onchange = () => persist({ key, value: cb.checked });
    let hint = meta.hint;
    const pausedUntil = settings.notifications_paused_until;
    if (key === "mute_notifications" && typeof pausedUntil === "number" && pausedUntil > Date.now()) {
      hint = settingsText("settings.notifications.mute_notifications.paused", { time: untilTime(pausedUntil) });
    } else if (key === "show_tray" && trayRequired) {
      hint = settingsText("settings.tray.show_tray.required_hint");
    } else if (runtimeUnavailable) {
      if (key === "automatic_update_checks" && runtimeCapabilities.debug) {
        hint = settingsText("settings.unavailable.debug_updates");
      } else if (key === "multi_instance") {
        hint = settingsText("settings.unavailable.snap_single_instance");
      } else if (runtimeCapabilities.snap) {
        hint = key === "autostart" ? settingsText("settings.unavailable.snap_autostart") : settingsText("settings.unavailable.snap_managed");
      } else {
        hint = settingsText("settings.unavailable.environment");
      }
    }
    row.append(rowText(meta.label, hint), cb);
    return row;
  }
  function selectTab(id, focus) {
    if (id !== activeTab) {
      activeTab = id;
      try {
        localStorage.setItem("chatpane:settingsTab", id);
      } catch (_) {
      }
      render();
      if (id === "account") void refreshUnsentKept();
    }
    if (focus) {
      const el2 = byId(`tab-${id}`);
      if (el2) el2.focus();
    }
  }
  function onTabKeydown(e, id) {
    const i = TABS.findIndex((tab) => tab.id === id);
    if (i < 0) return;
    const [next, previous] = I18N.dir === "rtl" ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
    let j = null;
    if (e.key === next) j = (i + 1) % TABS.length;
    else if (e.key === previous) j = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = TABS.length - 1;
    if (j === null) return;
    e.preventDefault();
    selectTab(TABS[j].id, true);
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
    byId("rows").setAttribute("aria-labelledby", `tab-${activeTab}`);
  }
  function testNotificationRow() {
    return buttonRow(
      settingsText("settings.notifications.test.label"),
      settingsText("settings.notifications.test.hint"),
      settingsText("settings.notifications.test.send"),
      async (btn, row) => {
        const hint = row.querySelector(".hint");
        hint.setAttribute("role", "status");
        btn.disabled = true;
        hint.textContent = settingsText("settings.notifications.test.sending");
        try {
          hint.textContent = await invoke("send_test_notification");
        } catch (e) {
          hint.textContent = errorMessage(e);
        } finally {
          btn.disabled = false;
        }
      }
    );
  }
  function autostartRow() {
    const row = switchRow("autostart");
    if (autostartStatus !== "needs-approval") return row;
    const rows = document.createDocumentFragment();
    rows.append(
      row,
      buttonRow(
        settingsText("settings.tray.autostart.approval.label"),
        settingsText("settings.tray.autostart.approval.hint"),
        settingsText("settings.tray.autostart.approval.open"),
        () => invoke("open_login_items").catch(console.error)
      )
    );
    return rows;
  }
  function openLogsRow() {
    return buttonRow(
      settingsText("settings.advanced.logs.label"),
      settingsText("settings.advanced.logs.hint"),
      settingsText("settings.advanced.logs.open"),
      async () => {
        try {
          await invoke("open_log_folder");
        } catch (e) {
          setStatus(settingsText("settings.advanced.logs.open_failed"));
          console.error(e);
        }
      }
    );
  }
  function customCssRow() {
    return buttonRow(
      settingsText("settings.advanced.custom_css.label"),
      settingsText("settings.advanced.custom_css.hint"),
      settingsText("settings.advanced.custom_css.open"),
      async () => {
        try {
          await invoke("open_custom_css");
          setStatus(settingsText("settings.advanced.custom_css.opened"));
        } catch (e) {
          setStatus(settingsText("settings.advanced.custom_css.open_failed"));
          console.error(e);
        }
      }
    );
  }
  var messengerAccount = {
    state: null,
    error: "",
    loading: false
  };
  var profile;
  var profileLoading = false;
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
  function profileSection() {
    const card = el("section", "card profile");
    let avatar;
    if (profile?.picture) {
      const picture = el("img", "avatar");
      picture.alt = "";
      picture.src = profile.picture;
      avatar = picture;
    } else {
      avatar = el("div", "avatar");
      avatar.append(svgIcon(ICONS.account));
    }
    const name = profile === void 0 ? "" : profile?.name || settingsText("settings.account.profile.unknown");
    const logOut = el("button", "secondary", settingsText("settings.account.log_out"));
    logOut.type = "button";
    logOut.onclick = () => invoke("log_out").catch((e) => setStatus(errorMessage(e)));
    card.append(avatar, el("div", "name", name), logOut);
    return card;
  }
  function showsAccount() {
    const tab = TABS.find((entry) => entry.id === activeTab);
    return !!tab?.cards.some((card) => Array.isArray(card) && card.includes("account_notice"));
  }
  var quietRead = false;
  var queuedAccountChanges = [];
  var accountBusy = () => messengerAccount.loading && !quietRead;
  async function loadMessengerAccount(change) {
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
      messengerAccount.state = change ? await invoke("set_messenger_account", { change }) : await invoke("messenger_account");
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
  function markSynced(row) {
    const chip = el("span", "sync-chip", settingsText("settings.account.sync_chip"));
    chip.title = settingsText("settings.account.sync_tip");
    chip.prepend(svgIcon(ICONS.cloud));
    row.querySelector(".label").append(chip);
    return row;
  }
  function accountWaitingHint(hint) {
    const { loading, error } = messengerAccount;
    if (!loading && !error) queueMicrotask(() => loadMessengerAccount());
    return error ? hint : settingsText("settings.account.loading");
  }
  function accountToggleRow(setting, label, hint) {
    const state = messengerAccount.state;
    const value = state ? state[setting] : null;
    const row = el("label", "row");
    const cb = switchInput(value === true);
    cb.disabled = value === null || accountBusy();
    cb.onchange = () => loadMessengerAccount({ setting, value: cb.checked });
    if (!state) hint = accountWaitingHint(hint);
    else if (value === null) hint = settingsText("settings.account.not_reported");
    row.append(rowText(label, hint), cb);
    return markSynced(row);
  }
  function activeStatusRow() {
    return accountToggleRow(
      "activeStatus",
      settingsText("settings.account.active_status.label"),
      settingsText("settings.account.active_status.hint")
    );
  }
  function readReceiptsRow() {
    return accountToggleRow(
      "readReceipts",
      settingsText("settings.account.read_receipts.label"),
      settingsText("settings.account.read_receipts.hint")
    );
  }
  function accountNotice() {
    const { error } = messengerAccount;
    if (!error) return document.createDocumentFragment();
    const notice = el("div", "notice error");
    notice.setAttribute("role", "alert");
    notice.append(el("span", "", error));
    const retry = el("button", "link-button", settingsText("settings.account.retry"));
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
    const options = [
      ["0", settingsText("settings.account.dnd.off")],
      ["60", settingsText("settings.account.dnd.one_hour")],
      ["480", settingsText("settings.account.dnd.eight_hours")],
      ["1440", settingsText("settings.account.dnd.day")],
      ["-1", settingsText("settings.account.dnd.until_off")]
    ];
    let current2 = until === -1 ? "-1" : "0";
    let hint = settingsText("settings.account.dnd.hint");
    if (!state) {
      hint = accountWaitingHint(hint);
    } else if (until === null) {
      hint = settingsText("settings.account.dnd.not_reported");
    } else if (until === -1) {
      hint = settingsText("settings.account.dnd.on_until_off_hint");
    } else if (until !== null && until * 1e3 > Date.now()) {
      current2 = "on";
      options.unshift(["on", settingsText("settings.account.dnd.on_until", { time: untilTime(until * 1e3) })]);
      hint = settingsText("settings.account.dnd.on_until_time_hint");
    }
    for (const [value, text2] of options) {
      const option = el("option", "", text2);
      option.value = value;
      option.selected = value === current2;
      option.hidden = value === "on";
      sel.append(option);
    }
    sel.disabled = until === null || accountBusy();
    sel.onchange = () => {
      if (sel.value !== "on")
        loadMessengerAccount({ setting: "doNotDisturb", value: Number(sel.value) });
    };
    row.append(rowText(settingsText("settings.account.dnd.label"), hint), sel);
    return markSynced(row);
  }
  var CUSTOM_ROWS = {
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
    account_notice: accountNotice
  };
  function isCustomRow(key) {
    return Object.prototype.hasOwnProperty.call(CUSTOM_ROWS, key);
  }
  function renderBody() {
    const root = byId("rows");
    forgetPreviews(root);
    root.innerHTML = "";
    const tab = TABS.find((entry) => entry.id === activeTab) || TABS[0];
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
      setStatus(settingsText("shared.growth.copied"), 3e3);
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
        setStatus(settingsText("settings.status.reset"), 1200);
      } catch (error) {
        setStatus(errorMessage(error));
        console.error(error);
        await refresh();
      }
    });
  };
  window.addEventListener("focus", refresh);
  window.addEventListener("focus", () => {
    if (activeTab === "account") void refreshUnsentKept();
  });
  window.addEventListener("focus", () => {
    if (showsAccount() && messengerAccount.state) loadMessengerAccount();
  });
  window.addEventListener("focus", () => {
    updateController.refresh().catch(() => {
    });
  });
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
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
    if (settings.theme === "system" && activeTab === "appearance") render();
  });
  var updateButton = byId("check");
  var notesBox = byId("update-notes");
  var notesVersion = "";
  async function showReleaseNotes(state) {
    if (state.phase !== "available" || !state.version) {
      notesBox.hidden = true;
      notesVersion = "";
      return;
    }
    if (notesVersion === state.version) return;
    notesVersion = state.version;
    let notes = null;
    try {
      notes = await invoke("update_release_notes", { version: state.version });
    } catch (_) {
    }
    if (notesVersion !== state.version) return;
    if (typeof notes !== "string" || !notes) {
      notesBox.hidden = true;
      return;
    }
    notesBox.querySelector("summary").textContent = settingsText("settings.update.notes_summary", {
      version: state.version
    });
    notesBox.querySelector(".update-notes-text").textContent = notes;
    notesBox.hidden = false;
  }
  var updateController = new UpdateConsentController(
    (command) => invoke(command),
    (state) => {
      updateButton.textContent = state.buttonLabel;
      updateButton.disabled = state.busy;
      updateStatus = state.status;
      setStatus(state.status);
      showReleaseNotes(state);
    }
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
  refresh();
  if (activeTab === "account") void refreshUnsentKept();
  updateController.initialize(
    BOOT.install_mode ? { installMode: BOOT.install_mode, discovered: BOOT.discovered_update } : void 0
  ).catch((e) => {
    updateController.fail(e);
    console.error(e);
  });
})();
