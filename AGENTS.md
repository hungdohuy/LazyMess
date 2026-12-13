# LazyMess — project guide & agent handoff

## Contributor pull requests

- PRs from contributors other than `kristofferR` must include `AI models used: None`
  if no AI helped create or edit the contribution. Otherwise, list every
  model used to create or edit code, tests, or PR text by its most specific
  available name and version, for example `AI models used: GPT-6 Astra`.
- Include each model's reasoning level or effort when the tool exposes it, for
  example `Reasoning levels: GPT-6 Astra: high`. If unavailable, say
  `Reasoning levels: Unavailable (not exposed by tool)`. Never guess.
  Missing or unavailable reasoning levels do not block a PR.
- Routine automated review bots need not be listed. Put this disclosure in
  the PR description, never in commit authorship or co-author trailers.

**Naming:** the app is **LazyMess**, a fork of
[Chatpane](https://github.com/kristofferR/Chatpane) by kristofferR: bundle
identifier `app.lazymess.LazyMess`, binary `lazymess`, repo
`hungdohuy/LazyMess`. It was called Chatpane (`app.chatpane.Chatpane`) and
before that Carrier (`io.github.kristofferr.carrier`). Only code that moves
things over from those names says `chatpane`/`carrier` in its data: the first
launch moves the old identifiers' data folders (`identity.rs`), the keychain
secret (`keystore.rs`) and the macOS bundle (`bundle_rename.rs`), and converts
startup entries, page storage keys, `custom.css`, installed themes and the
Settings tab.

Internal names keep the `chatpane` prefix on purpose: theme hooks
(`data-chatpane-*`, `--chatpane-*`), page events (`chatpane:*`),
`window.__CHATPANE_*__`, MCP probes and the `chatpane://` link scheme. Themes,
theme links and saved settings depend on them; never rename them.

LazyMess is a tiny **Tauri v2** desktop client for **Facebook Messenger** (wraps
`facebook.com/messages` in a chrome-stripped native window). Repo:
**`hungdohuy/LazyMess`** (use the **kristofferR** GitHub account). **v1.0.0 is
released.** **Cross-platform: macOS, Windows, and Linux** (CI builds all six
targets). The "macOS theme rendering" section below is platform-specific; on
Windows/Linux the window chrome follows `set_theme` directly and there's none of
the WKWebView/title-bar trouble.

---

## Release builds carry no debug or inspection code

Nothing that inspects, records or exposes the app or its data ships in a
release: the `mcp` feature (the inspection socket and page-script bridge with
its `__chatpane_mcp_*` probes), `diagnostics` (DevTools, debug-draft updates),
debug assertions, and page diagnostics in the log. They exist only in local
debug builds (`--debug --features diagnostics`), which are never published.
This is enforced, with no way to turn it off:

- `src-tauri/build.rs` refuses a release-profile build with `mcp`,
  `diagnostics` or debug assertions; `lib.rs` has a `compile_error!` for each
  feature without debug assertions.
- Debug-only code sits behind `#[cfg(all(feature = "mcp", debug_assertions))]`
  or `cfg!(debug_assertions)`; page diagnostics are dropped in release builds.
- `scripts/release/lazymess.sh` builds release only, clears Rust flag and
  profile overrides, and refuses to publish a binary that contains probe or
  debug markers.
- There is no CI that builds or publishes debug drafts.

Keep new debugging aids behind the same gates, and never add a switch, flag
or setting that lets a release build include them.

## Build / run / install

```bash
# from repo root
bun install
bun run tauri build               # release-ish bundle (debug symbols unless --release config)
bun run tauri build --debug --features diagnostics --bundles app   # fast debug .app only

# signed macOS release (Developer ID) — for the real install:
export APPLE_SIGNING_IDENTITY="Developer ID Application: Kristoffer Risanger (S5Q742QZEL)"
bun run tauri build               # uses src-tauri/tauri.conf.release.json via the CI flow

# Release signing locally: the release config embeds LazyMess's Developer ID provisioning
# profile and signs with entitlements.release.plist (communication notifications, #366).
# Put the profile at src-tauri/embedded.provisionprofile first (gitignored; Kris's Mac
# keeps it in ~/.config/chatpane-signing/, CI writes it from the APPLE_PROVISIONING_PROFILE
# secret), then select the release config. Without the updater signing key, also skip
# updater artifacts:
bun run tauri build --config src-tauri/tauri.conf.release.json \
  --config '{"bundle":{"createUpdaterArtifacts":false}}'
# The profile is tied to the Developer ID certificate; renew it with `asc profiles`
# when that certificate is replaced.

# install without a Gatekeeper prompt (rm -rf on /Applications is blocked by the safety net):
ditto "<path>/Chatpane.app" "/Applications/Chatpane.app"
xattr -dr com.apple.quarantine "/Applications/Chatpane.app"
```

**Gate before every commit** (CI mirrors this):
```bash
cd src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings && cargo test --lib
bun run check   # Biome lint + tsc typecheck + bun test + rebuild the inject bundles
```

The injected scripts are TypeScript now: **edit `inject/src/`, never
`src-tauri/inject/*.js`** (generated; `messenger.css` and the dev-only
`mcp-bridge.js` are still hand-maintained). After changing `inject/src/`, run
`bun run build:inject` and commit the regenerated bundles alongside the source
— CI fails if they drift. Settings scripts also live in `inject/src/settings/`
and bundle to `dist/settings.js` and `dist/settings-early.js`. Settings wire
types come from Rust via `bun run build:settings-types`; `cargo test --lib`
checks the committed types for drift. Pure logic lives in `inject/src/messenger/lib/` with
`bun test` coverage; add tests there when extending it.

LazyMess releases are made locally with `scripts/release/lazymess.sh` (also
`bun run release`), since the fork has no CI secrets:

```bash
bun run release patch          # or minor / major: bump, check, build, DMG,
                               # signed update files, tag, push, publish
bun run release minor --notes release-notes.md --install
bun run release patch --dry-run   # build everything, publish nothing
bun run release push "Update README"   # repo-only change: commit, check, push
```

Release notes are curated (What's New / Bug Fixes / Internal); without
`--notes` the script drafts them from the commits since the last tag and opens
`$EDITOR`. Each release must carry `latest.json`, or Check for updates fails.

Releases are macOS (Apple silicon) only for now. When Linux builds return,
`scripts/release/metainfo.ts` copies the notes' opening paragraph, **What's
New** and **Bug Fixes** into the packaged AppStream metainfo; don't add
`<release>` entries to `src-tauri/linux/app.lazymess.LazyMess.metainfo.xml`
by hand.

---

## tauri-mcp — dev webview inspection

Lets an agent inspect/drive the running webview: `execute_js`, `query_page`
(DOM), **`take_screenshot` (background — no window popping to the foreground)**,
click/type, etc. Plugin: [P3GLEG/tauri-plugin-mcp](https://github.com/P3GLEG/tauri-plugin-mcp).
On `main` (committed `d8a25a6`).

- Gated behind the Cargo **`mcp` feature** → **release builds never compile it**.
- Build with it: `bun run tauri build --debug --features diagnostics --bundles app`. Debug
  builds are marked — the window title reads **"LazyMess (debug)"**.
- `.mcp.json` registers the `tauri-mcp` server — **approve the project MCP server
  when a new session prompts for it.**
- **A "LazyMess (debug)" build must be RUNNING** for the tools to connect — build it
  with the command above, then `ditto` it into `/Applications`.
- For Hide Names & Avatars selector work, first run the dev-only sanitized probe
  through MCP `execute_js` with code `__chatpane_mcp_privacy_probe__`. It reports
  live Messenger selector hits, rectangles, computed `filter`, and sanitized
  ancestor/attribute shapes; it must not expose message text, raw numeric IDs,
  image URLs, or `alt` / `aria-label` contents. Prefer extending this probe over
  guessing selectors or dumping raw DOM when debugging privacy blur coverage.
- Notification work has the same treatment: `__chatpane_mcp_notification_row_probe__`
  (conversation-row and message-row shape — where emoji sprites sit, which
  images a row carries) and `__chatpane_mcp_sender_avatar_probe__` (what the
  sender-avatar harvest would take, what it cached, and whether each visible
  group preview's sender resolves to a face). Both report classifications and
  counts only.
- The open chat's scrolling and its newest two rows have
  `__chatpane_mcp_log_probe__`: the scroll boxes (position, distance from the
  bottom), and each row's roles, marks, boxes and text lengths. No text.
- The message context menu has `__chatpane_mcp_message_probe__:<n>:<step>`: the
  nth-newest message's shape, hover-toolbar labels, and open menu rows, where
  `<step>` is `shape`, `hover`, `more`, `react` or `escape`. Message text and
  names are reduced to lengths.

---

## Architecture

- **`src-tauri/src/lib.rs`** — the Rust shell: window/tray/menu/settings/theme,
  `on_navigation` (off-site → default browser), `on_new_window` (Messenger's
  call windows open as `popup-*` windows sharing the session; LazyMess's
  injected features skip them), `on_download` (media and file attachments,
  blocks executables), updater.
- **`src-tauri/inject/`** — injected at document-start: `messenger.css` (hides FB
  chrome + theme/compact/login CSS), `messenger.js` (shortcuts, zoom, image
  viewer, notifications incl. mute / hide-preview privacy, unread badge,
  force-theme, hide names & avatars, login tidy), `panel.js` (toast,
  settings/update bridge). `messenger.js`/`panel.js` are **generated** — the
  typed sources live in **`inject/src/`** (one module per feature; pure,
  unit-tested logic under `inject/src/messenger/lib/`), bundled back to single
  IIFE files by `bun run build:inject` (esbuild, config in `inject/build.ts`).
  Init order in `inject/src/messenger/index.ts` mirrors the old single-file
  section order — capture-phase listeners on the same event fire in
  registration order, so keep it.
- **`dist/settings.html`** — the standalone Settings window.
- **IPC model (important):** the FB page is a **remote origin**. Its grants
  live in `src-tauri/capabilities/default.json`, limited to facebook.com and
  messenger.com; never the user-content hosts fbcdn.net and fbsbx.com, which
  denies top-level pages there (on Linux, Wry's postMessage fallback
  attributes subframe IPC to the top-level page, so this is not subframe
  isolation). Any script on a granted origin can use those grants, not only
  LazyMess's injection.
  - **App commands are ACL-checked everywhere.** `build.rs` declares every
    command in `generate_handler!` through `AppManifest::commands`, so each
    one needs an `allow-<command>` grant: `settings.json` for the Settings
    window, `connectivity.json` for the local connectivity screen. A new
    command needs both the `build.rs` entry and a grant.
  - The page calls only the file-touching commands in `page_commands.rs`
    (`choose_download`, `prepare_download`, `share_download`, `copy_image`),
    with serde-typed arguments.
  - Everything else goes through Tauri **plugins** (`plugin:opener|open_url`,
    `plugin:window|set_badge_count`, `plugin:event|emit`) and **core events**
    the Rust side handles via `app.listen_any` (`chatpane:open-settings`,
    which also serves update checks, `chatpane:unread`, and `chatpane:notify`,
    the new-message notification bridge). Any granted script can emit any
    `chatpane:*` event, so treat event payloads as untrusted.
  - Privileged requests, commands and events alike, are HMAC-signed with the
    window's secret by `chatpaneAuthorizedEmit` (`window.rs`) and checked with
    `signed_action_window`; results return as signed `<event>-result` page
    events.
  - Settings are pushed to the page as `window.__CHATPANE_SETTINGS__` + a
    `chatpane:settings` event.

---

## Themes

Theme work (making, porting, testing or fixing a theme in `themes/` or
`src-tauri/themes/`) follows the `lazymess-theme` skill in
[skills/lazymess-theme/SKILL.md](skills/lazymess-theme/SKILL.md). The user
guide is [themes/README.md](themes/README.md).

---

## Translations

LazyMess's own text ships in 30 languages; Messenger's UI
follows the Facebook account's language. The language follows the OS unless
Settings → General → Language picks one, and it changes on restart.

- Strings live in `src-tauri/locales/<code>.json`, flat `"area.thing": "text"`.
  `en.json` is the source. See `src-tauri/src/i18n.rs` for the rules: `{name}`
  placeholders, `{app}` for the product name (never write "LazyMess" in a
  string), plural forms as `key#one`/`key#other`, and key prefixes deciding
  delivery (`page.` to Messenger windows, `settings.` to Settings, `shared.`
  to both; Rust reads every key).
- Look up text with `t("key")`/`tf(…)` in Rust, `t`/`tn` from
  `inject/src/i18n.ts` (keys are typed from en.json), and `t("key")` in
  `dist/settings.html` and `dist/index.html`. Always pass literal keys.
- **Every new or changed user-facing string needs all 30 languages.** Add the
  key to en.json and translate it into every other locale in the same change,
  reusing the terms already in that file.
  `bun scripts/i18n/check.ts` lists gaps; `cargo test --lib i18n` fails on
  missing keys, mismatched placeholders, unused keys and unknown keys in code.
- Native context-menu rows travel from the page to Rust as string keys, never
  text, and Rust only shows allowlisted keys (`menu.rs`).
- The macOS menu bar's standard items (About, Settings…, Hide, Quit, the
  File/Edit/View/Window/Help titles, Undo through Select All, zoom, Minimize,
  Bring All to Front) use `menu.mac.*` keys in Apple's own wording, as macOS
  ships it in SwiftUI's `MainMenu.loctable`, AppKit's `MenuCommands.loctable`
  and Safari's View menu. A German Mac says "Ablage", not "Datei". Other
  `menu.*` keys follow Windows and Linux conventions.

---

## macOS theme rendering — hard-won, do NOT re-litigate

The forced light/dark theme (`Settings → Theme`) was a long rabbit hole on macOS.
These traps are already worked around in code — don't redo them:

- Tauri's `set_background_color` **inverts white→black on macOS** (tauri#12349), so
  the window background is set directly via objc.
- WKWebView is **opaque white** on macOS and bleeds through the title bar / login
  surround — it's forced transparent via a private API.
- The **title bar only themes at window creation**. Messenger and Settings
  windows therefore have **no separate title bar**: the window buttons float
  over the page (`macos/title_bar.rs`), so a theme switch applies live and
  nothing is rebuilt. The photo viewer's temporary title bar is drawn from the
  window background, which is repainted on every switch.
- The login page is light-only; its dark mode is applied by JS off the forced theme.

---

## Windows taskbar icon — hard-won, do NOT re-litigate

On Windows, Settings → Appearance → App icon goes through LazyMess's
shortcuts: the taskbar draws the icon of the shortcut that carries the
window's AppUserModelID (the pin, or the Start menu entry) and ignores the
window's own icon. Why, what was tried and the waits it needs are in
`src-tauri/src/windows/taskbar_icon.rs`. Test changes there on a real
taskbar, pinned and unpinned, and restart Explorer between pinned runs,
because it caches pin icons.

---

## Current state

v1.0.0 is released; `main` is the trunk. **Live work lives on GitHub, not here** —
`gh issue list` / `gh pr list` for open bugs, enhancements, and WIP branches.
`pre-v1.0` is a kept snapshot base.

---

## Conventions

- GitHub: **kristofferR** (`gh auth switch -u kristofferR`). Trigger CodeRabbit
  **only** through `crq` (never post `@coderabbitai review` directly). A
  `crq autoreview` daemon may be running.
- Batch dependency maintenance into one PR per update cycle. When several
  Dependabot PRs are open, consolidate their current safe updates with the rest
  of the Bun, Cargo, and pinned GitHub Actions audit, validate the combined
  branch, open one PR, then close the superseded bot PRs. Do not queue, review,
  and merge dependency PRs one by one unless the maintainer explicitly asks.
- Commits: branch off by default — though the maintainer may explicitly ask for a
  direct push to `main` (as with the post-v1.0 merge above). One logical change,
  no AI attribution or `Claude-Session:` footer, non-closing issue refs (`Ref #5`).
