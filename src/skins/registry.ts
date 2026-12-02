import type { SkinId } from "../types/rom";

export interface SkinMeta {
  id: SkinId;
  name: string;
  subtitle: string;
  vibe: string;
  accent: string;
  secondaryAccent: string;
  packGroup: "core" | "pack4";
}

export const SKIN_REGISTRY: SkinMeta[] = [
  {
    id: "rom_classic",
    name: "Rom Classic",
    subtitle: "Pocket-CRT Mini-PC",
    vibe: "Cozy matte sage-mint retro monitor with pixel eyes & holo-radar",
    accent: "#6bf5c5",
    secondaryAccent: "#8fa89b",
    packGroup: "core",
  },
  {
    id: "cyber_wizard",
    name: "SysWizard",
    subtitle: "Cyber Merlin",
    vibe: "Constellation hat, glowing orb wand & arcane radar ring",
    accent: "#6bf5c5",
    secondaryAccent: "#5ce1e6",
    packGroup: "core",
  },
  {
    id: "neo_clip",
    name: "Neo-Clip",
    subtitle: "Glowing Cyber Paperclip",
    vibe: "Sleek frosted chrome loop that flips upright on alerts",
    accent: "#5ce1e6",
    secondaryAccent: "#6bf5c5",
    packGroup: "core",
  },
  {
    id: "stealth_orb",
    name: "Stealth Orb",
    subtitle: "Minimal Telemetry Ring",
    vibe: "Zero-distraction frosted glass orb — boss-walks-by safe",
    accent: "#5ce1e6",
    secondaryAccent: "#6bf5c5",
    packGroup: "pack4",
  },
  {
    id: "cyber_rover",
    name: "Cyber Rover",
    subtitle: "Companion Bot Pup",
    vibe: "Modern XP Search Pup homage with perked alert ears & visor cone",
    accent: "#6bf5c5",
    secondaryAccent: "#8fa89b",
    packGroup: "pack4",
  },
  {
    id: "rack_mate",
    name: "RackMate",
    subtitle: "1U Mini-Server Blade",
    vibe: "SysAdmin NOC buddy with rack ears, RJ45 tail & status LEDs",
    accent: "#6bf5c5",
    secondaryAccent: "#5ce1e6",
    packGroup: "pack4",
  },
];

export function getSkinMeta(id: SkinId): SkinMeta {
  return SKIN_REGISTRY.find((s) => s.id === id) ?? SKIN_REGISTRY[0];
}
