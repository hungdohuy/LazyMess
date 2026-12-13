//! Pinned chats (Ref #457): the conversations pinned to the top of the chat
//! list, per Facebook account, each with the name the chat list last showed.
//! The page asks for an account's pins, or changes one, with a signed
//! `chatpane:pinned-chats` request and gets the account's pins back signed;
//! a change sends the other Messenger windows `chatpane:pinned-chats-changed`
//! to ask again (inject/src/messenger/features/pinned-chats.ts).
//! Chats pinned in Messenger's phone apps show in the page too, and the page
//! can't unpin those, so an account also keeps the ids of the ones unpinned
//! on this computer (`hidden`).
//! They name conversations, so they live in their own file, which Log Out
//! deletes, rather than in settings.json.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{Listener, Manager};

const EVENT: &str = "chatpane:pinned-chats";
const CHANGED_EVENT: &str = "chatpane:pinned-chats-changed";
/// Pinned chats, in the config directory.
const STORE_FILE: &str = "pinned-chats.json";
const TEMP_PREFIX: &str = ".pinned-chats-";
/// Mirror `MAX_PINNED_CHATS` and `MAX_PINNED_NAME_CHARS` in
/// `inject/src/messenger/lib/pinned-chats.ts`.
const MAX_PINS: usize = 50;
const MAX_NAME_CHARS: usize = 60;
/// Mirror `MAX_HIDDEN_PINS` there. The oldest go first: the phone may have
/// unpinned them since, which this side never learns.
const MAX_HIDDEN: usize = 50;
/// Accounts kept, most recently saved last. The page names the account, so
/// this bounds what it can make LazyMess keep.
const MAX_ACCOUNTS: usize = 8;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Pin {
    id: String,
    name: String,
}

/// What one account keeps.
#[derive(Debug, Default, Clone, PartialEq, Serialize)]
struct Pins {
    pins: Vec<Pin>,
    /// Chats pinned on the phone that are unpinned on this computer.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    hidden: Vec<String>,
}

impl Pins {
    fn is_empty(&self) -> bool {
        self.pins.is_empty() && self.hidden.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct AccountPins {
    account: String,
    #[serde(flatten)]
    kept: Pins,
}

fn valid_thread_id(id: &str) -> bool {
    (1..=32).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit())
}

fn clean_name(name: &str) -> String {
    name.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_NAME_CHARS)
        .collect()
}

/// Pins from untrusted JSON: valid ids only, each once, in order, capped.
fn pins_from_value(value: &serde_json::Value) -> Vec<Pin> {
    let mut pins: Vec<Pin> = Vec::new();
    for item in value.as_array().into_iter().flatten() {
        if pins.len() >= MAX_PINS {
            break;
        }
        let Some(id) = item.get("id").and_then(|id| id.as_str()) else {
            continue;
        };
        if !valid_thread_id(id) || pins.iter().any(|pin| pin.id == id) {
            continue;
        }
        let name = item
            .get("name")
            .and_then(|name| name.as_str())
            .unwrap_or("");
        pins.push(Pin {
            id: id.to_owned(),
            name: clean_name(name),
        });
    }
    pins
}

/// Thread ids from untrusted JSON: valid ones only, each once, the newest kept.
fn hidden_from_value(value: &serde_json::Value) -> Vec<String> {
    let mut hidden: Vec<String> = Vec::new();
    for id in value.as_array().into_iter().flatten() {
        if let Some(id) = id.as_str()
            && valid_thread_id(id)
            && !hidden.iter().any(|kept| kept == id)
        {
            hidden.push(id.to_owned());
        }
    }
    let extra = hidden.len().saturating_sub(MAX_HIDDEN);
    hidden.drain(..extra);
    hidden
}

#[derive(Debug, Default, Clone)]
struct Store {
    accounts: Vec<AccountPins>,
}

impl Store {
    fn from_json(json: &[u8]) -> Self {
        let values: Vec<serde_json::Value> = serde_json::from_slice(json).unwrap_or_default();
        let mut store = Self::default();
        for value in values {
            if let Some(account) = value.get("account").and_then(|a| a.as_str())
                && crate::scheduled_send::valid_account(account)
            {
                let field = |name| value.get(name).unwrap_or(&serde_json::Value::Null);
                let kept = Pins {
                    pins: pins_from_value(field("pins")),
                    hidden: hidden_from_value(field("hidden")),
                };
                store.set(account, kept);
            }
        }
        store
    }

    fn get(&self, account: &str) -> Pins {
        self.accounts
            .iter()
            .find(|entry| entry.account == account)
            .map(|entry| entry.kept.clone())
            .unwrap_or_default()
    }

    /// Whether this changed anything.
    fn set(&mut self, account: &str, kept: Pins) -> bool {
        let position = self.accounts.iter().position(|e| e.account == account);
        if position.is_some_and(|index| self.accounts[index].kept == kept)
            || (position.is_none() && kept.is_empty())
        {
            return false;
        }
        if let Some(index) = position {
            self.accounts.remove(index);
        }
        if !kept.is_empty() {
            self.accounts.push(AccountPins {
                account: account.to_owned(),
                kept,
            });
            if self.accounts.len() > MAX_ACCOUNTS {
                self.accounts.remove(0);
            }
        }
        true
    }
}

fn save(path: &Path, store: &Store) -> Result<(), String> {
    let parent = path.parent().ok_or("No config directory")?;
    if store.accounts.is_empty() {
        return match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        };
    }
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let json = serde_json::to_vec(&store.accounts).map_err(|e| e.to_string())?;
    let temp = parent.join(format!("{TEMP_PREFIX}{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp)?;
        file.write_all(&json)?;
        file.sync_all()?;
        drop(file);
        crate::settings::replace_file(&temp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result.map_err(|e| e.to_string())
}

/// The store and any temporary file a crash left mid-save (Log Out; Ref #356).
pub(crate) fn account_files(dir: &Path) -> Vec<PathBuf> {
    let mut files = vec![dir.join(STORE_FILE)];
    if let Ok(entries) = std::fs::read_dir(dir) {
        files.extend(entries.flatten().map(|entry| entry.path()).filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(TEMP_PREFIX) && name.ends_with(".tmp"))
        }));
    }
    files
}

/// One change to an account's pins. Pages send changes rather than whole
/// lists, so changes from several windows, or racing a read, all land.
#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Change {
    Pin {
        id: String,
        name: String,
    },
    Unpin {
        id: String,
    },
    Rename {
        id: String,
        name: String,
    },
    /// Unpin, on this computer, a chat pinned on the phone, along with any
    /// pin made here.
    Hide {
        id: String,
    },
    Unhide {
        id: String,
    },
}

impl Change {
    /// `kept` with this change made, or None when it changes nothing.
    fn apply(&self, kept: &Pins) -> Option<Pins> {
        let (Change::Pin { id, .. }
        | Change::Unpin { id }
        | Change::Rename { id, .. }
        | Change::Hide { id }
        | Change::Unhide { id }) = self;
        let pins = &kept.pins;
        let index = pins.iter().position(|pin| &pin.id == id);
        let hidden = kept.hidden.iter().position(|kept| kept == id);
        let mut next = kept.clone();
        match (self, index) {
            (Change::Pin { name, .. }, None) if valid_thread_id(id) && pins.len() < MAX_PINS => {
                next.pins.push(Pin {
                    id: id.clone(),
                    name: clean_name(name),
                });
            }
            (Change::Unpin { .. }, Some(index)) => {
                next.pins.remove(index);
            }
            (Change::Rename { name, .. }, Some(index)) => {
                let name = clean_name(name);
                if name.is_empty() || name == pins[index].name {
                    return None;
                }
                next.pins[index].name = name;
            }
            // A pin made here goes too, even when another window hid the id first.
            (Change::Hide { .. }, _)
                if (hidden.is_none() || index.is_some()) && valid_thread_id(id) =>
            {
                next.pins.retain(|pin| &pin.id != id);
                if hidden.is_none() {
                    next.hidden.push(id.clone());
                    let extra = next.hidden.len().saturating_sub(MAX_HIDDEN);
                    next.hidden.drain(..extra);
                }
            }
            (Change::Unhide { .. }, _) if hidden.is_some() => {
                next.hidden.retain(|kept| kept != id);
            }
            _ => return None,
        }
        Some(next)
    }
}

#[derive(Deserialize)]
struct Request {
    /// The page's token for the signed reply.
    request: String,
    account: String,
    /// Absent to ask for the account's pins.
    #[serde(flatten)]
    change: Option<Change>,
}

struct PinnedChats {
    path: PathBuf,
    store: Store,
    /// Rises with every change, so a page can drop a snapshot older than the
    /// one it has.
    revision: u64,
}

impl PinnedChats {
    /// Publish changes only after they have been saved successfully.
    fn apply(&mut self, account: &str, change: &Change) -> Result<bool, String> {
        let Some(kept) = change.apply(&self.store.get(account)) else {
            return Ok(false);
        };
        let mut next = self.store.clone();
        if !next.set(account, kept) {
            return Ok(false);
        }
        save(&self.path, &next)?;
        self.store = next;
        self.revision += 1;
        Ok(true)
    }
}

/// Tell the other Messenger windows to ask again. It carries nothing, so a
/// page script faking it only causes a signed request.
fn announce_change(app: &tauri::AppHandle, except: &str) {
    let script = format!("window.dispatchEvent(new Event('{CHANGED_EVENT}'));");
    for (label, window) in app.webview_windows() {
        if label != except && crate::window::is_messenger_window_label(&label) {
            let _ = window.eval(&script);
        }
    }
}

pub(crate) fn install(app: &tauri::AppHandle) {
    let Ok(directory) = app.path().app_config_dir() else {
        return;
    };
    let path = directory.join(STORE_FILE);
    let store = std::fs::read(&path)
        .map(|json| Store::from_json(&json))
        .unwrap_or_default();
    app.manage(Mutex::new(PinnedChats {
        path,
        store,
        revision: 1,
    }));
    let handle = app.clone();
    app.listen_any(EVENT, move |event| {
        // Any script on a granted origin can emit this event, so only
        // LazyMess's signed requests are answered.
        let Ok(signed) = serde_json::from_str::<crate::SignedAction>(event.payload()) else {
            return;
        };
        let Some(label) = crate::signed_action_window(&handle, EVENT, &signed) else {
            return;
        };
        let Ok(request) = serde_json::from_str::<Request>(&signed.message) else {
            return;
        };
        if request.request.len() != 32
            || !request.request.bytes().all(|b| b.is_ascii_hexdigit())
            || !crate::scheduled_send::valid_account(&request.account)
        {
            return;
        }
        let handle = handle.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = handle.state::<Mutex<PinnedChats>>();
            // Answer under the lock, so snapshots leave in the order they were made.
            let mut pinned = state.lock().unwrap();
            let mut changed = false;
            if let Some(change) = request.change.as_ref() {
                match pinned.apply(&request.account, change) {
                    Ok(saved) => changed = saved,
                    Err(e) => log::error!("failed to save pinned chats: {e}"),
                }
            }
            let kept = pinned.store.get(&request.account);
            let data = serde_json::json!({
                "revision": pinned.revision,
                "pins": kept.pins,
                "hidden": kept.hidden,
            })
            .to_string();
            crate::send_data_result(&handle, &label, EVENT, &request.request, data);
            if changed {
                announce_change(&handle, &label);
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pin(id: &str, name: &str) -> Pin {
        Pin {
            id: id.into(),
            name: name.into(),
        }
    }

    fn kept(pins: Vec<Pin>) -> Pins {
        Pins {
            pins,
            hidden: vec![],
        }
    }

    #[test]
    fn untrusted_pins_are_cleaned_deduplicated_and_capped() {
        let pins = pins_from_value(&serde_json::json!([
            { "id": "12", "name": "  Ada \n Lovelace  " },
            { "id": "12", "name": "again" },
            { "id": "x1", "name": "bad id" },
            { "id": "34" },
            "junk",
            { "id": "56", "name": "n".repeat(200) },
        ]));
        assert_eq!(
            pins,
            vec![
                pin("12", "Ada Lovelace"),
                pin("34", ""),
                pin("56", &"n".repeat(MAX_NAME_CHARS))
            ]
        );
        let many: Vec<_> = (0..MAX_PINS + 5)
            .map(|i| serde_json::json!({ "id": i.to_string(), "name": "" }))
            .collect();
        assert_eq!(pins_from_value(&serde_json::json!(many)).len(), MAX_PINS);
        assert!(pins_from_value(&serde_json::json!({ "id": "1" })).is_empty());
    }

    #[test]
    fn changes_apply_to_the_stored_pins() {
        let change = |json: serde_json::Value| serde_json::from_value::<Change>(json).unwrap();
        let pins = kept(vec![pin("1", "Ada")]);
        let pinned = change(serde_json::json!({ "op": "pin", "id": "2", "name": " Grace " }))
            .apply(&pins)
            .unwrap();
        assert_eq!(pinned.pins, vec![pin("1", "Ada"), pin("2", "Grace")]);
        assert!(
            change(serde_json::json!({ "op": "pin", "id": "1", "name": "again" }))
                .apply(&pins)
                .is_none()
        );
        assert!(
            change(serde_json::json!({ "op": "pin", "id": "x", "name": "" }))
                .apply(&pins)
                .is_none()
        );
        let full = kept((0..MAX_PINS).map(|i| pin(&i.to_string(), "")).collect());
        assert!(
            change(serde_json::json!({ "op": "pin", "id": "999", "name": "" }))
                .apply(&full)
                .is_none()
        );
        assert_eq!(
            change(serde_json::json!({ "op": "unpin", "id": "1" })).apply(&pins),
            Some(kept(vec![]))
        );
        assert!(
            change(serde_json::json!({ "op": "unpin", "id": "2" }))
                .apply(&pins)
                .is_none()
        );
        assert_eq!(
            change(serde_json::json!({ "op": "rename", "id": "1", "name": "Ada L" })).apply(&pins),
            Some(kept(vec![pin("1", "Ada L")]))
        );
        assert!(
            change(serde_json::json!({ "op": "rename", "id": "1", "name": "  " }))
                .apply(&pins)
                .is_none()
        );
        // A chat pinned on the phone is hidden here, and shown again.
        let hide = change(serde_json::json!({ "op": "hide", "id": "7" }));
        let hidden = hide.apply(&pins).unwrap();
        assert_eq!(hidden.hidden, ["7"]);
        assert_eq!(hidden.pins, pins.pins);
        assert!(hide.apply(&hidden).is_none());
        let both = change(serde_json::json!({ "op": "hide", "id": "1" }))
            .apply(&pins)
            .unwrap();
        assert!(both.pins.is_empty());
        assert_eq!(both.hidden, ["1"]);
        let mut already = pins.clone();
        already.hidden = vec!["1".into()];
        let both = change(serde_json::json!({ "op": "hide", "id": "1" }))
            .apply(&already)
            .unwrap();
        assert!(both.pins.is_empty());
        assert_eq!(both.hidden, ["1"]);
        assert!(
            change(serde_json::json!({ "op": "hide", "id": "x" }))
                .apply(&pins)
                .is_none()
        );
        let unhide = change(serde_json::json!({ "op": "unhide", "id": "7" }));
        assert_eq!(unhide.apply(&hidden), Some(pins.clone()));
        assert!(unhide.apply(&pins).is_none());
        let mut many = pins.clone();
        many.hidden = (100..100 + MAX_HIDDEN).map(|i| i.to_string()).collect();
        let capped = hide.apply(&many).unwrap().hidden;
        assert_eq!(capped.len(), MAX_HIDDEN);
        assert_eq!(capped.first().unwrap(), "101");
        assert_eq!(capped.last().unwrap(), "7");
        // A read carries no change.
        let read: Request =
            serde_json::from_value(serde_json::json!({ "request": "r", "account": "1" })).unwrap();
        assert!(read.change.is_none());
    }

    #[test]
    fn saving_an_account_moves_it_last_and_drops_empty_and_oldest() {
        let mut store = Store::default();
        assert!(!store.set("1", kept(vec![])));
        assert!(store.set("1", kept(vec![pin("10", "a")])));
        assert!(!store.set("1", kept(vec![pin("10", "a")])));
        assert!(store.set("2", kept(vec![pin("20", "b")])));
        assert!(store.set("1", kept(vec![pin("11", "c")])));
        let order: Vec<_> = store.accounts.iter().map(|e| e.account.as_str()).collect();
        assert_eq!(order, ["2", "1"]);
        assert!(store.set("2", kept(vec![])));
        assert!(store.get("2").is_empty());
        for account in 100..100 + MAX_ACCOUNTS {
            store.set(&account.to_string(), kept(vec![pin("1", "")]));
        }
        assert_eq!(store.accounts.len(), MAX_ACCOUNTS);
        assert!(store.get("1").is_empty(), "the oldest account was dropped");
    }

    #[test]
    fn store_round_trips_and_rejects_bad_accounts() {
        let mut store = Store::default();
        store.set("123", kept(vec![pin("10", "Ada")]));
        let json = serde_json::to_vec(&store.accounts).unwrap();
        assert_eq!(
            Store::from_json(&json).get("123").pins,
            vec![pin("10", "Ada")]
        );
        // An account with only hidden phone pins is kept too.
        let only_hidden = br#"[{"account":"9","pins":[],"hidden":["4","x","4"]}]"#;
        let read = Store::from_json(only_hidden);
        assert_eq!(read.get("9").hidden, ["4"]);
        let json = serde_json::to_vec(&read.accounts).unwrap();
        assert_eq!(Store::from_json(&json).accounts, read.accounts);
        let hostile = br#"[{"account":"me","pins":[{"id":"1","name":"x"}]},{"account":"5"}]"#;
        assert!(Store::from_json(hostile).accounts.is_empty());
        assert!(Store::from_json(b"not json").accounts.is_empty());
    }

    #[test]
    fn failed_save_keeps_the_snapshot_and_allows_retry() {
        let dir = std::env::temp_dir().join(format!("chatpane-pins-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        // A file in place of the config directory makes saving fail on every platform.
        let parent = dir.join("config");
        std::fs::write(&parent, b"blocked").unwrap();
        let mut pinned = PinnedChats {
            path: parent.join(STORE_FILE),
            store: Store::default(),
            revision: 1,
        };
        for account in 1..=MAX_ACCOUNTS {
            pinned
                .store
                .set(&account.to_string(), kept(vec![pin("10", "Ada")]));
        }
        let previous = pinned.store.accounts.clone();
        let change = Change::Pin {
            id: "20".into(),
            name: "Grace".into(),
        };
        assert!(pinned.apply("123", &change).is_err());
        assert_eq!(pinned.store.accounts, previous);
        assert_eq!(pinned.revision, 1);

        std::fs::remove_file(&parent).unwrap();
        assert!(pinned.apply("123", &change).unwrap());
        assert_eq!(pinned.store.get("123").pins, vec![pin("20", "Grace")]);
        assert_eq!(pinned.revision, 2);
        assert_eq!(
            Store::from_json(&std::fs::read(&pinned.path).unwrap()).accounts,
            pinned.store.accounts
        );
        assert!(!pinned.apply("123", &change).unwrap());
        assert_eq!(pinned.revision, 2);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn saving_writes_the_file_and_removes_it_when_empty() {
        let dir = std::env::temp_dir().join(format!("chatpane-pins-{}", uuid::Uuid::new_v4()));
        let path = dir.join(STORE_FILE);
        let mut store = Store::default();
        store.set("123", kept(vec![pin("10", "Ada")]));
        save(&path, &store).unwrap();
        assert_eq!(
            Store::from_json(&std::fs::read(&path).unwrap()).get("123"),
            kept(vec![pin("10", "Ada")])
        );
        assert_eq!(account_files(&dir), vec![path.clone()]);
        store.set("123", kept(vec![]));
        save(&path, &store).unwrap();
        assert!(!path.exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
