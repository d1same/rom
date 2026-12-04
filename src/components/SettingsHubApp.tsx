import React, { useCallback, useEffect, useState } from "react";
import {
  Archive,
  Brain,
  Clock,
  Cloud,
  Compass,
  Cpu,
  Crosshair,
  Download,
  EyeOff,
  HardDrive,
  Keyboard,
  LayoutPanelTop,
  MessageSquare,
  Mic,
  Minus,
  Palette,
  PhoneCall,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  Shield,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import type {
  ActiveWindowContext,
  ContextAnchor,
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
  VisibilityMode,
  WindowInspection,
} from "../types/rom";
import {
  DEFAULT_SETTINGS,
  addReminder,
  autoSetupLocalAi,
  checkForUpdates,
  checkOllamaStatus,
  clearScreenRecall,
  completeReminder,
  deleteReminder,
  getActiveContext,
  getAppVersion,
  getContextAnchor,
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
  inspectTargetWindow,
  listReminders,
  minimizeSettingsWindow,
  onRomEvent,
  openExternalUrl,
  openSecondBrainFolder,
  pullLocalModel,
  setMascotState,
  showScreenOverlay,
  snoozeReminder,
  startRegionSnip,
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

const NAV_ITEMS: { id: SettingsSection; label: string; icon: React.ReactNode }[] = [
  { id: "appearance", label: "Appearance", icon: <Palette className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "ai_voice", label: "AI & Voice", icon: <Cpu className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "memory", label: "Memory & Vault", icon: <Brain className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "today", label: "Today & Calls", icon: <Compass className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "shortcuts", label: "Shortcuts", icon: <Keyboard className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "updates", label: "Updates & Privacy", icon: <Shield className="w-4 h-4" strokeWidth={1.75} /> },
];

const POPUP_STYLES: {
  id: PopupStyle;
  name: string;
  size: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    id: "spotlight",
    name: "Spotlight Pill",
    size: "368 × 98px",
    desc: "Ultra-slim translucent bar; reply panel expands smoothly only when you ask.",
    icon: <Sparkles className="w-4 h-4" strokeWidth={1.75} />,
  },
  {
    id: "whisper",
    name: "Whisper Bubble",
    size: "340 × 248px",
    desc: "Cozy translucent speech cloud floating right above Rom with trailing dots.",
    icon: <Cloud className="w-4 h-4" strokeWidth={1.75} />,
  },
  {
    id: "card",
    name: "Slim Companion",
    size: "348 × 340px",
    desc: "Compact frosted chat card beside Rom with live multi-monitor pills.",
    icon: <LayoutPanelTop className="w-4 h-4" strokeWidth={1.75} />,
  },
];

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

export const SettingsHubApp: React.FC = () => {
  const [section, setSection] = useState<SettingsSection>("appearance");
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [appVersion, setAppVersion] = useState("1.1.0");
  const [mascotState, setMascotStateLocal] = useState<MascotState>("idle");

  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [modelProgress, setModelProgress] = useState<ModelProgressEvent | null>(null);
  const [activeContext, setActiveContext] = useState<ActiveWindowContext | null>(null);
  const [contextAnchor, setContextAnchor] = useState<ContextAnchor | null>(null);
  const [teamsState, setTeamsState] = useState<TeamsLiveState | null>(null);

  // Sub-views for Memory & Today
  const [memorySub, setMemorySub] = useState<"memory" | "vault">("memory");
  const [todaySub, setTodaySub] = useState<"radar" | "reminders" | "calls" | "recap">("radar");

  // Screen Recall, Second Brain & Reminders state
  const [recallStats, setRecallStats] = useState<ScreenRecallStats | null>(null);
  const [brainStatus, setBrainStatus] = useState<SecondBrainStatus | null>(null);
  const [brainPathDraft, setBrainPathDraft] = useState("");
  const [brainMsg, setBrainMsg] = useState<string | null>(null);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [newRemTitle, setNewRemTitle] = useState("");
  const [newRemMinutes, setNewRemMinutes] = useState("30");
  const [newRemCat, setNewRemCat] = useState<"work" | "personal">("personal");

  // Interactive controls state
  const [previewState, setPreviewState] = useState<MascotState>("idle");
  const [previewTrick, setPreviewTrick] = useState<{ trick: MascotTrick; nonce: number } | null>(null);
  const [customGlbMeta, setCustomGlbMeta] = useState<CustomGlbMeta | null>(() => getCustomGlbMeta());
  const [customGlbErr, setCustomGlbErr] = useState<string | null>(null);
  const [demoCycling, setDemoCycling] = useState(false);
  const [unloading, setUnloading] = useState(false);
  const [newSample, setNewSample] = useState("");
  const [newClient, setNewClient] = useState("");

  // Whisper STT state
  const [sttStatus, setSttStatus] = useState<SttStatus | null>(null);
  const [sttProgress, setSttProgress] = useState<SttProgressEvent | null>(null);

  // Updates state
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpd, setCheckingUpd] = useState(false);
  const [updErr, setUpdErr] = useState<string | null>(null);
  const [updProgress, setUpdProgress] = useState<UpdateProgressEvent | null>(null);
  const [tokenDraft, setTokenDraft] = useState("");

  // Window Inspector
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<WindowInspection | null>(null);

  const refreshDiagnostics = useCallback(async () => {
    const [hw, ol, ctx, anchor, stt, rStats, rems, bStat] = await Promise.all([
      getHardwareProfile(),
      checkOllamaStatus(),
      getActiveContext(),
      getContextAnchor(),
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
    if (anchor) setContextAnchor(anchor);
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
    void getSettings().then(setSettings);
    void getAppVersion().then(setAppVersion);
    void refreshDiagnostics();
    void getModelProgress().then((p) => {
      if (p && (!p.done || p.error)) setModelProgress(p);
    });

    const unlisteners: Array<() => void> = [];
    void onRomEvent<RomSettings>("rom://settings-updated", setSettings).then((u) => unlisteners.push(u));
    void onRomEvent<MascotState>("rom://mascot-state", setMascotStateLocal).then((u) => unlisteners.push(u));
    void onRomEvent<ActiveWindowContext>("rom://active-context", setActiveContext).then((u) => unlisteners.push(u));
    void onRomEvent<ContextAnchor>("rom://context-anchor", setContextAnchor).then((u) => unlisteners.push(u));
    void onRomEvent<TeamsLiveState>("rom://teams-state", setTeamsState).then((u) => unlisteners.push(u));
    void onRomEvent<UpdateInfo>("rom://update-available", setUpdateInfo).then((u) => unlisteners.push(u));
    void onRomEvent<UpdateProgressEvent>("rom://update-progress", setUpdProgress).then((u) => unlisteners.push(u));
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
    void onRomEvent<string>("rom://settings-section", (sec) => {
      if (
        sec === "appearance" ||
        sec === "ai_voice" ||
        sec === "memory" ||
        sec === "today" ||
        sec === "shortcuts" ||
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

  const patch = async (partial: Partial<RomSettings>) => {
    const saved = await updateSettings({ ...settings, ...partial });
    setSettings(saved);
  };

  const selectPreviewState = (st: MascotState) => {
    setDemoCycling(false);
    setPreviewState(st);
    void setMascotState(st, st === "alert" ? 3 : 0);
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
    void patch({
      userStyleSamples: [...settings.userStyleSamples, trimmed].slice(0, 15),
    });
    setNewSample("");
  };

  const addKnownClient = () => {
    const trimmed = newClient.trim();
    if (!trimmed) return;
    if (!settings.knownClients.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      void patch({ knownClients: [...settings.knownClients, trimmed] });
    }
    setNewClient("");
  };

  const theme = getThemeMeta(settings.theme);
  const vars = themeCssVars(theme) as React.CSSProperties;
  const coreSkins = SKIN_REGISTRY.filter((s) => s.packGroup === "core");
  const bonusSkins = SKIN_REGISTRY.filter((s) => s.packGroup === "bonus");

  return (
    <div style={vars} className="w-full h-full p-1 bg-transparent">
      <div
        style={{
          backgroundColor: "var(--rom-bg-window)",
          borderColor: "var(--rom-border-strong)",
          color: "var(--rom-text)",
        }}
        className="w-full h-full flex flex-col rounded-[8px] border shadow-[0_18px_48px_rgba(0,0,0,0.55)] overflow-hidden"
      >
        {/* === SLEEK NATIVE-FEEL TITLE BAR === */}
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
              Rom — Settings & Hub
            </span>
            <span
              data-tauri-drag-region
              style={{ color: "var(--rom-text-muted)" }}
              className="text-[10px] font-mono"
            >
              v{appVersion}
            </span>
            {settings.stealthOnScreenShare && (
              <span
                style={{
                  backgroundColor: "var(--rom-accent-soft)",
                  color: "var(--rom-accent)",
                  borderColor: "var(--rom-border-strong)",
                }}
                className="inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 text-[9px] font-semibold uppercase"
              >
                <EyeOff className="w-2.5 h-2.5" strokeWidth={1.75} />
                Stealth
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {updateInfo?.updateAvailable && (
              <button
                type="button"
                onClick={() => setSection("updates")}
                className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--rom-accent)] text-[var(--rom-accent-fg)] px-2 py-0.5 text-[10px] font-semibold cursor-pointer mr-1"
              >
                <Download className="w-3 h-3" strokeWidth={1.75} />
                v{updateInfo.latestVersion} Ready
              </button>
            )}
            <button
              type="button"
              onClick={() => void minimizeSettingsWindow()}
              title="Minimize"
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => void hideSettingsWindow()}
              title="Close (Esc)"
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-rose-500/20 hover:text-rose-300 transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* === TWO-PANE WINDOWS 11 SETTINGS LAYOUT === */}
        <div className="flex-1 min-h-0 flex">
          {/* Left Navigation Sidebar */}
          <aside
            style={{
              backgroundColor: "var(--rom-bg-header)",
              borderColor: "var(--rom-border)",
            }}
            className="w-[196px] border-r p-3 flex flex-col gap-3 shrink-0"
          >
            {/* Compact Mascot Profile Card */}
            <div
              style={{
                backgroundColor: "var(--rom-bg-panel)",
                borderColor: "var(--rom-border)",
              }}
              className="rounded-[6px] border p-2.5 flex items-center gap-2.5"
            >
              <MascotRenderer
                skin={settings.skin}
                state={mascotState}
                alertCount={3}
                size={38}
                render3d={false}
              />
              <div className="min-w-0 leading-tight">
                <div className="text-xs font-semibold truncate">
                  {SKIN_REGISTRY.find((s) => s.id === settings.skin)?.name ?? "Rom"}
                </div>
                <div
                  style={{ color: "var(--rom-text-muted)" }}
                  className="text-[10px] font-mono truncate"
                >
                  {settings.ollamaModel}
                </div>
              </div>
            </div>

            {/* 6 Clean Sidebar Sections */}
            <nav className="space-y-1 flex-1">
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
                      borderColor: active ? "var(--rom-border-strong)" : "transparent",
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[5px] border text-xs font-medium hover:bg-[var(--rom-bg-hover)] transition cursor-pointer text-left"
                  >
                    <span className="shrink-0">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                    {item.id === "updates" && updateInfo?.updateAvailable && (
                      <span
                        style={{ backgroundColor: "var(--rom-accent)" }}
                        className="ml-auto w-1.5 h-1.5 rounded-full shrink-0"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Quiet Local Privacy Footer */}
            <div
              style={{
                color: "var(--rom-text-muted)",
                borderColor: "var(--rom-border)",
              }}
              className="pt-2.5 border-t text-[10px] leading-relaxed"
            >
              100% local AI · Zero cloud telemetry · Closes independently from the quick popup.
            </div>
          </aside>

          {/* Spacious Right Content Pane */}
          <main className="flex-1 min-w-0 overflow-y-auto rom-scroll p-5 space-y-5 text-xs">
            {/* ==================== 1. APPEARANCE ==================== */}
            {section === "appearance" && (
              <>
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-tight">Appearance & Popup Style</h1>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-xs">
                    Choose how Rom&apos;s everyday interaction popup looks, plus your mascot and color palette.
                  </p>
                </div>

                {/* Interaction Popup Style Picker */}
                <section className="space-y-2">
                  <h2
                    style={{ color: "var(--rom-text-sec)" }}
                    className="text-[11px] font-semibold uppercase tracking-wider"
                  >
                    Everyday Interaction Popup Style
                  </h2>
                  <div className="grid grid-cols-3 gap-2.5">
                    {POPUP_STYLES.map((st) => {
                      const active = (settings.popupStyle || "spotlight") === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => void patch({ popupStyle: st.id })}
                          style={{
                            backgroundColor: active ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                            borderColor: active ? "var(--rom-accent)" : "var(--rom-border)",
                          }}
                          className="rounded-[6px] border p-3 text-left space-y-1.5 hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span style={{ color: active ? "var(--rom-accent)" : "var(--rom-text-sec)" }}>
                              {st.icon}
                            </span>
                            <span
                              style={{ color: "var(--rom-text-muted)" }}
                              className="text-[9px] font-mono"
                            >
                              {st.size}
                            </span>
                          </div>
                          <div className="font-semibold text-xs">{st.name}</div>
                          <p
                            style={{ color: "var(--rom-text-muted)" }}
                            className="text-[10px] leading-snug"
                          >
                            {st.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Color Themes */}
                <section className="space-y-2">
                  <h2
                    style={{ color: "var(--rom-text-sec)" }}
                    className="text-[11px] font-semibold uppercase tracking-wider"
                  >
                    Color Theme (Popup, Settings, Menu & Tray)
                  </h2>
                  <div className="grid grid-cols-3 gap-2">
                    {ROM_THEMES.map((t) => {
                      const active = settings.theme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => void patch({ theme: t.id as ThemeId })}
                          style={{
                            backgroundColor: active ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                            borderColor: active ? "var(--rom-accent)" : "var(--rom-border)",
                          }}
                          className="rounded-[5px] px-3 py-2 border flex items-center gap-2.5 transition cursor-pointer hover:bg-[var(--rom-bg-hover)] text-left"
                        >
                          <span
                            style={{ backgroundColor: t.swatch }}
                            className="w-3.5 h-3.5 rounded-[3px] shrink-0 border border-black/25"
                          />
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold truncate">{t.name}</div>
                            <div
                              style={{ color: "var(--rom-text-muted)" }}
                              className="text-[9px] truncate"
                            >
                              {t.tagline}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Mascot Packs + Live Animation Preview */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2
                      style={{ color: "var(--rom-text-sec)" }}
                      className="text-[11px] font-semibold uppercase tracking-wider"
                    >
                      Mascot Skins (Interactive Preview)
                    </h2>
                    <button
                      type="button"
                      onClick={() => setDemoCycling((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-[4px] px-2.5 py-1 text-[10px] font-semibold border cursor-pointer ${
                        demoCycling
                          ? "bg-amber-400/20 border-amber-400/45 text-amber-200"
                          : "bg-[var(--rom-accent-soft)] border-[var(--rom-border-strong)] text-[var(--rom-accent)]"
                      }`}
                    >
                      {demoCycling ? <Square className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
                      {demoCycling ? "Stop Demo" : "Preview All States"}
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {PREVIEW_STATES.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => selectPreviewState(st.id)}
                        className={`px-2 py-0.5 rounded-[4px] text-[10px] font-medium transition cursor-pointer ${
                          previewState === st.id
                            ? "bg-[var(--rom-accent-soft)] text-[var(--rom-accent)] border border-[var(--rom-border-strong)]"
                            : "bg-[var(--rom-bg-panel)] text-[var(--rom-text-muted)] hover:text-[var(--rom-text)] border border-transparent"
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  {/* Live Interactive 3D Showcase Stage (Drag to Spin 360° · Move Mouse to Turn Body!) */}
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
                        alertCount={3}
                        size={132}
                        trickSignal={previewTrick}
                        render3d
                        orbitDrag
                        interactive
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div>
                        <div className="text-xs font-semibold flex items-center gap-2">
                          <span>
                            {customGlbMeta
                              ? `Custom 3D Model: ${customGlbMeta.name}`
                              : `${SKIN_REGISTRY.find((s) => s.id === settings.skin)?.name ?? "Rom"} — Rigged 3D Model`}
                          </span>
                        </div>
                        <p style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                          Move your mouse left/right to turn the character&apos;s head &amp; body, drag to spin 360° (double-click to reset), or import any custom `.vrm` or `.glb` avatar.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            { id: "spin360", label: "360° Spin" },
                            { id: "flip360", label: "360° Flip" },
                            { id: "dance", label: "Dance" },
                            { id: "stretch", label: "Stretch" },
                            { id: "peek", label: "Peek" },
                          ] as const
                        ).map((tr) => (
                          <button
                            key={tr.id}
                            type="button"
                            onClick={() => {
                              setPreviewTrick({ trick: tr.id, nonce: Date.now() });
                              void triggerMascotTrick(tr.id);
                            }}
                            className="rom-btn px-2 py-1 text-[10px] font-medium hover:text-[var(--rom-accent)] cursor-pointer"
                          >
                            {tr.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            void showScreenOverlay({
                              durationMs: 5500,
                              items: [
                                {
                                  kind: "ring",
                                  x: 0.5,
                                  y: 0.45,
                                  radius: 54,
                                  label: "Rom JARVIS On-Screen HUD",
                                  color: "#3ce8ff",
                                },
                                {
                                  kind: "arrow",
                                  x: 0.34,
                                  y: 0.33,
                                  x2: 0.46,
                                  y2: 0.43,
                                  label: "Click-through visual callout",
                                  color: "#5ef2c0",
                                },
                              ],
                            })
                          }
                          className="rom-btn px-2 py-1 text-[10px] font-medium hover:text-[var(--rom-accent)] cursor-pointer"
                        >
                          Test HUD Overlay
                        </button>
                        <label className="rom-btn px-2 py-1 text-[10px] font-medium inline-flex items-center gap-1 hover:text-[var(--rom-accent)] cursor-pointer">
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
                            className="rom-btn px-2 py-1 text-[10px] font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
                          >
                            Reset Built-in
                          </button>
                        )}
                      </div>
                      {customGlbErr && (
                        <div className="text-[10px] text-rose-400">{customGlbErr}</div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {[...coreSkins, ...bonusSkins].map((skin) => {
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
                          className="rounded-[6px] p-2.5 border text-left transition flex items-center gap-2.5 cursor-pointer hover:bg-[var(--rom-bg-hover)]"
                        >
                          <MascotRenderer
                            skin={skin.id}
                            state={previewState}
                            alertCount={3}
                            size={44}
                            render3d={false}
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-xs truncate">{skin.name}</div>
                            <div
                              style={{ color: "var(--rom-text-muted)" }}
                              className="text-[10px] truncate"
                            >
                              {skin.subtitle}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Size, Visibility & Thought-Cloud */}
                <section className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-semibold">Mascot Size ({settings.mascotSize}px)</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Scales cleanly on 125%–175% High-DPI monitors
                      </div>
                    </div>
                    <input
                      type="range"
                      min={64}
                      max={200}
                      step={8}
                      value={settings.mascotSize}
                      onChange={(e) => void patch({ mascotSize: Number(e.target.value) })}
                      className="w-40 accent-emerald-400 cursor-pointer"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-2.5 border-t border-[var(--rom-border)]">
                    <div>
                      <div className="font-semibold">Visibility Mode</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Keep Rom docked on screen, auto-peek only on alerts, or hide in tray
                      </div>
                    </div>
                    <select
                      value={settings.visibilityMode}
                      onChange={(e) => void patch({ visibilityMode: e.target.value as VisibilityMode })}
                      className="rom-input px-2.5 py-1.5 text-xs"
                    >
                      <option value="always">Always Visible</option>
                      <option value="auto_peek">Auto-Peek (Focus Friendly)</option>
                      <option value="hidden">Hidden in Tray</option>
                    </select>
                  </div>

                  <label className="flex items-center justify-between gap-4 pt-2.5 border-t border-[var(--rom-border)] cursor-pointer">
                    <div>
                      <div className="font-semibold">Quiet Thought-Cloud Hints</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Float a gentle translucent bubble above Rom on error/long copies (fades in 7s, never steals focus)
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.doubleCopyEnabled}
                      onChange={(e) => void patch({ doubleCopyEnabled: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer shrink-0"
                    />
                  </label>
                </section>
              </>
            )}

            {/* ==================== 2. AI & VOICE ==================== */}
            {section === "ai_voice" && (
              <>
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-tight">Local AI Engine & Voice</h1>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-xs">
                    100% local Hugging Face models with automatic RAM reclamation + accent-resilient Whisper transcription.
                  </p>
                </div>

                {/* Local LLM Engine Card */}
                <section className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <Cpu className="w-4 h-4" style={{ color: "var(--rom-accent)" }} />
                      Built-in Local AI (Hugging Face · Zero Ollama)
                    </span>
                    <button
                      type="button"
                      onClick={() => void refreshDiagnostics()}
                      style={{ color: "var(--rom-accent)" }}
                      className="inline-flex items-center gap-1 text-[11px] hover:underline cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Refresh
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void patch({ aiBackend: "builtin_llama" })}
                      style={{
                        backgroundColor:
                          settings.aiBackend === "builtin_llama" ? "var(--rom-accent-soft)" : "var(--rom-bg-input)",
                        borderColor:
                          settings.aiBackend === "builtin_llama" ? "var(--rom-accent)" : "var(--rom-border)",
                        color:
                          settings.aiBackend === "builtin_llama" ? "var(--rom-accent)" : "var(--rom-text-muted)",
                      }}
                      className="rounded-[5px] py-2 px-3 text-xs font-semibold border cursor-pointer"
                    >
                      Built-in Engine (No Ollama)
                    </button>
                    <button
                      type="button"
                      onClick={() => void patch({ aiBackend: "external_ollama" })}
                      style={{
                        backgroundColor:
                          settings.aiBackend === "external_ollama" ? "var(--rom-accent-soft)" : "var(--rom-bg-input)",
                        borderColor:
                          settings.aiBackend === "external_ollama" ? "var(--rom-accent)" : "var(--rom-border)",
                        color:
                          settings.aiBackend === "external_ollama" ? "var(--rom-accent)" : "var(--rom-text-muted)",
                      }}
                      className="rounded-[5px] py-2 px-3 text-xs font-semibold border cursor-pointer"
                    >
                      External Ollama (Optional)
                    </button>
                  </div>

                  {hardware && (
                    <div
                      style={{ backgroundColor: "var(--rom-bg-input)", borderColor: "var(--rom-border)" }}
                      className="rounded-[5px] border p-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="text-[11px]" style={{ color: "var(--rom-text-sec)" }}>
                        {hardware.recommendedReason}
                      </div>
                      <span className="font-mono text-xs font-semibold shrink-0" style={{ color: "var(--rom-accent)" }}>
                        {hardware.availableRamGb} / {hardware.totalRamGb} GB free
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2.5">
                    <label className="space-y-1 col-span-2">
                      <span className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                        Active Model
                      </span>
                      <select
                        value={settings.ollamaModel}
                        onChange={(e) => {
                          const chosen = e.target.value;
                          void patch({ ollamaModel: chosen });
                          if (!ollama?.installedModels.some((m) => m.startsWith(chosen))) {
                            void pullLocalModel(chosen);
                          }
                        }}
                        className="rom-input w-full px-2.5 py-1.5 text-xs"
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
                      <span className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                        Idle RAM Unload
                      </span>
                      <select
                        value={settings.ollamaKeepAlive}
                        onChange={(e) => void patch({ ollamaKeepAlive: e.target.value })}
                        className="rom-input w-full px-2.5 py-1.5 text-xs"
                      >
                        <option value="1m">1 min (Ultra-lean)</option>
                        <option value="3m">3 min (Recommended)</option>
                        <option value="5m">5 min</option>
                        <option value="0">Unload immediately</option>
                      </select>
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div>
                      <div className="font-medium">Low-RAM Guardrail (Cold Start Only)</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Skipped automatically once your model is already warm in memory
                      </div>
                    </div>
                    <select
                      value={String(settings.ramGuardrailMinFreeGb)}
                      onChange={(e) => void patch({ ramGuardrailMinFreeGb: Number(e.target.value) })}
                      className="rom-input px-2.5 py-1.5 text-xs"
                    >
                      <option value="0">Off (Always Run)</option>
                      <option value="1">1.0 GB Free (Recommended)</option>
                      <option value="1.5">1.5 GB Free</option>
                      <option value="2.5">2.5 GB Free (Strict)</option>
                    </select>
                  </div>

                  <label className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--rom-border)] cursor-pointer">
                    <div>
                      <div className="font-medium">Auto Live Web Search</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Automatically searches the web for error codes, KBs, CVEs, docs &amp; current info (redacts secrets first)
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoWebSearch}
                      onChange={(e) => void patch({ autoWebSearch: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer shrink-0"
                    />
                  </label>

                  {modelProgress && !modelProgress.done && !modelProgress.error && (
                    <div className="space-y-1 pt-1">
                      <div className="flex justify-between text-[10px]">
                        <span>{modelProgress.status}</span>
                        <span className="font-mono" style={{ color: "var(--rom-accent)" }}>
                          {modelProgress.percent}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-[2px] bg-[var(--rom-bg-input)] overflow-hidden">
                        <div
                          style={{
                            width: `${modelProgress.percent}%`,
                            backgroundColor: "var(--rom-accent)",
                          }}
                          className="h-full transition-all duration-200"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--rom-border)] flex-wrap">
                    <span className="text-[11px]" style={{ color: "var(--rom-text-muted)" }}>
                      Status:{" "}
                      {ollama?.activeModelInstalled ? (
                        <span className="text-emerald-300 font-medium">
                          Ready ({settings.ollamaModel})
                        </span>
                      ) : modelProgress?.error ? (
                        <span className="text-rose-300 font-medium">{modelProgress.error}</span>
                      ) : (
                        <span className="text-amber-300 font-medium">
                          {ollama?.error ?? `Not downloaded yet (${settings.ollamaModel})`}
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-2">
                      {!ollama?.activeModelInstalled && (
                        <button
                          type="button"
                          onClick={() => void autoSetupLocalAi(settings.ollamaModel)}
                          className="rom-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          {modelProgress?.error ? "Retry Download" : "Download from HF"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={unloading}
                        onClick={async () => {
                          setUnloading(true);
                          try {
                            await unloadOllamaModel();
                            await refreshDiagnostics();
                          } finally {
                            setUnloading(false);
                          }
                        }}
                        className="rom-btn inline-flex items-center gap-1 px-2.5 py-1 text-[11px] cursor-pointer"
                      >
                        <HardDrive className="w-3 h-3" style={{ color: "var(--rom-accent)" }} />
                        {unloading ? "Freeing..." : "Free RAM Now"}
                      </button>
                    </div>
                  </div>
                </section>

                {/* Accent-Resilient Whisper STT + Voice + Style */}
                <section className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <Mic className="w-4 h-4" style={{ color: "var(--rom-accent)" }} />
                    Accent-Resilient Speech Recognition (Whisper AI)
                  </div>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                    Local multilingual Whisper AI + your Memory glossary handles diverse accents & MSP jargon cleanly (audio wiped right after transcription).
                  </p>

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                        Speech Engine
                      </span>
                      <select
                        value={settings.sttBackend}
                        onChange={(e) =>
                          void patch({ sttBackend: e.target.value as "whisper_builtin" | "windows_native" })
                        }
                        className="rom-input w-full px-2.5 py-1.5 text-xs"
                      >
                        <option value="whisper_builtin">Whisper AI (Best for Accents)</option>
                        <option value="windows_native">Windows Built-in Speech</option>
                      </select>
                    </label>

                    {settings.sttBackend === "whisper_builtin" ? (
                      <label className="space-y-1">
                        <span className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                          Accent / Language Mode
                        </span>
                        <select
                          value={settings.sttLanguage}
                          onChange={(e) =>
                            void patch({ sttLanguage: e.target.value as "auto" | "en" | "translate" })
                          }
                          className="rom-input w-full px-2.5 py-1.5 text-xs"
                        >
                          <option value="auto">Auto-Detect (All Accents)</option>
                          <option value="en">English (All Global Accents)</option>
                          <option value="translate">Any Language -&gt; English</option>
                        </select>
                      </label>
                    ) : (
                      <label className="space-y-1">
                        <span className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                          Windows Accent Locale
                        </span>
                        <select
                          value={settings.sttWindowsLocale}
                          onChange={(e) => void patch({ sttWindowsLocale: e.target.value })}
                          className="rom-input w-full px-2.5 py-1.5 text-xs"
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
                      <div className="flex items-center gap-2">
                        <select
                          value={settings.sttWhisperModel}
                          onChange={(e) =>
                            void patch({ sttWhisperModel: e.target.value as "small-q5_1" | "base-q5_1" })
                          }
                          className="rom-input flex-1 px-2.5 py-1.5 text-xs"
                        >
                          <option value="small-q5_1">Whisper Small (~181 MB — Best for Heavy Accents)</option>
                          <option value="base-q5_1">Whisper Base (~57 MB — Ultra-Fast CPU)</option>
                        </select>
                        {sttStatus?.whisperBinaryInstalled && sttStatus?.whisperModelInstalled ? (
                          <span className="text-[11px] font-semibold text-emerald-300 shrink-0 px-2">
                            Whisper Ready
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={sttStatus?.downloading}
                            onClick={() => void installWhisperStt(settings.sttWhisperModel)}
                            className="rom-btn-primary inline-flex items-center gap-1 px-3 py-1.5 text-[11px] shrink-0 cursor-pointer disabled:opacity-50"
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
                          <div className="text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                            {sttProgress.status} ({sttProgress.percent}%)
                          </div>
                        </div>
                      )}
                      {sttProgress?.error && (
                        <div className="text-[11px] text-rose-300">{sttProgress.error}</div>
                      )}
                    </div>
                  )}

                  <label className="flex items-center justify-between pt-2.5 border-t border-[var(--rom-border)] cursor-pointer">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Volume2 className="w-4 h-4" style={{ color: "var(--rom-accent)" }} />
                      Local Voice Output (Auto-Mutes on Teams Calls)
                    </span>
                    <input
                      type="checkbox"
                      checked={settings.voiceEnabled}
                      onChange={(e) => void patch({ voiceEnabled: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer"
                    />
                  </label>

                  <div className="space-y-2 pt-2.5 border-t border-[var(--rom-border)]">
                    <div className="font-medium">
                      &ldquo;Sounds Like Me&rdquo; Ticket Reply Samples ({settings.userStyleSamples.length}/15)
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={newSample}
                        onChange={(e) => setNewSample(e.target.value)}
                        placeholder="Paste one real past ticket reply so Rom matches your tone..."
                        className="rom-input flex-1 px-2.5 py-1.5 text-xs select-text"
                      />
                      <button
                        type="button"
                        onClick={addStyleSample}
                        className="rom-btn-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    </div>
                    {settings.userStyleSamples.length > 0 && (
                      <div className="space-y-1 max-h-28 overflow-y-auto rom-scroll">
                        {settings.userStyleSamples.map((sample, idx) => (
                          <div
                            key={idx}
                            style={{ backgroundColor: "var(--rom-bg-input)" }}
                            className="flex items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="truncate">{sample}</span>
                            <button
                              type="button"
                              onClick={() =>
                                void patch({
                                  userStyleSamples: settings.userStyleSamples.filter((_, i) => i !== idx),
                                })
                              }
                              className="text-[var(--rom-text-muted)] hover:text-rose-300 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}

            {/* ==================== 3. MEMORY & VAULT ==================== */}
            {section === "memory" && (
              <>
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <h1 className="text-base font-semibold tracking-tight">Long-Term Memory & Fix Vault</h1>
                    <p style={{ color: "var(--rom-text-muted)" }} className="text-xs">
                      Everything Rom learns about your workflow, client environments, speech terms, and verified fixes.
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setMemorySub("memory")}
                      style={{
                        backgroundColor: memorySub === "memory" ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                        borderColor: memorySub === "memory" ? "var(--rom-accent)" : "var(--rom-border)",
                        color: memorySub === "memory" ? "var(--rom-accent)" : "var(--rom-text-sec)",
                      }}
                      className="inline-flex items-center gap-1.5 rounded-[5px] border px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      <Brain className="w-3.5 h-3.5" />
                      Memory
                    </button>
                    <button
                      type="button"
                      onClick={() => setMemorySub("vault")}
                      style={{
                        backgroundColor: memorySub === "vault" ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                        borderColor: memorySub === "vault" ? "var(--rom-accent)" : "var(--rom-border)",
                        color: memorySub === "vault" ? "var(--rom-accent)" : "var(--rom-text-sec)",
                      }}
                      className="inline-flex items-center gap-1.5 rounded-[5px] border px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      Fix Vault
                    </button>
                  </div>
                </div>

                {memorySub === "memory" ? (
                  <div className="space-y-4">
                    <div className="rom-panel p-3 grid grid-cols-2 gap-3">
                      <label className="flex items-center justify-between gap-2 cursor-pointer">
                        <span className="text-[11px]">Recall memories automatically in chat</span>
                        <input
                          type="checkbox"
                          checked={settings.memoryEnabled}
                          onChange={(e) => void patch({ memoryEnabled: e.target.checked })}
                          className="accent-emerald-400 w-4 h-4 cursor-pointer shrink-0"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2 cursor-pointer">
                        <span className="text-[11px]">Auto-learn preferences &amp; fixes</span>
                        <input
                          type="checkbox"
                          checked={settings.memoryAutoLearn}
                          onChange={(e) => void patch({ memoryAutoLearn: e.target.checked })}
                          className="accent-emerald-400 w-4 h-4 cursor-pointer shrink-0"
                        />
                      </label>
                    </div>

                    {/* Second Brain Structured Folder Memory */}
                    <div className="rom-panel p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold">
                            Second Brain Folder (`AGENTS.md`, `_context/`, read-only `_raw/`)
                          </div>
                          <p style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                            Grounds every built-in local AI answer in your personal notes folder (works with Obsidian vaults). `_raw/` is strictly read-only in Rust.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={settings.secondBrainEnabled}
                          onChange={(e) => void patch({ secondBrainEnabled: e.target.checked })}
                          className="accent-emerald-400 w-4 h-4 cursor-pointer shrink-0"
                        />
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={brainPathDraft}
                          onChange={(e) => setBrainPathDraft(e.target.value)}
                          placeholder="C:\Users\You\RomBrain"
                          className="rom-input flex-1 px-2.5 py-1.5 text-[11px] font-mono"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            setBrainMsg(null);
                            try {
                              const st = await initSecondBrain(brainPathDraft);
                              setBrainStatus(st);
                              await patch({ secondBrainPath: st.rootPath, secondBrainEnabled: true });
                              setBrainMsg("Second Brain folder ready!");
                            } catch (err) {
                              setBrainMsg(String(err));
                            }
                          }}
                          className="rom-btn px-2.5 py-1.5 text-[10px] font-semibold hover:text-[var(--rom-accent)] cursor-pointer shrink-0"
                        >
                          {brainStatus?.initialized ? "Apply / Sync" : "Initialize Folder"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void openSecondBrainFolder()}
                          className="rom-btn px-2.5 py-1.5 text-[10px] font-medium hover:text-[var(--rom-accent)] cursor-pointer shrink-0"
                        >
                          Open Folder
                        </button>
                      </div>

                      {brainStatus && (
                        <div className="flex flex-wrap items-center gap-2 text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                          <span>AGENTS.md: {brainStatus.hasAgentsMd ? "Active" : "Not created"}</span>
                          <span>· _context: {brainStatus.contextFiles}</span>
                          <span>· _raw (read-only): {brainStatus.rawFiles}</span>
                          <span>· _research: {brainStatus.researchFiles}</span>
                          <span>· projects: {brainStatus.projectFiles}</span>
                        </div>
                      )}
                      {brainMsg && (
                        <div className="text-[10px] text-emerald-300">{brainMsg}</div>
                      )}
                    </div>

                    <MemoryPanel activeClient={activeContext?.detectedClient ?? null} />
                  </div>
                ) : (
                  <VaultTab initialSubTab="fixes" />
                )}
              </>
            )}

            {/* ==================== 4. TODAY & CALLS ==================== */}
            {section === "today" && (
              <>
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <h1 className="text-base font-semibold tracking-tight">Today, Calls &amp; Queue Tools</h1>
                    <p style={{ color: "var(--rom-text-muted)" }} className="text-xs">
                      Your top priorities, Teams call notes, end-of-day Halo time recap, and pinned queue OCR.
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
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
                        className="inline-flex items-center gap-1.5 rounded-[5px] border px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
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
                    contextAnchor={contextAnchor}
                    teamsState={teamsState}
                    onClearAnchor={() => setContextAnchor(null)}
                    onJumpToCalls={() => setTodaySub("calls")}
                  />
                ) : todaySub === "reminders" ? (
                  <section className="rom-panel p-3.5 space-y-3">
                    <div className="flex gap-1.5">
                      <input
                        value={newRemTitle}
                        onChange={(e) => setNewRemTitle(e.target.value)}
                        placeholder="Add a work or personal reminder..."
                        className="rom-input flex-1 px-2.5 py-1.5 text-xs select-text"
                      />
                      <select
                        value={newRemMinutes}
                        onChange={(e) => setNewRemMinutes(e.target.value)}
                        className="rom-input px-2 py-1.5 text-xs"
                      >
                        <option value="15">In 15m</option>
                        <option value="30">In 30m</option>
                        <option value="60">In 1 hr</option>
                        <option value="180">In 3 hrs</option>
                        <option value="1440">Tomorrow</option>
                      </select>
                      <select
                        value={newRemCat}
                        onChange={(e) => setNewRemCat(e.target.value as "work" | "personal")}
                        className="rom-input px-2 py-1.5 text-xs"
                      >
                        <option value="personal">Personal</option>
                        <option value="work">Work</option>
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!newRemTitle.trim()) return;
                          const d = new Date(Date.now() + Number(newRemMinutes) * 60000);
                          const pad = (n: number) => String(n).padStart(2, "0");
                          const dueAt = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
                          await addReminder({ title: newRemTitle.trim(), category: newRemCat, dueAt });
                          setNewRemTitle("");
                          setReminders(await listReminders(false));
                        }}
                        className="rom-btn-primary px-3 py-1.5 text-xs cursor-pointer"
                      >
                        Add
                      </button>
                    </div>

                    {reminders.length === 0 ? (
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-xs py-4 text-center">
                        No active reminders. You can also just tell Rom &ldquo;remind me at 5pm to...&rdquo;
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {reminders.map((r) => (
                          <div
                            key={r.id}
                            style={{ backgroundColor: "var(--rom-bg-input)", borderColor: "var(--rom-border)" }}
                            className="rounded-[5px] border px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  style={{ backgroundColor: "var(--rom-accent-soft)", color: "var(--rom-accent)" }}
                                  className="rounded-[3px] px-1.5 py-0.5 text-[9px] font-bold uppercase"
                                >
                                  {r.category}
                                </span>
                                <span className="font-mono text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                                  {r.dueAt}
                                </span>
                              </div>
                              <div className="text-xs font-medium truncate mt-0.5">{r.title}</div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={async () => {
                                  await snoozeReminder(r.id, 15);
                                  setReminders(await listReminders(false));
                                }}
                                className="rom-btn px-2 py-1 text-[10px] cursor-pointer"
                              >
                                +15m
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await completeReminder(r.id, true);
                                  setReminders(await listReminders(false));
                                }}
                                className="rom-btn-primary px-2 py-1 text-[10px] cursor-pointer"
                              >
                                Done
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteReminder(r.id);
                                  setReminders(await listReminders(false));
                                }}
                                className="p-1 text-[var(--rom-text-muted)] hover:text-rose-300 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                ) : (
                  <VaultTab initialSubTab={todaySub} />
                )}

                {/* Queue OCR & Window Inspector */}
                <section className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <ScanSearch className="w-4 h-4 text-cyan-300 shrink-0" />
                      <div>
                        <div className="font-semibold">Pinned Halo Queue WinRT OCR</div>
                        <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                          {settings.pinnedOcrZone
                            ? `Pinned (${settings.pinnedOcrZone.width}×${settings.pinnedOcrZone.height}) — watches for New / Customer Replied / SLA`
                            : "Pin your Halo queue region on any monitor (<30 MB RAM, 0% GPU)"}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void startRegionSnip("pin_ocr")}
                      className="rom-btn px-3 py-1.5 text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      {settings.pinnedOcrZone ? "Re-Pin Zone" : "Pin Zone"}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-[var(--rom-border)]">
                    <div className="flex items-center gap-2.5">
                      <Crosshair className="w-4 h-4 shrink-0" style={{ color: "var(--rom-accent)" }} />
                      <div>
                        <div className="font-semibold">Inspect Cordon / Teams Window</div>
                        <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                          Click, then focus Cordon for 3s to verify client &amp; ticket parsing
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={inspecting}
                      onClick={async () => {
                        setInspecting(true);
                        try {
                          setInspection(await inspectTargetWindow(3000));
                        } finally {
                          setInspecting(false);
                        }
                      }}
                      className="rom-btn px-3 py-1.5 text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      {inspecting ? "Focus window (3s)..." : "Inspect (3s)"}
                    </button>
                  </div>

                  {inspection && (
                    <div
                      style={{ backgroundColor: "var(--rom-bg-input)", borderColor: "var(--rom-border)" }}
                      className="rounded-[4px] border p-2.5 text-[11px] space-y-0.5 select-text"
                    >
                      <div><strong>Process:</strong> {inspection.appName}</div>
                      <div className="truncate"><strong>Title:</strong> {inspection.windowTitle}</div>
                      <div>
                        <strong>Detected:</strong> Client={inspection.detectedClient ?? "none"} · Ticket={inspection.detectedTicket ?? "none"}
                      </div>
                    </div>
                  )}
                </section>
              </>
            )}

            {/* ==================== 5. SHORTCUTS ==================== */}
            {section === "shortcuts" && (
              <>
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5">
                    <h1 className="text-base font-semibold tracking-tight">Custom Keyboard Shortcuts</h1>
                    <p style={{ color: "var(--rom-text-muted)" }} className="text-xs">
                      Click any box and press your preferred key combo. Changes take effect immediately and avoid RMM/RDP conflicts.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void patch({
                        toggleHotkey: "Ctrl+Shift+Space",
                        askHotkey: "Ctrl+Shift+K",
                        snipHotkey: "Ctrl+Alt+S",
                        brainDumpHotkey: "Ctrl+Alt+V",
                      })
                    }
                    className="rom-btn px-2.5 py-1.5 text-[11px] cursor-pointer shrink-0"
                  >
                    Reset Defaults
                  </button>
                </div>

                <section className="rom-panel p-3.5 divide-y divide-[var(--rom-border)]">
                  <ShortcutRecorder
                    label="Quick Ask Bar"
                    description="Pop open Rom's compact interaction bar & focus input"
                    value={settings.askHotkey}
                    onChange={(v) => void patch({ askHotkey: v })}
                  />
                  <ShortcutRecorder
                    label="Screen Snip Vision"
                    description="Drag a box on any monitor for instant local Vision analysis"
                    value={settings.snipHotkey}
                    onChange={(v) => void patch({ snipHotkey: v })}
                  />
                  <ShortcutRecorder
                    label="Voice Ask"
                    description="Open the quick bar and start listening with Whisper AI"
                    value={settings.brainDumpHotkey}
                    onChange={(v) => void patch({ brainDumpHotkey: v })}
                  />
                  <ShortcutRecorder
                    label="Show / Hide Rom"
                    description="Toggle Rom in and out of the Windows system tray"
                    value={settings.toggleHotkey}
                    onChange={(v) => void patch({ toggleHotkey: v })}
                  />
                </section>

                <section className="rom-panel p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <MessageSquare className="w-4 h-4" style={{ color: "var(--rom-accent)" }} />
                    Natural Commands You Can Type or Speak Anytime
                  </div>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                    No buttons needed — just type or speak naturally in the compact popup:
                  </p>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    {[
                      ['"check my emails" / "unread emails"', "Reads Classic Outlook & offers drafts"],
                      ['"review my halo tickets"', "Scans your Halo monitor & triages queue"],
                      ['"look at my screen" / "look at monitor 2"', "Captures & explains that screen"],
                      ['"move to monitor 3"', "Moves Rom onto that display"],
                      ['"draft a reply: ..."', "Writes a human reply & opens Outlook draft"],
                      ['"step by step fix: ..."', "Runs 1-step Safe-Run troubleshooter"],
                      ['"remember that ..."', "Saves permanently to Rom's Memory"],
                      ['"search ..." / "open teams" / "my ip"', "Live web search, apps & diagnostics"],
                    ].map(([cmd, desc]) => (
                      <div
                        key={cmd}
                        style={{ backgroundColor: "var(--rom-bg-input)", borderColor: "var(--rom-border)" }}
                        className="rounded-[4px] border px-2.5 py-2 space-y-0.5"
                      >
                        <div className="font-mono text-[10px]" style={{ color: "var(--rom-accent)" }}>
                          {cmd}
                        </div>
                        <div style={{ color: "var(--rom-text-sec)" }} className="text-[10px]">
                          {desc}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}

            {/* ==================== 6. UPDATES & PRIVACY ==================== */}
            {section === "updates" && (
              <>
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-tight">Updates &amp; Privacy Guardrails</h1>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-xs">
                    Keep Rom updated automatically from GitHub Releases and protect client data during screen shares.
                  </p>
                </div>

                {/* Auto-Updater */}
                <section className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <Download className="w-4 h-4 shrink-0" style={{ color: "var(--rom-accent)" }} />
                      <div>
                        <div className="font-semibold">
                          In-App Auto-Updater{" "}
                          <span className="font-mono text-[10px]" style={{ color: "var(--rom-text-muted)" }}>
                            (v{updateInfo?.currentVersion ?? appVersion})
                          </span>
                        </div>
                        <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                          Verifies SHA-256 checksums before upgrading from d1same/rom
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={checkingUpd}
                      onClick={() => void runUpdateCheck()}
                      className="rom-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${checkingUpd ? "animate-spin" : ""}`} />
                      {checkingUpd ? "Checking..." : "Check Now"}
                    </button>
                  </div>

                  {updateInfo && (
                    <div
                      style={{ backgroundColor: "var(--rom-bg-input)", borderColor: "var(--rom-border)" }}
                      className="rounded-[5px] border p-3 space-y-2"
                    >
                      {updateInfo.updateAvailable ? (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-emerald-300">
                              New Update Ready: v{updateInfo.latestVersion}
                            </span>
                            <button
                              type="button"
                              disabled={Boolean(updProgress)}
                              onClick={() => void runInstallUpdate()}
                              className="rom-btn-primary px-3 py-1 text-[11px] cursor-pointer"
                            >
                              Update &amp; Restart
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
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: "var(--rom-text-sec)" }} className="text-[11px]">
                            {updateInfo.needsTokenHint
                              ? updateInfo.releaseNotes
                              : `You're up to date (v${updateInfo.currentVersion}). Auto-checks every hour!`}
                          </span>
                          <button
                            type="button"
                            onClick={() => void openExternalUrl("https://github.com/d1same/rom/releases/latest")}
                            className="rom-btn px-2 py-1 text-[10px] cursor-pointer shrink-0"
                          >
                            Releases
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    {settings.githubUpdateToken === "__ROM_DPAPI_SAVED__" ? (
                      <div
                        style={{ backgroundColor: "var(--rom-bg-input)", borderColor: "var(--rom-border)" }}
                        className="flex-1 flex items-center justify-between rounded-[4px] border px-2.5 py-1.5 text-[11px] text-emerald-300"
                      >
                        <span>Optional GitHub PAT encrypted with Windows DPAPI</span>
                        <button
                          type="button"
                          onClick={() => {
                            setTokenDraft("");
                            void patch({ githubUpdateToken: "" });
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
                          placeholder="Optional GitHub token (public repos work with no token)"
                          className="rom-input flex-1 px-2.5 py-1.5 text-[11px] select-text"
                        />
                        <button
                          type="button"
                          disabled={!tokenDraft.trim()}
                          onClick={async () => {
                            const trimmed = tokenDraft.trim();
                            if (!trimmed) return;
                            await patch({ githubUpdateToken: trimmed });
                            setTokenDraft("");
                            await runUpdateCheck();
                          }}
                          className="rom-btn-primary px-3 py-1.5 text-[11px] disabled:opacity-45 cursor-pointer shrink-0"
                        >
                          Save &amp; Check
                        </button>
                      </>
                    )}
                  </div>
                  {updErr && <div className="text-[11px] text-rose-300">{updErr}</div>}
                </section>

                {/* Stealth on Screen Share & Local Screen Recall Privacy */}
                <section className="rom-panel p-3.5 space-y-3">
                  <label className="flex items-center justify-between gap-4 cursor-pointer">
                    <div className="flex items-center gap-2.5">
                      <EyeOff className="w-4 h-4 shrink-0" style={{ color: "var(--rom-accent)" }} />
                      <div>
                        <div className="font-semibold">Stealth on Screen Share</div>
                        <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                          Hides Rom, the interaction popup, and Settings from Teams / Take Control capture (WDA_EXCLUDEFROMCAPTURE)
                        </div>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.stealthOnScreenShare}
                      onChange={(e) => void patch({ stealthOnScreenShare: e.target.checked })}
                      className="accent-emerald-400 w-4 h-4 cursor-pointer shrink-0"
                    />
                  </label>

                  <div className="pt-2.5 border-t border-[var(--rom-border)] space-y-2">
                    <label className="flex items-center justify-between gap-4 cursor-pointer">
                      <div>
                        <div className="font-semibold">
                          Local Screen Recall ({recallStats?.totalSnapshots ?? 0} snapshots indexed)
                        </div>
                        <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                          Quietly remembers what you saw across apps (100% local SQLite, auto-pauses on password managers, banking &amp; Incognito)
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.screenRecallEnabled}
                        onChange={(e) => void patch({ screenRecallEnabled: e.target.checked })}
                        className="accent-emerald-400 w-4 h-4 cursor-pointer shrink-0"
                      />
                    </label>
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={String(settings.screenRecallDays || 7)}
                        onChange={(e) => void patch({ screenRecallDays: Number(e.target.value) })}
                        className="rom-input px-2.5 py-1 text-[11px]"
                      >
                        <option value="3">Keep 3 days</option>
                        <option value="7">Keep 7 days (Default)</option>
                        <option value="14">Keep 14 days</option>
                        <option value="30">Keep 30 days</option>
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          await clearScreenRecall();
                          setRecallStats(await getScreenRecallStats());
                        }}
                        className="rom-btn px-2.5 py-1 text-[11px] hover:text-rose-300 cursor-pointer"
                      >
                        Clear Recall History
                      </button>
                    </div>
                  </div>
                </section>

                {/* Wrong-Client / Tenant Guardrail */}
                <section className="rom-panel p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <Shield className="w-4 h-4 text-rose-300" />
                    Wrong-Client / Tenant Guardrail ({settings.knownClients.length})
                  </div>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                    Add client names so Rom warns immediately if a drafted Halo reply mentions Client A while you&apos;re working on Client B.
                  </p>
                  <div className="flex gap-1.5">
                    <input
                      value={newClient}
                      onChange={(e) => setNewClient(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addKnownClient();
                        }
                      }}
                      placeholder="e.g. Contoso, Fabrikam, Northwind..."
                      className="rom-input flex-1 px-2.5 py-1.5 text-xs select-text"
                    />
                    <button
                      type="button"
                      onClick={addKnownClient}
                      className="rom-btn-primary px-3 py-1.5 text-xs cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                  {settings.knownClients.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {settings.knownClients.map((c) => (
                        <span
                          key={c}
                          style={{ backgroundColor: "var(--rom-bg-input)", borderColor: "var(--rom-border-strong)" }}
                          className="inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-[11px]"
                        >
                          {c}
                          <button
                            type="button"
                            onClick={() =>
                              void patch({ knownClients: settings.knownClients.filter((x) => x !== c) })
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
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
};
