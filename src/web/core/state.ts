import {
  applyTwinDrillEvent,
  buildTwinDrillKey,
  parseDailyBriefMarkdown,
  buildFlashcardDeck,
} from "../../research/studio/studio-core.js";
import { normalizeCalcStore } from "../../research/studio/calc-core.js";
import { AI_STUDIO_ANSWER_PROMPT, AI_STUDIO_SIDX_PROMPT } from "../../research/data/search/index.js";
import {
  cleanMentorProfileInstructions,
  buildSeedArtifacts,
  makeThreadUid,
} from "../../research/studio/project-core.js";
import { buildCuratedDirectoryStatusList } from "../../research/mcp/mcp-directory.js";
import { normalizeEcosystemRoutingConfig } from "../../research/mcp/mcp-core.js";
import { normalizeSandboxMode, DEFAULT_SANDBOX_MODE } from "../../research/agents/run-state.js";
import { getPackSandboxSnippets } from "../../research/workspace/sandbox-core.js";
import {
  BUILTIN_DOMAIN_PACKS,
  DEFAULT_DOMAIN_PACK_ID,
  getBuiltInDomainPack,
  mergeDomainPacksRegistry,
} from "../../research/studio/domain-packs.js";
import { buildDeploymentTemplates } from "../../research/workspace/deploy.js";
import type { CalcSession, DomainPack, QuizState, WebAppState } from "./types.js";

export const DATA: any = (() => {
  const el = typeof document !== "undefined" ? document.getElementById("kb-data") : null;
  if (el?.textContent) {
    try {
      return JSON.parse(el.textContent);
    } catch {}
  }
  return (typeof window !== "undefined" && window.AI_KB_DATA) || { topics: [], packs: [], exams: [] };
})();

export const SITE_ROOT: string =
  (typeof document !== "undefined" && document.documentElement?.dataset?.root) || "./";
export const MAX_URLS: number = DATA.max_urls || 20;

export const DOMAIN_PACKS_STORAGE_KEY = "ai_kb_domain_packs_v1";
export const ACTIVE_DOMAIN_PACK_STORAGE_KEY = "ai_kb_active_domain_pack_v1";

export const PROMPT_LINE: string = AI_STUDIO_ANSWER_PROMPT;
export const RESUME_LINE =
  "Read every URL above via URL context (primacy first = Mentor Profile, middle = recent solved turns/related context, recency last = live L1 Topic Mastery). Skip CRUSHED basics, watch for my BOTTLENECK / SPEED_DRILL blind spots, and flag me to start a fresh chat around 60k-80k tokens or after any wrong derivation. Ready for Beat 1: treat my raw thought process as an anonymous draft (no official key yet, push back on any unproven assumption even if I sound confident, and stop at the exact first step where logic diverges or leaks time).";
export const DELTA_PATCH_LINE =
  "Do NOT rewrite or summarize this chat. Output ONLY delta patches to my existing Topic Playbook below (one atomic EDU line each, ~25 tokens max, no paragraphs; preserve exact numbers/conditions and any RULE: line in my own words):\n- ADD: [ID | Date | Topic | Trigger | My Wrong Move | Exact Fix (keep my RULE: verbatim) | Counterexample]\n- EDIT: [ID | Date | Topic | Trigger | My Wrong Move | Exact Fix (keep my RULE: verbatim) | Counterexample]\n- EVICT: [ID] <only if I solved it cold twice in this session>\n\nExisting Playbook:\n<paste current entries or 'none'>";
export const CONTRAST_LINE =
  "From the URL(s) above only (do NOT write a general summary), extract the 3 most confusable concept pairs/rules. Output a 3-row Minimal-Contrast Table (Looks similar | Deciding cue | Classic exam trap), then ask me 3 rapid either/or discrimination questions—one at a time, no hints.";
export const REVERSE_TUTOR_LINE =
  "Play a beginner SBI PO student reading the URL(s) above. Hold ONE realistic misconception about the core rule (don't reveal which one). Solve a tiny example using it and ask me to correct you. Only drop the misconception once I give the exact condition + counterexample.";
export const SMART_BUNDLE_LINE =
  "Read every URL above via URL context (L1 Topic Mastery + L2 Session Digests + Top L3 Exact Raw Parts). Skip CRUSHED basics, prioritize BOTTLENECK/SPEED_DRILL shifts, and answer with exact FILE & Q-MAP citations for my question:";
export const REF_BUNDLE_LINE =
  "Read every URL above via URL context (Examiner Pattern Analysis + Top Matching Compendium / Study Parts). Answer precisely with exact FILE & Q# citations for my question:";
export const TOPIC_INDEX_LINE =
  "Do NOT browse nested links or answer the main question yet. Read the Topic Index above via URL context (prioritize [BOTTLENECK]/[SPEED_DRILL]/[Trap] parts) and output ONE text code block containing ONLY the 1 to 14 most relevant Part URLs for my question, followed inside that code block by:\n" +
  PROMPT_LINE +
  "\nQuestion: ";
export const SIDX_LINE: string = AI_STUDIO_SIDX_PROMPT;

export const memStore: Record<string, string> = {};
export let lsBlocked = false;

export function safeGet(k: string, defVal = ""): string {
  try {
    const v = localStorage.getItem(k);
    return v !== null ? v : k in memStore ? memStore[k] : defVal;
  } catch {
    lsBlocked = true;
    return k in memStore ? memStore[k] : defVal;
  }
}

export function safeSet(k: string, v: string): boolean {
  memStore[k] = v;
  try {
    localStorage.setItem(k, v);
    lsBlocked = false;
    return true;
  } catch {
    lsBlocked = true;
    return false;
  }
}

export function safeDel(k: string): void {
  delete memStore[k];
  try {
    localStorage.removeItem(k);
  } catch {}
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export const selectedPacks = new Set<string>();
export const selectedExtraUrls = new Set<string>();

export const shardCache: Record<string, any> = {};
export const ACTIVE_CACHE_NAME = "ai-kb-v7-" + (DATA.build_id || DATA.built || "dev");

// Storage Keys
export const SPEAK_LOGS_KEY = "ai_kb_speaking_logs_v1";
export const LIVE_TOGGLE_STORE = "ai_kb_live_coach_enabled";
export const INIT_TOGGLE_STORE = "ai_kb_initiation_mode";
export const COACH_MODE_STORE = "ai_kb_coach_mode_v2";
export const G4_RATE_STORE = "ai_kb_g4_sample_rate";
export const PHONIC_TOKEN_STORE = "ai_kb_phonic_session_token";
export const PHONIC_MINTER_STORE = "ai_kb_phonic_minter_url";
export const SM2_STORE_KEY = "ai_kb_sm2_v1";
export const PROJECT_INST_KEY = "ai_kb_project_inst_v1";
export const PROJECT_MEMORY_KEY = "ai_kb_project_memory_v1";
export const PROJECT_MEMORY_ENTRIES_KEY = "ai_kb_project_memory_entries_v1";
export const PROJECT_THREADS_KEY = "ai_kb_project_threads_v1";
export const PROJECT_STUDY_CHAT_ARCHIVE_KEY = "ai_kb_study_chat_archive_v1";
export const PROJECT_PINS_KEY = "ai_kb_project_pins_v1";
export const PROJECT_ARTIFACTS_KEY = "ai_kb_project_artifacts_v1";
export const PROJECT_BTW_MODE_KEY = "ai_kb_project_btw_ephemeral_v1";
export const PROJECT_ROLE_ROUTING_KEY = "ai_kb_project_role_routing_v1";
export const PROJECT_QBAT_CONFIG_KEY = "ai_kb_qbat_config_v1";
export const PROJECT_BG_MODE_KEY = "ai_kb_project_bg_mode_v1";
export const PROJECT_VISUAL_ARTIFACTS_KEY = "ai_kb_visual_artifacts_v1";
export const PROJECT_EDGE_RELAY_KEY = "ai_kb_project_edge_relay_v1";
export const PROJECT_CUSTOM_NOTES_KEY = "ai_kb_project_custom_notes_v1";
export const PROJECT_PINNED_CACHE_KEY = "ai_kb_project_pinned_cache_v1";
export const PROJECT_ARTIFACT_STATES_KEY = "ai_kb_project_artifact_states_v1";
export const PROJECT_QUIZ_FLASHCARDS_KEY = "ai_kb_quiz_flashcards_v1";
export const SAVED_TRACKS_KEY = "ai_kb_saved_tracks_v1";
export const HOME_BRIEF_EXPANDED_KEY = "ai_kb_home_brief_expanded_v1";
export const LOCAL_NOTIFS_KEY = "ai_kb_local_notifications_v1";
export const LOCAL_REMINDERS_KEY = "ai_kb_local_reminders_v1";
export const SANDBOX_MODE_STORAGE_KEY = "aikb_sandbox_mode_v1";
export const SLEEP_INF_DISMISSED_KEY = "ai_kb_sleep_inf_dismissed_v1";
export const TWIN_DRILL_STORE_KEY = "ai_kb_twin_drills_v1";

export const browserUnavailableModels = new Map<string, number>();
export const browserOverloadedFallbacks = new Map<string, any>();
export const browserPairCooldowns = new Map<string, number>();
export const browserDisabledKeyCooldowns = new Map<string, any>();
export const BROWSER_UNAVAIL_TTL_MS = 10 * 60 * 1000;
export const BROWSER_OVERLOAD_TTL_MS = 90 * 1000;
export const BROWSER_PAIR_TTL_MS = 2 * 60 * 1000;

export const flashcardDeck: any[] = buildFlashcardDeck({
  journalRecords: DATA.journal_records || [],
  masteryDocs: DATA.mastery_docs || [],
});

export const fcKbDrawerState = new Map<string, any>();
export const quizKbDrawerState = new Map<string, any>();
export const calcKbDrawerState = new Map<string, any>();
export const artifactQuizKbDrawerState = new Map<string, any>();

export const DEFAULT_PROJECT_INST: string = cleanMentorProfileInstructions(DATA.mentor_profile_md || "");

export function createIdleCalcSession(storeObj?: any): CalcSession {
  return {
    phase: "idle",
    qIndex: 0,
    totalQ: storeObj?.settings?.questionsPerSession || 15,
    streak: 0,
    bestStreak: 0,
    currentQ: null,
    flashStepIdx: 0,
    questionStartMs: 0,
    results: [],
    lastFeedback: null,
    summary: null,
  };
}

export function loadCalcStore(): any {
  try {
    const raw = JSON.parse(safeGet("ai_kb_calc_v1", "{}"));
    return normalizeCalcStore(raw);
  } catch {
    return normalizeCalcStore({});
  }
}

export function loadSm2Progress(): Record<string, any> {
  try {
    const raw = JSON.parse(safeGet(SM2_STORE_KEY, "{}"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

export function loadQuizState(): QuizState {
  try {
    const key = appState?.QUIZ_STORE_KEY || "ai_kb_quiz_v1::latest";
    const raw = JSON.parse(safeGet(key, "{}"));
    return {
      answers: raw?.answers || {},
      checked: raw?.checked || {},
      timings: raw?.timings || {},
    };
  } catch {
    return { answers: {}, checked: {}, timings: {} };
  }
}

export function loadLocalNotifications(): any[] {
  try {
    const arr = JSON.parse(safeGet(LOCAL_NOTIFS_KEY, "[]"));
    return Array.isArray(arr) ? arr.slice(0, 40) : [];
  } catch {
    return [];
  }
}

export function loadLocalReminders(): any[] {
  try {
    const arr = JSON.parse(safeGet(LOCAL_REMINDERS_KEY, "[]"));
    return Array.isArray(arr) ? arr.slice(0, 20) : [];
  } catch {
    return [];
  }
}

const initialParsedBrief = DATA.daily_brief_md
  ? parseDailyBriefMarkdown(DATA.daily_brief_md)
  : DATA.daily_brief || { date: "", items: [] };
const initialQuizStoreKey = `ai_kb_quiz_v1::${initialParsedBrief.date || "latest"}`;
const initialCalcStore = loadCalcStore();

export const appState: WebAppState = {
  domainPacksList: BUILTIN_DOMAIN_PACKS.slice(),
  activeDomainPackId: DEFAULT_DOMAIN_PACK_ID,
  domainPackPopoverOpen: false,
  domainPackModalOpen: false,
  dpSelectedPackId: DEFAULT_DOMAIN_PACK_ID,
  dpDraftPack: null,
  dpImportOpen: false,
  activeMode: "home",
  activeExam: (DATA.exams && DATA.exams[0]) || "sbi-po",
  activeSubject: "all",
  activeQuery: "",
  activeSemQuery: "",
  activeDocQuery: "",
  activeSearchSubj: "all-study",
  activeSearchTopicKey: "",
  cacheCleaned: false,
  catalogObj: null,
  fdeRouterObj: null,
  muveraTables: null,
  lastDeepPhotoVecs: null,
  lastTutorRetrievalReuseState: null,
  lastSmartBundlePayload: null,
  lastSearchCandidates: [],
  searchSeq: 0,
  searchDebounce: null,
  aiStudioRouteInFlight: false,
  advancedInspectorOpen: false,
  advancedInspectorTab: "proactivity",
  homeBriefExpanded: false,
  tutorActionsMoreOpen: false,
  focusedApprovalHighlightId: "",
  browserPreferredKeyIndex: 0,
  browserDisabledPoolSig: "",
  serverProjectHealth: {
    checked: false,
    serverAiAvailable: false,
    backgroundJobsAvailable: false,
    chromiumReady: false,
    browserPool: null,
    browserIsolationMode: "isolation_blocked",
    sharedBrowserPoolDisabled: false,
    sandboxReady: false,
    sandboxMode: "isolation_blocked",
    isolationTier: "isolation_blocked",
    microVmWorkerAvailable: false,
    microVmDriver: "none",
    egressTlsMitmEnabled: true,
    requireIsolation: true,
    allowUnisolatedDev: false,
    dockerAvailable: false,
    bwrapAvailable: false,
    defaultNetworkPolicy: "offline",
    snapshotFormat: "tar.gz",
    profilesPersistent: false,
    companionOptional: true,
    model: "gemini-helium",
  },
  parsedBrief: initialParsedBrief,
  QUIZ_STORE_KEY: initialQuizStoreKey,
  studioSubMode: "flashcards",
  fcSubjectFilter: "all",
  fcTypeFilter: "all",
  fcDueOnly: true,
  fcQueue: [],
  fcCurrentId: "",
  fcFlipped: false,
  fcHintShown: false,
  fcStartMs: 0,
  fcTimerHandle: null,
  quizSectionFilter: "all",
  quizCurrentId: "",
  quizShowSummary: false,
  quizTimerHandle: null,
  quizActiveStartMs: 0,
  quizState: (() => {
    try {
      const raw = JSON.parse(safeGet(initialQuizStoreKey, "{}"));
      return {
        answers: raw?.answers || {},
        checked: raw?.checked || {},
        timings: raw?.timings || {},
        confidence: raw?.confidence || {},
      };
    } catch {
      return { answers: {}, checked: {}, timings: {}, confidence: {} };
    }
  })(),
  calcFlashTimer: null,
  calcTickTimer: null,
  calcAudioCtx: null,
  calcStore: initialCalcStore,
  calcSession: createIdleCalcSession(initialCalcStore),
  studioInited: false,
  SEED_ARTIFACTS: buildSeedArtifacts({
    masteryDocs: DATA.mastery_docs || [],
    dailyBriefMd: DATA.daily_brief_md || "",
  }),
  tutorInited: false,
  tutorThreadsCache: null,
  tutorActiveSources: [],
  tutorSeedRetrievalMeta: { intent: "", outcomeFilter: "" },
  tutorActiveArtifactId: "",
  tutorArtifactMode: "preview",
  tutorMobilePane: "chat",
  tutorOverviewFilter: "all",
  tutorThreadFolderFilter: "all",
  tutorEditingNodeId: "",
  tutorPastingNodeId: "",
  tutorSideOpen: false,
  tutorBatchOpen: false,
  tutorSteerOpen: false,
  tutorRoutingOpen: false,
  tutorHashropeOpen: false,
  tutorBtwEphemeral: safeGet(PROJECT_BTW_MODE_KEY, "0") === "1",
  tutorBgMode: safeGet(PROJECT_BG_MODE_KEY, "0") === "1",
  tutorVisualArtifacts: safeGet(PROJECT_VISUAL_ARTIFACTS_KEY, "0") === "1",
  ephemeralSideMessages: [],
  activeSynthBatchId: "",
  tutorBackupNoticeTimer: null,
  tutorLibraryOpen: false,
  tutorLibNoteEditorOpen: false,
  tutorLibFilter: "all",
  tutorLibOrigin: "all",
  tutorLibQuery: "",
  tutorLibPreviewItemId: "",
  tutorChatSubjectFilter: "all",
  tutorChatFolderFilter: "all",
  tutorChatArchiveFilter: "all",
  tutorChatOrgOpen: false,
  tutorChatOrgTargetId: "",
  tutorCloudStudyChatsCache: [],
  tutorCloudStudyChatSearchOut: null,
  tutorCloudStudyChatSearchTimer: null,
  tutorStudyChatStats: null,
  tutorStudyChatRenderSeq: 0,
  activeArtifactBridgeNonce: "",
  activeArtifactIframe: null,
  artifactQuizTimerHandle: null,
  mcpConnectors: [],
  mcpResources: [],
  mcpRuntimeMode: "express",
  mcpLoadedOnce: false,
  mcpAddOpen: false,
  mcpLoadError: "",
  mcpInspectedId: "",
  mcpInspectorTab: "security",
  mcpEvalReportsByServer: new Map(),
  mcpEvalRunning: false,
  mcpRoutingConfig: normalizeEcosystemRoutingConfig(),
  mcpRouteProbeResult: null,
  mcpRoutingDiscoverResult: null,
  mcpEcosystemReport: null,
  mcpPoolStatus: null,
  mcpAsyncTasks: [],
  mcpDirectoryProviders: buildCuratedDirectoryStatusList({
    connectors: [],
    env: {},
    appUrl: typeof window !== "undefined" ? window.location.origin : "",
  }),
  mcpDirectoryCallbackUrl:
    typeof window !== "undefined" ? `${window.location.origin}/auth/callback` : "/auth/callback",
  mcpDirectoryNotice: "",
  mcpDirectoryNoticeTone: "info",
  mcpTokenDrawerProviderId: "",
  mcpCallbackHelpOpen: false,
  mcpOAuthConnectingProviderId: "",
  mcpOAuthPopupRef: null,
  mcpOAuthPollTimer: null,
  mcpMarketplaceCategory: "all",
  mcpMarketplaceQuery: "",
  mcpMarketplaceServerItems: [],
  mcpOAuthDiscovery: null,
  mcpRemoteConnecting: false,
  mcpActiveSubTab: "marketplace",
  mcpSelectedConnectorId: "study-actions",
  mcpPlaygroundResult: null,
  mcpPlaygroundLoading: false,
  mcpResourceResult: null,
  mcpResourceLoading: false,
  mcpWebSearchResult: null,
  mcpWebSearchSessionId: "",
  mcpProxyServerId: "study-actions",
  mcpProxyMethod: "tools/call",
  mcpProxyTierOverride: "",
  mcpProxyPendingConfirm: null,
  mcpGuardResult: null,
  mcpLineageSessionId: "mcp-playground",
  mcpLineageReport: null,
  mcpTelemetryByServer: {},
  mcpEvalHistory: [],
  mcpDesignReport: null,
  mcpGatewaySummary: null,
  mcpGatewayDelegationResult: null,
  mcpTwoWaySummary: null,
  mcpReverseSummary: null,
  mcpReverseSseConnected: false,
  mcpCrossSiteSummary: null,
  mcpCrossSiteMstiResult: null,
  mcpCrossSiteSimResult: null,
  mcpAutoMcpCatalog: null,
  mcpAutoMcpPreview: null,
  mcpAppsSurfacesData: null,
  mcpAppsRendered: null,
  mcpAppsSchemaMode: "full",
  mcpAppsSelectedUri: "ui://ai-kb/study-radar",
  mcpAppsShowRaw: false,
  mcpResShowRaw: false,
  mcpScsSummary: null,
  mcpScsInspectResult: null,
  mcpScsLoading: false,
  tutorLastServerContextBudget: null,
  codingSessions: [],
  codingActiveSessionId: "",
  codingActiveSubTab: "files",
  codingDiffData: null,
  codingDiagData: null,
  codingTermLog: "",
  codingWs: null,
  codingWsConnectedId: "",
  codingPrModalOpen: false,
  codingLoading: false,
  codingNoticeMsg: "",
  codingNoticeTone: "info",
  codingFilesList: [],
  codingSelectedFile: "",
  codingFileContent: "",
  codingFileVersions: [],
  codingFileQuery: "",
  codingGrepResults: null,
  codingGrepQuery: "",
  codingFilesLoading: false,
  codingConsoleTeam: null,
  codingConsoleSubagents: null,
  codingConsoleLeases: [],
  codingConsoleHooks: null,
  codingConsolePolicy: null,
  codingConsoleDra: null,
  codingConsoleStratum: null,
  codingConsoleCheckpoints: [],
  codingConsoleLastPreview: null,
  deployOpen: false,
  deployPlatformId: "docker_compose",
  deployTemplates: buildDeploymentTemplates({
    appUrl: typeof window !== "undefined" ? window.location.origin : "",
  }),
  deployLoadedOnce: false,
  edgeWorkspaceToken: "",
  edgeWorkspaceUnlocked: false,
  edgeAuthState: {
    checked: false,
    authenticated: false,
    method: "",
    needsBootstrap: true,
    passkeyCount: 0,
    expiresAtMs: 0,
    runtime: "express",
  },
  edgePasskeys: [],
  edgeRoutines: [],
  edgeOutboxItems: [],
  edgeFollowups: [],
  edgeLocalNodeState: { node: null, lease: null },
  edgeCredentialEntries: [],
  edgeOnePasswordStatus: { available: false, sdkConfigured: false, connectConfigured: false, mode: "none" },
  edgeOnePasswordItems: [],
  edgeWorkspaceOauthStatus: { googleOfflineConfigured: false, mode: "firebase_popup", redirectUri: "" },
  credVaultFormOpen: false,
  tasksFollowupFormOpen: false,
  edgeQuotaSummary: null,
  edgePushSubscribed: false,
  authModalOpen: false,
  edgeRevision: 0,
  edgeWs: null,
  edgeWsStatus: "locked",
  edgeWsPingTimer: null,
  edgeWsReconnectTimer: null,
  edgeWsReconnectDelay: 1500,
  edgeSyncTimer: null,
  edgeSyncInFlight: false,
  edgeSyncPending: false,
  edgeVaultConnected: false,
  edgeUseExpressRelay: false,
  suppressEdgeSync: false,
  tutorNotifOpen: false,
  tutorRemindOpen: false,
  tutorRemindPreset: "15m",
  tutorShareOpen: false,
  edgeLastShare: null,
  tutorSplitOpen: false,
  tutorSplitThreadId: "",
  edgeNotifications: loadLocalNotifications(),
  edgeReminders: loadLocalReminders(),
  tutorBriefOpen: false,
  workspaceMorningBriefState: { loading: false, error: "", payload: null },
  recentQbatSnapshots: [],
  lastSearchQbatMeta: null,
  tutorVoiceActive: false,
  tutorVoiceSurface: "home",
  makeVoiceLastTranscript: "",
  tasksFilterMode: "all",
  tasksServerJobs: [],
  edgeIngestState: {
    cursors: [],
    webhookSources: [],
    recentEvents: [],
    telemetrySummary: null,
    pushConfigured: { gmailPubSub: false, calendarWatch: false },
    syncing: false,
  },
  edgeWebhookCreatedBanner: null,
  makeSelectedArtifactId: "",
  makeArtifactMode: "preview",
  makeRunState: {
    status: "idle",
    threadId: "",
    title: "",
    format: "auto",
    jobId: "",
    streamText: "",
    traceSteps: [],
    toolCalls: [],
    error: "",
    lineage: null,
    lastPromptPayload: null,
  },
  sleepFollowupDrafts: [],
  sleepFollowupConsumedIds: [],
  sleepFollowupLastFetchedMs: 0,
  sleepInferences: [],
  sleepInferenceDismissedIds: [],
  activeAmbientInsightCue: null,
  tutorPlanMode: false,
  tutorAutonomousMode: false,
  tutorAutonomousProfileOverride: null,
  tutorContextOpen: false,
  tutorContextData: null,
  tutorRepoRules: null,
  tutorRewindOpen: false,
  tutorRewindCheckpoints: [],
  tutorClearUndoBuffer: null,
  tutorCodeIntelOpen: false,
  tutorCodeIntelTab: "lsp",
  tutorLspConfig: null,
  tutorSecurityReport: null,
  tutorStackReport: null,
  tutorShipReport: null,
  tutorGoalLoopState: null,
  tutorExtOpen: false,
  tutorExtTab: "hooks",
  tutorHooksState: null,
  tutorSkillsState: null,
  tutorTeamState: null,
  tutorSurfaceOpen: false,
  tutorSurfaceTab: "sandbox",
  tutorPermissionPolicy: null,
  tutorSandboxCaps: null,
  tutorTeleportBundles: [],
  tutorIdeSelected: "vscode",
  tutorIdeConfig: null,
  codingPendingExec: null,
  codeSlotConnectors: [],
  codePackBrief: null,
  codeConnectorsLoaded: false,
  codeConnectorsError: "",
  tutorPendingAttachments: [],
  tutorLastSavedThreadId: "",
  tutorDeletedThreadUndoBuffer: null,
};

export const tutorThreadAbortMap = new Map<string, AbortController>();
export const tutorSideAbortMap = new Map<string, AbortController>();
export const sandboxRunRecordByCallId = new Map<string, any>();
export const sandboxAutoResolvingApprovalIds = new Set<string>();
export const tutorBgPollMap = new Map<string, any>();
export const tutorBgCheckpointStatsMap = new Map<string, any>();
export const localReminderTimerMap = new Map<string, any>();
export const edgeClientId: string = makeThreadUid("client");

export function loadSandboxMode(): string {
  const raw = safeGet(SANDBOX_MODE_STORAGE_KEY, DEFAULT_SANDBOX_MODE);
  return normalizeSandboxMode(raw);
}

export function saveSandboxMode(mode: string): string {
  const clean = normalizeSandboxMode(mode);
  safeSet(SANDBOX_MODE_STORAGE_KEY, clean);
  return clean;
}

export function initLocalDomainPacksRegistry(): void {
  try {
    const savedCustomRaw = localStorage.getItem(DOMAIN_PACKS_STORAGE_KEY);
    const savedActiveRaw = localStorage.getItem(ACTIVE_DOMAIN_PACK_STORAGE_KEY);
    const savedList = savedCustomRaw ? JSON.parse(savedCustomRaw) : [];
    const merged = mergeDomainPacksRegistry(
      Array.isArray(savedList) ? savedList : [],
      savedActiveRaw || DEFAULT_DOMAIN_PACK_ID
    );
    appState.domainPacksList = merged.packs;
    appState.activeDomainPackId = merged.activePackId;
  } catch {
    const merged = mergeDomainPacksRegistry([], DEFAULT_DOMAIN_PACK_ID);
    appState.domainPacksList = merged.packs;
    appState.activeDomainPackId = merged.activePackId;
  }
}

export function saveLocalDomainPacksRegistry(): void {
  try {
    const overridesAndCustom = appState.domainPacksList.filter(p => !p.isBuiltIn || p.hasOverride);
    localStorage.setItem(DOMAIN_PACKS_STORAGE_KEY, JSON.stringify(overridesAndCustom));
    localStorage.setItem(ACTIVE_DOMAIN_PACK_STORAGE_KEY, appState.activeDomainPackId);
  } catch {}
}

export function getActiveDomainPack(): DomainPack {
  return (
    appState.domainPacksList.find(p => p.id === appState.activeDomainPackId) ||
    appState.domainPacksList.find(p => p.id === DEFAULT_DOMAIN_PACK_ID) ||
    appState.domainPacksList[0] ||
    getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID)
  );
}

initLocalDomainPacksRegistry();

export const initialPackSnippets = getPackSandboxSnippets(getActiveDomainPack());
export const sandboxRunnerDraft: any = {
  artifactId: "",
  title: initialPackSnippets[0]?.title || "Quick Script",
  language: initialPackSnippets[0]?.language || "python",
  code: initialPackSnippets[0]?.code || "",
  result: null,
  status: "idle",
  statusText: "Idle · Cloud VM / Browser WASM",
  scratchFiles: [],
  storageMode: "opfs",
  loadedThreadId: "",
};

export function saveLocalNotifications(list: any[]): any[] {
  const clean = (Array.isArray(list) ? list : []).slice(0, 40);
  appState.edgeNotifications = clean;
  if (!appState.edgeWorkspaceUnlocked) {
    safeSet(LOCAL_NOTIFS_KEY, JSON.stringify(clean));
  }
  return clean;
}

export function saveLocalReminders(list: any[]): any[] {
  const clean = (Array.isArray(list) ? list : []).slice(0, 20);
  appState.edgeReminders = clean;
  if (!appState.edgeWorkspaceUnlocked) {
    safeSet(LOCAL_REMINDERS_KEY, JSON.stringify(clean));
  }
  return clean;
}

export function isEdgeAuthActive(): boolean {
  return Boolean(appState.edgeWorkspaceUnlocked);
}

export function loadTwinDrillStore(): Record<string, any> {
  try {
    const parsed = JSON.parse(safeGet(TWIN_DRILL_STORE_KEY, "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveTwinDrillStore(store: Record<string, any>): void {
  safeSet(TWIN_DRILL_STORE_KEY, JSON.stringify(store && typeof store === "object" ? store : {}));
}

export function getTwinDrillEntry(subject?: string, topic?: string): any | null {
  const store = loadTwinDrillStore();
  const key = buildTwinDrillKey({ subject, topic });
  return store[key] || null;
}

export function isTwinDrillCleared(subject?: string, topic?: string): boolean {
  return getTwinDrillEntry(subject, topic)?.status === "cleared";
}

export function recordTwinDrillPending(meta: { subject?: string; topic?: string; trackTag?: string }): any {
  const res = applyTwinDrillEvent(loadTwinDrillStore(), { ...meta, status: "pending" });
  saveTwinDrillStore(res.store);
  return res.entry;
}

export function markTwinDrillCleared(meta: {
  subject?: string;
  topic?: string;
  trackTag?: string;
  verifiedExpr?: string;
  verifiedValue?: number;
}): any {
  const res = applyTwinDrillEvent(loadTwinDrillStore(), { ...meta, status: "cleared" });
  saveTwinDrillStore(res.store);
  return res.entry;
}
