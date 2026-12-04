import type { SkinId } from "../types/rom";

export interface SkinMeta {
  id: SkinId;
  name: string;
  subtitle: string;
  vibe: string;
  accent: string;
  secondaryAccent: string;
  packGroup: "core" | "bonus";
  packNumber?: number;
}

export const SKIN_REGISTRY: SkinMeta[] = [
  {
    id: "jarvis_orb",
    name: "JARVIS Orb",
    subtitle: "Audio-Reactive 3D Plasma Orb",
    vibe: "Holographic glowing energy orb that ripples as you & Rom speak, with orbiting HUD rings",
    accent: "#3ce8ff",
    secondaryAccent: "#5ef2c0",
    packGroup: "core",
    packNumber: 0,
  },
  {
    id: "rom_classic",
    name: "Polybot",
    subtitle: "Rigged Mint Retro-Bot (VRM)",
    vibe: "Animated mint-green monitor robot with waving hands, blinking & lip-sync",
    accent: "#6bf5c5",
    secondaryAccent: "#8fa89b",
    packGroup: "core",
    packNumber: 1,
  },
  {
    id: "cyber_wizard",
    name: "Two-Tails",
    subtitle: "Rigged Lucky Cat (VRM)",
    vibe: "Animated Japanese lucky cat in green kimono with bouncing tails & bell",
    accent: "#6bf5c5",
    secondaryAccent: "#5ce1e6",
    packGroup: "core",
    packNumber: 2,
  },
  {
    id: "neo_clip",
    name: "Neo-Clip",
    subtitle: "Standing 3D Cyber Paperclip",
    vibe: "Standing liquid-chrome 3D paperclip with expressive eyes, gloves & cyber-sneakers",
    accent: "#5ce1e6",
    secondaryAccent: "#6bf5c5",
    packGroup: "core",
    packNumber: 3,
  },
  {
    id: "cyber_rover",
    name: "CuteSaurus",
    subtitle: "Rigged Sweater Dino (VRM)",
    vibe: "Animated chibi dinosaur in a sage-mint sweater with bouncing tail & feet",
    accent: "#6bf5c5",
    secondaryAccent: "#8fa89b",
    packGroup: "core",
    packNumber: 4,
  },
  {
    id: "stealth_orb",
    name: "BotBunny",
    subtitle: "Rigged Cyber Bunny (VRM)",
    vibe: "Animated cyber-bunny robot with cyan visor, bomber jacket & bouncing ears",
    accent: "#5ce1e6",
    secondaryAccent: "#6bf5c5",
    packGroup: "bonus",
  },
  {
    id: "rack_mate",
    name: "SportTV",
    subtitle: "Rigged TV-Head Buddy (VRM)",
    vibe: "Animated retro TV-head companion in a mint-pink hoodie with expressive screen face",
    accent: "#6bf5c5",
    secondaryAccent: "#5ce1e6",
    packGroup: "bonus",
  },
];

export function getSkinMeta(id: SkinId): SkinMeta {
  return SKIN_REGISTRY.find((s) => s.id === id) ?? SKIN_REGISTRY[0];
}
