# Rom v1.0 — Local-First, ADHD-Friendly MSP AI Desktop Companion (Windows 11)

**Rom** is a 100% local, `$0` token-burn, voice-enabled Windows 11 desktop companion crafted for MSP Systems Administrators working across **3–5 monitors** alongside **Cordon**, **Microsoft Teams**, **Outlook**, **HaloPSA**, **IT Glue**, **N-able RMM**, **Take Control**, and **RDP**.

---

## Complete Feature Set (Phases 1–4 + In-App Auto-Updater)

### 1. Living 60fps Mascots, Dynamic Tray Icons & 5 Color Themes
- **4 Core Mascot Packs:**
  1. **Rom Classic** — Pocket-CRT Mini-PC (matte sage-mint + cream bezel, Wi-Fi antenna, magnifying holo-radar)
  2. **SysWizard** — Cyber Merlin (twinkling constellation hat, glowing wand, arcane radar ring)
  3. **Neo-Clip** — Glowing Cyber Paperclip (springs upright vertically on `ALERT`)
  4. **Cyber Rover** — Companion Bot Pup (wagging tail, spring-perking alert ears, visor radar cone)
- **2 Bonus Packs:** `Stealth Orb` (ultra-minimal boss-walks-by mode) & `RackMate` (1U mini-server blade with RJ45 tail).
- **10 Living Choreographed States:** `Idle`, `Thinking`, `Scanning`, `Alert`, `On Call`, `On Hold`, `Speaking`, `Focus Sprint`, `Celebrate`, `Snooze` + real-time cursor eye-tracking & click-squish physics.
- **5 Curated Color Themes:** `Mint Phosphor`, `Cyber Amber`, `Cobalt NOC`, `Synth Violet`, `Stealth Slate` (live-synced to HUD & system tray icons).

### 2. Multi-Monitor Stealth Shell & In-App Auto-Updater
- **Per-Monitor DPI (`PerMonitorV2`)** across 3–5 monitors with normalized monitor anchor memory and DWM repaint sync.
- **`Stealth on Screen Share` (`WDA_EXCLUDEFROMCAPTURE`):** Rom + HUD are 100% invisible during Teams & Take Control screen shares (ON by default).
- **`WS_EX_NOACTIVATE`:** Never steals keyboard focus from RDP or PowerShell.
- **Zero-Friction In-App Auto-Updater:** Every push to `main` publishes a versioned GitHub Release (`v1.0.<N>`). Rom checks automatically on startup and every hour, shows an **Update Ready** badge, downloads the `.exe` with a progress bar, runs a silent current-user upgrade (no UAC), and relaunches automatically!

### 3. 100% Local AI (`Qwen 3.5` / `Gemma 4` / `Phi-4`) + 16 GB RAM Guardrail
- Runs locally via **Ollama** (`qwen3.5:4b` default for 16 GB RAM CPU + native Vision/OCR at ~2.7 GB; hot-swap to `gemma4:e2b`, `phi4-mini`, `qwen3-vl:8b`, `gemma4:e4b`, or `gemma4:26b-a4b`).
- Idle RAM unload (`keep_alive: "3m"`), capped context (`num_ctx: 4096`), `think: false` fast mode for Qwen 3/3.5, live RAM Guardrail, and 1-click **Free RAM Now**.

### 4. ADHD & Tier 3+ MSP Superpowers
- **Calm Top-3 Focus Radar + Multi-Monitor Window Beacon:** Shows only the top 3 actions at once (batching overflow quietly); clicking any item jumps straight to and flashes the matching window across all 3–5 monitors.
- **Context-Switch Anchor:** Remembers your exact Halo ticket/window before a Teams call interrupts you with a 1-click **Jump Back** button.
- **Pinned-Zone WinRT OCR Halo Queue Watcher:** Frame-diff + native Windows 11 `Windows.Media.Ocr` (<30 MB RAM, 0% GPU) watching for `New`, `Customer Replied`, and `SLA` warnings — with Cordon Capture Protection black-frame auto-fallback.
- **Zero-MSIX Windows 11 Notification Watcher:** Shadow-copy `wpndatabase.db` reader catching Outlook/Teams/Halo alerts without needing MSIX certs.
- **Rabbit-Hole Brake & Reading-Overwhelm Nudge:** Gentle hyperfocus check-ins after 25 min on one ticket + reading-rescue pills on long Microsoft Learn/Reddit pages.
- **Shrink It + Calm Filter, 1-Step-at-a-Time Troubleshooter + Safe-Run Blast-Radius Pills, Error ID Decoder, Human Halo Reply Drafter + Wrong-Client Guardrail + Clipboard Secret Guard.**
- **Personal Fix Vault (SQLite FTS5):** 1-click *Remember This Fix* + proactive resurfacing whenever that error code reappears.
- **Auto-Timeline, End-of-Day Halo Time-Entry Recap (rounded 15-min billable blocks) & Daily Wins Victory Receipt.**
- **Teams Call, Hold-Switch & Promise Intelligence:** Distinguishes 1-on-1 calls vs meetings, isolates Call A (On Hold) vs Call B threads, monitors dual-stream WASAPI audio in **RAM-only buffers (zero audio files on disk)**, extracts verbal promises into Focus Radar, and drafts Halo call notes.
- **Local Voice Brain-Dump (`Ctrl+Alt+V`) & Call-Aware Auto-Mute TTS.**

---

## Install on Windows 11 (Zero Ollama! Zero Terminal! Auto-Updates Forever!)
1. Go to **GitHub -> [`d1same/rom` Releases](https://github.com/d1same/rom/releases/latest)** and download **`Rom_*_x64-setup.exe`**.
2. Run the installer and open **Rom** — that's it!
   - Rom automatically fetches its private embedded `llama.cpp` runtime (~25 MB) and downloads **`Qwen 3.5 4B` GGUF (+ Vision encoder)** directly from **Hugging Face** into `%APPDATA%\Rom\` with a live progress bar.
   - No Ollama installation, no background services, no admin rights, no terminal commands!
   - When idle for 3 minutes, Rom terminates the local AI worker so RAM drops back under `<100 MB`.
   - Every future push to `main` publishes a new Release and updates automatically inside the app.

---

## Global Hotkeys
| Shortcut | Action |
| :--- | :--- |
| `Ctrl + Shift + Space` | Instantly Hide / Summon Rom & Command HUD |
| `Ctrl + Shift + X` | Multi-Monitor Region Snip -> Local Vision AI |
| `Ctrl + C` (twice quickly) | Double-Copy Assist -> Auto-routes to Error Decoder or Shrink It |
| `Ctrl + Alt + V` | Zero-Alt-Tab Voice Brain-Dump -> Focus Radar |
