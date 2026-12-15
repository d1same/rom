import assert from "node:assert/strict";
import * as events from "@tauri-apps/api/event";
import * as core from "@tauri-apps/api/core";

// Exercise the installed Tauri JS bindings and Rom bridge. Tauri's native dispatcher
// delivers targeted events to Any listeners too, even in the sending webview.
export async function checkMicrophoneHandoff(loadTsModule) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  const callbacks = new Map();
  const subscriptions = new Map();
  let serial = 0;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    __TAURI_EVENT_PLUGIN_INTERNALS__: {
      unregisterListener: (_, id) => callbacks.delete(id),
    },
    __TAURI_INTERNALS__: {
      transformCallback(fn) {
        callbacks.set(++serial, fn);
        return serial;
      },
      async invoke(op, args) {
        switch (op) {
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
  } });

  try {
    const { onMicrophoneRelease, claimMicrophone } = loadTsModule("src/lib/tauriApi.ts", {
      "@tauri-apps/api/core": core,
      "@tauri-apps/api/event": events,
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
  } finally {
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else delete globalThis.window;
  }
}
