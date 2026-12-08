/**
 * Dynamic, Context-Triggered Skill Playbooks for Rom.
 *
 * Keeps Rom universal and uncluttered (zero hardcoded persona defaults, zero Settings bloat)
 * while making it genuinely sharp across real-world IT/SysAdmin tools (HaloPSA, IT Glue,
 * Outlook, N-able RMM, M365/Intune, PowerShell), everyday office work (Excel, Docs, Teams,
 * writing, planning), and personal daily life (shopping, travel, Maps, media, weather, timers).
 *
 * Playbooks are ONLY injected when the user's turn, active window, or active session matches —
 * adding zero tokens to unrelated turns and keeping KV-cache latency fast.
 */

import type { ActiveSessionContext } from "./jarvisBrain";
import { matchUserSkills } from "./tauriApi";

export interface SkillPlaybook {
  id: string;
  label: string;
  trigger: RegExp;
  guidance: string;
}

const SKILL_PLAYBOOKS: SkillPlaybook[] = [
  {
    id: "psa_ticketing",
    label: "IT Service Desk / Ticketing",
    trigger:
      /\b(halo|halopsa|connectwise|autotask|servicenow|freshdesk|zendesk|jira\s+service|ticket|sla|triage|escalation|time\s+entry|client\s+reply)\b/i,
    guidance:
      "SKILL (Service Desk / HaloPSA): Read the full ticket thread (scroll if needed) before summarizing. Distinguish internal technician notes from customer-facing replies. Extract client org, affected user, asset/hostname, and exact error. Draft concise human replies and NEVER click Send, Close, or Resolve without explicit user confirmation.",
  },
  {
    id: "it_documentation",
    label: "IT Documentation & Runbooks",
    trigger:
      /\b(it\s*glue|itglue|it\s*clue|hudu|confluence|sharepoint|runbook|sop|kb\s+article|configuration\s+item|domain\s+tracker|ssl\s+cert)\b/i,
    guidance:
      "SKILL (IT Glue / Documentation): Locate the right client organization first, then use the portal search bar (or '/' shortcut) to open Configurations, Runbooks, Domains, or Contacts. STRICT SECURITY: NEVER read aloud, copy, or repeat passwords, MFA seeds, recovery keys, or API secrets.",
  },
  {
    id: "rmm_monitoring",
    label: "RMM, Endpoint & Cloud Admin",
    trigger:
      /\b(n-?able|n-?sight|n-?central|enable\s+rmm|in\s+able\s+rmm|rmm|ninjaone|datto\s*rmm|screenconnect|connectwise\s+control|intune|entra|azure\s+ad|m365\s+admin|exchange\s+admin|event\s+viewer|event\s+id|failed\s+backup|offline\s+server|patch\s+management|disk\s+space|check\s+failed|active\s+directory|group\s+policy|gpo)\b/i,
    guidance:
      "SKILL (N-able RMM / Endpoint & M365 Admin): Inspect the exact failing check, alert threshold, device name, and timestamp. Use network_check (ping/dns/port) or web_lookup (Windows Event IDs/error codes) for fast read-only verification first. NEVER click Reboot, Restart, Delete, Uninstall, or Run Script without explicit user confirmation.",
  },
  {
    id: "email_calendar",
    label: "Email, Calendar & Messaging",
    trigger:
      /\b(outlook|inbox|unread\s+emails?|my\s+emails?|calendar|meetings?|schedule\s+today|my\s+day|draft\s+(?:an?\s+)?email|reply\s+to\s+(?:this\s+)?email|teams\s+message|slack|gmail)\b/i,
    guidance:
      "SKILL (Outlook / Email & Calendar): For Outlook inbox, email search, calendar, or drafts, prefer the native check_outlook tool directly over clicking pixels. Summarize sender, core ask, and urgency in 1-2 crisp sentences. Leave drafts unsent unless the user explicitly says to send.",
  },
  {
    id: "shopping_comparison",
    label: "Shopping & Price Comparison",
    trigger:
      /\b(amazon|best\s*buy|walmart|ebay|target|costco|newegg|micro\s*center|cheapest|compare\s+prices?|good\s+deal|in\s+stock|prime|refurbished|specs?|add\s+to\s+cart)\b/i,
    guidance:
      "SKILL (Shopping & Specs): Prefer search_website for instant results. When comparing listings on screen, check price, key specs (RAM/storage/model year), shipping, and flag Used/Refurbished vs New. Use calculate for tax/discounts. NEVER click Buy Now or Place Order.",
  },
  {
    id: "coding_troubleshooting",
    label: "Troubleshooting, PowerShell & Dev",
    trigger:
      /\b(powershell|terminal|cmd|vs\s*code|github|stack\s*overflow|0x[0-9a-f]{4,}|cve-\d{4}|stack\s*trace|exception|exit\s+code|ping|nslookup|dns|port\s+\d+|firewall|vpn|rdp|ssl|tls)\b/i,
    guidance:
      "SKILL (SysAdmin / Dev Troubleshooting): Use network_check for live ping/DNS/port checks and web_lookup for exact error codes or CVEs. State the root cause and single cleanest command/fix directly without textbook explanations.",
  },
  {
    id: "documents_spreadsheets",
    label: "Spreadsheets, Docs & Finance",
    trigger:
      /\b(excel|spreadsheet|formula|xlookup|vlookup|pivot|csv|invoice|quote|budget|margin|profit|tax|pdf|word\s+doc|google\s+sheets|powerpoint)\b/i,
    guidance:
      "SKILL (Docs, Spreadsheets & Finance): Give exact numbers, totals, or ready-to-paste Excel formulas directly. Always use calculate for arithmetic, percentages, tax, or margin math instead of estimating.",
  },
  {
    id: "writing_editing",
    label: "Writing & Rewriting",
    trigger:
      /\b(rewrite|rephrase|shorten|polish|proofread|make\s+(?:this|it)\s+(?:shorter|friendlier|more\s+professional|clearer|polite)|summarize\s+(?:this|the)|tl;?dr)\b/i,
    guidance:
      "SKILL (Writing & Editing): Deliver the clean rewritten or summarized text directly with zero preamble ('Here is your rewrite:'). Keep the tone natural and concise.",
  },
  {
    id: "daily_personal",
    label: "Personal Daily Assistant",
    trigger:
      /\b(weather|forecast|traffic|directions|google\s+maps|restaurants?|near\s+me|recipe|cook|timer|remind\s+me|alarm|flights?|hotel|movie|imdb|spotify|youtube|netflix|score|news|headlines|workout|groceries)\b/i,
    guidance:
      "SKILL (Personal Daily Life): Use web_lookup for live weather, hours, scores, news, or recipes; search_website for Google Maps, YouTube, Spotify, or IMDb; and schedule_reminder for timers, errands, and routines. Answer in 1-2 natural spoken sentences.",
  },
  {
    id: "focus_planning",
    label: "Daily Planning & Prioritization",
    trigger:
      /\b(plan\s+my\s+day|prioritize|what\s+should\s+i\s+do\s+first|morning\s+briefing|catch\s+me\s+up|to-?do|daily\s+plan|next\s+meeting)\b/i,
    guidance:
      "SKILL (Daily Focus & Planning): Check calendar/inbox when helpful via check_outlook, then give a crisp top-3 priority order (most urgent first) — never dump a wall of text.",
  },
  {
    id: "meeting_notes_prep",
    label: "Meeting Prep & Action Items",
    trigger:
      /\b(meeting\s+notes?|meeting\s+prep|action\s+items?|follow-?ups?\s+from|agenda|recap\s+(?:the\s+)?call|who\s+owns)\b/i,
    guidance:
      "SKILL (Meeting Prep & Notes): Extract concrete decisions, owners, and due dates directly — skip filler recap and highlight only what needs action next.",
  },
  {
    id: "document_research_compare",
    label: "Document Comparison & Deep Research",
    trigger:
      /\b(compare\s+(?:these|those|the\s+two|both|options|plans|quotes|vendors)|pros\s+and\s+cons|difference\s+between|research\s+|deep\s+dive|file\s+organizer|downloads?\s+folder)\b/i,
    guidance:
      "SKILL (Compare & Research): Give the clearest side-by-side takeaway (price, key difference, recommendation) in 2 concise sentences unless asked for a deeper breakdown.",
  },
];

/**
 * Synchronous matcher for built-in dynamic playbooks (up to 2).
 */
export function selectSkillPlaybooks(
  userText: string,
  windowLabel = "",
  activeSession?: ActiveSessionContext | null
): string {
  const haystack = [
    userText,
    windowLabel,
    activeSession?.site ?? "",
    activeSession?.targetApp ?? "",
    activeSession?.query ?? "",
  ]
    .filter(Boolean)
    .join(" | ");

  if (!haystack.trim()) return "";

  const matched: string[] = [];
  for (const pb of SKILL_PLAYBOOKS) {
    if (pb.trigger.test(haystack)) {
      matched.push(`- ${pb.guidance}`);
      if (matched.length >= 2) break;
    }
  }

  return matched.length > 0
    ? `<active_skill_playbooks>\n${matched.join("\n")}\n</active_skill_playbooks>`
    : "";
}

/**
 * Unified skill resolver: merges relevant built-in dynamic playbooks with any user-dropped
 * `SKILL.md` / `.md` skills in `%APPDATA%\Rom\skills\` (safety-scanned & hot-reloaded in Rust).
 * Adds zero tokens when nothing matches.
 */
export async function resolveActiveSkills(
  userText: string,
  windowLabel = "",
  activeSession?: ActiveSessionContext | null
): Promise<string> {
  const lines: string[] = [];
  const haystack = [
    userText,
    windowLabel,
    activeSession?.site ?? "",
    activeSession?.targetApp ?? "",
    activeSession?.query ?? "",
  ]
    .filter(Boolean)
    .join(" | ");

  if (!haystack.trim()) return "";

  // 1. User-dropped SKILL.md files take top priority (up to 2, already safety-scanned in Rust)
  try {
    const customSkills = await matchUserSkills(userText, windowLabel);
    for (const sk of customSkills.slice(0, 2)) {
      lines.push(`- USER SKILL (${sk.name}): ${sk.instructions}`);
    }
  } catch {
    // Non-fatal: continue with built-in playbooks
  }

  // 2. Fill remaining slots (max 2 total skills per turn to keep KV-cache latency sharp)
  if (lines.length < 2) {
    for (const pb of SKILL_PLAYBOOKS) {
      if (pb.trigger.test(haystack)) {
        lines.push(`- ${pb.guidance}`);
        if (lines.length >= 2) break;
      }
    }
  }

  return lines.length > 0
    ? `<active_skill_playbooks>\n${lines.join("\n")}\n</active_skill_playbooks>`
    : "";
}
