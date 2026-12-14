import type { RomSettings } from "../../types/rom";
import { listMemories, upsertSemanticMemory } from "../tauriApi";

const STYLE_KEY = "Rom reply length";
const styles = {
  concise: "Keep replies brief. Lead with the answer and one useful next step.",
  detailed: "Include the reasoning and practical steps. For speech, give up to four short sentences.",
  balanced: "Use the default level of detail.",
};

export function parseStylePreference(raw: string) {
  const text = raw.trim().replace(/^(?:(?:hey )?rom[,\s]+)?(?:actually[,\s]+)?(?:please )?/i, "")
    .replace(/[.!]+$/, "").trim();
  const explicit = /^remember (?:that )?/i.test(text);
  const request = text.replace(/^remember (?:that )?/i, "");
  const match = /^(?:(?:from now on[,\s]+)?(?:i prefer|i like|give me|use|please use|always give me) (?:more )?(short(?:er)?|brief|concise|detailed|long(?:er)?|balanced|normal) (?:answers|replies|responses)|(?:always )?keep (?:your |my )?(?:answers|responses|replies) (short|brief|concise|detailed)|(?:be )?(shorter|more concise|more detailed|more detail) from now on)(?: from now on| instead)?$/i.exec(request);
  if (!match) return null;
  const phrase = match[1] || match[2] || match[3];
  const style = /normal|balanced/i.test(phrase) ? "balanced"
    : /detail|long/i.test(phrase) ? "detailed" : "concise";
  return { explicit, style, content: styles[style] };
}

export async function learnReplyStyle(
  preference: NonNullable<ReturnType<typeof parseStylePreference>>,
  settings: Pick<RomSettings, "memoryEnabled" | "memoryAutoLearn">,
): Promise<string> {
  if (!settings.memoryEnabled) return "Memory is off. You can turn it on in Brain & Safety.";
  if (!preference.explicit && !settings.memoryAutoLearn) {
    return "Automatic learning is off. Say “remember that I prefer " + preference.style + " answers” to save this preference.";
  }
  await upsertSemanticMemory("preference", STYLE_KEY, preference.content, 5);
  return preference.style === "balanced"
    ? "I’ll use my usual level of detail again."
    : "I’ll keep my answers " + preference.style + ". You can change this in Saved Memories.";
}

export async function replyStylePrompt(enabled: boolean): Promise<string> {
  if (!enabled) return "";
  const matches = await listMemories(STYLE_KEY, "preference", 20).catch(() => []);
  const saved = matches.find((m) => m.title === STYLE_KEY && !m.client);
  // Only known style presets can change instructions, never arbitrary stored text.
  const preset = Object.values(styles).find((value) => value === saved?.content);
  return preset && preset !== styles.balanced
    ? "\nUnless the user specifies otherwise, follow this reply length preference over the default. " + preset
    : "";
}
