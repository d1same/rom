import React, { useEffect, useState } from "react";
import {
  Cpu,
  Crosshair,
  Download,
  EyeOff,
  HardDrive,
  Palette,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  Shield,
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
  ThemeId,
  UpdateInfo,
  UpdateProgressEvent,
  VisibilityMode,
  WindowInspection,
} from "../../types/rom";
import { SKIN_REGISTRY } from "../../skins/registry";
import { ROM_THEMES } from "../../lib/themes";
import { MascotRenderer } from "../../skins/MascotRenderer";
import {
  autoSetupLocalAi,
  checkForUpdates,
  installUpdate,
  inspectTargetWindow,
  onRomEvent,
  pullLocalModel,
  setMascotState,
  startRegionSnip,
  unloadOllamaModel,
} from "../../lib/tauriApi";

interface Props {
  settings: RomSettings;
  hardware: HardwareProfile | null;
  ollama: OllamaStatus | null;
  updateInfo: UpdateInfo | null;
  onUpdateInfoChange: (info: UpdateInfo | null) => void;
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
  updateInfo,
  onUpdateInfoChange,
  onUpdateSettings,
  onRefreshDiagnostics,
}) => {
  const [newSample, setNewSample] = useState("");
  const [newClient, setNewClient] = useState("");
  const [previewState, setPreviewState] = useState<MascotState>("idle");
  const [demoCycling, setDemoCycling] = useState(false);
  const [unloading, setUnloading] = useState(false);

  // Auto-updater state
  const [checkingUpd, setCheckingUpd] = useState(false);
  const [updErr, setUpdErr] = useState<string | null>(null);
  const [updProgress, setUpdProgress] = useState<UpdateProgressEvent | null>(null);

  // Window Inspector (Cordon / Teams diagnostic)
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<WindowInspection | null>(null);

  const coreSkins = SKIN_REGISTRY.filter((s) => s.packGroup === "core");
  const bonusSkins = SKIN_REGISTRY.filter((s) => s.packGroup === "bonus");

  useEffect(() => {
    const unlisten = onRomEvent<UpdateProgressEvent>("rom://update-progress", setUpdProgress);
    const unTrigger = onRomEvent<boolean>("rom://trigger-update-check", () => {
      void runUpdateCheck();
    });
    return () => {
      void unlisten.then((u) => u());
      void unTrigger.then((u) => u());
    };
  }, []);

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

  const runUpdateCheck = async () => {
    setCheckingUpd(true);
    setUpdErr(null);
    try {
      const info = await checkForUpdates();
      onUpdateInfoChange(info);
    } catch (e) {
      setUpdErr(String(e));
    } finally {
      setCheckingUpd(false);
    }
  };

  const runInstallUpdate = async () => {
    if (!updateInfo?.downloadUrl) return;
    setUpdErr(null);
    try {
      await installUpdate(updateInfo.downloadUrl);
    } catch (e) {
      setUpdErr(String(e));
      setUpdProgress(null);
    }
  };

  const addStyleSample = () => {
    const trimmed = newSample.trim();
    if (!trimmed) return;
    patch({
      userStyleSamples: [...settings.userStyleSamples, trimmed].slice(0, 15),
    });
    setNewSample("");
  };

  const addKnownClient = () => {
    const trimmed = newClient.trim();
    if (!trimmed) return;
    if (!settings.knownClients.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      patch({ knownClients: [...settings.knownClients, trimmed] });
    }
    setNewClient("");
  };

  return (
    <div className="space-y-4 text-xs">
      {/* === 1. IN-APP AUTO-UPDATER (GITHUB RELEASES) === */}
      <section className="rounded-xl border border-[var(--rom-border)] bg-[#12181f] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-[var(--rom-accent)]" />
            <div>
              <div className="font-semibold text-slate-100">
                In-App Auto-Updater{" "}
                <span className="font-mono text-[10px] text-slate-400">
                  (v{updateInfo?.currentVersion ?? "1.0.0"})
                </span>
              </div>
              <div className="text-[10px] text-slate-400">
                Automatically pulls new GitHub releases from d1same/rom
              </div>
            </div>
          </div>
          <button
            disabled={checkingUpd}
            onClick={() => void runUpdateCheck()}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-slate-100 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${checkingUpd ? "animate-spin" : ""}`} />
            {checkingUpd ? "Checking..." : "Check Now"}
          </button>
        </div>

        {updateInfo && (
          <div className="rounded-lg bg-[#0d1217] border border-slate-800 p-2.5 space-y-2">
            {updateInfo.updateAvailable ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-300">
                    New Update Ready: v{updateInfo.latestVersion}
                  </span>
                  <button
                    disabled={Boolean(updProgress)}
                    onClick={() => void runInstallUpdate()}
                    className="rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold px-3 py-1 text-[11px] cursor-pointer"
                  >
                    Update & Restart
                  </button>
                </div>
                {updProgress && (
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        style={{ width: `${updProgress.percent}%` }}
                        className="h-full bg-emerald-400 transition-all duration-200"
                      />
                    </div>
                    <div className="text-[10px] text-emerald-300">{updProgress.status}</div>
                  </div>
                )}
              </>
            ) : (
              <div className="text-[11px] text-slate-300">
                {updateInfo.needsTokenHint
                  ? updateInfo.releaseNotes
                  : `You're up to date (v${updateInfo.currentVersion}). Auto-checks every hour on GitHub!`}
              </div>
            )}
          </div>
        )}
        <div className="flex items-center gap-1.5 pt-1">
          <input
            type="password"
            value={settings.githubUpdateToken}
            onChange={(e) => patch({ githubUpdateToken: e.target.value })}
            placeholder="Optional GitHub PAT (only needed while d1same/rom is private)"
            className="flex-1 rounded-lg bg-[#0d1217] border border-slate-800 px-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 select-text"
          />
        </div>
        {updErr && <div className="text-[11px] text-rose-300">{updErr}</div>}
      </section>

      {/* === 2. HUD COLOR THEMES (5 CURATED PALETTES) === */}
      <section className="space-y-2">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
          <Palette className="w-3.5 h-3.5 text-[var(--rom-accent)]" />
          HUD & Tray Color Theme
        </h3>
        <div className="grid grid-cols-5 gap-1.5">
          {ROM_THEMES.map((t) => {
            const active = settings.theme === t.id;
            return (
              <button
                key={t.id}
                onClick={() => patch({ theme: t.id as ThemeId })}
                title={`${t.name} — ${t.tagline}`}
                className={`rounded-xl p-2 border flex flex-col items-center gap-1.5 transition cursor-pointer ${
                  active
                    ? "bg-slate-800/90 border-slate-300/70"
                    : "bg-[#12181f] border-slate-800 hover:border-slate-600"
                }`}
              >
                <span
                  style={{
                    backgroundColor: t.swatch,
                    boxShadow: active ? `0 0 10px ${t.swatch}` : "none",
                  }}
                  className="w-4 h-4 rounded-full"
                />
                <span className="text-[9px] font-semibold text-slate-200 truncate max-w-full">
                  {t.name.split(" ")[0]}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* === 3. 4 CORE MASCOT PACKS + LIVE 10-STATE ANIMATION PLAYGROUND === */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-[var(--rom-accent)]">
            4 Core Mascot Packs (Live Interactive)
          </h3>
          <button
            onClick={() => setDemoCycling((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold border cursor-pointer ${
              demoCycling
                ? "bg-amber-400/20 border-amber-400/45 text-amber-200"
                : "bg-[var(--rom-accent-soft)] border-[var(--rom-border)] text-[var(--rom-accent)]"
            }`}
          >
            {demoCycling ? <Square className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
            {demoCycling ? "Stop Demo" : "Cycle All 10"}
          </button>
        </div>

        <div className="flex flex-wrap gap-1">
          {PREVIEW_STATES.map((st) => (
            <button
              key={st.id}
              onClick={() => selectPreviewState(st.id)}
              className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition cursor-pointer ${
                previewState === st.id
                  ? "bg-[var(--rom-accent-soft)] text-[var(--rom-accent)] border border-[var(--rom-border)]"
                  : "bg-slate-800/70 text-slate-400 hover:text-slate-200 border border-transparent"
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2">
          {coreSkins.map((skin) => {
            const active = settings.skin === skin.id;
            return (
              <button
                key={skin.id}
                onClick={() => patch({ skin: skin.id as SkinId })}
                className={`rounded-xl p-2 border text-left transition flex items-center gap-2 cursor-pointer ${
                  active
                    ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)]"
                    : "bg-[#12181f] border-slate-800 hover:border-slate-600"
                }`}
              >
                <MascotRenderer skin={skin.id} state={previewState} alertCount={3} size={52} interactive />
                <div className="min-w-0">
                  <div className="text-[9px] font-bold uppercase tracking-wider text-[var(--rom-accent)]">
                    Pack #{skin.packNumber}
                  </div>
                  <div className="font-semibold text-slate-100 text-xs truncate">{skin.name}</div>
                  <div className="text-[10px] text-slate-400 truncate">{skin.subtitle}</div>
                </div>
              </button>
            );
          })}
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
                    ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)]"
                    : "bg-[#12181f] border-slate-800 hover:border-slate-600"
                }`}
              >
                <MascotRenderer skin={skin.id} state={previewState} alertCount={3} size={42} interactive />
                <div className="min-w-0">
                  <div className="text-[9px] uppercase text-slate-500 font-semibold">Bonus</div>
                  <div className="font-semibold text-slate-100 text-[11px] truncate">{skin.name}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* === 4. PINNED-ZONE OCR HALO QUEUE + CORDON WINDOW INSPECTOR === */}
      <section className="rounded-xl border border-slate-800 bg-[#12181f] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ScanSearch className="w-4 h-4 text-cyan-300" />
            <div>
              <div className="font-semibold text-slate-100">Pinned Halo Queue WinRT OCR</div>
              <div className="text-[10px] text-slate-400">
                {settings.pinnedOcrZone
                  ? `Pinned (${settings.pinnedOcrZone.width}×${settings.pinnedOcrZone.height}) — watches for New / Customer Replied / SLA`
                  : "Pin your Halo queue region on any monitor (<30 MB RAM, 0% GPU)"}
              </div>
            </div>
          </div>
          <button
            onClick={() => void startRegionSnip("pin_ocr")}
            className="rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 cursor-pointer shrink-0"
          >
            {settings.pinnedOcrZone ? "Re-Pin" : "Pin Zone"}
          </button>
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-slate-800/80">
          <div className="flex items-center gap-2">
            <Crosshair className="w-4 h-4 text-emerald-300" />
            <div>
              <div className="font-semibold text-slate-100">Inspect Cordon / Teams Window</div>
              <div className="text-[10px] text-slate-400">
                Click, then focus Cordon for 3s to verify tenant & ticket parsing
              </div>
            </div>
          </div>
          <button
            disabled={inspecting}
            onClick={async () => {
              setInspecting(true);
              try {
                const res = await inspectTargetWindow(3000);
                setInspection(res);
              } finally {
                setInspecting(false);
              }
            }}
            className="rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 cursor-pointer shrink-0"
          >
            {inspecting ? "Focus window (3s)..." : "Inspect (3s)"}
          </button>
        </div>

        {inspection && (
          <div className="rounded-lg bg-[#0d1217] border border-slate-800 p-2 text-[10px] text-slate-300 space-y-0.5 select-text">
            <div><strong>Process:</strong> {inspection.appName}</div>
            <div className="truncate"><strong>Title:</strong> {inspection.windowTitle}</div>
            <div>
              <strong>Detected:</strong> Client={inspection.detectedClient ?? "none"} · Ticket={inspection.detectedTicket ?? "none"}
            </div>
          </div>
        )}
      </section>

      {/* === 5. WRONG-CLIENT GUARDRAIL CLIENT LIST === */}
      <section className="rounded-xl border border-slate-800 bg-[#12181f] p-3 space-y-2">
        <div className="flex items-center gap-1.5 font-semibold text-slate-100">
          <Shield className="w-4 h-4 text-rose-300" />
          Wrong-Client / Tenant Guardrail List ({settings.knownClients.length})
        </div>
        <p className="text-[10px] text-slate-400">
          Add client names so Rom warns immediately if your Halo reply mentions Client A while Cordon is focused on Client B.
        </p>
        <div className="flex gap-1.5">
          <input
            value={newClient}
            onChange={(e) => setNewClient(e.target.value)}
            placeholder="e.g. Contoso, Fabrikam, Northwind..."
            className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1 text-xs text-slate-100 select-text"
          />
          <button
            onClick={addKnownClient}
            className="rounded-lg bg-rose-500/20 border border-rose-400/40 px-2.5 py-1 text-xs font-semibold text-rose-200 cursor-pointer"
          >
            Add
          </button>
        </div>
        {settings.knownClients.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {settings.knownClients.map((c) => (
              <span
                key={c}
                className="inline-flex items-center gap-1 rounded-full bg-slate-800 border border-slate-700 px-2 py-0.5 text-[10px] text-slate-200"
              >
                {c}
                <button
                  onClick={() =>
                    patch({ knownClients: settings.knownClients.filter((x) => x !== c) })
                  }
                  className="text-slate-400 hover:text-rose-300 cursor-pointer"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {/* === 6. STEALTH, SIZE & VISIBILITY === */}
      <section className="rounded-xl border border-slate-800 bg-[#12181f] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <EyeOff className="w-4 h-4 text-[var(--rom-accent)]" />
            <div>
              <div className="font-semibold text-slate-100">Stealth on Screen Share</div>
              <div className="text-[10px] text-slate-400">Invisible in Teams / Take Control (WDA_EXCLUDEFROMCAPTURE)</div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.stealthOnScreenShare}
            onChange={(e) => patch({ stealthOnScreenShare: e.target.checked })}
            className="accent-emerald-400 w-4 h-4 cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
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

        <div className="flex items-center justify-between gap-2">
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

      {/* === 7. 100% BUILT-IN LOCAL AI (HUGGING FACE GGUF — ZERO OLLAMA!) === */}
      <section className="rounded-xl border border-slate-800 bg-[#12181f] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-100">
            <Cpu className="w-4 h-4 text-cyan-300" />
            100% Built-in AI (Hugging Face · Zero Ollama)
          </span>
          <button
            onClick={() => void onRefreshDiagnostics()}
            className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>

        {/* Engine Mode Toggle */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => patch({ aiBackend: "builtin_llama" })}
            className={`rounded-lg py-1.5 px-2 text-[11px] font-semibold border cursor-pointer ${
              settings.aiBackend === "builtin_llama"
                ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)] text-[var(--rom-accent)]"
                : "bg-slate-900 border-slate-800 text-slate-400"
            }`}
          >
            Built-in Engine (No Ollama)
          </button>
          <button
            onClick={() => patch({ aiBackend: "external_ollama" })}
            className={`rounded-lg py-1.5 px-2 text-[11px] font-semibold border cursor-pointer ${
              settings.aiBackend === "external_ollama"
                ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)] text-[var(--rom-accent)]"
                : "bg-slate-900 border-slate-800 text-slate-400"
            }`}
          >
            External Ollama (Optional)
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
            <span className="text-[10px] text-slate-400">Active Hugging Face Model</span>
            <select
              value={settings.ollamaModel}
              onChange={(e) => {
                const chosen = e.target.value;
                patch({ ollamaModel: chosen });
                // Automatically download the newly selected GGUF model directly from Hugging Face!
                if (!ollama?.installedModels.some((m) => m.startsWith(chosen))) {
                  void pullLocalModel(chosen);
                }
              }}
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-slate-100"
            >
              {BUILTIN_MODELS.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
              {ollama?.installedModels
                .filter((m) => !BUILTIN_MODELS.some((b) => b.id === m))
                .map((m) => (
                  <option key={m} value={m}>{m}</option>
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

        <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
          <span className="text-[11px] text-slate-400">
            Status:{" "}
            {ollama?.activeModelInstalled ? (
              <span className="text-emerald-300 font-medium">
                Ready ({settings.ollamaModel} · Zero Ollama)
              </span>
            ) : (
              <span className="text-cyan-300 font-medium">
                Downloading {settings.ollamaModel} from Hugging Face...
              </span>
            )}
          </span>
          <div className="flex items-center gap-1.5">
            {!ollama?.activeModelInstalled && (
              <button
                onClick={() => void autoSetupLocalAi(settings.ollamaModel)}
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 px-2 py-1 text-[11px] font-semibold text-cyan-200 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Download from HF
              </button>
            )}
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
        </div>
      </section>

      {/* === 8. VOICE & "SOUNDS LIKE ME" STYLE SAMPLES === */}
      <section className="rounded-xl border border-slate-800 bg-[#12181f] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-100">
            <Volume2 className="w-4 h-4 text-[var(--rom-accent)]" />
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
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--rom-accent-soft)] border border-[var(--rom-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--rom-accent)] cursor-pointer"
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
                        userStyleSamples: settings.userStyleSamples.filter((_, i) => i !== idx),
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
