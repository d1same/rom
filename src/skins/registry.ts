import type { OrbColorPreset, SkinId } from "../types/rom";

export interface SkinMeta {
  id: SkinId;
  name: string;
  subtitle: string;
  vibe: string;
  accent: string;
  secondaryAccent: string;
  packGroup: "core" | "bonus";
}

export const ORB_COLOR_PRESETS: { id: OrbColorPreset; name: string; swatch: string }[] = [
  { id: "cyan", name: "Matte Cyan", swatch: "#5aaeb9" },
  { id: "mint", name: "Sage Mint", swatch: "#6ab89d" },
  { id: "gold", name: "Warm Sand", swatch: "#cfa76b" },
  { id: "violet", name: "Soft Violet", swatch: "#9480bd" },
];

export const SKIN_REGISTRY: SkinMeta[] = [
  {
    id: "jarvis_orb",
    name: "Rom Orb",
    subtitle: "Audio-Reactive 3D Energy Orb",
    vibe: "Holographic plasma orb that ripples as you and Rom speak",
    accent: "#3ce8ff",
    secondaryAccent: "#5ef2c0",
    packGroup: "core",
  },
];

export function getSkinMeta(_id?: SkinId): SkinMeta {
  return SKIN_REGISTRY[0];
}
