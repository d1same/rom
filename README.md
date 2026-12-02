# Rom — Local-First, ADHD-Friendly MSP AI Desktop Companion (Windows 11)

**Rom** is a 100% local, `$0` token-burn, voice-enabled Windows 11 desktop companion designed for MSP Systems Administrators working across **3–5 monitors** alongside Cordon, Microsoft Teams, Outlook, HaloPSA, IT Glue, N-able RMM, Take Control, and RDP.

---

## Phase 1 Highlights (Implemented)
- **4 Core Animated 60fps SVG Mascot Packs (+ 2 Bonus Packs) & Dynamic System Tray Icons:**
  - **Pack 1:** `Rom Classic` (Pocket-CRT Mini-PC)
  - **Pack 2:** `SysWizard` (Cyber Merlin)
  - **Pack 3:** `Neo-Clip` (Glowing Cyber Paperclip that springs upright on alerts)
  - **Pack 4:** `Cyber Rover` (Companion Bot Pup with wagging tail & perked alert ears)
  - **Bonus:** `Stealth Orb` (Minimal geometric telemetry orb) & `RackMate` (1U mini-server blade)
  - **10 Living Animated States** (`Idle`, `Thinking`, `Scanning`, `Alert`, `On Call`, `On Hold`, `Speaking`, `Focus Sprint`, `Celebrate`, `Snooze`) + live cursor eye-tracking & click-squish physics.
- **Windows 11 Multi-Monitor & Stealth Shell (Tauri 2 / Rust):**
  - Draggable across 3–5 mixed-DPI monitors (`PerMonitorV2`) with normalized per-monitor anchor memory.
  - **`Stealth on Screen Share` (`WDA_EXCLUDEFROMCAPTURE`):** Invisible on Teams & Take Control screen shares by default.
  - **`WS_EX_NOACTIVATE`:** Never steals keyboard focus from RDP or PowerShell.
  - **Global Hotkeys:** `Ctrl+Shift+Space` (Hide/Summon) · `Ctrl+Shift+X` (Region Snip Vision) · `Ctrl+C × 2` (Double-Copy Assist, works even with Cordon Capture Protection ON).
- **100% Local AI (`Qwen 3.5` / `Gemma 4` / `Phi-4`) + 16 GB RAM Guardrail:**
  - Connects to local **Ollama** (`qwen3.5:4b` default for 16 GB RAM CPU + native Vision/OCR at ~2.7 GB; easily switch to `gemma4:e2b`, `phi4-mini`, `qwen3-vl:8b`, `gemma4:e4b`, or `gemma4:26b-a4b`).
  - Automatic idle RAM unload (`keep_alive: "3m"`), capped context window (`num_ctx: 4096`), `think: false` fast mode for Qwen3/3.5, and live free-RAM guardrail.
- **Day-1 ADHD-Friendly MSP Workflows:**
  - **Shrink It:** 3-bullet plain-English TL;DR + first command/action + **Calm Filter** for angry VIP emails + Region Snip vision.
  - **1-Step Fix:** Principal Tier 3+ troubleshooter giving **only Step 1** with `Worked` / `Didn't work` / `Explain` + **Safe-Run Blast-Radius Pills** (`READ-ONLY SAFE`, `REVERSIBLE` + undo, `HIGH IMPACT`).
  - **Error ID Decoder:** Instant Windows Event ID / PowerShell / BSOD / Entra `AADSTS` decoder.
  - **Halo Reply ("Sounds Like Me"):** Matches your pasted style samples, hard-bans robotic AI clichés, never auto-sends.
  - **Clipboard Secret Guard:** Auto-masks BitLocker keys, LAPS passwords, JWTs, and private keys before any local prompt + optional 30s clipboard auto-clear.
  - **Local Voice TTS:** Auto-mutes when Windows WASAPI detects an active call session.

---

## Quick Start on Windows 11
1. Install [Ollama](https://ollama.com) and pull the best lightweight 16 GB RAM multimodal model (or Gemma 4):
   ```powershell
   ollama pull qwen3.5:4b
   # Optional warm-writing alternative:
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
