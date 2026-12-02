import React, { useCallback, useEffect, useState } from "react";
import {
  Camera,
  Compass,
  Download,
  EyeOff,
  MessageSquare,
  Pin,
  PinOff,
  Settings,
  X,
} from "lucide-react";
import type {
  ActiveWindowContext,
  ContextAnchor,
  HardwareProfile,
  HudTab,
  MascotState,
  ModelProgressEvent,
  OllamaStatus,
  RomSettings,
  TeamsLiveState,
  TodaySection,
  UpdateInfo,
  VaultSubTab,
} from "../types/rom";
import {
  DEFAULT_SETTINGS,
  autoSetupLocalAi,
  checkOllamaStatus,
  getActiveContext,
  getContextAnchor,
  getHardwareProfile,
  getModelProgress,
  getSettings,
  hideHud,
  onRomEvent,
  setHudPinned,
  startRegionSnip,
  updateSettings,
} from "../lib/tauriApi";
import { getThemeMeta, themeCssVars } from "../lib/themes";
import { MascotRenderer } from "../skins/MascotRenderer";
import { ChatTab, type ChatMode } from "./tabs/ChatTab";
import { TodayTab } from "./tabs/TodayTab";
import { SettingsTab } from "./tabs/SettingsTab";
import { SecretBanner } from "./ui/SecretBanner";

const TABS: { id: HudTab; label: string; icon: React.ReactNode }[] = [
  { id: "chat", label: "Chat", icon: <MessageSquare className="w-3.5 h-3.5" strokeWidth={1.75} /> },
  { id: "today", label: "Today", icon: <Compass className="w-3.5 h-3.5" strokeWidth={1.75} /> },
  { id: "settings", label: "Settings", icon: <Settings className="w-3.5 h-3.5" strokeWidth={1.75} /> },
];

export const HudApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [mascotState, setMascotState] = useState<MascotState>("idle");
  const [activeTab, setActiveTab] = useState<HudTab>("chat");
  const [hudPinned, setHudPinnedState] = useState(false);
  const [chatMode, setChatMode] = useState<ChatMode>("ask");
  const [todaySection, setTodaySection] = useState<TodaySection>("radar");

  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [activeContext, setActiveContext] = useState<ActiveWindowContext | null>(null);
  const [contextAnchor, setContextAnchor] = useState<ContextAnchor | null>(null);
  const [teamsState, setTeamsState] = useState<TeamsLiveState | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [modelProgress, setModelProgress] = useState<ModelProgressEvent | null>(null);

  const [clipboardPreview, setClipboardPreview] = useState<string | null>(null);
  const [incomingText, setIncomingText] = useState<string | undefined>();
  const [incomingMode, setIncomingMode] = useState<ChatMode>("shrink");
  const [incomingImage, setIncomingImage] = useState<string | undefined>();
  const [blackFrameWarn, setBlackFrameWarn] = useState(false);
  const [secretAlertKind, setSecretAlertKind] = useState<string | null>(null);
  const [showSecretBanner, setShowSecretBanner] = useState(false);

  const [rabbitNudge, setRabbitNudge] = useState<{
    ticketOrTitle: string;
    minutes: number;
  } | null>(null);

  const theme = getThemeMeta(settings.theme);

  const refreshDiagnostics = useCallback(async () => {
    const [hw, ol, ctx, anchor] = await Promise.all([
      getHardwareProfile(),
      checkOllamaStatus(),
      getActiveContext(),
      getContextAnchor(),
    ]);
    setHardware(hw);
    setOllama(ol);
    if (ctx) setActiveContext(ctx);
    if (anchor) setContextAnchor(anchor);
  }, []);

  useEffect(() => {
    void getSettings().then(setSettings);
    void refreshDiagnostics();
    void getModelProgress().then((p) => {
      if (p && (!p.done || p.error)) {
        setModelProgress(p);
      }
    });

    const unlisteners: Array<() => void> = [];

    void onRomEvent<RomSettings>("rom://settings-updated", setSettings).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<MascotState>("rom://mascot-state", setMascotState).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<ActiveWindowContext>("rom://active-context", setActiveContext).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<ContextAnchor>("rom://context-anchor", setContextAnchor).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<TeamsLiveState>("rom://teams-state", setTeamsState).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<UpdateInfo>("rom://update-available", setUpdateInfo).then((u) =>
      unlisteners.push(u)
    );
    void onRomEvent<ModelProgressEvent>("rom://model-progress", (ev) => {
      setModelProgress(ev);
      if (ev.done && !ev.error) {
        void refreshDiagnostics();
        setTimeout(() => setModelProgress(null), 4000);
      }
    }).then((u) => unlisteners.push(u));
    void onRomEvent<{ ticketOrTitle: string; minutes: number }>(
      "rom://rabbit-hole-nudge",
      setRabbitNudge
    ).then((u) => unlisteners.push(u));
    void onRomEvent<{ text: string }>("rom://clipboard-preview", ({ text }) => {
      setClipboardPreview(text);
    }).then((u) => unlisteners.push(u));

    void onRomEvent<boolean>("rom://focus-command-bar", () => {
      setActiveTab("chat");
    }).then((u) => unlisteners.push(u));

    void onRomEvent<string>("rom://switch-tab", (tab) => {
      if (tab === "chat" || tab === "assist") {
        setActiveTab("chat");
      } else if (tab === "shrink" || tab === "error") {
        setActiveTab("chat");
        setChatMode("shrink");
      } else if (tab === "troubleshoot" || tab === "fix") {
        setActiveTab("chat");
        setChatMode("fix");
      } else if (tab === "reply") {
        setActiveTab("chat");
        setChatMode("reply");
      } else if (tab === "today" || tab === "radar") {
        setActiveTab("today");
        setTodaySection("radar");
      } else if (tab === "memory") {
        setActiveTab("today");
        setTodaySection("memory");
      } else if (tab === "vault" || tab === "fixes" || tab === "recap" || tab === "calls") {
        setActiveTab("today");
        setTodaySection(tab === "vault" ? "fixes" : (tab as VaultSubTab));
      } else if (tab === "settings") {
        setActiveTab("settings");
      }
    }).then((u) => unlisteners.push(u));

    void onRomEvent<{ text: string; mode?: string }>("rom://double-copy", ({ text, mode }) => {
      const m: ChatMode =
        mode === "reply" ? "reply" : mode === "fix" ? "fix" : "shrink";
      setIncomingMode(m);
      setIncomingText(text);
      setBlackFrameWarn(false);
      setChatMode(m);
      setActiveTab("chat");
    }).then((u) => unlisteners.push(u));

    void onRomEvent<{
      imageBase64: string;
      blackFrameDetected: boolean;
    }>("rom://snip-captured", (cap) => {
      setBlackFrameWarn(cap.blackFrameDetected);
      setIncomingImage(cap.blackFrameDetected ? undefined : cap.imageBase64);
      setActiveTab("chat");
    }).then((u) => unlisteners.push(u));

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") void hideHud();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      for (const fn of unlisteners) fn();
    };
  }, [refreshDiagnostics]);

  const handleUpdateSettings = async (next: RomSettings) => {
    const saved = await updateSettings(next);
    setSettings(saved);
  };

  const handleSecretDetected = (kind: string | null) => {
    setSecretAlertKind(kind);
    setShowSecretBanner(true);
  };

  const clearIncoming = useCallback(() => {
    setIncomingText(undefined);
    setIncomingImage(undefined);
  }, []);

  const vars = themeCssVars(theme) as React.CSSProperties;

  return (
    <div style={vars} className="w-full h-full p-1.5 bg-transparent">
      <div
        style={{
          backgroundColor: "var(--rom-bg-window)",
          borderColor: "var(--rom-border-strong)",
          color: "var(--rom-text)",
        }}
        className="w-full h-full flex flex-col rounded-[7px] border shadow-[0_14px_40px_rgba(0,0,0,0.52)] overflow-hidden"
      >
        {/* === CLEAN HEADER === */}
        <header
          data-tauri-drag-region
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
          }}
          className="flex items-center justify-between gap-2 px-3 py-2 border-b cursor-move"
        >
          <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0">
            <MascotRenderer
              skin={settings.skin}
              state={mascotState}
              alertCount={3}
              size={32}
            />
            <div data-tauri-drag-region className="leading-tight min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] font-semibold tracking-tight">Rom</span>
                <span
                  title={
                    ollama?.activeModelInstalled
                      ? `Local model ready (${settings.ollamaModel})`
                      : "Downloading local model..."
                  }
                  style={{
                    backgroundColor: ollama?.activeModelInstalled
                      ? "var(--rom-accent)"
                      : "#e59a3c",
                  }}
                  className="inline-block w-1.5 h-1.5 rounded-[2px]"
                />
                {settings.stealthOnScreenShare && (
                  <span
                    title="Invisible on Teams & Take Control screen shares"
                    style={{
                      backgroundColor: "var(--rom-accent-soft)",
                      borderColor: "var(--rom-border-strong)",
                      color: "var(--rom-accent)",
                    }}
                    className="inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                  >
                    <EyeOff className="w-2.5 h-2.5" strokeWidth={1.75} />
                    Stealth
                  </span>
                )}
              </div>
              <div
                style={{ color: "var(--rom-text-muted)" }}
                className="text-[10px] font-mono truncate"
              >
                Local · {settings.ollamaModel}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {updateInfo?.updateAvailable && (
              <button
                onClick={() => setActiveTab("settings")}
                title={`Update v${updateInfo.latestVersion} available`}
                className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--rom-accent)] text-[var(--rom-accent-fg)] px-2 py-1 text-[10px] font-semibold cursor-pointer"
              >
                <Download className="w-3 h-3" strokeWidth={1.75} />
                v{updateInfo.latestVersion}
              </button>
            )}
            <button
              onClick={() => void startRegionSnip("vision")}
              title={`Snip Screen Area (${settings.snipHotkey || "Off"})`}
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              onClick={async () => {
                const next = !hudPinned;
                setHudPinnedState(next);
                await setHudPinned(next);
              }}
              title={
                hudPinned
                  ? "Pinned open — click to auto-close when clicking away"
                  : "Auto-closes when you click away — click to pin open"
              }
              style={{
                color: hudPinned ? "var(--rom-accent)" : "var(--rom-text-muted)",
                backgroundColor: hudPinned ? "var(--rom-accent-soft)" : "transparent",
              }}
              className="rounded-[4px] p-1.5 hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              {hudPinned ? (
                <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
              ) : (
                <PinOff className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
            </button>
            <button
              onClick={() => void hideHud()}
              title="Close (Esc)"
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* === SIMPLE 3-TAB BAR (CHAT · TODAY · SETTINGS) === */}
        <nav
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
          }}
          className="grid grid-cols-3 border-b px-2 pt-1.5 gap-1"
        >
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                style={{
                  color: active ? "var(--rom-accent)" : "var(--rom-text-muted)",
                  borderBottomColor: active ? "var(--rom-accent)" : "transparent",
                  backgroundColor: active ? "var(--rom-accent-soft)" : "transparent",
                }}
                className="flex items-center justify-center gap-1.5 rounded-t-[4px] border-b-2 py-2 px-2 text-xs font-medium hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* === WORKSPACE === */}
        <main className="flex-1 min-h-0 flex flex-col p-3 gap-2.5 overflow-hidden">
          {showSecretBanner && (
            <SecretBanner
              kind={secretAlertKind}
              autoClearSeconds={settings.clipboardSecretAutoClearSec}
              onDismiss={() => setShowSecretBanner(false)}
            />
          )}

          {modelProgress && (
            <div
              className={`rom-panel p-2.5 space-y-1.5 text-xs shrink-0 ${
                modelProgress.error ? "border-l-2 border-l-rose-500" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`font-medium truncate ${modelProgress.error ? "text-rose-300" : ""}`}>
                  {modelProgress.error
                    ? `AI Setup Error: ${modelProgress.error}`
                    : `${modelProgress.model} — ${modelProgress.status}`}
                </span>
                {modelProgress.error ? (
                  <button
                    onClick={() => void autoSetupLocalAi(settings.ollamaModel)}
                    className="rom-btn-primary px-2 py-0.5 text-[10px] shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                ) : (
                  <span
                    style={{ color: "var(--rom-accent)" }}
                    className="font-mono text-[11px] shrink-0"
                  >
                    {modelProgress.totalMb > 0
                      ? `${modelProgress.completedMb}/${modelProgress.totalMb} MB (${modelProgress.percent}%)`
                      : modelProgress.completedMb > 0
                        ? `${modelProgress.completedMb} MB`
                        : `${modelProgress.percent}%`}
                  </span>
                )}
              </div>
              {!modelProgress.error && (
                <div
                  style={{ backgroundColor: "var(--rom-bg-input)" }}
                  className="h-1.5 w-full rounded-[2px] overflow-hidden"
                >
                  <div
                    style={{
                      width: `${modelProgress.percent}%`,
                      backgroundColor: "var(--rom-accent)",
                    }}
                    className="h-full transition-all duration-200"
                  />
                </div>
              )}
            </div>
          )}

          {rabbitNudge && (
            <div className="rom-panel p-2.5 text-xs space-y-2 border-l-2 border-l-amber-500 shrink-0">
              <div>
                <strong>Time Check:</strong> {rabbitNudge.minutes}m on{" "}
                <span className="underline">{rabbitNudge.ticketOrTitle}</span> — still moving forward?
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setRabbitNudge(null)}
                  className="rom-btn px-2 py-1 text-[10px] font-medium cursor-pointer"
                >
                  Keep Going
                </button>
                <button
                  onClick={() => {
                    setRabbitNudge(null);
                    setChatMode("fix");
                    setActiveTab("chat");
                  }}
                  className="rom-btn-primary px-2 py-1 text-[10px] cursor-pointer"
                >
                  Get Fresh Angle
                </button>
              </div>
            </div>
          )}

          {activeTab === "chat" && (
            <div className="flex-1 min-h-0 flex flex-col">
              <ChatTab
                settings={settings}
                activeContext={activeContext}
                clipboardPreview={clipboardPreview}
                incomingText={incomingText}
                incomingMode={incomingMode}
                incomingImage={incomingImage}
                blackFrameWarning={blackFrameWarn}
                initialMode={chatMode}
                onSecretDetected={handleSecretDetected}
                onClearIncoming={clearIncoming}
                onDismissClipboard={() => setClipboardPreview(null)}
              />
            </div>
          )}

          {activeTab === "today" && (
            <div className="flex-1 min-h-0 overflow-y-auto rom-scroll pr-0.5">
              <TodayTab
                settings={settings}
                activeContext={activeContext}
                contextAnchor={contextAnchor}
                teamsState={teamsState}
                initialSection={todaySection}
                onClearAnchor={() => setContextAnchor(null)}
              />
            </div>
          )}

          {activeTab === "settings" && (
            <div className="flex-1 min-h-0 overflow-y-auto rom-scroll pr-0.5">
              <SettingsTab
                settings={settings}
                hardware={hardware}
                ollama={ollama}
                modelProgress={modelProgress}
                updateInfo={updateInfo}
                onUpdateInfoChange={setUpdateInfo}
                onUpdateSettings={handleUpdateSettings}
                onRefreshDiagnostics={refreshDiagnostics}
              />
            </div>
          )}
        </main>

        {/* === COMPACT SHORTCUT FOOTER === */}
        <footer
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
            color: "var(--rom-text-muted)",
          }}
          className="flex items-center justify-between px-3 py-1.5 border-t text-[10px]"
        >
          <span>
            <kbd className="rom-kbd">{settings.askHotkey === "off" ? "Click Rom" : settings.askHotkey}</kbd> Ask ·{" "}
            <kbd className="rom-kbd">{settings.snipHotkey === "off" ? "Double-Click" : settings.snipHotkey}</kbd> Snip
          </span>
          <span>
            <kbd className="rom-kbd">{settings.toggleHotkey === "off" ? "Tray" : settings.toggleHotkey}</kbd> Hide
          </span>
        </footer>
      </div>
    </div>
  );
};
