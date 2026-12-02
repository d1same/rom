import React, { useEffect, useState } from "react";
import {
  Camera,
  Compass,
  EyeOff,
  FileText,
  Layers,
  Mic,
  MicOff,
  PhoneIncoming,
  Settings,
  Timer,
  Wrench,
} from "lucide-react";
import type { RomSettings, SkinId, ThemeId } from "../types/rom";
import {
  DEFAULT_SETTINGS,
  controlTeamsCall,
  getSettings,
  hideAllToTray,
  hideQuickMenu,
  onRomEvent,
  setFocusSprintActive,
  startRegionSnip,
  toggleHud,
  updateSettings,
} from "../lib/tauriApi";
import { ROM_THEMES, getThemeMeta, themeCssVars } from "../lib/themes";
import { SKIN_REGISTRY } from "../skins/registry";

export const QuickMenuApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    void getSettings().then(setSettings);
    const unlisten = onRomEvent<RomSettings>("rom://settings-updated", setSettings);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void hideQuickMenu();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      void unlisten.then((u) => u());
    };
  }, []);

  const theme = getThemeMeta(settings.theme);
  const vars = themeCssVars(theme) as React.CSSProperties;

  const runAction = async (fn: () => Promise<unknown>) => {
    await hideQuickMenu();
    await fn();
  };

  const cycleSkin = async () => {
    const core = SKIN_REGISTRY.filter((s) => s.packGroup === "core");
    const idx = core.findIndex((s) => s.id === settings.skin);
    const next = core[(idx + 1) % core.length];
    const saved = await updateSettings({ ...settings, skin: next.id as SkinId });
    setSettings(saved);
  };

  const pickTheme = async (id: ThemeId) => {
    const saved = await updateSettings({ ...settings, theme: id });
    setSettings(saved);
  };

  const activeSkinName =
    SKIN_REGISTRY.find((s) => s.id === settings.skin)?.name ?? "Rom Classic";

  return (
    <div style={vars} className="w-full h-full p-1.5 bg-transparent">
      <div
        style={{
          backgroundColor: "var(--rom-bg-window)",
          borderColor: "var(--rom-border-strong)",
          color: "var(--rom-text)",
        }}
        className="w-full h-full flex flex-col rounded-[6px] border shadow-[0_12px_32px_rgba(0,0,0,0.48)] overflow-hidden"
      >
        {/* Crisp Header */}
        <div
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
          }}
          className="px-3 py-2 border-b flex items-center justify-between"
        >
          <span className="text-[11px] font-semibold tracking-wide uppercase">
            Rom Quick Actions
          </span>
          <span
            style={{ color: "var(--rom-text-muted)" }}
            className="text-[10px] font-mono"
          >
            {activeSkinName}
          </span>
        </div>

        {/* Action Rows — Straight, Crisp, Uniform Lucide Icons */}
        <div className="p-1.5 space-y-0.5 flex-1">
          {[
            {
              label: "Open Focus Radar",
              kbd: "Click",
              icon: <Compass className="w-3.5 h-3.5" strokeWidth={1.75} />,
              onClick: () => runAction(() => toggleHud("radar")),
            },
            {
              label: "Shrink It / Assist",
              kbd: "Ctrl+C×2",
              icon: <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />,
              onClick: () => runAction(() => toggleHud("shrink")),
            },
            {
              label: "1-Step Troubleshooter",
              kbd: "",
              icon: <Wrench className="w-3.5 h-3.5" strokeWidth={1.75} />,
              onClick: () => runAction(() => toggleHud("troubleshoot")),
            },
            {
              label: "Region Snip Vision",
              kbd: "Ctrl+Shift+X",
              icon: <Camera className="w-3.5 h-3.5" strokeWidth={1.75} />,
              onClick: () => runAction(() => startRegionSnip("vision")),
            },
            {
              label: "Voice Brain-Dump",
              kbd: "Ctrl+Alt+V",
              icon: <Mic className="w-3.5 h-3.5" strokeWidth={1.75} />,
              onClick: () => runAction(() => toggleHud("radar")),
            },
            {
              label: "Answer Teams Call",
              kbd: "Accept",
              icon: <PhoneIncoming className="w-3.5 h-3.5" strokeWidth={1.75} />,
              onClick: () => runAction(() => controlTeamsCall("answer")),
            },
            {
              label: "Mute / Unmute Mic",
              kbd: "Teams",
              icon: <MicOff className="w-3.5 h-3.5" strokeWidth={1.75} />,
              onClick: () => runAction(() => controlTeamsCall("mute")),
            },
            {
              label: "Start 25m Focus Sprint",
              kbd: "",
              icon: <Timer className="w-3.5 h-3.5" strokeWidth={1.75} />,
              onClick: () => runAction(() => setFocusSprintActive(true)),
            },
            {
              label: "Settings & Models",
              kbd: "",
              icon: <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />,
              onClick: () => runAction(() => toggleHud("settings")),
            },
          ].map((row) => (
            <button
              key={row.label}
              onClick={() => void row.onClick()}
              className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[4px] text-left text-[11px] font-medium hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span style={{ color: "var(--rom-accent)" }}>{row.icon}</span>
                <span className="truncate">{row.label}</span>
              </span>
              {row.kbd && (
                <span
                  style={{ color: "var(--rom-text-muted)" }}
                  className="text-[9px] font-mono shrink-0"
                >
                  {row.kbd}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Inline Color Theme Picker + Mascot Cycler */}
        <div
          style={{
            backgroundColor: "var(--rom-bg-header)",
            borderColor: "var(--rom-border)",
          }}
          className="px-2.5 py-2 border-t space-y-2"
        >
          <div className="flex items-center justify-between gap-1">
            <span
              style={{ color: "var(--rom-text-muted)" }}
              className="text-[10px] font-semibold uppercase tracking-wider"
            >
              Theme
            </span>
            <div className="flex items-center gap-1.5">
              {ROM_THEMES.map((t) => {
                const active = theme.id === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => void pickTheme(t.id)}
                    title={t.name}
                    style={{
                      backgroundColor: t.swatch,
                      outline: active ? "2px solid var(--rom-text)" : "none",
                      outlineOffset: "1px",
                    }}
                    className="w-3.5 h-3.5 rounded-[3px] cursor-pointer transition-transform hover:scale-110"
                  />
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => void cycleSkin()}
              style={{
                backgroundColor: "var(--rom-bg-panel)",
                borderColor: "var(--rom-border)",
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-[4px] border px-2 py-1 text-[10px] font-semibold hover:bg-[var(--rom-bg-hover)] cursor-pointer"
            >
              <Layers className="w-3 h-3" style={{ color: "var(--rom-accent)" }} />
              Next Skin
            </button>
            <button
              onClick={() => void hideAllToTray()}
              style={{
                backgroundColor: "var(--rom-bg-panel)",
                borderColor: "var(--rom-border)",
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-[4px] border px-2 py-1 text-[10px] font-semibold hover:bg-[var(--rom-bg-hover)] cursor-pointer"
            >
              <EyeOff className="w-3 h-3" style={{ color: "var(--rom-text-muted)" }} />
              Hide Rom
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
