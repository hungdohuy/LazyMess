//! The theme catalog: the `themes/` folder at the top of the repository.
//! LazyMess downloads catalog themes from it instead of shipping them, so a
//! theme fix ships when it merges to `main`.
//!
//! ```text
//! themes/<id>.css                  the theme
//! themes/previews/<id>-light.png   screenshots, about 640×400, one per mode
//! themes/previews/<id>-dark.png    the theme has
//! themes/index.json                what LazyMess reads
//! ```
//!
//! An author writes an entry's `description`, `credit`, `version` (raised with
//! every change to the CSS or its screenshots) and `hooks`. `bun run
//! build:themes` fills in the rest from the files with the app's own
//! `parse_header` and refuses a theme `check_css` would refuse, and `cargo
//! test` fails while the index is out of date.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::themes::{THEME_MAX_BYTES, ThemeMode, is_hex_color, is_user_theme_id};

/// The page hooks this LazyMess offers themes. A catalog entry names the
/// version it needs, and an older LazyMess lists it but can't use it. Raise
/// it when a release adds or changes a hook (#424, #425).
///
/// 2: list rows' `data-chatpane-row-kind`, messages' `data-chatpane-line`,
/// the open-chat tabs and the chat list's show/hide button.
pub(crate) const THEME_HOOKS_VERSION: u32 = 2;
/// The index format this LazyMess reads.
const INDEX_FORMAT: u32 = 1;
/// The most themes LazyMess reads from one index; the rest are left out.
pub(crate) const MAX_THEMES: usize = 500;
pub(crate) const PREVIEW_MAX_BYTES: u64 = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct CatalogIndex {
    pub(crate) version: u32,
    pub(crate) themes: Vec<CatalogEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct CatalogEntry {
    pub(crate) id: String,
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) author: Option<String>,
    #[serde(default)]
    pub(crate) credit: Option<String>,
    #[serde(default)]
    pub(crate) description: String,
    #[serde(default)]
    pub(crate) mode: Option<ThemeMode>,
    /// The header's `translucent: yes`, for the gallery's mark (#533).
    #[serde(default)]
    pub(crate) translucent: bool,
    pub(crate) version: u32,
    pub(crate) hooks: u32,
    pub(crate) css: String,
    pub(crate) sha256: String,
    pub(crate) bytes: u64,
    /// The header's five card colors, for a theme not downloaded yet.
    #[serde(default)]
    pub(crate) colors: Option<[String; 5]>,
    #[serde(default)]
    pub(crate) preview: Previews,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Previews {
    #[serde(default)]
    pub(crate) light: Option<String>,
    #[serde(default)]
    pub(crate) dark: Option<String>,
}

/// Where a theme's screenshot for `mode` lives, relative to the catalog.
pub(crate) fn preview_file(id: &str, mode: ThemeMode) -> String {
    let mode = match mode {
        ThemeMode::Light => "light",
        ThemeMode::Dark => "dark",
    };
    format!("previews/{id}-{mode}.png")
}

/// Catalog files must also be valid filenames on Windows.
fn is_catalog_id(id: &str) -> bool {
    is_user_theme_id(id)
        && !matches!(id, "con" | "prn" | "aux" | "nul")
        && !(id.len() == 4
            && (id.starts_with("com") || id.starts_with("lpt"))
            && matches!(id.as_bytes()[3], b'1'..=b'9'))
}

impl CatalogEntry {
    pub(crate) fn preview(&self, mode: ThemeMode) -> Option<&str> {
        match mode {
            ThemeMode::Light => self.preview.light.as_deref(),
            ThemeMode::Dark => self.preview.dark.as_deref(),
        }
    }

    /// Whether this LazyMess has the page hooks the theme needs.
    pub(crate) fn compatible(&self) -> bool {
        self.hooks <= THEME_HOOKS_VERSION
    }

    /// The rules that keep an entry from naming anything but its own files:
    /// file names are fixed by the id, so neither can leave the catalog
    /// folder or the themes folder.
    pub(crate) fn check(&self) -> Result<(), String> {
        if !is_catalog_id(&self.id) {
            return Err(format!(
                "{:?} is not a theme id: lowercase letters, digits and dashes, not a built-in theme's or a reserved Windows filename",
                self.id
            ));
        }
        if self.name.trim().is_empty() {
            return Err("no name".into());
        }
        if self.css != format!("{}.css", self.id) {
            return Err(format!("css must be {}.css", self.id));
        }
        if self.sha256.len() != 64
            || !self
                .sha256
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err("sha256 must be 64 lowercase hex digits".into());
        }
        if self.bytes == 0 || self.bytes > THEME_MAX_BYTES {
            return Err("bytes must be between 1 and 2 MB".into());
        }
        if self.version == 0 {
            return Err("versions start at 1".into());
        }
        // Settings draws a card from these before the theme is downloaded.
        if let Some(colors) = &self.colors
            && !colors.iter().all(|color| is_hex_color(color))
        {
            return Err("colors must be #rrggbb".into());
        }
        for mode in [ThemeMode::Light, ThemeMode::Dark] {
            if let Some(file) = self.preview(mode)
                && file != preview_file(&self.id, mode)
            {
                return Err(format!(
                    "the preview must be {}",
                    preview_file(&self.id, mode)
                ));
            }
        }
        Ok(())
    }
}

/// Read an index. An entry this LazyMess can't read, or one that breaks the
/// rules, is left out rather than hiding the whole catalog.
pub(crate) fn parse_index(json: &[u8]) -> Result<CatalogIndex, String> {
    #[derive(Deserialize)]
    struct Raw {
        version: u32,
        themes: Vec<serde_json::Value>,
    }
    let raw: Raw = serde_json::from_slice(json).map_err(|error| error.to_string())?;
    if raw.version != INDEX_FORMAT {
        return Err(format!(
            "index format {} is not {INDEX_FORMAT}",
            raw.version
        ));
    }
    let mut themes: Vec<CatalogEntry> = Vec::new();
    for value in raw.themes {
        if themes.len() == MAX_THEMES {
            log::warn!("theme catalog: only the first {MAX_THEMES} themes are read");
            break;
        }
        let entry = serde_json::from_value::<CatalogEntry>(value)
            .map_err(|error| error.to_string())
            .and_then(|entry| entry.check().map(|()| entry));
        match entry {
            Ok(entry) if themes.iter().any(|theme| theme.id == entry.id) => {
                log::warn!("theme catalog: {} is listed twice", entry.id);
            }
            Ok(entry) => themes.push(entry),
            Err(why) => log::warn!("theme catalog: skipped an entry: {why}"),
        }
    }
    Ok(CatalogIndex {
        version: raw.version,
        themes,
    })
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

pub(crate) fn is_png(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG\r\n\x1a\n") && tauri::image::Image::from_bytes(bytes).is_ok()
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use super::*;
    use crate::themes::{check_css, parse_header};

    const PNG: &[u8] = include_bytes!("../icons/32x32.png");

    /// Rebuild the index from the files in `dir`: an entry's derived fields
    /// from its theme's header and bytes, the author's fields from
    /// `committed`. Also returns what has to be fixed by hand.
    fn build_index(dir: &Path, committed: &CatalogIndex) -> (CatalogIndex, Vec<String>) {
        let mut problems = Vec::new();
        let mut files: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name().into_string().ok()?;
                name.strip_suffix(".css").map(str::to_string)
            })
            .collect();
        files.sort();
        // Committed order first, then new themes by id.
        let mut ids: Vec<&String> = committed
            .themes
            .iter()
            .map(|entry| &entry.id)
            .filter(|id| files.contains(id))
            .collect();
        ids.extend(
            files
                .iter()
                .filter(|id| !ids.contains(id))
                .collect::<Vec<_>>(),
        );

        let mut themes = Vec::new();
        for id in ids {
            let old = committed.themes.iter().find(|entry| &entry.id == id);
            match entry_for(dir, id, old) {
                Ok(entry) => {
                    problems.extend(entry_problems(dir, &entry));
                    themes.push(entry);
                }
                Err(why) => {
                    problems.push(format!("{id}.css: {why}"));
                    // Keep the author's fields until the file is fixed.
                    themes.extend(old.cloned());
                }
            }
        }
        if let Ok(previews) = std::fs::read_dir(dir.join("previews")) {
            for file in previews.flatten() {
                let name = format!("previews/{}", file.file_name().to_string_lossy());
                let used = themes.iter().any(|entry| {
                    entry.preview.light.as_ref() == Some(&name)
                        || entry.preview.dark.as_ref() == Some(&name)
                });
                if !used {
                    problems.push(format!("{name} belongs to no theme"));
                }
            }
        }
        let index = CatalogIndex {
            version: INDEX_FORMAT,
            themes,
        };
        (index, problems)
    }

    fn entry_for(dir: &Path, id: &str, old: Option<&CatalogEntry>) -> Result<CatalogEntry, String> {
        let file = format!("{id}.css");
        if !is_catalog_id(id) {
            return Err(
                "an id is lowercase letters, digits and dashes, and not a built-in theme's or a reserved Windows filename".into(),
            );
        }
        let bytes = std::fs::read(dir.join(&file)).map_err(|error| error.to_string())?;
        let css = std::str::from_utf8(&bytes).map_err(|_| "not UTF-8 text".to_string())?;
        let header = parse_header(css).map_err(|error| error.message(&file))?;
        check_css(css).map_err(|error| error.message(&file))?;
        let preview = |mode| {
            let path = preview_file(id, mode);
            dir.join(&path).is_file().then_some(path)
        };
        Ok(CatalogEntry {
            id: id.into(),
            name: header.name,
            author: header.author,
            credit: old.and_then(|old| old.credit.clone()),
            description: old.map(|old| old.description.clone()).unwrap_or_default(),
            mode: header.mode,
            translucent: header.translucent,
            version: old.map_or(1, |old| old.version),
            hooks: old.map_or(THEME_HOOKS_VERSION, |old| old.hooks),
            css: file,
            sha256: sha256_hex(&bytes),
            bytes: bytes.len() as u64,
            colors: header.preview,
            preview: Previews {
                light: preview(ThemeMode::Light),
                dark: preview(ThemeMode::Dark),
            },
        })
    }

    /// The catalog's own rules, beyond what the app checks when it reads one.
    fn entry_problems(dir: &Path, entry: &CatalogEntry) -> Vec<String> {
        let id = &entry.id;
        let mut problems = Vec::new();
        if let Err(why) = entry.check() {
            problems.push(format!("{id}: {why}"));
        }
        if entry.description.trim().is_empty() {
            problems.push(format!("{id}: write its description in themes/index.json"));
        }
        if !entry.compatible() {
            problems.push(format!(
                "{id}: needs hooks {}, but this LazyMess has {THEME_HOOKS_VERSION}",
                entry.hooks
            ));
        }
        for mode in [ThemeMode::Light, ThemeMode::Dark] {
            let has_mode = entry.mode.is_none_or(|only| only == mode);
            let Some(file) = entry.preview(mode) else {
                if has_mode {
                    problems.push(format!("{id}: add {}", preview_file(id, mode)));
                }
                continue;
            };
            if !has_mode {
                problems.push(format!("{file}: {id} has no such mode"));
            }
            match std::fs::read(dir.join(file)) {
                Ok(png) if png.len() as u64 > PREVIEW_MAX_BYTES => {
                    problems.push(format!("{file}: larger than 1 MB"));
                }
                Ok(png) if !is_png(&png) => problems.push(format!("{file}: not a PNG")),
                Ok(_) => {}
                Err(error) => problems.push(format!("{file}: {error}")),
            }
        }
        problems
    }

    fn to_json(index: &CatalogIndex) -> String {
        serde_json::to_string_pretty(index).unwrap() + "\n"
    }

    /// The catalog checker. `bun run build:themes` runs it with
    /// CHATPANE_UPDATE_THEME_INDEX set to rewrite the index.
    #[test]
    fn the_catalog_index_matches_its_files() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../themes");
        let path = dir.join("index.json");
        // Git may check the file out with CRLF line endings on Windows.
        let text = std::fs::read_to_string(&path)
            .unwrap()
            .replace("\r\n", "\n");
        let committed: CatalogIndex = serde_json::from_str(&text)
            .unwrap_or_else(|error| panic!("themes/index.json: {error}"));
        let (index, problems) = build_index(&dir, &committed);
        let rebuilt = to_json(&index);
        let updating = std::env::var_os("CHATPANE_UPDATE_THEME_INDEX").is_some();
        if updating {
            std::fs::write(&path, &rebuilt).unwrap();
        }
        // cargo test hides a passing test's output, so what is left to do
        // fails the run, after the index was written.
        assert!(
            problems.is_empty(),
            "{}the theme catalog needs:\n{}",
            if updating {
                "themes/index.json is written; "
            } else {
                ""
            },
            problems.join("\n")
        );
        if !updating {
            assert_eq!(
                text, rebuilt,
                "themes/index.json is out of date; run bun run build:themes"
            );
        }
        // What the checker accepts, the app reads in full.
        assert_eq!(parse_index(rebuilt.as_bytes()).unwrap(), index);
    }

    const THEME: &str = "/* Chatpane theme\n   name: Fjord\n   author: ingrid\n   mode: dark\n   translucent: yes\n   preview: #242933 #2e3440 #2e3440 #5e81ac #3b4252\n*/\n:root { --chatpane-out: #5e81ac; }\n";

    fn temp_catalog(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("chatpane-catalog-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("previews")).unwrap();
        dir
    }

    fn empty() -> CatalogIndex {
        CatalogIndex {
            version: INDEX_FORMAT,
            themes: Vec::new(),
        }
    }

    #[test]
    fn new_themes_get_an_entry_from_their_header_and_bytes() {
        let dir = temp_catalog("new");
        std::fs::write(dir.join("fjord.css"), THEME).unwrap();
        std::fs::write(dir.join("previews/fjord-dark.png"), PNG).unwrap();
        let (index, problems) = build_index(&dir, &empty());
        let entry = &index.themes[0];
        assert_eq!(entry.name, "Fjord");
        assert_eq!(entry.author.as_deref(), Some("ingrid"));
        assert_eq!(entry.mode, Some(ThemeMode::Dark));
        assert!(entry.translucent);
        assert_eq!((entry.version, entry.hooks), (1, THEME_HOOKS_VERSION));
        assert_eq!(entry.sha256, sha256_hex(THEME.as_bytes()));
        assert_eq!(entry.bytes, THEME.len() as u64);
        assert_eq!(entry.colors.as_ref().unwrap()[3], "#5e81ac");
        assert_eq!(
            entry.preview.dark.as_deref(),
            Some("previews/fjord-dark.png")
        );
        assert_eq!(entry.preview.light, None);
        // Only the description is left to write.
        assert_eq!(
            problems,
            ["fjord: write its description in themes/index.json"]
        );

        // The author's fields survive a rebuild.
        let mut committed = index.clone();
        committed.themes[0].description = "Nordic blues".into();
        committed.themes[0].version = 3;
        let (rebuilt, problems) = build_index(&dir, &committed);
        assert_eq!(rebuilt, committed);
        assert!(problems.is_empty(), "{problems:?}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_checker_refuses_what_the_app_would() {
        let dir = temp_catalog("refuse");
        std::fs::write(
            dir.join("leaky.css"),
            format!("{THEME}a {{ background: url(https://example.com/x.png) }}"),
        )
        .unwrap();
        std::fs::write(dir.join("graphite.css"), THEME).unwrap();
        std::fs::write(dir.join("fjord.css"), THEME).unwrap();
        // A dark-only theme with a light screenshot, and a stray file.
        // A PNG header alone is not a PNG.
        std::fs::write(dir.join("previews/fjord-light.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        std::fs::write(dir.join("previews/gone-dark.png"), PNG).unwrap();
        let mut committed = empty();
        let (mut index, _) = build_index(&dir, &committed);
        index.themes.iter_mut().for_each(|entry| {
            entry.description = "x".into();
            entry.hooks = THEME_HOOKS_VERSION + 1;
        });
        committed = index;
        let (_, problems) = build_index(&dir, &committed);
        let has = |needle: &str| problems.iter().any(|problem| problem.contains(needle));
        assert!(
            has("leaky.css: Couldn't add leaky.css: line 9"),
            "{problems:?}"
        );
        assert!(has("graphite.css: an id is"), "{problems:?}");
        assert!(
            has("previews/fjord-light.png: fjord has no such mode"),
            "{problems:?}"
        );
        assert!(has("fjord: add previews/fjord-dark.png"), "{problems:?}");
        assert!(
            has("previews/gone-dark.png belongs to no theme"),
            "{problems:?}"
        );
        assert!(has("fjord: needs hooks"), "{problems:?}");
        assert!(has("previews/fjord-light.png: not a PNG"), "{problems:?}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn catalog_ids_are_portable_to_windows() {
        let dir = temp_catalog("windows-ids");
        for id in ["con", "prn", "aux", "nul", "com1", "com9", "lpt1", "lpt9"] {
            assert!(
                entry_for(&dir, id, None)
                    .is_err_and(|why| why.contains("reserved Windows filename"))
            );
            assert!(
                CatalogEntry {
                    id: id.into(),
                    css: format!("{id}.css"),
                    ..entry()
                }
                .check()
                .is_err()
            );
        }
        for id in ["aux-dark", "com10", "lpt0"] {
            assert!(
                CatalogEntry {
                    id: id.into(),
                    css: format!("{id}.css"),
                    ..entry()
                }
                .check()
                .is_ok()
            );
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn entry() -> CatalogEntry {
        CatalogEntry {
            id: "fjord".into(),
            name: "Fjord".into(),
            author: None,
            credit: None,
            description: "Nordic blues".into(),
            mode: None,
            translucent: false,
            version: 1,
            hooks: 1,
            css: "fjord.css".into(),
            sha256: sha256_hex(b"x"),
            bytes: 1,
            colors: None,
            preview: Previews::default(),
        }
    }

    #[test]
    fn entries_cannot_name_files_outside_their_own() {
        assert!(entry().check().is_ok());
        let broken = [
            CatalogEntry {
                id: "../settings".into(),
                css: "../settings.css".into(),
                ..entry()
            },
            CatalogEntry {
                id: "warm".into(),
                css: "warm.css".into(),
                ..entry()
            },
            CatalogEntry {
                css: "other.css".into(),
                ..entry()
            },
            CatalogEntry {
                preview: Previews {
                    light: Some("../../x.png".into()),
                    dark: None,
                },
                ..entry()
            },
            CatalogEntry {
                sha256: "ABC".into(),
                ..entry()
            },
            CatalogEntry {
                bytes: THEME_MAX_BYTES + 1,
                ..entry()
            },
            CatalogEntry {
                colors: Some([
                    "#000000".into(),
                    "url(https://example.com/x)".into(),
                    "#000000".into(),
                    "#000000".into(),
                    "#000000".into(),
                ]),
                ..entry()
            },
        ];
        for entry in broken {
            assert!(entry.check().is_err(), "{entry:?}");
        }
    }

    #[test]
    fn unreadable_entries_are_left_out_not_the_whole_index() {
        let good = serde_json::to_value(entry()).unwrap();
        let json = serde_json::json!({
            "version": 1,
            "themes": [good, {"id": "half"}, CatalogEntry { css: "x.css".into(), ..entry() }, good],
        });
        let index = parse_index(json.to_string().as_bytes()).unwrap();
        assert_eq!(index.themes, [entry()]);
        assert!(parse_index(br#"{"version": 2, "themes": []}"#).is_err());
        assert!(parse_index(b"<html>").is_err());
    }
}
