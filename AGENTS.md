# Project Execution & Verification Rules

## 1. DONE MEANS PROVEN
- Never say a task is done until you prove it works.
- Define and run concrete verification before finishing:
  - **Websites / UI:** Render the page, click every interactive button/link, check responsive layouts, and provide screenshots or console output.
  - **Data / Automations:** Run one real end-to-end example and show the exact output.

## 2. TEST LIKE A REAL USER
- Passing syntax or unit checks is not enough. Walk through the actual user flow from start to finish.
- Maintain [`FEATURES.md`](./FEATURES.md) as the living map of user-facing features and check adjacent features for regressions after every edit.

## 3. ONE-WAY vs. TWO-WAY DOORS
- **Two-way doors** (reversible local edits, styling, drafts, prototypes, local tests, verified `git commit` and `git push`): Move fast and auto-verify.
- **One-way doors** (deleting files/records, sending emails, billing/payments, destructive external changes): **STOP and ask for explicit user approval first.** Archive instead of deleting whenever possible.

## 4. CORRECTIONS BECOME AUTOMATED CHECKS
- Do not write code comments making excuses for workarounds.
- Every time the user corrects a mistake or reports a repeated bug, do not just patch it — add an automated test in `scripts/regression-check.mjs` (frontend/routing/invariants) and/or Rust `cargo test --lib` (backend/Win32/UIA/voice) that fails automatically if that exact issue ever returns.

## Repository-Specific Safety & Privacy Invariants
- Never commit personal LAN IPs, hardware model names, API keys, personal usernames/emails, or forbidden copy terms.
- Keep all app discovery Windows Defender-safe (pure-Rust read-only Start Menu & Desktop `.lnk` scanning + native `explorer.exe` launch — zero Registry scraping, zero WMI, zero hidden/encoded PowerShell).
- Preserve all security gate invariants (strict CSP, `withGlobalTauri: false`, URL-scoped shell open, zero unsafe DOM sinks, Tier-0 OS/password-manager guards, privacy blackout).
