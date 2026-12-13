//! Themes and theme collections added from a link (#536).
//!
//! Settings → Appearance → Add theme… takes a link and works out what it
//! points to:
//!
//! - **A theme file** (`.css`; a GitHub `blob` link means its raw file). It
//!   is checked and kept like a file added with the file picker, and
//!   `<config>/themes/links.json` remembers where it came from.
//! - **A theme collection**: a folder with an `index.json` in the catalog
//!   format (theme_catalog.rs). For a GitHub repository LazyMess looks for
//!   `themes/index.json`, then `index.json`, on its default branch. It becomes
//!   a catalog of the store (theme_store.rs), kept in
//!   `<config>/themes/sources.json`: its themes show in the Browse sheet,
//!   download and update like LazyMess's own, and go when it is removed.
//!
//! Everything is fetched the way the store fetches its catalog: HTTPS only,
//! no redirect off the link's host, capped while it streams, and a theme is
//! used only once it passes `check_css`. Settings shows what a link holds
//! before anything is added.

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::Manager;
use url::Url;

use crate::i18n::{t, tf};
use crate::settings::{AppState, Settings};
use crate::theme_catalog::CatalogIndex;
use crate::theme_store::{
    Catalog, Dirs, Fetcher, STORE_LOCK, StoreError, cache_index, catalogs, entry_info,
    forget_catalog, is_catalog_id, write_atomic,
};
use crate::themes::{
    THEME_MAX_BYTES, ThemeError, ThemeInfo, ThemeSource, check_css, import_css, info_for,
    parse_header,
};

/// How many collections can be added.
pub(crate) const MAX_SOURCES: usize = 20;
const SOURCES_FILE: &str = "sources.json";
const LINKS_FILE: &str = "links.json";
/// How many of a collection's themes Settings previews before it is added.
const PREVIEWS: usize = 4;

/// A collection added from a link.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Source {
    /// Names it in theme ids and folders, like a catalog's id.
    pub(crate) id: String,
    /// Shown on its themes: `owner/repo`, or the site and folder.
    pub(crate) name: String,
    /// The folder its themes are fetched from, and its index.
    pub(crate) base: String,
    pub(crate) index: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Sources {
    #[serde(default)]
    sources: Vec<Source>,
}

/// The collections added from a link, in the order they were added.
pub(crate) fn sources(themes: &Path) -> Vec<Source> {
    std::fs::read(themes.join(SOURCES_FILE))
        .ok()
        .and_then(|json| {
            serde_json::from_slice::<Sources>(&json)
                .inspect_err(|error| log::warn!("{SOURCES_FILE} is unreadable: {error}"))
                .ok()
        })
        .map(|sources| sources.sources)
        .unwrap_or_default()
}

fn save_sources(themes: &Path, sources: Vec<Source>) -> std::io::Result<()> {
    let json = serde_json::to_vec_pretty(&Sources { sources }).expect("sources serialise");
    write_atomic(&themes.join(SOURCES_FILE), &json)
}

/// Where each theme added from a link came from, by theme id.
pub(crate) fn link_names(themes: &Path) -> BTreeMap<String, String> {
    std::fs::read(themes.join(LINKS_FILE))
        .ok()
        .and_then(|json| serde_json::from_slice(&json).ok())
        .unwrap_or_default()
}

fn set_link_name(themes: &Path, id: &str, name: Option<&str>) -> std::io::Result<()> {
    let mut names = link_names(themes);
    let changed = match name {
        Some(name) => names.insert(id.into(), name.into()).as_deref() != Some(name),
        None => names.remove(id).is_some(),
    };
    if !changed {
        return Ok(());
    }
    let json = serde_json::to_vec_pretty(&names).expect("link names serialise");
    write_atomic(&themes.join(LINKS_FILE), &json)
}

/// The theme `id` no longer comes from a link: removed, or replaced by a file.
pub(crate) fn forget_link(themes: &Path, id: &str) {
    if let Err(error) = set_link_name(themes, id, None) {
        log::warn!("could not update {LINKS_FILE}: {error}");
    }
}

/// What a pasted link points to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Link {
    /// A theme file.
    File { url: Url, name: String },
    /// A collection: the index files to look for, in order.
    Collection { indexes: Vec<Url>, name: String },
}

impl Link {
    fn name(&self) -> &str {
        match self {
            Self::File { name, .. } | Self::Collection { name, .. } => name,
        }
    }
}

/// Why a link can't be read as a theme or collection.
#[derive(Debug)]
pub(crate) enum LinkError {
    /// Not an `https:` link.
    NotHttps,
    /// Not a link LazyMess can use at all.
    Unusable,
    /// No index where LazyMess looked.
    NotFound(Vec<Url>),
    /// The collection is already added.
    Duplicate(String),
    TooMany,
    /// The collection lists no themes.
    Empty(String),
    /// A theme file that can't be used, and why.
    Theme(String),
    Store(StoreError),
}

impl LinkError {
    /// What Settings shows. `name` says where the link points.
    pub(crate) fn message(&self, name: &str) -> String {
        match self {
            Self::NotHttps => t("theme.link.error.https").into(),
            Self::Unusable => t("theme.link.error.unusable").into(),
            Self::NotFound(places) => tf(
                "theme.link.error.not_found",
                &[
                    ("name", &name),
                    (
                        "places",
                        &places
                            .iter()
                            .map(Url::as_str)
                            .collect::<Vec<_>>()
                            .join(", "),
                    ),
                ],
            ),
            Self::Duplicate(name) => tf("theme.link.error.duplicate", &[("name", name)]),
            Self::TooMany => tf("theme.link.error.too_many", &[("count", &MAX_SOURCES)]),
            Self::Empty(name) => tf("theme.link.error.empty", &[("name", name)]),
            Self::Theme(message) => message.clone(),
            Self::Store(StoreError::Offline) => tf("theme.link.error.offline", &[("name", &name)]),
            Self::Store(error) => error.message(Some(name)),
        }
    }
}

impl From<StoreError> for LinkError {
    fn from(error: StoreError) -> Self {
        Self::Store(error)
    }
}

const GITHUB_RAW: &str = "https://raw.githubusercontent.com";

/// `segments` on `origin` (`https://host[:port]`). They come percent-encoded
/// from the pasted link and stay as they are.
fn url_at(origin: &str, segments: &[&str]) -> Option<Url> {
    Url::parse(&format!("{origin}/{}", segments.join("/"))).ok()
}

/// The raw file URL of `path` in a GitHub repository, at `reference`.
fn github_raw(owner: &str, repo: &str, reference: &str, path: &[&str]) -> Option<Url> {
    let mut segments = vec![owner, repo, reference];
    segments.extend(path);
    url_at(GITHUB_RAW, &segments)
}

/// A file named in `segments`: a theme (`.css`), an index (`.json`), or a
/// folder that should hold `index.json`. `raw` builds the file's URL.
fn by_extension(
    segments: &[&str],
    name: String,
    raw: impl Fn(&[&str]) -> Option<Url>,
) -> Option<Link> {
    let last = segments
        .last()
        .copied()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if last.ends_with(".css") {
        return Some(Link::File {
            url: raw(segments)?,
            name,
        });
    }
    let index = if last.ends_with(".json") {
        raw(segments)?
    } else {
        let mut folder = segments.to_vec();
        folder.push("index.json");
        raw(&folder)?
    };
    Some(Link::Collection {
        indexes: vec![index],
        name,
    })
}

/// Work out what a pasted link points to, without fetching anything.
pub(crate) fn classify(link: &str) -> Result<Link, LinkError> {
    let link = link.trim();
    let with_scheme = if link.contains("://") {
        link.to_string()
    } else {
        format!("https://{link}")
    };
    let mut url = Url::parse(&with_scheme).map_err(|_| LinkError::Unusable)?;
    if url.scheme() != "https" {
        return Err(LinkError::NotHttps);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(LinkError::Unusable);
    }
    url.set_query(None);
    url.set_fragment(None);
    let host = url
        .host_str()
        .ok_or(LinkError::Unusable)?
        .to_ascii_lowercase();
    let segments: Vec<&str> = url
        .path_segments()
        .map(|segments| segments.filter(|s| !s.is_empty()).collect())
        .unwrap_or_default();
    let found = match (host.as_str(), segments.as_slice()) {
        ("github.com" | "www.github.com", [owner, repo, rest @ ..]) => {
            let repo = repo.strip_suffix(".git").unwrap_or(repo);
            let name = format!("{owner}/{repo}");
            match rest {
                [] => Some(Link::Collection {
                    indexes: [&["themes", "index.json"][..], &["index.json"]]
                        .iter()
                        .filter_map(|path| github_raw(owner, repo, "HEAD", path))
                        .collect(),
                    name,
                }),
                ["tree" | "blob" | "raw", reference, path @ ..] => {
                    by_extension(path, name, |path| github_raw(owner, repo, reference, path))
                }
                _ => None,
            }
        }
        ("raw.githubusercontent.com", [owner, repo, reference, path @ ..]) => {
            by_extension(path, format!("{owner}/{repo}"), |path| {
                github_raw(owner, repo, reference, path)
            })
        }
        ("github.com" | "www.github.com" | "raw.githubusercontent.com", _) => None,
        (_, path) => {
            let is_file = |segment: &&str| {
                let segment = segment.to_ascii_lowercase();
                segment.ends_with(".css") || segment.ends_with(".json")
            };
            let name = std::iter::once(host.as_str())
                .chain(path.iter().copied().filter(|segment| !is_file(segment)))
                .collect::<Vec<_>>()
                .join("/");
            let origin = url.origin().ascii_serialization();
            by_extension(path, name, |path| url_at(&origin, path))
        }
    };
    found.ok_or(LinkError::Unusable)
}

/// The catalog to fetch a linked file from: its folder, on its host only.
fn link_catalog(url: &Url, name: &str) -> Result<Catalog, LinkError> {
    Catalog::for_link(name, url).map_err(|error| {
        log::warn!("theme link {url}: {error}");
        LinkError::Unusable
    })
}

/// A theme file, fetched, capped and checked: its file name and CSS.
async fn fetch_theme(url: &Url, name: &str) -> Result<(String, String), LinkError> {
    let file = url
        .path_segments()
        .and_then(|mut segments| segments.next_back())
        .unwrap_or_default()
        .to_string();
    let theme_error = |why: ThemeError| LinkError::Theme(why.message(&file));
    let body = Fetcher::new(&link_catalog(url, name)?)?
        .get(url.clone(), THEME_MAX_BYTES)
        .await
        .map_err(|error| match error {
            StoreError::TooLarge => theme_error(ThemeError::TooLarge),
            // Not there: say where LazyMess looked.
            StoreError::Unreadable(why) => {
                log::info!("no theme at {url}: {why}");
                LinkError::NotFound(vec![url.clone()])
            }
            error => error.into(),
        })?;
    let css = String::from_utf8(body).map_err(|_| theme_error(ThemeError::NotText))?;
    let css = crate::custom_css::convert_legacy_css(&css).unwrap_or(css);
    parse_header(&css).map_err(theme_error)?;
    check_css(&css).map_err(theme_error)?;
    Ok((file, css))
}

/// The first index found where the link says to look.
async fn find_index(indexes: &[Url], name: &str) -> Result<(Url, CatalogIndex), LinkError> {
    for url in indexes {
        match Fetcher::new(&link_catalog(url, name)?)?.index().await {
            Ok(index) => return Ok((url.clone(), index)),
            // Not here; try the next place.
            Err(StoreError::Unreadable(why)) => log::info!("no theme index at {url}: {why}"),
            Err(error) => return Err(error.into()),
        }
    }
    Err(LinkError::NotFound(indexes.to_vec()))
}

/// What a link holds, as Settings shows it before it is added.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum FoundLink {
    Theme {
        source: String,
        theme: Box<ThemeInfo>,
    },
    Collection {
        source: String,
        count: u32,
        /// The first few, for previews.
        themes: Vec<ThemeInfo>,
    },
}

/// What adding a link added.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum AddedLink {
    /// A theme, by its id and name.
    Theme { id: String, name: String },
    /// A collection, by its source id and name.
    Collection { id: String, name: String },
}

fn duplicate(themes: &Path, index: &Url, name: &str) -> Result<(), LinkError> {
    if sources(themes)
        .iter()
        .any(|source| source.index == index.as_str())
    {
        return Err(LinkError::Duplicate(name.into()));
    }
    Ok(())
}

async fn inspect(dirs: &Dirs, link: &Link) -> Result<FoundLink, LinkError> {
    match link {
        Link::File { url, name } => {
            let (_, css) = fetch_theme(url, name).await?;
            let source = ThemeSource::Imported {
                from: Some(name.clone()),
            };
            let theme = info_for("link", &css, source).ok_or(LinkError::Unusable)?;
            Ok(FoundLink::Theme {
                source: name.clone(),
                theme: Box::new(theme),
            })
        }
        Link::Collection { indexes, name } => {
            let (url, index) = find_index(indexes, name).await?;
            duplicate(&dirs.themes, &url, name)?;
            if index.themes.is_empty() {
                return Err(LinkError::Empty(name.clone()));
            }
            let catalog = link_catalog(&url, name)?;
            Ok(FoundLink::Collection {
                source: name.clone(),
                count: index.themes.len() as u32,
                themes: index
                    .themes
                    .iter()
                    .take(PREVIEWS)
                    .map(|entry| entry_info(&catalog, entry))
                    .collect(),
            })
        }
    }
}

/// An id for a new collection: from its name, unlike LazyMess's own and the
/// other collections'.
fn source_id(name: &str, taken: &[Source]) -> String {
    let mut base = String::new();
    for c in name.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            base.push(c);
        } else if !base.is_empty() && !base.ends_with('-') {
            base.push('-');
        }
    }
    let mut base: String = base.trim_end_matches('-').chars().take(32).collect();
    if base.is_empty() || base == "chatpane" || base == "link" {
        base.insert_str(0, "themes-");
        base = base.trim_end_matches('-').to_string();
    }
    let mut id = base.clone();
    for n in 2.. {
        if !taken.iter().any(|source| source.id == id) {
            break;
        }
        id = format!("{base}-{n}");
    }
    debug_assert!(is_catalog_id(&id));
    id
}

async fn add(dirs: &Dirs, link: &Link) -> Result<AddedLink, LinkError> {
    match link {
        Link::File { url, name } => {
            let (file, css) = fetch_theme(url, name).await?;
            let stem = file.strip_suffix(".css").unwrap_or(&file).to_string();
            let theme = parse_header(&css).map_err(StoreError::Theme)?.name;
            let _store = STORE_LOCK.lock().await;
            let id = import_css(&dirs.themes, &file, &stem, css).map_err(LinkError::Theme)?;
            if let Err(error) = set_link_name(&dirs.themes, &id, Some(name)) {
                log::warn!("could not update {LINKS_FILE}: {error}");
            }
            Ok(AddedLink::Theme { id, name: theme })
        }
        Link::Collection { indexes, name } => {
            let (url, index) = find_index(indexes, name).await?;
            if index.themes.is_empty() {
                return Err(LinkError::Empty(name.clone()));
            }
            let _store = STORE_LOCK.lock().await;
            duplicate(&dirs.themes, &url, name)?;
            let mut list = sources(&dirs.themes);
            if list.len() >= MAX_SOURCES {
                return Err(LinkError::TooMany);
            }
            let folder = url.join("./").map_err(|_| LinkError::Unusable)?;
            let source = Source {
                id: source_id(name, &list),
                name: name.clone(),
                base: folder.into(),
                index: url.into(),
            };
            if Catalog::added(&source).is_none() {
                return Err(LinkError::Unusable);
            }
            // Nothing left over from a collection that had this id before.
            forget_catalog(dirs, &source.id).map_err(StoreError::Io)?;
            let added = AddedLink::Collection {
                id: source.id.clone(),
                name: source.name.clone(),
            };
            let id = source.id.clone();
            list.push(source);
            save_sources(&dirs.themes, list).map_err(StoreError::Io)?;
            cache_index(dirs, &id, index);
            Ok(added)
        }
    }
}

/// Whether the theme `id` is from the collection `source`.
fn is_from(id: &str, source: &str) -> bool {
    id.strip_prefix(source)
        .is_some_and(|theme| theme.starts_with(':'))
}

/// Remove a collection and its downloaded themes. False when there is none
/// with that id.
async fn remove_source(dirs: &Dirs, id: &str) -> std::io::Result<bool> {
    let _store = STORE_LOCK.lock().await;
    let mut list = sources(&dirs.themes);
    let before = list.len();
    list.retain(|source| source.id != id);
    if list.len() == before {
        return Ok(false);
    }
    // Its themes go first: if that fails, the collection stays listed, so
    // removing it can be tried again.
    forget_catalog(dirs, id)?;
    save_sources(&dirs.themes, list)?;
    Ok(true)
}

/// Settings → Add theme…: what a link holds, before anything is added.
#[tauri::command]
pub(crate) async fn inspect_theme_link(
    app: tauri::AppHandle,
    link: String,
) -> Result<FoundLink, String> {
    let dirs = Dirs::of(&app)?;
    let parsed = classify(&link).map_err(|error| error.message(&link))?;
    inspect(&dirs, &parsed)
        .await
        .inspect_err(|error| log::warn!("theme link {link}: {error:?}"))
        .map_err(|error| error.message(parsed.name()))
}

/// Add what a link holds: a theme, or a collection as a new source.
#[tauri::command]
pub(crate) async fn add_theme_link(
    app: tauri::AppHandle,
    link: String,
) -> Result<AddedLink, String> {
    let dirs = Dirs::of(&app)?;
    let parsed = classify(&link).map_err(|error| error.message(&link))?;
    let added = add(&dirs, &parsed)
        .await
        .inspect_err(|error| log::warn!("theme link {link}: {error:?}"))
        .map_err(|error| error.message(parsed.name()))?;
    // A theme added again replaces its file, which may be the one in use.
    crate::themes::apply_appearance_everywhere(&app);
    Ok(added)
}

/// A theme source as the Browse sheet lists it.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct SourceInfo {
    pub(crate) id: String,
    pub(crate) name: String,
    /// Added from a link, so it can be removed.
    pub(crate) added: bool,
}

/// The catalogs themes come from: LazyMess's own and the added collections.
#[tauri::command]
pub(crate) fn list_theme_sources(app: tauri::AppHandle) -> Vec<SourceInfo> {
    let Ok(dirs) = Dirs::of(&app) else {
        return Vec::new();
    };
    catalogs(&dirs)
        .iter()
        .map(|catalog| SourceInfo {
            id: catalog.id().into(),
            name: catalog.name().into(),
            added: catalog.is_added(),
        })
        .collect()
}

/// Remove an added collection and its downloaded themes. If one of them is
/// in use, Messenger's own look takes its place. Returns the settings.
#[tauri::command]
pub(crate) async fn remove_theme_source(
    app: tauri::AppHandle,
    id: String,
) -> Result<Settings, String> {
    let dirs = Dirs::of(&app)?;
    remove_source(&dirs, &id)
        .await
        .map_err(|error| tf("theme.error.remove_failed", &[("error", &error)]))?;
    let settings = app.state::<AppState>().settings.lock().unwrap().clone();
    if is_from(&settings.color_theme, &id) {
        return crate::commands::update_setting(
            app,
            crate::settings_change::SettingsChange::ColorTheme(crate::themes::DEFAULT_THEME.into()),
        )
        .await;
    }
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::theme_store::catalog_folder;
    use crate::theme_store::tests::{FJORD, Reply, Server, dirs, entry, listed, run};

    fn url(server: &Server, path: &str) -> Url {
        Url::parse(&format!("{}{path}", server.base)).unwrap()
    }

    #[test]
    fn a_collection_is_shown_added_once_and_removed_with_its_themes() {
        let server = Server::start();
        let dirs = dirs("links-collection");
        server.serve_index(&[entry("fjord", FJORD, 1)]);
        let link = Link::Collection {
            indexes: vec![
                url(&server, "missing/index.json"),
                url(&server, "index.json"),
            ],
            name: "aiko/themes".into(),
        };
        // Shown before anything is added; the first place had no index.
        let FoundLink::Collection { count, themes, .. } = run(inspect(&dirs, &link)).unwrap()
        else {
            panic!("not a collection");
        };
        assert_eq!((count, themes[0].name.as_str()), (1, "Fjord"));
        assert!(sources(&dirs.themes).is_empty());

        let AddedLink::Collection { id, .. } = run(add(&dirs, &link)).unwrap() else {
            panic!("not a collection");
        };
        assert_eq!(id, "aiko-themes");
        // A catalog of its own, listed at once from the index it was added with.
        let all = catalogs(&dirs);
        assert_eq!(all.len(), 2);
        let (_, rest) = listed(&dirs, &all);
        assert_eq!(rest[0].id, "aiko-themes:fjord");
        assert_eq!(
            rest[0].source,
            ThemeSource::Catalog {
                id: id.clone(),
                name: "aiko/themes".into(),
                added: true
            }
        );
        // Once only.
        assert!(matches!(
            run(add(&dirs, &link)),
            Err(LinkError::Duplicate(_))
        ));
        assert!(matches!(
            run(inspect(&dirs, &link)),
            Err(LinkError::Duplicate(_))
        ));

        // Removing it removes its downloaded themes.
        let folder = catalog_folder(&dirs.themes, &id);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("fjord.css"), FJORD).unwrap();
        assert!(run(remove_source(&dirs, &id)).unwrap());
        assert!(!folder.exists() && sources(&dirs.themes).is_empty());
        assert_eq!(catalogs(&dirs).len(), 1);
        assert!(!run(remove_source(&dirs, &id)).unwrap());
        // The theme in use falls back to Default only when it came from there.
        assert!(is_from("aiko-themes:fjord", "aiko-themes"));
        assert!(!is_from("aiko-themes-2:fjord", "aiko-themes"));
        assert!(!is_from("default", "aiko-themes"));
    }

    #[test]
    fn a_collection_without_an_index_says_where_chatpane_looked() {
        let server = Server::start();
        let dirs = dirs("links-missing");
        let link = Link::Collection {
            indexes: vec![url(&server, "a/index.json"), url(&server, "index.json")],
            name: "aiko/themes".into(),
        };
        let error = run(inspect(&dirs, &link)).unwrap_err();
        let LinkError::NotFound(places) = &error else {
            panic!("{error:?}");
        };
        assert_eq!(places.len(), 2);
        assert!(
            error
                .message("aiko/themes")
                .contains("/themes/a/index.json")
        );
        server.serve_index(&[]);
        assert!(matches!(run(add(&dirs, &link)), Err(LinkError::Empty(_))));
        assert!(sources(&dirs.themes).is_empty());
    }

    #[test]
    fn a_theme_file_is_checked_and_kept_with_where_it_came_from() {
        let server = Server::start();
        let dirs = dirs("links-file");
        let file = |path: &str| Link::File {
            url: url(&server, path),
            name: "aiko/themes".into(),
        };
        server.serve("frost.css", Reply::Ok(FJORD.into()));
        let FoundLink::Theme { theme, .. } = run(inspect(&dirs, &file("frost.css"))).unwrap()
        else {
            panic!("not a theme");
        };
        assert_eq!(theme.name, "Fjord");
        assert!(!dirs.themes.join("frost.css").exists());
        let AddedLink::Theme { id, name } = run(add(&dirs, &file("frost.css"))).unwrap() else {
            panic!("not a theme");
        };
        assert_eq!((id.as_str(), name.as_str()), ("frost", "Fjord"));
        assert_eq!(
            std::fs::read_to_string(dirs.themes.join("frost.css")).unwrap(),
            FJORD
        );
        assert_eq!(link_names(&dirs.themes)["frost"], "aiko/themes");

        // Too big while it streams, failing check_css, redirected off the
        // host, or missing: an error, and nothing written.
        let mut big = FJORD.as_bytes().to_vec();
        big.resize(THEME_MAX_BYTES as usize + 1, b' ');
        server.serve("big.css", Reply::Stream(big));
        server.serve(
            "bad.css",
            Reply::Ok(b"/* Chatpane theme\n   name: Bad\n*/\n@import url(x.css);\n".to_vec()),
        );
        server.serve(
            "moved.css",
            Reply::Redirect("http://localhost:1/themes/frost.css".into()),
        );
        for (path, problem) in [
            ("big.css", "larger"),
            ("bad.css", "line 4"),
            ("moved.css", "moved.css"),
            ("gone.css", "gone.css"),
        ] {
            let error = run(add(&dirs, &file(path))).unwrap_err();
            assert!(
                error.message("aiko/themes").contains(problem),
                "{path}: {}",
                error.message("aiko/themes")
            );
        }
        let kept: Vec<_> = std::fs::read_dir(&dirs.themes)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().into_string().unwrap())
            .filter(|name| name.ends_with(".css"))
            .collect();
        assert_eq!(kept, ["frost.css"]);
    }

    fn collection(link: &str) -> (Vec<String>, String) {
        match classify(link).unwrap() {
            Link::Collection { indexes, name } => {
                (indexes.iter().map(Url::to_string).collect(), name)
            }
            other => panic!("{link} is {other:?}"),
        }
    }

    fn file(link: &str) -> (String, String) {
        match classify(link).unwrap() {
            Link::File { url, name } => (url.to_string(), name),
            other => panic!("{link} is {other:?}"),
        }
    }

    #[test]
    fn links_are_read_as_a_theme_or_a_collection() {
        // A repository: its themes folder, then its top, on the default branch.
        assert_eq!(
            collection("https://github.com/aiko/chatpane-themes"),
            (
                vec![
                    "https://raw.githubusercontent.com/aiko/chatpane-themes/HEAD/themes/index.json"
                        .to_string(),
                    "https://raw.githubusercontent.com/aiko/chatpane-themes/HEAD/index.json".into()
                ],
                "aiko/chatpane-themes".into()
            )
        );
        // Without a scheme, with .git, a trailing slash, a query or a fragment.
        assert_eq!(
            collection("github.com/aiko/chatpane-themes.git/?tab=readme#top").1,
            "aiko/chatpane-themes"
        );
        // A folder, and an index named directly.
        assert_eq!(
            collection("https://github.com/aiko/x/tree/main/themes/dark").0,
            ["https://raw.githubusercontent.com/aiko/x/main/themes/dark/index.json"]
        );
        assert_eq!(
            collection("https://raw.githubusercontent.com/aiko/x/main/index.json").0,
            ["https://raw.githubusercontent.com/aiko/x/main/index.json"]
        );
        assert_eq!(
            collection("https://themes.example.com/chatpane/").0,
            ["https://themes.example.com/chatpane/index.json"]
        );
        assert_eq!(
            collection("https://themes.example.com/chatpane/").1,
            "themes.example.com/chatpane"
        );
        assert_eq!(
            collection("https://example.com/a/catalog.json").0,
            ["https://example.com/a/catalog.json"]
        );
        // A theme file: a blob link means its raw file.
        assert_eq!(
            file("https://github.com/aiko/x/blob/main/themes/frost.css"),
            (
                "https://raw.githubusercontent.com/aiko/x/main/themes/frost.css".into(),
                "aiko/x".into()
            )
        );
        assert_eq!(
            file("https://raw.githubusercontent.com/aiko/x/main/frost.css").0,
            "https://raw.githubusercontent.com/aiko/x/main/frost.css"
        );
        // Names that need escaping keep their escapes, once.
        assert_eq!(
            collection("https://example.com/my%20themes/").0,
            ["https://example.com/my%20themes/index.json"]
        );
        assert_eq!(
            file("https://github.com/aiko/x/blob/main/my%20theme.css").0,
            "https://raw.githubusercontent.com/aiko/x/main/my%20theme.css"
        );
        assert_eq!(
            file("https://example.com/themes/Frost.CSS?v=2"),
            (
                "https://example.com/themes/Frost.CSS".into(),
                "example.com/themes".into()
            )
        );
    }

    #[test]
    fn other_links_say_why_not() {
        for link in [
            "http://example.com/frost.css",
            "ftp://example.com/x/",
            "file:///frost.css",
        ] {
            assert!(matches!(classify(link), Err(LinkError::NotHttps)), "{link}");
        }
        for link in [
            "https://github.com/aiko",
            "https://github.com/aiko/x/issues/3",
            "https://user:pw@example.com/frost.css",
            "not a link at all",
        ] {
            assert!(matches!(classify(link), Err(LinkError::Unusable)), "{link}");
        }
        let error = LinkError::NotFound(vec![
            Url::parse("https://example.com/themes/index.json").unwrap(),
        ]);
        assert!(
            error
                .message("example.com")
                .contains("https://example.com/themes/index.json")
        );
    }

    #[test]
    fn collections_get_their_own_ids() {
        let taken = |ids: &[&str]| {
            ids.iter()
                .map(|id| Source {
                    id: (*id).into(),
                    name: String::new(),
                    base: String::new(),
                    index: String::new(),
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(
            source_id("aiko/Chatpane-Themes", &[]),
            "aiko-chatpane-themes"
        );
        assert_eq!(
            source_id("aiko/chatpane-themes", &taken(&["aiko-chatpane-themes"])),
            "aiko-chatpane-themes-2"
        );
        assert_eq!(source_id("Chatpane", &[]), "themes-chatpane");
        assert_eq!(source_id("☃", &[]), "themes");
        assert!(is_catalog_id(&source_id(&"x".repeat(100), &[])));
    }
}
