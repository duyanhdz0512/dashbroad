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
        MINI_ACTIVE.store(true, Ordering::SeqCst);
    } else {
        MINI_ACTIVE.store(false, Ordering::SeqCst);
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
// "Collapsed" = the widget shrinks to a thin tab on the screen edge next to its corner.
// The screen edge is an easy target (the mouse stops there), and hovering the tab expands the widget.

#[cfg(desktop)]
const TAB_W: f64 = 8.0;
#[cfg(desktop)]
const TAB_H: f64 = 90.0;

#[tauri::command]
#[allow(unused_variables)]
pub fn mini_collapse(window: WebviewWindow, collapsed: bool, corner: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if !collapsed {
            window.set_size(LogicalSize::new(MINI_W, MINI_H)).map_err(|e| e.to_string())?;
            return place_corner(&window, &corner);
        }
        let mon = window
            .current_monitor()
            .map_err(|e| e.to_string())?
            .or(window.primary_monitor().map_err(|e| e.to_string())?)
            .ok_or("no monitor")?;
        let wa = mon.work_area();
        let scale = mon.scale_factor();
        let (tw, th) = ((TAB_W * scale).round() as i32, (TAB_H * scale).round() as i32);
        let m = (MARGIN * scale).round() as i32;
        let wh = (MINI_H * scale).round() as i32;
        let (ax, ay) = (wa.position.x, wa.position.y);
        let (aw, ah) = (wa.size.width as i32, wa.size.height as i32);
        // Flush against the left/right screen edge, vertically centred on where the widget sits.
        let x = if corner.ends_with('l') { ax } else { ax + aw - tw };
        let wy = if corner.starts_with('t') { ay + m } else { ay + ah - wh - m };
        let y = wy + (wh - th) / 2;
        window.set_size(LogicalSize::new(TAB_W, TAB_H)).map_err(|e| e.to_string())?;
        window.set_position(PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ---------------- hover tracking ----------------
// DOM mouseenter/mouseleave are unreliable on a non-focusable, always-on-top window that resizes under
// the cursor (Windows reported: mouseleave never fired). So Rust polls the cursor and tells the frontend.

#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(desktop)]
static MINI_ACTIVE: AtomicBool = AtomicBool::new(false);

/// Called once from setup. Emits "mini-hover" (bool) whenever the cursor enters or leaves the widget.
#[cfg(desktop)]
pub fn start_hover_watcher(app: tauri::AppHandle) {
    use tauri::{Emitter, Manager};
    std::thread::spawn(move || {
        let mut last: Option<bool> = None;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(120));
            if !MINI_ACTIVE.load(Ordering::SeqCst) {
                last = None;
                continue;
            }
            let Some(w) = app.get_webview_window("main") else { continue };
            let (Ok(cur), Ok(pos), Ok(size)) = (w.cursor_position(), w.outer_position(), w.outer_size()) else { continue };
            // The expanded widget sits MARGIN px from the screen edge while the cursor that opened it rests
            // on the edge: count a small slack around it as "inside" so it does not collapse under a resting mouse.
            let scale = w.scale_factor().unwrap_or(1.0);
            let slack = if size.width as f64 > 50.0 * scale { (MARGIN + 6.0) * scale } else { 0.0 };
            let inside = cur.x >= pos.x as f64 - slack
                && cur.x < (pos.x + size.width as i32) as f64 + slack
                && cur.y >= pos.y as f64 - slack
                && cur.y < (pos.y + size.height as i32) as f64 + slack;
            if last != Some(inside) {
                last = Some(inside);
                let _ = app.emit("mini-hover", inside);
            }
        }
    });
}
