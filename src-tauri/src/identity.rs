//! LazyMess's identifier, and the move away from the ones it had before.
//!
//! Every OS keeps an app's data in folders named after its identifier: the
//! settings, themes and logs, and the webview's Facebook login and
//! encrypted-chat keys. LazyMess was Chatpane (`app.chatpane.Chatpane`), and
//! before that Carrier (`io.github.kristofferr.carrier`). The first launch as
//! LazyMess stops the previous app if it is still running, then moves its
//! folders to LazyMess's names before anything reads or creates them, along
//! with its log files and, on macOS, its preferences. Chatpane's data is
//! taken when there is any, else Carrier's. When a folder can't be moved,
//! that launch runs on the previous app's folders instead and the next one
//! tries again.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

/// `identifier` in tauri.conf.json, for code that runs before the app is built.
pub(crate) const IDENTIFIER: &str = "app.lazymess.LazyMess";
/// Chatpane's identifier: the app LazyMess was.
pub(crate) const PREVIOUS: &str = "app.chatpane.Chatpane";
/// Carrier's identifier: the app Chatpane was.
pub(crate) const CARRIER: &str = "io.github.kristofferr.carrier";
/// The names the previous apps' log files start with.
const PREVIOUS_LOG_NAMES: [&str; 2] = ["Chatpane", "Carrier"];

static MOVED: AtomicBool = AtomicBool::new(false);
static ON_PREVIOUS: AtomicBool = AtomicBool::new(false);
static REPORT: Mutex<Vec<Result<String, String>>> = Mutex::new(Vec::new());
static SOURCE: std::sync::OnceLock<&'static str> = std::sync::OnceLock::new();

/// The identifier whose data moves to LazyMess: Chatpane's when it left any
/// folder, else Carrier's when it did, else Chatpane's.
fn source() -> &'static str {
    SOURCE.get_or_init(|| {
        [PREVIOUS, CARRIER]
            .into_iter()
            .find(|id| {
                folders_from(id)
                    .iter()
                    .any(|(old, _)| old.symlink_metadata().is_ok())
            })
            .unwrap_or(PREVIOUS)
    })
}

/// Move the previous app's data folders to LazyMess's. Runs before anything
/// else opens them; [`log_report`] logs the outcome once logging is set up.
pub(crate) fn migrate() {
    let folders = folders();
    // Only when something will move: a previous app still used beside an
    // already moved LazyMess keeps running.
    if folders
        .iter()
        .any(|(old, new)| old.symlink_metadata().is_ok() && new.symlink_metadata().is_err())
    {
        stop_previous_app();
        let mut report = REPORT.lock().unwrap();
        match move_all(&folders) {
            Ok(moved) => {
                MOVED.store(!moved.is_empty(), Ordering::Relaxed);
                report.extend(moved.into_iter().map(Ok));
            }
            Err(failure) => {
                ON_PREVIOUS.store(true, Ordering::Relaxed);
                report.push(Err(format!(
                    "{failure}; using {}'s folders this time",
                    source()
                )));
                return;
            }
        }
    }
    // Also when an earlier launch moved the folders: 3.1.0 moved them without
    // these.
    for (_, new) in &folders {
        rename_logs(new);
    }
    #[cfg(target_os = "macos")]
    move_preferences();
}

/// The previous apps' log files are named after them, so log rotation, which
/// only touches LazyMess's, would keep them forever: they continue as
/// LazyMess's.
fn rename_logs(folder: &Path) {
    // The log folder is the identifier's folder on macOS and its `logs`
    // folder elsewhere.
    for dir in [folder.to_path_buf(), folder.join("logs")] {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(rest) = name.to_str().and_then(|name| {
                PREVIOUS_LOG_NAMES
                    .iter()
                    .find_map(|prefix| name.strip_prefix(prefix))
            }) else {
                continue;
            };
            let to = dir.join(format!("LazyMess{rest}"));
            if rest.ends_with(".log") && to.symlink_metadata().is_err() {
                let _ = std::fs::rename(entry.path(), to);
            }
        }
    }
}

/// Move the previous app's preferences, such as the folder a file dialog last
/// showed, into LazyMess's. Values LazyMess already has win.
#[cfg(target_os = "macos")]
fn move_preferences() {
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSMutableDictionary, NSString, NSUserDefaults};

    let defaults = NSUserDefaults::standardUserDefaults();
    let previous = NSString::from_str(source());
    let Some(carrier) = defaults.persistentDomainForName(&previous) else {
        return;
    };
    let current = NSString::from_str(IDENTIFIER);
    let merged = NSMutableDictionary::<NSString, AnyObject>::dictionaryWithDictionary(&carrier);
    if let Some(own) = defaults.persistentDomainForName(&current) {
        merged.addEntriesFromDictionary(&own);
    }
    // SAFETY: both dictionaries come from the defaults system, keyed by strings.
    unsafe { defaults.setPersistentDomain_forName(&merged, &current) };
    defaults.removePersistentDomainForName(&previous);
}

/// Move every folder, or none: after a failure, what already moved goes
/// back, so the previous app's data stays whole and LazyMess has no folders
/// that would stop the next try.
fn move_all(folders: &[(PathBuf, PathBuf)]) -> Result<Vec<String>, String> {
    let mut moved = Vec::new();
    for (old, new) in folders {
        match move_folder(old, new) {
            Ok(true) => moved.push((old, new)),
            Ok(false) => {}
            Err(error) => {
                for (old, new) in moved {
                    let _ = std::fs::rename(new, old);
                }
                return Err(format!(
                    "couldn't move {} to {}: {error}",
                    old.display(),
                    new.display()
                ));
            }
        }
    }
    Ok(moved
        .into_iter()
        .map(|(old, new)| format!("moved {} to {}", old.display(), new.display()))
        .collect())
}

/// The identifier whose folders this launch uses: LazyMess's, or the
/// previous app's when its data couldn't be moved.
pub(crate) fn current() -> &'static str {
    if ON_PREVIOUS.load(Ordering::Relaxed) {
        source()
    } else {
        IDENTIFIER
    }
}

pub(crate) fn log_report() {
    for line in REPORT.lock().unwrap().drain(..) {
        match line {
            Ok(line) => log::info!("{line}"),
            Err(line) => log::warn!("{line}"),
        }
    }
}

/// Whether this launch moved the previous app's data, true once: the macOS login item
/// then has to be registered again under the new identifier.
#[cfg(any(target_os = "macos", test))]
pub(crate) fn take_moved() -> bool {
    MOVED.swap(false, Ordering::Relaxed)
}

/// Move `old` to `new`, unless LazyMess already has its own `new`.
fn move_folder(old: &Path, new: &Path) -> std::io::Result<bool> {
    if old.symlink_metadata().is_err() || new.symlink_metadata().is_ok() {
        return Ok(false);
    }
    if let Some(parent) = new.parent() {
        std::fs::create_dir_all(parent)?;
    }
    // The previous app's WebView2 can hold its files for a moment after it exits.
    let mut attempts = if cfg!(windows) { 25 } else { 1 };
    loop {
        attempts -= 1;
        match std::fs::rename(old, new) {
            Ok(()) => return Ok(true),
            Err(error) if attempts == 0 => return Err(error),
            Err(_) => std::thread::sleep(Duration::from_millis(200)),
        }
    }
}

/// The previous app's data folders, and LazyMess's names for them.
fn folders() -> Vec<(PathBuf, PathBuf)> {
    folders_from(source())
}

/// `previous`'s data folders, and LazyMess's names for them.
fn folders_from(previous: &str) -> Vec<(PathBuf, PathBuf)> {
    let mut folders: Vec<_> = bases()
        .into_iter()
        .map(|base| (base.join(previous), base.join(IDENTIFIER)))
        .collect();
    // WebKit's cookie files are named after the identifier too.
    #[cfg(target_os = "macos")]
    if let Some(home) = home() {
        for dir in ["Library/HTTPStorages", "Library/Cookies"] {
            let dir = home.join(dir);
            folders.push((
                dir.join(format!("{previous}.binarycookies")),
                dir.join(format!("{IDENTIFIER}.binarycookies")),
            ));
        }
    }
    folders.sort();
    folders.dedup();
    folders
}

/// The folders that hold one folder per app, named after its identifier.
fn bases() -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let dirs = [
            "Application Support",
            "Caches",
            "Logs",
            "WebKit",
            "HTTPStorages",
        ];
        home()
            .map(|home| dirs.map(|dir| home.join("Library").join(dir)).to_vec())
            .unwrap_or_default()
    }
    #[cfg(target_os = "windows")]
    {
        ["APPDATA", "LOCALAPPDATA"]
            .into_iter()
            .filter_map(std::env::var_os)
            .map(PathBuf::from)
            .collect()
    }
    #[cfg(target_os = "linux")]
    {
        let home = home();
        [
            ("XDG_CONFIG_HOME", ".config"),
            ("XDG_DATA_HOME", ".local/share"),
            ("XDG_CACHE_HOME", ".cache"),
        ]
        .into_iter()
        .filter_map(|(variable, fallback)| {
            std::env::var_os(variable)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .or_else(|| home.as_ref().map(|home| home.join(fallback)))
        })
        .collect()
    }
}

#[cfg(unix)]
fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

/// Stop the previous app if it is still running, so the two never share a
/// data folder: a Linux package upgrade or Homebrew can leave it open.
#[cfg(target_os = "macos")]
fn stop_previous_app() {
    use objc2_app_kit::NSRunningApplication;
    use objc2_foundation::NSString;

    let apps = NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(
        source(),
    ));
    for app in apps.iter() {
        let pid = app.processIdentifier();
        // Ask it to quit; force it when it doesn't.
        if !app.terminate() || !exited(pid) {
            app.forceTerminate();
            exited(pid);
        }
    }
}

#[cfg(target_os = "linux")]
fn stop_previous_app() {
    // Its single-instance plugin owns this D-Bus name while it runs.
    let pid = (|| {
        let connection = zbus::blocking::Connection::session().ok()?;
        let name = zbus::names::BusName::try_from(format!("{}.SingleInstance", source())).ok()?;
        let pid = zbus::blocking::fdo::DBusProxy::new(&connection)
            .ok()?
            .get_connection_unix_process_id(name)
            .ok()?;
        libc::pid_t::try_from(pid).ok().filter(|pid| *pid > 0)
    })();
    let Some(pid) = pid else { return };
    // SAFETY: plain signals to the process that owns the previous app's D-Bus name.
    unsafe { libc::kill(pid, libc::SIGTERM) };
    if !exited(pid) {
        unsafe { libc::kill(pid, libc::SIGKILL) };
        exited(pid);
    }
}

#[cfg(target_os = "windows")]
fn stop_previous_app() {}

/// Wait up to five seconds for `pid` to exit.
#[cfg(unix)]
fn exited(pid: libc::pid_t) -> bool {
    if pid <= 0 {
        return true;
    }
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    // SAFETY: signal 0 only checks whether the process still exists.
    while unsafe { libc::kill(pid, 0) } == 0 {
        if std::time::Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifier_matches_the_tauri_config() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], IDENTIFIER);
    }

    #[test]
    fn a_folder_moves_only_where_lazymess_has_none() {
        let root = std::env::temp_dir().join(format!("chatpane-identity-{}", std::process::id()));
        let (old, new) = (root.join(PREVIOUS), root.join(IDENTIFIER));
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("settings.json"), "{}").unwrap();

        assert!(move_folder(&old, &new).unwrap());
        assert!(!old.exists());
        assert_eq!(
            std::fs::read_to_string(new.join("settings.json")).unwrap(),
            "{}"
        );
        // Nothing left to move.
        assert!(!move_folder(&old, &new).unwrap());

        // LazyMess's own folder wins over a previous folder that reappears.
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("settings.json"), "old").unwrap();
        assert!(!move_folder(&old, &new).unwrap());
        assert_eq!(
            std::fs::read_to_string(new.join("settings.json")).unwrap(),
            "{}"
        );
        assert!(old.exists());

        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_failed_move_puts_back_what_moved() {
        let root = std::env::temp_dir().join(format!("chatpane-move-all-{}", std::process::id()));
        let config = (
            root.join("config").join(PREVIOUS),
            root.join("config").join(IDENTIFIER),
        );
        std::fs::create_dir_all(&config.0).unwrap();
        // The second destination can't be created: its parent is a file.
        let data = (
            root.join("data").join(PREVIOUS),
            root.join("blocked").join(IDENTIFIER),
        );
        std::fs::create_dir_all(&data.0).unwrap();
        std::fs::write(root.join("blocked"), "").unwrap();

        assert!(move_all(&[config.clone(), data.clone()]).is_err());
        assert!(config.0.exists() && !config.1.exists());
        assert!(data.0.exists());

        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn previous_logs_continue_as_lazymess() {
        let root = std::env::temp_dir().join(format!("chatpane-logs-{}", std::process::id()));
        let logs = root.join("logs");
        std::fs::create_dir_all(&logs).unwrap();
        std::fs::write(logs.join("Carrier.log"), "current").unwrap();
        std::fs::write(logs.join("Carrier_2026-11-01_10-00-00.log"), "rotated").unwrap();
        std::fs::write(logs.join("Carrier.txt"), "").unwrap();
        // macOS keeps the log directly in the identifier's folder.
        std::fs::write(root.join("Carrier.log"), "mac").unwrap();
        std::fs::write(root.join("LazyMess.log"), "own").unwrap();
        std::fs::write(logs.join("Chatpane_2026-12-01_10-00-00.log"), "chatpane").unwrap();

        rename_logs(&root);

        let read = |path: PathBuf| std::fs::read_to_string(path).unwrap();
        assert_eq!(read(logs.join("LazyMess.log")), "current");
        assert_eq!(
            read(logs.join("LazyMess_2026-11-01_10-00-00.log")),
            "rotated"
        );
        assert_eq!(
            read(logs.join("LazyMess_2026-12-01_10-00-00.log")),
            "chatpane"
        );
        assert!(logs.join("Carrier.txt").exists());
        // An existing LazyMess log is never replaced.
        assert_eq!(read(root.join("LazyMess.log")), "own");
        assert!(root.join("Carrier.log").exists());

        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn every_folder_pairs_a_previous_app_with_lazymess() {
        for previous in [PREVIOUS, CARRIER] {
            for (old, new) in folders_from(previous) {
                let (old, new) = (old.to_string_lossy(), new.to_string_lossy());
                assert!(old.contains(previous), "{old}");
                assert_eq!(old.replace(previous, IDENTIFIER), new);
            }
        }
        assert!(!take_moved());
    }
}
