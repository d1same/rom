import assert from "node:assert/strict";

export async function checkPlanner(loadTsModule) {
  const guard = loadTsModule("src/lib/secretGuard.ts");
  const screens = loadTsModule("src/lib/assistant/screens.ts", { "../secretGuard": guard });
  const field = { id: 32, role: "Edit", name: "Reply", absX: 200, absY: 150, width: 140, height: 40 };
  const frame = {
    inspectedRect: [0, 0, 640, 480], inspectedLabel: "Notes", windowToken: "window-1",
    monitors: [], screenImageBase64: "fixture", uiElements: [field],
  };
  const inputs = [];
  const requests = [];
  const confirmations = [];
  const pages = [];
  let responses = [];
  let snapshot = frame;
  let approve = true;
  const afterInput = [];
  const api = {
    inspectDesktopAwareness: async () => snapshot,
    desktopReadiness: async () => null,
    launchAppOrTool: async target => ({ launched: true, target, message: "Opened " + target }),
    openExternalUrl: async url => { pages.push(url); },
    askOllamaStream: async request => {
      requests.push(request);
      const reply = responses.shift();
      if (reply instanceof Error) throw reply;
      return typeof reply === "string" ? reply : JSON.stringify(reply);
    },
    previewDesktopAction: async () => ({ appName: "Notes.exe", token: "window-1" }),
    executeDesktopAction: async request => {
      inputs.push(request);
      if (afterInput.length) snapshot = afterInput.shift();
      return { ok: true, message: "Accepted." };
    },
  };
  const confirmation = loadTsModule("src/lib/assistant/confirmation.ts", {
    "../tauriApi": api, "../secretGuard": guard,
  });
  const { runDesktopAgentTask } = loadTsModule("src/lib/jarvisBrain.ts", {
    "./tauriApi": api, "./secretGuard": guard, "./assistant/confirmation": confirmation,
    "./assistant/screens": screens, "./assistant/controlMatch": loadTsModule("src/lib/assistant/controlMatch.ts"),
    "./assistant/desktopTiming": { settleDesktop: async () => {} },
    "./skillPlaybooks": { resolveActiveSkills: async () => "" },
  });
  const controls = {
    askBeforeAction: true, isCancelled: () => false, canLearn: () => false, canRecall: () => false,
    confirm: async summary => { confirmations.push(summary); return approve; },
  };
  async function plan(goal, ...steps) {
    responses = steps;
    requests.length = confirmations.length = inputs.length = pages.length = 0;
    return runDesktopAgentTask({ goal, allowActions: true, controls });
  }
  const done = { action: "done", answer: "I typed it." };
  const type = { action: "click_and_type", elementId: 32, text: "Hello" };
  for (const goal of ["Please don’t click Reply", "Kibo, do not open Notes", "How do I type a reply?", "What does the button do?"]) {
    assert.equal((await plan(goal, type)).ok, false);
    assert.equal(inputs.length + confirmations.length, 0);
  }
  assert.equal((await plan("Draft a reply", { action: "press_key", keyCombo: "enter" })).ok, false);
  assert.equal(inputs.length, 0);
  const draft = await plan("Reply to this message", { ...type, text: "-15%?", clearFirst: true, send: true, pressEnter: true });
  assert.equal(draft.ok, true);
  assert.equal(inputs[0].text, "-15%?");
  assert.equal(inputs[0].pressEnter, false);
  assert.equal(inputs[0].clearFirst, false);
  assert.equal((await plan("Type hello", done)).ok, false);
  assert.equal((await plan("Open Notes and type hello", done)).ok, false);
  const read = await plan("Read this ticket", { action: "done", answer: "The build passed." });
  assert.equal(read.ok, true);
  assert.equal(read.answer, "The build passed.");
  assert.equal(read.stepsTaken, 0);

  const partial = await plan("Open Notes and type hello", '{"action":"type_text","text":"Hel');
  assert.equal(partial.ok, false);
  assert.equal(partial.stepsTaken, 1);
  assert.equal(requests.length, 1, "never ask for a success summary after malformed JSON");
  for (const response of [
    "Example only: " + JSON.stringify(type), [type], { ...type, text: "a".repeat(501) },
    { action: "press_key" }, { action: "navigate_url", url: "invalid" },
    { action: "click", x: 320, y: 200 }, new Error("AI disconnected before finishing"),
  ]) {
    const failed = await plan("Type hello", response);
    assert.equal(failed.ok, false);
    assert.equal(requests.length, 1);
    assert.equal(inputs.length, 0);
  }
  const exhausted = await plan("Review each page", ...Array.from({ length: 5 }, (_, i) => ({
    action: "navigate_url", url: "https://example.com/page/" + i, doneAfter: false,
  })));
  assert.equal(exhausted.ok, false);
  assert.match(exhausted.answer, /step limit/);
  assert.equal(exhausted.stepsTaken, 5);
  assert.equal(pages.length, 5);
  assert.equal(requests.length, 5);

  const textOnly = new Error("This local model has no vision encoder. Try screen text or a vision model.");
  snapshot = { ...frame, windowToken: "different-window" };
  for (const action of [type, { action: "type_text", text: "Hello" }, { action: "press_key", keyCombo: "enter" }]) {
    const stale = await plan("Type hello", action);
    assert.equal(stale.ok, false);
    assert.match(stale.answer, /target window changed/i);
    assert.equal(inputs.length + confirmations.length, 0);
  }
  snapshot = frame;
  for (const response of [
    { action: "click", x: 0.25, y: 0.25 }, { ...type, elementId: 99 },
    { action: "type_text", text: "Guess" }, { action: "press_key", keyCombo: "enter" },
    { action: "navigate_url", url: "https://example.com/" },
  ]) {
    assert.equal((await plan("Type hello", textOnly, response)).ok, false);
    assert.equal(inputs.length + pages.length + confirmations.length, 0);
  }
  snapshot = { ...frame, uiElements: [field, { ...field, id: 33, absX: 440 }] };
  assert.equal((await plan("Type hello", textOnly, type)).ok, false);
  assert.equal(inputs.length, 0);
  snapshot = { ...frame, uiElements: [] };
  assert.equal((await plan("Type hello", textOnly, type)).ok, false);
  assert.equal(requests.length, 1);
  snapshot = frame;
  approve = false;
  assert.equal((await plan("Type hello", textOnly, type)).ok, false);
  assert.equal(inputs.length, 0);
  approve = true;
  const result = await plan("Type hello", textOnly, type);
  assert.equal(result.ok, true);
  assert.equal(result.stepsTaken, 1);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].imagesBase64, undefined);
  assert.match(requests[1].userPrompt, /\[32\] Edit "Reply"/);
  assert.match(confirmations[0], /Reply.*Hello.*Notes/);
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].text, "Hello");
  assert.equal(inputs[0].x, 200);
  assert.equal(inputs[0].y, 150);
  assert.equal(inputs[0].pressEnter, false);

  const ticketGoal = "Search Halo for the Orion ticket about a video meeting and open it";
  const search = { ...frame, inspectedLabel: "Cordon.exe — Tickets", screenImageBase64: "list",
    uiElements: [{ ...field, name: "Search tickets" }] };
  const matches = { ...search, screenImageBase64: "matches",
    uiElements: [{ ...field, role: "Link", id: 14, name: "Orion video meeting" }] };
  const searchStep = { ...type, text: "Orion video meeting", pressEnter: true, continueAfter: false };
  const opened = { action: "done", answer: "Opened the video meeting ticket." };
  const select = { action: "click", elementId: 14 };
  snapshot = search;
  afterInput.push(matches, { ...matches, screenImageBase64: "ticket details" });
  const ticket = await plan(ticketGoal, searchStep, select, opened);
  assert.equal(ticket.ok, true);
  assert.equal(ticket.answer, "Done.");
  assert.equal(requests.length, 3);
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0].pressEnter, true);
  assert.equal(inputs[1].kind, "click");
  assert.match(confirmations[1], /Orion video meeting/);
  assert.equal(pages.length, 0);

  snapshot = search;
  afterInput.push(matches);
  const premature = await plan(ticketGoal, searchStep, opened);
  assert.equal(premature.ok, false);
  assert.equal(premature.stepsTaken, 1);
  assert.match(premature.answer, /couldn’t verify/);
  assert.equal((await plan(ticketGoal, select, opened)).ok, false, "unchanged view is not evidence of an open ticket");
  assert.equal((await plan(ticketGoal, { action: "navigate_url", url: "https://example.com" })).ok, false);
  assert.equal(pages.length, 0);
  snapshot = { ...frame, inspectedLabel: "Browser [requested 'halo' — tab missing]" };
  const wrongWindow = await plan(ticketGoal, searchStep);
  assert.equal(wrongWindow.ok, false);
  assert.equal(requests.length + confirmations.length + inputs.length, 0);

  controls.askBeforeAction = false;
  approve = false;
  snapshot = frame;
  const click = { action: "click", elementId: field.id };
  const complete = { action: "done", answer: "Done." };
  const requested = await plan("Open Notes and click Reply", click, complete);
  assert.equal(requested.ok, true);
  assert.equal(inputs.length, 1);
  assert.equal(confirmations.length, 0);
  const different = await plan("Open Notes and click Search", click, complete);
  assert.equal(different.ok, false, "a different model-selected control still needs review");
  assert.equal(confirmations.length, 1);
  assert.equal(inputs.length, 0);
  assert.equal((await plan("Draft a reply", type)).ok, false);
  assert.equal(confirmations.length, 1);
  assert.equal(inputs.length, 0);
}
