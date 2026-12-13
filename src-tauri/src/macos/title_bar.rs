//! macOS side of LazyMess's title bar (see crate::title_bar): the window
//! buttons float over the top of the chat list. A transparent native view over
//! the strip drags the window and answers a double-click as the system's title
//! bar does, so the page needs no window permissions. While Messenger's photo
//! viewer is open the window gets a title bar of its own, as the viewer puts its
//! buttons at the very top: Tauri's Transparent style, which lays the page out
//! below it and paints it in the window's themed background (Visible keeps the
//! page under an opaque bar).
//!
//! A theme may ask for a tall strip (crate::title_bar::TALL_INSET): the window
//! buttons then sit centred in it, as in Messages' toolbar. AppKit has no
//! setting for that and lays them out again on some changes (resizes, leaving
//! full screen, the viewer's title bar), so crate::title_bar::sync places them
//! after each.
//!
//! The page reports its controls inside the strip (a theme may put buttons
//! level with the window buttons); the strip lets presses on them through to
//! the page and drags the window everywhere else.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel};
use objc2::{msg_send, sel};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use tauri::{TitleBarStyle, WebviewWindow};

use crate::title_bar::{TALL_INSET, strip_height};

/// Windows whose photo viewer is open, by label.
fn viewers() -> &'static Mutex<HashSet<String>> {
    static OPEN: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    OPEN.get_or_init(Default::default)
}

/// The page's controls inside the strip, in CSS pixels from the page's top
/// left, with the page's width to scale them by.
struct StripControls {
    window: usize,
    page_width: f64,
    rects: Vec<[f64; 4]>,
}

/// Each window's controls in the strip, by label.
fn strip_controls() -> &'static Mutex<HashMap<String, StripControls>> {
    static CONTROLS: OnceLock<Mutex<HashMap<String, StripControls>>> = OnceLock::new();
    CONTROLS.get_or_init(Default::default)
}

/// The most control rectangles a page may report (checked where they arrive).
pub(crate) const MAX_STRIP_CONTROLS: usize = 64;

/// Record the page's controls inside the strip (untrusted: from the page).
/// The window is looked up on the main thread, through the live webview, so a
/// window closing meanwhile only drops the report.
pub(crate) fn set_strip_controls(window: &WebviewWindow, page_width: f64, rects: Vec<[f64; 4]>) {
    let label = window.label().to_string();
    let valid = page_width.is_finite() && page_width > 0.0;
    let rects: Vec<[f64; 4]> = rects
        .into_iter()
        .filter(|rect| rect.iter().all(|value| value.is_finite()) && rect[2] > 0.0 && rect[3] > 0.0)
        .collect();
    let _ = window.with_webview(move |webview| {
        let ns_window = webview.ns_window() as usize;
        let mut controls = strip_controls().lock().unwrap();
        if ns_window == 0 || !valid || rects.is_empty() {
            controls.remove(&label);
            return;
        }
        controls.insert(
            label,
            StripControls {
                window: ns_window,
                page_width,
                rects,
            },
        );
    });
}

/// Forget a window's controls in the strip, as its page goes.
pub(crate) fn clear_strip_controls(label: &str) {
    strip_controls().lock().unwrap().remove(label);
}

/// Whether a point of the strip, in the page's CSS pixels, is on a control.
fn on_control(window: usize, x: f64, y: f64, strip_width: f64) -> bool {
    let controls = strip_controls().lock().unwrap();
    controls
        .values()
        .filter(|entry| entry.window == window)
        .any(|entry| {
            let scale = strip_width / entry.page_width;
            let (x, y) = (x / scale, y / scale);
            entry
                .rects
                .iter()
                .any(|r| x >= r[0] && x < r[0] + r[2] && y >= r[1] && y < r[1] + r[3])
        })
}

/// Whether this window's photo viewer is open (it then has a title bar).
pub(crate) fn viewer_open(label: &str) -> bool {
    viewers().lock().unwrap().contains(label)
}

/// The drag strip's class: an NSView that moves the window.
fn drag_view_class() -> &'static AnyClass {
    static CLASS: OnceLock<&'static AnyClass> = OnceLock::new();
    CLASS.get_or_init(|| {
        let superclass = AnyClass::get(c"NSView").expect("AppKit has NSView");
        let mut builder = ClassBuilder::new(c"LazyMessTitleBarDragView", superclass)
            .expect("the drag view class is registered once");
        // SAFETY: each method matches its selector's Objective-C signature.
        unsafe {
            builder.add_method(
                sel!(mouseDownCanMoveWindow),
                yes as extern "C-unwind" fn(_, _) -> _,
            );
            builder.add_method(
                sel!(acceptsFirstMouse:),
                yes_for_event as extern "C-unwind" fn(_, _, _) -> _,
            );
            builder.add_method(
                sel!(mouseDown:),
                mouse_down as extern "C-unwind" fn(_, _, _),
            );
            builder.add_method(
                sel!(hitTest:),
                hit_test as extern "C-unwind" fn(_, _, _) -> _,
            );
        }
        builder.register()
    })
}

extern "C-unwind" fn yes(_this: &AnyObject, _cmd: Sel) -> Bool {
    Bool::YES
}

extern "C-unwind" fn yes_for_event(_this: &AnyObject, _cmd: Sel, _event: *mut AnyObject) -> Bool {
    Bool::YES
}

/// The strip takes presses except on the page's controls, which go through to
/// the page below it. `point` is in the superview's coordinates.
extern "C-unwind" fn hit_test(this: &AnyObject, _cmd: Sel, point: NSPoint) -> *mut AnyObject {
    // SAFETY: AppKit calls this on the main thread on the live view.
    unsafe {
        let hidden: bool = msg_send![this, isHidden];
        let frame: NSRect = msg_send![this, frame];
        let inside = point.x >= frame.origin.x
            && point.x < frame.origin.x + frame.size.width
            && point.y >= frame.origin.y
            && point.y < frame.origin.y + frame.size.height;
        if hidden || !inside {
            return std::ptr::null_mut();
        }
        let superview: *mut AnyObject = msg_send![this, superview];
        let window: *mut AnyObject = msg_send![this, window];
        if superview.is_null() || window.is_null() {
            return this as *const AnyObject as *mut AnyObject;
        }
        let flipped: bool = msg_send![superview, isFlipped];
        let bounds: NSRect = msg_send![superview, bounds];
        let from_top = if flipped {
            point.y
        } else {
            bounds.size.height - point.y
        };
        if on_control(window as usize, point.x, from_top, bounds.size.width) {
            return std::ptr::null_mut();
        }
        this as *const AnyObject as *mut AnyObject
    }
}

/// A double-click does what System Settings › Desktop & Dock says a title bar
/// double-click does; any other press drags the window.
extern "C-unwind" fn mouse_down(this: &AnyObject, _cmd: Sel, event: *mut AnyObject) {
    // SAFETY: AppKit calls this on the main thread with the view's live
    // window and the mouse-down event.
    unsafe {
        let window: *mut AnyObject = msg_send![this, window];
        if window.is_null() || event.is_null() {
            return;
        }
        let clicks: isize = msg_send![event, clickCount];
        if clicks == 2 {
            let defaults: *mut AnyObject =
                msg_send![objc2::class!(NSUserDefaults), standardUserDefaults];
            let key = objc2_foundation::NSString::from_str("AppleActionOnDoubleClick");
            let action: Option<objc2::rc::Retained<objc2_foundation::NSString>> =
                msg_send![defaults, stringForKey: &*key];
            match action.map(|action| action.to_string()).as_deref() {
                Some("None") => {}
                Some("Minimize") => {
                    let _: () = msg_send![window, performMiniaturize: this];
                }
                _ => {
                    let _: () = msg_send![window, performZoom: this];
                }
            }
            return;
        }
        let _: () = msg_send![window, performWindowDragWithEvent: event];
    }
}

/// Put the drag strip over the top of a window.
pub(crate) fn install(window: &WebviewWindow) {
    let Ok(ns_window) = window.ns_window() else {
        return;
    };
    let ns_window = ns_window as usize;
    let label = window.label().to_string();
    // The Settings window keeps the usual strip.
    let height = strip_height(crate::window::is_messenger_window_label(&label));
    let _ = window.run_on_main_thread(move || {
        // SAFETY: Tauri returns the live NSWindow of a window that still
        // exists; the view is added on the main thread.
        unsafe {
            let ns_window = ns_window as *mut AnyObject;
            let content: *mut AnyObject = msg_send![ns_window, contentView];
            if content.is_null() {
                return;
            }
            let bounds: NSRect = msg_send![content, bounds];
            let flipped: bool = msg_send![content, isFlipped];
            let frame = strip_frame(bounds, flipped, height);
            let view: *mut AnyObject = msg_send![drag_view_class(), alloc];
            let view: *mut AnyObject = msg_send![view, initWithFrame: frame];
            // Full width, pinned to the top edge.
            const WIDTH_SIZABLE: usize = 2;
            const MIN_Y_MARGIN: usize = 8;
            const MAX_Y_MARGIN: usize = 32;
            let mask = WIDTH_SIZABLE | if flipped { MAX_Y_MARGIN } else { MIN_Y_MARGIN };
            let _: () = msg_send![view, setAutoresizingMask: mask];
            let _: () = msg_send![content, addSubview: view];
            let _: () = msg_send![view, release];
            // Before the page reports in, so a tall strip's buttons start in place.
            place_buttons(ns_window, &label, height == TALL_INSET);
        }
    });
}

/// Called when the page's photo viewer opens or closes.
pub(crate) fn set_viewer_open(window: &WebviewWindow, open: bool) {
    let changed = {
        let mut set = viewers().lock().unwrap();
        if open {
            set.insert(window.label().to_string())
        } else {
            set.remove(window.label())
        }
    };
    if !changed {
        return;
    }
    let style = if open {
        TitleBarStyle::Transparent
    } else {
        TitleBarStyle::Overlay
    };
    if let Err(error) = window.set_title_bar_style(style) {
        log::warn!("could not switch the title bar for the photo viewer: {error}");
    }
    // That title bar is drawn from the window background, which a translucent
    // window keeps clear: make it solid while the viewer is open.
    if crate::backdrop::is_active(window.label()) {
        use tauri::Manager;
        let settings = window
            .state::<crate::settings::AppState>()
            .settings
            .lock()
            .unwrap()
            .clone();
        crate::window::paint_background(window, &settings);
    }
    crate::title_bar::sync(window);
    // Changing the style leaves the window without a first responder, so
    // Escape and the arrow keys wouldn't reach the viewer until clicked.
    let _ = window.with_webview(|webview| {
        // SAFETY: the live WKWebView and its NSWindow, on the main thread.
        unsafe {
            let view = webview.inner().cast::<AnyObject>();
            let ns_window = webview.ns_window().cast::<AnyObject>();
            if !view.is_null() && !ns_window.is_null() {
                let _: Bool = msg_send![ns_window, makeFirstResponder: view];
            }
        }
    });
}

/// Forget a closed window's viewer state, controls and button places.
pub(crate) fn forget(label: &str) {
    viewers().lock().unwrap().remove(label);
    button_defaults().lock().unwrap().remove(label);
    clear_strip_controls(label);
}

/// The drag strip's frame: `height` points over the top of the content view.
fn strip_frame(bounds: NSRect, flipped: bool, height: f64) -> NSRect {
    let y = if flipped {
        0.0
    } else {
        bounds.size.height - height
    };
    NSRect::new(NSPoint::new(0.0, y), NSSize::new(bounds.size.width, height))
}

/// Size the drag strip to `height` points, or hide it at 0 (it goes with the
/// strip in full screen and while the photo viewer has a title bar).
pub(crate) fn set_strip_height(window: &WebviewWindow, height: f64) {
    let _ = window.with_webview(move |webview| {
        // SAFETY: the live NSWindow; its subviews are read on the main thread.
        unsafe {
            let ns_window = webview.ns_window().cast::<AnyObject>();
            if ns_window.is_null() {
                return;
            }
            let content: *mut AnyObject = msg_send![ns_window, contentView];
            if content.is_null() {
                return;
            }
            let bounds: NSRect = msg_send![content, bounds];
            let flipped: bool = msg_send![content, isFlipped];
            let subviews: *mut AnyObject = msg_send![content, subviews];
            let count: usize = msg_send![subviews, count];
            for index in 0..count {
                let view: *mut AnyObject = msg_send![subviews, objectAtIndex: index];
                let is_strip: bool = msg_send![view, isKindOfClass: drag_view_class()];
                if !is_strip {
                    continue;
                }
                let _: () = msg_send![view, setHidden: height <= 0.0];
                if height > 0.0 {
                    let _: () = msg_send![view, setFrame: strip_frame(bounds, flipped, height)];
                }
            }
        }
    });
}

/// Where the close button's left edge goes in the tall strip, as in Messages.
const TALL_BUTTONS_LEFT: f64 = 20.0;

/// Where AppKit had a window's buttons before LazyMess first moved them: the
/// height of their title bar container and each button's origin.
struct ButtonDefaults {
    window: usize,
    container_height: f64,
    origins: [NSPoint; 3],
}

/// Each window's [`ButtonDefaults`], by label, while its buttons are moved.
fn button_defaults() -> &'static Mutex<HashMap<String, ButtonDefaults>> {
    static DEFAULTS: OnceLock<Mutex<HashMap<String, ButtonDefaults>>> = OnceLock::new();
    DEFAULTS.get_or_init(Default::default)
}

/// Centre the window buttons in the tall strip (`tall`), or put them back
/// where AppKit had them. Nothing changes in full screen, where the buttons
/// live in the system's own title bar.
pub(crate) fn place_window_buttons(window: &WebviewWindow, tall: bool) {
    let label = window.label().to_string();
    let _ = window.with_webview(move |webview| {
        // SAFETY: the live NSWindow and its standard buttons, on the main thread.
        unsafe { place_buttons(webview.ns_window().cast::<AnyObject>(), &label, tall) }
    });
}

unsafe fn place_buttons(ns_window: *mut AnyObject, label: &str, tall: bool) {
    // SAFETY: the caller passes a live NSWindow on the main thread.
    unsafe {
        if ns_window.is_null() {
            return;
        }
        const FULL_SCREEN: usize = 1 << 14;
        let mask: usize = msg_send![ns_window, styleMask];
        if mask & FULL_SCREEN != 0 {
            return;
        }
        // NSWindowCloseButton, NSWindowMiniaturizeButton, NSWindowZoomButton.
        let buttons: [*mut AnyObject; 3] =
            [0usize, 1, 2].map(|kind| msg_send![ns_window, standardWindowButton: kind]);
        if buttons.iter().any(|button| button.is_null()) {
            return;
        }
        let title_bar: *mut AnyObject = msg_send![buttons[0], superview];
        if title_bar.is_null() {
            return;
        }
        let container: *mut AnyObject = msg_send![title_bar, superview];
        if container.is_null() {
            return;
        }
        let window_frame: NSRect = msg_send![ns_window, frame];
        let set_container_height = |height: f64| {
            let mut rect: NSRect = msg_send![container, frame];
            rect.size.height = height;
            rect.origin.y = window_frame.size.height - height;
            let _: () = msg_send![container, setFrame: rect];
            let _: () = msg_send![container, layoutSubtreeIfNeeded];
        };
        let mut all = button_defaults().lock().unwrap();
        if !tall {
            // Back where AppKit had them, if LazyMess moved them.
            if let Some(defaults) = all.remove(label)
                && defaults.window == ns_window as usize
            {
                set_container_height(defaults.container_height);
                for (button, origin) in buttons.iter().zip(defaults.origins) {
                    let _: () = msg_send![*button, setFrameOrigin: origin];
                }
            }
            return;
        }
        if all
            .get(label)
            .is_none_or(|d| d.window != ns_window as usize)
        {
            let container_frame: NSRect = msg_send![container, frame];
            let origins = buttons.map(|button| {
                let frame: NSRect = msg_send![button, frame];
                frame.origin
            });
            all.insert(
                label.to_string(),
                ButtonDefaults {
                    window: ns_window as usize,
                    container_height: container_frame.size.height,
                    origins,
                },
            );
        }
        let defaults = &all[label];
        // macOS's own spacing between the buttons.
        let spacing = defaults.origins[1].x - defaults.origins[0].x;
        set_container_height(TALL_INSET);
        let flipped: bool = msg_send![title_bar, isFlipped];
        for (index, button) in buttons.iter().enumerate() {
            let frame: NSRect = msg_send![*button, frame];
            // The button's corner that is its frame origin, in the window's
            // coordinates (from its bottom left), centred in the strip.
            let centre = window_frame.size.height - TALL_INSET / 2.0;
            let corner = NSPoint::new(
                TALL_BUTTONS_LEFT + index as f64 * spacing,
                if flipped {
                    centre + frame.size.height / 2.0
                } else {
                    centre - frame.size.height / 2.0
                },
            );
            let origin: NSPoint = msg_send![
                title_bar,
                convertPoint: corner,
                fromView: std::ptr::null_mut::<AnyObject>()
            ];
            let _: () = msg_send![*button, setFrameOrigin: origin];
        }
    }
}
