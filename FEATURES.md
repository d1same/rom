# Rom — User-Facing Features Map

Living map of every user-facing feature in Rom, its key source files, adjacent areas to check for regressions after edits, and how to prove it works end-to-end.

---

## 1. Floating Companion & Quick Controls (Kibo / Orb)
- **What users do:** Click Kibo to talk/interrupt, see live acoustic ripples & state animations, right-click or open Quick Menu, see clickable amber notification badge count, drag/perch across monitors.
- **Key files:** `src/components/MascotApp.tsx`, `src/skins/MascotRenderer.tsx`, `src/components/QuickMenuApp.tsx`, `src-tauri/src/win32.rs`
- **Adjacent regression checks:** Mic mute/echo lock during TTS, Quick Menu item click routing (`rom://switch-tab`), notification badge count sync.
- **How to prove:** Build frontend, launch or render mascot/menu views, verify badge updates and state transitions.

## 2. Live Local Voice Pipeline (STT + VAD + Neural Piper TTS)
- **What users do:** Speak full natural sentences (up to 15s) without mid-sentence cutoffs, hear calm consistent Piper speech without self-cutoff or sudden speed spikes, interrupt Rom by clicking Kibo.
- **Key files:** `src/lib/liveVoice.ts`, `src/lib/speechStream.ts`, `src-tauri/src/audio.rs`, `src-tauri/src/voice.rs`
- **Adjacent regression checks:** Post-speech echo cooldown (`650ms`), Piper `--noise_w <= 0.45` cadence stability, no double-period punctuation glitches, warm Whisper `-ac 768` + domain prompt.
- **How to prove:** Run `npm run test:regression` + `cargo test --offline --lib`, inspect `[STT]` & `[TTS]` timings (`speed=`, `dur=`) in `rom-diagnostics.log`.

## 3. Smart Window & Background Browser Tab Switching
- **What users do:** Say *"switch to Halo"*, *"go to my tickets"*, *"pull up IT Glue"*, *"focus Outlook"*, or *"check my tickets on Halo"* even when buried behind other windows or in a background Chrome/Edge/Brave/Firefox tab (including multi-monitor & RDP setups).
- **Key files:** `src-tauri/src/uia.rs` (`expand_target_aliases`, `bring_hwnd_to_front`, `focus_window_or_browser_tab`), `src-tauri/src/awareness.rs`, `src/lib/jarvisBrain.ts` (`parseDirectSwitchIntent`), `src/components/MascotApp.tsx`
- **Adjacent regression checks:** Whole-word alias isolation (`"gmail"` must never match `"mail"` / Outlook), `"halo"` / `"tickets"` matching `Cordon.exe` + HaloPSA tabs, browser-chrome-only BFS skipping `Document` trees, privacy blackout skipping incognito/password managers.
- **How to prove:** Run `npm run test:regression` + `cargo test --offline --lib` (`expands_portal_and_app_target_aliases`), verify `[WINDOW_SWITCH]` / `[TAB_SWITCH]` logs.

## 4. Direct Website Search & Google Product Web Apps
- **What users do:** Say *"search for Mac Mini on Amazon"*, *"search Gmail for invoice"*, *"open calendar on Google"*, *"check my calendar on Google"*, *"do I have any new emails in my Gmail?"*, or *"open Google Drive"*.
- **Key files:** `src/lib/jarvisBrain.ts` (`parseDirectSiteSearch`, `parseDirectWebAppIntent`), `src-tauri/src/jarvis_tools.rs` (`build_site_search_url`), `src/components/MascotApp.tsx`
- **Adjacent regression checks:** Never search Google for `"calendar"` / `"drive"`, never open Outlook when user asks for Gmail, explicit `"search my gmail for ..."` still routes to Gmail search URL, follow-up queries carry over `<active_session>`.
- **How to prove:** Run `npm run test:regression` + `cargo test --offline --lib` (`builds_deterministic_site_search_urls`).

## 5. Multi-Client Email & Calendar + Confirm-Before-Writing
- **What users do:** Check unread emails, search emails, check today's calendar (Classic Outlook COM, New Outlook `olk.exe` fallback, Gmail/Google Calendar in browser), and draft emails/replies with mandatory confirmation before opening/typing.
- **Key files:** `src-tauri/src/actions.rs`, `src-tauri/src/uia.rs`, `src/components/MascotApp.tsx`, `src/lib/jarvisBrain.ts`
- **Adjacent regression checks:** Confirm-before-write gate (`pendingVoiceDraftRef`) never auto-sends, `<current_time>` injected on every voice/vision/calendar/chat turn, Classic Outlook `.Display($false)` & New Outlook `Alt+Q` search.
- **How to prove:** Run `npm run test:regression`, live LLM tool-call E2E check (`check_outlook(mode="create_draft")`, `search_website`, `switch_to_app_or_tab`).

## 6. Autonomous Visual Desktop Agent & Multi-Turn Follow-Ups
- **What users do:** Ask Rom to scroll/read tickets or pages, click listings, or type into active apps, plus natural follow-ups (*"which one is cheapest?"*, *"check Best Buy instead"*, *"but on the left side I have multiple tickets"*).
- **Key files:** `src/lib/jarvisBrain.ts` (`runDesktopAgentTask`, `detectScreenFollowUpHint`, `ActiveSessionContext`), `src-tauri/src/automation.rs`, `src-tauri/src/uia.rs`
- **Adjacent regression checks:** Document-first UIA excluding browser tabs/bookmarks/favorites, atomic one-shot `click_and_type`, Tier-0 OS & password-manager guards, `allowActions` enforcement.
- **How to prove:** Run `npm run test:regression` + `cargo test --offline --lib` (`automation::tests`, `uia::tests`).

## 7. Defender-Safe Installed Apps Awareness & Launcher
- **What users do:** Ask *"what apps do I have?"*, *"do I have Slack installed?"*, *"open Spotify"*, or *"open Notepad and ..."*.
- **Key files:** `src-tauri/src/actions.rs` (`list_installed_apps`, `launch_app_or_tool`), `src/lib/tauriApi.ts`, `src/components/MascotApp.tsx`, `src/lib/jarvisBrain.ts`
- **Adjacent regression checks:** Pure-Rust read-only Start Menu & Desktop `.lnk` scan (10-min cache), native `explorer.exe` launch (zero Registry scraping, zero WMI), filters out `"uninstall"` / `"readme"`.
- **How to prove:** Run `cargo test --offline --lib` (`lists_installed_apps_safely_without_installers`).

## 8. HUD, Chat, Notifications, Skills, Memory, Settings & Security Hardening
- **What users do:** Chat with Rom with live vision + `<current_time>`, review/clear notifications in HUD, install drop-in `SKILL.md` playbooks in `%APPDATA%\Rom\skills\`, use local Second Brain & Semantic Memory, run network diagnostics (`ping`/`dns`/`ip`/`port`), set local reminders, switch across all 6 dark/light themes, and install SHA-256-verified updates.
- **Key files:** `src/components/HudApp.tsx`, `src/components/tabs/ChatTab.tsx`, `src/components/SettingsHubApp.tsx`, `src/lib/themes.ts`, `src/lib/secretGuard.ts`, `src/lib/skillPlaybooks.ts`, `src-tauri/src/skills.rs`, `src-tauri/src/db.rs`, `src-tauri/src/security.rs`, `src-tauri/src/policy.rs`, `src-tauri/src/updater.rs`, `src-tauri/src/ollama.rs`, `src-tauri/capabilities/passive.json`
- **Adjacent regression checks:** Ollama/Gemini/LAN streaming without premature total-request timeout, DPAPI fail-closed encryption, SSRF/DNS URL validation, Second Brain path containment, SkillHawk obfuscation & symlink checks, SQLite WAL + `busy_timeout` + FTS5 query quoting, local `YYYY-MM-DD HH:MM` reminders, fail-closed SHA-256 update verification, Windows Job Object child-process cleanup, WCAG AA semantic theme tokens across dark & Paper Light themes, and lazy-loaded Three.js 3D pebble chunk.
- **How to prove:** Run `scripts/verify.ps1` (`tsc --noEmit` + `scripts/regression-check.mjs` + `cargo test --offline --lib`) and `vite build`.
