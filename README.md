# Rom — Local-First, ADHD-Friendly MSP AI Desktop Companion (Windows 11)

**Rom** is a 100% local, `$0` token-burn, voice-enabled Windows 11 desktop companion designed for MSP Systems Administrators working across **3–5 monitors** alongside Cordon, Microsoft Teams, Outlook, HaloPSA, IT Glue, N-able RMM, Take Control, and RDP.

---

## Phase 1 Highlights (Implemented)
- **6 Swappable 60fps Animated SVG Mascot Packs + Dynamic System Tray Icons:**
  - `Rom Classic` (Pocket-CRT Mini-PC)
  - `SysWizard` (Cyber Merlin)
  - `Neo-Clip` (Glowing Cyber Paperclip that flips upright on alerts)
  - `Stealth Orb` (Minimal geometric telemetry orb)
  - `Cyber Rover` (Companion bot pup)
  - `RackMate` (1U mini-server blade with RJ45 tail)
- **Windows 11 Multi-Monitor & Stealth Shell (Tauri 2 / Rust):**
  - Draggable across 3–5 mixed-DPI monitors (`PerMonitorV2`) with normalized per-monitor anchor memory.
  - **`Stealth on Screen Share` (`WDA_EXCLUDEFROMCAPTURE`):** Invisible on Teams & Take Control screen shares by default.
  - **`WS_EX_NOACTIVATE`:** Never steals keyboard focus from RDP or PowerShell.
  - **Global Hotkeys:** `Ctrl+Shift+Space` (Hide/Summon) · `Ctrl+Shift+X` (Region Snip Vision) · `Ctrl+C × 2` (Double-Copy Assist, works even with Cordon Capture Protection ON).
- **100% Local Gemma 4 + 16 GB RAM Guardrail:**
  - Connects to local **Ollama** (`gemma4:e2b` default for 16 GB RAM, auto-recommends `gemma4:e4b` / `gemma4:26b-a4b` on higher-RAM workstations).
  - Automatic idle RAM unload (`keep_alive: "3m"`), capped context window (`num_ctx: 4096`), and live free-RAM guardrail.
- **Day-1 ADHD-Friendly MSP Workflows:**
  - **Shrink It:** 3-bullet plain-English TL;DR + first command/action + **Calm Filter** for angry VIP emails + Region Snip vision.
  - **1-Step Fix:** Principal Tier 3+ troubleshooter giving **only Step 1** with `Worked` / `Didn't work` / `Explain` + **Safe-Run Blast-Radius Pills** (`READ-ONLY SAFE`, `REVERSIBLE` + undo, `HIGH IMPACT`).
  - **Error ID Decoder:** Instant Windows Event ID / PowerShell / BSOD / Entra `AADSTS` decoder.
  - **Halo Reply ("Sounds Like Me"):** Matches your pasted style samples, hard-bans robotic AI clichés, never auto-sends.
  - **Clipboard Secret Guard:** Auto-masks BitLocker keys, LAPS passwords, JWTs, and private keys before any local prompt + optional 30s clipboard auto-clear.
  - **Local Voice TTS:** Auto-mutes when Windows WASAPI detects an active call session.

---

## Quick Start on Windows 11
1. Install [Ollama](https://ollama.com) and pull Gemma 4 E2B:
   ```powershell
   ollama pull gemma4:e2b
   ```
2. Download the latest `Rom_*_x64-setup.exe` from **GitHub Actions -> Artifacts** (or **Releases**).
3. Launch **Rom** — drag it to any of your 3–5 monitors, click to open the Command HUD, or double-copy (`Ctrl+C` twice) any error/ticket!

---

## Local Development
```powershell
npm install
npm run tauri dev
```
