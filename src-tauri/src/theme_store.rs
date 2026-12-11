//! The theme store: lists catalog themes, downloads one when it is chosen,
//! keeps downloaded ones current, and removes them (#427).
//!
//! A catalog is data: an id, an HTTPS folder URL and the URL of its index.
//! Chatpane's own (theme_catalog.rs) comes first, then the collections added
//! from a link (theme_links.rs). Everything is kept per catalog, so two
//! catalogs can't collide, and Settings names a catalog theme
//! `<catalog>:<theme>`, which no built-in or imported theme id can be:
//!
//! ```text
//! <config>/themes/catalogs/<catalog>/<theme>.css   downloaded themes
//! <config>/themes/store.json                       their catalog, id, version, SHA-256
//! <cache>/theme-catalogs/<catalog>/index.json      the index, fetched again after a day
//! <cache>/theme-catalogs/<catalog>/previews/<theme>/<version>-<mode>.png
//! ```
//!
//! All network work is here; the Messenger page has no access. Requests go to
//! the catalog's origin over HTTPS, never follow a redirect off it, and every
//! response is capped while it streams. A theme must match its index entry's
//! size and SHA-256 and pass `check_css` before anything is written, and files
//! are replaced atomically. File names come from ids checked to be lowercase
//! letters, digits and dashes, so nothing reaches outside these folders.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::Manager;
use url::Url;

use crate::i18n::{APP_NAME, t, tf};
use crate::settings::{AppState, Settings};
use crate::theme_catalog::{
    CatalogEntry, CatalogIndex, PREVIEW_MAX_BYTES, is_png, parse_index, sha256_hex,
};
use crate::themes::{
    ThemeError, ThemeInfo, ThemeMode, ThemeSource, check_css, info_for, is_user_theme_id,
    parse_header, read_catalog_theme,
};

const CHATPANE_ID: &str = "chatpane";
const CHATPANE_CATALOG: &str =
    "https://raw.githubusercontent.com/hungdohuy/macmess/main/themes/";
pub(crate) const INDEX_MAX_BYTES: u64 = 256 * 1024;
const INDEX_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);
const CATALOGS_DIR: &str = "catalogs";
const STORE_FILE: &str = "store.json";
const CACHE_DIR: &str = "theme-catalogs";

/// Only local file and record mutations; never held across network work.
pub(crate) static STORE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// A slower index response must not overwrite a newer one.
static INDEX_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// Runs the update loop now (`wake_updates`).
static WAKE_UPDATES: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// Where catalog themes come from.
#[derive(Debug, Clone)]
pub(crate) struct Catalog {
    /// Names the catalog in theme ids and folders.
    id: String,
    /// Shown on its themes' cards.
    name: String,
    /// The folder themes and previews are fetched from.
    base: Url,
    index: Url,
    /// A collection added from a link, rather than Chatpane's own.
    added: bool,
}

impl Catalog {
    pub(crate) fn new(id: &str, name: &str, base: &str, index: &str) -> Result<Self, String> {
        if !is_catalog_id(id) {
            return Err(format!("{id:?} is not a catalog id"));
        }
        let base = Url::parse(base).map_err(|error| error.to_string())?;
        // Tests serve a catalog from this machine over plain HTTP.
        let secure = base.scheme() == "https"
            || (cfg!(test) && base.scheme() == "http" && base.host_str() == Some("127.0.0.1"));
        if !secure
            || base.host_str().is_none()
            || !base.username().is_empty()
            || base.password().is_some()
            || base.query().is_some()
            || base.fragment().is_some()
            || !base.path().ends_with('/')
        {
            return Err(format!("{base} is not an HTTPS folder"));
        }
        let index = base.join(index).map_err(|error| error.to_string())?;
        if !is_inside(&index, &base) {
            return Err(format!("{index} is outside {base}"));
        }
        Ok(Self {
            id: id.into(),
            name: name.into(),
            base,
            index,
            added: false,
        })
    }

    fn chatpane() -> Self {
        Self::new(CHATPANE_ID, APP_NAME, CHATPANE_CATALOG, "index.json")
            .expect("Chatpane's catalog is an HTTPS folder")
    }

    /// A collection added from a link; None when its record is unusable.
    pub(crate) fn added(source: &crate::theme_links::Source) -> Option<Self> {
        if source.id == CHATPANE_ID {
            return None;
        }
        let mut catalog = Self::new(&source.id, &source.name, &source.base, &source.index)
            .inspect_err(|error| log::warn!("theme source {}: {error}", source.id))
            .ok()?;
        catalog.added = true;
        Some(catalog)
    }

    /// The folder of a theme file or index a link points to, as a catalog
    /// to fetch it from.
    pub(crate) fn for_link(name: &str, file: &Url) -> Result<Self, String> {
        let folder = file.join("./").map_err(|error| error.to_string())?;
        let mut catalog = Self::new("link", name, folder.as_str(), file.as_str())?;
        catalog.added = true;
        Ok(catalog)
    }

    pub(crate) fn id(&self) -> &str {
        &self.id
    }

    pub(crate) fn name(&self) -> &str {
        &self.name
    }

    pub(crate) fn is_added(&self) -> bool {
        self.added
    }

    /// A file the index names. Entries only name their own files
    /// (`CatalogEntry::check`); this keeps any other path out too.
    fn file(&self, path: &str) -> Result<Url, StoreError> {
        self.base
            .join(path)
            .ok()
            .filter(|url| is_inside(url, &self.base))
            .ok_or_else(|| StoreError::Unreadable(format!("{path} is outside the catalog")))
    }

    pub(crate) fn source(&self) -> ThemeSource {
        ThemeSource::Catalog {
            id: self.id.clone(),
            name: self.name.clone(),
            added: self.added,
        }
    }
}

/// The catalogs themes come from: Chatpane's own, then the collections added
/// from a link.
pub(crate) fn catalogs(dirs: &Dirs) -> Vec<Catalog> {
    let mut catalogs = vec![Catalog::chatpane()];
    catalogs.extend(
        crate::theme_links::sources(&dirs.themes)
            .iter()
            .filter_map(Catalog::added),
    );
    catalogs
}

fn find_catalog(dirs: &Dirs, id: &str) -> Option<Catalog> {
    catalogs(dirs).into_iter().find(|catalog| catalog.id == id)
}

pub(crate) fn is_catalog_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

/// On `base`'s origin, in its folder, and nothing else for a server to read.
fn is_inside(url: &Url, base: &Url) -> bool {
    same_origin(url, base)
        && url.path().starts_with(base.path())
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
}

/// A catalog theme as Settings names it: `<catalog>:<theme>`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ThemeRef {
    catalog: String,
    theme: String,
}

impl ThemeRef {
    fn parse(id: &str) -> Option<Self> {
        let (catalog, theme) = id.split_once(':')?;
        (is_catalog_id(catalog) && is_user_theme_id(theme)).then(|| Self {
            catalog: catalog.into(),
            theme: theme.into(),
        })
    }

    fn id(&self) -> String {
        format!("{}:{}", self.catalog, self.theme)
    }

    fn path(&self, themes: &Path) -> PathBuf {
        catalog_folder(themes, &self.catalog).join(format!("{}.css", self.theme))
    }
}

pub(crate) fn catalog_folder(themes: &Path, catalog: &str) -> PathBuf {
    themes.join(CATALOGS_DIR).join(catalog)
}

/// The file of a downloaded catalog theme, when `id` names one.
pub(crate) fn theme_path(themes: &Path, id: &str) -> Option<PathBuf> {
    ThemeRef::parse(id).map(|theme| theme.path(themes))
}

pub(crate) struct Dirs {
    pub(crate) themes: PathBuf,
    cache: PathBuf,
}

impl Dirs {
    pub(crate) fn of(app: &tauri::AppHandle) -> Result<Self, String> {
        Ok(Self {
            themes: crate::themes::themes_dir(app)?,
            cache: app
                .path()
                .app_cache_dir()
                .map_err(|error| error.to_string())?
                .join(CACHE_DIR),
        })
    }

    fn index(&self, catalog: &str) -> PathBuf {
        self.cache.join(catalog).join("index.json")
    }

    fn previews(&self, theme: &ThemeRef) -> PathBuf {
        self.cache
            .join(&theme.catalog)
            .join("previews")
            .join(&theme.theme)
    }
}

/// What was downloaded from where: `<config>/themes/store.json`.
#[derive(Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Store {
    #[serde(default)]
    themes: Vec<Record>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Record {
    catalog: String,
    id: String,
    version: u32,
    sha256: String,
}

impl Store {
    fn load(themes: &Path) -> Self {
        let Ok(json) = std::fs::read(themes.join(STORE_FILE)) else {
            return Self::default();
        };
        // Files still work without a record; installation refuses to overwrite
        // unrecorded bytes until the theme is removed and downloaded again.
        serde_json::from_slice(&json).unwrap_or_else(|error| {
            log::warn!("{STORE_FILE} is unreadable: {error}");
            Self::default()
        })
    }

    fn save(&self, themes: &Path) -> std::io::Result<()> {
        let json = serde_json::to_vec_pretty(self).expect("the store serialises as JSON");
        write_atomic(&themes.join(STORE_FILE), &json)
    }

    fn version(&self, theme: &ThemeRef) -> u32 {
        self.themes
            .iter()
            .find(|record| record.catalog == theme.catalog && record.id == theme.theme)
            .map_or(0, |record| record.version)
    }

    fn forget(&mut self, theme: &ThemeRef) -> bool {
        let before = self.themes.len();
        self.themes
            .retain(|record| !(record.catalog == theme.catalog && record.id == theme.theme));
        self.themes.len() != before
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedIndex {
    /// Seconds since 1970.
    fetched_at: u64,
    index: CatalogIndex,
}

impl CachedIndex {
    fn load(path: &Path) -> Option<Self> {
        let mut cached: Self = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        cached.index.themes.retain(|entry| entry.check().is_ok());
        Some(cached)
    }

    fn save(&self, path: &Path) {
        let json = serde_json::to_vec(self).expect("the index serialises as JSON");
        if let Err(error) = write_atomic(path, &json) {
            log::warn!("could not cache the theme catalog: {error}");
        }
    }

    fn is_fresh(&self, now: u64) -> bool {
        now >= self.fetched_at && now - self.fetched_at < INDEX_MAX_AGE.as_secs()
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

/// Why the store couldn't do something.
#[derive(Debug)]
pub(crate) enum StoreError {
    /// No connection to the catalog.
    Offline,
    /// The catalog answered with something unusable.
    Unreadable(String),
    /// A response passed its size cap.
    TooLarge,
    /// The catalog doesn't list the theme.
    Gone,
    NeedsNewerApp,
    /// A download didn't match its index entry's size or SHA-256.
    Mismatch,
    Theme(ThemeError),
    Io(std::io::Error),
}

impl StoreError {
    fn from_request(error: reqwest::Error) -> Self {
        if error.is_connect() || error.is_timeout() {
            Self::Offline
        } else {
            Self::Unreadable(error.to_string())
        }
    }

    /// What Settings shows. `theme` names the theme being chosen, if any.
    pub(crate) fn message(&self, theme: Option<&str>) -> String {
        let name = theme.unwrap_or_default();
        match self {
            Self::Offline if theme.is_some() => {
                tf("theme.store.error.offline_theme", &[("name", &name)])
            }
            Self::Offline => t("theme.store.error.offline").into(),
            Self::Unreadable(_) | Self::TooLarge => t("theme.store.error.unreadable").into(),
            Self::Gone => t("theme.store.error.gone").into(),
            Self::NeedsNewerApp => tf("theme.store.error.newer_app", &[("name", &name)]),
            Self::Mismatch => tf("theme.store.error.mismatch", &[("name", &name)]),
            Self::Theme(error) => error.message(name),
            Self::Io(error) => ThemeError::Io(error.to_string()).message(name),
        }
    }
}

/// Fetches files from one catalog, and only from there.
pub(crate) struct Fetcher {
    client: reqwest::Client,
    catalog: Catalog,
}

impl Fetcher {
    pub(crate) fn new(catalog: &Catalog) -> Result<Self, StoreError> {
        // reqwest is built without a crypto provider; use the updater's.
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let origin = catalog.base.clone();
        let redirects = reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() >= 5 {
                attempt.error("too many redirects")
            } else if same_origin(attempt.url(), &origin) {
                attempt.follow()
            } else {
                attempt.error("redirected off the catalog's host")
            }
        });
        let client = reqwest::Client::builder()
            .redirect(redirects)
            .https_only(catalog.base.scheme() == "https")
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(60))
            .user_agent(concat!("Chatpane/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|error| StoreError::Unreadable(error.to_string()))?;
        Ok(Self {
            client,
            catalog: catalog.clone(),
        })
    }

    /// A file of the catalog, refused as soon as it passes `cap` bytes.
    pub(crate) async fn get(&self, url: Url, cap: u64) -> Result<Vec<u8>, StoreError> {
        let mut response = self
            .client
            .get(url)
            .send()
            .await
            .map_err(StoreError::from_request)?;
        if !same_origin(response.url(), &self.catalog.base) {
            return Err(StoreError::Unreadable("left the catalog's host".into()));
        }
        if !response.status().is_success() {
            return Err(StoreError::Unreadable(format!(
                "{} answered {}",
                response.url(),
                response.status()
            )));
        }
        if response.content_length().is_some_and(|length| length > cap) {
            return Err(StoreError::TooLarge);
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(StoreError::from_request)? {
            append_capped(&mut body, &chunk, cap)?;
        }
        Ok(body)
    }

    pub(crate) async fn index(&self) -> Result<CatalogIndex, StoreError> {
        let body = self
            .get(self.catalog.index.clone(), INDEX_MAX_BYTES)
            .await?;
        parse_index(&body).map_err(StoreError::Unreadable)
    }

    /// A theme's CSS, used only when it is exactly what the index describes
    /// and passes the checks an imported file does.
    async fn theme(&self, entry: &CatalogEntry) -> Result<String, StoreError> {
        let url = self.catalog.file(&entry.css)?;
        let body = self
            .get(url, entry.bytes)
            .await
            .map_err(|error| match error {
                StoreError::TooLarge => StoreError::Mismatch,
                error => error,
            })?;
        verify(entry, body)
    }
}

fn append_capped(body: &mut Vec<u8>, chunk: &[u8], cap: u64) -> Result<(), StoreError> {
    if (body.len() + chunk.len()) as u64 > cap {
        return Err(StoreError::TooLarge);
    }
    body.extend_from_slice(chunk);
    Ok(())
}

fn verify(entry: &CatalogEntry, body: Vec<u8>) -> Result<String, StoreError> {
    if body.len() as u64 != entry.bytes || sha256_hex(&body) != entry.sha256 {
        return Err(StoreError::Mismatch);
    }
    let css = String::from_utf8(body).map_err(|_| StoreError::Theme(ThemeError::NotText))?;
    parse_header(&css).map_err(StoreError::Theme)?;
    check_css(&css).map_err(StoreError::Theme)?;
    Ok(css)
}

/// Write a file whole or not at all.
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| std::io::Error::other("no folder"))?;
    std::fs::create_dir_all(dir)?;
    let temp = dir.join(format!(".chatpane-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        crate::settings::replace_file(&temp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result
}

/// Whether a collection is still added, the same one: removing it while one
/// of its themes downloads must not bring the theme back. Called with
/// STORE_LOCK held.
fn still_added(dirs: &Dirs, catalog: &Catalog) -> bool {
    !catalog.added
        || crate::theme_links::sources(&dirs.themes)
            .iter()
            .any(|source| source.id == catalog.id && source.index == catalog.index.as_str())
}

/// Write a verified theme and record where it came from.
fn install(
    dirs: &Dirs,
    theme: &ThemeRef,
    entry: &CatalogEntry,
    css: &str,
) -> Result<(), StoreError> {
    // A failed record write can leave newer CSS behind. Refuse to replace
    // that file using an older record's version (including a lost record).
    let mut store = Store::load(&dirs.themes);
    if theme.path(&dirs.themes).is_file() {
        let bytes = std::fs::read(theme.path(&dirs.themes)).map_err(StoreError::Io)?;
        if !store.themes.iter().any(|record| {
            record.catalog == theme.catalog
                && record.id == theme.theme
                && record.sha256 == sha256_hex(&bytes)
        }) {
            return Err(StoreError::Mismatch);
        }
    }
    write_atomic(&theme.path(&dirs.themes), css.as_bytes()).map_err(StoreError::Io)?;
    store.forget(theme);
    store.themes.push(Record {
        catalog: theme.catalog.clone(),
        id: theme.theme.clone(),
        version: entry.version,
        sha256: entry.sha256.clone(),
    });
    // The CSS is installed even if recording it fails. Report success so it
    // is applied; the byte check above prevents a later rollback.
    if let Err(error) = store.save(&dirs.themes) {
        log::warn!("could not record theme {}: {error}", theme.id());
    }
    Ok(())
}

/// A catalog's index: the cached one while it is less than a day old, unless
/// `force`, otherwise fetched and cached.
async fn index(dirs: &Dirs, fetcher: &Fetcher, force: bool) -> Result<CatalogIndex, StoreError> {
    let _index = INDEX_LOCK.lock().await;
    cached_or_fetch_index(dirs, fetcher, force).await
}

/// Called with INDEX_LOCK held, after any background-update settings check.
async fn cached_or_fetch_index(
    dirs: &Dirs,
    fetcher: &Fetcher,
    force: bool,
) -> Result<CatalogIndex, StoreError> {
    let path = dirs.index(&fetcher.catalog.id);
    if !force && let Some(cached) = CachedIndex::load(&path).filter(|cached| cached.is_fresh(now()))
    {
        return Ok(cached.index);
    }
    let index = fetcher.index().await?;
    CachedIndex {
        fetched_at: now(),
        index: index.clone(),
    }
    .save(&path);
    Ok(index)
}

/// Download a catalog theme when this Chatpane doesn't have it, or has an
/// older version than the cached index lists. When the newer version can't be
/// had, offline or failing a check, the downloaded copy is kept and the reason
/// returned, so the user hears that the update failed.
async fn download(
    dirs: &Dirs,
    catalog: &Catalog,
    theme: &ThemeRef,
) -> Result<Option<StoreError>, StoreError> {
    let (downloaded, version) = {
        let _store = STORE_LOCK.lock().await;
        (
            theme.path(&dirs.themes).is_file(),
            Store::load(&dirs.themes).version(theme),
        )
    };
    if downloaded {
        let outdated = CachedIndex::load(&dirs.index(&catalog.id)).is_some_and(|cached| {
            cached.index.themes.iter().any(|entry| {
                entry.id == theme.theme && entry.version > version && entry.compatible()
            })
        });
        if !outdated {
            return Ok(None);
        }
    }
    let fetched = async {
        let fetcher = Fetcher::new(catalog)?;
        // The CSS must match the index as it is now, not a day-old copy.
        let index = index(dirs, &fetcher, true).await?;
        let entry = index
            .themes
            .iter()
            .find(|entry| entry.id == theme.theme)
            .ok_or(StoreError::Gone)?;
        if !entry.compatible() {
            return Err(StoreError::NeedsNewerApp);
        }
        {
            let _store = STORE_LOCK.lock().await;
            let exists = theme.path(&dirs.themes).is_file();
            if downloaded && !exists {
                return Err(StoreError::Gone);
            }
            // Never a step back, including an install during the index fetch.
            if exists && entry.version <= Store::load(&dirs.themes).version(theme) {
                return Ok(());
            }
        }
        let css = fetcher.theme(entry).await?;
        let _store = STORE_LOCK.lock().await;
        if (downloaded && !theme.path(&dirs.themes).is_file()) || !still_added(dirs, catalog) {
            return Err(StoreError::Gone);
        }
        if theme.path(&dirs.themes).is_file()
            && entry.version <= Store::load(&dirs.themes).version(theme)
        {
            return Ok(());
        }
        install(dirs, theme, entry, &css)
    };
    match fetched.await {
        Ok(()) => Ok(None),
        Err(error) if downloaded && theme.path(&dirs.themes).is_file() => {
            log::warn!("theme {} was not updated: {error:?}", theme.id());
            Ok(Some(error))
        }
        Err(error) => Err(error),
    }
}

/// Bring a catalog's downloaded themes up to their index version, fetching
/// the index first when it is a day old. A theme the catalog dropped stays as
/// it is. Returns the ids of the themes replaced.
async fn update(
    dirs: &Dirs,
    catalog: &Catalog,
    enabled: impl Fn() -> bool,
) -> Result<Vec<String>, StoreError> {
    let fetcher = Fetcher::new(catalog)?;
    let index = {
        let _index = INDEX_LOCK.lock().await;
        if !enabled() {
            return Ok(Vec::new());
        }
        cached_or_fetch_index(dirs, &fetcher, false).await?
    };
    let store = Store::load(&dirs.themes);
    let mut updated = Vec::new();
    for entry in &index.themes {
        if !enabled() {
            break;
        }
        let theme = ThemeRef {
            catalog: catalog.id.clone(),
            theme: entry.id.clone(),
        };
        if !theme.path(&dirs.themes).is_file()
            || entry.version <= store.version(&theme)
            || !entry.compatible()
        {
            continue;
        }
        match fetcher.theme(entry).await {
            Ok(css) => {
                let _store = STORE_LOCK.lock().await;
                if !enabled() || !still_added(dirs, catalog) {
                    break;
                }
                // Removal and another download may have happened while fetching.
                if !theme.path(&dirs.themes).is_file()
                    || entry.version <= Store::load(&dirs.themes).version(&theme)
                {
                    continue;
                }
                match install(dirs, &theme, entry, &css) {
                    Ok(()) => updated.push(theme.id()),
                    Err(error) => log::warn!("theme {} was not updated: {error:?}", theme.id()),
                }
            }
            // The next update tries again; the old version keeps working.
            Err(error) => log::warn!("theme {} was not updated: {error:?}", theme.id()),
        }
    }
    Ok(updated)
}

fn remove(dirs: &Dirs, theme: &ThemeRef) -> std::io::Result<()> {
    match std::fs::remove_file(theme.path(&dirs.themes)) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    let mut store = Store::load(&dirs.themes);
    if store.forget(theme) {
        store.save(&dirs.themes)?;
    }
    Ok(())
}

/// A screenshot from the catalog as a data URL, fetched once per version.
async fn preview(
    dirs: &Dirs,
    catalog: &Catalog,
    theme: &ThemeRef,
    mode: ThemeMode,
) -> Result<Option<String>, StoreError> {
    let Some(entry) = CachedIndex::load(&dirs.index(&catalog.id)).and_then(|cached| {
        cached
            .index
            .themes
            .into_iter()
            .find(|entry| entry.id == theme.theme)
    }) else {
        return Ok(None);
    };
    let Some(file) = entry.preview(mode) else {
        return Ok(None);
    };
    let folder = dirs.previews(theme);
    let name = format!("{}-{}.png", entry.version, mode_name(mode));
    let png = match std::fs::read(folder.join(&name)) {
        Ok(png) if png.len() as u64 <= PREVIEW_MAX_BYTES && is_png(&png) => png,
        _ => {
            let png = Fetcher::new(catalog)?
                .get(catalog.file(file)?, PREVIEW_MAX_BYTES)
                .await?;
            if !is_png(&png) {
                return Err(StoreError::Unreadable(format!("{file} is not a PNG")));
            }
            // Screenshots of older versions go.
            for old in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
                let old_name = old.file_name().to_string_lossy().into_owned();
                let version = old_name
                    .split_once('-')
                    .and_then(|(v, _)| v.parse::<u32>().ok());
                if old_name.ends_with(".png") && version.is_some_and(|v| v < entry.version) {
                    let _ = std::fs::remove_file(old.path());
                }
            }
            write_atomic(&folder.join(&name), &png).map_err(StoreError::Io)?;
            png
        }
    };
    Ok(Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    )))
}

fn mode_name(mode: ThemeMode) -> &'static str {
    match mode {
        ThemeMode::Light => "light",
        ThemeMode::Dark => "dark",
    }
}

/// A catalog theme that isn't downloaded, as its index entry describes it.
pub(crate) fn entry_info(catalog: &Catalog, entry: &CatalogEntry) -> ThemeInfo {
    ThemeInfo {
        id: format!("{}:{}", catalog.id, entry.id),
        name: entry.name.clone(),
        author: entry.author.clone(),
        mode: entry.mode,
        preview: entry.colors.clone(),
        translucent: entry.translucent,
        source: catalog.source(),
        downloaded: false,
        available: entry.compatible(),
        description: Some(entry.description.clone()),
        bytes: Some(entry.bytes),
        palette: None,
    }
}

/// Cache a collection's index when it is added, so its themes list at once.
pub(crate) fn cache_index(dirs: &Dirs, catalog: &str, index: CatalogIndex) {
    CachedIndex {
        fetched_at: now(),
        index,
    }
    .save(&dirs.index(catalog));
}

/// Forget a catalog: its downloaded themes, their records and its cache.
/// Called with STORE_LOCK held.
pub(crate) fn forget_catalog(dirs: &Dirs, catalog: &str) -> std::io::Result<()> {
    match std::fs::remove_dir_all(catalog_folder(&dirs.themes, catalog)) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    let mut store = Store::load(&dirs.themes);
    let before = store.themes.len();
    store.themes.retain(|record| record.catalog != catalog);
    if store.themes.len() != before {
        store.save(&dirs.themes)?;
    }
    let _ = std::fs::remove_dir_all(dirs.cache.join(catalog));
    Ok(())
}

/// Catalog themes for the gallery, each catalog's in its index's order (from
/// the cached index, so offline too), downloaded or not, then the downloaded
/// ones it no longer lists.
fn list(dirs: &Dirs, catalogs: &[Catalog]) -> Vec<ThemeInfo> {
    let mut themes = Vec::new();
    for catalog in catalogs {
        let entries = CachedIndex::load(&dirs.index(&catalog.id))
            .map(|cached| cached.index.themes)
            .unwrap_or_default();
        // Every downloaded file counts, listed or not: a theme the catalog
        // dropped keeps working.
        let mut downloaded = Vec::new();
        let folder = catalog_folder(&dirs.themes, &catalog.id);
        for file in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            let path = file.path();
            let Some(theme) = path
                .file_name()
                .and_then(|name| name.to_str())
                .and_then(|name| name.strip_suffix(".css"))
                .and_then(|stem| ThemeRef::parse(&format!("{}:{stem}", catalog.id)))
            else {
                continue;
            };
            let Some(mut info) = read_catalog_theme(&path)
                .and_then(|css| info_for(&theme.id(), &css, catalog.source()))
            else {
                continue;
            };
            let entry = entries.iter().find(|entry| entry.id == theme.theme);
            info.description = entry.map(|entry| entry.description.clone());
            info.bytes = std::fs::metadata(&path).ok().map(|metadata| metadata.len());
            downloaded.push((theme.theme, info));
        }
        for entry in &entries {
            match downloaded.iter().position(|(id, _)| *id == entry.id) {
                Some(at) => themes.push(downloaded.remove(at).1),
                None => themes.push(entry_info(catalog, entry)),
            }
        }
        downloaded.sort_by_key(|(_, info)| info.name.to_lowercase());
        themes.extend(downloaded.into_iter().map(|(_, info)| info));
    }
    themes
}

/// The catalogs' themes, in their order.
pub(crate) fn catalog_themes(app: &tauri::AppHandle) -> Vec<ThemeInfo> {
    match Dirs::of(app) {
        Ok(dirs) => list(&dirs, &catalogs(&dirs)),
        Err(error) => {
            log::warn!("theme store: {error}");
            Vec::new()
        }
    }
}

/// Update every catalog's downloaded themes and re-apply the selected theme
/// if it changed.
async fn update_all(app: &tauri::AppHandle) -> Result<(), StoreError> {
    let dirs = Dirs::of(app).map_err(StoreError::Unreadable)?;
    let mut updated = Vec::new();
    let mut failed = None;
    {
        let _store = STORE_LOCK.lock().await;
        if !updates_enabled(app) || !has_downloads(app) {
            return Ok(());
        }
    }
    for catalog in catalogs(&dirs) {
        match update(&dirs, &catalog, || {
            updates_enabled(app) && has_downloads(app)
        })
        .await
        {
            Ok(ids) => updated.extend(ids),
            Err(error) => failed = Some(error),
        }
    }
    let selected = app
        .state::<AppState>()
        .settings
        .lock()
        .unwrap()
        .color_theme
        .clone();
    if updated.contains(&selected) {
        crate::themes::apply_appearance_everywhere(app);
    }
    failed.map_or(Ok(()), Err)
}

fn has_downloads(app: &tauri::AppHandle) -> bool {
    let Ok(dirs) = Dirs::of(app) else {
        return false;
    };
    catalogs(&dirs).iter().any(|catalog| {
        std::fs::read_dir(catalog_folder(&dirs.themes, &catalog.id))
            .into_iter()
            .flatten()
            .flatten()
            .any(|file| file.path().extension().is_some_and(|ext| ext == "css"))
    })
}

/// Keep downloaded catalog themes current while Automatic Update Checks is
/// on, in every build. Snap turns that switch off because it owns app
/// updates, not themes. Only while some are downloaded, so nobody who never
/// used a catalog contacts one. It looks every hour and when the update
/// check's settings change; the index is fetched once a day.
pub(crate) fn spawn_updates(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            if updates_enabled(&app)
                && has_downloads(&app)
                && let Err(error) = update_all(&app).await
            {
                log::warn!("theme catalog update failed: {error:?}");
            }
            let _ =
                tokio::time::timeout(Duration::from_secs(60 * 60), WAKE_UPDATES.notified()).await;
        }
    });
}

fn updates_enabled(app: &tauri::AppHandle) -> bool {
    crate::install_environment::is_snap()
        || app
            .state::<AppState>()
            .settings
            .lock()
            .unwrap()
            .automatic_update_checks
}

/// Check for theme updates now, as the app's update check does when its
/// settings change.
pub(crate) fn wake_updates() {
    WAKE_UPDATES.notify_one();
}

/// Remove a downloaded catalog theme and its record. None when `id` is not a
/// catalog theme's.
pub(crate) async fn remove_theme(app: &tauri::AppHandle, id: &str) -> Option<Result<(), String>> {
    let theme = ThemeRef::parse(id)?;
    let result = async {
        let dirs = Dirs::of(app)?;
        let _store = STORE_LOCK.lock().await;
        remove(&dirs, &theme).map_err(|error| tf("theme.error.remove_failed", &[("error", &error)]))
    };
    Some(result.await)
}

/// The theme's name for a message: from its file or the cached index.
fn display_name(dirs: &Dirs, theme: &ThemeRef) -> String {
    read_catalog_theme(&theme.path(&dirs.themes))
        .and_then(|css| parse_header(&css).ok().map(|header| header.name))
        .or_else(|| {
            CachedIndex::load(&dirs.index(&theme.catalog))?
                .index
                .themes
                .into_iter()
                .find(|entry| entry.id == theme.theme)
                .map(|entry| entry.name)
        })
        .unwrap_or_else(|| theme.theme.clone())
}

/// Settings shows the gallery: fetch each catalog's index when it is a day
/// old and return the gallery's list. Downloaded themes are updated only by
/// `spawn_updates`. When Chatpane's own catalog fails the error says why; an
/// added collection that fails keeps its cached list, and the log says why.
#[tauri::command]
pub(crate) async fn refresh_theme_catalogs(
    app: tauri::AppHandle,
) -> Result<Vec<ThemeInfo>, String> {
    let dirs = Dirs::of(&app)?;
    let mut failed = None;
    for catalog in catalogs(&dirs) {
        let fetched = match Fetcher::new(&catalog) {
            Ok(fetcher) => index(&dirs, &fetcher, false).await.map(drop),
            Err(error) => Err(error),
        };
        if let Err(error) = fetched {
            log::warn!("theme catalog {} was not refreshed: {error:?}", catalog.id);
            if !catalog.added {
                failed = Some(error.message(None));
            }
        }
    }
    match failed {
        Some(error) => Err(error),
        None => Ok(crate::themes::list_themes(app).await),
    }
}

/// What choosing a catalog theme did: the settings with it selected, and a
/// notice when the downloaded copy is used because its update failed.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChosenTheme {
    pub(crate) settings: Settings,
    pub(crate) notice: Option<String>,
}

/// Use a catalog theme: download it first when this Chatpane doesn't have
/// it, then select it. On failure the current theme stays and the error says
/// why. A downloaded copy whose update failed is still used, with a notice.
#[tauri::command]
pub(crate) async fn choose_catalog_theme(
    app: tauri::AppHandle,
    id: String,
) -> Result<ChosenTheme, String> {
    let gone = || StoreError::Gone.message(None);
    let theme = ThemeRef::parse(&id).ok_or_else(gone)?;
    let dirs = Dirs::of(&app)?;
    let catalog = find_catalog(&dirs, &theme.catalog).ok_or_else(gone)?;
    let kept = {
        match download(&dirs, &catalog, &theme).await {
            Ok(kept) => kept,
            Err(error) => {
                log::warn!("theme {id} was not downloaded: {error:?}");
                return Err(error.message(Some(&display_name(&dirs, &theme))));
            }
        }
    };
    let notice = kept.map(|_| {
        tf(
            "theme.store.notice.kept",
            &[("name", &display_name(&dirs, &theme))],
        )
    });
    let settings = crate::commands::update_setting(
        app,
        crate::settings_change::SettingsChange::ColorTheme(id),
    )
    .await?;
    Ok(ChosenTheme { settings, notice })
}

/// A catalog theme's screenshot for light or dark mode as a data URL, so
/// Settings never loads anything remote. None when the catalog has none or it
/// can't be fetched; the card shows the header's colors then.
#[tauri::command]
pub(crate) async fn catalog_theme_preview(
    app: tauri::AppHandle,
    id: String,
    dark: bool,
) -> Option<String> {
    let theme = ThemeRef::parse(&id)?;
    let dirs = Dirs::of(&app).ok()?;
    let catalog = find_catalog(&dirs, &theme.catalog)?;
    let mode = if dark {
        ThemeMode::Dark
    } else {
        ThemeMode::Light
    };
    preview(&dirs, &catalog, &theme, mode)
        .await
        .unwrap_or_else(|error| {
            log::warn!("no preview for {id}: {error:?}");
            None
        })
}

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::HashMap;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex, mpsc};

    use super::*;
    use crate::theme_catalog::{Previews, THEME_HOOKS_VERSION};

    pub(crate) const FJORD: &str = "/* Chatpane theme\n   name: Fjord\n   author: ingrid\n   mode: dark\n   translucent: yes\n*/\n:root { --chatpane-out: #5e81ac; }\n";
    const PNG: &[u8] = include_bytes!("../icons/32x32.png");

    #[derive(Clone)]
    pub(crate) enum Reply {
        Ok(Vec<u8>),
        /// No Content-Length: the body ends when the connection closes.
        Stream(Vec<u8>),
        Redirect(String),
        Delayed(Vec<u8>, mpsc::Sender<()>, Arc<Mutex<mpsc::Receiver<()>>>),
    }

    /// A catalog served over HTTP from 127.0.0.1, at `/themes/`.
    pub(crate) struct Server {
        pub(crate) base: String,
        pub(crate) origin: String,
        routes: Arc<Mutex<HashMap<String, Reply>>>,
    }

    impl Server {
        pub(crate) fn start() -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let origin = format!("http://{}", listener.local_addr().unwrap());
            let routes = Arc::new(Mutex::new(HashMap::<String, Reply>::new()));
            let served = routes.clone();
            std::thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    let mut reader = BufReader::new(&stream);
                    let mut request = String::new();
                    let _ = reader.read_line(&mut request);
                    let path = request.split_whitespace().nth(1).unwrap_or("/").to_string();
                    let mut header = String::new();
                    while reader.read_line(&mut header).is_ok_and(|n| n > 2) {
                        header.clear();
                    }
                    let reply = served.lock().unwrap().get(&path).cloned();
                    let mut stream = &stream;
                    let _ = match reply {
                        Some(Reply::Ok(body)) => write!(
                            stream,
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        )
                        .and_then(|()| stream.write_all(&body)),
                        Some(Reply::Stream(body)) => {
                            write!(stream, "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n")
                                .and_then(|()| stream.write_all(&body))
                        }
                        Some(Reply::Redirect(to)) => write!(
                            stream,
                            "HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        ),
                        Some(Reply::Delayed(body, entered, release)) => {
                            if entered.send(()).is_err() || release.lock().unwrap().recv().is_err()
                            {
                                continue;
                            }
                            write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len())
                                .and_then(|()| stream.write_all(&body))
                        }
                        None => write!(
                            stream,
                            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        ),
                    };
                }
            });
            Self {
                base: format!("{origin}/themes/"),
                origin,
                routes,
            }
        }

        pub(crate) fn serve(&self, path: &str, reply: Reply) {
            self.routes
                .lock()
                .unwrap()
                .insert(format!("/themes/{path}"), reply);
        }

        pub(crate) fn serve_index(&self, entries: &[CatalogEntry]) {
            let index = serde_json::json!({ "version": 1, "themes": entries });
            self.serve("index.json", Reply::Ok(index.to_string().into_bytes()));
        }

        fn delay(&self, path: &str, body: Vec<u8>) -> (mpsc::Receiver<()>, mpsc::Sender<()>) {
            let (entered_tx, entered_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel();
            self.serve(
                path,
                Reply::Delayed(body, entered_tx, Arc::new(Mutex::new(release_rx))),
            );
            (entered_rx, release_tx)
        }

        fn catalog(&self, id: &str) -> Catalog {
            Catalog::new(id, "Test", &self.base, "index.json").unwrap()
        }
    }

    pub(crate) fn entry(id: &str, css: &str, version: u32) -> CatalogEntry {
        CatalogEntry {
            id: id.into(),
            name: "Fjord".into(),
            author: Some("ingrid".into()),
            credit: None,
            description: "Nordic blues".into(),
            mode: Some(ThemeMode::Dark),
            translucent: true,
            version,
            hooks: THEME_HOOKS_VERSION,
            css: format!("{id}.css"),
            sha256: sha256_hex(css.as_bytes()),
            bytes: css.len() as u64,
            colors: None,
            preview: Previews {
                light: None,
                dark: Some(format!("previews/{id}-dark.png")),
            },
        }
    }

    pub(crate) fn dirs(name: &str) -> Dirs {
        let root =
            std::env::temp_dir().join(format!("chatpane-store-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        Dirs {
            themes: root.join("themes"),
            cache: root.join("cache"),
        }
    }

    fn fjord(catalog: &str) -> ThemeRef {
        ThemeRef::parse(&format!("{catalog}:fjord")).unwrap()
    }

    pub(crate) fn run<T>(future: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(future)
    }

    /// Nothing was written: no theme file, no record.
    /// The listed themes, downloaded and not.
    pub(crate) fn listed(dirs: &Dirs, catalogs: &[Catalog]) -> (Vec<ThemeInfo>, Vec<ThemeInfo>) {
        list(dirs, catalogs)
            .into_iter()
            .partition(|info| info.downloaded)
    }

    fn nothing_written(dirs: &Dirs) -> bool {
        !fjord("test").path(&dirs.themes).exists() && Store::load(&dirs.themes).themes.is_empty()
    }

    #[test]
    fn catalogs_are_https_folders_and_their_files_stay_inside() {
        let chatpane = Catalog::chatpane();
        assert_eq!(chatpane.base.as_str(), CHATPANE_CATALOG);
        assert_eq!(
            chatpane.index.as_str(),
            format!("{CHATPANE_CATALOG}index.json")
        );
        for (base, index) in [
            ("http://example.com/themes/", "index.json"),
            ("https://example.com/themes", "index.json"),
            ("https://user:pw@example.com/themes/", "index.json"),
            ("https://example.com/themes/?x=1", "index.json"),
            (
                "https://example.com/themes/",
                "https://other.example/index.json",
            ),
            ("https://example.com/themes/", "../index.json"),
        ] {
            assert!(
                Catalog::new("x", "X", base, index).is_err(),
                "{base} {index}"
            );
        }
        assert!(Catalog::new("Bad Id", "X", CHATPANE_CATALOG, "index.json").is_err());
        assert!(chatpane.file("fjord.css").is_ok());
        for path in [
            "../x.css",
            "/x.css",
            "https://other.example/x.css",
            "x.css?y",
        ] {
            assert!(chatpane.file(path).is_err(), "{path}");
        }
    }

    #[test]
    fn theme_ids_name_a_catalog_and_a_theme_and_stay_in_its_folder() {
        let theme = ThemeRef::parse("chatpane:fjord").unwrap();
        assert_eq!(theme.id(), "chatpane:fjord");
        let themes = Path::new("/config/themes");
        assert_eq!(
            theme.path(themes),
            themes.join("catalogs").join("chatpane").join("fjord.css")
        );
        for id in [
            "fjord",
            "chatpane:",
            ":fjord",
            "chatpane:../x",
            "../x:fjord",
            "a:b:c",
            "chatpane:warm",
        ] {
            assert!(ThemeRef::parse(id).is_none(), "{id}");
        }
    }

    #[test]
    fn reads_stop_at_the_cap() {
        let mut body = Vec::new();
        append_capped(&mut body, b"12345", 8).unwrap();
        assert!(matches!(
            append_capped(&mut body, b"6789", 8),
            Err(StoreError::TooLarge)
        ));
        assert_eq!(body, b"12345");
    }

    #[test]
    fn choosing_downloads_verifies_and_records_the_theme() {
        let server = Server::start();
        let catalog = server.catalog("test");
        let dirs = dirs("choose");
        server.serve_index(&[entry("fjord", FJORD, 2)]);
        server.serve("fjord.css", Reply::Ok(FJORD.into()));
        run(download(&dirs, &catalog, &fjord("test"))).unwrap();

        assert_eq!(
            std::fs::read_to_string(fjord("test").path(&dirs.themes)).unwrap(),
            FJORD
        );
        assert_eq!(
            Store::load(&dirs.themes).themes,
            [Record {
                catalog: "test".into(),
                id: "fjord".into(),
                version: 2,
                sha256: sha256_hex(FJORD.as_bytes()),
            }]
        );
        let (downloaded, rest) = listed(&dirs, &[catalog]);
        assert!(rest.is_empty());
        let info = &downloaded[0];
        assert_eq!(info.id, "test:fjord");
        assert_eq!(info.description.as_deref(), Some("Nordic blues"));
        assert!(info.downloaded && info.available && info.translucent);
        assert_eq!(
            info.source,
            ThemeSource::Catalog {
                id: "test".into(),
                name: "Test".into(),
                added: false,
            }
        );
    }

    #[test]
    fn a_hash_mismatch_writes_nothing() {
        let server = Server::start();
        let dirs = dirs("hash");
        server.serve_index(&[entry("fjord", FJORD, 1)]);
        let tampered = FJORD.replace("#5e81ac", "#ff0000");
        server.serve("fjord.css", Reply::Ok(tampered.into()));
        let error = run(download(&dirs, &server.catalog("test"), &fjord("test"))).unwrap_err();
        assert!(matches!(error, StoreError::Mismatch), "{error:?}");
        assert!(error.message(Some("Fjord")).contains("didn't match"));
        assert!(nothing_written(&dirs));
    }

    #[test]
    fn an_oversized_download_stops_while_streaming_and_writes_nothing() {
        let server = Server::start();
        let dirs = dirs("size");
        server.serve_index(&[entry("fjord", FJORD, 1)]);
        let mut huge = FJORD.as_bytes().to_vec();
        huge.resize(1024 * 1024, b' ');
        server.serve("fjord.css", Reply::Stream(huge.clone()));
        let error = run(download(&dirs, &server.catalog("test"), &fjord("test"))).unwrap_err();
        assert!(matches!(error, StoreError::Mismatch), "{error:?}");
        // A declared length over the cap is refused before reading.
        server.serve("fjord.css", Reply::Ok(huge));
        let error = run(download(&dirs, &server.catalog("test"), &fjord("test"))).unwrap_err();
        assert!(matches!(error, StoreError::Mismatch), "{error:?}");
        assert!(nothing_written(&dirs));
    }

    #[test]
    fn a_theme_that_fails_check_css_writes_nothing() {
        let server = Server::start();
        let dirs = dirs("check");
        let leaky = format!("{FJORD}a {{ background: url(https://example.com/x.png) }}");
        server.serve_index(&[entry("fjord", &leaky, 1)]);
        server.serve("fjord.css", Reply::Ok(leaky.into()));
        let error = run(download(&dirs, &server.catalog("test"), &fjord("test"))).unwrap_err();
        assert!(
            matches!(error, StoreError::Theme(ThemeError::OutsideFile(8))),
            "{error:?}"
        );
        assert!(nothing_written(&dirs));
    }

    #[test]
    fn redirects_off_the_catalogs_host_are_refused() {
        let server = Server::start();
        let dirs = dirs("redirect");
        // Same origin: followed.
        server.serve("index.json", Reply::Redirect("/themes/moved.json".into()));
        let index = serde_json::json!({ "version": 1, "themes": [entry("fjord", FJORD, 1)] });
        server.serve("moved.json", Reply::Ok(index.to_string().into_bytes()));
        server.serve("fjord.css", Reply::Ok(FJORD.into()));
        run(download(&dirs, &server.catalog("test"), &fjord("test"))).unwrap();
        // Another host (localhost is not 127.0.0.1): refused.
        let elsewhere = server.origin.replace("127.0.0.1", "localhost");
        server.serve(
            "index.json",
            Reply::Redirect(format!("{elsewhere}/themes/moved.json")),
        );
        let fetcher = Fetcher::new(&server.catalog("test")).unwrap();
        let error = run(fetcher.index()).unwrap_err();
        assert!(matches!(error, StoreError::Unreadable(_)), "{error:?}");
    }

    #[test]
    fn a_new_version_replaces_the_theme_in_place() {
        let server = Server::start();
        let catalog = server.catalog("test");
        let dirs = dirs("update");
        server.serve_index(&[entry("fjord", FJORD, 1)]);
        server.serve("fjord.css", Reply::Ok(FJORD.into()));
        run(download(&dirs, &catalog, &fjord("test"))).unwrap();

        let v2 = FJORD.replace("#5e81ac", "#88c0d0");
        server.serve_index(&[entry("fjord", &v2, 2)]);
        server.serve("fjord.css", Reply::Ok(v2.clone().into()));
        // The index is a minute old: nothing is fetched yet.
        assert!(run(update(&dirs, &catalog, || true)).unwrap().is_empty());
        age_index(&dirs, "test");
        assert_eq!(
            run(update(&dirs, &catalog, || true)).unwrap(),
            ["test:fjord"]
        );
        assert_eq!(
            std::fs::read_to_string(fjord("test").path(&dirs.themes)).unwrap(),
            v2
        );
        assert_eq!(Store::load(&dirs.themes).version(&fjord("test")), 2);

        // Choosing an outdated theme the cached index knows a newer version
        // of fetches it; offline, the downloaded copy is used.
        let v3 = v2.replace("#88c0d0", "#a3be8c");
        server.serve_index(&[entry("fjord", &v3, 3)]);
        server.serve("fjord.css", Reply::Ok(v3.clone().into()));
        run(index(&dirs, &Fetcher::new(&catalog).unwrap(), true)).unwrap();
        let offline = Catalog::new(
            "test",
            "Test",
            // Port zero cannot be assigned to a listening TCP endpoint.
            "http://127.0.0.1:0/themes/",
            "index.json",
        )
        .unwrap();
        let kept = run(download(&dirs, &offline, &fjord("test"))).unwrap();
        assert!(matches!(kept, Some(StoreError::Offline)), "{kept:?}");
        assert_eq!(
            std::fs::read_to_string(fjord("test").path(&dirs.themes)).unwrap(),
            v2
        );
        // An update that fails its check keeps the copy and says why.
        server.serve("fjord.css", Reply::Ok(v2.clone().into()));
        let kept = run(download(&dirs, &catalog, &fjord("test"))).unwrap();
        assert!(matches!(kept, Some(StoreError::Mismatch)), "{kept:?}");
        assert_eq!(
            std::fs::read_to_string(fjord("test").path(&dirs.themes)).unwrap(),
            v2
        );
        server.serve("fjord.css", Reply::Ok(v3.clone().into()));
        assert!(
            run(download(&dirs, &catalog, &fjord("test")))
                .unwrap()
                .is_none()
        );
        assert_eq!(
            std::fs::read_to_string(fjord("test").path(&dirs.themes)).unwrap(),
            v3
        );
        // A catalog that rolls the theme back doesn't take it back a version.
        server.serve_index(&[entry("fjord", &v2, 4)]);
        run(index(&dirs, &Fetcher::new(&catalog).unwrap(), true)).unwrap();
        server.serve_index(&[entry("fjord", &v2, 1)]);
        server.serve("fjord.css", Reply::Ok(v2.clone().into()));
        run(download(&dirs, &catalog, &fjord("test"))).unwrap();
        assert_eq!(
            std::fs::read_to_string(fjord("test").path(&dirs.themes)).unwrap(),
            v3
        );
        let v2 = v3;

        // A version that needs newer hooks is left for a newer Chatpane.
        let v4 = v2.replace("#a3be8c", "#000000");
        server.serve_index(&[CatalogEntry {
            hooks: THEME_HOOKS_VERSION + 1,
            ..entry("fjord", &v4, 4)
        }]);
        server.serve("fjord.css", Reply::Ok(v4.into()));
        age_index(&dirs, "test");
        assert!(run(update(&dirs, &catalog, || true)).unwrap().is_empty());
        assert_eq!(
            std::fs::read_to_string(fjord("test").path(&dirs.themes)).unwrap(),
            v2
        );
    }

    fn age_index(dirs: &Dirs, catalog: &str) {
        let path = dirs.index(catalog);
        let mut cached = CachedIndex::load(&path).unwrap();
        cached.fetched_at -= INDEX_MAX_AGE.as_secs() + 1;
        cached.save(&path);
    }

    #[test]
    fn choosing_an_existing_theme_does_not_restore_it_after_removal_during_a_fetch() {
        for phase in ["index", "css"] {
            let server = Server::start();
            let catalog = server.catalog("test");
            let dirs = Arc::new(dirs(&format!("choose-removed-{phase}")));
            let theme = fjord("test");
            install(&dirs, &theme, &entry("fjord", FJORD, 1), FJORD).unwrap();
            server.serve_index(&[entry("fjord", FJORD, 2)]);
            run(index(&dirs, &Fetcher::new(&catalog).unwrap(), true)).unwrap();
            let (entered, release) = if phase == "index" {
                // Also cover the early return when the live catalog rolled back.
                let body = serde_json::json!({"version": 1, "themes": [entry("fjord", FJORD, 1)]});
                server.delay("index.json", body.to_string().into_bytes())
            } else {
                server.delay("fjord.css", FJORD.into())
            };
            let worker_dirs = dirs.clone();
            let worker =
                std::thread::spawn(move || run(download(&worker_dirs, &catalog, &fjord("test"))));
            entered.recv_timeout(Duration::from_secs(5)).unwrap();
            {
                let _store = run(async {
                    tokio::time::timeout(Duration::from_secs(5), STORE_LOCK.lock())
                        .await
                        .expect("network work must not hold the store lock")
                });
                remove(&dirs, &theme).unwrap();
            }
            release.send(()).unwrap();
            assert!(matches!(worker.join().unwrap(), Err(StoreError::Gone)));
            assert!(nothing_written(&dirs));
        }
    }

    #[test]
    fn disabled_updates_do_not_fetch_after_waiting_for_the_index_lock() {
        let server = Server::start();
        let catalog = server.catalog("test");
        let dirs = dirs("queued-disabled");
        let enabled = AtomicBool::new(true);
        run(async {
            let lock = INDEX_LOCK.lock().await;
            let mut pending = Box::pin(update(&dirs, &catalog, || enabled.load(Ordering::SeqCst)));
            std::future::poll_fn(|cx| {
                assert!(std::future::Future::poll(pending.as_mut(), cx).is_pending());
                std::task::Poll::Ready(())
            })
            .await;
            enabled.store(false, Ordering::SeqCst);
            drop(lock);
            assert!(pending.await.unwrap().is_empty());
        });
    }

    #[test]
    fn updates_recheck_removal_versions_and_settings_after_fetching_without_the_store_lock() {
        for action in ["remove", "newer", "disable"] {
            let server = Server::start();
            let catalog = server.catalog("test");
            let dirs = Arc::new(dirs(&format!("{action}-during-update")));
            let theme = fjord("test");
            install(&dirs, &theme, &entry("fjord", FJORD, 1), FJORD).unwrap();
            let v2 = FJORD.replace("#5e81ac", "#88c0d0");
            let v3 = FJORD.replace("#5e81ac", "#a3be8c");
            server.serve_index(&[entry("fjord", &v2, 2)]);
            let (entered, release) = server.delay("fjord.css", v2.into());
            let worker_dirs = dirs.clone();
            let enabled = Arc::new(AtomicBool::new(true));
            let worker_enabled = enabled.clone();
            let worker = std::thread::spawn(move || {
                run(update(&worker_dirs, &catalog, || {
                    worker_enabled.load(Ordering::SeqCst)
                }))
            });
            entered.recv_timeout(Duration::from_secs(5)).unwrap();
            {
                let _store = run(async {
                    tokio::time::timeout(Duration::from_secs(5), STORE_LOCK.lock())
                        .await
                        .expect("network work must not hold the store lock")
                });
                match action {
                    "remove" => remove(&dirs, &theme).unwrap(),
                    "newer" => install(&dirs, &theme, &entry("fjord", &v3, 3), &v3).unwrap(),
                    _ => enabled.store(false, Ordering::SeqCst),
                }
            }
            release.send(()).unwrap();
            assert!(worker.join().unwrap().unwrap().is_empty());
            if action == "remove" {
                assert!(!theme.path(&dirs.themes).exists());
            } else {
                assert_eq!(
                    std::fs::read_to_string(theme.path(&dirs.themes)).unwrap(),
                    if action == "newer" { &v3 } else { FJORD }
                );
            }
        }
    }

    #[test]
    fn mismatched_records_cannot_roll_back_installed_css() {
        let server = Server::start();
        let catalog = server.catalog("test");
        let dirs = dirs("record-mismatch");
        let theme = fjord("test");
        install(&dirs, &theme, &entry("fjord", FJORD, 1), FJORD).unwrap();
        let v3 = FJORD.replace("#5e81ac", "#a3be8c");
        // State left by a successful CSS replacement and failed record write.
        write_atomic(&theme.path(&dirs.themes), v3.as_bytes()).unwrap();
        server.serve_index(&[entry("fjord", FJORD, 2)]);
        server.serve("fjord.css", Reply::Ok(FJORD.into()));
        assert!(run(update(&dirs, &catalog, || true)).unwrap().is_empty());
        assert!(matches!(
            run(download(&dirs, &catalog, &theme)).unwrap(),
            Some(StoreError::Mismatch)
        ));
        assert_eq!(
            std::fs::read_to_string(theme.path(&dirs.themes)).unwrap(),
            v3
        );
        assert_eq!(Store::load(&dirs.themes).version(&theme), 1);
    }

    #[test]
    fn record_write_failure_keeps_install_successful_and_unrecorded_css_is_preserved() {
        let dirs = dirs("record-failure");
        let theme = fjord("test");
        std::fs::create_dir_all(dirs.themes.join(STORE_FILE)).unwrap();
        install(&dirs, &theme, &entry("fjord", FJORD, 3), FJORD).unwrap();
        assert!(matches!(
            install(&dirs, &theme, &entry("fjord", FJORD, 2), FJORD),
            Err(StoreError::Mismatch)
        ));
        assert_eq!(
            std::fs::read_to_string(theme.path(&dirs.themes)).unwrap(),
            FJORD
        );
    }

    #[test]
    fn reading_and_listing_catalog_css_only_migrates_names_in_memory() {
        let dirs = dirs("legacy");
        let theme = fjord("test");
        let legacy = FJORD.replace("--chatpane-", "--carrier-");
        install(&dirs, &theme, &entry("fjord", &legacy, 1), &legacy).unwrap();
        assert_eq!(
            read_catalog_theme(&theme.path(&dirs.themes)).unwrap(),
            FJORD
        );
        let catalog = Catalog::new("test", "Test", CHATPANE_CATALOG, "index.json").unwrap();
        assert_eq!(listed(&dirs, &[catalog]).0.len(), 1);
        assert_eq!(
            std::fs::read_to_string(theme.path(&dirs.themes)).unwrap(),
            legacy
        );
        assert_eq!(
            Store::load(&dirs.themes).themes[0].sha256,
            sha256_hex(legacy.as_bytes())
        );
    }

    #[test]
    fn a_theme_dropped_from_the_catalog_keeps_working() {
        let server = Server::start();
        let catalog = server.catalog("test");
        let dirs = dirs("dropped");
        server.serve_index(&[entry("fjord", FJORD, 1)]);
        server.serve("fjord.css", Reply::Ok(FJORD.into()));
        run(download(&dirs, &catalog, &fjord("test"))).unwrap();
        server.serve_index(&[]);
        age_index(&dirs, "test");
        assert!(run(update(&dirs, &catalog, || true)).unwrap().is_empty());
        assert!(fjord("test").path(&dirs.themes).is_file());
        let (downloaded, rest) = listed(&dirs, std::slice::from_ref(&catalog));
        assert_eq!(downloaded[0].id, "test:fjord");
        assert!(rest.is_empty());
        // Choosing it again needs no catalog.
        run(download(&dirs, &catalog, &fjord("test"))).unwrap();
    }

    #[test]
    fn offline_the_cached_index_lists_the_catalog_and_downloads_work() {
        let server = Server::start();
        let catalog = server.catalog("test");
        let dirs = dirs("offline");
        server.serve_index(&[entry("fjord", FJORD, 1), entry("sand", FJORD, 1)]);
        server.serve("fjord.css", Reply::Ok(FJORD.into()));
        run(download(&dirs, &catalog, &fjord("test"))).unwrap();

        // No listener can acquire port zero, even in a parallel test.
        let offline =
            Catalog::new("test", "Test", "http://127.0.0.1:0/themes/", "index.json").unwrap();
        let (downloaded, rest) = listed(&dirs, std::slice::from_ref(&offline));
        assert_eq!(downloaded[0].id, "test:fjord");
        assert_eq!(rest[0].id, "test:sand");
        assert!(!rest[0].downloaded && rest[0].available);
        run(download(&dirs, &offline, &fjord("test"))).unwrap();
        let sand = ThemeRef::parse("test:sand").unwrap();
        let error = run(download(&dirs, &offline, &sand)).unwrap_err();
        assert!(matches!(error, StoreError::Offline), "{error:?}");
        assert!(error.message(Some("Sand")).contains("internet connection"));
        age_index(&dirs, "test");
        assert!(matches!(
            run(update(&dirs, &offline, || true)),
            Err(StoreError::Offline)
        ));
    }

    #[test]
    fn catalogs_and_imported_themes_never_collide() {
        let one = Server::start();
        let two = Server::start();
        let dirs = dirs("collide");
        let other = FJORD.replace("Fjord", "Other Fjord");
        one.serve_index(&[entry("fjord", FJORD, 1)]);
        one.serve("fjord.css", Reply::Ok(FJORD.into()));
        two.serve_index(&[entry("fjord", &other, 1)]);
        two.serve("fjord.css", Reply::Ok(other.clone().into()));
        // An imported theme with the same file name.
        std::fs::create_dir_all(&dirs.themes).unwrap();
        std::fs::write(dirs.themes.join("fjord.css"), "imported").unwrap();

        let (a, b) = (one.catalog("one"), two.catalog("two"));
        run(download(&dirs, &a, &fjord("one"))).unwrap();
        run(download(&dirs, &b, &fjord("two"))).unwrap();
        assert_eq!(
            std::fs::read_to_string(fjord("one").path(&dirs.themes)).unwrap(),
            FJORD
        );
        assert_eq!(
            std::fs::read_to_string(fjord("two").path(&dirs.themes)).unwrap(),
            other
        );
        assert_eq!(
            std::fs::read_to_string(dirs.themes.join("fjord.css")).unwrap(),
            "imported"
        );
        assert_eq!(Store::load(&dirs.themes).themes.len(), 2);
        let (downloaded, _) = listed(&dirs, &[a, b]);
        let ids: Vec<_> = downloaded.iter().map(|info| info.id.as_str()).collect();
        assert_eq!(ids, ["one:fjord", "two:fjord"]);

        // Removing one leaves the other.
        remove(&dirs, &fjord("one")).unwrap();
        assert!(!fjord("one").path(&dirs.themes).exists());
        assert_eq!(Store::load(&dirs.themes).version(&fjord("two")), 1);
    }

    #[test]
    fn a_theme_needing_newer_hooks_is_listed_but_not_downloaded() {
        let server = Server::start();
        let catalog = server.catalog("test");
        let dirs = dirs("hooks");
        server.serve_index(&[CatalogEntry {
            hooks: THEME_HOOKS_VERSION + 1,
            ..entry("fjord", FJORD, 1)
        }]);
        server.serve("fjord.css", Reply::Ok(FJORD.into()));
        let error = run(download(&dirs, &catalog, &fjord("test"))).unwrap_err();
        assert!(matches!(error, StoreError::NeedsNewerApp), "{error:?}");
        let (_, rest) = listed(&dirs, &[catalog]);
        assert!(!rest[0].available);
        assert!(nothing_written(&dirs));
        // Gone from the catalog altogether.
        server.serve_index(&[]);
        let error = run(download(&dirs, &server.catalog("test"), &fjord("test"))).unwrap_err();
        assert!(matches!(error, StoreError::Gone), "{error:?}");
    }

    #[test]
    fn previews_are_fetched_once_and_must_be_png() {
        let server = Server::start();
        let catalog = server.catalog("test");
        let dirs = dirs("preview");
        server.serve_index(&[entry("fjord", FJORD, 1)]);
        server.serve("previews/fjord-dark.png", Reply::Ok(PNG.into()));
        run(index(&dirs, &Fetcher::new(&catalog).unwrap(), true)).unwrap();

        let url = run(preview(&dirs, &catalog, &fjord("test"), ThemeMode::Dark)).unwrap();
        assert!(url.unwrap().starts_with("data:image/png;base64,"));
        // Cached: the catalog isn't asked again.
        server.serve("previews/fjord-dark.png", Reply::Ok(b"gone".to_vec()));
        assert!(
            run(preview(&dirs, &catalog, &fjord("test"), ThemeMode::Dark))
                .unwrap()
                .is_some()
        );
        // No light screenshot in the index.
        assert!(
            run(preview(&dirs, &catalog, &fjord("test"), ThemeMode::Light))
                .unwrap()
                .is_none()
        );

        // A new version fetches again, and a file that isn't a PNG is refused.
        server.serve_index(&[entry("fjord", FJORD, 2)]);
        run(index(&dirs, &Fetcher::new(&catalog).unwrap(), true)).unwrap();
        assert!(run(preview(&dirs, &catalog, &fjord("test"), ThemeMode::Dark)).is_err());
        server.serve(
            "previews/fjord-dark.png",
            Reply::Ok(b"\x89PNG\r\n\x1a\nnot really".to_vec()),
        );
        assert!(run(preview(&dirs, &catalog, &fjord("test"), ThemeMode::Dark)).is_err());
        server.serve(
            "previews/fjord-dark.png",
            Reply::Stream(vec![0; 2 * 1024 * 1024]),
        );
        assert!(matches!(
            run(preview(&dirs, &catalog, &fjord("test"), ThemeMode::Dark)),
            Err(StoreError::TooLarge)
        ));
    }

    #[test]
    fn a_late_preview_keeps_newer_cached_versions() {
        let server = Server::start();
        let catalog = server.catalog("test");
        let dirs = Arc::new(dirs("late-preview"));
        server.serve_index(&[entry("fjord", FJORD, 1)]);
        run(index(&dirs, &Fetcher::new(&catalog).unwrap(), true)).unwrap();
        let (entered, release) = server.delay("previews/fjord-dark.png", PNG.into());
        let worker_dirs = dirs.clone();
        let worker = std::thread::spawn(move || {
            run(preview(
                &worker_dirs,
                &catalog,
                &fjord("test"),
                ThemeMode::Dark,
            ))
        });
        entered.recv_timeout(Duration::from_secs(5)).unwrap();
        let newer = dirs.previews(&fjord("test")).join("2-dark.png");
        write_atomic(&newer, PNG).unwrap();
        release.send(()).unwrap();
        assert!(worker.join().unwrap().unwrap().is_some());
        assert_eq!(std::fs::read(newer).unwrap(), PNG);
    }
}
