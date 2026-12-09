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
    "keeper.exe",
    "keeperpasswordmanager.exe",
    "dashlane.exe",
    "lastpass.exe",
    "nordpass.exe",
    "enpass.exe",
    "roboform.exe",
    "protonpass.exe",
    "authy.exe",
    "authenticator.exe",
    "tor.exe",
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
    "proton pass",
    "it glue — passwords",
    "it glue - passwords",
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

fn strip_extended_win_prefix(s: &str) -> &str {
    s.strip_prefix(r"\\?\")
        .or_else(|| s.strip_prefix(r"//?/"))
        .unwrap_or(s)
}

fn canonicalize_or_nearest_parent(path: &Path) -> Option<std::path::PathBuf> {
    if let Ok(c) = std::fs::canonicalize(path) {
        return Some(c);
    }
    let mut tail = Vec::new();
    let mut cur = path;
    loop {
        if let Some(name) = cur.file_name() {
            tail.push(name.to_os_string());
        } else {
            return None;
        }
        cur = cur.parent()?;
        if cur.exists() {
            let mut base = std::fs::canonicalize(cur).ok()?;
            for seg in tail.into_iter().rev() {
                base.push(seg);
            }
            return Some(base);
        }
    }
}

/// Hard-coded Tier-0 check ensuring Rom's file organizer / document helpers NEVER touch Windows OS,
/// Program Files, Registry, UNC shares, symlinks escaping the profile, or directories outside the user's home.
pub fn validate_safe_user_file_path(path: &Path) -> Result<(), String> {
    let raw = path.to_string_lossy().trim().to_string();
    if raw.is_empty() || raw.chars().any(|c| c.is_control()) {
        return Err("Refused empty or malformed path.".to_string());
    }
    // Reject UNC network paths (\\server\share) and raw device paths (\\.\...)
    if (raw.starts_with(r"\\") && !raw.starts_with(r"\\?\"))
        || raw.starts_with("//")
        || raw.starts_with(r"\\.\")
    {
        return Err("Blocked by OS Safety Policy: network/device paths are not allowed.".to_string());
    }

    let cleaned_raw = strip_extended_win_prefix(&raw);
    let norm = cleaned_raw.replace('/', "\\").to_lowercase();
    if norm.contains("..") {
        return Err("Refused path traversal sequence.".to_string());
    }

    let check_path = canonicalize_or_nearest_parent(Path::new(cleaned_raw))
        .unwrap_or_else(|| Path::new(cleaned_raw).to_path_buf());
    let check_str = strip_extended_win_prefix(&check_path.to_string_lossy())
        .replace('/', "\\")
        .to_lowercase();

    for prefix in FORBIDDEN_PATH_PREFIXES {
        if check_str == *prefix || check_str.starts_with(&format!(r"{}\", prefix)) {
            return Err(format!("Blocked by OS Safety Policy: cannot modify system path ({}).", prefix));
        }
    }

    // Fail closed if home directory cannot be resolved
    let home = dirs::home_dir().ok_or_else(|| {
        "Blocked by OS Safety Policy: could not verify user profile directory.".to_string()
    })?;
    let canon_home = std::fs::canonicalize(&home).unwrap_or(home);
    let home_norm = strip_extended_win_prefix(&canon_home.to_string_lossy())
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase();

    if check_str != home_norm && !check_str.starts_with(&format!(r"{}\", home_norm)) {
        return Err("Blocked by OS Safety Policy: file operations are restricted to your user profile folders.".to_string());
    }

    Ok(())
}

/// Hard-coded Tier-0 command guard: refuses Registry edits, OS/system mutation, or destructive wipes.
pub fn is_forbidden_system_command(cmd: &str) -> bool {
    static RE_FORBIDDEN: OnceLock<Vec<Regex>> = OnceLock::new();
    let compact: String = cmd.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    let blocked_literals = [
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
        "rm -rf",
        "netsh advfirewall",
        "set-mppreference",
        "vssadmin delete",
    ];
    if blocked_literals.iter().any(|b| compact.contains(b)) {
        return true;
    }
    let patterns = RE_FORBIDDEN.get_or_init(|| {
        vec![
            Regex::new(r"(?i)\b(?:remove-item|ri|del|erase|rm)\b.*(?:-recurse|-r\b|/s\b).*(?:-force|-fo\b|/f\b)").unwrap(),
            Regex::new(r"(?i)\b(?:remove-item|ri|del|erase|rm)\b.*(?:-force|-fo\b|/f\b).*(?:-recurse|-r\b|/s\b)").unwrap(),
            Regex::new(r"(?i)\b(?:rmdir|rd)\b.*(?:/s\b|/q\b).*(?:/s\b)").unwrap(),
        ]
    });
    patterns.iter().any(|re| re.is_match(&compact))
}

fn passes_luhn(digits: &str) -> bool {
    let nums: Vec<u32> = digits.chars().filter_map(|c| c.to_digit(10)).collect();
    if !(13..=16).contains(&nums.len()) {
        return false;
    }
    // Reject obvious Unix millisecond timestamps (13 digits starting with 16/17/18/19/20)
    if nums.len() == 13 && digits.chars().all(|c| c.is_ascii_digit()) && nums[0] == 1 && (5..=9).contains(&nums[1]) {
        return false;
    }
    let mut sum = 0u32;
    let mut double = false;
    for &d in nums.iter().rev() {
        let mut v = d;
        if double {
            v *= 2;
            if v > 9 {
                v -= 9;
            }
        }
        sum += v;
        double = !double;
    }
    sum % 10 == 0
}

/// Scrubs credentials, tokens, credit card numbers, and SSNs in Rust BEFORE storing Screen Recall text in SQLite.
pub fn redact_sensitive_text(input: &str) -> String {
    static RE_PATTERNS: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    static RE_CARD: OnceLock<Regex> = OnceLock::new();

    let patterns = RE_PATTERNS.get_or_init(|| {
        vec![
            (Regex::new(r"(?i)(?:sk-[a-z0-9_-]{20,}|gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16})").unwrap(), "[REDACTED_KEY]"),
            (Regex::new(r"(?i)bearer\s+[a-z0-9._/+=-]{16,}").unwrap(), "Bearer [REDACTED_TOKEN]"),
            (Regex::new(r"eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}").unwrap(), "[REDACTED_JWT]"),
            (Regex::new(r#"(?i)(["']?(?:password|passwd|pwd|secret|api[_-]?key|token)["']?\s*[:=]\s*)"([^"\r\n]{4,})""#).unwrap(), r#"$1"[REDACTED]""#),
            (Regex::new(r#"(?i)(password|passwd|pwd|secret|api[_-]?key|token)\s*[:=]\s*[^\s"'`,;]+"#).unwrap(), "$1=[REDACTED]"),
            (Regex::new(r"\b\d{3}-\d{2}-\d{4}\b").unwrap(), "[REDACTED_SSN]"),
        ]
    });
    let re_card = RE_CARD.get_or_init(|| Regex::new(r"\b(?:\d[ -]*?){13,16}\b").unwrap());

    let mut out = input.to_string();
    for (re, repl) in patterns {
        out = re.replace_all(&out, *repl).to_string();
    }
    out = re_card
        .replace_all(&out, |caps: &regex::Captures| {
            let m = caps.get(0).map(|x| x.as_str()).unwrap_or("");
            if passes_luhn(m) {
                "[REDACTED_CARD]".to_string()
            } else {
                m.to_string()
            }
        })
        .to_string();
    out
}

/// Scrubs likely 2FA / OTP verification codes in notification toast text in addition to standard secrets.
pub fn redact_notification_text(input: &str) -> String {
    static RE_OTP: OnceLock<Regex> = OnceLock::new();
    let base = redact_sensitive_text(input);
    let re = RE_OTP.get_or_init(|| {
        Regex::new(r"(?i)\b((?:verification|security|login|sign[- ]?in|auth(?:entication)?|one[- ]?time|otp|passcode|pin)\s*(?:code|pin|number)?\s*(?:is|:|#)?\s*)\d{4,8}\b").unwrap()
    });
    re.replace_all(&base, "$1[REDACTED_OTP]").to_string()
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
        assert!(is_forbidden_system_command("Remove-Item -Force -Recurse C:\\Users\\foo"));
        assert!(is_forbidden_system_command("rm   -rf   /"));
        assert!(!is_forbidden_system_command("ping 1.1.1.1"));
        assert!(validate_safe_user_file_path(Path::new(r"C:\Windows\System32\cmd.exe")).is_err());
        assert!(validate_safe_user_file_path(Path::new(r"\\?\C:\Windows\System32\cmd.exe")).is_err());
        assert!(validate_safe_user_file_path(Path::new(r"\\evil\share\notes")).is_err());
        if let Some(home) = dirs::home_dir() {
            let sibling = std::path::PathBuf::from(format!("{}-sibling\\notes", home.to_string_lossy()));
            assert!(validate_safe_user_file_path(&sibling).is_err());
        }
    }

    #[test]
    fn test_secret_redaction() {
        let fake_key = concat!("sk-", "proj-", "abcdefghijklmnopqrstuvwxyz12345");
        let raw = format!(
            r#"api_key=supersecret12345 {} {{"password": "JsonSecret99"}} ssn 123-45-6789 ts=1734567890123"#,
            fake_key
        );
        let clean = redact_sensitive_text(&raw);
        assert!(!clean.contains("supersecret12345"));
        assert!(!clean.contains(&fake_key[..10]));
        assert!(!clean.contains("JsonSecret99"));
        assert!(!clean.contains("123-45-6789"));
        assert!(clean.contains("1734567890123"), "Unix ms timestamp should not be redacted as a card");

        let toast = redact_notification_text("Your Microsoft verification code is 482910");
        assert!(!toast.contains("482910"));
        assert!(toast.contains("[REDACTED_OTP]"));
    }
}
