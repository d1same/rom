# Rom — Local-First MSP AI Desktop Companion (Windows 11)

**Rom** is a 100% local, `$0` token-burn, voice-enabled Windows 11 desktop companion crafted for MSP Systems Administrators working across **3–5 monitors** alongside **Cordon**, **Microsoft Teams**, **Outlook**, **HaloPSA**, **IT Glue**, **N-able RMM**, **Take Control**, and **RDP**.

---

## Core Capabilities

### 1. Living 60fps Mascots, Quick Menu & 6 Color Themes
- **4 Core Mascot Packs:**
  1. **Rom Classic** — Pocket-CRT Mini-PC
  2. **SysWizard** — Cyber Merlin
  3. **Neo-Clip** — Glowing Cyber Paperclip (springs upright on `ALERT`)
  4. **Cyber Rover** — Companion Bot Pup (wagging tail & perked alert ears)
- **2 Bonus Packs:** `Stealth Orb` (minimal geometric ring) & `RackMate` (1U mini-server blade).
- **10 Living Choreographed States:** `Idle`, `Thinking`, `Scanning`, `Alert`, `On Call`, `On Hold`, `Speaking`, `Focus Sprint`, `Celebrate`, `Snooze` + **global multi-monitor cursor eye-tracking & gentle head lean** that follows your mouse across all 3–5 monitors.
- **6 Curated Themes:** `Obsidian Sage`, `Carbon Amber`, `Nordic Slate`, `Espresso Copper`, `Monochrome Ink`, and `Paper Light` — applied across the HUD, Right-Click Quick Menu, and Windows 11 system tray icons.

### 2. Zero-Confusion 3-Tab Workspace (`Chat` · `Today` · `Settings`)
- **Left-Click Mascot** (or `Ctrl + Shift + K`): Open **Chat** right beside Rom on the active monitor — one unified message box for everything.
- **Live Screen & Clipboard Awareness:** Rom displays the active window/client/ticket it sees (`Seeing: ...`), automatically surfaces anything you copy (`Ctrl + C`) with 1-click **Explain / Shrink** or **Reply**, and includes a 1-click **Look at My Screen** button to capture and inspect the active window with local Vision AI.
- **Ask Rom Desktop & Web Actions:** Type or speak natural commands like *"search the web for Windows 11 0x800f0922"*, *"open Event Viewer"*, *"open Teams"*, *"answer call"*, *"mute mic"*, *"hang up"*, *"check my IP"*, or *"ping 1.1.1.1"*.
- **Right-Click Mascot:** Open the **Quick Command Menu** to jump to Chat, Today, 1-Step Fix, start a Focus Sprint, swap color themes, or cycle mascot skins.
- **Drag Mascot:** Smoothly move across 3–5 mixed-DPI monitors (`PerMonitorV2`); position is remembered per monitor layout.
- **Double-Click Mascot** (or `Ctrl + Shift + X`): Launch multi-monitor **Region Snip** -> local Vision AI right inside Chat.
- **Double-Copy (`Ctrl + C` twice):** Instantly pulls highlighted errors, emails, or docs straight into Chat (works even with Cordon Screen-Capture Protection ON).
- **Voice Brain-Dump (`Ctrl + Alt + V`):** Capture a quick spoken reminder into your Top-3 Focus Radar without Alt-Tabbing out of RDP.
- **Hide / Summon (`Ctrl + Shift + Space`):** Instantly show or tuck Rom into the system tray.

### 3. Zero-Ollama Built-In AI (Hugging Face GGUF) + Idle RAM Reclaim
- On first launch or reinstall, Rom automatically fetches its private embedded `llama.cpp` runtime (~25 MB) and downloads **`Qwen 3.5 4B` GGUF (+ Vision encoder)** directly from **Hugging Face** into `%APPDATA%\Rom\` with a live progress bar.
- **No Ollama install, no background services, no admin UAC, no terminal commands.**
- Auto-unloads after 3 minutes of idle so RAM returns under `<100 MB` while watchers stay active.
- Switch anytime in Settings between `Qwen 3.5 4B`, `Gemma 4 E2B`, `Phi-4 Mini`, `Gemma 4 E4B`, or an optional external Ollama server.

### 4. Multi-Monitor Stealth, Calm Radar & Tier 3+ SysAdmin Tools
- **`Stealth on Screen Share` (`WDA_EXCLUDEFROMCAPTURE`):** Invisible on Teams & Take Control screen shares (ON by default).
- **Calm Top-3 Focus Radar + Multi-Monitor Window Beacon:** Shows only your top 3 priorities; clicking an item jumps to and flashes the target window across all 3–5 monitors.
- **Context-Switch Anchor:** Remembers your previous Halo ticket/window before a Teams call interrupts you with a 1-click **Jump Back** button.
- **Pinned-Zone WinRT OCR Halo Queue Watcher:** Frame-diff + native Windows 11 `Windows.Media.Ocr` (<30 MB RAM, 0% GPU) with Cordon Capture Protection black-frame fallback.
- **Shrink It + Calm Filter**, **1-Step-at-a-Time Troubleshooter + Safe-Run Blast-Radius Pills**, **Error ID Decoder**, **Human Halo Reply Drafter + Wrong-Client Guardrail + Clipboard Secret Guard**.
- **Personal Fix Vault (SQLite FTS5):** 1-click *Remember This Fix* + automatic resurfacing whenever that error code reappears.
- **Auto-Timeline, End-of-Day Halo Time-Entry Recap & Daily Wins Summary.**
- **Teams Call, Hold-Switch & Promise Intelligence:** Isolates Call A (On Hold) vs Call B threads, monitors dual-stream WASAPI audio in **RAM-only buffers (zero audio files on disk)**, auto-mutes TTS on calls, extracts verbal promises into Radar, and drafts Halo call notes.

---

## Install on Windows 11 (One-Time Download · Auto-Updates Inside the App)
1. Download **`Rom_*_x64-setup.exe`** from **[GitHub Releases](https://github.com/d1same/rom/releases/latest)**.
2. Run the installer (current-user install, no UAC) and open **Rom**.
3. Rom automatically downloads its local AI model from Hugging Face and checks GitHub Releases automatically for future in-app updates.
