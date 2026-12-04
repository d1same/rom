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
  { id: "cyan", name: "Charcoal Sage", swatch: "#5c776e" },
  { id: "mint", name: "Soft Moss", swatch: "#679383" },
  { id: "gold", name: "Warm Clay", swatch: "#8b745a" },
  { id: "violet", name: "Dusk Stone", swatch: "#6d6584" },
];

export const SKIN_REGISTRY: SkinMeta[] = [
  {
    id: "jarvis_orb",
    name: "Kibo Pebble",
    subtitle: "Matte Ceramic Companion",
    vibe: "Calm matte ceramic pebble with blinking eyes and soft soundwave rings",
    accent: "#7da899",
    secondaryAccent: "#f4eee0",
    packGroup: "core",
  },
];

export function getSkinMeta(_id?: SkinId): SkinMeta {
  return SKIN_REGISTRY[0];
}
