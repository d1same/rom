import React, { useEffect, useState } from "react";
import {
  Brain,
  Camera,
  Compass,
  EyeOff,
  MessageSquare,
  Settings,
} from "lucide-react";
import type { RomSettings, ThemeId } from "../types/rom";
import {
  DEFAULT_SETTINGS,
  getSettings,
  hideAllToTray,
  hideQuickMenu,
  onRomEvent,
  openSettingsWindow,
  startRegionSnip,
  toggleHud,
  updateSettings,
} from "../lib/tauriApi";
import { ROM_THEMES, getThemeMeta, themeCssVars } from "../lib/themes";

export const QuickMenuApp: React.FC = () => {
  const [settings, setSettings] = useState<RomSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    void getSettings().then(setSettings);
    const unlisten = onRomEvent<RomSettings>("rom://settings-updated", setSettings);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void hideQuickMenu();
    };
    const onBlur = () => {
      void hideQuickMenu();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
      void unlisten.then((u) => u());
    };
  }, []);

  const theme = getThemeMeta(settings.theme);
  const vars = themeCssVars(theme) as React.CSSProperties;
  const frostedBg = theme.isLight
    ? "rgba(247, 248, 250, 0.92)"
    : "rgba(15, 19, 24, 0.90)";

  const runAction = async (fn: () => Promise<unknown>) => {
    await hideQuickMenu();
    await fn();
  };

  const pickTheme = async (id: ThemeId) => {
    const saved = await updateSettings({ ...settings, theme: id });
    setSettings(saved);
  };

  const items = [
    {
      label: "Ask Rom",
      icon: <MessageSquare className="w-3.5 h-3.5" strokeWidth={1.75} />,
      onClick: () => runAction(() => toggleHud("chat")),
    },
    {
      label: "Snip Screen Area",
      icon: <Camera className="w-3.5 h-3.5" strokeWidth={1.75} />,
      onClick: () => runAction(() => startRegionSnip("vision")),
    },
    {
      label: "Memory & Fix Vault",
      icon: <Brain className="w-3.5 h-3.5" strokeWidth={1.75} />,
      onClick: () => runAction(() => openSettingsWindow("memory")),
    },
    {
      label: "Today & Calls",
      icon: <Compass className="w-3.5 h-3.5" strokeWidth={1.75} />,
      onClick: () => runAction(() => openSettingsWindow("today")),
    },
    {
      label: "Settings & Appearance",
      icon: <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />,
      onClick: () => runAction(() => openSettingsWindow("appearance")),
    },
  ];

  return (
    <div style={vars} className="w-full h-full p-1.5 bg-transparent">
      <div
        style={{
          backgroundColor: frostedBg,
          borderColor: "var(--rom-border-strong)",
          color: "var(--rom-text)",
          backdropFilter: "blur(18px)",
        }}
        className="w-full h-full flex flex-col rounded-[10px] border shadow-[0_12px_32px_rgba(0,0,0,0.45)] overflow-hidden"
      >
        <div className="flex-1 p-1.5 space-y-0.5">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => void item.onClick()}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] text-left text-xs font-medium hover:bg-[var(--rom-bg-hover)] transition cursor-pointer"
            >
              <span style={{ color: "var(--rom-accent)" }}>{item.icon}</span>
              <span className="truncate">{item.label}</span>
            </button>
          ))}

          <div className="my-1 border-t border-[var(--rom-border)]" />

          <button
            type="button"
            onClick={() => void hideAllToTray()}
            style={{ color: "var(--rom-text-muted)" }}
            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[6px] text-left text-xs hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Hide to Tray</span>
          </button>
        </div>

        {/* Minimal Theme Swatch Footer */}
        <div
          style={{ borderColor: "var(--rom-border)" }}
          className="px-3 py-2 border-t flex items-center justify-between gap-2 shrink-0"
        >
          <span style={{ color: "var(--rom-text-muted)" }} className="text-[10px] truncate">
            {theme.name}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {ROM_THEMES.map((t) => {
              const active = theme.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void pickTheme(t.id)}
                  title={t.name}
                  style={{
                    backgroundColor: t.swatch,
                    outline: active ? "2px solid var(--rom-text)" : "none",
                    outlineOffset: "1px",
                  }}
                  className="w-3 h-3 rounded-[3px] cursor-pointer transition-transform hover:scale-110"
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
