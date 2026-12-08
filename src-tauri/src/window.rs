//! Window modes (normal / mini widget) and the taskbar overlay badge.

use tauri::WebviewWindow;
#[cfg(desktop)]
use tauri::{LogicalSize, PhysicalPosition};

#[cfg(desktop)]
const MINI_W: f64 = 290.0;
#[cfg(desktop)]
const MINI_H: f64 = 138.0;
#[cfg(desktop)]
const MARGIN: f64 = 10.0;

/// mode: "mini" | "normal"; corner: "br" | "bl" | "tr" | "tl".
/// Everything is changed on the live window, so no reload is needed.
/// No-op on mobile, where there is a single full-screen window.
#[tauri::command]
#[allow(unused_variables)]
pub fn set_window_mode(window: WebviewWindow, mode: String, corner: Option<String>) -> Result<(), String> {
    #[cfg(mobile)]
    return Ok(());
    #[cfg(desktop)]
    set_mode_desktop(window, mode, corner)
}

#[cfg(desktop)]
fn set_mode_desktop(window: WebviewWindow, mode: String, corner: Option<String>) -> Result<(), String> {
    let e = |x: tauri::Error| x.to_string();
    if mode == "mini" {
        let _ = window.unminimize();
        let _ = window.unmaximize();
        window.set_decorations(false).map_err(e)?;
        window.set_resizable(false).map_err(e)?;
        window.set_min_size(None::<LogicalSize<f64>>).map_err(e)?;
        window.set_size(LogicalSize::new(MINI_W, MINI_H)).map_err(e)?;
        window.set_always_on_top(true).map_err(e)?;
        place_corner(&window, corner.as_deref().unwrap_or("br"))?;
        // Clicks still work, but popping up never steals focus from what the user is typing in.
        let _ = window.set_focusable(false);
        *CORNER.lock().unwrap() = corner.unwrap_or_else(|| "br".into());
    } else {
        PEEK_WATCH.store(false, Ordering::SeqCst);
        let _ = window.set_focusable(true);
        window.set_always_on_top(false).map_err(e)?;
        window.set_decorations(true).map_err(e)?;
        window.set_resizable(true).map_err(e)?;
        window.set_min_size(Some(LogicalSize::new(400.0, 300.0))).map_err(e)?;
        window.set_size(LogicalSize::new(1280.0, 800.0)).map_err(e)?;
        window.center().map_err(e)?;
    }
    let _ = window.show();
    Ok(())
}

#[cfg(desktop)]
fn place_corner(window: &WebviewWindow, corner: &str) -> Result<(), String> {
    let mon = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or(window.primary_monitor().map_err(|e| e.to_string())?)
        .ok_or("no monitor")?;
    // work_area excludes the taskbar, so "br" sits right above the clock.
    let wa = mon.work_area();
    let scale = mon.scale_factor();
    let (w, h) = ((MINI_W * scale).round() as i32, (MINI_H * scale).round() as i32);
    let m = (MARGIN * scale).round() as i32;
    let (ax, ay) = (wa.position.x, wa.position.y);
    let (aw, ah) = (wa.size.width as i32, wa.size.height as i32);
    let x = if corner.ends_with('l') { ax + m } else { ax + aw - w - m };
    let y = if corner.starts_with('t') { ay + m } else { ay + ah - h - m };
    window.set_position(PhysicalPosition::new(x, y)).map_err(|e| e.to_string())
}

/// Sets (rgba = Some) or clears (None) the Windows taskbar overlay icon.
/// The frontend renders the number into a 32x32 RGBA buffer.
#[tauri::command]
#[allow(unused_variables)]
pub fn set_badge(window: WebviewWindow, rgba: Option<Vec<u8>>, size: u32) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let icon = match rgba {
            Some(buf) if buf.len() as u32 == size * size * 4 => Some(tauri::image::Image::new_owned(buf, size, size)),
            Some(_) => return Err("bad badge buffer".into()),
            None => None,
        };
        return window.set_overlay_icon(icon).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "windows"))]
    Ok(())
}

// ---------------- mini widget auto-hide ----------------
// The widget hides itself after a few seconds; a background thread watches the mouse and
// brings it back when the cursor reaches the widget's screen corner (a "hot corner").

#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(desktop)]
use std::sync::Mutex;

#[cfg(desktop)]
static PEEK_WATCH: AtomicBool = AtomicBool::new(false);
#[cfg(desktop)]
static CORNER: Mutex<String> = Mutex::new(String::new());
/// The cursor must leave the hot corner once after hiding, so a resting mouse does not make the widget flicker.
#[cfg(desktop)]
static ARMED: AtomicBool = AtomicBool::new(false);
/// Hot-corner size in logical pixels.
#[cfg(desktop)]
const HOT: f64 = 28.0;

#[tauri::command]
#[allow(unused_variables)]
pub fn mini_hide(window: WebviewWindow, corner: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        *CORNER.lock().unwrap() = corner;
        window.hide().map_err(|e| e.to_string())?;
        ARMED.store(false, Ordering::SeqCst);
        PEEK_WATCH.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[tauri::command]
#[allow(unused_variables)]
pub fn mini_show(window: WebviewWindow) -> Result<(), String> {
    #[cfg(desktop)]
    {
        PEEK_WATCH.store(false, Ordering::SeqCst);
        window.show().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Called once from setup.
#[cfg(desktop)]
pub fn start_peek_watcher(app: tauri::AppHandle) {
    use tauri::{Emitter, Manager};
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(200));
        if !PEEK_WATCH.load(Ordering::SeqCst) {
            continue;
        }
        let Some(w) = app.get_webview_window("main") else { continue };
        let Ok(cur) = w.cursor_position() else { continue };
        let mon = w.current_monitor().ok().flatten().or_else(|| w.primary_monitor().ok().flatten());
        let Some(mon) = mon else { continue };
        let wa = mon.work_area();
        let hot = HOT * mon.scale_factor();
        let (l, t) = (wa.position.x as f64, wa.position.y as f64);
        let (r, b) = (l + wa.size.width as f64, t + wa.size.height as f64);
        let corner = CORNER.lock().unwrap().clone();
        let in_x = if corner.ends_with('l') { cur.x >= l - 2.0 && cur.x <= l + hot } else { cur.x <= r + 2.0 && cur.x >= r - hot };
        let in_y = if corner.starts_with('t') { cur.y >= t - 2.0 && cur.y <= t + hot } else { cur.y <= b + 2.0 && cur.y >= b - hot };
        if !(in_x && in_y) {
            ARMED.store(true, Ordering::SeqCst);
            continue;
        }
        if ARMED.load(Ordering::SeqCst) && PEEK_WATCH.swap(false, Ordering::SeqCst) {
            let _ = w.show();
            let _ = app.emit("mini-peek", ());
        }
    });
}
