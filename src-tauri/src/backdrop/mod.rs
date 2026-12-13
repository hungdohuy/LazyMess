//! Translucent windows (#533): the system's backdrop behind a translucent
//! theme.
//!
//! A theme only says that it has a translucent design (`translucent: yes`,
//! themes.rs), and Settings → Translucent window turns it on. This module
//! picks the native effect, puts it behind each Messenger window, and tells
//! the page and Settings:
//!
//! | System      | Effect                                      | Page hint |
//! |-------------|---------------------------------------------|-----------|
//! | Windows 11  | Mica, Mica Alt or Acrylic (Settings' pick)  | `wallpaper` for Mica and Mica Alt, else `blur` |
//! | Windows 10  | Acrylic                                     | `blur` |
//! | macOS 26+   | Liquid Glass (vibrancy on macOS 11 to 15)   | `blur` |
//! | Wayland     | Compositor blur                             | `blur` |
//!
//! Fail safe: a window turns transparent only once its effect is confirmed,
//! and its page gets the hint (`html[data-chatpane-translucent]`) only then,
//! so anything that fails renders the solid theme, and Settings says why.
//! Only Messenger windows (`main`, `win-*`) are ever translucent: never
//! Settings or the windows Messenger opens (calls).
//!
//! Each platform module offers the same four functions: `offer` (what the
//! system can show now, or why not), `apply` and `clear` (on the main thread;
//! `apply` reports whether the effect took), and `init` (watch for system
//! changes and call [`sync`]).

use std::sync::Mutex;

use serde::Serialize;
use tauri::{Emitter, Manager, WebviewWindow};

use crate::settings::{AppState, Settings, WindowEffect};

#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "windows.rs"]
mod platform;
#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
#[path = "unsupported.rs"]
mod platform;

/// Linux: the base a translucent window paints under its page follows the
/// light or dark choice.
#[cfg(target_os = "linux")]
pub(crate) fn set_tint(window: &WebviewWindow, dark: bool) {
    platform::set_tint(window, dark);
}

/// A native backdrop.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(dead_code, reason = "each system makes some of them")]
pub(crate) enum Effect {
    /// Windows 11: the tinted wallpaper.
    Mica,
    /// Windows 11: Mica with a stronger tint ("tabbed").
    MicaAlt,
    /// Windows: the windows behind, blurred.
    Acrylic,
    /// macOS: Liquid Glass, or the vibrancy material before macOS 26.
    Glass,
    /// Linux: the compositor blurs what is behind the window.
    Blur,
}

/// Only a confirmed native effect may make a window transparent.
#[allow(dead_code, reason = "some systems never defer applying an effect")]
pub(super) enum Apply {
    Confirmed,
    Deferred,
}

impl Effect {
    fn hint(self) -> Hint {
        match self {
            Self::Mica | Self::MicaAlt => Hint::Wallpaper,
            Self::Acrylic | Self::Glass | Self::Blur => Hint::Blur,
        }
    }

    fn chosen(choice: WindowEffect) -> Self {
        match choice {
            WindowEffect::Mica => Self::Mica,
            WindowEffect::MicaAlt => Self::MicaAlt,
            WindowEffect::Acrylic => Self::Acrylic,
        }
    }

    /// The Settings choice this effect is, if the user can pick it.
    fn choice(self) -> Option<WindowEffect> {
        match self {
            Self::Mica => Some(WindowEffect::Mica),
            Self::MicaAlt => Some(WindowEffect::MicaAlt),
            Self::Acrylic => Some(WindowEffect::Acrylic),
            Self::Glass | Self::Blur => None,
        }
    }
}

/// What a theme can adapt to: whether other windows show through
/// (`blur`), or only the tinted wallpaper (`wallpaper`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Hint {
    Wallpaper,
    Blur,
}

/// The appearance payload's `translucent` field (themes.rs): present only
/// while the window's effect is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub(crate) struct PageBackdrop {
    pub(crate) hint: Hint,
}

/// Why Messenger windows can't be translucent on this system right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BackdropUnavailable"))]
#[serde(rename_all = "snake_case")]
#[allow(dead_code, reason = "each system has some of these reasons")]
pub(crate) enum Unavailable {
    /// LazyMess has no backdrop for this system yet.
    Unsupported,
    /// The system is too old (macOS 10.15, Windows 10 before version 1809).
    SystemTooOld,
    /// The system's transparency is off: Reduce transparency on macOS,
    /// Transparency effects or energy saver on Windows.
    TransparencyOff,
    /// An X11 session: only Wayland compositors blur on request.
    X11,
    /// The Wayland compositor can't blur behind windows.
    NoBlur,
    /// The effect didn't apply (the log says why).
    Failed,
}

/// What Settings shows for the Translucent window switch: whether this system
/// can show it, the effects to pick from, and whether it is on right now.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub(crate) struct BackdropStatus {
    /// Why the switch can't make windows translucent here; None when it can.
    pub(crate) unavailable: Option<Unavailable>,
    /// The effects Settings offers a choice between (Windows), best first.
    /// Empty where the system has a single effect.
    pub(crate) effects: Vec<WindowEffect>,
    /// Whether Messenger windows are translucent now.
    pub(crate) active: bool,
}

/// The event that brings Settings a changed [`BackdropStatus`].
pub(crate) const STATUS_EVENT: &str = "chatpane:backdrop";

/// The effect Messenger windows get, if any: the switch is on, the selected
/// theme is translucent in the current light or dark mode, and the system
/// offers an effect. The user's pick wins when the system offers it.
pub(crate) fn decide(
    switch: bool,
    theme_translucent: bool,
    offer: Result<&[Effect], Unavailable>,
    pick: WindowEffect,
) -> Option<Effect> {
    if !switch || !theme_translucent {
        return None;
    }
    let offered = offer.ok()?;
    let chosen = Effect::chosen(pick);
    offered
        .contains(&chosen)
        .then_some(chosen)
        .or_else(|| offered.first().copied())
}

struct State {
    /// The effect Messenger windows should have.
    want: Option<Effect>,
    /// The effect that failed to apply, so windows stay solid and Settings
    /// says so until the decision changes.
    failed: Option<Effect>,
    /// Effects confirmed on windows, by label.
    applied: Vec<(String, Effect)>,
    /// What Settings was last told.
    published: Option<BackdropStatus>,
}

static STATE: Mutex<State> = Mutex::new(State {
    want: None,
    failed: None,
    applied: Vec::new(),
    published: None,
});

/// Serializes [`sync`]: each pass reads the settings it decides from while
/// holding it, so the last pass always decides from the latest settings.
static SYNC: Mutex<()> = Mutex::new(());

fn applied(state: &State, label: &str) -> Option<Effect> {
    state
        .applied
        .iter()
        .find(|(window, _)| window == label)
        .map(|(_, effect)| *effect)
}

fn set_applied(state: &mut State, label: &str, effect: Option<Effect>) {
    state.applied.retain(|(window, _)| window != label);
    if let Some(effect) = effect {
        state.applied.push((label.to_string(), effect));
    }
}

/// The hint a Messenger window being built should get, for its local loading
/// and connectivity pages (`window.__CHATPANE_TRANSLUCENT__`), which read it
/// once as they load. The window itself stays solid until its effect is
/// confirmed, so a page that goes clear early shows the solid splash color.
pub(crate) fn expected_page_backdrop() -> Option<PageBackdrop> {
    let state = STATE.lock().unwrap();
    state
        .want
        .filter(|want| state.failed != Some(*want))
        .map(|effect| PageBackdrop {
            hint: effect.hint(),
        })
}

/// Whether this window's backdrop is on, so its background is clear.
pub(crate) fn is_active(label: &str) -> bool {
    applied(&STATE.lock().unwrap(), label).is_some()
}

/// The page's hint for this window (see [`PageBackdrop`]).
pub(crate) fn page_backdrop(label: &str) -> Option<PageBackdrop> {
    applied(&STATE.lock().unwrap(), label).map(|effect| PageBackdrop {
        hint: effect.hint(),
    })
}

/// Start watching the system for changes to what it can show, and decide
/// before the first window is built (see [`expected_page_backdrop`]). Main
/// thread, once.
pub(crate) fn init(app: &tauri::AppHandle) {
    platform::init(app);
    let _serial = SYNC.lock().unwrap();
    decide_now(app);
}

/// Decide from the current settings, theme and system. Hold [`SYNC`].
fn decide_now(app: &tauri::AppHandle) {
    let settings = app.state::<AppState>().settings.lock().unwrap().clone();
    // Reading the theme costs a file read and maybe a light/dark lookup, so
    // only while the switch is on.
    let theme_translucent =
        settings.translucent_window && crate::themes::selected_theme_translucent(app, &settings);
    let want = decide(
        settings.translucent_window,
        theme_translucent,
        platform::offer(),
        settings.window_effect,
    );
    let mut state = STATE.lock().unwrap();
    if state.want != want {
        log::info!("backdrop: Messenger windows get {want:?}");
        state.want = want;
        state.failed = None;
    }
}

/// Decide again and bring every Messenger window in line: after a settings,
/// theme or light/dark change, or a system change the platform reports. Any
/// thread; the native work runs on the main thread.
pub(crate) fn sync(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _serial = SYNC.lock().unwrap();
        decide_now(&app);
        for (label, window) in app.webview_windows() {
            if crate::window::is_messenger_window_label(&label) {
                schedule(window);
            }
        }
        // On the main thread, after those, so Settings never gets an older
        // status last.
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || publish(&handle));
    });
}

/// A Messenger window was built, solid: it gets the effect once it is
/// confirmed. A rebuilt window reuses the label of the one it replaced, whose
/// effect is forgotten when it is destroyed, in the same main-thread dispatch
/// that frees the label.
pub(crate) fn window_created(window: &WebviewWindow) {
    set_applied(&mut STATE.lock().unwrap(), window.label(), None);
    let label = window.label().to_string();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            set_applied(&mut STATE.lock().unwrap(), &label, None);
        }
    });
    schedule(window.clone());
}

fn schedule(window: WebviewWindow) {
    let target = window.clone();
    if let Err(error) = window.run_on_main_thread(move || reconcile(&target)) {
        log::warn!("backdrop: could not reach {}: {error}", window.label());
    }
}

/// GTK replaced or dropped the native surface; its old confirmation no
/// longer applies. A hidden window stays solid until mapping can confirm it.
#[cfg(target_os = "linux")]
fn surface_changed(window: &WebviewWindow) {
    // The idle callback may belong to a destroyed window whose label has
    // already been reused. Check the original dispatcher before touching it.
    if window.is_visible().is_err() {
        return;
    }
    if is_active(window.label()) {
        set_applied(&mut STATE.lock().unwrap(), window.label(), None);
        let settings = window.state::<AppState>().settings.lock().unwrap().clone();
        show_change(window, &settings);
    }
    platform::clear(window);
    reconcile(window);
    publish(window.app_handle());
}

/// Bring one window in line with the decision. Main thread.
///
/// On: the effect goes on behind the still-solid window, and only once it is
/// confirmed does the window turn clear and the page get its hint. Off: the
/// page goes solid first, then the window, then the effect goes.
fn reconcile(window: &WebviewWindow) {
    let label = window.label();
    // A rebuilt window reuses the label of the one it replaced, which is gone.
    if !crate::window::is_messenger_window_label(label) || window.is_visible().is_err() {
        return;
    }
    let (want, have) = {
        let state = STATE.lock().unwrap();
        let want = state.want.filter(|want| state.failed != Some(*want));
        (want, applied(&state, label))
    };
    if want == have {
        return;
    }
    let settings = window.state::<AppState>().settings.lock().unwrap().clone();
    if let Some(effect) = have {
        set_applied(&mut STATE.lock().unwrap(), label, None);
        show_change(window, &settings);
        platform::clear(window);
        log::info!("backdrop: {effect:?} off in {label}");
    }
    if let Some(effect) = want {
        match platform::apply(window, effect) {
            Ok(Apply::Confirmed) => {
                set_applied(&mut STATE.lock().unwrap(), label, Some(effect));
                show_change(window, &settings);
                log::info!("backdrop: {effect:?} on in {label}");
            }
            Ok(Apply::Deferred) => {}
            Err(error) => {
                platform::clear(window);
                STATE.lock().unwrap().failed = Some(effect);
                log::warn!("backdrop: {effect:?} failed in {label}, staying solid: {error}");
            }
        }
    }
    publish(window.app_handle());
}

/// Repaint a window whose backdrop just changed: on, the background clears
/// before the page's own colors do; off, the page turns solid first.
fn show_change(window: &WebviewWindow, settings: &Settings) {
    if is_active(window.label()) {
        crate::window::paint_background(window, settings);
        crate::themes::apply_appearance(window, settings);
        mark_local_page(window);
    } else {
        crate::themes::apply_appearance(window, settings);
        mark_local_page(window);
        crate::window::paint_background(window, settings);
    }
}

/// Bring a local page (loading, connectivity) in line with the window's
/// confirmed backdrop. It read `window.__CHATPANE_TRANSLUCENT__` from the init
/// script, which was fixed when the window was built. Messenger's page gets
/// the hint with the appearance instead.
pub(crate) fn mark_local_page(window: &WebviewWindow) {
    if !window
        .url()
        .is_ok_and(|url| crate::url_rules::is_local_app_url(&url))
    {
        return;
    }
    let backdrop = serde_json::to_string(&page_backdrop(window.label()))
        .expect("the backdrop hint serialises");
    let script = format!(
        "(function (t) {{ window.__CHATPANE_TRANSLUCENT__ = t; var root = document.documentElement; \
         if (!root) return; if (t) root.setAttribute('data-chatpane-translucent', t.hint); \
         else root.removeAttribute('data-chatpane-translucent'); }})({backdrop});"
    );
    if let Err(error) = window.eval(script) {
        log::warn!("backdrop: could not update the local page: {error}");
    }
}

/// The Translucent window switch's state, for Settings.
pub(crate) fn status(app: &tauri::AppHandle) -> BackdropStatus {
    let windows = app.webview_windows();
    let offer = platform::offer();
    let state = STATE.lock().unwrap();
    BackdropStatus {
        unavailable: match offer {
            Err(reason) => Some(reason),
            Ok(_) if state.failed.is_some() => Some(Unavailable::Failed),
            Ok(_) => None,
        },
        effects: offer
            .map(|effects| effects.iter().filter_map(|e| e.choice()).collect())
            .unwrap_or_default(),
        active: state
            .applied
            .iter()
            .any(|(label, _)| windows.contains_key(label)),
    }
}

/// Tell an open Settings window when the status changed.
fn publish(app: &tauri::AppHandle) {
    let status = status(app);
    {
        let mut state = STATE.lock().unwrap();
        if state.published.as_ref() == Some(&status) {
            return;
        }
        state.published = Some(status.clone());
    }
    if let Err(error) = app.emit_to("settings", STATUS_EVENT, &status) {
        log::warn!("backdrop: could not update Settings: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WINDOWS_11: &[Effect] = &[Effect::Mica, Effect::MicaAlt, Effect::Acrylic];
    const WINDOWS_10: &[Effect] = &[Effect::Acrylic];

    #[test]
    fn the_switch_and_a_translucent_theme_are_both_needed() {
        let offer = Ok(&[Effect::Blur][..]);
        for (switch, theme, expected) in [
            (false, false, None),
            (false, true, None),
            (true, false, None),
            (true, true, Some(Effect::Blur)),
        ] {
            assert_eq!(
                decide(switch, theme, offer, WindowEffect::Mica),
                expected,
                "switch {switch}, translucent theme {theme}"
            );
        }
    }

    #[test]
    fn an_unavailable_system_stays_solid() {
        for reason in [
            Unavailable::Unsupported,
            Unavailable::SystemTooOld,
            Unavailable::TransparencyOff,
            Unavailable::X11,
            Unavailable::NoBlur,
        ] {
            assert_eq!(decide(true, true, Err(reason), WindowEffect::Mica), None);
        }
        assert_eq!(decide(true, true, Ok(&[]), WindowEffect::Mica), None);
    }

    #[test]
    fn the_pick_wins_where_the_system_offers_it() {
        for (pick, effect) in [
            (WindowEffect::Mica, Effect::Mica),
            (WindowEffect::MicaAlt, Effect::MicaAlt),
            (WindowEffect::Acrylic, Effect::Acrylic),
        ] {
            assert_eq!(decide(true, true, Ok(WINDOWS_11), pick), Some(effect));
        }
        // No Mica on Windows 10, and one effect each elsewhere.
        assert_eq!(
            decide(true, true, Ok(WINDOWS_10), WindowEffect::Mica),
            Some(Effect::Acrylic)
        );
        assert_eq!(
            decide(true, true, Ok(&[Effect::Glass]), WindowEffect::MicaAlt),
            Some(Effect::Glass)
        );
    }

    #[test]
    fn only_mica_shows_just_the_wallpaper() {
        assert_eq!(Effect::Mica.hint(), Hint::Wallpaper);
        assert_eq!(Effect::MicaAlt.hint(), Hint::Wallpaper);
        for effect in [Effect::Acrylic, Effect::Glass, Effect::Blur] {
            assert_eq!(effect.hint(), Hint::Blur);
        }
    }

    #[test]
    fn the_page_payload_is_the_hint_or_null() {
        let page = |backdrop: Option<PageBackdrop>| serde_json::to_string(&backdrop).unwrap();
        assert_eq!(page(None), "null");
        assert_eq!(
            page(Some(PageBackdrop {
                hint: Effect::Mica.hint()
            })),
            r#"{"hint":"wallpaper"}"#
        );
        assert_eq!(
            page(Some(PageBackdrop {
                hint: Effect::Glass.hint()
            })),
            r#"{"hint":"blur"}"#
        );
    }

    #[test]
    fn settings_offers_a_choice_only_between_windows_effects() {
        let choices = |effects: &[Effect]| -> Vec<WindowEffect> {
            effects.iter().filter_map(|e| e.choice()).collect()
        };
        assert_eq!(
            choices(WINDOWS_11),
            [
                WindowEffect::Mica,
                WindowEffect::MicaAlt,
                WindowEffect::Acrylic
            ]
        );
        assert!(choices(&[Effect::Glass]).is_empty());
        assert!(choices(&[Effect::Blur]).is_empty());
    }
}
