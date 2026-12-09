import type { ThemeId } from "../types/rom";

export interface RomThemeMeta {
  id: ThemeId;
  name: string;
  tagline: string;
  isLight: boolean;
  swatch: string;
  accent: string;
  accentFg: string;
  accentSoft: string;
  border: string;
  borderStrong: string;
  bgWindow: string;
  bgHeader: string;
  bgPanel: string;
  bgInput: string;
  bgHover: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  success: string;
  successBg: string;
  warning: string;
  warningBg: string;
  danger: string;
  dangerBg: string;
  info: string;
  infoBg: string;
  surfaceSubtle: string;
}

const DARK_SEMANTICS = {
  success: "#6ee7b7",
  successBg: "rgba(16, 185, 129, 0.14)",
  warning: "#fcd34d",
  warningBg: "rgba(245, 158, 11, 0.14)",
  danger: "#fda4af",
  dangerBg: "rgba(244, 63, 94, 0.15)",
  info: "#7dd3fc",
  infoBg: "rgba(56, 189, 248, 0.14)",
  surfaceSubtle: "rgba(255, 255, 255, 0.03)",
} as const;

const LIGHT_SEMANTICS = {
  success: "#15803d",
  successBg: "rgba(21, 128, 61, 0.11)",
  warning: "#b45309",
  warningBg: "rgba(180, 83, 9, 0.11)",
  danger: "#be123c",
  dangerBg: "rgba(190, 18, 60, 0.10)",
  info: "#0369a1",
  infoBg: "rgba(3, 105, 161, 0.10)",
  surfaceSubtle: "rgba(0, 0, 0, 0.035)",
} as const;

export const ROM_THEMES: RomThemeMeta[] = [
  {
    id: "obsidian_sage",
    name: "Obsidian Sage",
    tagline: "Matte graphite & calm sage-mint",
    isLight: false,
    swatch: "#4fd1a5",
    accent: "#4fd1a5",
    accentFg: "#0b1411",
    accentSoft: "rgba(79, 209, 165, 0.13)",
    border: "#252a30",
    borderStrong: "#353c45",
    bgWindow: "#121518",
    bgHeader: "#0e1013",
    bgPanel: "#181c20",
    bgInput: "#101316",
    bgHover: "#1f252b",
    textPrimary: "#eef1f4",
    textSecondary: "#b4bdc8",
    textMuted: "#747e8a",
    ...DARK_SEMANTICS,
  },
  {
    id: "carbon_amber",
    name: "Carbon Amber",
    tagline: "Tactical charcoal & warm amber",
    isLight: false,
    swatch: "#e59a3c",
    accent: "#e59a3c",
    accentFg: "#171108",
    accentSoft: "rgba(229, 154, 60, 0.14)",
    border: "#2a2621",
    borderStrong: "#3d372f",
    bgWindow: "#141311",
    bgHeader: "#100f0d",
    bgPanel: "#1b1916",
    bgInput: "#11100e",
    bgHover: "#24211d",
    textPrimary: "#f2efe9",
    textSecondary: "#c2bbb0",
    textMuted: "#847c71",
    ...DARK_SEMANTICS,
  },
  {
    id: "nordic_slate",
    name: "Nordic Slate",
    tagline: "Steel charcoal & crisp glacier blue",
    isLight: false,
    swatch: "#5ea8f5",
    accent: "#5ea8f5",
    accentFg: "#08121f",
    accentSoft: "rgba(94, 168, 245, 0.14)",
    border: "#232b36",
    borderStrong: "#323e4e",
    bgWindow: "#11151b",
    bgHeader: "#0d1015",
    bgPanel: "#171d25",
    bgInput: "#0f1319",
    bgHover: "#1e2631",
    textPrimary: "#eef2f7",
    textSecondary: "#b0bccb",
    textMuted: "#707e90",
    ...DARK_SEMANTICS,
  },
  {
    id: "espresso_copper",
    name: "Espresso Copper",
    tagline: "Warm dark espresso & brushed copper",
    isLight: false,
    swatch: "#d97757",
    accent: "#d97757",
    accentFg: "#1a0e09",
    accentSoft: "rgba(217, 119, 87, 0.15)",
    border: "#2e2521",
    borderStrong: "#423630",
    bgWindow: "#161210",
    bgHeader: "#120e0c",
    bgPanel: "#1e1815",
    bgInput: "#120f0d",
    bgHover: "#28201c",
    textPrimary: "#f3ede9",
    textSecondary: "#c4b6ad",
    textMuted: "#887970",
    ...DARK_SEMANTICS,
  },
  {
    id: "monochrome_ink",
    name: "Monochrome Ink",
    tagline: "Architectural black & stark bone white",
    isLight: false,
    swatch: "#e4e4e7",
    accent: "#e4e4e7",
    accentFg: "#09090b",
    accentSoft: "rgba(228, 228, 231, 0.12)",
    border: "#27272a",
    borderStrong: "#3f3f46",
    bgWindow: "#111113",
    bgHeader: "#0c0c0e",
    bgPanel: "#18181b",
    bgInput: "#0e0e10",
    bgHover: "#222226",
    textPrimary: "#fafafa",
    textSecondary: "#b8b8c0",
    textMuted: "#76767f",
    ...DARK_SEMANTICS,
  },
  {
    id: "paper_light",
    name: "Paper Light",
    tagline: "Matte stone daylight & forest ink",
    isLight: true,
    swatch: "#15803d",
    accent: "#15803d",
    accentFg: "#ffffff",
    accentSoft: "rgba(21, 128, 61, 0.11)",
    border: "#d8dad6",
    borderStrong: "#bfc3bd",
    bgWindow: "#f4f4f1",
    bgHeader: "#eaeae6",
    bgPanel: "#ffffff",
    bgInput: "#f9f9f7",
    bgHover: "#e7e8e4",
    textPrimary: "#16181a",
    textSecondary: "#454b52",
    textMuted: "#5f6670",
    ...LIGHT_SEMANTICS,
  },
];

/**
 * Resolves any saved theme ID (including legacy v0.1 theme names) gracefully to one of the 6 refined palettes.
 */
export function getThemeMeta(id: string): RomThemeMeta {
  const legacyMap: Record<string, ThemeId> = {
    mint_phosphor: "obsidian_sage",
    cyber_amber: "carbon_amber",
    cobalt_noc: "nordic_slate",
    synth_violet: "espresso_copper",
    stealth_slate: "monochrome_ink",
  };
  const resolved = (legacyMap[id] ?? id) as ThemeId;
  return ROM_THEMES.find((t) => t.id === resolved) ?? ROM_THEMES[0];
}

export function themeCssVars(theme: RomThemeMeta): Record<string, string> {
  return {
    "--rom-accent": theme.accent,
    "--rom-accent-fg": theme.accentFg,
    "--rom-accent-soft": theme.accentSoft,
    "--rom-border": theme.border,
    "--rom-border-strong": theme.borderStrong,
    "--rom-bg-window": theme.bgWindow,
    "--rom-bg-header": theme.bgHeader,
    "--rom-bg-panel": theme.bgPanel,
    "--rom-bg-input": theme.bgInput,
    "--rom-bg-hover": theme.bgHover,
    "--rom-text": theme.textPrimary,
    "--rom-text-sec": theme.textSecondary,
    "--rom-text-muted": theme.textMuted,
    "--rom-success": theme.success,
    "--rom-success-bg": theme.successBg,
    "--rom-warning": theme.warning,
    "--rom-warning-bg": theme.warningBg,
    "--rom-danger": theme.danger,
    "--rom-danger-bg": theme.dangerBg,
    "--rom-info": theme.info,
    "--rom-info-bg": theme.infoBg,
    "--rom-surface-subtle": theme.surfaceSubtle,
  };
}

export function applyDocumentTheme(theme: RomThemeMeta): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", !theme.isLight);
  root.style.colorScheme = theme.isLight ? "light" : "dark";
}
