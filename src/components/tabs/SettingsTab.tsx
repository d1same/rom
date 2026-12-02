import React, { useEffect, useState } from "react";
import {
  Brain,
  Cpu,
  Crosshair,
  Download,
  EyeOff,
  HardDrive,
  Keyboard,
  Mic,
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
  ModelProgressEvent,
  OllamaStatus,
  RomSettings,
  SkinId,
  SttProgressEvent,
  SttStatus,
  ThemeId,
  UpdateInfo,
  UpdateProgressEvent,
  VisibilityMode,
  WindowInspection,
} from "../../types/rom";
import { SKIN_REGISTRY } from "../../skins/registry";
import { ROM_THEMES } from "../../lib/themes";
import { MascotRenderer } from "../../skins/MascotRenderer";
import { ShortcutRecorder } from "../ui/ShortcutRecorder";
import {
  autoSetupLocalAi,
  checkForUpdates,
  getSttStatus,
  installUpdate,
  installWhisperStt,
  inspectTargetWindow,
  onRomEvent,
  openExternalUrl,
  pullLocalModel,
  setMascotState,
  startRegionSnip,
  unloadOllamaModel,
} from "../../lib/tauriApi";

interface Props {
  settings: RomSettings;
  hardware: HardwareProfile | null;
  ollama: OllamaStatus | null;
  modelProgress: ModelProgressEvent | null;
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
  { id: "gemma4:e2b", label: "gemma4:e2b (Warm Human Tone + Vision, ~3.4 GB)" },
  { id: "phi4-mini", label: "phi4-mini (Ultra-Fast Text-Only, ~2.5 GB)" },
  { id: "gemma4:e4b", label: "gemma4:e4b (24–32GB Sweet Spot + Vision, ~5.5 GB)" },
];

export const SettingsTab: React.FC<Props> = ({
  settings,
  hardware,
  ollama,
  modelProgress,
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
  const [tokenDraft, setTokenDraft] = useState("");

  // Window Inspector (Cordon / Teams diagnostic)
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<WindowInspection | null>(null);

  // Accent-Resilient Whisper STT status
  const [sttStatus, setSttStatus] = useState<SttStatus | null>(null);
  const [sttProgress, setSttProgress] = useState<SttProgressEvent | null>(null);

  const coreSkins = SKIN_REGISTRY.filter((s) => s.packGroup === "core");
  const bonusSkins = SKIN_REGISTRY.filter((s) => s.packGroup === "bonus");

  useEffect(() => {
    void getSttStatus().then(setSttStatus);
    const unlisten = onRomEvent<UpdateProgressEvent>("rom://update-progress", setUpdProgress);
    const unStt = onRomEvent<SttProgressEvent>("rom://stt-progress", (ev) => {
      setSttProgress(ev);
      if (ev.done) {
        void getSttStatus().then(setSttStatus);
      }
    });
    const unTrigger = onRomEvent<boolean>("rom://trigger-update-check", () => {
      void runUpdateCheck();
    });
    return () => {
      void unlisten.then((u) => u());
      void unStt.then((u) => u());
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
      <section className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-[var(--rom-accent)]" />
            <div>
              <div className="font-semibold text-[var(--rom-text)]">
                In-App Auto-Updater{" "}
                <span className="font-mono text-[10px] text-[var(--rom-text-muted)]">
                  (v{updateInfo?.currentVersion ?? "1.0.0"})
                </span>
              </div>
              <div className="text-[10px] text-[var(--rom-text-muted)]">
                Automatically pulls new GitHub releases from d1same/rom
              </div>
            </div>
          </div>
          <button
            disabled={checkingUpd}
            onClick={() => void runUpdateCheck()}
            className="inline-flex items-center gap-1 rounded-[4px] bg-slate-800 hover:bg-slate-700 border border-[var(--rom-border-strong)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rom-text)] cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${checkingUpd ? "animate-spin" : ""}`} />
            {checkingUpd ? "Checking..." : "Check Now"}
          </button>
        </div>

        {updateInfo && (
          <div className="rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] p-2.5 space-y-2">
            {updateInfo.updateAvailable ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-300">
                    New Update Ready: v{updateInfo.latestVersion}
                  </span>
                  <button
                    disabled={Boolean(updProgress)}
                    onClick={() => void runInstallUpdate()}
                    className="rounded-[4px] bg-[var(--rom-accent)] hover:brightness-110 text-[var(--rom-accent-fg)] font-bold px-3 py-1 text-[11px] cursor-pointer"
                  >
                    Update & Restart
                  </button>
                </div>
                {updProgress && (
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-[3px] bg-slate-800 overflow-hidden">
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
              <div className="space-y-1.5">
                <div className="text-[11px] text-[var(--rom-text-sec)]">
                  {updateInfo.needsTokenHint
                    ? updateInfo.releaseNotes
                    : `You're up to date (v${updateInfo.currentVersion}). Auto-checks every hour on GitHub!`}
                </div>
                {updateInfo.needsTokenHint && (
                  <button
                    type="button"
                    onClick={() => void openExternalUrl("https://github.com/d1same/rom/releases/latest")}
                    className="rom-btn px-2 py-1 text-[10px] font-semibold cursor-pointer"
                  >
                    Open GitHub Releases in Browser
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        <div className="flex items-center gap-1.5 pt-1">
          {settings.githubUpdateToken === "__ROM_DPAPI_SAVED__" ? (
            <div className="flex-1 flex items-center justify-between rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] px-2.5 py-1 text-[11px] text-emerald-300">
              <span>GitHub token encrypted with Windows DPAPI</span>
              <button
                type="button"
                onClick={() => {
                  setTokenDraft("");
                  patch({ githubUpdateToken: "" });
                }}
                className="text-[10px] text-rose-300 hover:underline cursor-pointer"
              >
                Remove
              </button>
            </div>
          ) : (
            <>
              <input
                type="password"
                value={tokenDraft}
                onChange={(e) => setTokenDraft(e.target.value)}
                placeholder="Paste GitHub PAT (Contents: Read) for private repo updates"
                className="flex-1 rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] px-2.5 py-1 text-[11px] text-[var(--rom-text)] placeholder:text-[var(--rom-text-muted)] select-text"
              />
              <button
                type="button"
                disabled={!tokenDraft.trim()}
                onClick={async () => {
                  const trimmed = tokenDraft.trim();
                  if (!trimmed) return;
                  await onUpdateSettings({ ...settings, githubUpdateToken: trimmed });
                  setTokenDraft("");
                  await runUpdateCheck();
                }}
                className="rom-btn-primary px-2.5 py-1 text-[10px] disabled:opacity-45 cursor-pointer shrink-0"
              >
                Save & Check
              </button>
            </>
          )}
        </div>
        {updErr && <div className="text-[11px] text-rose-300">{updErr}</div>}
      </section>

      {/* === 2. COLOR THEMES (6 ARCHITECTURAL PALETTES FOR HUD & MENU) === */}
      <section className="space-y-2">
        <h3
          style={{ color: "var(--rom-text-sec)" }}
          className="text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5"
        >
          <Palette className="w-3.5 h-3.5" style={{ color: "var(--rom-accent)" }} strokeWidth={1.75} />
          Color Theme (HUD, Menu & Tray)
        </h3>
        <div className="grid grid-cols-3 gap-1.5">
          {ROM_THEMES.map((t) => {
            const active = settings.theme === t.id;
            return (
              <button
                key={t.id}
                onClick={() => patch({ theme: t.id as ThemeId })}
                title={`${t.name} — ${t.tagline}`}
                style={{
                  backgroundColor: active ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                  borderColor: active ? "var(--rom-accent)" : "var(--rom-border)",
                  color: "var(--rom-text)",
                }}
                className="rounded-[4px] px-2 py-1.5 border flex items-center gap-2 transition cursor-pointer hover:bg-[var(--rom-bg-hover)]"
              >
                <span
                  style={{ backgroundColor: t.swatch }}
                  className="w-3 h-3 rounded-[2px] shrink-0 border border-black/20"
                />
                <span className="text-[10px] font-medium truncate">{t.name}</span>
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
            className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-[10px] font-semibold border cursor-pointer ${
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
              className={`px-2 py-0.5 rounded-[4px] text-[10px] font-medium transition cursor-pointer ${
                previewState === st.id
                  ? "bg-[var(--rom-accent-soft)] text-[var(--rom-accent)] border border-[var(--rom-border)]"
                  : "bg-[var(--rom-bg-panel)] text-[var(--rom-text-muted)] hover:text-[var(--rom-text)] border border-transparent"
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
                className={`rounded-[5px] p-2 border text-left transition flex items-center gap-2 cursor-pointer ${
                  active
                    ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)]"
                    : "bg-[var(--rom-bg-panel)] border-[var(--rom-border)] hover:border-slate-600"
                }`}
              >
                <MascotRenderer skin={skin.id} state={previewState} alertCount={3} size={52} interactive />
                <div className="min-w-0">
                  <div className="text-[9px] font-bold uppercase tracking-wider text-[var(--rom-accent)]">
                    Pack #{skin.packNumber}
                  </div>
                  <div className="font-semibold text-[var(--rom-text)] text-xs truncate">{skin.name}</div>
                  <div className="text-[10px] text-[var(--rom-text-muted)] truncate">{skin.subtitle}</div>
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
                className={`rounded-[5px] p-2 border text-left transition flex items-center gap-2 cursor-pointer ${
                  active
                    ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)]"
                    : "bg-[var(--rom-bg-panel)] border-[var(--rom-border)] hover:border-slate-600"
                }`}
              >
                <MascotRenderer skin={skin.id} state={previewState} alertCount={3} size={42} interactive />
                <div className="min-w-0">
                  <div className="text-[9px] uppercase text-[var(--rom-text-muted)] font-semibold">Bonus</div>
                  <div className="font-semibold text-[var(--rom-text)] text-[11px] truncate">{skin.name}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* === 4. PINNED-ZONE OCR HALO QUEUE + CORDON WINDOW INSPECTOR === */}
      <section className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ScanSearch className="w-4 h-4 text-cyan-300" />
            <div>
              <div className="font-semibold text-[var(--rom-text)]">Pinned Halo Queue WinRT OCR</div>
              <div className="text-[10px] text-[var(--rom-text-muted)]">
                {settings.pinnedOcrZone
                  ? `Pinned (${settings.pinnedOcrZone.width}×${settings.pinnedOcrZone.height}) — watches for New / Customer Replied / SLA`
                  : "Pin your Halo queue region on any monitor (<30 MB RAM, 0% GPU)"}
              </div>
            </div>
          </div>
          <button
            onClick={() => void startRegionSnip("pin_ocr")}
            className="rounded-[4px] bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 cursor-pointer shrink-0"
          >
            {settings.pinnedOcrZone ? "Re-Pin" : "Pin Zone"}
          </button>
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-[var(--rom-border)]">
          <div className="flex items-center gap-2">
            <Crosshair className="w-4 h-4 text-emerald-300" />
            <div>
              <div className="font-semibold text-[var(--rom-text)]">Inspect Cordon / Teams Window</div>
              <div className="text-[10px] text-[var(--rom-text-muted)]">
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
            className="rounded-[4px] bg-slate-800 hover:bg-slate-700 border border-[var(--rom-border-strong)] px-2.5 py-1 text-[11px] text-[var(--rom-text)] cursor-pointer shrink-0"
          >
            {inspecting ? "Focus window (3s)..." : "Inspect (3s)"}
          </button>
        </div>

        {inspection && (
          <div className="rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] p-2 text-[10px] text-[var(--rom-text-sec)] space-y-0.5 select-text">
            <div><strong>Process:</strong> {inspection.appName}</div>
            <div className="truncate"><strong>Title:</strong> {inspection.windowTitle}</div>
            <div>
              <strong>Detected:</strong> Client={inspection.detectedClient ?? "none"} · Ticket={inspection.detectedTicket ?? "none"}
            </div>
          </div>
        )}
      </section>

      {/* === 5. WRONG-CLIENT GUARDRAIL CLIENT LIST === */}
      <section className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--rom-text)]">
          <Shield className="w-4 h-4 text-rose-300" />
          Wrong-Client / Tenant Guardrail List ({settings.knownClients.length})
        </div>
        <p className="text-[10px] text-[var(--rom-text-muted)]">
          Add client names so Rom warns immediately if your Halo reply mentions Client A while Cordon is focused on Client B.
        </p>
        <div className="flex gap-1.5">
          <input
            value={newClient}
            onChange={(e) => setNewClient(e.target.value)}
            placeholder="e.g. Contoso, Fabrikam, Northwind..."
            className="flex-1 rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2.5 py-1 text-xs text-[var(--rom-text)] select-text"
          />
          <button
            onClick={addKnownClient}
            className="rounded-[4px] bg-rose-500/20 border border-rose-400/40 px-2.5 py-1 text-xs font-semibold text-rose-200 cursor-pointer"
          >
            Add
          </button>
        </div>
        {settings.knownClients.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {settings.knownClients.map((c) => (
              <span
                key={c}
                className="inline-flex items-center gap-1 rounded-[3px] bg-slate-800 border border-[var(--rom-border-strong)] px-2 py-0.5 text-[10px] text-[var(--rom-text)]"
              >
                {c}
                <button
                  onClick={() =>
                    patch({ knownClients: settings.knownClients.filter((x) => x !== c) })
                  }
                  className="text-[var(--rom-text-muted)] hover:text-rose-300 cursor-pointer"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {/* === 6. STEALTH, SIZE & VISIBILITY === */}
      <section className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <EyeOff className="w-4 h-4 text-[var(--rom-accent)]" />
            <div>
              <div className="font-semibold text-[var(--rom-text)]">Stealth on Screen Share</div>
              <div className="text-[10px] text-[var(--rom-text-muted)]">Invisible in Teams / Take Control (WDA_EXCLUDEFROMCAPTURE)</div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.stealthOnScreenShare}
            onChange={(e) => patch({ stealthOnScreenShare: e.target.checked })}
            className="accent-emerald-400 w-4 h-4 cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between">
          <div>
            <div className="font-semibold text-[var(--rom-text)]">Quiet Thought-Cloud Hints</div>
            <div className="text-[10px] text-[var(--rom-text-muted)]">
              Show a tiny translucent bubble above Rom on error/long copies (fades in 7s, never opens big window)
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.doubleCopyEnabled}
            onChange={(e) => patch({ doubleCopyEnabled: e.target.checked })}
            className="accent-emerald-400 w-4 h-4 cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-[var(--rom-text-sec)]">Mascot Size ({settings.mascotSize}px)</span>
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
          <span className="text-[var(--rom-text-sec)]">Visibility Mode</span>
          <select
            value={settings.visibilityMode}
            onChange={(e) => patch({ visibilityMode: e.target.value as VisibilityMode })}
            className="rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2 py-1 text-xs text-[var(--rom-text)]"
          >
            <option value="always">Always Visible</option>
            <option value="auto_peek">Auto-Peek (Focus Friendly)</option>
            <option value="hidden">Hidden in Tray</option>
          </select>
        </div>
      </section>

      {/* === 6B. CUSTOM KEYBOARD SHORTCUTS (CLICK TO RECORD ANY COMBO!) === */}
      <section className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--rom-text)]">
            <Keyboard className="w-4 h-4 text-[var(--rom-accent)]" strokeWidth={1.75} />
            Custom Keyboard Shortcuts
          </span>
          <button
            type="button"
            onClick={() =>
              patch({
                toggleHotkey: "Ctrl+Shift+Space",
                askHotkey: "Ctrl+Shift+K",
                snipHotkey: "Ctrl+Alt+S",
                brainDumpHotkey: "Ctrl+Alt+V",
              })
            }
            className="text-[10px] text-[var(--rom-text-muted)] hover:text-[var(--rom-accent)] cursor-pointer"
          >
            Reset Defaults
          </button>
        </div>
        <p className="text-[10px] text-[var(--rom-text-muted)]">
          Click any shortcut box and press your own keys (takes effect immediately — avoids RMM/RDP conflicts).
        </p>
        <div className="divide-y divide-[var(--rom-border)]">
          <ShortcutRecorder
            label="Quick Ask / Open Chat"
            description="Pop open Rom Chat & focus message box"
            value={settings.askHotkey}
            onChange={(v) => patch({ askHotkey: v })}
          />
          <ShortcutRecorder
            label="Screen Snip Vision"
            description="Drag a box on any monitor to inspect"
            value={settings.snipHotkey}
            onChange={(v) => patch({ snipHotkey: v })}
          />
          <ShortcutRecorder
            label="Voice Ask / Brain-Dump"
            description="Speak a question or quick reminder"
            value={settings.brainDumpHotkey}
            onChange={(v) => patch({ brainDumpHotkey: v })}
          />
          <ShortcutRecorder
            label="Show / Hide Rom"
            description="Toggle Rom in and out of system tray"
            value={settings.toggleHotkey}
            onChange={(v) => patch({ toggleHotkey: v })}
          />
        </div>
      </section>

      {/* === 6C. LONG-TERM SELF-LEARNING MEMORY === */}
      <section className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--rom-text)]">
          <Brain className="w-4 h-4 text-[var(--rom-accent)]" strokeWidth={1.75} />
          Long-Term Smart Memory
        </div>
        <p className="text-[10px] text-[var(--rom-text-muted)]">
          Rom remembers your tools, client setups, verified fixes & speech jargon locally in SQLite (manage in Today -&gt; Memory).
        </p>
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-[11px] text-[var(--rom-text-sec)]">Recall memories automatically in every chat</span>
          <input
            type="checkbox"
            checked={settings.memoryEnabled}
            onChange={(e) => patch({ memoryEnabled: e.target.checked })}
            className="accent-emerald-400 w-4 h-4 cursor-pointer"
          />
        </label>
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-[11px] text-[var(--rom-text-sec)]">Auto-learn preferences & fixes that worked</span>
          <input
            type="checkbox"
            checked={settings.memoryAutoLearn}
            onChange={(e) => patch({ memoryAutoLearn: e.target.checked })}
            className="accent-emerald-400 w-4 h-4 cursor-pointer"
          />
        </label>
      </section>

      {/* === 7. 100% BUILT-IN LOCAL AI (HUGGING FACE GGUF — ZERO OLLAMA!) === */}
      <section className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--rom-text)]">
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
            className={`rounded-[4px] py-1.5 px-2 text-[11px] font-semibold border cursor-pointer ${
              settings.aiBackend === "builtin_llama"
                ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)] text-[var(--rom-accent)]"
                : "bg-[var(--rom-bg-input)] border-[var(--rom-border)] text-[var(--rom-text-muted)]"
            }`}
          >
            Built-in Engine (No Ollama)
          </button>
          <button
            onClick={() => patch({ aiBackend: "external_ollama" })}
            className={`rounded-[4px] py-1.5 px-2 text-[11px] font-semibold border cursor-pointer ${
              settings.aiBackend === "external_ollama"
                ? "bg-[var(--rom-accent-soft)] border-[var(--rom-border)] text-[var(--rom-accent)]"
                : "bg-[var(--rom-bg-input)] border-[var(--rom-border)] text-[var(--rom-text-muted)]"
            }`}
          >
            External Ollama (Optional)
          </button>
        </div>

        {hardware && (
          <div className="rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border)] p-2 text-[11px] text-[var(--rom-text-sec)] space-y-1">
            <div className="flex justify-between">
              <span>RAM Free / Total:</span>
              <span className="font-mono text-emerald-300">
                {hardware.availableRamGb} GB / {hardware.totalRamGb} GB
              </span>
            </div>
            <div className="text-[10px] text-[var(--rom-text-muted)]">{hardware.recommendedReason}</div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] text-[var(--rom-text-muted)]">Active Hugging Face Model</span>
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
              className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2 py-1.5 text-xs text-[var(--rom-text)]"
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
            <span className="text-[10px] text-[var(--rom-text-muted)]">Idle RAM Unload</span>
            <select
              value={settings.ollamaKeepAlive}
              onChange={(e) => patch({ ollamaKeepAlive: e.target.value })}
              className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2 py-1.5 text-xs text-[var(--rom-text)]"
            >
              <option value="1m">1 min (Ultra-lean)</option>
              <option value="3m">3 min (Recommended)</option>
              <option value="5m">5 min</option>
              <option value="0">Unload immediately</option>
            </select>
          </label>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-[var(--rom-text-sec)]">Low-RAM Guardrail (Cold Start Only)</span>
          <select
            value={String(settings.ramGuardrailMinFreeGb)}
            onChange={(e) => patch({ ramGuardrailMinFreeGb: Number(e.target.value) })}
            className="rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2 py-1 text-xs text-[var(--rom-text)]"
          >
            <option value="0">Off (Always Run)</option>
            <option value="1">1.0 GB Free (Recommended)</option>
            <option value="1.5">1.5 GB Free</option>
            <option value="2.5">2.5 GB Free (Strict)</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
          <span className="text-[11px] text-[var(--rom-text-muted)]">
            Status:{" "}
            {ollama?.activeModelInstalled ? (
              <span className="text-emerald-300 font-medium">
                Ready ({settings.ollamaModel} · Zero Ollama)
              </span>
            ) : modelProgress?.error ? (
              <span className="text-rose-300 font-medium">
                {modelProgress.error}
              </span>
            ) : modelProgress && !modelProgress.done ? (
              <span className="text-cyan-300 font-medium">
                {modelProgress.status} ({modelProgress.percent}%)
              </span>
            ) : (
              <span className="text-amber-300 font-medium">
                {ollama?.error ?? `Not downloaded yet (${settings.ollamaModel})`}
              </span>
            )}
          </span>
          <div className="flex items-center gap-1.5">
            {!ollama?.activeModelInstalled && (
              <button
                onClick={() => void autoSetupLocalAi(settings.ollamaModel)}
                className="inline-flex items-center gap-1 rounded-[4px] bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 px-2 py-1 text-[11px] font-semibold text-cyan-200 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                {modelProgress?.error ? "Retry Download" : "Download from HF"}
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
              className="inline-flex items-center gap-1 rounded-[4px] bg-slate-800 hover:bg-slate-700 border border-[var(--rom-border-strong)] px-2 py-1 text-[11px] text-[var(--rom-text)] cursor-pointer"
            >
              <HardDrive className="w-3 h-3 text-emerald-300" />
              {unloading ? "Freeing..." : "Free RAM Now"}
            </button>
          </div>
        </div>
      </section>

      {/* === 8. ACCENT-RESILIENT TRANSCRIPTION (WHISPER AI) + VOICE & STYLE === */}
      <section className="rounded-[5px] border border-[var(--rom-border)] bg-[var(--rom-bg-panel)] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--rom-text)]">
            <Mic className="w-4 h-4 text-[var(--rom-accent)]" strokeWidth={1.75} />
            Accent-Resilient Speech Recognition (Whisper AI)
          </span>
        </div>
        <p className="text-[10px] text-[var(--rom-text-muted)]">
          Uses local multilingual Whisper AI + your Memory glossary to understand diverse accents & MSP terms (zero cloud, audio wiped immediately).
        </p>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] text-[var(--rom-text-muted)]">Speech Engine</span>
            <select
              value={settings.sttBackend}
              onChange={(e) =>
                patch({ sttBackend: e.target.value as "whisper_builtin" | "windows_native" })
              }
              className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2 py-1 text-xs text-[var(--rom-text)]"
            >
              <option value="whisper_builtin">Whisper AI (Best for Accents)</option>
              <option value="windows_native">Windows Built-in Speech</option>
            </select>
          </label>

          {settings.sttBackend === "whisper_builtin" ? (
            <label className="space-y-1">
              <span className="text-[10px] text-[var(--rom-text-muted)]">Accent / Language Mode</span>
              <select
                value={settings.sttLanguage}
                onChange={(e) =>
                  patch({ sttLanguage: e.target.value as "auto" | "en" | "translate" })
                }
                className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2 py-1 text-xs text-[var(--rom-text)]"
              >
                <option value="auto">Auto-Detect (All Accents)</option>
                <option value="en">English (All Global Accents)</option>
                <option value="translate">Any Language -&gt; English</option>
              </select>
            </label>
          ) : (
            <label className="space-y-1">
              <span className="text-[10px] text-[var(--rom-text-muted)]">Windows Accent Locale</span>
              <select
                value={settings.sttWindowsLocale}
                onChange={(e) => patch({ sttWindowsLocale: e.target.value })}
                className="w-full rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2 py-1 text-xs text-[var(--rom-text)]"
              >
                <option value="auto">System Default</option>
                <option value="en-US">English (US)</option>
                <option value="en-GB">English (UK)</option>
                <option value="en-AU">English (Australia)</option>
                <option value="en-IN">English (India)</option>
                <option value="en-CA">English (Canada)</option>
              </select>
            </label>
          )}
        </div>

        {settings.sttBackend === "whisper_builtin" && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <select
                value={settings.sttWhisperModel}
                onChange={(e) =>
                  patch({ sttWhisperModel: e.target.value as "small-q5_1" | "base-q5_1" })
                }
                className="flex-1 rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2 py-1 text-[11px] text-[var(--rom-text)]"
              >
                <option value="small-q5_1">Whisper Small (~181 MB — Best for Heavy Accents)</option>
                <option value="base-q5_1">Whisper Base (~57 MB — Ultra-Fast CPU)</option>
              </select>
              {sttStatus?.whisperBinaryInstalled && sttStatus?.whisperModelInstalled ? (
                <span className="text-[10px] font-semibold text-emerald-300 shrink-0">
                  Whisper Ready
                </span>
              ) : (
                <button
                  type="button"
                  disabled={sttStatus?.downloading}
                  onClick={() => void installWhisperStt(settings.sttWhisperModel)}
                  className="rom-btn-primary inline-flex items-center gap-1 px-2 py-1 text-[10px] shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3 h-3" />
                  Install Whisper
                </button>
              )}
            </div>
            {sttProgress && !sttProgress.done && (
              <div className="space-y-1">
                <div className="h-1.5 w-full rounded-[2px] bg-[var(--rom-bg-input)] overflow-hidden">
                  <div
                    style={{
                      width: `${sttProgress.percent}%`,
                      backgroundColor: "var(--rom-accent)",
                    }}
                    className="h-full transition-all duration-200"
                  />
                </div>
                <div className="text-[10px] text-[var(--rom-text-muted)]">
                  {sttProgress.status} ({sttProgress.percent}%)
                </div>
              </div>
            )}
            {sttProgress?.error && (
              <div className="text-[10px] text-rose-300">{sttProgress.error}</div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between pt-1 border-t border-[var(--rom-border)]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--rom-text)]">
            <Volume2 className="w-4 h-4 text-[var(--rom-accent)]" />
            Local Voice Output (Auto-Mutes on Teams Calls)
          </span>
          <input
            type="checkbox"
            checked={settings.voiceEnabled}
            onChange={(e) => patch({ voiceEnabled: e.target.checked })}
            className="accent-emerald-400 w-4 h-4 cursor-pointer"
          />
        </div>

        <div className="space-y-1.5 pt-1 border-t border-[var(--rom-border)]">
          <div className="font-semibold text-[var(--rom-text)]">
            "Sounds Like Me" Style Samples ({settings.userStyleSamples.length}/15)
          </div>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={newSample}
              onChange={(e) => setNewSample(e.target.value)}
              placeholder="Paste one real past ticket reply..."
              className="flex-1 rounded-[4px] bg-[var(--rom-bg-input)] border border-[var(--rom-border-strong)] px-2.5 py-1.5 text-xs text-[var(--rom-text)] select-text"
            />
            <button
              onClick={addStyleSample}
              className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--rom-accent-soft)] border border-[var(--rom-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--rom-accent)] cursor-pointer"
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
                  className="flex items-center justify-between gap-2 rounded-[4px] bg-[var(--rom-bg-input)] px-2 py-1 text-[11px] text-[var(--rom-text-sec)]"
                >
                  <span className="truncate">{sample}</span>
                  <button
                    onClick={() =>
                      patch({
                        userStyleSamples: settings.userStyleSamples.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-[var(--rom-text-muted)] hover:text-rose-300 cursor-pointer"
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
