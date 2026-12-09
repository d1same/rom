# Execution Rules

## Architecture & Anti-Slop
- **Structure:** Follow the repo's existing folder conventions first. For new app modules without an existing convention, isolate by feature rather than dumping unrelated logic together.
- **File sizing:** Keep files focused on one responsibility (aim under 500 lines, split past ~800; never create tiny micro-files just to hit a line count).
- **Feature map:** Keep [`FEATURES.md`](./FEATURES.md) updated with user-facing flows, entry points, and adjacent regression checks after every feature edit.
- **Strict types & lints:** Fix root type/lint errors instead of using `any`, `@ts-ignore`, or `eslint-disable`. If a broken third-party type or untrusted API forces a narrow escape hatch, isolate it at the boundary and document why in one line.
- **No excuse comments:** Never leave comments making excuses for half-finished work or lazy workarounds.

## Verification (Mandatory Before Finishing)
- **Done means proven:** Run `scripts/verify.ps1` (which runs TypeScript type-checking, `scripts/regression-check.mjs`, and Rust `cargo test --offline --lib`) and paste the real exit output.
- **UI verification:** For interactive UI, routing, or layout changes (when headless browser tools are available), render the page, test clicks/links, and verify zero console errors.
- **Test like a real user:** Walk through the real end-to-end flow and check adjacent features in `FEATURES.md` for regressions.
- **No tautological tests:** Test real inputs, outputs, and user behavior — never write tests that merely assert mocks or mirror implementation code.
- **Repeat bugs:** Every time the user corrects a mistake or repeated bug, add an automated check in `scripts/regression-check.mjs` (or Rust `cargo test --lib`) so `scripts/verify.ps1` fails automatically if that exact issue ever returns.

## Safety Gates (One-Way vs. Two-Way Doors)
- **Two-way doors (automatic once verified):** Reversible local edits, styling, refactors, normal Git-tracked code file cleanups, local tests, verified `git commit`, and `git push`.
- **One-way doors (HARD STOP — get explicit user approval first):** Modifying live DBs/migrations, deleting untracked files or user data, changing auth/billing/secrets, or sending external emails/webhooks. Archive instead of permanently deleting user/system data.

## Agent Role Default
- Default to **Builder** (implement + verify).
- Only switch to **Orchestrator** (group issues in `TRIAGE.md` and delegate without editing code) when explicitly instructed or running a multi-agent coordinator.

## Repository-Specific Safety & Privacy Invariants
- Never commit personal LAN IPs, hardware model names, API keys, personal usernames/emails, or forbidden copy terms.
- Keep all app discovery Windows Defender-safe (pure-Rust read-only Start Menu & Desktop `.lnk` scanning + native `explorer.exe` launch — zero Registry scraping, zero WMI, zero hidden/encoded PowerShell).
- Preserve all security gate invariants (strict CSP, `withGlobalTauri: false`, URL-scoped shell open, zero unsafe DOM sinks, Tier-0 OS/password-manager guards, privacy blackout).
