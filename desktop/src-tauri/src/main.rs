// EA Meet desktop: the same web app, bundled into a native window (WebView2 on Windows).
// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        // Opening EA Meet again brings the existing window forward instead of starting a second copy.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        // Lets links in messages open in the person's normal browser.
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("EA Meet could not start");
}
