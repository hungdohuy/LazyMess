/// Every command in `generate_handler!`. Declaring them gives each an
/// `allow-<command>` permission and makes Tauri check all of them against the
/// capabilities, so no window or origin reaches a command it is not granted.
const COMMANDS: &[&str] = &[
    "window_control",
    "get_settings",
    "backdrop_status",
    "autostart_status",
    "open_login_items",
    "update_setting",
    "reset_settings",
    "check_for_updates",
    "update_install_mode",
    "open_manual_update",
    "discovered_update",
    "update_release_notes",
    "install_update",
    "connect_messenger",
    "open_messenger_anyway",
    "open_log_folder",
    "restart_app",
    "open_custom_css",
    "send_test_notification",
    "copy_share_message",
    "open_github",
    "messenger_account",
    "set_messenger_account",
    "messenger_profile",
    "log_out",
    "unsent_messages_count",
    "delete_unsent_messages",
    "open_facebook_language",
    "list_themes",
    "add_theme",
    "remove_theme",
    "open_themes_folder",
    "open_theme_guide",
    "refresh_theme_catalogs",
    "choose_catalog_theme",
    "catalog_theme_preview",
    "inspect_theme_link",
    "add_theme_link",
    "list_theme_sources",
    "remove_theme_source",
    "list_fonts",
    "notification_sounds",
    "choose_notification_sound",
    "preview_notification_sound",
    "copy_messenger_sound",
    "choose_download",
    "prepare_download",
    "share_download",
    "copy_image",
];

/// Release builds never carry debug or inspection code: the `mcp` socket and
/// page-script bridge, `diagnostics` (DevTools, debug-draft updates, extra
/// logging), or debug assertions, which turn on debug-only behaviour. This
/// refuses such a build outright; nothing can switch it off.
fn refuse_debug_code_in_release() {
    let release = std::env::var("PROFILE").as_deref() == Ok("release");
    if !release {
        return;
    }
    for feature in ["MCP", "DIAGNOSTICS"] {
        if std::env::var_os(format!("CARGO_FEATURE_{feature}")).is_some() {
            panic!(
                "refusing a release build with the `{}` feature: debug and inspection \
                 code never ships",
                feature.to_lowercase()
            );
        }
    }
    if std::env::var_os("CARGO_CFG_DEBUG_ASSERTIONS").is_some() {
        panic!("refusing a release build with debug assertions on: debug code never ships");
    }
}

fn main() {
    refuse_debug_code_in_release();
    println!("cargo:rerun-if-env-changed=CHATPANE_BUILD_REVISION");
    let revision = std::env::var("CHATPANE_BUILD_REVISION").unwrap_or_else(|_| "local".into());
    assert!(
        revision == "local"
            || (revision.len() == 40 && revision.bytes().all(|b| b.is_ascii_hexdigit()))
    );
    println!("cargo:rustc-env=CHATPANE_BUILD_REVISION={revision}");
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run the Tauri build script");
}
