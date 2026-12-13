//! Windows: the system backdrops DWM draws behind a window. Mica and Mica Alt
//! tint the wallpaper (Windows 11; Mica Alt from 22H2), and Acrylic blurs the
//! windows behind (Windows 10 version 1809 and later).
//!
//! window-vibrancy, the crate behind Tauri's `set_effects`, sets the backdrop.
//! `set_effects` doesn't say whether the effect took, so LazyMess calls the
//! crate directly.
//!
//! DWM only shows a backdrop through a window whose pixels carry alpha. tao
//! sets that up only for a window built transparent, with one
//! `DwmEnableBlurBehindWindow` call and an empty region (nothing is blurred).
//! LazyMess makes the same call when an effect goes on and undoes it when the
//! effect goes off, so no window is rebuilt; the core clears the window and
//! webview backgrounds separately (`set_background_color`, alpha 0). Messenger
//! windows have no frame, so the client area is the whole visible window.
//!
//! With Transparency effects off or energy saver on, DWM draws a solid color
//! instead of the effect. LazyMess keeps windows solid then and Settings says
//! why. Both are watched while LazyMess runs.

use std::ffi::c_void;
use std::sync::{Mutex, OnceLock};

use tauri::WebviewWindow;
use windows_sys::Win32::Foundation::HWND;

use super::{Apply, Effect, Unavailable};

/// Transparency effects off or energy saver on, kept current by `init`. Held
/// while the system is read, so two watchers can't store their reads out of
/// order.
static TRANSPARENCY_OFF: Mutex<bool> = Mutex::new(false);

/// Where the watchers report a change.
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

pub(super) fn offer() -> Result<&'static [Effect], Unavailable> {
    let effects = effects_for(build());
    if effects.is_ok() && *TRANSPARENCY_OFF.lock().unwrap() {
        return Err(Unavailable::TransparencyOff);
    }
    effects
}

/// The effects window-vibrancy can make on this build: the backdrop types
/// from 22H2 (22523), the older Mica attribute on Windows 11 21H2, and the
/// accent policy's Acrylic from Windows 10 version 1809.
fn effects_for(build: u32) -> Result<&'static [Effect], Unavailable> {
    match build {
        22523.. => Ok(&[Effect::Mica, Effect::MicaAlt, Effect::Acrylic]),
        22000.. => Ok(&[Effect::Mica, Effect::Acrylic]),
        17763.. => Ok(&[Effect::Acrylic]),
        _ => Err(Unavailable::SystemTooOld),
    }
}

/// An unreadable build counts as current: applying then fails safe.
fn build() -> u32 {
    static BUILD: OnceLock<u32> = OnceLock::new();
    *BUILD.get_or_init(|| crate::windows::build_number().unwrap_or(u32::MAX))
}

/// Settings → Personalization → Colors → Transparency effects (on unless
/// the value says 0), and energy saver.
struct System {
    effects: bool,
    saver: bool,
}

impl System {
    fn now() -> Self {
        use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
        let mut power = SYSTEM_POWER_STATUS::default();
        // SAFETY: fills the struct it is given.
        let saver = unsafe { GetSystemPowerStatus(&mut power) } != 0 && power.SystemStatusFlag == 1;
        Self {
            effects: crate::windows::personalize_dword("EnableTransparency") != Some(0),
            saver,
        }
    }

    fn transparency_off(&self) -> bool {
        !self.effects || self.saver
    }

    fn log(&self) {
        let on = |on: bool| if on { "on" } else { "off" };
        log::info!(
            "backdrop: Transparency effects {}, energy saver {}",
            on(self.effects),
            on(self.saver)
        );
    }
}

/// Read the system's state again, and decide again if it changed. Any
/// thread.
fn system_changed() {
    let mut off = TRANSPARENCY_OFF.lock().unwrap();
    let system = System::now();
    if *off == system.transparency_off() {
        return;
    }
    *off = system.transparency_off();
    drop(off);
    system.log();
    if let Some(app) = APP.get() {
        super::sync(app);
    }
}

/// Follow Transparency effects and energy saver while LazyMess runs. Main
/// thread, once.
pub(super) fn init(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
    let system = System::now();
    if system.transparency_off() {
        system.log();
    }
    *TRANSPARENCY_OFF.lock().unwrap() = system.transparency_off();
    crate::windows::watch_personalize("backdrop-transparency-watch", system_changed);
    watch_energy_saver();
}

/// Energy saver (battery saver before Windows 11 24H2) reports through
/// `GUID_POWER_SAVING_STATUS`, to a callback on a system thread.
fn watch_energy_saver() {
    use windows_sys::Win32::System::Power::{
        DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS, PowerSettingRegisterNotification,
    };
    use windows_sys::Win32::System::SystemServices::GUID_POWER_SAVING_STATUS;
    use windows_sys::Win32::UI::WindowsAndMessaging::DEVICE_NOTIFY_CALLBACK;

    unsafe extern "system" fn changed(_: *const c_void, _: u32, _: *const c_void) -> u32 {
        system_changed();
        0 // ERROR_SUCCESS
    }
    // Registered for the life of the process, so both stay alive.
    let parameters = Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS {
        Callback: Some(changed),
        Context: std::ptr::null_mut(),
    }));
    let mut registration = std::ptr::null_mut();
    // SAFETY: DEVICE_NOTIFY_CALLBACK takes the subscribe parameters as the
    // recipient; they and the callback outlive the registration.
    let status = unsafe {
        PowerSettingRegisterNotification(
            &GUID_POWER_SAVING_STATUS,
            DEVICE_NOTIFY_CALLBACK,
            (parameters as *mut DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS).cast(),
            &mut registration,
        )
    };
    if status != 0 {
        log::warn!("backdrop: could not watch energy saver ({status})");
    }
}

/// Main thread.
pub(super) fn apply(window: &WebviewWindow, effect: Effect) -> Result<Apply, String> {
    offer().map_err(|reason| format!("{reason:?}"))?;
    let hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
    see_through(hwnd, true)?;
    match effect {
        Effect::Mica => window_vibrancy::apply_mica(window, None),
        Effect::MicaAlt => window_vibrancy::apply_tabbed(window, None),
        Effect::Acrylic => window_vibrancy::apply_acrylic(window, None),
        Effect::Glass | Effect::Blur => return Err(format!("{effect:?} isn't a Windows effect")),
    }
    .map_err(|error| error.to_string())?;
    Ok(Apply::Confirmed)
}

/// Main thread.
pub(super) fn clear(window: &WebviewWindow) {
    // From 22H2 either one sets the backdrop type to none. Before, each undoes
    // its own: the Mica attribute (Windows 11 21H2) or the accent policy.
    for (name, cleared) in [
        ("Mica", window_vibrancy::clear_mica(window)),
        ("Acrylic", window_vibrancy::clear_acrylic(window)),
    ] {
        match cleared {
            Ok(()) | Err(window_vibrancy::Error::UnsupportedPlatformVersion(_)) => {}
            Err(error) => log::warn!("backdrop: could not remove {name}: {error}"),
        }
    }
    match window.hwnd() {
        Ok(hwnd) => {
            if let Err(error) = see_through(hwnd.0, false) {
                log::warn!("backdrop: {error}");
            }
        }
        Err(error) => log::warn!("backdrop: no window to make solid: {error}"),
    }
}

/// Let DWM compose the window's pixels with their alpha, or opaque again.
fn see_through(hwnd: HWND, on: bool) -> Result<(), String> {
    use windows_sys::Win32::Graphics::Dwm::{
        DWM_BB_BLURREGION, DWM_BB_ENABLE, DWM_BLURBEHIND, DwmEnableBlurBehindWindow,
    };
    use windows_sys::Win32::Graphics::Gdi::{CreateRectRgn, DeleteObject};

    // SAFETY: GDI region calls and a DWM call on this thread's live window;
    // DWM copies the region, which is deleted right after.
    unsafe {
        // An empty region: nothing is blurred, the window just gets alpha.
        let region = if on {
            CreateRectRgn(0, 0, -1, -1)
        } else {
            std::ptr::null_mut()
        };
        let blur = DWM_BLURBEHIND {
            dwFlags: DWM_BB_ENABLE | if on { DWM_BB_BLURREGION } else { 0 },
            fEnable: on.into(),
            hRgnBlur: region,
            fTransitionOnMaximized: 0,
        };
        let result = DwmEnableBlurBehindWindow(hwnd, &blur);
        if !region.is_null() {
            DeleteObject(region);
        }
        if result < 0 {
            return Err(format!(
                "DwmEnableBlurBehindWindow({on}) failed: {result:#010x}"
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_build_offers_what_it_can_draw() {
        assert_eq!(effects_for(17134), Err(Unavailable::SystemTooOld));
        assert_eq!(effects_for(17763), Ok(&[Effect::Acrylic][..]));
        assert_eq!(effects_for(19045), Ok(&[Effect::Acrylic][..]));
        assert_eq!(effects_for(22000), Ok(&[Effect::Mica, Effect::Acrylic][..]));
        assert_eq!(
            effects_for(22631),
            Ok(&[Effect::Mica, Effect::MicaAlt, Effect::Acrylic][..])
        );
    }
}
