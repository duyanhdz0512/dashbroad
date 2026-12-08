mod auth;
mod calendar;
mod drive;
mod store;
mod window;

use std::path::PathBuf;
use std::sync::OnceLock;
#[cfg(desktop)]
use tauri::Manager;

static DATA_ROOT: OnceLock<PathBuf> = OnceLock::new();

/// Root folder for user data.
/// Windows: %APPDATA%/DailyDashboard. Android: the app's private data dir.
pub fn data_root() -> PathBuf {
    let dir = DATA_ROOT
        .get_or_init(|| {
            dirs::config_dir()
                .unwrap_or_else(std::env::temp_dir)
                .join("DailyDashboard")
        })
        .clone();
    let _ = std::fs::create_dir_all(&dir);
    dir
}

#[tauri::command]
fn platform() -> &'static str {
    std::env::consts::OS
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

/// Asks for notification permission (Android 13+ shows a prompt; desktop is always granted).
#[tauri::command]
fn notify_permission(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_notification::{NotificationExt, PermissionState};
    let n = app.notification();
    let state = match n.permission_state().map_err(|e| e.to_string())? {
        PermissionState::Granted => PermissionState::Granted,
        _ => n.request_permission().map_err(|e| e.to_string())?,
    };
    Ok(state == PermissionState::Granted)
}

#[tauri::command]
#[allow(unused_variables)]
fn autostart_get(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_autostart::ManagerExt;
        return app.autolaunch().is_enabled().map_err(|e| e.to_string());
    }
    #[cfg(mobile)]
    Ok(false)
}

#[tauri::command]
#[allow(unused_variables)]
fn autostart_set(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_autostart::ManagerExt;
        let al = app.autolaunch();
        if enabled {
            al.enable().map_err(|e| e.to_string())?;
        } else {
            al.disable().map_err(|e| e.to_string())?;
        }
        return al.is_enabled().map_err(|e| e.to_string());
    }
    #[cfg(mobile)]
    Ok(false)
}

#[derive(serde::Serialize)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

/// Looks for a newer signed release (latest.json on GitHub Releases). Desktop only.
#[tauri::command]
#[allow(unused_variables)]
async fn update_check(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_updater::UpdaterExt;
        let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
        return Ok(update.map(|u| UpdateInfo { version: u.version.clone(), notes: u.body.clone() }));
    }
    #[cfg(mobile)]
    Ok(None)
}

/// Downloads, verifies the signature, installs, then restarts the app.
#[tauri::command]
#[allow(unused_variables)]
async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_updater::UpdaterExt;
        let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
        let Some(update) = update else { return Err("No update available".into()) };
        update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
        app.restart();
    }
    #[cfg(mobile)]
    Err("Not available on this device".into())
}

#[tauri::command]
fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
#[allow(unused_variables)]
fn open_data_folder(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_opener::OpenerExt;
        return app.opener().open_path(data_root().display().to_string(), None::<&str>).map_err(|e| e.to_string());
    }
    #[cfg(mobile)]
    Err("Not available on this device".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ));

    builder
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|_app| {
            #[cfg(mobile)]
            {
                use tauri::Manager;
                if let Ok(dir) = _app.path().app_data_dir() {
                    let _ = DATA_ROOT.set(dir);
                }
            }
            Ok(())
        })
        .manage(auth::AuthState::default())
        .invoke_handler(tauri::generate_handler![
            auth::auth_status,
            auth::auth_login,
            auth::auth_logout,
            auth::import_client_json,
            calendar::fetch_events,
            drive::drive_pull,
            drive::drive_push,
            store::store_read,
            store::store_write,
            store::store_delete,
            store::store_list,
            store::load_config,
            window::set_window_mode,
            window::set_badge,
            platform,
            notify,
            notify_permission,
            autostart_get,
            autostart_set,
            open_data_folder,
            update_check,
            update_install,
            app_version,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Daily Dashboard");
}
