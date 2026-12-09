# Rom — Local-First AI Desktop Companion (Windows 11)

**Rom** is a local-first, privacy-hardened, voice-enabled Windows 11 desktop companion built for multi-monitor workflows (**3–5 monitors**) alongside **Cordon**, **Microsoft Teams**, **Outlook**, **HaloPSA**, **IT Glue**, **N-able RMM**, **Take Control**, and **RDP**.

---

## Core Capabilities

### 1. Living 3D Kibo Pebble, Quick Menu & 6 Curated Themes
- **Sculpted 3D Kibo Matte Ceramic Pebble** (Three.js WebGL with automatic SVG fallback, reduced-motion & hidden-window pause) with 4 ceramic finishes (`Warm Taupe`, `Eucalyptus Sage`, `Terracotta Clay`, `Dusk Slate`), acoustic voice ripples, and **multi-monitor cursor eye-tracking**.
- **10 Living States:** `Idle`, `Thinking`, `Scanning`, `Alert`, `On Call`, `On Hold`, `Speaking`, `Focus Sprint`, `Celebrate`, `Sleeping`.
- **6 Accessible Themes:** `Obsidian Sage`, `Carbon Amber`, `Nordic Slate`, `Espresso Copper`, `Monochrome Ink`, and `Paper Light` — using WCAG AA semantic tokens across HUD, Settings, Thought Cloud, Quick Menu, and tray icons.

### 2. Streamlined Desktop Workflow (Pebble · Command HUD · Settings Hub)
- **Click Kibo to Talk** (or `Ctrl + Shift + K` for the Command HUD): Speak directly or type in one unified message bar with live streaming answers, vision, and interruptible voice.
- **Live Screen & Clipboard Awareness:** Automatically detects active windows/clients/tickets (`Seeing: ...`), catches double-copy (`Ctrl + C` twice) while excluding password managers and protected clipboard formats, and lets you inspect any screen or snipped region (`Ctrl + Alt + S` or double-click Kibo).
- **Flexible AI Brain:** Switch anytime in **Settings → Brain & Safety** between:
  - **Built-in Local AI (`llama.cpp` + Hugging Face GGUF):** Zero Ollama install, zero UAC, idle RAM reclaim (`<100 MB`).
  - **Private Home GPU Server (LAN / Tailscale):** Ollama or `llama-server` on your private network with DPAPI-encrypted optional Bearer tokens.
  - **Google Gemini (Paid / Ultra):** Optional API key encrypted locally with Windows DPAPI.
- **Right-Click Kibo:** Open the Quick Menu for Ask Rom, Region Snip, Settings, or Hide.
- **Voice Brain-Dump (`Ctrl + Alt + V`)** & **Hide / Summon (`Ctrl + Shift + Space`)**.

### 3. Security, Privacy & Multi-Monitor SysAdmin Tools
- **Zero-Trust Security Boundary:** Strict WebView2 CSP, `withGlobalTauri: false`, split least-privilege window capabilities (`default.json` vs `passive.json`), DPAPI secret encryption (fail-closed), SSRF-hardened URL & DNS validators, symlink-safe Second Brain path validation, Windows Job Object cleanup for child servers, and fail-closed SHA-256 updater verification.
- **Stealth & Privacy Blackout:** `WDA_EXCLUDEFROMCAPTURE` across mascot, HUD, overlay, and snip windows; automatic capture/OCR/clipboard/timeline blackout for password managers, private browsing, and authentication prompts; Tier-0 OS & self-automation blocks.
- **Calm Top-3 Focus Radar, Context-Switch Anchor, Fix Vault (SQLite FTS5), EOD Halo Recap, Teams Call Threads, and Local Reminders.**
- **Defender-Safe App Discovery:** Pure-Rust read-only Start Menu & Desktop `.lnk` scanning + native `explorer.exe` launch.

---

## Install on Windows 11 (One-Time Download · Verified In-App Auto-Updates)
1. Download **`Rom_*_x64-setup.exe`** from **[GitHub Releases](https://github.com/d1same/rom/releases/latest)**.
2. Run the installer (current-user install, no UAC) and open **Rom**.
3. Rom verifies release SHA-256 checksums cryptographically before upgrading.
