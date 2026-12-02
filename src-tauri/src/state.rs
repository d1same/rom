use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorAnchor {
    pub monitor_name: String,
    pub x_ratio: f64,
    pub y_ratio: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RomSettings {
    pub skin: String,
    pub mascot_size: u32,
    pub visibility_mode: String, // "always" | "auto_peek" | "hidden"
    pub stealth_on_screen_share: bool,
    pub toggle_hotkey: String,
    pub snip_hotkey: String,
    pub double_copy_enabled: bool,
    pub clipboard_secret_auto_clear_sec: u32,
    pub ollama_url: String,
    pub ollama_model: String,
    pub ollama_keep_alive: String,
    pub ollama_num_ctx: u32,
    pub ram_guardrail_min_free_gb: f64,
    pub voice_enabled: bool,
    pub voice_backend: String, // "kokoro_sherpa" | "windows_native" | "off"
    pub voice_auto_mute_on_call: bool,
    pub voice_speed: f32,
    pub user_style_samples: Vec<String>,
    pub cloud_fallback_enabled: bool,
    pub monitor_anchor: Option<MonitorAnchor>,
}

impl Default for RomSettings {
    fn default() -> Self {
        Self {
            skin: "rom_classic".to_string(),
            mascot_size: 136,
            visibility_mode: "always".to_string(),
            stealth_on_screen_share: true,
            toggle_hotkey: "Ctrl+Shift+Space".to_string(),
            snip_hotkey: "Ctrl+Shift+X".to_string(),
            double_copy_enabled: true,
            clipboard_secret_auto_clear_sec: 30,
            ollama_url: "http://127.0.0.1:11434".to_string(),
            ollama_model: "gemma4:e2b".to_string(),
            ollama_keep_alive: "3m".to_string(),
            ollama_num_ctx: 4096,
            ram_guardrail_min_free_gb: 3.5,
            voice_enabled: true,
            voice_backend: "windows_native".to_string(),
            voice_auto_mute_on_call: true,
            voice_speed: 1.05,
            user_style_samples: Vec::new(),
            cloud_fallback_enabled: false,
            monitor_anchor: None,
        }
    }
}

pub struct AppState {
    pub settings: Mutex<RomSettings>,
    pub mascot_state: Mutex<String>,
    pub alert_count: Mutex<u32>,
    pub is_speaking: AtomicBool,
}

impl AppState {
    pub fn load() -> Self {
        let settings = load_settings_from_disk().unwrap_or_default();
        Self {
            settings: Mutex::new(settings),
            mascot_state: Mutex::new("idle".to_string()),
            alert_count: Mutex::new(0),
            is_speaking: AtomicBool::new(false),
        }
    }
}

pub fn app_data_dir() -> PathBuf {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Rom");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn settings_file_path() -> PathBuf {
    app_data_dir().join("settings.json")
}

pub fn load_settings_from_disk() -> Option<RomSettings> {
    let path = settings_file_path();
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_settings_to_disk(settings: &RomSettings) -> Result<(), String> {
    let path = settings_file_path();
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}
