import assert from "node:assert/strict";

// Feed deterministic audio frames through the real live session. Only browser
// devices, time and Tauri IPC are substituted. No microphone permission needed.
export async function checkLiveVoice(loadTsModule) {
  const saved = new Map();
  const install = (name, value) => {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  };
  let now = 0;
  let sampleRate = 48000;
  let processor;
  let track;
  let suspended = false;
  let resumeAudio = async () => { throw new Error("Audio access blocked"); };
  let playing = false;
  let transcription = async () => "Yes";
  const clips = [];
  const handedToSpeechRecognition = [];
  const states = [];
  const transcripts = [];
  const errors = [];
  const queue = [];
  const timers = new Map();
  let nextTimerId = 1;
  const expireAfter = (ms) => {
    for (const [id, timer] of timers) {
      if (timer.delay <= ms) {
        timers.delete(id);
        timer.fn();
      }
    }
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const mediaDevices = {
    async getUserMedia() {
      const mic = { readyState: "live", stop() { this.readyState = "ended"; } };
      track = mic;
      return { getTracks: () => [mic], getAudioTracks: () => [mic] };
    },
  };
  const node = () => ({ connect() {}, disconnect() {} });
  class TestAudioContext {
    state = suspended ? "suspended" : "running";
    sampleRate = sampleRate;
    createMediaStreamSource = node;
    createGain = () => ({ ...node(), gain: { value: 1 } });
    createScriptProcessor(frameSize) {
      processor = { ...node(), frameSize };
      return processor;
    }
    async close() { this.state = "closed"; }
    async resume() { await resumeAudio(); this.state = "running"; }
  }
  const feed = (duration, volume = 0) => {
    const frame = new Float32Array(processor.frameSize);
    for (let i = 0; i < frame.length; i++) {
      frame[i] = volume * Math.cos((2 * Math.PI * i * 220) / sampleRate);
    }
    const step = 1000 * frame.length / sampleRate;
    for (let t = 0; t < duration; t += step) {
      if (!processor.onaudioprocess) break;
      now += step;
      processor.onaudioprocess({ inputBuffer: { getChannelData: () => frame } });
    }
  };
  const bridge = {
    emitAudioLevel: async () => {},
    setMascotState: async () => {},
    getVoiceStatus: async () => ({ isSpeaking: playing }),
    logFrontendDiag: () => {},
    transcribeWavBase64: async (wav) => {
      handedToSpeechRecognition.push(now);
      clips.push(Buffer.from(wav, "base64"));
      return transcription();
    },
  };

  try {
    install("performance", { now: () => now });
    install("navigator", { mediaDevices });
    install("AudioContext", TestAudioContext);
    install("SpeechSynthesisUtterance", class {});
    install("window", {
      btoa,
      setTimeout: (fn, delay) => {
        const id = nextTimerId++;
        timers.set(id, { fn, delay });
        return id;
      },
      clearTimeout: (id) => { timers.delete(id); },
      setInterval: () => 1,
      clearInterval: () => {},
      speechSynthesis: {
        getVoices: () => [],
        speak: (utterance) => queue.push(utterance),
        cancel: () => {},
        speaking: false,
        pending: false,
      },
    });
    const { LocalLiveVoiceSession, isStopVoiceRequest, voiceCheckReply } = loadTsModule("src/lib/liveVoice.ts", { "./tauriApi": bridge });
    assert.equal(voiceCheckReply("Hey Kibo, can you hear me?"), "I can hear you.");
    assert.equal(voiceCheckReply("Can you hear me?"), "I can hear you.");
    assert.equal(voiceCheckReply("Can you hear me and open a file?"), null);
    assert.equal(voiceCheckReply("Type can you hear me"), null);
    assert.ok(isStopVoiceRequest("Hey Kibo, stop listening."));
    assert.ok(isStopVoiceRequest("Hey, Rom, please stop listening."));
    assert.ok(isStopVoiceRequest("Turn the mic off, please!"));
    assert.ok(!isStopVoiceRequest("Don't stop listening."));
    assert.ok(!isStopVoiceRequest("Why did you stop listening?"));
    const session = new LocalLiveVoiceSession({
      onStatusChange: (state) => states.push(state),
      onUtterance: (text) => transcripts.push(text),
      onError: (error) => errors.push(error),
    });
    await session.start();
    await settle();

    // A brief reply immediately after startup must not be lost to a phantom echo tail.
    feed(170, 0.18);
    feed(1000);
    await settle();
    assert.deepEqual(transcripts, ["Yes"]);
    assert.equal(clips[0].toString("ascii", 0, 4), "RIFF");
    assert.equal(clips[0].readUInt32LE(24), 16000);
    assert.equal(clips[0].readUInt32LE(40), clips[0].length - 44);
    assert.ok(clips[0].readInt16LE(44) > 4000, "first syllable should reach transcription");

    feed(1, 0.4);
    feed(1400);
    session.setAssistantBusy(true);
    feed(300, 0.2);
    session.setAssistantBusy(false);
    feed(1400);
    assert.equal(clips.length, 1, "a tap or busy-time audio must not become a command");

    playing = true;
    session.setAssistantSpeaking(true);
    now += 23000;
    feed(100, 0.2);
    await settle();
    feed(350, 0.2);
    feed(1400);
    assert.equal(clips.length, 1, "a long spoken reply must stay gated");
    playing = false;
    now += 3000; // Simulate a missed idle event.
    feed(100);
    await settle();
    feed(500, 0.2);
    feed(1000);
    assert.equal(clips.length, 1, "speaker echo after playback should stay gated");
    feed(400, 0.2);
    now += 1800; // WebView scheduling latency is not recorded silence.
    feed(600);
    feed(300, 0.1);
    feed(1400);
    await settle();
    assert.equal(clips.length, 2);
    assert.ok(clips[1].length > 2 * 32000, "both clauses should reach the same WAV");
    assert.equal(states.at(-1), "listening");
    session.stop();

    sampleRate = 8000;
    await session.start();
    feed(800);
    feed(15100, 0.16);
    await settle();
    const seconds = (clips[2].length - 44) / 32000;
    assert.ok(seconds >= 15 && seconds <= 15.36, "Bluetooth speech should fit the full recognition window");
    assert.equal(clips[2].readUInt32LE(24), 16000);
    const lastSecond = clips[2].subarray(44 + 32000 * 14, 44 + 32000 * 15);
    assert.ok(lastSecond.some((byte) => byte !== 0), "final phrase should still contain audio");

    let finish;
    transcription = () => new Promise((resolve) => { finish = resolve; });
    feed(230, 0.2);
    feed(1400);
    session.stop();
    await session.start();
    finish("Open my calendar");
    await settle();
    assert.deepEqual(transcripts, ["Yes", "Yes", "Yes"], "stale transcripts must not trigger a new session");
    track.onended();
    assert.equal(states.at(-1), "off");
    assert.equal(errors.length, 1);
    assert.match(errors[0], /disconnected/i);

    const pending = session.start();
    session.stop();
    await pending;
    assert.equal(track.readyState, "ended", "stop should release a late permission grant");
    assert.equal(states.at(-1), "off");

    // Measure the real delay between the final voiced frame and STT dispatch
    // on synthetic 48 kHz input. This excludes provider / model runtime.
    sampleRate = 48000;
    transcription = async () => "Yes";
    await session.start();
    await settle();
    const responseDelay = async (utterance, trailingVolume = 0) => {
      const before = clips.length;
      utterance();
      const lastVoice = now;
      feed(1500, trailingVolume);
      await settle();
      assert.equal(clips.length, before + 1, "each spoken turn should produce exactly one WAV");
      return Math.round(handedToSpeechRecognition[before] - lastVoice);
    };
    session.setAwaitingConfirmation(true);
    const approval = await responseDelay(() => feed(170, 0.18));
    const shortClip = clips.at(-1);
    const correction = await responseDelay(() => {
      feed(170, 0.18);
      feed(390);
      feed(370, 0.1);
    });
    const noisy = await responseDelay(() => feed(320, 0.18), 0.015);
    session.setAssistantBusy(true);
    session.setAssistantBusy(false);
    const brief = await responseDelay(() => feed(340, 0.18));
    const longer = await responseDelay(() => {
      feed(3100, 0.18);
      feed(1100);
      feed(450, 0.1);
    });
    console.log("        End of speech to STT (48 kHz):", { approval, brief, correction, noisy, longer });
    assert.ok(approval >= 430 && approval <= 550, "a clear short confirmation should dispatch in about half a second");
    assert.ok(shortClip.length >= 32044, "pad very short approvals to one second for local recognition");
    assert.ok(brief >= 650 && brief <= 750, "brief everyday requests should leave time for a second clause");
    assert.ok(correction >= 950, "a mid-sentence pause should restore normal turn timing");
    assert.ok(noisy >= 950, "background sound near the speech threshold should keep normal timing");
    assert.ok(longer >= 1250 && longer < 1350, "long requests retain a natural breathing pause");
    assert.ok(clips.at(-1).length > 5.7 * 32000, "the full long request and follow-up clause must reach STT");
    session.stop();

    const interruptions = [];
    const normalTurns = [];
    const busyStates = [];
    const interruptible = new LocalLiveVoiceSession({
      onStatusChange: (state) => busyStates.push(state),
      onUtterance: (text) => normalTurns.push(text),
      onInterruption: (text) => interruptions.push(text),
      onError: (error) => errors.push(error),
    });
    await interruptible.start();
    await settle();
    interruptible.setAssistantBusy(true);
    const busyStart = clips.length;
    feed(1, 0.2);
    feed(1200);
    feed(800, 0.006);
    interruptible.setAssistantSpeaking(true);
    feed(900, 0.18);
    interruptible.setAssistantSpeaking(false);
    feed(550, 0.18);
    feed(1200);
    assert.equal(clips.length, busyStart, "taps, room noise, playback and echo must not cause interruptions");

    const quickReply = () => { feed(220, 0.16); feed(580); };
    transcription = async () => "Stop!";
    quickReply();
    await settle();
    transcription = async () => "stop.";
    quickReply();
    await settle();
    assert.deepEqual(interruptions, ["Stop!"], "repeated stop detections should interrupt only once");
    assert.deepEqual(normalTurns, [], "a busy interruption must never enter regular routing");
    assert.deepEqual(busyStates, ["listening"], "checking for an interruption must not disrupt task UI");

    let lateApproval;
    transcription = () => new Promise((resolve) => { lateApproval = resolve; });
    quickReply();
    interruptible.setAwaitingConfirmation(true);
    interruptible.setAssistantBusy(false);
    // A fresh response may start before the previous STT promise resolves.
    transcription = async () => "Cancel";
    quickReply();
    lateApproval("Yes");
    await settle();
    assert.deepEqual(normalTurns, ["Cancel"], "a stale busy transcript should never count as approval");
    assert.deepEqual(interruptions, ["Stop!"]);

    const statusCount = busyStates.length;
    interruptible.setAssistantBusy(true);
    let lateCorrection;
    transcription = () => new Promise((resolve) => { lateCorrection = resolve; });
    quickReply();
    interruptible.setAssistantBusy(false);
    interruptible.setAssistantBusy(true);
    lateCorrection("Actually open calendar");
    await settle();
    assert.deepEqual(interruptions, ["Stop!"], "interruption should be scoped to the original busy turn");
    assert.equal(busyStates.length, statusCount);
    assert.deepEqual(normalTurns, ["Cancel"]);
    interruptible.stop();

    suspended = true;
    await assert.rejects(session.start(), /Audio access blocked/);
    assert.equal(track.readyState, "ended", "audio initialization failure must release the microphone");
    assert.equal(states.at(-1), "off");

    resumeAudio = () => new Promise(() => {});
    const blocked = session.start();
    await settle();
    expireAfter(5000);
    await assert.rejects(blocked, /audio paused/i);
    assert.equal(track.readyState, "ended", "a suspended WebView must not keep the input open indefinitely");
    suspended = false;
    const grant = mediaDevices.getUserMedia;
    mediaDevices.getUserMedia = async () => { throw new DOMException("Denied", "NotAllowedError"); };
    await assert.rejects(session.start(), /Allow mic access for desktop apps/i);
    let approve;
    mediaDevices.getUserMedia = () => new Promise((resolve) => { approve = resolve; });
    const unanswered = session.start();
    expireAfter(21000);
    await assert.rejects(unanswered, /mic request timed out/i);
    approve(await grant());
    await settle();
    assert.equal(track.readyState, "ended", "a permission grant after timeout cannot reopen the mic");
    mediaDevices.getUserMedia = grant;

    await session.start();
    expireAfter(5500);
    assert.equal(track.readyState, "ended", "a track without Web Audio callbacks must release the device");
    assert.equal(states.at(-1), "off");
    assert.match(errors.at(-1), /no mic audio/i);
    await session.start();
    track.muted = true;
    feed(600, 0.12);
    track.muted = false;
    feed(800, 0.002);
    expireAfter(5500);
    assert.equal(track.readyState, "live", "a temporarily muted input should recover when frames start");
    const quietStart = clips.length;
    transcription = async () => "Open my calendar.";
    feed(350, 0.017);
    feed(120, 0.003);
    feed(450, 0.012);
    feed(1200, 0.002);
    await settle();
    assert.equal(clips.length, quietStart + 1, "low-gain speech should reach STT without splitting syllables");
    assert.equal(transcripts.at(-1), "Open my calendar.");
    transcription = async () => "";
    feed(320, 0.016);
    feed(1200);
    await settle();
    assert.match(errors.at(-1), /please try again/i, "a blank STT result should give feedback");
    assert.equal(states.at(-1), "listening");
    session.stop();
    assert.equal(timers.size, 0, "no microphone deadlines should survive stop");

    const dictation = [];
    const dictationStates = [];
    let visible = true;
    const once = new LocalLiveVoiceSession({
      onStatusChange: (state) => dictationStates.push(state),
      onUtterance: (text) => dictation.push(text),
      onError: (message) => errors.push(message),
      canDeliver: async () => visible,
    }, "once");
    let finishDictation;
    transcription = () => new Promise((resolve) => { finishDictation = resolve; });
    await once.start();
    feed(360, 0.18);
    feed(1150);
    assert.equal(track.readyState, "ended", "one-shot input closes before recognition completes");
    assert.equal(dictationStates.at(-1), "transcribing");
    once.stop();
    finishDictation("Open my calendar");
    await settle();
    assert.deepEqual(dictation, [], "cancelling during transcription must discard the one-shot command");
    await once.start();
    feed(230, 0.18);
    feed(1150);
    visible = false;
    finishDictation("Yes");
    await settle();
    assert.deepEqual(dictation, [], "a hidden window cannot receive a delayed approval");
    assert.equal(dictationStates.at(-1), "off");
    visible = true;
    transcription = async () => "Open my calendar.";
    await once.start();
    feed(390, 0.18);
    feed(1100);
    await settle();
    assert.deepEqual(dictation, ["Open my calendar."], "one-shot dictation should dispatch exactly one utterance");
    assert.equal(dictationStates.at(-1), "off");
    assert.equal(track.readyState, "ended");
    await once.start();
    feed(600);
    expireAfter(8100);
    assert.equal(track.readyState, "ended", "silent dictation must give up the mic automatically");
    assert.match(errors.at(-1), /dictation timed out/i);
    await once.start();
    feed(300, 0.18);
    expireAfter(8100);
    assert.equal(track.readyState, "live", "the idle timeout cannot cut off an ongoing sentence");
    feed(16000, 0.18);
    await settle();
    assert.equal(track.readyState, "ended", "continuous input must still have a hard upper bound");
    mediaDevices.getUserMedia = () => new Promise((resolve) => { approve = resolve; });
    const delayedPermission = once.start();
    once.stop();
    await settle();
    assert.equal(timers.size, 0, "stopping before a permission grant must clear all mic deadlines");
    approve(await grant());
    await delayedPermission;
    await settle();
    assert.equal(track.readyState, "ended", "delayed permission must not reactivate cancelled dictation");
    assert.equal(dictationStates.at(-1), "off");
    mediaDevices.getUserMedia = grant;

    const { WindowsSpeechController } = loadTsModule("src/lib/windowsVoice.ts", { "./tauriApi": bridge });
    const changes = [];
    const voice = new WindowsSpeechController({ onSpeakingChange: (state) => changes.push(state) });
    voice.speak({ text: "First sentence." });
    voice.speak({ text: "Second sentence." });
    window.speechSynthesis.speaking = true;
    queue[0].onstart();
    queue[0].onend();
    queue[0].onerror();
    assert.deepEqual(changes, [true], "the mic should stay gated between sentences");
    queue[1].onstart();
    queue[1].onend();
    assert.equal(changes.at(-1), false, "final onend releases the mic even before WebView updates its flags");

    const spoken = [];
    let playingText = "";
    const { StreamingSpeechBuffer } = loadTsModule("src/lib/speechStream.ts", {
      "./tauriApi": {
        speakTextQueued: async (text) => { spoken.push(text); playingText = text; },
        stopSpeaking: async () => { playingText = ""; },
      },
    });
    const speech = new StreamingSpeechBuffer();
    speech.push("The total is $49.");
    speech.push("99.\n``");
    speech.push("`text\nSample code. More code.\n```\n");
    const summary = "Here are the details " + "from this long report ".repeat(40) + "through the last entry.";
    speech.push(summary);
    speech.flush();
    await settle();
    assert.equal(spoken.join(" "), "The total is $49.99. " + summary);
    assert.ok(spoken.every((s) => s.length <= 650), "speech chunks should fit the native limit");
    const count = spoken.length;
    speech.push("This sentence is no longer wanted. ");
    speech.cancel();
    speech.flush();
    await settle();
    assert.equal(spoken.length, count, "an interruption should discard speech awaiting IPC");
    const newer = new StreamingSpeechBuffer();
    newer.push("New reply.");
    newer.flush();
    await settle();
    speech.cancel();
    assert.equal(playingText, "New reply.", "late cancellation should leave newer playback alone");
    console.log("  PASS  Live and one-shot capture, cancellation, local WAV, echo lock, interruptions and playback recovery");
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
}
