import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Brain,
  ChevronDown,
  Clock,
  Download,
  ExternalLink,
  FolderOpen,
  Minus,
  Plus,
  RefreshCw,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import type {
  ActiveWindowContext,
  GeminiModelOption,
  HardwareProfile,
  LanModelOption,
  MascotState,
  ModelProgressEvent,
  OllamaStatus,
  OrbColorPreset,
  PopupStyle,
  ReminderItem,
  RomSettings,
  ScreenRecallStats,
  SecondBrainStatus,
  SettingsSection,
  SttProgressEvent,
  SttStatus,
  ThemeId,
  UpdateInfo,
  UpdateProgressEvent,
  VaultSubTab,
  VoicePreset,
  VoiceProgressEvent,
  VoiceStatus,
} from "../types/rom";
import {
  DEFAULT_SETTINGS,
  addReminder,
  autoSetupLocalAi,
  checkForUpdates,
  checkOllamaStatus,
  clearContextAnchor,
  clearDiagnosticLog,
  clearScreenRecall,
  completeReminder,
  copyToClipboard,
  deleteReminder,
  getActiveContext,
  getAppVersion,
  getDiagnosticLog,
  getHardwareProfile,
  getModelProgress,
  getScreenRecallStats,
  getSecondBrainStatus,
  getSettings,
  getSttStatus,
  getVoiceStatus,
  hideSettingsWindow,
  initSecondBrain,
  installNeuralVoice,
  installUpdate,
  installWhisperStt,
  isTauriRuntime,
  listGeminiModels,
  listLanServerModels,
  listReminders,
  minimizeSettingsWindow,
  onRomEvent,
  openDiagnosticLog,
  openExternalUrl,
  openSecondBrainFolder,
  setMascotState,
  showScreenOverlay,
  snoozeReminder,
  speakText,
  testGeminiConnection,
  testLanServerConnection,
  triggerMascotTrick,
  unloadOllamaModel,
  updateSettings,
} from "../lib/tauriApi";
import { ROM_THEMES, applyDocumentTheme, getThemeMeta, themeCssVars } from "../lib/themes";
import { listWindowsVoices, type WindowsVoiceOption } from "../lib/windowsVoice";
import { ORB_COLOR_PRESETS } from "../skins/registry";
import { MascotRenderer, type MascotTrick } from "../skins/MascotRenderer";
import { ShortcutRecorder } from "./ui/ShortcutRecorder";
import { MemoryControls, MemoryPanel } from "./tabs/MemoryPanel";
import { RadarTab } from "./tabs/RadarTab";
import { VaultTab } from "./tabs/VaultTab";

type SimpleTab = "general" | "brain" | "system";

const NAV_ITEMS: { id: SimpleTab; label: string; icon: React.ReactNode }[] = [
  { id: "general", label: "General", icon: <Sparkles className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "brain", label: "Brain & Safety", icon: <Brain className="w-4 h-4" strokeWidth={1.75} /> },
  { id: "system", label: "System", icon: <Sliders className="w-4 h-4" strokeWidth={1.75} /> },
];

const PIPER_VOICE_OPTIONS: { id: VoicePreset; name: string; desc: string }[] = [
  { id: "ryan", name: "Ryan (High)", desc: "Natural American" },
  { id: "lessac", name: "Lessac (High)", desc: "Warm Studio" },
  { id: "cori", name: "Cori (High)", desc: "Crisp British" },
];

const POPUP_STYLES: { id: PopupStyle; name: string }[] = [
  { id: "spotlight", name: "Spotlight Pill" },
  { id: "whisper", name: "Whisper Bubble" },
  { id: "card", name: "Slim Card" },
];

function formatLocalReminderDueAt(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export const SettingsHubApp: React.FC = () => {
  const [tab, setTab] = useState<SimpleTab>("general");
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [appVersion, setAppVersion] = useState("1.0.0");

  // Status & diagnostics
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [modelProgress, setModelProgress] = useState<ModelProgressEvent | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [voiceProgress, setVoiceProgress] = useState<VoiceProgressEvent | null>(null);
  const [winVoices, setWinVoices] = useState<WindowsVoiceOption[]>(() => listWindowsVoices());
  const [sttStatus, setSttStatus] = useState<SttStatus | null>(null);
  const [sttProgress, setSttProgress] = useState<SttProgressEvent | null>(null);
  const [activeContext, setActiveContext] = useState<ActiveWindowContext | null>(null);

  // Live preview reactivity
  const [previewState, setPreviewState] = useState<MascotState>("idle");
  const [previewAudio, setPreviewAudio] = useState(0);
  const [previewTrick, setPreviewTrick] = useState<{ trick: MascotTrick; nonce: number } | null>(null);
  const [testingVoice, setTestingVoice] = useState(false);

  // Brain, Memory & Today drawers
  const [brainStatus, setBrainStatus] = useState<SecondBrainStatus | null>(null);
  const [brainPathDraft, setBrainPathDraft] = useState("");
  const [brainMsg, setBrainMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [memorySub, setMemorySub] = useState<"memory" | "vault">("memory");
  const [vaultInitialSubTab, setVaultInitialSubTab] = useState<VaultSubTab>("fixes");
  const [showMemoryVault, setShowMemoryVault] = useState(false);
  const memorySectionRef = useRef<HTMLDivElement>(null);
  const [showAdvancedToday, setShowAdvancedToday] = useState(false);
  const [recallStats, setRecallStats] = useState<ScreenRecallStats | null>(null);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [newRemTitle, setNewRemTitle] = useState("");
  const [newRemMinutes, setNewRemMinutes] = useState("30");

  // Debounced pebble size & dirty tracking for secret inputs
  const [sizeDraft, setSizeDraft] = useState<number>(DEFAULT_SETTINGS.mascotSize);
  const sizeTimerRef = useRef<number | null>(null);
  const dirtyFieldsRef = useRef({
    token: false,
    geminiKey: false,
    lanUrl: false,
    lanKey: false,
  });

  // Updates & maintenance
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpd, setCheckingUpd] = useState(false);
  const [updErr, setUpdErr] = useState<string | null>(null);
  const [updProgress, setUpdProgress] = useState<UpdateProgressEvent | null>(null);
  const [unloading, setUnloading] = useState(false);
  const [tokenDraft, setTokenDraft] = useState("");
  const [geminiKeyDraft, setGeminiKeyDraft] = useState("");
  const [geminiTesting, setGeminiTesting] = useState(false);
  const [geminiMsg, setGeminiMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [geminiModels, setGeminiModels] = useState<GeminiModelOption[]>([]);
  const [loadingGeminiModels, setLoadingGeminiModels] = useState(false);
  const [lanUrlDraft, setLanUrlDraft] = useState("");
  const [lanKeyDraft, setLanKeyDraft] = useState("");
  const [lanModels, setLanModels] = useState<LanModelOption[]>([]);
  const [lanTesting, setLanTesting] = useState(false);
  const [lanMsg, setLanMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadingLanModels, setLoadingLanModels] = useState(false);
  const [diagLogText, setDiagLogText] = useState<string>("");
  const [diagCopied, setDiagCopied] = useState(false);

  const refreshDiagnostics = useCallback(async () => {
    const [hw, ol, ctx, voice, stt, rStats, rems, bStat] = await Promise.all([
      getHardwareProfile(),
      checkOllamaStatus(),
      getActiveContext(),
      getVoiceStatus(),
      getSttStatus(),
      getScreenRecallStats(),
      listReminders(false),
      getSecondBrainStatus(),
    ]);
    setHardware(hw);
    setOllama(ol);
    setVoiceStatus(voice);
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
    let disposed = false;
    let voiceClearTimer: number | null = null;
    let modelClearTimer: number | null = null;

    void getSettings().then((s) => {
      if (disposed) return;
      setSettings(s);
      setSizeDraft(s.mascotSize);
      setTokenDraft(s.githubUpdateToken || "");
      setGeminiKeyDraft(s.geminiApiKey || "");
      setLanUrlDraft(s.lanServerUrl || "");
      setLanKeyDraft(s.lanServerApiKey || "");
      if (s.geminiApiKey) {
        void listGeminiModels().then((list) => {
          if (!disposed) setGeminiModels(list);
        }).catch(() => {});
      }
      if (s.lanServerUrl) {
        void listLanServerModels(s.lanServerUrl).then((list) => {
          if (!disposed) setLanModels(list);
        }).catch(() => {});
      }
    });
    void getAppVersion().then((v) => {
      if (!disposed) setAppVersion(v);
    });
    void refreshDiagnostics();
    void getModelProgress().then((p) => {
      if (!disposed && p && !p.done) setModelProgress(p);
    });

    const unlisteners: Array<() => void> = [];
    const register = (p: Promise<() => void>) => {
      void p.then((u) => {
        if (disposed) u();
        else unlisteners.push(u);
      });
    };

    register(
      onRomEvent<RomSettings>("rom://settings-updated", (s) => {
        setSettings(s);
        setSizeDraft(s.mascotSize);
        if (!dirtyFieldsRef.current.token) setTokenDraft(s.githubUpdateToken || "");
        if (!dirtyFieldsRef.current.geminiKey) setGeminiKeyDraft(s.geminiApiKey || "");
        if (!dirtyFieldsRef.current.lanUrl) setLanUrlDraft(s.lanServerUrl || "");
        if (!dirtyFieldsRef.current.lanKey) setLanKeyDraft(s.lanServerApiKey || "");
      })
    );
    register(onRomEvent<ActiveWindowContext>("rom://active-context", setActiveContext));
    register(
      onRomEvent<number | { level: number }>("rom://audio-level", (ev) => {
        const raw = typeof ev === "number" ? ev : ev?.level ?? 0;
        const lvl = Math.max(0, Math.min(1, raw));
        setPreviewAudio(lvl);
        setPreviewState(lvl > 0.04 ? "speaking" : "idle");
      })
    );
    register(
      onRomEvent<VoiceProgressEvent>("rom://voice-progress", (ev) => {
        setVoiceProgress(ev);
        if (ev.done) {
          void getVoiceStatus().then((st) => {
            if (!disposed) setVoiceStatus(st);
          });
          if (!ev.error) {
            if (voiceClearTimer !== null) window.clearTimeout(voiceClearTimer);
            voiceClearTimer = window.setTimeout(() => setVoiceProgress(null), 2600);
          }
        }
      })
    );
    register(
      onRomEvent<ModelProgressEvent>("rom://model-progress", (ev) => {
        setModelProgress(ev);
        if (ev.done && !ev.error) {
          void refreshDiagnostics();
          if (modelClearTimer !== null) window.clearTimeout(modelClearTimer);
          modelClearTimer = window.setTimeout(() => setModelProgress(null), 3000);
        }
      })
    );
    register(
      onRomEvent<SttProgressEvent>("rom://stt-progress", (ev) => {
        setSttProgress(ev);
        if (ev.done) {
          void getSttStatus().then((st) => {
            if (!disposed) setSttStatus(st);
          });
        }
      })
    );
    register(onRomEvent<UpdateInfo>("rom://update-available", setUpdateInfo));
    register(onRomEvent<UpdateProgressEvent>("rom://update-progress", setUpdProgress));
    register(
      onRomEvent<SettingsSection | string>("rom://settings-section", (sec) => {
        if (sec === "memory" || sec === "ai_voice") {
          setTab("brain");
          if (sec === "memory") {
            setMemorySub("memory");
            setShowMemoryVault(true);
            window.requestAnimationFrame(() => memorySectionRef.current?.scrollIntoView({ block: "start" }));
          }
        } else if (sec === "today") {
          setTab("system");
          setShowAdvancedToday(true);
        } else if (sec === "shortcuts" || sec === "updates") {
          setTab("system");
        } else {
          setTab("general");
        }
      })
    );
    register(
      onRomEvent<boolean>("rom://trigger-update-check", () => {
        setTab("system");
        void runUpdateCheck();
      })
    );
    register(
      onRomEvent<boolean>("rom://reminders-updated", () => {
        void listReminders(false).then((list) => {
          if (!disposed) setReminders(list);
        });
      })
    );

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") void hideSettingsWindow();
    };
    window.addEventListener("keydown", onKeyDown);

    const refreshWinVoices = () => setWinVoices(listWindowsVoices());
    refreshWinVoices();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.addEventListener?.("voiceschanged", refreshWinVoices);
    }

    return () => {
      disposed = true;
      if (voiceClearTimer !== null) window.clearTimeout(voiceClearTimer);
      if (modelClearTimer !== null) window.clearTimeout(modelClearTimer);
      if (sizeTimerRef.current !== null) window.clearTimeout(sizeTimerRef.current);
      window.removeEventListener("keydown", onKeyDown);
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.removeEventListener?.("voiceschanged", refreshWinVoices);
      }
      for (const fn of unlisteners) fn();
    };
  }, [refreshDiagnostics, runUpdateCheck]);

  const patch = async (partial: Partial<RomSettings>) => {
    const latest = isTauriRuntime() ? await getSettings() : settings;
    const saved = await updateSettings({ ...latest, ...partial });
    setSettings(saved);
  };

  const selectVoicePreset = async (preset: VoicePreset) => {
    await patch({ voicePreset: preset, voiceBackend: "neural_piper", voiceEnabled: true });
    try {
      const status = await installNeuralVoice(preset);
      setVoiceStatus(status);
    } catch {
      // Progress event handles error display
    }
  };

  const handleTestVoice = async () => {
    setTestingVoice(true);
    setPreviewState("speaking");
    void setMascotState("speaking");
    try {
      await speakText("Hello, I am Rom. All systems are online and ready.");
    } finally {
      setTestingVoice(false);
      setPreviewState("idle");
      void setMascotState("idle");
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

  const theme = getThemeMeta(settings.theme);
  const vars = themeCssVars(theme) as React.CSSProperties;

  useEffect(() => {
    applyDocumentTheme(theme);
  }, [theme]);

  const footerCaption =
    settings.cloudProvider === "lan_server"
      ? "Private Home GPU Server (LAN) + local voice."
      : settings.cloudProvider === "gemini"
        ? "Google Gemini API + local voice & storage."
        : "100% local AI & neural voice.";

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
        {/* === MINIMAL TITLE BAR === */}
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
              aria-label="Minimize settings window"
              onClick={() => void minimizeSettingsWindow()}
              title="Minimize"
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-[var(--rom-bg-hover)] cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Close settings window"
              onClick={() => void hideSettingsWindow()}
              title="Close (Esc)"
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-[var(--rom-danger-bg)] hover:text-[var(--rom-danger)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* === 3-TAB SIDEBAR + CONTENT === */}
        <div className="flex-1 min-h-0 flex">
          <aside
            style={{
              backgroundColor: "var(--rom-bg-header)",
              borderColor: "var(--rom-border)",
            }}
            className="w-40 shrink-0 border-r p-2.5 flex flex-col justify-between"
          >
            <nav aria-label="Settings sections" className="space-y-1">
              {NAV_ITEMS.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => setTab(item.id)}
                    style={{
                      backgroundColor: active ? "var(--rom-accent-soft)" : "transparent",
                      color: active ? "var(--rom-accent)" : "var(--rom-text-sec)",
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] text-xs font-medium hover:bg-[var(--rom-bg-hover)] transition cursor-pointer text-left"
                  >
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                    {item.id === "system" && updateInfo?.updateAvailable && (
                      <span
                        style={{ backgroundColor: "var(--rom-warning)" }}
                        className="ml-auto w-2 h-2 rounded-full"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            <div
              style={{ color: "var(--rom-text-muted)", borderColor: "var(--rom-border)" }}
              className="pt-2.5 border-t text-[10px] leading-relaxed"
            >
              {footerCaption}
            </div>
          </aside>

          <main className="flex-1 min-w-0 overflow-y-auto rom-scroll p-5 space-y-4 text-xs">
            {/* ==================== TAB 1: GENERAL ==================== */}
            {tab === "general" && (
              <>
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-tight">Kibo &amp; Voice</h1>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                    Matte ceramic companion with built-in Windows voice and direct click-to-talk.
                  </p>
                </div>

                {/* Live 3D Matte Kibo Pebble Card */}
                <div className="rom-panel p-3.5 flex items-center gap-4">
                  <div
                    style={{
                      backgroundColor: "var(--rom-bg-input)",
                      borderColor: "var(--rom-border)",
                    }}
                    className="rounded-[10px] border p-1 shrink-0"
                  >
                    <MascotRenderer
                      orbColor={settings.orbColor}
                      state={previewState}
                      audioLevel={previewAudio}
                      size={112}
                      trickSignal={previewTrick}
                      render3d
                      orbitDrag
                      interactive
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div>
                      <div className="text-xs font-semibold">Kibo Matte Pebble</div>
                      <p style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Blinks, follows your cursor, and pulses matte soundwaves as you talk.
                      </p>
                    </div>

                    {/* Matte Ceramic Finish Swatches */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {ORB_COLOR_PRESETS.map((preset) => {
                        const active = (settings.orbColor || "cyan") === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => void patch({ orbColor: preset.id as OrbColorPreset })}
                            style={{
                              backgroundColor: active
                                ? "var(--rom-accent-soft)"
                                : "var(--rom-bg-input)",
                              borderColor: active ? preset.swatch : "var(--rom-border)",
                              color: active ? "var(--rom-text)" : "var(--rom-text-sec)",
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium cursor-pointer transition"
                          >
                            <span
                              style={{ backgroundColor: preset.swatch }}
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                            />
                            {preset.name}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={testingVoice}
                        onClick={() => void handleTestVoice()}
                        className="rom-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] cursor-pointer disabled:opacity-50"
                      >
                        <Volume2 className="w-3 h-3" />
                        {testingVoice ? "Speaking..." : "Test Voice"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewTrick({ trick: "dance", nonce: Date.now() });
                          void triggerMascotTrick("dance");
                        }}
                        className="rom-btn px-2 py-1 text-[10px] cursor-pointer"
                      >
                        Bounce
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void showScreenOverlay({
                            durationMs: 4000,
                            items: [
                              {
                                kind: "ring",
                                x: 0.5,
                                y: 0.45,
                                radius: 48,
                                label: "Rom HUD",
                                color: "#90b9aa",
                              },
                            ],
                          })
                        }
                        className="rom-btn px-2 py-1 text-[10px] cursor-pointer"
                      >
                        Test Overlay
                      </button>
                    </div>
                  </div>
                </div>

                {/* Built-In Windows Voice + Optional Offline Neural Voice */}
                <div className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-xs flex items-center gap-2">
                        <span>Voice</span>
                        <span
                          style={{
                            backgroundColor: "var(--rom-success-bg)",
                            color: "var(--rom-success)",
                          }}
                          className="px-1.5 py-0.5 rounded text-[9px] font-semibold"
                        >
                          {settings.voiceBackend === "neural_piper"
                            ? voiceStatus?.neuralInstalled
                              ? "Offline Neural Ready"
                              : "Installing Neural..."
                            : "Windows Built-In"}
                        </span>
                      </div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Uses your built-in Windows voices instantly — or switch to offline Piper neural anytime.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      aria-label="Enable voice output"
                      checked={settings.voiceEnabled}
                      onChange={(e) => void patch({ voiceEnabled: e.target.checked })}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </div>

                  {/* Engine Selector */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void selectVoicePreset(
                        settings.voicePreset === "lessac" || settings.voicePreset === "cori"
                          ? settings.voicePreset
                          : "ryan"
                      )}
                      style={{
                        backgroundColor:
                          settings.voiceBackend === "neural_piper"
                            ? "var(--rom-accent-soft)"
                            : "var(--rom-bg-input)",
                        borderColor:
                          settings.voiceBackend === "neural_piper"
                            ? "var(--rom-accent)"
                            : "var(--rom-border)",
                        color:
                          settings.voiceBackend === "neural_piper"
                            ? "var(--rom-accent)"
                            : "var(--rom-text)",
                      }}
                      className="rounded-[7px] border px-2.5 py-2 text-left transition cursor-pointer"
                    >
                      <div className="font-semibold text-[11px]">Studio Neural (Recommended)</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[9px]">
                        Human-sounding local HD voice
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void patch({ voiceBackend: "windows_native", voiceEnabled: true })}
                      style={{
                        backgroundColor:
                          settings.voiceBackend !== "neural_piper"
                            ? "var(--rom-accent-soft)"
                            : "var(--rom-bg-input)",
                        borderColor:
                          settings.voiceBackend !== "neural_piper"
                            ? "var(--rom-accent)"
                            : "var(--rom-border)",
                        color:
                          settings.voiceBackend !== "neural_piper"
                            ? "var(--rom-accent)"
                            : "var(--rom-text)",
                      }}
                      className="rounded-[7px] border px-2.5 py-2 text-left transition cursor-pointer"
                    >
                      <div className="font-semibold text-[11px]">Windows Built-In</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[9px]">
                        0 MB download (classic SAPI)
                      </div>
                    </button>
                  </div>

                  {/* Installed Windows Voices Picker OR Piper Voice Picker */}
                  {settings.voiceBackend !== "neural_piper" ? (
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium text-[11px]">Windows Voice</span>
                      <select
                        value={settings.voicePreset || "auto"}
                        onChange={(e) => void patch({ voicePreset: e.target.value })}
                        className="rom-input px-2.5 py-1 text-[11px] max-w-[260px]"
                      >
                        <option value="auto">Auto (Best installed Windows voice)</option>
                        {winVoices.map((v) => (
                          <option key={v.name} value={v.name}>
                            {v.label} ({v.lang}){v.isNatural ? " · Natural" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2">
                      {PIPER_VOICE_OPTIONS.map((v) => {
                        const active = (settings.voicePreset || "ryan") === v.id;
                        return (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => void selectVoicePreset(v.id)}
                            style={{
                              backgroundColor: active
                                ? "var(--rom-accent-soft)"
                                : "var(--rom-bg-input)",
                              borderColor: active ? "var(--rom-accent)" : "var(--rom-border)",
                              color: active ? "var(--rom-accent)" : "var(--rom-text)",
                            }}
                            className="rounded-[7px] border px-2.5 py-2 text-left transition cursor-pointer hover:bg-[var(--rom-bg-hover)]"
                          >
                            <div className="font-semibold text-[11px]">{v.name}</div>
                            <div style={{ color: "var(--rom-text-muted)" }} className="text-[9px]">
                              {v.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {voiceProgress && !voiceProgress.done && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span>{voiceProgress.status}</span>
                        <span>{voiceProgress.percent}%</span>
                      </div>
                      <div className="h-1.5 rounded bg-black/30 overflow-hidden">
                        <div
                          style={{
                            width: `${voiceProgress.percent}%`,
                            backgroundColor: "var(--rom-accent)",
                          }}
                          className="h-full transition-all"
                        />
                      </div>
                    </div>
                  )}
                  {voiceProgress?.error && (
                    <div style={{ color: "var(--rom-danger)" }} className="text-[10px]">
                      {voiceProgress.error}
                    </div>
                  )}

                  <label className="flex items-center justify-between gap-3 cursor-pointer pt-1 border-t border-[var(--rom-border)]">
                    <div>
                      <div className="font-medium text-[11px]">Click Kibo to Talk Directly</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Click the pebble and speak right away — no chat box or typing required.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.orbClickToTalk !== false}
                      onChange={(e) => void patch({ orbClickToTalk: e.target.checked })}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <span className="text-[11px]">Auto-mute on Teams/Zoom calls</span>
                    <input
                      type="checkbox"
                      checked={settings.voiceAutoMuteOnCall}
                      onChange={(e) => void patch({ voiceAutoMuteOnCall: e.target.checked })}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>

                {/* Simple Size, Theme & Stealth Card */}
                <div className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <span className="font-medium text-[11px]">
                      Pebble Size ({sizeDraft}px)
                    </span>
                    <input
                      type="range"
                      aria-label="Pebble size"
                      min={80}
                      max={184}
                      step={8}
                      value={sizeDraft}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        setSizeDraft(next);
                        if (sizeTimerRef.current !== null) window.clearTimeout(sizeTimerRef.current);
                        sizeTimerRef.current = window.setTimeout(() => {
                          void patch({ mascotSize: next });
                        }, 160);
                      }}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-40 cursor-pointer"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-[11px]">Window Theme</span>
                    <div className="flex items-center gap-1.5">
                      {ROM_THEMES.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          aria-label={`Use ${t.name} theme`}
                          aria-pressed={settings.theme === t.id}
                          title={t.name}
                          onClick={() => void patch({ theme: t.id as ThemeId })}
                          style={{
                            backgroundColor: t.swatch,
                            outline:
                              settings.theme === t.id ? "2px solid var(--rom-accent)" : "none",
                            outlineOffset: "2px",
                          }}
                          className="w-5 h-5 rounded-full border border-black/30 cursor-pointer transition hover:scale-110"
                        />
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="font-medium text-[11px]">Follow Active Window &amp; Monitor</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Kibo gently glides next to whichever window or screen you&apos;re working in.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoFollowWorkspace !== false}
                      onChange={(e) => void patch({ autoFollowWorkspace: e.target.checked })}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="font-medium text-[11px]">Hide on Screen Shares</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Invisible in Teams, Zoom, and OBS screen captures.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.stealthOnScreenShare}
                      onChange={(e) => void patch({ stealthOnScreenShare: e.target.checked })}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>
              </>
            )}

            {/* ==================== TAB 2: BRAIN & SAFETY ==================== */}
            {tab === "brain" && (
              <>
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-tight">Brain &amp; Safety</h1>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                    Private Home GPU Server (LAN / Tailscale), Google Gemini (Paid / Ultra), local offline AI, folder memory, and safety guardrails.
                  </p>
                </div>

                {/* AI Brain Card: Home GPU Server (LAN) vs Google Gemini vs Built-In Local */}
                <div className="rom-panel p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-xs flex items-center gap-2">
                        <span>AI Brain</span>
                        <span
                          style={
                            (settings.cloudProvider === "lan_server" && settings.lanServerUrl && settings.lanServerModel) ||
                            (settings.cloudProvider === "gemini" && settings.geminiApiKey) ||
                            (settings.cloudProvider === "local" && ollama?.activeModelInstalled)
                              ? { backgroundColor: "var(--rom-success-bg)", color: "var(--rom-success)" }
                              : { backgroundColor: "var(--rom-warning-bg)", color: "var(--rom-warning)" }
                          }
                          className="px-1.5 py-0.5 rounded text-[9px] font-semibold"
                        >
                          {settings.cloudProvider === "lan_server"
                            ? settings.lanServerModel
                              ? `LAN ${settings.lanServerModel}`
                              : "Set Server URL"
                            : settings.cloudProvider === "gemini" && settings.geminiApiKey
                              ? `Google ${settings.geminiModel || "gemini-2.5-flash"}`
                              : settings.cloudProvider === "gemini"
                                ? "Paste API Key"
                                : ollama?.activeModelInstalled
                                  ? "Local Ready"
                                  : "Setup Needed"}
                        </span>
                      </div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        {settings.cloudProvider === "lan_server"
                          ? "Private Home GPU Server (LAN / Tailscale) · Zero Tokens · Model Kept Warm (30m)"
                          : settings.cloudProvider === "gemini"
                            ? "Paid / Google AI Ultra billing key · Zero training · Fast Vision"
                            : hardware
                              ? `${hardware.totalRamGb.toFixed(0)} GB RAM · Offline local fallback`
                              : "Offline local engine"}
                      </div>
                    </div>
                  </div>

                  {/* 3-Option AI Switcher */}
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => void patch({ cloudProvider: "lan_server" })}
                      style={{
                        backgroundColor:
                          settings.cloudProvider === "lan_server"
                            ? "var(--rom-accent-soft)"
                            : "var(--rom-bg-input)",
                        borderColor:
                          settings.cloudProvider === "lan_server"
                            ? "var(--rom-accent)"
                            : "var(--rom-border)",
                        color:
                          settings.cloudProvider === "lan_server"
                            ? "var(--rom-accent)"
                            : "var(--rom-text)",
                      }}
                      className="rounded-[7px] border px-2.5 py-2 text-left transition cursor-pointer"
                    >
                      <div className="font-semibold text-[11px]">Home GPU Server</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[9px]">
                        Private LAN · Zero Limits
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void patch({ cloudProvider: "gemini" })}
                      style={{
                        backgroundColor:
                          settings.cloudProvider === "gemini"
                            ? "var(--rom-accent-soft)"
                            : "var(--rom-bg-input)",
                        borderColor:
                          settings.cloudProvider === "gemini"
                            ? "var(--rom-accent)"
                            : "var(--rom-border)",
                        color:
                          settings.cloudProvider === "gemini"
                            ? "var(--rom-accent)"
                            : "var(--rom-text)",
                      }}
                      className="rounded-[7px] border px-2.5 py-2 text-left transition cursor-pointer"
                    >
                      <div className="font-semibold text-[11px]">Google Gemini</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[9px]">
                        Paid / Ultra · Zero Training
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void patch({ cloudProvider: "local" })}
                      style={{
                        backgroundColor:
                          settings.cloudProvider === "local"
                            ? "var(--rom-accent-soft)"
                            : "var(--rom-bg-input)",
                        borderColor:
                          settings.cloudProvider === "local"
                            ? "var(--rom-accent)"
                            : "var(--rom-border)",
                        color:
                          settings.cloudProvider === "local"
                            ? "var(--rom-accent)"
                            : "var(--rom-text)",
                      }}
                      className="rounded-[7px] border px-2.5 py-2 text-left transition cursor-pointer"
                    >
                      <div className="font-semibold text-[11px]">This PC Local</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[9px]">
                        Offline ({settings.ollamaModel})
                      </div>
                    </button>
                  </div>

                  {/* Home / Remote GPU Server Controls */}
                  {settings.cloudProvider === "lan_server" ? (
                    <div className="space-y-2.5 pt-1 border-t border-[var(--rom-border)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[11px]">Server URL (Ollama or llama-server)</span>
                        <span style={{ color: "var(--rom-text-muted)" }} className="text-[9px]">
                          LAN IP · Tailscale · HTTPS hostname
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          aria-label="Home GPU server URL"
                          value={lanUrlDraft}
                          onChange={(e) => {
                            dirtyFieldsRef.current.lanUrl = true;
                            setLanUrlDraft(e.target.value);
                          }}
                          placeholder="http://192.168.1.50:11434 or https://ai.yourdomain.com"
                          className="rom-input flex-1 px-2.5 py-1 text-[11px] font-mono"
                        />
                        <button
                          type="button"
                          disabled={lanTesting}
                          onClick={async () => {
                            setLanMsg(null);
                            setLanTesting(true);
                            try {
                              const urlTrim = lanUrlDraft.trim().replace(/\/+$/, "");
                              const keyTrim = lanKeyDraft.trim();
                              const res = await testLanServerConnection(
                                urlTrim,
                                settings.lanServerModel || undefined,
                                keyTrim
                              );
                              setLanModels(res.models);
                              await patch({
                                cloudProvider: "lan_server",
                                lanServerUrl: urlTrim,
                                lanServerModel: res.model,
                                lanServerApiKey: keyTrim,
                              });
                              dirtyFieldsRef.current.lanUrl = false;
                              dirtyFieldsRef.current.lanKey = false;
                              setLanMsg({
                                ok: true,
                                text: `Connected (${res.latencyMs}ms) · ${res.model} warm in VRAM · ${res.reply}`,
                              });
                              void refreshDiagnostics();
                            } catch (e) {
                              setLanMsg({ ok: false, text: String(e) });
                            } finally {
                              setLanTesting(false);
                            }
                          }}
                          className="rom-btn-primary px-2.5 py-1 text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {lanTesting ? "Warming..." : "Save & Test"}
                        </button>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[11px]">Optional API / Bearer Token</span>
                          <span style={{ color: "var(--rom-text-muted)" }} className="text-[9px]">
                            Leave blank on local LAN · Encrypted locally
                          </span>
                        </div>
                        <input
                          type="password"
                          aria-label="Home GPU server API token"
                          value={lanKeyDraft}
                          onChange={(e) => {
                            dirtyFieldsRef.current.lanKey = true;
                            setLanKeyDraft(e.target.value);
                          }}
                          placeholder="Optional — only if your HTTPS proxy/tunnel requires a Bearer token"
                          className="rom-input w-full px-2.5 py-1 text-[11px]"
                        />
                      </div>

                      <p style={{ color: "var(--rom-text-muted)" }} className="text-[10px] leading-relaxed">
                        Use a local IP/hostname at home (e.g. <code>http://192.168.1.50:11434</code>) or your own <code>https://</code> hostname / Tailscale MagicDNS (<code>*.ts.net</code>) on a remote PC. Saved only on this PC, never uploaded.
                      </p>

                      {lanMsg && (
                        <div
                          style={{ color: lanMsg.ok ? "var(--rom-success)" : "var(--rom-danger)" }}
                          className="text-[10px]"
                        >
                          {lanMsg.text}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[11px]">Server Model</span>
                          <button
                            type="button"
                            disabled={loadingLanModels}
                            onClick={async () => {
                              setLoadingLanModels(true);
                              setLanMsg(null);
                              try {
                                const urlTrim = lanUrlDraft.trim().replace(/\/+$/, "");
                                const keyTrim = lanKeyDraft.trim();
                                const list = await listLanServerModels(
                                  urlTrim || undefined,
                                  keyTrim || undefined
                                );
                                setLanModels(list);
                                if (list.length > 0 && !settings.lanServerModel) {
                                  await patch({
                                    cloudProvider: "lan_server",
                                    lanServerUrl: urlTrim || settings.lanServerUrl,
                                    lanServerModel: list[0].id,
                                    lanServerApiKey: keyTrim,
                                  });
                                }
                              } catch (e) {
                                setLanMsg({ ok: false, text: String(e) });
                              } finally {
                                setLoadingLanModels(false);
                              }
                            }}
                            style={{ color: "var(--rom-accent)" }}
                            className="inline-flex items-center gap-1 text-[10px] hover:underline cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-2.5 h-2.5 ${loadingLanModels ? "animate-spin" : ""}`} />
                            {loadingLanModels ? "Loading..." : "Refresh Models"}
                          </button>
                        </div>

                        <select
                          value={settings.lanServerModel || lanModels[0]?.id || ""}
                          onChange={(e) => void patch({ lanServerModel: e.target.value })}
                          className="rom-input w-full px-2.5 py-1.5 text-[11px]"
                        >
                          {lanModels.length === 0 && !settings.lanServerModel && (
                            <option value="">Click Save &amp; Test to load models from your server</option>
                          )}
                          {settings.lanServerModel &&
                            !lanModels.some((m) => m.id === settings.lanServerModel) && (
                              <option value={settings.lanServerModel}>
                                {settings.lanServerModel} (current)
                              </option>
                            )}
                          {lanModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id}
                              {m.parameterSize ? ` · ${m.parameterSize}` : ""}
                              {m.sizeGb > 0 ? ` (${m.sizeGb} GB)` : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ) : settings.cloudProvider === "gemini" ? (
                    <div className="space-y-2.5 pt-1 border-t border-[var(--rom-border)]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[11px]">Google AI Studio API Key</span>
                        <button
                          type="button"
                          onClick={() =>
                            void openExternalUrl("https://aistudio.google.com/apikey")
                          }
                          style={{ color: "var(--rom-accent)" }}
                          className="inline-flex items-center gap-1 text-[10px] font-medium hover:underline cursor-pointer"
                        >
                          AI Studio Keys &amp; Billing <ExternalLink className="w-2.5 h-2.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="password"
                          aria-label="Google AI Studio API key"
                          value={geminiKeyDraft}
                          onChange={(e) => {
                            dirtyFieldsRef.current.geminiKey = true;
                            setGeminiKeyDraft(e.target.value);
                          }}
                          placeholder="Paste your Paid / Ultra-linked AI Studio key (encrypted locally)"
                          className="rom-input flex-1 px-2.5 py-1 text-[11px]"
                        />
                        <button
                          type="button"
                          disabled={geminiTesting}
                          onClick={async () => {
                            setGeminiMsg(null);
                            setGeminiTesting(true);
                            try {
                              const keyTrim = geminiKeyDraft.trim();
                              await patch({
                                cloudProvider: "gemini",
                                geminiApiKey: keyTrim,
                              });
                              dirtyFieldsRef.current.geminiKey = false;
                              const res = await testGeminiConnection(
                                keyTrim,
                                settings.geminiModel || "gemini-2.5-flash"
                              );
                              setGeminiMsg({
                                ok: true,
                                text: `Connected (${res.latencyMs}ms) · ${res.reply}`,
                              });
                              void listGeminiModels(keyTrim).then(setGeminiModels).catch(() => {});
                              void refreshDiagnostics();
                            } catch (e) {
                              setGeminiMsg({ ok: false, text: String(e) });
                            } finally {
                              setGeminiTesting(false);
                            }
                          }}
                          className="rom-btn-primary px-2.5 py-1 text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {geminiTesting ? "Testing..." : "Save & Test"}
                        </button>
                      </div>

                      <p style={{ color: "var(--rom-text-muted)" }} className="text-[10px] leading-relaxed">
                        Use an API key from a <strong>Paid / Google AI Ultra credit</strong> billing project so Google never trains on your work or personal data and rate limits stay high.
                      </p>

                      {geminiMsg && (
                        <div
                          style={{ color: geminiMsg.ok ? "var(--rom-success)" : "var(--rom-danger)" }}
                          className="text-[10px]"
                        >
                          {geminiMsg.text}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[11px]">Gemini Model</span>
                          <button
                            type="button"
                            disabled={loadingGeminiModels}
                            onClick={async () => {
                              setLoadingGeminiModels(true);
                              try {
                                const list = await listGeminiModels(geminiKeyDraft.trim() || undefined);
                                setGeminiModels(list);
                              } catch (e) {
                                setGeminiMsg({ ok: false, text: String(e) });
                              } finally {
                                setLoadingGeminiModels(false);
                              }
                            }}
                            style={{ color: "var(--rom-accent)" }}
                            className="inline-flex items-center gap-1 text-[10px] hover:underline cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-2.5 h-2.5 ${loadingGeminiModels ? "animate-spin" : ""}`} />
                            {loadingGeminiModels ? "Loading..." : "Refresh Live Models"}
                          </button>
                        </div>

                        <select
                          value={settings.geminiModel || "gemini-2.5-flash"}
                          onChange={(e) => void patch({ geminiModel: e.target.value })}
                          className="rom-input w-full px-2.5 py-1.5 text-[11px]"
                        >
                          {geminiModels.length > 0 ? (
                            <>
                              {!geminiModels.some((m) => m.id === (settings.geminiModel || "gemini-2.5-flash")) && (
                                <option value={settings.geminiModel || "gemini-2.5-flash"}>
                                  {settings.geminiModel || "gemini-2.5-flash"} (current)
                                </option>
                              )}
                              {geminiModels.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.displayName} ({m.id})
                                </option>
                              ))}
                            </>
                          ) : (
                            <>
                              <option value="gemini-2.5-flash">Gemini 2.5 Flash — Paid GA · Instant Voice &amp; Actions (Recommended)</option>
                              <option value="gemini-2.5-flash-lite">Gemini 2.5 Flash-Lite — Paid GA · Ultra-Fast &amp; Lowest Cost</option>
                              <option value="gemini-2.5-pro">Gemini 2.5 Pro — Paid GA · Deep Reasoning</option>
                              <option value="gemini-3.8-flash">Gemini 3.8 Flash — Latest Flash</option>
                              <option value="gemini-4-hydrogen">Gemini 4 Hydrogen — Flagship Reasoning</option>
                            </>
                          )}
                        </select>
                      </div>
                    </div>
                  ) : (
                    !ollama?.activeModelInstalled && (
                      <div className="flex items-center justify-between gap-3 pt-1 border-t border-[var(--rom-border)]">
                        <span style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                          Download built-in offline model ({settings.ollamaModel || "local GGUF"})
                        </span>
                        <button
                          type="button"
                          onClick={() => void autoSetupLocalAi()}
                          className="rom-btn-primary px-3 py-1 text-[10px] font-semibold cursor-pointer"
                        >
                          1-Click Setup
                        </button>
                      </div>
                    )
                  )}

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
                        Looks up fresh docs, news, prices, and error codes when needed.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoWebSearch}
                      onChange={(e) => void patch({ autoWebSearch: e.target.checked })}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>

                {/* Second Brain Folder */}
                <div className="rom-panel p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-xs flex items-center gap-2">
                        <span>Second Brain Folder</span>
                        <span
                          style={{
                            backgroundColor: "var(--rom-success-bg)",
                            color: "var(--rom-success)",
                          }}
                          className="px-1.5 py-0.5 rounded text-[9px] font-semibold"
                        >
                          _raw/ read-only
                        </span>
                      </div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px] truncate max-w-[340px]">
                        {brainStatus?.rootPath || settings.secondBrainPath || "~/RomBrain"}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      aria-label="Enable Second Brain folder"
                      checked={settings.secondBrainEnabled}
                      onChange={(e) => void patch({ secondBrainEnabled: e.target.checked })}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      aria-label="Second Brain folder path"
                      value={brainPathDraft}
                      onChange={(e) => setBrainPathDraft(e.target.value)}
                      placeholder="Folder path (e.g. C:\Users\You\RomBrain)"
                      className="rom-input flex-1 px-2.5 py-1 text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        setBrainMsg(null);
                        try {
                          const st = await initSecondBrain(brainPathDraft.trim() || undefined);
                          setBrainStatus(st);
                          setBrainMsg({ ok: true, text: "Ready" });
                        } catch (e) {
                          setBrainMsg({ ok: false, text: String(e) });
                        }
                      }}
                      className="rom-btn px-2.5 py-1 text-[10px] cursor-pointer"
                    >
                      {brainStatus?.initialized ? "Refresh" : "Initialize"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void openSecondBrainFolder()}
                      className="rom-btn inline-flex items-center gap-1 px-2.5 py-1 text-[10px] cursor-pointer"
                    >
                      <FolderOpen className="w-3 h-3" />
                      Open
                    </button>
                  </div>
                  {brainMsg && (
                    <div
                      style={{ color: brainMsg.ok ? "var(--rom-success)" : "var(--rom-danger)" }}
                      className="text-[10px]"
                    >
                      {brainMsg.text}
                    </div>
                  )}
                </div>

                {/* Desktop Actions Safety */}
                <div className="rom-panel p-3.5 space-y-2.5">
                  <div className="flex items-center gap-2 font-semibold text-xs">
                    <Shield className="w-3.5 h-3.5" style={{ color: "var(--rom-success)" }} />
                    <span>Desktop Actions Safety</span>
                  </div>

                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="font-medium text-[11px]">Allow Click, Type &amp; Scroll</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Off by default. Password managers and system tools are always blocked.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.allowActions}
                      onChange={(e) => void patch({ allowActions: e.target.checked })}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="font-medium text-[11px]">Ask before every desktop input</div>
                      <div className="text-[10px] text-[var(--rom-text-muted)]">
                        When off, clear requests run right away. Sensitive actions and AI-generated drafts still need approval.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.askBeforeAction}
                      onChange={(e) => void patch({ askBeforeAction: e.target.checked })}
                      style={{ accentColor: "var(--rom-accent)" }}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>

                <div ref={memorySectionRef} className="scroll-mt-5">
                  <MemoryControls settings={settings} onSave={patch} />
                </div>

                {/* Saved Memories & Fix Vault (Clean Collapsible Drawer) */}
                <details
                  open={showMemoryVault}
                  onToggle={(e) => setShowMemoryVault((e.target as HTMLDetailsElement).open)}
                  className="rom-panel p-3"
                >
                  <summary className="flex items-center justify-between cursor-pointer text-[11px] font-semibold list-none">
                    <span>Saved Memories &amp; Fix Vault</span>
                    <ChevronDown className={`w-3.5 h-3.5 opacity-60 transition-transform ${showMemoryVault ? "rotate-180" : ""}`} />
                  </summary>
                  {showMemoryVault && (
                    <div className="pt-3 mt-3 border-t border-[var(--rom-border)] space-y-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setMemorySub("memory")}
                          style={{
                            backgroundColor:
                              memorySub === "memory" ? "var(--rom-accent-soft)" : "var(--rom-bg-input)",
                            color: memorySub === "memory" ? "var(--rom-accent)" : "var(--rom-text-sec)",
                          }}
                          className="rounded-[5px] px-2.5 py-1 text-[10px] font-medium cursor-pointer"
                        >
                          Memories
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setVaultInitialSubTab("fixes");
                            setMemorySub("vault");
                          }}
                          style={{
                            backgroundColor:
                              memorySub === "vault" ? "var(--rom-accent-soft)" : "var(--rom-bg-input)",
                            color: memorySub === "vault" ? "var(--rom-accent)" : "var(--rom-text-sec)",
                          }}
                          className="rounded-[5px] px-2.5 py-1 text-[10px] font-medium cursor-pointer"
                        >
                          Fix Vault
                        </button>
                      </div>
                      {memorySub === "memory" ? (
                        <MemoryPanel
                          activeClient={activeContext?.detectedClient}
                          memoryEnabled={settings.memoryEnabled}
                        />
                      ) : (
                        <VaultTab initialSubTab={vaultInitialSubTab} />
                      )}
                    </div>
                  )}
                </details>
              </>
            )}

            {/* ==================== TAB 3: SYSTEM ==================== */}
            {tab === "system" && (
              <>
                <div className="space-y-0.5">
                  <h1 className="text-base font-semibold tracking-tight">System &amp; Shortcuts</h1>
                  <p style={{ color: "var(--rom-text-muted)" }} className="text-[11px]">
                    Keyboard shortcuts, updates, and optional tools.
                  </p>
                </div>

                {/* Shortcuts */}
                <div className="rom-panel p-3.5 space-y-2.5">
                  <div className="font-semibold text-xs">Keyboard Shortcuts</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <ShortcutRecorder
                      label="Toggle Rom"
                      description="Show or hide Rom"
                      value={settings.toggleHotkey}
                      onChange={(v) => void patch({ toggleHotkey: v })}
                    />
                    <ShortcutRecorder
                      label="Ask Rom"
                      description="Open Ask bar"
                      value={settings.askHotkey}
                      onChange={(v) => void patch({ askHotkey: v })}
                    />
                    <ShortcutRecorder
                      label="Snip Screen"
                      description="Capture region"
                      value={settings.snipHotkey}
                      onChange={(v) => void patch({ snipHotkey: v })}
                    />
                    <ShortcutRecorder
                      label="Quick Note"
                      description="Save a quick thought"
                      value={settings.brainDumpHotkey}
                      onChange={(v) => void patch({ brainDumpHotkey: v })}
                    />
                  </div>
                </div>

                {/* Updates */}
                <div className="rom-panel p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-xs">Rom v{appVersion}</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        {updateInfo?.updateAvailable
                          ? `v${updateInfo.latestVersion} is ready to install`
                          : "You are on the latest version"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {updateInfo?.updateAvailable && updateInfo.downloadUrl && (
                        <button
                          type="button"
                          onClick={() => void runInstallUpdate()}
                          className="rom-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-[10px] cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          Install v{updateInfo.latestVersion}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={checkingUpd}
                        onClick={() => void runUpdateCheck()}
                        className="rom-btn inline-flex items-center gap-1 px-2.5 py-1 text-[10px] cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${checkingUpd ? "animate-spin" : ""}`} />
                        Check
                      </button>
                    </div>
                  </div>

                  {updProgress && updProgress.percent < 100 && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span>{updProgress.status}</span>
                        <span>{updProgress.percent}%</span>
                      </div>
                      <div className="h-1.5 rounded bg-black/30 overflow-hidden">
                        <div
                          style={{
                            width: `${updProgress.percent}%`,
                            backgroundColor: "var(--rom-accent)",
                          }}
                          className="h-full"
                        />
                      </div>
                    </div>
                  )}
                  {updErr && (
                    <div style={{ color: "var(--rom-danger)" }} className="text-[10px]">
                      {updErr}
                    </div>
                  )}
                  {updateInfo?.releasePageUrl && updateInfo.updateAvailable && (
                    <button
                      type="button"
                      onClick={() => void openExternalUrl(updateInfo.releasePageUrl)}
                      className="text-[10px] underline cursor-pointer"
                      style={{ color: "var(--rom-accent)" }}
                    >
                      View release notes
                    </button>
                  )}
                </div>

                {/* Live Timed Diagnostic Log (STT -> Vision -> AI -> TTS -> Actions) */}
                <div className="rom-panel p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="font-semibold text-[11px]">Live Diagnostic Log</div>
                      <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                        Millisecond timings &amp; errors for voice, vision, AI, and actions (secrets redacted).
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const txt = await getDiagnosticLog(140);
                          setDiagLogText(txt);
                          await copyToClipboard(txt);
                          setDiagCopied(true);
                          window.setTimeout(() => setDiagCopied(false), 2200);
                        }}
                        className="rom-btn-primary px-2.5 py-1 text-[10px] font-semibold cursor-pointer"
                      >
                        {diagCopied ? "Copied!" : "Copy Log"}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setDiagLogText(await getDiagnosticLog(140));
                        }}
                        className="rom-btn px-2 py-1 text-[10px] cursor-pointer"
                      >
                        Refresh
                      </button>
                      <button
                        type="button"
                        onClick={() => void openDiagnosticLog()}
                        className="rom-btn px-2 py-1 text-[10px] cursor-pointer"
                      >
                        Open File
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await clearDiagnosticLog();
                          setDiagLogText(await getDiagnosticLog(140));
                        }}
                        className="rom-btn px-2 py-1 text-[10px] cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  {diagLogText && (
                    <pre
                      style={{
                        backgroundColor: "var(--rom-bg-input)",
                        borderColor: "var(--rom-border)",
                        color: "var(--rom-text-sec)",
                      }}
                      className="rounded-[6px] border p-2 text-[9.5px] leading-relaxed font-mono max-h-40 overflow-y-auto whitespace-pre-wrap break-all select-text"
                    >
                      {diagLogText}
                    </pre>
                  )}
                </div>

                {/* Single Collapsed Advanced & Today Drawer */}
                <details
                  open={showAdvancedToday}
                  onToggle={(e) => setShowAdvancedToday((e.target as HTMLDetailsElement).open)}
                  className="rom-panel p-3"
                >
                  <summary className="flex items-center justify-between cursor-pointer text-[11px] font-semibold list-none">
                    <span>Advanced, Whisper Speech &amp; Reminders</span>
                    <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                  </summary>

                  <div className="pt-3 mt-3 border-t border-[var(--rom-border)] space-y-3.5">
                    {/* Whisper Local Speech Recognition */}
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-[11px]">Built-In Whisper Speech Input</div>
                        <div style={{ color: "var(--rom-text-muted)" }} className="text-[10px]">
                          {sttStatus?.whisperModelInstalled
                            ? `Installed (${sttStatus.activeWhisperModel})`
                            : "Optional local speech-to-text (~190 MB)"}
                        </div>
                      </div>
                      {!sttStatus?.whisperModelInstalled && (
                        <button
                          type="button"
                          onClick={() => void installWhisperStt(settings.sttWhisperModel)}
                          className="rom-btn px-2.5 py-1 text-[10px] cursor-pointer"
                        >
                          Install
                        </button>
                      )}
                    </div>
                    {sttProgress && !sttProgress.done && (
                      <div style={{ color: "var(--rom-success)" }} className="text-[10px]">
                        {sttProgress.status} ({sttProgress.percent}%)
                      </div>
                    )}

                    {/* Popup Style */}
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium text-[11px]">Ask Bar Style</span>
                      <div className="flex items-center gap-1">
                        {POPUP_STYLES.map((st) => {
                          const active = (settings.popupStyle || "spotlight") === st.id;
                          return (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => void patch({ popupStyle: st.id })}
                              style={{
                                backgroundColor: active
                                  ? "var(--rom-accent-soft)"
                                  : "var(--rom-bg-input)",
                                borderColor: active ? "var(--rom-accent)" : "var(--rom-border)",
                                color: active ? "var(--rom-accent)" : "var(--rom-text-sec)",
                              }}
                              className="rounded-[5px] border px-2 py-0.5 text-[10px] cursor-pointer"
                            >
                              {st.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Quick Reminders */}
                    <div className="space-y-2 pt-2 border-t border-[var(--rom-border)]">
                      <div className="flex items-center gap-1.5 font-medium text-[11px]">
                        <Clock className="w-3.5 h-3.5" style={{ color: "var(--rom-accent)" }} />
                        <span>Reminders</span>
                      </div>
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!newRemTitle.trim()) return;
                          const mins = Math.max(1, Number(newRemMinutes) || 30);
                          const dueAt = formatLocalReminderDueAt(new Date(Date.now() + mins * 60_000));
                          await addReminder({
                            title: newRemTitle.trim(),
                            dueAt,
                            category: "personal",
                          });
                          setNewRemTitle("");
                          setReminders(await listReminders(false));
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          aria-label="Reminder title"
                          value={newRemTitle}
                          onChange={(e) => setNewRemTitle(e.target.value)}
                          placeholder="Remind me to..."
                          className="rom-input flex-1 px-2 py-1 text-[11px]"
                        />
                        <input
                          type="number"
                          aria-label="Minutes from now"
                          min={1}
                          value={newRemMinutes}
                          onChange={(e) => setNewRemMinutes(e.target.value)}
                          className="rom-input w-14 px-1.5 py-1 text-[11px]"
                          title="Minutes from now"
                        />
                        <button
                          type="submit"
                          className="rom-btn-primary inline-flex items-center gap-1 px-2 py-1 text-[10px] cursor-pointer"
                        >
                          <Plus className="w-3 h-3" /> Add
                        </button>
                      </form>
                      {reminders.length > 0 && (
                        <div className="space-y-1">
                          {reminders.slice(0, 5).map((r) => (
                            <div
                              key={r.id}
                              style={{ backgroundColor: "var(--rom-surface-subtle)" }}
                              className="flex items-center justify-between gap-2 text-[11px] rounded px-2 py-1"
                            >
                              <span className="truncate">{r.title}</span>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await snoozeReminder(r.id, 15);
                                    setReminders(await listReminders(false));
                                  }}
                                  className="rom-btn px-1.5 py-0.5 text-[9px] cursor-pointer"
                                >
                                  +15m
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await completeReminder(r.id, true);
                                    setReminders(await listReminders(false));
                                  }}
                                  className="rom-btn px-1.5 py-0.5 text-[9px] cursor-pointer"
                                >
                                  Done
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete reminder "${r.title}"`}
                                  onClick={async () => {
                                    await deleteReminder(r.id);
                                    setReminders(await listReminders(false));
                                  }}
                                  className="p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Focus Radar (mounted only when drawer is open) */}
                    {showAdvancedToday && (
                      <div className="pt-2 border-t border-[var(--rom-border)]">
                        <RadarTab
                          settings={settings}
                          activeContext={activeContext}
                          contextAnchor={null}
                          teamsState={null}
                          onClearAnchor={() => void clearContextAnchor()}
                          onJumpToCalls={() => {
                            setTab("brain");
                            setShowMemoryVault(true);
                            setMemorySub("vault");
                            setVaultInitialSubTab("calls");
                          }}
                        />
                      </div>
                    )}

                    {/* Maintenance & Optional Token */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--rom-border)]">
                      <button
                        type="button"
                        disabled={unloading}
                        onClick={async () => {
                          setUnloading(true);
                          try {
                            await unloadOllamaModel();
                          } finally {
                            setUnloading(false);
                          }
                        }}
                        className="rom-btn px-2.5 py-1 text-[10px] cursor-pointer"
                      >
                        {unloading ? "Freeing..." : "Free AI RAM"}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await clearScreenRecall();
                          setRecallStats(await getScreenRecallStats());
                        }}
                        className="rom-btn px-2.5 py-1 text-[10px] cursor-pointer"
                      >
                        Clear Screen History ({recallStats?.totalSnapshots ?? 0})
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="password"
                        aria-label="Optional GitHub update token"
                        value={tokenDraft}
                        onChange={(e) => {
                          dirtyFieldsRef.current.token = true;
                          setTokenDraft(e.target.value);
                        }}
                        placeholder="Optional GitHub token (private updates)"
                        className="rom-input flex-1 px-2 py-1 text-[10px]"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await patch({ githubUpdateToken: tokenDraft.trim() });
                          dirtyFieldsRef.current.token = false;
                        }}
                        className="rom-btn px-2 py-1 text-[10px] cursor-pointer"
                      >
                        Save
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
