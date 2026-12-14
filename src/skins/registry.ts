import type { MascotState, OrbColorPreset, SkinId } from "../types/rom";

// Listening and confirmation are local voice phases, never persisted desktop states.
export type KiboState = MascotState | "listening" | "confirming";

const finishes = {
  cyan: { crown: "#78736b", mid: "#4c4842", base: "#2b2825", halo: "#c9d6be" },
  mint: { crown: "#5d726a", mid: "#3b4d47", base: "#222e2a", halo: "#bcded1" },
  gold: { crown: "#826a59", mid: "#574539", base: "#342821", halo: "#e8d4b2" },
  violet: { crown: "#686178", mid: "#454054", base: "#292634", halo: "#d0caea" },
} satisfies Record<OrbColorPreset, object>;

const signals = {
  listening: { crown: "#638377", mid: "#35564e", base: "#203730", halo: "#86f4cb" },
  confirming: { crown: "#a57651", mid: "#6a4936", base: "#382721", halo: "#ffcf86" },
  pondering: { crown: "#637382", mid: "#3f4c59", base: "#242d36", halo: "#c2d8ec" },
  resting: { crown: "#5b5853", mid: "#3a3834", base: "#211f1d", halo: "#9da896" },
  alert: { crown: "#8a6d4f", mid: "#5e4934", base: "#382a1e", halo: "#f2d39b" },
};

export function kiboFinish(state: KiboState, color: OrbColorPreset) {
  switch (state) {
    case "listening":
    case "confirming":
      return signals[state];
    case "thinking":
    case "scanning":
      return signals.pondering;
    case "sleeping":
      return signals.resting;
    case "alert":
    case "on_hold":
      return signals.alert;
    default:
      return finishes[color] ?? finishes.cyan;
  }
}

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
