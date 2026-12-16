import assert from "node:assert/strict";

// Feed the real IPC wrapper and speech buffer. Only the native transport is
// replaced, so the test never needs a model, an account, or an audio device.
export async function checkModelOutput(loadTsModule) {
  const output = loadTsModule("src/lib/assistant/modelOutput.ts");
  const listeners = new Set();
  const spoken = [];
  let reply;
  let failure;
  const api = loadTsModule("src/lib/tauriApi.ts", {
    "./assistant/modelOutput": output,
    "@tauri-apps/api/core": {
      async invoke(command, args) {
        if (command === "speak_text_queued") { spoken.push(args.text); return "queued"; }
        if (command !== "ask_ollama_stream" && command !== "ask_jarvis_turn") {
          throw new Error("Unexpected action " + command);
        }
        if (failure) throw failure;
        return reply;
      },
    },
    "@tauri-apps/api/event": {
      async listen(name, handler) {
        assert.equal(name, "rom://ai-chunk");
        listeners.add(handler);
        return () => listeners.delete(handler);
      },
    },
  });
  const { StreamingSpeechBuffer } = loadTsModule("src/lib/speechStream.ts", { "./tauriApi": api });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { __TAURI_INTERNALS__: {} } });
  const emit = (requestId, delta, done = false) => {
    for (const handler of listeners) handler({ payload: { requestId, delta, done } });
  };
  try {
    const prefix = "Here is the first useful sentence. ";
    const suffix = "A second sentence follows.";
    const raw = "<function=open_app_or_url>\n<parameter=target>hidden.example\nPrivate action.</parameter>\n</function>";
    const speech = new StreamingSpeechBuffer();
    let hud = "";
    let other = "";
    const close = await api.onAssistantChunk("primary", ({ delta }) => {
      hud += delta;
      speech.push(delta);
    });
    const otherClose = await api.onAssistantChunk("other", ({ delta }) => { other += delta; });
    emit("primary", prefix + "<fu");
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(spoken, [prefix.trim()], "ordinary speech should begin before completion");
    emit("other", "A normal comparison: 2 < 5 and 5 > 1.");
    for (const part of raw.slice(3) + suffix) emit("primary", part);
    speech.flush();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(hud, prefix + suffix);
    assert.deepEqual(spoken, [prefix.trim(), suffix]);
    assert.equal(other, "A normal comparison: 2 < 5 and 5 > 1.");
    close();
    otherClose();
    assert.equal(listeners.size, 0);
    for (const line of ["Pass a parameter", "Call a function", "Press p", "Fine.<parameter=hidden>do not speak"]) {
      let visible = "";
      const stop = await api.onAssistantChunk("tail", ({ delta }) => { visible += delta; });
      for (const character of line) emit("tail", character);
      emit("tail", "", true);
      emit("tail", "stale event");
      assert.equal(visible, line.split("<")[0]);
      stop();
    }

    const request = { requestId: "main", userPrompt: "Please help", systemPrompt: "" };
    for (const markup of [
      raw, "<tool_call>" + raw + "</tool_call>", "<|tool_call_start|>" + raw + "<|tool_call_end|>",
      "<tool_call>\n{\"name\":\"test\"}\n</tool_call>", "parameter=target>hidden.example</parameter>",
      "<parameter=query>do not speak this", "function=search_website>\nparameter=site>hidden",
    ]) {
      for (let i = 1; i < markup.length; i++) {
        const stream = new output.ModelOutput();
        assert.equal(stream.push(markup.slice(0, i)) + stream.push(markup.slice(i)), "", "Split at " + i);
      }
      reply = markup;
      assert.equal(await api.askOllamaStream(request), output.INVALID_MODEL_REPLY);
      reply = prefix + markup;
      assert.equal(await api.askOllamaStream(request), prefix.trim());
    }
    const directive = "[RUN_TASK: Open Notes]";
    for (const prose of [directive, "A parameter=value example.", "Use <button> to submit.", "2 < 5", "function f() { return 2; }"]) {
      reply = prose;
      assert.equal(await api.askOllamaStream(request), prose);
    }
    for (const instruction of [directive, '{"action":"click","elementId":7}']) {
      reply = raw + instruction;
      assert.equal(await api.askOllamaStream(request), output.INVALID_MODEL_REPLY, "filtering cannot expose a command");
    }
    const tool = { name: "open_app_or_url", arguments: { target: "Notes" } };
    reply = { text: raw, toolCalls: [] };
    assert.deepEqual(await api.askJarvisTurn(request), { text: output.INVALID_MODEL_REPLY, toolCalls: [] });
    reply = { text: "", toolCalls: [tool] };
    assert.deepEqual(await api.askJarvisTurn(request), reply);
    reply = { text: "", toolCalls: [tool, tool] };
    await assert.rejects(api.askJarvisTurn(request), /one action/);
    reply = { text: "", toolCalls: [{ ...tool, arguments: { target: raw } }] };
    await assert.rejects(api.askJarvisTurn(request), /couldn't read/);
    for (failure of [new Error("Backend: " + raw), "Error: parameter=private", "The model returned tool markup instead of a reply."]) {
      await assert.rejects(api.askOllamaStream(request), { message: output.INVALID_MODEL_REPLY });
    }
    failure = new Error("Model offline");
    await assert.rejects(api.askJarvisTurn(request), /Model offline/);
    console.log("  PASS  Model output filtering, split tags, speech, native errors and structured calls");
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else delete globalThis.window;
  }
}
