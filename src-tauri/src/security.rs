use base64::Engine;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::state::app_data_dir;

pub const TOKEN_MASK_SENTINEL: &str = "__ROM_DPAPI_SAVED__";
const DPAPI_PREFIX: &str = "dpapi:";

/// Private per-user directory for downloaded installers/archives (avoids shared %TEMP% hijacking).
pub fn private_updates_dir() -> PathBuf {
    let dir = app_data_dir().join("updates");
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Private per-user directory for ephemeral cache/shadow files (cleaned immediately after use).
pub fn private_cache_dir() -> PathBuf {
    let dir = app_data_dir().join("cache");
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Validates that an Ollama base URL strictly targets local loopback (`127.0.0.1`, `localhost`, or `[::1]`)
/// so client data and screenshots can never be exfiltrated or redirected via SSRF.
pub fn validate_loopback_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let rest = trimmed
        .strip_prefix("http://")
        .ok_or_else(|| "Ollama URL must use http:// on localhost or 127.0.0.1.".to_string())?;

    if rest.is_empty()
        || rest.contains('/')
        || rest.contains('@')
        || rest.contains('?')
        || rest.contains('#')
        || rest.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Ollama URL must be a bare loopback host:port (e.g. http://127.0.0.1:11434).".to_string());
    }

    let (host, port_opt) = if let Some(after_bracket) = rest.strip_prefix("[::1]") {
        let port_str = after_bracket.strip_prefix(':');
        if !after_bracket.is_empty() && port_str.is_none() {
            return Err("Invalid IPv6 loopback Ollama URL.".to_string());
        }
        ("[::1]", port_str)
    } else if let Some((h, p)) = rest.split_once(':') {
        (h, Some(p))
    } else {
        (rest, None)
    };

    if !matches!(host.to_ascii_lowercase().as_str(), "127.0.0.1" | "localhost" | "[::1]") {
        return Err(
            "Refused non-loopback Ollama URL — Rom enforces local-only loopback inference (127.0.0.1 / localhost)."
                .to_string(),
        );
    }

    if let Some(p) = port_opt {
        let port: u16 = p
            .parse()
            .map_err(|_| "Invalid port number in Ollama URL.".to_string())?;
        if port == 0 {
            return Err("Port 0 is not valid for Ollama URL.".to_string());
        }
    }

    Ok(trimmed.to_string())
}

/// Validates a user-configured Home / Remote GPU Server URL (Ollama or OpenAI-compatible `llama-server`):
/// - `http://` is strictly restricted to loopback, private LAN (`10.x`, `172.16-31.x`, `192.168.x`),
///   Tailscale/WireGuard (`100.64-127.x`), local/Tailscale DNS (`.local`, `.lan`, `.home.arpa`, `.ts.net`, `.internal`),
///   or bare single-label LAN hostnames (e.g. `http://gpu-box:11434`).
/// - `https://` allows any valid user-entered hostname (e.g. `https://ai.example.com` or `https://gpu.tail.ts.net`)
///   so remote PCs can connect securely over TLS reverse proxies or tunnels.
/// - Always blocks cloud metadata (`169.254.0.0/16`), unencrypted public raw IPs, credential smuggling (`@`),
///   paths, query strings, and control characters.
pub fn validate_private_lan_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let (is_https, rest) = if let Some(r) = trimmed.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = trimmed.strip_prefix("http://") {
        (false, r)
    } else {
        return Err(
            "GPU Server URL must start with http:// (LAN) or https:// (remote hostname)."
                .to_string(),
        );
    };

    if rest.is_empty()
        || rest.contains('/')
        || rest.contains('@')
        || rest.contains('?')
        || rest.contains('#')
        || rest.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(
            "GPU Server URL must be a bare host or host:port (e.g. http://192.168.1.50:11434 or https://ai.example.com)."
                .to_string(),
        );
    }

    // Parse with WHATWG URL parser so decimal/hex/octal/shortened IPs (e.g. 2852039166, 0xa9fea9fe, 169.254.43518)
    // are canonicalized to Host::Ipv4 / Host::Ipv6 instead of bypassing IP range checks as bare hostnames!
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| "Invalid GPU Server URL format.".to_string())?;
    if !parsed.username().is_empty()
        || parsed.password().is_some()
        || (parsed.path() != "/" && !parsed.path().is_empty())
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err(
            "GPU Server URL must be a bare host or host:port without credentials, paths, or query parameters."
                .to_string(),
        );
    }
    if let Some(p) = parsed.port() {
        if p == 0 {
            return Err("Port 0 is not valid for GPU Server URL.".to_string());
        }
    }

    let host_str = parsed
        .host_str()
        .ok_or_else(|| "Missing hostname in GPU Server URL.".to_string())?;
    let low = host_str.to_ascii_lowercase();
    if low.is_empty() || low.starts_with('.') || low.ends_with('.') || low.contains("..") {
        return Err("Invalid hostname in GPU Server URL.".to_string());
    }

    // Canonical IPv4 check (catches canonical, decimal, hex, octal, and shortened forms via reqwest::Url)
    if let Ok(ip) = low.parse::<std::net::Ipv4Addr>() {
        let octets = ip.octets();
        let is_link_local = octets[0] == 169 && octets[1] == 254;
        if is_link_local || octets[0] == 0 {
            return Err("Refused link-local or metadata IP address.".to_string());
        }
        let is_loopback_ip = octets[0] == 127;
        let is_rfc1918 = octets[0] == 10
            || (octets[0] == 172 && (16..=31).contains(&octets[1]))
            || (octets[0] == 192 && octets[1] == 168);
        let is_tailscale_cgnat = octets[0] == 100 && (64..=127).contains(&octets[1]);
        if is_loopback_ip || is_rfc1918 || is_tailscale_cgnat {
            return Ok(trimmed.to_string());
        }
        return Err(
            "Unencrypted or raw public IP servers are blocked — use a private LAN/Tailscale IP or an https:// hostname."
                .to_string(),
        );
    }

    // Canonical IPv6 check: allow only loopback [::1]
    if low.starts_with('[') && low.ends_with(']') {
        if low == "[::1]" {
            return Ok(trimmed.to_string());
        }
        return Err("Refused non-loopback IPv6 literal in GPU Server URL.".to_string());
    }

    let valid_hostname_chars = low
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    let is_numeric_or_hex_literal = low.chars().all(|c| c.is_ascii_digit())
        || (low.starts_with("0x") && low[2..].chars().all(|c| c.is_ascii_hexdigit()));
    if is_numeric_or_hex_literal {
        return Err("Refused numeric/hex IP literal in GPU Server URL.".to_string());
    }

    let is_loopback = low == "localhost";
    let is_bare_lan_hostname = !low.contains('.')
        && valid_hostname_chars
        && !low.starts_with('-')
        && !low.ends_with('-');
    let is_private_dns_suffix = valid_hostname_chars
        && (low.ends_with(".local")
            || low.ends_with(".lan")
            || low.ends_with(".home.arpa")
            || low.ends_with(".ts.net")
            || low.ends_with(".internal"));

    if is_loopback || is_bare_lan_hostname || is_private_dns_suffix {
        return Ok(trimmed.to_string());
    }

    // Remote custom hostnames (e.g. https://ollama.example.com) must use encrypted HTTPS
    if is_https && valid_hostname_chars && low.contains('.') {
        return Ok(trimmed.to_string());
    }

    Err(
        "Remote hostnames must use https:// (for example https://ai.example.com). Plain http:// is limited to private LAN, Tailscale, or local hostnames."
            .to_string(),
    )
}

/// Validates an external web URL before opening in the user's browser or displaying as a search result.
pub fn is_safe_http_url(raw: &str) -> bool {
    let s = raw.trim();
    if s.len() < 10 || s.len() > 2048 {
        return false;
    }
    if s.chars()
        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '\'' | '<' | '>' | '`'))
    {
        return false;
    }
    let Ok(parsed) = reqwest::Url::parse(s) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return false;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    !host.is_empty()
        && host.contains('.')
        && !host.starts_with('.')
        && !host.ends_with('.')
        && !host.contains("..")
}

/// Strictly validates GitHub Release download URLs for Rom's own repository (`d1same/rom`).
/// Rejects path traversal (`..`, `%2e`), credential prefixes (`@`), query/fragment smuggling, and foreign hosts.
pub fn validate_rom_update_url(url: &str) -> Result<(), String> {
    let s = url.trim();
    if s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Refused malformed update URL.".to_string());
    }
    let low = s.to_ascii_lowercase();
    if low.contains("..") || low.contains("%2e") || low.contains("%2f") || low.contains('\\') || low.contains('@') {
        return Err("Refused update URL containing path traversal or unsafe characters.".to_string());
    }

    if let Some(rest) = s.strip_prefix("https://api.github.com/repos/d1same/rom/releases/assets/") {
        if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
            return Ok(());
        }
    }

    if let Some(rest) = s.strip_prefix("https://github.com/d1same/rom/releases/download/") {
        let parts: Vec<&str> = rest.split('/').collect();
        if parts.len() == 2
            && !parts[0].is_empty()
            && !parts[1].is_empty()
            && !parts[1].contains('?')
            && !parts[1].contains('#')
            && (parts[1].to_ascii_lowercase().ends_with(".exe")
                || parts[1].eq_ignore_ascii_case("SHA256SUMS.txt"))
        {
            return Ok(());
        }
    }

    Err("Refused untrusted update URL (must be an official d1same/rom GitHub release asset).".to_string())
}

/// Validates a redirect hop URL during GitHub release or llama.cpp downloads.
pub fn is_trusted_github_redirect_host(host: &str) -> bool {
    matches!(
        host.to_ascii_lowercase().as_str(),
        "github.com"
            | "api.github.com"
            | "objects.githubusercontent.com"
            | "release-assets.githubusercontent.com"
            | "github-releases.githubusercontent.com"
    )
}

/// Validates a redirect hop URL during Hugging Face model downloads.
pub fn is_trusted_hf_redirect_host(host: &str) -> bool {
    let h = host.to_ascii_lowercase();
    h == "huggingface.co"
        || h == "hf.co"
        || h.ends_with(".huggingface.co")
        || h.ends_with(".hf.co")
        || h == "cdn-lfs.huggingface.co"
        || h == "cdn-lfs-us-1.huggingface.co"
        || h == "cdn-lfs-eu-1.huggingface.co"
        || h.ends_with(".xethub.hf.co")
        || h.ends_with(".r2.cloudflarestorage.com")
}

fn has_unsafe_download_url_chars(s: &str) -> bool {
    let low = s.to_ascii_lowercase();
    s.chars().any(|c| c.is_whitespace() || c.is_control())
        || low.contains("..")
        || low.contains("%2e")
        || low.contains("%2f")
        || low.contains('\\')
        || low.contains('@')
        || low.contains('#')
}

/// Validates a llama.cpp Windows release zip URL from `ggml-org/llama.cpp`.
pub fn validate_llama_release_url(url: &str) -> Result<(), String> {
    let s = url.trim();
    let low = s.to_ascii_lowercase();
    if has_unsafe_download_url_chars(s) || low.contains('?') {
        return Err("Refused unsafe llama.cpp download URL.".to_string());
    }
    if s.starts_with("https://github.com/ggml-org/llama.cpp/releases/download/") && low.ends_with(".zip") {
        return Ok(());
    }
    Err("Refused untrusted llama.cpp binary URL.".to_string())
}

/// Validates a whisper.cpp Windows release zip URL from `ggml-org/whisper.cpp`.
pub fn validate_whisper_release_url(url: &str) -> Result<(), String> {
    let s = url.trim();
    let low = s.to_ascii_lowercase();
    if has_unsafe_download_url_chars(s) || low.contains('?') {
        return Err("Refused unsafe whisper.cpp download URL.".to_string());
    }
    if s.starts_with("https://github.com/ggml-org/whisper.cpp/releases/download/") && low.ends_with(".zip") {
        return Ok(());
    }
    Err("Refused untrusted whisper.cpp binary URL.".to_string())
}

/// Validates a quantized Whisper GGML model URL from `huggingface.co/ggerganov/whisper.cpp`.
pub fn validate_whisper_model_url(url: &str) -> Result<(), String> {
    let s = url.trim();
    let low = s.to_ascii_lowercase();
    if has_unsafe_download_url_chars(s) {
        return Err("Refused unsafe Whisper model URL.".to_string());
    }
    if s.starts_with("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-")
        && (low.ends_with(".bin") || low.ends_with(".bin?download=true"))
    {
        return Ok(());
    }
    Err("Refused untrusted Whisper model URL.".to_string())
}

/// Validates a Hugging Face relative file path returned by the HF tree API (prevents path traversal).
pub fn is_safe_hf_rel_path(rel: &str) -> bool {
    let s = rel.trim();
    !s.is_empty()
        && !s.starts_with('/')
        && !s.starts_with('\\')
        && !s.contains("..")
        && !s.contains('\\')
        && !s.contains('?')
        && !s.contains('#')
        && !s.chars().any(|c| c.is_control())
}

// =========================================================================
// WINDOWS DPAPI SECRET ENCRYPTION AT REST (CryptProtectData / CryptUnprotectData)
// =========================================================================

pub fn protect_secret(plaintext: &str) -> Result<String, String> {
    let trimmed = plaintext.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.starts_with(DPAPI_PREFIX) {
        return Ok(trimmed.to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::LocalFree;
        use windows::Win32::Security::Cryptography::{
            CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        };

        let bytes = trimmed.as_bytes();
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            pbData: bytes.as_ptr() as *mut u8,
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };

        unsafe {
            if CryptProtectData(
                &in_blob,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
            .is_ok()
                && !out_blob.pbData.is_null()
                && out_blob.cbData > 0
            {
                let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
                let b64 = base64::engine::general_purpose::STANDARD.encode(slice);
                let _ = LocalFree(windows::Win32::Foundation::HLOCAL(out_blob.pbData as _));
                return Ok(format!("{}{}", DPAPI_PREFIX, b64));
            }
        }
        Err("Windows DPAPI CryptProtectData failed — refusing to persist secret in plaintext.".to_string())
    }

    #[cfg(not(target_os = "windows"))]
    {
        Ok(trimmed.to_string())
    }
}

pub fn unprotect_secret(stored: &str) -> String {
    let trimmed = stored.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let Some(b64) = trimmed.strip_prefix(DPAPI_PREFIX) else {
        // Legacy plaintext value (will be transparently encrypted on next save)
        return trimmed.to_string();
    };

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::LocalFree;
        use windows::Win32::Security::Cryptography::{
            CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        };

        let Ok(mut cipher) = base64::engine::general_purpose::STANDARD.decode(b64) else {
            return String::new();
        };
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: cipher.len() as u32,
            pbData: cipher.as_mut_ptr(),
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };

        unsafe {
            if CryptUnprotectData(
                &in_blob,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
            .is_ok()
                && !out_blob.pbData.is_null()
                && out_blob.cbData > 0
            {
                let slice = std::slice::from_raw_parts_mut(out_blob.pbData, out_blob.cbData as usize);
                let plain = String::from_utf8_lossy(slice).to_string();
                for byte in slice.iter_mut() {
                    std::ptr::write_volatile(byte, 0);
                }
                let _ = LocalFree(windows::Win32::Foundation::HLOCAL(out_blob.pbData as _));
                return plain;
            }
        }
        // Preserve encrypted dpapi: blob on transient decrypt failure so subsequent saves never wipe stored keys
        log::warn!("DPAPI CryptUnprotectData failed — preserving encrypted blob on disk.");
        trimmed.to_string()
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = b64;
        String::new()
    }
}

// =========================================================================
// ZERO-DEPENDENCY FIPS 180-4 SHA-256 FOR INSTALLER INTEGRITY VERIFICATION
// =========================================================================

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bits: u64,
}

impl Sha256 {
    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bits: 0,
        }
    }

    fn compress(&mut self, block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = self.state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }

        self.state[0] = self.state[0].wrapping_add(a);
        self.state[1] = self.state[1].wrapping_add(b);
        self.state[2] = self.state[2].wrapping_add(c);
        self.state[3] = self.state[3].wrapping_add(d);
        self.state[4] = self.state[4].wrapping_add(e);
        self.state[5] = self.state[5].wrapping_add(f);
        self.state[6] = self.state[6].wrapping_add(g);
        self.state[7] = self.state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_bits = self.total_bits.wrapping_add((data.len() as u64) * 8);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let blk = self.buf;
                self.compress(&blk);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            let mut blk = [0u8; 64];
            blk.copy_from_slice(&data[..64]);
            self.compress(&blk);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    fn finalize_hex(mut self) -> String {
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            for b in &mut self.buf[self.buf_len..64] {
                *b = 0;
            }
            let blk = self.buf;
            self.compress(&blk);
            self.buf_len = 0;
        }
        for b in &mut self.buf[self.buf_len..56] {
            *b = 0;
        }
        self.buf[56..64].copy_from_slice(&self.total_bits.to_be_bytes());
        let blk = self.buf;
        self.compress(&blk);

        let mut out = String::with_capacity(64);
        for word in self.state {
            out.push_str(&format!("{:08x}", word));
        }
        out
    }
}

pub fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize_hex())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sha256_nist_vectors() {
        let mut h = Sha256::new();
        h.update(b"abc");
        assert_eq!(
            h.finalize_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn test_loopback_validation() {
        assert!(validate_loopback_url("http://127.0.0.1:11434").is_ok());
        assert!(validate_loopback_url("http://localhost:11434/").is_ok());
        assert!(validate_loopback_url("http://169.254.169.254").is_err());
        assert!(validate_loopback_url("http://evil.com:11434").is_err());
        assert!(validate_loopback_url("http://127.0.0.1@evil.com:11434").is_err());
    }

    #[test]
    fn test_private_lan_url_validation() {
        assert_eq!(
            validate_private_lan_url("http://10.0.0.10:11434/").unwrap(),
            "http://10.0.0.10:11434"
        );
        assert!(validate_private_lan_url("http://192.168.1.50:11434").is_ok());
        assert!(validate_private_lan_url("http://172.16.0.10:8080").is_ok());
        assert!(validate_private_lan_url("http://100.88.12.5:11434").is_ok());
        assert!(validate_private_lan_url("http://gpu-box:11434").is_ok());
        assert!(validate_private_lan_url("https://gpu-box.local:11434").is_ok());
        assert!(validate_private_lan_url("https://gpu.my-tailnet.ts.net").is_ok());
        assert!(validate_private_lan_url("https://ai.example.com").is_ok());
        assert!(validate_private_lan_url("http://127.0.0.1:11434").is_ok());
        // Must block metadata, integer/hex/shortened IP SSRF bypasses, raw public IPs, unencrypted public HTTP hosts, paths, and credential smuggling
        assert!(validate_private_lan_url("http://169.254.169.254").is_err());
        assert!(validate_private_lan_url("https://169.254.169.254").is_err());
        assert!(validate_private_lan_url("http://2852039166").is_err());
        assert!(validate_private_lan_url("http://0xa9fea9fe").is_err());
        assert!(validate_private_lan_url("https://169.254.43518").is_err());
        assert!(validate_private_lan_url("http://8.8.8.8:11434").is_err());
        assert!(validate_private_lan_url("https://8.8.8.8:11434").is_err());
        assert!(validate_private_lan_url("http://evil.com:11434").is_err());
        assert!(validate_private_lan_url("http://10.0.0.10@evil.com:11434").is_err());
        assert!(validate_private_lan_url("http://10.0.0.10:11434/api/chat").is_err());
        assert!(!is_safe_http_url("http://../foo"));
        assert!(is_safe_http_url("https://example.com/docs"));
    }

    #[test]
    fn test_update_url_validation() {
        assert!(validate_rom_update_url("https://api.github.com/repos/d1same/rom/releases/assets/12345").is_ok());
        assert!(validate_rom_update_url("https://github.com/d1same/rom/releases/download/v1.0.9/Rom_1.0.9_x64-setup.exe").is_ok());
        assert!(validate_rom_update_url("https://github.com/d1same/rom/../../evil/repo/releases/download/v1/a.exe").is_err());
        assert!(validate_rom_update_url("https://objects.githubusercontent.com/attacker/evil.exe").is_err());
        assert!(validate_whisper_release_url("https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip").is_ok());
        assert!(validate_whisper_release_url("https://evil.com/whisper-bin-x64.zip").is_err());
        assert!(validate_whisper_model_url("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin?download=true").is_ok());
        assert!(validate_whisper_model_url("https://huggingface.co/evil/repo/resolve/main/ggml-small.bin").is_err());
    }
}
