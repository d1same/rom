use regex::Regex;
use std::path::Path;
use std::sync::OnceLock;

/// Tier-0 Hard-Blocked Windows system & sensitive paths that Rom may NEVER write, modify, or delete.
const FORBIDDEN_PATH_PREFIXES: &[&str] = &[
    r"c:\windows",
    r"c:\program files",
    r"c:\program files (x86)",
    r"c:\programdata\microsoft",
    r"c:\system volume information",
    r"c:\boot",
    r"c:\recovery",
    r"c:\$recycle.bin",
];

/// Apps and window-title indicators where Screen Recall & UIA harvesting MUST automatically pause.
const PRIVACY_BLACKOUT_APPS: &[&str] = &[
    "bitwarden.exe",
    "1password.exe",
    "keepass.exe",
    "keepassxc.exe",
    "keeperpasswordmanager.exe",
    "dashlane.exe",
    "lastpass.exe",
    "nordpass.exe",
    "enpass.exe",
    "roboform.exe",
    "authy.exe",
    "credentialuibroker.exe",
];

const PRIVACY_BLACKOUT_TITLES: &[&str] = &[
    "inprivate",
    "incognito",
    "private browsing",
    "password manager",
    "bitwarden",
    "1password",
    "keepass",
    "keeper vault",
    "it glue — passwords",
    "enter credentials",
    "windows security",
    "sign in to your account",
    "online banking",
    "chase.com",
    "bank of america",
    "wellsfargo",
    "citi.com",
    "paypal",
    "stripe checkout",
    "coinbase",
    "turbotax",
];

/// Returns true if Rom MUST pause Screen Recall / perception on this window to protect passwords & private sessions.
pub fn is_private_window(app_name: &str, window_title: &str) -> bool {
    let app_low = app_name.trim().to_lowercase();
    let title_low = window_title.trim().to_lowercase();

    if app_low == "rom.exe" || title_low.starts_with("rom —") || title_low == "rom" {
        return true;
    }
    if PRIVACY_BLACKOUT_APPS.iter().any(|a| app_low == *a) {
        return true;
    }
    if PRIVACY_BLACKOUT_TITLES.iter().any(|t| title_low.contains(t)) {
        return true;
    }
    false
}

/// Hard-coded Tier-0 check ensuring Rom's file organizer / document helpers NEVER touch Windows OS,
/// Program Files, Registry, or directories outside the user's safe profile folders.
pub fn validate_safe_user_file_path(path: &Path) -> Result<(), String> {
    let norm = path.to_string_lossy().replace('/', "\\").to_lowercase();
    if norm.contains("..") {
        return Err("Refused path traversal sequence.".to_string());
    }
    for prefix in FORBIDDEN_PATH_PREFIXES {
        if norm.starts_with(prefix) {
            return Err(format!("Blocked by OS Safety Policy: cannot modify system path ({}).", prefix));
        }
    }
    if let Some(home) = dirs::home_dir() {
        let home_norm = home.to_string_lossy().replace('/', "\\").to_lowercase();
        if !norm.starts_with(&home_norm) {
            return Err("Blocked by OS Safety Policy: file operations are restricted to your user profile folders.".to_string());
        }
    }
    Ok(())
}

/// Hard-coded Tier-0 command guard: refuses Registry edits, OS/system mutation, or destructive wipes.
pub fn is_forbidden_system_command(cmd: &str) -> bool {
    let low = cmd.to_lowercase();
    let blocked = [
        "reg add",
        "reg delete",
        "reg import",
        "regedit",
        "hklm:",
        "hkcu:",
        "hkey_",
        "bcdedit",
        "diskpart",
        "format-volume",
        "clear-disk",
        "cipher /w",
        "sfc /",
        "dism ",
        "system32",
        "remove-item -recurse -force",
        "rm -rf",
        "rmdir /s",
        "del /f /s",
        "netsh advfirewall",
        "set-mppreference",
    ];
    blocked.iter().any(|b| low.contains(b))
}

/// Scrubs credentials, tokens, credit card numbers, and SSNs in Rust BEFORE storing Screen Recall text in SQLite.
pub fn redact_sensitive_text(input: &str) -> String {
    static RE_PATTERNS: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    let patterns = RE_PATTERNS.get_or_init(|| {
        vec![
            (Regex::new(r"(?i)(?:sk-[a-z0-9]{20,}|ghp_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16})").unwrap(), "[REDACTED_KEY]"),
            (Regex::new(r"(?i)bearer\s+[a-z0-9._-]{20,}").unwrap(), "Bearer [REDACTED_TOKEN]"),
            (Regex::new(r"eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}").unwrap(), "[REDACTED_JWT]"),
            (Regex::new(r"(?i)(password|passwd|pwd|secret|api[_-]?key|token)\s*[:=]\s*\S+").unwrap(), "$1=[REDACTED]"),
            (Regex::new(r"\b(?:\d[ -]*?){13,16}\b").unwrap(), "[REDACTED_NUMBER]"),
            (Regex::new(r"\b\d{3}-\d{2}-\d{4}\b").unwrap(), "[REDACTED_SSN]"),
        ]
    });

    let mut out = input.to_string();
    for (re, repl) in patterns {
        out = re.replace_all(&out, *repl).to_string();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_privacy_blackout() {
        assert!(is_private_window("Bitwarden.exe", "Bitwarden"));
        assert!(is_private_window("chrome.exe", "Sign in - Incognito"));
        assert!(is_private_window("msedge.exe", "Chase Online Banking - InPrivate"));
        assert!(!is_private_window("OUTLOOK.EXE", "Inbox - Classic Outlook"));
        assert!(!is_private_window("brave.exe", "HaloPSA - Ticket #4821"));
    }

    #[test]
    fn test_tier0_os_guards() {
        assert!(is_forbidden_system_command("reg add HKLM\\Software\\Test"));
        assert!(is_forbidden_system_command("bcdedit /set testsigning on"));
        assert!(is_forbidden_system_command("Remove-Item -Recurse -Force C:\\Users\\foo"));
        assert!(!is_forbidden_system_command("ping 1.1.1.1"));
        assert!(validate_safe_user_file_path(Path::new(r"C:\Windows\System32\cmd.exe")).is_err());
    }

    #[test]
    fn test_secret_redaction() {
        let raw = "api_key=supersecret12345 and ssn 123-45-6789";
        let clean = redact_sensitive_text(raw);
        assert!(!clean.contains("supersecret12345"));
        assert!(!clean.contains("123-45-6789"));
    }
}
