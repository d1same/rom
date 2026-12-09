#!/usr/bin/env node
/**
 * Automated Regression & Invariant Suite for Rom.
 *
 * Every user-reported bug or correction becomes a permanent automated check here
 * (alongside Rust `cargo test --lib`) so solved issues can never silently regress.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const ROOT = process.cwd();

function loadTsModule(relPath, stubs = {}) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (Object.prototype.hasOwnProperty.call(stubs, spec)) {
      return stubs[spec];
    }
    return require(spec);
  };
  const wrapper = new vm.Script(
    `(function(exports, require, module, __filename, __dirname) {\n${outputText}\n})`,
    { filename: fullPath }
  );
  wrapper.runInThisContext()(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

const brain = loadTsModule("src/lib/jarvisBrain.ts", {
  "./tauriApi": {},
  "./skillPlaybooks": { resolveActiveSkills: async () => "" },
});

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}\n        ${err instanceof Error ? err.message : String(err)}`);
  }
}

console.log("=== Rom Automated Regression Suite ===");

// 1. Direct website search (Amazon Mac Mini, Gmail search, follow-up detection)
check("Direct site search: 'search for mac mini on amazon' -> amazon / mac mini", () => {
  const res = brain.parseDirectSiteSearch("search for mac mini on amazon");
  assert.ok(res, "expected direct search match");
  assert.equal(res.site, "amazon");
  assert.equal(res.query, "mac mini");
  assert.equal(res.hasFollowUp, false);
});

check("Direct site search: 'search my Gmail for the server invoice' -> gmail", () => {
  const res = brain.parseDirectSiteSearch("search my Gmail for the server invoice");
  assert.ok(res, "expected gmail search match");
  assert.equal(res.site.toLowerCase(), "gmail");
  assert.match(res.query, /server invoice/i);
});

// 2. Google product web-app routing (never search Google for "calendar", never confuse Gmail with Outlook)
check("Web app intent: 'Let's open up Calendar on Google.' -> Google Calendar (not Google search)", () => {
  const res = brain.parseDirectWebAppIntent("Let's open up Calendar on Google.");
  assert.ok(res);
  assert.equal(res.name, "Google Calendar");
  assert.equal(res.tabHint, "google calendar");
  assert.match(res.url, /^https:\/\/calendar\.google\.com\//);
  assert.equal(res.shouldInspect, false);
});

check("Web app intent: 'check my calendar on Google' -> Google Calendar with live inspect", () => {
  const res = brain.parseDirectWebAppIntent("check my calendar on Google");
  assert.ok(res);
  assert.equal(res.name, "Google Calendar");
  assert.equal(res.shouldInspect, true);
});

check("Web app intent: 'Do I have any new emails in my Gmail?' -> Gmail with live inspect", () => {
  const res = brain.parseDirectWebAppIntent("Do I have any new emails in my Gmail?");
  assert.ok(res);
  assert.equal(res.name, "Gmail");
  assert.equal(res.tabHint, "gmail");
  assert.equal(res.shouldInspect, true);
});

check("Web app intent: 'No, check my Gmail.' -> Gmail with live inspect", () => {
  const res = brain.parseDirectWebAppIntent("No, check my Gmail.");
  assert.ok(res);
  assert.equal(res.name, "Gmail");
  assert.equal(res.shouldInspect, true);
});

check("Web app intent does NOT hijack explicit Gmail/Google searches", () => {
  assert.equal(brain.parseDirectWebAppIntent("search my gmail for invoice"), null);
  assert.equal(brain.parseDirectWebAppIntent("search google for weather"), null);
});

// 3. Instant window & background browser tab switcher intent
check("Direct switch: Halo, Cordon, tickets, IT Glue, Outlook, Gmail tab", () => {
  assert.equal(brain.parseDirectSwitchIntent("switch to halo"), "halo");
  assert.equal(brain.parseDirectSwitchIntent("switch to my halo tab"), "halo");
  assert.equal(brain.parseDirectSwitchIntent("go to my tickets"), "halo");
  assert.equal(brain.parseDirectSwitchIntent("pull up cordon"), "halo");
  assert.equal(brain.parseDirectSwitchIntent("bring up IT Glue"), "it glue");
  assert.equal(brain.parseDirectSwitchIntent("focus outlook"), "outlook");
  assert.equal(brain.parseDirectSwitchIntent("open my gmail tab"), "gmail");
});

check("Direct switch guards: ignores generic pronouns & compound action tasks", () => {
  assert.equal(brain.parseDirectSwitchIntent("switch to it"), null);
  assert.equal(brain.parseDirectSwitchIntent("go to halo and check my tickets"), null);
  assert.equal(brain.parseDirectSwitchIntent("check my tickets on halo"), null);
  assert.equal(brain.parseDirectSwitchIntent("open the first one"), null);
});

// 4. Portal extraction & clause-starter guard
check("Query analysis: 'check my tickets on halo' & 'check my tickets' -> targetHint='halo'", () => {
  const a1 = brain.analyzeUserQuery("check my tickets on halo");
  assert.equal(a1.targetHint, "halo");
  assert.equal(a1.needsVision, true);
  const a2 = brain.analyzeUserQuery("check my tickets");
  assert.equal(a2.targetHint, "halo");
  assert.equal(a2.needsVision, true);
});

check("Query analysis: never captures clause starters ('if there are...') as window targetHint", () => {
  const a = brain.analyzeUserQuery("check if there are any updates pending");
  assert.ok(!a.targetHint || !a.targetHint.startsWith("if "), `unexpected hint: ${a.targetHint}`);
});

// 5. Screen follow-up continuity (multi-turn corrections keep live vision attached)
check("Follow-up vision continuity: left-side sidebar & date corrections keep vision attached", () => {
  const session = {
    kind: "desktop_task",
    targetApp: "halo",
    lastSummary: "Checked ticket 444661",
    updatedAt: Date.now(),
  };
  assert.equal(
    brain.detectScreenFollowUpHint("But on the left side, I have multiple tickets. It's not just one ticket.", session),
    "halo"
  );
  assert.equal(
    brain.detectScreenFollowUpHint("But today is December 8th.", { ...session, targetApp: "google calendar" }),
    "google calendar"
  );
  assert.equal(brain.detectScreenFollowUpHint("check best buy instead", session), null);
});

// 6. Current local date & time awareness
check("formatCurrentLocalDateTime outputs <current_time> with weekday, date, and clock time", () => {
  const fixed = new Date("2026-12-08T13:57:00");
  const tag = brain.formatCurrentLocalDateTime(fixed);
  assert.match(tag, /^<current_time>Today is .+, December 8, 2026\. Current local time: .+<\/current_time>$/);
});

// 7. Backend & security static invariants
check("Piper TTS invariant: low noise_w (<=0.45) and no unconditional double-period append", () => {
  const voiceRs = fs.readFileSync(path.join(ROOT, "src-tauri/src/voice.rs"), "utf8");
  const noiseMatches = [...voiceRs.matchAll(/"--noise_w",\s*"([0-9.]+)"/g)];
  assert.ok(noiseMatches.length >= 2, "expected warm + oneshot --noise_w flags");
  for (const m of noiseMatches) {
    assert.ok(parseFloat(m[1]) <= 0.45, `noise_w too high (${m[1]}) — causes random fast speech spikes`);
  }
  assert.ok(
    voiceRs.includes("cleaned.ends_with(['.', '!', '?', ':', ';'])"),
    "strip_markdown_for_speech must guard against double periods"
  );
});

check("Ollama invariant: HTTP 500 & mid-stream tool-parser errors auto-retry without tools", () => {
  const ollamaRs = fs.readFileSync(path.join(ROOT, "src-tauri/src/ollama.rs"), "utf8");
  assert.ok(ollamaRs.includes("initial_code == 400 || initial_code == 500"));
  assert.ok(ollamaRs.includes("auto-retry without tools after stream error"));
});

check("UIA invariant: whole-word alias matching & Document-skipping browser tab BFS", () => {
  const uiaRs = fs.readFileSync(path.join(ROOT, "src-tauri/src/uia.rs"), "utf8");
  assert.ok(uiaRs.includes("contains_whole_phrase"));
  assert.ok(uiaRs.includes("ctype == UIA_DocumentControlTypeId"));
});

check("Privacy & security gate: zero personal LAN IPs, forbidden copy, or unsafe DOM sinks", () => {
  const privateLanUrl = /https?:\/\/(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})/;
  const forbiddenTerm = new RegExp(String.fromCharCode(65, 68, 72, 68), "i");
  const unsafeDom = /dangerouslySetInnerHTML|\.innerHTML\s*=|\beval\(|new Function\(/;

  function walk(dir, exts, out = []) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full, exts, out);
      else if (exts.some((e) => ent.name.endsWith(e))) out.push(full);
    }
    return out;
  }

  const tsFiles = walk(path.join(ROOT, "src"), [".ts", ".tsx"]);
  const rsFiles = walk(path.join(ROOT, "src-tauri/src"), [".rs"]);
  for (const f of [...tsFiles, ...rsFiles, path.join(ROOT, "README.md")]) {
    const txt = fs.readFileSync(f, "utf8");
    const rel = path.relative(ROOT, f);
    assert.ok(!forbiddenTerm.test(txt), `Forbidden copy term detected in ${rel}`);
    // Ignore unit test IP validation vectors in security.rs and the generic UI example placeholder 192.168.1.50:11434
    if (rel !== path.join("src-tauri", "src", "security.rs")) {
      const stripped = txt.replace(/http:\/\/192\.168\.1\.50:11434/g, "");
      assert.ok(!privateLanUrl.test(stripped), `Hardcoded private LAN IP detected in ${rel}`);
    }
  }
  for (const f of tsFiles) {
    const txt = fs.readFileSync(f, "utf8");
    assert.ok(!unsafeDom.test(txt), `Unsafe DOM/eval sink detected in ${path.relative(ROOT, f)}`);
  }
});

console.log(`\nResult: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
