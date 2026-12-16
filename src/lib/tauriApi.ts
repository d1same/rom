import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { ModelOutput, modelError, modelReply, modelTurn } from "./assistant/modelOutput";
import type {
  ActiveWindowCapture,
  ActiveWindowContext,
  AudioStreamTelemetry,
  CalculatorResult,
  CalendarEventSummary,
  CallThreadRecord,
  ContextAnchor,
  DailyRecap,
  DesktopActionRequest,
  DesktopActionResult,
  DesktopAwareness,
  DownloadedFileExcerpt,
  FixVaultEntry,
  FocusRadarItem,
  GeminiModelOption,
  GeminiTestResult,
  HardwareProfile,
  JarvisChatMessage,
  JarvisTurnResponse,
  LanModelOption,
  LanServerTestResult,
  LaunchResult,
  MascotState,
  MatchedUserSkill,
  MemoryCategory,
  MemoryEntry,
  MemoryStats,
  ModelProgressEvent,
  MonitorInfo,
  NetDiagResult,
  OllamaStatus,
  OrganizeDownloadsResult,
  OutlookEmailSummary,
  OverlayPayload,
  PersistedTurn,
  ProceduralSkill,
  RecentActivityItem,
  ReminderItem,
  RomSettings,
  ScreenRecallEntry,
  ScreenRecallStats,
  SecondBrainStatus,
  SiteSearchTarget,
  SttStatus,
  UpdateInfo,
  VoiceStatus,
  WebSearchResponse,
  WindowInspection,
  WorkspaceReviewResult,
} from "../types/rom";

export const DEFAULT_SETTINGS: RomSettings = {
  skin: "jarvis_orb",
  theme: "obsidian_sage",
  popupStyle: "spotlight",
  mascotSize: 136,
  visibilityMode: "always",
  stealthOnScreenShare: true,
  toggleHotkey: "Ctrl+Shift+Space",
  askHotkey: "Ctrl+Shift+K",
  snipHotkey: "Ctrl+Alt+S",
  brainDumpHotkey: "Ctrl+Alt+V",
  doubleCopyEnabled: true,
  clipboardSecretAutoClearSec: 30,
  aiBackend: "builtin_llama",
  cloudProvider: "local",
  geminiModel: "gemini-2.5-flash",
  geminiApiKey: "",
  lanServerUrl: "",
  lanServerModel: "",
  lanServerApiKey: "",
  ollamaUrl: "http://127.0.0.1:11434",
  ollamaModel: "qwen3.5:4b",
  ollamaKeepAlive: "3m",
  ollamaNumCtx: 4096,
  ramGuardrailMinFreeGb: 1.0,
  voiceEnabled: true,
  voiceBackend: "neural_piper",
  voicePreset: "ryan",
  orbColor: "cyan",
  orbClickToTalk: true,
  autoFollowWorkspace: true,
  voiceAutoMuteOnCall: true,
  voiceSpeed: 1.0,
  sttBackend: "whisper_builtin",
  sttWhisperModel: "small-q5_1",
  sttLanguage: "auto",
  sttWindowsLocale: "auto",
  memoryEnabled: true,
  memoryAutoLearn: true,
  autoWebSearch: true,
  screenRecallEnabled: true,
  screenRecallDays: 7,
  secondBrainEnabled: true,
  secondBrainPath: "",
  allowActions: false,
  askBeforeAction: false,
  userStyleSamples: [],
  knownClients: [],
  rabbitHoleMinutes: 25,
  focusSprintMinutes: 25,
  toastWatcherEnabled: true,
  teamsWatcherEnabled: true,
  autoCheckUpdates: true,
  githubUpdateToken: "",
  pinnedOcrZone: null,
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

export async function setMascotState(mascotState: MascotState, alertCount?: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_mascot_state", { mascotState, alertCount: alertCount ?? null });
}

export async function setFocusSprintActive(active: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_focus_sprint_active", { active });
}

export async function triggerMascotTrick(
  trick: "spin360" | "flip360" | "stretch" | "peek" | "dance"
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("trigger_mascot_trick", { trick });
}

export async function toggleHud(tab?: string): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return invoke<boolean>("toggle_hud", { tab: tab ?? null });
}

export async function setHudPinned(pinned: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return pinned;
  return invoke<boolean>("set_hud_pinned", { pinned });
}

export async function hideHud(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_hud");
}

export async function resizeHudWindow(width: number, height: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("resize_hud_window", { width, height });
}

export async function setHudFullView(fullView: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return fullView;
  return invoke<boolean>("set_hud_full_view", { fullView });
}

export async function openSettingsWindow(section?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_settings_window", { section: section ?? null });
}

export async function hideSettingsWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_settings_window");
}

export async function minimizeSettingsWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("minimize_settings_window");
}

export async function toggleQuickMenu(): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return invoke<boolean>("toggle_quick_menu");
}

export async function hideQuickMenu(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_quick_menu");
}

export async function hideAllToTray(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_all_to_tray");
}

export async function hideThoughtCloud(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_thought_cloud");
}

export async function acceptThoughtCloud(
  mode: "shrink" | "reply" | "fix" | "ask",
  text: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("accept_thought_cloud", { mode, text });
}

export async function getRecentActivity(): Promise<RecentActivityItem[]> {
  if (!isTauriRuntime()) return [];
  return invoke<RecentActivityItem[]>("get_recent_activity");
}

export async function getActiveAlertCount(): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("get_active_alert_count");
}

export async function completeAllRadarItems(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("complete_all_radar_items");
}

export async function openNotificationApp(
  appHint: string,
  title?: string,
  detail?: string
): Promise<string> {
  if (!isTauriRuntime()) return `Opened ${appHint}`;
  return invoke<string>("open_notification_app", {
    appHint,
    title: title ?? null,
    detail: detail ?? null,
  });
}

export async function fetchWebSnippet(url: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("fetch_web_snippet", { url });
}

export async function readClassicOutlookEmails(
  limit = 8,
  unreadOnly = false
): Promise<OutlookEmailSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<OutlookEmailSummary[]>("read_classic_outlook_emails", { limit, unreadOnly });
}

export async function openClassicOutlookById(
  entryId: string,
  storeId?: string,
  subjectFallback?: string
): Promise<string> {
  if (!isTauriRuntime()) return "Opened email";
  return invoke<string>("open_classic_outlook_by_id", {
    entryId,
    storeId: storeId ?? null,
    subjectFallback: subjectFallback ?? null,
  });
}

export async function createClassicOutlookDraft(params: {
  entryId?: string | null;
  storeId?: string | null;
  to?: string | null;
  subject?: string | null;
  body: string;
}): Promise<string> {
  if (!isTauriRuntime()) return "Opened Outlook draft";
  return invoke<string>("create_classic_outlook_draft", {
    entryId: params.entryId ?? null,
    storeId: params.storeId ?? null,
    to: params.to ?? null,
    subject: params.subject ?? null,
    body: params.body,
  });
}

export async function scanWorkspaceScreen(
  keywords: string[]
): Promise<WorkspaceReviewResult> {
  return invoke<WorkspaceReviewResult>("scan_workspace_screen", { keywords });
}

export async function readClassicOutlookCalendar(daysAhead = 2): Promise<CalendarEventSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<CalendarEventSummary[]>("read_classic_outlook_calendar", { daysAhead });
}

export async function searchClassicOutlookEmails(
  query: string,
  limit = 6
): Promise<OutlookEmailSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<OutlookEmailSummary[]>("search_classic_outlook_emails", { query, limit });
}

export async function runCalculatorTask(expression: string): Promise<CalculatorResult> {
  return invoke<CalculatorResult>("run_calculator_task", { expression });
}

export async function arrangeWindowsSideBySide(
  leftQuery: string,
  rightQuery: string
): Promise<string> {
  return invoke<string>("arrange_windows_side_by_side", { leftQuery, rightQuery });
}

export async function readRecentDownloadText(query?: string): Promise<DownloadedFileExcerpt> {
  return invoke<DownloadedFileExcerpt>("read_recent_download_text", { query: query ?? null });
}

export async function organizeDownloadsSafe(): Promise<OrganizeDownloadsResult> {
  return invoke<OrganizeDownloadsResult>("organize_downloads_safe");
}

export async function searchScreenRecall(query: string, limit = 8): Promise<ScreenRecallEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ScreenRecallEntry[]>("search_screen_recall", { query, limit });
}

export async function clearScreenRecall(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("clear_screen_recall");
}

export async function getScreenRecallStats(): Promise<ScreenRecallStats> {
  if (!isTauriRuntime()) return { totalSnapshots: 0, oldestAt: null, newestAt: null };
  return invoke<ScreenRecallStats>("get_screen_recall_stats");
}

export async function addReminder(params: {
  title: string;
  notes?: string;
  category?: "work" | "personal";
  dueAt: string;
  repeatRule?: string;
}): Promise<ReminderItem> {
  return invoke<ReminderItem>("add_reminder", {
    title: params.title,
    notes: params.notes ?? "",
    category: params.category ?? "personal",
    dueAt: params.dueAt,
    repeatRule: params.repeatRule ?? "none",
  });
}

export async function listReminders(includeCompleted = false): Promise<ReminderItem[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ReminderItem[]>("list_reminders", { includeCompleted });
}

export async function completeReminder(id: number, completed: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("complete_reminder", { id, completed });
}

export async function snoozeReminder(id: number, minutes = 15): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("snooze_reminder", { id, minutes });
}

export async function deleteReminder(id: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_reminder", { id });
}

export async function saveMascotPosition(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("save_mascot_position");
}

export async function focusWindowBeacon(query: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("focus_window_beacon", { query });
}

export async function getActiveContext(): Promise<ActiveWindowContext | null> {
  if (!isTauriRuntime()) return null;
  return invoke<ActiveWindowContext | null>("get_active_context");
}

export async function getContextAnchor(): Promise<ContextAnchor | null> {
  if (!isTauriRuntime()) return null;
  return invoke<ContextAnchor | null>("get_context_anchor");
}

export async function clearContextAnchor(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("clear_context_anchor");
}

export async function inspectTargetWindow(delayMs = 3000): Promise<WindowInspection> {
  if (!isTauriRuntime()) {
    return {
      appName: "cordon.exe",
      windowTitle: "[Contoso] Ticket #4821 — HaloPSA",
      detectedClient: "Contoso",
      detectedTicket: "#4821",
      rawTokens: ["Contoso", "Ticket #4821", "HaloPSA"],
    };
  }
  return invoke<WindowInspection>("inspect_target_window", { delayMs });
}

export async function getHardwareProfile(): Promise<HardwareProfile> {
  if (!isTauriRuntime()) {
    return {
      totalRamGb: 16,
      availableRamGb: 7.4,
      cpuCores: 8,
      recommendedModel: "qwen3.5:4b",
      recommendedReason: "16 GB RAM workstation — Qwen 3.5 4B (~2.7 GB Q4, native vision) keeps Cordon & Teams smooth.",
      ramGuardrailWarning: null,
    };
  }
  return invoke<HardwareProfile>("get_hardware_profile");
}

export async function checkOllamaStatus(): Promise<OllamaStatus> {
  if (!isTauriRuntime()) {
    return {
      reachable: false,
      installedLocally: false,
      installedModels: [],
      activeModel: "qwen3.5:4b",
      activeModelInstalled: false,
      error: "Running in browser preview mode.",
    };
  }
  return invoke<OllamaStatus>("check_ollama_status");
}

export async function testGeminiConnection(
  apiKeyOverride?: string,
  modelOverride?: string
): Promise<GeminiTestResult> {
  return invoke<GeminiTestResult>("test_gemini_connection", {
    apiKeyOverride: apiKeyOverride ?? null,
    modelOverride: modelOverride ?? null,
  });
}

export async function listGeminiModels(apiKeyOverride?: string): Promise<GeminiModelOption[]> {
  if (!isTauriRuntime()) return [];
  return invoke<GeminiModelOption[]>("list_gemini_models", {
    apiKeyOverride: apiKeyOverride ?? null,
  });
}

export async function testLanServerConnection(
  urlOverride?: string,
  modelOverride?: string,
  apiKeyOverride?: string
): Promise<LanServerTestResult> {
  return invoke<LanServerTestResult>("test_lan_server_connection", {
    urlOverride: urlOverride ?? null,
    modelOverride: modelOverride ?? null,
    apiKeyOverride: apiKeyOverride ?? null,
  });
}

export async function listLanServerModels(
  urlOverride?: string,
  apiKeyOverride?: string
): Promise<LanModelOption[]> {
  if (!isTauriRuntime()) return [];
  return invoke<LanModelOption[]>("list_lan_server_models", {
    urlOverride: urlOverride ?? null,
    apiKeyOverride: apiKeyOverride ?? null,
  });
}

export async function getModelProgress(): Promise<ModelProgressEvent | null> {
  if (!isTauriRuntime()) return null;
  return invoke<ModelProgressEvent | null>("get_model_progress");
}

export async function pullLocalModel(model?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pull_local_model", { model: model ?? null });
}

export async function autoSetupLocalAi(model?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("auto_setup_local_ai", { model: model ?? null });
}

// Each webview has its own set. A HUD stop must not interrupt Kibo or a Vault summary.
const assistantRequests = new Set<string>();

async function invokeAssistant<T>(
  command: "ask_jarvis_turn" | "ask_ollama_stream",
  args: Record<string, unknown> & { requestId: string },
): Promise<T> {
  const id = args.requestId;
  if (!id.startsWith("call-")) assistantRequests.add(id);
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw modelError(err);
  } finally {
    assistantRequests.delete(id);
  }
}

export function cancelAssistantRequests(only?: string): void {
  for (const requestId of assistantRequests) {
    if (only && requestId !== only) continue;
    assistantRequests.delete(requestId);
    void invoke("cancel_ai_request", { requestId }).catch(() => {});
  }
}

export async function askJarvisTurn(params: {
  requestId: string;
  systemPrompt: string;
  history: JarvisChatMessage[];
  userPrompt: string;
  imagesBase64?: string[];
  enableTools?: boolean;
}): Promise<JarvisTurnResponse> {
  if (!isTauriRuntime()) {
    return { text: "", toolCalls: [] };
  }
  const turn = await invokeAssistant<JarvisTurnResponse>("ask_jarvis_turn", {
    requestId: params.requestId,
    systemPrompt: params.systemPrompt,
    history: params.history,
    userPrompt: params.userPrompt,
    imagesBase64: params.imagesBase64 ?? null,
    enableTools: params.enableTools ?? true,
  });
  return modelTurn(turn);
}

interface AssistantChunk { requestId: string; delta: string; done?: boolean }

export function onAssistantChunk(requestId: string, handler: (chunk: AssistantChunk) => void): Promise<UnlistenFn> {
  const output = new ModelOutput();
  let finished = false;
  return onRomEvent<AssistantChunk>("rom://ai-chunk", (event) => {
    if (finished || event.requestId !== requestId) return;
    finished = event.done === true;
    const delta = output.push(event.delta || "", finished);
    if (delta) handler({ requestId, delta });
  });
}

export function prewarmLocalVoice() {
  if (isTauriRuntime()) void invoke<boolean>("prewarm_local_voice").catch(() => false);
}

export async function setHudSessionActive(active: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("set_hud_session_active", { active }).catch(() => false);
}

export async function stopSession(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<void>("stop_session").then(() => true, () => false);
}

export async function evaluateMath(expression: string): Promise<string> {
  return invoke<string>("evaluate_math", { expression });
}

export async function buildSiteSearchUrl(
  site: string,
  query: string
): Promise<SiteSearchTarget> {
  return invoke<SiteSearchTarget>("build_site_search_url", { site, query });
}

export async function matchUserSkills(
  query: string,
  windowLabel = ""
): Promise<MatchedUserSkill[]> {
  if (!isTauriRuntime()) return [];
  return invoke<MatchedUserSkill[]>("match_user_skills", {
    query,
    windowLabel: windowLabel || null,
  });
}

export function recordExecutionTrace(params: {
  domainKey: string;
  goal: string;
  toolName: string;
  actionSummary: string;
  success: boolean;
  latencyMs: number;
}): void {
  if (!isTauriRuntime()) return;
  void invoke("record_execution_trace", {
    domainKey: params.domainKey,
    goal: params.goal,
    toolName: params.toolName,
    actionSummary: params.actionSummary,
    success: params.success,
    latencyMs: Math.max(0, Math.round(params.latencyMs)),
  }).catch(() => {});
}

export async function focusAppOrTab(target: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("focus_app_or_tab", { target });
}

export async function searchNewOutlookEmails(query: string): Promise<string> {
  if (!isTauriRuntime()) return "Searched New Outlook";
  return invoke<string>("search_new_outlook_emails", { query });
}

export async function openMailtoDraft(params: {
  to?: string | null;
  subject?: string | null;
  body: string;
}): Promise<string> {
  if (!isTauriRuntime()) return "Opened draft";
  return invoke<string>("open_mailto_draft", {
    to: params.to ?? null,
    subject: params.subject ?? null,
    body: params.body,
  });
}

export async function appendConversationTurn(
  channel: string,
  role: "user" | "assistant",
  content: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("append_conversation_turn", { channel, role, content });
}

export async function loadRecentConversationTurns(
  channel: string,
  limit = 8
): Promise<PersistedTurn[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PersistedTurn[]>("load_recent_conversation_turns", { channel, limit });
}

export async function getCoreMemoryBlock(): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("get_core_memory_block");
}

export async function setCoreMemory(key: string, value: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_core_memory", { key, value });
}

export async function upsertSemanticMemory(
  category: string,
  title: string,
  content: string,
  importance = 4
): Promise<MemoryEntry> {
  return invoke<MemoryEntry>("upsert_semantic_memory", {
    category,
    title,
    content,
    importance,
  });
}

export async function recordProceduralSkill(
  domainKey: string,
  goalPattern: string,
  actionHint: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("record_procedural_skill", { domainKey, goalPattern, actionHint });
}

export async function recallProceduralSkills(
  domainHint: string,
  limit = 3
): Promise<ProceduralSkill[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ProceduralSkill[]>("recall_procedural_skills", { domainHint, limit });
}

export async function askOllamaStream(params: {
  requestId: string;
  systemPrompt: string;
  userPrompt: string;
  imagesBase64?: string[];
  forceBypassRamGuard?: boolean;
}): Promise<string> {
  if (!isTauriRuntime()) {
    return "Preview mode: start Rom on Windows 11 with Ollama running locally.";
  }
  const reply = await invokeAssistant<string>("ask_ollama_stream", {
    requestId: params.requestId,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    imagesBase64: params.imagesBase64 ?? null,
    forceBypassRamGuard: params.forceBypassRamGuard ?? false,
  });
  return modelReply(reply);
}

export async function unloadOllamaModel(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("unload_ollama_model");
}

export async function startRegionSnip(mode: "vision" | "pin_ocr" = "vision"): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("start_region_snip", { mode });
}

export async function completeRegionSnip(x: number, y: number, width: number, height: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("complete_region_snip", { x, y, width, height });
}

export async function cancelRegionSnip(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("cancel_region_snip");
}

// === RADAR ===
export async function listRadarItems(includeCompleted = false): Promise<FocusRadarItem[]> {
  if (!isTauriRuntime()) return [];
  return invoke<FocusRadarItem[]>("list_radar_items", { includeCompleted });
}

export async function addRadarItem(params: {
  title: string;
  detail?: string;
  urgency?: "urgent" | "normal" | "promise";
  source?: string;
  client?: string;
  ticketId?: string;
  windowHint?: string;
}): Promise<FocusRadarItem> {
  return invoke<FocusRadarItem>("add_radar_item", {
    title: params.title,
    detail: params.detail ?? "",
    urgency: params.urgency ?? "normal",
    source: params.source ?? "manual",
    client: params.client ?? null,
    ticketId: params.ticketId ?? null,
    windowHint: params.windowHint ?? null,
  });
}

export async function completeRadarItem(id: number, completed: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("complete_radar_item", { id, completed });
}

export async function deleteRadarItem(id: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_radar_item", { id });
}

// === PERSONAL FIX VAULT ===
export async function saveFixVaultEntry(params: {
  title: string;
  symptom: string;
  rootCause: string;
  resolution: string;
  errorCodes: string;
  tags: string;
}): Promise<FixVaultEntry> {
  return invoke<FixVaultEntry>("save_fix_vault_entry", params);
}

export async function searchFixVault(query: string, limit = 15): Promise<FixVaultEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<FixVaultEntry[]>("search_fix_vault", { query, limit });
}

export async function incrementFixReused(id: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("increment_fix_reused", { id });
}

export async function deleteFixVaultEntry(id: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_fix_vault_entry", { id });
}

// === EOD RECAP & CALL THREADS ===
export async function getDailyRecap(date?: string): Promise<DailyRecap> {
  if (!isTauriRuntime()) {
    return {
      date: new Date().toISOString().slice(0, 10),
      entries: [],
      haloMarkdown: "No entries in preview mode.",
      ticketsCompleted: 0,
      callsHandled: 0,
      fixesVaulted: 0,
      totalTrackedMinutes: 0,
    };
  }
  return invoke<DailyRecap>("get_daily_recap", { date: date ?? null });
}

export async function listCallThreads(): Promise<CallThreadRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<CallThreadRecord[]>("list_call_threads");
}

export async function startManualCallThread(
  callerLabel: string,
  isMeeting: boolean,
  client?: string
): Promise<CallThreadRecord> {
  return invoke<CallThreadRecord>("start_manual_call_thread", {
    callerLabel,
    isMeeting,
    client: client ?? null,
  });
}

export async function setCallThreadStatus(params: {
  id: number;
  transcriptNotes: string;
  summary: string;
  promises: string[];
  haloNote: string;
  durationSec: number;
  status?: "active" | "on_hold" | "ended";
}): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_call_thread_status", {
    id: params.id,
    transcriptNotes: params.transcriptNotes,
    summary: params.summary,
    promises: params.promises,
    haloNote: params.haloNote,
    durationSec: params.durationSec,
    status: params.status ?? null,
  });
}

// === VOICE, AUDIO & CLIPBOARD ===
export async function getVoiceStatus(): Promise<VoiceStatus> {
  if (!isTauriRuntime()) {
    return {
      backend: "neural_piper",
      neuralInstalled: false,
      activeVoice: "alan",
      downloading: false,
      kokoroModelInstalled: false,
      kokoroModelDir: "%APPDATA%\\Rom\\piper",
      callAudioActive: false,
      isSpeaking: false,
    };
  }
  return invoke<VoiceStatus>("get_voice_status");
}

export async function installNeuralVoice(voiceId: string): Promise<VoiceStatus> {
  if (!isTauriRuntime()) return getVoiceStatus();
  return invoke<VoiceStatus>("install_neural_voice", { voiceId });
}

export async function speakText(text: string): Promise<string> {
  if (!isTauriRuntime()) return "preview";
  return invoke<string>("speak_text", { text });
}

export async function speakTextQueued(text: string): Promise<string> {
  if (!isTauriRuntime()) return "preview";
  return invoke<string>("speak_text_queued", { text });
}

type VoiceWindow = "hud" | "mascot";
const micReleaseEvent = "rom://release-microphone";

// Tauri delivers even targeted events to unscoped listeners in both webviews.
// Bind to the peer label and check the destination before releasing a pending mic.
export async function onMicrophoneRelease(owner: VoiceWindow, release: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<VoiceWindow>(micReleaseEvent, ({ payload }) => {
    if (payload === owner) release();
  }, { target: owner });
}

export async function claimMicrophone(owner: VoiceWindow): Promise<void> {
  if (!isTauriRuntime()) return;
  const peer = owner === "hud" ? "mascot" : "hud";
  await emitTo(peer, micReleaseEvent, peer);
}

export async function toggleDirectVoice(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("toggle_direct_voice");
}

export async function stopSpeaking(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("stop_speaking");
}

export async function setRamCallMonitor(enable: boolean): Promise<AudioStreamTelemetry> {
  if (!isTauriRuntime()) {
    return { active: enable, ramOnlyBufferKb: 0, micActive: false, remoteLoopbackActive: false };
  }
  return invoke<AudioStreamTelemetry>("set_ram_call_monitor", { enable });
}

export async function captureVoiceBrainDump(): Promise<string> {
  return invoke<string>("capture_voice_brain_dump");
}

export async function getSttStatus(): Promise<SttStatus> {
  if (!isTauriRuntime()) {
    return {
      backend: "whisper_builtin",
      whisperBinaryInstalled: false,
      whisperModelInstalled: false,
      activeWhisperModel: "small-q5_1",
      languageMode: "auto",
      downloading: false,
    };
  }
  return invoke<SttStatus>("get_stt_status");
}

export async function installWhisperStt(model?: string): Promise<SttStatus> {
  return invoke<SttStatus>("install_whisper_stt", { model: model ?? null });
}

// === LONG-TERM SELF-LEARNING MEMORY ===
export async function saveMemory(params: {
  category: MemoryCategory;
  title: string;
  content: string;
  client?: string | null;
  tags?: string;
  pinned?: boolean;
  importance?: number;
}): Promise<MemoryEntry> {
  return invoke<MemoryEntry>("save_memory", {
    category: params.category,
    title: params.title,
    content: params.content,
    client: params.client ?? null,
    tags: params.tags ?? "",
    pinned: params.pinned ?? false,
    importance: params.importance ?? 3,
  });
}

export async function listMemories(
  query = "",
  category?: string,
  limit = 50
): Promise<MemoryEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<MemoryEntry[]>("list_memories", {
    query,
    category: category ?? null,
    limit,
  });
}

export async function recallMemories(
  query: string,
  activeClient?: string | null,
  limit = 6
): Promise<MemoryEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<MemoryEntry[]>("recall_memories", {
    query,
    activeClient: activeClient ?? null,
    limit,
  });
}

export async function togglePinMemory(id: number, pinned: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("toggle_pin_memory", { id, pinned });
}

export async function deleteMemory(id: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_memory", { id });
}

export async function getMemoryStats(): Promise<MemoryStats> {
  if (!isTauriRuntime()) {
    return { totalMemories: 0, pinnedMemories: 0, totalRecalls: 0, glossaryTerms: 0 };
  }
  return invoke<MemoryStats>("get_memory_stats");
}

export async function clearClipboardNow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("clear_clipboard_now");
}

export async function readClipboardNow(): Promise<string> {
  if (!isTauriRuntime()) {
    if (navigator.clipboard) {
      return (await navigator.clipboard.readText()).trim();
    }
    return "";
  }
  return invoke<string>("read_clipboard_now");
}

export async function captureActiveWorkWindow(
  monitorIndex?: number | null
): Promise<ActiveWindowCapture> {
  return invoke<ActiveWindowCapture>("capture_active_work_window", {
    monitorIndex: monitorIndex ?? null,
  });
}

export async function listMonitors(): Promise<MonitorInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<MonitorInfo[]>("list_monitors");
}

export async function moveRomToMonitor(monitorIndex: number): Promise<MonitorInfo> {
  return invoke<MonitorInfo>("move_rom_to_monitor", { monitorIndex });
}

// === IN-APP AUTO-UPDATER ===
export async function checkForUpdates(): Promise<UpdateInfo> {
  if (!isTauriRuntime()) {
    return {
      currentVersion: "1.0.0",
      latestVersion: "1.0.0",
      updateAvailable: false,
      releaseNotes: "Preview mode",
      downloadUrl: null,
      assetName: null,
      releasePageUrl: "https://github.com/d1same/rom/releases",
    };
  }
  return invoke<UpdateInfo>("check_for_updates");
}

export async function installUpdate(downloadUrl: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("install_update", { downloadUrl });
}

export async function getAppVersion(): Promise<string> {
  if (!isTauriRuntime()) return "1.0.0";
  return invoke<string>("get_app_version");
}

// === ASK ROM ACTIONS (WEB SEARCH, APP LAUNCHER, TEAMS CALLS, NET DIAG) ===
export async function webSearch(query: string, maxResults = 5): Promise<WebSearchResponse> {
  if (!isTauriRuntime()) {
    return { query, results: [] };
  }
  return invoke<WebSearchResponse>("web_search", { query, maxResults });
}

export async function launchAppOrTool(query: string): Promise<LaunchResult> {
  return invoke<LaunchResult>("launch_app_or_tool", { query });
}

export async function listInstalledApps(): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("list_installed_apps");
}

export async function controlTeamsCall(
  action: "answer" | "answer_video" | "decline" | "mute" | "hangup" | "video"
): Promise<string> {
  return invoke<string>("control_teams_call", { action });
}

export async function runSafeNetDiag(
  kind: "ping" | "dns" | "ip" | "port",
  target = ""
): Promise<NetDiagResult> {
  return invoke<NetDiagResult>("run_safe_net_diag", { kind, target });
}

export async function lockWorkstation(): Promise<string> {
  return invoke<string>("lock_workstation");
}

// === ON-SCREEN VISUAL ANNOTATOR OVERLAY ===
export async function showScreenOverlay(payload: OverlayPayload): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("show_screen_overlay", { payload });
}

export async function clearScreenOverlay(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("clear_screen_overlay");
}

export async function emitAudioLevel(level: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("emit_audio_level", { level });
}

export async function transcribeWavBase64(wavBase64: string): Promise<string> {
  return invoke<string>("transcribe_wav_base64", { wavBase64 });
}

export async function previewDesktopAction(req: DesktopActionRequest): Promise<{ appName: string; token: string }> {
  return invoke("preview_desktop_action", { req });
}

export async function executeDesktopAction(
  req: DesktopActionRequest,
  expectedTarget: string
): Promise<DesktopActionResult> {
  return invoke<DesktopActionResult>("execute_desktop_action", { req, expectedTarget });
}

// The foreground sample is a transient equality token, never a source of coordinates.
export async function desktopReadiness(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      invoke<string | null>("desktop_readiness").catch(() => null),
      new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), 120); }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

export async function inspectDesktopAwareness(
  targetHint?: string | null,
  includeVision = true
): Promise<DesktopAwareness> {
  if (!isTauriRuntime()) {
    return {
      cursorX: 0,
      cursorY: 0,
      cursorMonitorIndex: 1,
      cursorOnRom: false,
      windowUnderCursor: null,
      activeWindow: null,
      openWindows: [],
      monitors: [],
      inspectedLabel: "Preview desktop",
      inspectedRect: null,
      privacyBlocked: false,
      pointerOcrText: "",
      windowOcrText: "",
      pointerCropBase64: null,
      screenImageBase64: null,
    };
  }
  return invoke<DesktopAwareness>("inspect_desktop_awareness", {
    targetHint: targetHint ?? null,
    includeVision,
  });
}

// === SECOND BRAIN LOCAL FOLDER MEMORY ===
export async function getSecondBrainStatus(): Promise<SecondBrainStatus> {
  if (!isTauriRuntime()) {
    return {
      enabled: true,
      rootPath: "~/RomBrain",
      initialized: false,
      hasAgentsMd: false,
      contextFiles: 0,
      rawFiles: 0,
      researchFiles: 0,
      projectFiles: 0,
    };
  }
  return invoke<SecondBrainStatus>("get_second_brain_status");
}

export async function initSecondBrain(customPath?: string): Promise<SecondBrainStatus> {
  if (!isTauriRuntime()) return getSecondBrainStatus();
  return invoke<SecondBrainStatus>("init_second_brain", {
    customPath: customPath ?? null,
  });
}

export async function saveSecondBrainNote(
  folder: "_research" | "projects",
  title: string,
  body: string
): Promise<string> {
  return invoke<string>("save_second_brain_note", { folder, title, body });
}

export async function getSecondBrainContext(query: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("get_second_brain_context", { query });
}

export async function openSecondBrainFolder(): Promise<string> {
  if (!isTauriRuntime()) return "Desktop mode required";
  return invoke<string>("open_second_brain_folder");
}

export async function getDiagnosticLog(maxLines = 140): Promise<string> {
  if (!isTauriRuntime()) return "Desktop mode required";
  return invoke<string>("get_diagnostic_log", { maxLines });
}

export async function clearDiagnosticLog(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("clear_diagnostic_log");
}

export async function openDiagnosticLog(): Promise<string> {
  if (!isTauriRuntime()) return "Desktop mode required";
  return invoke<string>("open_diagnostic_log");
}

export function logFrontendDiag(category: string, message: string): void {
  if (!isTauriRuntime()) return;
  void invoke("log_frontend_diag", { category, message }).catch(() => {});
}

export async function openExternalUrl(url: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Refused malformed URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Refused unsafe URL scheme: ${parsed.protocol}`);
  }
  const safeHref = parsed.toString();
  if (isTauriRuntime()) {
    const { open } = await import("@tauri-apps/plugin-shell");
    await open(safeHref);
  } else {
    window.open(safeHref, "_blank", "noopener,noreferrer");
  }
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
