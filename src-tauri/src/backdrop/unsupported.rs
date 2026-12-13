//! Systems LazyMess has no backdrop for: windows stay solid, and Settings
//! says so.

use tauri::WebviewWindow;

use super::{Apply, Effect, Unavailable};

pub(super) fn offer() -> Result<&'static [Effect], Unavailable> {
    Err(Unavailable::Unsupported)
}

pub(super) fn apply(_window: &WebviewWindow, _effect: Effect) -> Result<Apply, String> {
    Err("no backdrop on this system".into())
}

pub(super) fn clear(_window: &WebviewWindow) {}

pub(super) fn init(_app: &tauri::AppHandle) {}
