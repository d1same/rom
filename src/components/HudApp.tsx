import React, { useCallback, useEffect, useState } from "react";
import {
  Archive,
  Camera,
  Compass,
  Download,
  EyeOff,
  MessageSquareText,
  Settings,
  Sparkles,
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
import { getThemeMeta } from "../lib/themes";
import { MascotRenderer } from "../skins/MascotRenderer";
import { RadarTab } from "./tabs/RadarTab";
import { AssistTab } from "./tabs/AssistTab";
import { HaloReplyTab } from "./tabs/HaloReplyTab";
import { VaultTab } from "./tabs/VaultTab";
import { SettingsTab } from "./tabs/SettingsTab";
import { SecretBanner } from "./ui/SecretBanner";

const TABS: { id: HudTab; label: string; icon: React.ReactNode }[] = [
  { id: "radar", label: "Radar", icon: <Compass className="w-3.5 h-3.5" /> },
  { id: "assist", label: "Assist", icon: <Sparkles className="w-3.5 h-3.5" /> },
  { id: "reply", label: "Reply", icon: <MessageSquareText className="w-3.5 h-3.5" /> },
  { id: "vault", label: "Vault", icon: <Archive className="w-3.5 h-3.5" /> },
  { id: "settings", label: "Settings", icon: <Settings className="w-3.5 h-3.5" /> },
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

  // Gentle ADHD nudges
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

  const themeVars = {
    ["--rom-accent" as string]: theme.accent,
    ["--rom-accent-soft" as string]: theme.accentSoft,
    ["--rom-border" as string]: theme.border,
  } as React.CSSProperties;

  return (
    <div style={themeVars} className="w-full h-full p-2 bg-transparent">
      <div
        style={{
          backgroundColor: `${theme.bgSurface}f5`,
          borderColor: theme.border,
        }}
        className="w-full h-full flex flex-col rounded-2xl border shadow-[0_18px_50px_rgba(0,0,0,0.68)] overflow-hidden backdrop-blur-xl"
      >
        {/* === DRAGGABLE HEADER === */}
        <header
          data-tauri-drag-region
          style={{ backgroundColor: theme.bgCard }}
          className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-800/90 cursor-move"
        >
          <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0">
            <MascotRenderer
              skin={settings.skin}
              state={mascotState}
              alertCount={3}
              size={34}
            />
            <div data-tauri-drag-region className="leading-tight min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-tight text-slate-100">
                  Rom
                </span>
                <span
                  title={
                    ollama?.reachable
                      ? `Local Ollama connected (${settings.ollamaModel})`
                      : "Local Ollama offline"
                  }
                  className={`inline-block w-2 h-2 rounded-full ${
                    ollama?.reachable
                      ? "bg-emerald-400 shadow-[0_0_8px_#6bf5c5]"
                      : "bg-amber-400"
                  }`}
                />
                {settings.stealthOnScreenShare && (
                  <span
                    title="Stealth HUD ON — invisible on Teams & Take Control screen shares"
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--rom-accent-soft)] border border-[var(--rom-border)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--rom-accent)]"
                  >
                    <EyeOff className="w-2.5 h-2.5" />
                    STEALTH
                  </span>
                )}
              </div>
              <div className="text-[10px] text-slate-400 truncate">
                100% Local · {settings.ollamaModel} · $0 Token Burn
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {updateInfo?.updateAvailable && (
              <button
                onClick={() => setActiveTab("settings")}
                title={`Update v${updateInfo.latestVersion} available — click to install!`}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-400/20 border border-emerald-400/50 px-2 py-0.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-400/30 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                v{updateInfo.latestVersion}
              </button>
            )}
            <button
              onClick={() => void startRegionSnip("vision")}
              title="Region Snip Vision (Ctrl+Shift+X)"
              className="rounded-lg p-1.5 text-slate-400 hover:text-cyan-300 hover:bg-slate-800/80 transition cursor-pointer"
            >
              <Camera className="w-4 h-4" />
            </button>
            <button
              onClick={() => void hideHud()}
              title="Close HUD (Esc)"
              className="rounded-lg p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* === CLEAN 5-TAB NAVIGATION === */}
        <nav className="grid grid-cols-5 gap-1 px-2.5 py-2 border-b border-slate-800/80 bg-black/15">
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 px-1 text-[10px] font-semibold transition cursor-pointer ${
                  active
                    ? "bg-[var(--rom-accent-soft)] text-[var(--rom-accent)] border border-[var(--rom-border)]"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 border border-transparent"
                }`}
              >
                {t.icon}
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* === ACTIVE WORKSPACE === */}
        <main className="flex-1 overflow-y-auto rom-scroll p-3.5 space-y-3">
          {showSecretBanner && (
            <SecretBanner
              kind={secretAlertKind}
              autoClearSeconds={settings.clipboardSecretAutoClearSec}
              onDismiss={() => setShowSecretBanner(false)}
            />
          )}

          {/* Automatic First-Run / Reinstall Model Download Progress Banner */}
          {modelProgress && (
            <div className="rounded-xl border border-cyan-400/40 bg-cyan-500/12 p-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-cyan-200 truncate">
                  {modelProgress.error
                    ? `AI Setup Error: ${modelProgress.error}`
                    : `${modelProgress.model}: ${modelProgress.status}`}
                </span>
                <span className="font-mono text-[11px] text-cyan-300 shrink-0">
                  {modelProgress.totalMb > 0
                    ? `${modelProgress.completedMb}/${modelProgress.totalMb} MB (${modelProgress.percent}%)`
                    : `${modelProgress.percent}%`}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  style={{ width: `${modelProgress.percent}%` }}
                  className="h-full bg-cyan-400 transition-all duration-200"
                />
              </div>
            </div>
          )}

          {/* Rabbit-Hole Brake (Hyperfocus Drift Nudge) */}
          {rabbitNudge && (
            <div className="rounded-xl border border-amber-400/40 bg-amber-500/12 p-2.5 text-xs text-amber-100 space-y-2">
              <div>
                <strong>Rabbit-Hole Check:</strong> {rabbitNudge.minutes}m on{" "}
                <span className="underline">{rabbitNudge.ticketOrTitle}</span> — still making progress?
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setRabbitNudge(null)}
                  className="rounded-lg bg-slate-900/70 border border-slate-700 px-2 py-1 text-[10px] font-semibold cursor-pointer"
                >
                  Keep Going (+15m)
                </button>
                <button
                  onClick={() => {
                    setRabbitNudge(null);
                    setActiveTab("assist");
                    setAssistSubTab("troubleshoot");
                  }}
                  className="rounded-lg bg-amber-400/20 border border-amber-400/45 px-2 py-1 text-[10px] font-semibold text-amber-200 cursor-pointer"
                >
                  Fresh Angle
                </button>
                <button
                  onClick={() => {
                    setRabbitNudge(null);
                    setActiveTab("reply");
                  }}
                  className="rounded-lg bg-emerald-400/20 border border-emerald-400/45 px-2 py-1 text-[10px] font-semibold text-emerald-200 cursor-pointer"
                >
                  Park & Draft Update
                </button>
              </div>
            </div>
          )}

          {/* Reading-Overwhelm Rescue Nudge */}
          {readingNudge && (
            <div className="rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-3 py-2 flex items-center justify-between gap-2 text-xs text-cyan-100">
              <span className="truncate">
                Long page? Highlight & press <kbd className="font-mono">Ctrl+C×2</kbd> to <strong>Shrink It</strong>!
              </span>
              <button
                onClick={() => setReadingNudge(null)}
                className="text-cyan-300 text-xs cursor-pointer"
              >
                ×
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

        {/* === CALM FOOTER SHORTCUT HINT === */}
        <footer
          style={{ backgroundColor: theme.bgCard }}
          className="flex items-center justify-between px-3.5 py-2 border-t border-slate-800/80 text-[10px] text-slate-500"
        >
          <span>
            <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">Ctrl+C×2</kbd> Assist ·{" "}
            <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">Ctrl+Shift+X</kbd> Snip ·{" "}
            <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">Ctrl+Alt+V</kbd> Voice
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">Ctrl+Shift+Space</kbd> Hide
          </span>
        </footer>
      </div>
    </div>
  );
};
