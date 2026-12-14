import assert from "node:assert/strict";
import { mock } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

function snapshot(...texts) {
  return {
    privacyBlocked: false,
    screenTexts: texts.map((text, i) => ({ monitorIndex: i + 1, text })),
  };
}

export async function checkScreens(loadTsModule) {
  const { monitorHint, parseWatch, matchingDisplay, ScreenWatch } = loadTsModule(
    "src/lib/assistant/screens.ts",
    { "../secretGuard": loadTsModule("src/lib/secretGuard.ts") }
  );

  for (const [question, expected] of [
    ["What needs attention across both my displays?", "all screens"],
    ["Read every monitor", "all screens"],
    ["What’s on my screens?", "all screens"],
    ["Summarize the top screen", "top screen"],
    ["Check the SECOND    display.", "second display"],
    ["Read monitor two.", "monitor two"],
    ["Look at screen #10", "screen #10"],
    ["Check M2", "m2"],
    ["Explain how M365 works", null],
    ["What is an M2 processor?", null],
    ["What is screen resolution?", null],
  ]) {
    assert.equal(monitorHint(question), expected, question);
  }

  const start = parseWatch("Hey Rom, could you please watch both my screens for the phrase “Build complete”?");
  assert.equal(parseWatch("Let me know when build complete appears on my screen.").phrase, "build complete");
  const stop = parseWatch("Rom, stop watching.");
  assert.deepEqual(start, { kind: "start", phrase: "Build complete" });
  assert.deepEqual(stop, { kind: "stop" });
  assert.equal(parseWatch("Can you explain why the build failed?"), null);
  for (const phrase of ["", "ab", "verification code", "pwd=" + "x".repeat(8), "a".repeat(101)]) {
    assert.equal(parseWatch("watch my screens" + (phrase ? " for " + phrase : ""))?.kind, "invalid");
  }

  const found = snapshot("Queue", "Build\n   COMPLETE!");
  const blocked = { ...found, privacyBlocked: true };
  assert.equal(matchingDisplay(found, start.phrase), 2);
  assert.equal(matchingDisplay(blocked, start.phrase), undefined);
  assert.equal(matchingDisplay({ ...snapshot(), windowOcrText: "Build complete" }, start.phrase), undefined);
  assert.equal(matchingDisplay(snapshot("Build", "complete"), start.phrase), undefined);
  assert.equal(matchingDisplay(snapshot("Rebuild completed"), start.phrase), undefined);
  assert.equal(matchingDisplay(snapshot("v1x2", "v1.2"), "v1.2"), 2);

  // Run the real watch with a virtual clock. Flush the async OCR continuation before advancing again.
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const advance = async (ms) => {
    mock.timers.tick(ms);
    await settle();
  };
  try {
    const results = [];
    let active;
    let captures = 0;
    let read = () => blocked;
    const watch = new ScreenWatch(
      () => { captures++; return read(); },
      (message) => results.push(message),
      (phrase) => { active = phrase; }
    );
    watch.handle(start);
    assert.equal(active, start.phrase);
    await advance(1_000);
    assert.equal(captures, 1);
    assert.deepEqual(results, []);
    read = () => found;
    await advance(14_999);
    assert.equal(captures, 1);
    await advance(1);
    assert.equal(captures, 2);
    assert.match(results[0], /Build complete.*monitor 2/i);
    assert.equal(active, null);
    await advance(600_000);
    assert.equal(captures, 2, "a completed watch must stop capturing");
    assert.equal(results.length, 1, "a completed watch must not expire later");

    let resolveRead;
    read = () => new Promise((resolve) => { resolveRead = resolve; });
    watch.handle(start);
    await advance(1_000);
    await advance(45_000);
    assert.equal(captures, 3, "a slow capture must never overlap the next poll");
    watch.handle(stop);
    resolveRead(found);
    await advance(600_000);
    assert.equal(active, null);
    assert.equal(captures, 3);
    assert.equal(results.length, 1, "a stopped watch ignored its in-flight match");

    watch.handle(start);
    await advance(1_000);
    const oldRead = resolveRead;
    watch.handle(parseWatch("monitor my displays for review ready"));
    oldRead(found);
    await advance(1_000);
    assert.equal(active, "review ready", "replacing the watch invalidates its pending capture");
    assert.equal(results.length, 1);
    await advance(598_999);
    assert.equal(results.length, 1);
    await advance(1);
    assert.equal(active, null);
    assert.match(results[1], /ended|expired/i);
    resolveRead(snapshot("review ready"));
    await advance(15_000);
    assert.equal(results.length, 2, "expired watches must ignore late matches");

    read = () => Promise.reject(new Error("OCR unavailable"));
    watch.handle(start);
    await advance(1_000);
    await advance(15_000);
    assert.equal(active, start.phrase);
    await advance(15_000);
    assert.equal(active, null);
    assert.match(results[2], /couldn't read/i);
  } finally {
    mock.timers.reset();
  }
}
