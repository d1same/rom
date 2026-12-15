use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::{save_settings_to_disk, AppState};
use crate::win32;

const TRAY_ID: &str = "rom-tray";

fn pebble_palette(orb_color: &str) -> ([f32; 3], [f32; 3], [f32; 3]) {
    // (crown_rgb, base_rgb, halo_rgb)
    match orb_color {
        "mint" => ([93.0, 114.0, 106.0], [34.0, 46.0, 42.0], [188.0, 222.0, 209.0]),
        "gold" => ([130.0, 106.0, 89.0], [52.0, 40.0, 33.0], [232.0, 212.0, 178.0]),
        "violet" => ([104.0, 97.0, 120.0], [41.0, 38.0, 52.0], [208.0, 202.0, 234.0]),
        _ => ([120.0, 115.0, 107.0], [43.0, 40.0, 37.0], [201.0, 214.0, 190.0]), // Studio Stone
    }
}

fn state_halo_override(state: &str, default_halo: [f32; 3]) -> ([f32; 3], f32) {
    match state {
        "alert" | "on_hold" => ([242.0, 196.0, 110.0], 0.92),
        "speaking" | "on_call" => ([168.0, 224.0, 200.0], 0.90),
        "scanning" | "thinking" => ([140.0, 194.0, 245.0], 0.85),
        "sleeping" => ([140.0, 148.0, 138.0], 0.38),
        _ => (default_halo, 0.55),
    }
}

fn smoothstep(e0: f32, e1: f32, x: f32) -> f32 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn sd_pill(px: f32, py: f32, cx: f32, cy: f32, rx: f32, half_h: f32) -> f32 {
    let dx = px - cx;
    let dy = ((py - cy).abs() - half_h).max(0.0);
    (dx * dx + dy * dy).sqrt() - rx
}

/// Renders a crisp, anti-aliased 32x32 Studio Stone Kibo Ceramic Pebble system tray icon
/// reflecting the active ceramic finish and live companion state.
pub fn render_tray_icon(orb_color: &str, state: &str, _theme: &str) -> Image<'static> {
    let size: usize = 32;
    let mut rgba = vec![0u8; size * size * 4];
    let (crown, base, def_halo) = pebble_palette(orb_color);
    let (halo_col, halo_strength) = state_halo_override(state, def_halo);
    let is_sleep = state == "sleeping";
    let is_speak = state == "speaking" || state == "on_call";

    for y in 0..size {
        for x in 0..size {
            let mut sr = 0.0f32;
            let mut sg = 0.0f32;
            let mut sb = 0.0f32;
            let mut sa = 0.0f32;

            // 2x2 supersampling for crisp anti-aliased taskbar silhouette
            for sy in 0..2 {
                for sx in 0..2 {
                    let u = (((x as f32 + (sx as f32 + 0.5) * 0.5) / size as f32) - 0.5) * 2.0;
                    let v = (((y as f32 + (sy as f32 + 0.5) * 0.5) / size as f32) - 0.5) * 2.0;

                    let mut r = 0.0f32;
                    let mut g = 0.0f32;
                    let mut b = 0.0f32;
                    let mut a = 0.0f32;

                    // Soft luminous state halo ring around pebble
                    let dc = (u * u + v * v).sqrt();
                    let ring = (-(dc - 0.84).powi(2) / 0.008).exp() * halo_strength;
                    if ring > 0.01 {
                        r = halo_col[0];
                        g = halo_col[1];
                        b = halo_col[2];
                        a = ring.clamp(0.0, 1.0);
                    }

                    // Sculpted tapered pebble silhouette
                    let taper = 1.0 + v.max(0.0) * 0.10 - (-v).max(0.0) * 0.06;
                    let sx_p = u / (0.74 * taper);
                    let sy_p = (v - 0.02) / 0.65;
                    let d = (sx_p.abs().powf(2.5) + sy_p.abs().powf(2.5)).powf(1.0 / 2.5);
                    if d < 1.0 {
                        let edge_a = 1.0 - smoothstep(0.90, 1.0, d);
                        let yn = ((-v + 0.68) / 1.36).clamp(0.0, 1.0);
                        let shade = 0.72 + 0.34 * yn;
                        let mut pr = (base[0] + (crown[0] - base[0]) * yn) * shade;
                        let mut pg = (base[1] + (crown[1] - base[1]) * yn) * shade;
                        let mut pb = (base[2] + (crown[2] - base[2]) * yn) * shade;

                        // Warm rim edge lift
                        let rim = smoothstep(0.65, 1.0, d) * 0.28;
                        pr = pr * (1.0 - rim) + halo_col[0] * rim;
                        pg = pg * (1.0 - rim) + halo_col[1] * rim;
                        pb = pb * (1.0 - rim) + halo_col[2] * rim;

                        // Luminous warm butter-cream eyes (or closed sleep lines)
                        let sd_eye = if is_sleep {
                            sd_pill(u, v, -0.22, 0.04, 0.05, 0.02)
                                .min(sd_pill(u, v, 0.22, 0.04, 0.05, 0.02))
                        } else {
                            sd_pill(u, v, -0.21, -0.01, 0.088, 0.115)
                                .min(sd_pill(u, v, 0.21, -0.01, 0.088, 0.115))
                        };
                        if sd_eye < 0.02 {
                            let ea = 1.0 - smoothstep(-0.02, 0.02, sd_eye);
                            pr = pr * (1.0 - ea) + 255.0 * ea;
                            pg = pg * (1.0 - ea) + 244.0 * ea;
                            pb = pb * (1.0 - ea) + 216.0 * ea;
                        }

                        // Subtle warm mouth dot while speaking
                        if is_speak {
                            let sd_m = sd_pill(v, u, 0.27, 0.0, 0.055, 0.075);
                            if sd_m < 0.02 {
                                let ma = 1.0 - smoothstep(-0.02, 0.02, sd_m);
                                pr = pr * (1.0 - ma) + 255.0 * ma;
                                pg = pg * (1.0 - ma) + 242.0 * ma;
                                pb = pb * (1.0 - ma) + 210.0 * ma;
                            }
                        }

                        let out_a = edge_a + a * (1.0 - edge_a);
                        if out_a > 0.001 {
                            r = (pr * edge_a + r * a * (1.0 - edge_a)) / out_a;
                            g = (pg * edge_a + g * a * (1.0 - edge_a)) / out_a;
                            b = (pb * edge_a + b * a * (1.0 - edge_a)) / out_a;
                            a = out_a;
                        }
                    }

                    sr += r * a;
                    sg += g * a;
                    sb += b * a;
                    sa += a;
                }
            }

            let avg_a = sa * 0.25;
            let idx = (y * size + x) * 4;
            if avg_a > 0.01 {
                rgba[idx] = (sr / sa).clamp(0.0, 255.0).round() as u8;
                rgba[idx + 1] = (sg / sa).clamp(0.0, 255.0).round() as u8;
                rgba[idx + 2] = (sb / sa).clamp(0.0, 255.0).round() as u8;
                rgba[idx + 3] = (avg_a * 255.0).clamp(0.0, 255.0).round() as u8;
            }
        }
    }

    Image::new_owned(rgba, size as u32, size as u32)
}

pub fn update_tray_visuals(app: &AppHandle) {
    let state_ref = app.state::<AppState>();
    let (orb_color, theme) = state_ref
        .settings
        .lock()
        .map(|s| (s.orb_color.clone(), s.theme.clone()))
        .unwrap_or_else(|_| ("cyan".to_string(), "obsidian_sage".to_string()));
    let mascot_state = state_ref
        .mascot_state
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| "idle".to_string());

    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let icon = render_tray_icon(&orb_color, &mascot_state, &theme);
        let _ = tray.set_icon(Some(icon));
        let tooltip = format!(
            "Rom v{} — {}",
            env!("CARGO_PKG_VERSION"),
            mascot_state.replace('_', " ")
        );
        let _ = tray.set_tooltip(Some(tooltip));
    }
}

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let toggle_item = MenuItem::with_id(app, "toggle_mascot", "Show / Hide Rom (Ctrl+Shift+Space)", true, None::<&str>).map_err(|e| e.to_string())?;
    let hud_item = MenuItem::with_id(app, "open_hud", "Ask Rom (Quick Bar)", true, None::<&str>).map_err(|e| e.to_string())?;
    let stop_item = MenuItem::with_id(app, "stop_session", "Stop all activity", true, None::<&str>).map_err(|e| e.to_string())?;
    let settings_item = MenuItem::with_id(app, "open_settings", "Rom Settings...", true, None::<&str>).map_err(|e| e.to_string())?;
    let snip_item = MenuItem::with_id(app, "region_snip", "Region Snip Vision (Ctrl+Alt+S)", true, None::<&str>).map_err(|e| e.to_string())?;
    let dump_item = MenuItem::with_id(app, "brain_dump", "Voice Ask (Ctrl+Alt+V)", true, None::<&str>).map_err(|e| e.to_string())?;

    let fin_stone = MenuItem::with_id(app, "finish:cyan", "Studio Stone (Default)", true, None::<&str>).map_err(|e| e.to_string())?;
    let fin_sage = MenuItem::with_id(app, "finish:mint", "Sage Ceramic", true, None::<&str>).map_err(|e| e.to_string())?;
    let fin_clay = MenuItem::with_id(app, "finish:gold", "Warm Clay", true, None::<&str>).map_err(|e| e.to_string())?;
    let fin_dusk = MenuItem::with_id(app, "finish:violet", "Dusk Slate", true, None::<&str>).map_err(|e| e.to_string())?;
    let finish_menu = Submenu::with_items(app, "Kibo Finish", true, &[&fin_stone, &fin_sage, &fin_clay, &fin_dusk]).map_err(|e| e.to_string())?;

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
            &stop_item,
            &sep1,
            &finish_menu,
            &themes_menu,
            &vis_menu,
            &sep2,
            &update_item,
            &quit_item,
        ],
    )
    .map_err(|e| e.to_string())?;

    let state_ref = app.state::<AppState>();
    let (initial_color, initial_theme) = state_ref
        .settings
        .lock()
        .map(|s| (s.orb_color.clone(), s.theme.clone()))
        .unwrap_or_else(|_| ("cyan".to_string(), "obsidian_sage".to_string()));

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(render_tray_icon(&initial_color, "idle", &initial_theme))
        .tooltip(format!("Rom v{} — Personal AI Companion", env!("CARGO_PKG_VERSION")))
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
            } else if id == "stop_session" {
                crate::session::stop_session(app.clone());
            } else if id == "open_hud" {
                let _ = win32::show_hud_anchored(app, Some("chat"));
            } else if id == "open_settings" {
                let _ = win32::show_settings_window(app, Some("general"));
            } else if id == "region_snip" {
                if let Ok(mut m) = app.state::<AppState>().snip_mode.lock() {
                    *m = "vision".to_string();
                }
                let _ = win32::open_snip_overlay(app);
            } else if id == "brain_dump" {
                let _ = win32::show_hud_anchored(app, Some("chat"));
                let _ = app.emit("rom://trigger-voice-ask", true);
            } else if id == "check_updates" {
                let _ = win32::show_settings_window(app, Some("system"));
                let _ = app.emit("rom://trigger-update-check", true);
            } else if let Some(finish) = id.strip_prefix("finish:") {
                let st = app.state::<AppState>();
                if let Ok(mut settings) = st.settings.lock() {
                    settings.orb_color = finish.to_string();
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
                        crate::session::hide(&mascot);
                    } else {
                        let _ = mascot.show();
                    }
                }
            } else if id == "quit" {
                crate::engine::stop_llama_server();
                crate::voice::shutdown_warm_piper();
                crate::audio::shutdown_warm_whisper();
                app.exit(0);
            }
        })
        .build(app)
        .map_err(|e| e.to_string())?;

    Ok(())
}
