//! Themes, accent color and message font (Settings → Appearance).
//!
//! A theme is one CSS file that recolors Messenger: built-in ones ship in
//! `src-tauri/themes/`, and imported ones are copied into the `themes` folder
//! beside `custom.css`. A theme is a palette on top of the light/dark choice,
//! never a third mode. Every theme starts with a header comment:
//!
//! ```css
//! /* LazyMess theme
//!    name: Fjord
//!    author: ingrid
//!    mode: dark
//!    preview: #242933 #2e3440 #2e3440 #5e81ac #3b4252
//! */
//! ```
//!
//! `preview` is five colors for the card in Settings: window, conversation
//! list, chat, your messages, theirs. `mode` limits a theme to light or dark;
//! in the other mode Messenger's own colors show. `translucent: yes` says the
//! theme has a translucent design for the Translucent window switch (#533);
//! it never names a platform effect. `title-bar: tall` asks for a taller macOS
//! title strip with the window buttons centred in it, as Messages has
//! (crate::title_bar); other systems ignore it. Headers written for other Messenger apps
//! with the same shape are accepted too.
//!
//! A theme is CSS and nothing more: at most 2 MB, no `@import`, and no URL
//! other than `data:`, so it can't load or send anything. Themes can set
//! LazyMess's `--chatpane-*` palette tokens, which LazyMess maps onto Messenger's
//! own CSS variables, and key dark colors on `html[data-chatpane-dark]`.
//!
//! The page gets three `<style>` elements, created once in this order so later
//! ones win: the theme, the accent color, and the font. `custom.css` still
//! comes last.

use std::path::{Path, PathBuf};

use cssparser::{ParseError, Parser, Token};
use serde::{Deserialize, Serialize};
use tauri::{Manager, WebviewWindow};

use crate::i18n::{t, tf};
use crate::settings::{AppState, Settings};
use crate::url_rules::is_messenger_web_url;

pub(crate) const DEFAULT_THEME: &str = "default";
/// Messenger's own look, with rules only for a translucent window.
pub(crate) const MESSENGER_THEME: &str = "messenger";
const THEMES_DIR: &str = "themes";
pub(crate) const THEME_MAX_BYTES: u64 = 2 * 1024 * 1024;

/// Built-in themes, in gallery order. Default is LazyMess's own look (built
/// from themes/src/terminal/default.builtin.src.css); Messenger is
/// Messenger's own, whose file only has rules for a translucent window.
const BUILT_IN: &[(&str, &str)] = &[
    (DEFAULT_THEME, include_str!("../themes/default.css")),
    (MESSENGER_THEME, include_str!("../themes/messenger.css")),
    ("oled-black", include_str!("../themes/oled-black.css")),
    ("terminal", include_str!("../themes/terminal.css")),
    ("graphite", include_str!("../themes/graphite.css")),
    ("warm", include_str!("../themes/warm.css")),
    ("pink", include_str!("../themes/pink.css")),
    ("lavender", include_str!("../themes/lavender.css")),
    ("sage", include_str!("../themes/sage.css")),
    ("slate", include_str!("../themes/slate.css")),
];

/// LazyMess's palette tokens and the Messenger variables each one sets.
const PALETTE: &[(&str, &[&str])] = &[
    ("wash", &["--web-wash"]),
    // Behind the messages; set by its own rule (see `palette_mapping`).
    ("chat", &[]),
    (
        "page",
        &[
            "--surface-background",
            "--card-background",
            "--messenger-card-background",
            "--popover-background",
            "--mwp-header-background-color",
            "--chat-composer-background-color",
            "--reaction-pill-background-color",
        ],
    ),
    (
        "field",
        &[
            "--comment-background",
            "--input-background",
            "--secondary-button-background",
            "--chat-composer-input-background-color",
            "--chat-replied-message-background-color",
            "--chat-edit-message-overlay-color",
        ],
    ),
    ("hover", &["--hover-overlay"]),
    ("line", &["--divider"]),
    ("text", &["--primary-text", "--mwp-header-text-color"]),
    (
        "text-2",
        &[
            "--secondary-text",
            "--placeholder-text",
            "--secondary-icon",
            "--placeholder-icon",
            "--chat-admin-text-color",
            "--mwp-subheader-text-color",
            "--chat-scrollbar-thumb-color",
        ],
    ),
    ("icon", &["--primary-icon"]),
    (
        "brand",
        &[
            "--accent",
            "--primary-button-background",
            "--mwp-primary-theme-color",
            "--blue-link",
            "--chat-composer-button-color",
            "--chat-composer-caret-color",
            "--mwp-header-button-color",
        ],
    ),
    (
        "brand-soft",
        &[
            "--primary-deemphasized-button-background",
            "--reaction-pill-multireact-selected-color",
        ],
    ),
    ("brand-soft-text", &["--primary-deemphasized-button-text"]),
    ("out", &["--chat-outgoing-message-bubble-background-color"]),
    ("out-text", &["--chat-message-text-color"]),
    ("in", &["--chat-incoming-message-bubble-background-color"]),
    ("in-text", &["--chat-incoming-message-text-color"]),
    ("selection", &["--text-highlight"]),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub(crate) enum ThemeMode {
    Light,
    Dark,
}

/// What a theme's header says about it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct ThemeHeader {
    pub(crate) name: String,
    pub(crate) author: Option<String>,
    pub(crate) mode: Option<ThemeMode>,
    pub(crate) preview: Option<[String; 5]>,
    /// `translucent: yes`: the theme has a translucent design.
    pub(crate) translucent: bool,
    /// `title-bar: tall`: a taller macOS title strip (crate::title_bar).
    pub(crate) tall_title_bar: bool,
}

impl ThemeHeader {
    /// Whether the theme is translucent in the current light or dark mode: a
    /// theme limited by `mode:` is translucent only in that mode. `is_dark` is
    /// only asked then, since reading the system's mode can be slow.
    pub(crate) fn translucent_in(&self, is_dark: impl FnOnce() -> bool) -> bool {
        self.translucent
            && match self.mode {
                Some(ThemeMode::Dark) => is_dark(),
                Some(ThemeMode::Light) => !is_dark(),
                None => true,
            }
    }
}

/// Where a theme comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum ThemeSource {
    BuiltIn,
    /// Added with "Add theme…": a file, or a theme file from a link, which
    /// `from` names (theme_links.rs).
    Imported {
        from: Option<String>,
    },
    /// From a theme catalog (theme_store.rs), by its id and name: LazyMess's
    /// own, or a collection `added` from a link.
    Catalog {
        id: String,
        name: String,
        added: bool,
    },
}

/// A theme as the Settings gallery shows it.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub(crate) struct ThemeInfo {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) author: Option<String>,
    pub(crate) mode: Option<ThemeMode>,
    pub(crate) preview: Option<[String; 5]>,
    /// The theme has a translucent design (in its `mode`, if it has one).
    pub(crate) translucent: bool,
    pub(crate) source: ThemeSource,
    /// Its CSS is on this computer. Only a catalog theme can be without.
    pub(crate) downloaded: bool,
    /// It can be chosen: false for a catalog theme that needs a newer LazyMess.
    pub(crate) available: bool,
    /// A catalog theme's description and size.
    pub(crate) description: Option<String>,
    pub(crate) bytes: Option<u64>,
    /// The palette tokens the theme's CSS sets, for its preview. None for a
    /// theme that sets none or isn't downloaded.
    pub(crate) palette: Option<ThemePalette>,
}

/// A theme's palette tokens in light and dark mode (`--chatpane-page` and
/// so on), as Settings draws its preview. A theme limited by `mode:` sets
/// them for its mode only, but they are read as for both.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct ThemePalette {
    pub(crate) light: PaletteColors,
    pub(crate) dark: PaletteColors,
}

/// The tokens a preview uses; None where the theme doesn't set one.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub(crate) struct PaletteColors {
    pub(crate) wash: Option<String>,
    pub(crate) page: Option<String>,
    pub(crate) chat: Option<String>,
    pub(crate) field: Option<String>,
    pub(crate) hover: Option<String>,
    pub(crate) line: Option<String>,
    pub(crate) text: Option<String>,
    #[serde(rename = "text2")]
    pub(crate) text_2: Option<String>,
    pub(crate) brand: Option<String>,
    pub(crate) brand_soft: Option<String>,
    pub(crate) out: Option<String>,
    pub(crate) out_text: Option<String>,
    #[serde(rename = "in")]
    pub(crate) incoming: Option<String>,
    pub(crate) in_text: Option<String>,
}

impl PaletteColors {
    fn slot(&mut self, token: &str) -> Option<&mut Option<String>> {
        Some(match token {
            "wash" => &mut self.wash,
            "page" => &mut self.page,
            "chat" => &mut self.chat,
            "field" => &mut self.field,
            "hover" => &mut self.hover,
            "line" => &mut self.line,
            "text" => &mut self.text,
            "text-2" => &mut self.text_2,
            "brand" => &mut self.brand,
            "brand-soft" => &mut self.brand_soft,
            "out" => &mut self.out,
            "out-text" => &mut self.out_text,
            "in" => &mut self.incoming,
            "in-text" => &mut self.in_text,
            _ => return None,
        })
    }
}

pub(crate) fn is_hex_color(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// Why a theme file can't be used. Lines count from 1.
#[derive(Debug)]
pub(crate) enum ThemeError {
    NoHeader,
    BadMode(String),
    BadPreview,
    NoName,
    TooLarge,
    NotText,
    TooDeep(u32),
    Import(u32),
    OutsideFile(u32),
    Broken(u32),
    Blocked(u32, String),
    UnreadableUrl(u32),
    NotCss(u32),
    Io(String),
}

impl ThemeError {
    /// "Couldn't add `file`: …" in the UI language.
    pub(crate) fn message(&self, file: &str) -> String {
        match self {
            Self::NoHeader => tf(
                "theme.error.no_header",
                &[
                    ("file", &file),
                    ("keyword", &"theme"),
                    ("example", &"LazyMess theme"),
                    ("name_line", &"name: My theme"),
                ],
            ),
            Self::BadMode(mode) => tf(
                "theme.error.bad_mode",
                &[
                    ("file", &file),
                    ("mode", mode),
                    ("light", &"light"),
                    ("dark", &"dark"),
                ],
            ),
            Self::BadPreview => tf("theme.error.bad_preview", &[("file", &file)]),
            Self::NoName => tf(
                "theme.error.no_name",
                &[("file", &file), ("name_line", &"name:")],
            ),
            Self::TooLarge => tf("theme.error.too_large", &[("file", &file)]),
            Self::NotText => tf("theme.error.not_text", &[("file", &file)]),
            Self::TooDeep(line) => tf("theme.error.too_deep", &[("file", &file), ("line", line)]),
            Self::Import(line) => tf("theme.error.import", &[("file", &file), ("line", line)]),
            Self::OutsideFile(line) => tf(
                "theme.error.outside_file",
                &[("file", &file), ("line", line)],
            ),
            Self::Broken(line) => tf("theme.error.broken", &[("file", &file), ("line", line)]),
            Self::Blocked(line, function) => tf(
                "theme.error.blocked_function",
                &[("file", &file), ("line", line), ("function", function)],
            ),
            Self::UnreadableUrl(line) => tf(
                "theme.error.unreadable_url",
                &[("file", &file), ("line", line)],
            ),
            Self::NotCss(line) => tf("theme.error.not_css", &[("file", &file), ("line", line)]),
            Self::Io(error) => tf("theme.error.io", &[("file", &file), ("error", error)]),
        }
    }
}

/// Read the header comment at the top of a theme file.
pub(crate) fn parse_header(css: &str) -> Result<ThemeHeader, ThemeError> {
    let body = css.trim_start_matches('\u{feff}').trim_start();
    let comment = body
        .strip_prefix("/*")
        .and_then(|rest| rest.split_once("*/"))
        .map(|(comment, _)| comment)
        .ok_or(ThemeError::NoHeader)?;
    let mut lines = comment.lines();
    let first = lines.next().unwrap_or("").trim();
    if !first.to_ascii_lowercase().ends_with(" theme") {
        return Err(ThemeError::NoHeader);
    }
    let (mut name, mut author, mut mode, mut preview) = (None, None, None, None);
    let (mut translucent, mut tall_title_bar) = (false, false);
    for line in lines {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim();
        match key.trim().to_ascii_lowercase().as_str() {
            "name" if !value.is_empty() => name = Some(value.chars().take(60).collect()),
            "author" if !value.is_empty() => author = Some(value.chars().take(60).collect()),
            "mode" => {
                mode = match value.to_ascii_lowercase().as_str() {
                    "light" => Some(ThemeMode::Light),
                    "dark" => Some(ThemeMode::Dark),
                    _ => return Err(ThemeError::BadMode(value.into())),
                }
            }
            "preview" => {
                let colors: Vec<String> = value
                    .split_whitespace()
                    .map(|c| c.to_ascii_lowercase())
                    .collect();
                if colors.len() != 5 || !colors.iter().all(|c| is_hex_color(c)) {
                    return Err(ThemeError::BadPreview);
                }
                preview = colors.try_into().ok();
            }
            // Only `yes` counts. Other values are ignored rather than
            // rejected, so a value added later doesn't break this version.
            "translucent" if value.eq_ignore_ascii_case("yes") => translucent = true,
            // Likewise only `tall`.
            "title-bar" if value.eq_ignore_ascii_case("tall") => tall_title_bar = true,
            _ => {}
        }
    }
    let name = name.ok_or(ThemeError::NoName)?;
    Ok(ThemeHeader {
        name,
        author,
        mode,
        preview,
        translucent,
        tall_title_bar,
    })
}

const BLOCKED_FUNCTIONS: &[&str] = &[
    "image-set",
    "-webkit-image-set",
    "image",
    "cross-fade",
    "-webkit-cross-fade",
    "element",
    "-moz-element",
    "expression",
];

fn is_data_url(value: &str) -> bool {
    value
        .trim_start()
        .get(..5)
        .is_some_and(|scheme| scheme.eq_ignore_ascii_case("data:"))
}

/// Walk every token, descending into blocks and functions. CSS escapes are
/// decoded by the tokenizer, so `\75 rl(` is still caught as `url(`.
/// Deeper nesting than any real theme needs; bounds the recursion below so
/// a file of `(((…` cannot overflow the stack.
const MAX_CSS_DEPTH: usize = 64;

fn scan_tokens(parser: &mut Parser<'_>, depth: usize) -> Result<(), ParseError<ThemeError>> {
    if depth > MAX_CSS_DEPTH {
        let line = parser.current_source_location().line + 1;
        return Err(ParseError::custom(ThemeError::TooDeep(line)));
    }
    loop {
        let line = parser.current_source_location().line + 1;
        let token = match parser.next_including_whitespace_and_comments() {
            Ok(token) => token.clone(),
            Err(_) => return Ok(()),
        };
        let fail = |why: ThemeError| Err(ParseError::custom(why));
        match &token {
            Token::AtKeyword(name) if name.eq_ignore_ascii_case("import") => {
                return fail(ThemeError::Import(line));
            }
            Token::UnquotedUrl(url) if !is_data_url(url) => {
                return fail(ThemeError::OutsideFile(line));
            }
            Token::BadUrl(_) | Token::BadString(_) => {
                return fail(ThemeError::Broken(line));
            }
            Token::Function(name) => {
                let name = name.to_ascii_lowercase();
                if BLOCKED_FUNCTIONS.contains(&name.as_str()) {
                    return fail(ThemeError::Blocked(line, name));
                }
                let is_url = name == "url" || name == "src";
                parser.parse_nested_block(|parser| {
                    if is_url {
                        let argument = parser
                            .expect_string_cloned()
                            .map_err(|_| ParseError::custom(ThemeError::UnreadableUrl(line)))?;
                        if !is_data_url(&argument) {
                            return fail(ThemeError::OutsideFile(line));
                        }
                    }
                    scan_tokens(parser, depth + 1)
                })?;
            }
            Token::ParenthesisBlock | Token::SquareBracketBlock | Token::CurlyBracketBlock => {
                parser.parse_nested_block(|parser| scan_tokens(parser, depth + 1))?;
            }
            _ => {}
        }
    }
}

/// Reject anything that could load or send data.
pub(crate) fn check_css(css: &str) -> Result<(), ThemeError> {
    if css.len() as u64 > THEME_MAX_BYTES {
        return Err(ThemeError::TooLarge);
    }
    let mut parser = Parser::new(css);
    scan_tokens(&mut parser, 0).map_err(|error| match error.kind {
        cssparser::ParseErrorKind::Custom(why) => why,
        // Parse errors carry no location, so report where the parser stopped.
        cssparser::ParseErrorKind::Basic(_) => {
            ThemeError::NotCss(parser.current_source_location().line + 1)
        }
    })
}

/// A filesystem-safe id from a file name: "My Theme (2).css" → "my-theme-2".
fn theme_id_for(file_stem: &str) -> String {
    let mut id = String::new();
    for c in file_stem.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            id.push(c);
        } else if !id.ends_with('-') && !id.is_empty() {
            id.push('-');
        }
    }
    let mut id: String = id.trim_end_matches('-').chars().take(40).collect();
    if id.is_empty() {
        id = "theme".into();
    }
    if BUILT_IN.iter().any(|(built_in, _)| *built_in == id) {
        id.push_str("-imported");
    }
    id
}

pub(crate) fn is_user_theme_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 50
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !BUILT_IN.iter().any(|(built_in, _)| *built_in == id)
}

pub(crate) fn themes_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join(THEMES_DIR))
        .map_err(|error| tf("error.config_folder", &[("error", &error)]))
}

pub(crate) fn read_user_theme(path: &Path) -> Option<String> {
    read_theme(path).map(|css| crate::custom_css::upgrade_css_file(path, css))
}

/// Catalog files must keep their verified bytes; migrate names only in memory.
pub(crate) fn read_catalog_theme(path: &Path) -> Option<String> {
    read_theme(path).map(|css| crate::custom_css::convert_legacy_css(&css).unwrap_or(css))
}

fn read_theme(path: &Path) -> Option<String> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > THEME_MAX_BYTES {
        return None;
    }
    std::fs::read_to_string(path).ok()
}

/// The CSS for a theme id, or None for themes that are gone or no longer pass
/// the checks (Messenger's own look shows instead).
fn theme_css(app: &tauri::AppHandle, id: &str) -> Option<String> {
    if let Some((_, css)) = BUILT_IN.iter().find(|(built_in, _)| *built_in == id) {
        return Some((*css).to_string());
    }
    let dir = themes_dir(app).ok()?;
    let css = match crate::theme_store::theme_path(&dir, id) {
        Some(path) => read_catalog_theme(&path)?,
        None if is_user_theme_id(id) => read_user_theme(&dir.join(format!("{id}.css")))?,
        None => return None,
    };
    match parse_header(&css).and_then(|_| check_css(&css)) {
        Ok(()) => Some(css),
        Err(error) => {
            log::warn!("theme {id} was not applied: {error:?}");
            None
        }
    }
}

/// The `--chatpane-*` tokens a stylesheet defines.
fn defined_tokens(css: &str) -> Vec<&'static str> {
    PALETTE
        .iter()
        .map(|(token, _)| *token)
        .filter(|token| {
            let needle = format!("--chatpane-{token}");
            css.match_indices(&needle).any(|(at, _)| {
                let rest = &css[at + needle.len()..];
                rest.trim_start().starts_with(':')
            })
        })
        .collect()
}

/// Which light/dark mode a rule applies in, as far as the palette is concerned.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Scheme {
    Any,
    Light,
    Dark,
}

impl Scheme {
    /// A rule for `inner` inside one for `self`; None when they exclude each other.
    fn within(self, inner: Self) -> Option<Self> {
        match (self, inner) {
            (Self::Any, inner) => Some(inner),
            (outer, Self::Any) => Some(outer),
            (outer, inner) => (outer == inner).then_some(outer),
        }
    }
}

enum PaletteRule {
    /// `@media (prefers-color-scheme: …)`, `@supports` or `@layer`: look inside.
    Group(Scheme),
    /// A rule for the root element, where palette tokens are set, and its
    /// selector's specificity.
    Root(Scheme, u32),
    Other,
}

/// What a rule's prelude (lowercased) means for the palette.
fn palette_rule(prelude: &str, scheme: Scheme) -> PaletteRule {
    if let Some(at_rule) = prelude.strip_prefix('@') {
        let inner = if at_rule.starts_with("media") {
            if !at_rule.contains("prefers-color-scheme") {
                return PaletteRule::Other;
            } else if at_rule.contains("dark") {
                Scheme::Dark
            } else {
                Scheme::Light
            }
        } else if at_rule.starts_with("supports") || at_rule.starts_with("layer") {
            Scheme::Any
        } else {
            return PaletteRule::Other;
        };
        return scheme
            .within(inner)
            .map_or(PaletteRule::Other, PaletteRule::Group);
    }
    // One compound selector for the root, such as `:root` or `html[data-chatpane-dark]`.
    // Previews show a solid window, so a translucent window's overrides don't count.
    prelude
        .split(',')
        .map(str::trim)
        .filter(|selector| {
            (selector.starts_with(":root") || selector.starts_with("html"))
                && !selector.contains(|c: char| c.is_whitespace() || "+>~".contains(c))
                && !selector.contains(":not(")
                && !selector.contains("data-chatpane-translucent")
        })
        .find_map(|selector| {
            let inner =
                if selector.contains("data-chatpane-dark") || selector.contains("__fb-dark-mode") {
                    Scheme::Dark
                } else if selector.contains("__fb-light-mode") {
                    Scheme::Light
                } else {
                    Scheme::Any
                };
            Some(PaletteRule::Root(
                scheme.within(inner)?,
                specificity(selector),
            ))
        })
        .unwrap_or(PaletteRule::Other)
}

/// A compound selector's specificity, as one number that orders like CSS's:
/// IDs, then classes, attributes and pseudo-classes, then the element.
fn specificity(selector: &str) -> u32 {
    let ids = selector.matches('#').count();
    let classes = selector.matches(['.', '[']).count() + selector.matches(':').count()
        - 2 * selector.matches("::").count();
    let element = usize::from(selector.starts_with("html"));
    u32::try_from(ids * 10_000 + classes * 100 + element).unwrap_or(u32::MAX)
}

/// A plain color Settings can paint with and read for contrast: hex or
/// `rgb()`/`rgba()` with numbers.
fn is_palette_color(value: &str) -> bool {
    let value = value.to_ascii_lowercase();
    if let Some(hex) = value.strip_prefix('#') {
        return matches!(hex.len(), 3 | 4 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit());
    }
    value.len() <= 60
        && value.split_once('(').is_some_and(|(function, arguments)| {
            matches!(function, "rgb" | "rgba")
                && arguments.strip_suffix(')').is_some_and(|arguments| {
                    arguments
                        .bytes()
                        .all(|b| b.is_ascii_digit() || b" .,%/".contains(&b))
                })
        })
}

/// The token a `var(--chatpane-…)` value refers to.
fn palette_reference(value: &str) -> Option<&str> {
    value
        .strip_prefix("var(--chatpane-")?
        .strip_suffix(')')
        .filter(|token| PALETTE.iter().any(|(known, _)| known == token))
}

/// Each palette declaration in source order: its mode, its rule's specificity,
/// the token and the value.
type PaletteValues = Vec<(Scheme, u32, String, String)>;

fn palette_declarations(
    parser: &mut Parser<'_>,
    scheme: Scheme,
    specificity: u32,
    found: &mut PaletteValues,
) {
    while !parser.is_exhausted() {
        let _ = parser.parse_until_after(cssparser::Delimiter::Semicolon, |parser| {
            let name = parser.expect_ident()?.to_ascii_lowercase();
            parser.expect_colon()?;
            let start = parser.position();
            while parser.next().is_ok() {}
            let value = parser.slice_from(start).trim();
            if let Some(token) = name.strip_prefix("--chatpane-")
                && PALETTE.iter().any(|(known, _)| *known == token)
                && (is_palette_color(value) || palette_reference(value).is_some())
            {
                found.push((scheme, specificity, token.to_string(), value.to_string()));
            }
            Ok::<(), ParseError<()>>(())
        });
    }
}

fn without_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some((before, after)) = rest.split_once("/*") {
        out.push_str(before);
        rest = after.split_once("*/").map_or("", |(_, after)| after);
    }
    out.push_str(rest);
    out
}

fn palette_rules(parser: &mut Parser<'_>, scheme: Scheme, found: &mut PaletteValues, depth: usize) {
    let mut start = parser.position();
    loop {
        match parser.next() {
            Ok(Token::Semicolon) => start = parser.position(),
            Ok(Token::CurlyBracketBlock) => {
                let prelude = without_comments(parser.slice_from(start).trim_end_matches('{'))
                    .trim()
                    .to_ascii_lowercase();
                let _ = parser.parse_nested_block(|parser| {
                    match palette_rule(&prelude, scheme) {
                        PaletteRule::Group(inner) if depth < 4 => {
                            palette_rules(parser, inner, found, depth + 1);
                        }
                        PaletteRule::Root(inner, specificity) => {
                            palette_declarations(parser, inner, specificity, found);
                        }
                        _ => {}
                    }
                    Ok::<(), ParseError<()>>(())
                });
                start = parser.position();
            }
            Ok(_) => {}
            Err(_) => return,
        }
    }
}

/// The palette tokens a theme sets on the root element, in light and dark
/// mode, for its preview in Settings. Only plain colors count, and
/// references to other palette tokens.
fn palette(css: &str) -> Option<ThemePalette> {
    let mut found = Vec::new();
    palette_rules(&mut Parser::new(css), Scheme::Any, &mut found, 0);
    if found.is_empty() {
        return None;
    }
    let colors = |mode: Scheme| {
        // As in the cascade: the more specific rule wins, then the later one.
        let mut applies: Vec<_> = found
            .iter()
            .filter(|(scheme, ..)| *scheme == Scheme::Any || *scheme == mode)
            .collect();
        applies.sort_by_key(|(_, specificity, ..)| *specificity);
        let mut values: Vec<(&str, &str)> = Vec::new();
        for (_, _, token, value) in applies {
            values.retain(|(other, _)| other != token);
            values.push((token, value));
        }
        let lookup = |token: &str| {
            values
                .iter()
                .find(|(other, _)| *other == token)
                .map(|(_, value)| *value)
        };
        let mut colors = PaletteColors::default();
        for (token, value) in &values {
            let mut value = *value;
            for _ in 0..4 {
                match palette_reference(value).and_then(lookup) {
                    Some(referenced) => value = referenced,
                    None => break,
                }
            }
            if is_palette_color(value)
                && let Some(slot) = colors.slot(token)
            {
                *slot = Some(value.to_string());
            }
        }
        colors
    };
    Some(ThemePalette {
        light: colors(Scheme::Light),
        dark: colors(Scheme::Dark),
    })
}

/// Map palette tokens onto Messenger's variables. Messenger declares its
/// variables again on light/dark "islands" (tooltips, the media viewer) and on
/// each chat's color host, so the mapping goes on the islands that match the
/// page's mode and on chat hosts, where it outranks a chat's own colors.
fn palette_mapping(tokens: &[&str], chat_background: bool) -> String {
    if tokens.is_empty() {
        return String::new();
    }
    let mut map = String::new();
    for (token, variables) in PALETTE.iter().filter(|(t, _)| tokens.contains(t)) {
        for variable in *variables {
            map.push_str(&format!(
                "  {variable}: var(--chatpane-{token}) !important;\n"
            ));
        }
        if *token == "out" {
            map.push_str("  --chat-outgoing-message-background-gradient: initial !important;\n");
        }
    }
    let mut css = format!(
        "\n:root,\n[style*=\"--chat-outgoing-message-bubble-background-color\"] {{\n{map}}}\n\
         @media (prefers-color-scheme: light) {{\n.__fb-light-mode {{\n{map}}}\n}}\n\
         @media (prefers-color-scheme: dark) {{\n.__fb-dark-mode {{\n{map}}}\n}}\n"
    );
    if chat_background && tokens.contains(&"chat") {
        css.push_str(
            "[role=\"main\"] [data-mw-file-dropzone] {\n  background-color: var(--chatpane-chat) !important;\n}\n",
        );
    }
    css
}

/// The marks layout themes style: on Messenger's parts (#424) and on each
/// message (#425). Finding them costs the page a little on every pass, so it
/// only looks for them while the theme names one.
const HOOK_MARKS: &[&str] = &[
    "data-chatpane-ui",
    "data-chatpane-list",
    "data-chatpane-media",
    "data-chatpane-theme-hooks",
    "data-chatpane-sender",
    "data-chatpane-sender-name",
    "data-chatpane-sender-repeat",
    "data-chatpane-time",
    "data-chatpane-date",
    "data-chatpane-reactions",
    "data-chatpane-bubble-box",
    "data-chatpane-reactions-box",
    "data-chatpane-run-start",
    "data-chatpane-run-end",
    "data-chatpane-chat-kind",
    "data-chatpane-receipt",
    "data-chatpane-unread-count",
    "--chatpane-sender-picture",
    "--chatpane-sender-name",
    "--chatpane-time",
    "--chatpane-receipt-label",
    "--chatpane-row-time",
    "--chatpane-me-name",
    "--chatpane-me-picture",
    "--chatpane-me-handle",
    "--chatpane-me-handle-length",
];

/// Whether a theme selects or reads LazyMess's marks, ignoring comments,
/// strings and longer attribute names such as `data-chatpane-list-column`.
fn uses_hooks(css: &str) -> bool {
    /// Whether an attribute selector or `attr()` names a mark.
    fn names_mark(parser: &mut Parser<'_>) -> Result<bool, ParseError<()>> {
        // Unnamespaced attributes also match `|name` and `*|name`.
        let _ = parser.try_parse(|parser| {
            let _ = parser.try_parse(|parser| parser.expect_delim('*'));
            parser.expect_delim('|')
        });
        let mark = parser
            .expect_ident()
            .is_ok_and(|name| HOOK_MARKS.contains(&name.as_ref()));
        while parser.next().is_ok() {}
        Ok(mark)
    }
    fn scan(parser: &mut Parser<'_>, depth: usize) -> Result<bool, ParseError<()>> {
        if depth > MAX_CSS_DEPTH {
            return Ok(false);
        }
        let mut found = false;
        while let Ok(token) = parser.next().cloned() {
            match token {
                Token::SquareBracketBlock => found |= parser.parse_nested_block(names_mark)?,
                // A theme can show a mark without selecting it, as in
                // `content: attr(data-chatpane-time)`.
                Token::Function(name) if name.eq_ignore_ascii_case("attr") => {
                    found |= parser.parse_nested_block(names_mark)?;
                }
                Token::Function(_) | Token::ParenthesisBlock | Token::CurlyBracketBlock => {
                    found |= parser.parse_nested_block(|parser| scan(parser, depth + 1))?;
                }
                // The marks' custom properties, as in `var(--chatpane-me-handle)`.
                Token::Ident(name) if name.starts_with("--") => {
                    found |= HOOK_MARKS.contains(&name.as_ref());
                }
                _ => {}
            }
        }
        Ok(found)
    }
    scan(&mut Parser::new(css), 0).unwrap_or(false)
}

/// What a theme that uses the marks gets with its own CSS, so a `mode:` theme
/// only has it in that mode. Layout themes draw their panes edge to edge, so
/// the chats lose Facebook's gaps, rounded corners and shadows around them,
/// and on Windows and Linux the chat starts right below the window controls'
/// strip, which took the place of that gap. The bar above the message box (a
/// reply, a link's preview) has fixed heights made for Facebook's type; a
/// theme's larger type overflowed them.
const HOOKED_LAYOUT: &str = r#"
html[data-chatpane-chats],
html[data-chatpane-chats] :is(.__fb-light-mode, .__fb-dark-mode, [style*="--messenger-card-"]) {
  --messenger-card-spacing: 0px !important;
  --messenger-card-corner-radius: 0px !important;
  --messenger-card-box-shadow: none !important;
}
html[data-chatpane-chats]:is([data-chatpane-title-bar="windows"], [data-chatpane-title-bar="linux"]) [role="main"] {
  margin-top: var(--chatpane-title-bar-inset, 0px) !important;
  padding-bottom: 0 !important;
}
html[data-chatpane-chats] [data-chatpane-ui="composer-bar"],
html[data-chatpane-chats] [data-chatpane-ui="composer-bar"] > div,
html[data-chatpane-chats] [data-chatpane-ui="composer-bar"] > div > div {
  height: auto !important;
}
html[data-chatpane-chats] [data-chatpane-ui="composer-bar"] > div {
  padding-bottom: 8px !important;
}
"#;

/// A theme's CSS as the page gets it: the file, LazyMess's mapping for the
/// tokens it sets, and a light- or dark-only wrapper when its header asks.
fn page_theme_css(css: &str) -> String {
    let mode = parse_header(css).ok().and_then(|header| header.mode);
    let mut full = String::with_capacity(css.len() + 2048);
    full.push_str(css);
    full.push_str(&palette_mapping(&defined_tokens(css), true));
    if uses_hooks(css) {
        full.push_str(HOOKED_LAYOUT);
    }
    match mode {
        Some(ThemeMode::Light) => format!("@media (prefers-color-scheme: light) {{\n{full}\n}}"),
        Some(ThemeMode::Dark) => format!("@media (prefers-color-scheme: dark) {{\n{full}\n}}"),
        None => full,
    }
}

/// Black or white, whichever reads better on `hex` (WCAG relative luminance).
fn text_on(hex: &str) -> &'static str {
    let channel = |i: usize| {
        let value = f64::from(u8::from_str_radix(&hex[i..i + 2], 16).unwrap_or(0)) / 255.0;
        if value <= 0.039_28 {
            value / 12.92
        } else {
            ((value + 0.055) / 1.055).powf(2.4)
        }
    };
    let luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
    // Contrast with white beats contrast with black below ~0.18.
    if luminance > 0.179 {
        "#000000"
    } else {
        "#ffffff"
    }
}

fn accent_css(accent: &str) -> String {
    if !is_hex_color(accent) {
        return String::new();
    }
    let accent = accent.to_ascii_lowercase();
    let text = text_on(&accent);
    format!(
        ":root {{\n  --chatpane-brand: {accent};\n  --chatpane-out: {accent};\n  --chatpane-out-text: {text};\n}}\n{}",
        palette_mapping(&["brand", "out", "out-text"], false)
    )
}

/// Font names come from Settings, but quote them defensively anyway.
/// The message font: the messages of the open conversation and the message
/// box, not the chat list, headers or menus.
/// `font` quoted for CSS, or None when it is empty or unsafe.
fn quoted_font(font: &str) -> Option<String> {
    let font = font.trim();
    if font.is_empty() || font.len() > 100 || font.chars().any(char::is_control) {
        return None;
    }
    Some(font.replace('\\', "\\\\").replace('"', "\\\""))
}

/// The CSS for Settings' fonts. Both win over any theme's font: the selectors
/// carry IDs no page element has (`#chatpane-nest`), which outrank a theme's
/// catch-all rules. The app font covers the whole window, decorations
/// included, and becomes the Terminal themes' `--t-mono`; it leaves system
/// emoji and the Windows caption glyphs their own fonts. The message font,
/// more specific still, covers messages and the message box.
fn font_css(app: &str, message: &str) -> String {
    const FALLBACK: &str = "-apple-system, \"Segoe UI\", system-ui, sans-serif";
    let mut css = String::new();
    if let Some(app) = quoted_font(app) {
        let boost = "html:not(#chatpane-nest#chatpane-nest#chatpane-nest)";
        let skip = ":not([data-chatpane-system-emoji-glyph], #chatpane-window-controls span)";
        css.push_str(&format!(
            ":root {{\n  --chatpane-app-font: \"{app}\", {FALLBACK};\n  --t-mono: var(--chatpane-app-font);\n}}\n\
             {boost} body,\n{boost} body *{skip},\n{boost} body *{skip}::before,\n{boost} body *{skip}::after {{\n  font-family: var(--chatpane-app-font) !important;\n}}\n"
        ));
    }
    if let Some(message) = quoted_font(message) {
        let boost =
            "html:not(#chatpane-nest#chatpane-nest#chatpane-nest#chatpane-nest#chatpane-nest)";
        css.push_str(&format!(
            "{boost} [role=\"main\"] :is([role=\"log\"], [contenteditable=\"true\"][role=\"textbox\"]) :is(div, span, a, p, li),\n{boost} [role=\"main\"] [contenteditable=\"true\"][role=\"textbox\"] {{\n  font-family: \"{message}\", {FALLBACK} !important;\n}}\n"
        ));
    }
    css
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct AppearancePayload {
    theme: String,
    accent: String,
    font: String,
    /// The window's backdrop while it is on (backdrop.rs), else null.
    translucent: Option<crate::backdrop::PageBackdrop>,
    /// The theme styles LazyMess's marks, so the page puts them on.
    hooks: bool,
}

fn appearance_payload(
    theme: Option<&str>,
    s: &Settings,
    translucent: Option<crate::backdrop::PageBackdrop>,
) -> AppearancePayload {
    AppearancePayload {
        theme: theme.map(page_theme_css).unwrap_or_default(),
        accent: accent_css(&s.accent_color),
        font: font_css(&s.app_font, &s.message_font),
        translucent,
        hooks: theme.is_some_and(uses_hooks),
    }
}

/// Marks the page for a translucent window (#526): `t` is the appearance
/// payload's `translucent`, `null` or `{ hint: "wallpaper" | "blur" }`.
/// messenger.css keys every translucent rule on the attribute, so without it
/// the theme renders solid. Engines without color-mix() (macOS 10.15's WebKit)
/// never get it.
const MARK_TRANSLUCENT: &str = r#"function (t) {
    var root = document.documentElement;
    var hint = t && t.hint;
    if (hint && window.CSS && CSS.supports('color', 'color-mix(in srgb, red 50%, transparent)')) {
      if (root.getAttribute('data-chatpane-translucent') !== hint) root.setAttribute('data-chatpane-translucent', hint);
    } else root.removeAttribute('data-chatpane-translucent');
  }"#;

fn appearance_script(payload: &AppearancePayload) -> String {
    // JSON permits U+2028/U+2029 unescaped; older engines did not in strings.
    let literal = serde_json::to_string(payload)
        .expect("appearance serialises as JSON")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    format!(
        r#"(function () {{
  var p = {literal};
  var parent = document.head || document.documentElement;
  // Create each element once and only update it afterwards, so the order
  // (theme, accent, font, then custom.css) never changes.
  function put(attribute, css) {{
    var style = document.querySelector('style[' + attribute + ']');
    if (!style) {{
      style = document.createElement('style');
      style.setAttribute(attribute, '');
      var custom = document.querySelector('style[data-chatpane-custom]');
      if (custom && custom.parentNode) custom.parentNode.insertBefore(style, custom);
      else parent.appendChild(style);
    }}
    if (style.textContent !== css) style.textContent = css;
  }}
  put('data-chatpane-theme', p.theme);
  put('data-chatpane-accent', p.accent);
  put('data-chatpane-font', p.font);
  ({MARK_TRANSLUCENT})(p.translucent);
  // features/theme-marks.ts marks the page while this is set.
  document.documentElement.toggleAttribute('data-chatpane-theme-hooks', p.hooks);
}})();"#
    )
}

/// The CSS of the theme the Messenger windows show: the chosen one, or in
/// debug builds the theme preview while it is on.
fn selected_theme_css(app: &tauri::AppHandle, s: &Settings) -> Option<String> {
    #[cfg(all(feature = "mcp", debug_assertions))]
    if let Some(css) = preview::theme_css(app) {
        return css;
    }
    theme_css(app, &s.color_theme)
}

/// Whether the selected theme has a translucent design in the current light
/// or dark mode, so the Translucent window switch applies (#533).
pub(crate) fn selected_theme_translucent(app: &tauri::AppHandle, s: &Settings) -> bool {
    selected_theme_css(app, s)
        .and_then(|css| parse_header(&css).ok())
        .is_some_and(|header| header.translucent_in(|| renders_dark(s)))
}

/// Whether the selected theme asks for a tall macOS title strip.
#[cfg(target_os = "macos")]
pub(crate) fn selected_theme_tall_title_bar(app: &tauri::AppHandle, s: &Settings) -> bool {
    selected_theme_css(app, s)
        .and_then(|css| parse_header(&css).ok())
        .is_some_and(|header| header.tall_title_bar)
}

/// Whether the Messenger windows render dark: the saved choice, or in debug
/// builds the mode the theme preview shows.
fn renders_dark(s: &Settings) -> bool {
    #[cfg(all(feature = "mcp", debug_assertions))]
    if let Some(dark) = preview::dark() {
        return dark;
    }
    crate::window::is_dark(s)
}

/// Put the chosen theme, accent and font into one Messenger window. Fails
/// soft: a broken theme must never block the app.
pub(crate) fn apply_appearance(window: &WebviewWindow, s: &Settings) {
    if !crate::window::is_messenger_window_label(window.label()) {
        return;
    }
    if !window.url().is_ok_and(|url| is_messenger_web_url(&url)) {
        return;
    }
    let theme = selected_theme_css(window.app_handle(), s);
    // A theme file edited and reloaded may have changed its `title-bar:`.
    #[cfg(target_os = "macos")]
    crate::title_bar::set_tall(
        window.app_handle(),
        theme
            .as_deref()
            .and_then(|css| parse_header(css).ok())
            .is_some_and(|header| header.tall_title_bar),
    );
    let payload = appearance_payload(
        theme.as_deref(),
        s,
        crate::backdrop::page_backdrop(window.label()),
    );
    if let Err(error) = window.eval(appearance_script(&payload)) {
        log::warn!("could not apply the theme: {error}");
    }
    #[cfg(all(feature = "mcp", debug_assertions))]
    preview::page_loaded(window, s);
}

/// Re-apply the appearance to every Messenger window (when a theme file
/// changes).
pub(crate) fn apply_appearance_everywhere(app: &tauri::AppHandle) {
    let settings = app.state::<AppState>().settings.lock().unwrap().clone();
    for (_, window) in app.webview_windows() {
        apply_appearance(&window, &settings);
    }
    #[cfg(target_os = "macos")]
    crate::title_bar::set_tall(app, selected_theme_tall_title_bar(app, &settings));
    crate::backdrop::sync(app);
}

/// A built-in theme's name in the UI language; its file holds the English one.
fn built_in_name(id: &str) -> Option<&'static str> {
    Some(match id {
        DEFAULT_THEME => t("theme.name.default"),
        MESSENGER_THEME => t("theme.name.messenger"),
        "oled-black" => t("theme.name.oled_black"),
        "terminal" => t("theme.name.terminal"),
        "graphite" => t("theme.name.graphite"),
        "warm" => t("theme.name.warm"),
        "pink" => t("theme.name.pink"),
        "lavender" => t("theme.name.lavender"),
        "sage" => t("theme.name.sage"),
        "slate" => t("theme.name.slate"),
        _ => return None,
    })
}

/// A theme whose CSS is on this computer.
pub(crate) fn info_for(id: &str, css: &str, source: ThemeSource) -> Option<ThemeInfo> {
    let header = parse_header(css).ok()?;
    let name = (source == ThemeSource::BuiltIn)
        .then(|| built_in_name(id))
        .flatten()
        .map_or(header.name, str::to_string);
    Some(ThemeInfo {
        id: id.to_string(),
        name,
        author: header.author,
        mode: header.mode,
        preview: header.preview,
        translucent: header.translucent,
        source,
        downloaded: true,
        available: true,
        description: None,
        bytes: (!css.is_empty()).then_some(css.len() as u64),
        palette: palette(css),
    })
}

/// Built-in themes; imported themes by name; then each catalog's themes in
/// its order, downloaded or not (theme_store.rs).
#[tauri::command]
pub(crate) async fn list_themes(app: tauri::AppHandle) -> Vec<ThemeInfo> {
    let mut themes: Vec<ThemeInfo> = BUILT_IN
        .iter()
        .filter_map(|(id, css)| info_for(id, css, ThemeSource::BuiltIn))
        .collect();
    let mut imported = Vec::new();
    let dir = themes_dir(&app);
    let links = dir
        .as_deref()
        .map(crate::theme_links::link_names)
        .unwrap_or_default();
    if let Ok(entries) =
        dir.and_then(|dir| std::fs::read_dir(dir).map_err(|error| error.to_string()))
    {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("css") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if !is_user_theme_id(id) {
                continue;
            }
            let source = ThemeSource::Imported {
                from: links.get(id).cloned(),
            };
            if let Some(info) = read_user_theme(&path).and_then(|css| info_for(id, &css, source)) {
                imported.push(info);
            }
        }
    }
    imported.sort_by_key(|info| info.name.to_lowercase());
    themes.extend(imported);
    themes.extend(crate::theme_store::catalog_themes(&app));
    themes
}

/// Validate a theme file and copy it into the themes folder. Returns its id.
fn import_theme(dir: &Path, source: &Path) -> Result<String, String> {
    let file_name = source
        .file_name()
        .unwrap_or(source.as_os_str())
        .to_string_lossy()
        .into_owned();
    let fail = |why: ThemeError| why.message(&file_name);
    let io = |error: std::io::Error| fail(ThemeError::Io(error.to_string()));
    let metadata = std::fs::metadata(source).map_err(io)?;
    if metadata.len() > THEME_MAX_BYTES {
        return Err(fail(ThemeError::TooLarge));
    }
    let css = std::fs::read_to_string(source).map_err(|_| fail(ThemeError::NotText))?;
    let stem = source
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    import_css(dir, &file_name, &stem, css)
}

/// Check a theme and keep it in the themes folder under an id from `stem`,
/// the file's name without `.css`. Returns its id.
pub(crate) fn import_css(
    dir: &Path,
    file_name: &str,
    stem: &str,
    css: String,
) -> Result<String, String> {
    let fail = |why: ThemeError| why.message(file_name);
    let io = |error: std::io::Error| fail(ThemeError::Io(error.to_string()));
    // A theme made for Carrier gets LazyMess's names in the kept copy.
    let css = crate::custom_css::convert_legacy_css(&css).unwrap_or(css);
    let header = parse_header(&css).map_err(fail)?;
    check_css(&css).map_err(fail)?;
    // Adding the same theme again updates it; a different theme whose file
    // name happens to match gets its own id instead of replacing it.
    let base = theme_id_for(stem);
    let mut id = base.clone();
    for n in 2.. {
        let existing = read_user_theme(&dir.join(format!("{id}.css")));
        match existing.map(|css| parse_header(&css).map(|h| h.name)) {
            Some(Ok(name)) if name != header.name => id = format!("{base}-{n}"),
            _ => break,
        }
    }
    crate::theme_store::write_atomic(&dir.join(format!("{id}.css")), css.as_bytes()).map_err(io)?;
    Ok(id)
}

/// "Add theme…": pick a .css file, check it and keep a copy. Returns the new
/// theme's id, or None when the picker was cancelled.
#[tauri::command]
pub(crate) async fn add_theme(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let mut picker = app
        .dialog()
        .file()
        .set_title(t("theme.picker.title"))
        .add_filter(t("theme.picker.filter"), &["css"]);
    if let Some(settings) = app.get_webview_window("settings") {
        picker = picker.set_parent(&settings);
    }
    let Some(picked) = picker.blocking_pick_file() else {
        return Ok(None);
    };
    let source = picked.into_path().map_err(|error| error.to_string())?;
    let dir = themes_dir(&app)?;
    let id = {
        // A link can be adding a theme at the same time; both pick a free id.
        let _store = crate::theme_store::STORE_LOCK.lock().await;
        let id = import_theme(&dir, &source)?;
        // A file replaces a theme added from a link under the same id.
        crate::theme_links::forget_link(&dir, &id);
        id
    };
    apply_appearance_everywhere(&app);
    Ok(Some(id))
}

#[tauri::command]
pub(crate) async fn remove_theme(app: tauri::AppHandle, id: String) -> Result<(), String> {
    if let Some(result) = crate::theme_store::remove_theme(&app, &id).await {
        return result;
    }
    if !is_user_theme_id(&id) {
        return Err(t("theme.error.built_in").into());
    }
    let dir = themes_dir(&app)?;
    let _store = crate::theme_store::STORE_LOCK.lock().await;
    match std::fs::remove_file(dir.join(format!("{id}.css"))) {
        Ok(()) => {
            crate::theme_links::forget_link(&dir, &id);
            Ok(())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            crate::theme_links::forget_link(&dir, &id);
            Ok(())
        }
        Err(error) => Err(tf("theme.error.remove_failed", &[("error", &error)])),
    }
}

#[tauri::command]
pub(crate) async fn open_themes_folder(app: tauri::AppHandle) -> Result<(), String> {
    let dir = themes_dir(&app)?;
    std::fs::create_dir_all(&dir)
        .map_err(|error| tf("theme.error.create_folder", &[("error", &error)]))?;
    open::that_detached(dir).map_err(|error| error.to_string())
}

/// Settings → Appearance → "How to make a theme".
#[tauri::command]
pub(crate) fn open_theme_guide(app: tauri::AppHandle) {
    use tauri_plugin_opener::OpenerExt;
    let url = format!("{}/blob/main/themes/README.md", crate::growth::REPO_URL);
    if let Err(error) = app.opener().open_url(url, None::<&str>) {
        log::warn!("failed to open the theme guide: {error}");
    }
}

/// Debug builds only: try a theme in the running app without saving anything
/// (skills/lazymess-theme/testing.md). The MCP bridge's
/// `__chatpane_mcp_theme_preview__:<command>` emits `chatpane:mcp-theme-preview`:
///
/// - `on`: show `theme-preview.css` from the config folder instead of the
///   chosen theme. Send it again after editing the file.
/// - `light` / `dark`: render the Messenger windows in that mode.
/// - `translucent-wallpaper` / `translucent-blur`: act as if the window's
///   backdrop effect were on with that hint (#526), over a checkerboard that
///   shows what is see-through. Like the real effect, only for a theme that
///   is translucent in the current mode.
/// - `off`: back to the saved theme, mode and backdrop.
///
/// The page only names a command; the file is always the same one, so a page
/// script can't make LazyMess read anything else.
#[cfg(all(feature = "mcp", debug_assertions))]
pub(crate) mod preview {
    use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

    use tauri::{Listener, Manager, WebviewWindow};

    use super::{
        MARK_TRANSLUCENT, apply_appearance_everywhere, check_css, parse_header, read_user_theme,
        selected_theme_translucent,
    };
    use crate::settings::{AppState, Settings};

    const FILE: &str = "theme-preview.css";
    static ACTIVE: AtomicBool = AtomicBool::new(false);
    /// 0: the saved mode, 1: light, 2: dark.
    static MODE: AtomicU8 = AtomicU8::new(0);
    /// 0: the real backdrop, 1: wallpaper, 2: blur.
    static TRANSLUCENT: AtomicU8 = AtomicU8::new(0);
    /// Stands in for the desktop behind a forced translucent window.
    /// Only where messenger.css makes the page translucent, as the real
    /// desktop would only show there.
    const CHECKERBOARD: &str = "html[data-chatpane-translucent][data-chatpane-chats]:not([data-chatpane-login])::before { content: ''; position: fixed; inset: 0; z-index: -1; pointer-events: none; background: repeating-conic-gradient(#8a8f99 0 25%, #c9ccd1 0 50%) 0 0 / 32px 32px; }";

    /// The mode the preview shows, if it sets one.
    pub(super) fn dark() -> Option<bool> {
        match MODE.load(Ordering::Relaxed) {
            1 => Some(false),
            2 => Some(true),
            _ => None,
        }
    }

    /// The preview's CSS while it is on: `Some(None)` shows Messenger's own
    /// look when the file is missing or broken (the reason goes to the log).
    pub(super) fn theme_css(app: &tauri::AppHandle) -> Option<Option<String>> {
        if !ACTIVE.load(Ordering::Relaxed) {
            return None;
        }
        let path = app.path().app_config_dir().ok()?.join(FILE);
        let Some(css) = read_user_theme(&path) else {
            log::warn!("theme preview: no readable {}", path.display());
            return Some(None);
        };
        match parse_header(&css).and_then(|_| check_css(&css)) {
            Ok(()) => Some(Some(css)),
            Err(error) => {
                log::warn!("theme preview: {}", error.message(FILE));
                Some(None)
            }
        }
    }

    /// The previewed mode goes to the window, also one opened during the
    /// preview, and to the page's settings copy, from which it forces
    /// Facebook's light/dark class (force-theme.ts), in memory only. A forced
    /// backdrop replaces the real one after the appearance script. Runs again
    /// on every page load while either is previewed.
    pub(super) fn page_loaded(window: &WebviewWindow, s: &Settings) {
        if let Some(dark) = dark() {
            let (theme, mode) = if dark {
                (tauri::Theme::Dark, "dark")
            } else {
                (tauri::Theme::Light, "light")
            };
            // Always: WebKitGTK can render another mode than the window
            // reports (a Settings window switches GTK's).
            let _ = window.set_theme(Some(theme));
            // A moment later: a settings change pushes the saved settings to
            // the page right after the appearance, and the preview's mode
            // has to come after them.
            let _ = window.eval(format!(
                "clearTimeout(window.__CHATPANE_PREVIEW_TIMER__); \
                 window.__CHATPANE_PREVIEW_TIMER__ = setTimeout(function () {{ \
                   (window.__CHATPANE_SETTINGS__ = window.__CHATPANE_SETTINGS__ || {{}}).theme = '{mode}'; \
                   window.dispatchEvent(new Event('chatpane:settings')); \
                 }}, 50);"
            ));
        }
        let hint = match TRANSLUCENT.load(Ordering::Relaxed) {
            1 => "wallpaper",
            2 => "blur",
            _ => return,
        };
        let value = if selected_theme_translucent(window.app_handle(), s) {
            format!("{{ hint: '{hint}' }}")
        } else {
            "null".into()
        };
        let _ = window.eval(format!(
            "({MARK_TRANSLUCENT})({value}); \
             if (!document.getElementById('chatpane-translucent-preview')) {{ \
               var style = document.createElement('style'); \
               style.id = 'chatpane-translucent-preview'; \
               style.textContent = \"{CHECKERBOARD}\"; \
               document.documentElement.appendChild(style); \
             }}"
        ));
    }

    fn set_mode(app: &tauri::AppHandle, theme: tauri::Theme) {
        MODE.store(
            if theme == tauri::Theme::Dark { 2 } else { 1 },
            Ordering::Relaxed,
        );
        let settings = app.state::<AppState>().settings.lock().unwrap().clone();
        for (label, window) in app.webview_windows() {
            if crate::window::is_messenger_window_label(&label) {
                page_loaded(&window, &settings);
            }
        }
    }

    pub(crate) fn install(app: &tauri::AppHandle) {
        let handle = app.clone();
        app.listen_any("chatpane:mcp-theme-preview", move |event| {
            let command = serde_json::from_str::<String>(event.payload()).unwrap_or_default();
            log::info!("theme preview: {command}");
            match command.as_str() {
                "on" => {
                    ACTIVE.store(true, Ordering::Relaxed);
                    apply_appearance_everywhere(&handle);
                }
                "light" => set_mode(&handle, tauri::Theme::Light),
                "dark" => set_mode(&handle, tauri::Theme::Dark),
                "translucent-wallpaper" | "translucent-blur" => {
                    let hint = if command.ends_with("blur") { 2 } else { 1 };
                    TRANSLUCENT.store(hint, Ordering::Relaxed);
                    apply_appearance_everywhere(&handle);
                }
                "off" => {
                    ACTIVE.store(false, Ordering::Relaxed);
                    MODE.store(0, Ordering::Relaxed);
                    TRANSLUCENT.store(0, Ordering::Relaxed);
                    for (label, window) in handle.webview_windows() {
                        if crate::window::is_messenger_window_label(&label) {
                            let _ = window.eval(
                                "clearTimeout(window.__CHATPANE_PREVIEW_TIMER__); \
                                 document.getElementById('chatpane-translucent-preview')?.remove();",
                            );
                        }
                    }
                    let settings = handle.state::<AppState>().settings.lock().unwrap().clone();
                    crate::settings::apply_settings(&handle, &settings);
                    // `set_theme(None)` leaves WebKitGTK in the previewed mode;
                    // an explicit theme makes it follow the desktop again, as
                    // linux.rs does on a desktop change.
                    #[cfg(target_os = "linux")]
                    if crate::window::theme_for(&settings).is_none() {
                        let theme = if crate::window::is_dark(&settings) {
                            tauri::Theme::Dark
                        } else {
                            tauri::Theme::Light
                        };
                        for (label, window) in handle.webview_windows() {
                            if crate::window::is_messenger_window_label(&label) {
                                let _ = window.set_theme(Some(theme));
                            }
                        }
                    }
                }
                _ => {}
            }
        });
    }
}

/// Installed font families for the Message font list, sorted A to Z.
#[tauri::command]
pub(crate) async fn list_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        let mut families: Vec<String> = db
            .faces()
            .filter_map(|face| face.families.first().map(|(name, _)| name.clone()))
            // Hidden system families (".SF NS") aren't meant to be picked.
            .filter(|name| !name.starts_with('.') && !name.trim().is_empty())
            .collect();
        families.sort_by_key(|name| name.to_lowercase());
        families.dedup();
        families
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEADER: &str = "/* Chatpane theme\n   name: Fjord\n   author: ingrid\n   preview: #242933 #2e3440 #2e3440 #5e81ac #3b4252\n*/\n";

    #[test]
    fn headers_name_the_theme_and_its_card() {
        let header = parse_header(HEADER).unwrap();
        assert_eq!(header.name, "Fjord");
        assert_eq!(header.author.as_deref(), Some("ingrid"));
        assert_eq!(header.mode, None);
        assert_eq!(header.preview.unwrap()[3], "#5e81ac");
    }

    #[test]
    fn other_apps_headers_and_modes_are_accepted() {
        let header = parse_header("\u{feff}/* fMess theme\n name: Night\n mode: dark\n*/").unwrap();
        assert_eq!(header.name, "Night");
        assert_eq!(header.mode, Some(ThemeMode::Dark));
    }

    #[test]
    fn only_translucent_yes_opts_in() {
        let header = |line: &str| parse_header(&format!("/* Chatpane theme\n name: x\n{line}\n*/"));
        assert!(header(" translucent: yes").unwrap().translucent);
        assert!(header(" Translucent: YES").unwrap().translucent);
        // Values added later are ignored, never rejected.
        assert!(!header(" translucent: frosted").unwrap().translucent);
        assert!(!header(" translucent:").unwrap().translucent);
        assert!(!header("").unwrap().translucent);
    }

    #[test]
    fn only_title_bar_tall_opts_in() {
        let header = |line: &str| parse_header(&format!("/* Chatpane theme\n name: x\n{line}\n*/"));
        assert!(header(" title-bar: tall").unwrap().tall_title_bar);
        assert!(header(" Title-Bar: TALL").unwrap().tall_title_bar);
        assert!(!header(" title-bar: huge").unwrap().tall_title_bar);
        assert!(!header("").unwrap().tall_title_bar);
    }

    #[test]
    fn a_single_mode_theme_is_translucent_only_in_its_mode() {
        let header =
            parse_header("/* Chatpane theme\n name: x\n mode: dark\n translucent: yes\n*/")
                .unwrap();
        assert!(header.translucent_in(|| true));
        assert!(!header.translucent_in(|| false));
        let both = parse_header("/* Chatpane theme\n name: x\n translucent: yes\n*/").unwrap();
        assert!(both.translucent_in(|| unreachable!("both modes need no lookup")));
    }

    #[test]
    fn broken_headers_say_what_is_wrong() {
        let error = |css: &str| parse_header(css).unwrap_err().message("x.css");
        assert!(error("body { color: red }").contains("theme header"));
        assert!(error("/* Chatpane theme\n author: x */").contains("name:"));
        assert!(
            error("/* Chatpane theme\n name: x\n preview: #fff #000 */").contains("five colors")
        );
        assert!(error("/* Chatpane theme\n name: x\n mode: sepia */").contains("light or dark"));
    }

    #[test]
    fn built_in_themes_have_headers_and_pass_the_checks() {
        for (id, css) in BUILT_IN {
            let header = parse_header(css).unwrap_or_else(|e| panic!("{id}: {e:?}"));
            // Settings draws Messenger's card from Messenger's own colors.
            assert!(
                *id == MESSENGER_THEME || header.preview.is_some(),
                "{id} needs a preview for its card"
            );
            check_css(css).unwrap_or_else(|e| panic!("{id}: {e:?}"));
            // OLED Black stays solid: solid black is its purpose. Default,
            // LazyMess's editor look, is solid too.
            assert_eq!(
                header.translucent,
                *id != "oled-black" && *id != DEFAULT_THEME,
                "{id}"
            );
        }
    }

    #[test]
    fn messenger_changes_nothing_while_the_window_is_solid() {
        let css = BUILT_IN
            .iter()
            .find(|(id, _)| *id == MESSENGER_THEME)
            .unwrap()
            .1;
        // No palette tokens, so no mapping onto Messenger's colors…
        assert!(defined_tokens(css).is_empty());
        assert_eq!(page_theme_css(css), css);
        // …and every rule waits for the translucent window.
        let mut rules = String::new();
        for (i, part) in css.split("/*").enumerate() {
            rules.push_str(if i == 0 {
                part
            } else {
                part.split_once("*/").unwrap().1
            });
        }
        let selectors: Vec<&str> = rules
            .split('}')
            .filter_map(|rule| rule.split_once('{'))
            .flat_map(|(prelude, _)| prelude.split(','))
            .collect();
        assert!(selectors.len() > 2);
        for selector in selectors {
            assert!(
                selector
                    .trim()
                    .starts_with("html[data-chatpane-translucent"),
                "{selector:?}"
            );
        }
    }

    #[test]
    fn data_urls_are_allowed() {
        check_css(&format!(
            "{HEADER}@font-face {{ font-family: x; src: url(data:font/woff2;base64,AAAA); }}\n\
             a {{ background: url(\"data:image/png;base64,AAAA\") }}"
        ))
        .unwrap();
    }

    #[test]
    fn anything_that_loads_or_sends_is_rejected_with_its_line() {
        let cases = [
            ("@import url(theme2.css);", "@import"),
            (
                "a { background: url(https://example.com/x.png) }",
                "data: URLs",
            ),
            (
                "a { background: url(\"//example.com/x.png\") }",
                "data: URLs",
            ),
            (
                "a { background: \\75 rl(https://example.com/x.png) }",
                "data: URLs",
            ),
            ("a { background: image-set(\"x.png\" 1x) }", "image-set"),
            ("@media screen { a { b: url(http://x) } }", "data: URLs"),
            (
                "@font-face { src: src(\"https://x/font.woff\") }",
                "data: URLs",
            ),
        ];
        for (css, why) in cases {
            let error = check_css(&format!("{HEADER}\n{css}"))
                .unwrap_err()
                .message("x.css");
            assert!(error.contains(why), "{css}: {error}");
            assert!(error.contains(": line 7 "), "{css}: {error}");
        }
    }

    #[test]
    fn imported_files_get_safe_ids_that_never_shadow_built_ins() {
        assert_eq!(theme_id_for("My Theme (2)"), "my-theme-2");
        assert_eq!(theme_id_for("Graphite"), "graphite-imported");
        assert_eq!(theme_id_for("???"), "theme");
        assert!(is_user_theme_id("my-theme-2"));
        assert!(!is_user_theme_id("graphite"));
        assert!(!is_user_theme_id("../settings"));
    }

    #[test]
    fn importing_copies_valid_themes_and_explains_invalid_ones() {
        let dir = std::env::temp_dir().join(format!("chatpane-themes-{}", std::process::id()));
        let source = std::env::temp_dir().join(format!("Fjord {}.css", std::process::id()));
        std::fs::write(
            &source,
            format!("{HEADER}:root {{ --chatpane-out: #5e81ac; }}"),
        )
        .unwrap();
        let id = import_theme(&dir, &source).unwrap();
        assert!(dir.join(format!("{id}.css")).is_file());

        // Re-adding the same theme updates it; another theme with the same
        // file name gets its own id.
        assert_eq!(import_theme(&dir, &source).unwrap(), id);
        std::fs::write(&source, HEADER.replace("Fjord", "Fjell")).unwrap();
        assert_eq!(import_theme(&dir, &source).unwrap(), format!("{id}-2"));

        std::fs::write(&source, format!("{HEADER}@import url(x.css);")).unwrap();
        let error = import_theme(&dir, &source).unwrap_err();
        assert!(error.starts_with("Couldn't add Fjord"), "{error}");
        assert!(error.contains("@import"), "{error}");
        std::fs::remove_file(source).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_the_tokens_a_theme_sets_are_mapped() {
        let css = page_theme_css(&format!("{HEADER}:root {{ --chatpane-out : #5e81ac; }}"));
        assert!(
            css.contains("--chat-outgoing-message-bubble-background-color: var(--chatpane-out)")
        );
        assert!(css.contains(".__fb-dark-mode"));
        assert!(
            !css.contains("--accent:"),
            "unset tokens must not override Messenger"
        );
        assert!(!css.contains("data-mw-file-dropzone"));
        let graphite = page_theme_css(include_str!("../themes/graphite.css"));
        assert!(graphite.contains("background-color: var(--chatpane-chat)"));
    }

    #[test]
    fn the_palette_is_read_for_light_and_dark() {
        let graphite = BUILT_IN.iter().find(|(id, _)| *id == "graphite").unwrap().1;
        let graphite = palette(graphite).unwrap();
        assert_eq!(graphite.light.page.as_deref(), Some("#f6f6f7"));
        assert_eq!(graphite.dark.page.as_deref(), Some("#1d1e20"));
        assert_eq!(graphite.light.text_2.as_deref(), Some("#6c6f75"));
        assert_eq!(
            graphite.dark.hover.as_deref(),
            Some("rgba(255, 255, 255, 0.06)")
        );

        let css = "/* Chatpane theme\n   name: Mixed\n*/\n\
            html { --chatpane-page: #fff; --chatpane-brand: #123456; --chatpane-out: var(--chatpane-brand); }\n\
            html[data-chatpane-dark] { --chatpane-page: #111; }\n\
            html[data-chatpane-translucent] { --chatpane-page: #222; }\n\
            @media (prefers-color-scheme: light) { :root { --chatpane-in: rgb(250, 250, 250); --chatpane-text: white; } }\n\
            @media (min-width: 900px) { :root { --chatpane-text: #f00; } }\n\
            :root .x { --chatpane-text: #0f0; }\n\
            :root { --chatpane-chat: url(data:x); --chatpane-line: #fff !important; --chatpane-field: #eee; }\n\
            :root { --chatpane-field: #ddd; }\n";
        let mixed = palette(css).unwrap();
        assert_eq!(mixed.light.page.as_deref(), Some("#fff"));
        assert_eq!(mixed.dark.page.as_deref(), Some("#111"));
        // References resolve; a later rule wins.
        assert_eq!(mixed.dark.out.as_deref(), Some("#123456"));
        assert_eq!(mixed.light.field.as_deref(), Some("#ddd"));
        // Only the light mode's rule, and nothing from other media or elements.
        assert_eq!(mixed.light.incoming.as_deref(), Some("rgb(250, 250, 250)"));
        assert_eq!(mixed.dark.incoming, None);
        assert_eq!(mixed.light.text, None);
        // Values that aren't plain colors are left out.
        assert_eq!(mixed.light.chat, None);
        assert_eq!(mixed.light.line, None);

        // Source order decides between equally specific rules, as in the
        // cascade; a more specific one wins wherever it is.
        let ordered = palette(
            "@media (prefers-color-scheme: dark) { :root { --chatpane-page: #111; } }\n\
             :root { --chatpane-page: #eee; }\n\
             html[data-chatpane-dark] { --chatpane-text: #fff; }\n\
             :root { --chatpane-text: #000; }",
        )
        .unwrap();
        assert_eq!(ordered.dark.page.as_deref(), Some("#eee"));
        assert_eq!(ordered.dark.text.as_deref(), Some("#fff"));
        assert_eq!(ordered.light.text.as_deref(), Some("#000"));

        assert_eq!(
            palette("/* Chatpane theme\n name: Bare\n*/\nbody { color: red; }"),
            None
        );
    }

    #[test]
    fn single_mode_themes_only_apply_in_their_mode() {
        let css = page_theme_css(include_str!("../themes/oled-black.css"));
        assert!(css.starts_with("@media (prefers-color-scheme: dark)"));
    }

    #[test]
    fn accent_and_font_are_validated_before_reaching_the_page() {
        assert!(accent_css("").is_empty());
        assert!(accent_css("red; } body { x").is_empty());
        // Message text takes whichever of white or black contrasts more.
        let accent = accent_css("#0866FF");
        assert!(accent.contains("--chatpane-out: #0866ff"));
        assert!(accent.contains("--chatpane-out-text: #ffffff"));
        assert!(accent_css("#0f9d9a").contains("--chatpane-out-text: #000000"));

        assert!(font_css("", "").is_empty());
        assert!(font_css("Bad\nFont", "Bad\nFont").is_empty());
        assert!(font_css("", "A \"quoted\" font").contains(r#""A \"quoted\" font""#));
        // The app font reaches the whole window, over the theme's.
        let app = font_css("Fira Code", "");
        assert!(app.contains("--chatpane-app-font: \"Fira Code\""));
        assert!(app.contains("--t-mono: var(--chatpane-app-font)"));
        assert!(app.contains(
            "body *:not([data-chatpane-system-emoji-glyph], #chatpane-window-controls span)::before"
        ));
        assert!(!app.contains("[role=\"log\"]"));
        // The message font's rules are more specific than the app font's.
        let both = font_css("Fira Code", "Iosevka");
        let ids = |rule: &str| rule.matches("#chatpane-nest").count();
        let message_rule = both
            .lines()
            .find(|line| line.contains("Iosevka") || line.contains("[role=\"log\"]"))
            .unwrap();
        let app_rule = both.lines().find(|line| line.contains("body *")).unwrap();
        assert!(ids(message_rule) > ids(app_rule) + 1);
    }

    #[test]
    fn only_themes_that_name_a_mark_turn_the_marks_on() {
        assert!(uses_hooks(r#"[data-chatpane-ui="send"] { color: red }"#));
        assert!(uses_hooks("html[data-chatpane-media] .x { display: none }"));
        assert!(uses_hooks("[data-chatpane-list] { width: 300px }"));
        assert!(uses_hooks("[|data-chatpane-list] { width: 300px }"));
        assert!(uses_hooks("[*|data-chatpane-list] { width: 300px }"));
        assert!(uses_hooks("[data-chatpane-ui|=send] { color: red }"));
        assert!(uses_hooks(
            "[data-chatpane-time]::before { content: attr(data-chatpane-time) }"
        ));
        assert!(uses_hooks(
            "a::before { content: var(--chatpane-me-handle) }"
        ));
        // Reading a mark is enough, without selecting it.
        assert!(uses_hooks(
            r#"[data-scope="messages_table"]::before { content: attr(data-chatpane-time) }"#
        ));
        assert!(uses_hooks(
            "a::before { content: ATTR(data-chatpane-sender-name string, '') }"
        ));
        assert!(!uses_hooks(
            "a::before { content: attr(data-chatpane-chats) }"
        ));
        // Marks that are always there, or merely start the same, don't.
        assert!(!uses_hooks("html[data-chatpane-chats] body { color: red }"));
        assert!(!uses_hooks("[data-chatpane-list-column] { padding: 0 }"));
        assert!(!uses_hooks("[data-chatpane-media-viewer] { opacity: 1 }"));
        assert!(!uses_hooks(include_str!("../themes/terminal.css")));
    }

    #[test]
    fn hook_references_in_comments_and_strings_do_not_change_layout() {
        let css = format!(
            "{HEADER}/* This theme does not use [data-chatpane-ui]. */\n\
             :root {{ --chatpane-out: #5e81ac; }}\n\
             a::after {{ content: '[data-chatpane-list]'; }}"
        );
        assert!(!uses_hooks(&css));
        assert!(!page_theme_css(&css).contains("--messenger-card-spacing"));
        assert!(uses_hooks(&format!(
            "{css}\n@media (prefers-color-scheme: dark) {{\n\
             :is([data-chatpane-\\75 i=\"send\"]) {{ color: red; }} }}"
        )));
    }

    #[test]
    fn layout_themes_go_edge_to_edge_in_their_own_mode_only() {
        let dark = page_theme_css(
            "/* Chatpane theme\n name: x\n mode: dark\n*/\n[data-chatpane-ui=\"send\"] { color: red }",
        );
        assert!(dark.starts_with("@media (prefers-color-scheme: dark)"));
        assert!(dark.contains("--messenger-card-spacing: 0px"));
        let graphite = page_theme_css(include_str!("../themes/graphite.css"));
        assert!(!graphite.contains("--messenger-card-spacing"));
    }

    #[test]
    fn deeply_nested_css_is_refused_not_a_stack_overflow() {
        let error = check_css(&"(".repeat(1_000_000)).unwrap_err();
        assert!(matches!(error, ThemeError::TooDeep(_)), "{error:?}");
        assert!(
            check_css(&format!(
                "a {{ width: {}1px{} }}",
                "calc(".repeat(8),
                ")".repeat(8)
            ))
            .is_ok()
        );
    }

    #[test]
    fn the_script_keeps_style_order_stable_and_escapes_css() {
        let payload = AppearancePayload {
            theme: "a::after { content: \"</style>\u{2028}\" }".into(),
            accent: String::new(),
            font: String::new(),
            translucent: None,
            hooks: false,
        };
        let script = appearance_script(&payload);
        assert!(script.contains("insertBefore(style, custom)"));
        assert!(script.contains("\\u2028"));
        assert!(!script.contains("innerHTML"));
        // The page is only marked translucent behind a color-mix() check.
        assert!(script.contains("})(p.translucent);"));
        assert!(script.contains("CSS.supports('color', 'color-mix("));
    }
}
