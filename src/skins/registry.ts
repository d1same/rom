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
    name: "Rom Bot",
    subtitle: "Cute 3D Companion Robot",
    vibe: "Smooth white & orange 3D companion robot with glowing cyan eyes & antenna",
    accent: "#6bf5c5",
    secondaryAccent: "#8fa89b",
    packGroup: "core",
    packNumber: 1,
  },
  {
    id: "cyber_wizard",
    name: "Wizard Owl",
    subtitle: "Cute 3D Owl Mage",
    vibe: "Big-eyed 3D owl figurine wearing a pointed wizard hat",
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
    name: "Puppy Buddy",
    subtitle: "Cute 3D Cartoon Puppy",
    vibe: "Smooth fluffy cream 3D puppy with big expressive eyes & floppy ears",
    accent: "#6bf5c5",
    secondaryAccent: "#8fa89b",
    packGroup: "core",
    packNumber: 4,
  },
  {
    id: "stealth_orb",
    name: "Astro Alien",
    subtitle: "Cute 3D Alien Buddy",
    vibe: "Glossy pastel-green 3D alien buddy with big eyes & swirly antenna",
    accent: "#5ce1e6",
    secondaryAccent: "#6bf5c5",
    packGroup: "bonus",
  },
  {
    id: "rack_mate",
    name: "Chibi Bot",
    subtitle: "Glossy 3D Chibi Robot",
    vibe: "Glossy red & blue 3D chibi robot with big glowing cyan eyes",
    accent: "#6bf5c5",
    secondaryAccent: "#5ce1e6",
    packGroup: "bonus",
  },
];

export function getSkinMeta(id: SkinId): SkinMeta {
  return SKIN_REGISTRY.find((s) => s.id === id) ?? SKIN_REGISTRY[0];
}
