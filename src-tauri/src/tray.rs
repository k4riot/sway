//! The tray icon: a tooltip with what Sway is doing ("Working: add dark mode", "Done", "Needs you"), a click to
//! bring the window back, and Show / Quit in its menu.

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

const ID: &str = "sway-tray";

fn show(app: &AppHandle) {
    if let Some(w) = app.webview_windows().values().next() {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let show_i = MenuItem::with_id(app, "show", "Show Sway", true, None::<&str>)?;
    let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_i, &quit_i])?;
    let mut b = TrayIconBuilder::with_id(ID)
        .tooltip("Sway")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id.as_ref() {
            "show" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.build(app)?;
    Ok(())
}

/// Updates the tooltip ("Sway · Working: …"). Long text is cut (Windows allows ~127 characters).
pub fn set_state(app: &AppHandle, text: &str) {
    if let Some(t) = app.tray_by_id(ID) {
        let mut s: String = format!("Sway · {}", text.trim());
        if s.chars().count() > 120 {
            s = s.chars().take(117).collect::<String>() + "...";
        }
        let _ = t.set_tooltip(Some(s));
    }
}
