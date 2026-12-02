use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Write;
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager};

use crate::security;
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
    let client = build_github_client(12)?;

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

fn build_github_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Too many redirects during update download");
        }
        if attempt.url().scheme() != "https" {
            return attempt.error("Refused non-HTTPS redirect during update");
        }
        let host = attempt.url().host_str().unwrap_or("");
        if !security::is_trusted_github_redirect_host(host) {
            return attempt.error("Refused redirect to untrusted host during update");
        }
        attempt.follow()
    });
    reqwest::Client::builder()
        .user_agent(format!("Rom-Desktop/{}", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .redirect(policy)
        .build()
        .map_err(|e| e.to_string())
}

/// Fetches the expected SHA-256 hash for `asset_name` from the release's `SHA256SUMS.txt` (if published).
async fn fetch_expected_sha256(
    client: &reqwest::Client,
    token: &str,
    asset_name: &str,
) -> Option<String> {
    let mut req = client
        .get(GITHUB_RELEASES_API)
        .header("Accept", "application/vnd.github+json");
    let has_token = !token.trim().is_empty();
    if has_token {
        req = req.header("Authorization", format!("Bearer {}", token.trim()));
    }
    let rel: GithubRelease = req.send().await.ok()?.json().await.ok()?;
    let sums_asset = rel
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))?;
    let sums_url = if has_token {
        &sums_asset.url
    } else {
        &sums_asset.browser_download_url
    };
    security::validate_rom_update_url(sums_url).ok()?;

    let mut sreq = client
        .get(sums_url)
        .header("Accept", "application/octet-stream");
    if has_token && sums_url.starts_with("https://api.github.com/") {
        sreq = sreq.header("Authorization", format!("Bearer {}", token.trim()));
    }
    let text = sreq.send().await.ok()?.text().await.ok()?;
    let target_low = asset_name.to_ascii_lowercase();
    for line in text.lines() {
        let mut parts = line.split_whitespace();
        let Some(hash) = parts.next() else { continue };
        let Some(fname) = parts.next() else { continue };
        let clean_name = fname.trim_start_matches('*').to_ascii_lowercase();
        if clean_name == target_low && hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

/// Downloads the latest Windows NSIS `.exe` installer from GitHub Releases with live progress,
/// verifies its SHA-256 checksum (when published), silently upgrades Rom (no admin UAC),
/// and automatically relaunches the updated version.
pub async fn download_and_install(
    app: AppHandle,
    download_url: String,
    token: String,
) -> Result<(), String> {
    security::validate_rom_update_url(&download_url)?;

    let _ = app.emit(
        "rom://update-progress",
        UpdateProgressEvent {
            percent: 2,
            status: "Downloading update from GitHub...".to_string(),
        },
    );

    let client = build_github_client(300)?;

    // Resolve official release metadata so we know the exact asset filename & expected SHA-256
    let expected_asset_name = check_for_updates(&token)
        .await
        .ok()
        .and_then(|u| u.asset_name);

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
    let installer_path = security::private_updates_dir()
        .join(format!("Rom-AutoUpdate-{}.exe", std::process::id()));
    let mut file = File::create(&installer_path).map_err(|e| e.to_string())?;

    let mut downloaded: u64 = 0;
    let mut last_pct: u32 = 0;
    let mut stream = resp.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| e.to_string())?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;
        if downloaded > 300 * 1024 * 1024 {
            let _ = std::fs::remove_file(&installer_path);
            return Err("Update installer exceeded 300 MB safety limit; aborted.".to_string());
        }

        if total_size > 0 {
            let pct = ((downloaded * 92) / total_size).min(92) as u32;
            if pct >= last_pct + 4 || pct == 92 {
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
        let _ = std::fs::remove_file(&installer_path);
        return Err("Downloaded installer looks incomplete; aborting update.".to_string());
    }

    // Cryptographic SHA-256 verification against release SHA256SUMS.txt when present
    if let Some(ref asset_name) = expected_asset_name {
        let _ = app.emit(
            "rom://update-progress",
            UpdateProgressEvent {
                percent: 95,
                status: "Verifying installer SHA-256 integrity...".to_string(),
            },
        );
        if let Some(expected_hash) = fetch_expected_sha256(&client, &token, asset_name).await {
            let actual_hash = security::sha256_file_hex(&installer_path)?;
            if actual_hash != expected_hash {
                let _ = std::fs::remove_file(&installer_path);
                return Err(
                    "Update integrity check failed (SHA-256 mismatch) — installer deleted and aborted."
                        .to_string(),
                );
            }
        }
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
        use base64::Engine;
        use std::os::windows::process::CommandExt;
        use std::process::Stdio;
        // Valid Win32 flag combo: never combine DETACHED_PROCESS with CREATE_NO_WINDOW!
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;

        // Release any running built-in llama-server child process before exiting
        crate::engine::stop_llama_server();

        let current_exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| String::new());
        let current_pid = std::process::id().to_string();
        let log_path = security::private_updates_dir().join("last_update.log");

        let ps_script = r#"
$log = $env:ROM_UPDATE_LOG
"$(Get-Date -Format s) Starting Rom update (PID=$($env:ROM_PID))" | Out-File -FilePath $log -Encoding utf8
try {
    Wait-Process -Id ([int]$env:ROM_PID) -Timeout 8 -ErrorAction SilentlyContinue
} catch {}
try {
    if (Get-Process -Id ([int]$env:ROM_PID) -ErrorAction SilentlyContinue) {
        Stop-Process -Id ([int]$env:ROM_PID) -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 600
    }
} catch {}
Start-Sleep -Milliseconds 600
"$(Get-Date -Format s) Running silent installer: $($env:ROM_UPDATE_EXE)" | Out-File -FilePath $log -Append -Encoding utf8
$p = Start-Process -FilePath $env:ROM_UPDATE_EXE -ArgumentList '/S' -Wait -PassThru
"$(Get-Date -Format s) Silent installer exit code: $($p.ExitCode)" | Out-File -FilePath $log -Append -Encoding utf8
if ($p.ExitCode -ne 0) {
    "$(Get-Date -Format s) Retrying with interactive installer..." | Out-File -FilePath $log -Append -Encoding utf8
    $p = Start-Process -FilePath $env:ROM_UPDATE_EXE -Wait -PassThru
    "$(Get-Date -Format s) Interactive installer exit code: $($p.ExitCode)" | Out-File -FilePath $log -Append -Encoding utf8
}
Start-Sleep -Milliseconds 800
Remove-Item -LiteralPath $env:ROM_UPDATE_EXE -Force -ErrorAction SilentlyContinue
$candidates = @(
    $env:ROM_RELAUNCH_EXE,
    (Join-Path $env:LOCALAPPDATA 'Rom\rom.exe'),
    (Join-Path $env:LOCALAPPDATA 'Rom\Rom.exe')
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
$launch = $candidates | Select-Object -First 1
if ($launch) {
    "$(Get-Date -Format s) Relaunching: $launch" | Out-File -FilePath $log -Append -Encoding utf8
    Start-Process -FilePath $launch
} else {
    "$(Get-Date -Format s) ERROR: Could not locate installed Rom executable to relaunch." | Out-File -FilePath $log -Append -Encoding utf8
}
"#;

        // Encode as UTF-16LE Base64 for PowerShell -EncodedCommand (zero newline/quoting issues)
        let utf16_bytes: Vec<u8> = ps_script
            .encode_utf16()
            .flat_map(|u| u.to_le_bytes())
            .collect();
        let encoded_cmd = base64::engine::general_purpose::STANDARD.encode(utf16_bytes);

        Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded_cmd,
            ])
            .env("ROM_PID", current_pid)
            .env("ROM_UPDATE_EXE", installer_path.to_string_lossy().to_string())
            .env("ROM_RELAUNCH_EXE", current_exe)
            .env("ROM_UPDATE_LOG", log_path.to_string_lossy().to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
            .spawn()
            .map_err(|e| format!("Failed to launch updater helper: {}", e))?;

        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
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
