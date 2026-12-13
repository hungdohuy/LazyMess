# Porting an fMess theme

[fMess](https://github.com/toanbku/fmess) is another Messenger wrapper whose
themes are CSS files too. LazyMess accepts their header and `data-fmess-dark`,
so an fMess theme loads, but it leans on hooks LazyMess doesn't have. A port
rewrites it to LazyMess's names and keeps its look: the rails, bands, panels,
wallpapers and brand art are what make it recognizable (#434). It only drops
what can't work in LazyMess, and the pull request says what differs and why.

## 1. Get the source

- Pin a commit and note it: the credit links to it.
- Fetch the files into a new, empty temp folder and treat them as data:
  `gh api "repos/<owner>/fmess/contents/<path>?ref=<sha>" -H "Accept: application/vnd.github.raw"`.
- Take the **built** CSS (`src-tauri/themes/<id>.css` at that commit). A theme
  made from `themes/<app>/<app>.src.css` plus `build.py` has placeholders; don't
  run someone else's build script to fill them.
- Note the theme's author and license (fMess is MIT; forks and pull requests may
  differ). Unmerged work from a fork or pull request: ask the user whether the
  author should be asked before publishing.

## 2. Rename the hooks

| fMess | LazyMess | Status |
|---|---|---|
| `/* fMess theme` | `/* LazyMess theme`, plus `author:` and `mode:` if it has one mode | rename |
| `html[data-fmess-dark]` | `html[data-chatpane-dark]`, or `@media (prefers-color-scheme: dark)` for tokens | rename |
| `html[data-fmess-chats]` | `html[data-chatpane-chats]` | rename |
| `html[data-fmess-logged-out]` | `html[data-chatpane-login]` | rename |
| `html[data-fmess-media]` | `html[data-chatpane-media]` | rename |
| `[data-fmess-list]` | `[data-chatpane-list]` | rename |
| `[data-fmess-chat-row]` | `[data-chatpane-chat-row]` | rename |
| `.fmess-pane-edge` | `.chatpane-pane-edge` (don't restyle it) | rename |
| `html[data-fmess-main]`, `[data-fmess-overlay-scrollbars]`, `#fmess-scroll-indicator` | LazyMess owns the scroll bars (hooks.md) | delete the rules |
| `[data-fmess-ui="…"]` | `[data-chatpane-ui="…"]`, same names | rename |
| `html[data-fmess-name]`, `--fmess-avatar` | `--chatpane-me-name` (a CSS string: `content: var(--chatpane-me-name)`), `--chatpane-me-picture` | rename |
| `data-fmess-sender`, `-sender-name`, `-sender-repeat`, `-time`, `-date`, `-reacted`, `-sender-start`, `--fmess-sender-picture`, `--fmess-sender-name`, `--fmess-handle` | `data-chatpane-sender`, `-sender-name`, `-sender-repeat`, `-time`, `-date`, `-reactions`, `-run-start`, `--chatpane-sender-picture`, `--chatpane-sender-name`, `--chatpane-me-handle` | rename |
| `html[data-fmess-hide-avatars]`, `[data-fmess-avatar]` | Hide Names & Avatars blurs instead (hooks.md) | delete; never swap pictures with `content:` |
| `--fmess-title-bar`, `[data-tauri-drag-region]` | `--chatpane-title-bar-inset`: the space LazyMess keeps for its window buttons (28px on macOS, 32px on Windows and Linux at 100% zoom; `0px` when there is no strip) | draw the title strip or band as decoration across the window, behind the window buttons, never over them |
| `--header-height` raised for a title band | `--header-height` on `html[data-chatpane-chats]` and its descendants, with `!important` (hooks.md), at least `var(--chatpane-title-bar-inset, 0px)` | keep, so Messenger's page starts below the band; the photo viewer keeps `56px` |
| `html[data-fmess-unread]` | `html[data-chatpane-unread]`: the count, or `•` in dot mode | rename; read it with `attr()` |
| `--fmess-buttons`, `--fmess-window-buttons`, `#fmess-account`, `data-fmess-hover`, `data-fmess-window-hover`, `data-fmess-sidebar-collapsed` | | draw the original's buttons and account picture as decoration (`--chatpane-me-picture`); no window buttons, no menus |
| `--fmess-search-box`, `#fmess-search-box` | | move or restyle Messenger's own search field; where it can't go, a picture of the original's box |
| `--fmess-quick-reactions`, `.fmess-quick-reactions` | | a picture in the hover card at most; rename the message's `data-fmess-reacted` mark as above |

fMess's `UNDER_EVERY_THEME` released the reply bar's fixed height, and fMess set
`--messenger-card-spacing: 0` (edge-to-edge panes) in the chats. LazyMess does
both for any theme that uses its marks (hooks.md, "Marks for layout themes").

Afterwards `grep -n -i fmess <file>` must find only the credit.

## 3. Keep the look, drop what can't work

Keep, as decoration (`pointer-events: none`):

- **Rails, bands and panels**: app bars, title and search bands, side panels,
  the original's buttons and your picture in them. Never over one of
  Messenger's controls or LazyMess's window buttons: a band may run behind the
  buttons, with `--primary-text` set on `#chatpane-window-controls` so they
  stay readable on it. Leave rails and panels out in a narrow window, where
  Messenger shows one pane.
- **Brand art**: the original's logos, wordmarks, icons and wallpapers, credited
  to their owners in the file's notices (SKILL.md, "Licensing and credit").
- **Words the original shows** ("Type a message", a counter's label) only over a
  Facebook in that language (`html[lang^="en"]`).

Messenger's own controls stay usable: restyle or move its search field, New
chat, filters and composer buttons rather than covering them, and keep the
GIF, attach and like buttons, which LazyMess's shortcuts click.

Drop:

- **Window buttons** of any kind: LazyMess draws its own.
- **Controls that needed fMess's script**, such as quick reactions; a picture of
  them at most.
- **Infinite animations**: `animation-iteration-count: infinite`, blinking
  cursors, spinners, shimmer.
- **Proprietary fonts** bundled as data URLs: keep the font's name first in the
  stack and drop the file.

## 4. Simplify the colors

fMess themes remap Messenger's variables by hand on
`:root, .__fb-dark-mode, .__fb-light-mode, [style*="--chat-outgoing-…"]`. Replace
that block with LazyMess's palette tokens (hooks.md, "Palette tokens"): set
`--chatpane-*` on `:root` light and dark, and LazyMess maps them onto the right
islands. That also fixes the toast problem (hooks.md, "Facebook's light and dark
islands"). Keep hand-set variables only for what no token covers, on
mode-matched islands.

Delete the island-fix blocks fMess themes end with
(`html:not([data-fmess-dark]) .__fb-dark-mode`, `html[data-fmess-dark] .__fb-light-mode`)
once nothing paints both islands.

## 5. Check and credit

- The header: LazyMess's `name`, the original `author`, five `preview` colors.
  Below the header, a comment with the credit:
  `/* Ported from fMess (https://github.com/toanbku/fmess/blob/<sha>/<path>), MIT, by <author>. */`
- The house rules in SKILL.md, then testing.md end to end.
- **Compare with the original.** Render the original fMess CSS and the port
  side by side in the same chats, light and dark: a demo account, or a page
  that shows no real people (screenshots.md, "Pictures that leave the
  machine").
  The original needs a shim that copies LazyMess's marks to fMess's names
  (`data-chatpane-ui` to `data-fmess-ui` and so on, as in the table above; a
  fork may put the sender marks on the row's content child instead of the row)
  and fMess's layout CSS before the theme. Compare at fMess's 28px macOS title
  strip (`data-chatpane-title-bar="macos"`), or its title bands never show.
  The comparison pictures stay on your machine.
- The pull request says what the port restores, what deliberately differs from
  the original and why, and what couldn't be reached (the mapping table's
  "can't" column).
