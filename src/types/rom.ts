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

export type SkinId = "jarvis_orb";

export type OrbColorPreset = "cyan" | "mint" | "gold" | "violet";

export type VoicePreset = string;

export type ThemeId =
  | "obsidian_sage"
  | "carbon_amber"
  | "nordic_slate"
  | "espresso_copper"
  | "monochrome_ink"
  | "paper_light";

export type VisibilityMode = "always" | "auto_peek" | "hidden";

export type PopupStyle = "spotlight" | "whisper" | "card";

export type SettingsSection =
  | "appearance"
  | "ai_voice"
  | "memory"
  | "today"
  | "shortcuts"
  | "updates";

export type HudTab = "chat" | "today" | "settings";

export type AssistSubTab = "shrink" | "troubleshoot" | "error";

export type VaultSubTab = "fixes" | "recap" | "calls";

export type TodaySection = "radar" | "memory" | VaultSubTab;

export type MemoryCategory = "preference" | "client_env" | "workflow" | "fact" | "glossary";

export type ReplyTone = "quick_casual" | "calm_clear" | "internal_note";

export type BlastRadius = "read_only" | "reversible" | "high_impact";

export interface MonitorAnchor {
  monitorName: string;
  xRatio: number;
  yRatio: number;
}

export interface PinnedOcrZone {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  enabled: boolean;
  pollIntervalSec: number;
}

export interface ActiveWindowContext {
  appName: string;
  windowTitle: string;
  detectedClient: string | null;
  detectedTicket: string | null;
  dwellSeconds: number;
  isTeams: boolean;
  isReadingPage: boolean;
}

export interface ContextAnchor {
  appName: string;
  windowTitle: string;
  client: string | null;
  ticketId: string | null;
  savedAt: string;
}

export interface RecentActivityItem {
  appName: string;
  windowTitle: string;
  client: string | null;
  ticketId: string | null;
  seenAt: string;
}

export interface RomSettings {
  skin: SkinId;
  theme: ThemeId;
  popupStyle: PopupStyle;
  mascotSize: number;
  visibilityMode: VisibilityMode;
  stealthOnScreenShare: boolean;
  toggleHotkey: string;
  askHotkey: string;
  snipHotkey: string;
  brainDumpHotkey: string;
  doubleCopyEnabled: boolean;
  clipboardSecretAutoClearSec: number;
  aiBackend: "builtin_llama" | "external_ollama";
  cloudProvider: "local" | "gemini" | "lan_server";
  geminiModel: string;
  geminiApiKey: string;
  lanServerUrl: string;
  lanServerModel: string;
  lanServerApiKey: string;
  ollamaUrl: string;
  ollamaModel: string;
  ollamaKeepAlive: string;
  ollamaNumCtx: number;
  ramGuardrailMinFreeGb: number;
  voiceEnabled: boolean;
  voiceBackend: "neural_piper" | "windows_native" | "off";
  voicePreset: VoicePreset;
  orbColor: OrbColorPreset;
  orbClickToTalk: boolean;
  autoFollowWorkspace: boolean;
  voiceAutoMuteOnCall: boolean;
  voiceSpeed: number;
  sttBackend: "whisper_builtin" | "windows_native";
  sttWhisperModel: "small-q5_1" | "base-q5_1";
  sttLanguage: "auto" | "en" | "translate";
  sttWindowsLocale: string;
  memoryEnabled: boolean;
  memoryAutoLearn: boolean;
  autoWebSearch: boolean;
  screenRecallEnabled: boolean;
  screenRecallDays: number;
  secondBrainEnabled: boolean;
  secondBrainPath: string;
  allowActions: boolean;
  askBeforeAction: boolean;
  userStyleSamples: string[];
  knownClients: string[];
  rabbitHoleMinutes: number;
  focusSprintMinutes: number;
  toastWatcherEnabled: boolean;
  teamsWatcherEnabled: boolean;
  autoCheckUpdates: boolean;
  githubUpdateToken: string;
  pinnedOcrZone: PinnedOcrZone | null;
  cloudFallbackEnabled: boolean;
  monitorAnchor: MonitorAnchor | null;
}

export interface OverlayAnnotation {
  kind: "ring" | "arrow" | "box" | "callout";
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  width?: number;
  height?: number;
  radius?: number;
  label?: string;
  color?: string;
}

export interface OverlayPayload {
  items: OverlayAnnotation[];
  durationMs?: number;
}

export interface SecondBrainStatus {
  enabled: boolean;
  rootPath: string;
  initialized: boolean;
  hasAgentsMd: boolean;
  contextFiles: number;
  rawFiles: number;
  researchFiles: number;
  projectFiles: number;
}

export interface DesktopActionRequest {
  kind: "click" | "double_click" | "right_click" | "click_and_type" | "type_text" | "press_key" | "scroll";
  x?: number;
  y?: number;
  text?: string;
  keyCombo?: string;
  scrollDelta?: number;
  label?: string;
  clearFirst?: boolean;
  pressEnter?: boolean;
}

export interface DesktopActionResult {
  ok: boolean;
  message: string;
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
  installedLocally: boolean;
  installedModels: string[];
  activeModel: string;
  activeModelInstalled: boolean;
  error: string | null;
}

export interface ModelProgressEvent {
  model: string;
  status: string;
  percent: number;
  completedMb: number;
  totalMb: number;
  done: boolean;
  error: string | null;
}

export interface VoiceStatus {
  backend: string;
  neuralInstalled?: boolean;
  activeVoice?: string;
  downloading?: boolean;
  kokoroModelInstalled: boolean;
  kokoroModelDir: string;
  callAudioActive: boolean;
  isSpeaking: boolean;
}

export interface VoiceProgressEvent {
  percent: number;
  status: string;
  done: boolean;
  error?: string | null;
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

export interface FocusRadarItem {
  id: number;
  title: string;
  detail: string;
  urgency: "urgent" | "normal" | "promise";
  source: string;
  client: string | null;
  ticketId: string | null;
  windowHint: string | null;
  completed: boolean;
  createdAt: string;
  completedAt: string | null;
}

export interface FixVaultEntry {
  id: number;
  title: string;
  symptom: string;
  rootCause: string;
  resolution: string;
  errorCodes: string;
  tags: string;
  timesReused: number;
  createdAt: string;
}

export interface TimelineSummaryRow {
  label: string;
  client: string | null;
  ticketId: string | null;
  totalMinutes: number;
  billableMinutes: number;
  appName: string;
}

export interface DailyRecap {
  date: string;
  entries: TimelineSummaryRow[];
  haloMarkdown: string;
  ticketsCompleted: number;
  callsHandled: number;
  fixesVaulted: number;
  totalTrackedMinutes: number;
}

export interface CallThreadRecord {
  id: number;
  callerLabel: string;
  isMeeting: boolean;
  status: "active" | "on_hold" | "ended";
  client: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSec: number;
  transcriptNotes: string;
  summary: string;
  promises: string[];
  haloNote: string;
}

export interface TeamsLiveState {
  inCall: boolean;
  onHold: boolean;
  isMeeting: boolean;
  activeCaller: string | null;
  heldCallers: string[];
}

export interface AudioStreamTelemetry {
  active: boolean;
  ramOnlyBufferKb: number;
  micActive: boolean;
  remoteLoopbackActive: boolean;
}

export interface WindowInspection {
  appName: string;
  windowTitle: string;
  detectedClient: string | null;
  detectedTicket: string | null;
  rawTokens: string[];
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseNotes: string;
  downloadUrl: string | null;
  assetName: string | null;
  releasePageUrl: string;
  needsTokenHint?: boolean;
}

export interface UpdateProgressEvent {
  percent: number;
  status: string;
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchResponse {
  query: string;
  results: WebSearchResult[];
}

export interface LaunchResult {
  launched: boolean;
  target: string;
  message: string;
}

export interface NetDiagResult {
  commandLabel: string;
  output: string;
  ok: boolean;
}

export interface OutlookEmailSummary {
  entryId: string;
  storeId: string;
  folderName: string;
  senderName: string;
  senderEmail: string;
  subject: string;
  receivedTime: string;
  unread: boolean;
  preview: string;
}

export interface WorkspaceReviewResult {
  targetLabel: string;
  monitorIndex: number | null;
  windowTitle: string;
  ocrText: string;
  imageBase64: string | null;
  blackFrameDetected: boolean;
}

export interface CalendarEventSummary {
  subject: string;
  start: string;
  end: string;
  location: string;
  organizer: string;
  isAllDay: boolean;
}

export interface CalculatorResult {
  expression: string;
  result: string;
  calculatorOpened: boolean;
}

export interface DownloadedFileExcerpt {
  fileName: string;
  extension: string;
  sizeKb: number;
  text: string;
}

export interface OrganizeDownloadsResult {
  movedCount: number;
  summaryLines: string[];
}

export interface ScreenRecallEntry {
  id: number;
  appName: string;
  windowTitle: string;
  client: string | null;
  extractedText: string;
  capturedAt: string;
}

export interface ScreenRecallStats {
  totalSnapshots: number;
  oldestAt: string | null;
  newestAt: string | null;
}

export interface ReminderItem {
  id: number;
  title: string;
  notes: string;
  category: "work" | "personal";
  dueAt: string;
  repeatRule: string;
  fired: boolean;
  completed: boolean;
  createdAt: string;
}

export interface ActiveWindowCapture {
  windowTitle: string;
  imageBase64: string;
  blackFrameDetected: boolean;
  width: number;
  height: number;
}

export interface MonitorInfo {
  index: number;
  name: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isPrimary: boolean;
  hasRom: boolean;
  topWindow: string | null;
}

export interface MemoryEntry {
  id: number;
  category: MemoryCategory;
  title: string;
  content: string;
  client: string | null;
  tags: string;
  pinned: boolean;
  importance: number;
  recallCount: number;
  lastRecalledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryStats {
  totalMemories: number;
  pinnedMemories: number;
  totalRecalls: number;
  glossaryTerms: number;
}

export interface SttStatus {
  backend: string;
  whisperBinaryInstalled: boolean;
  whisperModelInstalled: boolean;
  activeWhisperModel: string;
  languageMode: string;
  downloading: boolean;
}

export interface SttProgressEvent {
  percent: number;
  status: string;
  done: boolean;
  error: string | null;
}

export interface OpenWindowSummary {
  appName: string;
  title: string;
  monitorIndex: number;
  isForeground: boolean;
  isUnderCursor: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GeminiTestResult {
  ok: boolean;
  model: string;
  latencyMs: number;
  reply: string;
}

export interface GeminiModelOption {
  id: string;
  displayName: string;
  description: string;
}

export interface LanModelOption {
  id: string;
  sizeGb: number;
  family: string;
  parameterSize: string;
  quantization: string;
}

export interface LanServerTestResult {
  ok: boolean;
  serverKind: string;
  model: string;
  latencyMs: number;
  reply: string;
  models: LanModelOption[];
}

export interface UiElementMark {
  id: number;
  role: string;
  name: string;
  absX: number;
  absY: number;
  width: number;
  height: number;
  normX: number;
  normY: number;
  focused: boolean;
}

export interface JarvisToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface JarvisTurnResponse {
  text: string;
  toolCalls: JarvisToolCall[];
}

export interface SiteSearchTarget {
  siteName: string;
  url: string;
  query: string;
}

export interface MatchedUserSkill {
  name: string;
  description: string;
  instructions: string;
  score: number;
}

export interface JarvisChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface PersistedTurn {
  id: number;
  channel: string;
  role: string;
  content: string;
  createdAt: string;
}

export interface ProceduralSkill {
  domainKey: string;
  goalPattern: string;
  actionHint: string;
  successCount: number;
}

export interface DesktopAwareness {
  cursorX: number;
  cursorY: number;
  cursorMonitorIndex: number;
  cursorOnRom: boolean;
  windowUnderCursor: OpenWindowSummary | null;
  activeWindow: OpenWindowSummary | null;
  openWindows: OpenWindowSummary[];
  monitors: MonitorInfo[];
  inspectedLabel: string;
  windowToken?: string | null;
  inspectedRect: [number, number, number, number] | null;
  privacyBlocked: boolean;
  pointerOcrText: string;
  windowOcrText: string;
  screenTexts?: { monitorIndex: number; text: string }[];
  pointerCropBase64: string | null;
  screenImageBase64: string | null;
  uiElements?: UiElementMark[];
}
