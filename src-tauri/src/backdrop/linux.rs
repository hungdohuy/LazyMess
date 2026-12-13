//! Linux: the Wayland compositor blurs what is behind a window when asked.
//!
//! The standard request is `ext-background-effect-v1` (GNOME 51, Plasma 6.7,
//! Hyprland, niri, COSMIC), and KDE's own `org_kde_kwin_blur` covers Plasma
//! 6.0 to 6.6. Both go over GTK's own Wayland connection, with an event queue
//! of their own, on GTK's main thread, where GTK makes and destroys window
//! surfaces. X11 sessions have no such request.
//!
//! One region covers the whole surface; the compositor clips it, so a resize
//! needs no update. GTK commits it with the window's next frame.
//!
//! Asking for blur on a surface GTK has destroyed is a protocol error that
//! would end GTK's connection, so each request first checks that GTK still
//! has the surface the effect was made for. Destroying an effect whose
//! surface is gone is allowed.

use std::cell::RefCell;
use std::ffi::c_void;
use std::os::fd::AsRawFd;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use gtk::glib::{self, translate::ToGlibPtr};
use gtk::prelude::WidgetExt;
use tauri::{Manager, WebviewWindow};
use wayland_client::backend::{Backend, ObjectId};
use wayland_client::protocol::wl_compositor::WlCompositor;
use wayland_client::protocol::wl_region::WlRegion;
use wayland_client::protocol::wl_registry::{self, WlRegistry};
use wayland_client::protocol::wl_surface::WlSurface;
use wayland_client::{Connection, Dispatch, EventQueue, Proxy, QueueHandle, WEnum, delegate_noop};
use wayland_protocols::ext::background_effect::v1::client::ext_background_effect_manager_v1::{
    self as ext_manager, ExtBackgroundEffectManagerV1,
};
use wayland_protocols::ext::background_effect::v1::client::ext_background_effect_surface_v1::ExtBackgroundEffectSurfaceV1;
use wayland_protocols_plasma::blur::client::org_kde_kwin_blur::OrgKdeKwinBlur;
use wayland_protocols_plasma::blur::client::org_kde_kwin_blur_manager::OrgKdeKwinBlurManager;

use super::{Apply, Effect, Unavailable};

/// Larger than any window: the compositor clips the region to the surface.
/// Not `i32::MAX`, so scaling it to buffer pixels can't overflow.
const WHOLE_SURFACE: i32 = 1 << 16;

/// What the compositor offers, kept current by the connection below.
static OFFER: Mutex<Result<(), Unavailable>> = Mutex::new(Err(Unavailable::NoBlur));

/// How opaque the base a translucent window paints under its page. Compositor
/// blur has no tint of its own, unlike Mica, Acrylic and Liquid Glass, so a
/// bright window behind a dark LazyMess (or the reverse) showed straight
/// through and gray text faded into it.
const TINT_ALPHA: f64 = 0.5;

/// Whether that base is dark, like the window's solid background
/// (`window::solid_background`). Set from the light or dark choice.
static TINT_DARK: AtomicBool = AtomicBool::new(false);

/// Follow the light or dark choice, repainting a translucent window's base.
/// Any thread.
pub(super) fn set_tint(window: &WebviewWindow, dark: bool) {
    TINT_DARK.store(dark, Ordering::Relaxed);
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let Ok(gtk_window) = target.gtk_window()
            && gtk_window.is_app_paintable()
        {
            gtk_window.queue_draw();
        }
    });
}

pub(super) fn offer() -> Result<&'static [Effect], Unavailable> {
    (*OFFER.lock().unwrap()).map(|()| &[Effect::Blur][..])
}

/// The compositor globals LazyMess binds.
#[derive(Default)]
struct Globals {
    compositor: Option<WlCompositor>,
    /// The standard manager and its registry name.
    ext: Option<(u32, ExtBackgroundEffectManagerV1)>,
    /// The standard manager's last `capabilities`: whether it can blur.
    ext_blurs: bool,
    /// KDE's manager and its registry name.
    kde: Option<(u32, OrgKdeKwinBlurManager)>,
}

impl Globals {
    /// The standard request decides when it is there; KDE's manager being
    /// there is enough.
    fn offer(&self) -> Result<(), Unavailable> {
        let blurs = match (&self.ext, &self.kde) {
            (Some(_), _) => self.ext_blurs,
            (None, kde) => kde.is_some(),
        };
        if blurs && self.compositor.is_some() {
            Ok(())
        } else {
            Err(Unavailable::NoBlur)
        }
    }
}

impl Dispatch<WlRegistry, ()> for Globals {
    fn event(
        globals: &mut Self,
        registry: &WlRegistry,
        event: wl_registry::Event,
        _: &(),
        _: &Connection,
        queue: &QueueHandle<Self>,
    ) {
        match event {
            wl_registry::Event::Global {
                name, interface, ..
            } => match interface.as_str() {
                "wl_compositor" => globals.compositor = Some(registry.bind(name, 1, queue, ())),
                "ext_background_effect_manager_v1" => {
                    globals.ext = Some((name, registry.bind(name, 1, queue, ())));
                }
                "org_kde_kwin_blur_manager" => {
                    globals.kde = Some((name, registry.bind(name, 1, queue, ())));
                }
                _ => {}
            },
            wl_registry::Event::GlobalRemove { name } => {
                if globals.ext.as_ref().is_some_and(|(ext, _)| *ext == name) {
                    globals.ext = None;
                    globals.ext_blurs = false;
                }
                if globals.kde.as_ref().is_some_and(|(kde, _)| *kde == name) {
                    globals.kde = None;
                }
            }
            _ => {}
        }
    }
}

impl Dispatch<ExtBackgroundEffectManagerV1, ()> for Globals {
    fn event(
        globals: &mut Self,
        _: &ExtBackgroundEffectManagerV1,
        event: ext_manager::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let ext_manager::Event::Capabilities { flags } = event {
            globals.ext_blurs = match flags {
                WEnum::Value(flags) => flags.contains(ext_manager::Capability::Blur),
                WEnum::Unknown(bits) => bits & ext_manager::Capability::Blur.bits() != 0,
            };
        }
    }
}

delegate_noop!(Globals: ignore WlCompositor);
delegate_noop!(Globals: ignore WlRegion);
delegate_noop!(Globals: ignore ExtBackgroundEffectSurfaceV1);
delegate_noop!(Globals: ignore OrgKdeKwinBlurManager);
delegate_noop!(Globals: ignore OrgKdeKwinBlur);

/// LazyMess's side of GTK's Wayland connection. Main thread only.
struct Wayland {
    app: tauri::AppHandle,
    conn: Connection,
    queue: EventQueue<Globals>,
    globals: Globals,
}

/// A surface's effect object.
enum SurfaceEffect {
    Ext(ExtBackgroundEffectSurfaceV1),
    Kde(OrgKdeKwinBlur),
}

/// The effect made for one of GTK's surfaces.
struct Attached {
    /// GTK's `wl_surface`, to notice when it makes a new one.
    surface: *mut c_void,
    effect: SurfaceEffect,
    /// Whether the effect has the blur region now.
    blurs: bool,
}

/// A Messenger window's blur.
struct Blur {
    window: glib::WeakRef<gtk::ApplicationWindow>,
    wanted: bool,
    attached: Option<Attached>,
}

thread_local! {
    static WAYLAND: RefCell<Option<Wayland>> = const { RefCell::new(None) };
    static WINDOWS: RefCell<Vec<Blur>> = const { RefCell::new(Vec::new()) };
}

/// Connect to GTK's Wayland display and keep the offer current. Main thread,
/// once, before the first window.
pub(super) fn init(app: &tauri::AppHandle) {
    // Settled before any window paints; the light or dark read may ask the
    // desktop portal, so not under the settings lock.
    let settings = app
        .state::<crate::settings::AppState>()
        .settings
        .lock()
        .unwrap()
        .clone();
    TINT_DARK.store(crate::window::is_dark(&settings), Ordering::Relaxed);
    let wayland = match connect(app) {
        Ok(Some(wayland)) => wayland,
        Ok(None) => {
            log::info!("backdrop: not a Wayland session; no compositor blur");
            *OFFER.lock().unwrap() = Err(Unavailable::X11);
            return;
        }
        Err(error) => {
            log::warn!("backdrop: could not reach the Wayland compositor: {error}");
            *OFFER.lock().unwrap() = Err(Unavailable::Failed);
            return;
        }
    };
    let offer = wayland.globals.offer();
    log::info!(
        "backdrop: ext-background-effect {}, KDE blur {}: {offer:?}",
        match (&wayland.globals.ext, wayland.globals.ext_blurs) {
            (None, _) => "absent",
            (Some(_), true) => "blurs",
            (Some(_), false) => "can't blur",
        },
        if wayland.globals.kde.is_some() {
            "present"
        } else {
            "absent"
        },
    );
    *OFFER.lock().unwrap() = offer;
    let fd = wayland.conn.backend().poll_fd().as_raw_fd();
    WAYLAND.set(Some(wayland));
    // GTK reads the socket, and events for LazyMess's queue wait there until
    // dispatched. Capabilities can change at any time.
    glib::source::unix_fd_add_local(fd, glib::IOCondition::IN, |_, _| {
        WAYLAND.with_borrow_mut(|wayland| {
            if let Some(wayland) = wayland
                && let Some(guard) = wayland.queue.prepare_read()
            {
                let _ = guard.read();
            }
        });
        dispatch();
        glib::ControlFlow::Continue
    });
    watch_pending();
}

/// GDK can drain the shared socket without dispatching our private queue.
/// Check that queue before sleeping, and after GDK's poll/check phase too.
fn watch_pending() {
    unsafe extern "C" fn prepare(
        source: *mut glib::ffi::GSource,
        timeout: *mut i32,
    ) -> glib::ffi::gboolean {
        // SAFETY: GLib passes a writable timeout for this prepare call.
        unsafe { *timeout = -1 };
        unsafe { check(source) }
    }

    unsafe extern "C" fn check(_: *mut glib::ffi::GSource) -> glib::ffi::gboolean {
        WAYLAND.with_borrow_mut(|wayland| {
            let Some(wayland) = wayland else {
                return glib::ffi::GFALSE;
            };
            let drained = drain_pending(wayland);
            // A registry event may queue a bind; give GDK another prepare
            // cycle to flush it even if the offer has not changed yet.
            i32::from(drained || wayland.globals.offer() != *OFFER.lock().unwrap())
        })
    }

    unsafe extern "C" fn run(
        _: *mut glib::ffi::GSource,
        _: glib::ffi::GSourceFunc,
        _: glib::ffi::gpointer,
    ) -> glib::ffi::gboolean {
        dispatch();
        glib::ffi::GTRUE
    }

    static FUNCS: glib::ffi::GSourceFuncs = glib::ffi::GSourceFuncs {
        prepare: Some(prepare),
        check: Some(check),
        dispatch: Some(run),
        finalize: None,
        closure_callback: None,
        closure_marshal: None,
    };
    // SAFETY: the function table lives forever and is not modified by GLib.
    // The default GTK context owns the source and calls it on the main thread.
    unsafe {
        let source = glib::ffi::g_source_new(
            std::ptr::from_ref(&FUNCS).cast_mut(),
            std::mem::size_of::<glib::ffi::GSource>() as u32,
        );
        glib::ffi::g_source_attach(source, std::ptr::null_mut());
        glib::ffi::g_source_unref(source);
    }
}

fn connect(app: &tauri::AppHandle) -> Result<Option<Wayland>, String> {
    let Some(display) = gtk::gdk::Display::default() else {
        return Ok(None);
    };
    let display: *mut gtk::gdk::ffi::GdkDisplay = display.to_glib_none().0;
    // SAFETY: a live GdkDisplay, checked to be GDK's Wayland display before
    // its wl_display is read. GDK keeps the connection for the process.
    let wl_display = unsafe {
        if glib::gobject_ffi::g_type_check_instance_is_a(
            display.cast(),
            gdk_wayland_sys::gdk_wayland_display_get_type(),
        ) == glib::ffi::GFALSE
        {
            return Ok(None);
        }
        gdk_wayland_sys::gdk_wayland_display_get_wl_display(display.cast())
    };
    if wl_display.is_null() {
        return Err("GDK has no wl_display".into());
    }
    // SAFETY: GDK's wl_display outlives LazyMess's use of it.
    let backend = unsafe { Backend::from_foreign_display(wl_display.cast()) };
    let conn = Connection::from_backend(backend);
    let mut queue = conn.new_event_queue();
    conn.display().get_registry(&queue.handle(), ());
    let mut globals = Globals::default();
    // The globals, then the manager's capabilities from binding it.
    for _ in 0..2 {
        queue
            .roundtrip(&mut globals)
            .map_err(|error| error.to_string())?;
    }
    Ok(Some(Wayland {
        app: app.clone(),
        conn,
        queue,
        globals,
    }))
}

/// Dispatch LazyMess's events, and decide again when the offer changed.
fn dispatch() {
    let changed = WAYLAND.with_borrow_mut(|wayland| {
        let wayland = wayland.as_mut()?;
        drain_pending(wayland);
        let offer = wayland.globals.offer();
        let mut current = OFFER.lock().unwrap();
        (*current != offer).then(|| {
            log::info!("backdrop: the compositor's blur changed: {offer:?}");
            *current = offer;
            wayland.app.clone()
        })
    });
    if let Some(app) = changed {
        super::sync(&app);
    }
}

fn drain_pending(wayland: &mut Wayland) -> bool {
    match wayland.queue.dispatch_pending(&mut wayland.globals) {
        Ok(count) => count > 0,
        Err(error) => {
            log::warn!("backdrop: Wayland events failed: {error}");
            false
        }
    }
}

pub(super) fn apply(window: &WebviewWindow, _effect: Effect) -> Result<Apply, String> {
    // A capability change can overtake a queued reconcile. Let the offer
    // sync retry it rather than latching a permanent application failure.
    if offer().is_err() {
        return Ok(Apply::Deferred);
    }
    let gtk_window = window.gtk_window().map_err(|error| error.to_string())?;
    set_wanted(window, &gtk_window, true)
}

pub(super) fn clear(window: &WebviewWindow) {
    if let Ok(gtk_window) = window.gtk_window()
        && let Err(error) = set_wanted(window, &gtk_window, false)
    {
        log::warn!("backdrop: could not clear the blur: {error}");
    }
}

fn set_wanted(
    window: &WebviewWindow,
    gtk_window: &gtk::ApplicationWindow,
    wanted: bool,
) -> Result<Apply, String> {
    let new = WINDOWS.with_borrow_mut(|windows| {
        windows.retain(|blur| blur.window.upgrade().is_some());
        match windows
            .iter_mut()
            .find(|blur| blur.window.upgrade().as_ref() == Some(gtk_window))
        {
            Some(blur) => {
                blur.wanted = wanted;
                false
            }
            None => {
                windows.push(Blur {
                    window: glib::WeakRef::new(),
                    wanted,
                    attached: None,
                });
                windows.last().unwrap().window.set(Some(gtk_window));
                true
            }
        }
    });
    if new {
        follow_surface(window, gtk_window);
    }
    let result = refresh(gtk_window);
    // WebKitGTK draws alpha only into an app-painted window. Keep deferred
    // windows solid until their surface has a confirmed effect.
    gtk_window.set_app_paintable(wanted && matches!(result, Ok(Apply::Confirmed)));
    result
}

/// GTK makes the surface when it maps the window, may drop it when it hides
/// it, and destroys it when it unrealizes the window.
fn follow_surface(window: &WebviewWindow, gtk_window: &gtk::ApplicationWindow) {
    // GDK fills a new frame with the window background GTK set when it
    // realized the window (the solid splash color). Replace it, as Tauri
    // clears windows built transparent, with the half-opaque base.
    gtk_window.connect_draw(|window, cr| {
        if window.is_app_paintable() {
            let (red, green, blue) = if TINT_DARK.load(Ordering::Relaxed) {
                (24.0 / 255.0, 25.0 / 255.0, 26.0 / 255.0)
            } else {
                (1.0, 1.0, 1.0)
            };
            cr.set_source_rgba(red, green, blue, TINT_ALPHA);
            cr.set_operator(gtk::cairo::Operator::Source);
            let _ = cr.paint();
            cr.set_operator(gtk::cairo::Operator::Over);
        }
        glib::Propagation::Proceed
    });
    // A map must go through the core so attachment failures and deferred
    // applications update the window's confirmation and Settings too.
    let target = window.clone();
    let changed = move |_: &gtk::ApplicationWindow| {
        // GTK also emits unmap while Tauri is destroying its window. Wait
        // until Tauri releases its window store before calling back into it.
        let target = target.clone();
        glib::idle_add_local_once(move || super::surface_changed(&target));
    };
    gtk_window.connect_map(changed.clone());
    // Drop the old proxy synchronously: GTK may reuse its surface pointer
    // before the idle callback runs.
    gtk_window.connect_unmap(detach);
    gtk_window.connect_unmap(changed);
    // Before GTK destroys the surface, while the effect is still valid.
    gtk_window.connect_unrealize(detach);
}

fn detach(window: &gtk::ApplicationWindow) {
    window.set_app_paintable(false);
    WINDOWS.with_borrow_mut(|windows| {
        if let Some(blur) = windows
            .iter_mut()
            .find(|blur| blur.window.upgrade().as_ref() == Some(window))
        {
            blur.wanted = false;
            if let Some(attached) = blur.attached.take() {
                destroy(attached.effect);
            }
        }
    });
}

/// GTK's current `wl_surface` for the window, or null.
fn surface_of(gtk_window: &gtk::ApplicationWindow) -> *mut c_void {
    let Some(gdk_window) = gtk_window.window() else {
        return std::ptr::null_mut();
    };
    let gdk_window: *mut gtk::gdk::ffi::GdkWindow = gdk_window.to_glib_none().0;
    // SAFETY: a live GdkWindow, checked to be a Wayland one before asking for
    // its surface (null while GTK has none).
    unsafe {
        if glib::gobject_ffi::g_type_check_instance_is_a(
            gdk_window.cast(),
            gdk_wayland_sys::gdk_wayland_window_get_type(),
        ) == glib::ffi::GFALSE
        {
            return std::ptr::null_mut();
        }
        gdk_wayland_sys::gdk_wayland_window_get_wl_surface(gdk_window.cast())
    }
}

fn destroy(effect: SurfaceEffect) {
    match effect {
        SurfaceEffect::Ext(effect) => effect.destroy(),
        SurfaceEffect::Kde(effect) => effect.release(),
    }
}

/// Bring a window's surface in line with whether it wants blur.
fn refresh(gtk_window: &gtk::ApplicationWindow) -> Result<Apply, String> {
    let surface = surface_of(gtk_window);
    WAYLAND.with_borrow_mut(|wayland| {
        let wayland = wayland.as_mut().ok_or("not a Wayland session")?;
        WINDOWS.with_borrow_mut(|windows| {
            let Some(blur) = windows
                .iter_mut()
                .find(|blur| blur.window.upgrade().as_ref() == Some(gtk_window))
            else {
                return Ok(Apply::Deferred);
            };
            // GTK dropped or replaced the surface; its effect is inert.
            if blur
                .attached
                .as_ref()
                .is_some_and(|attached| attached.surface != surface)
            {
                destroy(blur.attached.take().unwrap().effect);
            }
            if surface.is_null() {
                return Ok(if blur.wanted {
                    Apply::Deferred
                } else {
                    Apply::Confirmed
                });
            }
            // SAFETY: GTK's live wl_surface for this window, a foreign proxy.
            let id = unsafe { ObjectId::from_ptr(WlSurface::interface(), surface.cast()) }
                .map_err(|error| error.to_string())?;
            let wl_surface =
                WlSurface::from_id(&wayland.conn, id).map_err(|error| error.to_string())?;
            let queue = wayland.queue.handle();
            let globals = &wayland.globals;
            if blur.wanted && blur.attached.is_none() {
                let effect = match (&globals.ext, &globals.kde) {
                    (Some((_, ext)), _) => {
                        SurfaceEffect::Ext(ext.get_background_effect(&wl_surface, &queue, ()))
                    }
                    (None, Some((_, kde))) => {
                        SurfaceEffect::Kde(kde.create(&wl_surface, &queue, ()))
                    }
                    (None, None) => return Err("the compositor has no blur".into()),
                };
                blur.attached = Some(Attached {
                    surface,
                    effect,
                    blurs: false,
                });
            }
            let Some(attached) = blur.attached.as_mut() else {
                return Ok(Apply::Confirmed);
            };
            if attached.blurs == blur.wanted {
                return Ok(Apply::Confirmed);
            }
            if !blur.wanted && matches!(attached.effect, SurfaceEffect::Kde(_)) {
                // KDE takes blur away by surface, and the object goes with it.
                if let Some((_, kde)) = &globals.kde {
                    kde.unset(&wl_surface);
                }
                destroy(blur.attached.take().unwrap().effect);
            } else {
                let region =
                    globals
                        .compositor
                        .as_ref()
                        .filter(|_| blur.wanted)
                        .map(|compositor| {
                            let region = compositor.create_region(&queue, ());
                            region.add(0, 0, WHOLE_SURFACE, WHOLE_SURFACE);
                            region
                        });
                match &attached.effect {
                    SurfaceEffect::Ext(effect) => effect.set_blur_region(region.as_ref()),
                    SurfaceEffect::Kde(effect) => {
                        effect.set_region(region.as_ref());
                        effect.commit();
                    }
                }
                if let Some(region) = region {
                    region.destroy();
                }
                attached.blurs = blur.wanted;
            }
            wayland.conn.flush().map_err(|error| error.to_string())?;
            // GTK commits the surface, and with it the region, on its next frame.
            gtk_window.queue_draw();
            Ok(Apply::Confirmed)
        })
    })
}
