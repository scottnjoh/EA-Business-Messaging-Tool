// EA Meet desktop: the same web app, bundled into a native window (WebView2 on Windows).
//
// Everything people see is the web app in ../../web. This file only adds what a browser
// tab can't do: a tray icon with an unread badge, staying open in the background so calls
// and alerts still arrive, start at sign-in, eameet:// links, a Save dialog for downloads,
// and updates. The web app talks to it through web/src/lib/desktop.ts.

// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{PermissionKind, PermissionResponse},
    AppHandle, Emitter, Manager, UserAttentionType, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;

const MAIN: &str = "main";
const TRAY: &str = "main";
/// The small window that keeps a call on top of other programs (web/call.html).
const CALL: &str = "call";
/// Windows starts EA Meet with this when "Start EA Meet when I sign in" is on: stay in the tray.
const HIDDEN_ARG: &str = "--hidden";

const TRAY_ICON: &[u8] = include_bytes!("../icons/tray.png");
const TRAY_ICON_UNREAD: &[u8] = include_bytes!("../icons/tray-unread.png");

/// Small red count shown on the taskbar button.
#[cfg(windows)]
fn badge(count: u32) -> Option<&'static [u8]> {
    Some(match count {
        0 => return None,
        1 => include_bytes!("../icons/badge-1.png"),
        2 => include_bytes!("../icons/badge-2.png"),
        3 => include_bytes!("../icons/badge-3.png"),
        4 => include_bytes!("../icons/badge-4.png"),
        5 => include_bytes!("../icons/badge-5.png"),
        6 => include_bytes!("../icons/badge-6.png"),
        7 => include_bytes!("../icons/badge-7.png"),
        8 => include_bytes!("../icons/badge-8.png"),
        9 => include_bytes!("../icons/badge-9.png"),
        _ => include_bytes!("../icons/badge-9plus.png"),
    })
}

/// Brings the window back (from the tray or the taskbar) and puts it in front.
fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// The web app calls this when someone clicks an alert.
#[tauri::command]
fn show_window(app: AppHandle) {
    show_main(&app);
}

/// An incoming call: bring the window back without taking the keyboard away from what the
/// person is typing in, and flash the taskbar button until they look.
#[tauri::command]
fn call_attention(app: AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN) {
        if !w.is_visible().unwrap_or(true) {
            let _ = w.show();
        }
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        let _ = w.request_user_attention(Some(UserAttentionType::Critical));
    }
}

/// Should the small call window be there? It takes a moment to open, and EA Meet may be back in front by then.
static CALL_WANTED: AtomicBool = AtomicBool::new(false);
const CALL_SIZE: (f64, f64) = (340.0, 236.0);

/// During a call, once another program is in front: a small window in the corner, on top of
/// everything, with the call's buttons. It never takes the keyboard when it opens, and people
/// you share your screen with don't see it. (Async, because Windows can't open a window from
/// inside an ordinary command.)
#[tauri::command]
async fn show_call_window(app: AppHandle) -> Result<(), String> {
    CALL_WANTED.store(true, Ordering::SeqCst);
    if app.get_webview_window(CALL).is_some() {
        return Ok(());
    }
    let main = app.get_webview_window(MAIN).ok_or("EA Meet has no window")?;
    let mut small = WebviewWindowBuilder::new(&app, CALL, WebviewUrl::App("call.html".into()))
        .title("EA Meet")
        .inner_size(CALL_SIZE.0, CALL_SIZE.1)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .content_protected(true);
    // Windows refuses a second window whose browser settings differ from the first one's.
    if let Some(args) = app.config().app.windows.iter().find(|w| w.label == MAIN).and_then(|w| w.additional_browser_args.as_deref()) {
        small = small.additional_browser_args(args);
    }
    // The bottom right corner of the screen EA Meet is on, above the taskbar.
    if let Some(screen) = main.current_monitor().ok().flatten().or(main.primary_monitor().ok().flatten()) {
        let (area, scale) = (screen.work_area(), screen.scale_factor());
        let x = (area.position.x as f64 + area.size.width as f64) / scale - CALL_SIZE.0 - 16.0;
        let y = (area.position.y as f64 + area.size.height as f64) / scale - CALL_SIZE.1 - 16.0;
        small = small.position(x, y);
    }
    let small = small.build().map_err(|e| e.to_string())?;
    if !CALL_WANTED.load(Ordering::SeqCst) {
        let _ = small.destroy();
    }
    Ok(())
}

#[tauri::command]
fn hide_call_window(app: AppHandle) {
    CALL_WANTED.store(false, Ordering::SeqCst);
    if let Some(w) = app.get_webview_window(CALL) {
        let _ = w.destroy();
    }
}

/// The language of the few texts Windows shows for us. The page says which one when it opens.
static FRENCH: AtomicBool = AtomicBool::new(false);
fn say(english: &'static str, french: &'static str) -> &'static str {
    if FRENCH.load(Ordering::Relaxed) { french } else { english }
}

#[tauri::command]
fn set_language(app: AppHandle, lang: String) {
    FRENCH.store(lang == "fr", Ordering::Relaxed);
    if let (Some(tray), Ok(menu)) = (app.tray_by_id(TRAY), tray_menu(&app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "open", say("Open EA Meet", "Ouvrir EA Meet"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", say("Quit EA Meet", "Quitter EA Meet"), true, None::<&str>)?;
    Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &quit])
}

/// Unread messages: a red dot on the tray icon and the count on the taskbar button.
#[tauri::command]
fn set_unread(app: AppHandle, count: u32) {
    if let Some(tray) = app.tray_by_id(TRAY) {
        let icon = if count > 0 { TRAY_ICON_UNREAD } else { TRAY_ICON };
        let _ = tray.set_icon(Image::from_bytes(icon).ok());
        let tip = match count {
            0 => "EA Meet".to_string(),
            1 => say("EA Meet: 1 unread message", "EA Meet : 1 message non lu").to_string(),
            n => format!("{}{n} {}", say("EA Meet: ", "EA Meet : "), say("unread messages", "messages non lus")),
        };
        let _ = tray.set_tooltip(Some(tip));
    }
    #[cfg(windows)]
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.set_overlay_icon(badge(count).and_then(|b| Image::from_bytes(b).ok()));
    }
}

/// Download: ask where to save (starting in Downloads), then write the file there.
/// The file's bytes are the request body; its name comes in the x-file-name header.
/// Returns the saved path, or nothing if the person pressed Cancel.
#[tauri::command]
async fn save_file(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Option<String>, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("No file was sent.".into());
    };
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_encoding::percent_decode_str(v).decode_utf8_lossy().into_owned())
        .map(|n| safe_file_name(&n))
        .unwrap_or_else(|| "download".into());

    let mut dialog = app.dialog().file().set_title(say("Save file", "Enregistrer le fichier")).set_file_name(&name);
    if let Ok(dir) = app.path().download_dir() {
        dialog = dialog.set_directory(dir);
    }
    if let Some(ext) = std::path::Path::new(&name).extension().and_then(|e| e.to_str()) {
        dialog = dialog.add_filter(if FRENCH.load(Ordering::Relaxed) { format!("Fichier {}", ext.to_uppercase()) } else { format!("{} file", ext.to_uppercase()) }, &[ext]);
    }
    let Some(picked) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| format!("Could not save the file: {e}"))?;
    Ok(Some(path.display().to_string()))
}

/// A file name only: no folders, and none of the characters Windows refuses.
fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').to_string();
    if cleaned.is_empty() { "download".into() } else { cleaned }
}

/// Where EA Meet notes that it was in the tray when it updated itself.
fn quiet_restart_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("quiet-restart"))
}

/// Called just before EA Meet updates itself while nobody is using it: if its window is
/// tucked away in the tray, the new version starts there too instead of popping up.
#[tauri::command]
fn restart_quietly(app: AppHandle) {
    let hidden = app.get_webview_window(MAIN).is_some_and(|w| !w.is_visible().unwrap_or(true));
    if let (true, Some(file)) = (hidden, quiet_restart_file(&app)) {
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(file, "");
    }
}

/// Did EA Meet just update itself from the tray? The note counts once, and for ten minutes.
fn restarted_quietly(app: &AppHandle) -> bool {
    let Some(file) = quiet_restart_file(app) else { return false };
    let recent = std::fs::metadata(&file)
        .and_then(|m| m.modified())
        .is_ok_and(|t| t.elapsed().is_ok_and(|age| age.as_secs() < 600));
    let _ = std::fs::remove_file(&file);
    recent
}

/// Really close EA Meet (closing the window only hides it in the tray).
#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

fn main() {
    tauri::Builder::default()
        // Must be first. Opening EA Meet again (the Start menu, an eameet:// link, or a
        // clicked alert) brings the running window forward instead of starting a second copy.
        // Links are handed to the deep-link plugin, which tells the web app.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
            let _ = app.emit("desktop://activated", ());
        }))
        // eameet:// links (invite, password reset and sign-in emails).
        .plugin(tauri_plugin_deep_link::init())
        // Links in messages open in the person's normal browser.
        .plugin(tauri_plugin_opener::init())
        // Windows alerts for new messages and incoming calls.
        .plugin(tauri_plugin_notification::init())
        // "Start EA Meet when I sign in to Windows" (Settings). Starts in the tray.
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![HIDDEN_ARG]),
        ))
        // The Save dialog for downloads.
        .plugin(tauri_plugin_dialog::init())
        // Updates from GitHub Releases, checked against the public key in tauri.conf.json.
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Calls: EA Meet's own pages may use the microphone and camera without the
        // "tauri.localhost wants to use your microphone" question a browser would ask.
        // (Windows' own privacy switches under Settings > Privacy still apply.)
        .on_permission_request(|webview, kind| {
            let ours = webview
                .url()
                .map(|u| matches!(u.host_str(), Some("tauri.localhost") | Some("localhost")))
                .unwrap_or(false);
            match kind {
                PermissionKind::Microphone | PermissionKind::Camera if ours => PermissionResponse::Allow,
                _ => PermissionResponse::Default,
            }
        })
        .invoke_handler(tauri::generate_handler![show_window, call_attention, show_call_window, hide_call_window, set_unread, set_language, save_file, restart_quietly, quit])
        .setup(|app| {
            // While developing (tauri dev) there is no installer to register eameet:// links.
            #[cfg(all(debug_assertions, any(windows, target_os = "linux")))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }

            // Tray icon: click to open, right-click for the menu.
            let menu = tray_menu(app.handle())?;
            TrayIconBuilder::with_id(TRAY)
                .icon(Image::from_bytes(TRAY_ICON)?)
                .tooltip("EA Meet")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;

            // The window starts hidden (tauri.conf.json) so that starting with Windows can
            // leave it in the tray. Any other start shows it straight away.
            let quietly = restarted_quietly(app.handle());
            if !quietly && !std::env::args().any(|a| a == HIDDEN_ARG) {
                show_main(app.handle());
            }
            Ok(())
        })
        // Closing the window keeps EA Meet running in the tray, so calls and alerts still
        // arrive. "Quit EA Meet" in the tray menu closes it for real.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == MAIN {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.app_handle().emit("desktop://hidden-to-tray", ());
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("EA Meet could not start");
}
