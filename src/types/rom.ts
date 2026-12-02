export type MascotState =
  | "idle"
  | "thinking"
  | "scanning"
  | "alert"
  | "on_call"
  | "on_hold"
  | "speaking"
  | "focus_sprint"
  | "celebrate"
  | "sleeping";

export type SkinId =
  | "rom_classic"
  | "cyber_wizard"
  | "neo_clip"
  | "stealth_orb"
  | "cyber_rover"
  | "rack_mate";

export type VisibilityMode = "always" | "auto_peek" | "hidden";

export type HudTab =
  | "shrink"
  | "troubleshoot"
  | "error"
  | "reply"
  | "settings";

export type ReplyTone = "quick_casual" | "calm_clear" | "internal_note";

export type BlastRadius = "read_only" | "reversible" | "high_impact";

export interface MonitorAnchor {
  monitorName: string;
  xRatio: number; // 0.0 - 1.0 within monitor work area
  yRatio: number; // 0.0 - 1.0 within monitor work area
}

export interface RomSettings {
  skin: SkinId;
  mascotSize: number; // 64..200
  visibilityMode: VisibilityMode;
  stealthOnScreenShare: boolean; // WDA_EXCLUDEFROMCAPTURE
  toggleHotkey: string; // e.g. "Ctrl+Shift+Space"
  snipHotkey: string; // e.g. "Ctrl+Shift+X"
  doubleCopyEnabled: boolean;
  clipboardSecretAutoClearSec: number; // 0 = disabled, default 30
  ollamaUrl: string;
  ollamaModel: string;
  ollamaKeepAlive: string; // "3m"
  ollamaNumCtx: number; // 4096 default for 16GB RAM
  ramGuardrailMinFreeGb: number; // 3.5 default
  voiceEnabled: boolean;
  voiceBackend: "kokoro_sherpa" | "windows_native" | "off";
  voiceAutoMuteOnCall: boolean;
  voiceSpeed: number; // 0.8 - 1.3
  userStyleSamples: string[]; // 10-15 past replies for "Sounds Like Me"
  cloudFallbackEnabled: boolean; // OFF by default
  monitorAnchor: MonitorAnchor | null;
}

export interface HardwareProfile {
  totalRamGb: number;
  availableRamGb: number;
  cpuCores: number;
  recommendedModel: string;
  recommendedReason: string;
  ramGuardrailWarning: string | null;
}

export interface OllamaStatus {
  reachable: boolean;
  installedModels: string[];
  activeModel: string;
  error: string | null;
}

export interface VoiceStatus {
  backend: string;
  kokoroModelInstalled: boolean;
  kokoroModelDir: string;
  callAudioActive: boolean;
  isSpeaking: boolean;
}

export interface SecretDetection {
  detected: boolean;
  kind: string | null;
  redactedText: string;
  matchCount: number;
}

export interface TroubleshootStep {
  stepNumber: number;
  title: string;
  instruction: string;
  command?: string;
  commandExplanation?: string;
  blastRadius?: BlastRadius;
  undoCommand?: string;
  whyThisStep: string;
  outcome?: "worked" | "failed" | "explained";
}

export interface IncomingContextPayload {
  source: "double_copy" | "snip" | "manual";
  text?: string;
  imageBase64?: string;
  suggestedTab: HudTab;
  secretWarning?: string | null;
}
