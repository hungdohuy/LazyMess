# What a theme can hook into

Read from `src-tauri/src/themes.rs`, `src-tauri/inject/messenger.css` and
`inject/src/` on 2026-11-09. LazyMess and Facebook both change; re-check with:

```sh
grep -rhoE 'data-chatpane-[a-z-]+|--chatpane-[a-z0-9-]+' inject/src src-tauri/inject/messenger.css | sort | uniq -c
```

## How the CSS reaches the page

- `themes.rs` (`apply_appearance`) puts three `<style>` elements into every
  Messenger window, in this order: `style[data-chatpane-theme]` (the theme),
  `style[data-chatpane-accent]` (Settings' accent color), `style[data-chatpane-font]`
  (Settings' message font). `style[data-chatpane-custom]` (`custom.css`) comes
  last. Later ones win at equal specificity.
- The theme style holds the file, then LazyMess's mapping for the palette tokens
  the file defines (`palette_mapping`). With `mode: light` or `mode: dark` in the
  header, all of it is wrapped in `@media (prefers-color-scheme: …)`.
- The accent color sets `--chatpane-brand`, `--chatpane-out` and
  `--chatpane-out-text` after the theme, so a user's accent beats the theme's.
- The message font is set with `!important` on
  `[role="main"] :is([role="log"], [contenteditable="true"][role="textbox"]) :is(div, span, a, p, li)`
  and the message box. A theme font on a less specific selector is overridden
  by a chosen font in the chat, which is what users expect. `terminal.css`
  sets its font on every element under `html[data-chatpane-chats]`, which
  beats Facebook's `!important` font classes but stays below that selector.
- Call windows (`popup-*`) and the Settings window get no theme.
- Validation (`parse_header`, `check_css`): see `themes/README.md`, "The rules".
  It uses a real CSS tokenizer, so escapes and comments can't get around it.

## Palette tokens

Setting a `--chatpane-*` token is enough: LazyMess writes the matching Messenger
variables with `!important` on `:root`, on each chat's color host
(`[style*="--chat-outgoing-message-bubble-background-color"]`) and on Facebook's
mode islands that match the page (`.__fb-light-mode` while light,
`.__fb-dark-mode` while dark). The table is `PALETTE` in `themes.rs`:

| Token | Messenger variables |
|---|---|
| `wash` | `--web-wash` |
| `chat` | none; `[role="main"] [data-mw-file-dropzone]` gets it as `background-color` |
| `page` | `--surface-background`, `--card-background`, `--messenger-card-background`, `--popover-background`, `--mwp-header-background-color`, `--chat-composer-background-color`, `--reaction-pill-background-color` |
| `field` | `--comment-background`, `--input-background`, `--secondary-button-background`, `--chat-composer-input-background-color`, `--chat-replied-message-background-color`, `--chat-edit-message-overlay-color` |
| `hover` | `--hover-overlay` |
| `line` | `--divider` |
| `text` | `--primary-text`, `--mwp-header-text-color` |
| `text-2` | `--secondary-text`, `--placeholder-text`, `--secondary-icon`, `--placeholder-icon`, `--chat-admin-text-color`, `--mwp-subheader-text-color`, `--chat-scrollbar-thumb-color` |
| `icon` | `--primary-icon` |
| `brand` | `--accent`, `--primary-button-background`, `--mwp-primary-theme-color`, `--blue-link`, `--chat-composer-button-color`, `--chat-composer-caret-color`, `--mwp-header-button-color` |
| `brand-soft` | `--primary-deemphasized-button-background`, `--reaction-pill-multireact-selected-color` |
| `brand-soft-text` | `--primary-deemphasized-button-text` |
| `out` | `--chat-outgoing-message-bubble-background-color`, and `--chat-outgoing-message-background-gradient: initial` |
| `out-text` | `--chat-message-text-color` |
| `in` | `--chat-incoming-message-bubble-background-color` |
| `in-text` | `--chat-incoming-message-text-color` |
| `selection` | `--text-highlight` |

Messenger variables with no token (set them yourself, with `!important`, on the
same selectors the mapping uses):

| Variable | Paints |
|---|---|
| `--notification-badge` | red badges |
| `--focus-ring-blue`, `--focus-ring-shadow-default`, `--focus-ring-shadow-inset`, `--focus-ring-outline-link` | the keyboard focus ring |
| `--chat-bubble-border-radius`, `--chat-bubble-padding-vertical`, `--chat-bubble-padding-horizontal` | bubble shape |
| `--chat-outgoing-message-background-gradient` | a chat's gradient. LazyMess paints it on your bubbles fixed to the window (`lib/chat-gradient.ts`); setting `--chatpane-out` turns it off |
| `--mwp-message-row-background` | the message row (usually `transparent`) |
| `--messenger-card-spacing`, `--messenger-card-corner-radius`, `--messenger-card-box-shadow` | the gaps, corners and shadows of the panes |

`--header-height` is forced to `0px` by `messenger.css` (Facebook's top bar is
hidden). Leave it alone, unless the theme draws a band across the top of the
window: then set it, with `!important`, on `html[data-chatpane-chats]` and
its descendants to the band's height, at least
`var(--chatpane-title-bar-inset, 0px)`, so Messenger's page starts below the
band. The photo viewer and Facebook's top bar keep `56px`.

### Translucent windows

Under `html[data-chatpane-translucent]`, `messenger.css` (measured on the live
page) clears `html`, `body` (Facebook's wash) and the chat background, paints
the list pane with `--chatpane-page` at `--chatpane-list-opacity` (default
0.3), and inside the panes sets, with `!important`:

| Where | Variables |
|---|---|
| the list pane and its islands | `--surface-background`, `--messenger-card-background`: transparent (the pane paints the mix) |
| `[role="main"]`, its islands and chat color hosts | `--messenger-card-background`: `--chatpane-page` at `--chatpane-chat-opacity` (default 0.7), for the chat and details cards; `--mwp-header-background-color`, `--mwp-message-row-background`, `--chat-composer-background-color`: transparent |

In a chat with a gradient, the rows keep the page color until your bubbles
paint the gradient themselves (`lib/chat-gradient.ts`, which then marks
`html[data-chatpane-bubble-gradients]`). `--web-wash` itself is untouched: Facebook paints light
incoming bubbles with it. Floating layers sit outside the panes and keep the
root's solid colors. A theme without `--chatpane-page` mixes Messenger's own
card color instead.

Tuning a translucent design (the built-in themes in `src-tauri/themes/` are
worked examples; themes/README.md has the block they share):

- Set `--chatpane-list-opacity` and `--chatpane-chat-opacity` on
  `html[data-chatpane-translucent]`, and lighter values on
  `html[data-chatpane-translucent="wallpaper"]`, where only the tinted
  wallpaper shows through. The built-ins use 0.4 and 0.75, and 0.25 and 0.6
  for `wallpaper`; Terminal, a dark glass, 0.6 and 0.8, and 0.45 and 0.7.
- Gray text fails first: move `--chatpane-text-2` about 40% toward
  `--chatpane-text` on the same selector (dark values inside
  `@media (prefers-color-scheme: dark)`). That reads better than raising the
  opacities, which costs the glass.
- Declare tokens on `html[data-chatpane-translucent]`, not `:root`: it
  outranks the theme's own `:root` values, and the palette mapping picks the
  new value up on the root and every island.
- A theme without palette tokens (Default, `src-tauri/themes/default.css`)
  sets Messenger's variables itself (`--secondary-text`, `--secondary-icon`,
  `--placeholder-text`, `--placeholder-icon`), on
  `html[data-chatpane-translucent]:not([data-chatpane-dark])` with
  `.__fb-light-mode` islands and `[data-chatpane-dark]` with `.__fb-dark-mode`
  islands. Every one of its rules waits for the attribute, so the solid window
  stays Messenger's own.
- Never name a platform effect in a theme, also not in comments: the hint is
  all a theme knows.

## Marks LazyMess puts on the page

| Hook | Where / when | Use it for |
|---|---|---|
| `html[data-chatpane-translucent="wallpaper" \| "blur"]` | the window's backdrop effect is on and the theme says `translucent: yes` (in its `mode`, if any). `wallpaper`: only the desktop picture shows through (Mica); `blur`: other windows too | translucent rules and per-effect opacity (themes/README.md, "Translucent windows"). Without it the theme must render solid |
| `html[data-chatpane-dark]` | Messenger renders dark (follows `prefers-color-scheme`, which LazyMess sets from the light/dark choice). `data-fmess-dark` is set too, for fMess themes | dark colors when a selector suits better than `@media (prefers-color-scheme: dark)`. It is set by script, so prefer the media query for tokens: it applies from the first paint |
| `html[data-chatpane-chats]` | the path is `/messages…` or `/messenger_media…` | scoping anything drawn on `html`/`body` to the chats |
| `html[data-chatpane-login]` | the login page (LazyMess tidies it; its dark mode is LazyMess's own) | leave the login page alone: scope rules to `[data-chatpane-chats]` |
| `[data-chatpane-media-viewer]` | on the photo/video viewer while it is open: its `[role="dialog"]`, or in an encrypted chat the layer that holds it, which has no role | `html:has([data-chatpane-media-viewer])` hides what the theme draws over the window |
| `html[data-chatpane-title-bar="macos" \| "windows" \| "linux"]`, `--chatpane-title-bar-inset` | the strip for the window buttons: on macOS they float over the top of the chat list, on Windows and Linux LazyMess draws them at the top right over a strip above the chat. The inset is `0px` when there is no strip (tiling window managers, full screen). On macOS the strip runs the window's full width and drags it, except on the page's own controls there (links, buttons, fields), which take clicks; `html[data-chatpane-strip-clicks]` marks a version that does this | a band of your own may run behind it as decoration; keep the window buttons clear and never draw window buttons of your own. On macOS a theme may put Messenger's controls level with the window buttons, and `title-bar: tall` in its header makes the strip 52pt with the buttons centred in it (the inset follows); on Windows and Linux keep them out of the strip above the chat |
| `#chatpane-window-controls`, `#chatpane-title-strip` | LazyMess's own window buttons and drag strip (Windows, Linux) | don't cover them; over a band of your own, set `--primary-text` on `#chatpane-window-controls`, which they use for their color |
| `[data-chatpane-pane="list"]` | the chat list `[role="navigation"]`, marked once the window has shown the chats (not while it stays hidden) | the list pane |
| `[data-chatpane-chat-row]` | the row holding the chat and its details, once a chat is open; the details are its second child | the details pane: `[data-chatpane-chat-row] > :nth-child(2)` |
| `.chatpane-pane-edge`, `html[data-chatpane-resizing]` | the 9px drag handles between panes, and while one is dragged | don't cover or hide the handles |
| `html[data-chatpane-scrollbars="overlay" \| "classic"]`, `#chatpane-scroll-indicator` | LazyMess owns the scroll bars: thin overlay ones, or hidden ones with a floating indicator in the chats | `--chatpane-text-2` (or `--chat-scrollbar-thumb-color`) is all a theme needs; don't restyle `::-webkit-scrollbar` |
| `html[data-chatpane-hide-names]`, `html[data-chatpane-hide-avatars]`, `[data-chatpane-private-identity]`, `[data-chatpane-private-avatar]`, `[data-chatpane-private-prefix]` | Hide Names & Avatars is on; those elements are blurred with `filter: blur(6px) !important` | never set `filter`, `content` or `-webkit-text-fill-color` on names or pictures, and never show them anywhere else (`attr()`, `content:`). Test with both settings on |
| `html[data-chatpane-system-emoji]`, `[data-chatpane-emoji-sprite]`, `[data-chatpane-system-emoji-glyph]` | System emoji is on: Facebook's emoji pictures are hidden and a text glyph shown | an emoji picture swap (`img[alt] { content: … }`) doesn't apply there |
| `[data-chatpane-settings-button]` | LazyMess's Settings button in the chat list header | may be restyled; keep it visible and clickable |
| `html[data-chatpane-unread]` | what LazyMess's badge shows: the unread count (`"3"`), or `"•"` when Settings show a dot; absent at 0 and while the badge is off | a count drawn by the theme: `content: attr(data-chatpane-unread)`. Each chat's own count is on its row (`data-chatpane-unread-count`, "Marks on chat-list rows") |

## Marks for layout themes

Layout themes need names for Messenger's parts. LazyMess puts its own marks on
them (`features/theme-marks.ts`, `lib/theme-marks.ts`), found by structure and
icons, never by translated labels. They cost a little on every page change, so
they are only on the page while the theme's CSS names one of
`data-chatpane-ui`, `data-chatpane-list`, `data-chatpane-media` or
`data-chatpane-theme-hooks` (`uses_hooks` in `themes.rs`). Then `<html>`
carries `data-chatpane-theme-hooks`.

| Hook | What |
|---|---|
| `html[data-chatpane-theme-hooks]` | the theme uses the marks. With its CSS (in its `mode`, if it has one) it also gets a layout baseline (`HOOKED_LAYOUT` in `themes.rs`): the chats lose Facebook's card gaps, corners and shadows (`--messenger-card-spacing: 0` and friends), the chat starts right below LazyMess's window controls on Windows and Linux, and the bar above the message box loses its fixed heights |
| `html[data-chatpane-media]` | a photo or video viewer is open (always set, also without a theme) |
| `[data-chatpane-list]` | the chat list beside `[role="main"]` |
| `[data-chatpane-ui="list-header"]`, `"list-menu"` | the row with the "Chats" title, ⋯ and new message; its ⋯ |
| `[data-chatpane-ui="chat-header"]`, `"info"`, `"audio-call"`, `"video-call"` | the chat's header; its buttons for the details and the calls |
| `[data-chatpane-ui="details"]` | the details beside the messages, once the window has shown them |
| `[data-chatpane-ui="composer"]` | the message box's region; in it `composer-tools` (the buttons before the field: `more-actions`, `attach`, `sticker`, `gif`, `voice-clip`), `composer-field` (the field and its `emoji`), and `like`, which turns into `send` while there is text |
| `[data-chatpane-ui="composer-bar"]` | the bar above the box while replying or with a link's preview; replying, `reply-text` holds `reply-title` and `reply-quote` |
| `record-bar`, `record-play`, `record-stop`, `record-cancel` | recording a voice clip: the bar with its timer, and its buttons |
| `edit-composer`, `edit-bar`, `edit-cancel`, `edit-box`, `edit-field`, `edit-emoji`, `edit-done` | editing a message, in place of the message box |
| `[data-chatpane-ui="reactions"]`, `"more-emojis"` | the reaction picker, and its button for more |

The page looks again once a second, after clicks, and at the message box on
input. A mark that no longer fits goes in the same pass, so style the mark,
not the element it was found on. Icon-found marks break when Facebook redraws
that icon: the button then counts as `more-actions`.
`__chatpane_mcp_theme_marks_probe__` lists the marks on the page.

### Marks on each message

For themes that draw messages without bubbles (lines with sender and time, or
runs with the sender's picture over the first message), under the same gate
(`features/message-marks.ts`). On each message row
(`[data-scope="messages_table"]`):

| Hook | What |
|---|---|
| `data-chatpane-sender="me" \| "them"` | who sent it |
| `data-chatpane-sender-name` | their full name, or yours (for `attr()`) |
| `data-chatpane-sender-repeat` | the same sender as the message before |
| `data-chatpane-run-start` | the first message of a run, with `--chatpane-sender-picture` (`url(…)`, someone else's) and `--chatpane-sender-name` (a CSS string) |
| `data-chatpane-run-end` | the last message of a run: the next row is another sender's, a date or a new run after a pause, or there is none. For a tail on a run's last bubble |
| `data-chatpane-line`, `--chatpane-line` | the message's place among the messages on the page, from 1 (dates aren't counted). Messenger loads older messages as you scroll up, so the numbers move. `--chatpane-line` is a bare number, for a counter: `counter-reset: line var(--chatpane-line); content: counter(line)` (a counter style can pad it) |
| `data-chatpane-time` | when it was sent: `"14:32"`, local, always 24-hour (an IRC-style line's fixed width) |
| `--chatpane-time` | the same time as a CSS string on the user's clock: `"14:32"` or `"2:32 PM"`, in LazyMess's formatting locale (its language, in the OS's region when the OS prefers that language), with the OS's 12- or 24-hour choice (`LC_TIME` on Linux, the 24-hour switch on macOS, the time format on Windows). It inherits, so the bubble or the name line can show it (`content: var(--chatpane-sender-name) "  " var(--chatpane-time)`), where `attr()` only reads the row itself |
| `data-chatpane-reactions` | it has reaction pills |
| `[data-chatpane-bubble-box]`, `[data-chatpane-reactions-box]` | inside a row with reactions and a text bubble: the nearest part that holds both the bubble and the pills, and its child that holds the pills (Messenger nests them differently in one-to-one chats and groups). For pills on the bubble's corner: `[data-chatpane-bubble-box] { position: relative }`, `[data-chatpane-reactions-box] { position: absolute; top: -12px }` |
| `data-chatpane-receipt="sent" \| "delivered" \| "read"` | on your messages: how far it has got, for ✓, ✓✓ and blue ✓✓. `read` once everyone else in the chat has read it, `delivered` once everyone has it, `sent` once Facebook's server has it. Never `read` while read receipts are off, by the chat's setting or the account's: Messenger then shows no one's, and the message counts as delivered, as Messenger shows it. Absent while sending, after a failure, and until Messenger's database has answered for the chat. A message older than the database holds gets as far as your next one. It never says who read |
| `--chatpane-receipt-label` | on your newest message with a receipt: the receipt spelled out in LazyMess's language (`"Delivered"`), a CSS string for a line under the bubble |
| `data-chatpane-quote-name`, `--chatpane-quote-name` | on a reply: the name (or nickname, as the Nicknames setting shows it) of whoever wrote the message it quotes; yours when you wrote it. Group chats only: a one-to-one chat's quotes go without. The attribute is plain text, the variable a CSS string for `content`. Absent until Messenger's database has answered, and while Hide Names & Avatars is on |
| `data-chatpane-date` | on a date between messages; it ends a run |

On `<html>`: `--chatpane-me-name` and `--chatpane-me-handle` (CSS strings;
the handle is your Facebook username, else your name lower-cased without
accents or spaces, at most 24 characters), `--chatpane-me-handle-length` (a
number, for `calc(… * 1ch)`) and `--chatpane-me-picture` (`url(…)`). Your runs
have no `--chatpane-sender-picture`: use
`var(--chatpane-sender-picture, var(--chatpane-me-picture))`.

Also on `<html>`, `data-chatpane-chat-kind="direct" | "group"`: the open chat
is one-to-one or a group, by Messenger's own thread types, so apps that differ
by kind can (no pictures beside messages in one-to-one chats). It is absent
with no chat open and while the kind is unknown: a page or a channel, or a chat
Messenger hasn't stored yet.

Nothing is read from Facebook's text: senders, times and names come from
Messenger's database (a chat's newest 1000 messages), the read-receipt column
on your rows and the sender pictures. A message the database doesn't hold has
no time, and its run is named from the picture beside it. While Hide Names &
Avatars is on, the names and pictures are left out.

### Marks on chat-list rows

On each row of the chat list (`[data-chatpane-list] [role="row"]`), under the
same gate (`features/list-row-marks.ts`), from Messenger's database:

| Hook | What |
|---|---|
| `data-chatpane-unread-count` | the chat is unread: how many messages from others came after you last read it (`"3"`, at most `"99+"`), or `"•"` when they can't be counted (Messenger holds none of them, or not all). Absent once read. For WhatsApp's green count: `content: attr(data-chatpane-unread-count)` |
| `--chatpane-row-time` | when the chat was last active, as Messages and WhatsApp put it: the time today on the user's clock (`"9:41"`), `"Yesterday"`, the weekday within the past week, else a short date, in LazyMess's language. A CSS string; it changes at midnight |
| `data-chatpane-row-kind` | `"direct"` for a one-to-one chat, `"group"` for a group, by Messenger's own thread types (a group with its own photo counts too); absent for other kinds and until the database answers. For a folder icon on groups: `[role="row"][data-chatpane-row-kind="group"]` |

A row is read again when it changes (a new message, read on another device, a
row scrolled into view), so the marks follow the row's chat when Facebook
reuses a row for another one.

### Open-chat tabs

Under the same gate (`features/open-chats.ts`), LazyMess keeps the chats
kept open in the window, in the order they were kept (at most 8), for themes
that show them as an editor's tabs. Like an editor's preview, one click on a
chat doesn't keep it: double-clicking it in the list does, and so does
sending it a message. Hidden unless the theme shows the bar.

| Hook | What |
|---|---|
| `html[data-chatpane-open-chats]` | the number of open chats, while there are two or more (the bar is gone below that). Use it to make room: `html[data-chatpane-open-chats] [role="main"] { margin-top: 30px }` |
| `[data-chatpane-open-chats-bar]` | the bar, on `<body>` outside Facebook's page. `display: none` until the theme sets it. Place it with `--chatpane-main-left` and `--chatpane-main-width`, where the chat sits |
| `[data-chatpane-open-chat]` | a tab; `aria-current="page"` on the chat showing, `data-chatpane-row-kind` when known. In it a link (opens the chat) holding `[data-chatpane-open-chat-name]` (blurred by Hide Names & Avatars), and `[data-chatpane-open-chat-close]` (closes the tab; closing the chat showing opens its neighbour) |
| `[data-chatpane-list-toggle]` | a button on `<body>` that shows and hides the chat list: it turns `html[data-chatpane-list-hidden]` on and off (`aria-pressed="true"` while hidden). `display: none` until the theme sets it; the theme hides the list too: `html[data-chatpane-list-hidden] [data-chatpane-list] { display: none !important }`. Cmd/Ctrl+K shows the list again and focuses its search. LazyMess drops `data-chatpane-list-hidden` when the current theme doesn't show the button, so switching themes never leaves the list hidden |
| Cmd/Ctrl+1–9 | while the theme shows the tabs bar, open the Nth tab (where there is one) instead of the Nth chat in the list |

## The selector rule

Facebook translates its labels: a German Facebook says "Suchen", not "Search".
**Mark first, never a translated label alone.** In order of preference:

1. A LazyMess mark (above).
2. Roles, `data-*` attributes Facebook sets for its own use
   (`data-message-id`, `data-scope`, `data-mw-file-dropzone`), `dir`, and
   structure (`>`, `:first-child`).
3. The start of an icon's SVG path: `[role="button"]:has(> svg path[d^="M16,9.1c"])`.
   It breaks when Facebook redraws the icon, so say so in a comment.
4. An English `aria-label` only beside one of the above, never alone:
   `:is([aria-label="Choose an emoji"], <structural selector>)`.

Never select Facebook's generated class names (`.x1n2onr6`): they change with
every deploy.

## Messenger's DOM landmarks

| Selector | What |
|---|---|
| `[role="navigation"][data-chatpane-pane="list"]` | the chat list pane. A bare `[role="navigation"]` matches an empty one first |
| `[role="navigation"] h1` | the "Chats" title |
| `[role="navigation"] a[href="/messages/new/"]` | new message |
| `[role="navigation"] label:has(input[type="search"])` | the search field |
| `[role="navigation"] [role="tablist"]`, `[role="tab"][aria-selected="true"]` | the filters (All, Unread, Groups…) |
| `[role="navigation"] [role="row"] a[role="link"]`, `a[aria-current="page"]` | chat rows, the open chat |
| `[role="main"]` | the chat pane (messages and details) |
| `[role="main"] [data-mw-file-dropzone]` | the message area; the chat background goes here |
| `[data-mw-file-dropzone] [style*="background-image"]:has([role="log"])` | a chat's own background picture |
| `[role="log"]` | the message list |
| `[data-scope="messages_table"]` | a message row |
| `[data-message-id]`, `[data-message-id] [role="presentation"]`, `[data-message-id] [dir="auto"]` | a message, its bubble, its text |
| `[data-scope="messages_table"] h4 span` | the sender's name above a group's messages |
| `[data-scope="date_break"] > span > span` | a date divider |
| `[style*="--chat-outgoing-message-bubble-background-color"]` | a chat's color host: it declares the `--chat-*` colors again |
| `[role="main"] [contenteditable="true"][role="textbox"]` | the message box |
| `[role="tooltip"]` | tooltips; the element itself is a dark island |
| `[role="menu"]`, `[role="menuitem"]`, `[role="menuitemradio"]` | menus and the reaction picker; each item has a `div[role="none"]` hover layer drawn over it with `--hover-overlay` |
| `[role="dialog"]` | dialogs and the photo viewer |
| `.__fb-dark-mode`, `.__fb-light-mode` | Facebook's mode islands: subtrees that declare every color variable again |

Confirm a landmark on the live page before relying on it (testing.md, "Looking
at the page").

## Facebook's light and dark islands

Facebook draws some things in the opposite mode to the page: tooltips are dark
on a light page, and toasts ("Link copied") and some popovers are light on a
dark page. Each island declares every color variable again.

Palette tokens handle this: LazyMess maps them only onto islands that match the
page's mode, so opposite islands keep Facebook's own, readable colors. A theme
that sets Messenger variables itself must do the same. Never put page colors on
both island classes at once (fMess themes do, which is how fMess shipped
white-on-white toasts in dark mode):

```css
@media (prefers-color-scheme: light) {
  :root, .__fb-light-mode { --secondary-button-background: #e8e2d6 !important; }
}
@media (prefers-color-scheme: dark) {
  :root, .__fb-dark-mode { --secondary-button-background: #2e2721 !important; }
}
```

A toast's close button uses `--secondary-button-background`, so check its cross
in both modes after recoloring button faces.

## CSS and performance gotchas

Measured in WebKit by fMess and LazyMess, not guessed:

- **`:has()` left of a combinator** (`pane:has(x) h1`) makes WebKit restyle the
  whole page whenever an `x` appears anywhere. `:has()` in the last compound
  (`a:has(> svg)`) is fine; keep its argument narrow. Where you need the
  descendant form, put a flag on the ancestor and query it:
  ```css
  [data-chatpane-chat-row] > :nth-child(2) { --details: 1; }
  @container style(--details: 1) { h2 { font-size: 16px !important; } }
  ```
- **No `:has()` inside `:has()`.** WebKit drops the whole rule.
- **A picture behind the whole chat** as a background or mask on the scrolling
  area cut scrolling to 7–20 fps. Put it on a `::before` of the dropzone:
  ```css
  [role="main"] [data-mw-file-dropzone] { isolation: isolate; }
  [role="main"] [data-mw-file-dropzone]::before {
    content: ""; position: absolute; inset: 0; z-index: -1;
    background: url("data:image/svg+xml,…"); will-change: transform; pointer-events: none;
  }
  ```
- **No `box-shadow` or `filter` on bubbles**: it leaves ghost boxes and covers
  reactions. Change colors and radius only.
- **No infinite animations**: a looping animation repaints every frame and keeps
  the GPU busy on high-refresh screens.
- **`img[alt="❤"] { content: url(…) }`** swaps that emoji everywhere, in message
  text too.
- **Text a theme writes** (`content: "Contacts"`) is in one language. Write none,
  or only words that are the same in every language.
- **Hit areas**: never hide a button's box to restyle it. Hide its `svg *` and
  paint on the button, so the click target and tooltip stay.
- **Row hover in two tones**: Messenger's hover layer covers only part of a chat
  row. A theme that paints its own row hover sets
  `--hover-overlay: transparent !important` on the row link.
- **Zoom**: people use other page zooms. Measure at 100%, then look at 125%.
