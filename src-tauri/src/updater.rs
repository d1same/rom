use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Write;
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;

const GITHUB_RELEASES_API: &str = "https://api.github.com/repos/d1same/rom/releases/latest";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_notes: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub release_page_url: String,
    pub needs_token_hint: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub percent: u32,
    pub status: String,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    body: Option<String>,
    html_url: String,
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    url: String,
    browser_download_url: String,
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let clean = v.trim().trim_start_matches(['v', 'V']);
    let mut parts = clean.split('.').map(|p| {
        p.chars()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse::<u64>()
            .unwrap_or(0)
    });
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

/// Queries GitHub Releases for `d1same/rom` (supporting both private repos via PAT and public repos).
pub async fn check_for_updates(token: &str) -> Result<UpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .user_agent(format!("Rom-Desktop/{}", current))
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client
        .get(GITHUB_RELEASES_API)
        .header("Accept", "application/vnd.github+json");
    let has_token = !token.trim().is_empty();
    if has_token {
        req = req.header("Authorization", format!("Bearer {}", token.trim()));
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Could not check GitHub releases: {}", e))?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateInfo {
            current_version: current.clone(),
            latest_version: current,
            update_available: false,
            release_notes: if !has_token {
                "Private GitHub repo detected — add a read-only GitHub token (Contents: Read) below to enable automatic in-app updates.".to_string()
            } else {
                "No published GitHub release yet — push to main to publish your first release.".to_string()
            },
            download_url: None,
            asset_name: None,
            release_page_url: "https://github.com/d1same/rom/releases".to_string(),
            needs_token_hint: !has_token,
        });
    }

    if !resp.status().is_success() {
        return Err(format!("GitHub API returned HTTP {}", resp.status()));
    }

    let release: GithubRelease = resp.json().await.map_err(|e| e.to_string())?;
    let latest = release.tag_name.trim_start_matches(['v', 'V']).to_string();

    let chosen_asset = release
        .assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".exe"))
        });

    let update_available = is_newer_version(&current, &latest) && chosen_asset.is_some();

    // For private repos with token, use the API asset URL (supports Bearer + octet-stream redirect)
    let download_url = chosen_asset.map(|a| {
        if has_token {
            a.url.clone()
        } else {
            a.browser_download_url.clone()
        }
    });

    Ok(UpdateInfo {
        current_version: current,
        latest_version: latest,
        update_available,
        release_notes: release.body.unwrap_or_default(),
        download_url,
        asset_name: chosen_asset.map(|a| a.name.clone()),
        release_page_url: release.html_url,
        needs_token_hint: false,
    })
}

/// Downloads the latest Windows NSIS `.exe` installer from GitHub Releases with live progress,
/// silently upgrades Rom (no admin UAC), and automatically relaunches the updated version!
pub async fn download_and_install(
    app: AppHandle,
    download_url: String,
    token: String,
) -> Result<(), String> {
    if !download_url.starts_with("https://github.com/d1same/rom/")
        && !download_url.starts_with("https://api.github.com/repos/d1same/rom/")
        && !download_url.starts_with("https://objects.githubusercontent.com/")
    {
        return Err("Refused untrusted update URL (must originate from github.com/d1same/rom).".to_string());
    }

    let _ = app.emit(
        "rom://update-progress",
        UpdateProgressEvent {
            percent: 2,
            status: "Downloading update from GitHub...".to_string(),
        },
    );

    let client = reqwest::Client::builder()
        .user_agent(format!("Rom-Desktop/{}", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client
        .get(&download_url)
        .header("Accept", "application/octet-stream");
    if !token.trim().is_empty() && download_url.starts_with("https://api.github.com/") {
        req = req.header("Authorization", format!("Bearer {}", token.trim()));
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Download failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Update download returned HTTP {}", resp.status()));
    }

    let total_size = resp.content_length().unwrap_or(0);
    let installer_path = std::env::temp_dir().join("Rom-AutoUpdate-Setup.exe");
    let mut file = File::create(&installer_path).map_err(|e| e.to_string())?;

    let mut downloaded: u64 = 0;
    let mut last_pct: u32 = 0;
    let mut stream = resp.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| e.to_string())?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;

        if total_size > 0 {
            let pct = ((downloaded * 95) / total_size).min(95) as u32;
            if pct >= last_pct + 4 || pct == 95 {
                last_pct = pct;
                let _ = app.emit(
                    "rom://update-progress",
                    UpdateProgressEvent {
                        percent: pct,
                        status: format!("Downloading update... {}%", pct),
                    },
                );
            }
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);

    if downloaded < 100_000 {
        return Err("Downloaded installer looks incomplete; aborting update.".to_string());
    }

    let _ = app.emit(
        "rom://update-progress",
        UpdateProgressEvent {
            percent: 98,
            status: "Installing update & restarting Rom...".to_string(),
        },
    );

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const DETACHED_PROCESS: u32 = 0x00000008;

        let current_exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| r"$env:LOCALAPPDATA\Rom\Rom.exe".to_string());

        let ps_script = r#"
Start-Sleep -Milliseconds 1200
$p = Start-Process -FilePath $env:ROM_UPDATE_EXE -ArgumentList '/S' -Wait -PassThru
Start-Sleep -Milliseconds 600
if (Test-Path $env:ROM_RELAUNCH_EXE) {
    Start-Process -FilePath $env:ROM_RELAUNCH_EXE
}
"#;

        Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
            .env("ROM_UPDATE_EXE", installer_path.to_string_lossy().to_string())
            .env("ROM_RELAUNCH_EXE", current_exe)
            .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
            .spawn()
            .map_err(|e| format!("Failed to launch updater helper: {}", e))?;

        app.exit(0);
    }

    Ok(())
}

/// Checks GitHub Releases automatically on startup (after 10s) and every 60 minutes.
pub fn spawn_background_update_checker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        loop {
            let token = app
                .state::<AppState>()
                .settings
                .lock()
                .map(|s| s.github_update_token.clone())
                .unwrap_or_default();
            if let Ok(info) = check_for_updates(&token).await {
                if info.update_available {
                    let _ = app.emit("rom://update-available", info);
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        }
    });
}
