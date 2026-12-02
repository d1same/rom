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
    id: "rom_classic",
    name: "Rom Classic",
    subtitle: "Pocket-CRT Mini-PC",
    vibe: "Cozy matte sage-mint retro monitor with pixel eyes & holo-radar",
    accent: "#6bf5c5",
    secondaryAccent: "#8fa89b",
    packGroup: "core",
    packNumber: 1,
  },
  {
    id: "cyber_wizard",
    name: "SysWizard",
    subtitle: "Cyber Merlin",
    vibe: "Constellation hat, glowing orb wand & arcane radar ring",
    accent: "#6bf5c5",
    secondaryAccent: "#5ce1e6",
    packGroup: "core",
    packNumber: 2,
  },
  {
    id: "neo_clip",
    name: "Neo-Clip",
    subtitle: "Glowing Cyber Paperclip",
    vibe: "Sleek frosted chrome loop that springs upright on alerts",
    accent: "#5ce1e6",
    secondaryAccent: "#6bf5c5",
    packGroup: "core",
    packNumber: 3,
  },
  {
    id: "cyber_rover",
    name: "Cyber Rover",
    subtitle: "Companion Bot Pup",
    vibe: "Matte-sage & cream puppy bot with wagging tail & perked alert ears",
    accent: "#6bf5c5",
    secondaryAccent: "#8fa89b",
    packGroup: "core",
    packNumber: 4,
  },
  {
    id: "stealth_orb",
    name: "Stealth Orb",
    subtitle: "Minimal Telemetry Ring",
    vibe: "Bonus — zero-distraction frosted glass orb for boss-walks-by mode",
    accent: "#5ce1e6",
    secondaryAccent: "#6bf5c5",
    packGroup: "bonus",
  },
  {
    id: "rack_mate",
    name: "RackMate",
    subtitle: "1U Mini-Server Blade",
    vibe: "Bonus — SysAdmin NOC buddy with rack ears, RJ45 tail & status LEDs",
    accent: "#6bf5c5",
    secondaryAccent: "#5ce1e6",
    packGroup: "bonus",
  },
];

export function getSkinMeta(id: SkinId): SkinMeta {
  return SKIN_REGISTRY.find((s) => s.id === id) ?? SKIN_REGISTRY[0];
}
