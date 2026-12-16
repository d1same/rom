import assert from "node:assert/strict";
import { mock } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

function snapshot(...texts) {
  return {
    privacyBlocked: false,
    screenTexts: texts.map((text, i) => ({ monitorIndex: i + 1, text })),
  };
}

async function checkPointerGuidance(loadTsModule, screens, guard) {
  const mark = { id: 1, role: "Button", name: "Reply", absX: -1910, absY: -470, width: 21, height: 24 };
  const frame = {
    inspectedRect: [-1920, -480, 1920, 1080], inspectedLabel: "Mail — Inbox",
    windowUnderCursor: { x: -1920, y: -480, width: 1920, height: 1080 },
    monitors: [
      { x: -1920, y: -480, width: 1920, height: 1080 },
      { x: 0, y: 0, width: 1920, height: 1080 },
    ],
    cursorX: -1920, cursorY: -479, cursorOnRom: false, privacyBlocked: false,
    screenImageBase64: null, uiElements: [mark],
  };
  let current = frame;
  let decision;
  let onConfirm = () => true;
  let cancelled = false;
  const calls = [], model = [], rings = [], confirmations = [], inputs = [];
  const api = {
    inspectDesktopAwareness: async (target) => {
      calls.push(target);
      return structuredClone(current);
    },
    showScreenOverlay: async (overlay) => rings.push(overlay.items[0]),
    askOllamaStream: async (request) => { model.push(request); if (decision instanceof Error) throw decision; return decision; },
    previewDesktopAction: async () => ({ appName: "Mail", token: "mail-1" }),
    executeDesktopAction: async (req) => { inputs.push(req); return { ok: true, message: "Worked" }; },
  };
  const deps = { "../tauriApi": api, "../secretGuard": guard };
  const gate = loadTsModule("src/lib/assistant/confirmation.ts", deps);
  const brain = loadTsModule("src/lib/jarvisBrain.ts", {
    "./tauriApi": api, "./secretGuard": guard, "./assistant/screens": screens,
    "./assistant/controlMatch": loadTsModule("src/lib/assistant/controlMatch.ts"),
    "./assistant/confirmation": gate,
    "./assistant/desktopTiming": loadTsModule("src/lib/assistant/desktopTiming.ts", deps),
    "./skillPlaybooks": { resolveActiveSkills: async () => "" },
  });
  const { ControlGuide, isPointerQuestion } = loadTsModule("src/lib/assistant/guidance.ts", {
    ...deps, "../jarvisBrain": brain, "./confirmation": gate,
  });
  const guide = new ControlGuide();
  const controls = {
    isCancelled: () => cancelled, askBeforeAction: false, canRecall: () => false, canLearn: () => false,
    confirm: async (summary) => { confirmations.push(summary); return onConfirm(); },
  };
  const point = (allowActions = true) => guide.identifyPointer(controls, allowActions);
  const act = (text) => guide.pointOrAct(brain.detectDesktopCommand(text), controls, true);

  for (const question of [
    "What am I pointing at?", "Which button am I hovering over?", "What’s under my cursor?",
    "Could you tell me what I'm pointing to?", "Hey Kibo, what is my mouse over?",
  ]) {
    assert.equal(isPointerQuestion(question), true, question);
    const query = brain.analyzeUserQuery(question);
    assert.equal(query.pointerFocused, true, question);
    assert.equal(query.targetHint, null, question);
  }
  for (const text of ["What is a cursor?", "What am I pointing at and why?", "Click what I'm pointing at"]) {
    assert.equal(isPointerQuestion(text), false, text);
  }
  const previous = { kind: "screen_inspect", targetApp: "all screens", updatedAt: Date.now() };
  assert.equal(brain.detectScreenFollowUpHint("What about this under my cursor?", previous), null);
  assert.equal(brain.analyzeUserQuery("Read the text under my mouse in Teams").targetHint, null);
  assert.equal(brain.detectDesktopCommand("Where is the Reply button?").targetDesc, "Reply button");
  assert.equal(brain.detectDesktopCommand("Where is New York?"), null);
  const command = "[RUN_TASK: open Notes and type hello]";
  assert.equal(brain.extractRunTaskDirective("  " + command + "\n"), "open Notes and type hello");
  for (const text of [
    "Example: " + command, '"' + command + '"', command + " please", command + "\n" + command,
    "[RUN_TASK: click [Delete]]", "[RUN_TASK: scroll\nclick]", "[RUN_TASK: ]",
  ]) assert.equal(brain.extractRunTaskDirective(text), null, text);

  assert.match(await point(), /Reply.*button.*click it/);
  assert.deepEqual(calls, ["__controls__"]);
  assert.equal(model.length, 0);
  assert.equal(inputs.length, 0);
  assert.equal(rings[0].x, 10 / 3840);
  assert.equal(rings[0].y, 10 / 1560);
  current = { ...frame, uiElements: [{ ...mark, absX: -1780 }] };
  assert.equal(await act("Click it"), "Done.");
  assert.equal(inputs[0].x, -1780, "a follow-up should locate the control again");
  assert.match(confirmations[0], /Reply.*Mail/);
  assert.match(await act("Click it"), /by name/);
  current = frame;
  assert.doesNotMatch(await point(false), /click it/);
  assert.match(await act("Click it"), /by name/);
  current = { ...frame, uiElements: [mark, { ...mark, id: 2, absX: -1600 }] };
  assert.doesNotMatch(await point(), /click it/);
  current = { ...frame, uiElements: [mark, { ...mark, name: "Forward", id: 2 }] };
  assert.equal(await point(), null, "overlapping controls cannot be identified unambiguously");
  current = { ...frame, cursorX: -1899 };
  assert.equal(await point(), null, "the exclusive right edge is outside the control");
  const count = rings.length;
  current = { ...frame, privacyBlocked: true };
  assert.match(await point(), /privacy/);
  current = { ...frame, cursorOnRom: true };
  assert.match(await point(), /pointer is on Rom/);
  current = { ...frame, uiElements: [{ ...mark, name: "pwd=" + "x".repeat(12) }] };
  assert.match(await point(), /sensitive/);
  cancelled = true;
  assert.match(await point(), /Stopped/);
  cancelled = false;
  assert.equal(rings.length, count);
  assert.equal(model.length, 0);
  current = frame;
  assert.match(await act("Click Reply and type hello"), /text field/);
  controls.askBeforeAction = true;
  onConfirm = () => { current = { ...frame, uiElements: [{ ...mark, absY: -330 }] }; return true; };
  await assert.rejects(act("Click Reply"), /moved or changed/);
  current = { ...frame, screenImageBase64: "editor", uiElements: [{ ...mark, role: "Edit" }] };
  decision = JSON.stringify({ action: "click_and_type", elementId: 1, text: "hello" });
  const task = await brain.runDesktopAgentTask({ goal: "Draft a reply", controls, allowActions: true });
  assert.equal(task.ok, false);
  assert.match(task.answer, /moved or changed/);
  assert.equal(inputs.length, 1, "stale approvals must not produce desktop input");
  const wide = { ...frame, inspectedRect: [-1920, -480, 3840, 1560], uiElements: [], screenImageBase64: "window" };
  decision = '{"found":true,"x":0.96,"y":0.001}';
  assert.equal(await brain.locateVisualTargetWithAI("toolbar", wide), null, "point lies in a gap between displays");
  decision = '{"found":true,"x":1,"y":1}';
  const bottom = await brain.locateVisualTargetWithAI("toolbar", wide);
  assert.equal(bottom.absX, 1919);
  assert.equal(bottom.absY, 1079);
  assert.deepEqual(brain.desktopInputPoint(screens.screenPoint(wide, 0, 1)), { x: 0.5, y: 481 / 1560 });

  // Use real command parsing, the action gate and fresh windows. Never pass an
  // ambiguous match or a stale selection to either the model or the desktop.
  const bound = { ...frame, windowToken: "mail-1", screenImageBase64: "window" };
  const search = { ...mark, name: "Search", role: "Edit" };
  current = { ...bound, uiElements: [search, { ...mark, id: 2, name: "Search", absX: -1600 }] };
  controls.askBeforeAction = false;
  const prompts = model.length;
  const before = confirmations.length;
  onConfirm = () => { current = { ...current, cursorOnRom: true, inspectedLabel: "Mail" }; return true; };
  assert.equal(await act("Hey Kibo, click the search box."), "Done.");
  assert.equal(confirmations.length, before, "a unique field in a verified window acts directly");
  assert.equal(calls.at(-1), "__controls__:mail-1");
  assert.equal(inputs.at(-1).x, search.absX);
  assert.equal(await act("click Search button"), "Done.");
  assert.equal(inputs.at(-1).x, -1600);
  assert.equal(await act("click the Search text field and type hello there"), "Done.");
  assert.equal(inputs.at(-1).kind, "click_and_type");
  assert.equal(inputs.at(-1).text, "hello there");
  assert.equal(inputs.at(-1).pressEnter, false);
  current = { ...bound, uiElements: [{ ...mark, name: "Reply… (Ctrl+R)", role: "MenuItem" }] };
  assert.equal(await act('Click "Reply" menu item'), "Done.");
  assert.equal(confirmations.length, before);
  current = { ...bound, uiElements: [{ ...mark, id: 2, absX: -1550 }, mark] };
  const inputCount = inputs.length;
  assert.match(await act("Click Reply"), /2 matching controls.*second/);
  assert.match(await act("Click third Reply"), /position/);
  assert.equal(inputs.length, inputCount);
  assert.equal(await act("Click the second Reply button"), "Done.");
  assert.equal(inputs.at(-1).x, -1550);
  assert.equal(confirmations.length, before);
  controls.askBeforeAction = true;
  onConfirm = () => { current.uiElements.push({ ...mark, id: 3, absX: -1700 }); return true; };
  await assert.rejects(act("Click second Reply"), /moved or changed/);
  assert.match(confirmations.at(-1), /Reply \(2 of 2\)/);
  current = { ...bound, windowToken: "different-window" };
  await assert.rejects(act("Click Reply"), /target window changed/);
  controls.askBeforeAction = true;
  current = bound;
  onConfirm = () => { current = { ...bound, windowToken: "other-mail" }; return true; };
  await assert.rejects(act("Click Reply"), /moved or changed/);
  current = bound;
  assert.match(await act("Highlight Reply"), /click it/);
  current = { ...bound, windowToken: "other-mail" };
  assert.match(await act("Click it"), /changed/);
  assert.equal(calls.at(-1), "__controls__:mail-1");
  current = { ...bound, uiElements: [{ ...mark, name: "[REDACTED]" }] };
  assert.match(await act("Click [REDACTED]"), /couldn’t find/);
  assert.equal(model.length, prompts);
  current = { ...bound, uiElements: [{ ...mark, name: "Send later" }], screenImageBase64: null };
  assert.match(await act("Click Send"), /full name/);
  assert.equal(inputs.length, inputCount + 1);
  current = { ...bound, uiElements: [] };
  decision = new Error("This local model has no vision encoder.");
  assert.match(await act("Click Reply"), /full name.*click here/);
  decision = 'Maybe {"found":true,"x":0.2,"y":0.5}';
  assert.match(await act("Click Reply"), /couldn’t find/);
  assert.equal(inputs.length, inputCount + 1);
  const inspected = calls.length;
  assert.match(await guide.pointOrAct(brain.detectDesktopCommand("Click Reply"), controls, false), /Desktop actions are off/);
  assert.equal(calls.length, inspected);

  // Search and select through the same action gate on a display to the left
  // of the primary. A duplicate appearing during confirmation cancels input.
  const named = loadTsModule("src/lib/assistant/namedApp.ts", {
    "../jarvisBrain": brain, "../tauriApi": api, "./screens": screens,
    "./confirmation": gate, "./desktopTiming": { settleDesktop: async () => {} },
  });
  const askNamed = (query, enabled = true) => named.namedAppAction(query, controls, enabled);
  const zoom = { ...mark, name: "#4731 | Orion Labs | Zoom meeting issue", role: "DataItem" };
  current = { ...bound, uiElements: [zoom, { ...mark, name: "#4821 Orion Labs printer", absX: -1710 }] };
  const ticket = "Hello. Can you open my Orion Labs ticket for a Zoom meeting?";
  const start = inputs.length;
  const modelCalls = model.length;
  controls.askBeforeAction = false;
  const beforeLookup = confirmations.length;
  onConfirm = () => false;
  assert.match(await askNamed(ticket, false), /actions are off/);
  assert.equal(calls.length, inspected);
  assert.equal(await askNamed(ticket), "Done.");
  assert.equal(calls.at(-2), "__controls__:app:halo");
  assert.equal(calls.at(-1), "__controls__:mail-1");
  assert.equal(inputs.at(-1).x, -1910);
  assert.equal(confirmations.length, beforeLookup);
  const second = { ...zoom, name: "#6220 Orion Labs Zoom meeting delay", absX: -1600, id: 5 };
  const preview = api.previewDesktopAction;
  api.previewDesktopAction = async () => { current.uiElements.push(second); return preview(); };
  await assert.rejects(askNamed(ticket), /moved or changed/);
  api.previewDesktopAction = preview;
  assert.match(await askNamed(ticket), /2 matching tickets/);
  onConfirm = () => true;
  assert.equal(await askNamed("Open Halo ticket #6220"), "Done.");
  assert.equal(inputs.at(-1).x, -1600);

  const chat = { ...mark, name: "Casey Lee, chat", role: "ListItem" };
  current = { ...bound, uiElements: [{ ...chat, role: "Button", name: "Casey Lee, Call" }] };
  assert.match(await askNamed("Open my Teams chat with Casey Lee."), /search box/);
  assert.equal(inputs.length, start + 2, "a call button is never a chat result");
  current = { ...bound, uiElements: [chat, { ...mark, name: "Casey Leeman", absX: -1630 }] };
  assert.equal(await askNamed("Open my Teams message to Casey Lee."), "Done.");
  assert.equal(calls.at(-2), "__controls__:app:teams");
  assert.equal(inputs.at(-1).kind, "click");
  assert.equal(inputs.at(-1).x, -1910);
  assert.match(await askNamed("Open my Teams chat with Casey"), /2 matching Teams/);
  assert.equal(inputs.length, start + 3);
  current = { ...bound, privacyBlocked: true };
  assert.match(await askNamed(ticket), /privacy/);
  assert.equal(await askNamed("Do not open my Teams chat with Casey Lee"), null);
  assert.equal(await askNamed("What is a Halo ticket?"), null);

  current = { ...bound, uiElements: [search] };
  api.desktopReadiness = async () => "start";
  api.previewDesktopAction = async () => ({ appName: "ms-teams.exe", token: "mail-1" });
  let results = { ...bound, uiElements: [chat] };
  const execute = api.executeDesktopAction;
  api.executeDesktopAction = async req => {
    const res = await execute(req);
    current = results;
    return res;
  };
  assert.equal(await askNamed("Open my Teams chat with Casey Lee."), "Done.");
  assert.equal(inputs.at(-2).kind, "click_and_type");
  assert.equal(inputs.at(-2).text, "Casey Lee");
  assert.equal(inputs.at(-2).pressEnter, false, "Teams lookups never send messages");
  assert.equal(inputs.at(-1).kind, "click");
  const step = inputs.length;
  current = { ...bound, uiElements: [search] };
  api.previewDesktopAction = async () => ({ appName: "HaloPSA.exe", token: "mail-1" });
  results = { ...bound, uiElements: [zoom] };
  assert.equal(await askNamed(ticket), "Done.");
  assert.equal(inputs.length, step + 2);
  assert.equal(inputs.at(-2).text, "Orion Labs Zoom meeting");
  assert.equal(inputs.at(-2).pressEnter, true);
  assert.equal(inputs.at(-1).kind, "click");
  assert.equal(confirmations.length, beforeLookup, "no yes/no before or after a named lookup");
  current = { ...bound, uiElements: [search] };
  api.previewDesktopAction = async () => ({ appName: "ms-teams.exe", token: "mail-1" });
  results = { ...bound, windowToken: "another", uiElements: [chat] };
  assert.match(await askNamed("Open my chat with Casey Lee in Teams."), /window changed/);
  assert.equal(inputs.length, step + 3, "changed search window must not be clicked");
  current = { ...bound, uiElements: [search] };
  api.previewDesktopAction = async () => ({ appName: "chrome.exe", token: "mail-1" });
  onConfirm = () => false;
  await assert.rejects(askNamed(ticket), /Cancelled/);
  assert.equal(inputs.length, step + 3, "an app title cannot authorize typing private search terms into a browser");
  current = { ...bound, uiElements: [{ ...zoom, name: zoom.name + " long label".repeat(10) + " Delete" }] };
  await assert.rejects(askNamed(ticket), /Cancelled/);
  assert.match(confirmations.at(-1), /Delete/);
  assert.equal(inputs.length, step + 3, "the whole label matters even beyond 100 characters");
  current = { ...bound, uiElements: [chat] };
  controls.askBeforeAction = true;
  onConfirm = () => false;
  await assert.rejects(askNamed("Open my chat with Casey Lee in Teams."), /Cancelled/);
  assert.equal(inputs.length, step + 3);
  assert.match(confirmations.at(-1), /Casey Lee/);
  assert.equal(model.length, modelCalls);
}

export async function checkScreens(loadTsModule) {
  const guard = loadTsModule("src/lib/secretGuard.ts");
  const screens = loadTsModule("src/lib/assistant/screens.ts", { "../secretGuard": guard });
  await checkPointerGuidance(loadTsModule, screens, guard);
  const { monitorHint, parseWatch, matchingDisplay, ScreenWatch } = screens;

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
