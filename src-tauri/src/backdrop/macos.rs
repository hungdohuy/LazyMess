//! macOS: Liquid Glass on macOS 26 and later, and the frosted window
//! material (vibrancy) on macOS 11 to 15.
//!
//! window-vibrancy, the crate behind Tauri's `set_effects`, puts the effect
//! view at the bottom of the window's content view, under the webview, which
//! is transparent already (macos::theme). Tauri's `set_effects` doesn't say
//! whether the effect took, so LazyMess calls the crate directly.
//!
//! Under Reduce transparency both effects turn opaque on their own; LazyMess
//! keeps windows solid then and Settings says why. macOS 10.15's WebKit can't
//! render a translucent theme (no `color-mix()`), so it has no backdrop.

use std::sync::atomic::{AtomicBool, Ordering};

use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use tauri::WebviewWindow;
use window_vibrancy::{LiquidGlassOptions, NSGlassEffectViewStyle, NSVisualEffectMaterial};

use super::{Apply, Effect, Unavailable};

/// Accessibility → Display → Reduce transparency, kept current by `init`.
static REDUCES_TRANSPARENCY: AtomicBool = AtomicBool::new(false);

pub(super) fn offer() -> Result<&'static [Effect], Unavailable> {
    // SAFETY: AppKit's version constant, set before main runs.
    if unsafe { objc2_app_kit::NSAppKitVersionNumber } < objc2_app_kit::NSAppKitVersionNumber11_0 {
        return Err(Unavailable::SystemTooOld);
    }
    if REDUCES_TRANSPARENCY.load(Ordering::Relaxed) {
        return Err(Unavailable::TransparencyOff);
    }
    Ok(&[Effect::Glass])
}

fn reduces_transparency() -> bool {
    // SAFETY: NSWorkspace's shared instance and a BOOL property read.
    unsafe {
        let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
        msg_send![workspace, accessibilityDisplayShouldReduceTransparency]
    }
}

/// Follow Reduce transparency while LazyMess runs. Main thread, once.
pub(super) fn init(app: &tauri::AppHandle) {
    REDUCES_TRANSPARENCY.store(reduces_transparency(), Ordering::Relaxed);
    let app = app.clone();
    let changed = block2::RcBlock::new(move |_: std::ptr::NonNull<AnyObject>| {
        let reduces = reduces_transparency();
        if REDUCES_TRANSPARENCY.swap(reduces, Ordering::Relaxed) != reduces {
            log::info!("backdrop: Reduce transparency is now {reduces}");
            super::sync(&app);
        }
    });
    // SAFETY: a block observer on NSWorkspace's notification center, delivered
    // on the main queue. The center copies the block; its observer token is
    // kept for the life of the process.
    unsafe {
        let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
        let center: *mut AnyObject = msg_send![workspace, notificationCenter];
        let queue: *mut AnyObject = msg_send![class!(NSOperationQueue), mainQueue];
        let name = objc2_foundation::NSString::from_str(
            "NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification",
        );
        let observer: *mut AnyObject = msg_send![
            center,
            addObserverForName: &*name,
            object: std::ptr::null::<AnyObject>(),
            queue: queue,
            usingBlock: &*changed,
        ];
        let _: *mut AnyObject = msg_send![observer, retain];
    }
}

/// Main thread. The title bar's drag strip (macos::title_bar) stays above the
/// effect, which goes in below every other view.
pub(super) fn apply(window: &WebviewWindow, _effect: Effect) -> Result<Apply, String> {
    offer().map_err(|reason| format!("{reason:?}"))?;
    // window-vibrancy adds another effect view on every call.
    clear(window);
    match window_vibrancy::apply_liquid_glass(
        window,
        LiquidGlassOptions::new(NSGlassEffectViewStyle::Regular),
    ) {
        Ok(()) => Ok(Apply::Confirmed),
        // macOS 15 and earlier.
        Err(window_vibrancy::Error::UnsupportedPlatformVersion(_)) => {
            window_vibrancy::apply_vibrancy(
                window,
                NSVisualEffectMaterial::UnderWindowBackground,
                None,
                None,
            )
            .map(|()| Apply::Confirmed)
            .map_err(|error| error.to_string())
        }
        Err(error) => Err(error.to_string()),
    }
}

/// Main thread.
pub(super) fn clear(window: &WebviewWindow) {
    if let Err(error) = window_vibrancy::clear_liquid_glass(window) {
        log::warn!("backdrop: could not remove Liquid Glass: {error}");
    }
    if let Err(error) = window_vibrancy::clear_vibrancy(window) {
        log::warn!("backdrop: could not remove the window material: {error}");
    }
}
