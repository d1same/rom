import React, { useEffect, useState } from "react";
import {
  Camera,
  Check,
  Copy,
  Flame,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { buildShrinkItPrompt } from "../../lib/prompts";
import { scanAndRedactSecrets } from "../../lib/secretGuard";
import {
  askOllamaStream,
  copyToClipboard,
  onRomEvent,
  speakText,
  startRegionSnip,
  stopSpeaking,
} from "../../lib/tauriApi";

interface Props {
  initialText?: string;
  initialImageBase64?: string;
  blackFrameWarning?: boolean;
  onSecretDetected: (kind: string | null) => void;
  onClearIncoming: () => void;
}

export const ShrinkItTab: React.FC<Props> = ({
  initialText,
  initialImageBase64,
  blackFrameWarning,
  onSecretDetected,
  onClearIncoming,
}) => {
  const [inputText, setInputText] = useState(initialText ?? "");
  const [imageBase64, setImageBase64] = useState<string | null>(
    initialImageBase64 ?? null
  );
  const [calmFilter, setCalmFilter] = useState(false);
  const [output, setOutput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (initialText) {
      setInputText(initialText);
      onClearIncoming();
    }
  }, [initialText, onClearIncoming]);

  useEffect(() => {
    if (initialImageBase64) {
      setImageBase64(initialImageBase64);
      onClearIncoming();
    }
  }, [initialImageBase64, onClearIncoming]);

  const runShrink = async (bypassRam = false) => {
    if (!inputText.trim() && !imageBase64) return;
    setError(null);
    setOutput("");
    setLoading(true);

    const scan = scanAndRedactSecrets(inputText);
    if (scan.detected) {
      onSecretDetected(scan.kind);
    }

    const requestId = `shrink-${Date.now()}`;
    const unlisten = await onRomEvent<{
      requestId: string;
      delta: string;
      done: boolean;
    }>("rom://ai-chunk", (ev) => {
      if (ev.requestId === requestId) {
        if (ev.delta) setOutput((prev) => prev + ev.delta);
        if (ev.done) setLoading(false);
      }
    });

    try {
      const promptText = scan.redactedText.trim()
        ? scan.redactedText
        : "Analyze this captured screenshot and give me the 3-bullet TL;DR + exact first action.";

      const full = await askOllamaStream({
        requestId,
        systemPrompt: buildShrinkItPrompt(calmFilter, Boolean(imageBase64)),
        userPrompt: promptText,
        imagesBase64: imageBase64 ? [imageBase64] : undefined,
        forceBypassRamGuard: bypassRam,
      });
      if (!output && full) setOutput(full);
    } catch (err) {
      setError(String(err));
    } finally {
      unlisten();
      setLoading(false);
    }
  };

  const handleSpeak = async () => {
    if (speaking) {
      await stopSpeaking();
      setSpeaking(false);
      return;
    }
    if (!output.trim()) return;
    setSpeaking(true);
    const res = await speakText(output);
    if (res === "muted_on_call") {
      setSpeaking(false);
      setError("Auto-muted voice: active call audio detected.");
    }
  };

  return (
    <div className="space-y-3">
      {blackFrameWarning && (
        <div className="rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 py-2 text-xs text-amber-200">
          <strong>Cordon Capture Protection detected:</strong> The snipped frame was solid black.
          Highlight the text and press <kbd className="px-1.5 py-0.5 rounded bg-slate-800 font-mono">Ctrl+C</kbd> twice instead!
        </div>
      )}

      {imageBase64 && (
        <div className="relative rounded-xl border border-emerald-400/25 bg-[#12181e] p-2">
          <img
            src={`data:image/png;base64,${imageBase64}`}
            alt="Snipped region"
            className="max-h-32 w-full object-contain rounded-lg"
          />
          <button
            onClick={() => setImageBase64(null)}
            title="Remove screenshot"
            className="absolute top-2.5 right-2.5 rounded-full bg-slate-900/90 p-1 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="space-y-2">
        <textarea
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          rows={4}
          placeholder="Paste a wall of text, Microsoft Learn doc, angry VIP email — or press Ctrl+C twice / Ctrl+Shift+X anywhere..."
          className="w-full rounded-xl bg-[#13191f] border border-slate-700/80 focus:border-emerald-400/60 focus:outline-none p-3 text-xs text-slate-100 placeholder:text-slate-500 resize-none select-text"
        />

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setCalmFilter((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium border transition cursor-pointer ${
              calmFilter
                ? "bg-amber-400/15 border-amber-400/45 text-amber-200"
                : "bg-slate-800/70 border-slate-700 text-slate-300 hover:border-slate-600"
            }`}
            title="Strips hostile/ALL-CAPS anger into calm factual bullets"
          >
            <Flame className="w-3.5 h-3.5" />
            Calm Filter {calmFilter ? "ON" : "OFF"}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void startRegionSnip()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 transition cursor-pointer"
              title="Region Snip (Ctrl+Shift+X)"
            >
              <Camera className="w-3.5 h-3.5 text-cyan-300" />
              Snip
            </button>

            <button
              type="button"
              disabled={loading || (!inputText.trim() && !imageBase64)}
              onClick={() => void runShrink(false)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-slate-950 font-semibold px-3.5 py-1.5 text-xs transition cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {loading ? "Shrinking..." : "Shrink It"}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200 space-y-2">
          <p>{error}</p>
          {error.includes("RAM Guardrail") && (
            <button
              onClick={() => void runShrink(true)}
              className="text-xs font-semibold underline text-amber-300 cursor-pointer"
            >
              Run anyway
            </button>
          )}
        </div>
      )}

      {output && (
        <div className="rounded-xl border border-emerald-400/25 bg-[#121920] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
              Rom Rescue Summary
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => void handleSpeak()}
                className="inline-flex items-center gap-1 rounded-md bg-slate-800/80 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
              >
                {speaking ? (
                  <VolumeX className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-300" />
                )}
                {speaking ? "Stop" : "Speak"}
              </button>
              <button
                onClick={async () => {
                  await copyToClipboard(output);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="inline-flex items-center gap-1 rounded-md bg-slate-800/80 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
          <div className="text-xs text-slate-100 whitespace-pre-wrap leading-relaxed select-text">
            {output}
          </div>
        </div>
      )}
    </div>
  );
};
