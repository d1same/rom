use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::{save_settings_to_disk, AppState};
use crate::win32;

const TRAY_ID: &str = "rom-tray";

fn accent_for_state(state: &str, theme: &str) -> [u8; 4] {
    match state {
        "alert" | "on_hold" => [229, 154, 60, 255],
        "scanning" | "on_call" | "thinking" => [94, 168, 245, 255],
        "focus_sprint" => [217, 119, 87, 255],
        _ => match theme {
            "carbon_amber" | "cyber_amber" => [229, 154, 60, 255],
            "nordic_slate" | "cobalt_noc" => [94, 168, 245, 255],
            "espresso_copper" | "synth_violet" => [217, 119, 87, 255],
            "monochrome_ink" | "stealth_slate" => [228, 228, 231, 255],
            "paper_light" => [21, 128, 61, 255],
            _ => [79, 209, 165, 255],
        },
    }
}

fn set_px(rgba: &mut [u8], size: usize, x: i32, y: i32, c: [u8; 4]) {
    if x >= 0 && y >= 0 && (x as usize) < size && (y as usize) < size {
        let idx = ((y as usize) * size + (x as usize)) * 4;
        rgba[idx..idx + 4].copy_from_slice(&c);
    }
}

fn fill_rect(rgba: &mut [u8], size: usize, x0: i32, y0: i32, w: i32, h: i32, c: [u8; 4]) {
    for y in y0..(y0 + h) {
        for x in x0..(x0 + w) {
            set_px(rgba, size, x, y, c);
        }
    }
}

fn fill_circle(rgba: &mut [u8], size: usize, cx: i32, cy: i32, r: i32, c: [u8; 4]) {
    for y in (cy - r)..=(cy + r) {
        for x in (cx - r)..=(cx + r) {
            let dx = x - cx;
            let dy = y - cy;
            if dx * dx + dy * dy <= r * r {
                set_px(rgba, size, x, y, c);
            }
        }
    }
}

/// Renders a crisp 32x32 RGBA system tray icon tailored to the active mascot skin, state & theme.
pub fn render_tray_icon(skin: &str, state: &str, theme: &str) -> Image<'static> {
    let size: usize = 32;
    let mut rgba = vec![0u8; size * size * 4];
    let accent = accent_for_state(state, theme);
    let dark = [24u8, 32, 38, 255];
    let sage = [139u8, 168, 154, 255];
    let cream = [233u8, 239, 231, 255];
    let slate = [75u8, 88, 108, 255];

    match skin {
        "cyber_wizard" => {
            for row in 0..14 {
                let half = (row * 10) / 14 + 1;
                fill_rect(&mut rgba, size, 16 - half, 2 + row, half * 2, 1, slate);
            }
            fill_rect(&mut rgba, size, 3, 15, 26, 3, slate);
            fill_rect(&mut rgba, size, 8, 18, 16, 7, dark);
            fill_rect(&mut rgba, size, 11, 20, 3, 3, accent);
            fill_rect(&mut rgba, size, 18, 20, 3, 3, accent);
            fill_rect(&mut rgba, size, 9, 25, 14, 5, cream);
        }
        "neo_clip" => {
            fill_rect(&mut rgba, size, 4, 10, 24, 12, cream);
            fill_rect(&mut rgba, size, 7, 13, 18, 6, dark);
            fill_rect(&mut rgba, size, 10, 15, 3, 2, accent);
            fill_rect(&mut rgba, size, 19, 15, 3, 2, accent);
            fill_rect(&mut rgba, size, 4, 9, 24, 1, accent);
            fill_rect(&mut rgba, size, 4, 22, 24, 1, accent);
        }
        "stealth_orb" => {
            fill_circle(&mut rgba, size, 16, 16, 13, slate);
            fill_circle(&mut rgba, size, 16, 16, 9, dark);
            fill_circle(&mut rgba, size, 16, 16, 5, accent);
        }
        "cyber_rover" => {
            fill_rect(&mut rgba, size, 3, 10, 5, 11, sage);
            fill_rect(&mut rgba, size, 24, 10, 5, 11, sage);
            fill_rect(&mut rgba, size, 7, 7, 18, 19, cream);
            fill_rect(&mut rgba, size, 10, 11, 12, 10, dark);
            fill_rect(&mut rgba, size, 12, 14, 3, 3, accent);
            fill_rect(&mut rgba, size, 17, 14, 3, 3, accent);
        }
        "rack_mate" => {
            fill_rect(&mut rgba, size, 2, 9, 4, 14, slate);
            fill_rect(&mut rgba, size, 26, 9, 4, 14, slate);
            fill_rect(&mut rgba, size, 6, 8, 20, 16, dark);
            fill_rect(&mut rgba, size, 8, 10, 16, 9, [18, 28, 34, 255]);
            fill_rect(&mut rgba, size, 11, 13, 3, 3, accent);
            fill_rect(&mut rgba, size, 18, 13, 3, 3, accent);
            fill_rect(&mut rgba, size, 8, 21, 9, 2, sage);
            fill_rect(&mut rgba, size, 20, 21, 2, 2, accent);
            fill_rect(&mut rgba, size, 23, 21, 2, 2, accent);
        }
        _ => {
            fill_rect(&mut rgba, size, 15, 2, 2, 5, sage);
            fill_circle(&mut rgba, size, 16, 3, 2, accent);
            fill_rect(&mut rgba, size, 4, 7, 24, 21, dark);
            fill_rect(&mut rgba, size, 5, 8, 22, 19, sage);
            fill_rect(&mut rgba, size, 8, 8, 19, 19, cream);
            fill_rect(&mut rgba, size, 10, 10, 15, 12, dark);
            fill_rect(&mut rgba, size, 12, 14, 3, 3, accent);
            fill_rect(&mut rgba, size, 20, 14, 3, 3, accent);
            fill_rect(&mut rgba, size, 15, 18, 5, 2, accent);
            fill_rect(&mut rgba, size, 11, 24, 9, 2, sage);
        }
    }

    Image::new_owned(rgba, size as u32, size as u32)
}

pub fn update_tray_visuals(app: &AppHandle) {
    let state_ref = app.state::<AppState>();
    let (skin, theme) = state_ref
        .settings
        .lock()
        .map(|s| (s.skin.clone(), s.theme.clone()))
        .unwrap_or_else(|_| ("rom_classic".to_string(), "mint_phosphor".to_string()));
    let mascot_state = state_ref
        .mascot_state
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| "idle".to_string());

    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let icon = render_tray_icon(&skin, &mascot_state, &theme);
        let _ = tray.set_icon(Some(icon));
        let tooltip = format!(
            "Rom v{} ({}) — {}",
            env!("CARGO_PKG_VERSION"),
            skin.replace('_', " "),
            mascot_state.replace('_', " ")
        );
        let _ = tray.set_tooltip(Some(tooltip));
    }
}

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let toggle_item = MenuItem::with_id(app, "toggle_mascot", "Show / Hide Rom (Ctrl+Shift+Space)", true, None::<&str>).map_err(|e| e.to_string())?;
    let hud_item = MenuItem::with_id(app, "open_hud", "Ask Rom (Quick Bar)", true, None::<&str>).map_err(|e| e.to_string())?;
    let settings_item = MenuItem::with_id(app, "open_settings", "Rom Settings & Hub...", true, None::<&str>).map_err(|e| e.to_string())?;
    let snip_item = MenuItem::with_id(app, "region_snip", "Region Snip Vision (Ctrl+Alt+S)", true, None::<&str>).map_err(|e| e.to_string())?;
    let dump_item = MenuItem::with_id(app, "brain_dump", "Voice Ask (Ctrl+Alt+V)", true, None::<&str>).map_err(|e| e.to_string())?;

    let skin_rom = MenuItem::with_id(app, "skin:rom_classic", "1. Rom Classic (Pocket-CRT)", true, None::<&str>).map_err(|e| e.to_string())?;
    let skin_wiz = MenuItem::with_id(app, "skin:cyber_wizard", "2. SysWizard (Cyber Merlin)", true, None::<&str>).map_err(|e| e.to_string())?;
    let skin_clip = MenuItem::with_id(app, "skin:neo_clip", "3. Neo-Clip (Cyber Paperclip)", true, None::<&str>).map_err(|e| e.to_string())?;
    let skin_rov = MenuItem::with_id(app, "skin:cyber_rover", "4. Cyber Rover (Bot Pup)", true, None::<&str>).map_err(|e| e.to_string())?;
    let skin_orb = MenuItem::with_id(app, "skin:stealth_orb", "Bonus: Stealth Orb (Minimal)", true, None::<&str>).map_err(|e| e.to_string())?;
    let skin_rack = MenuItem::with_id(app, "skin:rack_mate", "Bonus: RackMate (1U Server)", true, None::<&str>).map_err(|e| e.to_string())?;
    let skins_menu = Submenu::with_items(app, "Mascot Skin Pack", true, &[&skin_rom, &skin_wiz, &skin_clip, &skin_rov, &skin_orb, &skin_rack]).map_err(|e| e.to_string())?;

    let th_sage = MenuItem::with_id(app, "theme:obsidian_sage", "Obsidian Sage (Default)", true, None::<&str>).map_err(|e| e.to_string())?;
    let th_amber = MenuItem::with_id(app, "theme:carbon_amber", "Carbon Amber", true, None::<&str>).map_err(|e| e.to_string())?;
    let th_nordic = MenuItem::with_id(app, "theme:nordic_slate", "Nordic Slate", true, None::<&str>).map_err(|e| e.to_string())?;
    let th_copper = MenuItem::with_id(app, "theme:espresso_copper", "Espresso Copper", true, None::<&str>).map_err(|e| e.to_string())?;
    let th_ink = MenuItem::with_id(app, "theme:monochrome_ink", "Monochrome Ink", true, None::<&str>).map_err(|e| e.to_string())?;
    let th_light = MenuItem::with_id(app, "theme:paper_light", "Paper Light", true, None::<&str>).map_err(|e| e.to_string())?;
    let themes_menu = Submenu::with_items(app, "Color Theme", true, &[&th_sage, &th_amber, &th_nordic, &th_copper, &th_ink, &th_light]).map_err(|e| e.to_string())?;

    let vis_always = MenuItem::with_id(app, "vis:always", "Always Visible", true, None::<&str>).map_err(|e| e.to_string())?;
    let vis_peek = MenuItem::with_id(app, "vis:auto_peek", "Auto-Peek (Focus Friendly)", true, None::<&str>).map_err(|e| e.to_string())?;
    let vis_hidden = MenuItem::with_id(app, "vis:hidden", "Hidden in Tray", true, None::<&str>).map_err(|e| e.to_string())?;
    let vis_menu = Submenu::with_items(app, "Visibility Mode", true, &[&vis_always, &vis_peek, &vis_hidden]).map_err(|e| e.to_string())?;

    let update_item = MenuItem::with_id(app, "check_updates", "Check for Updates...", true, None::<&str>).map_err(|e| e.to_string())?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit Rom", true, None::<&str>).map_err(|e| e.to_string())?;

    let sep1 = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    let sep2 = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;

    let menu = Menu::with_items(
        app,
        &[
            &toggle_item,
            &hud_item,
            &settings_item,
            &snip_item,
            &dump_item,
            &sep1,
            &skins_menu,
            &themes_menu,
            &vis_menu,
            &sep2,
            &update_item,
            &quit_item,
        ],
    )
    .map_err(|e| e.to_string())?;

    let state_ref = app.state::<AppState>();
    let (initial_skin, initial_theme) = state_ref
        .settings
        .lock()
        .map(|s| (s.skin.clone(), s.theme.clone()))
        .unwrap_or_else(|_| ("rom_classic".to_string(), "mint_phosphor".to_string()));

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(render_tray_icon(&initial_skin, "idle", &initial_theme))
        .tooltip(format!("Rom v{} — Local MSP Companion", env!("CARGO_PKG_VERSION")))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                crate::toggle_mascot_and_hud(app);
            }
        })
        .on_menu_event(|app, event| {
            let id = event.id.as_ref();
            if id == "toggle_mascot" {
                crate::toggle_mascot_and_hud(app);
            } else if id == "open_hud" {
                let _ = win32::show_hud_anchored(app, Some("chat"));
            } else if id == "open_settings" {
                let _ = win32::show_settings_window(app, Some("appearance"));
            } else if id == "region_snip" {
                if let Ok(mut m) = app.state::<AppState>().snip_mode.lock() {
                    *m = "vision".to_string();
                }
                let _ = win32::open_snip_overlay(app);
            } else if id == "brain_dump" {
                let _ = win32::show_hud_anchored(app, Some("chat"));
                let _ = app.emit("rom://trigger-voice-ask", true);
            } else if id == "check_updates" {
                let _ = win32::show_settings_window(app, Some("updates"));
                let _ = app.emit("rom://trigger-update-check", true);
            } else if let Some(skin) = id.strip_prefix("skin:") {
                let st = app.state::<AppState>();
                if let Ok(mut settings) = st.settings.lock() {
                    settings.skin = skin.to_string();
                    let _ = save_settings_to_disk(&settings);
                    let _ = app.emit("rom://settings-updated", settings.redacted_for_frontend());
                }
                update_tray_visuals(app);
            } else if let Some(theme) = id.strip_prefix("theme:") {
                let st = app.state::<AppState>();
                if let Ok(mut settings) = st.settings.lock() {
                    settings.theme = theme.to_string();
                    let _ = save_settings_to_disk(&settings);
                    let _ = app.emit("rom://settings-updated", settings.redacted_for_frontend());
                }
                update_tray_visuals(app);
            } else if let Some(vis) = id.strip_prefix("vis:") {
                let st = app.state::<AppState>();
                if let Ok(mut settings) = st.settings.lock() {
                    settings.visibility_mode = vis.to_string();
                    let _ = save_settings_to_disk(&settings);
                    let _ = app.emit("rom://settings-updated", settings.redacted_for_frontend());
                }
                if let Some(mascot) = app.get_webview_window("mascot") {
                    if vis == "hidden" || vis == "auto_peek" {
                        let _ = mascot.hide();
                    } else {
                        let _ = mascot.show();
                    }
                }
            } else if id == "quit" {
                crate::engine::stop_llama_server();
                app.exit(0);
            }
        })
        .build(app)
        .map_err(|e| e.to_string())?;

    Ok(())
}
