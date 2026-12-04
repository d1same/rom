import React, { useCallback, useEffect, useState } from "react";
import {
  Archive,
  Brain,
  ChevronDown,
  Clock,
  Compass,
  Cpu,
  Download,
  Minus,
  Palette,
  PhoneCall,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  ActiveWindowContext,
  HardwareProfile,
  MascotState,
  ModelProgressEvent,
  OllamaStatus,
  PopupStyle,
  ReminderItem,
  RomSettings,
  ScreenRecallStats,
  SecondBrainStatus,
  SettingsSection,
  SkinId,
  SttProgressEvent,
  SttStatus,
  TeamsLiveState,
  ThemeId,
  UpdateInfo,
  UpdateProgressEvent,
} from "../types/rom";
import {
  DEFAULT_SETTINGS,
  addReminder,
  autoSetupLocalAi,
  checkForUpdates,
  checkOllamaStatus,
  clearContextAnchor,
  clearScreenRecall,
  completeReminder,
  deleteReminder,
  getActiveContext,
  getAppVersion,
  getHardwareProfile,
  getModelProgress,
  getScreenRecallStats,
  getSecondBrainStatus,
  getSettings,
  getSttStatus,
  hideSettingsWindow,
  initSecondBrain,
  installUpdate,
  installWhisperStt,
  listReminders,
  minimizeSettingsWindow,
  onRomEvent,
  openExternalUrl,
  openSecondBrainFolder,
  pullLocalModel,
  setMascotState,
  showScreenOverlay,
  snoozeReminder,
  triggerMascotTrick,
  unloadOllamaModel,
  updateSettings,
} from "../lib/tauriApi";
import { ROM_THEMES, getThemeMeta, themeCssVars } from "../lib/themes";
import { SKIN_REGISTRY } from "../skins/registry";
import { MascotRenderer, type MascotTrick } from "../skins/MascotRenderer";
import {
  clearCustomGlb,
  getCustomGlbMeta,
  saveCustomGlbFile,
  subscribeCustomGlbChanges,
  type CustomGlbMeta,
} from "../skins/mascot3d/customModelStore";
import { ShortcutRecorder } from "./ui/ShortcutRecorder";
import { MemoryPanel } from "./tabs/MemoryPanel";
import { RadarTab } from "./tabs/RadarTab";
import { VaultTab } from "./tabs/VaultTab";

type CleanSection = "appearance" | "ai_voice" | "memory" | "today" | "updates";

const NAV_ITEMS: { id: CleanSection; label: string; icon: React.ReactNode }[] = [
  { id: "appearance", label: "Look & Mascot", icon: <Palette className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "ai_voice", label: "AI & Voice", icon: <Cpu className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "memory", label: "Memory & Brain", icon: <Brain className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "today", label: "Today", icon: <Compass className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "updates", label: "Safety & System", icon: <Shield className="w-4 h-4" strokeWidth={1.75} /> },
];

const POPUP_STYLES: { id: PopupStyle; name: string }[] = [
  { id: "spotlight", name: "Spotlight Pill" },
  { id: "whisper", name: "Whisper Bubble" },
  { id: "card", name: "Slim Card" },
];

const PREVIEW_STATES: { id: MascotState; label: string }[] = [
  { id: "idle", label: "Idle" },
  { id: "speaking", label: "Speaking" },
  { id: "thinking", label: "Thinking" },
  { id: "scanning", label: "Scanning" },
  { id: "alert", label: "Alert" },
  { id: "celebrate", label: "Celebrate" },
  { id: "focus_sprint", label: "Focus" },
  { id: "sleeping", label: "Sleep" },
];

export const SettingsHubApp: React.FC = () => {
  const [section, setSection] = useState<CleanSection>("appearance");
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [appVersion, setAppVersion] = useState("1.0.0");

  // Diagnostics & status
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [modelProgress, setModelProgress] = useState<ModelProgressEvent | null>(null);
  const [activeContext, setActiveContext] = useState<ActiveWindowContext | null>(null);
  const [teamsState, setTeamsState] = useState<TeamsLiveState | null>(null);

  // Sub-views
  const [memorySub, setMemorySub] = useState<"memory" | "vault">("memory");
  const [todaySub, setTodaySub] = useState<"radar" | "reminders" | "calls" | "recap">("radar");

  // Second Brain, Screen Recall & Reminders
  const [recallStats, setRecallStats] = useState<ScreenRecallStats | null>(null);
  const [brainStatus, setBrainStatus] = useState<SecondBrainStatus | null>(null);
  const [brainPathDraft, setBrainPathDraft] = useState("");
  const [brainMsg, setBrainMsg] = useState<string | null>(null);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [newRemTitle, setNewRemTitle] = useState("");
  const [newRemMinutes, setNewRemMinutes] = useState("30");
  const [newRemCat, setNewRemCat] = useState<"work" | "personal">("personal");

  // Interactive preview & custom 3D model
  const [previewState, setPreviewState] = useState<MascotState>("idle");
  const [previewTrick, setPreviewTrick] = useState<{ trick: MascotTrick; nonce: number } | null>(null);
  const [customGlbMeta, setCustomGlbMeta] = useState<CustomGlbMeta | null>(() => getCustomGlbMeta());
  const [customGlbErr, setCustomGlbErr] = useState<string | null>(null);

  // Advanced AI & Voice fields (tucked inside collapsible drawer)
  const [unloading, setUnloading] = useState(false);
  const [newSample, setNewSample] = useState("");
  const [newClient, setNewClient] = useState("");
  const [sttStatus, setSttStatus] = useState<SttStatus | null>(null);
  const [sttProgress, setSttProgress] = useState<SttProgressEvent | null>(null);

  // Updates
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpd, setCheckingUpd] = useState(false);
  const [updErr, setUpdErr] = useState<string | null>(null);
  const [updProgress, setUpdProgress] = useState<UpdateProgressEvent | null>(null);
  const [tokenDraft, setTokenDraft] = useState("");

  const refreshDiagnostics = useCallback(async () => {
    const [hw, ol, ctx, stt, rStats, rems, bStat] = await Promise.all([
      getHardwareProfile(),
      checkOllamaStatus(),
      getActiveContext(),
      getSttStatus(),
      getScreenRecallStats(),
      listReminders(false),
      getSecondBrainStatus(),
    ]);
    setHardware(hw);
    setOllama(ol);
    setSttStatus(stt);
    setRecallStats(rStats);
    setReminders(rems);
    setBrainStatus(bStat);
    setBrainPathDraft((prev) => prev || bStat.rootPath);
    if (ctx) setActiveContext(ctx);
  }, []);

  const runUpdateCheck = useCallback(async () => {
    setCheckingUpd(true);
    setUpdErr(null);
    try {
      const info = await checkForUpdates();
      setUpdateInfo(info);
    } catch (e) {
      setUpdErr(String(e));
    } finally {
      setCheckingUpd(false);
    }
  }, []);

  useEffect(() => {
    void getSettings().then((s) => {
      setSettings(s);
      setTokenDraft(s.githubUpdateToken || "");
    });
    void getAppVersion().then(setAppVersion);
    void refreshDiagnostics();
    void getModelProgress().then((p) => {
      if (p && !p.done) setModelProgress(p);
    });

    const unlisteners: Array<() => void> = [];
    void onRomEvent<RomSettings>("rom://settings-updated", (s) => {
      setSettings(s);
      setTokenDraft(s.githubUpdateToken || "");
    }).then((u) => unlisteners.push(u));
    void onRomEvent<ActiveWindowContext>("rom://active-context", setActiveContext).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<TeamsLiveState>("rom://teams-state", setTeamsState).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<UpdateInfo>("rom://update-available", setUpdateInfo).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<UpdateProgressEvent>("rom://update-progress", setUpdProgress).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<ModelProgressEvent>("rom://model-progress", (ev) => {
      setModelProgress(ev);
      if (ev.done && !ev.error) {
        void refreshDiagnostics();
        setTimeout(() => setModelProgress(null), 3500);
      }
    }).then((u) => unlisteners.push(u));
    void onRomEvent<SttProgressEvent>("rom://stt-progress", (ev) => {
      setSttProgress(ev);
      if (ev.done) void getSttStatus().then(setSttStatus);
    }).then((u) => unlisteners.push(u));
    void onRomEvent<SettingsSection | string>("rom://settings-section", (sec) => {
      if (sec === "shortcuts") setSection("updates");
      else if (
        sec === "appearance" ||
        sec === "ai_voice" ||
        sec === "memory" ||
        sec === "today" ||
        sec === "updates"
      ) {
        setSection(sec);
      }
    }).then((u) => unlisteners.push(u));
    void onRomEvent<boolean>("rom://trigger-update-check", () => {
      setSection("updates");
      void runUpdateCheck();
    }).then((u) => unlisteners.push(u));
    void onRomEvent<boolean>("rom://reminders-updated", () => {
      void listReminders(false).then(setReminders);
    }).then((u) => unlisteners.push(u));

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") void hideSettingsWindow();
    };
    window.addEventListener("keydown", onKeyDown);
    const unsubCustomGlb = subscribeCustomGlbChanges(() => {
      setCustomGlbMeta(getCustomGlbMeta());
    });

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unsubCustomGlb();
      for (const fn of unlisteners) fn();
    };
  }, [refreshDiagnostics, runUpdateCheck]);

  const patch = async (partial: Partial<RomSettings>) => {
    const saved = await updateSettings({ ...settings, ...partial });
    setSettings(saved);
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

  const theme = getThemeMeta(settings.theme);
  const vars = themeCssVars(theme) as React.CSSProperties;

  return (
    <div style={vars} className="w-full h-full p-1 bg-transparent">
      <div
        style={{
          backgroundColor: "var(--rom-bg-window)",
          borderColor: "var(--rom-border-strong)",
          color: "var(--rom-text)",
        }}
        className="w-full h-full flex flex-col rounded-[10px] border shadow-[0_18px_48px_rgba(0,0,0,0.55)] overflow-hidden"
      >
        {/* === CLEAN TITLE BAR === */}
        <header
          data-tauri-drag-region
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
          }}
          className="h-10 px-3.5 border-b flex items-center justify-between gap-2 shrink-0 cursor-move"
        >
          <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
            <span
              style={{
                backgroundColor: ollama?.activeModelInstalled ? "var(--rom-accent)" : "#e59a3c",
              }}
              className="w-2 h-2 rounded-full shrink-0"
            />
            <span data-tauri-drag-region className="text-xs font-semibold tracking-tight">
              Rom Settings
            </span>
            <span
              data-tauri-drag-region
              style={{ color: "var(--rom-text-muted)" }}
              className="text-[10px] font-mono"
            >
              v{appVersion}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void minimizeSettingsWindow()}
              title="Minimize"
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-[var(--rom-bg-hover)] cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void hideSettingsWindow()}
              title="Close (Esc)"
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* === SIMPLE SIDEBAR + CONTENT === */}
        <div className="flex-1 min-h-0 flex">
          <aside
            style={{
              backgroundColor: "var(--rom-bg-header)",
              borderColor: "var(--rom-border)",
            }}
            className="w-44 shrink-0 border-r p-2.5 flex flex-col justify-between"
          >
            <div className="space-y-1">
              {NAV_ITEMS.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    style={{
                      backgroundColor: active ? "var(--rom-accent-soft)" : "transparent",
                      color: active ? "var(--rom-accent)" : "var(--rom-text-sec)",
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] text-xs font-medium hover:bg-[var(--rom-bg-hover)] transition cursor-pointer text-left"
                  >
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                    {item.id === "updates" && updateInfo?.updateAvailable && (
                      <span className="ml-auto w-2 h-2 rounded-full bg-amber-400" />
                    )}
                  </button>
                );
              })}
            </div>

            <div
              style={{ color: "var(--rom-text-muted)", borderColor: "var(--rom-border)" }}
              className="pt-2.5 border-t text-[10px] leading-relaxed"
            >
              100% local built-in AI · Zero cloud cost.
            </div>
          </aside>

          <main className="flex-1 min-w-0 overflow-y-auto rom-scroll p-5 space-y-4 text-xs">
            {/* ==================== 1. LOOK & MASCOT ==================== */}
            {section === "appearance" && (
              <>
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-tight">Look &amp; Mascot</h1>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                    Pick your 3D companion, color theme, and popup style.
                  </p>
                </div>

                {/* Live 3D Showcase */}
                <div
                  style={{
                    backgroundColor: "var(--rom-bg-panel)",
                    borderColor: "var(--rom-border)",
                  }}
                  className="rounded-[8px] border p-3 flex items-center gap-4"
                >
                  <div
                    style={{ backgroundColor: "var(--rom-bg-input)", borderColor: "var(--rom-border)" }}
                    className="rounded-[8px] border p-1 shrink-0"
                  >
                    <MascotRenderer
                      skin={settings.skin}
                      state={previewState}
                      alertCount={2}
                      size={126}
                      trickSignal={previewTrick}
                      render3d
                      orbitDrag
                      interactive
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">
                        {customGlbMeta
                          ? `Custom: ${customGlbMeta.name}`
                          : SKIN_REGISTRY.find((s) => s.id === settings.skin)?.name ?? "Rom"}
                      </span>
                      <select
                        value={previewState}
                        onChange={(e) => {
                          const st = e.target.value as MascotState;
                          setPreviewState(st);
                          void setMascotState(st, st === "alert" ? 2 : 0);
                        }}
                        className="rom-input px-2 py-0.5 text-[10px]"
                      >
                        {PREVIEW_STATES.map((s) => (
                          <option key={s.id} value={s.id}>
                            Preview: {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <p style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                      Drag to spin 360° · Double-click to reset · Move mouse to turn body.
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: "spin360", label: "360° Spin" },
                          { id: "dance", label: "Dance" },
                          { id: "stretch", label: "Stretch" },
                        ] as const
                      ).map((tr) => (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => {
                            setPreviewTrick({ trick: tr.id, nonce: Date.now() });
                            void triggerMascotTrick(tr.id);
                          }}
                          className="rom-btn px-2 py-1 text-[10px] hover:text-[var(--rom-accent)] cursor-pointer"
                        >
                          {tr.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          void showScreenOverlay({
                            durationMs: 5000,
                            items: [
                              {
                                kind: "ring",
                                x: 0.5,
                                y: 0.45,
                                radius: 52,
                                label: "Rom JARVIS HUD",
                                color: "#3ce8ff",
                              },
                              {
                                kind: "arrow",
                                x: 0.34,
                                y: 0.33,
                                x2: 0.46,
                                y2: 0.43,
                                label: "Click-through callout",
                                color: "#5ef2c0",
                              },
                            ],
                          })
                        }
                        className="rom-btn px-2 py-1 text-[10px] hover:text-[var(--rom-accent)] cursor-pointer"
                      >
                        Test HUD Overlay
                      </button>
                      <label className="rom-btn px-2 py-1 text-[10px] inline-flex items-center gap-1 hover:text-[var(--rom-accent)] cursor-pointer">
                        <Upload className="w-3 h-3" />
                        Import .vrm / .glb
                        <input
                          type="file"
                          accept=".vrm,.glb,model/gltf-binary"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (!file) return;
                            setCustomGlbErr(null);
                            try {
                              const saved = await saveCustomGlbFile(file);
                              setCustomGlbMeta(saved);
                            } catch (err) {
                              setCustomGlbErr(err instanceof Error ? err.message : String(err));
                            }
                          }}
                        />
                      </label>
                      {customGlbMeta && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomGlbErr(null);
                            void clearCustomGlb().then(() => setCustomGlbMeta(null));
                          }}
                          className="rom-btn px-2 py-1 text-[10px] text-amber-300 cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                    {customGlbErr && <div className="text-[10px] text-rose-400">{customGlbErr}</div>}
                  </div>
                </div>

                {/* Mascot Picker */}
                <div className="grid grid-cols-3 gap-2">
                  {SKIN_REGISTRY.map((skin) => {
                    const active = !customGlbMeta && settings.skin === skin.id;
                    return (
                      <button
                        key={skin.id}
                        type="button"
                        onClick={() => {
                          if (customGlbMeta) {
                            void clearCustomGlb().then(() => setCustomGlbMeta(null));
                          }
                          void patch({ skin: skin.id as SkinId });
                        }}
                        style={{
                          backgroundColor: active ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                          borderColor: active ? "var(--rom-accent)" : "var(--rom-border)",
                        }}
                        className="rounded-[6px] p-2 border text-left transition flex items-center gap-2 cursor-pointer hover:bg-[var(--rom-bg-hover)]"
                      >
                        <MascotRenderer
                          skin={skin.id}
                          state="idle"
                          size={36}
                          render3d={false}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-[11px] truncate">{skin.name}</div>
                          <div
                            style={{ color: "var(--rom-text-muted)" }}
                            className="text-[9px] truncate"
                          >
                            {skin.subtitle}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Compact Theme + Popup + Size + Stealth Card */}
                <div className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-[11px]">Color Theme</span>
                    <div className="flex items-center gap-1.5">
                      {ROM_THEMES.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          title={t.name}
                          onClick={() => void patch({ theme: t.id as ThemeId })}
                          style={{
                            backgroundColor: t.swatch,
                            outline: settings.theme === t.id ? "2px solid var(--rom-accent)" : "none",
                            outlineOffset: "2px",
                          }}
                          className="w-5 h-5 rounded-full border border-black/30 cursor-pointer transition hover:scale-110"
                        />
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-[11px]">Popup Style</span>
                    <div className="flex items-center gap-1">
                      {POPUP_STYLES.map((st) => {
                        const active = (settings.popupStyle || "spotlight") === st.id;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => void patch({ popupStyle: st.id })}
                            style={{
                              backgroundColor: active ? "var(--rom-accent-soft)" : "var(--rom-bg-input)",
                              borderColor: active ? "var(--rom-accent)" : "var(--rom-border)",
                              color: active ? "var(--rom-accent)" : "var(--rom-text-sec)",
                            }}
                            className="rounded-[5px] border px-2 py-1 text-[10px] font-medium cursor-pointer"
                          >
                            {st.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <span className="font-medium text-[11px]">Mascot Size ({settings.mascotSize}px)</span>
                    <input
                      type="range"
                      min={80}
                      max={184}
                      step={8}
                      value={settings.mascotSize}
                      onChange={(e) => void patch({ mascotSize: Number(e.target.value) })}
                      className="w-40 accent-emerald-400 cursor-pointer"
                    />
                  </div>

                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="font-medium text-[11px]">Hide during Screen Shares (Stealth)</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Invisible in Teams, Zoom, and OBS screen captures.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.stealthOnScreenShare}
                      onChange={(e) => void patch({ stealthOnScreenShare: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>
              </>
            )}

            {/* ==================== 2. AI & VOICE ==================== */}
            {section === "ai_voice" && (
              <>
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-tight">Built-In Local AI &amp; Voice</h1>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                    Runs 100% locally on your PC — private, offline-capable, and free.
                  </p>
                </div>

                {/* Simple Built-In AI Status */}
                <div className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-xs flex items-center gap-2">
                        <span>Built-In Local AI ({settings.ollamaModel})</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                            ollama?.activeModelInstalled
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-amber-500/20 text-amber-300"
                          }`}
                        >
                          {ollama?.activeModelInstalled ? "Ready" : "Setup Needed"}
                        </span>
                      </div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        {hardware
                          ? `${hardware.totalRamGb.toFixed(0)} GB RAM · ${hardware.cpuCores} cores · Auto-unloads when idle`
                          : "Local zero-cost engine"}
                      </div>
                    </div>
                    {!ollama?.activeModelInstalled && (
                      <button
                        type="button"
                        onClick={() => void autoSetupLocalAi()}
                        style={{
                          backgroundColor: "var(--rom-accent-soft)",
                          borderColor: "var(--rom-accent)",
                          color: "var(--rom-accent)",
                        }}
                        className="rounded-[5px] border px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                      >
                        1-Click Setup
                      </button>
                    )}
                  </div>

                  {modelProgress && !modelProgress.done && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span>{modelProgress.status}</span>
                        <span>{modelProgress.percent}%</span>
                      </div>
                      <div className="h-1.5 rounded bg-black/30 overflow-hidden">
                        <div
                          style={{
                            width: `${modelProgress.percent}%`,
                            backgroundColor: "var(--rom-accent)",
                          }}
                          className="h-full transition-all"
                        />
                      </div>
                    </div>
                  )}

                  <label className="flex items-center justify-between gap-3 cursor-pointer pt-1 border-t border-[var(--rom-border)]">
                    <div>
                      <div className="font-medium text-[11px]">Auto Live Web Search</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Automatically checks the live web for error codes, outages, and docs.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoWebSearch}
                      onChange={(e) => void patch({ autoWebSearch: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>

                {/* Simple Voice Controls */}
                <div className="rom-panel p-3.5 space-y-3">
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="font-medium text-[11px]">Voice Replies &amp; Live Voice Mode</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Click the Radio icon in Rom&apos;s bar to talk naturally — interrupt Rom mid-sentence anytime.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.voiceEnabled}
                      onChange={(e) => void patch({ voiceEnabled: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <span className="text-[11px]">Auto-mute while on Teams/Zoom calls</span>
                    <input
                      type="checkbox"
                      checked={settings.voiceAutoMuteOnCall}
                      onChange={(e) => void patch({ voiceAutoMuteOnCall: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer"
                    />
                  </label>

                  <div className="flex items-center justify-between gap-3 pt-1 border-t border-[var(--rom-border)]">
                    <div>
                      <div className="font-medium text-[11px]">Built-In Whisper Speech Recognition</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        {sttStatus?.whisperModelInstalled
                          ? `Installed (${sttStatus.activeWhisperModel}) · Accent-friendly local STT`
                          : "Optional download (~190 MB) for much more accurate local speech recognition"}
                      </div>
                    </div>
                    {!sttStatus?.whisperModelInstalled && (
                      <button
                        type="button"
                        onClick={() => void installWhisperStt(settings.sttWhisperModel)}
                        className="rom-btn px-2.5 py-1 text-[10px] font-medium hover:text-[var(--rom-accent)] cursor-pointer"
                      >
                        Install Whisper
                      </button>
                    )}
                  </div>
                  {sttProgress && !sttProgress.done && (
                    <div className="text-[10px] text-emerald-300">
                      {sttProgress.status} ({sttProgress.percent}%)
                    </div>
                  )}
                </div>

                {/* Collapsible Advanced Drawer (Keeps main Settings super clean!) */}
                <details className="rom-panel p-3">
                  <summary className="flex items-center justify-between cursor-pointer text-[11px] font-semibold list-none">
                    <span>Advanced AI, Clients &amp; Writing Style</span>
                    <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                  </summary>
                  <div className="pt-3 mt-3 border-t border-[var(--rom-border)] space-y-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="space-y-1">
                        <span className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                          AI Engine
                        </span>
                        <select
                          value={settings.aiBackend}
                          onChange={(e) =>
                            void patch({ aiBackend: e.target.value as RomSettings["aiBackend"] })
                          }
                          className="rom-input w-full px-2 py-1 text-[11px]"
                        >
                          <option value="builtin_llama">Built-In llama.cpp (Recommended)</option>
                          <option value="external_ollama">External Ollama (127.0.0.1)</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                          Model Name
                        </span>
                        <div className="flex gap-1">
                          <input
                            type="text"
                            value={settings.ollamaModel}
                            onChange={(e) => void patch({ ollamaModel: e.target.value })}
                            className="rom-input flex-1 px-2 py-1 text-[11px] font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => void pullLocalModel(settings.ollamaModel)}
                            className="rom-btn px-2 py-1 text-[10px] cursor-pointer"
                          >
                            Pull
                          </button>
                        </div>
                      </label>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[11px]">Voice Speed ({settings.voiceSpeed.toFixed(2)}x)</span>
                      <input
                        type="range"
                        min={0.8}
                        max={1.35}
                        step={0.05}
                        value={settings.voiceSpeed}
                        onChange={(e) => void patch({ voiceSpeed: Number(e.target.value) })}
                        className="w-36 accent-emerald-400"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={unloading}
                        onClick={async () => {
                          setUnloading(true);
                          await unloadOllamaModel();
                          setUnloading(false);
                        }}
                        className="rom-btn px-2.5 py-1 text-[10px] cursor-pointer"
                      >
                        {unloading ? "Unloading..." : "Free AI RAM Now"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void refreshDiagnostics()}
                        className="rom-btn px-2.5 py-1 text-[10px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" /> Refresh Status
                      </button>
                    </div>

                    {/* Known Clients */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold">Known Clients (for auto-detection)</div>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={newClient}
                          onChange={(e) => setNewClient(e.target.value)}
                          placeholder="Add client name..."
                          className="rom-input flex-1 px-2 py-1 text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const t = newClient.trim();
                            if (!t) return;
                            void patch({ knownClients: [...settings.knownClients, t] });
                            setNewClient("");
                          }}
                          className="rom-btn px-2.5 py-1 text-[10px] cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                      {settings.knownClients.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {settings.knownClients.map((c) => (
                            <span
                              key={c}
                              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] bg-black/20"
                            >
                              {c}
                              <button
                                type="button"
                                onClick={() =>
                                  void patch({
                                    knownClients: settings.knownClients.filter((x) => x !== c),
                                  })
                                }
                                className="opacity-60 hover:text-rose-300 cursor-pointer"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Style Samples */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold">Your Reply Tone Samples</div>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={newSample}
                          onChange={(e) => setNewSample(e.target.value)}
                          placeholder="Paste a short sentence showing how you write..."
                          className="rom-input flex-1 px-2 py-1 text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const t = newSample.trim();
                            if (!t) return;
                            void patch({
                              userStyleSamples: [...settings.userStyleSamples, t].slice(0, 12),
                            });
                            setNewSample("");
                          }}
                          className="rom-btn px-2.5 py-1 text-[10px] cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                      {settings.userStyleSamples.map((s, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="truncate opacity-80">{s}</span>
                          <button
                            type="button"
                            onClick={() =>
                              void patch({
                                userStyleSamples: settings.userStyleSamples.filter((_, i) => i !== idx),
                              })
                            }
                            className="opacity-60 hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </details>
              </>
            )}

            {/* ==================== 3. MEMORY & BRAIN ==================== */}
            {section === "memory" && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h1 className="text-base font-semibold tracking-tight">Memory &amp; Second Brain</h1>
                    <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                      Local notes folder, long-term memory, and saved fixes.
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setMemorySub("memory")}
                      style={{
                        backgroundColor: memorySub === "memory" ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                        borderColor: memorySub === "memory" ? "var(--rom-accent)" : "var(--rom-border)",
                        color: memorySub === "memory" ? "var(--rom-accent)" : "var(--rom-text-sec)",
                      }}
                      className="inline-flex items-center gap-1.5 rounded-[5px] border px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                    >
                      <Brain className="w-3.5 h-3.5" /> Memory
                    </button>
                    <button
                      type="button"
                      onClick={() => setMemorySub("vault")}
                      style={{
                        backgroundColor: memorySub === "vault" ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                        borderColor: memorySub === "vault" ? "var(--rom-accent)" : "var(--rom-border)",
                        color: memorySub === "vault" ? "var(--rom-accent)" : "var(--rom-text-sec)",
                      }}
                      className="inline-flex items-center gap-1.5 rounded-[5px] border px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5" /> Fix Vault
                    </button>
                  </div>
                </div>

                {memorySub === "memory" ? (
                  <div className="space-y-3.5">
                    {/* Second Brain Folder */}
                    <div className="rom-panel p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold">Second Brain Folder</div>
                          <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                            Reads `AGENTS.md` + `_context/`. `_raw/` is strictly read-only.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={settings.secondBrainEnabled}
                          onChange={(e) => void patch({ secondBrainEnabled: e.target.checked })}
                          className="accent-emerald-400 w-4 h-4 cursor-pointer"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={brainPathDraft}
                          onChange={(e) => setBrainPathDraft(e.target.value)}
                          placeholder="C:\Users\You\RomBrain"
                          className="rom-input flex-1 px-2.5 py-1 text-[11px] font-mono"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            setBrainMsg(null);
                            try {
                              const st = await initSecondBrain(brainPathDraft);
                              setBrainStatus(st);
                              await patch({ secondBrainPath: st.rootPath, secondBrainEnabled: true });
                              setBrainMsg("Folder ready!");
                            } catch (err) {
                              setBrainMsg(String(err));
                            }
                          }}
                          className="rom-btn px-2.5 py-1 text-[10px] font-semibold hover:text-[var(--rom-accent)] cursor-pointer"
                        >
                          {brainStatus?.initialized ? "Sync" : "Initialize"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void openSecondBrainFolder()}
                          className="rom-btn px-2.5 py-1 text-[10px] cursor-pointer"
                        >
                          Open
                        </button>
                      </div>
                      {brainStatus && (
                        <div className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                          AGENTS.md: {brainStatus.hasAgentsMd ? "Active" : "None"} · _context:{" "}
                          {brainStatus.contextFiles} · _raw: {brainStatus.rawFiles} · _research:{" "}
                          {brainStatus.researchFiles}
                        </div>
                      )}
                      {brainMsg && <div className="text-[10px] text-emerald-300">{brainMsg}</div>}
                    </div>

                    {/* 2 Simple Toggles */}
                    <div className="rom-panel p-3 grid grid-cols-2 gap-3">
                      <label className="flex items-center justify-between gap-2 cursor-pointer">
                        <span className="text-[11px]">Auto-recall memories</span>
                        <input
                          type="checkbox"
                          checked={settings.memoryEnabled}
                          onChange={(e) => void patch({ memoryEnabled: e.target.checked })}
                          className="accent-emerald-400 w-4 h-4 cursor-pointer"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 cursor-pointer">
                        <span className="text-[11px]">7-Day Screen Recall ({recallStats?.totalSnapshots ?? 0})</span>
                        <input
                          type="checkbox"
                          checked={settings.screenRecallEnabled}
                          onChange={(e) => void patch({ screenRecallEnabled: e.target.checked })}
                          className="accent-emerald-400 w-4 h-4 cursor-pointer"
                        />
                      </label>
                    </div>

                    <MemoryPanel activeClient={activeContext?.detectedClient ?? null} />
                  </div>
                ) : (
                  <VaultTab initialSubTab="fixes" />
                )}
              </>
            )}

            {/* ==================== 4. TODAY ==================== */}
            {section === "today" && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <h1 className="text-base font-semibold tracking-tight">Today &amp; Reminders</h1>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: "radar", label: "Priorities", icon: <Compass className="w-3.5 h-3.5" /> },
                        { id: "reminders", label: "Reminders", icon: <Clock className="w-3.5 h-3.5" /> },
                        { id: "calls", label: "Calls", icon: <PhoneCall className="w-3.5 h-3.5" /> },
                        { id: "recap", label: "Recap", icon: <Archive className="w-3.5 h-3.5" /> },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTodaySub(t.id)}
                        style={{
                          backgroundColor: todaySub === t.id ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                          borderColor: todaySub === t.id ? "var(--rom-accent)" : "var(--rom-border)",
                          color: todaySub === t.id ? "var(--rom-accent)" : "var(--rom-text-sec)",
                        }}
                        className="inline-flex items-center gap-1 rounded-[5px] border px-2 py-1 text-[10px] font-semibold cursor-pointer"
                      >
                        {t.icon}
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {todaySub === "radar" ? (
                  <RadarTab
                    settings={settings}
                    activeContext={activeContext}
                    contextAnchor={null}
                    teamsState={teamsState}
                    onClearAnchor={() => void clearContextAnchor()}
                    onJumpToCalls={() => setTodaySub("calls")}
                  />
                ) : todaySub === "reminders" ? (
                  <div className="space-y-3">
                    <div className="rom-panel p-3 flex items-center gap-2">
                      <input
                        type="text"
                        value={newRemTitle}
                        onChange={(e) => setNewRemTitle(e.target.value)}
                        placeholder="Remind me to..."
                        className="rom-input flex-1 px-2.5 py-1.5 text-xs"
                      />
                      <select
                        value={newRemMinutes}
                        onChange={(e) => setNewRemMinutes(e.target.value)}
                        className="rom-input px-2 py-1.5 text-[11px]"
                      >
                        <option value="15">15m</option>
                        <option value="30">30m</option>
                        <option value="60">1h</option>
                        <option value="180">3h</option>
                      </select>
                      <select
                        value={newRemCat}
                        onChange={(e) => setNewRemCat(e.target.value as "work" | "personal")}
                        className="rom-input px-2 py-1.5 text-[11px]"
                      >
                        <option value="personal">Personal</option>
                        <option value="work">Work</option>
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!newRemTitle.trim()) return;
                          const due = new Date(Date.now() + Number(newRemMinutes) * 60000).toISOString();
                          await addReminder({ title: newRemTitle.trim(), category: newRemCat, dueAt: due });
                          setNewRemTitle("");
                          setReminders(await listReminders(false));
                        }}
                        className="rom-btn px-2.5 py-1.5 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {reminders.length === 0 ? (
                        <div className="rom-panel p-4 text-center text-[11px]" style={{ color: "var(--rom-text-muted)" }}>
                          No upcoming reminders. Say &quot;remind me in 20m to...&quot; in chat anytime.
                        </div>
                      ) : (
                        reminders.map((r) => (
                          <div key={r.id} className="rom-panel p-2.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-medium truncate">{r.title}</div>
                              <div className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                                {r.category} · Due {new Date(r.dueAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={async () => {
                                  await snoozeReminder(r.id, 15);
                                  setReminders(await listReminders(false));
                                }}
                                className="rom-btn px-2 py-0.5 text-[10px] cursor-pointer"
                              >
                                +15m
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await completeReminder(r.id, true);
                                  setReminders(await listReminders(false));
                                }}
                                className="rom-btn px-2 py-0.5 text-[10px] text-emerald-300 cursor-pointer"
                              >
                                Done
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteReminder(r.id);
                                  setReminders(await listReminders(false));
                                }}
                                className="p-1 opacity-60 hover:text-rose-300 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : (
                  <VaultTab initialSubTab={todaySub === "calls" ? "calls" : "recap"} />
                )}
              </>
            )}

            {/* ==================== 5. SAFETY & SYSTEM ==================== */}
            {section === "updates" && (
              <>
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-tight">Safety, Shortcuts &amp; Updates</h1>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                    Control what Rom is allowed to do on your PC, global shortcuts, and updates.
                  </p>
                </div>

                {/* Desktop Actions Safety */}
                <div className="rom-panel p-3.5 space-y-3">
                  <div className="text-xs font-semibold">Desktop Actions Safety</div>
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="font-medium text-[11px]">Allow Desktop Actions (Click, Type, Scroll)</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        OFF by default. Turn on to let Rom click buttons or type text for you.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.allowActions}
                      onChange={(e) => void patch({ allowActions: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="font-medium text-[11px]">Ask Before Every Action</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Shows a glowing target ring + Confirm button before clicking or typing.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.askBeforeAction}
                      onChange={(e) => void patch({ askBeforeAction: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer"
                    />
                  </label>
                  <div
                    style={{ color: "var(--rom-text-muted)", borderColor: "var(--rom-border)" }}
                    className="pt-2 border-t text-[10px] flex flex-wrap gap-2"
                  >
                    <span>🔒 OS/Registry/System32 always blocked</span>
                    <span>· 🔒 Password managers &amp; Incognito blocked</span>
                    <span>· 🔒 Second Brain `_raw/` read-only</span>
                  </div>
                </div>

                {/* Shortcuts */}
                <div className="rom-panel p-3.5 space-y-2.5">
                  <div className="text-xs font-semibold">Global Shortcuts</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <ShortcutRecorder
                      label="Toggle Rom"
                      description="Show or hide Rom"
                      value={settings.toggleHotkey}
                      onChange={(v) => void patch({ toggleHotkey: v })}
                    />
                    <ShortcutRecorder
                      label="Quick Ask"
                      description="Open quick popup"
                      value={settings.askHotkey}
                      onChange={(v) => void patch({ askHotkey: v })}
                    />
                    <ShortcutRecorder
                      label="Region Snip"
                      description="Ask about screen area"
                      value={settings.snipHotkey}
                      onChange={(v) => void patch({ snipHotkey: v })}
                    />
                    <ShortcutRecorder
                      label="Voice Dictation"
                      description="Speak a quick note"
                      value={settings.brainDumpHotkey}
                      onChange={(v) => void patch({ brainDumpHotkey: v })}
                    />
                  </div>
                </div>

                {/* Updates */}
                <div className="rom-panel p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold">Rom v{appVersion}</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        {updateInfo?.updateAvailable
                          ? `New version available: ${updateInfo.latestVersion}`
                          : updateInfo
                            ? "You are up to date."
                            : "SHA-256 verified Windows releases from GitHub."}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={checkingUpd}
                        onClick={() => void runUpdateCheck()}
                        className="rom-btn px-2.5 py-1.5 text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${checkingUpd ? "animate-spin" : ""}`} />
                        Check Updates
                      </button>
                      {updateInfo?.updateAvailable && updateInfo.downloadUrl && (
                        <button
                          type="button"
                          onClick={() => void runInstallUpdate()}
                          style={{
                            backgroundColor: "var(--rom-accent-soft)",
                            borderColor: "var(--rom-accent)",
                            color: "var(--rom-accent)",
                          }}
                          className="rounded-[5px] border px-2.5 py-1.5 text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3 h-3" /> Install
                        </button>
                      )}
                    </div>
                  </div>
                  {updProgress && (
                    <div className="text-[10px] text-emerald-300">
                      {updProgress.status} ({updProgress.percent}%)
                    </div>
                  )}
                  {updErr && <div className="text-[10px] text-rose-400">{updErr}</div>}
                  {updateInfo?.releasePageUrl && (
                    <button
                      type="button"
                      onClick={() => void openExternalUrl(updateInfo.releasePageUrl)}
                      className="text-[10px] underline opacity-75 hover:opacity-100 cursor-pointer"
                    >
                      View release notes
                    </button>
                  )}
                </div>

                {/* Collapsible Privacy & Private Repo Token Drawer */}
                <details className="rom-panel p-3">
                  <summary className="flex items-center justify-between cursor-pointer text-[11px] font-semibold list-none">
                    <span>Privacy Cleanup &amp; Advanced Update Token</span>
                    <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                  </summary>
                  <div className="pt-3 mt-3 border-t border-[var(--rom-border)] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px]">
                        Clear local Screen Recall history ({recallStats?.totalSnapshots ?? 0} snapshots)
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await clearScreenRecall();
                          setRecallStats(await getScreenRecallStats());
                        }}
                        className="rom-btn px-2.5 py-1 text-[10px] text-rose-300 cursor-pointer"
                      >
                        Clear History
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="password"
                        value={tokenDraft}
                        onChange={(e) => setTokenDraft(e.target.value)}
                        placeholder="Optional GitHub PAT (stored encrypted via Windows DPAPI)"
                        className="rom-input flex-1 px-2 py-1 text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={() => void patch({ githubUpdateToken: tokenDraft.trim() })}
                        className="rom-btn px-2.5 py-1 text-[10px] cursor-pointer"
                      >
                        Save Token
                      </button>
                    </div>
                  </div>
                </details>
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
};
