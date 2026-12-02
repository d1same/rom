import type { ThemeId } from "../types/rom";

export interface RomThemeMeta {
  id: ThemeId;
  name: string;
  tagline: string;
  swatch: string;
  accent: string;
  accentSoft: string;
  border: string;
  bgSurface: string;
  bgCard: string;
}

export const ROM_THEMES: RomThemeMeta[] = [
  {
    id: "mint_phosphor",
    name: "Mint Phosphor",
    tagline: "Signature CRT mint & cyan glow",
    swatch: "#6bf5c5",
    accent: "#6bf5c5",
    accentSoft: "rgba(107, 245, 197, 0.14)",
    border: "rgba(107, 245, 197, 0.24)",
    bgSurface: "#161d24",
    bgCard: "#12181f",
  },
  {
    id: "cyber_amber",
    name: "Cyber Amber",
    tagline: "Warm retro amber monochrome CRT",
    swatch: "#ffb347",
    accent: "#ffb347",
    accentSoft: "rgba(255, 179, 71, 0.15)",
    border: "rgba(255, 179, 71, 0.28)",
    bgSurface: "#1c1814",
    bgCard: "#15120f",
  },
  {
    id: "cobalt_noc",
    name: "Cobalt NOC",
    tagline: "Crisp electric azure operations deck",
    swatch: "#38bdf8",
    accent: "#38bdf8",
    accentSoft: "rgba(56, 189, 248, 0.15)",
    border: "rgba(56, 189, 248, 0.28)",
    bgSurface: "#131b26",
    bgCard: "#0f1620",
  },
  {
    id: "synth_violet",
    name: "Synth Violet",
    tagline: "Cozy lo-fi lavender & midnight glass",
    swatch: "#a78bfa",
    accent: "#a78bfa",
    accentSoft: "rgba(167, 139, 250, 0.16)",
    border: "rgba(167, 139, 250, 0.28)",
    bgSurface: "#191625",
    bgCard: "#13111d",
  },
  {
    id: "stealth_slate",
    name: "Stealth Slate",
    tagline: "Ultra-quiet native Windows 11 frost",
    swatch: "#cbd5e1",
    accent: "#e2e8f0",
    accentSoft: "rgba(226, 232, 240, 0.12)",
    border: "rgba(148, 163, 184, 0.26)",
    bgSurface: "#181b1f",
    bgCard: "#131619",
  },
];

export function getThemeMeta(id: ThemeId): RomThemeMeta {
  return ROM_THEMES.find((t) => t.id === id) ?? ROM_THEMES[0];
}
