import React, { useCallback, useEffect, useState } from "react";
import {
  Archive,
  Camera,
  Compass,
  Download,
  EyeOff,
  FileText,
  MessageSquareText,
  Settings,
  X,
} from "lucide-react";
import type {
  ActiveWindowContext,
  AssistSubTab,
  ContextAnchor,
  HardwareProfile,
  HudTab,
  MascotState,
  ModelProgressEvent,
  OllamaStatus,
  RomSettings,
  TeamsLiveState,
  UpdateInfo,
  VaultSubTab,
} from "../types/rom";
import {
  DEFAULT_SETTINGS,
  checkOllamaStatus,
  getActiveContext,
  getContextAnchor,
  getHardwareProfile,
  getSettings,
  hideHud,
  onRomEvent,
  startRegionSnip,
  updateSettings,
} from "../lib/tauriApi";
import { detectSuggestedAssistSubTab } from "../lib/prompts";
import { getThemeMeta, themeCssVars } from "../lib/themes";
import { MascotRenderer } from "../skins/MascotRenderer";
import { CommandBar } from "./CommandBar";
import { RadarTab } from "./tabs/RadarTab";
import { AssistTab } from "./tabs/AssistTab";
import { HaloReplyTab } from "./tabs/HaloReplyTab";
import { VaultTab } from "./tabs/VaultTab";
import { SettingsTab } from "./tabs/SettingsTab";
import { SecretBanner } from "./ui/SecretBanner";

const TABS: { id: HudTab; label: string; icon: React.ReactNode }[] = [
  { id: "radar", label: "Radar", icon: <Compass className="w-3.5 h-3.5" strokeWidth={1.75} /> },
  { id: "assist", label: "Assist", icon: <FileText className="w-3.5 h-3.5" strokeWidth={1.75} /> },
  { id: "reply", label: "Reply", icon: <MessageSquareText className="w-3.5 h-3.5" strokeWidth={1.75} /> },
  { id: "vault", label: "Vault", icon: <Archive className="w-3.5 h-3.5" strokeWidth={1.75} /> },
  { id: "settings", label: "Settings", icon: <Settings className="w-3.5 h-3.5" strokeWidth={1.75} /> },
];

export const HudApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [mascotState, setMascotState] = useState<MascotState>("idle");
  const [activeTab, setActiveTab] = useState<HudTab>("radar");
  const [assistSubTab, setAssistSubTab] = useState<AssistSubTab>("shrink");
  const [vaultSubTab, setVaultSubTab] = useState<VaultSubTab>("fixes");

  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [activeContext, setActiveContext] = useState<ActiveWindowContext | null>(null);
  const [contextAnchor, setContextAnchor] = useState<ContextAnchor | null>(null);
  const [teamsState, setTeamsState] = useState<TeamsLiveState | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [modelProgress, setModelProgress] = useState<ModelProgressEvent | null>(null);

  const [incomingText, setIncomingText] = useState<string | undefined>();
  const [incomingImage, setIncomingImage] = useState<string | undefined>();
  const [blackFrameWarn, setBlackFrameWarn] = useState(false);
  const [secretAlertKind, setSecretAlertKind] = useState<string | null>(null);
  const [showSecretBanner, setShowSecretBanner] = useState(false);

  // Gentle focus check-ins
  const [rabbitNudge, setRabbitNudge] = useState<{
    ticketOrTitle: string;
    minutes: number;
  } | null>(null);
  const [readingNudge, setReadingNudge] = useState<{ title: string } | null>(null);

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
    void onRomEvent<{ title: string }>("rom://reading-nudge", setReadingNudge).then((u) =>
      unlisteners.push(u)
    );

    void onRomEvent<string>("rom://switch-tab", (tab) => {
      if (tab === "shrink" || tab === "troubleshoot" || tab === "error") {
        setActiveTab("assist");
        setAssistSubTab(tab);
      } else if (["radar", "assist", "reply", "vault", "settings"].includes(tab)) {
        setActiveTab(tab as HudTab);
      }
    }).then((u) => unlisteners.push(u));

    void onRomEvent<{ text: string }>("rom://double-copy", ({ text }) => {
      const sub = detectSuggestedAssistSubTab(text);
      setIncomingText(text);
      setBlackFrameWarn(false);
      setAssistSubTab(sub);
      setActiveTab("assist");
    }).then((u) => unlisteners.push(u));

    void onRomEvent<{
      imageBase64: string;
      blackFrameDetected: boolean;
    }>("rom://snip-captured", (cap) => {
      setBlackFrameWarn(cap.blackFrameDetected);
      setIncomingImage(cap.blackFrameDetected ? undefined : cap.imageBase64);
      setAssistSubTab("shrink");
      setActiveTab("assist");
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
        {/* === DRAGGABLE ARCHITECTURAL HEADER === */}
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
                    title="Stealth HUD ON — invisible on Teams & Take Control screen shares"
                    style={{
                      backgroundColor: "var(--rom-accent-soft)",
                      borderColor: "var(--rom-border-strong)",
                      color: "var(--rom-accent)",
                    }}
                    className="inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 text-[9px] font-semibold tracking-wider uppercase"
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
                Local · {settings.ollamaModel} · $0
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {updateInfo?.updateAvailable && (
              <button
                onClick={() => setActiveTab("settings")}
                title={`Update v${updateInfo.latestVersion} available — click to install`}
                className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--rom-accent)] text-[var(--rom-accent-fg)] px-2 py-1 text-[10px] font-semibold cursor-pointer"
              >
                <Download className="w-3 h-3" strokeWidth={1.75} />
                v{updateInfo.latestVersion}
              </button>
            )}
            <button
              onClick={() => void startRegionSnip("vision")}
              title="Region Snip Vision (Ctrl+Shift+X)"
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              onClick={() => void hideHud()}
              title="Close HUD (Esc)"
              style={{ color: "var(--rom-text-sec)" }}
              className="rounded-[4px] p-1.5 hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* === ASK ROM COMMAND BAR (WEB SEARCH, OPEN APPS, CALL CONTROLS, NET DIAG) === */}
        <CommandBar onSecretDetected={handleSecretDetected} />

        {/* === STRAIGHT 5-TAB NAVIGATION BAR === */}
        <nav
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
          }}
          className="grid grid-cols-5 border-b px-2 pt-1.5 gap-1"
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
                className="flex items-center justify-center gap-1.5 rounded-t-[4px] border-b-2 py-2 px-1 text-[11px] font-medium hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
              >
                {t.icon}
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* === ACTIVE WORKSPACE === */}
        <main className="flex-1 overflow-y-auto rom-scroll p-3 space-y-3">
          {showSecretBanner && (
            <SecretBanner
              kind={secretAlertKind}
              autoClearSeconds={settings.clipboardSecretAutoClearSec}
              onDismiss={() => setShowSecretBanner(false)}
            />
          )}

          {/* Automatic First-Run / Reinstall Hugging Face Model Download Bar */}
          {modelProgress && (
            <div className="rom-panel p-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium truncate">
                  {modelProgress.error
                    ? `AI Setup Error: ${modelProgress.error}`
                    : `${modelProgress.model} — ${modelProgress.status}`}
                </span>
                <span
                  style={{ color: "var(--rom-accent)" }}
                  className="font-mono text-[11px] shrink-0"
                >
                  {modelProgress.totalMb > 0
                    ? `${modelProgress.completedMb}/${modelProgress.totalMb} MB (${modelProgress.percent}%)`
                    : `${modelProgress.percent}%`}
                </span>
              </div>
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
            </div>
          )}

          {/* Time-Check Nudge */}
          {rabbitNudge && (
            <div className="rom-panel p-2.5 text-xs space-y-2 border-l-2 border-l-amber-500">
              <div>
                <strong>Time Check:</strong> {rabbitNudge.minutes}m on{" "}
                <span className="underline">{rabbitNudge.ticketOrTitle}</span> — still moving forward?
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setRabbitNudge(null)}
                  className="rom-btn px-2 py-1 text-[10px] font-medium cursor-pointer"
                >
                  Keep Going (+15m)
                </button>
                <button
                  onClick={() => {
                    setRabbitNudge(null);
                    setActiveTab("assist");
                    setAssistSubTab("troubleshoot");
                  }}
                  className="rom-btn px-2 py-1 text-[10px] font-medium cursor-pointer"
                >
                  Fresh Angle
                </button>
                <button
                  onClick={() => {
                    setRabbitNudge(null);
                    setActiveTab("reply");
                  }}
                  className="rom-btn-primary px-2 py-1 text-[10px] cursor-pointer"
                >
                  Park & Draft Update
                </button>
              </div>
            </div>
          )}

          {/* Long-Page Reading Rescue Nudge */}
          {readingNudge && (
            <div className="rom-panel px-2.5 py-2 flex items-center justify-between gap-2 text-xs">
              <span className="truncate">
                Long doc? Highlight & press <kbd className="rom-kbd">Ctrl+C×2</kbd> to{" "}
                <strong>Shrink It</strong>.
              </span>
              <button
                onClick={() => setReadingNudge(null)}
                style={{ color: "var(--rom-text-muted)" }}
                className="p-0.5 hover:opacity-80 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {activeTab === "radar" && (
            <RadarTab
              settings={settings}
              activeContext={activeContext}
              contextAnchor={contextAnchor}
              teamsState={teamsState}
              onClearAnchor={() => setContextAnchor(null)}
              onJumpToCalls={() => {
                setVaultSubTab("calls");
                setActiveTab("vault");
              }}
            />
          )}

          {activeTab === "assist" && (
            <AssistTab
              subTab={assistSubTab}
              onChangeSubTab={setAssistSubTab}
              initialText={incomingText}
              initialImageBase64={incomingImage}
              blackFrameWarning={blackFrameWarn}
              onSecretDetected={handleSecretDetected}
              onClearIncoming={clearIncoming}
            />
          )}

          {activeTab === "reply" && (
            <HaloReplyTab
              settings={settings}
              activeContext={activeContext}
              onSecretDetected={handleSecretDetected}
            />
          )}

          {activeTab === "vault" && <VaultTab initialSubTab={vaultSubTab} />}

          {activeTab === "settings" && (
            <SettingsTab
              settings={settings}
              hardware={hardware}
              ollama={ollama}
              updateInfo={updateInfo}
              onUpdateInfoChange={setUpdateInfo}
              onUpdateSettings={handleUpdateSettings}
              onRefreshDiagnostics={refreshDiagnostics}
            />
          )}
        </main>

        {/* === COMPACT FOOTER SHORTCUT STRIP === */}
        <footer
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
            color: "var(--rom-text-muted)",
          }}
          className="flex items-center justify-between px-3 py-1.5 border-t text-[10px]"
        >
          <span>
            <kbd className="rom-kbd">Ctrl+Shift+K</kbd> Ask ·{" "}
            <kbd className="rom-kbd">Ctrl+C×2</kbd> Assist ·{" "}
            <kbd className="rom-kbd">Ctrl+Shift+X</kbd> Snip
          </span>
          <span>
            <kbd className="rom-kbd">Ctrl+Shift+Space</kbd> Hide
          </span>
        </footer>
      </div>
    </div>
  );
};
