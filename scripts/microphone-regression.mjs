import assert from "node:assert/strict";
import * as events from "@tauri-apps/api/event";
import * as core from "@tauri-apps/api/core";
import * as windows from "@tauri-apps/api/window";

// Exercise the installed Tauri JS bindings and Rom bridge. Tauri's native dispatcher
// delivers targeted events to Any listeners too, even in the sending webview.
export async function checkMicrophoneHandoff(loadTsModule) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  const priorDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const callbacks = new Map();
  const subscriptions = new Map();
  let serial = 0;
  let visible = true;
  let minimized = false;
  let clock = 0;
  let doubleClick = 800;
  const timers = new Map();
  const advance = (ms) => {
    clock += ms;
    for (const [id, { due, fn }] of timers) {
      if (due <= clock) {
        timers.delete(id);
        fn();
      }
    }
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: new EventTarget() });
  Object.defineProperty(globalThis, "window", { configurable: true, value: Object.assign(new EventTarget(), {
    setTimeout(fn, ms) { timers.set(++serial, { due: clock + ms, fn }); return serial; },
    clearTimeout(id) { timers.delete(id); },
    __TAURI_EVENT_PLUGIN_INTERNALS__: {
      unregisterListener: (_, id) => callbacks.delete(id),
    },
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "hud" } },
      transformCallback(fn) {
        callbacks.set(++serial, fn);
        return serial;
      },
      async invoke(op, args) {
        switch (op) {
          case "get_double_click_ms": return doubleClick;
          case "plugin:window|is_visible": return visible;
          case "plugin:window|is_minimized": return minimized;
          case "plugin:event|listen":
            subscriptions.set(args.handler, args);
            return args.handler;
          case "plugin:event|unlisten":
            subscriptions.delete(args.eventId);
            return;
          case "plugin:event|emit_to":
            for (const [id, sub] of subscriptions) {
              if (sub.event !== args.event) continue;
              if (sub.target.kind === "Any" || sub.target.label === args.target.label) {
                callbacks.get(id)?.({ event: args.event, id, payload: args.payload });
              }
            }
            return;
          default:
            throw new Error("Unexpected event operation " + op);
        }
      },
    },
  }) });

  try {
    const bridge = loadTsModule("src/lib/tauriApi.ts", {
      "./assistant/modelOutput": loadTsModule("src/lib/assistant/modelOutput.ts"),
      "@tauri-apps/api/core": core,
      "@tauri-apps/api/event": events,
    });
    const { onMicrophoneRelease, claimMicrophone } = bridge;
    const { MascotGesture, startVisibleMicrophone, onMicrophoneHidden, notifyHudClosing, SpokenApproval } =
      loadTsModule("src/lib/microphoneWindow.ts", {
        "@tauri-apps/api/core": core,
        "@tauri-apps/api/window": windows,
        "./tauriApi": bridge,
      });
    const active = new Set();
    const stops = [];
    const subscribe = (owner) => onMicrophoneRelease(owner, () => {
      if (active.delete(owner)) stops.push(owner);
    });
    const start = async (owner) => {
      // Both components register a pending session before requesting audio permission.
      active.add(owner);
      await claimMicrophone(owner);
      assert.deepEqual([...active], [owner], owner + " should reach microphone startup");
    };
    const offHud = await subscribe("hud");
    const offKibo = await subscribe("mascot");
    await start("mascot");
    assert.deepEqual(stops, []);
    await start("hud");
    await start("mascot");
    assert.deepEqual(stops, ["mascot", "hud"]);
    await events.emitTo("mascot", "rom://release-microphone", "hud");
    assert.deepEqual([...active], ["mascot"], "a misaddressed release must not stop Kibo");
    await offKibo();
    await offHud();
    await claimMicrophone("hud");
    assert.deepEqual(stops, ["mascot", "hud"], "disposed listeners cannot revoke another session");

    const approval = new SpokenApproval();
    approval.queued = true;
    approval.observeLevel(0.23);
    approval.speaking = true;
    approval.observeLevel(0);
    approval.speaking = false;
    approval.observeLevel(0.53);
    assert.equal(approval.available, false, "mic levels or a failed synthesis cannot authorize a spoken yes");
    approval.speaking = true;
    approval.observeLevel(0.21);
    approval.speaking = false;
    assert.equal(approval.available, true, "the queued prompt played before the spoken answer");
    const next = new SpokenApproval();
    next.speaking = true;
    next.observeLevel(0.24);
    assert.equal(next.available, false, "muted and unacknowledged prompts must stay manual");
    next.queued = true;
    assert.equal(next.available, true, "an early Windows speech start may precede the IPC acknowledgement");

    const gesture = new MascotGesture();
    let activations = 0;
    const activate = () => { activations++; };
    const click = (count = 1) => {
      gesture.press(0, count, 10, 10);
      return gesture.click(0, count, activate);
    };
    await click();
    advance(650);
    assert.equal(activations, 0, "slow double-click must not start a microphone");
    gesture.press(0, 2, 11, 10);
    advance(900);
    await gesture.click(0, 2, activate);
    advance(1000);
    assert.equal(activations, 0, "holding the second click must still snip only");
    doubleClick = 300;
    await click();
    advance(350);
    assert.equal(activations, 1, "a real single click follows the user's configured interval");
    gesture.press(0, 1, 10, 10);
    assert.equal(gesture.startDrag(1, 14, 10), false);
    assert.equal(gesture.startDrag(1, 15, 10), true);
    await gesture.click(0, 1, activate);
    const pendingTimer = click();
    gesture.cancel();
    await pendingTimer;
    advance(2000);
    assert.equal(activations, 1, "drag and cancellation during the native timing query cannot start voice");

    const offMascotHide = onMicrophoneHidden("mascot", () => gesture.cancel());
    await click();
    await events.emitTo("mascot", "rom://mascot-hidden");
    advance(1000);
    assert.equal(activations, 1, "a pending click must not reopen voice after hide");
    offMascotHide();

    let sessions = 0;
    let activeInput = false;
    let current = true;
    const input = { start() { sessions++; activeInput = true; } };
    const offHide = onMicrophoneHidden("hud", () => {
      current = false;
      activeInput = false;
    });
    const open = () => startVisibleMicrophone("hud", input, () => current);
    visible = false;
    assert.equal(await open(), false);
    visible = true;
    minimized = true;
    assert.equal(await open(), false);
    minimized = false;
    const closing = open();
    notifyHudClosing();
    assert.equal(await closing, false);
    assert.equal(sessions, 0, "a hidden, minimized or closing HUD must not request audio");
    current = true;
    assert.ok(await open());
    await events.emitTo("hud", "rom://hud-hidden");
    assert.equal(activeInput, false);
    current = true;
    assert.ok(await open());
    notifyHudClosing();
    assert.equal(activeInput, false, "explicit close should release immediately, before native hide");
    current = true;
    assert.ok(await open());
    document.hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(activeInput, false, "page visibility loss is a fallback when native hide is delayed");
    offHide();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(subscriptions.size, 0, "disposed voice windows must release native listeners");
  } finally {
    if (priorDocument) Object.defineProperty(globalThis, "document", priorDocument);
    else delete globalThis.document;
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else delete globalThis.window;
  }
}
