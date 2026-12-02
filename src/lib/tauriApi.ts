import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  HardwareProfile,
  MascotState,
  OllamaStatus,
  RomSettings,
  VoiceStatus,
} from "../types/rom";

export const DEFAULT_SETTINGS: RomSettings = {
  skin: "rom_classic",
  mascotSize: 136,
  visibilityMode: "always",
  stealthOnScreenShare: true,
  toggleHotkey: "Ctrl+Shift+Space",
  snipHotkey: "Ctrl+Shift+X",
  doubleCopyEnabled: true,
  clipboardSecretAutoClearSec: 30,
  ollamaUrl: "http://127.0.0.1:11434",
  ollamaModel: "qwen3.5:4b",
  ollamaKeepAlive: "3m",
  ollamaNumCtx: 4096,
  ramGuardrailMinFreeGb: 3.5,
  voiceEnabled: true,
  voiceBackend: "windows_native",
  voiceAutoMuteOnCall: true,
  voiceSpeed: 1.05,
  userStyleSamples: [],
  cloudFallbackEnabled: false,
  monitorAnchor: null,
};

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getSettings(): Promise<RomSettings> {
  if (!isTauriRuntime()) return DEFAULT_SETTINGS;
  return invoke<RomSettings>("get_settings");
}

export async function updateSettings(newSettings: RomSettings): Promise<RomSettings> {
  if (!isTauriRuntime()) return newSettings;
  return invoke<RomSettings>("update_settings", { newSettings });
}

export async function setMascotState(
  mascotState: MascotState,
  alertCount?: number
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_mascot_state", { mascotState, alertCount: alertCount ?? null });
}

export async function toggleHud(tab?: string): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return invoke<boolean>("toggle_hud", { tab: tab ?? null });
}

export async function hideHud(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_hud");
}

export async function saveMascotPosition(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("save_mascot_position");
}

export async function getHardwareProfile(): Promise<HardwareProfile> {
  if (!isTauriRuntime()) {
    return {
      totalRamGb: 16,
      availableRamGb: 7.4,
      cpuCores: 8,
      recommendedModel: "gemma4:e2b",
      recommendedReason: "16 GB RAM workstation — Gemma 4 E2B (~2.5 GB Q4) keeps Cordon & Teams smooth.",
      ramGuardrailWarning: null,
    };
  }
  return invoke<HardwareProfile>("get_hardware_profile");
}

export async function checkOllamaStatus(): Promise<OllamaStatus> {
  if (!isTauriRuntime()) {
    return {
      reachable: false,
      installedModels: [],
      activeModel: "gemma4:e2b",
      error: "Running in browser preview mode (no local Tauri backend).",
    };
  }
  return invoke<OllamaStatus>("check_ollama_status");
}

export async function askOllamaStream(params: {
  requestId: string;
  systemPrompt: string;
  userPrompt: string;
  imagesBase64?: string[];
  forceBypassRamGuard?: boolean;
}): Promise<string> {
  if (!isTauriRuntime()) {
    return "Preview mode: start Rom via Tauri to query local Ollama (`gemma4:e2b`).";
  }
  return invoke<string>("ask_ollama_stream", {
    requestId: params.requestId,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    imagesBase64: params.imagesBase64 ?? null,
    forceBypassRamGuard: params.forceBypassRamGuard ?? false,
  });
}

export async function unloadOllamaModel(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("unload_ollama_model");
}

export async function startRegionSnip(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("start_region_snip");
}

export async function completeRegionSnip(
  x: number,
  y: number,
  width: number,
  height: number
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("complete_region_snip", { x, y, width, height });
}

export async function cancelRegionSnip(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("cancel_region_snip");
}

export async function getVoiceStatus(): Promise<VoiceStatus> {
  if (!isTauriRuntime()) {
    return {
      backend: "windows_native",
      kokoroModelInstalled: false,
      kokoroModelDir: "%APPDATA%\\Rom\\models\\kokoro-en-v0_19",
      callAudioActive: false,
      isSpeaking: false,
    };
  }
  return invoke<VoiceStatus>("get_voice_status");
}

export async function speakText(text: string): Promise<string> {
  if (!isTauriRuntime()) return "preview";
  return invoke<string>("speak_text", { text });
}

export async function stopSpeaking(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("stop_speaking");
}

export async function clearClipboardNow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("clear_clipboard_now");
}

export async function copyToClipboard(text: string): Promise<void> {
  if (isTauriRuntime()) {
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    await writeText(text);
  } else if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
  }
}

export async function onRomEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<T>(eventName, (ev) => handler(ev.payload));
}
