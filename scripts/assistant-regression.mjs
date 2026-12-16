import assert from "node:assert/strict";
import { mock } from "node:test";

export async function checkAssistant(loadTsModule) {
  const guard = loadTsModule("src/lib/secretGuard.ts");
  const screens = loadTsModule("src/lib/assistant/screens.ts", { "../secretGuard": guard });
  const inputs = [];
  const prompts = [];
  const memories = new Map();
  const opened = [];
  const searches = [];
  let windowTitle = "Editor";
  let appVisible = true;
  const overlays = [];
  let inspections = 0;
  const snapshot = {
    inspectedLabel: "Editor", inspectedRect: [-1920, 0, 1920, 1080],
    screenImageBase64: "fixture", monitors: [], openWindows: [],
    pointerOcrText: "", windowOcrText: "M1: build passed\nM2: [protected]",
    uiElements: [{ id: 1, role: "Edit", absX: -960, absY: 420, name: "Reply" }],
  };
  let decision = "";
  let interrupted = false;
  let toolOk = true;
  let display;
  const api = {
    getActiveContext: async () => ({ appName: "Editor", windowTitle }),
    listMonitors: async () => [],
    buildSiteSearchUrl: async (site, query) => ({ siteName: site, query, url: "https://example.invalid/search" }),
    openExternalUrl: async (url) => { searches.push(url); },
    showScreenOverlay: async (content) => { overlays.push(content); },
    previewDesktopAction: async () => ({ appName: "Notes.exe", token: "Notes-1" }),
    executeDesktopAction: async (action, token) => {
      inputs.push({ action, token });
      return { ok: toolOk, message: toolOk ? "Worked" : "Window changed" };
    },
    listInstalledApps: async () => ["Music Player", "Notes Beta", "Notes"],
    launchAppOrTool: async (target) => {
      opened.push(target);
      return { launched: true, target, message: "Opened " + target };
    },
    inspectDesktopAwareness: async (hint) => {
      inspections++;
      if (!appVisible && hint?.startsWith("__controls__:app:")) throw new Error("No matching app");
      return snapshot;
    },
    askOllamaStream: async (request) => {
      prompts.push(request);
      return decision;
    },
    listMemories: async () => [...memories.values()],
    upsertSemanticMemory: async (category, title, content) => memories.set(title, { category, title, content }),
  };
  const dependencies = { "../tauriApi": api, "../secretGuard": guard };
  const actions = loadTsModule("src/lib/assistant/confirmation.ts", dependencies);
  const preferences = loadTsModule("src/lib/assistant/preferences.ts", dependencies);
  const timing = loadTsModule("src/lib/assistant/desktopTiming.ts", dependencies);
  const brain = loadTsModule("src/lib/jarvisBrain.ts", {
    "./assistant/controlMatch": loadTsModule("src/lib/assistant/controlMatch.ts"),
    "./tauriApi": api, "./secretGuard": guard,
    "./assistant/desktopTiming": timing,
    "./assistant/confirmation": actions, "./assistant/screens": screens,
    "./skillPlaybooks": { resolveActiveSkills: async () => "" },
  });
  const guidance = loadTsModule("src/lib/assistant/guidance.ts", {
    ...dependencies, "../jarvisBrain": brain, "./confirmation": actions,
  });
  const { ControlGuide } = guidance;
  const namedApp = loadTsModule("src/lib/assistant/namedApp.ts", {
    ...dependencies, "../jarvisBrain": brain, "./confirmation": actions,
    "./desktopTiming": timing, "./screens": screens,
  });
  const { directVoiceReply, reviewVoiceTool } = loadTsModule("src/lib/assistant/voiceRoutes.ts", {
    ...dependencies, "../jarvisBrain": brain, "./confirmation": actions,
    "./namedApp": namedApp,
    "./quickReplies": loadTsModule("src/lib/assistant/quickReplies.ts", dependencies),
    "./desktopTiming": timing, "./preferences": preferences, "./screens": screens, "./guidance": guidance,
  });

  const gate = new actions.ConfirmationGate((message) => { display = message; });
  for (const text of ["Yes, but wait", "yes?", "no", "go ahead and delete it", "do it tomorrow", "not yet"]) {
    const waiting = gate.request("Type");
    gate.answer(text);
    assert.equal(await waiting, false, text);
  }
  const old = gate.request("Type");
  const oldId = display.id;
  const current = gate.request("Open");
  assert.equal(await old, false);
  assert.equal(gate.answer(true, oldId), false);
  assert.equal(gate.answer("Yes, please."), true);
  assert.equal(await current, true);
  assert.equal(gate.answer("yes"), false);
  mock.timers.enable({ apis: ["Date", "setTimeout"] });
  try {
    const timeout = gate.request("Press Enter");
    mock.timers.tick(45_001);
    assert.equal(await timeout, false);
    assert.equal(display, null);
    assert.equal(gate.answer("yes"), false);
  } finally {
    mock.timers.reset();
  }

  let approve = false;
  const summaries = [];
  const controls = {
    askBeforeAction: true, isCancelled: () => interrupted,
    confirm: async (summary) => { summaries.push(summary); return approve; },
    canLearn: () => false, canRecall: () => false,
  };
  const context = { guide: new ControlGuide(), controls, settings: { allowActions: true }, progress: () => {}, recentHistory: [] };
  const options = { allowActions: true, autoWebSearch: true };
  const review = (name, args, request = "Help me", policy = controls) =>
    reviewVoiceTool({ name, arguments: args }, request, "Editor", policy, () => options);
  for (const [name, args, match] of [
    ["inspect_screen", {}, /read.*Editor/i],
    ["act_on_screen", { goal: "Scroll down", target_app: "Notes" }, /Scroll down.*Notes/],
    ["check_outlook", { mode: "today_calendar" }, /Outlook calendar/],
    ["check_outlook", { mode: "search_emails", query: "Invoices" }, /Outlook.*Invoices/],
    ["web_lookup", { query: "Office hours" }, /web.*Office hours/],
    ["network_check", { kind: "ip" }, /ip check/i],
    ["open_app_or_url", { target: "Notes" }, /Open Notes/],
  ]) {
    assert.equal(await review(name, args), "Cancelled.");
    assert.match(summaries.at(-1), match);
  }
  assert.equal(await review("check_outlook", { mode: "search_emails", query: "Reports" }, "Use Gmail"), "Cancelled.");
  assert.match(summaries.at(-1), /Gmail.*Reports/);
  const before = summaries.length;
  const ticket = "Hello. Can you open my sample ticket for a meeting?";
  assert.match(await review("web_lookup", {}), /what should I search/i);
  assert.match(await review("search_website", { site: "Google", query: "Meeting" }, ticket), /private details/i);
  assert.match(await review("web_lookup", { query: "[REDACTED]" }), /private details/i);
  for (const text of ["Search for launch notes in Teams", "Search my Outlook for updates", "Search for timelines on sample.invalid"]) {
    assert.match(await review("web_lookup", { query: "Updates" }, text), /private details/i);
  }
  assert.equal(await review("check_outlook", { mode: "create_draft" }), null);
  assert.equal(await review("calculate", { expression: "1+1" }), null);
  assert.match(await review("remember_fact", { fact: "Preference" }), /memory is off/i);
  options.autoWebSearch = false;
  assert.match(await review("web_lookup", { query: "Recipe" }), /search is off/i);
  options.allowActions = false;
  assert.match(await review("act_on_screen", { goal: "Scroll" }), /actions are off/i);
  assert.equal(summaries.length, before);
  options.allowActions = true;
  assert.match(await review("act_on_screen", { goal: "Scroll" }, "Help", {
    ...controls, confirm: async () => { options.allowActions = false; return true; },
  }), /actions are off/i, "turning actions off during approval should prevent execution");
  const ask = () => directVoiceReply("Do I have Notes installed?", context);
  assert.equal((await ask()).text, "Cancelled.");
  assert.equal(opened.length, 0);
  approve = true;
  assert.equal((await ask()).session.targetApp, "Notes");
  assert.deepEqual(opened, ["Notes"]);
  assert.match(summaries.at(-1), /Open it/);

  assert.equal(brain.detectMultiStepTask("How do I reply to this message?"), false);
  assert.equal(brain.detectMultiStepTask("Could you open Notes and type hello?"), true);
  assert.equal(brain.detectMultiStepTask("Can you click Reply and type hi?"), false);
  assert.equal(brain.detectDesktopCommand("Can you scroll up?").req.scrollDelta, 480);
  const click = brain.detectDesktopCommand("Can you click Reply and type hello?");
  assert.equal(click.targetDesc, "Reply");
  assert.equal(click.thenType, "hello");
  assert.equal(actions.requiresApproval({ kind: "type_text" }, false), true);
  assert.equal(actions.requiresApproval({ kind: "scroll" }, false), false);
  assert.equal(actions.requiresApproval({ kind: "press_key", keyCombo: "enter" }, false), true);
  assert.equal(actions.requiresApproval({ kind: "click", label: "Send message" }, false), true);

  const run = () => brain.runDesktopAgentTask({ goal: "Reply to this message", controls, allowActions: true });
  decision = JSON.stringify({ action: "click_and_type", elementId: 1, text: "Hello", send: true, pressEnter: true, answer: "Sent." });
  approve = false;
  assert.equal((await run()).ok, false);
  assert.equal(inputs.length, 0);
  assert.match(summaries.at(-1), /Hello.*Notes/);
  approve = true;
  const reply = await run();
  assert.equal(reply.stepsTaken, 1);
  assert.match(reply.answer, /review/);
  assert.equal(inputs[0].action.pressEnter, false);
  assert.equal(inputs[0].action.x, -960);
  assert.equal(inputs[0].token, "Notes-1");
  decision = '{"action":"click","elementId":512}';
  assert.equal((await run()).ok, false);
  decision = '{"action":"click","x":"0.2","y":0.2}';
  assert.equal((await run()).ok, false);
  snapshot.privacyBlocked = true;
  assert.equal((await run()).ok, false);
  assert.equal(inputs.length, 1);
  assert.equal(brain.selectAwarenessImages(snapshot, true).length, 0);
  assert.doesNotMatch(brain.formatDesktopAwarenessContext(snapshot, true), /build passed|Editor/);
  const count = prompts.length;
  assert.match((await directVoiceReply("Check all my screens", context)).text, /privacy/i);
  assert.equal(prompts.length, count);
  snapshot.privacyBlocked = false;
  decision = "Build passed on the first monitor.";
  const overview = await directVoiceReply("What's on both screens?", context);
  assert.equal(overview.session.targetApp, "all screens");
  assert.equal(prompts.at(-1).imagesBase64, undefined);
  assert.match(prompts.at(-1).userPrompt, /M1: build passed/);
  assert.equal(overview.transient, true);
  await directVoiceReply("What changed?", { ...context, session: overview.session });
  assert.match(prompts.at(-1).userPrompt, /Last result: Build passed/);
  assert.equal(prompts.at(-1).imagesBase64, undefined);
  toolOk = false;
  await assert.rejects(directVoiceReply("Type hello", context), /Window changed/);
  const stoppedControls = { ...controls, confirm: async () => { interrupted = true; return true; } };
  await assert.rejects(actions.performAction({ kind: "type_text", text: "oops" }, stoppedControls), /Stopped/);
  assert.equal(inputs.length, 2);

  for (const text of ["yes", "yes, but wait", "I want to stop at 6", "please do it", "do not click", "how do I stop?"]) {
    assert.equal(actions.parseInterruption(text), null);
  }
  assert.equal(actions.parseInterruption("Hey Rom, stop.").kind, "stop");
  assert.equal(actions.parseInterruption("Actually, yes please").kind, "stop");
  assert.equal(actions.parseInterruption("Actually, open Calendar instead.").text, "open Calendar.");
  assert.equal(actions.parseInterruption("Instead, type the updated title").text, "type the updated title");

  // Simulate an app changing twice, a static page, a missing sample and a mid-wait stop.
  async function measure(samples, stopAt = Infinity) {
    let at = 0;
    let calls = 0;
    const state = await timing.settleDesktop("old", "website", () => at >= stopAt, {
      now: () => at,
      sleep: async (ms) => { at += ms; },
      read: async () => samples[Math.min(calls++, samples.length - 1)],
    });
    return { state, at, calls };
  }
  assert.deepEqual(await measure(["ready"]), { state: "changed", at: 400, calls: 4 });
  assert.equal((await measure(["loading", "loading", "ready"])).at, 600);
  assert.equal((await measure(["loading", null, "ready"])).at, 600);
  assert.equal((await measure(["old"])).state, "timeout");
  assert.equal((await measure([null])).state, "timeout");
  assert.deepEqual(await measure(["old"], 200), { state: "cancelled", at: 200, calls: 1 });

  interrupted = false;
  toolOk = true;
  const previousPrompts = prompts.length;
  const mark = snapshot.uiElements[0];
  snapshot.monitors = [{ x: -1920, y: 0, width: 1920, height: 1080 }];
  const highlight = () => directVoiceReply("Can you show me where the Reply is?", context);
  const clickIt = () => directVoiceReply("Click it.", context);
  assert.match((await highlight()).text, /highlighted Reply/);
  assert.equal(overlays.at(-1).items[0].x, 0.5);
  mark.absX = -720;
  controls.askBeforeAction = false;
  approve = false;
  await assert.rejects(clickIt(), /Cancelled/);
  assert.equal(inputs.length, 2);
  await highlight();
  approve = true;
  await clickIt();
  assert.equal(inputs.at(-1).action.x, -720);
  assert.equal(inputs.at(-1).action.kind, "click");
  assert.match((await clickIt()).text, /by name/);
  await highlight();
  snapshot.inspectedLabel = "Other tab";
  assert.match((await clickIt()).text, /changed/);
  snapshot.inspectedLabel = "Editor";
  await highlight();
  snapshot.uiElements.push({ ...mark, id: 2, absX: -1400 });
  assert.match((await clickIt()).text, /changed/);
  assert.match((await highlight()).text, /2 matching controls/i);
  assert.equal(prompts.length, previousPrompts);
  assert.equal(inputs.length, 3);
  snapshot.uiElements.pop();
  await highlight();
  const moved = { ...controls, confirm: async () => { mark.absX += 100; return true; } };
  await assert.rejects(directVoiceReply("Click it.", { ...context, controls: moved }), /moved or changed/);
  assert.equal(inputs.length, 3);
  await highlight();
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    mock.timers.tick(45_100);
    assert.match((await clickIt()).text, /by name/);
  } finally {
    mock.timers.reset();
  }
  snapshot.privacyBlocked = true;
  assert.match((await highlight()).text, /privacy/);
  assert.equal(inputs.length, 3);

  // Addressing Kibo must lead to the same preview, target and confirmation as
  // the bare command. Other requests should never trigger an embedded command.
  snapshot.privacyBlocked = false;
  controls.askBeforeAction = true;
  for (const text of [
    "Hey Kibo, don't click Reply", "Rom, how do I click Reply?",
    "Hey Rom, can you explain how to open Gmail?",
    "Please draft a message saying can you click Reply",
    "Hey Kibo, don't open Gmail and click Compose",
    "Could you write a reply asking them to open Gmail?",
  ]) {
    assert.equal(brain.detectDesktopCommand(text), null, text);
    assert.equal(brain.detectMultiStepTask(text), false, text);
    assert.equal(brain.parseDirectSwitchIntent(text), null, text);
    assert.equal(brain.parseDirectWebAppIntent(text), null, text);
    assert.equal(brain.analyzeUserQuery(text).wantsOpenApp, null, text);
  }
  const compound = "Hey Kibo, could you please open Gmail and click Compose?";
  assert.equal(brain.parseDirectWebAppIntent(compound), null);
  assert.equal(brain.detectMultiStepTask(compound), true);
  assert.equal(brain.parseDirectWebAppIntent("Hey Kibo, please open Gmail.")?.tabHint, "gmail");
  assert.equal(brain.parseDirectSwitchIntent("Hey, Rom, can you switch to Outlook?"), "Outlook");
  assert.equal(brain.detectDesktopCommand("Kibo, click Reply and type “Yes, please!”")?.thenType, "Yes, please!");
  assert.equal((await directVoiceReply("Hey Kibo, can you open Notes?", context)).text, "Done.");
  assert.equal(opened.at(-1), "Notes");
  const off = { ...context, settings: { allowActions: false } };
  const beforeLookup = inspections;
  for (const text of ["Hey Rom, scroll down.", "Hey Kibo, click on Reply.", "Please type hello"]) {
    assert.match((await directVoiceReply(text, off)).text, /desktop actions are off.*brain & safety/i);
  }
  assert.equal(inspections, beforeLookup, "disabled clicks must not read or locate a target");
  assert.match((await directVoiceReply("Hey Kibo, point to Reply.", off)).text, /highlighted Reply/);
  assert.equal(inputs.length, 3);
  approve = false;
  await assert.rejects(directVoiceReply("Hey Kibo, click on Reply.", context), /Cancelled/);
  assert.match(summaries.at(-1), /click Reply in Notes/i);
  assert.equal(inputs.length, 3);
  approve = true;
  await directVoiceReply("Hey Rom, please scroll down.", context);
  assert.equal(inputs.at(-1).action.scrollDelta, -480);
  await directVoiceReply("Hey Kibo, click at 50%, 25%.", context);
  assert.deepEqual(inputs.at(-1).action, { kind: "click", x: 0.5, y: 0.25 });
  const speechPayload = "Open Gmail and check notifications,  please";
  await directVoiceReply("Hey Kibo, please type " + speechPayload, context);
  assert.equal(inputs.at(-1).action.text, speechPayload);
  assert.equal(inputs.at(-1).action.kind, "type_text");
  assert.equal(inputs.length, 6);
  assert.equal(actions.isApproval("Hey Kibo, yes, but wait"), false);

  approve = false;
  const missing = await directVoiceReply("Search Google for something.", context);
  assert.match(missing.text, /what should I search for on Google/i);
  const search = () => directVoiceReply("Search for calendar templates", { ...context, session: missing.session });
  assert.equal((await search()).text, "Cancelled.");
  assert.match(summaries.at(-1), /Google for calendar templates/i);
  assert.match((await directVoiceReply("Search the web for my private tickets.", context)).text, /what should I search/i);
  const launches = opened.length;
  appVisible = false;
  assert.equal(await directVoiceReply(ticket, context), null, "an unknown ticket context should reach the model");
  assert.match((await directVoiceReply("Open my Teams chat with Riley", context)).text, /Teams.*window/i);
  appVisible = true;
  windowTitle = "HaloPSA";
  snapshot.windowToken = "Notes-1";
  snapshot.uiElements = [];
  assert.equal((await directVoiceReply(ticket, context)).text, "Cancelled.");
  assert.match(summaries.at(-1), /open my sample ticket for a meeting on Halo$/i);
  assert.equal(opened.length, launches);
  assert.equal(inputs.length, 6, "a hidden window or unavailable UIA rows must not generate input");
  assert.equal(searches.length, 0);
  approve = true;
  assert.equal((await search()).text, "Done.");
  assert.equal(searches.length, 1);
  for (const prompt of [
    "Hello. Can you search for calendar templates on Google for me?",
    "On my browser, search for calendar templates.",
    "Search for calendar templates.",
  ]) {
    const response = await directVoiceReply(prompt, { ...context, session: overview.session });
    assert.equal(response.text, "Done.");
    assert.equal(response.session.query, "calendar templates");
  }
  assert.equal(searches.length, 4);

  // Upgrade from a saved opt-in. Exercise the same router that handles a
  // follow-up after a missing search query. No model or public lookup is needed.
  let saved = { askBeforeAction: true, allowActions: true, memoryEnabled: false, voiceSpeed: 1.1 };
  let writes = 0;
  api.getSettings = async () => ({ ...saved });
  api.updateSettings = async next => { writes++; saved = next; return next; };
  const directControls = { ...controls, get askBeforeAction() { return saved.askBeforeAction; } };
  const talk = (text, session) => directVoiceReply(text, { ...context, controls: directControls, session });
  const prior = summaries.length;
  const modelCount = prompts.length;
  const launchesBefore = opened.length;
  approve = false;
  assert.match((await talk("Hey Kibo, stop asking before actions.", missing.session)).text, /directly/);
  assert.deepEqual(saved, { askBeforeAction: false, allowActions: true, memoryEnabled: false, voiceSpeed: 1.1 });
  assert.equal(searches.length, 4);
  assert.equal((await talk("Do I have Notes installed?")).text, "Yes, Notes is installed.");
  assert.equal(opened.length, launchesBefore, "checking installation isn't a launch request");
  assert.equal((await talk("Please open Notes.")).text, "Done.");
  assert.equal(opened.length, launchesBefore + 1);
  assert.equal((await talk("Search for calendar templates", missing.session)).text, "Done.");
  assert.equal(searches.length, 5);
  const beforeInputs = inputs.length;
  const literal = "Ask before actions";
  assert.equal((await talk("Type " + literal)).text, "Done.");
  assert.equal(inputs.at(-1).action.text, literal);
  assert.equal(inputs.at(-1).action.pressEnter, undefined);
  assert.equal((await talk("Scroll down")).text, "Done.");
  assert.equal((await talk("Open a new tab")).text, "Done.");
  assert.equal(inputs.at(-1).action.keyCombo, "ctrl+t");
  assert.equal(inputs.length, beforeInputs + 3);
  assert.equal(prompts.length, modelCount);
  options.allowActions = saved.allowActions;
  assert.equal(await review("open_app_or_url", { target: "Notes" }, "Open Notes", directControls), null);
  assert.equal(await review("search_website", { site: "Google", query: "spring" }, "Search for spring", directControls), null);
  assert.equal(await review("act_on_screen", { goal: "Open Notes" }, "Open Notes", directControls), null);
  assert.equal(summaries.length, prior, "direct requests must not ask for yes or no");
  assert.equal(await review("open_app_or_url", { target: "Other" }, "Open Notes", directControls), "Cancelled.");
  assert.equal(await review("act_on_screen", { goal: "Open Notes", target_app: "Other" }, "Open Notes", directControls), "Cancelled.");
  assert.equal(await review("act_on_screen", { goal: "Delete the file" }, "Open Notes", directControls), "Cancelled.");
  await assert.rejects(talk("Press Enter"), /Cancelled/);
  await assert.rejects(actions.performAction({ kind: "type_text", text: "hello\nsubmit" }, directControls,
    undefined, undefined, "direct"), /Cancelled/);
  assert.equal(inputs.length, beforeInputs + 3);
  for (const phrase of ["Should I stop asking before actions?", "Don't turn off action confirmations", "Type ask before actions", "Stop asking before actions and send this"]) {
    assert.equal(await preferences.actionPreference(phrase, () => false), null);
  }
  assert.equal(writes, 1);
  await talk("Ask before actions.");
  assert.equal(saved.askBeforeAction, true);
  await assert.rejects(talk("Scroll down"), /Cancelled/);
  assert.equal(inputs.length, beforeInputs + 3);
  saved.allowActions = false;
  assert.match((await talk("Turn off action confirmations.")).text, /still off/);
  assert.equal(saved.allowActions, false);
  assert.equal(writes, 3);

  const settings = { memoryEnabled: true, memoryAutoLearn: false };
  const short = preferences.parseStylePreference("I prefer short answers.");
  assert.ok(short);
  assert.equal(preferences.parseStylePreference("Does he prefer short answers?"), null);
  await preferences.learnReplyStyle(short, settings);
  assert.equal(memories.size, 0);
  await preferences.learnReplyStyle(preferences.parseStylePreference("Remember that I prefer short answers."), settings);
  assert.match(await preferences.replyStylePrompt(true), /brief/);
  settings.memoryAutoLearn = true;
  await preferences.learnReplyStyle(preferences.parseStylePreference("Actually, I prefer detailed answers instead."), settings);
  assert.equal(memories.size, 1);
  assert.match(await preferences.replyStylePrompt(true), /reasoning/);
  assert.equal(await preferences.replyStylePrompt(false), "");
  settings.memoryEnabled = false;
  await preferences.learnReplyStyle(short, settings);
  assert.match(await preferences.replyStylePrompt(true), /reasoning/);
}
