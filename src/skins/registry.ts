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
  { id: "cyan", name: "Studio Stone", swatch: "#5d5851" },
  { id: "mint", name: "Sage Ceramic", swatch: "#4a6159" },
  { id: "gold", name: "Warm Clay", swatch: "#705949" },
  { id: "violet", name: "Dusk Slate", swatch: "#57506b" },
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
