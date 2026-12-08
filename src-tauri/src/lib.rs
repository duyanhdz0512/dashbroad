mod auth;
mod calendar;
mod store;
mod window;

use tauri::Manager;

/// Root folder for user data: %APPDATA%/DailyDashboard on Windows.
pub fn data_root() -> std::path::PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| std::env::temp_dir());
    let dir = base.join("DailyDashboard");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

#[tauri::command]
fn notify(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn autostart_get(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn autostart_set(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    let al = app.autolaunch();
    if enabled {
        al.enable().map_err(|e| e.to_string())?;
    } else {
        al.disable().map_err(|e| e.to_string())?;
    }
    al.is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn open_data_folder() -> Result<(), String> {
    tauri_plugin_opener::open_path(data_root(), None::<&str>).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .manage(auth::AuthState::default())
        .invoke_handler(tauri::generate_handler![
            auth::auth_status,
            auth::auth_login,
            auth::auth_logout,
            auth::import_client_json,
            calendar::fetch_events,
            store::store_read,
            store::store_write,
            store::store_delete,
            store::store_list,
            store::load_config,
            window::set_window_mode,
            window::set_badge,
            notify,
            autostart_get,
            autostart_set,
            open_data_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Daily Dashboard");
}
