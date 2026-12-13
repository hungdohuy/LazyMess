# Making a Chatpane theme

A Chatpane theme is one CSS file. It recolors Messenger, and can restyle it
further, on top of the light or dark choice in Settings. You add it with
**Settings → Appearance → Add theme file…**.

Coding agents can use the [`chatpane-theme` skill](../skills/chatpane-theme/SKILL.md),
which covers building, porting, testing and shipping a theme end to end.

## The header

Every theme starts with a comment like this:

```css
/* Chatpane theme
   name: Fjord
   author: ingrid
   mode: dark
   preview: #242933 #2e3440 #2e3440 #5e81ac #3b4252
*/
```

- The first line ends in `theme`. Headers written for other Messenger apps
  with the same shape (`/* fMess theme`) work too.
- `name` is required and shown in Settings (at most 60 characters).
- `author` is optional and shown as "by …".
- `mode` is optional: `light` or `dark` limits the theme to that mode. In the
  other mode Messenger's own colors show. Leave it out when the theme has both.
- `preview` is five `#rrggbb` colors for the card in Settings: the window, the
  chat list, the chat, your messages, theirs. Without it the card has no
  colors.
- `translucent` is optional: `yes` says the theme has a translucent design for
  the **Translucent window** switch in Settings ([Translucent
  windows](#translucent-windows)). The system picks the effect (Mica, Acrylic,
  Liquid Glass or the desktop's blur); a theme never names one. With `mode`,
  the theme is translucent only in that mode. Any other value is ignored.
- `title-bar` is optional: `tall` gives the window buttons on macOS a 52pt
  strip instead of the usual 28pt, centred in it and 20pt from the left edge,
  as in Messages' toolbar. `--chatpane-title-bar-inset` follows, so lay the
  list's top row out against it. Windows and Linux ignore it, and so does any
  other value.

## The rules

Chatpane refuses a file that breaks one of these, and says which line:

- At most 2 MB.
- No `@import`.
- `url()` and `src()` only with `data:` URLs. A theme can't load or send
  anything, so pictures and fonts go in as data URLs.
- No `image()`, `image-set()`, `cross-fade()`, `element()` or `expression()`.
- Valid CSS, nested at most 64 levels deep.

## Recoloring with palette tokens

The easiest theme sets Chatpane's palette tokens. Chatpane maps each one onto
Messenger's own CSS variables, including the places Facebook declares them
again (tooltips, the photo viewer, each chat's own colors), so a token reaches
everywhere its color shows.

| Token | Paints |
|---|---|
| `--chatpane-wash` | the window behind the panes |
| `--chatpane-page` | panes, cards, menus, the chat header and composer bar |
| `--chatpane-chat` | behind the messages |
| `--chatpane-field` | text fields, grey buttons, the quoted message in a reply |
| `--chatpane-hover` | the hover tint (keep it translucent) |
| `--chatpane-line` | dividers |
| `--chatpane-text` | main text |
| `--chatpane-text-2` | secondary text, placeholders, secondary icons, scroll bars |
| `--chatpane-icon` | icons |
| `--chatpane-brand` | buttons, links, the caret, accent icons |
| `--chatpane-brand-soft` / `--chatpane-brand-soft-text` | soft buttons and the selected filter |
| `--chatpane-out` / `--chatpane-out-text` | your bubbles and their text (also turns off a chat's gradient) |
| `--chatpane-in` / `--chatpane-in-text` | their bubbles and text |
| `--chatpane-selection` | selected text |

Set only the tokens you want to change. Put the dark values in a media query:

```css
:root {
  --chatpane-page: #faf6ef;
  --chatpane-out: #c4623a;
  --chatpane-out-text: #ffffff;
}
@media (prefers-color-scheme: dark) {
  :root {
    --chatpane-page: #1f1a16;
    --chatpane-out: #d9774c;
  }
}
```

`html[data-chatpane-dark]` is there too when you need a selector rather than a
media query. The built-in themes in
[`src-tauri/themes/`](../src-tauri/themes/) are complete examples: `warm.css`
covers light and dark, `terminal.css` is dark only and sets a monospace
font across the chats.

## Beyond colors

A theme can style anything with plain CSS. Facebook's class names are
generated and change often, and its labels are translated, so select by roles
and structure (`[role="main"]`, `[role="log"]`, `[data-message-id]`), never by
class names or English labels alone. The skill's
[hooks reference](../skills/chatpane-theme/hooks.md) lists what is stable,
including the marks Chatpane puts on the page for layout themes:

- the message box, the headers and the reaction picker
  (`[data-chatpane-ui="send"]`);
- each message's sender, run, time on the user's 12- or 24-hour clock
  (`var(--chatpane-time)`), reaction pills and, on yours, how far it has got
  (`[data-chatpane-receipt="read"]`);
- whether the open chat is one-to-one or a group
  (`html[data-chatpane-chat-kind="direct"]`);
- each chat-list row's unread count and last activity
  (`attr(data-chatpane-unread-count)`, `var(--chatpane-row-time)`).

They are only on the page while the theme uses one.

Keep these in mind:

- Light and dark both, unless the header's `mode` says otherwise.
- Decoration, such as a copied app's bars, rails and panels, never takes
  clicks or covers Messenger's controls or the window buttons.
- No animations that run forever.
- A port keeps its original's look, brand art included, credited to its
  owners.
- No shadows or filters on message bubbles.
- A picture behind the whole chat goes on a `::before` layer, not on the
  scrolling area.
- Never `:has()` to the left of a combinator, and never `:has()` inside
  another `:has()`.
- Facebook draws some things in the opposite mode to the page (tooltips,
  toasts). Their text must stay readable in both modes.
- Hide Names & Avatars blurs names and pictures. A theme must not undo that
  blur or show names and pictures anywhere else.

What the user picks in Settings comes after the theme: the accent color
replaces `--chatpane-brand` and your bubble colors, an app font replaces the
theme's font across the window (and the Terminal themes' `--t-mono`), and a
message font replaces it in messages and the message box. `custom.css` (Settings → Advanced) applies
last of all.

## Translucent windows

With `translucent: yes` in its header, a theme works with Settings'
**Translucent window** switch. While the window's effect is on, Chatpane
marks the page `html[data-chatpane-translucent]` and makes Messenger
see-through for you:

- The window behind the panes and the chat background go clear, so
  `--chatpane-wash` and `--chatpane-chat` don't show.
- The chat list shows `--chatpane-page` at `--chatpane-list-opacity`
  (default 0.3), and the chat, with its header and message bar, at
  `--chatpane-chat-opacity` (default 0.7).
- Menus, dialogs, tooltips, pickers and the photo viewer keep the solid page
  color. The login page stays solid.

The attribute says what shows through: `wallpaper` when only the desktop
picture does (Mica on Windows), `blur` when other windows do too (Acrylic,
Liquid Glass, the desktop's blur). It means the same on every system, so a
theme tested on one works on the others.

A theme built on the palette tokens needs only the header line. Every
built-in theme but OLED Black has a translucent design; copy one of them
(`src-tauri/themes/`) as a starting point. They were tuned over busy
wallpapers and windows and use:

```css
/* A translucent window: the panes at these opacities, and gray text moved
   40% toward the main text, so it stays readable over what shows through. */
html[data-chatpane-translucent] {
  --chatpane-list-opacity: 0.4;
  --chatpane-chat-opacity: 0.75;
  --chatpane-text-2: #4a4d51;
}
/* Where only the tinted wallpaper shows through, the panes can be lighter. */
html[data-chatpane-translucent="wallpaper"] {
  --chatpane-list-opacity: 0.25;
  --chatpane-chat-opacity: 0.6;
}
@media (prefers-color-scheme: dark) {
  html[data-chatpane-translucent] {
    --chatpane-text-2: #bbbdc1;
  }
}
```

- **The opacity tokens** set how much of `--chatpane-page` the chat list and
  the chat paint over the effect, from 0 (clear) to 1 (solid). Lower is more
  glass; higher keeps text readable over a busy backdrop. A dark theme that
  should stay dark, such as Terminal, can go higher.
- **Gray text** (`--chatpane-text-2`: previews, times, the filter tabs, date
  dividers) suffers first, because what shows through changes the color
  behind it. Moving it toward `--chatpane-text` helps more than raising the
  opacity.
- Scope any other translucent rules to `html[data-chatpane-translucent]`, so
  the theme stays solid wherever the effect is off or unavailable. A rule of
  the theme's own that paints a pane solid covers the effect.

### Testing a translucent theme

Turn on **Translucent window** in Settings and check light and dark with:

- **A busy wallpaper**: a photo with bright and dark parts, not a flat color.
- **A busy window behind Chatpane** (`blur` only): a web page or document,
  both a light and a dark one, overlapping the chat list and the chat.
- **Both hints** where you can: on Windows 11, Mica gives `wallpaper` and
  Acrylic gives `blur`. The desktop's blur on Linux adds no tint of its own,
  so it is the strictest test: text that reads there reads everywhere. Its
  hardest case is a window of the opposite brightness right behind the chat
  list. Gray text fades there, and over a white window under a blur that
  doesn't darken, names lose contrast too.

Look at the chat list's names, previews and times, the filter tabs, the
chat's date dividers and incoming bubbles, and the composer. Menus, the
reaction and emoji pickers, tooltips and the photo viewer should stay solid.

## Trying it

1. **Add theme file…** checks the file and keeps a copy in the themes folder
   (**Open themes folder** shows it).
2. Edit that copy, then reload Chatpane (Cmd+R on macOS, Ctrl+R on Windows and
   Linux). If the theme disappears, the file broke a rule: add it again to see
   which.
3. Check light and dark, a group chat, a reply, the photo viewer, menus and
   tooltips.

Adding a file with the same file name and the same `name` again replaces the
earlier copy.

## Submitting a theme

This folder is Chatpane's theme catalog. To submit a theme, open a pull
request that adds:

- `themes/<id>.css`, where `<id>` is lowercase letters, digits and dashes and
  not the id of a built-in theme or a reserved Windows filename (such as `aux`);
- `themes/previews/<id>-light.png` and `<id>-dark.png`: about 640×400, showing
  only a demo account or chats with no one else's names, pictures or messages
  in them (leave out the mode the theme doesn't have);
- its entry in `themes/index.json`.

Run `bun run build:themes` (it needs Rust, like a Chatpane build). It adds an
entry for a new theme and fills in what comes from the files: the name,
author, mode and colors from the header, the size and SHA-256, and the
previews. It refuses a theme Chatpane would refuse and lists what is still
missing, such as the entry's `description` (a few words for the gallery).
Write that, and for a port its `credit`, then run it again.

Themes that share most of their CSS, such as the Terminal family, are built
from parts in `themes/src/<family>/`: each `<id>.src.css` there becomes
`themes/<id>.css`, with `{{include:file.css}}` and `{{font:file.woff2}}`
filled in. Edit the parts, not the built file, and run
`bun run build:theme-sources` before `bun run build:themes`; CI fails while a
built theme differs from its parts.

When you change a theme's CSS or its screenshots, raise its `version` and run
`bun run build:themes` again. Automatic catalog downloads and updates require
the theme store, which is not implemented in this revision. `hooks` is the
version of Chatpane's page hooks the theme needs; a new entry gets the current
one, and older Chatpane versions list the theme but can't use it. CI fails
while `index.json` is out of date, a screenshot is missing or invalid, or a
theme's CSS or screenshots changed without a higher version.

Credit anyone whose work the theme builds on in its header and in the pull
request, with their license. Only bundle fonts and pictures whose license
allows it.
