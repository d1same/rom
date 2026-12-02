import React, { useCallback, useEffect, useState } from "react";
import {
  Bug,
  Camera,
  EyeOff,
  MessageSquareText,
  Settings,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import type {
  HardwareProfile,
  HudTab,
  MascotState,
  OllamaStatus,
  RomSettings,
} from "../types/rom";
import {
  DEFAULT_SETTINGS,
  checkOllamaStatus,
  getHardwareProfile,
  getSettings,
  hideHud,
  onRomEvent,
  startRegionSnip,
  updateSettings,
} from "../lib/tauriApi";
import { detectSuggestedTab } from "../lib/prompts";
import { MascotRenderer } from "../skins/MascotRenderer";
import { ShrinkItTab } from "./tabs/ShrinkItTab";
import { TroubleshootTab } from "./tabs/TroubleshootTab";
import { ErrorDecoderTab } from "./tabs/ErrorDecoderTab";
import { HaloReplyTab } from "./tabs/HaloReplyTab";
import { SettingsTab } from "./tabs/SettingsTab";
import { SecretBanner } from "./ui/SecretBanner";

const TABS: { id: HudTab; label: string; icon: React.ReactNode }[] = [
  { id: "shrink", label: "Shrink It", icon: <Sparkles className="w-3.5 h-3.5" /> },
  { id: "troubleshoot", label: "1-Step Fix", icon: <Wrench className="w-3.5 h-3.5" /> },
  { id: "error", label: "Error ID", icon: <Bug className="w-3.5 h-3.5" /> },
  { id: "reply", label: "Halo Reply", icon: <MessageSquareText className="w-3.5 h-3.5" /> },
  { id: "settings", label: "Settings", icon: <Settings className="w-3.5 h-3.5" /> },
];

export const HudApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);
  const [mascotState, setMascotState] = useState<MascotState>("idle");
  const [activeTab, setActiveTab] = useState<HudTab>("shrink");
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);

  const [incomingText, setIncomingText] = useState<string | undefined>();
  const [incomingImage, setIncomingImage] = useState<string | undefined>();
  const [blackFrameWarn, setBlackFrameWarn] = useState(false);
  const [secretAlertKind, setSecretAlertKind] = useState<string | null>(null);
  const [showSecretBanner, setShowSecretBanner] = useState(false);

  const refreshDiagnostics = useCallback(async () => {
    const [hw, ol] = await Promise.all([
      getHardwareProfile(),
      checkOllamaStatus(),
    ]);
    setHardware(hw);
    setOllama(ol);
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
    void onRomEvent<HudTab>("rom://switch-tab", (tab) => {
      if (tab) setActiveTab(tab);
    }).then((u) => unlisteners.push(u));

    void onRomEvent<{ text: string }>("rom://double-copy", ({ text }) => {
      const targetTab = detectSuggestedTab(text);
      setIncomingText(text);
      setBlackFrameWarn(false);
      setActiveTab(targetTab);
    }).then((u) => unlisteners.push(u));

    void onRomEvent<{
      imageBase64: string;
      blackFrameDetected: boolean;
    }>("rom://snip-captured", (cap) => {
      setBlackFrameWarn(cap.blackFrameDetected);
      setIncomingImage(cap.blackFrameDetected ? undefined : cap.imageBase64);
      setActiveTab("shrink");
    }).then((u) => unlisteners.push(u));

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void hideHud();
      }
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

  return (
    <div className="w-full h-full p-2 bg-transparent">
      <div className="w-full h-full flex flex-col rounded-2xl bg-[#161d24]/96 border border-emerald-400/20 shadow-[0_18px_50px_rgba(0,0,0,0.65)] overflow-hidden backdrop-blur-xl">
        {/* === DRAGGABLE HEADER BAR === */}
        <header
          data-tauri-drag-region
          className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-800/90 bg-[#12181f] cursor-move"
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
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-400/10 border border-emerald-400/25 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300"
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
            <button
              onClick={() => void startRegionSnip()}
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

        {/* === NAVIGATION TABS === */}
        <nav className="grid grid-cols-5 gap-1 px-2.5 py-2 border-b border-slate-800/80 bg-[#141b22]">
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 px-1 text-[10px] font-semibold transition cursor-pointer ${
                  active
                    ? "bg-emerald-400/15 text-emerald-200 border border-emerald-400/40"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent"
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

          {activeTab === "shrink" && (
            <ShrinkItTab
              initialText={incomingText}
              initialImageBase64={incomingImage}
              blackFrameWarning={blackFrameWarn}
              onSecretDetected={handleSecretDetected}
              onClearIncoming={clearIncoming}
            />
          )}

          {activeTab === "troubleshoot" && (
            <TroubleshootTab onSecretDetected={handleSecretDetected} />
          )}

          {activeTab === "error" && (
            <ErrorDecoderTab
              initialText={incomingText}
              initialImageBase64={incomingImage}
              onSecretDetected={handleSecretDetected}
              onClearIncoming={clearIncoming}
            />
          )}

          {activeTab === "reply" && (
            <HaloReplyTab
              settings={settings}
              onSecretDetected={handleSecretDetected}
            />
          )}

          {activeTab === "settings" && (
            <SettingsTab
              settings={settings}
              hardware={hardware}
              ollama={ollama}
              onUpdateSettings={handleUpdateSettings}
              onRefreshDiagnostics={refreshDiagnostics}
            />
          )}
        </main>

        {/* === CALM FOOTER SHORTCUT HINT === */}
        <footer className="flex items-center justify-between px-3.5 py-2 border-t border-slate-800/80 bg-[#12181f] text-[10px] text-slate-500">
          <span>
            <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
              Ctrl+C×2
            </kbd>{" "}
            Instant Assist ·{" "}
            <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
              Ctrl+Shift+X
            </kbd>{" "}
            Snip
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
              Ctrl+Shift+Space
            </kbd>{" "}
            Hide
          </span>
        </footer>
      </div>
    </div>
  );
};
