# Rom — User-Facing Features Map

Living map of every user-facing feature in Rom, its key source files, adjacent areas to check for regressions after edits, and how to prove it works end-to-end.

---

## 1. Floating Companion & Quick Controls (Kibo / Orb)
- **What users do:** Click and release Kibo to talk or stop. Drag more than four pixels to move it. Double-click to snip or right-click for the quick menu. Kibo shows a mint listening face, an amber approval bubble and speaking ripples. Click the notification badge to open the inbox.
- **Key files:** `src/components/MascotApp.tsx`, `src/skins/MascotRenderer.tsx`, `src/skins/kibo.css`, `src/skins/Mascot3DCanvas.tsx`, `src/skins/KiboPebbleSvg.tsx`, `src/components/QuickMenuApp.tsx`, `src-tauri/src/win32.rs`
- **Adjacent regression checks:** Mic mute/echo lock during TTS, Quick Menu item click routing (`rom://switch-tab`), notification badge count sync.
- **How to prove:** Build frontend, launch or render mascot/menu views, verify badge updates, compact size, WebGL fallback, reduced motion and state transitions. An ordinary click, even a slow one, must not invoke native dragging.

## 2. Live Local Voice Pipeline (STT + VAD + Neural Piper TTS)
- **What users do:** Speak full natural sentences (up to 15s) without mid-sentence cutoffs, hear calm consistent Piper speech without self-cutoff or sudden speed spikes, interrupt Rom by clicking Kibo, or say *“stop listening”* between replies or during silent work. Brief commands and short confirmations use shorter end-of-speech pauses. Starting live voice in the HUD or Kibo asks the other window to release its microphone. Transcription follows local Whisper or Windows Speech settings, including when the selected answer provider is Gemini.
- **Key files:** `src/lib/liveVoice.ts`, `src/lib/windowsVoice.ts`, `src/components/MascotApp.tsx`, `src/components/tabs/ChatTab.tsx`, `src/lib/speechStream.ts`, `src-tauri/src/audio.rs`, `src-tauri/src/voice.rs`
- **Voice check:** Click Kibo once and wait for **Listening…**. Say *“Can you hear me?”* in Kibo or Chat live voice for the local *“I can hear you”* reply. This check skips the answer model, screen reading, and conversation memory. Speaker settings and call muting still apply. If no audio arrives, check microphone access and Windows Sound input, then click again.
- **Adjacent regression checks:** Synthetic short, quiet, noisy and hesitant speech, corrections during model work, stale transcripts after a prompt, pending microphone permission cancellation, disconnected devices, one active listener, short reply recovery, post-speech echo cooldown (`650ms`), Piper `--noise_w <= 0.45` cadence stability, no double-period punctuation glitches, warm Whisper `-ac 768` + domain prompt.
- **How to prove:** Run `scripts/verify.ps1`, including `scripts/microphone-regression.mjs` for scoped Tauri microphone release and `scripts/voice-regression.mjs` for permission, input, transcription and playback. In Windows WebView2, switch Kibo → Chat → Kibo while listening and confirm only the previous input track ends. Check denied permission, missing frames, stopping while permission is pending and retrying. Inspect `[STT]` & `[TTS]` timings (`speed=`, `dur=`) in `rom-diagnostics.log`.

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
- **Adjacent regression checks:** One-shot approval (`src/lib/assistant/confirmation.ts`) for draft previews, draft-only typing without auto-send, numbered email follow-ups, `<current_time>` injected on every voice/vision/calendar/chat turn, Classic Outlook `.Display($false)` & New Outlook `Alt+Q` search.
- **How to prove:** Run `npm run test:regression`, live LLM tool-call E2E check (`check_outlook(mode="create_draft")`, `search_website`, `switch_to_app_or_tab`).

## 6. Autonomous Visual Desktop Agent & Multi-Turn Follow-Ups
- **What users do:** Ask Rom to scroll/read tickets or pages, click listings, or type into active apps, plus natural follow-ups (*"which one is cheapest?"*, *"check Best Buy instead"*, *"but on the left side I have multiple tickets"*).
- **Key files:** `src/lib/jarvisBrain.ts` (`runDesktopAgentTask`, `detectScreenFollowUpHint`, `ActiveSessionContext`), `src-tauri/src/automation.rs`, `src-tauri/src/uia.rs`
- **Adjacent regression checks:** Document-first UIA excluding browser tabs/bookmarks/favorites, atomic one-shot `click_and_type`, Tier-0 OS & password-manager guards, `allowActions` enforcement.
- **How to prove:** Run `npm run test:regression` + `cargo test --offline --lib` (`automation::tests`, `uia::tests`).

## 7. Defender-Safe Installed Apps Awareness & Launcher
- **What users do:** Ask *"what apps do I have?"*, *"do I have Slack installed?"*, *"open Spotify"*, or *"open Notepad and ..."*. In voice or chat, confirm the offered app by name with *“yes”* to launch it.
- **Key files:** `src-tauri/src/actions.rs` (`list_installed_apps`, `launch_app_or_tool`), `src/lib/assistant/voiceRoutes.ts`, `src/lib/tauriApi.ts`, `src/components/MascotApp.tsx`, `src/lib/jarvisBrain.ts`
- **Adjacent regression checks:** Pure-Rust read-only Start Menu & Desktop `.lnk` scan (10-min cache), native `explorer.exe` launch (zero Registry scraping, zero WMI), filters out `"uninstall"` / `"readme"`.
- **How to prove:** Run `cargo test --offline --lib` (`lists_installed_apps_safely_without_installers`).

## 8. HUD, Chat, Notifications, Skills, Memory, Settings & Security Hardening
- **What users do:** Chat with Rom with live vision + `<current_time>`, review/clear notifications in HUD, install drop-in `SKILL.md` playbooks in `%APPDATA%\Rom\skills\`, use local Second Brain & Semantic Memory, run network diagnostics (`ping`/`dns`/`ip`/`port`), set local reminders, switch across all 6 dark/light themes, and install SHA-256-verified updates.
- **Key files:** `src/components/HudApp.tsx`, `src/components/tabs/ChatTab.tsx`, `src/components/SettingsHubApp.tsx`, `src/lib/themes.ts`, `src/lib/secretGuard.ts`, `src/lib/skillPlaybooks.ts`, `src-tauri/src/skills.rs`, `src-tauri/src/db.rs`, `src-tauri/src/security.rs`, `src-tauri/src/policy.rs`, `src-tauri/src/updater.rs`, `src-tauri/src/ollama.rs`, `src-tauri/capabilities/passive.json`
- **Adjacent regression checks:** Ollama/Gemini/LAN streaming without premature total-request timeout, DPAPI fail-closed encryption, SSRF/DNS URL validation, Second Brain path containment, SkillHawk obfuscation & symlink checks, SQLite WAL + `busy_timeout` + FTS5 query quoting, local `YYYY-MM-DD HH:MM` reminders, fail-closed SHA-256 update verification, Windows Job Object child-process cleanup, WCAG AA semantic theme tokens across dark & Paper Light themes, and lazy-loaded Three.js 3D pebble chunk.
- **How to prove:** Run `scripts/verify.ps1` (`tsc --noEmit` + `scripts/regression-check.mjs` + `cargo test --offline --lib`) and `vite build`.

## 9. Screen overview and local phrase watch
- **What users do:** In the HUD, click **Check all screens** when multiple monitors are connected. In voice or chat, ask *“What needs attention across my screens?”*, *“What changed?”*, or *“Read monitor two.”* Ask *“Watch my screens for build complete”* to check visible text locally for up to ten minutes. Say *“stop watching”*, use the HUD stop button, or start a new chat to end that watch. Each window manages its own watch.
- **How it works:** Overview questions send labeled, limited Windows OCR excerpts to the configured answer model. Single-display questions use a screenshot. A watch matches local text every 15 seconds after the previous check and stops on a match. It skips protected displays and does not send matches to the model, record the frames or trigger actions. Existing Screen Recall is independent.
- **Key files:** `src/lib/assistant/screens.ts`, `src/lib/assistant/useAssistantSession.ts`, `src/lib/jarvisBrain.ts`, `src-tauri/src/awareness/`, `src-tauri/src/ocr.rs`, `src-tauri/src/observer.rs`, `src-tauri/src/win32.rs`.
- **Adjacent checks:** Verify physical position versus number, unavailable monitors, portrait and negative coordinates, pointer isolation, private windows including those overlapping another display, masked HUD text, watch replacement, timeout, no stale results and local pinned OCR. Run `scripts/verify.ps1` including `scripts/screen-regression.mjs`.

## 10. Task approval, hands-free follow-ups and learning
- **What users do:** Enable **Allow Click, Type & Scroll** in **Brain & Safety**. Say or type *“Stop asking before actions”* to let Kibo carry out clear requests directly, or *“Ask before actions”* to review each desktop input. This saves the **Ask before every desktop input** checkbox on this PC independently of memory and input permission. New profiles start with both switches off. Updates preserve saved choices.
- **Direct actions** include scrolling, opening a new tab, verified control clicks, literal single-line dictation and named lookups. After successful actions Kibo says *“Done.”* and keeps search context for follow-ups. Questions still get answers. Ambiguous matches need clarification. Sensitive controls, unverified targets, AI-written drafts and unexpected model proposals still need review. Say or type *“yes”* or *“cancel”*, use the buttons or say *“stop listening”*. Proposals expire after 45 seconds.
- **Learning:** In **Brain & Safety → Memory & learning**, choose whether Rom recalls saved preferences and learns automatically. *“I prefer short answers”* and *“Actually, I prefer detailed answers”* update one saved preference. With automatic learning off, use *“Remember that I prefer short answers.”* Review or remove it in Saved Memories. Turning memory off preserves previous entries.
- **Key files:** `src/lib/assistant/confirmation.ts`, `src/lib/assistant/preferences.ts`, `src/lib/assistant/voiceRoutes.ts`, `src/components/tabs/MemoryPanel.tsx`, `src-tauri/src/automation/target.rs`, `src-tauri/src/automation.rs`.
- **Adjacent checks:** Run `scripts/verify.ps1`. Check settings round trips, direct mode changes in both windows, pending searches, quoted setting commands, attempts to expand a request, interruptions, expiry, changed targets, duplicate approvals, ambiguous speech, disabled actions, chat clear, memory opt-out and clipboard preservation. Check for duplicate speech and confirmation bubbles during a successful lookup.

## 11. Redirecting work, pointing and quick screen checks
- **What users do:** Send a new request while Rom works in Chat, press **Stop** or press **Esc** with the HUD focused. You can switch from typing to live voice mid-task. In either voice window, say *“stop”* or *“Actually, type meeting moved to Friday”* while Rom works silently or waits for approval. A replacement cancels the old proposal and gets a new approval when required. Spoken commands are muted during playback and its echo tail. Stopping cannot undo an action that has already reached Windows.
- **Guidance:** Ask *“Show me where the Reply button is”* to highlight a control. A unique Windows accessibility label can skip model inference. When Rom offers *“click it”*, use that phrase within 45 seconds in the same window. Rom finds the control again, honors the confirmation preference and rechecks its location. Duplicate names, a changed window or a private screen prevent the click.
- **Responsiveness:** During app launches, search or navigation, Rom compares transient foreground samples locally and reinspects the screen after a visible change settles. Unknown or protected samples never count as ready. Stop cancels active inference in the current window and suppresses late results. Local generation has a first-token deadline and a stall timeout. The local-network compatibility fallback retains recent conversation turns.
- **Key files:** `src/lib/assistant/{confirmation,guidance,desktopTiming,voiceRoutes}.ts`, `src/lib/liveVoice.ts`, `src/lib/jarvisBrain.ts`, `src/lib/tauriApi.ts`, `src/components/MascotApp.tsx`, `src/components/tabs/ChatTab.tsx`, `src-tauri/src/automation/readiness.rs`, `src-tauri/src/ai_requests.rs`, `src-tauri/src/engine.rs`, `src-tauri/src/ollama.rs`.
- **Adjacent checks:** Run `scripts/verify.ps1`. Test a delayed response after an interruption, ambiguous approvals, microphone handoff, moving targets, missing readiness samples, skipped private windows, partial model replies and unrelated window requests. Check the compact HUD at 368 × 376.

## 12. Live sessions and local answers

**Voice and typing** — Click Kibo once or choose **Voice** in Chat. Use **Ctrl+D** in the HUD to switch between live voice and typing without losing the task. The small microphone takes a single request. Explicitly hiding the HUD ends its capture, including a pending microphone request. Double-clicking Kibo respects the Windows double-click interval and starts a screen snip. A spoken yes in Chat requires a visible review and evidence that the spoken prompt played. Buttons remain available if speech is muted or fails.

**Follow screen** — Click **Follow screen** or say *“Follow my screen.”* Rom recognizes the same request when local dictation joins “my screen” into “MyScreen.” It checks the active work window for up to ten minutes. Ask *“What changed?”*, *“Read this”* or *“Explain this.”* The first two use local text processing. Explanations require Local AI. Two redacted text snapshots live in memory, with a new baseline on a window change. An unavailable, unstable or protected view clears the readings. Follow replies remain visible in Chat and are excluded from later model context. Say *“Stop following”* or click the active follow button to forget the snapshots. Screen Recall remains a separate setting.

**Point and click** — Ask *“What am I pointing at?”* to identify a visible Windows accessibility control and show a ring locally. Ambiguous controls can fall back to normal vision. *“Click it”* rechecks the window, control and position before input. Rom asks before unverified model proposals, Teams call controls, locking, clearing the clipboard and sorting Downloads. Moving the mouse during automated input interrupts the remaining input.

**Stop** — Use **Stop all** in Chat, **Stop all activity** in the tray, or **Ctrl+Alt+Backspace** when available in Windows. These cancel active assistant sessions, watches, pending approvals and speech in both windows. Already completed steps remain in effect. Use **Esc** for an individual task.

**Local speed** — Time, date, simple arithmetic and common controls work without a model turn. Starting voice can warm an installed local model if memory and keep-alive settings allow. Speech recognition setup runs independently. Short local instructions, bounded history and separate untrusted notes reduce repeated input. Interrupted, malformed or incomplete model plans cannot authorize input.

**Entry points** — `src/components/ui/SessionControls.tsx`, `src/components/{MascotApp,HudApp}.tsx`, `src/components/tabs/ChatTab.tsx`, `src/lib/{microphoneWindow,liveVoice}.ts`, `src/lib/assistant/{foreground,localContext,quickReplies,guidance}.ts`, `src-tauri/src/{session,automation,awareness}.rs`, `src-tauri/src/engine/runtime.rs`, `src-tauri/src/ai_requests/stream.rs`.

**Adjacent checks** — Run `scripts/verify.ps1`, including session, microphone, voice, screen and assistant regressions. Check 408 × 148 and 408 × 432 HUDs, smaller layouts, delayed permission grants, failed playback, voice-to-type approval, stale replies, protected windows, cloud provider changes, edge coordinates, keyboard conflicts, model readiness, partial streams and cancellation.

## 13. Finding controls and confirming actions

**Flow** — Ask “Hey Kibo, click the search box” in chat or by voice. Windows control names and roles resolve locally, including field names and menu shortcuts. If more than one control matches, give its position (“click the second Reply button”, top to bottom then left to right) or point at it and say “click here”. Ambiguous requests never go to vision. Highlights are available with actions off. To enable input, go to Settings → Brain & Safety → Allow Click, Type & Scroll.

**Approval and recovery** — Switching from chat to voice can read a pending proposal without extending its lifetime. Direct mode accepts unique field aliases, explicit ordinal choices and guided follow-ups after checking the window and matching the control again. An unverified visual target requires review. A changed window, obscured control, changed ordinal or expired approval stops the action. The planner can use a verified click target that matches an explicit request. Incomplete plans report progress and stop. Drafts never clear fields or auto-submit.

**Entry points** — `src/components/{MascotApp,tabs/ChatTab}.tsx`, `src/lib/jarvisBrain.ts`, `src/lib/assistant/{controlMatch,guidance,confirmation,voiceRoutes}.ts`, `src-tauri/src/{awareness,awareness/binding,awareness/window_probe,automation/target,uia}.rs`.

**Adjacent checks** — Run `scripts/verify.ps1` including `scripts/{assistant,screen,planner}-regression.mjs` and native binding tests. Exercise action-disabled feedback, literal typing, negative requests, compound launches, duplicates, “click it”, pointer cancellation, reordered controls, other windows with the same title, privacy blackout, text-only fallback, invalid JSON, stale voice responses and Stop all. In the HUD confirm one proposal, cancel another and check for console errors.

## 14. Voice actions on compatible servers and across displays

**Use** — Choose Home GPU Server for an OpenAI-compatible endpoint such as oMLX. The assistant requests native tools for voice turns. Direct mode compares supported tool requests with the current utterance. A different goal or target requires review. Kibo holds speech for a tool-capable OpenAI answer until the turn finishes so a preamble or a fragment of a function call cannot be spoken as a reply. Plain chat and the screen planner keep their own response formats. Malformed calls, unsupported tools and partial results cannot act.

**Tickets and chats** — With the list visible, ask “Open my Orion Labs ticket for a Zoom meeting” or “Open my Teams chat with Casey Lee”. Direct mode finds a unique row across monitors, rechecks it in the original window and selects it. If needed, Kibo can search a recognized field and recheck the results. Native Halo and Teams searches can run directly. Typing private terms into a browser needs review because a tab title alone cannot verify its destination. Teams lookups never press Enter. Ambiguous windows, multiple matches and protected areas stop the lookup. A custom Halo screen can use the visual planner. Available controls depend on Windows accessibility support.

**Search** — “On my browser search for spring meadows” uses a direct search URL and honors the confirmation setting. Vague requests ask for terms. A recent search prompt can supply the site for an explicit follow-up. Keep ticket details, private data, in-app searches and dictated messages out of inferred public searches.

**Voice privacy** — Hands-free sessions keep the microphone available between turns. Use One-shot voice dictation to release it before recognition finishes, or Stop all to end a session. Meeting software can detect microphone use independently.

**Entry points** — `src-tauri/src/{ollama/openai,ai_requests/stream,ai_requests/stream/openai,awareness/binding,awareness/window_probe,uia/rows}.rs`, `src/lib/{jarvisBrain,tauriApi,assistant/modelOutput,assistant/namedApp,assistant/voiceRoutes}.ts`, `src/components/{MascotApp,tabs/ChatTab}.tsx`.

**Adjacent checks** — Run `scripts/verify.ps1` including the loopback completion server, fragmented native tool calls, stream termination, control visibility, blackout and duplicate rows. Exercise `scripts/{model-output,search-request,assistant,planner,screen,voice}-regression.mjs`, controlled microphone release, spoken cancellation and approval, title and number matching, contact names, ambiguous results, a display left of the primary, and local-only actions without an AI round trip.
