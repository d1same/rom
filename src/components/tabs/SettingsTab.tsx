import React, { useEffect, useState } from "react";
import {
  Cpu,
  EyeOff,
  HardDrive,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Volume2,
} from "lucide-react";
import type {
  HardwareProfile,
  MascotState,
  OllamaStatus,
  RomSettings,
  SkinId,
  VisibilityMode,
} from "../../types/rom";
import { SKIN_REGISTRY } from "../../skins/registry";
import { MascotRenderer } from "../../skins/MascotRenderer";
import { setMascotState, unloadOllamaModel } from "../../lib/tauriApi";

interface Props {
  settings: RomSettings;
  hardware: HardwareProfile | null;
  ollama: OllamaStatus | null;
  onUpdateSettings: (next: RomSettings) => Promise<void>;
  onRefreshDiagnostics: () => Promise<void>;
}

const PREVIEW_STATES: { id: MascotState; label: string }[] = [
  { id: "idle", label: "Idle" },
  { id: "thinking", label: "Thinking" },
  { id: "scanning", label: "Scanning" },
  { id: "alert", label: "Alert" },
  { id: "on_call", label: "On Call" },
  { id: "on_hold", label: "On Hold" },
  { id: "speaking", label: "Speaking" },
  { id: "focus_sprint", label: "Focus" },
  { id: "celebrate", label: "Celebrate" },
  { id: "sleeping", label: "Snooze" },
];

const BUILTIN_MODELS = [
  { id: "qwen3.5:4b", label: "qwen3.5:4b (Best 16GB CPU + Vision, ~2.7 GB)" },
  { id: "gemma4:e2b", label: "gemma4:e2b (Warm Human Tone + Vision, ~4.6 GB)" },
  { id: "phi4-mini", label: "phi4-mini (Ultra-Fast Text-Only, ~2.5 GB)" },
  { id: "qwen3-vl:8b", label: "qwen3-vl:8b (Top Screenshot OCR, ~6 GB)" },
  { id: "gemma4:e4b", label: "gemma4:e4b (24–32GB Sweet Spot, ~8 GB)" },
  { id: "gemma4:26b-a4b", label: "gemma4:26b-a4b (32GB+ MoE Powerhouse)" },
];

export const SettingsTab: React.FC<Props> = ({
  settings,
  hardware,
  ollama,
  onUpdateSettings,
  onRefreshDiagnostics,
}) => {
  const [newSample, setNewSample] = useState("");
  const [previewState, setPreviewState] = useState<MascotState>("idle");
  const [demoCycling, setDemoCycling] = useState(false);
  const [unloading, setUnloading] = useState(false);

  const coreSkins = SKIN_REGISTRY.filter((s) => s.packGroup === "core");
  const bonusSkins = SKIN_REGISTRY.filter((s) => s.packGroup === "bonus");

  useEffect(() => {
    if (!demoCycling) return;
    let idx = PREVIEW_STATES.findIndex((s) => s.id === previewState);
    const timer = setInterval(() => {
      idx = (idx + 1) % PREVIEW_STATES.length;
      const next = PREVIEW_STATES[idx].id;
      setPreviewState(next);
      void setMascotState(next, next === "alert" ? 3 : 0);
    }, 2200);
    return () => clearInterval(timer);
  }, [demoCycling, previewState]);

  const patch = (partial: Partial<RomSettings>) => {
    void onUpdateSettings({ ...settings, ...partial });
  };

  const selectPreviewState = (st: MascotState) => {
    setDemoCycling(false);
    setPreviewState(st);
    void setMascotState(st, st === "alert" ? 3 : 0);
  };

  const addStyleSample = () => {
    const trimmed = newSample.trim();
    if (!trimmed) return;
    patch({
      userStyleSamples: [...settings.userStyleSamples, trimmed].slice(0, 15),
    });
    setNewSample("");
  };

  return (
    <div className="space-y-4 text-xs">
      {/* === 4 CORE MASCOT PACKS + LIVE 10-STATE ANIMATION PLAYGROUND === */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
            4 Core Mascot Packs (Live Interactive)
          </h3>
          <button
            onClick={() => setDemoCycling((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold border cursor-pointer ${
              demoCycling
                ? "bg-amber-400/20 border-amber-400/45 text-amber-200"
                : "bg-emerald-400/15 border-emerald-400/35 text-emerald-200"
            }`}
          >
            {demoCycling ? <Square className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
            {demoCycling ? "Stop Demo" : "Cycle All 10"}
          </button>
        </div>

        {/* 10 Animated States Bar */}
        <div className="flex flex-wrap gap-1">
          {PREVIEW_STATES.map((st) => (
            <button
              key={st.id}
              onClick={() => selectPreviewState(st.id)}
              className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition cursor-pointer ${
                previewState === st.id
                  ? "bg-emerald-400/20 text-emerald-200 border border-emerald-400/45"
                  : "bg-slate-800/70 text-slate-400 hover:text-slate-200 border border-transparent"
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>

        {/* Core 4 Grid */}
        <div className="grid grid-cols-2 gap-2">
          {coreSkins.map((skin) => {
            const active = settings.skin === skin.id;
            return (
              <button
                key={skin.id}
                onClick={() => patch({ skin: skin.id as SkinId })}
                className={`rounded-xl p-2.5 border text-left transition flex items-center gap-2.5 cursor-pointer ${
                  active
                    ? "bg-emerald-400/12 border-emerald-400/60 shadow-[0_0_16px_rgba(107,245,197,0.14)]"
                    : "bg-[#13191f] border-slate-800 hover:border-slate-600"
                }`}
              >
                <MascotRenderer
                  skin={skin.id}
                  state={previewState}
                  alertCount={3}
                  size={56}
                  interactive
                />
                <div className="min-w-0">
                  <div className="text-[9px] font-bold uppercase tracking-wider text-emerald-300/80">
                    Pack #{skin.packNumber}
                  </div>
                  <div className="font-semibold text-slate-100 text-xs truncate">
                    {skin.name}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {skin.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Bonus 2 Skins */}
        <div className="space-y-1.5 pt-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Bonus Packs
          </div>
          <div className="grid grid-cols-2 gap-2">
            {bonusSkins.map((skin) => {
              const active = settings.skin === skin.id;
              return (
                <button
                  key={skin.id}
                  onClick={() => patch({ skin: skin.id as SkinId })}
                  className={`rounded-xl p-2 border text-left transition flex items-center gap-2 cursor-pointer ${
                    active
                      ? "bg-cyan-400/12 border-cyan-400/60"
                      : "bg-[#13191f] border-slate-800 hover:border-slate-600"
                  }`}
                >
                  <MascotRenderer
                    skin={skin.id}
                    state={previewState}
                    alertCount={3}
                    size={44}
                    interactive
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-100 text-[11px] truncate">
                      {skin.name}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {skin.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* === STEALTH, SIZE & VISIBILITY === */}
      <section className="rounded-xl border border-slate-800 bg-[#13191f] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <EyeOff className="w-4 h-4 text-emerald-300" />
            <div>
              <div className="font-semibold text-slate-100">Stealth on Screen Share</div>
              <div className="text-[10px] text-slate-400">
                Uses Windows WDA_EXCLUDEFROMCAPTURE — invisible in Teams / Take Control
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.stealthOnScreenShare}
            onChange={(e) => patch({ stealthOnScreenShare: e.target.checked })}
            className="accent-emerald-400 w-4 h-4 cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-slate-300">Mascot Size ({settings.mascotSize}px)</span>
          <input
            type="range"
            min={64}
            max={200}
            step={8}
            value={settings.mascotSize}
            onChange={(e) => patch({ mascotSize: Number(e.target.value) })}
            className="w-36 accent-emerald-400 cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-slate-300">Visibility Mode</span>
          <select
            value={settings.visibilityMode}
            onChange={(e) => patch({ visibilityMode: e.target.value as VisibilityMode })}
            className="rounded-lg bg-slate-900 border border-slate-700 px-2 py-1 text-xs text-slate-100"
          >
            <option value="always">Always Visible</option>
            <option value="auto_peek">Auto-Peek (Focus Friendly)</option>
            <option value="hidden">Hidden in Tray</option>
          </select>
        </div>
      </section>

      {/* === 100% LOCAL AI (QWEN 3.5 / GEMMA 4 / PHI-4) & RAM GUARDRAIL === */}
      <section className="rounded-xl border border-slate-800 bg-[#13191f] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-100">
            <Cpu className="w-4 h-4 text-cyan-300" />
            100% Local AI (Ollama)
          </span>
          <button
            onClick={() => void onRefreshDiagnostics()}
            className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>

        {hardware && (
          <div className="rounded-lg bg-[#0d1217] border border-slate-800 p-2 text-[11px] text-slate-300 space-y-1">
            <div className="flex justify-between">
              <span>RAM Free / Total:</span>
              <span className="font-mono text-emerald-300">
                {hardware.availableRamGb} GB / {hardware.totalRamGb} GB
              </span>
            </div>
            <div className="text-[10px] text-slate-400">{hardware.recommendedReason}</div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] text-slate-400">Active Local Model</span>
            <select
              value={settings.ollamaModel}
              onChange={(e) => patch({ ollamaModel: e.target.value })}
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-slate-100"
            >
              {BUILTIN_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              {ollama?.installedModels
                .filter((m) => !BUILTIN_MODELS.some((b) => b.id === m))
                .map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] text-slate-400">Idle RAM Unload</span>
            <select
              value={settings.ollamaKeepAlive}
              onChange={(e) => patch({ ollamaKeepAlive: e.target.value })}
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-slate-100"
            >
              <option value="1m">1 min (Ultra-lean)</option>
              <option value="3m">3 min (Recommended)</option>
              <option value="5m">5 min</option>
              <option value="0">Unload immediately</option>
            </select>
          </label>
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] text-slate-400">
            Status:{" "}
            {ollama?.reachable ? (
              <span className="text-emerald-300 font-medium">
                Connected ({ollama.installedModels.length} local models)
              </span>
            ) : (
              <span className="text-amber-300">Offline — start Ollama locally</span>
            )}
          </span>
          <button
            disabled={unloading}
            onClick={async () => {
              setUnloading(true);
              try {
                await unloadOllamaModel();
                await onRefreshDiagnostics();
              } finally {
                setUnloading(false);
              }
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
          >
            <HardDrive className="w-3 h-3 text-emerald-300" />
            {unloading ? "Freeing..." : "Free RAM Now"}
          </button>
        </div>
      </section>

      {/* === VOICE & "SOUNDS LIKE ME" STYLE SAMPLES === */}
      <section className="rounded-xl border border-slate-800 bg-[#13191f] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-100">
            <Volume2 className="w-4 h-4 text-emerald-300" />
            Local Voice (Auto-Mutes on Teams Calls)
          </span>
          <input
            type="checkbox"
            checked={settings.voiceEnabled}
            onChange={(e) => patch({ voiceEnabled: e.target.checked })}
            className="accent-emerald-400 w-4 h-4 cursor-pointer"
          />
        </div>

        <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
          <div className="font-semibold text-slate-200">
            "Sounds Like Me" Style Samples ({settings.userStyleSamples.length}/15)
          </div>
          <p className="text-[10px] text-slate-400">
            Paste a few of your real past Halo replies (stored 100% locally) so Rom matches your exact voice.
          </p>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={newSample}
              onChange={(e) => setNewSample(e.target.value)}
              placeholder="Paste one real past ticket reply..."
              className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 select-text"
            />
            <button
              onClick={addStyleSample}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-400/20 hover:bg-emerald-400/30 border border-emerald-400/40 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </div>
          {settings.userStyleSamples.length > 0 && (
            <div className="space-y-1 max-h-24 overflow-y-auto rom-scroll">
              {settings.userStyleSamples.map((sample, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#0d1217] px-2 py-1 text-[11px] text-slate-300"
                >
                  <span className="truncate">{sample}</span>
                  <button
                    onClick={() =>
                      patch({
                        userStyleSamples: settings.userStyleSamples.filter(
                          (_, i) => i !== idx
                        ),
                      })
                    }
                    className="text-slate-500 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
