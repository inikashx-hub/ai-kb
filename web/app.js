import {
  escapeHtml,
  stripHtmlComments,
  formatStudyRichText,
  parseDailyBriefMarkdown,
  buildFlashcardDeck,
  scheduleCardSM2,
  previewSM2Intervals,
  isCardDue,
  sortStudyQueue,
  computeDeckStats,
  formatTrackLog,
  evaluateQuizAttempt,
  subjectLabel,
  normalizeStudioSearchSubject,
  resolveStudioRetrievalConfig,
  buildStudioSectionReadArgs,
  formatStudioSectionPreview,
  buildMistakeRadarFlashcard,
  buildKbRemediationFlashcards,
  splitMatchedQuestionForCard,
  stableShortHash,
} from "./lib/studio-core.mjs";
import {
  CALC_STORE_KEY,
  CALC_PRESETS,
  OP_GLYPHS,
  clampCalcSettings,
  applyCalcPreset,
  getPresetMeta,
  generateCalcQuestion,
  evaluateCalcAnswer,
  summarizeCalcSession,
  normalizeCalcStore,
  updateCalcStoreAfterSession,
  formatCalcTrackLog,
} from "./lib/calc-core.mjs";
import {
  FINAL_FILTER_MODEL,
  FINAL_FILTER_LEVEL,
  tokenizeQuery,
  decomposeQueryClauses,
  centerQueryVecs,
  ballCarving,
  decodeInt8B64,
  buildMuveraProjectionTables,
  selectCandidatesForFinalFilter,
  formatFilterBorderlinePayload,
  buildDualOrderFilterPayloads,
  fuseDualOrderFilterVerdicts,
  applyFinalFilterVerdicts,
  sliceAnchorBlock,
  stitchCoherentDocumentUnits,
  mergeCoherentUnitTexts,
  extractPackExcerpts,
  normalizeCommaNumsJs,
  runHybridSearchPipeline,
  AI_STUDIO_ANSWER_PROMPT,
  AI_STUDIO_SIDX_PROMPT,
  buildAiStudioPromptExport,
  extractUrlsFromRouterOutput,
  buildStep1AiStudioRouterPrompt,
} from "./lib/search-core.mjs";
import {
  cleanMentorProfileInstructions,
  assembleProjectContext,
  normalizeDynamicDraftQuery,
  computeAdaptiveContextBudget,
  selectTargetCandidatesForWindow,
  createDynamicRetrievalController,
  parseArtifactsFromResponse,
  parseMemoryNotesFromResponse,
  mergeProjectMemory,
  normalizeMemoryEntries,
  recordMemoryNotesWithProvenance,
  resolveQuarantinedMemoryEntry,
  extractTrackTags,
  parseTrackTagFields,
  renderMarkdownSafe,
  buildSeedArtifacts,
  buildGroundedPromptExport,
  getArtifactDownloadInfo,
  formatProjectSourceSignalTags,
  formatProjectSourcePromptHeader,
  THREAD_STATUS_META,
  makeThreadUid,
  ensureThreadSchema,
  ensureCoordinatorThread,
  getActiveThreadNodes,
  appendTurnPairToThread,
  branchFromUserNode,
  retryFromModelNode,
  switchNodeBranch,
  forkThreadFromNode,
  organizeThreadOverview,
  parseSlashCommand,
  parseMultiTaskInput,
  summarizeBatchProgress,
  buildSynthesisContext,
  buildSynthesisVerificationQuery,
  parseWaitRequestFromResponse,
  buildWorkerSteerDirective,
  buildWorkspaceBackupSnapshot,
  parseWorkspaceBackupSnapshot,
  getKbToolDeclarations,
  upsertToolCallEvent,
  mergeToolSources,
  formatToolTraceSummary,
  formatToolArgsPreview,
  extractGeminiFunctionCalls,
  buildToolInstructionsSection,
  ROLE_ROUTING_ROLES,
  ROUTABLE_TEXT_MODELS,
  DEFAULT_ROLE_ROUTING,
  ROLE_ROUTING_PRESETS,
  normalizeRoleRouting,
  resolveRoleExecutionRoute,
  formatRoleRoutingSummary,
  isValidJobId,
  normalizeEdgeRelayUrl,
  applyBackgroundJobToThread,
  isThreadBackgroundActive,
  normalizeCustomLibraryNote,
  buildUnifiedLibraryCatalog,
  filterUnifiedLibrary,
  formatLibraryOriginStats,
  resolveEdgeApiEndpoints,
  mergeCloudAndLocalWorkspaceState,
  parseReminderPresetMs,
  sortNotificationsNewestFirst,
  formatNotificationTimeLabel,
  resolveSplitPaneThread,
  ARTIFACT_SANDBOX_CSP,
  normalizeArtifactKey,
  normalizeArtifactQuizData,
  resolveArtifactQuizSources,
  evaluateArtifactQuiz,
  mergeVersionedArtifacts,
  groupArtifactsByVersion,
  buildSandboxedArtifactSrcdoc,
  validateArtifactBridgeMessage,
  pickWorkerToReduce,
  removeWorkersFromList,
  clearResolvedWorkers,
  removeCustomArtifactById,
  removeSavedTrackEntry,
  normalizeSearchBridgeQuery,
  buildStudyRemediationPrompt,
  buildCoordinatorRetrievalGrounding,
  resolveLibraryPinTargetForKbResult,
  buildSearchTutorSeedPrompt,
  resolveSideMessageSources,
  buildWeakRadarDispatchGoal,
  buildTopicTutorSeedPrompt,
  enrichWorkerTasksWithCoordinatorGrounding,
} from "./lib/project-core.mjs";
import {
  DEFAULT_QBAT_CONFIG,
  normalizeQbatConfig,
  resolveQbatPolicyForRole,
  runQbatCalibration,
  buildCalibrationSampleWorkload,
  evaluateQbatDrift,
} from "./lib/qbat-core.mjs";
import { executeKbToolCore, getKbToolLayerHint } from "./lib/kb-tools-core.mjs";
import {
  MCP_MAX_TOOLS_PER_TURN,
  auditMcpConnectorSecurity,
  buildMcpGeminiToolDeclarations,
  buildMcpWriteApprovalRequest,
  classifyMcpToolAccess,
  formatMcpToolResultAsCitation,
  normalizeMcpConnectorPublic,
  validateMcpEndpointUrl,
  validateStdioCommand,
} from "./lib/mcp-core.mjs";
import {
  normalizeMcpProtocolProfile,
  normalizeMcpTaskRecord,
} from "./lib/mcp-protocol-core.mjs";
import {
  MCP_FAULT_PROFILES,
  MCP_EVAL_SUITES,
  runMcpConnectorReliabilityBenchmark,
  summarizeConnectorMetrics,
} from "./lib/mcp-eval-core.mjs";
import {
  MCP_INTERFACE_PROFILES,
  analyzeMcpInterfaceDesign,
} from "./lib/mcp-design-core.mjs";
import {
  MCP_ROUTING_MODES,
  analyzeMcpEcosystem,
  normalizeEcosystemRoutingConfig,
  retrieveMcpToolsForIntent,
} from "./lib/mcp-routing-core.mjs";
import {
  ROUTINE_TEMPLATES,
  getPackRoutineTemplates,
  normalizeRoutineRecord,
  normalizeAllowedConnectors,
  validateEditedToolArgs,
  buildEditableToolFields,
  summarizeTaskCounts,
  normalizeOutboxItem,
  normalizeFollowupItem,
  bytesToBase64Url,
  base64UrlToBytes,
} from "./lib/duet-core.mjs";
import {
  DEFAULT_PROACTIVITY_CALIBRATION,
  DEFAULT_PROSPECTIVE_INTENTIONS,
  getPackProspectiveIntentions,
  createDecisionHash,
  evaluateProspectiveIntentions,
  normalizeAuditDecisionEntry,
  normalizeProactivityCalibration,
  normalizeProspectiveIntention,
  recordInterventionFeedback,
  resolveCurrentFocusState,
  runHistoricalReplayCheck,
} from "./lib/proactivity-core.mjs";
import {
  BROWSER_KEYS_STORAGE_KEY,
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
  parseBrowserApiKeys,
  maskApiKey,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
  formatGeminiError,
  isModelUnavailableError,
  isModelWideOverloadError,
  isKeyAuthOrDisabledError,
  shouldRotateGeminiKey,
  buildBrowserAttemptSequence,
  findNextCascadeIndex,
  extractNonThoughtText,
  buildBrowserGeminiUrl,
  buildBrowserLiveWsUrl,
} from "./lib/browser-keys.mjs";
import {
  WORKSPACE_SLOTS,
  isWorkspaceTool,
  isWorkspaceWriteTool,
  getWorkspaceToolDeclarations,
  buildWorkspaceWriteApprovalRequest,
  formatWorkspaceToolResultAsCitation,
  buildScheduleDigest,
  buildMorningBriefPayload,
} from "./lib/workspace-core.mjs";
import {
  isWebRunnerTool,
  isWebInteractiveTool,
  validatePublicWebUrl,
  getWebRunnerToolDeclarations,
  buildWebInteractiveApprovalRequest,
  formatWebCitationSource,
  classifyToolTraceKind,
  appendTraceStep,
} from "./lib/web-runner-core.mjs";
import {
  SANDBOX_STARTER_SNIPPETS,
  getPackSandboxSnippets,
  buildSavedSandboxArtifact,
  buildSandboxClientToolRequest,
  getSandboxLanguageForTool,
  getSandboxToolDeclarations,
  isSandboxTool,
  isVmWorkspaceTool,
  normalizeSandboxLanguage,
} from "./lib/sandbox-core.mjs";
import {
  DEFAULT_SANDBOX_MODE,
  SANDBOX_MODES,
  formatRunStatusBadge,
  normalizeSandboxMode,
} from "./lib/run-state-core.mjs";
import {
  executeSandboxCode,
  executeSandboxToolCall,
  getSandboxClientState,
  listThreadScratchFiles,
  loadSandboxAutoRun,
  removeThreadScratchDirs,
  resetThreadScratch,
  saveSandboxAutoRun,
  stopSandboxExecution,
} from "./lib/sandbox-client.mjs";
import {
  evaluateSafeMcpLookahead,
  inspectOutboundPayloadDlp,
  scanAndSanitizeInboundContent,
  isSafePreviewImageDataUrl,
} from "./lib/security-core.mjs";
import {
  connectWorkspaceSlot,
  disconnectWorkspaceSlot,
  getWorkspaceSlotStatuses,
  buildWorkspaceTokenHeader,
  getActiveWorkspaceTokens,
  getConnectedSlotProfileMap,
  subscribeWorkspaceAuthChanges,
} from "./lib/firebase-workspace-auth.mjs";
import {
  HARD_BLOCK_CATEGORIES,
  STANDING_RULE_TTL_OPTIONS,
  STANDING_RULE_PRESETS,
  getPackStandingRulePresets,
  appendStandingRuleAuditEntry,
  buildRuleDraftFromPendingAction,
  evaluateStandingRules,
  formatStandingRuleScopeSummary,
  normalizeStandingRule,
  normalizeStandingRuleAuditLog,
  summarizeStandingRulesMetrics,
  validateStandingRuleCandidate,
} from "./lib/standing-rules-core.mjs";
import {
  BUILTIN_DOMAIN_PACKS,
  DEFAULT_DOMAIN_PACK_ID,
  MIN_PACK_SLOTS,
  MAX_PACK_SLOTS,
  computeMilestoneDays,
  duplicateDomainPack,
  getBuiltInDomainPack,
  isBuiltInDomainPackId,
  mergeDomainPacksRegistry,
  normalizeDomainPack,
  normalizePackSlot,
  parseDomainPackImport,
  serializeDomainPackToJson,
  serializeDomainPackToMarkdown,
  validateDomainPackCandidate,
} from "./lib/domain-packs-core.mjs";
const DATA = JSON.parse(document.getElementById("kb-data").textContent);
const SITE_ROOT = document.documentElement.dataset.root || "./";
const MAX_URLS = DATA.max_urls || 20;

const DOMAIN_PACKS_STORAGE_KEY = "ai_kb_domain_packs_v1";
const ACTIVE_DOMAIN_PACK_STORAGE_KEY = "ai_kb_active_domain_pack_v1";
let domainPacksList = BUILTIN_DOMAIN_PACKS.slice();
let activeDomainPackId = DEFAULT_DOMAIN_PACK_ID;
let domainPackPopoverOpen = false;
let domainPackModalOpen = false;
let dpSelectedPackId = DEFAULT_DOMAIN_PACK_ID;
let dpDraftPack = null;
let dpImportOpen = false;

function initLocalDomainPacksRegistry() {
  try {
    const savedCustomRaw = localStorage.getItem(DOMAIN_PACKS_STORAGE_KEY);
    const savedActiveRaw = localStorage.getItem(ACTIVE_DOMAIN_PACK_STORAGE_KEY);
    const savedList = savedCustomRaw ? JSON.parse(savedCustomRaw) : [];
    const merged = mergeDomainPacksRegistry(
      Array.isArray(savedList) ? savedList : [],
      savedActiveRaw || DEFAULT_DOMAIN_PACK_ID
    );
    domainPacksList = merged.packs;
    activeDomainPackId = merged.activePackId;
  } catch {
    const merged = mergeDomainPacksRegistry([], DEFAULT_DOMAIN_PACK_ID);
    domainPacksList = merged.packs;
    activeDomainPackId = merged.activePackId;
  }
}

function saveLocalDomainPacksRegistry() {
  try {
    const overridesAndCustom = domainPacksList.filter(p => !p.isBuiltIn || p.hasOverride);
    localStorage.setItem(DOMAIN_PACKS_STORAGE_KEY, JSON.stringify(overridesAndCustom));
    localStorage.setItem(ACTIVE_DOMAIN_PACK_STORAGE_KEY, activeDomainPackId);
  } catch {}
}

function getActiveDomainPack() {
  return (
    domainPacksList.find(p => p.id === activeDomainPackId) ||
    domainPacksList.find(p => p.id === DEFAULT_DOMAIN_PACK_ID) ||
    domainPacksList[0] ||
    getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID)
  );
}

initLocalDomainPacksRegistry();

const PROMPT_LINE = AI_STUDIO_ANSWER_PROMPT;
const RESUME_LINE = "Read every URL above via URL context. They contain my Mentor Profile, cognitive Topic Mastery state (L1), and final solved turns from my previous session. Skip CRUSHED basics, watch for my BOTTLENECK / SPEED_DRILL blind spots, and get ready for my next question + thought process.";
const SMART_BUNDLE_LINE = "Read every URL above via URL context (L1 Topic Mastery + L2 Session Digests + Top L3 Exact Raw Parts). Skip CRUSHED basics, prioritize BOTTLENECK/SPEED_DRILL shifts, and answer with exact FILE & Q-MAP citations for my question:";
const REF_BUNDLE_LINE = "Read every URL above via URL context (Examiner Pattern Analysis + Top Matching Compendium / Study Parts). Answer precisely with exact FILE & Q# citations for my question:";
const TOPIC_INDEX_LINE = "Do NOT browse nested links or answer the main question yet. Read the Topic Index above via URL context (prioritize [BOTTLENECK]/[SPEED_DRILL]/[Trap] parts) and output ONE text code block containing ONLY the 1 to 14 most relevant Part URLs for my question, followed inside that code block by:\n" + PROMPT_LINE + "\nQuestion: ";
const SIDX_LINE = AI_STUDIO_SIDX_PROMPT;

function resolveSiteUrl(relPath) {
  if (!relPath) return "";
  if (/^https?:\/\//i.test(relPath)) return relPath;
  try {
    return new URL(relPath.replace(/^\/+/, ""), new URL(SITE_ROOT, window.location.href)).href;
  } catch {
    return SITE_ROOT + relPath.replace(/^\/+/, "");
  }
}

function extractRepoRelPath(rawUrl, b2BaseUrl = "") {
  const raw = String(rawUrl || "").trim();
  if (!raw) return "";
  const rawMatch = raw.match(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[^/]+\/(.+)$/i);
  if (rawMatch) return rawMatch[1].replace(/^\/+/, "");
  const cleanB2 = String(b2BaseUrl || "").trim().replace(/\/+$/, "");
  if (cleanB2 && raw.startsWith(cleanB2 + "/")) {
    return raw.slice(cleanB2.length + 1).replace(/^\/+/, "");
  }
  if (!/^https?:\/\//i.test(raw)) {
    return raw.replace(/^\/+/, "");
  }
  return "";
}

function buildPackFetchUrls(rawUrl, opts = {}) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return [];
  const b2Base = String(opts.b2BaseUrl || "").trim().replace(/\/+$/, "");
  const proto = String(opts.locationProtocol || "");
  const host = String(opts.hostname || "").toLowerCase();
  const resolver = typeof opts.resolveSiteUrl === "function" ? opts.resolveSiteUrl : resolveSiteUrl;
  const rel = extractRepoRelPath(raw, b2Base);
  const localUrl = rel ? resolver(rel) : "";
  const b2Url = rel && b2Base ? `${b2Base}/${rel}` : "";
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0";
  const isCold = rel.startsWith("_ai_bundles/cold/");

  const candidates = [];
  if (proto === "file:") {
    candidates.push(raw, b2Url, localUrl);
  } else if (isLocal) {
    candidates.push(localUrl, raw, b2Url);
  } else if (isCold && b2Url) {
    candidates.push(b2Url, raw, localUrl);
  } else {
    candidates.push(localUrl, raw, b2Url);
  }
  return Array.from(new Set(candidates.filter(Boolean)));
}

function resolveAudioTrackUrl(tr, opts = {}) {
  if (!tr || typeof tr !== "object") return "";
  const b2Base = String(opts.b2BaseUrl || "").trim().replace(/\/+$/, "");
  const host = String(opts.hostname || "").toLowerCase();
  const resolver = typeof opts.resolveSiteUrl === "function" ? opts.resolveSiteUrl : resolveSiteUrl;
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0";
  const rel = String(tr.rel_path || tr.pages_path || "").replace(/^\/+/, "");
  const b2Url = tr.b2_url || (b2Base && rel ? `${b2Base}/${rel}` : "");
  if (isLocal && rel) {
    return resolver(rel);
  }
  const chosen = b2Url || tr.pages_path || tr.raw_url || rel;
  return chosen ? resolver(chosen) : "";
}

function resolveAudioFallbackUrl(tr, primarySrc, resolver = resolveSiteUrl) {
  if (!tr || typeof tr !== "object") return "";
  const fn = typeof resolver === "function" ? resolver : resolveSiteUrl;
  const rel = String(tr.rel_path || tr.pages_path || "").replace(/^\/+/, "");
  const cands = [
    tr.b2_url || "",
    tr.raw_url || "",
    tr.pages_path ? fn(tr.pages_path) : "",
    rel ? fn(rel) : "",
  ].filter(Boolean);
  return cands.find(u => u !== primarySrc) || "";
}

const memStore = {};
let lsBlocked = false;
function safeGet(k, defVal = "") {
  try {
    const v = localStorage.getItem(k);
    return v !== null ? v : (k in memStore ? memStore[k] : defVal);
  } catch {
    lsBlocked = true;
    return k in memStore ? memStore[k] : defVal;
  }
}
function safeSet(k, v) {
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
function safeDel(k) {
  delete memStore[k];
  try {
    localStorage.removeItem(k);
  } catch {}
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

let activeMode = "packs";
let activeExam = (DATA.exams && DATA.exams[0]) || "sbi-po";
let activeSubject = "all";
let activeQuery = "";
let activeSemQuery = "";
let activeDocQuery = "";
let activeSearchSubj = "all-study";
let activeSearchTopicKey = "";
const selectedPacks = new Set();
const selectedExtraUrls = new Set();

const shardCache = {};
const ACTIVE_CACHE_NAME = "ai-kb-v7-" + (DATA.build_id || DATA.built);
let cacheCleaned = false;
let catalogObj = null;
let fdeRouterObj = null;
let muveraTables = null;
let lastDeepPhotoVecs = null;
let lastTutorRetrievalReuseState = null;
let lastSmartBundlePayload = null;
let lastSearchCandidates = [];
let searchSeq = 0;
let searchDebounce = null;
let aiStudioRouteInFlight = false;

// Storage Keys
const SPEAK_LOGS_KEY = "ai_kb_speaking_logs_v1";
const LIVE_TOGGLE_STORE = "ai_kb_live_coach_enabled";
const INIT_TOGGLE_STORE = "ai_kb_initiation_mode";
const COACH_MODE_STORE = "ai_kb_coach_mode_v2";
const G4_RATE_STORE = "ai_kb_g4_sample_rate";
const PHONIC_TOKEN_STORE = "ai_kb_phonic_session_token";
const PHONIC_MINTER_STORE = "ai_kb_phonic_minter_url";
const SM2_STORE_KEY = "ai_kb_sm2_v1";
const PROJECT_INST_KEY = "ai_kb_project_inst_v1";
const PROJECT_MEMORY_KEY = "ai_kb_project_memory_v1";
const PROJECT_MEMORY_ENTRIES_KEY = "ai_kb_project_memory_entries_v1";
const PROJECT_THREADS_KEY = "ai_kb_project_threads_v1";
const PROJECT_PINS_KEY = "ai_kb_project_pins_v1";
const PROJECT_ARTIFACTS_KEY = "ai_kb_project_artifacts_v1";
const PROJECT_BTW_MODE_KEY = "ai_kb_project_btw_ephemeral_v1";
const PROJECT_ROLE_ROUTING_KEY = "ai_kb_project_role_routing_v1";
const PROJECT_QBAT_CONFIG_KEY = "ai_kb_qbat_config_v1";
const PROJECT_BG_MODE_KEY = "ai_kb_project_bg_mode_v1";
const PROJECT_EDGE_RELAY_KEY = "ai_kb_project_edge_relay_v1";
const PROJECT_CUSTOM_NOTES_KEY = "ai_kb_project_custom_notes_v1";
const PROJECT_PINNED_CACHE_KEY = "ai_kb_project_pinned_cache_v1";
const PROJECT_ARTIFACT_STATES_KEY = "ai_kb_project_artifact_states_v1";
const PROJECT_QUIZ_FLASHCARDS_KEY = "ai_kb_quiz_flashcards_v1";
const SAVED_TRACKS_KEY = "ai_kb_saved_tracks_v1";

let browserPreferredKeyIndex = 0;
const browserUnavailableModels = new Map();
const browserOverloadedFallbacks = new Map();
const browserPairCooldowns = new Map();
const browserDisabledKeyCooldowns = new Map();
let browserDisabledPoolSig = "";
const BROWSER_UNAVAIL_TTL_MS = 10 * 60 * 1000;
const BROWSER_OVERLOAD_TTL_MS = 90 * 1000;
const BROWSER_PAIR_TTL_MS = 2 * 60 * 1000;
const BROWSER_DISABLED_TTL_MS = 60 * 60 * 1000;

function loadBrowserKeyPool() {
  return parseBrowserApiKeys(safeGet(BROWSER_KEYS_STORAGE_KEY, ""));
}

function getOrderedBrowserKeyEntries(keys) {
  const n = keys.length;
  if (!n) return [];
  const start = ((browserPreferredKeyIndex % n) + n) % n;
  const out = [];
  for (let i = 0; i < n; i++) {
    const idx = (start + i) % n;
    out.push({ idx, apiKey: keys[idx] });
  }
  return out;
}

function pruneBrowserTtlMap(map, ttl) {
  const now = Date.now();
  const active = [];
  for (const [k, ts] of map.entries()) {
    if (now - ts < ttl) active.push(k);
    else map.delete(k);
  }
  return active;
}

function getBrowserPoolSig(keys) {
  return keys.join("\n");
}

function getBrowserDisabledKeySet(keys) {
  const sig = getBrowserPoolSig(keys);
  if (sig !== browserDisabledPoolSig) {
    browserDisabledKeyCooldowns.clear();
    browserDisabledPoolSig = sig;
    return new Set();
  }
  const now = Date.now();
  const out = new Set();
  for (const [idx, ts] of browserDisabledKeyCooldowns.entries()) {
    if (now - ts < BROWSER_DISABLED_TTL_MS) out.add(idx);
    else browserDisabledKeyCooldowns.delete(idx);
  }
  return out;
}

function resetBrowserKeyHealthState() {
  browserPreferredKeyIndex = 0;
  browserUnavailableModels.clear();
  browserOverloadedFallbacks.clear();
  browserPairCooldowns.clear();
  browserDisabledKeyCooldowns.clear();
}

function syncKeysNavBadge() {
  const keys = loadBrowserKeyPool();
  const navBtn = document.getElementById("navKeysBtn");
  if (navBtn) {
    navBtn.textContent = keys.length > 0 ? `Keys (${keys.length})` : "Keys";
  }
  const countTag = document.getElementById("keysPoolCountTag");
  if (countTag) {
    countTag.textContent = `${keys.length} saved`;
  }
}

function renderKeysTab() {
  syncKeysNavBadge();
  const keys = loadBrowserKeyPool();
  const inp = document.getElementById("browserKeysInput");
  if (inp && document.activeElement !== inp && inp.dataset.dirty !== "1") {
    inp.value = safeGet(BROWSER_KEYS_STORAGE_KEY, "");
  }

  const nextIdx = keys.length ? ((browserPreferredKeyIndex % keys.length) + keys.length) % keys.length : -1;
  const nextTag = document.getElementById("keysActiveNextTag");
  if (nextTag) {
    nextTag.textContent = nextIdx >= 0 ? `Next key: #${nextIdx + 1} (${maskApiKey(keys[nextIdx])})` : "Next key: —";
  }

  const listEl = document.getElementById("browserKeysList");
  if (!listEl) return;
  if (!keys.length) {
    listEl.innerHTML = `<div class="meta">No browser API keys saved yet. Add 1 or more Gemini keys above to rotate automatically across Project, Search, and Audio${serverProjectHealth.serverAiAvailable ? " (currently falling back to server AI when available)" : ""}.</div>`;
    return;
  }

  const disabledSet = getBrowserDisabledKeySet(keys);
  const coolingPairs = pruneBrowserTtlMap(browserPairCooldowns, BROWSER_PAIR_TTL_MS);
  listEl.innerHTML = "";
  keys.forEach((k, idx) => {
    const row = document.createElement("div");
    row.className = "key-vault-item" + (idx === nextIdx ? " next" : "");
    const isDisabled = disabledSet.has(idx);
    const hasCooling = coolingPairs.some(p => p.endsWith(`:${idx}`));
    const statusTag = isDisabled
      ? `<span class="meta-tag err">Auth Cooldown</span>`
      : hasCooling
      ? `<span class="meta-tag warn">Quota Cooldown</span>`
      : idx === nextIdx
      ? `<span class="meta-tag hit">Active Next</span>`
      : `<span class="meta-tag accent">Standby</span>`;
    row.innerHTML = `
      <div>
        <strong>Key #${idx + 1}</strong>
        <code class="inline-code" style="margin-left:6px;">${escapeHtml(maskApiKey(k))}</code>
        ${isVertexExpressKey(k) ? `<span class="meta-tag" style="margin-left:6px;">Vertex Express</span>` : ""}
      </div>
      <div>${statusTag}</div>`;
    listEl.appendChild(row);
  });
}

let keysUiInited = false;
function initKeysUI() {
  if (!keysUiInited) {
    keysUiInited = true;
    const inp = document.getElementById("browserKeysInput");
    if (inp) {
      inp.addEventListener("input", () => {
        inp.dataset.dirty = "1";
      });
    }

    const maskBtn = document.getElementById("toggleKeysMaskBtn");
    if (maskBtn && inp) {
      maskBtn.onclick = () => {
        const masked = inp.classList.toggle("masked");
        maskBtn.textContent = masked ? "Show Keys" : "Hide Keys";
        maskBtn.setAttribute("aria-pressed", masked ? "true" : "false");
      };
    }

    const saveBtn = document.getElementById("saveBrowserKeysBtn");
    if (saveBtn && inp) {
      saveBtn.onclick = () => {
        const raw = inp.value.trim();
        const parsed = parseBrowserApiKeys(raw);
        if (parsed.length) {
          safeSet(BROWSER_KEYS_STORAGE_KEY, parsed.join("\n"));
          inp.value = parsed.join("\n");
        } else {
          safeDel(BROWSER_KEYS_STORAGE_KEY);
          inp.value = "";
        }
        inp.dataset.dirty = "0";
        resetBrowserKeyHealthState();
        flashBtn(saveBtn, `Saved (${parsed.length}) ✓`);
        const st = document.getElementById("keysStatusMsg");
        if (st) {
          st.className = parsed.length ? "meta ok-txt" : "meta warn-txt";
          st.textContent = parsed.length
            ? `Saved ${parsed.length} key(s) in browser localStorage. All AI functions will rotate Keys 1..${parsed.length}.`
            : "Cleared all browser keys.";
        }
        renderKeysTab();
        refreshTutorStatusSummary();
        refreshLiveCoachVisibility();
      };
    }

    const resetBtn = document.getElementById("resetKeyRotationBtn");
    if (resetBtn) {
      resetBtn.onclick = () => {
        resetBrowserKeyHealthState();
        flashBtn(resetBtn, "Reset ✓");
        renderKeysTab();
      };
    }

    const clearBtn = document.getElementById("clearBrowserKeysBtn");
    if (clearBtn && inp) {
      clearBtn.onclick = () => {
        safeDel(BROWSER_KEYS_STORAGE_KEY);
        inp.value = "";
        inp.dataset.dirty = "0";
        resetBrowserKeyHealthState();
        const st = document.getElementById("keysStatusMsg");
        if (st) {
          st.className = "meta";
          st.textContent = "All browser keys removed from localStorage.";
        }
        renderKeysTab();
        refreshTutorStatusSummary();
        refreshLiveCoachVisibility();
      };
    }

    const keysBackBtn = document.getElementById("keysBackNavBtn");
    if (keysBackBtn) {
      keysBackBtn.onclick = () => {
        const target = backNavState.keysBackTo || "audio";
        backNavState.keysBackTo = "";
        switchMode(target);
      };
    }
  }
  syncContextBackButtons();
  renderKeysTab();
}

function refreshTutorStatusSummary() {
  const st = document.getElementById("tutorStatusSummary");
  if (!st) return;
  const browserKeys = loadBrowserKeyPool();
  const routeSummary = formatRoleRoutingSummary(loadRoleRouting());
  const cloudBadge = edgeWorkspaceUnlocked
    ? (edgeWsStatus === "live" ? " · Edge Cloud Live" : ` · Edge Synced (rev ${edgeRevision})`)
    : "";
  if (browserKeys.length > 0) {
    st.textContent = `Browser Key Pool (${browserKeys.length} key${browserKeys.length === 1 ? "" : "s"}) · ${routeSummary}${cloudBadge}`;
    return;
  }
  if (serverProjectHealth.serverAiAvailable) {
    st.textContent = `Server Gemini active · ${routeSummary}${cloudBadge}`;
    return;
  }
  if (!serverProjectHealth.checked) {
    st.textContent = `Checking AI availability... · ${routeSummary}${cloudBadge}`;
    return;
  }
  st.textContent = `No browser keys saved (Copy Grounded Prompt ready) · ${routeSummary}${cloudBadge}`;
}

let serverProjectHealth = {
  checked: false,
  serverAiAvailable: false,
  backgroundJobsAvailable: false,
  model: "gemini-4-hydrogen",
};
async function checkServerProjectHealth(force = false) {
  if (serverProjectHealth.checked && !force) return serverProjectHealth;
  if (window.location.protocol === "file:") {
    serverProjectHealth = {
      checked: true,
      serverAiAvailable: false,
      backgroundJobsAvailable: false,
      model: "gemini-4-hydrogen",
    };
    return serverProjectHealth;
  }
  try {
    const healthUrl = `${resolveSiteUrl("api/project/health")}?domainPackId=${encodeURIComponent(getActiveDomainPack().id)}`;
    const resp = await fetch(healthUrl, { cache: "no-store" });
    if (resp.ok) {
      const j = await resp.json();
      serverProjectHealth = {
        checked: true,
        serverAiAvailable: Boolean(j.serverAiAvailable),
        backgroundJobsAvailable: Boolean(j.backgroundJobsAvailable ?? j.serverAiAvailable),
        mcpAvailable: Boolean(j.mcpAvailable ?? true),
        browserRunner: j.browserRunner || null,
        workspaceOAuthConfigured: Boolean(j.workspaceOAuthConfigured),
        model: j.model || "gemini-4-hydrogen",
      };
      return serverProjectHealth;
    }
  } catch {}
  serverProjectHealth = {
    checked: true,
    serverAiAvailable: false,
    backgroundJobsAvailable: false,
    mcpAvailable: false,
    browserRunner: null,
    workspaceOAuthConfigured: false,
    model: "gemini-4-hydrogen",
  };
  return serverProjectHealth;
}

function loadSavedQuizFlashcards() {
  try {
    const arr = JSON.parse(safeGet(PROJECT_QUIZ_FLASHCARDS_KEY, "[]"));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

// Studio State
let parsedBrief = DATA.daily_brief_md
  ? parseDailyBriefMarkdown(DATA.daily_brief_md)
  : (DATA.daily_brief || { date: "", items: [] });
const flashcardDeck = buildFlashcardDeck({
  journalRecords: DATA.journal_records || [],
  masteryDocs: DATA.mastery_docs || [],
});
for (const savedCard of loadSavedQuizFlashcards()) {
  if (savedCard && savedCard.id && !flashcardDeck.some(c => c.id === savedCard.id)) {
    flashcardDeck.push(savedCard);
  }
}

function appendQuizFlashcardsToStudio(cards = []) {
  const saved = loadSavedQuizFlashcards();
  let addedCount = 0;
  for (const raw of Array.isArray(cards) ? cards : []) {
    if (!raw || !raw.front || !raw.back) continue;
    const rawSubj = String(raw.subject || "").trim();
    const subjLabel = String(raw.subjectLabel || rawSubj || "SBI PO").trim() || "SBI PO";
    const subjSlug = raw.subjectLabel && rawSubj
      ? rawSubj.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sbi-po"
      : subjLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sbi-po";
    const entry = {
      id: String(raw.id || `quizfc-${Math.random().toString(36).slice(2, 9)}`),
      subject: subjSlug,
      subjectLabel: subjLabel,
      topic: String(raw.topic || "Artifact Quiz").trim() || "Artifact Quiz",
      topicKey: String(raw.topicKey || raw.topic_key || "").trim(),
      type: String(raw.type || "mistake").trim() || "mistake",
      typeLabel: String(raw.typeLabel || "Artifact Quiz").trim() || "Artifact Quiz",
      front: String(raw.front).trim(),
      back: String(raw.back).trim(),
      hint: String(raw.hint || "").trim(),
      trigger: String(raw.trigger || "").trim(),
      provenance: String(raw.provenance || "Artifact Quiz").trim() || "Artifact Quiz",
      url: String(raw.url || "").trim(),
    };
    if (!flashcardDeck.some(c => c.id === entry.id)) {
      flashcardDeck.unshift(entry);
      addedCount += 1;
    }
    if (!saved.some(c => c.id === entry.id)) {
      saved.unshift(entry);
    }
  }
  if (addedCount > 0) {
    safeSet(PROJECT_QUIZ_FLASHCARDS_KEY, JSON.stringify(saved.slice(0, 80)));
    if (typeof syncFcSubjectFilterOptions === "function") syncFcSubjectFilterOptions();
    if (typeof rebuildFlashcardQueue === "function") rebuildFlashcardQueue(true);
    if (typeof renderStudioStats === "function") renderStudioStats();
    if (activeMode === "studio" && studioSubMode === "flashcards" && typeof renderFlashcardsPane === "function") {
      renderFlashcardsPane();
    }
  }
  return addedCount;
}

function syncFcSubjectFilterOptions() {
  const subjSel = document.getElementById("fcSubjectFilter");
  if (!subjSel) return;
  const existingVals = new Set(Array.from(subjSel.options).map(o => o.value));
  const uniqueSubjs = Array.from(new Set(flashcardDeck.map(c => c.subject).filter(Boolean))).sort();
  for (const s of uniqueSubjs) {
    if (existingVals.has(s)) continue;
    existingVals.add(s);
    const cardSample = flashcardDeck.find(c => c.subject === s);
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = cardSample?.subjectLabel || s;
    subjSel.appendChild(opt);
  }
}

function isCustomQuizFlashcard(cardId) {
  if (!cardId) return false;
  return loadSavedQuizFlashcards().some(c => c && c.id === cardId);
}

function removeCustomQuizFlashcardById(cardId) {
  const saved = loadSavedQuizFlashcards();
  const idx = flashcardDeck.findIndex(c => c && c.id === cardId);
  const removedCard = idx >= 0 ? flashcardDeck[idx] : null;
  if (idx >= 0) flashcardDeck.splice(idx, 1);
  const nextSaved = saved.filter(c => c && c.id !== cardId);
  if (nextSaved.length !== saved.length) {
    safeSet(PROJECT_QUIZ_FLASHCARDS_KEY, JSON.stringify(nextSaved.slice(0, 80)));
  }
  return removedCard;
}

let QUIZ_STORE_KEY = `ai_kb_quiz_v1::${parsedBrief.date || "latest"}`;

let studioSubMode = "flashcards"; // "flashcards" | "quiz" | "calc"
const fcKbDrawerState = new Map();
const quizKbDrawerState = new Map();
const calcKbDrawerState = new Map();
const artifactQuizKbDrawerState = new Map();

async function loadStudioKbDrawerEvidence(
  stateMap,
  itemId,
  cfg,
  rerender,
  { autoFallback = true, scrollId = "" } = {}
) {
  if (!itemId || !cfg) return;
  const prev = stateMap.get(itemId) || {
    open: true,
    weakOnly: cfg.outcomeFilter === "WEAK",
    autoBroadened: false,
    loading: false,
    error: "",
    data: null,
  };
  const weakOnly = prev.weakOnly !== undefined ? Boolean(prev.weakOnly) : (cfg.outcomeFilter === "WEAK");
  const nextState = { ...prev, open: true, weakOnly, autoBroadened: false, loading: true, error: "" };
  stateMap.set(itemId, nextState);
  rerender();

  try {
    const baseArgs = {
      query: cfg.query,
      subject: cfg.subject || "all-study",
      intent: cfg.intent || "studio_remediate",
      outcomeFilter: weakOnly ? "WEAK" : "",
      topK: 4,
    };
    let exec = await executeBrowserKbTool("search_kb_hybrid", baseArgs, { citedSources: [], filterEnabled: false });
    let effectiveWeakOnly = weakOnly;
    let autoBroadened = false;

    if (
      autoFallback &&
      weakOnly &&
      !exec?.toolResult?.error &&
      (!Array.isArray(exec?.toolResult?.results) || exec.toolResult.results.length === 0)
    ) {
      const broadenedExec = await executeBrowserKbTool(
        "search_kb_hybrid",
        { ...baseArgs, outcomeFilter: "" },
        { citedSources: [], filterEnabled: false }
      );
      if (!broadenedExec?.toolResult?.error) {
        exec = broadenedExec;
        effectiveWeakOnly = false;
        autoBroadened = Array.isArray(broadenedExec?.toolResult?.results) && broadenedExec.toolResult.results.length > 0;
      }
    }

    const cur = stateMap.get(itemId);
    if (!cur || !cur.open) return;
    stateMap.set(itemId, {
      ...cur,
      weakOnly: effectiveWeakOnly,
      autoBroadened,
      loading: false,
      error: exec?.toolResult?.error || "",
      data: exec?.toolResult || null,
    });
  } catch (err) {
    const cur = stateMap.get(itemId);
    if (!cur || !cur.open) return;
    stateMap.set(itemId, {
      ...cur,
      loading: false,
      error: err?.message || "Unable to search local KB index.",
    });
  }
  rerender();
  if (scrollId && stateMap.get(itemId)?.open) {
    requestAnimationFrame(() => {
      document.getElementById(scrollId)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }
}

function renderStudioKbDrawerHtml({ idPrefix, cfg, state }) {
  if (!state?.open) return "";
  const weakActive = Boolean(state.weakOnly);
  const res = state.data || {};
  const results = Array.isArray(res.results) ? res.results.slice(0, 3) : [];
  const conflicts = Array.isArray(res.conflicts) ? res.conflicts.slice(0, 2) : [];
  const pinSet = loadPinnedSourceIds();
  const catalogItems = results.length ? getFullLibraryCatalog() : [];
  const sectionsMap = state.sections && typeof state.sections === "object" ? state.sections : {};

  let bodyHtml = "";
  if (state.loading) {
    bodyHtml = `<div class="meta">Searching 5-layer KB (${escapeHtml(cfg.intentLabel || "Remediation")})...</div>`;
  } else if (state.error) {
    bodyHtml = `<div class="meta err-txt">${escapeHtml(state.error)}</div>`;
  } else {
    const broadenedHtml = state.autoBroadened && results.length
      ? `<div class="meta" style="margin-bottom:4px;">Broadened to all KB slices (no Weak-outcome tags matched this query).</div>`
      : "";
    const conflictHtml = conflicts.length
      ? `<div class="tutor-conflict-strip" style="margin:6px 0;">
           <div><strong>Divergence Advisory (${conflicts.length})</strong></div>
           ${conflicts.map(cf => `<div class="tutor-conflict-item">${cf.topicLabel ? `[${escapeHtml(cf.topicLabel)}] ` : ""}${escapeHtml(cf.recencyNote || "")}</div>`).join("")}
         </div>`
      : "";
    const listHtml = results.length
      ? `<div class="studio-kb-list">
           ${results.map((r, idx) => {
             const hitKey = String(r.url || r.doc_id || r.relPath || r.topicKey || `hit-${idx}`);
             const secState = sectionsMap[hitKey] || null;
             const secOpen = Boolean(secState?.open);
             const pinTarget = resolveLibraryPinTargetForKbResult(r, catalogItems);
             const isPinned = pinSet.has(pinTarget.id);
             const canReadSection = Boolean(r.url || r.doc_id || r.relPath || r.topicKey || r.topic_key);

             const sigTags = formatProjectSourceSignalTags({
               outcome: r.outcome,
               bestFacet: r.bestFacet,
               vecReason: r.vecReason,
               spikeFlagged: r.spikeFlagged,
               clauseRisk: r.clauseRisk,
               viaGraph: r.viaGraph,
               graphReason: r.graphReason,
               llmVerified: r.llmVerified,
             }).slice(0, 3);
             if (!sigTags.length && Array.isArray(r.hooks) && r.hooks.length) {
               sigTags.push(`${r.hooks.length} Hook${r.hooks.length > 1 ? "s" : ""}`);
             }
             const sigRow = sigTags.length
               ? `<div class="tutor-chip-signals" style="margin-top:4px;">${sigTags.map(t => `<span class="meta-tag ${getSourceSignalBadgeTone(t)}">${escapeHtml(t)}</span>`).join(`<span class="meta-sep">·</span>`)}</div>`
               : "";
             const rawSnippet = stripHtmlComments(r.summary || "") || (r.hooks?.[0] ? `Hook: ${r.hooks[0]}` : (r.matchedQuestions?.[0] ? `Q: ${r.matchedQuestions[0]}` : ""));
             const cleanSnippet = rawSnippet.replace(/\s+/g, " ").trim().slice(0, 200);
             const matchedQ = Array.isArray(r.matchedQuestions) && r.matchedQuestions.length
               ? `<div class="meta" style="margin-top:3px;">Matched Q: ${escapeHtml(r.matchedQuestions[0].slice(0, 110))}</div>`
               : "";

             let expandedHtml = "";
             if (secOpen) {
               if (secState.loading) {
                 expandedHtml = `<div class="studio-kb-expanded"><div class="meta">Reading full anchored section &amp; adjacent parts...</div></div>`;
               } else if (secState.error) {
                 expandedHtml = `<div class="studio-kb-expanded"><div class="meta err-txt">${escapeHtml(secState.error)}</div></div>`;
               } else {
                 const fmt = formatStudioSectionPreview(secState.data, 1500);
                 expandedHtml = fmt.ok
                   ? `<div class="studio-kb-expanded">
                        <div class="studio-kb-expanded-head">
                          <strong>Expanded Section Excerpt</strong>
                          <span>${escapeHtml(fmt.headerMeta || r.category || "Anchored Block")}${fmt.truncated ? " · excerpt" : ""}</span>
                        </div>
                        <div class="studio-kb-expanded-body">${escapeHtml(fmt.bodyText)}</div>
                      </div>`
                   : `<div class="studio-kb-expanded"><div class="meta err-txt">${escapeHtml(fmt.error || "Unable to expand section.")}</div></div>`;
               }
             }

             return `
               <div class="studio-kb-item">
                 <div class="studio-kb-item-head">
                   <strong>${idx + 1}. ${escapeHtml(r.title || "Study Unit")}</strong>
                   <span class="meta-tag">${escapeHtml(r.category || "Pack")}</span>
                 </div>
                 ${sigRow}
                 ${matchedQ}
                 ${cleanSnippet ? `<div class="studio-kb-snippet">${escapeHtml(cleanSnippet)}${rawSnippet.length > 200 ? "…" : ""}</div>` : ""}
                 <div class="studio-kb-actions">
                   <button type="button" class="batch-btn${secOpen ? " pinned" : ""}" data-kb-sec-idx="${idx}" ${canReadSection ? "" : "disabled"} aria-expanded="${secOpen ? "true" : "false"}" style="min-height:26px;padding:2px 8px;font-size:0.72rem;">${secState?.loading ? "Loading..." : (secOpen ? "Collapse Section" : "Read Section")}</button>
                   <button type="button" class="batch-btn${isPinned ? " pinned" : ""}" data-kb-pin-idx="${idx}" aria-pressed="${isPinned ? "true" : "false"}" style="min-height:26px;padding:2px 8px;font-size:0.72rem;">${isPinned ? "Pinned ✓" : "Pin to Project"}</button>
                   <button type="button" class="batch-btn" data-kb-tutor-idx="${idx}" style="min-height:26px;padding:2px 8px;font-size:0.72rem;">Ask Tutor</button>
                   <button type="button" class="batch-btn" data-kb-card-idx="${idx}" style="min-height:26px;padding:2px 8px;font-size:0.72rem;">+ Save Card</button>
                 </div>
                 ${expandedHtml}
               </div>`;
           }).join("")}
         </div>`
      : `<div class="meta">No matching KB slices found for "${escapeHtml(cfg.query)}"${weakActive ? " with Weak Outcomes filter" : ""}. Try broadening in Search KB.</div>`;
    bodyHtml = `${broadenedHtml}${conflictHtml}${listHtml}`;
  }

  return `
    <div class="studio-kb-drawer" id="${escapeHtml(idPrefix)}Drawer">
      <div class="studio-kb-head">
        <div class="studio-kb-head-meta">
          <span class="meta-tag accent">${escapeHtml(cfg.intentLabel || "KB Evidence")}</span>
          <span class="meta">${escapeHtml(subjectLabel(cfg.subject || "all-study"))} · "${escapeHtml(cfg.query)}"</span>
        </div>
        <div class="btns" style="width:auto;gap:6px;">
          <button type="button" class="batch-btn${weakActive ? " pinned" : ""}" id="${escapeHtml(idPrefix)}WeakBtn" aria-pressed="${weakActive ? "true" : "false"}" style="min-height:28px;padding:3px 9px;font-size:0.74rem;">Weak Outcomes${weakActive ? " ✓" : ""}</button>
          <button type="button" class="batch-btn" id="${escapeHtml(idPrefix)}OpenSearchBtn" style="min-height:28px;padding:3px 9px;font-size:0.74rem;">Deep Search</button>
          <button type="button" class="batch-btn" id="${escapeHtml(idPrefix)}CloseBtn" style="min-height:28px;padding:3px 9px;font-size:0.74rem;">Close</button>
        </div>
      </div>
      ${bodyHtml}
    </div>`;
}

function wireStudioKbDrawerEvents({ idPrefix, stateMap, itemId, cfg, rerender }) {
  const weakBtn = document.getElementById(`${idPrefix}WeakBtn`);
  if (weakBtn) {
    weakBtn.onclick = () => {
      const cur = stateMap.get(itemId) || { open: true, weakOnly: false };
      stateMap.set(itemId, { ...cur, open: true, weakOnly: !cur.weakOnly, autoBroadened: false });
      void loadStudioKbDrawerEvidence(stateMap, itemId, cfg, rerender, {
        autoFallback: false,
        scrollId: `${idPrefix}Drawer`,
      });
    };
  }
  const openBtn = document.getElementById(`${idPrefix}OpenSearchBtn`);
  if (openBtn) {
    openBtn.onclick = () => {
      const validSubj = ["maths", "reasoning", "english", "general-awareness"].includes(cfg.subject)
        ? cfg.subject
        : "all-study";
      openKbSearchWithQuery(cfg.query, { subject: validSubj, runDeep: true });
    };
  }
  const closeBtn = document.getElementById(`${idPrefix}CloseBtn`);
  if (closeBtn) {
    closeBtn.onclick = () => {
      const cur = stateMap.get(itemId);
      if (cur) stateMap.set(itemId, { ...cur, open: false });
      rerender();
    };
  }

  const drawerEl = document.getElementById(`${idPrefix}Drawer`);
  const results = Array.isArray(stateMap.get(itemId)?.data?.results)
    ? stateMap.get(itemId).data.results.slice(0, 3)
    : [];
  if (!drawerEl || !results.length) return;

  drawerEl.querySelectorAll("[data-kb-sec-idx]").forEach(btn => {
    btn.onclick = async () => {
      const idx = Number(btn.dataset.kbSecIdx);
      const hit = results[idx];
      if (!hit) return;
      const hitKey = String(hit.url || hit.doc_id || hit.relPath || hit.topicKey || `hit-${idx}`);
      const cur = stateMap.get(itemId) || { open: true };
      const sections = { ...(cur.sections || {}) };
      const existing = sections[hitKey];

      if (existing?.open) {
        sections[hitKey] = { ...existing, open: false };
        stateMap.set(itemId, { ...cur, sections });
        rerender();
        return;
      }
      if (existing?.data && !existing.error) {
        sections[hitKey] = { ...existing, open: true, loading: false };
        stateMap.set(itemId, { ...cur, sections });
        rerender();
        return;
      }

      sections[hitKey] = { open: true, loading: true, error: "", data: null };
      stateMap.set(itemId, { ...cur, sections });
      rerender();

      try {
        const readArgs = buildStudioSectionReadArgs(hit, cfg);
        const exec = await executeBrowserKbTool("read_pack_section", readArgs, { citedSources: [], filterEnabled: false });
        const latest = stateMap.get(itemId) || cur;
        const nextSections = { ...(latest.sections || {}) };
        nextSections[hitKey] = {
          open: true,
          loading: false,
          error: exec?.toolResult?.error || "",
          data: exec?.toolResult || null,
        };
        stateMap.set(itemId, { ...latest, sections: nextSections });
      } catch (err) {
        const latest = stateMap.get(itemId) || cur;
        const nextSections = { ...(latest.sections || {}) };
        nextSections[hitKey] = {
          open: true,
          loading: false,
          error: err?.message || "Unable to load pack section.",
          data: null,
        };
        stateMap.set(itemId, { ...latest, sections: nextSections });
      }
      rerender();
    };
  });

  drawerEl.querySelectorAll("[data-kb-pin-idx]").forEach(btn => {
    btn.onclick = async () => {
      const idx = Number(btn.dataset.kbPinIdx);
      const hit = results[idx];
      if (!hit) return;
      const hitKey = String(hit.url || hit.doc_id || hit.relPath || hit.topicKey || `hit-${idx}`);
      const secObj = stateMap.get(itemId)?.sections?.[hitKey]?.data;
      const preloadedText = secObj?.excerpt || secObj?.text || "";
      await toggleKbResultPinInProject(hit, { btnEl: btn, preloadedText, pinLabel: "Pin to Project" });
      rerender();
    };
  });

  drawerEl.querySelectorAll("[data-kb-tutor-idx]").forEach(btn => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.kbTutorIdx);
      const hit = results[idx];
      if (!hit) return;
      const hitKey = String(hit.url || hit.doc_id || hit.relPath || hit.topicKey || `hit-${idx}`);
      const secObj = stateMap.get(itemId)?.sections?.[hitKey]?.data;
      const secText = secObj?.excerpt || secObj?.text || "";
      const curState = stateMap.get(itemId);
      const prompt = buildSearchTutorSeedPrompt(hit, {
        query: cfg.query,
        matchedQuestions: hit.matchedQuestions || [],
        sectionPreview: secText,
      });
      openProjectTutorWithSeed({
        prompt,
        topicScope: hit.topicKey || hit.topic_key || "",
        searchIntent: cfg.intent || "tutor",
        outcomeFilter: curState?.weakOnly ? "WEAK" : cfg.outcomeFilter || "",
      });
    };
  });

  drawerEl.querySelectorAll("[data-kb-card-idx]").forEach(btn => {
    btn.onclick = async () => {
      const idx = Number(btn.dataset.kbCardIdx);
      const hit = results[idx];
      if (!hit) return;
      const hitKey = String(hit.url || hit.doc_id || hit.relPath || hit.topicKey || `hit-${idx}`);
      const secObj = stateMap.get(itemId)?.sections?.[hitKey]?.data;
      const secExcerpts = secObj ? { [hitKey]: secObj } : {};
      const synthCards = buildKbRemediationFlashcards({
        results: [hit],
        sectionExcerpts: secExcerpts,
        radarTopic: cfg.query || hit.title || "",
        subject: cfg.subject || hit.subject || "all-study",
        maxCards: 2,
      });
      if (!synthCards.length) {
        flashBtn(btn, "No Card Data");
        return;
      }
      const added = appendQuizFlashcardsToStudio(synthCards);
      btn.classList.add("pinned");
      flashBtn(btn, added > 0 ? `+${added} Saved ✓` : "In Deck ✓");
    };
  });
}
let fcSubjectFilter = "all";
let fcTypeFilter = "all";
let fcDueOnly = true;
let fcQueue = [];
let fcCurrentId = "";
let fcFlipped = false;
let fcHintShown = false;
let fcStartMs = 0;
let fcTimerHandle = null;
let fcHistoryStack = [];

function pushFcHistory(entry) {
  if (!entry || !entry.cardId) return;
  fcHistoryStack.push(entry);
  if (fcHistoryStack.length > 30) {
    fcHistoryStack = fcHistoryStack.slice(-30);
  }
}

function undoLastFlashcardStep() {
  const entry = fcHistoryStack.pop();
  if (!entry) return;
  if (entry.type === "rate") {
    const progress = loadSm2Progress();
    if (entry.hadProgressKey && entry.prevProgressEntry) {
      progress[entry.cardId] = entry.prevProgressEntry;
    } else {
      delete progress[entry.cardId];
    }
    saveSm2Progress(progress);
    renderStudioStats();
  }
  fcCurrentId = entry.cardId;
  rebuildFlashcardQueue(true);
  if (!fcQueue.some(c => c.id === entry.cardId) && fcDueOnly) {
    fcDueOnly = false;
    const dueEl = document.getElementById("fcDueOnlyCheck");
    if (dueEl) dueEl.checked = false;
    rebuildFlashcardQueue(true);
  }
  fcCurrentId = fcQueue.some(c => c.id === entry.cardId) ? entry.cardId : (fcQueue[0]?.id || "");
  fcFlipped = false;
  fcHintShown = false;
  fcStartMs = Date.now();
  renderFlashcardsPane();
}

let quizSectionFilter = "all";
let quizCurrentId = "";
let quizShowSummary = false;
let quizTimerHandle = null;
let quizActiveStartMs = 0;
let quizState = loadQuizState();

let calcFlashTimer = null;
let calcTickTimer = null;
let calcAudioCtx = null;
let calcStore = loadCalcStore();
let calcSession = createIdleCalcSession();

function createIdleCalcSession() {
  return {
    phase: "idle", // "idle" | "flashing" | "answering" | "complete"
    qIndex: 0,
    totalQ: calcStore?.settings?.questionsPerSession || 15,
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

function loadCalcStore() {
  try {
    const raw = JSON.parse(safeGet(CALC_STORE_KEY, "{}"));
    return normalizeCalcStore(raw);
  } catch {
    return normalizeCalcStore({});
  }
}

function saveCalcStore() {
  safeSet(CALC_STORE_KEY, JSON.stringify(calcStore));
}

function loadSm2Progress() {
  try {
    const raw = JSON.parse(safeGet(SM2_STORE_KEY, "{}"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveSm2Progress(map) {
  safeSet(SM2_STORE_KEY, JSON.stringify(map));
}

function loadQuizState() {
  try {
    const raw = JSON.parse(safeGet(QUIZ_STORE_KEY, "{}"));
    return {
      answers: raw?.answers || {},
      checked: raw?.checked || {},
      timings: raw?.timings || {},
    };
  } catch {
    return { answers: {}, checked: {}, timings: {} };
  }
}

function saveQuizState() {
  safeSet(QUIZ_STORE_KEY, JSON.stringify(quizState));
}

function renderSubInfo() {
  const el = document.getElementById("subInfo");
  if (!el) return;
  const pack = getActiveDomainPack();
  const ms = Array.isArray(pack.milestones) && pack.milestones.length ? pack.milestones[0] : null;
  const msPart = ms
    ? `${ms.shortLabel || ms.label.replace(/\s*\([^)]*\)/g, "").slice(0, 18)} ${computeMilestoneDays(ms.targetDateIso)}d`
    : `${(pack.workspaceSlots || []).length} workspace slot${(pack.workspaceSlots || []).length === 1 ? "" : "s"}`;
  el.textContent = `${(DATA.topics || []).length} topics · ${DATA.packs.length} packs · ${flashcardDeck.length} recall cards · ${msPart}`;
}
renderSubInfo();

const quickStudioBtn = document.getElementById("quickStudioBtn");
if (quickStudioBtn && parsedBrief.items.length) {
  quickStudioBtn.textContent = `Daily Brief (${parsedBrief.items.length})`;
}
if (!DATA.daily_brief_md && (!parsedBrief.items || !parsedBrief.items.length)) {
  void (async () => {
    try {
      const resp = await fetch(resolveSiteUrl("core/Daily Practice Brief.md"));
      if (!resp.ok) return;
      const md = await resp.text();
      if (!md || !md.trim()) return;
      DATA.daily_brief_md = md;
      const nextParsed = parseDailyBriefMarkdown(md);
      if (nextParsed?.items?.length) {
        parsedBrief = nextParsed;
        QUIZ_STORE_KEY = `ai_kb_quiz_v1::${parsedBrief.date || "latest"}`;
        quizState = loadQuizState();
        if (quickStudioBtn) quickStudioBtn.textContent = `Daily Brief (${parsedBrief.items.length})`;
        if (typeof renderStudioStats === "function") renderStudioStats();
        if (activeMode === "studio" && studioSubMode === "quiz" && typeof renderQuizPane === "function") {
          renderQuizPane();
        }
      }
    } catch {}
  })();
}

if (!DATA.mastery_docs || !DATA.mastery_docs.length) {
  void (async () => {
    try {
      const topic = (DATA.topics || [])[0];
      if (!topic?.l1_rel_path) return;
      const resp = await fetch(resolveSiteUrl(topic.l1_rel_path));
      if (!resp.ok) return;
      const md = await resp.text();
      if (!md || !md.trim()) return;
      DATA.mastery_docs = [
        {
          topic_key: topic.topic_key,
          topic_slug: topic.topic_slug,
          subject: topic.subject,
          title: topic.title,
          topic_label: topic.title || topic.topic_label || topic.topic_key,
          markdown: md,
        },
      ];
      const newDeck = buildFlashcardDeck({
        journalRecords: DATA.journal_records || [],
        masteryDocs: DATA.mastery_docs,
      });
      for (const card of newDeck) {
        if (!flashcardDeck.some(c => c.id === card.id)) {
          flashcardDeck.push(card);
        }
      }
      refreshStudioNavBadge();
      renderStudioStats();
      if (activeMode === "studio" && studioSubMode === "flashcards") {
        rebuildFlashcardQueue(true);
        renderFlashcardsPane();
      }
    } catch {}
  })();
}

function flashBtn(btn, label) {
  if (!btn) return;
  const prev = btn.dataset.origLabel || btn.textContent;
  btn.dataset.origLabel = prev;
  btn.classList.add("copied");
  btn.textContent = label;
  setTimeout(() => {
    btn.classList.remove("copied");
    btn.textContent = btn.dataset.origLabel;
  }, 1500);
}

async function copyText(txt, btn) {
  try {
    await navigator.clipboard.writeText(txt);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  flashBtn(btn, "Copied ✓");
}

async function fetchJsonCached(relPath) {
  if (!relPath) return null;
  if (shardCache[relPath]) return shardCache[relPath];
  const fullUrl = resolveSiteUrl(relPath);
  const verUrl = `${fullUrl}?v=${encodeURIComponent(DATA.build_id || DATA.built)}`;
  try {
    if ("caches" in window) {
      if (!cacheCleaned) {
        cacheCleaned = true;
        caches.keys().then(keys =>
          keys.forEach(k => {
            if (k.startsWith("ai-kb-") && k !== ACTIVE_CACHE_NAME) caches.delete(k).catch(() => {});
          })
        ).catch(() => {});
      }
      const cache = await caches.open(ACTIVE_CACHE_NAME);
      const hit = await cache.match(verUrl);
      if (hit) {
        const j = await hit.json();
        shardCache[relPath] = j;
        return j;
      }
      const resp = await fetch(verUrl);
      if (resp.ok) {
        cache.put(verUrl, resp.clone()).catch(() => {});
        const j = await resp.json();
        shardCache[relPath] = j;
        return j;
      }
    } else {
      const resp = await fetch(verUrl);
      if (resp.ok) {
        const j = await resp.json();
        shardCache[relPath] = j;
        return j;
      }
    }
  } catch {}
  return null;
}

function getGeneralShardList() {
  if (Array.isArray(catalogObj?.general_shards) && catalogObj.general_shards.length) {
    return catalogObj.general_shards;
  }
  if (catalogObj?.general_idx) {
    return [{ idx_path: catalogObj.general_idx, vecs_path: catalogObj.general_vecs || null }];
  }
  return [];
}

async function ensureSearchBootstrap() {
  if (!catalogObj) catalogObj = await fetchJsonCached("_ai_bundles/idx/catalog.json");
  const generalShards = getGeneralShardList();
  await Promise.all(
    generalShards
      .filter(s => s?.idx_path && !shardCache[s.idx_path])
      .map(s => fetchJsonCached(s.idx_path))
  );
  if (!fdeRouterObj && catalogObj?.fde_router) fdeRouterObj = await fetchJsonCached(catalogObj.fde_router);
}

function speakLocal(text, onEnd, cancelPrev = true) {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (onEnd) onEnd();
  };
  const clean = String(text || "").trim();
  if (!clean || !("speechSynthesis" in window)) {
    finish();
    return;
  }
  const guard = setTimeout(finish, Math.min(9000, Math.max(1600, clean.length * 75)));
  try {
    if (cancelPrev) window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    const voices = window.speechSynthesis.getVoices() || [];
    const enIn = voices.find(v => /en[-_]IN/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
    if (enIn) u.voice = enIn;
    u.lang = enIn ? enIn.lang : "en-IN";
    u.rate = 1.06;
    u.onend = () => { clearTimeout(guard); finish(); };
    u.onerror = () => { clearTimeout(guard); finish(); };
    window.speechSynthesis.speak(u);
  } catch {
    clearTimeout(guard);
    finish();
  }
}

function stopStudioTimers() {
  if (fcTimerHandle) {
    clearInterval(fcTimerHandle);
    fcTimerHandle = null;
  }
  if (quizTimerHandle) {
    clearInterval(quizTimerHandle);
    quizTimerHandle = null;
  }
  if (calcFlashTimer) {
    clearTimeout(calcFlashTimer);
    calcFlashTimer = null;
  }
  if (calcTickTimer) {
    clearInterval(calcTickTimer);
    calcTickTimer = null;
  }
}

const backNavState = {
  keysBackTo: "",
  studioBackTo: "",
};

function getModeDisplayName(mode) {
  const names = {
    packs: "Packs",
    tutor: "Project",
    tasks: "Tasks",
    make: "Make",
    studio: "Studio",
    search: "Search",
    semantic: "Clusters",
    journey: "Journey",
    audio: "Audio",
    keys: "Keys",
  };
  return names[mode] || "Workspace";
}

const SECONDARY_NAV_MODES = new Set(["search", "semantic", "journey", "audio", "keys"]);
let navMoreOpen = false;
let deferredPwaPrompt = null;

function renderTopbarMoreMenu() {
  const menu = document.getElementById("navMoreMenu");
  const btn = document.getElementById("navMoreBtn");
  if (!menu || !btn) return;
  menu.classList.toggle("hidden", !navMoreOpen);
  btn.setAttribute("aria-expanded", navMoreOpen ? "true" : "false");
  btn.classList.toggle("active", SECONDARY_NAV_MODES.has(activeMode));
  menu.querySelectorAll(".nav-more-item[data-mode]").forEach(item => {
    item.classList.toggle("active", item.dataset.mode === activeMode);
  });
  if (navMoreOpen) {
    const rect = btn.getBoundingClientRect();
    const menuWidth = Math.max(156, menu.offsetWidth || 168);
    const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8);
    const left = Math.max(8, Math.min(rect.left, maxLeft));
    const top = Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - 240));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }
}

function closeTopbarMoreMenu() {
  if (!navMoreOpen) return;
  navMoreOpen = false;
  renderTopbarMoreMenu();
}

function updatePwaOfflineBanner() {
  const flag = document.getElementById("pwaOfflineFlag");
  if (!flag) return;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  flag.classList.toggle("hidden", !offline);
}

function initPwaLifecycle() {
  updatePwaOfflineBanner();
  window.addEventListener("online", updatePwaOfflineBanner);
  window.addEventListener("offline", updatePwaOfflineBanner);

  const installBtn = document.getElementById("pwaInstallBtn");
  const isStandalone = Boolean(
    window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator?.standalone === true
  );

  window.addEventListener("beforeinstallprompt", ev => {
    ev.preventDefault();
    deferredPwaPrompt = ev;
    if (installBtn && !isStandalone) installBtn.classList.remove("hidden");
  });

  window.addEventListener("appinstalled", () => {
    deferredPwaPrompt = null;
    if (installBtn) installBtn.classList.add("hidden");
  });

  if (installBtn) {
    installBtn.onclick = async () => {
      if (!deferredPwaPrompt) return;
      try {
        await deferredPwaPrompt.prompt();
        await deferredPwaPrompt.userChoice;
      } catch {}
      deferredPwaPrompt = null;
      installBtn.classList.add("hidden");
    };
  }

  if (window.location.protocol !== "file:" && "serviceWorker" in navigator) {
    navigator.serviceWorker.register(resolveSiteUrl("sw.js")).catch(() => {});
    navigator.serviceWorker.addEventListener("message", ev => {
      const msg = ev.data || {};
      if (msg.type === "duet_navigate") {
        let navSessionId = msg.sessionId || "";
        let navRunId = msg.runId || "";
        if (!navSessionId && msg.url) {
          try {
            const parsed = new URL(msg.url, window.location.origin);
            navSessionId = parsed.searchParams.get("takeoverSession") || "";
            navRunId = navRunId || parsed.searchParams.get("runId") || "";
          } catch {}
        }
        if (navSessionId) {
          void openBrowserTakeoverModal(navSessionId, navRunId);
          return;
        }
        if (msg.threadId) {
          const threads = loadProjectThreads();
          if (threads.some(t => t.id === msg.threadId)) {
            saveProjectThreads(threads, msg.threadId);
          }
          switchMode("tutor");
        } else if (msg.mode) {
          switchMode(msg.mode);
        }
      }
    });
  }
}

function syncContextBackButtons() {
  const keysBtn = document.getElementById("keysBackNavBtn");
  if (keysBtn) {
    const hasBack = Boolean(backNavState.keysBackTo && backNavState.keysBackTo !== "keys");
    keysBtn.classList.toggle("hidden", !hasBack);
    keysBtn.textContent = hasBack ? `← Back to ${getModeDisplayName(backNavState.keysBackTo)}` : "← Back";
  }
  const studioBtn = document.getElementById("studioBackNavBtn");
  if (studioBtn) {
    const hasBack = Boolean(backNavState.studioBackTo && backNavState.studioBackTo !== "studio");
    studioBtn.classList.toggle("hidden", !hasBack);
    studioBtn.textContent = hasBack ? `← Back to ${getModeDisplayName(backNavState.studioBackTo)}` : "← Back";
  }
}

function switchMode(mode, opts = {}) {
  const prevMode = activeMode;
  if (opts.backFrom && opts.backFrom !== mode) {
    if (mode === "keys") backNavState.keysBackTo = opts.backFrom;
    if (mode === "studio") backNavState.studioBackTo = opts.backFrom;
  } else if (!opts.preserveBackNav) {
    if (mode === "keys") backNavState.keysBackTo = prevMode && prevMode !== "keys" ? prevMode : "";
    if (mode === "studio") backNavState.studioBackTo = prevMode && prevMode !== "studio" ? prevMode : "";
  }
  activeMode = mode;
  closeTopbarMoreMenu();
  document.querySelectorAll(".mode-btn[data-mode]").forEach(b => b.classList.toggle("active", b.dataset.mode === mode));
  renderTopbarMoreMenu();
  ["packs", "tutor", "tasks", "make", "studio", "search", "semantic", "journey", "audio", "keys"].forEach(m => {
    const el = document.getElementById("view-" + m);
    if (el) el.classList.toggle("hidden", m !== mode);
  });
  const wrapEl = document.querySelector("main.wrap");
  if (wrapEl) {
    wrapEl.classList.toggle("tutor-wide", mode === "tutor");
  }
  const showQuick = mode === "packs" || mode === "search" || mode === "semantic";
  const wsBar = document.querySelector(".workspace-bar");
  const quickBarEl = document.getElementById("quickBar");
  const examTabsEl = document.getElementById("examTabs");
  if (quickBarEl) quickBarEl.classList.toggle("hidden", !showQuick);
  if (examTabsEl) {
    examTabsEl.classList.toggle("hidden", !showQuick || (DATA.exams || []).length <= 1);
  }
  if (wsBar) {
    wsBar.classList.toggle("ws-bar-compact", !showQuick);
  }
  syncContextBackButtons();
  if (mode !== "studio") stopStudioTimers();
  if (mode !== "tutor" && tutorVoiceActive) void stopTutorVoiceSession({ commitPending: true });
  renderProactiveNudgeBar();
  if (mode === "tutor") initAndRenderTutor();
  if (mode === "tasks") initAndRenderTasks();
  if (mode === "make") initAndRenderMake();
  if (mode === "studio") initAndRenderStudio();
  if (mode === "search") openSearchTab();
  if (mode === "journey") renderJourney();
  if (mode === "audio") initAudioAndSpeakingUI();
  if (mode === "keys") initKeysUI();
}

document.querySelectorAll(".mode-btn[data-mode]").forEach(btn => {
  btn.onclick = () => switchMode(btn.dataset.mode);
});
document.querySelectorAll(".nav-more-item[data-mode]").forEach(btn => {
  btn.onclick = () => switchMode(btn.dataset.mode);
});
const navMoreBtnEl = document.getElementById("navMoreBtn");
if (navMoreBtnEl) {
  navMoreBtnEl.onclick = ev => {
    ev.stopPropagation();
    navMoreOpen = !navMoreOpen;
    renderTopbarMoreMenu();
  };
}
document.addEventListener("click", ev => {
  if (!navMoreOpen) return;
  const wrap = document.getElementById("navMoreWrap");
  if (wrap && !wrap.contains(ev.target)) {
    closeTopbarMoreMenu();
  }
});
document.addEventListener("keydown", ev => {
  if (ev.key === "Escape") {
    closeTopbarMoreMenu();
    closeAuthWorkspaceModal();
  }
});

quickStudioBtn.onclick = () => {
  const originMode = activeMode !== "studio" ? activeMode : "";
  studioSubMode = "quiz";
  switchMode("studio", { backFrom: originMode });
};

// =========================================================================
// Studio: Active Recall Flashcards (SM-2) + Daily Practice Brief Timed Quiz
// =========================================================================
let studioInited = false;

function refreshStudioNavBadge() {
  const stats = computeDeckStats(flashcardDeck, loadSm2Progress(), todayIso());
  const navBtn = document.getElementById("navStudioBtn");
  if (navBtn) {
    navBtn.textContent = stats.due > 0 ? `Studio (${stats.due})` : "Studio";
  }
}

function renderStudioStats() {
  const progress = loadSm2Progress();
  const stats = computeDeckStats(flashcardDeck, progress, todayIso());
  const checkedItems = parsedBrief.items.filter(it => quizState.checked[it.id]);
  const quizEval = evaluateQuizAttempt(checkedItems, quizState.answers, quizState.timings);
  const quizSummaryLabel = checkedItems.length
    ? `${quizEval.correct}/${parsedBrief.items.length} (${quizEval.accuracyPct}%)`
    : `0/${parsedBrief.items.length} done`;

  document.getElementById("studioStats").innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Flashcards Due</div>
      <div class="stat-num">${stats.due} <span class="meta" style="font-size:0.78rem;">/ ${stats.total}</span></div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Mastered (≥6d)</div>
      <div class="stat-num">${stats.mastered}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Daily Brief Score</div>
      <div class="stat-num">${escapeHtml(quizSummaryLabel)}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Reviewed Today</div>
      <div class="stat-num">${stats.reviewedToday}</div>
    </div>`;
  refreshStudioNavBadge();
}

function rebuildFlashcardQueue(preserveCurrent = false) {
  const progress = loadSm2Progress();
  const today = todayIso();
  const filtered = flashcardDeck.filter(c => {
    if (fcSubjectFilter !== "all" && c.subject !== fcSubjectFilter) return false;
    if (fcTypeFilter !== "all" && c.type !== fcTypeFilter) return false;
    if (fcDueOnly && !isCardDue(progress[c.id], today)) return false;
    return true;
  });
  fcQueue = sortStudyQueue(filtered, progress, today);
  if (preserveCurrent && fcCurrentId && fcQueue.some(c => c.id === fcCurrentId)) return;
  fcCurrentId = fcQueue[0]?.id || "";
  fcFlipped = false;
  fcHintShown = false;
  fcStartMs = Date.now();
}

function startFlashcardTimer() {
  if (fcTimerHandle) clearInterval(fcTimerHandle);
  if (activeMode !== "studio" || studioSubMode !== "flashcards" || !fcCurrentId || fcFlipped) return;
  fcTimerHandle = setInterval(() => {
    const el = document.getElementById("fcTimerReadout");
    if (!el || fcFlipped) return;
    const sec = (Date.now() - fcStartMs) / 1000;
    el.textContent = `${sec.toFixed(1)}s / 5s goal`;
    el.className = "timer-readout" + (sec > 5.0 ? " warn" : "");
  }, 100);
}

function renderFlashcardsPane() {
  const stage = document.getElementById("fcStageCard");
  const panel = document.getElementById("fcQueuePanel");
  const progress = loadSm2Progress();
  const today = todayIso();

  if (!fcQueue.length) {
    stopStudioTimers();
    const totalCount = flashcardDeck.length;
    stage.innerHTML = `
      <div class="card-face">
        <div class="title">${totalCount ? "All due flashcards cleared for today" : "No flashcards available yet"}</div>
        <div class="meta">
          ${totalCount
            ? "Every card in this filter is scheduled for a future interval. Uncheck 'Due Only' to review ahead or switch to Daily Brief Timed Quiz."
            : "Add topic-mastery profiles or journal entries to populate active recall cards."}
        </div>
        <div class="btns" style="margin-top:8px;">
          ${fcHistoryStack.length ? `<button type="button" class="batch-btn" id="fcEmptyBackUndoBtn">&larr; Back / Undo</button>` : ""}
          ${totalCount ? `<button type="button" class="primary-btn" id="fcShowAllBtn">Review All (${totalCount})</button>` : ""}
          <button type="button" class="good-btn" id="fcGoQuizBtn">Open Daily Brief Quiz (${parsedBrief.items.length})</button>
        </div>
      </div>`;
    panel.innerHTML = `
      <div class="title">Queue Summary</div>
      <div class="meta">0 cards currently due in this filter.</div>`;
    const emptyUndoBtn = document.getElementById("fcEmptyBackUndoBtn");
    if (emptyUndoBtn) {
      emptyUndoBtn.onclick = () => undoLastFlashcardStep();
    }
    const showAllBtn = document.getElementById("fcShowAllBtn");
    if (showAllBtn) {
      showAllBtn.onclick = () => {
        fcDueOnly = false;
        document.getElementById("fcDueOnlyCheck").checked = false;
        rebuildFlashcardQueue(false);
        renderFlashcardsPane();
      };
    }
    const goQuizBtn = document.getElementById("fcGoQuizBtn");
    if (goQuizBtn) {
      goQuizBtn.onclick = () => switchStudioSubMode("quiz");
    }
    return;
  }

  let cardIdx = fcQueue.findIndex(c => c.id === fcCurrentId);
  if (cardIdx < 0) {
    cardIdx = 0;
    fcCurrentId = fcQueue[0].id;
  }
  const card = fcQueue[cardIdx];
  const cardState = progress[card.id] || null;
  const intervals = previewSM2Intervals(cardState, today);
  const elapsedSec = ((Date.now() - fcStartMs) / 1000).toFixed(1);
  const isCustomCard = isCustomQuizFlashcard(card.id);
  const statusLabel = cardState?.requeue
    ? "RE-QUEUED"
    : isCardDue(cardState, today)
      ? "DUE NOW"
      : `NEXT ${cardState.intervalDays}D`;

  const fcCfg = resolveStudioRetrievalConfig({
    kind: "flashcard",
    title: card.topic,
    topic: card.topic,
    subject: card.subject || card.subjectLabel,
    type: card.type,
    front: card.front,
    hint: card.hint,
    isWeak: Boolean(cardState?.requeue || card.type === "mistake" || card.type === "trap"),
  });
  const fcDrawer = fcKbDrawerState.get(card.id) || null;
  const fcDrawerOpen = Boolean(fcDrawer?.open);
  const fcKbHtml = fcFlipped && fcDrawerOpen
    ? renderStudioKbDrawerHtml({ idPrefix: "fcKb", cfg: fcCfg, state: fcDrawer })
    : "";

  stage.innerHTML = `
    <div class="stage-head">
      <div class="meta" style="margin:0;">
        <span class="meta-tag accent">${escapeHtml(card.subjectLabel)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(card.topic)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(card.typeLabel)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag ${cardState?.requeue ? "err" : "hit"}">${escapeHtml(statusLabel)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(card.provenance || "[S1]")}</span>
      </div>
      <div class="timer-readout ${Number(elapsedSec) > 5 ? "warn" : ""}" id="fcTimerReadout">${elapsedSec}s / 5s goal</div>
    </div>

    <div class="card-face">
      <div class="prompt-lead">${formatStudyRichText(card.front)}</div>

      ${card.hint && !fcFlipped ? `
        <div class="${fcHintShown ? "hint-box" : "hidden"}" id="fcHintBox">
          <strong>Cue:</strong> ${formatStudyRichText(card.hint)}
        </div>` : ""}

      <div class="btns" style="margin-top:6px;">
        ${!fcFlipped
          ? `<button type="button" class="primary-btn" id="fcFlipBtn" style="min-height:44px;padding:10px 20px;">Reveal 5s Trigger &amp; Answer (Space)</button>
             ${card.hint ? `<button type="button" id="fcHintBtn" style="min-height:44px;">${fcHintShown ? "Hide Hint" : "Show Hint (H)"}</button>` : ""}`
          : `<button type="button" class="batch-btn" id="fcUnflipBtn">Hide Answer</button>
             <button type="button" id="fcNextSkipBtn">Skip to Next</button>`}
        ${fcHistoryStack.length ? `<button type="button" class="batch-btn" id="fcBackUndoBtn">&larr; Back / Undo</button>` : ""}
        ${isCustomCard ? `<button type="button" class="batch-btn" id="fcRemoveCustomBtn">Remove Card</button>` : ""}
      </div>

      ${fcFlipped ? `
        <div class="answer-reveal" id="fcBackPanel">
          <div class="meta-tag hit" style="margin-bottom:6px;">Optimal Trigger / Rule</div>
          <div style="font-size:0.96rem;line-height:1.55;">${formatStudyRichText(card.back)}</div>
          <div class="btns" style="margin-top:12px;">
            <button type="button" class="batch-btn${fcDrawerOpen ? " pinned" : ""}" id="fcKbContextBtn" aria-expanded="${fcDrawerOpen ? "true" : "false"}">${fcDrawerOpen ? "Hide KB Context" : (fcCfg.subject === "general-awareness" ? "Verify Facts in KB" : "KB Context")}</button>
            <button type="button" class="batch-btn" id="fcSearchKbBtn">Search KB</button>
            <button type="button" class="idx-btn copy-btn" id="fcAskTutorBtn">Ask Tutor</button>
            <button type="button" class="batch-btn" id="fcCopyTrackOneBtn">Copy [TRACK]</button>
          </div>
          ${fcKbHtml}
          <div class="sm2-grid" role="group" aria-label="Spaced repetition confidence rating">
            <button type="button" class="sm2-btn sm2-again" data-rate="again"><span>1 · Again</span><span class="sm2-sub">${intervals.again}</span></button>
            <button type="button" class="sm2-btn sm2-hard" data-rate="hard"><span>2 · Hard</span><span class="sm2-sub">${intervals.hard}</span></button>
            <button type="button" class="sm2-btn sm2-good" data-rate="good"><span>3 · Good</span><span class="sm2-sub">${intervals.good}</span></button>
            <button type="button" class="sm2-btn sm2-easy" data-rate="easy"><span>4 · Easy</span><span class="sm2-sub">${intervals.easy}</span></button>
          </div>
        </div>` : ""}
    </div>`;

  // Wire card controls
  const flipBtn = document.getElementById("fcFlipBtn");
  if (flipBtn) {
    flipBtn.onclick = () => {
      fcFlipped = true;
      stopStudioTimers();
      renderFlashcardsPane();
    };
  }
  const unflipBtn = document.getElementById("fcUnflipBtn");
  if (unflipBtn) {
    unflipBtn.onclick = () => {
      fcFlipped = false;
      fcStartMs = Date.now();
      renderFlashcardsPane();
    };
  }
  const backUndoBtn = document.getElementById("fcBackUndoBtn");
  if (backUndoBtn) {
    backUndoBtn.onclick = () => undoLastFlashcardStep();
  }
  const removeCustomBtn = document.getElementById("fcRemoveCustomBtn");
  if (removeCustomBtn) {
    removeCustomBtn.onclick = () => {
      removeCustomQuizFlashcardById(card.id);
      fcHistoryStack = fcHistoryStack.filter(h => h.cardId !== card.id);
      rebuildFlashcardQueue(false);
      renderStudioStats();
      renderFlashcardsPane();
    };
  }
  const hintBtn = document.getElementById("fcHintBtn");
  if (hintBtn) {
    hintBtn.onclick = () => {
      fcHintShown = !fcHintShown;
      renderFlashcardsPane();
    };
  }
  const skipBtn = document.getElementById("fcNextSkipBtn");
  if (skipBtn) {
    skipBtn.onclick = () => {
      if (fcQueue.length > 1) {
        pushFcHistory({ type: "skip", cardId: card.id });
      }
      const next = fcQueue[(cardIdx + 1) % fcQueue.length];
      fcCurrentId = next.id;
      fcFlipped = false;
      fcHintShown = false;
      fcStartMs = Date.now();
      renderFlashcardsPane();
    };
  }
  const fcKbContextBtn = document.getElementById("fcKbContextBtn");
  if (fcKbContextBtn) {
    fcKbContextBtn.onclick = () => {
      const cur = fcKbDrawerState.get(card.id);
      if (cur?.open) {
        fcKbDrawerState.set(card.id, { ...cur, open: false });
        renderFlashcardsPane();
        return;
      }
      if (cur?.data) {
        fcKbDrawerState.set(card.id, { ...cur, open: true });
        renderFlashcardsPane();
        return;
      }
      void loadStudioKbDrawerEvidence(fcKbDrawerState, card.id, fcCfg, renderFlashcardsPane, {
        scrollId: "fcKbDrawer",
      });
    };
  }
  if (fcFlipped && fcDrawerOpen) {
    wireStudioKbDrawerEvents({
      idPrefix: "fcKb",
      stateMap: fcKbDrawerState,
      itemId: card.id,
      cfg: fcCfg,
      rerender: renderFlashcardsPane,
    });
  }
  const searchKbBtn = document.getElementById("fcSearchKbBtn");
  if (searchKbBtn) {
    searchKbBtn.onclick = () => {
      const validSubj = ["maths", "reasoning", "english", "general-awareness"].includes(fcCfg.subject)
        ? fcCfg.subject
        : "all-study";
      openKbSearchWithQuery(fcCfg.query, { subject: validSubj });
    };
  }
  const askTutorBtn = document.getElementById("fcAskTutorBtn");
  if (askTutorBtn) {
    askTutorBtn.onclick = () => {
      const prompt = buildStudyRemediationPrompt({
        kind: "flashcard",
        title: card.topic,
        subject: card.subjectLabel,
        front: card.front,
        back: card.back,
        hint: card.hint,
        typeLabel: card.typeLabel,
        provenance: card.provenance,
      });
      const hay = `${card.topic} ${card.subjectLabel}`.toLowerCase();
      const matchedTopic = (DATA.topics || []).find(t => hay.includes(String(t.title || "").toLowerCase()));
      openProjectTutorWithSeed({
        prompt,
        topicScope: matchedTopic?.topic_key || "",
        searchIntent: fcCfg.intent,
        outcomeFilter: fcDrawer ? (fcDrawer.weakOnly ? "WEAK" : "") : fcCfg.outcomeFilter,
      });
    };
  }
  const trackOneBtn = document.getElementById("fcCopyTrackOneBtn");
  if (trackOneBtn) {
    trackOneBtn.onclick = () => {
      const line = formatTrackLog({
        subject: card.subjectLabel,
        topic: card.topic,
        platform: "Studio Recall",
        error: card.front.slice(0, 90),
        action: card.trigger || card.back.slice(0, 110),
      });
      copyText(line, trackOneBtn);
    };
  }
  stage.querySelectorAll(".sm2-btn").forEach(btn => {
    btn.onclick = () => rateCurrentFlashcard(btn.dataset.rate);
  });

  // Render Right-hand Queue Panel
  panel.innerHTML = `
    <div class="row" style="align-items:center;">
      <div class="title">Deck Queue</div>
      <span class="meta-tag tabular">${cardIdx + 1} / ${fcQueue.length}</span>
    </div>
    <div class="meta">Shortcuts: Space = Flip · 1–4 = Rate</div>
    <div class="queue-list" id="fcQueueList"></div>`;
  const qList = document.getElementById("fcQueueList");
  fcQueue.slice(0, 40).forEach((qCard, i) => {
    const qSt = progress[qCard.id];
    const tag = qSt?.requeue ? "Re-queue" : isCardDue(qSt, today) ? "Due" : `${qSt.intervalDays}d`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "queue-item" + (qCard.id === card.id ? " active" : "");
    const cleanFront = qCard.front.replace(/`/g, "");
    btn.innerHTML = `
      <span class="queue-item-title">${i + 1}. ${escapeHtml(cleanFront.slice(0, 74))}${cleanFront.length > 74 ? "…" : ""}</span>
      <span class="queue-item-meta">${escapeHtml(qCard.typeLabel)} · ${escapeHtml(tag)}</span>`;
    btn.onclick = () => {
      if (qCard.id !== card.id) {
        pushFcHistory({ type: "jump", cardId: card.id });
      }
      fcCurrentId = qCard.id;
      fcFlipped = false;
      fcHintShown = false;
      fcStartMs = Date.now();
      renderFlashcardsPane();
    };
    qList.appendChild(btn);
  });

  startFlashcardTimer();
}

function rateCurrentFlashcard(rating) {
  if (!fcCurrentId) return;
  const today = todayIso();
  const progress = loadSm2Progress();
  const hadProgressKey = Object.prototype.hasOwnProperty.call(progress, fcCurrentId);
  const prevProgressEntry = hadProgressKey && progress[fcCurrentId] ? { ...progress[fcCurrentId] } : null;
  pushFcHistory({
    type: "rate",
    cardId: fcCurrentId,
    hadProgressKey,
    prevProgressEntry,
  });

  const nextState = scheduleCardSM2(progress[fcCurrentId], rating, today);
  progress[fcCurrentId] = nextState;
  saveSm2Progress(progress);

  const prevIdx = fcQueue.findIndex(c => c.id === fcCurrentId);
  rebuildFlashcardQueue(false);
  if (fcQueue.length && nextState.requeue && fcQueue.length > 1 && fcQueue[0].id === fcCurrentId) {
    // Move re-queued card one slot later when possible so learner sees another card first
    fcCurrentId = fcQueue[Math.min(1, fcQueue.length - 1)].id;
  } else if (fcQueue.length && prevIdx >= 0 && !fcDueOnly) {
    fcCurrentId = fcQueue[(prevIdx + 1) % fcQueue.length].id;
  }
  fcFlipped = false;
  fcHintShown = false;
  fcStartMs = Date.now();
  renderStudioStats();
  renderFlashcardsPane();
}

// =========================================================================
// Studio: Daily Practice Brief Timed Quiz Runner
// =========================================================================
function getFilteredQuizItems() {
  return (parsedBrief.items || []).filter(it => {
    if (quizSectionFilter === "all") return true;
    return it.kind === quizSectionFilter;
  });
}

function currentElapsedForQuizItem(itemId) {
  const saved = Number(quizState.timings[itemId] || 0);
  if (itemId === quizCurrentId && !quizState.checked[itemId] && quizActiveStartMs > 0) {
    return saved + (Date.now() - quizActiveStartMs) / 1000;
  }
  return saved;
}

function flushActiveQuizTiming() {
  if (quizCurrentId && !quizState.checked[quizCurrentId] && quizActiveStartMs > 0) {
    const delta = (Date.now() - quizActiveStartMs) / 1000;
    quizState.timings[quizCurrentId] = Number((Number(quizState.timings[quizCurrentId] || 0) + delta).toFixed(2));
    quizActiveStartMs = Date.now();
    saveQuizState();
  }
}

function startQuizTimer() {
  if (quizTimerHandle) clearInterval(quizTimerHandle);
  if (activeMode !== "studio" || studioSubMode !== "quiz" || !quizCurrentId || quizState.checked[quizCurrentId]) {
    return;
  }
  quizActiveStartMs = Date.now();
  quizTimerHandle = setInterval(() => {
    const el = document.getElementById("quizTimerReadout");
    if (!el || quizState.checked[quizCurrentId]) return;
    const sec = currentElapsedForQuizItem(quizCurrentId);
    el.textContent = `${sec.toFixed(1)}s elapsed`;
    el.className = "timer-readout" + (sec > 45.0 ? " warn" : "");
  }, 150);
}

function renderQuizPane() {
  const stage = document.getElementById("quizStageCard");
  const sidebar = document.getElementById("quizSidebarPanel");
  const summaryEl = document.getElementById("quizSummaryContainer");
  const items = getFilteredQuizItems();

  if (!items.length) {
    stopStudioTimers();
    stage.innerHTML = `<div class="title">No Daily Practice Brief drills found</div><div class="meta">Check <code>core/Daily Practice Brief.md</code> and rebuild.</div>`;
    sidebar.innerHTML = "";
    summaryEl.classList.add("hidden");
    return;
  }

  let curIdx = items.findIndex(it => it.id === quizCurrentId);
  if (curIdx < 0) {
    curIdx = 0;
    quizCurrentId = items[0].id;
  }
  const item = items[curIdx];
  const picked = quizState.answers[item.id] || "";
  const isChecked = Boolean(quizState.checked[item.id]);
  const isCorrect = isChecked && picked === item.correctKey;
  const elapsedSec = currentElapsedForQuizItem(item.id);
  const quizCfg = resolveStudioRetrievalConfig({
    kind: item.kind === "ga" ? "quiz_ga" : "quiz_item",
    title: item.title,
    subject: item.subject || item.subjectLabel,
    trigger: item.trigger,
    promptMarkdown: item.promptMarkdown,
    missed: isChecked && !isCorrect,
  });
  const quizDrawer = quizKbDrawerState.get(item.id) || null;
  const quizDrawerOpen = Boolean(quizDrawer?.open);
  const quizKbHtml = isChecked && quizDrawerOpen
    ? renderStudioKbDrawerHtml({ idPrefix: "quizKb", cfg: quizCfg, state: quizDrawer })
    : "";

  stage.innerHTML = `
    <div class="stage-head">
      <div class="meta" style="margin:0;">
        <span class="meta-tag accent">${escapeHtml(item.label)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(item.subjectLabel)}</span>
        <span class="meta-sep">·</span>
        <span class="meta-tag">${escapeHtml(parsedBrief.date || "Daily Brief")}</span>
      </div>
      <div class="timer-readout ${elapsedSec > 45 ? "warn" : ""}" id="quizTimerReadout">${elapsedSec.toFixed(1)}s elapsed</div>
    </div>

    <div class="title" style="margin-bottom:10px;">${escapeHtml(item.title)}</div>
    <div class="prompt-lead" style="font-size:0.96rem;">${formatStudyRichText(item.promptMarkdown).replace(/\n/g, "<br>")}</div>

    <div class="options-stack" id="quizOptionsStack">
      ${item.options.map(opt => {
        let cls = "opt-btn";
        let stateGlyph = "";
        if (isChecked) {
          if (opt.key === item.correctKey) {
            cls += " correct";
            stateGlyph = "✓ ";
          } else if (opt.key === picked) {
            cls += " wrong";
            stateGlyph = "✕ ";
          }
        } else if (opt.key === picked) {
          cls += " selected";
        }
        return `
          <button type="button" class="${cls}" data-opt="${opt.key}" ${isChecked ? "disabled" : ""}>
            <span class="opt-key">${stateGlyph}(${opt.key})</span>
            <span>${formatStudyRichText(opt.text)}</span>
          </button>`;
      }).join("")}
    </div>

    <div class="btns" style="margin-top:14px;">
      <button type="button" class="batch-btn" id="quizPrevBtn" ${curIdx === 0 ? "disabled" : ""}>&larr; Previous</button>
      ${!isChecked
        ? `<button type="button" class="primary-btn" id="quizCheckBtn" ${picked ? "" : "disabled"} style="min-height:44px;padding:10px 20px;">Check Answer (Enter)</button>
           ${picked ? `<button type="button" class="batch-btn" id="quizClearChoiceBtn">Clear Choice</button>` : ""}`
        : `<button type="button" class="primary-btn" id="quizNextBtn" style="min-height:44px;">${curIdx + 1 < items.length ? "Next Question →" : "Finish & Open Summary"}</button>
           <button type="button" class="batch-btn" id="quizRedoItemBtn">Redo Question</button>
           <button type="button" class="batch-btn" id="quizTrackItemBtn">Copy [TRACK]</button>
           <button type="button" class="batch-btn${quizDrawerOpen ? " pinned" : ""}" id="quizKbContextBtn" aria-expanded="${quizDrawerOpen ? "true" : "false"}">${quizDrawerOpen ? "Hide KB Context" : (quizCfg.subject === "general-awareness" ? "Verify Facts in KB" : "KB Context")}</button>
           <button type="button" class="batch-btn" id="quizSearchKbBtn">Search KB</button>
           <button type="button" class="idx-btn copy-btn" id="quizAskTutorBtn">Ask Tutor</button>`}
    </div>

    ${isChecked ? `
      <div class="answer-reveal" id="quizSolutionBox">
        <div class="meta-tag ${isCorrect ? "hit" : "err"}" style="margin-bottom:6px;">
          ${isCorrect ? `✓ CORRECT · ${elapsedSec.toFixed(1)}s` : `✕ MISSED — EXPECTED (${escapeHtml(item.correctKey)}) · ${elapsedSec.toFixed(1)}s`}
        </div>
        ${item.thoughtProcess ? `<div style="font-size:0.88rem;line-height:1.55;white-space:pre-wrap;">${formatStudyRichText(item.thoughtProcess)}</div>` : ""}
        ${item.trigger ? `
          <div class="trigger-box ${isCorrect ? "" : "missed"}">
            <strong>5-Second Trigger:</strong> ${formatStudyRichText(item.trigger)}
          </div>` : ""}
        ${quizKbHtml}
      </div>` : ""}`;

  // Option selection (re-clicking selected option deselects)
  stage.querySelectorAll(".opt-btn").forEach(btn => {
    btn.onclick = () => {
      if (quizState.checked[item.id]) return;
      if (quizState.answers[item.id] === btn.dataset.opt) {
        delete quizState.answers[item.id];
      } else {
        quizState.answers[item.id] = btn.dataset.opt;
      }
      saveQuizState();
      flushActiveQuizTiming();
      renderQuizPane();
    };
  });

  const prevBtn = document.getElementById("quizPrevBtn");
  if (prevBtn) {
    prevBtn.onclick = () => {
      if (curIdx <= 0) return;
      flushActiveQuizTiming();
      quizCurrentId = items[curIdx - 1].id;
      renderQuizPane();
    };
  }

  const clearChoiceBtn = document.getElementById("quizClearChoiceBtn");
  if (clearChoiceBtn) {
    clearChoiceBtn.onclick = () => {
      if (quizState.checked[item.id]) return;
      delete quizState.answers[item.id];
      saveQuizState();
      renderQuizPane();
    };
  }

  const checkBtn = document.getElementById("quizCheckBtn");
  if (checkBtn) {
    checkBtn.onclick = () => submitCurrentQuizQuestion(item.id);
  }

  const nextBtn = document.getElementById("quizNextBtn");
  if (nextBtn) {
    nextBtn.onclick = () => {
      if (curIdx + 1 < items.length) {
        quizCurrentId = items[curIdx + 1].id;
        renderQuizPane();
      } else {
        quizShowSummary = true;
        renderQuizPane();
        summaryEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    };
  }

  const redoItemBtn = document.getElementById("quizRedoItemBtn");
  if (redoItemBtn) {
    redoItemBtn.onclick = () => {
      delete quizState.checked[item.id];
      delete quizState.answers[item.id];
      delete quizState.timings[item.id];
      quizActiveStartMs = Date.now();
      saveQuizState();
      renderStudioStats();
      renderQuizPane();
    };
  }

  const trackItemBtn = document.getElementById("quizTrackItemBtn");
  if (trackItemBtn) {
    trackItemBtn.onclick = () => {
      const log = formatTrackLog({
        subject: item.subjectLabel,
        topic: item.title,
        platform: "Daily Practice Brief",
        error: isCorrect ? `Solved in ${elapsedSec.toFixed(1)}s` : `Picked (${picked}), expected (${item.correctKey}) in ${elapsedSec.toFixed(1)}s`,
        action: item.trigger || `Review ${item.label}`,
      });
      copyText(log, trackItemBtn);
    };
  }

  const quizKbContextBtn = document.getElementById("quizKbContextBtn");
  if (quizKbContextBtn) {
    quizKbContextBtn.onclick = () => {
      const cur = quizKbDrawerState.get(item.id);
      if (cur?.open) {
        quizKbDrawerState.set(item.id, { ...cur, open: false });
        renderQuizPane();
        return;
      }
      if (cur?.data) {
        quizKbDrawerState.set(item.id, { ...cur, open: true });
        renderQuizPane();
        return;
      }
      void loadStudioKbDrawerEvidence(quizKbDrawerState, item.id, quizCfg, renderQuizPane, {
        scrollId: "quizKbDrawer",
      });
    };
  }
  if (isChecked && quizDrawerOpen) {
    wireStudioKbDrawerEvents({
      idPrefix: "quizKb",
      stateMap: quizKbDrawerState,
      itemId: item.id,
      cfg: quizCfg,
      rerender: renderQuizPane,
    });
  }

  const quizSearchKbBtn = document.getElementById("quizSearchKbBtn");
  if (quizSearchKbBtn) {
    quizSearchKbBtn.onclick = () => {
      const validSubj = ["maths", "reasoning", "english", "general-awareness"].includes(quizCfg.subject) ? quizCfg.subject : "all-study";
      openKbSearchWithQuery(quizCfg.query, { subject: validSubj });
    };
  }

  const quizAskTutorBtn = document.getElementById("quizAskTutorBtn");
  if (quizAskTutorBtn) {
    quizAskTutorBtn.onclick = () => {
      const prompt = buildStudyRemediationPrompt({
        kind: "quiz_item",
        title: item.title,
        subject: item.subjectLabel,
        promptMarkdown: item.promptMarkdown,
        picked,
        expected: item.correctKey,
        thoughtProcess: item.thoughtProcess,
        trigger: item.trigger,
      });
      const hay = `${item.title} ${item.subjectLabel}`.toLowerCase();
      const matchedTopic = (DATA.topics || []).find(t => hay.includes(String(t.title || "").toLowerCase()));
      openProjectTutorWithSeed({
        prompt,
        topicScope: matchedTopic?.topic_key || "",
        searchIntent: quizCfg.intent,
        outcomeFilter: quizDrawer ? (quizDrawer.weakOnly ? "WEAK" : "") : quizCfg.outcomeFilter,
      });
    };
  }

  // Right-hand navigator sidebar
  const checkedCount = items.filter(it => quizState.checked[it.id]).length;
  sidebar.innerHTML = `
    <div class="row" style="align-items:center;">
      <div class="title">Drill Navigator</div>
      <span class="meta-tag tabular">${checkedCount} / ${items.length} done</span>
    </div>
    <div class="meta">Unspoiled until you click Check Answer.</div>
    <div class="quiz-nav-grid" id="quizNavGrid"></div>`;
  const navGrid = document.getElementById("quizNavGrid");
  items.forEach((it, idx) => {
    const ch = Boolean(quizState.checked[it.id]);
    const ok = ch && quizState.answers[it.id] === it.correctKey;
    const cls = "quiz-dot" + (it.id === item.id ? " current" : "") + (ch ? (ok ? " right" : " wrong") : "");
    const glyph = ch ? (ok ? "✓" : "✕") : "•";
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = `${glyph} ${idx + 1}`;
    b.title = `${it.label}: ${it.title}`;
    b.onclick = () => {
      flushActiveQuizTiming();
      quizCurrentId = it.id;
      renderQuizPane();
    };
    navGrid.appendChild(b);
  });

  // Render summary panel when toggled or all checked
  const checkedItems = items.filter(it => quizState.checked[it.id]);
  if (quizShowSummary || (checkedItems.length === items.length && items.length > 0)) {
    const evalRes = evaluateQuizAttempt(checkedItems, quizState.answers, quizState.timings);
    summaryEl.classList.remove("hidden");
    summaryEl.innerHTML = `
      <div class="card">
        <div class="row" style="align-items:center;">
          <div>
            <div class="title">Daily Brief Performance Summary</div>
            <div class="meta tabular">
              Score: <strong>${evalRes.correct}/${items.length}</strong> (${evalRes.accuracyPct}%) · Total Time: <strong>${evalRes.totalSec}s</strong> · Avg/Q: <strong>${evalRes.avgSec}s</strong>
            </div>
          </div>
          <div class="btns">
            <button type="button" class="idx-btn copy-btn" id="quizSummaryTutorBtn" ${evalRes.trackLogs.length ? "" : "disabled"}>
              Drill Weak in Tutor
            </button>
            <button type="button" class="idx-btn copy-btn" id="quizSummaryAddCardsBtn" ${evalRes.flashcards?.length ? "" : "disabled"}>
              Add Missed to Flashcards (${evalRes.flashcards?.length || 0})
            </button>
            <button type="button" class="good-btn" id="copyQuizTrackAllBtn" ${evalRes.trackLogs.length ? "" : "disabled"}>
              Copy Weak/Slow [TRACK] (${evalRes.trackLogs.length})
            </button>
          </div>
        </div>
        <div style="overflow-x:auto;margin-top:10px;">
          <table>
            <thead><tr><th>Item</th><th>Picked</th><th>Expected</th><th>Time</th><th>Verdict</th></tr></thead>
            <tbody>
              ${items.map(it => {
                const det = evalRes.details.find(d => d.id === it.id);
                if (!det) {
                  return `<tr><td>${escapeHtml(it.label)} · ${escapeHtml(it.title)}</td><td>—</td><td>—</td><td>—</td><td class="meta">Unattempted</td></tr>`;
                }
                const verdict = det.isCorrect
                  ? (det.isSlow ? `<span class="meta-tag warn">✓ Slow (&gt;45s)</span>` : `<span class="meta-tag hit">✓ Clean</span>`)
                  : `<span class="meta-tag err">✕ Missed</span>`;
                return `<tr>
                  <td><strong>${escapeHtml(it.label)}</strong> · ${escapeHtml(it.title)}</td>
                  <td class="tabular">(${escapeHtml(det.picked)})</td>
                  <td class="tabular">(${escapeHtml(det.expected)})</td>
                  <td class="tabular">${det.elapsedSec.toFixed(1)}s</td>
                  <td>${verdict}</td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>`;
    const copyAllBtn = document.getElementById("copyQuizTrackAllBtn");
    if (copyAllBtn && evalRes.trackLogs.length) {
      copyAllBtn.onclick = () => copyText(evalRes.trackLogs.join("\n"), copyAllBtn);
    }
    const quizSummaryAddCardsBtn = document.getElementById("quizSummaryAddCardsBtn");
    if (quizSummaryAddCardsBtn && evalRes.flashcards?.length) {
      quizSummaryAddCardsBtn.onclick = () => {
        const added = appendQuizFlashcardsToStudio(evalRes.flashcards);
        flashBtn(quizSummaryAddCardsBtn, added > 0 ? `Added ${added} Cards ✓` : "Already in Studio ✓");
      };
    }
    const quizSummaryTutorBtn = document.getElementById("quizSummaryTutorBtn");
    if (quizSummaryTutorBtn && evalRes.trackLogs.length) {
      quizSummaryTutorBtn.onclick = () => {
        const weakDetails = evalRes.details.filter(d => !d.isCorrect || d.isSlow).map(d => {
          const srcItem = items.find(it => it.id === d.id) || {};
          return {
            ...d,
            label: srcItem.label || d.id,
            title: srcItem.title || d.id,
            subjectLabel: srcItem.subjectLabel || "",
          };
        });
        const batchCfg = resolveStudioRetrievalConfig({
          kind: "quiz_batch_summary",
          items: weakDetails,
        });
        openProjectTutorWithSeed({
          prompt: buildStudyRemediationPrompt({ kind: "quiz_batch_summary", items: weakDetails }),
          searchIntent: batchCfg.intent,
          outcomeFilter: "WEAK",
        });
      };
    }
  } else {
    summaryEl.classList.add("hidden");
  }

  startQuizTimer();
}

function submitCurrentQuizQuestion(itemId) {
  if (!quizState.answers[itemId]) return;
  flushActiveQuizTiming();
  quizState.checked[itemId] = true;
  saveQuizState();
  const item = parsedBrief.items.find(it => it.id === itemId);
  if (item?.subject || item?.topic) {
    markTopicPracticedNow(item.subject || item.topic);
  }
  stopStudioTimers();
  renderStudioStats();
  renderQuizPane();
}

function switchStudioSubMode(sub) {
  flushActiveQuizTiming();
  stopStudioTimers();
  studioSubMode = sub;
  document.getElementById("studioStats")?.classList.toggle("hidden", sub === "calc");
  document.getElementById("tabFlashcardsBtn").classList.toggle("active", sub === "flashcards");
  document.getElementById("tabFlashcardsBtn").setAttribute("aria-selected", String(sub === "flashcards"));
  document.getElementById("tabQuizBtn").classList.toggle("active", sub === "quiz");
  document.getElementById("tabQuizBtn").setAttribute("aria-selected", String(sub === "quiz"));
  const calcTabBtn = document.getElementById("tabCalcBtn");
  if (calcTabBtn) {
    calcTabBtn.classList.toggle("active", sub === "calc");
    calcTabBtn.setAttribute("aria-selected", String(sub === "calc"));
  }
  document.getElementById("studioFlashcardsPane").classList.toggle("hidden", sub !== "flashcards");
  document.getElementById("studioQuizPane").classList.toggle("hidden", sub !== "quiz");
  const calcPane = document.getElementById("studioCalcPane");
  if (calcPane) calcPane.classList.toggle("hidden", sub !== "calc");

  if (sub === "flashcards") {
    fcStartMs = Date.now();
    renderFlashcardsPane();
  } else if (sub === "quiz") {
    renderQuizPane();
  } else {
    renderCalcPane();
  }
}

// =========================================================================
// Studio: Rapid Calc (SBI PO Mental Arithmetic & Flash Anzan Trainer)
// =========================================================================
function playCalcTone(kind) {
  if (!calcStore.settings.soundEffects) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!calcAudioCtx) calcAudioCtx = new AudioCtx();
    if (calcAudioCtx.state === "suspended") {
      calcAudioCtx.resume().catch(() => {});
    }
    const now = calcAudioCtx.currentTime;
    const playBeep = (freq, startOffset, dur, gainVal = 0.04, type = "sine") => {
      const osc = calcAudioCtx.createOscillator();
      const gain = calcAudioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + startOffset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
      osc.connect(gain);
      gain.connect(calcAudioCtx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.015);
    };
    if (kind === "tick") {
      playBeep(660, 0, 0.05, 0.03, "sine");
    } else if (kind === "correct") {
      playBeep(523.25, 0, 0.07, 0.045, "triangle");
      playBeep(783.99, 0.06, 0.1, 0.05, "triangle");
    } else if (kind === "wrong") {
      playBeep(220, 0, 0.09, 0.045, "sawtooth");
      playBeep(164.81, 0.08, 0.13, 0.04, "sawtooth");
    } else if (kind === "complete") {
      playBeep(523.25, 0, 0.08, 0.045, "triangle");
      playBeep(659.25, 0.07, 0.08, 0.045, "triangle");
      playBeep(783.99, 0.14, 0.15, 0.05, "triangle");
    }
  } catch {}
}

function clearCalcTimers() {
  if (calcFlashTimer) {
    clearTimeout(calcFlashTimer);
    calcFlashTimer = null;
  }
  if (calcTickTimer) {
    clearInterval(calcTickTimer);
    calcTickTimer = null;
  }
}

function renderCalcPresetBar() {
  const bar = document.getElementById("calcPresetBar");
  if (!bar) return;
  const activeId = calcStore.settings.presetId;
  bar.innerHTML = CALC_PRESETS.map(p => `
    <button type="button" class="calc-preset-btn${activeId === p.id ? " active" : ""}" data-calc-preset="${escapeHtml(p.id)}" aria-pressed="${activeId === p.id ? "true" : "false"}">
      <span>${escapeHtml(p.label)}</span>
      <span class="calc-preset-sub">${escapeHtml(p.subtitle)}</span>
    </button>`).join("");
  bar.querySelectorAll("[data-calc-preset]").forEach(btn => {
    btn.onclick = () => {
      clearCalcTimers();
      calcStore.settings = applyCalcPreset(calcStore.settings, btn.dataset.calcPreset);
      saveCalcStore();
      calcSession = createIdleCalcSession();
      renderCalcPane();
    };
  });
}

function renderCalcStatsGrid() {
  const grid = document.getElementById("calcStatsGrid");
  if (!grid) return;
  const st = calcStore.stats;
  const latest = calcStore.recentSessions[0];
  const liveLabel = calcSession.phase === "flashing" || calcSession.phase === "answering"
    ? `Streak ${calcSession.streak}`
    : latest
      ? `${latest.correct}/${latest.total} (${latest.accuracyPct}%)`
      : "Ready";
  grid.innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Sessions</div>
      <div class="stat-num">${st.sessions}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Best Streak</div>
      <div class="stat-num">${st.bestStreak}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Best Accuracy</div>
      <div class="stat-num">${st.bestAccuracy}%</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">${calcSession.phase === "flashing" || calcSession.phase === "answering" ? "Current Streak" : "Latest Run"}</div>
      <div class="stat-num" style="font-size:1.15rem;">${escapeHtml(liveLabel)}</div>
    </div>`;
}

function startCalcQuestion() {
  clearCalcTimers();
  const cfg = calcStore.settings;
  const q = generateCalcQuestion(cfg);
  calcSession.currentQ = q;
  calcSession.flashStepIdx = 0;

  const isSequentialFlash = q.kind === "chain" && cfg.mode === "flash";
  if (isSequentialFlash) {
    calcSession.phase = "flashing";
    renderCalcStatsGrid();
    renderCalcStage();
    playCalcTone("tick");
    scheduleNextCalcFlashStep();
  } else {
    beginCalcAnsweringPhase();
  }
}

function scheduleNextCalcFlashStep() {
  clearCalcTimers();
  const q = calcSession.currentQ;
  if (!q || calcSession.phase !== "flashing") return;
  const speed = calcStore.settings.flashSpeedMs || 1000;
  calcFlashTimer = setTimeout(() => {
    if (activeMode !== "studio" || studioSubMode !== "calc" || calcSession.phase !== "flashing") return;
    if (calcSession.flashStepIdx + 1 < q.steps.length) {
      calcSession.flashStepIdx++;
      playCalcTone("tick");
      renderCalcStage();
      scheduleNextCalcFlashStep();
    } else {
      beginCalcAnsweringPhase();
    }
  }, speed);
}

function beginCalcAnsweringPhase() {
  clearCalcTimers();
  calcSession.phase = "answering";
  calcSession.questionStartMs = Date.now();
  renderCalcStatsGrid();
  renderCalcStage();
  const inp = document.getElementById("calcAnswerInput");
  if (inp) {
    inp.focus({ preventScroll: true });
  }
  startCalcAnswerTimer();
}

function startCalcAnswerTimer() {
  if (calcTickTimer) {
    clearInterval(calcTickTimer);
    calcTickTimer = null;
  }
  if (activeMode !== "studio" || studioSubMode !== "calc" || calcSession.phase !== "answering") return;
  calcTickTimer = setInterval(() => {
    if (activeMode !== "studio" || studioSubMode !== "calc" || calcSession.phase !== "answering") {
      clearCalcTimers();
      return;
    }
    const el = document.getElementById("calcTimerReadout");
    if (!el) return;
    const elapsedSec = (Date.now() - calcSession.questionStartMs) / 1000;
    const limit = calcStore.settings.timeLimitSec || 0;
    if (limit > 0) {
      const rem = Math.max(0, limit - elapsedSec);
      el.textContent = `${rem.toFixed(1)}s left`;
      el.className = "timer-readout" + (rem <= 3.5 ? " warn" : "");
      if (rem <= 0) {
        submitCurrentCalcAnswer(true);
      }
    } else {
      el.textContent = `${elapsedSec.toFixed(1)}s`;
      el.className = "timer-readout" + (elapsedSec > 15 ? " warn" : "");
    }
  }, 100);
}

function startCalcDrillSession() {
  clearCalcTimers();
  const cfg = calcStore.settings;
  calcSession = {
    phase: "idle",
    qIndex: 0,
    totalQ: cfg.questionsPerSession,
    streak: 0,
    bestStreak: 0,
    currentQ: null,
    flashStepIdx: 0,
    questionStartMs: 0,
    results: [],
    lastFeedback: null,
    summary: null,
  };
  startCalcQuestion();
}

function submitCurrentCalcAnswer(timedOut = false) {
  if (calcSession.phase !== "answering" || !calcSession.currentQ) return;
  const inp = document.getElementById("calcAnswerInput");
  const raw = timedOut ? "" : (inp ? inp.value : "");
  const evalRes = evaluateCalcAnswer(raw, calcSession.currentQ.answer);
  if (!timedOut && !evalRes.isValid) {
    if (inp) inp.focus({ preventScroll: true });
    return;
  }

  clearCalcTimers();
  const elapsedSec = Number(Math.max(0.1, (Date.now() - calcSession.questionStartMs) / 1000).toFixed(1));
  const isCorrect = !timedOut && evalRes.isCorrect;

  if (isCorrect) {
    calcSession.streak++;
    if (calcSession.streak > calcSession.bestStreak) calcSession.bestStreak = calcSession.streak;
    playCalcTone("correct");
  } else {
    calcSession.streak = 0;
    playCalcTone("wrong");
  }

  const q = calcSession.currentQ;
  calcSession.results.push({
    index: calcSession.qIndex + 1,
    prompt: q.prompt,
    expected: q.answer,
    userAnswer: timedOut ? "Timeout" : evalRes.parsed,
    isCorrect,
    timedOut,
    elapsedSec,
    opsUsed: q.opsUsed || ["+"],
    steps: q.steps || [],
    shortcutTip: q.shortcutTip || "",
  });

  calcSession.lastFeedback = {
    isCorrect,
    expected: q.answer,
    userAnswer: timedOut ? "Timeout" : evalRes.parsed,
    qNum: calcSession.qIndex + 1,
    elapsedSec,
  };

  if (calcSession.qIndex + 1 < calcSession.totalQ) {
    calcSession.qIndex++;
    startCalcQuestion();
  } else {
    const presetMeta = getPresetMeta(calcStore.settings.presetId);
    const summary = summarizeCalcSession(calcSession.results, {
      presetId: presetMeta.id,
      presetLabel: presetMeta.label,
      mode: calcStore.settings.mode,
      date: todayIso(),
    });
    calcSession.phase = "complete";
    calcSession.summary = summary;
    calcStore = updateCalcStoreAfterSession(calcStore, summary);
    saveCalcStore();
    markTopicPracticedNow("quant");
    playCalcTone("complete");
    renderProactiveNudgeBar();
    renderCalcStatsGrid();
    renderCalcStage();
    renderCalcConfigPanel();
    document.getElementById("calcStageCard")?.scrollIntoView({ behavior: "instant", block: "nearest" });
  }
}

function renderCalcStage() {
  const stage = document.getElementById("calcStageCard");
  if (!stage) return;
  const cfg = calcStore.settings;
  const preset = getPresetMeta(cfg.presetId);
  stage.dataset.calcTheme = cfg.theme;
  stage.dataset.calcAccent = cfg.accent;

  const fontCls = cfg.numberFont === "sans" ? "font-sans" : "font-mono";

  if (calcSession.phase === "idle") {
    const opsText = cfg.operations.map(op => OP_GLYPHS[op] || op).join(" ");
    const setupLine = preset.kind === "chain"
      ? `${cfg.mode === "flash" ? "Flash Anzan" : "Chain Sprint"} · ${cfg.numbersPerQuestion} numbers (${cfg.digitsPerNumber}d) · Ops: ${opsText} · ${cfg.mode === "flash" ? `${cfg.flashSpeedMs} ms` : (cfg.timeLimitSec ? `${cfg.timeLimitSec}s/Q` : "No limit")}`
      : `${preset.label} · ${cfg.questionsPerSession} Qs · ${cfg.timeLimitSec ? `${cfg.timeLimitSec}s/Q` : "Untimed"}`;
    stage.innerHTML = `
      <div class="stage-head">
        <div class="meta" style="margin:0;">
          <span class="meta-tag accent">${escapeHtml(preset.label)}</span>
          <span class="meta-sep">·</span>
          <span class="meta-tag">${cfg.questionsPerSession} Questions</span>
        </div>
        <div class="timer-readout">No BODMAS</div>
      </div>
      <div class="calc-display-box">
        <div class="calc-step-pill">Ready to Drill</div>
        <div class="calc-main-number ${fontCls}" data-size="${Math.min(6, cfg.numberSize)}">${escapeHtml(preset.label)}</div>
        <div class="meta" style="max-width:440px;">${escapeHtml(setupLine)}</div>
        <div class="btns" style="margin-top:8px;justify-content:center;">
          <button type="button" class="calc-primary-cta" id="calcStartBtn">Start Drill (${cfg.questionsPerSession} Qs)</button>
        </div>
      </div>`;
    const startBtn = document.getElementById("calcStartBtn");
    if (startBtn) startBtn.onclick = () => startCalcDrillSession();
    return;
  }

  if (calcSession.phase === "flashing" && calcSession.currentQ) {
    const q = calcSession.currentQ;
    const step = q.steps[calcSession.flashStepIdx] || q.steps[0];
    const pct = Math.round(((calcSession.flashStepIdx + 1) / q.steps.length) * 100);
    stage.innerHTML = `
      <div class="stage-head">
        <div class="meta" style="margin:0;">
          <span class="meta-tag accent">Q ${calcSession.qIndex + 1} / ${calcSession.totalQ}</span>
          <span class="meta-sep">·</span>
          <span class="meta-tag">${escapeHtml(preset.label)}</span>
        </div>
        <div class="timer-readout">${cfg.flashSpeedMs} ms/step</div>
      </div>
      <div class="calc-display-box">
        <div class="calc-step-pill">Number ${calcSession.flashStepIdx + 1} of ${q.steps.length}</div>
        <div class="calc-main-number ${fontCls}" data-size="${cfg.numberSize}">${escapeHtml(step.token)}</div>
        <div class="calc-flash-progress" aria-hidden="true">
          <div class="calc-flash-fill" style="width:${pct}%;"></div>
        </div>
        <div class="btns" style="margin-top:8px;justify-content:center;">
          <button type="button" class="batch-btn" id="calcSkipFlashBtn">Skip Flash → Answer</button>
          <button type="button" id="calcStopBtn">Stop</button>
        </div>
      </div>`;
    document.getElementById("calcSkipFlashBtn").onclick = () => beginCalcAnsweringPhase();
    document.getElementById("calcStopBtn").onclick = () => {
      clearCalcTimers();
      calcSession = createIdleCalcSession();
      renderCalcStatsGrid();
      renderCalcStage();
    };
    return;
  }

  if (calcSession.phase === "answering" && calcSession.currentQ) {
    const q = calcSession.currentQ;
    const isFlashRecall = q.kind === "chain" && cfg.mode === "flash";
    const promptLead = isFlashRecall ? `Final total after ${q.steps.length} numbers?` : q.prompt;
    const fb = calcSession.lastFeedback;
    const limit = cfg.timeLimitSec || 0;
    const timerInit = limit > 0 ? `${limit.toFixed(1)}s left` : "0.0s";

    stage.innerHTML = `
      <div class="stage-head">
        <div class="meta" style="margin:0;">
          <span class="meta-tag accent">Q ${calcSession.qIndex + 1} / ${calcSession.totalQ}</span>
          <span class="meta-sep">·</span>
          <span class="meta-tag">Streak ${calcSession.streak}</span>
        </div>
        <div class="timer-readout" id="calcTimerReadout">${timerInit}</div>
      </div>
      ${fb ? `
        <div class="calc-feedback-pill ${fb.isCorrect ? "ok" : "err"}">
          ${fb.isCorrect
            ? `✓ Q${fb.qNum} Correct (${fb.expected}) in ${fb.elapsedSec}s`
            : `✕ Q${fb.qNum}: Expected ${fb.expected} (you answered ${fb.userAnswer})`}
        </div>` : ""}
      <div class="calc-display-box">
        <div class="calc-step-pill">${isFlashRecall ? "Enter Final Total" : escapeHtml(preset.label)}</div>
        <div class="calc-main-number ${fontCls}${!isFlashRecall && q.kind === "chain" ? " chain-expr" : ""}" data-size="${cfg.numberSize}">
          ${escapeHtml(promptLead)}
        </div>
      </div>
      <form class="calc-answer-form" id="calcAnswerForm">
        <input
          type="text"
          inputmode="numeric"
          autocomplete="off"
          id="calcAnswerInput"
          class="calc-answer-input"
          placeholder="Type answer..."
          aria-label="Calculated answer"
        />
        <button type="submit" class="calc-primary-cta" id="calcSubmitBtn">Submit (Enter)</button>
        <button type="button" id="calcStopBtn">Stop</button>
      </form>
      ${cfg.onScreenKeypad ? `
        <div class="calc-keypad" id="calcKeypad" role="group" aria-label="Numeric keypad">
          <button type="button" class="calc-key" data-key="7">7</button>
          <button type="button" class="calc-key" data-key="8">8</button>
          <button type="button" class="calc-key" data-key="9">9</button>
          <button type="button" class="calc-key" data-key="back" aria-label="Backspace">⌫</button>
          <button type="button" class="calc-key" data-key="4">4</button>
          <button type="button" class="calc-key" data-key="5">5</button>
          <button type="button" class="calc-key" data-key="6">6</button>
          <button type="button" class="calc-key" data-key="neg" aria-label="Toggle minus sign">±</button>
          <button type="button" class="calc-key" data-key="1">1</button>
          <button type="button" class="calc-key" data-key="2">2</button>
          <button type="button" class="calc-key" data-key="3">3</button>
          <button type="button" class="calc-key" data-key="clear" aria-label="Clear input">C</button>
          <button type="button" class="calc-key zero-key" data-key="0">0</button>
          <button type="button" class="calc-key enter-key" data-key="enter">Enter ↵</button>
        </div>` : ""}`;

    const form = document.getElementById("calcAnswerForm");
    const inp = document.getElementById("calcAnswerInput");
    form.onsubmit = e => {
      e.preventDefault();
      submitCurrentCalcAnswer(false);
    };
    document.getElementById("calcStopBtn").onclick = () => {
      clearCalcTimers();
      calcSession = createIdleCalcSession();
      renderCalcStatsGrid();
      renderCalcStage();
    };
    const keypad = document.getElementById("calcKeypad");
    if (keypad && inp) {
      keypad.querySelectorAll("[data-key]").forEach(btn => {
        btn.onclick = () => {
          const k = btn.dataset.key;
          if (k === "enter") {
            submitCurrentCalcAnswer(false);
            return;
          }
          if (k === "back") {
            inp.value = inp.value.slice(0, -1);
          } else if (k === "clear") {
            inp.value = "";
          } else if (k === "neg") {
            inp.value = inp.value.startsWith("-") ? inp.value.slice(1) : "-" + inp.value;
          } else {
            inp.value += k;
          }
          inp.focus({ preventScroll: true });
        };
      });
    }
    return;
  }

  // Session complete
  const sum = calcSession.summary || summarizeCalcSession(calcSession.results, {
    presetId: cfg.presetId,
    presetLabel: preset.label,
    mode: cfg.mode,
    date: todayIso(),
  });
  const weakText = sum.weakestOp
    ? `Bottleneck: ${OP_GLYPHS[sum.weakestOp] || sum.weakestOp} (${sum.opStats[sum.weakestOp]?.pct ?? 0}% acc)`
    : "Clean across all operations";
  const showCalcTutorBtn = Boolean(sum.weakestOp || sum.correct < sum.total);
  const calcCfg = resolveStudioRetrievalConfig({
    kind: "calc_summary",
    presetLabel: sum.presetLabel,
    weakestOp: sum.weakestOp,
  });
  const calcDrawerKey = sum.id || `calc-${sum.presetId || "custom"}`;
  const calcDrawer = calcKbDrawerState.get(calcDrawerKey) || null;
  const calcDrawerOpen = Boolean(calcDrawer?.open);
  const calcKbHtml = calcDrawerOpen
    ? renderStudioKbDrawerHtml({ idPrefix: "calcKb", cfg: calcCfg, state: calcDrawer })
    : "";

  stage.innerHTML = `
    <div class="stage-head">
      <div>
        <div class="title">Session complete · ${escapeHtml(sum.presetLabel)}</div>
        <div class="meta tabular">${sum.correct}/${sum.total} (${sum.accuracyPct}%) · Best Streak ${sum.bestStreak} · Avg ${sum.avgSec}s/Q · ${escapeHtml(weakText)}</div>
      </div>
      <div class="btns">
        <button type="button" class="calc-primary-cta" id="calcRunAgainBtn">Run Again</button>
        <button type="button" class="batch-btn${calcDrawerOpen ? " pinned" : ""}" id="calcKbContextBtn" aria-expanded="${calcDrawerOpen ? "true" : "false"}">${calcDrawerOpen ? "Hide KB Shortcuts" : "KB Shortcuts"}</button>
        ${showCalcTutorBtn ? `<button type="button" class="idx-btn copy-btn" id="calcAskTutorBtn">Drill Shortcuts in Tutor</button>` : ""}
        <button type="button" class="good-btn" id="calcCopyTrackBtn">Copy [TRACK] Log</button>
        <button type="button" id="calcBackIdleBtn">Setup</button>
      </div>
    </div>
    ${calcKbHtml}
    <div class="calc-trace-list" id="calcTraceList">
      ${sum.results.map(r => {
        const stepChain = Array.isArray(r.steps) && r.steps.length
          ? r.steps.map(s => (s.runningTotal !== undefined ? `${s.token} (= ${s.runningTotal})` : s.token)).join(" → ")
          : "";
        return `
          <div class="calc-trace-item${r.isCorrect ? "" : " missed"}">
            <div class="row" style="align-items:center;gap:6px;">
              <div><strong>Q${r.index}:</strong> ${escapeHtml(r.prompt)}</div>
              <span class="meta-tag ${r.isCorrect ? "hit" : "err"} tabular">
                ${r.isCorrect ? `✓ ${r.expected} · ${r.elapsedSec}s` : `✕ You: ${escapeHtml(String(r.userAnswer))} · Ans: ${r.expected}`}
              </span>
            </div>
            ${stepChain ? `<div class="calc-trace-steps">${escapeHtml(stepChain)}</div>` : ""}
            ${r.shortcutTip ? `<div class="meta" style="margin-top:3px;">Tip: ${escapeHtml(r.shortcutTip)}</div>` : ""}
          </div>`;
      }).join("")}
    </div>`;

  document.getElementById("calcRunAgainBtn").onclick = () => startCalcDrillSession();
  const calcKbContextBtn = document.getElementById("calcKbContextBtn");
  if (calcKbContextBtn) {
    calcKbContextBtn.onclick = () => {
      const cur = calcKbDrawerState.get(calcDrawerKey);
      if (cur?.open) {
        calcKbDrawerState.set(calcDrawerKey, { ...cur, open: false });
        renderCalcStage();
        return;
      }
      if (cur?.data) {
        calcKbDrawerState.set(calcDrawerKey, { ...cur, open: true });
        renderCalcStage();
        return;
      }
      void loadStudioKbDrawerEvidence(calcKbDrawerState, calcDrawerKey, calcCfg, renderCalcStage, {
        scrollId: "calcKbDrawer",
      });
    };
  }
  if (calcDrawerOpen) {
    wireStudioKbDrawerEvents({
      idPrefix: "calcKb",
      stateMap: calcKbDrawerState,
      itemId: calcDrawerKey,
      cfg: calcCfg,
      rerender: renderCalcStage,
    });
  }
  const calcTutorBtn = document.getElementById("calcAskTutorBtn");
  if (calcTutorBtn) {
    calcTutorBtn.onclick = () => {
      const missedPrompts = sum.results
        .filter(r => !r.isCorrect)
        .slice(0, 4)
        .map(r => `${r.prompt} (ans ${r.expected})`)
        .join("; ");
      const matchedTopic = (DATA.topics || []).find(t =>
        /calc|simplification|number|percentage|ratio/i.test(`${t.title || ""} ${t.topic_key || ""}`)
      );
      openProjectTutorWithSeed({
        prompt: [
          `Rapid Calc Speed Remediation (${sum.presetLabel}):`,
          `- Accuracy: ${sum.correct}/${sum.total} (${sum.accuracyPct}%) · Avg ${sum.avgSec}s/Q · ${weakText}`,
          missedPrompts ? `- Missed expressions: ${missedPrompts}` : "",
          "Give me 3 mental math shortcuts/approximations targeting my bottleneck and 4 timed rapid-fire drills without answers first.",
        ].filter(Boolean).join("\n"),
        topicScope: matchedTopic?.topic_key || "",
        searchIntent: calcCfg.intent,
        outcomeFilter: calcDrawer ? (calcDrawer.weakOnly ? "WEAK" : "") : calcCfg.outcomeFilter,
      });
    };
  }
  document.getElementById("calcBackIdleBtn").onclick = () => {
    calcSession = createIdleCalcSession();
    renderCalcStatsGrid();
    renderCalcStage();
  };
  document.getElementById("calcCopyTrackBtn").onclick = e => {
    copyText(formatCalcTrackLog(sum), e.currentTarget);
  };
}

function renderCalcConfigPanel() {
  const panel = document.getElementById("calcConfigPanel");
  if (!panel) return;
  const cfg = calcStore.settings;
  const recent = calcStore.recentSessions || [];

  panel.innerHTML = `
    <div class="calc-section-group">
      <div class="row" style="align-items:center;">
        <div class="title">Drill settings</div>
        <span class="meta-tag tabular" id="calcSettingsPresetTag">${escapeHtml(getPresetMeta(cfg.presetId).label)}</span>
      </div>

      <div class="calc-control-row">
        <label for="calcModeSel">Mode</label>
        <select id="calcModeSel">
          <option value="flash" ${cfg.mode === "flash" ? "selected" : ""}>Flash (Sequential)</option>
          <option value="chain" ${cfg.mode === "chain" ? "selected" : ""}>Chain (Visible)</option>
        </select>
      </div>

      <div>
        <div class="meta" style="margin-bottom:5px;">Operations</div>
        <div class="calc-ops-row" id="calcOpsGroup" role="group" aria-label="Operations">
          ${["+", "-", "*", "/"].map(op => {
            const on = cfg.operations.includes(op);
            return `<button type="button" class="calc-op-btn${on ? " active" : ""}" data-calc-op="${op}" aria-pressed="${on ? "true" : "false"}">${OP_GLYPHS[op]}</button>`;
          }).join("")}
        </div>
      </div>

      <div class="calc-range-row">
        <div class="calc-range-head"><label for="calcNumsRange">Numbers per question</label><strong id="calcNumsVal">${cfg.numbersPerQuestion}</strong></div>
        <input type="range" id="calcNumsRange" min="2" max="24" step="1" value="${cfg.numbersPerQuestion}" />
      </div>

      <div class="calc-range-row">
        <div class="calc-range-head"><label for="calcDigitsRange">Digits per number</label><strong id="calcDigitsVal">${cfg.digitsPerNumber}</strong></div>
        <input type="range" id="calcDigitsRange" min="1" max="4" step="1" value="${cfg.digitsPerNumber}" />
      </div>

      <div class="calc-range-row">
        <div class="calc-range-head"><label for="calcMultRange">Largest multiplier</label><strong id="calcMultVal">${cfg.maxMultiplier}</strong></div>
        <input type="range" id="calcMultRange" min="2" max="30" step="1" value="${cfg.maxMultiplier}" />
      </div>

      <div class="calc-control-row">
        <label for="calcNegCheck">Allow negative answers</label>
        <label class="switch">
          <input type="checkbox" id="calcNegCheck" ${cfg.allowNegative ? "checked" : ""} />
          <span class="slider"></span>
        </label>
      </div>

      <div class="calc-range-row">
        <div class="calc-range-head"><label for="calcSpeedRange">Flash speed</label><strong id="calcSpeedVal">${cfg.flashSpeedMs} ms</strong></div>
        <input type="range" id="calcSpeedRange" min="250" max="2500" step="50" value="${cfg.flashSpeedMs}" />
      </div>

      <div class="calc-range-row">
        <div class="calc-range-head"><label for="calcQsRange">Questions per session</label><strong id="calcQsVal">${cfg.questionsPerSession}</strong></div>
        <input type="range" id="calcQsRange" min="1" max="40" step="1" value="${cfg.questionsPerSession}" />
      </div>

      <div class="calc-control-row">
        <label for="calcLimitSel">Time limit per answer</label>
        <select id="calcLimitSel">
          ${[0, 5, 10, 15, 20, 30, 45].map(sec => `
            <option value="${sec}" ${cfg.timeLimitSec === sec ? "selected" : ""}>${sec === 0 ? "Off" : `${sec}s`}</option>`).join("")}
        </select>
      </div>
    </div>

    <div class="calc-section-group">
      <div class="title">Appearance &amp; feel</div>
      <div class="calc-control-row">
        <label for="calcThemeSel">Theme</label>
        <select id="calcThemeSel">
          <option value="slate" ${cfg.theme === "slate" ? "selected" : ""}>App Slate</option>
          <option value="oled" ${cfg.theme === "oled" ? "selected" : ""}>OLED Black Stage</option>
          <option value="paper" ${cfg.theme === "paper" ? "selected" : ""}>Paper Light Stage</option>
        </select>
      </div>
      <div class="calc-control-row">
        <label for="calcAccentSel">Accent colour</label>
        <select id="calcAccentSel">
          <option value="blue" ${cfg.accent === "blue" ? "selected" : ""}>Cobalt Blue</option>
          <option value="emerald" ${cfg.accent === "emerald" ? "selected" : ""}>Emerald</option>
          <option value="amber" ${cfg.accent === "amber" ? "selected" : ""}>Amber</option>
          <option value="violet" ${cfg.accent === "violet" ? "selected" : ""}>Violet</option>
        </select>
      </div>
      <div class="calc-control-row">
        <label for="calcFontSel">Number font</label>
        <select id="calcFontSel">
          <option value="mono" ${cfg.numberFont === "mono" ? "selected" : ""}>Mono (Tabular)</option>
          <option value="sans" ${cfg.numberFont === "sans" ? "selected" : ""}>Sans (Tabular)</option>
        </select>
      </div>
      <div class="calc-range-row">
        <div class="calc-range-head"><label for="calcSizeRange">Number size</label><strong id="calcSizeVal">${cfg.numberSize}</strong></div>
        <input type="range" id="calcSizeRange" min="1" max="8" step="1" value="${cfg.numberSize}" />
      </div>
      <div class="calc-control-row">
        <label for="calcSoundCheck">Sound effects</label>
        <label class="switch">
          <input type="checkbox" id="calcSoundCheck" ${cfg.soundEffects ? "checked" : ""} />
          <span class="slider"></span>
        </label>
      </div>
      <div class="calc-control-row">
        <label for="calcKeypadCheck">On-screen keypad</label>
        <label class="switch">
          <input type="checkbox" id="calcKeypadCheck" ${cfg.onScreenKeypad ? "checked" : ""} />
          <span class="slider"></span>
        </label>
      </div>
    </div>

    <div class="calc-section-group">
      <div class="row" style="align-items:center;">
        <div class="title">Recent sessions</div>
        ${recent.length ? `<button type="button" class="batch-btn" id="calcClearHistoryBtn">Clear</button>` : ""}
      </div>
      ${recent.length ? `
        <div class="calc-recent-list">
          ${recent.map(s => `
            <div class="calc-recent-row">
              <div>
                <strong>${escapeHtml(s.presetLabel)}</strong>
                <div class="meta">${escapeHtml(s.date)} · Avg ${s.avgSec}s/Q · Streak ${s.bestStreak}</div>
              </div>
              <span class="meta-tag ${s.accuracyPct >= 80 ? "hit" : "warn"} tabular">${s.correct}/${s.total} (${s.accuracyPct}%)</span>
            </div>`).join("")}
        </div>` : `<div class="meta">Finish a drill and your scores show up here.</div>`}
    </div>`;

  const updateDrillSetting = (patch, markCustom = true) => {
    const next = { ...calcStore.settings, ...patch };
    if (markCustom) next.presetId = "custom";
    calcStore.settings = clampCalcSettings(next);
    saveCalcStore();
    renderCalcPresetBar();
    const tagEl = document.getElementById("calcSettingsPresetTag");
    if (tagEl) tagEl.textContent = getPresetMeta(calcStore.settings.presetId).label;
    if (calcSession.phase === "idle") {
      calcSession.totalQ = calcStore.settings.questionsPerSession;
      renderCalcStage();
    }
  };

  document.getElementById("calcModeSel").onchange = e => updateDrillSetting({ mode: e.target.value }, true);

  panel.querySelectorAll("[data-calc-op]").forEach(btn => {
    btn.onclick = () => {
      const op = btn.dataset.calcOp;
      const cur = [...calcStore.settings.operations];
      const idx = cur.indexOf(op);
      if (idx >= 0) {
        if (cur.length <= 1) return;
        cur.splice(idx, 1);
      } else {
        cur.push(op);
      }
      updateDrillSetting({ operations: cur }, true);
      btn.classList.toggle("active", calcStore.settings.operations.includes(op));
      btn.setAttribute("aria-pressed", String(calcStore.settings.operations.includes(op)));
    };
  });

  const bindRange = (inputId, valId, key, suffix = "", isDrill = true) => {
    const el = document.getElementById(inputId);
    const valEl = document.getElementById(valId);
    el.oninput = () => {
      const v = Number(el.value);
      valEl.textContent = suffix ? `${v}${suffix}` : String(v);
      if (isDrill) {
        updateDrillSetting({ [key]: v }, true);
      } else {
        updateAppearance({ [key]: v });
      }
    };
  };
  bindRange("calcNumsRange", "calcNumsVal", "numbersPerQuestion", "", true);
  bindRange("calcDigitsRange", "calcDigitsVal", "digitsPerNumber", "", true);
  bindRange("calcMultRange", "calcMultVal", "maxMultiplier", "", true);
  bindRange("calcSpeedRange", "calcSpeedVal", "flashSpeedMs", " ms", true);
  bindRange("calcQsRange", "calcQsVal", "questionsPerSession", "", true);
  bindRange("calcSizeRange", "calcSizeVal", "numberSize", "", false);

  document.getElementById("calcNegCheck").onchange = e => updateDrillSetting({ allowNegative: e.target.checked }, true);
  document.getElementById("calcLimitSel").onchange = e => updateDrillSetting({ timeLimitSec: Number(e.target.value) }, true);

  const updateAppearance = patch => {
    calcStore.settings = clampCalcSettings({ ...calcStore.settings, ...patch });
    saveCalcStore();
    const stage = document.getElementById("calcStageCard");
    const cfgNext = calcStore.settings;
    if (stage) {
      stage.dataset.calcTheme = cfgNext.theme;
      stage.dataset.calcAccent = cfgNext.accent;
    }
    if (calcSession.phase === "answering" && "onScreenKeypad" in patch) {
      const prevVal = document.getElementById("calcAnswerInput")?.value || "";
      renderCalcStage();
      const restored = document.getElementById("calcAnswerInput");
      if (restored && prevVal) restored.value = prevVal;
      return;
    }
    if (calcSession.phase === "answering" || calcSession.phase === "flashing") {
      const mainNum = stage?.querySelector(".calc-main-number");
      if (mainNum) {
        mainNum.dataset.size = String(cfgNext.numberSize);
        mainNum.classList.toggle("font-mono", cfgNext.numberFont === "mono");
        mainNum.classList.toggle("font-sans", cfgNext.numberFont === "sans");
      }
      return;
    }
    renderCalcStage();
  };
  document.getElementById("calcThemeSel").onchange = e => updateAppearance({ theme: e.target.value });
  document.getElementById("calcAccentSel").onchange = e => updateAppearance({ accent: e.target.value });
  document.getElementById("calcFontSel").onchange = e => updateAppearance({ numberFont: e.target.value });
  document.getElementById("calcSoundCheck").onchange = e => updateAppearance({ soundEffects: e.target.checked });
  document.getElementById("calcKeypadCheck").onchange = e => updateAppearance({ onScreenKeypad: e.target.checked });

  const clearBtn = document.getElementById("calcClearHistoryBtn");
  if (clearBtn) {
    clearBtn.onclick = () => {
      calcStore.stats = { sessions: 0, bestStreak: 0, bestAccuracy: 0 };
      calcStore.recentSessions = [];
      saveCalcStore();
      renderCalcStatsGrid();
      renderCalcConfigPanel();
    };
  }
}

function renderCalcPane() {
  renderCalcPresetBar();
  renderCalcStatsGrid();
  renderCalcStage();
  renderCalcConfigPanel();
}

function initAndRenderStudio() {
  if (!studioInited) {
    studioInited = true;

    const subjSel = document.getElementById("fcSubjectFilter");
    syncFcSubjectFilterOptions();

    subjSel.onchange = () => {
      fcSubjectFilter = subjSel.value;
      rebuildFlashcardQueue(false);
      renderFlashcardsPane();
    };
    document.getElementById("fcTypeFilter").onchange = e => {
      fcTypeFilter = e.target.value;
      rebuildFlashcardQueue(false);
      renderFlashcardsPane();
    };
    document.getElementById("fcDueOnlyCheck").onchange = e => {
      fcDueOnly = e.target.checked;
      rebuildFlashcardQueue(false);
      renderFlashcardsPane();
    };
    document.getElementById("fcShuffleBtn").onclick = () => {
      for (let i = fcQueue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [fcQueue[i], fcQueue[j]] = [fcQueue[j], fcQueue[i]];
      }
      fcCurrentId = fcQueue[0]?.id || "";
      fcFlipped = false;
      fcHintShown = false;
      fcStartMs = Date.now();
      renderFlashcardsPane();
    };
    document.getElementById("fcResetBtn").onclick = () => {
      safeDel(SM2_STORE_KEY);
      rebuildFlashcardQueue(false);
      renderStudioStats();
      renderFlashcardsPane();
    };

    const kbGenToggleBtn = document.getElementById("fcKbGenToggleBtn");
    const kbGenPanel = document.getElementById("fcKbGenPanel");
    const kbGenCloseBtn = document.getElementById("fcKbGenCloseBtn");
    const kbGenRunBtn = document.getElementById("fcKbGenerateRunBtn");
    const kbWeakBtn = document.getElementById("fcKbWeakRadarBtn");
    const kbQueryInput = document.getElementById("fcKbQueryInput");
    const kbSubjSel = document.getElementById("fcKbSubjSelect");
    const kbStatusEl = document.getElementById("fcKbGenStatus");

    const setKbGenOpen = (open) => {
      if (!kbGenPanel || !kbGenToggleBtn) return;
      kbGenPanel.classList.toggle("hidden", !open);
      kbGenToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open && kbQueryInput && !kbQueryInput.value.trim()) {
        const topWeak = (DATA.journey?.top_topics || [])[0]?.[0] || "";
        if (topWeak) kbQueryInput.placeholder = `Try e.g. "${topWeak}" or any exam trap...`;
      }
    };

    if (kbGenToggleBtn) {
      kbGenToggleBtn.onclick = () => {
        const isHidden = kbGenPanel?.classList.contains("hidden");
        setKbGenOpen(Boolean(isHidden));
        if (isHidden) kbQueryInput?.focus();
      };
    }
    if (kbGenCloseBtn) {
      kbGenCloseBtn.onclick = () => setKbGenOpen(false);
    }

    const executeKbFlashcardBuild = async ({ queryText = "", subjSlug = "all-study", isWeakRadar = false } = {}) => {
      const cleanQ = String(queryText || "").trim();
      if (!cleanQ && !isWeakRadar) {
        if (kbStatusEl) {
          kbStatusEl.classList.remove("hidden");
          kbStatusEl.textContent = "Enter a topic or click Weak Radar Pack to synthesize KB flashcards.";
        }
        kbQueryInput?.focus();
        return;
      }
      if (kbGenRunBtn) kbGenRunBtn.disabled = true;
      if (kbWeakBtn) kbWeakBtn.disabled = true;
      if (kbStatusEl) {
        kbStatusEl.classList.remove("hidden");
        kbStatusEl.textContent = isWeakRadar
          ? "Scanning Weak Radar + 5-layer KB & reading L1 Mastery / CDU sections..."
          : `Searching 5-layer KB for "${cleanQ}" & reading top sections...`;
      }

      try {
        const localTracks = loadSavedTrackEntries();
        const radarTopics = [
          ...localTracks.map(t => t.topic).filter(Boolean),
          ...(DATA.journey?.top_topics || []).map(tp => tp[0]).filter(Boolean),
        ];
        const effectiveQuery = cleanQ || radarTopics.slice(0, 2).join(" ") || "SBI PO traps comparison percentage";
        const searchExec = await executeBrowserKbTool(
          "search_kb_hybrid",
          {
            query: effectiveQuery.slice(0, 240),
            subject: subjSlug || "all-study",
            intent: isWeakRadar ? "studio_remediate" : "tutor",
            outcomeFilter: isWeakRadar ? "WEAK" : "",
            topK: 4,
          },
          { citedSources: [], filterEnabled: false }
        );
        let hits = Array.isArray(searchExec?.toolResult?.results) ? searchExec.toolResult.results : [];
        if (isWeakRadar && !hits.length) {
          const broadExec = await executeBrowserKbTool(
            "search_kb_hybrid",
            { query: effectiveQuery.slice(0, 240), subject: subjSlug || "all-study", intent: "studio_remediate", outcomeFilter: "", topK: 4 },
            { citedSources: [], filterEnabled: false }
          );
          hits = Array.isArray(broadExec?.toolResult?.results) ? broadExec.toolResult.results : [];
        }

        const sectionExcerpts = {};
        const topTwo = hits.slice(0, 2);
        await Promise.all(
          topTwo.map(async (h, idx) => {
            const key = String(h.url || h.doc_id || h.relPath || h.topicKey || `hit-${idx}`);
            try {
              const secExec = await executeBrowserKbTool(
                "read_pack_section",
                buildStudioSectionReadArgs(h, { query: effectiveQuery }),
                { citedSources: [], filterEnabled: false }
              );
              if (secExec?.toolResult && !secExec.toolResult.error) {
                sectionExcerpts[key] = secExec.toolResult;
              }
            } catch {}
          })
        );

        const matchingMastery = [];
        const topicKeys = Array.from(new Set(hits.map(h => h.topicKey || h.topic_key).filter(Boolean))).slice(0, 1);
        for (const tk of topicKeys) {
          const localDoc = (DATA.mastery_docs || []).find(d => d.topic_key === tk);
          if (localDoc?.markdown) {
            matchingMastery.push(localDoc);
          } else {
            try {
              const mExec = await executeBrowserKbTool("read_topic_mastery", { topicKey: tk }, { citedSources: [], filterEnabled: false });
              if (mExec?.toolResult?.markdown) {
                matchingMastery.push({
                  topic_key: tk,
                  subject: mExec.toolResult.subject || subjSlug,
                  topic_label: mExec.toolResult.title || tk,
                  markdown: mExec.toolResult.markdown,
                });
              }
            } catch {}
          }
        }

        const radarCards = isWeakRadar
          ? localTracks.concat(DATA.journey?.mistakes || []).slice(0, 2).map(m => buildMistakeRadarFlashcard(m))
          : [];
        const kbCards = buildKbRemediationFlashcards({
          results: hits,
          sectionExcerpts,
          masteryDocs: matchingMastery,
          radarTopic: cleanQ || radarTopics[0] || "",
          subject: subjSlug || "all-study",
          maxCards: 5,
        });
        const mergedCards = [...kbCards, ...radarCards].slice(0, 6);
        const addedCount = appendQuizFlashcardsToStudio(mergedCards);

        if (mergedCards.length) {
          fcSubjectFilter = "all";
          fcTypeFilter = "all";
          const sEl = document.getElementById("fcSubjectFilter");
          const tEl = document.getElementById("fcTypeFilter");
          if (sEl) sEl.value = "all";
          if (tEl) tEl.value = "all";
          fcCurrentId = mergedCards[0].id;
          rebuildFlashcardQueue(true);
          if (!fcQueue.some(c => c.id === fcCurrentId) && fcDueOnly) {
            fcDueOnly = false;
            const dueCheck = document.getElementById("fcDueOnlyCheck");
            if (dueCheck) dueCheck.checked = false;
            rebuildFlashcardQueue(true);
          }
          fcCurrentId = fcQueue.some(c => c.id === fcCurrentId) ? fcCurrentId : (fcQueue[0]?.id || "");
          fcFlipped = false;
          fcHintShown = false;
          fcStartMs = Date.now();
          renderStudioStats();
          renderFlashcardsPane();
        }

        if (kbStatusEl) {
          kbStatusEl.classList.remove("hidden");
          kbStatusEl.textContent = mergedCards.length
            ? addedCount > 0
              ? `Added ${addedCount} new KB remediation card${addedCount === 1 ? "" : "s"} from ${hits.length} KB hit${hits.length === 1 ? "" : "s"} & queued for review.`
              : `Matching KB cards (${mergedCards.length}) are already in your deck — brought "${mergedCards[0].topic}" to the front.`
            : `No matching KB excerpts or traps found for "${effectiveQuery}". Try a broader concept keyword.`;
        }
      } catch (err) {
        if (kbStatusEl) {
          kbStatusEl.classList.remove("hidden");
          kbStatusEl.textContent = err?.message || "Unable to synthesize KB flashcards right now.";
        }
      } finally {
        if (kbGenRunBtn) kbGenRunBtn.disabled = false;
        if (kbWeakBtn) kbWeakBtn.disabled = false;
      }
    };

    window.__runStudioKbFlashcardBuild = (opts) => {
      setKbGenOpen(true);
      if (kbQueryInput && opts?.queryText) kbQueryInput.value = opts.queryText;
      if (kbSubjSel && opts?.subjSlug) kbSubjSel.value = opts.subjSlug;
      return executeKbFlashcardBuild(opts);
    };

    if (kbGenRunBtn) {
      kbGenRunBtn.onclick = () =>
        void executeKbFlashcardBuild({
          queryText: kbQueryInput?.value || "",
          subjSlug: kbSubjSel?.value || "all-study",
          isWeakRadar: false,
        });
    }
    if (kbWeakBtn) {
      kbWeakBtn.onclick = () =>
        void executeKbFlashcardBuild({
          queryText: kbQueryInput?.value || "",
          subjSlug: kbSubjSel?.value || "all-study",
          isWeakRadar: true,
        });
    }
    if (kbQueryInput) {
      kbQueryInput.onkeydown = e => {
        if (e.key === "Enter") {
          e.preventDefault();
          void executeKbFlashcardBuild({
            queryText: kbQueryInput.value || "",
            subjSlug: kbSubjSel?.value || "all-study",
            isWeakRadar: false,
          });
        }
      };
    }

    document.getElementById("studioCopyWeakBtn").onclick = () => {
      const prog = loadSm2Progress();
      const weakCards = flashcardDeck.filter(c => {
        const st = prog[c.id];
        return st && (st.lapses > 0 || st.lastRating === "again" || st.lastRating === "hard");
      });
      const evalQuiz = evaluateQuizAttempt(
        parsedBrief.items.filter(it => quizState.checked[it.id]),
        quizState.answers,
        quizState.timings
      );
      const calcTrackLogs = calcSession.summary && calcSession.summary.correct < calcSession.summary.total
        ? [formatCalcTrackLog(calcSession.summary)]
        : [];
      const lines = [
        ...weakCards.map(c => formatTrackLog({
          subject: c.subjectLabel,
          topic: c.topic,
          platform: "Studio Recall",
          error: `Lapsed/Hard card: ${c.front.slice(0, 75)}`,
          action: c.trigger || c.back.slice(0, 100),
        })),
        ...evalQuiz.trackLogs,
        ...calcTrackLogs,
      ];
      const btn = document.getElementById("studioCopyWeakBtn");
      if (!lines.length) {
        flashBtn(btn, "0 Weak Items");
        return;
      }
      copyText(lines.join("\n"), btn);
    };

    const studioBackBtn = document.getElementById("studioBackNavBtn");
    if (studioBackBtn) {
      studioBackBtn.onclick = () => {
        const target = backNavState.studioBackTo || "packs";
        backNavState.studioBackTo = "";
        switchMode(target);
      };
    }

    document.getElementById("tabFlashcardsBtn").onclick = () => switchStudioSubMode("flashcards");
    document.getElementById("tabQuizBtn").onclick = () => switchStudioSubMode("quiz");
    const tabCalcBtn = document.getElementById("tabCalcBtn");
    if (tabCalcBtn) tabCalcBtn.onclick = () => switchStudioSubMode("calc");

    document.getElementById("quizSectionFilter").onchange = e => {
      flushActiveQuizTiming();
      quizSectionFilter = e.target.value;
      const items = getFilteredQuizItems();
      quizCurrentId = items[0]?.id || "";
      renderQuizPane();
    };
    document.getElementById("quizSummaryToggleBtn").onclick = () => {
      quizShowSummary = !quizShowSummary;
      renderQuizPane();
    };
    document.getElementById("quizResetBtn").onclick = () => {
      stopStudioTimers();
      quizState = { answers: {}, checked: {}, timings: {} };
      saveQuizState();
      quizShowSummary = false;
      const items = getFilteredQuizItems();
      quizCurrentId = items[0]?.id || "";
      renderStudioStats();
      renderQuizPane();
    };

    document.addEventListener("keydown", e => {
      if (activeMode !== "studio") return;
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      if (studioSubMode === "flashcards" && fcCurrentId) {
        if (e.code === "Space" && !fcFlipped) {
          e.preventDefault();
          fcFlipped = true;
          stopStudioTimers();
          renderFlashcardsPane();
        } else if (e.key.toLowerCase() === "h" && !fcFlipped) {
          fcHintShown = !fcHintShown;
          renderFlashcardsPane();
        } else if (fcFlipped && ["1", "2", "3", "4"].includes(e.key)) {
          const map = { 1: "again", 2: "hard", 3: "good", 4: "easy" };
          rateCurrentFlashcard(map[e.key]);
        }
      } else if (studioSubMode === "quiz" && quizCurrentId && e.key === "Enter") {
        if (!quizState.checked[quizCurrentId] && quizState.answers[quizCurrentId]) {
          submitCurrentQuizQuestion(quizCurrentId);
        }
      } else if (studioSubMode === "calc") {
        if (calcSession.phase === "answering") {
          const inp = document.getElementById("calcAnswerInput");
          if (/^[0-9]$/.test(e.key) && inp) {
            e.preventDefault();
            inp.value += e.key;
            inp.focus({ preventScroll: true });
          } else if (e.key === "-" && inp) {
            e.preventDefault();
            inp.value = inp.value.startsWith("-") ? inp.value.slice(1) : "-" + inp.value;
            inp.focus({ preventScroll: true });
          } else if (e.key === "Backspace" && inp) {
            e.preventDefault();
            inp.value = inp.value.slice(0, -1);
            inp.focus({ preventScroll: true });
          } else if (e.key === "Enter") {
            e.preventDefault();
            submitCurrentCalcAnswer(false);
          }
        } else if (calcSession.phase === "flashing" && e.key === "Enter") {
          e.preventDefault();
          beginCalcAnsweringPhase();
        }
      }
    });

    rebuildFlashcardQueue(false);
  }

  const activePack = getActiveDomainPack();
  if (!activePack?.capabilities?.rapidCalcEnabled && studioSubMode === "calc") {
    studioSubMode = "flashcards";
  }
  renderStudioStats();
  switchStudioSubMode(studioSubMode);
}

// =========================================================================
// Subject Packs & Topic Continuity
// =========================================================================
function renderQuick() {
  const root = document.getElementById("quickBar");
  root.innerHTML = "";
  const items = [
    {
      label: "Copy Mini Search Catalog",
      cls: "chip ok",
      fn: b => copyText(buildAiStudioPromptExport({ urls: [DATA.quick.sidx_root], mode: "sidx", question: activeDocQuery.trim() }), b),
    },
    { label: "Copy Core + Recent", cls: "chip", fn: b => copyText(DATA.quick.core_plus_recent.join("\n") + "\n\n" + PROMPT_LINE, b) },
    { label: "Copy Semantic Map", cls: "chip", fn: b => copyText(DATA.quick.llms_semantic + "\n\n" + PROMPT_LINE, b) },
    { label: "Copy Master llms.txt", cls: "chip", fn: b => copyText(DATA.quick.llms + "\n\n" + PROMPT_LINE, b) },
    { label: "Copy Mentor Pack", cls: "chip", fn: b => copyText(DATA.quick.llms_mentor + "\n\n" + PROMPT_LINE, b) },
  ];
  items.forEach(it => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = it.cls;
    btn.textContent = it.label;
    btn.onclick = () => it.fn(btn);
    root.appendChild(btn);
  });
}

function renderExamTabs() {
  const box = document.getElementById("examTabs");
  const exams = DATA.exams || [];
  if (exams.length <= 1) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = "";
  exams.forEach(ex => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (activeExam === ex ? " active" : "");
    b.textContent = "Exam: " + ex.toUpperCase();
    b.onclick = () => {
      activeExam = ex;
      renderExamTabs();
      renderList();
      if (catalogObj) {
        renderSearchTopicTabs();
        runHybridSearch(false);
      }
    };
    box.appendChild(b);
  });
}

function renderTabs() {
  const tabs = document.getElementById("subjectTabs");
  tabs.innerHTML = "";
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "chip" + (activeSubject === "all" ? " active" : "");
  allBtn.textContent = "All";
  allBtn.onclick = () => { activeSubject = "all"; renderTabs(); renderList(); };
  tabs.appendChild(allBtn);

  DATA.subjects.forEach(s => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (activeSubject === s.slug ? " active" : "");
    b.textContent = s.label;
    b.onclick = () => { activeSubject = s.slug; renderTabs(); renderList(); };
    tabs.appendChild(b);
  });
}

function buildTopicCard(tc) {
  const card = document.createElement("div");
  card.className = "card";
  const sessList = (DATA.packs || []).filter(p => p.topic_key === tc.topic_key && p.kind === "subtopic");
  const l1l2 = [...(tc.l1_url ? [tc.l1_url] : []), ...(tc.l2_urls || [])].slice(0, 6);

  const row = document.createElement("div");
  row.className = "row";
  const left = document.createElement("div");
  left.innerHTML = `
    <div class="title">${escapeHtml(tc.title)}</div>
    <div class="meta tabular">
      <span class="meta-tag accent">${escapeHtml(tc.subject_label)}</span>
      <span class="meta-sep">·</span>
      ${tc.sessions_count} session(s) · ${tc.parts_count} raw part(s) · ~${tc.est_tokens_k}K tokens
    </div>`;

  const btns = document.createElement("div");
  btns.className = "btns";
  if (tc.resume_urls && tc.resume_urls.length) {
    const rb = document.createElement("button");
    rb.type = "button";
    rb.className = "good-btn";
    rb.textContent = `Resume (${tc.resume_urls.length})`;
    rb.onclick = () => copyText(tc.resume_urls.join("\n") + "\n\n" + RESUME_LINE, rb);
    btns.appendChild(rb);
  }
  if (l1l2.length) {
    const lb = document.createElement("button");
    lb.type = "button";
    lb.className = "copy-btn";
    lb.textContent = `L1+L2 (${l1l2.length})`;
    lb.onclick = () => copyText(l1l2.join("\n") + "\n\n" + PROMPT_LINE, lb);
    btns.appendChild(lb);
  }
  const sb = document.createElement("button");
  sb.type = "button";
  sb.className = "idx-btn copy-btn";
  sb.textContent = "Search";
  sb.onclick = () => {
    activeSearchSubj = tc.subject;
    activeSearchTopicKey = tc.topic_key;
    switchMode("search");
  };
  btns.appendChild(sb);

  const topicPinResult = {
    title: tc.title,
    subject: tc.subject_label || tc.subject,
    topicKey: tc.topic_key,
    category: "L1 Mastery",
    url: tc.l1_url || (tc.l2_urls && tc.l2_urls[0]) || "",
    summary: `${tc.sessions_count || 0} sessions, ${tc.parts_count || 0} raw parts`,
  };
  const topicPinTarget = resolveLibraryPinTargetForKbResult(topicPinResult, getFullLibraryCatalog());
  const isTopicPinned = loadPinnedSourceIds().has(topicPinTarget.id);
  const pb = document.createElement("button");
  pb.type = "button";
  pb.className = `batch-btn pin-kb-btn${isTopicPinned ? " pinned" : ""}`;
  pb.setAttribute("aria-pressed", isTopicPinned ? "true" : "false");
  pb.textContent = isTopicPinned ? "Pinned ✓" : "Pin";
  pb.onclick = () => void toggleKbResultPinInProject(topicPinResult, { btnEl: pb, pinLabel: "Pin" });
  btns.appendChild(pb);

  const tb = document.createElement("button");
  tb.type = "button";
  tb.className = "batch-btn";
  tb.textContent = "Ask Tutor";
  tb.onclick = () => {
    openProjectTutorWithSeed({
      prompt: buildTopicTutorSeedPrompt(tc),
      topicScope: tc.topic_key || "",
      searchIntent: "tutor",
    });
  };
  btns.appendChild(tb);

  row.appendChild(left);
  row.appendChild(btns);
  card.appendChild(row);

  if (sessList.length || (tc.raw_index_urls && tc.raw_index_urls.length)) {
    const det = document.createElement("details");
    const sum = document.createElement("summary");
    sum.textContent = `Sessions (${sessList.length}) & Topic Raw Index`;
    det.appendChild(sum);

    if (tc.raw_index_urls && tc.raw_index_urls.length) {
      const idxDiv = document.createElement("div");
      idxDiv.className = "parts";
      const b = document.createElement("button");
      b.type = "button";
      b.className = "batch-btn";
      b.textContent = `Copy Topic Raw Index (${tc.raw_index_urls.length} URL)`;
      b.onclick = () => copyText(tc.raw_index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, b);
      idxDiv.appendChild(b);
      det.appendChild(idxDiv);
    }

    sessList.forEach((sp, i) => {
      const sRow = document.createElement("div");
      sRow.className = "row";
      sRow.style.marginTop = "8px";
      sRow.style.paddingTop = "8px";
      sRow.style.borderTop = "1px solid var(--border)";
      sRow.innerHTML = `<div><div class="meta tabular"><strong>S${i + 1}:</strong> ${escapeHtml(sp.title)} (${sp.urls.length} parts · ${sp.kb.toFixed(0)} KB)</div></div>`;
      const sBtns = document.createElement("div");
      sBtns.className = "btns";
      if (sp.urls.length > MAX_URLS && sp.index_urls?.length) {
        const bi = document.createElement("button");
        bi.type = "button";
        bi.className = "batch-btn";
        bi.textContent = "Index";
        bi.onclick = () => copyText(sp.index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, bi);
        sBtns.appendChild(bi);
      } else {
        const bc = document.createElement("button");
        bc.type = "button";
        bc.className = "batch-btn";
        bc.textContent = `Copy (${sp.urls.length})`;
        bc.onclick = () => copyText(sp.urls.join("\n") + "\n\n" + PROMPT_LINE, bc);
        sBtns.appendChild(bc);
      }
      const bTail = document.createElement("button");
      bTail.type = "button";
      bTail.className = "part-btn";
      bTail.textContent = "Tail";
      bTail.onclick = () => copyText(sp.urls.slice(-2).join("\n") + "\n\n" + PROMPT_LINE, bTail);
      sBtns.appendChild(bTail);
      sRow.appendChild(sBtns);
      det.appendChild(sRow);
    });
    card.appendChild(det);
  }
  return card;
}

function buildCard(pack) {
  const card = document.createElement("div");
  const overLimit = pack.urls.length > MAX_URLS;
  const hasIndex = pack.index_urls && pack.index_urls.length > 0;
  const isSel = selectedPacks.has(pack.name);
  card.className = "card" + (isSel ? " selected" : "");

  const row = document.createElement("div");
  row.className = "row";
  const left = document.createElement("div");
  const title = document.createElement("div");
  title.className = "title";
  title.textContent = pack.title;

  const meta = document.createElement("div");
  meta.className = "meta tabular";
  const subjTag = `<span class="meta-tag accent">${escapeHtml(pack.subject_label)}</span>`;
  const idxTag = overLimit && hasIndex ? ` <span class="meta-sep">·</span> <span class="meta-tag">Index: ${pack.index_urls.length} URL</span>` : "";
  const fTitles = pack.file_titles || [];
  const topicPreview = fTitles.length
    ? `<br><strong>Topics:</strong> ${escapeHtml(fTitles.slice(0, 5).join(", "))}${fTitles.length > 5 ? ` (+${fTitles.length - 5} more)` : ""}`
    : "";
  meta.innerHTML = `${subjTag}${idxTag} <span class="meta-sep">·</span> ${pack.urls.length} URL(s) · ${pack.kb.toFixed(1)} KB · ${pack.files.length} file(s)${topicPreview}`;
  left.appendChild(title);
  left.appendChild(meta);

  const btns = document.createElement("div");
  btns.className = "btns";
  if (pack.resume_urls && pack.resume_urls.length > 0) {
    const resBtn = document.createElement("button");
    resBtn.type = "button";
    resBtn.className = "good-btn";
    resBtn.textContent = `Resume (${pack.resume_urls.length})`;
    resBtn.onclick = () => copyText(pack.resume_urls.join("\n") + "\n\n" + RESUME_LINE, resBtn);
    btns.appendChild(resBtn);
  }
  if (overLimit && hasIndex) {
    const idxBtn = document.createElement("button");
    idxBtn.type = "button";
    idxBtn.className = "copy-btn idx-btn";
    idxBtn.textContent = "Copy Index";
    idxBtn.onclick = () => copyText(pack.index_urls.join("\n") + "\n\n" + TOPIC_INDEX_LINE, idxBtn);
    btns.appendChild(idxBtn);
  } else {
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.onclick = () => copyText(pack.urls.join("\n") + "\n\n" + PROMPT_LINE, copyBtn);
    btns.appendChild(copyBtn);
  }
  if (pack.related && pack.related.length > 0) {
    const linkBtn = document.createElement("button");
    linkBtn.type = "button";
    linkBtn.textContent = "+Links";
    linkBtn.onclick = () => {
      const combined = Array.from(new Set([...pack.urls.slice(0, 15), ...pack.related.map(r => r.url)])).slice(0, MAX_URLS);
      copyText(combined.join("\n") + "\n\n" + PROMPT_LINE, linkBtn);
    };
    btns.appendChild(linkBtn);
  }
  const selBtn = document.createElement("button");
  selBtn.type = "button";
  selBtn.className = "sel-btn" + (isSel ? " on" : "");
  selBtn.textContent = isSel ? "✓ Added" : "+ Mix";
  selBtn.onclick = () => {
    if (selectedPacks.has(pack.name)) selectedPacks.delete(pack.name);
    else selectedPacks.add(pack.name);
    renderList();
    updateMixBar();
  };
  btns.appendChild(selBtn);

  row.appendChild(left);
  row.appendChild(btns);
  card.appendChild(row);

  if (pack.urls.length > 1 || fTitles.length > 0 || (pack.related && pack.related.length)) {
    const det = document.createElement("details");
    if (overLimit) det.open = true;
    const sum = document.createElement("summary");
    sum.textContent = overLimit
      ? `Parts (${pack.urls.length} URLs — use Copy Index or 20-URL batch)`
      : `Files/Topics (${fTitles.length || pack.files.length}) · ${pack.urls.length} URL(s)`;
    det.appendChild(sum);
    if (fTitles.length) {
      const fList = document.createElement("div");
      fList.className = "meta";
      fList.innerHTML = `<strong>Included:</strong> ${escapeHtml(fTitles.join(" · "))}`;
      det.appendChild(fList);
    }
    if (overLimit) {
      const batchWrap = document.createElement("div");
      batchWrap.className = "parts";
      for (let start = 0; start < pack.urls.length; start += MAX_URLS) {
        const slice = pack.urls.slice(start, start + MAX_URLS);
        const b = document.createElement("button");
        b.type = "button";
        b.className = "batch-btn";
        b.textContent = `Batch P${start + 1}–P${start + slice.length}`;
        b.onclick = () => copyText(slice.join("\n") + "\n\n" + PROMPT_LINE, b);
        batchWrap.appendChild(b);
      }
      det.appendChild(batchWrap);
    }
    if (pack.urls.length > 1) {
      const partsDiv = document.createElement("div");
      partsDiv.className = "parts";
      pack.urls.forEach((u, i) => {
        const pb = document.createElement("button");
        pb.type = "button";
        pb.className = "part-btn";
        pb.textContent = `P${i + 1}`;
        pb.onclick = () => copyText(u + "\n\n" + PROMPT_LINE, pb);
        partsDiv.appendChild(pb);
      });
      det.appendChild(partsDiv);
    }
    if (pack.related && pack.related.length) {
      const ul = document.createElement("ul");
      ul.className = "rel-list";
      pack.related.forEach(r => {
        const li = document.createElement("li");
        li.innerHTML = `[${escapeHtml(r.subject)}] <a href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${escapeHtml(r.title)}</a> (sim ${r.score.toFixed(2)})`;
        ul.appendChild(li);
      });
      det.appendChild(ul);
    }
    card.appendChild(det);
  }
  return card;
}

function renderList() {
  const root = document.getElementById("listRoot");
  root.innerHTML = "";
  const q = activeQuery.trim().toLowerCase();

  const topics = (DATA.topics || []).filter(tc => {
    if (tc.exam && tc.exam !== activeExam) return false;
    if (activeSubject !== "all" && tc.subject !== activeSubject) return false;
    if (!q) return true;
    return tc.title.toLowerCase().includes(q) || tc.subject_label.toLowerCase().includes(q);
  });
  if (topics.length) {
    const h = document.createElement("div");
    h.className = "section-title";
    h.textContent = `Study Topics (${topics.length} · 2-Level Continuity)`;
    root.appendChild(h);
    topics.forEach(tc => root.appendChild(buildTopicCard(tc)));
  }

  const topicOwnedKeys = new Set((DATA.topics || []).map(t => t.topic_key));
  const filtered = DATA.packs.filter(p => {
    if (p.exam && p.exam !== activeExam && p.subject !== "distilled" && p.subject !== "miscellaneous") return false;
    if (p.kind === "subtopic" && p.topic_key && topicOwnedKeys.has(p.topic_key) && !q) return false;
    if (activeSubject !== "all" && p.subject !== activeSubject && p.source_subject !== activeSubject) return false;
    if (!q) return true;
    return p.title.toLowerCase().includes(q) ||
      p.subject_label.toLowerCase().includes(q) ||
      (p.file_titles || []).some(t => t.toLowerCase().includes(q)) ||
      p.files.some(f => f.toLowerCase().includes(q));
  });

  const sections = [
    ["distilled", "Distilled Digests & KB Examiner Patterns"],
    ["subject", "Subject Bundles (Compact & Short Chats)"],
    ["subtopic", "Compendium Chapters & Standalone Packs"],
    ["custom", "Custom Combos (packs.json)"],
  ];
  sections.forEach(([kind, heading]) => {
    const items = filtered.filter(p => p.kind === kind);
    if (!items.length) return;
    const h = document.createElement("div");
    h.className = "section-title";
    h.textContent = `${heading} (${items.length})`;
    root.appendChild(h);
    items.forEach(p => root.appendChild(buildCard(p)));
  });

  if (!topics.length && !filtered.length) {
    root.innerHTML = `<div class="card"><div class="meta">No matching topics or packs found.</div></div>`;
  }
}

// =========================================================================
// Mini Search (MUVERA FDE + Multi-Vector Chamfer + BM25F + RRF)
// =========================================================================
function highlightTermsHtml(text, toks) {
  const s = String(text || "");
  const cleanToks = (toks || []).filter(t => t.length >= 2).sort((a, b) => b.length - a.length);
  if (!cleanToks.length) return escapeHtml(s);
  const pat = cleanToks.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const re = new RegExp(`(${pat})`, "gi");
  return s.split(re).map((seg, i) => (i % 2 === 1 ? `<mark class="qhl">${escapeHtml(seg)}</mark>` : escapeHtml(seg))).join("");
}

function getMuveraTables() {
  if (muveraTables) return muveraTables;
  muveraTables = buildMuveraProjectionTables(fdeRouterObj || {});
  return muveraTables;
}

function getDecodedFde(entry) {
  if (!entry._decoded) entry._decoded = decodeInt8B64(entry.b, entry.s);
  return entry._decoded;
}

function createBrowserPipelineAdapters({ includeMiscInGeneral = false, filterIntent = "tutor" } = {}) {
  return {
    loadBootstrap: async () => {
      await ensureSearchBootstrap();
      const rawGen = getGeneralShardList();
      return {
        catalog: catalogObj || { topics: DATA.topics || [] },
        fdeRouter: fdeRouterObj || { entries: [] },
        fdeTables: fdeRouterObj ? getMuveraTables() : null,
        sessions: catalogObj?.sessions || [],
        allTopics: catalogObj?.topics || DATA.topics || [],
        generalShards: includeMiscInGeneral ? rawGen : rawGen.filter(s => s?.shard_id !== "misc"),
      };
    },
    loadShards: async (descriptors, { loadVecs }) => {
      await Promise.all(
        descriptors.map(async d => {
          const jobs = [];
          if (d?.idx_path) jobs.push(fetchJsonCached(d.idx_path));
          if (loadVecs && d?.vecs_path) jobs.push(fetchJsonCached(d.vecs_path));
          if (jobs.length) await Promise.all(jobs);
        })
      );
    },
    getShard: relPath => (relPath ? shardCache[relPath] || null : null),
    getVecShard: relPath => (relPath ? shardCache[relPath] || null : null),
    filterCandidates: ({ query: fq, intent, candidates, decision, useVectors, signal }) =>
      maybeApplyBrowserFinalFilter(fq, candidates, {
        useVectors,
        intent: intent || filterIntent,
        signal,
        preDecision: decision,
      }),
  };
}

function createLinkedTimeoutSignal(outerSignal, timeoutMs) {
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  if (!ctrl) return { signal: outerSignal || null, didTimeout: () => false, cleanup: () => {} };
  let timedOut = false;
  const onOuterAbort = () => {
    try {
      ctrl.abort(outerSignal?.reason || new Error("Aborted"));
    } catch {}
  };
  if (outerSignal) {
    if (outerSignal.aborted) {
      onOuterAbort();
    } else {
      outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }
  const timer = timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        try {
          ctrl.abort(new Error(`Timed out after ${timeoutMs}ms`));
        } catch {}
      }, timeoutMs)
    : null;
  return {
    signal: ctrl.signal,
    didTimeout: () => timedOut && !outerSignal?.aborted,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener("abort", onOuterAbort);
    },
  };
}

const queryEmbedMemoryCache = new Map();

async function embedQueryFanOut(qText, photoObj, { signal = null, timeoutMs = 2400 } = {}) {
  if (signal?.aborted) {
    throw Object.assign(new Error("Aborted"), { name: "AbortError" });
  }
  const cacheKey = !photoObj ? String(qText || "").trim().toLowerCase() : "";
  if (cacheKey && queryEmbedMemoryCache.has(cacheKey)) {
    return queryEmbedMemoryCache.get(cacheKey);
  }
  const cacheSave = vecs => {
    if (cacheKey && vecs && vecs.length) {
      if (queryEmbedMemoryCache.size >= 64) {
        const oldestKey = queryEmbedMemoryCache.keys().next().value;
        if (oldestKey !== undefined) queryEmbedMemoryCache.delete(oldestKey);
      }
      queryEmbedMemoryCache.set(cacheKey, vecs);
    }
    return vecs;
  };

  const link = createLinkedTimeoutSignal(signal, timeoutMs);
  const effSignal = link.signal;
  try {
    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      const orderedKeys = getOrderedBrowserKeyEntries(browserKeys);
      let lastErr = null;
      for (let pos = 0; pos < orderedKeys.length; pos++) {
        const { idx, apiKey } = orderedKeys[pos];
        const runEmbed = async useVertex => {
          if (photoObj) {
            const url = buildBrowserGeminiUrl("gemini-embedding-2", "embedContent", apiKey, { useVertex });
            const resp = await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: effSignal,
              body: JSON.stringify({
                content: {
                  role: "user",
                  parts: [
                    { text: "task: search result | query: match banking exam question concept and trap" },
                    { inlineData: { mimeType: photoObj.mime || "image/jpeg", data: photoObj.b64 } },
                  ],
                },
                outputDimensionality: 256,
              }),
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${resp.status}`), { status: resp.status });
            const vals = data?.embedding?.values || [];
            return vals.length === 256 ? [vals] : [];
          }

          const clauses = decomposeQueryClauses(qText);
          const vectors = await Promise.all(
            clauses.map(async c => {
              const url = buildBrowserGeminiUrl("gemini-embedding-2", "embedContent", apiKey, { useVertex });
              const resp = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: effSignal,
                body: JSON.stringify({
                  content: { parts: [{ text: `task: search result | query: ${c}` }] },
                  outputDimensionality: 256,
                }),
              });
              const data = await resp.json().catch(() => ({}));
              if (!resp.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${resp.status}`), { status: resp.status });
              return data?.embedding?.values || [];
            })
          );
          return vectors.filter(v => v.length === 256);
        };

        try {
          let vecArrays;
          try {
            vecArrays = await runEmbed(false);
          } catch (primaryErr) {
            if (signal?.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
            if (link.didTimeout() || primaryErr?.name === "AbortError") return null;
            if (isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(Number(primaryErr?.status))) {
              vecArrays = await runEmbed(true);
            } else {
              throw primaryErr;
            }
          }
          browserDisabledKeyCooldowns.delete(idx);
          browserPreferredKeyIndex = idx;
          if (!fdeRouterObj && catalogObj?.fde_router) {
            try { fdeRouterObj = await fetchJsonCached(catalogObj.fde_router); } catch {}
          }
          const meanVec = fdeRouterObj ? getMuveraTables()?.meanVec : null;
          const rawVecs = centerQueryVecs(vecArrays, meanVec);
          if (!rawVecs.length) return null;
          return cacheSave(photoObj ? rawVecs : ballCarving(rawVecs, 0.85));
        } catch (err) {
          if (signal?.aborted) {
            throw Object.assign(new Error("Aborted"), { name: "AbortError" });
          }
          if (link.didTimeout() || err?.name === "AbortError") return null;
          lastErr = err;
          if (isKeyAuthOrDisabledError(err)) browserDisabledKeyCooldowns.set(idx, Date.now());
          if (pos + 1 < orderedKeys.length && shouldRotateGeminiKey(err)) {
            browserPreferredKeyIndex = orderedKeys[pos + 1].idx;
            continue;
          }
          throw new Error(formatGeminiError(err, "Embedding failed"));
        }
      }
      throw new Error(formatGeminiError(lastErr, "Embedding failed"));
    }

    const payload = photoObj
      ? { photo: photoObj }
      : { clauses: decomposeQueryClauses(qText) };
    const resp = await fetch(resolveSiteUrl("api/project/embed"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: effSignal,
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.error || `HTTP ${resp.status}`);
    }
    if (!fdeRouterObj && catalogObj?.fde_router) {
      try { fdeRouterObj = await fetchJsonCached(catalogObj.fde_router); } catch {}
    }
    const meanVec = fdeRouterObj ? getMuveraTables()?.meanVec : null;
    const rawVecs = centerQueryVecs(
      (data.vectors || []).filter(v => Array.isArray(v) && v.length === 256),
      meanVec
    );
    if (!rawVecs.length) return null;
    return cacheSave(photoObj ? rawVecs : ballCarving(rawVecs, 0.85));
  } catch (err) {
    if (signal?.aborted) {
      throw Object.assign(new Error("Aborted"), { name: "AbortError" });
    }
    if (link.didTimeout() || err?.name === "AbortError") return null;
    throw err;
  } finally {
    link.cleanup();
  }
}

function renderSearchSubjTabs() {
  const box = document.getElementById("docSearchSubjTabs");
  box.innerHTML = "";
  const opts = [["all-study", "All Study (No Misc)"], ["all", "Everything"]];
  DATA.subjects.forEach(s => {
    if (s.slug !== "custom" && s.slug !== "distilled") opts.push([s.slug, s.label]);
  });
  opts.forEach(([key, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (activeSearchSubj === key ? " active" : "");
    b.textContent = label;
    b.onclick = () => {
      activeSearchSubj = key;
      activeSearchTopicKey = "";
      renderSearchSubjTabs();
      renderSearchTopicTabs();
      runHybridSearch(false);
    };
    box.appendChild(b);
  });
}

function renderSearchTopicTabs() {
  const box = document.getElementById("docSearchTopicTabs");
  box.innerHTML = "";
  const topics = (catalogObj?.topics || DATA.topics || []).filter(t => {
    if (t.exam && t.exam !== activeExam) return false;
    if (activeSearchSubj === "all" || activeSearchSubj === "all-study") return true;
    return t.subject === activeSearchSubj;
  });
  if (!topics.length) return;
  const allT = document.createElement("button");
  allT.type = "button";
  allT.className = "chip" + (!activeSearchTopicKey ? " active" : "");
  allT.textContent = "All Topics";
  allT.onclick = () => { activeSearchTopicKey = ""; renderSearchTopicTabs(); runHybridSearch(false); };
  box.appendChild(allT);

  topics.forEach(tc => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (activeSearchTopicKey === tc.topic_key ? " active" : "");
    b.textContent = tc.title;
    b.onclick = async () => {
      activeSearchTopicKey = tc.topic_key;
      renderSearchTopicTabs();
      await fetchJsonCached(tc.idx_path);
      if (tc.vecs_path) fetchJsonCached(tc.vecs_path);
      runHybridSearch(false);
    };
    box.appendChild(b);
  });
}

async function openSearchTab() {
  const entrySeq = searchSeq;
  const st = document.getElementById("searchStatusLine");
  if (!aiStudioRouteInFlight) st.textContent = "Loading search catalog...";
  await ensureSearchBootstrap();
  if (activeSearchTopicKey) {
    const tc = (catalogObj?.topics || []).find(t => t.topic_key === activeSearchTopicKey);
    if (tc) {
      await fetchJsonCached(tc.idx_path);
      if (tc.vecs_path) fetchJsonCached(tc.vecs_path);
    }
  }
  renderSearchSubjTabs();
  renderSearchTopicTabs();
  if (entrySeq === searchSeq && !aiStudioRouteInFlight) {
    runHybridSearch(false);
  }
}

async function runHybridSearch(useDeepVectors, photoObj = null) {
  if (searchDebounce) {
    clearTimeout(searchDebounce);
    searchDebounce = null;
  }
  const mySeq = ++searchSeq;
  await ensureSearchBootstrap();
  if (mySeq !== searchSeq) return;

  const qRaw = activeDocQuery.trim();
  const st = document.getElementById("searchStatusLine");
  const root = document.getElementById("docSearchRoot");
  const banner = document.getElementById("smartBundleBanner");

  let queryVecs = photoObj ? lastDeepPhotoVecs : null;
  let embedErrMsg = "";
  if (useDeepVectors && (qRaw || photoObj)) {
    const hasBrowserKeys = loadBrowserKeyPool().length > 0;
    const health = hasBrowserKeys ? { serverAiAvailable: true } : await checkServerProjectHealth();
    if (!hasBrowserKeys && !health.serverAiAvailable) {
      embedErrMsg = "Add Gemini API keys in the Keys tab for MUVERA Deep Search (offline BM25F active).";
    } else {
      st.textContent = photoObj ? "Embedding question photo..." : "Running Query Fan-Out + MUVERA FDE...";
      try {
        queryVecs = await embedQueryFanOut(qRaw, photoObj);
        if (mySeq !== searchSeq) return;
        if (photoObj) lastDeepPhotoVecs = queryVecs;
      } catch (e) {
        if (mySeq !== searchSeq) return;
        embedErrMsg = "Embedding error (" + e.message + ") — showing offline BM25F results.";
      }
    }
  }

  const includeMisc = activeSearchSubj === "all" || activeSearchSubj === "miscellaneous";
  let pipelineOut;
  try {
    pipelineOut = await runHybridSearchPipeline(
      {
        query: qRaw,
        filterQuery: qRaw || (photoObj ? "question photo" : ""),
        activeExam,
        activeSearchSubj,
        activeSearchTopicKey,
        includeMisc,
        intent: "search",
        queryVecs,
        minTopics: 5,
        maxTopics: 12,
        maxHopTopics: 3,
        maxHopGeneral: 2,
        topKCutoff: 24,
        maxRefinements: 240,
        applyEmptyQueryItemCap: true,
        keepEmptyTokenCandidates: true,
        filterEnabled: useDeepVectors && Boolean(qRaw || photoObj),
        qbatConfig: loadQbatConfig(),
        qbatRole: "search",
        cduTopN: 12,
        maxCdus: 10,
        maxGroupParts: 3,
        computeCdus: true,
        computeConflicts: Boolean(qRaw.trim()),
        maxConflicts: 3,
      },
      {
        ...createBrowserPipelineAdapters({ includeMiscInGeneral: includeMisc, filterIntent: "search" }),
        isAborted: () => mySeq !== searchSeq,
      }
    );
  } catch (err) {
    if (err?.name === "AbortError" || mySeq !== searchSeq) return;
    throw err;
  }
  if (mySeq !== searchSeq) return;

  const {
    qTokObj,
    allTopics,
    targetTopics,
    graphTopicSet,
    graphGenSet,
    siftBatch,
    candidates,
    filterInfo,
    coherentUnits: searchCdus,
    conflicts: searchConflicts,
    qbat: searchQbatMeta,
  } = pipelineOut;
  const tokens = qTokObj.allTokens;
  lastSearchQbatMeta = searchQbatMeta || null;
  if (searchQbatMeta) recordQbatTelemetrySnapshot(searchQbatMeta);
  else renderQbatControlsUI();

  lastSearchCandidates = candidates;
  const topTopicKey = candidates[0]?.it?.topic_key || "";
  const preferredTopicKey = activeSearchTopicKey || topTopicKey;
  const leadTopic = preferredTopicKey ? (allTopics.find(t => t.topic_key === preferredTopicKey) || null) : null;

  if (leadTopic && (candidates.length > 0 || activeSearchTopicKey)) {
    const l1 = leadTopic.l1_url ? [leadTopic.l1_url] : [];
    const l2 = (leadTopic.l2_urls || []).slice(0, 3);
    const maxL3 = Math.max(6, MAX_URLS - l1.length - l2.length);
    const sessCounts = {};
    const l3Picked = [];
    const seenL3Urls = new Set([...l1, ...l2]);

    const pool = candidates.filter(
      c => (c.it.kind === "subtopic" || c.it.kind === "subject") && c.it.topic_key === leadTopic.topic_key && !seenL3Urls.has(c.it.url)
    );

    while (l3Picked.length < maxL3 && pool.length) {
      let bestIdx = -1;
      let bestVal = -1;
      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        if (seenL3Urls.has(c.it.url)) continue;
        const sc = c.rrf * Math.pow(0.75, sessCounts[c.it.session] || 0);
        if (sc > bestVal) { bestVal = sc; bestIdx = i; }
      }
      if (bestIdx === -1) break;
      const [best] = pool.splice(bestIdx, 1);
      seenL3Urls.add(best.it.url);
      l3Picked.push(best);
      sessCounts[best.it.session] = (sessCounts[best.it.session] || 0) + 1;
    }

    const l3Urls = l3Picked.reverse().map(x => x.it.url);
    const allSmart = Array.from(new Set([...l1, ...l2, ...l3Urls])).slice(0, MAX_URLS);
    const cogOutcomes = Array.from(new Set(l3Picked.map(x => x.it?.outcome).filter(Boolean))).join(", ");
    lastSmartBundlePayload = buildAiStudioPromptExport({
      urls: allSmart,
      mode: "smart_bundle",
      question: qRaw || `Analyze ${leadTopic.title}`,
      topicTitle: leadTopic.title,
      outcomesSummary: cogOutcomes,
    });

    banner.classList.remove("hidden");
    banner.className = "bundle-banner";
    banner.innerHTML = `
      <div class="row">
        <div>
          <div class="title">Smart L1+L2+L3 Bundle — ${escapeHtml(leadTopic.title)} (${allSmart.length} URLs)</div>
          <div class="meta tabular" style="color:var(--ok-text);">
            <strong>${l1.length}</strong> L1 Mastery + <strong>${l2.length}</strong> L2 Digest(s) + <strong>${l3Urls.length}</strong> Exact Raw Parts${cogOutcomes ? ` · Outcomes: ${escapeHtml(cogOutcomes)}` : ""}
          </div>
        </div>
        <div class="btns">
          <button type="button" class="good-btn" id="copySmartBundleBtn">Copy ${allSmart.length} URLs</button>
        </div>
      </div>`;
    document.getElementById("copySmartBundleBtn").onclick = ev => copyText(lastSmartBundlePayload, ev.target);
  } else if (candidates.length > 0 && (tokens.length > 0 || queryVecs)) {
    const patUrls = [];
    const refParts = [];
    const docCounts = {};
    for (const c of candidates) {
      if (c.it.is_kb_pattern && patUrls.length < 3 && !patUrls.includes(c.it.url)) patUrls.push(c.it.url);
      for (const rel of c.it.related || []) {
        if (rel.title && rel.title.includes("Examiner Pattern") && patUrls.length < 3 && !patUrls.includes(rel.url)) {
          patUrls.push(rel.url);
        }
      }
    }
    const maxRefParts = Math.max(8, MAX_URLS - patUrls.length);
    const pool = candidates.filter(c => !patUrls.includes(c.it.url));
    for (const c of pool) {
      if (refParts.length >= maxRefParts) break;
      const dk = c.it.doc_id || c.it.url;
      if ((docCounts[dk] || 0) >= 6) continue;
      if (!refParts.some(x => x.it.url === c.it.url)) {
        refParts.push(c);
        docCounts[dk] = (docCounts[dk] || 0) + 1;
      }
    }
    const refUrls = Array.from(new Set([...patUrls, ...refParts.reverse().map(x => x.it.url)])).slice(0, MAX_URLS);
    lastSmartBundlePayload = buildAiStudioPromptExport({
      urls: refUrls,
      mode: "ref_bundle",
      question: qRaw || "Summarize top matching items",
    });

    banner.classList.remove("hidden");
    banner.className = "bundle-banner";
    banner.innerHTML = `
      <div class="row">
        <div>
          <div class="title">Smart Reference Bundle (${refUrls.length} URLs)</div>
          <div class="meta tabular" style="color:var(--ok-text);">
            <strong>${patUrls.length}</strong> Pattern Analysis + <strong>${refUrls.length - patUrls.length}</strong> Matching Parts
          </div>
        </div>
        <div class="btns">
          <button type="button" class="good-btn" id="copySmartBundleBtn">Copy ${refUrls.length} URLs</button>
        </div>
      </div>`;
    document.getElementById("copySmartBundleBtn").onclick = ev => copyText(lastSmartBundlePayload, ev.target);
  } else {
    banner.classList.add("hidden");
  }

  const graphAddedTotal = graphTopicSet.size + graphGenSet.size;
  const qbatStatusBit = searchQbatMeta?.active && searchQbatMeta.features?.valid
    ? ` · QBAT ${searchQbatMeta.modeUsed} (D1/σ ${searchQbatMeta.features.ambiguityRatio.toFixed(2)})`
    : "";
  st.textContent = embedErrMsg
    ? `${embedErrMsg}${qbatStatusBit}`
    : (
        queryVecs
          ? `MUVERA Stage 1 (${targetTopics.length} topic shards${graphAddedTotal ? `, ${graphAddedTotal} via 1-hop graph` : ""}) + SiftMax (${siftBatch.stats.refined} refined · ${siftBatch.stats.pruned} pruned) + RRF (${candidates.length} matches)${filterInfo.used ? ` · Final filter: ${filterInfo.model}@HIGH` : ""}${qbatStatusBit}`
          : `BM25F across ${targetTopics.length} topic shard(s)${graphAddedTotal ? ` (+${graphAddedTotal} 1-hop graph)` : ""} · ${candidates.length} matches${qbatStatusBit} — tap Deep Search for SiftMax Chamfer`
      );

  root.innerHTML = "";
  if (!qRaw && !queryVecs && (DATA.sidx_shards || []).length) {
    const shBox = document.createElement("div");
    shBox.className = "card";
    shBox.innerHTML = `<div class="title">AI-Side Catalogs (&lt;=28 KB, Direct URLs)</div><div class="meta">Let external AI models select URLs in Turn 1 (2-Branch Cognitive Routing):</div><div class="parts"></div>`;
    const pWrap = shBox.querySelector(".parts");
    DATA.sidx_shards.forEach(sh => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "batch-btn";
      b.textContent = `${sh.label} (${sh.range}, ${sh.kb}KB)`;
      b.onclick = () => copyText(buildAiStudioPromptExport({ urls: [sh.url], mode: "sidx", question: qRaw }), b);
      pWrap.appendChild(b);
    });
    root.appendChild(shBox);
  }

  if (!candidates.length) {
    root.innerHTML += `<div class="card"><div class="meta">No matching parts or chapters found.</div></div>`;
    return;
  }

  const packTextCache = window.__kbPackTextCache || (window.__kbPackTextCache = {});
  async function loadPackText(rawUrl) {
    if (packTextCache[rawUrl]) return packTextCache[rawUrl];
    const tryUrls = buildPackFetchUrls(rawUrl, {
      b2BaseUrl: DATA.b2_base_url || "",
      locationProtocol: window.location.protocol,
      hostname: window.location.hostname,
      resolveSiteUrl,
    });
    for (const u of tryUrls) {
      try {
        const resp = await fetch(u);
        if (resp.ok) {
          const txt = await resp.text();
          packTextCache[rawUrl] = txt;
          return txt;
        }
      } catch {}
    }
    return "";
  }

  const cduByUrl = new Map();
  searchCdus.forEach(u => {
    if (!u.isCoherentUnit) return;
    u.urls.forEach(url => cduByUrl.set(url, u));
  });

  if (searchConflicts.length) {
    const cBanner = document.createElement("div");
    cBanner.className = "conflict-banner";
    cBanner.innerHTML = `
      <div class="title" style="color:var(--warn-text);">Cross-Source Evidence Divergence (${searchConflicts.length})</div>
      <div class="meta">Different study sources quote distinct figures for related conditions — verify date/scope before locking an answer:</div>
      ${searchConflicts.map(cf => `<div class="conflict-item"><span class="meta-tag warn">${escapeHtml(cf.topicLabel)}</span> · ${escapeHtml(cf.recencyNote)}</div>`).join("")}`;
    root.appendChild(cBanner);
  }

  if (qTokObj.origTokens.length) {
    const topDirectQs = [];
    const seenDirect = new Set();
    candidates.slice(0, 12).forEach(({ it, matchedQs }) => {
      (matchedQs || []).slice(0, 4).forEach(mq => {
        if (seenDirect.has(mq.q)) return;
        seenDirect.add(mq.q);
        topDirectQs.push({ mq, it });
      });
    });
    topDirectQs.sort((a, b) => b.mq.sc - a.mq.sc || b.mq.matched - a.mq.matched);
    if (topDirectQs.length) {
      const qPanel = document.createElement("div");
      qPanel.className = "card";
      qPanel.style.borderColor = "var(--ok)";
      qPanel.innerHTML = `<div class="title">Exact Question Matches (${Math.min(8, topDirectQs.length)})</div><div class="q-hit-box"></div>`;
      const qBox = qPanel.querySelector(".q-hit-box");
      topDirectQs.slice(0, 8).forEach(({ mq, it }) => {
        const row = document.createElement("div");
        row.className = "q-hit-item";
        row.innerHTML = `<div><div>${highlightTermsHtml(mq.q, qTokObj.origTokens)}</div><div class="meta" style="margin-top:2px;">${escapeHtml(it.title)}</div></div><div class="btns"><button type="button" class="q-copy-btn">Copy Q</button><button type="button" class="q-copy-btn copy-btn">Copy URL</button><button type="button" class="q-copy-btn q-card-btn">+ Card</button></div>`;
        const [cqBtn, cuBtn, ccBtn] = row.querySelectorAll("button");
        cqBtn.onclick = () => copyText(mq.q, cqBtn);
        cuBtn.onclick = () => copyText(it.url + "\n\n" + PROMPT_LINE + "\nQuestion: " + mq.q, cuBtn);
        if (ccBtn) {
          ccBtn.onclick = () => {
            const spl = splitMatchedQuestionForCard(mq.q);
            const card = {
              id: `kbfc-q-${stableShortHash(`${it.url}::${mq.q}`)}`,
              type: it.outcome === "WEAK" ? "mistake" : "trap",
              typeLabel: "KB Practice Q",
              subject: it.subject || "general",
              subjectLabel: subjectLabel(it.subject || "general"),
              topic: it.title || "Exam Drill",
              topicKey: it.topic_key || "",
              front: `Exam Drill (${it.title || "KB"}): ${spl.front}`,
              hint: it.summary ? it.summary.slice(0, 100) : "Recall exam trigger",
              back: spl.back || "Answer: Review source.",
              trigger: spl.back || "",
              provenance: `[${it.title || "KB Search"}]`,
              url: it.url || "",
            };
            const added = appendQuizFlashcardsToStudio([card]);
            flashBtn(ccBtn, added > 0 ? "Added ✓" : "In Studio ✓");
          };
        }
        qBox.appendChild(row);
      });
      root.appendChild(qPanel);
    }
  }

  const pinSet = loadPinnedSourceIds();
  const fullCatalog = getFullLibraryCatalog();

  candidates.slice(0, 30).forEach(({ it, chamfer, hits, matchedQs, vecReason, llmVerified, viaGraph, graphReason, spikeFlagged }, candIdx) => {
    const isSel = selectedExtraUrls.has(it.url);
    const cduInfo = cduByUrl.get(it.url);
    const pinTarget = resolveLibraryPinTargetForKbResult(it, fullCatalog);
    const isPinned = pinSet.has(pinTarget.id);
    const card = document.createElement("div");
    card.className = "card" + (isSel ? " selected" : "");
    const kbStr = it.kb ? ` · ${it.kb} KB` : "";
    const trStr = it.turn_range ? ` · ${it.turn_range}` : "";
    const metaParts = [
      `<span class="meta-tag accent">${escapeHtml(it.subject)}</span>`,
      `<span class="meta-tag">${escapeHtml(it.kind)}</span>`,
      it.outcome ? `<span class="meta-tag">${escapeHtml(it.outcome)}</span>` : "",
      cduInfo ? `<span class="meta-tag accent" title="Adjacent chapter parts form a Coherent Document Unit">CDU p${cduInfo.partRange[0]}–${cduInfo.partRange[1]}</span>` : "",
      viaGraph ? `<span class="meta-tag accent" title="${escapeHtml(graphReason || "1-hop semantic graph expansion")}">1-hop graph</span>` : "",
      llmVerified ? `<span class="meta-tag hit">Flash-Lite Verified</span>` : "",
      vecReason ? `<span class="meta-tag hit">${escapeHtml(vecReason)} (${chamfer.toFixed(2)})</span>` : "",
      spikeFlagged ? `<span class="meta-tag warn">Spike-safe</span>` : "",
      ...(hits || []).slice(0, 2).map(h => `<span class="meta-tag hit">${escapeHtml(h)}</span>`),
    ].filter(Boolean).join(`<span class="meta-sep">·</span>`);

    const previewLine = it.hooks && it.hooks.length
      ? it.hooks.slice(0, 2).join(" | ")
      : it.sections && it.sections.length
        ? it.sections.slice(0, 3).join(" · ")
        : (it.summary || "").slice(0, 170);

    card.innerHTML = `
      <div class="row">
        <div style="min-width:0;flex:1;">
          <div class="title">${escapeHtml(it.title)}</div>
          <div class="meta tabular">${metaParts}${it.date ? ` · ${escapeHtml(it.date)}` : ""}${trStr}${kbStr}</div>
          <div class="meta">${escapeHtml(previewLine)}</div>
        </div>
        <div class="btns">
          <button type="button" class="copy-btn">Copy</button>
          <button type="button" class="idx-btn copy-btn">+Related</button>
          <button type="button">Context</button>
          <button type="button" class="batch-btn pin-kb-btn${isPinned ? " pinned" : ""}" aria-pressed="${isPinned ? "true" : "false"}">${isPinned ? "Pinned ✓" : "Pin"}</button>
          <button type="button" class="batch-btn">Ask Tutor</button>
          <button type="button" class="batch-btn search-add-card-btn">+ Card</button>
          <button type="button" class="sel-btn ${isSel ? "on" : ""}">${isSel ? "✓ Added" : "+ Mix"}</button>
        </div>
      </div>`;

    if (matchedQs && matchedQs.length) {
      const qBox = document.createElement("div");
      qBox.className = "q-hit-box";
      matchedQs.slice(0, 3).forEach(mq => {
        const qi = document.createElement("div");
        qi.className = "q-hit-item";
        qi.innerHTML = `<span>${highlightTermsHtml(mq.q, qTokObj.origTokens)}</span><div class="btns"><button type="button" class="q-copy-btn">Copy Q</button><button type="button" class="q-copy-btn q-card-btn">+ Card</button></div>`;
        const [cqBtn, ccBtn] = qi.querySelectorAll("button");
        cqBtn.onclick = ev => copyText(mq.q, ev.target);
        if (ccBtn) {
          ccBtn.onclick = () => {
            const spl = splitMatchedQuestionForCard(mq.q);
            const qCard = {
              id: `kbfc-q-${stableShortHash(`${it.url}::${mq.q}`)}`,
              type: it.outcome === "WEAK" ? "mistake" : "trap",
              typeLabel: "KB Practice Q",
              subject: it.subject || "general",
              subjectLabel: subjectLabel(it.subject || "general"),
              topic: it.title || "Exam Drill",
              topicKey: it.topic_key || "",
              front: `Exam Drill (${it.title || "KB"}): ${spl.front}`,
              hint: it.summary ? it.summary.slice(0, 100) : "Recall exam trigger",
              back: spl.back || "Answer: Review source.",
              trigger: spl.back || "",
              provenance: `[${it.title || "KB Search"}]`,
              url: it.url || "",
            };
            const added = appendQuizFlashcardsToStudio([qCard]);
            flashBtn(ccBtn, added > 0 ? "Added ✓" : "In Studio ✓");
          };
        }
        qBox.appendChild(qi);
      });
      if (matchedQs.length > 3) {
        const det = document.createElement("details");
        det.innerHTML = `<summary>Show +${matchedQs.length - 3} more matched question(s)</summary>`;
        matchedQs.slice(3).forEach(mq => {
          const qi = document.createElement("div");
          qi.className = "q-hit-item";
          qi.innerHTML = `<span>${highlightTermsHtml(mq.q, qTokObj.origTokens)}</span><div class="btns"><button type="button" class="q-copy-btn">Copy Q</button><button type="button" class="q-copy-btn q-card-btn">+ Card</button></div>`;
          const [cqBtn, ccBtn] = qi.querySelectorAll("button");
          cqBtn.onclick = ev => copyText(mq.q, ev.target);
          if (ccBtn) {
            ccBtn.onclick = () => {
              const spl = splitMatchedQuestionForCard(mq.q);
              const qCard = {
                id: `kbfc-q-${stableShortHash(`${it.url}::${mq.q}`)}`,
                type: it.outcome === "WEAK" ? "mistake" : "trap",
                typeLabel: "KB Practice Q",
                subject: it.subject || "general",
                subjectLabel: subjectLabel(it.subject || "general"),
                topic: it.title || "Exam Drill",
                topicKey: it.topic_key || "",
                front: `Exam Drill (${it.title || "KB"}): ${spl.front}`,
                hint: it.summary ? it.summary.slice(0, 100) : "Recall exam trigger",
                back: spl.back || "Answer: Review source.",
                trigger: spl.back || "",
                provenance: `[${it.title || "KB Search"}]`,
                url: it.url || "",
              };
              const added = appendQuizFlashcardsToStudio([qCard]);
              flashBtn(ccBtn, added > 0 ? "Added ✓" : "In Studio ✓");
            };
          }
          det.appendChild(qi);
        });
        qBox.appendChild(det);
      }
      card.appendChild(qBox);
    }

    const ctxBox = document.createElement("div");
    ctxBox.className = "ctx-box hidden";
    card.appendChild(ctxBox);

    async function showLiveContext(autoTrigger = false) {
      if (!autoTrigger && !ctxBox.classList.contains("hidden")) {
        ctxBox.classList.add("hidden");
        return;
      }
      ctxBox.classList.remove("hidden");
      ctxBox.textContent = "Loading exact passage...";
      const md = await loadPackText(it.url);
      if (mySeq !== searchSeq) return;
      if (!md) {
        if (autoTrigger) ctxBox.classList.add("hidden");
        else ctxBox.textContent = "Unable to load pack text (open via HTTP/GitHub Pages or copy URL above).";
        return;
      }
      const excerpts = extractPackExcerpts(md, qRaw || qTokObj.origTokens.join(" "), 5);
      if (!excerpts.length) {
        if (autoTrigger) ctxBox.classList.add("hidden");
        else ctxBox.textContent = md.slice(0, 1400);
        return;
      }
      ctxBox.innerHTML = excerpts
        .map(ex => `<div style="margin-bottom:8px;padding-bottom:6px;border-bottom:1px dashed var(--border);">${highlightTermsHtml(ex, qTokObj.origTokens)}</div>`)
        .join("");
    }

    const btns = card.querySelectorAll(".btns button");
    btns[0].onclick = () => copyText(it.url + "\n\n" + PROMPT_LINE, btns[0]);
    btns[1].onclick = () => {
      const urls = Array.from(new Set([it.url, ...(it.related || []).map(r => r.url)])).slice(0, MAX_URLS);
      copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, btns[1]);
    };
    btns[2].onclick = () => showLiveContext(false);
    btns[3].onclick = async () => {
      const cachedTxt = window.__kbPackTextCache?.[it.url] || "";
      await toggleKbResultPinInProject(it, { btnEl: btns[3], preloadedText: cachedTxt, pinLabel: "Pin" });
    };
    btns[4].onclick = () => {
      const prompt = buildSearchTutorSeedPrompt(it, {
        query: qRaw,
        matchedQuestions: matchedQs || [],
      });
      openProjectTutorWithSeed({
        prompt,
        topicScope: it.topic_key || "",
      });
    };
    btns[5].onclick = () => {
      const cards = buildKbRemediationFlashcards({
        results: [it],
        subject: it.subject || "all-study",
        maxCards: 3,
      });
      const added = appendQuizFlashcardsToStudio(cards);
      flashBtn(btns[5], added > 0 ? `+${added} Card(s) ✓` : "In Studio ✓");
    };
    btns[6].onclick = () => {
      if (selectedExtraUrls.has(it.url)) selectedExtraUrls.delete(it.url);
      else selectedExtraUrls.add(it.url);
      runHybridSearch(false);
      updateMixBar();
    };
    if (candIdx < 2 && (!matchedQs || !matchedQs.length) && (tokens.length > 0 || queryVecs)) {
      showLiveContext(true);
    }
    root.appendChild(card);
  });
}

async function fetchCatalogMarkdown(rawUrl) {
  const cache = window.__kbPackTextCache || (window.__kbPackTextCache = {});
  if (cache[rawUrl]) return cache[rawUrl];
  const tryUrls = buildPackFetchUrls(rawUrl, {
    b2BaseUrl: DATA.b2_base_url || "",
    locationProtocol: window.location.protocol,
    hostname: window.location.hostname,
    resolveSiteUrl,
  });
  for (const u of tryUrls) {
    try {
      const r = await fetch(u);
      if (r.ok) {
        const txt = await r.text();
        cache[rawUrl] = txt;
        return txt;
      }
    } catch {}
  }
  return "";
}

async function runAiStudioRouter() {
  if (searchDebounce) {
    clearTimeout(searchDebounce);
    searchDebounce = null;
  }
  const qRaw = activeDocQuery.trim();
  const st = document.getElementById("searchStatusLine");
  const banner = document.getElementById("smartBundleBanner");
  const btn = document.getElementById("aiStudioRouteBtn");
  if (btn) btn.disabled = true;
  aiStudioRouteInFlight = true;

  try {
    st.textContent = "Step 1: Running BM25F + MUVERA hybrid scan before AI Studio routing...";
    const browserKeys = loadBrowserKeyPool();
    await runHybridSearch(browserKeys.length > 0 && Boolean(qRaw));

    const allTopics = catalogObj?.topics || DATA.topics || [];
    const topTopicKey = activeSearchTopicKey || lastSearchCandidates[0]?.it?.topic_key || "";
    const leadTopic = topTopicKey ? (allTopics.find(t => t.topic_key === topTopicKey) || null) : null;

    if (!qRaw) {
      const sidxPayload = buildAiStudioPromptExport({ urls: [DATA.quick.sidx_root], mode: "sidx", question: "" });
      lastSmartBundlePayload = sidxPayload;
      banner.classList.remove("hidden");
      banner.className = "bundle-banner";
      banner.innerHTML = `
        <div class="row">
          <div>
            <div class="title">AI Studio 2-Branch Mini Search Catalog Ready</div>
            <div class="meta" style="color:var(--ok-text);">
              Type a question above for auto-routed URLs, or copy the 2-Branch Cognitive Catalog now to paste into Google AI Studio.
            </div>
          </div>
          <div class="btns">
            <button type="button" class="good-btn" id="copyAiStudioRouteBtn">Copy Catalog + Prompt</button>
          </div>
        </div>`;
      document.getElementById("copyAiStudioRouteBtn").onclick = ev => copyText(lastSmartBundlePayload, ev.target);
      st.textContent = "Ready for Google AI Studio (enter a question for targeted Flash-Lite @ HIGH URL selection).";
      return;
    }

    if (!browserKeys.length) {
      if (lastSmartBundlePayload) {
        const copyBtn = document.getElementById("copySmartBundleBtn");
        if (copyBtn) copyBtn.textContent = copyBtn.textContent.replace(/^Copy (\d+ URLs)$/, "Copy $1 for AI Studio");
      }
      st.textContent = "Add Gemini keys in Keys tab for Step-1 Flash-Lite @ HIGH catalog routing — offline BM25F AI Studio bundle ready above.";
      return;
    }

    const filterRoute = resolveRoleExecutionRoute(loadRoleRouting(), "filter");
    st.textContent = `Step 1: Routing sidx/root.md via ${filterRoute.primaryModel}@${filterRoute.thinkingLevel}...`;
    const rootText = await fetchCatalogMarkdown(DATA.quick.sidx_root);
    const subjHits = Array.from(
      new Set(lastSearchCandidates.slice(0, 6).map(c => c.it?.subject).filter(Boolean))
    );
    const matchedShards = (DATA.sidx_shards || [])
      .filter(sh => !subjHits.length || subjHits.includes(sh.subject))
      .slice(0, 2);
    const shardTexts = await Promise.all(
      matchedShards.map(async sh => ({
        label: sh.label,
        url: sh.url,
        text: await fetchCatalogMarkdown(sh.url),
      }))
    );

    const { prompt, responseSchema } = buildStep1AiStudioRouterPrompt({
      question: qRaw,
      rootCatalogText: rootText,
      shardTexts,
      candidateFallback: lastSearchCandidates,
      maxUrls: Math.min(14, MAX_URLS),
    });

    const res = await callBrowserGeminiGenerate({
      keys: browserKeys,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      requestedLevel: filterRoute.thinkingLevel,
      primaryModel: filterRoute.primaryModel,
      fallbackModels: filterRoute.fallbackModels,
      responseMimeType: "application/json",
      responseSchema,
    });

    let parsed = {};
    try {
      parsed = JSON.parse(res.text);
    } catch {
      parsed = { branch: "A", urls: extractUrlsFromRouterOutput(res.text, [], 14), reason: "Parsed router URLs" };
    }

    const validUrls = extractUrlsFromRouterOutput((parsed.urls || []).join("\n"), [], Math.min(14, MAX_URLS));
    if (!validUrls.length) {
      throw new Error("Router returned no valid catalog URLs");
    }

    const branch = String(parsed.branch || "A").toUpperCase().startsWith("B") ? "B" : "A";
    const mergedUrls = Array.from(
      new Set([
        ...(leadTopic?.l1_url ? [leadTopic.l1_url] : []),
        ...validUrls,
      ])
    ).slice(0, MAX_URLS);

    const cogOutcomes = Array.from(
      new Set(lastSearchCandidates.slice(0, 6).map(c => c.it?.outcome).filter(Boolean))
    ).join(", ");

    const routerMode = branch === "B" ? "drill" : (leadTopic ? "smart_bundle" : "ref_bundle");
    const exportTxt = branch === "B"
      ? mergedUrls.join("\n") + "\n\n" + TOPIC_INDEX_LINE + qRaw
      : buildAiStudioPromptExport({
          urls: mergedUrls,
          mode: routerMode,
          question: qRaw,
          topicTitle: leadTopic?.title || "",
          outcomesSummary: cogOutcomes,
        });

    lastSmartBundlePayload = exportTxt;
    banner.classList.remove("hidden");
    banner.className = "bundle-banner";
    banner.innerHTML = `
      <div class="row">
        <div>
          <div class="title">AI Studio Step-1 Route · Branch ${escapeHtml(branch)} (${mergedUrls.length} URLs)</div>
          <div class="meta tabular" style="color:var(--ok-text);">
            <strong>${escapeHtml(res.model || FINAL_FILTER_MODEL)}@${escapeHtml(res.thinkingLevel || FINAL_FILTER_LEVEL)}</strong>${parsed.reason ? ` · ${escapeHtml(parsed.reason)}` : ""}
          </div>
        </div>
        <div class="btns">
          <button type="button" class="good-btn" id="copyAiStudioRouteBtn">Copy ${mergedUrls.length} URLs for AI Studio</button>
        </div>
      </div>`;
    document.getElementById("copyAiStudioRouteBtn").onclick = ev => copyText(lastSmartBundlePayload, ev.target);
    st.textContent = `AI Studio Step-1 routed ${mergedUrls.length} URLs via ${res.model || FINAL_FILTER_MODEL}@${res.thinkingLevel || FINAL_FILTER_LEVEL} (Branch ${branch}).`;
  } catch (err) {
    st.textContent = `Step-1 Flash-Lite route fallback (${err?.message || "using offline BM25F"}): offline Smart Bundle ready above.`;
  } finally {
    aiStudioRouteInFlight = false;
    if (btn) btn.disabled = false;
  }
}

// =========================================================================
// Cross-Tab Search & Project Tutor Remediation Bridges
// =========================================================================
function openKbSearchWithQuery(query = "", { subject = "all-study", topicKey = "", runDeep = false } = {}) {
  if (searchDebounce) {
    clearTimeout(searchDebounce);
    searchDebounce = null;
  }
  activeDocQuery = String(query || "").trim();
  activeSearchSubj = subject || "all-study";
  activeSearchTopicKey = topicKey || "";
  const box = document.getElementById("docSearchBox");
  if (box) box.value = activeDocQuery;
  switchMode("search");
  if (runDeep && activeDocQuery) {
    setTimeout(() => void runHybridSearch(true), 60);
  }
}

async function openProjectTutorWithSeed({
  prompt = "",
  topicScope = "",
  preferArtifact = false,
  searchIntent = "",
  outcomeFilter = "",
  batchGoal = "",
  openBatch = false,
} = {}) {
  switchMode("tutor");
  const cleanPrompt = String(prompt || "").trim();
  const { threads, activeId } = getTutorThreadsState();
  let targetThread = openBatch
    ? (threads.find(t => t.role === "coordinator") || threads[0])
    : (threads.find(t => t.id === activeId) || threads[0]);
  if (targetThread && getRunningThreadIdSet(threads).has(targetThread.id)) {
    targetThread = threads.find(t => !getRunningThreadIdSet(threads).has(t.id)) || targetThread;
  }

  let resolvedScope = String(topicScope || "").trim();
  if (resolvedScope && !(DATA.topics || []).some(t => t.topic_key === resolvedScope)) {
    resolvedScope = "";
  }
  if (targetThread && resolvedScope) {
    targetThread.topicScope = resolvedScope;
    saveProjectThreads(threads, targetThread.id);
  } else if (targetThread) {
    saveProjectThreads(threads, targetThread.id);
  }

  tutorSeedRetrievalMeta = {
    intent: String(searchIntent || "").trim(),
    outcomeFilter: String(outcomeFilter || "").trim(),
  };

  if (openBatch) {
    tutorBatchOpen = true;
  }

  const scopeSel = document.getElementById("tutorTopicScope");
  if (scopeSel && resolvedScope) {
    scopeSel.value = resolvedScope;
  }
  const artCheck = document.getElementById("tutorArtifactModeCheck");
  if (artCheck && preferArtifact) {
    artCheck.checked = true;
  }
  const inputBox = document.getElementById("tutorInputBox");
  if (inputBox && !openBatch) {
    inputBox.value = cleanPrompt;
    inputBox.focus();
    inputBox.setSelectionRange(cleanPrompt.length, cleanPrompt.length);
  }
  renderTutorSidebar();
  renderTutorConversation();

  if (openBatch) {
    const batchBox = document.getElementById("tutorBatchInput");
    const cleanBatch = String(batchGoal || cleanPrompt || "").trim();
    if (batchBox && cleanBatch) {
      batchBox.value = cleanBatch;
      batchBox.focus();
    }
  }

  const retrievalSeed = cleanPrompt || String(batchGoal || "").trim();
  if (retrievalSeed) {
    tutorDynamicController.invalidate();
    await tutorDynamicController.onDraftChange(retrievalSeed, {
      topicScope: resolvedScope || getTutorTopicScopeValue(),
      pinSig: getTutorPinSignature(),
      intent: resolveActiveTutorRetrievalIntent(targetThread),
      outcomeFilter: tutorSeedRetrievalMeta.outcomeFilter,
      immediate: true,
    });
  }
}

// =========================================================================
// Semantic Clusters & Journey
// =========================================================================
function renderSemantic() {
  const root = document.getElementById("semanticRoot");
  root.innerHTML = "";
  const q = activeSemQuery.trim().toLowerCase();
  const clusters = (DATA.semantic_clusters || []).filter(c => {
    if (!q) return true;
    return c.label.toLowerCase().includes(q) ||
      c.subjects.join(" ").toLowerCase().includes(q) ||
      c.concepts.join(" ").toLowerCase().includes(q);
  });
  if (!clusters.length) {
    root.innerHTML = `<div class="card"><div class="title">No Cross-Topic Clusters Yet</div><div class="meta">Cross-URL clusters appear automatically once 2+ distinct study topics share semantic concepts or problem patterns.</div></div>`;
    return;
  }
  clusters.forEach(c => {
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="row">
        <div>
          <div class="title">${escapeHtml(c.label)}</div>
          <div class="meta tabular"><span class="meta-tag accent">${c.size} docs</span><span class="meta-sep">·</span>Folders: ${escapeHtml(c.subjects.join(", "))}<br>Concepts: ${escapeHtml(c.concepts.slice(0, 6).join(", "))}</div>
        </div>
        <div class="btns">
          <button type="button" class="batch-btn sem-search-btn">Search KB</button>
          <button type="button" class="idx-btn copy-btn sem-tutor-btn">Ask Tutor</button>
          <button type="button" class="copy-btn">Copy Cluster</button>
          <button type="button" class="batch-btn copy-btn">Copy Cluster+Sources</button>
        </div>
      </div>`;
    const searchBtn = card.querySelector(".sem-search-btn");
    const tutorBtn = card.querySelector(".sem-tutor-btn");
    const copyBtns = card.querySelectorAll(".copy-btn:not(.sem-tutor-btn)");
    searchBtn.onclick = () => {
      const qStr = normalizeSearchBridgeQuery(`${c.label} ${(c.concepts || []).slice(0, 4).join(" ")}`, 7) || c.label;
      const singleSubj = c.subjects?.length === 1 && ["maths", "reasoning", "english", "general-awareness"].includes(c.subjects[0])
        ? c.subjects[0]
        : "all-study";
      openKbSearchWithQuery(qStr, { subject: singleSubj });
    };
    tutorBtn.onclick = () => {
      openProjectTutorWithSeed({
        prompt: buildStudyRemediationPrompt({
          kind: "semantic_cluster",
          title: c.label,
          subject: (c.subjects || []).join(", "),
          concepts: c.concepts || [],
        }),
      });
    };
    copyBtns[0].onclick = () => copyText(c.url + "\n\n" + PROMPT_LINE, copyBtns[0]);
    copyBtns[1].onclick = () => {
      const cUrls = c.urls && c.urls.length ? c.urls : [c.url];
      const all = Array.from(new Set([...cUrls, ...(c.source_pack_urls || [])])).slice(0, MAX_URLS);
      copyText(all.join("\n") + "\n\n" + PROMPT_LINE, copyBtns[1]);
    };
    root.appendChild(card);
  });
}

function loadSavedTrackEntries() {
  try {
    const arr = JSON.parse(safeGet(SAVED_TRACKS_KEY, "[]"));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveTrackEntryToLocal(tagStr) {
  const fields = parseTrackTagFields(tagStr);
  const existing = loadSavedTrackEntries();
  if (existing.some(e => e.raw === tagStr)) return false;
  existing.unshift({
    raw: tagStr,
    date: todayIso(),
    subject: fields.subject,
    topic: fields.topic,
    platform: fields.platform || "Tutor",
    error: fields.error,
    action: fields.action,
    local: true,
  });
  safeSet(SAVED_TRACKS_KEY, JSON.stringify(existing.slice(0, 80)));
  if (typeof syncTrackTagToEdgeVault === "function") {
    void syncTrackTagToEdgeVault(tagStr);
  }
  return true;
}

function renderJourney() {
  const j = DATA.journey;
  const pack = getActiveDomainPack();
  const localTracks = loadSavedTrackEntries();
  const allMistakes = [...localTracks, ...(j.mistakes || [])];
  const topicCounts = {};
  (j.top_topics || []).forEach(([k, v]) => { topicCounts[k] = v; });
  localTracks.forEach(t => {
    const k = `${t.subject} -> ${t.topic}`;
    topicCounts[k] = (topicCounts[k] || 0) + 1;
  });
  const mergedTopTopics = Object.entries(topicCounts).sort((a, b) => b[1] - a[1]).slice(0, 14);

  const milestones = Array.isArray(pack.milestones) ? pack.milestones : [];
  const milestoneCardsHtml = milestones.length
    ? milestones
        .slice(0, 3)
        .map(m => `<div class="stat-card"><div class="stat-label">${escapeHtml(m.label)}</div><div class="stat-num">${computeMilestoneDays(m.targetDateIso)}d</div></div>`)
        .join("")
    : `<div class="stat-card"><div class="stat-label">Active Domain Pack</div><div class="stat-num" style="font-size:1.1rem;">${escapeHtml(pack.shortLabel || pack.name)}</div></div>
       <div class="stat-card"><div class="stat-label">Workspace Slots</div><div class="stat-num">${(pack.workspaceSlots || []).length}</div></div>`;

  const trackerLabel = pack.capabilities?.trackerLabel || "Tracked Mistakes";
  document.getElementById("journeyStats").innerHTML = `
    ${milestoneCardsHtml}
    <div class="stat-card"><div class="stat-label">Distilled Chats</div><div class="stat-num">${j.total_distilled}</div></div>
    <div class="stat-card"><div class="stat-label">${escapeHtml(trackerLabel)}</div><div class="stat-num">${allMistakes.length}</div></div>`;

  const wt = document.getElementById("weakTopicsBox");
  wt.innerHTML = mergedTopTopics.length
    ? `<div class="tabs" style="margin:0;">${mergedTopTopics
        .map(
          ([k, v]) =>
            `<button type="button" class="chip journey-weak-chip" data-topic="${escapeHtml(k)}" title="Search KB for ${escapeHtml(k)}">${escapeHtml(k)} (${v}x)</button>`
        )
        .join("")}</div>`
    : `<div class="meta">No [TRACK | ...] or implicit cognitive traps logged yet. Use Project Tutor, Studio Flashcards, or Daily Brief Quiz to capture [TRACK] entries.</div>`;

  wt.querySelectorAll(".journey-weak-chip").forEach(btn => {
    btn.onclick = () => {
      const topicRaw = btn.dataset.topic || "";
      const qStr = normalizeSearchBridgeQuery(topicRaw, 6) || topicRaw;
      openKbSearchWithQuery(qStr);
    };
  });

  const practiceWeakBtn = document.getElementById("journeyPracticeWeakBtn");
  if (practiceWeakBtn) {
    practiceWeakBtn.onclick = () => {
      const topEntry = mergedTopTopics[0]?.[0] || allMistakes[0]?.topic || "";
      const qStr = normalizeSearchBridgeQuery(topEntry, 6) || topEntry;
      studioSubMode = "flashcards";
      switchMode("studio", { backFrom: "journey" });
      if (typeof window.__runStudioKbFlashcardBuild === "function") {
        void window.__runStudioKbFlashcardBuild({
          queryText: qStr,
          subjSlug: "all-study",
          isWeakRadar: true,
        });
      }
    };
  }

  const dispatchWeakBtn = document.getElementById("journeyDispatchWeakBtn");
  if (dispatchWeakBtn) {
    dispatchWeakBtn.onclick = () => {
      const goal = buildWeakRadarDispatchGoal(mergedTopTopics, allMistakes, 3, getActiveDomainPack());
      void openProjectTutorWithSeed({
        batchGoal: goal,
        searchIntent: "studio_remediate",
        outcomeFilter: "WEAK",
        openBatch: true,
      });
    };
  }

  const mt = document.getElementById("mistakesTable");
  const mtCard = mt?.closest(".card");
  if (mtCard) {
    let localBar = document.getElementById("journeyLocalTracksBar");
    if (localTracks.length) {
      if (!localBar) {
        localBar = document.createElement("div");
        localBar.id = "journeyLocalTracksBar";
        localBar.className = "row";
        localBar.style.marginBottom = "8px";
        mtCard.insertBefore(localBar, mt);
      }
      localBar.innerHTML = `
        <span class="meta tabular">${localTracks.length} local [TRACK] entr${localTracks.length === 1 ? "y" : "ies"} saved in browser</span>
        <button type="button" class="batch-btn" id="journeyClearLocalTracksBtn">Clear Local [TRACK] (${localTracks.length})</button>`;
      const clearLocalBtn = document.getElementById("journeyClearLocalTracksBtn");
      if (clearLocalBtn) {
        clearLocalBtn.onclick = () => {
          safeSet(SAVED_TRACKS_KEY, "[]");
          renderJourney();
        };
      }
    } else if (localBar) {
      localBar.remove();
    }
  }

  mt.innerHTML = "<tr><th>Date</th><th>Subject / Topic</th><th>Error</th><th>Drill</th><th>Actions</th></tr>" +
    (allMistakes.length
      ? allMistakes.slice(0, 45).map((m, idx) =>
          `<tr>
            <td class="tabular">${escapeHtml(m.date)}${m.local ? ' <span class="meta-tag hit">LOCAL</span>' : ""}</td>
            <td><strong>${escapeHtml(m.subject)}</strong> · ${escapeHtml(m.topic)}</td>
            <td>${escapeHtml(m.error)}</td>
            <td>${escapeHtml(m.action)}</td>
            <td><div class="btns" style="gap:4px;">
              <button type="button" class="batch-btn journey-search-mistake" data-idx="${idx}">Search</button>
              <button type="button" class="idx-btn copy-btn journey-tutor-mistake" data-idx="${idx}">Drill</button>
              <button type="button" class="batch-btn journey-card-mistake" data-idx="${idx}">+ Card</button>
              ${m.local && m.raw ? `<button type="button" class="batch-btn journey-del-track" data-raw="${escapeHtml(m.raw)}" aria-label="Remove tracked entry">Remove</button>` : ""}
            </div></td>
          </tr>`
        ).join("")
      : "<tr><td colspan='5' class='meta'>Pending first tracked mistake.</td></tr>");

  mt.querySelectorAll(".journey-search-mistake").forEach(btn => {
    btn.onclick = () => {
      const m = allMistakes[Number(btn.dataset.idx)];
      if (!m) return;
      const qStr = normalizeSearchBridgeQuery(`${m.topic} ${m.error}`, 7) || m.topic;
      openKbSearchWithQuery(qStr);
    };
  });

  mt.querySelectorAll(".journey-tutor-mistake").forEach(btn => {
    btn.onclick = () => {
      const m = allMistakes[Number(btn.dataset.idx)];
      if (!m) return;
      const hay = `${m.subject} ${m.topic}`.toLowerCase();
      const matchedTopic = (DATA.topics || []).find(t => hay.includes(String(t.title || "").toLowerCase()));
      openProjectTutorWithSeed({
        prompt: buildStudyRemediationPrompt({
          kind: "weak_radar",
          title: m.topic,
          subject: m.subject,
          error: m.error,
          action: m.action,
        }),
        topicScope: matchedTopic?.topic_key || "",
        searchIntent: normalizeStudioSearchSubject(m.subject) === "general-awareness" ? "studio_verify_ga" : "studio_remediate",
        outcomeFilter: "WEAK",
      });
    };
  });

  mt.querySelectorAll(".journey-card-mistake").forEach(btn => {
    btn.onclick = () => {
      const m = allMistakes[Number(btn.dataset.idx)];
      if (!m) return;
      const card = buildMistakeRadarFlashcard(m);
      const added = appendQuizFlashcardsToStudio([card]);
      btn.classList.add("pinned");
      flashBtn(btn, added > 0 ? "Saved ✓" : "In Deck ✓");
    };
  });

  mt.querySelectorAll(".journey-del-track").forEach(btn => {
    btn.onclick = () => {
      const raw = btn.dataset.raw || "";
      const { nextEntries, removedEntry } = removeSavedTrackEntry(loadSavedTrackEntries(), raw);
      if (removedEntry) {
        safeSet(SAVED_TRACKS_KEY, JSON.stringify(nextEntries));
        renderJourney();
      }
    };
  });

  const mkt = document.getElementById("mocksTable");
  mkt.innerHTML = "<tr><th>Date</th><th>Platform</th><th>Exam</th><th>Score</th><th>%ile</th><th>Weakest</th></tr>" +
    (j.mocks.length
      ? j.mocks.slice(0, 30).map(m =>
          `<tr><td class="tabular">${escapeHtml(m.date)}</td><td>${escapeHtml(m.platform)}</td><td>${escapeHtml(m.exam)}</td><td class="tabular">${escapeHtml(m.score)}</td><td class="tabular">${escapeHtml(m.percentile)}</td><td>${escapeHtml(m.weakest_area)}</td></tr>`
        ).join("")
      : "<tr><td colspan='6' class='meta'>No mock scorecards logged yet.</td></tr>");
}

// =========================================================================
// Claude-Style Project Tutor, Instructions, Context & Artifacts Workspace
// =========================================================================
const DEFAULT_PROJECT_INST = cleanMentorProfileInstructions(DATA.mentor_profile_md || "");
const SEED_ARTIFACTS = buildSeedArtifacts({
  masteryDocs: DATA.mastery_docs || [],
  dailyBriefMd: DATA.daily_brief_md || "",
});

let tutorInited = false;
let tutorThreadsCache = null;
const tutorThreadAbortMap = new Map();
const tutorSideAbortMap = new Map();
let tutorActiveSources = [];
let tutorSeedRetrievalMeta = { intent: "", outcomeFilter: "" };

function resolveActiveTutorRetrievalIntent(thread = null) {
  if (tutorSeedRetrievalMeta.intent) return tutorSeedRetrievalMeta.intent;
  return thread?.role === "coordinator" ? "synth_verify" : "tutor";
}
let tutorActiveArtifactId = "";
let tutorArtifactMode = "preview"; // "preview" | "source" | "runner"
const sandboxRunRecordByCallId = new Map();
const sandboxAutoResolvingApprovalIds = new Set();
const SANDBOX_MODE_STORAGE_KEY = "aikb_sandbox_mode_v1";
function loadSandboxMode() {
  const raw = safeGet(SANDBOX_MODE_STORAGE_KEY, DEFAULT_SANDBOX_MODE);
  return normalizeSandboxMode(raw);
}
function saveSandboxMode(mode) {
  const clean = normalizeSandboxMode(mode);
  safeSet(SANDBOX_MODE_STORAGE_KEY, clean);
  return clean;
}

const initialPackSnippets = getPackSandboxSnippets(getActiveDomainPack());
const sandboxRunnerDraft = {
  artifactId: "",
  title: initialPackSnippets[0]?.title || SANDBOX_STARTER_SNIPPETS[0].title,
  language: initialPackSnippets[0]?.language || "python",
  code: initialPackSnippets[0]?.code || SANDBOX_STARTER_SNIPPETS[0].code,
  result: null,
  status: "idle", // "idle" | "loading" | "running" | "ready" | "error"
  statusText: "Idle · Cloud VM / Browser WASM",
  scratchFiles: [],
  storageMode: "opfs",
  loadedThreadId: "",
};
let tutorMobilePane = "chat";
let tutorOverviewFilter = "all"; // "all" | "active" | "resolved"
let tutorEditingNodeId = "";
let tutorPastingNodeId = "";
let tutorSideOpen = false;
let tutorBatchOpen = false;
let tutorSteerOpen = false;
let tutorRoutingOpen = false;
let tutorBtwEphemeral = safeGet(PROJECT_BTW_MODE_KEY, "0") === "1";
let tutorBgMode = safeGet(PROJECT_BG_MODE_KEY, "0") === "1";
const tutorBgPollMap = new Map();
let ephemeralSideMessages = [];
let activeSynthBatchId = "";
let tutorBackupNoticeTimer = null;
let tutorLibraryOpen = false;
let tutorLibNoteEditorOpen = false;
let tutorLibFilter = "all";
let tutorLibOrigin = "all";
let tutorLibQuery = "";
let tutorLibPreviewItemId = "";
let activeArtifactBridgeNonce = "";
let activeArtifactIframe = null;
let artifactQuizTimerHandle = null;
let mcpConnectors = [];
let mcpResources = [];
let mcpRuntimeMode = "express";
let mcpLoadedOnce = false;
let mcpAddOpen = false;
let mcpLoadError = "";
let mcpInspectedId = "";
let mcpInspectorTab = "security";
let mcpEvalReportsByServer = new Map();
let mcpEvalRunning = false;
let mcpRoutingConfig = normalizeEcosystemRoutingConfig();
let mcpRouteProbeResult = null;
let mcpAsyncTasks = [];
let tutorUndoEntry = null;
let tutorUndoTimer = null;

function clearTutorUndoBanner() {
  if (tutorUndoTimer) {
    clearTimeout(tutorUndoTimer);
    tutorUndoTimer = null;
  }
  tutorUndoEntry = null;
  const banner = document.getElementById("tutorUndoBanner");
  if (banner) {
    banner.classList.add("hidden");
    banner.innerHTML = "";
  }
}

function showTutorUndoBanner({ label, onUndo, durationMs = 18000 } = {}) {
  const banner = document.getElementById("tutorUndoBanner");
  if (!banner || !label || typeof onUndo !== "function") return;
  if (tutorUndoTimer) {
    clearTimeout(tutorUndoTimer);
    tutorUndoTimer = null;
  }
  tutorUndoEntry = { label, onUndo };
  banner.classList.remove("hidden");
  banner.innerHTML = "";

  const textEl = document.createElement("span");
  textEl.textContent = label;
  const btns = document.createElement("div");
  btns.className = "btns";

  const undoBtn = document.createElement("button");
  undoBtn.type = "button";
  undoBtn.className = "primary-btn";
  undoBtn.id = "tutorUndoActionBtn";
  undoBtn.textContent = "Undo";
  undoBtn.onclick = () => {
    const fn = tutorUndoEntry?.onUndo;
    clearTutorUndoBanner();
    if (typeof fn === "function") fn();
  };

  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "batch-btn";
  dismissBtn.id = "tutorUndoDismissBtn";
  dismissBtn.textContent = "Dismiss";
  dismissBtn.onclick = () => clearTutorUndoBanner();

  btns.appendChild(undoBtn);
  btns.appendChild(dismissBtn);
  banner.appendChild(textEl);
  banner.appendChild(btns);

  if (durationMs > 0) {
    tutorUndoTimer = setTimeout(() => {
      clearTutorUndoBanner();
    }, durationMs);
  }
}

// Phase 8: Cloudflare Edge Cloud Sync, WebSocket, Pinning, Alerts, Reminders, Share & Split View
const LOCAL_NOTIFS_KEY = "ai_kb_local_notifications_v1";
const LOCAL_REMINDERS_KEY = "ai_kb_local_reminders_v1";
let edgeWorkspaceToken = ""; // Optional Worker bearer only (in-memory, never stored in Web Storage)
let edgeWorkspaceUnlocked = false;
let edgeAuthState = {
  checked: false,
  authenticated: false,
  method: "",
  needsBootstrap: true,
  passkeyCount: 0,
  expiresAtMs: 0,
  runtime: "express",
};
let edgePasskeys = [];
let edgeRoutines = [];
let edgeOutboxItems = [];
let edgeFollowups = [];
let edgeLocalNodeState = { node: null, lease: null };
let tasksFollowupFormOpen = false;
let edgeQuotaSummary = null;
let edgePushSubscribed = false;
let authModalOpen = false;
let edgeRevision = 0;
const edgeClientId = makeThreadUid("client");
let edgeWs = null;
let edgeWsStatus = "locked"; // "locked" | "connecting" | "live" | "offline" | "error"
let edgeWsPingTimer = null;
let edgeWsReconnectTimer = null;
let edgeWsReconnectDelay = 1500;
let edgeSyncTimer = null;
let edgeSyncInFlight = false;
let edgeSyncPending = false;
let edgeVaultConnected = false;
let edgeUseExpressRelay = false;
let suppressEdgeSync = false;
let tutorNotifOpen = false;
let tutorRemindOpen = false;
let tutorRemindPreset = "15m";
let tutorShareOpen = false;
let edgeLastShare = null;
let tutorSplitOpen = false;
let tutorSplitThreadId = "";
let edgeNotifications = loadLocalNotifications();
let edgeReminders = loadLocalReminders();
const localReminderTimerMap = new Map();

function isEdgeAuthActive() {
  return Boolean(edgeWorkspaceUnlocked);
}

let tutorBriefOpen = false;
let workspaceMorningBriefState = { loading: false, error: "", payload: null };

function updateTopbarAuthBadge() {
  const btn = document.getElementById("topbarAuthBtn");
  if (!btn) return;
  const pack = getActiveDomainPack();
  const statuses = getWorkspaceSlotStatuses({ pack });
  const activeWsCount = statuses.filter(s => s.connected).length;
  const totalSlots = statuses.length;
  const wsSuffix = activeWsCount > 0 ? ` · ${activeWsCount} WS` : "";
  if (edgeWorkspaceUnlocked) {
    btn.textContent = `Synced${wsSuffix}`;
    btn.classList.add("good-btn");
    btn.classList.remove("batch-btn");
    btn.title = `Workspace signed in (${edgeAuthState.method || "session"}) · ${activeWsCount}/${totalSlots} Google accounts connected (${pack.shortLabel || pack.name})`;
  } else {
    btn.textContent = activeWsCount > 0 ? `Sign In (${activeWsCount} WS)` : "Sign In";
    btn.classList.add("batch-btn");
    btn.classList.remove("good-btn");
    btn.title = `Sign in or connect your ${totalSlots} ${pack.shortLabel || pack.name} Google Workspace account${totalSlots === 1 ? "" : "s"}`;
  }
}

function loadLocalNotifications() {
  try {
    const arr = JSON.parse(safeGet(LOCAL_NOTIFS_KEY, "[]"));
    return Array.isArray(arr) ? arr.slice(0, 40) : [];
  } catch {
    return [];
  }
}

function saveLocalNotifications(list) {
  const clean = (Array.isArray(list) ? list : []).slice(0, 40);
  edgeNotifications = clean;
  if (!edgeWorkspaceUnlocked) {
    safeSet(LOCAL_NOTIFS_KEY, JSON.stringify(clean));
  }
  return clean;
}

function loadLocalReminders() {
  try {
    const arr = JSON.parse(safeGet(LOCAL_REMINDERS_KEY, "[]"));
    return Array.isArray(arr) ? arr.slice(0, 20) : [];
  } catch {
    return [];
  }
}

function saveLocalReminders(list) {
  const clean = (Array.isArray(list) ? list : []).slice(0, 20);
  edgeReminders = clean;
  if (!edgeWorkspaceUnlocked) {
    safeSet(LOCAL_REMINDERS_KEY, JSON.stringify(clean));
  }
  return clean;
}

function loadEdgeRelayUrl() {
  return normalizeEdgeRelayUrl(safeGet(PROJECT_EDGE_RELAY_KEY, ""));
}

function saveEdgeRelayUrl(rawUrl) {
  edgeUseExpressRelay = false;
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    safeDel(PROJECT_EDGE_RELAY_KEY);
    return { ok: true, url: "" };
  }
  const clean = normalizeEdgeRelayUrl(trimmed);
  if (!clean) {
    return { ok: false, error: "Enter a valid https:// Cloudflare Worker URL (or http://localhost for local dev)." };
  }
  safeSet(PROJECT_EDGE_RELAY_KEY, clean);
  return { ok: true, url: clean };
}

function getEdgeEndpoints(preferredRelay = "") {
  return resolveEdgeApiEndpoints(preferredRelay || loadEdgeRelayUrl(), window.location.origin);
}

function buildDuetApiPaths(origin, isLocalExpress = false) {
  const base = isLocalExpress ? resolveSiteUrl("api/edge").replace(/\/+$/, "") : `${origin}/api/edge`;
  const jobsUrl = isLocalExpress ? resolveSiteUrl("api/project/jobs") : `${origin}/api/edge/jobs`;
  const wsOrigin = origin.replace(/^http/i, "ws");
  const basePath = isLocalExpress ? new URL(base, origin).pathname.replace(/\/+$/, "") : "/api/edge";
  return {
    origin,
    isLocalExpress,
    authStatusUrl: `${base}/auth/status`,
    authBootstrapUrl: `${base}/auth/bootstrap`,
    authLoginUrl: `${base}/auth/login`,
    authLogoutUrl: `${base}/auth/logout`,
    passkeysUrl: `${base}/auth/passkeys`,
    passkeyDeleteUrl: id => `${base}/auth/passkeys/${encodeURIComponent(id)}`,
    passkeyLoginOptsUrl: `${base}/auth/passkey/login-options`,
    passkeyLoginVerifyUrl: `${base}/auth/passkey/login-verify`,
    passkeyRegOptsUrl: `${base}/auth/passkey/register-options`,
    passkeyRegVerifyUrl: `${base}/auth/passkey/register-verify`,
    wsTicketUrl: `${base}/ws-ticket`,
    wsUrl: (ticket, clientId = "") => {
      const qs = new URLSearchParams({ ticket: String(ticket || "") });
      if (clientId) qs.set("clientId", String(clientId));
      return `${wsOrigin}${basePath}/ws?${qs.toString()}`;
    },
    stateUrl: `${base}/state`,
    syncUrl: `${base}/sync`,
    pinThreadUrl: id => `${base}/threads/${encodeURIComponent(id)}/pin`,
    notificationsReadUrl: `${base}/notifications/read`,
    remindersUrl: `${base}/reminders`,
    reminderDeleteUrl: id => `${base}/reminders/${encodeURIComponent(id)}`,
    routinesUrl: `${base}/routines`,
    routineItemUrl: id => `${base}/routines/${encodeURIComponent(id)}`,
    routineRunUrl: id => `${base}/routines/${encodeURIComponent(id)}/run`,
    webhookUrl: id => `${base}/webhooks/${encodeURIComponent(id)}`,
    outboxUrl: `${base}/outbox`,
    outboxReadUrl: id => `${base}/outbox/${encodeURIComponent(id)}/read`,
    outboxDismissUrl: id => `${base}/outbox/${encodeURIComponent(id)}/dismiss`,
    outboxClearUrl: `${base}/outbox/clear`,
    followupsUrl: `${base}/followups`,
    followupDeleteUrl: id => `${base}/followups/${encodeURIComponent(id)}`,
    proactiveUrl: `${base}/proactive`,
    proactiveIntentionsUrl: `${base}/proactive/intentions`,
    proactiveIntentionDeleteUrl: id => `${base}/proactive/intentions/${encodeURIComponent(id)}`,
    proactiveFeedbackUrl: `${base}/proactive/feedback`,
    proactiveReplayUrl: `${base}/proactive/replay`,
    proactiveEvaluateUrl: `${base}/proactive/evaluate`,
    standingRulesUrl: `${base}/standing-rules`,
    standingRuleItemUrl: id => `${base}/standing-rules/${encodeURIComponent(id)}`,
    standingRulesEvaluateUrl: `${base}/standing-rules/evaluate`,
    domainPacksUrl: `${base}/domain-packs`,
    domainPackActiveUrl: `${base}/domain-packs/active`,
    domainPackItemUrl: id => `${base}/domain-packs/${encodeURIComponent(id)}`,
    domainPackImportUrl: `${base}/domain-packs/import`,
    nodeStatusUrl: `${base}/node/status`,
    nodePairUrl: `${base}/node/pair`,
    nodeRenewUrl: `${base}/node/renew-lease`,
    nodeRevokeUrl: `${base}/node/revoke`,
    nodeValidateUrl: `${base}/node/validate-command`,
    pushVapidUrl: `${base}/push/vapid-public-key`,
    pushSubscribeUrl: `${base}/push/subscribe`,
    pushUnsubscribeUrl: `${base}/push/unsubscribe`,
    pushTestUrl: `${base}/push/test`,
    scheduleDigestUrl: isLocalExpress ? `${base}/workspace/schedule-digest` : "",
    edgeJobsListUrl: isLocalExpress ? `${base}/jobs` : jobsUrl,
    jobsUrl,
    runsUrl: isLocalExpress ? resolveSiteUrl("api/runs") : `${base}/runs`,
    runEventsUrl: id => (isLocalExpress ? `${resolveSiteUrl("api/runs")}/${encodeURIComponent(id)}/events` : `${base}/runs/${encodeURIComponent(id)}/events`),
    runCancelUrl: id => (isLocalExpress ? `${resolveSiteUrl("api/runs")}/${encodeURIComponent(id)}/cancel` : `${base}/runs/${encodeURIComponent(id)}/cancel`),
    quotaUrl: `${base}/quota`,
    jobResolveToolUrl: id => `${jobsUrl.replace(/\/+$/, "")}/${encodeURIComponent(id)}/resolve-tool`,
    jobResumeUrl: id => `${jobsUrl.replace(/\/+$/, "")}/${encodeURIComponent(id)}/resume`,
    browserTakeoverUrl: (sub = "") => {
      const root = isLocalExpress ? resolveSiteUrl("api/browser/takeover").replace(/\/+$/, "") : `${origin}/api/browser/takeover`;
      return sub ? `${root}/${String(sub).replace(/^\/+/, "")}` : root;
    },
  };
}

function getUnifiedEdgeEndpoints(preferredRelay = "") {
  const remote = getEdgeEndpoints(preferredRelay);
  if (remote) {
    return { ...remote, ...buildDuetApiPaths(remote.origin, false), autoDetected: remote.autoDetected };
  }
  if (window.location.protocol !== "file:") {
    return {
      autoDetected: false,
      sharesUrl: "",
      shareDeleteUrl: null,
      vaultSnapshotUrl: "",
      vaultNotesUrl: "",
      vaultTracksUrl: "",
      ...buildDuetApiPaths(window.location.origin, true),
    };
  }
  return null;
}

function edgeAuthHeaders(extra = {}) {
  const headers = { ...extra };
  if (edgeWorkspaceToken) {
    headers.Authorization = `Bearer ${edgeWorkspaceToken}`;
  }
  return headers;
}

function withWorkspaceHeaders(extra = {}) {
  const headers = { ...extra };
  Object.assign(headers, buildWorkspaceTokenHeader({ pack: getActiveDomainPack() }));
  return headers;
}

function edgeWorkspaceHeaders(extra = {}) {
  return edgeAuthHeaders(withWorkspaceHeaders(extra));
}

function resolveWorkspaceApiUrl(kind) {
  const remote = getEdgeEndpoints();
  const useRemoteWorker = Boolean(remote && !remote.isLocalExpress && edgeWorkspaceUnlocked && remote.origin);
  if (kind === "proxy") {
    return useRemoteWorker ? `${remote.origin}/api/edge/workspace/proxy` : resolveSiteUrl("api/workspace/proxy");
  }
  if (kind === "morning-brief") {
    return useRemoteWorker ? `${remote.origin}/api/edge/workspace/morning-brief` : resolveSiteUrl("api/workspace/morning-brief");
  }
  if (kind === "schedule-digest") {
    return useRemoteWorker ? `${remote.origin}/api/edge/workspace/schedule-digest` : resolveSiteUrl("api/edge/workspace/schedule-digest");
  }
  if (kind === "sandbox-files") {
    return useRemoteWorker ? `${remote.origin}/api/edge/workspace/files` : resolveSiteUrl("api/sandbox/files");
  }
  if (kind === "sandbox-file") {
    return useRemoteWorker ? `${remote.origin}/api/edge/workspace/file` : resolveSiteUrl("api/sandbox/file");
  }
  if (kind === "sandbox-write") {
    return useRemoteWorker ? `${remote.origin}/api/edge/workspace/write` : resolveSiteUrl("api/sandbox/write");
  }
  if (kind === "sandbox-run") {
    return useRemoteWorker ? `${remote.origin}/api/edge/workspace/run` : resolveSiteUrl("api/sandbox/run");
  }
  if (kind === "sandbox-snapshot") {
    return useRemoteWorker ? `${remote.origin}/api/edge/workspace/snapshot` : resolveSiteUrl("api/sandbox/snapshot");
  }
  if (kind === "runs") {
    return useRemoteWorker ? `${remote.origin}/api/edge/runs` : resolveSiteUrl("api/runs");
  }
  if (kind === "web-extract") {
    return useRemoteWorker ? `${remote.origin}/api/edge/web/extract` : resolveSiteUrl("api/browser/run");
  }
  if (kind === "web-preview") {
    return useRemoteWorker ? `${remote.origin}/api/edge/web/preview` : resolveSiteUrl("api/browser/preview");
  }
  if (kind === "web-step") {
    return resolveSiteUrl("api/browser/step");
  }
  return resolveSiteUrl("api/workspace/proxy");
}

function isRemoteWorkersDevFetch(urlStr) {
  try {
    const parsed = new URL(urlStr, window.location.href);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.endsWith(".workers.dev") &&
      parsed.origin !== window.location.origin
    );
  } catch {
    return false;
  }
}

async function edgeRelayAwareFetch(url, opts = {}) {
  const canTryExpressRelay =
    window.location.protocol !== "file:" &&
    !window.location.hostname.endsWith(".workers.dev") &&
    isRemoteWorkersDevFetch(url);

  const callExpressRelay = async () => {
    const relayResp = await fetch(resolveSiteUrl("api/edge-relay"), {
      method: "POST",
      cache: "no-store",
      signal: opts.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        method: opts.method || "GET",
        headers: opts.headers || {},
        body: opts.body ?? null,
      }),
    });
    if (relayResp.status === 404) {
      return null;
    }
    edgeUseExpressRelay = true;
    return relayResp;
  };

  if (canTryExpressRelay && edgeUseExpressRelay) {
    const rel = await callExpressRelay();
    if (rel) return rel;
  }

  try {
    const useCreds = opts.credentials || (canTryExpressRelay ? "omit" : "same-origin");
    return await fetch(url, { ...opts, credentials: useCreds, cache: "no-store" });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    if (canTryExpressRelay) {
      try {
        const rel = await callExpressRelay();
        if (rel) return rel;
      } catch (relayErr) {
        if (relayErr?.name === "AbortError") throw relayErr;
      }
    }
    const targetOrigin = (() => {
      try { return new URL(url).origin; } catch { return url; }
    })();
    throw new Error(
      `Network / CORS error reaching ${targetOrigin}. Check the Worker URL or add ${window.location.origin} to ALLOWED_ORIGINS in Cloudflare Worker Settings.`
    );
  }
}

function resolveBackgroundJobEndpointBase(preferredRelay = "") {
  const explicitEndpoints = preferredRelay
    ? resolveEdgeApiEndpoints(preferredRelay, window.location.origin)
    : getEdgeEndpoints();
  if (explicitEndpoints?.jobsUrl) return explicitEndpoints.jobsUrl;
  if (window.location.protocol !== "file:" && (!serverProjectHealth.checked || serverProjectHealth.backgroundJobsAvailable || serverProjectHealth.serverAiAvailable)) {
    return resolveSiteUrl("api/project/jobs");
  }
  return "";
}

function getRunningThreadIdSet(threads = null) {
  const running = new Set([...tutorThreadAbortMap.keys(), ...tutorBgPollMap.keys()]);
  const list = Array.isArray(threads) ? threads : loadProjectThreads();
  for (const t of list) {
    if (isThreadBackgroundActive(t)) running.add(t.id);
  }
  return running;
}

function loadRoleRouting() {
  try {
    const raw = safeGet(PROJECT_ROLE_ROUTING_KEY, "");
    if (raw) return normalizeRoleRouting(JSON.parse(raw));
  } catch {}
  return normalizeRoleRouting(DEFAULT_ROLE_ROUTING);
}

function saveRoleRouting(nextRouting) {
  const normalized = normalizeRoleRouting(nextRouting);
  safeSet(PROJECT_ROLE_ROUTING_KEY, JSON.stringify(normalized));
  scheduleEdgeWorkspaceSync();
  return normalized;
}

let recentQbatSnapshots = [];
let lastSearchQbatMeta = null;

function loadQbatConfig() {
  try {
    const raw = safeGet(PROJECT_QBAT_CONFIG_KEY, "");
    if (raw) return normalizeQbatConfig(JSON.parse(raw));
  } catch {}
  return normalizeQbatConfig(DEFAULT_QBAT_CONFIG);
}

function saveQbatConfig(nextConfig) {
  const normalized = normalizeQbatConfig(nextConfig);
  safeSet(PROJECT_QBAT_CONFIG_KEY, JSON.stringify(normalized));
  return normalized;
}

function recordQbatTelemetrySnapshot(qbatObj) {
  if (!qbatObj?.features?.valid) return;
  const ratio = Number(qbatObj.features.ambiguityRatio);
  if (!Number.isFinite(ratio)) return;
  recentQbatSnapshots.push({
    ambiguityRatio: ratio,
    modeUsed: qbatObj.modeUsed || "consistency",
    role: qbatObj.role || "search",
    predictedBudget: Number(qbatObj.prediction?.predictedBudget || 0),
    ts: Date.now(),
  });
  if (recentQbatSnapshots.length > 24) {
    recentQbatSnapshots = recentQbatSnapshots.slice(-24);
  }
  renderQbatControlsUI();
}

function renderQbatControlsUI() {
  const cfg = loadQbatConfig();

  document.querySelectorAll("[data-qbat-mode]").forEach(btn => {
    const isActive = btn.dataset.qbatMode === cfg.mode;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", isActive ? "true" : "false");
  });

  const recallSel = document.getElementById("qbatTargetRecallSelect");
  if (recallSel) {
    const targetStr = cfg.targetRecall.toFixed(2);
    if (Array.from(recallSel.options).some(o => o.value === targetStr)) {
      recallSel.value = targetStr;
    }
  }

  const formulaEl = document.getElementById("qbatFormulaSummary");
  if (formulaEl) {
    const p = cfg.profiles.performance;
    const c = cfg.profiles.consistency;
    formulaEl.textContent = `Perf: ${p.a.toFixed(2)} + ${p.b.toFixed(2)}·(D1/σ)^${p.c.toFixed(2)} · Cons: ${c.a.toFixed(2)} + ${c.b.toFixed(2)}·(D1/σ)^${c.c.toFixed(2)}`;
  }

  const driftEl = document.getElementById("qbatDriftStatus");
  if (driftEl) {
    const drift = evaluateQbatDrift(recentQbatSnapshots, cfg.driftBaseline, cfg.driftThreshold);
    if (drift.evaluated && drift.driftDetected) {
      driftEl.className = "meta warn-txt tabular";
      driftEl.textContent = `Drift alert (+${Math.round(drift.relativeShift * 100)}% D1/σ shift) · Recalibrate recommended`;
    } else if (cfg.baselineComparison) {
      driftEl.className = "meta ok-txt tabular";
      const driftNote = drift.evaluated
        ? `Drift ${(drift.relativeShift * 100).toFixed(1)}% OK`
        : `Sampling (${recentQbatSnapshots.length}/4)`;
      driftEl.textContent = `Calibrated (${cfg.sampleCount} queries · Target ${cfg.targetRecall.toFixed(2)}) · ${driftNote}`;
    } else {
      driftEl.className = "meta tabular";
      driftEl.textContent = "Nominal · Ready for 48-query DP sample calibration";
    }
  }

  const tableWrap = document.getElementById("qbatCalibrationTableWrap");
  if (tableWrap) {
    const comp = cfg.baselineComparison;
    if (!comp) {
      tableWrap.innerHTML = `<div class="meta">Run sample calibration to solve Algorithm 1 DP budgets for Performance mode and per-query thresholds for Consistency mode against Static baselines.</div>`;
    } else {
      const perfDeltaStr = comp.perfBudgetReductionPct >= 0
        ? `-${comp.perfBudgetReductionPct}% budget`
        : `+${Math.abs(comp.perfBudgetReductionPct)}% budget`;
      const perfDeltaCls = comp.perfBudgetReductionPct >= 0 ? "num ok-txt" : "num warn-txt";
      const maeDeltaStr = comp.constMaeReductionPct >= 0
        ? `-${comp.constMaeReductionPct}% MAE`
        : `+${Math.abs(comp.constMaeReductionPct)}% MAE`;
      const constBudgetDeltaStr = comp.constBudgetReductionPct >= 0
        ? `-${comp.constBudgetReductionPct}% leaves`
        : `+${Math.abs(comp.constBudgetReductionPct)}% leaves`;
      const constDeltaCls = comp.constMaeReductionPct >= 0 ? "num ok-txt" : "num";
      tableWrap.innerHTML = `
        <table class="qbat-cal-table">
          <thead>
            <tr>
              <th>Policy</th>
              <th class="num">Avg Leaves</th>
              <th class="num">Avg Recall</th>
              <th class="num">Gain vs Static</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Static Baseline</td>
              <td class="num">${Number(comp.staticPerfBudget || 0).toFixed(2)}</td>
              <td class="num">${(Number(comp.staticPerfAvgRecall || 0) * 100).toFixed(1)}%</td>
              <td class="num">MAE ${(Number(comp.staticConstMae || 0) * 100).toFixed(2)}%</td>
            </tr>
            <tr>
              <td>QBAT Performance (DP)</td>
              <td class="num">${Number(comp.qbatPerfMeanBudget || 0).toFixed(2)}</td>
              <td class="num">${(Number(comp.qbatPerfAvgRecall || 0) * 100).toFixed(1)}%</td>
              <td class="${perfDeltaCls}">${escapeHtml(perfDeltaStr)}</td>
            </tr>
            <tr>
              <td>QBAT Consistency</td>
              <td class="num">${Number(comp.qbatConstMeanBudget || 0).toFixed(2)}</td>
              <td class="num">${(Number(comp.qbatConstAvgRecall || 0) * 100).toFixed(1)}%</td>
              <td class="${constDeltaCls}">${escapeHtml(`${maeDeltaStr} · ${constBudgetDeltaStr}`)}</td>
            </tr>
          </tbody>
        </table>`;
    }
  }

  const searchMetaEl = document.getElementById("qbatSearchHardnessMeta");
  if (searchMetaEl) {
    const searchPolicy = resolveQbatPolicyForRole(cfg, "search");
    const modeTitle = searchPolicy.modeUsed === "performance" ? "Performance" : "Consistency";
    const scopePrefix = cfg.mode === "auto" ? "Auto" : "Manual";
    if (lastSearchQbatMeta?.active && lastSearchQbatMeta.features?.valid) {
      const sb = lastSearchQbatMeta.searchBudget || {};
      searchMetaEl.textContent = `${scopePrefix} ${modeTitle} · D1/σ ${Number(lastSearchQbatMeta.features.ambiguityRatio).toFixed(2)} · Shards ${sb.minTopics || 3}–${sb.maxTopics || 12} · SiftMax ${sb.maxRefinements || 240}`;
    } else {
      searchMetaEl.textContent = `${scopePrefix} ${modeTitle} for search · D1/σ evaluated per query`;
    }
  }
}

function setEdgeAuthNotice(message = "", kind = "info") {
  const el = document.getElementById("tutorEdgeAuthNotice");
  if (!el) return;
  if (!message) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = message;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

function closeTopPopoversExcept(keep = "") {
  if (keep !== "routing") tutorRoutingOpen = false;
  if (keep !== "library") tutorLibraryOpen = false;
  if (keep !== "notif") tutorNotifOpen = false;
  if (keep !== "remind") tutorRemindOpen = false;
  if (keep !== "share") tutorShareOpen = false;
  if (keep !== "brief") tutorBriefOpen = false;
}

function renderTutorRoutingPopover() {
  const pop = document.getElementById("tutorRoutingPopover");
  const btn = document.getElementById("tutorRoutingBtn");
  const routing = loadRoleRouting();

  if (pop) pop.classList.toggle("hidden", !tutorRoutingOpen);
  if (btn) btn.setAttribute("aria-expanded", tutorRoutingOpen ? "true" : "false");

  ROLE_ROUTING_ROLES.forEach(role => {
    const modelSel = document.getElementById(`tutorRouteModel_${role}`);
    const depthSel = document.getElementById(`tutorRouteDepth_${role}`);
    if (!modelSel || !depthSel) return;

    if (role === "filter") {
      modelSel.value = routing.filter.enabled ? routing.filter.model : "off";
      depthSel.value = routing.filter.thinkingLevel;
      depthSel.disabled = !routing.filter.enabled;
    } else {
      const cfg = routing[role];
      modelSel.value = cfg.model;
      depthSel.value = cfg.thinkingLevel;
      const meta = ROUTABLE_TEXT_MODELS.find(m => m.id === cfg.model);
      const xhighOpt = depthSel.querySelector('option[value="XHIGH"]');
      if (xhighOpt) {
        const supports = meta ? meta.supportsXHigh : /^gemini-4-/i.test(cfg.model);
        xhighOpt.disabled = !supports;
        xhighOpt.textContent = supports ? "XHIGH" : "XHIGH (G4 only)";
      }
    }
  });

  const serialized = JSON.stringify(routing);
  document.querySelectorAll("[data-routing-preset]").forEach(presetBtn => {
    const key = presetBtn.dataset.routingPreset;
    const presetObj = ROLE_ROUTING_PRESETS[key];
    const matches = Boolean(presetObj && JSON.stringify(normalizeRoleRouting(presetObj.routing)) === serialized);
    presetBtn.classList.toggle("active", matches);
    presetBtn.setAttribute("aria-pressed", matches ? "true" : "false");
  });

  const endpoints = getEdgeEndpoints();
  const relayUrl = loadEdgeRelayUrl();
  const relayInp = document.getElementById("tutorEdgeRelayInput");
  if (relayInp && document.activeElement !== relayInp) {
    relayInp.value = relayUrl || (endpoints?.autoDetected ? endpoints.origin : "");
  }
  const relayStatus = document.getElementById("tutorEdgeRelayStatus");
  if (relayStatus && !relayStatus.dataset.customNotice) {
    relayStatus.className = endpoints ? "meta ok-txt" : "meta";
    relayStatus.textContent = endpoints
      ? (endpoints.autoDetected ? `Auto-detected Worker: ${endpoints.origin}` : `Edge Worker: ${endpoints.origin}`)
      : serverProjectHealth.serverAiAvailable
      ? "Express /api/project/jobs active locally · Enter Worker URL to enable Edge Sync"
      : "Enter your Cloudflare Worker URL to enable Edge Sync & Background jobs";
  }

  const authModalBtn = document.getElementById("tutorOpenAuthModalBtn");
  const lockBtn = document.getElementById("tutorEdgeLockBtn");
  const syncNowBtn = document.getElementById("tutorEdgeSyncNowBtn");
  const snapBtn = document.getElementById("tutorEdgeVaultSnapBtn");
  const wsStatusEl = document.getElementById("tutorEdgeWsStatus");

  if (authModalBtn) {
    authModalBtn.textContent = edgeWorkspaceUnlocked ? "Manage Session, Passkeys & Push..." : "Session, Passkeys & Web Push...";
  }
  if (lockBtn) lockBtn.classList.toggle("hidden", !edgeWorkspaceUnlocked);
  if (syncNowBtn) syncNowBtn.classList.toggle("hidden", !edgeWorkspaceUnlocked);
  if (snapBtn) snapBtn.classList.toggle("hidden", !edgeWorkspaceUnlocked || !endpoints?.vaultSnapshotUrl);

  if (wsStatusEl) {
    if (!edgeWorkspaceUnlocked) {
      wsStatusEl.className = "meta tabular";
      wsStatusEl.textContent = "Cloud sync signed out · Local workspace active";
    } else if (edgeWsStatus === "live") {
      wsStatusEl.className = "meta ok-txt tabular";
      wsStatusEl.textContent = `Live WebSocket connected · Rev ${edgeRevision}${edgeVaultConnected ? " · B2 Vault ready" : ""}`;
    } else if (edgeWsStatus === "connecting") {
      wsStatusEl.className = "meta tabular";
      wsStatusEl.textContent = `Connecting live WebSocket... · Rev ${edgeRevision}`;
    } else {
      const targetName = endpoints ? "Worker Sync" : "Express SQLite Sync";
      wsStatusEl.className = "meta ok-txt tabular";
      wsStatusEl.textContent = `${targetName} · Rev ${edgeRevision}${edgeVaultConnected ? " · B2 Vault ready" : ""}`;
    }
  }
  updateTopbarAuthBadge();
  renderMcpSection();
  renderQbatControlsUI();
}

function getDefaultInstructionsForPack(pack = getActiveDomainPack()) {
  if (!pack || pack.id === DEFAULT_DOMAIN_PACK_ID) {
    return DEFAULT_PROJECT_INST || pack?.persona?.coordinatorPrompt || "";
  }
  return pack.persona?.coordinatorPrompt || DEFAULT_PROJECT_INST || "";
}

function loadProjectInstructions() {
  const pack = getActiveDomainPack();
  const perPackKey = `${PROJECT_INST_KEY}::${pack.id}`;
  const perPack = safeGet(perPackKey, "");
  if (perPack) return perPack;
  if (pack.id === DEFAULT_DOMAIN_PACK_ID) {
    return safeGet(PROJECT_INST_KEY, getDefaultInstructionsForPack(pack)) || getDefaultInstructionsForPack(pack);
  }
  return getDefaultInstructionsForPack(pack);
}

function loadProjectMemory() {
  return safeGet(PROJECT_MEMORY_KEY, "") || "";
}

function saveProjectMemory(memText) {
  safeSet(PROJECT_MEMORY_KEY, String(memText || "").slice(0, 6000));
  scheduleEdgeWorkspaceSync();
}

function loadProjectMemoryEntries() {
  try {
    const arr = JSON.parse(safeGet(PROJECT_MEMORY_ENTRIES_KEY, "[]"));
    return normalizeMemoryEntries(arr, 80);
  } catch {
    return [];
  }
}

function saveProjectMemoryEntries(entries) {
  const clean = normalizeMemoryEntries(entries, 80);
  safeSet(PROJECT_MEMORY_ENTRIES_KEY, JSON.stringify(clean));
  scheduleEdgeWorkspaceSync();
  return clean;
}

function loadPinnedSourceIds() {
  try {
    const saved = JSON.parse(safeGet(PROJECT_PINS_KEY, "null"));
    if (Array.isArray(saved)) return new Set(saved);
  } catch {}
  const defaults = new Set();
  (DATA.mastery_docs || []).forEach(d => defaults.add(`pin-mastery-${d.topic_key}`));
  if (DATA.daily_brief_md) defaults.add("pin-daily-brief");
  if ((DATA.journey?.top_topics || []).length || (DATA.journey?.mistakes || []).length) defaults.add("pin-weak-radar");
  return defaults;
}

function savePinnedSourceIds(pinSet) {
  safeSet(PROJECT_PINS_KEY, JSON.stringify(Array.from(pinSet)));
  scheduleEdgeWorkspaceSync();
}

function loadProjectThreads() {
  if (Array.isArray(tutorThreadsCache) && tutorThreadsCache.length) {
    return tutorThreadsCache;
  }
  let parsed = [];
  try {
    const arr = JSON.parse(safeGet(PROJECT_THREADS_KEY, "[]"));
    if (Array.isArray(arr)) parsed = arr;
  } catch {}
  tutorThreadsCache = ensureCoordinatorThread(parsed, todayIso(), { normalizeInterrupted: true });
  return tutorThreadsCache;
}

function saveProjectThreads(threads, activeId) {
  tutorThreadsCache = ensureCoordinatorThread(threads, todayIso()).slice(0, 24);
  safeSet(PROJECT_THREADS_KEY, JSON.stringify(tutorThreadsCache));
  if (activeId) safeSet("ai_kb_project_active_thread", activeId);
  scheduleEdgeWorkspaceSync();
}

function replaceThreadInCache(updatedThread) {
  const threads = loadProjectThreads();
  const idx = threads.findIndex(t => t.id === updatedThread.id);
  if (idx >= 0) threads[idx] = updatedThread;
  else threads.push(updatedThread);
  saveProjectThreads(threads);
  return updatedThread;
}

function loadCustomArtifacts() {
  try {
    const arr = JSON.parse(safeGet(PROJECT_ARTIFACTS_KEY, "[]"));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveCustomArtifacts(list) {
  safeSet(PROJECT_ARTIFACTS_KEY, JSON.stringify((Array.isArray(list) ? list : []).slice(0, 36)));
  scheduleEdgeWorkspaceSync();
}

function loadArtifactStates() {
  try {
    const raw = JSON.parse(safeGet(PROJECT_ARTIFACT_STATES_KEY, "{}"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function saveArtifactStates(map) {
  const entries = Object.entries(map && typeof map === "object" ? map : {}).slice(0, 40);
  safeSet(PROJECT_ARTIFACT_STATES_KEY, JSON.stringify(Object.fromEntries(entries)));
  scheduleEdgeWorkspaceSync();
}

function getArtifactState(artifactId) {
  if (!artifactId) return {};
  const all = loadArtifactStates();
  return all[artifactId] && typeof all[artifactId] === "object" ? all[artifactId] : {};
}

function setArtifactState(artifactId, patch = {}) {
  if (!artifactId) return {};
  const all = loadArtifactStates();
  const prev = all[artifactId] && typeof all[artifactId] === "object" ? all[artifactId] : {};
  all[artifactId] = { ...prev, ...patch };
  saveArtifactStates(all);
  return all[artifactId];
}

function getAllWorkspaceArtifacts() {
  const custom = loadCustomArtifacts();
  const seen = new Set();
  const merged = [];
  for (const a of [...custom, ...SEED_ARTIFACTS]) {
    if (!a || !a.id || seen.has(a.id)) continue;
    seen.add(a.id);
    merged.push(a);
  }
  return merged;
}

function loadCustomLibraryNotes() {
  try {
    const arr = JSON.parse(safeGet(PROJECT_CUSTOM_NOTES_KEY, "[]"));
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of arr) {
      const note = normalizeCustomLibraryNote(raw, todayIso());
      if (!note || seen.has(note.id)) continue;
      seen.add(note.id);
      out.push(note);
      if (out.length >= 40) break;
    }
    return out;
  } catch {
    return [];
  }
}

function saveCustomLibraryNotes(notes) {
  const list = [];
  const seen = new Set();
  for (const raw of Array.isArray(notes) ? notes : []) {
    const note = normalizeCustomLibraryNote(raw, todayIso());
    if (!note || seen.has(note.id)) continue;
    seen.add(note.id);
    list.push(note);
    if (list.length >= 40) break;
  }
  safeSet(PROJECT_CUSTOM_NOTES_KEY, JSON.stringify(list));
  scheduleEdgeWorkspaceSync();
  void syncNotesToEdgeVault(list);
  return list;
}

// =========================================================================
// Phase 8 Edge Cloud Sync, WebSocket, Pinning, Alerts, Reminders & Split
// =========================================================================

async function edgeFetchJson(url, opts = {}) {
  const resp = await edgeRelayAwareFetch(url, {
    ...opts,
    headers: edgeAuthHeaders(opts.headers || {}),
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.status === 401 || resp.status === 403) {
    edgeWorkspaceUnlocked = false;
    edgeWorkspaceToken = "";
    edgeAuthState.authenticated = false;
    edgeWsStatus = "locked";
    closeEdgeWebSocket();
    updateTopbarAuthBadge();
    renderTutorRoutingPopover();
    refreshTutorStatusSummary();
    if (authModalOpen) renderAuthWorkspaceModal();
    throw Object.assign(new Error(data.error || "Authentication required (401)."), { status: resp.status, data });
  }
  return { ok: resp.ok, status: resp.status, data };
}

function applyMergedCloudPayloadToLocal(cloud = {}) {
  suppressEdgeSync = true;
  try {
    const { threads: localThreads, activeId: localActiveId } = getTutorThreadsState();
    const merged = mergeCloudAndLocalWorkspaceState(
      {
        threads: localThreads,
        activeThreadId: localActiveId,
        pinnedIds: Array.from(loadPinnedSourceIds()),
        customNotes: loadCustomLibraryNotes(),
        projectMemory: loadProjectMemory(),
        memoryEntries: loadProjectMemoryEntries(),
        instructions: loadProjectInstructions(),
        roleRouting: loadRoleRouting(),
        btwEphemeral: tutorBtwEphemeral,
      },
      cloud
    );

    if (merged.instructions) safeSet(PROJECT_INST_KEY, merged.instructions);
    safeSet(PROJECT_MEMORY_KEY, merged.projectMemory || "");
    safeSet(PROJECT_MEMORY_ENTRIES_KEY, JSON.stringify(merged.memoryEntries || []));
    safeSet(PROJECT_PINS_KEY, JSON.stringify(merged.pinnedIds));
    safeSet(PROJECT_CUSTOM_NOTES_KEY, JSON.stringify(merged.customNotes));
    if (merged.roleRouting) {
      safeSet(PROJECT_ROLE_ROUTING_KEY, JSON.stringify(merged.roleRouting));
    }
    tutorBtwEphemeral = Boolean(merged.btwEphemeral);
    safeSet(PROJECT_BTW_MODE_KEY, tutorBtwEphemeral ? "1" : "0");
    if (cloud.artifactStates && typeof cloud.artifactStates === "object" && !Array.isArray(cloud.artifactStates)) {
      const mergedStates = { ...loadArtifactStates(), ...cloud.artifactStates };
      safeSet(PROJECT_ARTIFACT_STATES_KEY, JSON.stringify(mergedStates));
    }

    tutorThreadsCache = null;
    saveProjectThreads(merged.threads, merged.activeThreadId);

    if (Array.isArray(cloud.notifications)) {
      edgeNotifications = sortNotificationsNewestFirst(cloud.notifications);
    }
    if (Array.isArray(cloud.reminders)) {
      edgeReminders = cloud.reminders;
    }
    if (Array.isArray(cloud.routines)) {
      edgeRoutines = cloud.routines.map(r => normalizeRoutineRecord(r));
    }
    if (Array.isArray(cloud.outbox)) {
      edgeOutboxItems = cloud.outbox.map(item => normalizeOutboxItem(item));
    }
    if (Array.isArray(cloud.followups)) {
      edgeFollowups = cloud.followups.map(f => normalizeFollowupItem(f));
    }
    if (cloud.companionNode && typeof cloud.companionNode === "object") {
      edgeLocalNodeState = cloud.companionNode;
    }
    if (cloud.quota && typeof cloud.quota === "object") {
      edgeQuotaSummary = cloud.quota;
    }
    if (cloud.proactivity && typeof cloud.proactivity === "object") {
      if (cloud.proactivity.calibration) {
        saveLocalProactiveCalibration(cloud.proactivity.calibration);
      }
      if (Array.isArray(cloud.proactivity.intentions)) {
        saveLocalProspectiveIntentions(cloud.proactivity.intentions);
      }
      if (Array.isArray(cloud.proactivity.auditLog)) {
        saveLocalProactiveAudit(cloud.proactivity.auditLog);
      }
    }
    if (cloud.standingRules && typeof cloud.standingRules === "object") {
      if (Array.isArray(cloud.standingRules.rules)) {
        saveLocalStandingRules(cloud.standingRules.rules);
      }
      if (Array.isArray(cloud.standingRules.auditLog)) {
        saveLocalStandingRuleAudit(cloud.standingRules.auditLog);
      }
    }
    if (cloud.domainPacks && typeof cloud.domainPacks === "object") {
      applyDomainPackRegistryResponse(cloud.domainPacks, { persistLocal: true, renderUi: false });
    }
  } finally {
    suppressEdgeSync = false;
  }
  applyActiveDomainPackToUi({ skipSwitchChecks: true });
}

async function syncNotesToEdgeVault(notes) {
  if (!isEdgeAuthActive() || suppressEdgeSync) return;
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.vaultNotesUrl) return;
  try {
    await edgeFetchJson(endpoints.vaultNotesUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes }),
    });
  } catch {}
}

async function syncTrackTagToEdgeVault(tagStr) {
  if (!isEdgeAuthActive() || !tagStr) return;
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.vaultTracksUrl) return;
  try {
    await edgeFetchJson(endpoints.vaultTracksUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tracks: [tagStr] }),
    });
  } catch {}
}

function scheduleEdgeWorkspaceSync() {
  if (suppressEdgeSync || !isEdgeAuthActive()) return;
  if (edgeSyncTimer) clearTimeout(edgeSyncTimer);
  edgeSyncTimer = setTimeout(() => {
    edgeSyncTimer = null;
    void pushEdgeWorkspaceSync();
  }, 900);
}

async function pushEdgeWorkspaceSync({ force = false, silent = true } = {}) {
  if (!isEdgeAuthActive()) return { ok: false, error: "Sign in first to sync workspace." };
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.syncUrl) return { ok: false, error: "No Edge or server endpoint available." };

  if (edgeSyncInFlight) {
    edgeSyncPending = true;
    return { ok: true, queued: true };
  }
  edgeSyncInFlight = true;
  try {
    const buildPayload = () => {
      const { threads, activeId } = getTutorThreadsState();
      return {
        baseRevision: edgeRevision,
        force: Boolean(force),
        clientId: edgeClientId,
        instructions: loadProjectInstructions(),
        projectMemory: loadProjectMemory(),
        memoryEntries: loadProjectMemoryEntries(),
        pinnedIds: Array.from(loadPinnedSourceIds()),
        roleRouting: loadRoleRouting(),
        btwEphemeral: tutorBtwEphemeral,
        activeThreadId: activeId,
        customNotes: loadCustomLibraryNotes(),
        threads,
        replaceThreads: true,
        artifacts: loadCustomArtifacts(),
        artifactStates: loadArtifactStates(),
        standingRules: loadLocalStandingRules(),
        standingRuleAudit: loadLocalStandingRuleAudit(),
      };
    };

    let res = await edgeFetchJson(endpoints.syncUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildPayload()),
    });

    if (res.status === 409 && res.data?.state) {
      edgeRevision = Number(res.data.serverRevision || res.data.state.revision || 0);
      applyMergedCloudPayloadToLocal(res.data.state);
      res = await edgeFetchJson(endpoints.syncUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
    }

    if (!res.ok) {
      if (!silent) setEdgeAuthNotice(res.data?.error || `Sync failed (HTTP ${res.status})`, "err");
      return { ok: false, error: res.data?.error || `HTTP ${res.status}` };
    }

    edgeRevision = Number(res.data?.revision || edgeRevision);
    renderTutorRoutingPopover();
    refreshTutorStatusSummary();
    if (!silent) setEdgeAuthNotice(`Synced workspace at revision ${edgeRevision}.`, "ok");
    return { ok: true, revision: edgeRevision };
  } catch (err) {
    if (!silent) setEdgeAuthNotice(err?.message || "Edge sync error.", "err");
    return { ok: false, error: err?.message || "Edge sync error." };
  } finally {
    edgeSyncInFlight = false;
    if (edgeSyncPending) {
      edgeSyncPending = false;
      void pushEdgeWorkspaceSync();
    }
  }
}

function closeEdgeWebSocket() {
  if (edgeWsPingTimer) {
    clearInterval(edgeWsPingTimer);
    edgeWsPingTimer = null;
  }
  if (edgeWsReconnectTimer) {
    clearTimeout(edgeWsReconnectTimer);
    edgeWsReconnectTimer = null;
  }
  if (edgeWs) {
    try { edgeWs.close(); } catch {}
    edgeWs = null;
  }
}

function pushLocalNotification({ title = "Workspace Update", body = "", threadId = "", kind = "info" } = {}) {
  const entry = {
    id: makeThreadUid("notif"),
    kind,
    title: String(title || "Study Update").slice(0, 120),
    body: String(body || "").slice(0, 320),
    threadId: String(threadId || ""),
    read: false,
    createdAt: new Date().toISOString(),
  };
  const next = sortNotificationsNewestFirst([entry, ...edgeNotifications.filter(n => n.id !== entry.id)]).slice(0, 40);
  saveLocalNotifications(next);
  renderTutorAlertsUi();
}

function handleEdgeWsMessage(raw) {
  let msg = null;
  try {
    msg = JSON.parse(typeof raw === "string" ? raw : "");
  } catch {
    return;
  }
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "workspace_sync") {
    if (msg.revision) edgeRevision = Math.max(edgeRevision, Number(msg.revision));
    if (msg.clientId !== edgeClientId) {
      const endpoints = getUnifiedEdgeEndpoints();
      if (endpoints?.stateUrl && edgeWorkspaceUnlocked) {
        void edgeFetchJson(endpoints.stateUrl).then(r => {
          if (r.ok && r.data?.ok) {
            edgeRevision = Number(r.data.revision || edgeRevision);
            applyMergedCloudPayloadToLocal(r.data);
            renderTutorAll();
          }
        }).catch(() => {});
      }
    }
    renderTutorRoutingPopover();
    return;
  }

  if (msg.type === "thread_pinned") {
    if (msg.revision) edgeRevision = Math.max(edgeRevision, Number(msg.revision));
    const threads = loadProjectThreads();
    const target = threads.find(t => t.id === msg.threadId);
    if (target) {
      target.pinned = Boolean(msg.pinned);
      suppressEdgeSync = true;
      try { replaceThreadInCache(target); } finally { suppressEdgeSync = false; }
      renderTutorSidebar();
      renderTutorConversation();
    }
    return;
  }

  if (msg.type === "notification" || msg.type === "reminder_fired" || msg.type === "cron_brief_ready") {
    const notif = msg.notification || {
      id: msg.id || makeThreadUid("notif"),
      kind: msg.type,
      title: msg.title || (msg.type === "cron_brief_ready" ? "Daily Study Brief Ready" : "Reminder Due"),
      body: msg.body || msg.message || "",
      threadId: msg.threadId || "",
      read: false,
      createdAt: msg.createdAt || new Date().toISOString(),
    };
    edgeNotifications = sortNotificationsNewestFirst([notif, ...edgeNotifications.filter(n => n.id !== notif.id)]).slice(0, 40);
    if (msg.type === "reminder_fired" && msg.reminderId) {
      edgeReminders = edgeReminders.filter(r => r.id !== msg.reminderId);
      if (tutorRemindOpen) renderTutorRemindPopover();
    }
    renderTutorAlertsUi();
    if (activeMode === "tasks") renderTasksView();
    return;
  }

  if (msg.type === "reminder_scheduled" && msg.reminder) {
    edgeReminders = [msg.reminder, ...edgeReminders.filter(r => r.id !== msg.reminder.id)].slice(0, 20);
    if (tutorRemindOpen) renderTutorRemindPopover();
    return;
  }

  if (msg.type === "reminder_deleted" && msg.reminderId) {
    edgeReminders = edgeReminders.filter(r => r.id !== msg.reminderId);
    if (tutorRemindOpen) renderTutorRemindPopover();
    if (activeMode === "tasks") renderTasksView();
    return;
  }

  if (msg.type === "outbox_updated") {
    void refreshTasksOutbox();
    return;
  }

  if (msg.type === "followup_updated") {
    void refreshTasksFollowups();
    return;
  }

  if (msg.type === "node_updated") {
    void refreshCompanionNodeStatus();
    return;
  }

  if (msg.type === "proactive_updated") {
    void refreshProactiveState();
    return;
  }

  if (msg.type === "standing_rules_updated") {
    void refreshStandingRulesState();
    return;
  }

  if (msg.type === "client_tool_request" && msg.rpcId) {
    const autoRun = loadSandboxAutoRun();
    if (!autoRun) {
      if (edgeWs && edgeWs.readyState === WebSocket.OPEN) {
        try {
          edgeWs.send(JSON.stringify({
            type: "client_tool_result",
            rpcId: msg.rpcId,
            approved: false,
            error: "Sandbox auto-run is disabled in browser settings.",
          }));
        } catch {}
      }
      return;
    }
    void executeSandboxToolCall(msg.toolName, msg.args || {}, { threadId: msg.threadId || "" })
      .then(sbxExec => {
        if (edgeWs && edgeWs.readyState === WebSocket.OPEN) {
          edgeWs.send(JSON.stringify({
            type: "client_tool_result",
            rpcId: msg.rpcId,
            approved: true,
            sandboxResult: sbxExec?.sandboxRun?.result || sbxExec?.toolResult || { ok: false, error: "Empty sandbox result" },
          }));
        }
      })
      .catch(err => {
        if (edgeWs && edgeWs.readyState === WebSocket.OPEN) {
          edgeWs.send(JSON.stringify({
            type: "client_tool_result",
            rpcId: msg.rpcId,
            approved: false,
            error: String(err?.message || "Browser WASM sandbox execution failed"),
          }));
        }
      });
    return;
  }

  if (msg.type === "browser_takeover_paused") {
    const notif = {
      id: makeThreadUid("notif"),
      kind: "browser_takeover",
      title: msg.title || "Take Control Required",
      body: msg.summary || "Browser automation paused at login/2FA wall.",
      threadId: msg.threadId || "",
      sessionId: msg.sessionId || "",
      runId: msg.runId || "",
      url: msg.url || "",
      read: false,
      createdAt: msg.createdAt || new Date().toISOString(),
    };
    edgeNotifications = sortNotificationsNewestFirst([notif, ...edgeNotifications.filter(n => n.id !== notif.id)]).slice(0, 40);
    renderTutorAlertsUi();
    void refreshTasksOutbox();
    if (activeMode === "tasks") void refreshTasksData();
    return;
  }

  if (msg.type === "job_resumed" && msg.jobId) {
    const threads = loadProjectThreads();
    const th = threads.find(t => t.bgJobId === msg.jobId || t.id === msg.threadId);
    if (th) {
      th.bgJobStatus = "running";
      th.status = "running";
      th.clarification = null;
      replaceThreadInCache(th);
      const targetNode = [...(th.nodes || [])].reverse().find(n => n.role === "model" && (n.bgJobId === msg.jobId || n.role === "model"));
      void pollBackgroundJob(th.id, targetNode?.id || "", msg.jobId, resolveBackgroundJobEndpointBase(th.bgJobEndpoint || ""));
    }
    if (activeMode === "tasks") void refreshTasksData();
    return;
  }

  if (msg.type === "job_meta" || msg.type === "job_chunk" || msg.type === "job_done" || msg.type === "job_error" || msg.type === "job_cancelled" || msg.type === "job_waiting_approval") {
    const jobId = msg.jobId;
    if (!jobId) return;
    const threads = loadProjectThreads();
    const th = threads.find(t => t.bgJobId === jobId || t.id === msg.threadId);
    if (!th) return;
    const targetNode = [...(th.nodes || [])].reverse().find(n => n.role === "model" && n.bgJobId === jobId);
    if (!targetNode) return;

    const status = msg.type === "job_done"
      ? "done"
      : msg.type === "job_waiting_approval"
      ? "waiting_approval"
      : msg.type === "job_error"
      ? "error"
      : msg.type === "job_cancelled"
      ? "cancelled"
      : "running";

    const snap = {
      jobId,
      status,
      text: msg.type === "job_chunk"
        ? ((targetNode.text === "Running in background..." || targetNode.text === "Submitting background job..." || targetNode.text === "Running in background (safe to reload or close tab)...") ? msg.chunk : `${targetNode.text || ""}${msg.chunk || ""}`)
        : (msg.text !== undefined ? msg.text : targetNode.text),
      error: msg.error || "",
      modelUsed: msg.modelUsed || targetNode.modelUsed,
      effectiveThinkingLevel: msg.effectiveThinkingLevel || targetNode.effectiveThinkingLevel,
      toolCalls: msg.toolCalls,
      addedSources: msg.addedSources,
      pendingToolAction: msg.pendingToolAction || null,
      clarification: msg.clarification || null,
    };

    const isActive = getTutorThreadsState().activeId === th.id;
    const applied = applyBackgroundJobToThread(th, targetNode.id, snap, { isThreadActive: isActive });
    if (applied.modelNode && applied.completedCleanly) {
      ingestModelOutputs(applied.thread, applied.modelNode, { finalizeStatus: false });
    }
    applied.thread.updatedAt = todayIso();
    suppressEdgeSync = true;
    try { replaceThreadInCache(applied.thread); } finally { suppressEdgeSync = false; }
    if (applied.settled) {
      const poll = tutorBgPollMap.get(th.id);
      if (poll) {
        poll.cancelled = true;
        if (poll.timerId) clearTimeout(poll.timerId);
        tutorBgPollMap.delete(th.id);
      }
      if (applied.completedCleanly) void maybeTriggerDeferredBatchSynthesis(applied.thread);
    }
    renderTutorSidebar();
    if (isActive) renderTutorConversation();
    else {
      renderTutorBatchProgressBar();
      if (tutorSplitOpen) renderTutorSplitPane();
    }
    if (activeMode === "tasks") void refreshTasksData();
  }
}

async function connectEdgeWebSocket() {
  closeEdgeWebSocket();
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.wsTicketUrl || typeof WebSocket !== "function") {
    edgeWsStatus = isEdgeAuthActive() ? "synced" : "locked";
    return;
  }

  edgeWsStatus = "connecting";
  renderTutorRoutingPopover();
  refreshTutorStatusSummary();

  try {
    const res = await edgeFetchJson(endpoints.wsTicketUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: edgeClientId }),
    });
    if (!res.ok || !res.data?.ticket) {
      edgeWsStatus = "offline";
      renderTutorRoutingPopover();
      return;
    }

    const ws = new WebSocket(endpoints.wsUrl(res.data.ticket, edgeClientId));
    edgeWs = ws;
    ws.onopen = () => {
      if (edgeWs !== ws) return;
      edgeWsStatus = "live";
      edgeWsReconnectDelay = 1500;
      try {
        ws.send(JSON.stringify({
          type: "client_register",
          clientId: edgeClientId,
          capabilities: ["sandbox_wasm"],
        }));
      } catch {}
      renderTutorRoutingPopover();
      refreshTutorStatusSummary();
      edgeWsPingTimer = setInterval(() => {
        if (edgeWs && edgeWs.readyState === WebSocket.OPEN) {
          try { edgeWs.send(JSON.stringify({ type: "ping" })); } catch {}
        }
      }, 25_000);
    };
    ws.onmessage = ev => handleEdgeWsMessage(ev.data);
    ws.onclose = () => {
      if (edgeWsPingTimer) {
        clearInterval(edgeWsPingTimer);
        edgeWsPingTimer = null;
      }
      if (edgeWs === ws) edgeWs = null;
      if (isEdgeAuthActive()) {
        edgeWsStatus = "offline";
        renderTutorRoutingPopover();
        refreshTutorStatusSummary();
        edgeWsReconnectTimer = setTimeout(() => {
          edgeWsReconnectTimer = null;
          if (isEdgeAuthActive()) void connectEdgeWebSocket();
        }, edgeWsReconnectDelay);
        edgeWsReconnectDelay = Math.min(30_000, Math.round(edgeWsReconnectDelay * 1.8));
      } else {
        edgeWsStatus = "locked";
      }
    };
    ws.onerror = () => {
      if (edgeWs === ws) edgeWsStatus = "error";
    };
  } catch {
    edgeWsStatus = "offline";
    renderTutorRoutingPopover();
  }
}

function setAuthModalNotice(msg = "", kind = "info") {
  const el = document.getElementById("authModalNotice");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

function openAuthWorkspaceModal() {
  authModalOpen = true;
  const modal = document.getElementById("authWorkspaceModal");
  const btn = document.getElementById("topbarAuthBtn");
  if (modal) modal.classList.remove("hidden");
  if (btn) btn.setAttribute("aria-expanded", "true");
  setAuthModalNotice("");
  renderWorkspaceAccountsPanel();
  void refreshEdgeAuthStatus({ hydrateIfAuthenticated: false }).then(() => {
    renderAuthWorkspaceModal();
    if (edgeWorkspaceUnlocked) {
      void loadEdgePasskeys();
      void refreshPushSubscriptionState();
      void refreshCompanionNodeStatus();
    }
  });
  renderAuthWorkspaceModal();
}

function closeAuthWorkspaceModal() {
  if (!authModalOpen) return;
  authModalOpen = false;
  const modal = document.getElementById("authWorkspaceModal");
  const btn = document.getElementById("topbarAuthBtn");
  if (modal) modal.classList.add("hidden");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function renderAuthWorkspaceModal() {
  const modal = document.getElementById("authWorkspaceModal");
  if (!modal || modal.classList.contains("hidden")) return;
  const statusEl = document.getElementById("authModalStatusLine");
  const bootSec = document.getElementById("authBootstrapSection");
  const loginSec = document.getElementById("authLoginSection");
  const sessionSec = document.getElementById("authSessionSection");
  const pkLoginBtn = document.getElementById("authPasskeyLoginBtn");
  const workerUrlInp = document.getElementById("authWorkerUrlInput");
  const sessionDetail = document.getElementById("authSessionDetail");
  const passkeysList = document.getElementById("authPasskeysList");
  const pushLine = document.getElementById("authPushStatusLine");
  const pushEnableBtn = document.getElementById("authPushEnableBtn");
  const pushTestBtn = document.getElementById("authPushTestBtn");
  const pushDisableBtn = document.getElementById("authPushDisableBtn");

  const endpoints = getUnifiedEdgeEndpoints();
  if (workerUrlInp && document.activeElement !== workerUrlInp) {
    workerUrlInp.value = loadEdgeRelayUrl();
  }

  if (statusEl) {
    if (!endpoints) {
      statusEl.textContent = "Local file:// preview — deploy or run Express server for multi-device auth.";
    } else if (edgeWorkspaceUnlocked) {
      statusEl.textContent = `Signed in (${edgeAuthState.method || "session"}) · ${endpoints.isLocalExpress ? "Express SQLite" : endpoints.origin} · Rev ${edgeRevision}`;
    } else if (edgeAuthState.needsBootstrap) {
      statusEl.textContent = "First-time setup · Claim your workspace passcode";
    } else {
      statusEl.textContent = `Signed out · ${endpoints.isLocalExpress ? "Express SQLite" : endpoints.origin}`;
    }
  }

  const showBoot = Boolean(!edgeWorkspaceUnlocked && edgeAuthState.needsBootstrap);
  const showLogin = Boolean(!edgeWorkspaceUnlocked && !edgeAuthState.needsBootstrap);
  const showSession = Boolean(edgeWorkspaceUnlocked);

  if (bootSec) bootSec.classList.toggle("hidden", !showBoot);
  if (loginSec) loginSec.classList.toggle("hidden", !showLogin);
  if (sessionSec) sessionSec.classList.toggle("hidden", !showSession);

  if (pkLoginBtn) {
    const pkSupported = typeof window.PublicKeyCredential !== "undefined";
    pkLoginBtn.classList.toggle("hidden", !pkSupported);
    pkLoginBtn.disabled = !pkSupported || (edgeAuthState.passkeyCount === 0 && !edgeAuthState.checked);
    if (edgeAuthState.passkeyCount === 0) {
      pkLoginBtn.title = "Register a passkey after signing in first";
    }
  }

  if (showSession && sessionDetail) {
    const expStr = edgeAuthState.expiresAtMs
      ? new Date(edgeAuthState.expiresAtMs).toLocaleDateString([], { month: "short", day: "numeric" })
      : "14d";
    sessionDetail.textContent = `Cookie active until ${expStr} · Rev ${edgeRevision} · ${edgePasskeys.length} passkey(s)`;
  }

  if (showSession && passkeysList) {
    if (!edgePasskeys.length) {
      passkeysList.innerHTML = `<div class="meta">No passkeys registered yet. Add this device below.</div>`;
    } else {
      passkeysList.innerHTML = "";
      edgePasskeys.forEach(pk => {
        const row = document.createElement("div");
        row.className = "auth-passkey-row";
        row.innerHTML = `
          <div>
            <strong>${escapeHtml(pk.label || "Passkey")}</strong>
            <div class="meta tabular">${escapeHtml(String(pk.createdAt || "").slice(0, 10))}</div>
          </div>`;
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "rec-btn";
        delBtn.style.minHeight = "28px";
        delBtn.style.padding = "3px 8px";
        delBtn.textContent = "Remove";
        delBtn.onclick = () => void deleteEdgePasskey(pk.id);
        row.appendChild(delBtn);
        passkeysList.appendChild(row);
      });
    }
  }

  const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (pushLine && pushEnableBtn && pushTestBtn && pushDisableBtn) {
    if (!pushSupported) {
      pushLine.textContent = "Web Push is not supported in this browser context.";
      pushEnableBtn.classList.add("hidden");
      pushTestBtn.classList.add("hidden");
      pushDisableBtn.classList.add("hidden");
    } else if (edgePushSubscribed) {
      pushLine.textContent = "Web Push alerts enabled on this device.";
      pushEnableBtn.classList.add("hidden");
      pushTestBtn.classList.remove("hidden");
      pushDisableBtn.classList.remove("hidden");
    } else {
      pushLine.textContent = Notification.permission === "denied"
        ? "Notifications blocked in browser site settings."
        : "Receive background routine & approval alerts even when this tab is closed.";
      pushEnableBtn.classList.remove("hidden");
      pushEnableBtn.disabled = Notification.permission === "denied";
      pushTestBtn.classList.add("hidden");
      pushDisableBtn.classList.add("hidden");
    }
  }
  renderCompanionNodePanel();
}

async function hydrateAuthenticatedWorkspace(endpoints) {
  const res = await edgeFetchJson(endpoints.stateUrl);
  if (!res.ok || !res.data?.ok) {
    throw new Error(res.data?.error || `HTTP ${res.status}`);
  }
  edgeWorkspaceUnlocked = true;
  edgeRevision = Number(res.data.revision || 0);
  edgeVaultConnected = Boolean(res.data.vaultConnected);
  applyMergedCloudPayloadToLocal(res.data);

  if (edgeVaultConnected && endpoints.vaultNotesUrl) {
    try {
      const vn = await edgeFetchJson(endpoints.vaultNotesUrl);
      if (vn.ok && Array.isArray(vn.data?.notes) && vn.data.notes.length) {
        applyMergedCloudPayloadToLocal({ customNotes: vn.data.notes });
      }
    } catch {}
  }

  await connectEdgeWebSocket();
  await pushEdgeWorkspaceSync({ force: false, silent: true });
  await loadMcpConnectors({ quiet: true });
  await loadEdgePasskeys();
  await refreshPushSubscriptionState();
  await refreshCompanionNodeStatus();
  updateTopbarAuthBadge();
  renderTutorRoutingPopover();
  refreshTutorStatusSummary();
  if (activeMode === "tutor") await renderTutorAll();
  if (activeMode === "tasks") await refreshTasksData();
  if (activeMode === "make") await refreshMakeRoutines();
  resumePendingBackgroundJobs({ forcePollNow: true });
}

async function refreshEdgeAuthStatus({ hydrateIfAuthenticated = true } = {}) {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.authStatusUrl) {
    edgeAuthState = { ...edgeAuthState, checked: true, authenticated: false };
    updateTopbarAuthBadge();
    return edgeAuthState;
  }
  try {
    const resp = await edgeRelayAwareFetch(endpoints.authStatusUrl, {
      method: "GET",
      headers: edgeAuthHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data) {
      edgeAuthState = {
        checked: true,
        authenticated: Boolean(data.authenticated),
        method: String(data.method || ""),
        needsBootstrap: Boolean(data.needsBootstrap),
        passkeyCount: Number(data.passkeyCount || 0),
        expiresAtMs: Number(data.expiresAtMs || 0),
        runtime: String(data.runtime || (endpoints.isLocalExpress ? "express" : "worker")),
      };
      edgeWorkspaceUnlocked = edgeAuthState.authenticated;
      updateTopbarAuthBadge();
      if (edgeAuthState.authenticated && hydrateIfAuthenticated) {
        await hydrateAuthenticatedWorkspace(endpoints);
      }
    }
  } catch {}
  renderTutorRoutingPopover();
  refreshTutorStatusSummary();
  renderAuthWorkspaceModal();
  return edgeAuthState;
}

async function submitEdgeBootstrap() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.authBootstrapUrl) return setAuthModalNotice("Server auth endpoint unavailable.", "err");
  const pass = document.getElementById("authBootPasscodeInput")?.value || "";
  const confirm = document.getElementById("authBootConfirmInput")?.value || "";
  if (pass.length < 6) return setAuthModalNotice("Passcode must be at least 6 characters.", "err");
  if (pass !== confirm) return setAuthModalNotice("Passcodes do not match.", "err");

  setAuthModalNotice("Creating workspace passcode...", "info");
  try {
    const resp = await edgeRelayAwareFetch(endpoints.authBootstrapUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: pass, label: navigator.platform || "Browser" }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.authenticated) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    document.getElementById("authBootPasscodeInput").value = "";
    document.getElementById("authBootConfirmInput").value = "";
    edgeWorkspaceUnlocked = true;
    edgeAuthState = {
      ...edgeAuthState,
      checked: true,
      authenticated: true,
      needsBootstrap: false,
      method: data.method || "passcode",
      expiresAtMs: Number(data.expiresAtMs || 0),
    };
    await hydrateAuthenticatedWorkspace(endpoints);
    setAuthModalNotice("Workspace passcode claimed & signed in.", "ok");
    renderAuthWorkspaceModal();
  } catch (err) {
    setAuthModalNotice(err?.message || "Bootstrap failed.", "err");
  }
}

async function submitEdgeLogin() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.authLoginUrl) return setAuthModalNotice("Server auth endpoint unavailable.", "err");
  const pass = document.getElementById("authLoginPasscodeInput")?.value || "";
  if (!pass) return setAuthModalNotice("Enter your workspace passcode.", "err");

  setAuthModalNotice("Signing in...", "info");
  try {
    const resp = await edgeRelayAwareFetch(endpoints.authLoginUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: pass, label: navigator.platform || "Browser" }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.authenticated) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    document.getElementById("authLoginPasscodeInput").value = "";
    edgeWorkspaceUnlocked = true;
    edgeAuthState = {
      ...edgeAuthState,
      checked: true,
      authenticated: true,
      needsBootstrap: false,
      method: data.method || "passcode",
      expiresAtMs: Number(data.expiresAtMs || 0),
    };
    await hydrateAuthenticatedWorkspace(endpoints);
    setAuthModalNotice(`Signed in · Synced at rev ${edgeRevision}.`, "ok");
    renderAuthWorkspaceModal();
  } catch (err) {
    setAuthModalNotice(err?.message || "Incorrect passcode.", "err");
  }
}

async function loadEdgePasskeys() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.passkeysUrl) {
    edgePasskeys = [];
    return;
  }
  try {
    const res = await edgeFetchJson(endpoints.passkeysUrl);
    if (res.ok && Array.isArray(res.data?.passkeys)) {
      edgePasskeys = res.data.passkeys;
      edgeAuthState.passkeyCount = edgePasskeys.length;
    }
  } catch {}
  renderAuthWorkspaceModal();
}

async function registerEdgePasskey() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.passkeyRegOptsUrl) return;
  if (typeof window.PublicKeyCredential === "undefined") {
    return setAuthModalNotice("Passkeys (WebAuthn) are not available in this browser.", "err");
  }
  const label = document.getElementById("authPasskeyLabelInput")?.value.trim() || "Study Device";
  setAuthModalNotice("Follow your browser biometric/passkey prompt...", "info");
  try {
    const optsRes = await edgeFetchJson(endpoints.passkeyRegOptsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!optsRes.ok || !optsRes.data?.challenge) throw new Error(optsRes.data?.error || "Failed to start passkey registration.");
    const d = optsRes.data;
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: base64UrlToBytes(d.challenge),
        rp: d.rp,
        user: {
          id: base64UrlToBytes(d.user.id),
          name: d.user.name,
          displayName: d.user.displayName,
        },
        pubKeyCredParams: d.pubKeyCredParams,
        excludeCredentials: (d.excludeCredentials || []).map(c => ({ id: base64UrlToBytes(c.id), type: "public-key" })),
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
        timeout: 60_000,
      },
    });
    if (!cred) throw new Error("Passkey creation cancelled.");
    const payload = {
      challenge: d.challenge,
      label,
      id: bytesToBase64Url(new Uint8Array(cred.rawId)),
      response: {
        clientDataJSON: bytesToBase64Url(new Uint8Array(cred.response.clientDataJSON)),
        attestationObject: bytesToBase64Url(new Uint8Array(cred.response.attestationObject)),
        transports: typeof cred.response.getTransports === "function" ? cred.response.getTransports() : [],
      },
    };
    const verRes = await edgeFetchJson(endpoints.passkeyRegVerifyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!verRes.ok) throw new Error(verRes.data?.error || "Passkey verification failed.");
    if (document.getElementById("authPasskeyLabelInput")) document.getElementById("authPasskeyLabelInput").value = "";
    await loadEdgePasskeys();
    setAuthModalNotice(`Added passkey "${label}".`, "ok");
  } catch (err) {
    setAuthModalNotice(err?.message || "Passkey registration failed.", "err");
  }
}

async function loginWithEdgePasskey() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.passkeyLoginOptsUrl) return;
  if (typeof window.PublicKeyCredential === "undefined") {
    return setAuthModalNotice("Passkeys are not supported in this browser.", "err");
  }
  setAuthModalNotice("Prompting passkey sign-in...", "info");
  try {
    const optsResp = await edgeRelayAwareFetch(endpoints.passkeyLoginOptsUrl, { method: "POST" });
    const d = await optsResp.json().catch(() => ({}));
    if (!optsResp.ok || !d.challenge) throw new Error(d.error || "Unable to fetch passkey challenge.");
    const allowCredentials = (d.allowCredentials || []).map(c => ({
      id: base64UrlToBytes(c.id),
      type: "public-key",
      ...(Array.isArray(c.transports) && c.transports.length ? { transports: c.transports } : {}),
    }));
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToBytes(d.challenge),
        rpId: d.rpId || window.location.hostname,
        allowCredentials,
        userVerification: "preferred",
        timeout: 60_000,
      },
    });
    if (!assertion) throw new Error("Passkey sign-in cancelled.");
    const verResp = await edgeRelayAwareFetch(endpoints.passkeyLoginVerifyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challenge: d.challenge,
        id: bytesToBase64Url(new Uint8Array(assertion.rawId)),
        response: {
          clientDataJSON: bytesToBase64Url(new Uint8Array(assertion.response.clientDataJSON)),
          authenticatorData: bytesToBase64Url(new Uint8Array(assertion.response.authenticatorData)),
          signature: bytesToBase64Url(new Uint8Array(assertion.response.signature)),
        },
      }),
    });
    const verData = await verResp.json().catch(() => ({}));
    if (!verResp.ok || !verData.authenticated) throw new Error(verData.error || "Passkey verification rejected.");
    edgeWorkspaceUnlocked = true;
    edgeAuthState = {
      ...edgeAuthState,
      checked: true,
      authenticated: true,
      needsBootstrap: false,
      method: "passkey",
      expiresAtMs: Number(verData.expiresAtMs || 0),
    };
    await hydrateAuthenticatedWorkspace(endpoints);
    setAuthModalNotice("Signed in with Passkey.", "ok");
    renderAuthWorkspaceModal();
  } catch (err) {
    setAuthModalNotice(err?.message || "Passkey sign-in failed.", "err");
  }
}

async function deleteEdgePasskey(id) {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.passkeyDeleteUrl) return;
  try {
    const res = await edgeFetchJson(endpoints.passkeyDeleteUrl(id), { method: "DELETE" });
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await loadEdgePasskeys();
    setAuthModalNotice("Removed passkey.", "info");
  } catch (err) {
    setAuthModalNotice(err?.message || "Failed to remove passkey.", "err");
  }
}

async function refreshPushSubscriptionState() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    edgePushSubscribed = false;
    return;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    edgePushSubscribed = Boolean(sub);
  } catch {
    edgePushSubscribed = false;
  }
  renderAuthWorkspaceModal();
}

async function enableWebPushAlerts() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.pushVapidUrl || !endpoints?.pushSubscribeUrl) {
    return setAuthModalNotice("Sign in first to enable Web Push alerts.", "err");
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return setAuthModalNotice("Web Push is unavailable in this browser.", "err");
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      renderAuthWorkspaceModal();
      return setAuthModalNotice("Notification permission denied.", "err");
    }
    const vapidRes = await edgeFetchJson(endpoints.pushVapidUrl);
    if (!vapidRes.ok || !vapidRes.data?.publicKey) throw new Error(vapidRes.data?.error || "Missing VAPID public key.");
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(vapidRes.data.publicKey),
      });
    }
    const subRes = await edgeFetchJson(endpoints.pushSubscribeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: sub.toJSON(), label: navigator.platform || "Browser" }),
    });
    if (!subRes.ok) throw new Error(subRes.data?.error || "Push subscription failed.");
    edgePushSubscribed = true;
    setAuthModalNotice("Web Push alerts enabled.", "ok");
    renderAuthWorkspaceModal();
  } catch (err) {
    setAuthModalNotice(err?.message || "Unable to enable Web Push.", "err");
  }
}

async function testWebPushAlert() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.pushTestUrl) return;
  try {
    const res = await edgeFetchJson(endpoints.pushTestUrl, { method: "POST" });
    if (!res.ok) throw new Error(res.data?.error || "Push test failed.");
    setAuthModalNotice(`Test alert dispatched (sent: ${res.data.sent ?? 0}).`, "ok");
  } catch (err) {
    setAuthModalNotice(err?.message || "Push test error.", "err");
  }
}

async function disableWebPushAlerts() {
  const endpoints = getUnifiedEdgeEndpoints();
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    const endpoint = sub?.endpoint || "";
    if (sub) await sub.unsubscribe();
    if (endpoint && isEdgeAuthActive() && endpoints?.pushUnsubscribeUrl) {
      await edgeFetchJson(endpoints.pushUnsubscribeUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint }),
      });
    }
    edgePushSubscribed = false;
    setAuthModalNotice("Web Push alerts disabled on this device.", "info");
    renderAuthWorkspaceModal();
  } catch (err) {
    setAuthModalNotice(err?.message || "Failed to disable push alerts.", "err");
  }
}

async function lockEdgeWorkspace() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (endpoints?.authLogoutUrl) {
    try {
      await edgeRelayAwareFetch(endpoints.authLogoutUrl, { method: "POST" });
    } catch {}
  }
  edgeWorkspaceToken = "";
  edgeWorkspaceUnlocked = false;
  edgeAuthState = { ...edgeAuthState, authenticated: false, method: "", expiresAtMs: 0 };
  edgePasskeys = [];
  edgeRoutines = [];
  edgeOutboxItems = [];
  edgeFollowups = [];
  edgeLocalNodeState = { node: null, lease: null };
  edgeUseExpressRelay = false;
  edgeWsStatus = "locked";
  closeEdgeWebSocket();
  if (edgeSyncTimer) {
    clearTimeout(edgeSyncTimer);
    edgeSyncTimer = null;
  }
  edgeNotifications = loadLocalNotifications();
  edgeReminders = loadLocalReminders();
  updateTopbarAuthBadge();
  setEdgeAuthNotice("Signed out · Cloud sync paused.", "info");
  setAuthModalNotice("Signed out.", "info");
  void loadMcpConnectors({ quiet: true });
  renderTutorRoutingPopover();
  refreshTutorStatusSummary();
  renderTutorAlertsUi();
  if (activeMode === "tasks") renderTasksView();
  if (activeMode === "make") renderMakeView();
  renderAuthWorkspaceModal();
}

// =========================================================================
// Phase 9: Connectors & MCP Management Helpers (Express + Edge Parity)
// =========================================================================

function getMcpApiEndpoints() {
  const endpoints = getEdgeEndpoints();
  if (isEdgeAuthActive() && endpoints?.mcpConnectorsUrl) {
    return {
      runtime: "worker",
      useEdge: true,
      connectorsUrl: endpoints.mcpConnectorsUrl,
      refreshUrl: endpoints.mcpRefreshUrl,
      toggleUrl: endpoints.mcpToggleUrl,
      deleteUrl: endpoints.mcpDeleteUrl,
      readResourceUrl: endpoints.mcpReadResourceUrl,
      attestUrl: endpoints.mcpAttestUrl || null,
      extensionPolicyUrl: endpoints.mcpExtensionPolicyUrl || null,
      tasksUrl: endpoints.mcpTasksUrl || null,
      cancelTaskUrl: endpoints.mcpCancelTaskUrl || null,
      evaluateSecurityUrl: null,
      evalRunUrl: null,
      evalMetricsUrl: null,
      faultModeUrl: null,
      interfaceDesignUrl: null,
      ecosystemUrl: null,
      routingConfigUrl: null,
      routingSimulateUrl: null,
    };
  }
  if (window.location.protocol === "file:") return null;
  return {
    runtime: "express",
    useEdge: false,
    connectorsUrl: resolveSiteUrl("api/mcp/connectors"),
    refreshUrl: id => resolveSiteUrl(`api/mcp/connectors/${encodeURIComponent(id)}/refresh`),
    attestUrl: id => resolveSiteUrl(`api/mcp/connectors/${encodeURIComponent(id)}/attest`),
    extensionPolicyUrl: id => resolveSiteUrl(`api/mcp/connectors/${encodeURIComponent(id)}/extension-policy`),
    tasksUrl: id => resolveSiteUrl(`api/mcp/tasks${id ? `?serverId=${encodeURIComponent(id)}` : ""}`),
    cancelTaskUrl: taskId => resolveSiteUrl(`api/mcp/tasks/${encodeURIComponent(taskId)}/cancel`),
    toggleUrl: id => resolveSiteUrl(`api/mcp/connectors/${encodeURIComponent(id)}/toggle`),
    deleteUrl: id => resolveSiteUrl(`api/mcp/connectors/${encodeURIComponent(id)}`),
    readResourceUrl: resolveSiteUrl("api/mcp/resources/read"),
    evaluateSecurityUrl: resolveSiteUrl("api/mcp/security/evaluate"),
    evalRunUrl: resolveSiteUrl("api/mcp/eval/run"),
    evalMetricsUrl: id => resolveSiteUrl(`api/mcp/eval/metrics${id ? `?serverId=${encodeURIComponent(id)}` : ""}`),
    faultModeUrl: id => resolveSiteUrl(`api/mcp/connectors/${encodeURIComponent(id)}/fault-mode`),
    interfaceDesignUrl: id => resolveSiteUrl(`api/mcp/connectors/${encodeURIComponent(id)}/interface-design`),
    ecosystemUrl: resolveSiteUrl("api/mcp/ecosystem"),
    routingConfigUrl: resolveSiteUrl("api/mcp/routing-config"),
    routingSimulateUrl: resolveSiteUrl("api/mcp/routing/simulate"),
  };
}

async function mcpFetchJson(url, opts = {}, useEdge = false) {
  if (useEdge) return edgeFetchJson(url, opts);
  const resp = await fetch(url, { cache: "no-store", ...opts });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

function rebuildFlattenedMcpResources() {
  const flat = [];
  for (const conn of mcpConnectors) {
    if (!conn || !conn.enabled || !Array.isArray(conn.resources)) continue;
    for (const r of conn.resources) {
      if (!r || !r.uri) continue;
      flat.push({
        serverId: conn.id,
        serverName: conn.name,
        runtime: mcpRuntimeMode,
        uri: r.uri,
        name: r.name || r.uri,
        description: r.description || "",
        mimeType: r.mimeType || "text/plain",
      });
    }
  }
  mcpResources = flat;
}

async function loadMcpConnectors({ quiet = true } = {}) {
  const api = getMcpApiEndpoints();
  if (!api) {
    mcpConnectors = [];
    mcpResources = [];
    mcpLoadedOnce = true;
    mcpLoadError = "MCP connectors require Express server or unlocked Cloudflare Worker.";
    renderMcpSection();
    return [];
  }
  try {
    const res = await mcpFetchJson(api.connectorsUrl, { method: "GET" }, api.useEdge);
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    const list = Array.isArray(res.data?.connectors) ? res.data.connectors : [];
    mcpConnectors = list.map(c => normalizeMcpConnectorPublic(c, list)).filter(Boolean);
    if (res.data?.routingConfig && typeof res.data.routingConfig === "object") {
      mcpRoutingConfig = normalizeEcosystemRoutingConfig(res.data.routingConfig);
    }
    if (Array.isArray(res.data?.asyncTasks)) {
      mcpAsyncTasks = res.data.asyncTasks.map(t => normalizeMcpTaskRecord(t)).filter(t => t.taskId);
    }
    mcpRuntimeMode = res.data?.runtime || api.runtime;
    mcpLoadedOnce = true;
    mcpLoadError = "";
    rebuildFlattenedMcpResources();
  } catch (err) {
    mcpLoadedOnce = true;
    if (!quiet) mcpLoadError = err?.message || "Failed to load MCP connectors.";
  }
  renderMcpSection();
  if (tutorLibraryOpen) renderTutorLibraryHub();
  return mcpConnectors;
}

function setMcpFormNotice(msg = "", kind = "info") {
  const el = document.getElementById("tutorMcpFormNotice");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

function renderMcpSection() {
  const summaryEl = document.getElementById("tutorMcpSummary");
  const listEl = document.getElementById("tutorMcpList");
  const addForm = document.getElementById("tutorMcpAddForm");
  const addBtn = document.getElementById("tutorMcpToggleAddBtn");
  const transportSel = document.getElementById("tutorMcpTransportSelect");
  const httpFields = document.getElementById("tutorMcpHttpFields");
  const stdioFields = document.getElementById("tutorMcpStdioFields");

  if (addForm) addForm.classList.toggle("hidden", !mcpAddOpen);
  if (addBtn) addBtn.setAttribute("aria-expanded", mcpAddOpen ? "true" : "false");

  const api = getMcpApiEndpoints();
  if (transportSel) {
    const stdioOpt = transportSel.querySelector('option[value="stdio"]');
    if (stdioOpt) {
      stdioOpt.disabled = Boolean(api?.useEdge);
      stdioOpt.textContent = api?.useEdge ? "Local stdio (Express only)" : "Local stdio (Express)";
    }
    if (api?.useEdge && transportSel.value === "stdio") transportSel.value = "http";
    const isStdio = transportSel.value === "stdio";
    if (httpFields) httpFields.classList.toggle("hidden", isStdio);
    if (stdioFields) stdioFields.classList.toggle("hidden", !isStdio);
  }

  const secSummaryEl = document.getElementById("tutorMcpSecuritySummary");
  const totalTools = mcpConnectors.reduce((acc, c) => acc + (c.enabled ? (c.tools?.length || 0) : 0), 0);
  const enabledCount = mcpConnectors.filter(c => c.enabled).length;
  const auditedList = mcpConnectors.map(c => c.securityAudit || auditMcpConnectorSecurity(c, mcpConnectors));
  const attestedCount = auditedList.filter(a => a.attested).length;
  const quarantinedCount = auditedList.reduce((acc, a) => acc + (a.quarantinedTools?.length || 0), 0);
  const driftCount = auditedList.filter(a => a.driftDetected).length;
  const unauthCount = auditedList.filter(a => a.unauthenticatedRemote).length;

  if (summaryEl) {
    if (mcpLoadError) {
      summaryEl.textContent = mcpLoadError;
      summaryEl.className = "meta err-txt tabular";
    } else if (!mcpLoadedOnce) {
      summaryEl.textContent = "Loading active MCP connectors...";
      summaryEl.className = "meta tabular";
    } else {
      const rtLabel = mcpRuntimeMode === "worker" ? "Cloudflare Worker" : "Express";
      const routeTag =
        mcpRoutingConfig.mode === "rag_mcp_adaptive"
          ? `RAG-MCP Top-${mcpRoutingConfig.topK}`
          : mcpRoutingConfig.mode === "delegate_specialized"
            ? `Delegated Top-${mcpRoutingConfig.topK}`
            : `cap ${MCP_MAX_TOOLS_PER_TURN}/turn`;
      summaryEl.className = "meta tabular";
      summaryEl.textContent = `${enabledCount}/${mcpConnectors.length} active (${rtLabel}) · ${totalTools} tools (${routeTag}) · ${mcpResources.length} resources`;
    }
  }
  if (secSummaryEl) {
    if (!mcpLoadedOnce || !mcpConnectors.length) {
      secSummaryEl.textContent = "";
      secSummaryEl.className = "meta tabular";
    } else {
      const parts = [
        `AttestMCP: ${attestedCount}/${mcpConnectors.length} attested`,
        `${quarantinedCount} quarantined`,
        `${driftCount} drift`,
      ];
      if (unauthCount > 0) parts.push(`${unauthCount} unauth HTTP`);
      secSummaryEl.textContent = `MCPInspect & ShieldMCP · ${parts.join(" · ")}`;
      secSummaryEl.className =
        quarantinedCount > 0 || driftCount > 0
          ? "meta err-txt tabular"
          : unauthCount > 0
            ? "meta warn-txt tabular"
            : "meta ok-txt tabular";
    }
  }

  if (!listEl) return;
  listEl.innerHTML = "";
  if (!mcpConnectors.length) {
    const empty = document.createElement("div");
    empty.className = "meta";
    empty.textContent = mcpLoadedOnce
      ? "No MCP connectors configured yet. Click + Add Connector above to connect an external tool server."
      : "Connecting to MCP registry...";
    listEl.appendChild(empty);
    renderMcpInspectorDrawer();
    return;
  }

  mcpConnectors.forEach(conn => {
    const card = document.createElement("div");
    card.className = "tutor-mcp-card" + (conn.enabled ? "" : " disabled");
    card.dataset.mcpId = conn.id;

    const roles = Array.isArray(conn.enabledRoles) ? conn.enabledRoles : ["coordinator", "worker"];
    const scopeParts = [];
    if (roles.includes("coordinator")) scopeParts.push("Coord");
    if (roles.includes("worker")) scopeParts.push("Workers");
    const policyLabel = (conn.writePolicy === "deny" || conn.writePolicy === "read_only") ? "Read-only" : "Ask writes";
    const statusCls = conn.status === "error" ? "err" : (conn.enabled ? "hit" : "");
    const statusText = conn.enabled ? (conn.status || "ready") : "disabled";
    const isBuiltIn = Boolean(conn.builtIn || conn.transport === "builtin");
    const audit = conn.securityAudit || auditMcpConnectorSecurity(conn, mcpConnectors);
    const shortDigest = audit.manifestDigest ? audit.manifestDigest.slice(0, 14) : "unhashed";
    let secTone = "ok";
    let secLabel = `Attested · Clean · ${shortDigest}`;
    if (audit.driftDetected) {
      secTone = "err";
      secLabel = `Drift Detected · Execution Blocked · ${shortDigest}`;
    } else if (audit.quarantinedTools.length > 0) {
      secTone = "err";
      secLabel = `${audit.quarantinedTools.length} Quarantined Tool(s) · ${shortDigest}`;
    } else if (conn.faultInjection?.mode && conn.faultInjection.mode !== "none") {
      secTone = "warn";
      secLabel = `Fault Drill: ${conn.faultInjection.mode} · ${shortDigest}`;
    } else if (conn.interfaceDesign?.interfaceProfile && conn.interfaceDesign.interfaceProfile !== "full") {
      secTone = "ok";
      secLabel = `Scoped (${conn.interfaceDesign.interfaceProfile})${conn.interfaceDesign.augmentDescriptions ? " · Augmented" : ""} · ${shortDigest}`;
    } else if (conn.interfaceDesign?.augmentDescriptions) {
      secTone = "ok";
      secLabel = `Attested · Augmented Schemas · ${shortDigest}`;
    } else if (audit.unauthenticatedRemote) {
      secTone = "warn";
      secLabel = `Remote Auth Missing · ${shortDigest}`;
    } else if (!audit.attested) {
      secTone = "warn";
      secLabel = `Unattested Manifest · ${shortDigest}`;
    }

    const proto = normalizeMcpProtocolProfile(conn.protocolProfile, { transport: conn.transport });
    const protoTag = proto.stateless ? `${proto.protocolVersion} · Stateless` : `${proto.protocolVersion} · Session`;

    card.innerHTML = `
      <div>
        <div class="tutor-mcp-card-head">
          <div class="tutor-mcp-card-title">${escapeHtml(conn.name)}</div>
          <span class="meta-tag ${statusCls}">${escapeHtml(statusText)}</span>
        </div>
        <div class="tutor-mcp-card-meta tabular">
          <span>${escapeHtml(conn.transport)}</span>
          <span>·</span>
          <span>${escapeHtml(protoTag)}</span>
          <span>·</span>
          <span>${conn.tools.length} tools</span>
          <span>·</span>
          <span>${conn.resources.length} res</span>
          <span>·</span>
          <span>${escapeHtml(scopeParts.join("+") || "None")}</span>
          <span>·</span>
          <span>${escapeHtml(policyLabel)}</span>
        </div>
        <div class="tutor-mcp-card-security ${secTone} tabular">${escapeHtml(secLabel)}</div>
        ${conn.lastError ? `<div class="meta err-txt" style="margin-top:4px;">${escapeHtml(conn.lastError)}</div>` : ""}
      </div>
      <div class="tutor-mcp-card-actions"></div>`;

    const actRow = card.querySelector(".tutor-mcp-card-actions");
    const inspectBtn = document.createElement("button");
    inspectBtn.type = "button";
    inspectBtn.className = "batch-btn";
    inspectBtn.textContent = mcpInspectedId === conn.id ? "Hide Audit" : "Inspect";
    inspectBtn.setAttribute("aria-expanded", mcpInspectedId === conn.id ? "true" : "false");
    inspectBtn.onclick = () => {
      mcpInspectedId = mcpInspectedId === conn.id ? "" : conn.id;
      renderMcpSection();
    };
    actRow.appendChild(inspectBtn);

    if (!isBuiltIn && (audit.driftDetected || !audit.attested) && api?.attestUrl) {
      const attestBtn = document.createElement("button");
      attestBtn.type = "button";
      attestBtn.className = "good-btn";
      attestBtn.textContent = "Trust Manifest";
      attestBtn.onclick = () => void handleAttestMcpConnector(conn.id, attestBtn);
      actRow.appendChild(attestBtn);
    }

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "batch-btn";
    toggleBtn.textContent = conn.enabled ? "Disable" : "Enable";
    toggleBtn.onclick = () => void handleToggleMcpConnector(conn.id, { enabled: !conn.enabled });
    actRow.appendChild(toggleBtn);

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "batch-btn";
    refreshBtn.textContent = "Refresh";
    refreshBtn.onclick = () => void handleRefreshMcpConnector(conn.id, refreshBtn);
    actRow.appendChild(refreshBtn);

    if (!isBuiltIn) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "rec-btn";
      delBtn.textContent = "Remove";
      delBtn.onclick = () => void handleDeleteMcpConnector(conn.id);
      actRow.appendChild(delBtn);
    }

    listEl.appendChild(card);
  });

  renderMcpInspectorDrawer();
}

function renderMcpInspectorDrawer() {
  const drawer = document.getElementById("tutorMcpInspectorDrawer");
  if (!drawer) return;
  const conn = mcpConnectors.find(c => c.id === mcpInspectedId) || null;
  if (!conn) {
    drawer.classList.add("hidden");
    return;
  }
  drawer.classList.remove("hidden");
  const audit = conn.securityAudit || auditMcpConnectorSecurity(conn, mcpConnectors);
  const titleEl = document.getElementById("tutorMcpInspectorTitle");
  const metaEl = document.getElementById("tutorMcpInspectorMeta");
  const attestBtn = document.getElementById("tutorMcpInspectorAttestBtn");
  const findingsEl = document.getElementById("tutorMcpInspectorFindings");
  const toolsEl = document.getElementById("tutorMcpInspectorTools");
  const toolSelect = document.getElementById("tutorMcpGuardToolSelect");
  const argsInput = document.getElementById("tutorMcpGuardArgsInput");
  const api = getMcpApiEndpoints();

  if (titleEl) titleEl.textContent = `${conn.name} — MCPInspect & ShieldMCP Audit`;
  if (metaEl) {
    const authText = conn.builtIn ? "Built-in local" : conn.hasAuth ? "Bearer auth configured" : "No auth header";
    const attestText = audit.driftDetected
      ? `DRIFT (pinned ${audit.attestedDigest || "none"} vs ${audit.manifestDigest})`
      : audit.attested
        ? `Attested (${audit.manifestDigest})`
        : `Unattested (${audit.manifestDigest})`;
    metaEl.textContent = `${conn.transport} · ${authText} · ${attestText}`;
  }
  if (attestBtn) {
    const showAttest = Boolean(!conn.builtIn && (audit.driftDetected || !audit.attested) && api?.attestUrl);
    attestBtn.classList.toggle("hidden", !showAttest);
    attestBtn.onclick = () => void handleAttestMcpConnector(conn.id, attestBtn);
  }

  if (findingsEl) {
    findingsEl.innerHTML = "";
    if (!audit.findings.length) {
      const okRow = document.createElement("div");
      okRow.className = "tutor-mcp-finding-row";
      okRow.textContent = "MCPInspect Clean: No tool description poisoning, schema hijacks, name collisions, or manifest drift detected.";
      findingsEl.appendChild(okRow);
    } else {
      audit.findings.forEach(f => {
        const row = document.createElement("div");
        row.className = `tutor-mcp-finding-row ${f.severity === "critical" ? "critical" : "warn"}`;
        row.textContent = `${f.severity === "critical" ? "Critical" : "Warning"} · ${f.label}`;
        findingsEl.appendChild(row);
      });
    }
  }

  if (toolsEl) {
    toolsEl.innerHTML = "";
    const reports = audit.toolReports || [];
    if (!reports.length) {
      const empty = document.createElement("div");
      empty.className = "tutor-mcp-tool-row";
      empty.innerHTML = `<span class="meta">No tools discovered on this connector.</span>`;
      toolsEl.appendChild(empty);
    } else {
      reports.forEach(rep => {
        const toolObj = (conn.tools || []).find(t => t.name === rep.toolName) || {};
        const row = document.createElement("div");
        row.className = "tutor-mcp-tool-row";
        const statusClass = rep.quarantined ? "err" : rep.findings?.length ? "warn" : "ok";
        const statusLabel = rep.quarantined
          ? "Quarantined (blocked from LLM)"
          : rep.findings?.length
            ? "Warning"
            : "Clean";
        row.innerHTML = `
          <div class="tutor-mcp-tool-top">
            <span class="tutor-mcp-tool-name">${escapeHtml(rep.toolName)}</span>
            <span class="tutor-mcp-tool-meta ${statusClass} tabular">${escapeHtml(rep.accessLevel)} · ${escapeHtml(statusLabel)}</span>
          </div>
          <div class="meta">${escapeHtml(toolObj.description || "No description")}</div>`;
        toolsEl.appendChild(row);
      });
    }
  }

  if (toolSelect) {
    const prev = toolSelect.value;
    toolSelect.innerHTML = "";
    const tools = Array.isArray(conn.tools) ? conn.tools : [];
    tools.forEach(t => {
      const opt = document.createElement("option");
      opt.value = t.name;
      opt.textContent = `${t.name} (${classifyMcpToolAccess(t)})`;
      toolSelect.appendChild(opt);
    });
    if (prev && tools.some(t => t.name === prev)) {
      toolSelect.value = prev;
    } else if (tools.length && argsInput && !argsInput.value.trim()) {
      argsInput.value = JSON.stringify({ subject: "Quant", query: "Ratio DI" });
    }
  }

  renderMcpInspectorReliability(conn);
  renderMcpInspectorDesign(conn);
  renderMcpInspectorRouting(conn);
}

function renderMcpInspectorReliability(conn) {
  const secBtn = document.getElementById("tutorMcpTabSecurityBtn");
  const relBtn = document.getElementById("tutorMcpTabReliabilityBtn");
  const desBtn = document.getElementById("tutorMcpTabDesignBtn");
  const routeBtn = document.getElementById("tutorMcpTabRoutingBtn");
  const secPane = document.getElementById("tutorMcpSecurityPane");
  const relPane = document.getElementById("tutorMcpReliabilityPane");
  const desPane = document.getElementById("tutorMcpDesignPane");
  const routePane = document.getElementById("tutorMcpRoutingPane");
  const activeTab =
    mcpInspectorTab === "reliability"
      ? "reliability"
      : mcpInspectorTab === "design"
        ? "design"
        : mcpInspectorTab === "routing"
          ? "routing"
          : "security";

  if (secBtn) {
    secBtn.classList.toggle("active", activeTab === "security");
    secBtn.setAttribute("aria-selected", activeTab === "security" ? "true" : "false");
  }
  if (relBtn) {
    relBtn.classList.toggle("active", activeTab === "reliability");
    relBtn.setAttribute("aria-selected", activeTab === "reliability" ? "true" : "false");
  }
  if (desBtn) {
    desBtn.classList.toggle("active", activeTab === "design");
    desBtn.setAttribute("aria-selected", activeTab === "design" ? "true" : "false");
  }
  if (routeBtn) {
    routeBtn.classList.toggle("active", activeTab === "routing");
    routeBtn.setAttribute("aria-selected", activeTab === "routing" ? "true" : "false");
  }
  if (secPane) secPane.classList.toggle("hidden", activeTab !== "security");
  if (relPane) relPane.classList.toggle("hidden", activeTab !== "reliability");
  if (desPane) desPane.classList.toggle("hidden", activeTab !== "design");
  if (routePane) routePane.classList.toggle("hidden", activeTab !== "routing");

  const metrics = conn.telemetry || summarizeConnectorMetrics([]);
  const telemetryEl = document.getElementById("tutorMcpTelemetryGrid");
  if (telemetryEl) {
    const items = [
      { label: "Total Calls", value: String(metrics.totalCalls || 0) },
      { label: "Success Rate", value: `${metrics.successRatePct ?? 100}%` },
      { label: "Recovered Faults", value: String(metrics.recoveredCount || 0) },
      { label: "p50 / p95 ms", value: `${metrics.p50LatencyMs || 0} / ${metrics.p95LatencyMs || 0}` },
    ];
    telemetryEl.innerHTML = items
      .map(
        item => `
        <div class="tutor-mcp-metric-cell">
          <span class="tutor-mcp-metric-label">${escapeHtml(item.label)}</span>
          <span class="tutor-mcp-metric-val">${escapeHtml(item.value)}</span>
        </div>`
      )
      .join("");
  }

  const faultSel = document.getElementById("tutorMcpFaultModeSelect");
  const faultStatus = document.getElementById("tutorMcpFaultStatus");
  const activeFault = conn.faultInjection?.mode || "none";
  if (faultSel) {
    if (!faultSel.options.length) {
      MCP_FAULT_PROFILES.forEach(p => {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = p.label;
        faultSel.appendChild(opt);
      });
    }
    faultSel.value = MCP_FAULT_PROFILES.some(p => p.id === activeFault) ? activeFault : "none";
  }
  if (faultStatus) {
    const profile = MCP_FAULT_PROFILES.find(p => p.id === activeFault);
    faultStatus.textContent =
      activeFault === "none"
        ? "Normal execution (no synthetic fault armed)"
        : `Armed: ${profile?.label || activeFault} — ${profile?.description || ""}`;
    faultStatus.className = activeFault === "none" ? "meta tabular" : "meta warn-txt tabular";
  }

  const suiteSel = document.getElementById("tutorMcpEvalSuiteSelect");
  if (suiteSel && !suiteSel.options.length) {
    MCP_EVAL_SUITES.forEach(s => {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = s.label;
      suiteSel.appendChild(opt);
    });
  }

  const runBtn = document.getElementById("tutorMcpRunEvalBtn");
  if (runBtn) {
    runBtn.disabled = mcpEvalRunning;
    runBtn.textContent = mcpEvalRunning ? "Running Benchmark..." : "Run Reliability Benchmark";
  }

  const report = mcpEvalReportsByServer.get(conn.id) || null;
  const summaryEl = document.getElementById("tutorMcpEvalSummary");
  const dimsEl = document.getElementById("tutorMcpEvalDimensions");
  const casesEl = document.getElementById("tutorMcpEvalCases");

  if (!report) {
    if (summaryEl) {
      summaryEl.textContent = "Run a deterministic benchmark across grounded execution, MCP-Injector faults, policy compliance, and latency overhead.";
      summaryEl.className = "meta tabular";
    }
    if (dimsEl) dimsEl.innerHTML = "";
    if (casesEl) casesEl.innerHTML = "";
    return;
  }

  if (summaryEl) {
    summaryEl.textContent = `Benchmark ${report.runId} · ${report.passedCount}/${report.totalCount} probes passed (${report.overallScorePct}%) · ${report.durationMs}ms total`;
    summaryEl.className = report.overallScorePct === 100 ? "meta ok-txt tabular" : report.overallScorePct >= 75 ? "meta warn-txt tabular" : "meta err-txt tabular";
  }
  if (dimsEl) {
    dimsEl.innerHTML = (report.dimensions || [])
      .map(d => {
        const cls = d.scorePct === 100 ? "ok" : d.scorePct < 70 ? "err" : "";
        return `
          <div class="tutor-mcp-dim-card">
            <span class="tutor-mcp-dim-title">${escapeHtml(d.label)}</span>
            <span class="tutor-mcp-dim-score ${cls}">${d.passed}/${d.total} (${d.scorePct}%)</span>
            <span class="meta tabular">avg ${d.avgLatencyMs}ms</span>
          </div>`;
      })
      .join("");
  }
  if (casesEl) {
    casesEl.innerHTML = (report.cases || [])
      .map(
        c => `
        <div class="tutor-mcp-eval-case-row">
          <div class="tutor-mcp-eval-case-top">
            <strong>${escapeHtml(c.title)}</strong>
            <span class="tutor-mcp-eval-case-status ${c.passed ? "ok" : "err"}">${c.passed ? "PASS" : "FAIL"} · ${c.durationMs}ms</span>
          </div>
          <div class="meta">${escapeHtml(c.detail)}</div>
        </div>`
      )
      .join("");
  }
}

async function handleApplyMcpFaultMode() {
  const conn = mcpConnectors.find(c => c.id === mcpInspectedId) || null;
  const faultSel = document.getElementById("tutorMcpFaultModeSelect");
  const applyBtn = document.getElementById("tutorMcpApplyFaultBtn");
  const api = getMcpApiEndpoints();
  if (!conn || !faultSel) return;
  const mode = faultSel.value || "none";
  if (!api?.faultModeUrl) {
    mcpLoadError = "Fault drill configuration requires Express runtime.";
    renderMcpSection();
    return;
  }
  if (applyBtn) {
    applyBtn.disabled = true;
    applyBtn.textContent = "Applying...";
  }
  try {
    const res = await mcpFetchJson(
      api.faultModeUrl(conn.id),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, probability: 1, recoverOnRetry: true }),
      },
      false
    );
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await loadMcpConnectors({ quiet: false });
  } catch (err) {
    mcpLoadError = err?.message || "Failed to update fault mode.";
    renderMcpSection();
  } finally {
    if (applyBtn) {
      applyBtn.disabled = false;
      applyBtn.textContent = "Apply Fault Mode";
    }
  }
}

function renderMcpInspectorDesign(conn) {
  const designAudit = conn.designAudit || analyzeMcpInterfaceDesign(conn, mcpConnectors);
  const kpiEl = document.getElementById("tutorMcpDesignKpis");
  const statusEl = document.getElementById("tutorMcpDesignStatus");
  const profileSel = document.getElementById("tutorMcpDesignProfileSelect");
  const augmentCheck = document.getElementById("tutorMcpDesignAugmentCheck");
  const capSummaryEl = document.getElementById("tutorMcpProtocolCapSummary");
  const toolListEl = document.getElementById("tutorMcpDesignToolList");

  const gran = designAudit.granularity || {};
  const budget = designAudit.tokenBudget || {};
  const cap = designAudit.protocolCapabilities || {};

  if (kpiEl) {
    const budgetText = budget.savedTokens > 0
      ? `~${budget.effectiveTokens} tok (-${budget.savedPct}%)`
      : `~${budget.effectiveTokens || 0} tok`;
    const kpis = [
      { label: "Active Tools", value: `${gran.activeToolCount ?? 0} / ${gran.toolCount ?? 0}` },
      { label: "Schema Richness", value: `${designAudit.schemaRichnessPct ?? 100}%` },
      { label: "Smells Detected", value: String(designAudit.effectiveSmells ?? 0) },
      { label: "Declaration Budget", value: budgetText },
    ];
    kpiEl.innerHTML = kpis
      .map(
        item => `
        <div class="tutor-mcp-metric-cell">
          <span class="tutor-mcp-metric-label">${escapeHtml(item.label)}</span>
          <span class="tutor-mcp-metric-val">${escapeHtml(item.value)}</span>
        </div>`
      )
      .join("");
  }

  if (statusEl) {
    statusEl.textContent = `${gran.tierLabel || "Interface Surface"} — ${gran.recommendation || ""}`;
    statusEl.className = gran.tierId === "overloaded" ? "meta warn-txt tabular" : "meta tabular";
  }

  if (profileSel) {
    if (!profileSel.options.length) {
      MCP_INTERFACE_PROFILES.forEach(p => {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = p.label;
        profileSel.appendChild(opt);
      });
    }
    const activeProfile = designAudit.interfaceDesign?.interfaceProfile || "full";
    profileSel.value = MCP_INTERFACE_PROFILES.some(p => p.id === activeProfile) ? activeProfile : "full";
  }

  if (augmentCheck) {
    augmentCheck.checked = Boolean(designAudit.interfaceDesign?.augmentDescriptions);
  }

  if (capSummaryEl) {
    const modeTxt = cap.stateless ? "Stateless (1 RPC/call)" : `Session Init (${cap.roundTripsPerCall ?? 3} RPC/call)`;
    const asyncTxt = cap.supportsAsyncTasks ? "Async Tasks: Ready" : "Async Tasks: Sync only";
    capSummaryEl.textContent = `Protocol ${cap.protocolVersion || "2026-07-28"} · ${modeTxt} · ${asyncTxt} · Transport: ${cap.transport || "builtin"} · Resources: ${cap.resourceCount ?? 0} · Annotations: ${cap.annotationCoveragePct ?? 100}% · Read/Write: ${cap.readToolCount ?? 0}/${cap.writeToolCount ?? 0}`;
  }

  const extStatusEl = document.getElementById("tutorMcpExtStatus");
  const appsOptInCheck = document.getElementById("tutorMcpAppsOptInCheck");
  const taskListEl = document.getElementById("tutorMcpAsyncTaskList");
  const audit = conn.securityAudit || auditMcpConnectorSecurity(conn, mcpConnectors);
  const proto = normalizeMcpProtocolProfile(conn.protocolProfile, { transport: conn.transport });
  const isBuiltIn = Boolean(conn.builtIn || conn.transport === "builtin");
  const api = getMcpApiEndpoints();

  if (extStatusEl) {
    if (isBuiltIn) {
      extStatusEl.textContent = `Built-in connector runs locally on Stateless ${proto.protocolVersion} (${proto.extensions.asyncTasks ? "Async Tasks enabled" : "Sync"}) · External MCP Apps N/A.`;
      extStatusEl.className = "meta tabular";
    } else if (audit.driftDetected) {
      extStatusEl.textContent = "AttestMCP drift detected — Sandboxed MCP Apps revoked & locked until manifest is re-attested.";
      extStatusEl.className = "meta err-txt tabular";
    } else if (!audit.attested) {
      extStatusEl.textContent = "Unattested manifest — trust manifest in Security Audit before opting into Sandboxed MCP Apps.";
      extStatusEl.className = "meta warn-txt tabular";
    } else if (!proto.extensions.mcpAppsAdvertised) {
      extStatusEl.textContent = `Attested (${proto.protocolVersion}) · ${proto.extensions.asyncTasks ? "Async Tasks ready" : "Sync tool calls"} · Server did not advertise MCP Apps UI.`;
      extStatusEl.className = "meta tabular";
    } else if (proto.extensions.mcpAppsOptIn) {
      extStatusEl.textContent = "Attested · Sandboxed MCP Apps UI opted in (frame sandbox enforced; auto-revokes on drift).";
      extStatusEl.className = "meta ok-txt tabular";
    } else {
      extStatusEl.textContent = "Server advertised external MCP Apps UI — opt in to allow sandboxed frame execution.";
      extStatusEl.className = "meta warn-txt tabular";
    }
  }

  if (appsOptInCheck) {
    const optedIn = Boolean(proto.extensions.mcpAppsOptIn);
    appsOptInCheck.checked = optedIn;
    const canEnable = Boolean(api?.extensionPolicyUrl && !isBuiltIn && audit.attested && !audit.driftDetected && proto.extensions.mcpAppsAdvertised);
    appsOptInCheck.disabled = optedIn ? !api?.extensionPolicyUrl : !canEnable;
  }

  if (taskListEl) {
    taskListEl.innerHTML = "";
    const connTasks = mcpAsyncTasks.filter(t => !t.connectorId || t.connectorId === conn.id);
    if (!connTasks.length) {
      const empty = document.createElement("div");
      empty.className = "tutor-mcp-eval-case-row";
      const emptyMeta = document.createElement("div");
      emptyMeta.className = "meta";
      emptyMeta.textContent = "No async MCP tasks queued or active for this connector. Long-running tool calls appear here with cooperative cancellation.";
      empty.appendChild(emptyMeta);
      taskListEl.appendChild(empty);
    } else {
      connTasks.forEach(t => {
        const row = document.createElement("div");
        row.className = "tutor-mcp-eval-case-row";

        const top = document.createElement("div");
        top.className = "tutor-mcp-eval-case-top";

        const left = document.createElement("span");
        const strongTool = document.createElement("strong");
        strongTool.textContent = t.toolName || "mcp_tool";
        left.appendChild(strongTool);
        const idMeta = document.createElement("span");
        idMeta.className = "meta";
        idMeta.textContent = ` · ${t.taskId}`;
        left.appendChild(idMeta);

        const right = document.createElement("span");
        const stCls =
          t.status === "completed"
            ? "ok"
            : t.status === "failed" || t.status === "cancelled"
              ? "err"
              : "warn";
        right.className = `tutor-mcp-eval-case-status ${stCls}`;
        const updatedTxt = t.updatedAt ? String(t.updatedAt).slice(11, 19) : "";
        right.textContent = `${t.status}${updatedTxt ? ` · ${updatedTxt}Z` : ""}`;

        top.appendChild(left);
        top.appendChild(right);
        row.appendChild(top);

        const detail = document.createElement("div");
        detail.className = "tutor-mcp-eval-case-top";
        const msgEl = document.createElement("span");
        msgEl.className = "meta";
        msgEl.textContent = t.statusMessage || "Async MCP polling";
        detail.appendChild(msgEl);

        if (t.status === "working" || t.status === "input_required") {
          const cancelBtn = document.createElement("button");
          cancelBtn.type = "button";
          cancelBtn.className = "rec-btn";
          cancelBtn.textContent = "Cancel Task";
          cancelBtn.onclick = () => void handleCancelMcpAsyncTask(t.taskId, cancelBtn);
          detail.appendChild(cancelBtn);
        }

        row.appendChild(detail);
        taskListEl.appendChild(row);
      });
    }
  }

  if (toolListEl) {
    const rows = designAudit.toolDesigns || [];
    const augmentOn = Boolean(designAudit.interfaceDesign?.augmentDescriptions);
    if (!rows.length) {
      toolListEl.innerHTML = `<div class="tutor-mcp-eval-case-row"><div class="meta">No tools discovered to analyze.</div></div>`;
    } else {
      toolListEl.innerHTML = "";
      rows.forEach(td => {
        const row = document.createElement("div");
        row.className = "tutor-mcp-eval-case-row";
        const effSmells = augmentOn ? td.remainingSmellCount : td.smellCount;
        const effRichness = augmentOn ? td.postSchemaRichnessPct : td.schemaRichnessPct;
        const statusCls = effSmells === 0 ? "ok" : "warn";
        const smellSummary = augmentOn
          ? (td.remainingSmellCount ? td.remainingSmells.map(s => s.code).join(", ") : "All description/schema smells resolved via Auto-Augment")
          : (td.smellCount ? td.smells.map(s => s.code).join(", ") : "Clean description and schema");

        const top = document.createElement("div");
        top.className = "tutor-mcp-eval-case-top";
        top.innerHTML = `
          <span><strong>${escapeHtml(td.toolName)}</strong> · <span class="meta">${escapeHtml(td.accessLevel)} · ${td.activeInProfile ? "Active" : "Scoped out"}</span></span>
          <span class="tutor-mcp-design-tool-meta ${statusCls}">${effRichness}% schema · ${effSmells} smell${effSmells === 1 ? "" : "s"} · ${td.documentedParamCount}/${td.paramCount} params · ~${augmentOn ? td.augmentedTokensEstimate : td.rawTokensEstimate} tok</span>`;

        const detail = document.createElement("div");
        detail.className = "meta";
        detail.textContent = smellSummary;

        row.appendChild(top);
        row.appendChild(detail);

        if (augmentOn || td.smellCount > 0) {
          const preview = document.createElement("div");
          preview.className = "tutor-mcp-design-preview";
          preview.textContent = augmentOn
            ? `Augmented: ${td.augmentedDescription}`
            : `Suggested Augment: ${td.augmentedDescription}`;
          row.appendChild(preview);
        }

        toolListEl.appendChild(row);
      });
    }
  }
}

async function handleToggleMcpAppsOptIn() {
  const conn = mcpConnectors.find(c => c.id === mcpInspectedId) || null;
  const checkEl = document.getElementById("tutorMcpAppsOptInCheck");
  const extStatusEl = document.getElementById("tutorMcpExtStatus");
  const api = getMcpApiEndpoints();
  if (!conn || !checkEl) return;
  const nextOptIn = Boolean(checkEl.checked);
  if (!api?.extensionPolicyUrl) {
    checkEl.checked = !nextOptIn;
    if (extStatusEl) {
      extStatusEl.textContent = "Extension policy requires an active Express or Edge runtime.";
      extStatusEl.className = "meta err-txt tabular";
    }
    return;
  }
  checkEl.disabled = true;
  try {
    const res = await mcpFetchJson(
      api.extensionPolicyUrl(conn.id),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mcpAppsOptIn: nextOptIn }),
      },
      api.useEdge
    );
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await loadMcpConnectors({ quiet: false });
  } catch (err) {
    renderMcpInspectorDesign(conn);
    if (extStatusEl) {
      extStatusEl.textContent = err?.message || "Failed to update MCP Apps extension policy.";
      extStatusEl.className = "meta err-txt tabular";
    }
  }
}

async function handleRefreshMcpTasks({ quiet = false } = {}) {
  const conn = mcpConnectors.find(c => c.id === mcpInspectedId) || null;
  const refreshBtn = document.getElementById("tutorMcpRefreshTasksBtn");
  const api = getMcpApiEndpoints();
  if (!api?.tasksUrl) return;
  if (!quiet && refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.textContent = "Refreshing...";
  }
  try {
    const res = await mcpFetchJson(api.tasksUrl(conn?.id || ""), { method: "GET" }, api.useEdge);
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    const fetched = (Array.isArray(res.data?.tasks) ? res.data.tasks : []).map(t => normalizeMcpTaskRecord(t)).filter(t => t.taskId);
    if (conn?.id) {
      mcpAsyncTasks = [...fetched, ...mcpAsyncTasks.filter(t => t.connectorId !== conn.id)].slice(0, 60);
    } else {
      mcpAsyncTasks = fetched.slice(0, 60);
    }
    if (conn) renderMcpInspectorDesign(conn);
  } catch (err) {
    if (!quiet) {
      const extStatusEl = document.getElementById("tutorMcpExtStatus");
      if (extStatusEl) {
        extStatusEl.textContent = err?.message || "Failed to refresh async MCP tasks.";
        extStatusEl.className = "meta err-txt tabular";
      }
    }
  } finally {
    if (!quiet && refreshBtn) {
      refreshBtn.disabled = false;
      refreshBtn.textContent = "Refresh Tasks";
    }
  }
}

async function handleCancelMcpAsyncTask(taskId, btnEl = null) {
  const conn = mcpConnectors.find(c => c.id === mcpInspectedId) || null;
  const api = getMcpApiEndpoints();
  if (!api?.cancelTaskUrl || !taskId) return;
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "Cancelling...";
  }
  try {
    const res = await mcpFetchJson(api.cancelTaskUrl(taskId), { method: "POST" }, api.useEdge);
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await handleRefreshMcpTasks();
  } catch (err) {
    const extStatusEl = document.getElementById("tutorMcpExtStatus");
    if (extStatusEl) {
      extStatusEl.textContent = err?.message || "Failed to cancel async MCP task.";
      extStatusEl.className = "meta err-txt tabular";
    }
    if (conn) renderMcpInspectorDesign(conn);
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = "Cancel Task";
    }
  }
}

async function handleApplyMcpInterfaceDesign() {
  const conn = mcpConnectors.find(c => c.id === mcpInspectedId) || null;
  const profileSel = document.getElementById("tutorMcpDesignProfileSelect");
  const augmentCheck = document.getElementById("tutorMcpDesignAugmentCheck");
  const applyBtn = document.getElementById("tutorMcpApplyDesignBtn");
  const api = getMcpApiEndpoints();
  if (!conn || !profileSel) return;
  const interfaceProfile = profileSel.value || "full";
  const augmentDescriptions = Boolean(augmentCheck?.checked);
  if (!api?.interfaceDesignUrl) {
    mcpLoadError = "Interface policy configuration requires Express runtime.";
    renderMcpSection();
    return;
  }
  if (applyBtn) {
    applyBtn.disabled = true;
    applyBtn.textContent = "Applying...";
  }
  try {
    const res = await mcpFetchJson(
      api.interfaceDesignUrl(conn.id),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ interfaceProfile, augmentDescriptions }),
      },
      false
    );
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await loadMcpConnectors({ quiet: false });
  } catch (err) {
    mcpLoadError = err?.message || "Failed to update interface policy.";
    renderMcpSection();
  } finally {
    if (applyBtn) {
      applyBtn.disabled = false;
      applyBtn.textContent = "Apply Interface Policy";
    }
  }
}

function renderMcpInspectorRouting() {
  const kpiEl = document.getElementById("tutorMcpRoutingKpis");
  const statusEl = document.getElementById("tutorMcpRoutingStatus");
  const modeSel = document.getElementById("tutorMcpRoutingModeSelect");
  const topKSel = document.getElementById("tutorMcpRoutingTopKSelect");
  const dedupeCheck = document.getElementById("tutorMcpRoutingDedupeCheck");
  const probeInput = document.getElementById("tutorMcpRouteProbeInput");
  const probeRoleSel = document.getElementById("tutorMcpRouteProbeRoleSelect");
  const probeSummaryEl = document.getElementById("tutorMcpRouteProbeSummary");
  const resultsEl = document.getElementById("tutorMcpRoutingResults");

  const probeQuery = String(probeInput?.value || "").trim();
  const probeRole = probeRoleSel?.value || "worker";
  const eco = analyzeMcpEcosystem({
    connectors: mcpConnectors,
    routingConfig: mcpRoutingConfig,
    query: probeQuery,
    role: probeRole,
  });
  const trace = mcpRouteProbeResult || eco.routingPreview;
  const budget = trace?.tokenBudget || { flatTokens: 0, routedTokens: 0, savedTokens: 0, savedPct: 0 };

  if (kpiEl) {
    const kpis = [
      { label: "Active Servers", value: `${eco.topology.enabledConnectors} / ${eco.topology.totalConnectors}` },
      { label: "Tools / Resources", value: `${eco.topology.totalTools} / ${eco.topology.totalResources}` },
      { label: "Overlap Pairs", value: String(eco.topology.overlapPairsCount || 0) },
      {
        label: "Token Savings",
        value: budget.savedTokens > 0 ? `${budget.savedPct}% (${budget.savedTokens} tok)` : `0% (~${budget.routedTokens || 0} tok)`,
      },
    ];
    kpiEl.innerHTML = kpis
      .map(
        item => `
        <div class="tutor-mcp-metric-cell">
          <span class="tutor-mcp-metric-label">${escapeHtml(item.label)}</span>
          <span class="tutor-mcp-metric-val">${escapeHtml(item.value)}</span>
        </div>`
      )
      .join("");
  }

  if (modeSel) {
    if (!modeSel.options.length) {
      MCP_ROUTING_MODES.forEach(m => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.label;
        modeSel.appendChild(opt);
      });
    }
    modeSel.value = MCP_ROUTING_MODES.some(m => m.id === mcpRoutingConfig.mode) ? mcpRoutingConfig.mode : "static_all";
  }
  if (topKSel) {
    topKSel.value = String(mcpRoutingConfig.topK || 6);
  }
  if (dedupeCheck) {
    dedupeCheck.checked = Boolean(mcpRoutingConfig.crossServerDedupe);
  }
  if (statusEl) {
    const modeInfo = MCP_ROUTING_MODES.find(m => m.id === mcpRoutingConfig.mode) || MCP_ROUTING_MODES[0];
    statusEl.textContent = `${modeInfo.label} (Top-${mcpRoutingConfig.topK}) — ${modeInfo.description}`;
  }

  if (probeSummaryEl && trace) {
    if (trace.role === "side") {
      probeSummaryEl.textContent = "/btw Side Thread isolation active · 0 external MCP tools exposed (strict boundary).";
      probeSummaryEl.className = "meta ok-txt tabular";
    } else {
      const selCount = trace.selectedTools?.length || 0;
      const totCount = selCount + (trace.prunedTools?.length || 0);
      const resCount = trace.matchedResources?.length || 0;
      probeSummaryEl.textContent = `Routed ${selCount}/${totCount} tools (${trace.role}) · ${resCount} matched resource(s) · ~${budget.routedTokens}/${budget.flatTokens} schema tok (${budget.savedPct}% saved)`;
      probeSummaryEl.className = "meta ok-txt tabular";
    }
  }

  if (resultsEl) {
    resultsEl.innerHTML = "";
    const selected = trace?.selectedTools || [];
    const pruned = trace?.prunedTools || [];
    const matchedRes = trace?.matchedResources || [];
    const overlaps = eco.crossServerOverlaps || [];

    if (!selected.length && !matchedRes.length && !overlaps.length) {
      resultsEl.innerHTML = `<div class="tutor-mcp-eval-case-row"><div class="meta">${trace?.role === "side" ? "/btw side threads remain isolated from external MCP connectors." : "No matching tools or resources found."}</div></div>`;
      return;
    }

    selected.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "tutor-mcp-eval-case-row";
      const termsTxt = item.matchedTerms?.length ? `Matched: ${item.matchedTerms.join(", ")}` : "Baseline priority match";
      row.innerHTML = `
        <div class="tutor-mcp-eval-case-top">
          <span><strong>#${idx + 1} ${escapeHtml(item.toolName)}</strong> · <span class="meta">${escapeHtml(item.serverName)} · ${escapeHtml(item.accessLevel)}</span></span>
          <span class="tutor-mcp-eval-case-status ok">Selected · score ${item.score} · ~${item.tokensEstimate} tok</span>
        </div>
        <div class="meta">${escapeHtml(termsTxt)}</div>`;
      resultsEl.appendChild(row);
    });

    matchedRes.forEach(res => {
      const row = document.createElement("div");
      row.className = "tutor-mcp-eval-case-row";
      row.innerHTML = `
        <div class="tutor-mcp-eval-case-top">
          <span><strong>Resource: ${escapeHtml(res.uri)}</strong> · <span class="meta">${escapeHtml(res.serverName)}</span></span>
          <span class="tutor-mcp-design-tool-meta ok">Resource Match · score ${res.score}</span>
        </div>
        <div class="meta">${escapeHtml(res.name)} (${escapeHtml(res.mimeType)})</div>`;
      resultsEl.appendChild(row);
    });

    pruned.slice(0, 4).forEach(item => {
      const row = document.createElement("div");
      row.className = "tutor-mcp-eval-case-row";
      row.innerHTML = `
        <div class="tutor-mcp-eval-case-top">
          <span>${escapeHtml(item.toolName)} · <span class="meta">${escapeHtml(item.serverName)}</span></span>
          <span class="tutor-mcp-design-tool-meta">Pruned by Top-K · score ${item.score}</span>
        </div>`;
      resultsEl.appendChild(row);
    });

    overlaps.slice(0, 3).forEach(ov => {
      const row = document.createElement("div");
      row.className = "tutor-mcp-eval-case-row";
      row.innerHTML = `
        <div class="tutor-mcp-eval-case-top">
          <span>Overlap: ${escapeHtml(ov.left)} &#8596; ${escapeHtml(ov.right)}</span>
          <span class="tutor-mcp-design-tool-meta warn">${ov.exactCollision ? "Collision" : `${ov.similarityPct}% overlap`}</span>
        </div>`;
      resultsEl.appendChild(row);
    });
  }
}

async function handleApplyMcpRoutingPolicy() {
  const modeSel = document.getElementById("tutorMcpRoutingModeSelect");
  const topKSel = document.getElementById("tutorMcpRoutingTopKSelect");
  const dedupeCheck = document.getElementById("tutorMcpRoutingDedupeCheck");
  const applyBtn = document.getElementById("tutorMcpApplyRoutingBtn");
  const api = getMcpApiEndpoints();
  if (!modeSel) return;
  const payload = {
    mode: modeSel.value || "static_all",
    topK: Number.parseInt(topKSel?.value || "6", 10) || 6,
    crossServerDedupe: Boolean(dedupeCheck?.checked),
  };
  if (!api?.routingConfigUrl) {
    mcpLoadError = "Ecosystem routing policy requires Express runtime.";
    renderMcpSection();
    return;
  }
  if (applyBtn) {
    applyBtn.disabled = true;
    applyBtn.textContent = "Applying...";
  }
  try {
    const res = await mcpFetchJson(
      api.routingConfigUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      false
    );
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    mcpRoutingConfig = normalizeEcosystemRoutingConfig(res.data?.routingConfig || payload);
    mcpRouteProbeResult = null;
    await loadMcpConnectors({ quiet: false });
  } catch (err) {
    mcpLoadError = err?.message || "Failed to update routing policy.";
    renderMcpSection();
  } finally {
    if (applyBtn) {
      applyBtn.disabled = false;
      applyBtn.textContent = "Apply Routing Policy";
    }
  }
}

async function handleSimulateMcpRouting() {
  const probeInput = document.getElementById("tutorMcpRouteProbeInput");
  const probeRoleSel = document.getElementById("tutorMcpRouteProbeRoleSelect");
  const probeBtn = document.getElementById("tutorMcpRouteProbeBtn");
  const query = String(probeInput?.value || "").trim() || "Review Quant mock scorecards and log marks";
  if (probeInput && !probeInput.value.trim()) probeInput.value = query;
  const role = probeRoleSel?.value || "worker";
  const api = getMcpApiEndpoints();

  if (probeBtn) {
    probeBtn.disabled = true;
    probeBtn.textContent = "Simulating...";
  }
  try {
    if (api?.routingSimulateUrl && !api.useEdge) {
      const res = await mcpFetchJson(
        api.routingSimulateUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query, role }),
        },
        false
      );
      if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
      mcpRouteProbeResult = res.data?.trace || null;
    } else {
      mcpRouteProbeResult = retrieveMcpToolsForIntent({
        connectors: mcpConnectors,
        query,
        role,
        routingConfig: mcpRoutingConfig,
      });
    }
    renderMcpInspectorRouting();
  } catch (err) {
    const summaryEl = document.getElementById("tutorMcpRouteProbeSummary");
    if (summaryEl) {
      summaryEl.textContent = err?.message || "Routing simulation failed.";
      summaryEl.className = "meta err-txt tabular";
    }
  } finally {
    if (probeBtn) {
      probeBtn.disabled = false;
      probeBtn.textContent = "Simulate Route";
    }
  }
}

async function handleRunMcpReliabilityEval() {
  const conn = mcpConnectors.find(c => c.id === mcpInspectedId) || null;
  const suiteId = document.getElementById("tutorMcpEvalSuiteSelect")?.value || "all";
  const api = getMcpApiEndpoints();
  if (!conn) return;

  mcpEvalRunning = true;
  renderMcpInspectorReliability(conn);
  try {
    if (api?.evalRunUrl && !api.useEdge) {
      const res = await mcpFetchJson(
        api.evalRunUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ serverId: conn.id, suites: [suiteId] }),
        },
        false
      );
      if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
      if (res.data?.report) {
        mcpEvalReportsByServer.set(conn.id, res.data.report);
      }
      await loadMcpConnectors({ quiet: true });
    } else {
      const report = await runMcpConnectorReliabilityBenchmark({
        connector: conn,
        allConnectors: mcpConnectors,
        suites: [suiteId],
      });
      mcpEvalReportsByServer.set(conn.id, report);
    }
  } catch (err) {
    const summaryEl = document.getElementById("tutorMcpEvalSummary");
    if (summaryEl) {
      summaryEl.textContent = `Benchmark error: ${err?.message || err}`;
      summaryEl.className = "meta err-txt tabular";
    }
  } finally {
    mcpEvalRunning = false;
    const latestConn = mcpConnectors.find(c => c.id === conn.id) || conn;
    renderMcpInspectorReliability(latestConn);
  }
}

async function handleAttestMcpConnector(id, btnEl = null) {
  const api = getMcpApiEndpoints();
  if (!api?.attestUrl) return;
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "Attesting...";
  }
  try {
    const res = await mcpFetchJson(api.attestUrl(id), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trustFlaggedTools: false }),
    }, api.useEdge);
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await loadMcpConnectors({ quiet: false });
  } catch (err) {
    mcpLoadError = err?.message || "Attestation failed.";
    renderMcpSection();
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = "Trust Manifest";
    }
  }
}

async function handleRunMcpGuardCheck() {
  const conn = mcpConnectors.find(c => c.id === mcpInspectedId) || null;
  const toolName = document.getElementById("tutorMcpGuardToolSelect")?.value || "";
  const intentText = document.getElementById("tutorMcpGuardIntentInput")?.value.trim() || "";
  const isTainted = Boolean(document.getElementById("tutorMcpGuardTaintedCheck")?.checked);
  const rawArgs = document.getElementById("tutorMcpGuardArgsInput")?.value.trim() || "{}";
  const resultEl = document.getElementById("tutorMcpGuardResult");
  if (!conn || !toolName || !resultEl) return;

  let parsedArgs = {};
  try {
    const parsed = JSON.parse(rawArgs || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Arguments must be a JSON object.");
    }
    parsedArgs = parsed;
  } catch (err) {
    resultEl.textContent = `Invalid JSON arguments: ${err.message}`;
    resultEl.className = "meta err-txt tabular";
    return;
  }

  const taintedReasons = isTainted ? ["External web/MCP content ingested earlier in turn"] : [];
  const api = getMcpApiEndpoints();

  if (api?.evaluateSecurityUrl && !api.useEdge) {
    try {
      const res = await mcpFetchJson(api.evaluateSecurityUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serverId: conn.id,
          toolName,
          args: parsedArgs,
          userIntentText: intentText,
          taintedReasons,
        }),
      }, false);
      if (res.ok && res.data?.ok) {
        const dec = res.data.decision;
        const se = res.data.standingEvaluation;
        const label = dec === "block" ? "Blocked" : dec === "require_hitl" ? "Escalated (HITL)" : "Allowed";
        const suffix = se?.hardBlocked
          ? ` · Locked Category (${se.hardBlockCategoryLabel || se.hardBlockCategory})`
          : se?.taintedSuspended
          ? " · Standing Rule Suspended (Tainted Turn)"
          : se?.matchedRule
          ? ` · Matched Rule: ${se.matchedRule.label}`
          : "";
        resultEl.textContent = `${label} [${res.data.policy}] · ${res.data.reason}${suffix}`;
        resultEl.className = dec === "block" ? "meta err-txt tabular" : dec === "require_hitl" ? "meta warn-txt tabular" : "meta ok-txt tabular";
        return;
      }
    } catch {}
  }

  const audit = conn.securityAudit || auditMcpConnectorSecurity(conn, mcpConnectors);
  const toolMeta = (conn.tools || []).find(t => t.name === toolName) || { name: toolName };
  const accessLevel = classifyMcpToolAccess(toolMeta);
  const guard = evaluateSafeMcpLookahead({
    toolName: `mcp__${conn.id}__${toolName}`,
    args: parsedArgs,
    taintedReasons,
    accessLevel,
    userIntentText: intentText,
    connector: conn,
  });
  let dec = guard.decision;
  let reason = guard.reason;
  let policy = guard.policy || "allow";
  if ((audit.quarantinedTools || []).includes(toolName)) {
    dec = "block";
    policy = "mcp_inspect_quarantine";
    reason = `MCPInspect quarantined "${toolName}".`;
  } else if (dec === "allow" && accessLevel === "write") {
    if (conn.writePolicy === "deny") {
      dec = "block";
      policy = "connector_read_only_policy";
      reason = "Blocked by read-only policy.";
    } else {
      const se = evaluateStandingRules({
        rules: loadLocalStandingRules(),
        toolName: `mcp__${conn.id}__${toolName}`,
        args: parsedArgs,
        connectorId: conn.id,
        taintedReasons,
        meta: { rawToolName: toolName, description: toolMeta.description || "" },
      });
      if (se.decision === "auto_approve") {
        dec = "allow";
        policy = se.policy;
        reason = se.reason;
      } else if (se.hardBlocked || se.taintedSuspended) {
        dec = "require_hitl";
        policy = se.policy;
        reason = se.reason;
      } else {
        dec = "require_hitl";
        policy = "mcp_write_hitl";
        reason = "Requires user approval.";
      }
    }
  }
  const label = dec === "block" ? "Blocked" : dec === "require_hitl" ? "Escalated (HITL)" : "Allowed";
  resultEl.textContent = `${label} [${policy}] · ${reason || "Passed ShieldMCP & SEMFW checks."}`;
  resultEl.className = dec === "block" ? "meta err-txt tabular" : dec === "require_hitl" ? "meta warn-txt tabular" : "meta ok-txt tabular";
}

async function handleToggleMcpConnector(id, patch) {
  const api = getMcpApiEndpoints();
  if (!api) return;
  try {
    const res = await mcpFetchJson(api.toggleUrl(id), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }, api.useEdge);
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await loadMcpConnectors({ quiet: false });
  } catch (err) {
    mcpLoadError = err?.message || "Failed to update connector.";
    renderMcpSection();
  }
}

async function handleRefreshMcpConnector(id, btnEl = null) {
  const api = getMcpApiEndpoints();
  if (!api) return;
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "Refreshing...";
  }
  try {
    const res = await mcpFetchJson(api.refreshUrl(id), { method: "POST" }, api.useEdge);
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await loadMcpConnectors({ quiet: false });
  } catch (err) {
    mcpLoadError = err?.message || "Refresh failed.";
    renderMcpSection();
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = "Refresh";
    }
  }
}

async function handleDeleteMcpConnector(id) {
  const api = getMcpApiEndpoints();
  if (!api) return;
  try {
    const res = await mcpFetchJson(api.deleteUrl(id), { method: "DELETE" }, api.useEdge);
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await loadMcpConnectors({ quiet: false });
  } catch (err) {
    mcpLoadError = err?.message || "Failed to delete connector.";
    renderMcpSection();
  }
}

async function handleAddMcpConnector() {
  const api = getMcpApiEndpoints();
  if (!api) {
    setMcpFormNotice("Server or unlocked Cloudflare Worker required for MCP connectors.", "err");
    return;
  }
  const name = document.getElementById("tutorMcpNameInput")?.value.trim() || "";
  const rawTransport = document.getElementById("tutorMcpTransportSelect")?.value || "http";
  const transport = rawTransport === "stdio" ? "stdio" : "streamable_http";
  const rawPolicy = document.getElementById("tutorMcpPolicySelect")?.value || "ask";
  const writePolicy = (rawPolicy === "read_only" || rawPolicy === "deny") ? "deny" : "ask";
  const allowCoordinator = Boolean(document.getElementById("tutorMcpCoordCheck")?.checked);
  const allowWorker = Boolean(document.getElementById("tutorMcpWorkerCheck")?.checked);
  const enabledRoles = [];
  if (allowCoordinator) enabledRoles.push("coordinator");
  if (allowWorker) enabledRoles.push("worker");

  if (!name) {
    setMcpFormNotice("Enter a connector name first.", "err");
    return;
  }

  const payload = {
    name,
    transport,
    writePolicy,
    enabledRoles: enabledRoles.length ? enabledRoles : ["coordinator", "worker"],
    enabled: true,
  };

  if (transport === "streamable_http") {
    const endpoint = document.getElementById("tutorMcpEndpointInput")?.value.trim() || "";
    const check = validateMcpEndpointUrl(endpoint, { allowLocalhost: !api.useEdge });
    if (!check.ok) {
      setMcpFormNotice(check.error, "err");
      return;
    }
    payload.endpoint = check.url;
    const tok = document.getElementById("tutorMcpAuthInput")?.value.trim() || "";
    if (tok) payload.authToken = tok;
  } else {
    const cmd = document.getElementById("tutorMcpCommandInput")?.value.trim() || "";
    const argsRaw = document.getElementById("tutorMcpArgsInput")?.value.trim() || "";
    const argsList = argsRaw ? argsRaw.split(/\s+/).filter(Boolean) : [];
    const check = validateStdioCommand(cmd, argsList);
    if (!check.ok) {
      setMcpFormNotice(check.error, "err");
      return;
    }
    payload.command = check.command;
    payload.args = check.args;
  }

  const saveBtn = document.getElementById("tutorMcpSaveBtn");
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Connecting...";
  }
  setMcpFormNotice("Running MCP initialize & tool discovery...", "info");
  try {
    const res = await mcpFetchJson(api.connectorsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }, api.useEdge);
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    if (document.getElementById("tutorMcpNameInput")) document.getElementById("tutorMcpNameInput").value = "";
    if (document.getElementById("tutorMcpEndpointInput")) document.getElementById("tutorMcpEndpointInput").value = "";
    if (document.getElementById("tutorMcpAuthInput")) document.getElementById("tutorMcpAuthInput").value = "";
    if (document.getElementById("tutorMcpCommandInput")) document.getElementById("tutorMcpCommandInput").value = "";
    if (document.getElementById("tutorMcpArgsInput")) document.getElementById("tutorMcpArgsInput").value = "";
    setMcpFormNotice("Connected and discovered tools & resources.", "ok");
    mcpAddOpen = false;
    await loadMcpConnectors({ quiet: false });
  } catch (err) {
    setMcpFormNotice(err?.message || "Failed to connect MCP server.", "err");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Connect & Discover";
    }
  }
}

async function triggerEdgeVaultSnapshot() {
  if (!isEdgeAuthActive()) {
    setEdgeAuthNotice("Sign in first to create a B2 Vault snapshot.", "err");
    return;
  }
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.vaultSnapshotUrl) return;
  setEdgeAuthNotice("Saving compressed snapshot to Backblaze B2 Vault...", "info");
  try {
    await pushEdgeWorkspaceSync({ silent: true });
    const res = await edgeFetchJson(endpoints.vaultSnapshotUrl, { method: "POST" });
    if (!res.ok || !res.data?.ok) {
      throw new Error(res.data?.error || `HTTP ${res.status}`);
    }
    setEdgeAuthNotice(`Saved B2 Vault snapshot (${res.data.key || "ok"}).`, "ok");
  } catch (err) {
    setEdgeAuthNotice(err?.message || "Failed to save B2 Vault snapshot.", "err");
  }
}

async function toggleThreadPin(threadId, explicitPinned = null) {
  const threads = loadProjectThreads();
  const target = threads.find(t => t.id === threadId);
  if (!target || target.role === "coordinator") return;
  const nextPinned = typeof explicitPinned === "boolean" ? explicitPinned : !Boolean(target.pinned);
  target.pinned = nextPinned;
  target.updatedAt = todayIso();

  if (isEdgeAuthActive()) {
    suppressEdgeSync = true;
    try { replaceThreadInCache(target); } finally { suppressEdgeSync = false; }
    const endpoints = getUnifiedEdgeEndpoints();
    if (endpoints?.pinThreadUrl) {
      try {
        const res = await edgeFetchJson(endpoints.pinThreadUrl(target.id), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pinned: nextPinned }),
        });
        if (res.ok && res.data?.revision) {
          edgeRevision = Number(res.data.revision);
        }
      } catch {}
    }
  } else {
    replaceThreadInCache(target);
  }

  renderTutorSidebar();
  renderTutorConversation();
}

function renderTutorAlertsUi() {
  const btn = document.getElementById("tutorNotifBtn");
  const sorted = sortNotificationsNewestFirst(edgeNotifications);
  const unreadCount = sorted.filter(n => !n.read).length;
  if (btn) {
    btn.textContent = unreadCount > 0 ? `Alerts (${unreadCount})` : "Alerts";
    btn.setAttribute("aria-expanded", tutorNotifOpen ? "true" : "false");
  }

  const pop = document.getElementById("tutorNotifPopover");
  if (pop) pop.classList.toggle("hidden", !tutorNotifOpen);
  if (!tutorNotifOpen) return;

  const sum = document.getElementById("tutorNotifSummary");
  if (sum) {
    sum.textContent = sorted.length
      ? `${sorted.length} alert${sorted.length === 1 ? "" : "s"} · ${unreadCount} unread`
      : "No alerts yet. Fired reminders and background worker completions appear here.";
  }

  const clearAllBtn = document.getElementById("tutorNotifClearBtn");
  if (clearAllBtn) {
    clearAllBtn.disabled = sorted.length === 0;
  }

  const listEl = document.getElementById("tutorNotifList");
  if (!listEl) return;
  if (!sorted.length) {
    listEl.innerHTML = `<div class="meta">Inbox is clear. Schedule a study reminder or run background workers to see alerts here.</div>`;
    return;
  }

  listEl.innerHTML = "";
  sorted.forEach(item => {
    const row = document.createElement("div");
    row.className = "tutor-notif-item" + (item.read ? "" : " unread");
    const timeLbl = formatNotificationTimeLabel(item.createdAt);
    row.innerHTML = `
      <div class="tutor-notif-body">
        <div class="tutor-notif-title">${escapeHtml(item.title || "Notification")}</div>
        ${item.body ? `<div class="tutor-notif-text">${escapeHtml(item.body)}</div>` : ""}
        <div class="meta tabular">${escapeHtml(timeLbl || item.createdAt || "")}${item.read ? " · Read" : " · Unread"}</div>
      </div>`;

    const actions = document.createElement("div");
    actions.className = "btns";
    actions.style.width = "auto";
    actions.style.marginTop = "0";

    if (item.threadId) {
      const jumpBtn = document.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "batch-btn";
      jumpBtn.textContent = "Open Thread";
      jumpBtn.onclick = () => {
        const threads = loadProjectThreads();
        if (threads.some(t => t.id === item.threadId)) {
          saveProjectThreads(threads, item.threadId);
          tutorNotifOpen = false;
          renderTutorAll();
        }
      };
      actions.appendChild(jumpBtn);
    }

    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "batch-btn tutor-notif-dismiss";
    dismissBtn.textContent = "×";
    dismissBtn.setAttribute("aria-label", `Dismiss alert ${item.title || ""}`);
    dismissBtn.title = "Dismiss alert";
    dismissBtn.onclick = () => {
      const prevNotifs = [...edgeNotifications];
      saveLocalNotifications(edgeNotifications.filter(n => n.id !== item.id));
      renderTutorAlertsUi();
      showTutorUndoBanner({
        label: `Dismissed alert "${item.title || "Notification"}"`,
        onUndo: () => {
          saveLocalNotifications(prevNotifs);
          renderTutorAlertsUi();
        },
      });
    };
    actions.appendChild(dismissBtn);

    row.appendChild(actions);
    listEl.appendChild(row);
  });
}

function clearAllAlerts() {
  if (!edgeNotifications.length) return;
  const prevNotifs = [...edgeNotifications];
  saveLocalNotifications([]);
  renderTutorAlertsUi();
  showTutorUndoBanner({
    label: `Cleared ${prevNotifs.length} alert${prevNotifs.length === 1 ? "" : "s"}`,
    onUndo: () => {
      saveLocalNotifications(prevNotifs);
      renderTutorAlertsUi();
    },
  });
}

async function markAllAlertsRead() {
  const unreadIds = edgeNotifications.filter(n => !n.read).map(n => n.id);
  const updated = edgeNotifications.map(n => ({ ...n, read: true }));
  saveLocalNotifications(updated);
  if (isEdgeAuthActive() && unreadIds.length) {
    const endpoints = getUnifiedEdgeEndpoints();
    if (endpoints?.notificationsReadUrl) {
      try {
        await edgeFetchJson(endpoints.notificationsReadUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: unreadIds }),
        });
      } catch {}
    }
  }
  renderTutorAlertsUi();
}

function scheduleLocalReminderTimer(rem) {
  if (!rem || !rem.id || !rem.local) return;
  if (localReminderTimerMap.has(rem.id)) {
    clearTimeout(localReminderTimerMap.get(rem.id));
    localReminderTimerMap.delete(rem.id);
  }
  const remaining = Number(rem.fireAtMs || 0) - Date.now();
  if (remaining <= 0) {
    fireLocalReminder(rem);
    return;
  }
  // Cap single setTimeout safely to 24h to stay well inside 32-bit timer max
  const delay = Math.min(86_400_000, remaining);
  const timerId = setTimeout(() => {
    localReminderTimerMap.delete(rem.id);
    if (Number(rem.fireAtMs || 0) <= Date.now() + 2000) {
      fireLocalReminder(rem);
    } else {
      scheduleLocalReminderTimer(rem);
    }
  }, delay);
  localReminderTimerMap.set(rem.id, timerId);
}

function fireLocalReminder(rem) {
  const remaining = loadLocalReminders().filter(r => r.id !== rem.id);
  saveLocalReminders(remaining);
  pushLocalNotification({
    kind: "reminder_fired",
    title: `Study Reminder: ${rem.threadTitle || "Thread"}`,
    body: rem.message || "Time to review this study thread.",
    threadId: rem.threadId || "",
  });
  if (tutorRemindOpen) renderTutorRemindPopover();
}

function initLocalRemindersOnBoot() {
  if (edgeWorkspaceUnlocked) return;
  const list = loadLocalReminders();
  list.forEach(r => scheduleLocalReminderTimer(r));
}

function renderTutorRemindPopover() {
  const btn = document.getElementById("tutorRemindBtn");
  const pop = document.getElementById("tutorRemindPopover");
  if (btn) btn.setAttribute("aria-expanded", tutorRemindOpen ? "true" : "false");
  if (pop) pop.classList.toggle("hidden", !tutorRemindOpen);
  if (!tutorRemindOpen) return;

  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId) || threads[0];
  const metaEl = document.getElementById("tutorRemindTargetMeta");
  if (metaEl && activeThread) {
    metaEl.textContent = `Target thread: ${activeThread.title} (${edgeWorkspaceUnlocked ? "Cloud Durable Object Alarm" : "Local session reminder"})`;
  }

  document.querySelectorAll("#tutorRemindPresets [data-remind-preset]").forEach(pBtn => {
    const active = pBtn.dataset.remindPreset === tutorRemindPreset;
    pBtn.classList.toggle("active", active);
    pBtn.setAttribute("aria-pressed", active ? "true" : "false");
  });

  const listEl = document.getElementById("tutorRemindList");
  if (!listEl) return;
  if (!edgeReminders.length) {
    listEl.innerHTML = `<div class="meta">No pending reminders scheduled. Pick a preset time above to schedule one.</div>`;
    return;
  }

  listEl.innerHTML = "";
  edgeReminders.forEach(rem => {
    const row = document.createElement("div");
    row.className = "tutor-remind-row";
    const fireTimeStr = new Date(Number(rem.fireAtMs || Date.now())).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    row.innerHTML = `
      <div class="tutor-notif-body">
        <div class="tutor-notif-title">${escapeHtml(rem.message || "Study Reminder")}</div>
        <div class="meta tabular">Due ${escapeHtml(fireTimeStr)}${rem.threadTitle ? ` · ${escapeHtml(rem.threadTitle)}` : ""}</div>
      </div>`;
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "batch-btn";
    cancelBtn.textContent = "Cancel";
    cancelBtn.onclick = async () => {
      if (isEdgeAuthActive() && !rem.local) {
        const endpoints = getUnifiedEdgeEndpoints();
        if (endpoints?.reminderDeleteUrl) {
          try {
            await edgeFetchJson(endpoints.reminderDeleteUrl(rem.id), { method: "DELETE" });
          } catch {}
        }
        edgeReminders = edgeReminders.filter(r => r.id !== rem.id);
      } else {
        if (localReminderTimerMap.has(rem.id)) {
          clearTimeout(localReminderTimerMap.get(rem.id));
          localReminderTimerMap.delete(rem.id);
        }
        saveLocalReminders(edgeReminders.filter(r => r.id !== rem.id));
      }
      renderTutorRemindPopover();
    };
    row.appendChild(cancelBtn);
    listEl.appendChild(row);
  });
}

async function scheduleStudyReminder() {
  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId) || threads[0];
  if (!activeThread) return;

  const inp = document.getElementById("tutorRemindMsgInput");
  const notice = document.getElementById("tutorRemindNotice");
  const rawMsg = (inp?.value || "").trim();
  const message = rawMsg || `Review "${activeThread.title}"`;
  const timing = parseReminderPresetMs(tutorRemindPreset);

  if (isEdgeAuthActive()) {
    const endpoints = getUnifiedEdgeEndpoints();
    if (!endpoints?.remindersUrl) return;
    try {
      const res = await edgeFetchJson(endpoints.remindersUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          threadId: activeThread.id,
          message,
          delayMs: timing.delayMs,
          fireAtMs: timing.fireAtMs,
        }),
      });
      if (!res.ok || !res.data?.reminder) {
        throw new Error(res.data?.error || `HTTP ${res.status}`);
      }
      const rem = { ...res.data.reminder, threadTitle: activeThread.title };
      edgeReminders = [rem, ...edgeReminders.filter(r => r.id !== rem.id)].slice(0, 20);
      if (inp) inp.value = "";
      if (notice) {
        notice.className = "meta ok-txt";
        notice.textContent = `Scheduled server alarm (${timing.label}).`;
      }
      renderTutorRemindPopover();
    } catch (err) {
      if (notice) {
        notice.className = "meta err-txt";
        notice.textContent = err?.message || "Failed to schedule reminder.";
      }
    }
    return;
  }

  const localRem = {
    id: makeThreadUid("rem"),
    threadId: activeThread.id,
    threadTitle: activeThread.title,
    message,
    fireAtMs: timing.fireAtMs,
    local: true,
    createdAt: new Date().toISOString(),
  };
  saveLocalReminders([localRem, ...edgeReminders]);
  scheduleLocalReminderTimer(localRem);
  if (inp) inp.value = "";
  if (notice) {
    notice.className = "meta ok-txt";
    notice.textContent = `Scheduled locally (${timing.label}). Sign in for persistent server/push alarms.`;
  }
  renderTutorRemindPopover();
}

function renderTutorSharePopover() {
  const btn = document.getElementById("tutorShareBtn");
  const pop = document.getElementById("tutorSharePopover");
  if (btn) btn.setAttribute("aria-expanded", tutorShareOpen ? "true" : "false");
  if (pop) pop.classList.toggle("hidden", !tutorShareOpen);
  if (!tutorShareOpen) return;

  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId) || threads[0];
  const metaEl = document.getElementById("tutorShareTargetMeta");
  const createBtn = document.getElementById("tutorShareCreateBtn");
  const noticeEl = document.getElementById("tutorShareNotice");
  const resultEl = document.getElementById("tutorShareResult");
  const linkEl = document.getElementById("tutorShareLinkAnchor");

  if (metaEl && activeThread) {
    metaEl.textContent = `Active thread: "${activeThread.title}" · Creates a read-only /s/ snapshot hosted by Cloudflare Worker 1.`;
  }
  if (createBtn) createBtn.disabled = !activeThread;

  const hasValidShare = Boolean(edgeLastShare && edgeLastShare.url);
  if (resultEl && linkEl) {
    resultEl.classList.toggle("hidden", !hasValidShare);
    if (hasValidShare) {
      linkEl.href = edgeLastShare.url;
      linkEl.textContent = edgeLastShare.url;
    }
  }
  if (noticeEl && !edgeWorkspaceUnlocked && !hasValidShare) {
    noticeEl.className = "meta";
    noticeEl.textContent = "Sign in and configure a Worker URL first to publish or revoke a public /s/ link.";
  } else if (noticeEl && edgeWorkspaceUnlocked && !noticeEl.dataset.customNotice) {
    noticeEl.className = "meta hidden";
    noticeEl.textContent = "";
  }
}

async function createEdgeShareLink() {
  const noticeEl = document.getElementById("tutorShareNotice");
  const endpoints = getEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.sharesUrl) {
    if (noticeEl) {
      noticeEl.dataset.customNotice = "1";
      noticeEl.className = "meta err-txt";
      noticeEl.textContent = "Sign in with a Cloudflare Worker URL configured to create a public /s/ share link.";
    }
    return;
  }

  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId) || threads[0];
  if (!activeThread) return;

  const allArtifacts = getAllWorkspaceArtifacts();
  const nodes = getActiveThreadNodes(activeThread);
  const matchingArtifacts = allArtifacts.filter(a =>
    String(a.id || "").includes(activeThread.id) || nodes.some(n => String(n.text || "").includes(a.title))
  ).slice(0, 6);

  try {
    const res = await edgeFetchJson(endpoints.sharesUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        threadId: activeThread.id,
        thread: activeThread,
        nodes,
        artifacts: matchingArtifacts,
      }),
    });
    if (!res.ok || !res.data?.token) {
      throw new Error(res.data?.error || `HTTP ${res.status}`);
    }
    const shareUrl = res.data.shareUrl || `${endpoints.origin}${res.data.sharePath || `/s/${res.data.token}`}`;
    edgeLastShare = {
      token: res.data.token,
      url: shareUrl,
      threadId: activeThread.id,
      threadTitle: activeThread.title,
    };
    if (noticeEl) {
      noticeEl.dataset.customNotice = "1";
      noticeEl.className = "meta ok-txt";
      noticeEl.textContent = `Share link created for "${activeThread.title}".`;
    }
    renderTutorSharePopover();
  } catch (err) {
    if (noticeEl) {
      noticeEl.dataset.customNotice = "1";
      noticeEl.className = "meta err-txt";
      noticeEl.textContent = err?.message || "Failed to create share link.";
    }
  }
}

async function revokeEdgeShareLink() {
  if (!edgeLastShare?.token) return;
  const noticeEl = document.getElementById("tutorShareNotice");
  const endpoints = getEdgeEndpoints();
  if (!edgeWorkspaceUnlocked || !endpoints?.shareDeleteUrl) return;
  try {
    const res = await edgeFetchJson(endpoints.shareDeleteUrl(edgeLastShare.token), { method: "DELETE" });
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    edgeLastShare = null;
    if (noticeEl) {
      noticeEl.dataset.customNotice = "1";
      noticeEl.className = "meta ok-txt";
      noticeEl.textContent = "Share link revoked and deleted.";
    }
    renderTutorSharePopover();
  } catch (err) {
    if (noticeEl) {
      noticeEl.dataset.customNotice = "1";
      noticeEl.className = "meta err-txt";
      noticeEl.textContent = err?.message || "Failed to revoke share link.";
    }
  }
}

function renderTutorSplitPane() {
  const grid = document.getElementById("tutorGrid");
  const pane = document.getElementById("tutorSplitPane");
  const toggleBtn = document.getElementById("tutorSplitToggleBtn");
  const isDesktop = window.innerWidth > 1080;
  const showSplit = Boolean(tutorSplitOpen && isDesktop);

  if (grid) grid.classList.toggle("split-open", showSplit);
  if (pane) pane.classList.toggle("hidden", !showSplit);
  if (toggleBtn) toggleBtn.setAttribute("aria-expanded", showSplit ? "true" : "false");
  if (!showSplit) return;

  const { threads, activeId } = getTutorThreadsState();
  const splitThread = resolveSplitPaneThread(threads, activeId, tutorSplitThreadId);
  const sel = document.getElementById("tutorSplitThreadSelect");
  const statusEl = document.getElementById("tutorSplitStatusTag");
  const focusBtn = document.getElementById("tutorSplitFocusBtn");
  const msgBox = document.getElementById("tutorSplitMessages");

  if (sel) {
    sel.innerHTML = "";
    const otherThreads = threads.filter(t => t.id !== activeId);
    if (!otherThreads.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No second thread available yet";
      sel.appendChild(opt);
      sel.disabled = true;
    } else {
      sel.disabled = false;
      otherThreads.forEach(t => {
        const opt = document.createElement("option");
        opt.value = t.id;
        opt.textContent = `${t.role === "coordinator" ? "[Coordinator] " : ""}${t.title}`;
        opt.selected = Boolean(splitThread && t.id === splitThread.id);
        sel.appendChild(opt);
      });
    }
  }

  if (!splitThread) {
    tutorSplitThreadId = "";
    if (statusEl) {
      statusEl.textContent = "Single thread";
      statusEl.className = "meta-tag";
    }
    if (focusBtn) focusBtn.disabled = true;
    if (msgBox) {
      msgBox.innerHTML = `<div class="tutor-empty"><div class="title">No Second Thread to Compare</div><div class="meta">Click <strong>+ New Worker</strong> or <strong>Fork</strong> to create a worker thread, then view Coordinator + Worker side by side here.</div></div>`;
    }
    return;
  }

  tutorSplitThreadId = splitThread.id;
  if (focusBtn) focusBtn.disabled = false;
  const isRunning = getRunningThreadIdSet(threads).has(splitThread.id);
  const effStatus = isRunning ? "running" : splitThread.status;
  const stMeta = THREAD_STATUS_META[effStatus] || THREAD_STATUS_META.idle;
  if (statusEl) {
    statusEl.textContent = stMeta.shortLabel || "Ready";
    statusEl.className = "meta-tag " + (stMeta.tagClass || "accent");
  }

  if (!msgBox) return;
  const nodes = getActiveThreadNodes(splitThread);
  if (!nodes.length) {
    msgBox.innerHTML = `<div class="tutor-empty"><div class="title">${escapeHtml(splitThread.title)}</div><div class="meta">No messages in this thread yet. Click <strong>Focus</strong> above to switch to it and ask a question.</div></div>`;
    return;
  }

  const allArtifacts = getAllWorkspaceArtifacts();
  msgBox.innerHTML = "";
  nodes.forEach(msg => {
    const card = document.createElement("div");
    card.className = `tutor-msg ${msg.role}${msg.isError ? " error" : ""}${msg.isSynthesis ? " synthesis" : ""}`;
    const roleLabel = msg.role === "user"
      ? "YOU"
      : (msg.isError ? "TUTOR NOTICE" : (msg.isSynthesis ? "SYNTHESIS" : (splitThread.role === "coordinator" ? "COORDINATOR" : "WORKER")));
    let bodyHtml = "";
    if (msg.role === "user") {
      bodyHtml = `<div class="tutor-msg-body">${formatStudyRichText(msg.text).replace(/\n/g, "<br>")}</div>`;
    } else if (msg.isError) {
      bodyHtml = `<div class="tutor-msg-body">${escapeHtml(msg.text)}</div>`;
    } else {
      const memStripped = parseMemoryNotesFromResponse(msg.text);
      const waitParsed = parseWaitRequestFromResponse(memStripped.cleanText);
      const parsed = parseArtifactsFromResponse(waitParsed.cleanText, `art-${msg.id}`);
      bodyHtml = `<div class="tutor-msg-body">${renderMarkdownSafe(parsed.cleanText, msg.sources || tutorActiveSources, allArtifacts)}</div>`;
    }
    card.innerHTML = `
      <div class="tutor-msg-head">
        <span class="meta-tag ${msg.role === "user" ? "accent" : msg.isError ? "err" : "hit"}">${roleLabel}</span>
        ${msg.modelUsed ? `<span class="meta">${escapeHtml(msg.modelUsed)}</span>` : ""}
      </div>
      ${bodyHtml}`;
    card.querySelectorAll(".artifact-inline-card").forEach(btn => {
      btn.onclick = () => renderArtifactWorkspace(btn.dataset.artifactId);
    });
    msgBox.appendChild(card);
  });
}

function loadPinnedLibraryCache() {
  try {
    const obj = JSON.parse(safeGet(PROJECT_PINNED_CACHE_KEY, "{}"));
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch {
    return {};
  }
}

function savePinnedLibraryCacheEntry(item, rawText) {
  if (!item?.id) return;
  const text = String(rawText || "").trim().slice(0, 12000);
  if (!text) return;
  const cache = loadPinnedLibraryCache();
  cache[item.id] = {
    id: item.id,
    title: item.title || "Pinned Library Doc",
    category: `${item.originLabel || "Library"} · ${item.kindLabel || "Doc"}`,
    url: item.url || item.b2Url || "",
    relPath: item.relPath || "",
    text,
    updatedAt: todayIso(),
  };
  const keys = Object.keys(cache);
  if (keys.length > 20) {
    delete cache[keys[0]];
  }
  safeSet(PROJECT_PINNED_CACHE_KEY, JSON.stringify(cache));
}

function removePinnedLibraryCacheEntry(itemId) {
  if (!itemId) return;
  const cache = loadPinnedLibraryCache();
  if (itemId in cache) {
    delete cache[itemId];
    safeSet(PROJECT_PINNED_CACHE_KEY, JSON.stringify(cache));
  }
}

function getFullLibraryCatalog() {
  return buildUnifiedLibraryCatalog({
    builtInPinned: getBuiltInPinnedCatalog(),
    topics: DATA.topics || [],
    packs: DATA.packs || [],
    semanticClusters: DATA.semantic_clusters || [],
    sidxShards: DATA.sidx_shards || [],
    audioTracks: DATA.audio?.tracks || [],
    artifacts: getAllWorkspaceArtifacts(),
    mcpResources,
    customNotes: loadCustomLibraryNotes(),
    b2BaseUrl: DATA.b2_base_url || "",
  });
}

async function ensureLibraryItemText(item) {
  if (!item) return "";
  if (item.inlineText && String(item.inlineText).trim()) {
    return String(item.inlineText).trim();
  }
  const cache = loadPinnedLibraryCache();
  if (cache[item.id]?.text) {
    return cache[item.id].text;
  }
  if (item.origin === "mcp" && item.mcpServerId && item.mcpUri) {
    const api = getMcpApiEndpoints();
    if (api?.readResourceUrl) {
      try {
        const res = await mcpFetchJson(api.readResourceUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ serverId: item.mcpServerId, uri: item.mcpUri }),
        }, api.useEdge);
        if (res.ok && res.data?.text) {
          item.inlineText = String(res.data.text);
          return item.inlineText.trim();
        }
      } catch {}
    }
    return String(item.summary || "").trim();
  }
  const primary = item.url || item.b2Url || item.relPath || "";
  let fetched = primary ? await loadPackTextSafe(primary) : "";
  if (!fetched && item.b2Url && item.b2Url !== primary) {
    fetched = await loadPackTextSafe(item.b2Url);
  }
  if (!fetched && item.relPath && item.relPath !== primary) {
    fetched = await loadPackTextSafe(item.relPath);
  }
  return String(fetched || item.summary || "").trim();
}

function getBuiltInPinnedCatalog() {
  const list = [];
  (DATA.mastery_docs || []).forEach(d => {
    list.push({
      id: `pin-mastery-${d.topic_key}`,
      title: `L1 Mastery: ${d.topic_label || d.title || d.topic_key || "Core"}`,
      category: "L1 Mastery",
      text: d.markdown || "",
      score: 100,
    });
  });
  if (DATA.daily_brief_md) {
    const unspoiled = String(DATA.daily_brief_md).split(/^##\s+3\.\s+/m)[0].trim();
    if (unspoiled) {
      list.push({
        id: "pin-daily-brief",
        title: "Daily Practice Brief (Questions)",
        category: "Daily Brief",
        text: unspoiled,
        score: 95,
      });
    }
  }
  const j = DATA.journey || {};
  if ((j.top_topics || []).length || (j.mistakes || []).length) {
    const lines = [
      "# Recurring Weak Topics & Mistake Radar",
      ...(j.top_topics || []).slice(0, 8).map(([k, v]) => `- ${k}: ${v} logged`),
      "",
      "## Recent Mistakes",
      ...(j.mistakes || []).slice(0, 10).map(m => `- [${m.subject} / ${m.topic}] ${m.error}: ${m.action}`),
    ];
    list.push({
      id: "pin-weak-radar",
      title: "Weak Areas & Mistake Radar",
      category: "Tracker",
      text: lines.join("\n"),
      score: 90,
    });
  }
  return list;
}

async function loadPackTextSafe(rawUrl, { signal = null } = {}) {
  if (!rawUrl) return "";
  const cache = window.__kbPackTextCache || (window.__kbPackTextCache = {});
  if (cache[rawUrl]) return cache[rawUrl];
  const tryUrls = buildPackFetchUrls(rawUrl, {
    b2BaseUrl: DATA.b2_base_url || "",
    locationProtocol: window.location.protocol,
    hostname: window.location.hostname,
    resolveSiteUrl,
  });
  for (const u of tryUrls) {
    if (signal?.aborted) {
      throw Object.assign(new Error("Aborted"), { name: "AbortError" });
    }
    try {
      const resp = await fetch(u, signal ? { signal } : undefined);
      if (resp.ok) {
        const txt = await resp.text();
        cache[rawUrl] = txt;
        return txt;
      }
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) throw err;
    }
  }
  return "";
}

async function maybeApplyBrowserFinalFilter(query, candidates, { useVectors = false, intent = "tutor", signal = null, timeoutMs = 2400, preDecision = null } = {}) {
  if (signal?.aborted) {
    throw Object.assign(new Error("Aborted"), { name: "AbortError" });
  }
  const filterRoute = resolveRoleExecutionRoute(loadRoleRouting(), "filter");
  if (!filterRoute.enabled) {
    return { candidates, used: false, reason: "disabled_by_routing", model: "off" };
  }
  const sel = preDecision || selectCandidatesForFinalFilter(candidates, { query, useVectors, maxPool: 6 });
  if (!sel.required) {
    return { candidates, used: false, reason: sel.reason, model: filterRoute.primaryModel };
  }
  const link = createLinkedTimeoutSignal(signal, timeoutMs);
  const effSignal = link.signal;
  try {
    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      try {
        const dual = buildDualOrderFilterPayloads(query, sel.borderline, { intent });
        const runPass = payload => callBrowserGeminiGenerate({
          keys: browserKeys,
          contents: [{ role: "user", parts: [{ text: payload.prompt }] }],
          requestedLevel: filterRoute.thinkingLevel,
          primaryModel: filterRoute.primaryModel,
          fallbackModels: filterRoute.fallbackModels,
          responseMimeType: "application/json",
          responseSchema: payload.responseSchema,
          signal: effSignal,
        });
        const [fwdRes, revRes] = await Promise.allSettled([runPass(dual.forward), runPass(dual.reverse)]);
        if (signal?.aborted) {
          throw Object.assign(new Error("Aborted"), { name: "AbortError" });
        }
        let fwdParsed = null;
        let revParsed = null;
        if (fwdRes.status === "fulfilled" && fwdRes.value?.text) {
          try { fwdParsed = JSON.parse(fwdRes.value.text); } catch {}
        }
        if (revRes.status === "fulfilled" && revRes.value?.text) {
          try { revParsed = JSON.parse(revRes.value.text); } catch {}
        }
        if (!fwdParsed && !revParsed) {
          throw new Error("Dual-order filter passes failed");
        }
        const reranked = fuseDualOrderFilterVerdicts(candidates, fwdParsed, revParsed);
        const usedRes = fwdRes.status === "fulfilled" ? fwdRes.value : revRes.value;
        const consensusReason = reranked[0]?.filterReason || fwdParsed?.reason || revParsed?.reason || sel.reason;
        return {
          candidates: reranked,
          used: true,
          debiasedConsensus: Boolean(fwdParsed && revParsed),
          reason: consensusReason,
          model: usedRes?.model || filterRoute.primaryModel,
          thinkingLevel: usedRes?.thinkingLevel || filterRoute.thinkingLevel,
        };
      } catch (err) {
        if (signal?.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
        return { candidates, used: false, reason: link.didTimeout() ? "filter_timeout" : "filter_fallback", model: filterRoute.primaryModel };
      }
    }

    const health = await checkServerProjectHealth();
    if (signal?.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
    if (!health.serverAiAvailable) {
      return { candidates, used: false, reason: "no_api_keys", model: filterRoute.primaryModel };
    }
    try {
      const payloadCandidates = formatFilterBorderlinePayload(sel.borderline);
      const resp = await fetch(resolveSiteUrl("api/project/filter"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: effSignal,
        body: JSON.stringify({ query, intent, candidates: payloadCandidates }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const parsed = await resp.json();
      const reranked = applyFinalFilterVerdicts(candidates, parsed);
      return {
        candidates: reranked,
        used: true,
        debiasedConsensus: Boolean(parsed.debiasedConsensus),
        reason: parsed.reason || sel.reason,
        model: parsed.modelUsed || FINAL_FILTER_MODEL,
        thinkingLevel: parsed.thinkingLevel || FINAL_FILTER_LEVEL,
      };
    } catch (err) {
      if (signal?.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
      return { candidates, used: false, reason: link.didTimeout() ? "filter_timeout" : "filter_fallback", model: filterRoute.primaryModel };
    }
  } finally {
    link.cleanup();
  }
}

async function retrieveProjectSources(queryText, topicScopeKey = "", opts = {}) {
  const signal = opts.signal || null;
  const retrievalMode = opts.mode === "fast" ? "fast" : "hybrid";
  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw Object.assign(new Error("Aborted"), { name: "AbortError" });
    }
  };
  throwIfAborted();

  const includePinned = opts.includePinned !== false;
  const pinSet = includePinned ? loadPinnedSourceIds() : new Set();
  const pinnedCatalog = includePinned ? getBuiltInPinnedCatalog() : [];
  const sources = [];
  const addedPinIds = new Set();

  for (const item of pinnedCatalog) {
    if (pinSet.has(item.id)) {
      sources.push({ ...item, pinned: true, origin: "pinned", rawChars: String(item.text || "").length });
      addedPinIds.add(item.id);
    }
  }

  // Phase 6: Also inject any custom-pinned Unified Library items (Notes, Artifacts, Audio Transcripts, Clusters, B2/GitHub Packs, or Search/Studio KB entries)
  if (includePinned && pinSet.size > 0) {
    const libraryCatalog = getFullLibraryCatalog();
    const pinnedCache = loadPinnedLibraryCache();
    for (const libItem of libraryCatalog) {
      throwIfAborted();
      if (!pinSet.has(libItem.id) || addedPinIds.has(libItem.id)) continue;
      let txt = libItem.inlineText || pinnedCache[libItem.id]?.text || "";
      if (!txt && (libItem.url || libItem.b2Url || libItem.relPath)) {
        txt = await ensureLibraryItemText(libItem);
        if (txt) savePinnedLibraryCacheEntry(libItem, txt);
      }
      if (!txt) continue;
      addedPinIds.add(libItem.id);
      sources.push({
        id: libItem.id,
        title: libItem.title,
        category: `${libItem.originLabel} · ${libItem.kindLabel}`,
        url: libItem.url || libItem.b2Url || "",
        relPath: libItem.relPath || "",
        text: txt.slice(0, 36000),
        rawChars: txt.length,
        pinned: true,
        origin: "pinned",
        score: 92,
      });
    }
    for (const entry of Object.values(pinnedCache)) {
      throwIfAborted();
      if (!entry?.id || !pinSet.has(entry.id) || addedPinIds.has(entry.id)) continue;
      const txt = String(entry.text || "").trim();
      if (!txt) continue;
      addedPinIds.add(entry.id);
      sources.push({
        id: entry.id,
        title: entry.title || "Pinned KB Study Unit",
        category: entry.category || "KB Index · Study Unit",
        url: entry.url || "",
        relPath: entry.relPath || "",
        text: txt.slice(0, 36000),
        rawChars: txt.length,
        pinned: true,
        origin: "pinned",
        score: 92,
      });
    }
  }

  const pinnedChars = sources.reduce((sum, s) => sum + String(s.text || "").length, 0);
  const norm = normalizeDynamicDraftQuery(queryText);
  const qClean = norm.retrieveQuery || "";
  const qAnchorPhrase = norm.expandedQuery || qClean;
  let unprunedChars = pinnedChars;

  // Dynamic targeted retrieval: BM25F + 1-hop graph in "fast" mode; adds MUVERA + SiftMax + Flash-Lite HIGH filter in "hybrid" mode
  const qbatConfig = loadQbatConfig();
  const qbatRole = opts.intent === "side" ? "side" : "coordinator";
  let lastPipelineQbat = null;
  let budget = computeAdaptiveContextBudget(queryText, [], {
    hasPinned: sources.length > 0,
    pinnedChars,
    intent: opts.intent || norm.slashCmd,
    qbatConfig,
    role: qbatRole,
  });

  const photoObj = opts.photoObj || null;
  const searchIntent = opts.intent === "side" ? "tutor" : (opts.intent || "tutor");
  const outcomeFilter = String(opts.outcomeFilter || "").trim();
  let externalConflicts = [];
  let resolvedIntent = searchIntent;

  if (qClean || topicScopeKey || photoObj) {
    await ensureSearchBootstrap();
    throwIfAborted();

    let queryVecs = null;
    if (retrievalMode === "hybrid" && ((norm.shouldHybridRetrieve && qClean.length >= 4) || photoObj)) {
      const hasBrowserKeys = loadBrowserKeyPool().length > 0;
      const health = hasBrowserKeys ? { serverAiAvailable: true } : await checkServerProjectHealth();
      throwIfAborted();
      if (hasBrowserKeys || health.serverAiAvailable) {
        try {
          queryVecs = await embedQueryFanOut(qAnchorPhrase || qClean, photoObj, { signal });
        } catch (err) {
          if (err?.name === "AbortError" || signal?.aborted) throw err;
          queryVecs = null;
        }
      }
    }
    throwIfAborted();

    const reuseCacheKey = !photoObj
      ? `${qClean}::${qAnchorPhrase}::${topicScopeKey}::${activeExam}`
      : "";
    const basePipelineParams = {
      query: qClean,
      qAnchor: qAnchorPhrase || qClean,
      tokenizeText: `${qClean} ${qAnchorPhrase}`.trim(),
      filterQuery: qAnchorPhrase || qClean || (photoObj ? "question photo" : ""),
      activeExam,
      activeSearchSubj: "all-study",
      activeSearchTopicKey: topicScopeKey,
      includeMisc: false,
      intent: searchIntent,
      outcomeFilter,
      queryVecs,
      minTopics: 4,
      maxTopics: 10,
      maxHopTopics: 2,
      maxHopGeneral: 2,
      topKCutoff: 16,
      maxRefinements: 180,
      keepEmptyTokenCandidates: false,
      filterEnabled: retrievalMode === "hybrid" && Boolean(qClean || photoObj),
      qbatConfig,
      qbatRole,
      computeCdus: false,
      computeConflicts: Boolean(qClean || photoObj),
      reuseCacheKey,
      reuseState: lastTutorRetrievalReuseState,
      signal,
    };
    const pipelineAdapters = createBrowserPipelineAdapters({ includeMiscInGeneral: false, filterIntent: searchIntent });
    let pipelineOut = await runHybridSearchPipeline(basePipelineParams, pipelineAdapters);
    throwIfAborted();
    if (pipelineOut.reusableState) {
      lastTutorRetrievalReuseState = pipelineOut.reusableState;
    }
    if (
      outcomeFilter &&
      (!Array.isArray(pipelineOut.candidates) || pipelineOut.candidates.length === 0) &&
      pipelineOut.totalScanned > 0
    ) {
      pipelineOut = await runHybridSearchPipeline(
        {
          ...basePipelineParams,
          outcomeFilter: "",
          reuseState: pipelineOut.reusableState || lastTutorRetrievalReuseState,
        },
        pipelineAdapters
      );
      throwIfAborted();
    }
    externalConflicts = Array.isArray(pipelineOut.conflicts) ? pipelineOut.conflicts : [];
    resolvedIntent = pipelineOut.intent || searchIntent;
    lastPipelineQbat = pipelineOut.qbat || null;
    if (lastPipelineQbat) recordQbatTelemetrySnapshot(lastPipelineQbat);

    const candidates = pipelineOut.candidates;
    if (pipelineOut.totalScanned && (pipelineOut.qTokObj.allTokens.length || queryVecs)) {

      budget = computeAdaptiveContextBudget(queryText, candidates, {
        hasPinned: sources.length > 0,
        pinnedChars,
        intent: opts.intent || norm.slashCmd,
        qbat: lastPipelineQbat,
        qbatConfig,
        role: qbatRole,
      });
      const topCands = selectTargetCandidatesForWindow(candidates, budget);
      const cdus = stitchCoherentDocumentUnits(topCands, candidates, {
        maxUnits: budget.maxRetrievedPacks || 4,
        maxGroupParts: 3,
      });
      const uniqueUrls = Array.from(new Set(cdus.flatMap(u => u.urls).filter(Boolean)));
      const packMdMap = new Map();
      await Promise.all(uniqueUrls.map(async u => {
        packMdMap.set(u, await loadPackTextSafe(u, { signal }));
      }));
      throwIfAborted();

      for (const u of cdus) {
        const partRecords = u.parts.map(p => ({
          partIdx: Number(p.it?.part_idx || 1),
          totalParts: Number(p.it?.total_parts || 1),
          text: (packMdMap.get(p.it?.url) || p.it?.summary || "").trim(),
        })).filter(r => r.text);
        if (!partRecords.length) continue;
        const unitRawChars = partRecords.reduce((acc, r) => acc + r.text.length, 0);
        unprunedChars += unitRawChars;
        const anchorQuery = u.matchedQs?.[0]?.q || qAnchorPhrase || qClean;
        const baseCap = u.it.kind === "topic_rollup" ? budget.perTopicRollupChars : budget.perDocChars;
        const cap = u.isCoherentUnit ? Math.min(budget.perPinnedChars || baseCap * 2, Math.round(baseCap * 1.45)) : baseCap;
        const slicedText = mergeCoherentUnitTexts(partRecords, anchorQuery, cap);
        const relMatch = String(u.it.url || "").match(/\/(_ai_bundles\/.+)$/);
        sources.push({
          id: `rag-${u.cduId || u.it.doc_id || u.it.url}`,
          cduId: u.cduId,
          isCoherentUnit: u.isCoherentUnit,
          partRange: u.partRange,
          partCount: u.partCount,
          title: u.title,
          category: u.it.kind === "topic_rollup" ? "L1 Mastery" : u.it.kind === "distilled" ? "L2 Digest" : "L3 Study Part",
          subject: u.it.subject || "",
          topicKey: u.it.topic_key || "",
          outcome: u.outcome || u.it.outcome || "",
          bestFacet: u.bestFacet || "",
          vecReason: u.vecReason || "",
          clauseRisk: Number(u.clauseRisk || 0),
          riskScore: Number(u.riskScore || 0),
          spikeFlagged: Boolean(u.spikeFlagged),
          viaGraph: Boolean(u.viaGraph),
          graphReason: u.graphReason || "",
          hits: Array.isArray(u.hits) ? u.hits.slice(0, 8) : [],
          hooks: Array.isArray(u.hooks) ? u.hooks.slice(0, 6) : [],
          archetypes: Array.isArray(u.archetypes) ? u.archetypes.slice(0, 6) : [],
          date: u.it.date || "",
          llmVerified: u.llmVerified,
          matchedQuestions: u.matchedQs.slice(0, 6).map(m => m.q),
          url: u.it.url || "",
          relPath: relMatch ? relMatch[1] : "",
          pinned: false,
          origin: "dynamic",
          rawChars: unitRawChars,
          score: u.score,
          text: slicedText,
        });
      }
    }
  }

  return assembleProjectContext(sources, {
    maxChars: budget.maxChars,
    perDocChars: budget.perDocChars,
    perPinnedChars: budget.perPinnedChars,
    unprunedChars,
    targetQuery: qAnchorPhrase || qClean,
    budgetTier: budget.tier,
    qbat: budget.qbat || lastPipelineQbat || null,
    retrievalMode,
    intent: resolvedIntent,
    outcomeFilter,
    externalConflicts,
  });
}

function getTutorThreadsState() {
  const threads = loadProjectThreads();
  let activeId = safeGet("ai_kb_project_active_thread", threads[0]?.id || "");
  if (!threads.some(t => t.id === activeId)) activeId = threads[0]?.id || "";
  return { threads, activeId };
}

function renderTutorSidebar() {
  const mem = loadProjectMemory();
  const memLines = mem ? mem.split("\n").filter(l => l.trim()).length : 0;
  const memEntries = loadProjectMemoryEntries();
  const quarantined = memEntries.filter(e => e.status === "quarantined");
  const memBadge = document.getElementById("tutorMemBadge");
  if (memBadge) {
    memBadge.textContent = quarantined.length > 0
      ? `${memLines} note${memLines === 1 ? "" : "s"} · ${quarantined.length} held`
      : `${memLines} note${memLines === 1 ? "" : "s"}`;
  }
  const memPrev = document.getElementById("tutorMemPreview");
  if (memPrev) {
    memPrev.textContent = mem
      ? mem.replace(/\s+/g, " ").slice(0, 125) + (mem.length > 125 ? "…" : "")
      : "No shared cross-thread notes yet. Insights saved or learned in any worker appear here.";
  }
  const memTa = document.getElementById("tutorMemTextarea");
  if (memTa && document.activeElement !== memTa) memTa.value = mem;

  const qWrap = document.getElementById("tutorMemQuarantineWrap");
  if (qWrap) {
    if (!quarantined.length) {
      qWrap.classList.add("hidden");
      qWrap.innerHTML = "";
    } else {
      qWrap.classList.remove("hidden");
      qWrap.innerHTML = `<div class="tutor-mem-quarantine-head"><span class="tabular">Quarantined Notes (${quarantined.length}) · External taint review</span></div>`;
      quarantined.forEach(entry => {
        const item = document.createElement("div");
        item.className = "tutor-mem-quarantine-item";
        item.dataset.entryId = entry.id;
        const reasonTxt = entry.taintedReason || "Turn ingested flagged external web/connector data";
        item.innerHTML = `
          <div class="tutor-mem-quarantine-text">${escapeHtml(entry.text)}</div>
          <div class="duet-card-meta-line">${escapeHtml(entry.sourceTitle || "Worker")} · ${escapeHtml(reasonTxt)}</div>
          <div class="btns">
            <button type="button" class="good-btn" data-mem-action="approve">Approve</button>
            <button type="button" class="rec-btn" data-mem-action="discard">Discard</button>
          </div>`;
        item.querySelector('[data-mem-action="approve"]').onclick = () => {
          const res = resolveQuarantinedMemoryEntry({
            existingMemory: loadProjectMemory(),
            existingEntries: loadProjectMemoryEntries(),
            entryId: entry.id,
            action: "approve",
          });
          if (res.ok) {
            saveProjectMemory(res.projectMemory);
            saveProjectMemoryEntries(res.memoryEntries);
            renderTutorSidebar();
          }
        };
        item.querySelector('[data-mem-action="discard"]').onclick = () => {
          const res = resolveQuarantinedMemoryEntry({
            existingMemory: loadProjectMemory(),
            existingEntries: loadProjectMemoryEntries(),
            entryId: entry.id,
            action: "discard",
          });
          if (res.ok) {
            saveProjectMemoryEntries(res.memoryEntries);
            renderTutorSidebar();
          }
        };
        qWrap.appendChild(item);
      });
    }
  }

  const inst = loadProjectInstructions();
  const isCustom = inst.trim() !== DEFAULT_PROJECT_INST.trim();
  const badge = document.getElementById("tutorInstBadge");
  if (badge) {
    badge.textContent = isCustom ? "Customized" : "Mentor Profile";
    badge.className = "meta-tag" + (isCustom ? " hit" : " accent");
  }
  const preview = document.getElementById("tutorInstPreview");
  if (preview) {
    preview.textContent = inst.replace(/\s+/g, " ").slice(0, 125) + (inst.length > 125 ? "…" : "");
  }
  const ta = document.getElementById("tutorInstTextarea");
  if (ta && document.activeElement !== ta) ta.value = inst;

  // Pinned files checklist (Built-in + Library pinned items + Search/Studio cached pins)
  const pinSet = loadPinnedSourceIds();
  const catalog = getBuiltInPinnedCatalog();
  const builtInIds = new Set(catalog.map(c => c.id));
  const extraPinned = getFullLibraryCatalog().filter(it => pinSet.has(it.id) && !builtInIds.has(it.id));
  const extraIds = new Set(extraPinned.map(it => it.id));
  const cachePinned = Object.values(loadPinnedLibraryCache())
    .filter(e => e?.id && pinSet.has(e.id) && !builtInIds.has(e.id) && !extraIds.has(e.id))
    .map(e => ({
      id: e.id,
      title: e.title || "Pinned KB Study Unit",
      originLabel: "KB Index",
      kindLabel: e.category || "Study Unit",
    }));
  const allExtraPinned = [...extraPinned, ...cachePinned];
  const pinRoot = document.getElementById("tutorPinList");
  if (pinRoot) {
    pinRoot.innerHTML = "";
    const handlePinToggle = async (itemId, checked) => {
      const cur = loadPinnedSourceIds();
      if (checked) cur.add(itemId);
      else {
        cur.delete(itemId);
        if (!builtInIds.has(itemId) && !extraIds.has(itemId)) {
          removePinnedLibraryCacheEntry(itemId);
        }
      }
      savePinnedSourceIds(cur);
      tutorDynamicController.invalidate();
      const packed = await tutorDynamicController.ensureReadyForSubmit(
        document.getElementById("tutorInputBox")?.value || "",
        { topicScope: getTutorTopicScopeValue(), pinSig: getTutorPinSignature(), forceFresh: true }
      );
      tutorActiveSources = packed.includedSources;
      renderTutorRetrievedSources(packed);
      renderTutorSidebar();
      if (tutorLibraryOpen) renderTutorLibraryHub();
    };

    catalog.forEach(item => {
      const lbl = document.createElement("label");
      lbl.className = "tutor-pin-item";
      const checked = pinSet.has(item.id);
      lbl.innerHTML = `<input type="checkbox" ${checked ? "checked" : ""} /><span><strong>${escapeHtml(item.title)}</strong><br><span class="meta-tag">${escapeHtml(item.category)} · ${Math.max(1, Math.round(item.text.length / 1024))} KB</span></span>`;
      lbl.querySelector("input").onchange = ev => handlePinToggle(item.id, ev.target.checked);
      pinRoot.appendChild(lbl);
    });

    allExtraPinned.forEach(item => {
      const lbl = document.createElement("label");
      lbl.className = "tutor-pin-item";
      lbl.innerHTML = `<input type="checkbox" checked /><span><strong>${escapeHtml(item.title)}</strong><br><span class="meta-tag">${escapeHtml(item.originLabel)} · ${escapeHtml(item.kindLabel)}</span></span>`;
      lbl.querySelector("input").onchange = ev => handlePinToggle(item.id, ev.target.checked);
      pinRoot.appendChild(lbl);
    });
  }

  // Overview filter buttons
  document.querySelectorAll("#tutorOverviewFilter .seg-btn").forEach(b => {
    const active = b.dataset.filter === tutorOverviewFilter;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
  });

  // Coordinator + Grouped Worker Thread Overview
  const { threads, activeId } = getTutorThreadsState();
  const runningIds = getRunningThreadIdSet(threads);
  const overview = organizeThreadOverview(threads, runningIds);
  const countEl = document.getElementById("tutorThreadCount");
  if (countEl) {
    const runN = runningIds.size;
    countEl.textContent = runN > 0 ? `${runN} running · ${threads.length}` : String(threads.length);
  }
  const reduceBtn = document.getElementById("tutorReduceWorkerBtn");
  if (reduceBtn) {
    reduceBtn.classList.toggle("hidden", overview.workerCount === 0);
  }

  const tRoot = document.getElementById("tutorThreadList");
  if (tRoot) {
    tRoot.innerHTML = "";

    const renderThreadRow = th => {
      const row = document.createElement("div");
      row.className = "tutor-thread-item";
      const btn = document.createElement("button");
      btn.type = "button";
      const isBgJob = isThreadBackgroundActive(th) || tutorBgPollMap.has(th.id);
      const isRunning = runningIds.has(th.id);
      const effStatus = isRunning ? "running" : th.status;
      const stMeta = THREAD_STATUS_META[effStatus] || THREAD_STATUS_META.idle;
      const turnCount = getActiveThreadNodes(th).length;
      btn.className = "tutor-thread-btn" + (th.id === activeId ? " active" : "") + (th.pinned ? " pinned" : "") + (th.unread && th.id !== activeId ? " unread" : "");
      const statusTxt = th.role === "coordinator"
        ? (isBgJob ? "Coordinator · Bg Job" : "Coordinator")
        : (isBgJob ? "Bg Job" : stMeta.shortLabel);
      const pinMeta = th.pinned ? "Pinned · " : "";
      btn.innerHTML = `
        <span class="tutor-thread-title">${escapeHtml(th.title)}</span>
        <span class="tutor-thread-meta tabular">${pinMeta}${escapeHtml(statusTxt)} · ${turnCount} msg${th.unread && th.id !== activeId ? " · New" : ""}</span>`;
      btn.onclick = () => {
        if (th.unread) {
          th.unread = false;
          replaceThreadInCache(th);
        }
        tutorEditingNodeId = "";
        tutorPastingNodeId = "";
        tutorSteerOpen = false;
        tutorSeedRetrievalMeta = { intent: "", outcomeFilter: "" };
        if (tutorBtwEphemeral) ephemeralSideMessages = [];
        saveProjectThreads(threads, th.id);
        renderTutorAll();
        if (window.innerWidth <= 1080) setTutorMobilePane("chat");
      };
      row.appendChild(btn);

      if (th.role !== "coordinator") {
        const pinRowBtn = document.createElement("button");
        pinRowBtn.type = "button";
        pinRowBtn.className = "batch-btn tutor-thread-pin";
        pinRowBtn.textContent = th.pinned ? "Pinned" : "Pin";
        pinRowBtn.setAttribute("aria-pressed", th.pinned ? "true" : "false");
        pinRowBtn.setAttribute("aria-label", `${th.pinned ? "Unpin" : "Pin"} '${th.title}'`);
        pinRowBtn.title = th.pinned ? "Unpin thread" : "Pin thread to top of group";
        pinRowBtn.onclick = () => toggleThreadPin(th.id);
        row.appendChild(pinRowBtn);

        const del = document.createElement("button");
        del.type = "button";
        del.className = "tutor-thread-del";
        del.textContent = "×";
        del.setAttribute("aria-label", `Delete '${th.title}'`);
        del.title = `Delete '${th.title}'`;
        del.onclick = () => removeWorkerThreadsByIds([th.id]);
        row.appendChild(del);
      }
      tRoot.appendChild(row);
    };

    if (overview.coordinator && tutorOverviewFilter !== "resolved") {
      renderThreadRow(overview.coordinator);
    }

    const filteredGroups = overview.groups.filter(g => {
      if (tutorOverviewFilter === "active") return g.status !== "resolved";
      if (tutorOverviewFilter === "resolved") return g.status === "resolved";
      return true;
    });

    if (!filteredGroups.length && overview.workerCount === 0) {
      const hint = document.createElement("div");
      hint.className = "meta";
      hint.style.marginTop = "4px";
      hint.textContent = "No worker threads yet. Click + Parallel or Fork to run concurrent study tasks.";
      tRoot.appendChild(hint);
    } else if (!filteredGroups.length) {
      const hint = document.createElement("div");
      hint.className = "meta";
      hint.style.marginTop = "4px";
      hint.textContent = `No threads in '${tutorOverviewFilter}' filter.`;
      tRoot.appendChild(hint);
    } else {
      filteredGroups.forEach(group => {
        const hdr = document.createElement("div");
        hdr.className = "tutor-thread-group-hdr";
        hdr.innerHTML = `<span>${escapeHtml(group.label)}</span><span class="tabular">${group.threads.length}</span>`;
        tRoot.appendChild(hdr);
        group.threads.forEach(th => {
          renderThreadRow(th);
          if (group.status === "waiting" && th.clarification?.question && !runningIds.has(th.id)) {
            const waitBox = document.createElement("div");
            waitBox.className = "tutor-overview-wait-box";

            const qEl = document.createElement("div");
            qEl.className = "tutor-overview-wait-q";
            qEl.textContent = th.clarification.question;
            waitBox.appendChild(qEl);

            if (Array.isArray(th.clarification.options) && th.clarification.options.length) {
              const optsWrap = document.createElement("div");
              optsWrap.className = "tutor-overview-wait-opts";
              th.clarification.options.slice(0, 3).forEach(optText => {
                const optBtn = document.createElement("button");
                optBtn.type = "button";
                optBtn.className = "tutor-overview-wait-opt";
                optBtn.textContent = optText;
                optBtn.onclick = () => submitWorkerSteerOrClarification(th.id, optText, { focusWorker: false });
                optsWrap.appendChild(optBtn);
              });
              waitBox.appendChild(optsWrap);
            }

            const form = document.createElement("div");
            form.className = "tutor-overview-wait-form";
            const inp = document.createElement("input");
            inp.type = "text";
            inp.className = "tutor-overview-wait-input";
            inp.placeholder = "Quick reply...";
            inp.setAttribute("aria-label", `Clarification reply for ${th.title}`);
            const sendBtn = document.createElement("button");
            sendBtn.type = "button";
            sendBtn.className = "good-btn tutor-overview-wait-send";
            sendBtn.textContent = "Reply";
            const submitQuick = () => {
              const val = inp.value.trim();
              if (!val) return;
              inp.value = "";
              submitWorkerSteerOrClarification(th.id, val, { focusWorker: false });
            };
            sendBtn.onclick = submitQuick;
            inp.addEventListener("keydown", ev => {
              if (ev.key === "Enter") {
                ev.preventDefault();
                submitQuick();
              }
            });
            form.appendChild(inp);
            form.appendChild(sendBtn);
            waitBox.appendChild(form);
            tRoot.appendChild(waitBox);
          }
        });
      });
    }
  }
}

let tutorLastPackedContext = null;

function getTutorPinSignature() {
  const pins = Array.from(loadPinnedSourceIds()).sort().join(",");
  const customCount = loadCustomLibraryNotes().length;
  return `${pins}#${customCount}`;
}

function getTutorTopicScopeValue() {
  const scopeInput = document.getElementById("tutorTopicScope");
  if (scopeInput && scopeInput.value) return scopeInput.value;
  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId);
  return activeThread?.topicScope || "";
}

function updateTutorDynamicStrip(state = null, packed = tutorLastPackedContext) {
  const strip = document.getElementById("tutorDynamicStrip");
  const summaryEl = document.getElementById("tutorDynamicSummary");
  const inspectBtn = document.getElementById("tutorDynamicInspectBtn");
  if (!strip || !summaryEl) return;

  const ctrlState = state || tutorDynamicController.getState();
  const draftVal = document.getElementById("tutorInputBox")?.value || "";
  const norm = normalizeDynamicDraftQuery(draftVal);
  const stats = packed?.budgetStats || {};
  const srcs = packed?.includedSources || tutorActiveSources || [];
  const srcCount = srcs.length;
  const estTok = packed?.estTokens || 0;
  const tokStr = estTok >= 1000 ? `${(estTok / 1000).toFixed(1)}k tok` : `${estTok} tok`;
  const savedPct = Number(stats.savedPct || 0);
  const queryLabel = (norm.retrieveQuery || stats.targetQuery || "").slice(0, 32);

  strip.dataset.targetQuery = norm.retrieveQuery || "";
  strip.dataset.retrievalMode = ctrlState.phase || "idle";

  if (ctrlState.phase === "typing_short" && norm.raw) {
    summaryEl.textContent = srcCount
      ? `Pinned: ${srcCount} source${srcCount === 1 ? "" : "s"} · ${tokStr} · Keep typing to target context`
      : "Keep typing at least 2 characters to target relevant notes dynamically";
  } else if (ctrlState.phase === "typing" || ctrlState.phase === "fast" || ctrlState.phase === "hybrid") {
    summaryEl.textContent = queryLabel
      ? `Targeting "${queryLabel}"${srcCount ? ` · ${srcCount} loaded` : ""}`
      : "Refreshing live context...";
  } else if (norm.retrieveQuery) {
    const modeNote = ctrlState.phase === "fast_ready" ? "Lexical preview" : "Latest only";
    const parts = [
      `Targeted "${queryLabel}"`,
      `${srcCount} source${srcCount === 1 ? "" : "s"}`,
      tokStr,
    ];
    if (savedPct > 0) parts.push(`${savedPct}% trimmed`);
    if (stats.qbat?.features?.valid) {
      const mShort = stats.qbat.modeUsed === "performance" ? "Perf" : "Cons";
      parts.push(`QBAT ${mShort} (${Number(stats.qbat.features.ambiguityRatio).toFixed(1)})`);
    }
    parts.push(modeNote);
    summaryEl.textContent = parts.join(" · ");
  } else if (srcCount > 0) {
    summaryEl.textContent = `Pinned: ${srcCount} source${srcCount === 1 ? "" : "s"} · ${tokStr} · Type to target dynamically`;
  } else {
    summaryEl.textContent = "Live context · Type to target relevant study slices dynamically";
  }

  if (inspectBtn) {
    inspectBtn.classList.toggle("hidden", srcCount === 0);
    inspectBtn.textContent = srcCount > 0 ? `Inspect [${srcs[0].citeKey || "S1"}]` : "Inspect [S1]";
  }
}

const tutorDynamicController = createDynamicRetrievalController({
  fastDebounceMs: 130,
  hybridDebounceMs: 380,
  runRetrieve: (qText, scopeKey, runOpts) => retrieveProjectSources(qText, scopeKey, runOpts),
  onPhaseChange: state => updateTutorDynamicStrip(state, tutorLastPackedContext),
  onUpdate: packed => {
    tutorLastPackedContext = packed;
    tutorActiveSources = packed.includedSources;
    renderTutorRetrievedSources(packed);
  },
});

function scheduleTutorDynamicUpdate({ immediate = false } = {}) {
  const inputBox = document.getElementById("tutorInputBox");
  const draft = inputBox ? inputBox.value : "";
  if (!String(draft || "").trim()) {
    tutorSeedRetrievalMeta = { intent: "", outcomeFilter: "" };
  }
  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId) || threads[0];
  return tutorDynamicController.onDraftChange(draft, {
    topicScope: getTutorTopicScopeValue(),
    pinSig: getTutorPinSignature(),
    intent: resolveActiveTutorRetrievalIntent(activeThread),
    outcomeFilter: tutorSeedRetrievalMeta.outcomeFilter,
    immediate,
  });
}

function getSourceSignalBadgeTone(tag = "") {
  if (/BOTTLENECK|Clause Risk|Spike/i.test(tag)) return "err";
  if (/SPEED_DRILL/i.test(tag)) return "warn";
  if (/CRUSHED|LLM-Verified/i.test(tag)) return "hit";
  if (/1-Hop Graph|Trap|Concept|Example|Problem|CDU|Q Match|Hooks?/i.test(tag)) return "accent";
  return "";
}

function renderTutorRetrievedSources(packed) {
  tutorLastPackedContext = packed;
  const stats = packed?.budgetStats || {};
  const budgetEl = document.getElementById("tutorBudgetTag");
  if (budgetEl) {
    const tokLabel = `~${Math.max(1, Math.round(packed.estTokens / 100) / 10)}k tok`;
    const qbatTag = stats.qbat?.modeUsed
      ? ` · QBAT ${stats.qbat.modeUsed === "performance" ? "Perf" : "Cons"}`
      : "";
    budgetEl.textContent = stats.savedPct > 0
      ? `${packed.includedSources.length} src · ${tokLabel} · -${stats.savedPct}%${qbatTag}`
      : `${packed.includedSources.length} src · ${tokLabel}${qbatTag}`;
  }
  const root = document.getElementById("tutorRetrievedList");
  if (root) {
    root.innerHTML = "";
    packed.includedSources.forEach(s => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tutor-src-chip";
      const charLen = Number(s.chars || (s.text ? s.text.length : 0));
      const cduTag = s.isCoherentUnit && Array.isArray(s.partRange) ? `CDU p${s.partRange[0]}–${s.partRange[1]} · ` : "";
      const originNote = s.pinned ? " · Pinned" : "";
      const signalTags = formatProjectSourceSignalTags(s)
        .filter(t => !/^CDU p\d+/.test(t))
        .slice(0, 3);
      if (signalTags.length < 2 && Array.isArray(s.matchedQuestions) && s.matchedQuestions.length) {
        signalTags.push(`${s.matchedQuestions.length} Q Match`);
      }
      if (signalTags.length < 2 && Array.isArray(s.hooks) && s.hooks.length) {
        signalTags.push(`${s.hooks.length} Hook${s.hooks.length > 1 ? "s" : ""}`);
      }
      const signalHtml = signalTags.length
        ? `<div class="tutor-chip-signals">${signalTags.map(t => `<span class="meta-tag ${getSourceSignalBadgeTone(t)}">${escapeHtml(t)}</span>`).join(`<span class="meta-sep">·</span>`)}</div>`
        : "";
      b.innerHTML = `<div><span class="meta-tag accent">[${escapeHtml(s.citeKey)}]</span> ${escapeHtml(s.title)} <span class="meta">(${cduTag}${Math.max(1, Math.round(charLen / 1024))} KB${originNote})</span></div>${signalHtml}`;
      b.onclick = () => showCitationPreview(s.citeKey, packed.includedSources);
      root.appendChild(b);
    });
    const oldWarn = document.getElementById("tutorConflictBox");
    if (oldWarn) oldWarn.remove();
    const conflicts = Array.isArray(packed?.conflicts) ? packed.conflicts : [];
    if (conflicts.length && root.parentElement) {
      const warnBox = document.createElement("div");
      warnBox.id = "tutorConflictBox";
      warnBox.className = "tutor-conflict-strip";
      warnBox.innerHTML = `<div><strong>Divergence Advisory (${conflicts.length})</strong></div>` +
        conflicts.map(cf => `<div class="tutor-conflict-item">[${escapeHtml(cf.topicLabel)}] ${escapeHtml(cf.recencyNote)}</div>`).join("");
      root.insertAdjacentElement("afterend", warnBox);
    }
  }
  updateTutorDynamicStrip(tutorDynamicController.getState(), packed);
}

function showCitationPreview(citeKey, sourcesPool) {
  const drawer = document.getElementById("tutorCitationDrawer");
  if (!drawer) return;
  const src = (sourcesPool || tutorActiveSources || []).find(s => s.citeKey === citeKey);
  if (!src) {
    drawer.classList.add("hidden");
    return;
  }
  const signalTags = formatProjectSourceSignalTags(src);
  const metaRows = [];
  if (signalTags.length) {
    metaRows.push(`<div class="tutor-cite-signals">${signalTags.map(t => `<span class="meta-tag ${getSourceSignalBadgeTone(t)}">${escapeHtml(t)}</span>`).join(`<span class="meta-sep">·</span>`)}</div>`);
  }
  if (src.topicKey || src.date) {
    const scopeParts = [];
    if (src.topicKey) scopeParts.push(`Topic: ${src.topicKey}`);
    if (src.date) scopeParts.push(`Date: ${src.date}`);
    metaRows.push(`<div class="meta">${escapeHtml(scopeParts.join(" · "))}</div>`);
  }
  if (Array.isArray(src.matchedQuestions) && src.matchedQuestions.length) {
    metaRows.push(`<div class="meta">Matched Q: ${escapeHtml(src.matchedQuestions.slice(0, 3).join(" | "))}</div>`);
  }
  if (Array.isArray(src.hooks) && src.hooks.length) {
    metaRows.push(`<div class="meta">Hooks: ${escapeHtml(src.hooks.slice(0, 4).join(" · "))}</div>`);
  }
  const metaBlock = metaRows.length
    ? `<div class="tutor-cite-meta">${metaRows.join("")}</div>`
    : "";
  const cleanPreviewText = stripHtmlComments(src.text || "") || String(src.text || "");
  const safeHref = /^https?:\/\//i.test(String(src.url || "")) ? String(src.url) : "";
  const urlBanner = safeHref
    ? `<div class="meta" style="margin-bottom:6px;">URL: <a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" class="tutor-share-url">${escapeHtml(safeHref)}</a></div>`
    : "";
  drawer.classList.remove("hidden");
  drawer.innerHTML = `
    <div class="tutor-panel-head" style="margin-bottom:6px;">
      <strong>[${escapeHtml(src.citeKey)}] ${escapeHtml(src.title)} (${escapeHtml(src.category)})</strong>
      <button type="button" class="batch-btn" id="closeCiteDrawerBtn" style="min-height:28px;padding:3px 8px;">Close</button>
    </div>
    ${metaBlock}
    ${urlBanner}
    <div class="meta" style="white-space:pre-wrap;color:#cbd5e1;">${escapeHtml(cleanPreviewText.slice(0, 1200))}${cleanPreviewText.length > 1200 ? "\n..." : ""}</div>`;
  document.getElementById("closeCiteDrawerBtn").onclick = () => drawer.classList.add("hidden");
  const topbarH = document.querySelector(".topbar")?.getBoundingClientRect().height || 72;
  const drawerRect = drawer.getBoundingClientRect();
  if (drawerRect.top < topbarH + 12) {
    window.scrollBy({ top: drawerRect.top - (topbarH + 14), behavior: "auto" });
  } else if (drawerRect.bottom > window.innerHeight - 12) {
    window.scrollBy({ top: drawerRect.bottom - window.innerHeight + 14, behavior: "auto" });
  }
}

async function toggleLibraryItemPin(item, btnEl = null) {
  if (!item?.id) return;
  const cur = loadPinnedSourceIds();
  const willPin = !cur.has(item.id);
  if (willPin) {
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = "Loading...";
    }
    const txt = await ensureLibraryItemText(item);
    if (txt && !item.inlineText) {
      savePinnedLibraryCacheEntry(item, txt);
    } else if (!txt) {
      savePinnedLibraryCacheEntry(item, `# ${item.title}\n${item.summary || item.url || ""}`);
    }
    cur.add(item.id);
  } else {
    cur.delete(item.id);
    removePinnedLibraryCacheEntry(item.id);
  }
  savePinnedSourceIds(cur);
  tutorDynamicController.invalidate();
  const packed = await tutorDynamicController.ensureReadyForSubmit(
    document.getElementById("tutorInputBox")?.value || "",
    { topicScope: getTutorTopicScopeValue(), pinSig: getTutorPinSignature(), forceFresh: true }
  );
  tutorActiveSources = packed.includedSources;
  renderTutorRetrievedSources(packed);
  renderTutorSidebar();
  renderTutorLibraryHub();
}

async function toggleKbResultPinInProject(resultItem, { btnEl = null, preloadedText = "", pinLabel = "Pin" } = {}) {
  const target = resolveLibraryPinTargetForKbResult(resultItem, getFullLibraryCatalog());
  if (!target?.id) return { pinned: false, id: "" };
  const cur = loadPinnedSourceIds();
  const willPin = !cur.has(target.id);

  if (btnEl) btnEl.disabled = true;
  if (willPin) {
    if (btnEl) btnEl.textContent = "Pinning...";
    const itemObj = target.item;
    let txt = String(preloadedText || itemObj.inlineText || "").trim();
    if (!txt) {
      txt = await ensureLibraryItemText(itemObj);
    }
    if (txt && !itemObj.inlineText) {
      savePinnedLibraryCacheEntry(itemObj, txt);
    } else if (!txt) {
      savePinnedLibraryCacheEntry(itemObj, `# ${itemObj.title}\n${itemObj.summary || itemObj.url || ""}`);
    } else if (!target.isCatalogMatch) {
      savePinnedLibraryCacheEntry(itemObj, txt);
    }
    cur.add(target.id);
  } else {
    cur.delete(target.id);
    removePinnedLibraryCacheEntry(target.id);
  }

  savePinnedSourceIds(cur);
  tutorDynamicController.invalidate();
  if (document.getElementById("tutorPanel")?.classList.contains("active")) {
    const packed = await tutorDynamicController.ensureReadyForSubmit(
      document.getElementById("tutorInputBox")?.value || "",
      { topicScope: getTutorTopicScopeValue(), pinSig: getTutorPinSignature(), forceFresh: true }
    );
    tutorActiveSources = packed.includedSources;
    renderTutorRetrievedSources(packed);
  }
  renderTutorSidebar();
  if (tutorLibraryOpen) renderTutorLibraryHub();

  if (btnEl) {
    btnEl.disabled = false;
    btnEl.classList.toggle("pinned", willPin);
    btnEl.setAttribute("aria-pressed", willPin ? "true" : "false");
    btnEl.textContent = willPin ? "Pinned ✓" : pinLabel;
  }
  return { pinned: willPin, id: target.id, item: target.item };
}

async function insertLibraryItemToComposer(item, btnEl = null) {
  if (!item) return;
  const input = document.getElementById("tutorInputBox");
  if (!input) return;
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "Loading...";
  }
  const fullText = await ensureLibraryItemText(item);
  if (btnEl) {
    btnEl.disabled = false;
    btnEl.textContent = "Insert";
  }
  const snippetBody = (fullText || item.summary || item.title).replace(/\n{3,}/g, "\n\n").slice(0, 600).trim();
  const block = `[Library: ${item.title} (${item.originLabel})]\n${snippetBody}`;
  const curVal = input.value.trim();
  input.value = curVal ? `${curVal}\n\n${block}` : `${block}\n\n`;
  scheduleTutorDynamicUpdate();
  if (btnEl) flashBtn(btnEl, "Inserted ✓");
  if (window.innerWidth <= 1080) {
    setTutorMobilePane("chat");
  }
  input.focus();
}

async function openLibraryItemPreview(item) {
  if (!item) return;
  if (item.artifactId) {
    renderArtifactWorkspace(item.artifactId);
    if (window.innerWidth <= 1080) {
      setTutorMobilePane("artifacts");
    }
    return;
  }
  tutorLibPreviewItemId = item.id;
  renderTutorLibraryHub();
  const bodyEl = document.getElementById("tutorLibPreviewBody");
  if (bodyEl) bodyEl.textContent = "Loading content...";
  const txt = await ensureLibraryItemText(item);
  if (tutorLibPreviewItemId === item.id && bodyEl) {
    bodyEl.textContent = txt ? `${txt.slice(0, 4000)}${txt.length > 4000 ? "\n\n... (truncated for preview)" : ""}` : "No inline preview available.";
  }
}

function renderTutorLibraryHub() {
  const hub = document.getElementById("tutorLibraryHub");
  const btn = document.getElementById("tutorLibraryBtn");
  if (hub) hub.classList.toggle("hidden", !tutorLibraryOpen);
  if (btn) btn.setAttribute("aria-expanded", tutorLibraryOpen ? "true" : "false");

  const editor = document.getElementById("tutorLibNoteEditor");
  const newNoteBtn = document.getElementById("tutorLibNewNoteBtn");
  if (editor) editor.classList.toggle("hidden", !tutorLibNoteEditorOpen);
  if (newNoteBtn) newNoteBtn.setAttribute("aria-expanded", tutorLibNoteEditorOpen ? "true" : "false");

  if (!tutorLibraryOpen) return;

  const catalog = getFullLibraryCatalog();
  const originScoped = filterUnifiedLibrary(catalog, {
    filterGroup: "all",
    origin: tutorLibOrigin,
    query: tutorLibQuery,
  });
  const originStats = formatLibraryOriginStats(originScoped);
  const fullStats = formatLibraryOriginStats(catalog);

  const statsEl = document.getElementById("tutorLibStats");
  if (statsEl) {
    const mcpPart = fullStats.mcp > 0 ? ` · MCP ${fullStats.mcp}` : "";
    statsEl.textContent = `${fullStats.total} items · GitHub Pages ${fullStats.github} · Cloudflare · B2 ${fullStats.b2}${mcpPart} · Local ${fullStats.local}`;
  }

  const originSel = document.getElementById("tutorLibOriginSelect");
  if (originSel && originSel.value !== tutorLibOrigin) originSel.value = tutorLibOrigin;
  const searchInp = document.getElementById("tutorLibSearchInput");
  if (searchInp && document.activeElement !== searchInp && searchInp.value !== tutorLibQuery) {
    searchInp.value = tutorLibQuery;
  }

  const tabCounts = {
    all: originStats.total,
    mastery: originStats.mastery,
    b2: originStats.b2Group,
    clusters: originStats.clusters,
    artifacts: originStats.artifacts,
    connectors: originStats.connectors,
    custom: originStats.custom,
  };
  const tabBaseLabels = {
    all: "All",
    mastery: "Mastery & Core",
    b2: "B2 Cold & Audio",
    clusters: "Clusters & sidx",
    artifacts: "Artifacts",
    connectors: "Connectors",
    custom: "Custom Notes",
  };
  document.querySelectorAll("#tutorLibFilterTabs .seg-btn").forEach(tabBtn => {
    const key = tabBtn.dataset.libFilter || "all";
    const active = key === tutorLibFilter;
    tabBtn.classList.toggle("active", active);
    tabBtn.setAttribute("aria-selected", active ? "true" : "false");
    tabBtn.textContent = `${tabBaseLabels[key] || key} (${tabCounts[key] ?? 0})`;
  });

  const pinSet = loadPinnedSourceIds();
  const previewBox = document.getElementById("tutorLibPreviewBox");
  const previewItem = tutorLibPreviewItemId ? catalog.find(it => it.id === tutorLibPreviewItemId) : null;
  if (previewBox) {
    if (!previewItem) {
      previewBox.classList.add("hidden");
    } else {
      previewBox.classList.remove("hidden");
      const titleEl = document.getElementById("tutorLibPreviewTitle");
      const metaEl = document.getElementById("tutorLibPreviewMeta");
      const pinBtn = document.getElementById("tutorLibPreviewPinBtn");
      const insBtn = document.getElementById("tutorLibPreviewInsertBtn");
      const bodyEl = document.getElementById("tutorLibPreviewBody");
      if (titleEl) titleEl.textContent = previewItem.title;
      if (metaEl) metaEl.textContent = `${previewItem.originLabel} · ${previewItem.kindLabel} · ${previewItem.subject} · ${previewItem.sizeKb} KB`;
      if (pinBtn) {
        const isPinned = pinSet.has(previewItem.id);
        pinBtn.textContent = isPinned ? "Pinned ✓" : "Pin";
        pinBtn.classList.toggle("pinned", isPinned);
        pinBtn.onclick = () => toggleLibraryItemPin(previewItem, pinBtn);
      }
      if (insBtn) {
        insBtn.onclick = () => insertLibraryItemToComposer(previewItem, insBtn);
      }
      if (bodyEl && previewItem.inlineText) {
        bodyEl.textContent = `${previewItem.inlineText.slice(0, 4000)}${previewItem.inlineText.length > 4000 ? "\n\n... (truncated for preview)" : ""}`;
      }
    }
  }

  const filtered = filterUnifiedLibrary(catalog, {
    filterGroup: tutorLibFilter,
    origin: tutorLibOrigin,
    query: tutorLibQuery,
  });

  const grid = document.getElementById("tutorLibGrid");
  if (!grid) return;
  grid.innerHTML = "";

  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "tutor-lib-empty";
    empty.textContent = tutorLibFilter === "custom"
      ? "No custom study notes match yet. Click + Add Note above to save your own cheat sheet."
      : "No library items match the current search and filter.";
    grid.appendChild(empty);
    return;
  }

  filtered.slice(0, 60).forEach(item => {
    const isPinned = pinSet.has(item.id);
    const card = document.createElement("div");
    card.className = "tutor-lib-card" + (isPinned ? " pinned" : "");
    card.dataset.libId = item.id;

    const top = document.createElement("div");
    top.innerHTML = `
      <div class="tutor-lib-card-title">${escapeHtml(item.title)}</div>
      <div class="tutor-lib-meta tabular">
        <span class="tutor-lib-origin ${escapeHtml(item.origin)}">${escapeHtml(item.originLabel)}</span>
        <span>·</span>
        <span>${escapeHtml(item.kindLabel)}</span>
        <span>·</span>
        <span>${escapeHtml(item.subject)}</span>
        <span>·</span>
        <span>${item.sizeKb} KB</span>
      </div>
      <div class="tutor-lib-summary">${escapeHtml(item.summary || "")}</div>`;
    card.appendChild(top);

    const actions = document.createElement("div");
    actions.className = "tutor-lib-actions";

    if (item.pinnable) {
      const pinBtn = document.createElement("button");
      pinBtn.type = "button";
      pinBtn.className = "batch-btn" + (isPinned ? " pinned" : "");
      pinBtn.textContent = isPinned ? "Pinned ✓" : "Pin";
      pinBtn.onclick = () => toggleLibraryItemPin(item, pinBtn);
      actions.appendChild(pinBtn);
    }

    const insertBtn = document.createElement("button");
    insertBtn.type = "button";
    insertBtn.className = "batch-btn";
    insertBtn.textContent = "Insert";
    insertBtn.onclick = () => insertLibraryItemToComposer(item, insertBtn);
    actions.appendChild(insertBtn);

    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.className = "batch-btn";
    viewBtn.textContent = item.artifactId ? "Open" : "Preview";
    viewBtn.onclick = () => openLibraryItemPreview(item);
    actions.appendChild(viewBtn);

    if (item.deletable && item.noteId) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "batch-btn";
      delBtn.textContent = "Delete";
      delBtn.onclick = async () => {
        const remaining = loadCustomLibraryNotes().filter(n => n.id !== item.noteId);
        saveCustomLibraryNotes(remaining);
        const curPins = loadPinnedSourceIds();
        if (curPins.delete(item.id)) savePinnedSourceIds(curPins);
        removePinnedLibraryCacheEntry(item.id);
        if (tutorLibPreviewItemId === item.id) tutorLibPreviewItemId = "";
        tutorDynamicController.invalidate();
        const packed = await tutorDynamicController.ensureReadyForSubmit(
          document.getElementById("tutorInputBox")?.value || "",
          { topicScope: getTutorTopicScopeValue(), pinSig: getTutorPinSignature(), forceFresh: true }
        );
        tutorActiveSources = packed.includedSources;
        renderTutorRetrievedSources(packed);
        renderTutorSidebar();
        renderTutorLibraryHub();
      };
      actions.appendChild(delBtn);
    }

    card.appendChild(actions);
    grid.appendChild(card);
  });
}

function setTutorMobilePane(pane) {
  tutorMobilePane = pane;
  const grid = document.getElementById("tutorGrid");
  if (grid) grid.dataset.activePane = pane;
  document.querySelectorAll("#tutorMobileTabs .seg-btn").forEach(b => {
    const active = b.dataset.pane === pane;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function stopArtifactQuizTimer() {
  if (artifactQuizTimerHandle) {
    clearInterval(artifactQuizTimerHandle);
    artifactQuizTimerHandle = null;
  }
}

function showArtifactBridgeToast(message = "") {
  const metaEl = document.getElementById("artifactMetaDisplay");
  if (!metaEl || !message) return;
  const prev = metaEl.dataset.baseMeta || metaEl.textContent;
  metaEl.dataset.baseMeta = prev;
  metaEl.textContent = message;
  metaEl.classList.add("ok-txt");
  setTimeout(() => {
    metaEl.classList.remove("ok-txt");
    if (metaEl.dataset.baseMeta !== undefined) {
      metaEl.textContent = metaEl.dataset.baseMeta;
    }
  }, 3200);
}

function formatSecMmSs(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function renderArtifactQuizRunner(viewer, artifact, quiz) {
  stopArtifactQuizTimer();
  const saved = getArtifactState(artifact.id);
  const state = {
    answers: saved.answers && typeof saved.answers === "object" ? { ...saved.answers } : {},
    timings: saved.timings && typeof saved.timings === "object" ? { ...saved.timings } : {},
    currentIndex: Math.max(0, Math.min(quiz.questions.length - 1, Number(saved.currentIndex) || 0)),
    submitted: Boolean(saved.submitted),
    remainingSec: Number.isFinite(Number(saved.remainingSec))
      ? Math.max(0, Number(saved.remainingSec))
      : Number(quiz.timeLimitSec || 180),
    hintOpen: false,
    qEnteredAt: Date.now(),
  };

  const persistQuizState = () => {
    setArtifactState(artifact.id, {
      answers: state.answers,
      timings: state.timings,
      currentIndex: state.currentIndex,
      submitted: state.submitted,
      remainingSec: state.remainingSec,
    });
  };

  const commitQuestionElapsed = () => {
    const q = quiz.questions[state.currentIndex];
    if (!q || state.submitted) return;
    const spent = Math.max(0, Math.round((Date.now() - state.qEnteredAt) / 1000));
    state.timings[q.id] = (Number(state.timings[q.id]) || 0) + spent;
    state.qEnteredAt = Date.now();
  };

  const submitQuiz = () => {
    commitQuestionElapsed();
    state.submitted = true;
    stopArtifactQuizTimer();
    persistQuizState();
    draw();
  };

  const draw = () => {
    const total = quiz.questions.length;
    const q = quiz.questions[state.currentIndex];
    const evalRes = state.submitted ? evaluateArtifactQuiz(quiz, state.answers, state.timings) : null;
    const perQ = evalRes?.perQuestion?.[state.currentIndex] || null;
    const attemptedCount = quiz.questions.filter(item => {
      const v = state.answers[item.id];
      return v !== undefined && v !== null && v !== "" && Number.isInteger(Number(v));
    }).length;

    const paletteHtml = quiz.questions.map((item, idx) => {
      const ans = state.answers[item.id];
      const hasAns = ans !== undefined && ans !== null && ans !== "" && Number.isInteger(Number(ans));
      const pq = evalRes?.perQuestion?.[idx];
      let cls = "aq-pill-nav";
      if (idx === state.currentIndex) cls += " current";
      if (state.submitted && pq) {
        if (pq.attempted && pq.isCorrect) cls += " correct";
        else if (pq.attempted && !pq.isCorrect) cls += " wrong";
      } else if (hasAns) {
        cls += " answered";
      }
      return `<button type="button" class="${cls}" data-aq-jump="${idx}" aria-label="Question ${idx + 1}">${idx + 1}</button>`;
    }).join("");

    const selectedIdx = Number.isInteger(Number(state.answers[q.id])) ? Number(state.answers[q.id]) : -1;
    const optsHtml = q.options.map((optText, oIdx) => {
      const keyChar = String.fromCharCode(65 + oIdx);
      let cls = "aq-opt-btn";
      if (state.submitted) {
        if (oIdx === q.correctIndex) cls += " correct";
        else if (oIdx === selectedIdx && oIdx !== q.correctIndex) cls += " wrong";
      } else if (oIdx === selectedIdx) {
        cls += " selected";
      }
      return `<button type="button" class="${cls}" data-aq-opt="${oIdx}" ${state.submitted ? "disabled" : ""}>
        <span class="aq-opt-key">${keyChar}.</span>
        <span>${escapeHtml(optText)}</span>
      </button>`;
    }).join("");

    const summaryHtml = evalRes ? `
      <div class="aq-summary-banner" data-testid="artifact-quiz-summary">
        <div class="aq-summary-stats tabular">
          <strong>Score: ${evalRes.rawScore} / ${evalRes.maxScore}</strong>
          <span>Accuracy: ${evalRes.accuracyPct}%</span>
          <span>Correct: ${evalRes.correct}</span>
          <span>Wrong: ${evalRes.wrong}</span>
          <span>Unanswered: ${evalRes.unanswered}</span>
        </div>
        <div class="aq-summary-actions">
          <button type="button" class="good-btn" id="aqSaveTrackBtn" ${evalRes.trackTags.length ? "" : "disabled"}>Save Wrong to [TRACK] (${evalRes.trackTags.length})</button>
          <button type="button" class="batch-btn" id="aqAddStudioBtn" ${evalRes.flashcards.length ? "" : "disabled"}>Add Missed to Studio (${evalRes.flashcards.length})</button>
          <button type="button" class="batch-btn" id="aqRetryBtn">Retry Quiz</button>
        </div>
      </div>` : "";

    const aqSources = resolveArtifactQuizSources(artifact, loadProjectThreads(), tutorActiveSources);
    const aqCfg = resolveStudioRetrievalConfig({
      kind: /general|banking|awareness|ga\b/i.test(String(q.subject || quiz.subject || "")) ? "quiz_ga" : "quiz_item",
      title: q.topic || quiz.topic,
      topic: q.topic || quiz.topic,
      subject: q.subject || quiz.subject,
      promptMarkdown: q.prompt,
      trigger: q.hint || q.explanation,
      missed: Boolean(perQ && !perQ.isCorrect && perQ.attempted),
    });
    const aqDrawerKey = `${artifact.id}::${q.id}`;
    const aqDrawer = artifactQuizKbDrawerState.get(aqDrawerKey) || null;
    const aqDrawerOpen = Boolean(aqDrawer?.open);
    const aqKbHtml = state.submitted && aqDrawerOpen
      ? renderStudioKbDrawerHtml({ idPrefix: "aqKb", cfg: aqCfg, state: aqDrawer })
      : "";
    const aqCiteKey = String(q.citeKey || "").trim();
    const aqCiteChip = aqCiteKey
      ? `<button type="button" class="cite-chip" data-aq-cite="${escapeHtml(aqCiteKey)}">[${escapeHtml(aqCiteKey)}]</button>`
      : "";
    const aqExpHtml = q.explanation
      ? `<div style="margin-top:4px;">${renderMarkdownSafe(q.explanation, aqSources, getAllWorkspaceArtifacts())}</div>`
      : "";

    viewer.innerHTML = `
      <div class="artifact-quiz-runner" data-artifact-id="${escapeHtml(artifact.id)}">
        <div class="aq-topbar">
          <div class="aq-telemetry tabular">
            <strong>${escapeHtml(quiz.subject)} · ${escapeHtml(quiz.topic)}</strong>
            <span>·</span>
            <span>+${quiz.marksPerQuestion} / -${quiz.negativeMark}</span>
            <span>·</span>
            <span>${attemptedCount}/${total} answered</span>
          </div>
          <div class="aq-timer tabular ${state.remainingSec <= 30 && !state.submitted ? "warn" : ""}" id="aqTimerDisplay">${state.submitted ? "Submitted" : formatSecMmSs(state.remainingSec)}</div>
        </div>
        ${summaryHtml}
        <div class="aq-palette">${paletteHtml}</div>
        <div class="aq-question-card">
          <div class="aq-telemetry tabular">
            <span class="meta-tag accent">Q${state.currentIndex + 1} / ${total}</span>
            <span>${escapeHtml(q.subject)} · ${escapeHtml(q.topic)}</span>
            ${q.hint && !state.submitted ? `<button type="button" class="batch-btn" id="aqHintToggleBtn" style="min-height:26px;padding:2px 8px;font-size:0.72rem;">${state.hintOpen ? "Hide Hint" : "Hint"}</button>` : ""}
          </div>
          ${q.passage ? `<div class="aq-passage">${escapeHtml(q.passage)}</div>` : ""}
          <div class="aq-q-prompt">${escapeHtml(q.prompt)}</div>
          ${q.hint && state.hintOpen && !state.submitted ? `<div class="hint-box" style="margin:0;"><strong>Cue:</strong> ${escapeHtml(q.hint)}</div>` : ""}
          <div class="aq-options">${optsHtml}</div>
          ${state.submitted ? `
            <div class="aq-explanation">
              <div class="row" style="align-items:center;gap:8px;flex-wrap:wrap;">
                <strong>Correct Answer: ${String.fromCharCode(65 + q.correctIndex)}. ${escapeHtml(q.options[q.correctIndex] || "")} ${aqCiteChip}</strong>
                <div class="btns" style="width:auto;gap:6px;">
                  <button type="button" class="batch-btn${aqDrawerOpen ? " pinned" : ""}" id="aqKbContextBtn" aria-expanded="${aqDrawerOpen ? "true" : "false"}" style="min-height:28px;padding:3px 9px;font-size:0.74rem;">${aqDrawerOpen ? "Hide KB Context" : (aqCfg.subject === "general-awareness" ? "Verify Facts in KB" : "KB Context")}</button>
                  <button type="button" class="batch-btn" id="aqSearchKbBtn" style="min-height:28px;padding:3px 9px;font-size:0.74rem;">Search KB</button>
                </div>
              </div>
              ${aqExpHtml}
              ${perQ && !perQ.isCorrect && perQ.attempted ? `<div class="meta" style="margin-top:4px;color:#fecaca;">Negative mark applied: -${quiz.negativeMark}</div>` : ""}
              ${aqKbHtml}
            </div>` : ""}
        </div>
        <div class="aq-footer-bar">
          <div class="btns">
            <button type="button" class="batch-btn" id="aqPrevBtn" ${state.currentIndex === 0 ? "disabled" : ""}>Previous</button>
            <button type="button" class="batch-btn" id="aqNextBtn" ${state.currentIndex >= total - 1 ? "disabled" : ""}>Next</button>
          </div>
          <div class="btns">
            ${!state.submitted
              ? `${selectedIdx >= 0 ? `<button type="button" class="batch-btn" id="aqClearChoiceBtn">Clear Choice</button>` : ""}
                 <button type="button" class="primary-btn" id="aqSubmitBtn">Submit Quiz</button>`
              : ""}
          </div>
        </div>
      </div>`;

    const aqKbContextBtn = viewer.querySelector("#aqKbContextBtn");
    if (aqKbContextBtn) {
      aqKbContextBtn.onclick = () => {
        const cur = artifactQuizKbDrawerState.get(aqDrawerKey);
        if (cur?.open) {
          artifactQuizKbDrawerState.set(aqDrawerKey, { ...cur, open: false });
          draw();
          return;
        }
        if (cur?.data) {
          artifactQuizKbDrawerState.set(aqDrawerKey, { ...cur, open: true });
          draw();
          return;
        }
        void loadStudioKbDrawerEvidence(artifactQuizKbDrawerState, aqDrawerKey, aqCfg, draw, {
          scrollId: "aqKbDrawer",
        });
      };
    }
    if (state.submitted && aqDrawerOpen) {
      wireStudioKbDrawerEvents({
        idPrefix: "aqKb",
        stateMap: artifactQuizKbDrawerState,
        itemId: aqDrawerKey,
        cfg: aqCfg,
        rerender: draw,
      });
    }
    const aqSearchKbBtn = viewer.querySelector("#aqSearchKbBtn");
    if (aqSearchKbBtn) {
      aqSearchKbBtn.onclick = () => {
        const validSubj = ["maths", "reasoning", "english", "general-awareness"].includes(aqCfg.subject) ? aqCfg.subject : "all-study";
        openKbSearchWithQuery(aqCfg.query, { subject: validSubj });
      };
    }
    viewer.querySelectorAll("[data-aq-cite], .aq-explanation [data-cite]").forEach(btn => {
      btn.onclick = () => {
        const key = btn.dataset.aqCite || btn.dataset.cite;
        const hasMatch = aqSources.some(s => s.citeKey === key);
        if (hasMatch) {
          if (window.innerWidth <= 1080) setTutorMobilePane("chat");
          showCitationPreview(key, aqSources);
        } else {
          void loadStudioKbDrawerEvidence(artifactQuizKbDrawerState, aqDrawerKey, aqCfg, draw, {
            scrollId: "aqKbDrawer",
          });
        }
      };
    });

    viewer.querySelectorAll("[data-aq-jump]").forEach(btn => {
      btn.onclick = () => {
        commitQuestionElapsed();
        state.currentIndex = Number(btn.dataset.aqJump) || 0;
        state.hintOpen = false;
        state.qEnteredAt = Date.now();
        persistQuizState();
        draw();
      };
    });

    viewer.querySelectorAll("[data-aq-opt]").forEach(btn => {
      btn.onclick = () => {
        if (state.submitted) return;
        const optIdx = Number(btn.dataset.aqOpt);
        if (Number(state.answers[q.id]) === optIdx) {
          delete state.answers[q.id];
        } else {
          state.answers[q.id] = optIdx;
        }
        persistQuizState();
        draw();
      };
    });

    const clearAqBtn = viewer.querySelector("#aqClearChoiceBtn");
    if (clearAqBtn) {
      clearAqBtn.onclick = () => {
        if (state.submitted) return;
        delete state.answers[q.id];
        persistQuizState();
        draw();
      };
    }

    const hintBtn = viewer.querySelector("#aqHintToggleBtn");
    if (hintBtn) {
      hintBtn.onclick = () => {
        state.hintOpen = !state.hintOpen;
        draw();
      };
    }

    const prevBtn = viewer.querySelector("#aqPrevBtn");
    if (prevBtn) {
      prevBtn.onclick = () => {
        if (state.currentIndex <= 0) return;
        commitQuestionElapsed();
        state.currentIndex -= 1;
        state.hintOpen = false;
        state.qEnteredAt = Date.now();
        persistQuizState();
        draw();
      };
    }

    const nextBtn = viewer.querySelector("#aqNextBtn");
    if (nextBtn) {
      nextBtn.onclick = () => {
        if (state.currentIndex >= total - 1) return;
        commitQuestionElapsed();
        state.currentIndex += 1;
        state.hintOpen = false;
        state.qEnteredAt = Date.now();
        persistQuizState();
        draw();
      };
    }

    const submitBtn = viewer.querySelector("#aqSubmitBtn");
    if (submitBtn) submitBtn.onclick = submitQuiz;

    const saveTrackBtn = viewer.querySelector("#aqSaveTrackBtn");
    if (saveTrackBtn && evalRes) {
      saveTrackBtn.onclick = () => {
        let added = 0;
        for (const tag of evalRes.trackTags) {
          if (saveTrackEntryToLocal(tag)) added += 1;
        }
        if (activeMode === "journey") renderJourney();
        flashBtn(saveTrackBtn, added > 0 ? `Saved ${added} [TRACK] ✓` : "Already Saved ✓");
      };
    }

    const addStudioBtn = viewer.querySelector("#aqAddStudioBtn");
    if (addStudioBtn && evalRes) {
      addStudioBtn.onclick = () => {
        const added = appendQuizFlashcardsToStudio(evalRes.flashcards);
        flashBtn(addStudioBtn, added > 0 ? `Added ${added} Cards ✓` : "Already in Studio ✓");
      };
    }

    const retryBtn = viewer.querySelector("#aqRetryBtn");
    if (retryBtn) {
      retryBtn.onclick = () => {
        state.answers = {};
        state.timings = {};
        state.currentIndex = 0;
        state.submitted = false;
        state.remainingSec = Number(quiz.timeLimitSec || 180);
        state.hintOpen = false;
        state.qEnteredAt = Date.now();
        persistQuizState();
        startTimer();
        draw();
      };
    }
  };

  const startTimer = () => {
    stopArtifactQuizTimer();
    if (state.submitted || state.remainingSec <= 0) return;
    artifactQuizTimerHandle = setInterval(() => {
      if (state.submitted) {
        stopArtifactQuizTimer();
        return;
      }
      state.remainingSec = Math.max(0, state.remainingSec - 1);
      const timerEl = document.getElementById("aqTimerDisplay");
      if (timerEl) {
        timerEl.textContent = formatSecMmSs(state.remainingSec);
        timerEl.classList.toggle("warn", state.remainingSec <= 30);
      }
      if (state.remainingSec % 5 === 0) persistQuizState();
      if (state.remainingSec <= 0) {
        submitQuiz();
      }
    }, 1000);
  };

  draw();
  startTimer();
}

function openSandboxRunnerWith({
  language = "python",
  code = "",
  title = "",
  result = null,
  artifactId = "",
  switchMobilePane = true,
} = {}) {
  const normLang = normalizeSandboxLanguage(language) || "python";
  sandboxRunnerDraft.artifactId = String(artifactId || "");
  sandboxRunnerDraft.language = normLang;
  sandboxRunnerDraft.code = String(code || "");
  sandboxRunnerDraft.title = String(
    title || (normLang === "python" ? "Python Verification Script" : "JavaScript Verification Script")
  );
  sandboxRunnerDraft.result = result || null;
  sandboxRunnerDraft.status = result ? (result.ok ? "ready" : "error") : "idle";
  sandboxRunnerDraft.statusText = result
    ? (result.ok ? `Verified · ${Number(result.durationMs || 0)}ms` : (result.error || "Runtime error"))
    : "Ready · Runs locally in isolated browser Worker";
  tutorArtifactMode = "runner";
  renderArtifactWorkspace(artifactId || "");
  if (switchMobilePane && window.innerWidth <= 1080) {
    setTutorMobilePane("artifacts");
  }
}

function openTraceCallInRunner(callId, msg = null) {
  const rec = sandboxRunRecordByCallId.get(callId);
  if (rec) {
    openSandboxRunnerWith({
      language: rec.language,
      code: rec.code,
      title: `${rec.language === "python" ? "Python" : "JS"} Tool Verification`,
      result: rec.result,
    });
    return;
  }
  const tc = (Array.isArray(msg?.toolCalls) ? msg.toolCalls : []).find(t => t && (t.id === callId || t.name === callId));
  const lang = getSandboxLanguageForTool(tc?.name) || "python";
  const code = typeof tc?.args?.code === "string" ? tc.args.code : "";
  const snippets = getPackSandboxSnippets(getActiveDomainPack());
  openSandboxRunnerWith({
    language: lang,
    code: code || snippets.find(s => s.language === lang)?.code || "",
    title: `${lang === "python" ? "Python" : "JS"} Tool Trace`,
  });
}

function renderSandboxOutputHtml(result) {
  if (!result) {
    const snippets = getPackSandboxSnippets(getActiveDomainPack());
    return `
      <div class="sandbox-runner-empty">
        <div class="meta"><strong>Run Python or JavaScript locally in your browser.</strong> No server execution, no DOM/localStorage access, and isolated per-thread scratch files.</div>
        <div class="sandbox-runner-starters">
          ${snippets.map(
            s => `<button type="button" class="batch-btn" data-sbx-starter="${escapeHtml(s.id)}">${escapeHtml(s.label)} (${s.language === "python" ? "Python" : "JS"})</button>`
          ).join("")}
        </div>
      </div>`;
  }

  const parts = [];
  if (result.tableData?.columns?.length && result.tableData?.rows?.length) {
    const ths = result.tableData.columns.map(c => `<th>${escapeHtml(c)}</th>`).join("");
    const trs = result.tableData.rows
      .map(r => `<tr>${r.map(cell => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
      .join("");
    parts.push(`
      <div>
        <div class="meta" style="margin-bottom:4px;">Structured Output Table (${result.tableData.rows.length} rows)</div>
        <div class="sandbox-runner-table-wrap">
          <table class="sandbox-runner-table">
            <thead><tr>${ths}</tr></thead>
            <tbody>${trs}</tbody>
          </table>
        </div>
      </div>`);
  }
  if (result.svgOutput) {
    parts.push(`
      <div>
        <div class="meta" style="margin-bottom:4px;">Generated Vector Plot</div>
        <div class="sandbox-runner-svg">${result.svgOutput}</div>
      </div>`);
  }
  if (result.stdout) {
    parts.push(`
      <div>
        <div class="meta" style="margin-bottom:4px;">Stdout</div>
        <pre class="sandbox-runner-pre">${escapeHtml(result.stdout)}</pre>
      </div>`);
  }
  if (result.returnValue && !result.tableData) {
    parts.push(`
      <div>
        <div class="meta" style="margin-bottom:4px;">Return Value</div>
        <pre class="sandbox-runner-pre">${escapeHtml(result.returnValue)}</pre>
      </div>`);
  }
  if (result.stderr || (!result.ok && result.error)) {
    const errText = result.stderr || result.error || "Execution failed.";
    parts.push(`
      <div>
        <div class="meta" style="margin-bottom:4px;color:var(--danger);">Runtime Traceback / Stderr</div>
        <pre class="sandbox-runner-pre stderr">${escapeHtml(errText)}</pre>
      </div>`);
  }
  if (!parts.length) {
    parts.push(`<div class="meta">Execution completed with no output in ${Number(result.durationMs || 0)}ms.</div>`);
  }
  return `<div class="sandbox-runner-output">${parts.join("")}</div>`;
}

function renderSandboxArtifactRunner(viewer, artifact = null) {
  if (!viewer) return;
  const activeThreadId = getTutorThreadsState().activeId || "default-scratch";
  const activeThread = loadProjectThreads().find(t => t.id === activeThreadId) || null;

  if (artifact && (artifact.type === "python" || artifact.type === "javascript")) {
    if (sandboxRunnerDraft.artifactId !== artifact.id) {
      sandboxRunnerDraft.artifactId = artifact.id;
      sandboxRunnerDraft.language = artifact.type;
      sandboxRunnerDraft.code = String(artifact.content || "");
      sandboxRunnerDraft.title = artifact.title || "Code Artifact";
      sandboxRunnerDraft.result = null;
      sandboxRunnerDraft.status = "idle";
      sandboxRunnerDraft.statusText = "Ready · Edit & Run locally";
    }
  } else if (sandboxRunnerDraft.artifactId && (!artifact || (artifact.type !== "python" && artifact.type !== "javascript"))) {
    sandboxRunnerDraft.artifactId = "";
  }

  const clientState = getSandboxClientState();
  const isRunning = clientState.status === "running" || clientState.status === "loading";
  const curRes = sandboxRunnerDraft.result;
  const durationSeg = curRes ? `${(Number(curRes.durationMs || 0) / 1000).toFixed(2)}s` : "Ready";
  const langBadge = sandboxRunnerDraft.language === "python" ? "PYTHON" : "JAVASCRIPT";
  const verBadge = artifact ? `v${artifact.version || 1}` : "Scratch";
  const metaLine = `${langBadge} · ${verBadge} · Thread Scratch · ${durationSeg}`;
  const statusCls = isRunning
    ? "warn"
    : curRes
      ? (curRes.ok ? "ok" : "err")
      : (sandboxRunnerDraft.status === "error" ? "err" : "");
  const statusLabel = isRunning
    ? (clientState.statusText || "Running...")
    : curRes
      ? (curRes.ok ? `Verified (${curRes.durationMs}ms)` : "Runtime Error")
      : (sandboxRunnerDraft.statusText || "Idle");

  const sandboxMode = window.location.protocol === "file:" ? "browser_tier0" : loadSandboxMode();
  const isCloudVm = sandboxMode === "cloud_vm";
  const scratchList = sandboxRunnerDraft.scratchFiles || [];
  const scratchText = isCloudVm
    ? "Persistent Cloud VM (/workspace)"
    : scratchList.length
      ? scratchList.map(f => `${f.name} (${f.bytes} B)`).join(" · ")
      : "Empty (/aikb-scratch/" + activeThreadId.slice(0, 18) + ")";
  const confirmChecked = !loadSandboxAutoRun();

  const runtimeBadge = isCloudVm
    ? (sandboxRunnerDraft.language === "python"
        ? "Cloud VM · Persistent Python 3 · /workspace"
        : "Cloud VM · Persistent Node.js · /workspace")
    : (sandboxRunnerDraft.language === "python"
        ? "Browser Tier-0 · Python 3 WASM · No Net"
        : "Browser Tier-0 · JS ES2022 Worker · No DOM/Net");

  const titleEl = document.getElementById("artifactTitleDisplay");
  if (titleEl && (!artifact || (artifact.type !== "python" && artifact.type !== "javascript"))) {
    titleEl.textContent = sandboxRunnerDraft.title || (isCloudVm ? "Cloud Workspace Sandbox Runner" : "Browser WASM Sandbox Runner");
  }
  const metaDisplay = document.getElementById("artifactMetaDisplay");
  if (metaDisplay) {
    metaDisplay.textContent = metaLine;
  }

  viewer.scrollTop = 0;
  viewer.innerHTML = `
    <div class="sandbox-runner-shell">
      <div class="sandbox-runner-meta-bar">
        <span class="sandbox-runner-meta-text" id="sbxMetaSummary">${escapeHtml(runtimeBadge)}</span>
        <span class="sandbox-runner-status ${statusCls}" id="sbxRunStatus">${escapeHtml(statusLabel)}</span>
      </div>
      <div class="sandbox-runner-toolbar">
        <select id="sbxModeSelect" aria-label="Sandbox execution runtime">
          <option value="cloud_vm"${sandboxMode === "cloud_vm" ? " selected" : ""}>Cloud VM (Persistent)</option>
          <option value="browser_tier0"${sandboxMode === "browser_tier0" ? " selected" : ""}>Browser WASM (Tier-0)</option>
        </select>
        <select id="sbxLangSelect" aria-label="Sandbox runtime language">
          <option value="python"${sandboxRunnerDraft.language === "python" ? " selected" : ""}>Python</option>
          <option value="javascript"${sandboxRunnerDraft.language === "javascript" ? " selected" : ""}>JavaScript</option>
        </select>
        <select id="sbxStarterSelect" aria-label="Load starter calculation snippet">
          <option value="">Starter Snippets...</option>
          ${getPackSandboxSnippets(getActiveDomainPack()).map(
            s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)} (${s.language === "python" ? "Python" : "JS"})</option>`
          ).join("")}
        </select>
        <button type="button" class="primary-btn" id="sbxRunBtn" ${isRunning ? "disabled" : ""}>${isRunning ? "Running..." : "Run"}</button>
        <button type="button" class="rec-btn ${isRunning ? "" : "hidden"}" id="sbxStopBtn">Stop</button>
        <button type="button" class="batch-btn" id="sbxResetScratchBtn" ${isRunning || isCloudVm ? "disabled" : ""}>Reset Scratch</button>
        <button type="button" class="good-btn" id="sbxSaveArtifactBtn">Save to Artifact</button>
        ${curRes && !curRes.ok ? `<button type="button" class="batch-btn" id="sbxAskTutorFixBtn">Ask Tutor to Fix</button>` : ""}
        <label class="sandbox-runner-confirm-lbl" title="Require manual click-to-run confirmation when the AI tutor invokes the Browser Tier-0 WASM sandbox">
          <input type="checkbox" id="sbxConfirmBeforeRunCheck" ${confirmChecked ? "checked" : ""} />
          <span>Confirm agent runs</span>
        </label>
      </div>
      <textarea id="sbxCodeEditor" class="sandbox-runner-editor" spellcheck="false" aria-label="Sandbox code editor"></textarea>
      <div class="sandbox-runner-scratch-bar">
        <span>${isCloudVm ? "Workspace" : `Ephemeral Thread Scratch (<span class="tabular">${escapeHtml(sandboxRunnerDraft.storageMode.toUpperCase())}</span>)`}: <span class="sandbox-runner-scratch-files" id="sbxScratchFilesLabel">${escapeHtml(scratchText)}</span></span>
      </div>
      <div id="sbxOutputContainer">${renderSandboxOutputHtml(curRes)}</div>
    </div>`;

  const editorEl = viewer.querySelector("#sbxCodeEditor");
  if (editorEl) {
    editorEl.value = sandboxRunnerDraft.code;
    editorEl.oninput = () => {
      sandboxRunnerDraft.code = editorEl.value;
    };
  }

  const modeSel = viewer.querySelector("#sbxModeSelect");
  if (modeSel) {
    modeSel.onchange = () => {
      saveSandboxMode(modeSel.value);
      sandboxRunnerDraft.statusText = modeSel.value === "cloud_vm" ? "Cloud VM · Persistent /workspace" : "Browser WASM · Tier-0";
      renderSandboxArtifactRunner(viewer, artifact);
    };
  }

  const langSel = viewer.querySelector("#sbxLangSelect");
  if (langSel) {
    langSel.onchange = () => {
      sandboxRunnerDraft.language = langSel.value === "javascript" ? "javascript" : "python";
      sandboxRunnerDraft.result = null;
      renderSandboxArtifactRunner(viewer, artifact);
    };
  }

  const applyStarter = starterId => {
    const snippets = getPackSandboxSnippets(getActiveDomainPack());
    const found = snippets.find(s => s.id === starterId) || SANDBOX_STARTER_SNIPPETS.find(s => s.id === starterId);
    if (!found) return;
    sandboxRunnerDraft.artifactId = "";
    sandboxRunnerDraft.language = found.language;
    sandboxRunnerDraft.code = found.code;
    sandboxRunnerDraft.title = found.title;
    sandboxRunnerDraft.result = null;
    sandboxRunnerDraft.status = "idle";
    sandboxRunnerDraft.statusText = `Loaded "${found.label}"`;
    renderSandboxArtifactRunner(viewer, null);
  };

  const starterSel = viewer.querySelector("#sbxStarterSelect");
  if (starterSel) {
    starterSel.onchange = () => {
      if (starterSel.value) applyStarter(starterSel.value);
    };
  }
  viewer.querySelectorAll("[data-sbx-starter]").forEach(btn => {
    btn.onclick = () => applyStarter(btn.dataset.sbxStarter);
  });

  const confirmCheck = viewer.querySelector("#sbxConfirmBeforeRunCheck");
  if (confirmCheck) {
    confirmCheck.onchange = () => {
      saveSandboxAutoRun(!confirmCheck.checked);
    };
  }

  const runBtn = viewer.querySelector("#sbxRunBtn");
  if (runBtn) {
    runBtn.onclick = async () => {
      const code = editorEl ? editorEl.value : sandboxRunnerDraft.code;
      sandboxRunnerDraft.code = code;
      sandboxRunnerDraft.status = "running";
      const curMode = window.location.protocol === "file:" ? "browser_tier0" : loadSandboxMode();
      sandboxRunnerDraft.statusText = curMode === "cloud_vm"
        ? `Running ${sandboxRunnerDraft.language} in Cloud VM...`
        : (sandboxRunnerDraft.language === "python" ? "Loading / Running Python..." : "Running JavaScript...");
      renderSandboxArtifactRunner(viewer, artifact);

      let res;
      if (curMode === "cloud_vm" && window.location.protocol !== "file:") {
        try {
          const resp = await edgeRelayAwareFetch(resolveWorkspaceApiUrl("sandbox-run"), {
            method: "POST",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({
              workspaceId: "default",
              language: sandboxRunnerDraft.language,
              code,
            }),
          });
          res = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}`, durationMs: 0 }));
        } catch (err) {
          res = { ok: false, error: err?.message || "Cloud VM execution request failed", durationMs: 0 };
        }
      } else {
        res = await executeSandboxCode({
          language: sandboxRunnerDraft.language,
          code,
          threadId: activeThreadId,
          onStatus: st => {
            sandboxRunnerDraft.status = st.stage === "loading_python" ? "loading" : "running";
            sandboxRunnerDraft.statusText = st.message || "Running...";
            const stEl = viewer.querySelector("#sbxRunStatus");
            if (stEl) {
              stEl.className = "sandbox-runner-status warn";
              stEl.textContent = sandboxRunnerDraft.statusText;
            }
          },
        });
      }
      sandboxRunnerDraft.result = res;
      sandboxRunnerDraft.status = res.ok ? "ready" : "error";
      sandboxRunnerDraft.statusText = res.ok ? `Verified · ${res.durationMs || 0}ms` : (res.error || "Runtime error");
      const latestClient = getSandboxClientState();
      sandboxRunnerDraft.scratchFiles = latestClient.scratchFiles || [];
      sandboxRunnerDraft.storageMode = latestClient.storageMode || "opfs";
      if (tutorArtifactMode === "runner" || (artifact && (artifact.type === "python" || artifact.type === "javascript"))) {
        renderSandboxArtifactRunner(viewer, artifact);
      }
    };
  }

  const stopBtn = viewer.querySelector("#sbxStopBtn");
  if (stopBtn) {
    stopBtn.onclick = () => {
      stopSandboxExecution();
      sandboxRunnerDraft.status = "error";
      sandboxRunnerDraft.statusText = "Stopped by user";
      renderSandboxArtifactRunner(viewer, artifact);
    };
  }

  const resetBtn = viewer.querySelector("#sbxResetScratchBtn");
  if (resetBtn) {
    resetBtn.onclick = async () => {
      const updated = await resetThreadScratch(activeThreadId);
      sandboxRunnerDraft.scratchFiles = updated.files || [];
      sandboxRunnerDraft.storageMode = updated.storageMode || "opfs";
      sandboxRunnerDraft.statusText = "Scratch cleared";
      renderSandboxArtifactRunner(viewer, artifact);
      showArtifactBridgeToast("Thread OPFS scratchpad reset ✓");
    };
  }

  const saveBtn = viewer.querySelector("#sbxSaveArtifactBtn");
  if (saveBtn) {
    saveBtn.onclick = () => {
      const code = editorEl ? editorEl.value : sandboxRunnerDraft.code;
      const savedEntry = buildSavedSandboxArtifact({
        title: sandboxRunnerDraft.title || (artifact?.title ? `${artifact.title} (Verified)` : ""),
        language: sandboxRunnerDraft.language,
        code,
        result: sandboxRunnerDraft.result,
        threadTitle: activeThread?.title || "Sandbox Runner",
      });
      const prevSnapshot = [...loadCustomArtifacts()];
      const nextCustom = mergeVersionedArtifacts(prevSnapshot, [savedEntry], {
        sourceLabel: activeThread?.title || "Browser WASM Sandbox",
        createdAt: todayIso(),
      });
      saveCustomArtifacts(nextCustom);
      tutorArtifactMode = "preview";
      renderArtifactWorkspace(savedEntry.id);
      if (tutorLibraryOpen) renderTutorLibraryHub();
      showTutorUndoBanner({
        label: `Saved "${savedEntry.title}" to Artifacts`,
        onUndo: () => {
          saveCustomArtifacts(prevSnapshot);
          tutorArtifactMode = "runner";
          renderArtifactWorkspace();
        },
      });
    };
  }

  const fixBtn = viewer.querySelector("#sbxAskTutorFixBtn");
  if (fixBtn) {
    fixBtn.onclick = () => {
      const inp = document.getElementById("tutorInputBox");
      if (!inp) return;
      const errMsg = curRes?.stderr || curRes?.error || "Unknown error";
      inp.value = `Please fix this ${sandboxRunnerDraft.language} script error:\n\n\`\`\`${sandboxRunnerDraft.language}\n${sandboxRunnerDraft.code}\n\`\`\`\n\nError:\n\`\`\`text\n${errMsg.slice(0, 1200)}\n\`\`\``;
      scheduleTutorDynamicUpdate({ immediate: true });
      inp.focus();
      if (window.innerWidth <= 1080) setTutorMobilePane("chat");
    };
  }

  // Lazy-refresh scratch file list for current thread once when viewing Runner
  if (sandboxRunnerDraft.loadedThreadId !== activeThreadId) {
    sandboxRunnerDraft.loadedThreadId = activeThreadId;
    void listThreadScratchFiles(activeThreadId).then(info => {
      sandboxRunnerDraft.scratchFiles = info.files || [];
      sandboxRunnerDraft.storageMode = info.storageMode || "opfs";
      const lbl = document.getElementById("sbxScratchFilesLabel");
      if (lbl) {
        lbl.textContent = sandboxRunnerDraft.scratchFiles.length
          ? sandboxRunnerDraft.scratchFiles.map(f => `${f.name} (${f.bytes} B)`).join(" · ")
          : "Empty (/aikb-scratch/" + activeThreadId.slice(0, 18) + ")";
      }
    });
  }
}

function renderArtifactWorkspace(selectId = "") {
  stopArtifactQuizTimer();
  activeArtifactIframe = null;
  activeArtifactBridgeNonce = "";

  const artifacts = getAllWorkspaceArtifacts();
  const sel = document.getElementById("artifactSelect");
  const verSel = document.getElementById("artifactVersionSelect");
  const titleEl = document.getElementById("artifactTitleDisplay");
  const metaEl = document.getElementById("artifactMetaDisplay");
  const viewer = document.getElementById("artifactViewerBody");
  const mobTab = document.getElementById("tutorMobileArtTab");
  const removeBtn = document.getElementById("artifactRemoveBtn");
  const previewBtn = document.getElementById("artModePreviewBtn");
  const sourceBtn = document.getElementById("artModeSourceBtn");
  const runnerBtn = document.getElementById("artModeRunnerBtn");
  if (mobTab) mobTab.textContent = artifacts.length ? `Artifacts (${artifacts.length})` : "Artifacts";

  if (previewBtn) previewBtn.classList.toggle("active", tutorArtifactMode === "preview");
  if (sourceBtn) sourceBtn.classList.toggle("active", tutorArtifactMode === "source");
  if (runnerBtn) runnerBtn.classList.toggle("active", tutorArtifactMode === "runner");

  if (!artifacts.length) {
    if (sel) sel.innerHTML = "<option>No artifacts yet</option>";
    if (verSel) verSel.classList.add("hidden");
    if (removeBtn) removeBtn.classList.add("hidden");
    if (tutorArtifactMode === "runner") {
      if (titleEl) titleEl.textContent = sandboxRunnerDraft.title || "Browser WASM Sandbox Runner";
      if (metaEl) metaEl.textContent = "";
      if (viewer) renderSandboxArtifactRunner(viewer, null);
      return;
    }
    if (titleEl) titleEl.textContent = "No artifact selected";
    if (metaEl) metaEl.textContent = "";
    if (viewer) viewer.innerHTML = `<div class="meta">Ask the Project Tutor to generate a cheat-sheet, comparison table, interactive quiz, or HTML visualizer — or switch to <strong>Runner</strong> to run Python &amp; JavaScript locally.</div>`;
    return;
  }

  const { groups, byId } = groupArtifactsByVersion(artifacts);

  if (selectId && byId.has(selectId)) {
    tutorActiveArtifactId = selectId;
    const picked = byId.get(selectId);
    if ((picked?.type === "python" || picked?.type === "javascript") && tutorArtifactMode === "preview") {
      tutorArtifactMode = "runner";
    }
  } else if (!byId.has(tutorActiveArtifactId)) {
    tutorActiveArtifactId = groups[0]?.latest?.id || artifacts[0].id;
  }

  const cur = byId.get(tutorActiveArtifactId) || artifacts[0];
  const curGroup = groups.find(g => g.versions.some(v => v.id === cur.id)) || { versions: [cur], latest: cur };

  if (sel) {
    sel.innerHTML = "";
    groups.forEach(g => {
      const latest = g.latest;
      const opt = document.createElement("option");
      const containsCur = g.versions.some(v => v.id === cur.id);
      opt.value = containsCur ? cur.id : latest.id;
      const verNote = g.versions.length > 1 ? ` · ${g.versions.length}v` : "";
      opt.textContent = `[${String(latest.type || "markdown").toUpperCase()}] ${latest.title}${verNote}`;
      opt.selected = containsCur;
      sel.appendChild(opt);
    });
  }

  if (verSel) {
    if (curGroup.versions.length > 1) {
      verSel.classList.remove("hidden");
      verSel.innerHTML = "";
      curGroup.versions.forEach((v, idx) => {
        const opt = document.createElement("option");
        opt.value = v.id;
        opt.textContent = `v${v.version || idx + 1}`;
        opt.selected = v.id === cur.id;
        verSel.appendChild(opt);
      });
    } else {
      verSel.classList.add("hidden");
      verSel.innerHTML = "";
    }
  }

  if (previewBtn) previewBtn.classList.toggle("active", tutorArtifactMode === "preview");
  if (sourceBtn) sourceBtn.classList.toggle("active", tutorArtifactMode === "source");
  if (runnerBtn) runnerBtn.classList.toggle("active", tutorArtifactMode === "runner");

  if (titleEl) {
    titleEl.textContent = tutorArtifactMode === "runner" && cur.type !== "python" && cur.type !== "javascript"
      ? (sandboxRunnerDraft.title || "Browser WASM Sandbox Runner")
      : cur.title;
  }
  if (metaEl) {
    const metaText = [
      String(cur.type || "markdown").toUpperCase(),
      `v${cur.version || 1}`,
      cur.sourceLabel || "Workspace",
      cur.createdAt || "",
    ].filter(Boolean).join(" · ");
    metaEl.dataset.baseMeta = metaText;
    metaEl.textContent = metaText;
  }

  if (removeBtn) {
    const isCustomArtifact = loadCustomArtifacts().some(a => a && a.id === cur.id);
    removeBtn.classList.toggle("hidden", !isCustomArtifact);
  }

  if (!viewer) return;
  if (tutorArtifactMode === "runner") {
    renderSandboxArtifactRunner(viewer, cur);
    return;
  }
  if (tutorArtifactMode === "source") {
    viewer.innerHTML = `<pre class="artifact-source-pre"><code>${escapeHtml(cur.content)}</code></pre>`;
  } else if (cur.type === "python" || cur.type === "javascript") {
    renderSandboxArtifactRunner(viewer, cur);
  } else if (cur.type === "html" || cur.type === "svg") {
    const nonce = makeThreadUid("art");
    activeArtifactBridgeNonce = nonce;
    const savedState = getArtifactState(cur.id);
    const wrappedHtml = cur.type === "svg" && !/<html[\s>]/i.test(cur.content)
      ? `<div style="display:flex;justify-content:center;align-items:center;min-height:220px;">${cur.content}</div>`
      : cur.content;
    const iframe = document.createElement("iframe");
    iframe.className = "artifact-iframe";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.title = cur.title || "Interactive Artifact Preview";
    iframe.srcdoc = buildSandboxedArtifactSrcdoc(wrappedHtml, {
      title: cur.title || "Interactive Study Artifact",
      bridgeNonce: nonce,
      initialState: savedState?.sandboxState || null,
    });
    viewer.innerHTML = "";
    viewer.appendChild(iframe);
    activeArtifactIframe = iframe;
  } else if (cur.type === "quiz") {
    const quiz = cur.quizData || normalizeArtifactQuizData(cur.content, cur.title).quiz;
    if (quiz) {
      renderArtifactQuizRunner(viewer, cur, quiz);
    } else {
      viewer.innerHTML = renderMarkdownSafe(cur.content, tutorActiveSources, artifacts);
    }
  } else {
    viewer.innerHTML = renderMarkdownSafe(cur.content, tutorActiveSources, artifacts);
  }
}

function removeWorkerThreadsByIds(rawIds = [], { label = "" } = {}) {
  const { threads: latest, activeId } = getTutorThreadsState();
  const prevSnapshot = JSON.parse(JSON.stringify(latest));
  const prevActiveId = activeId;
  const idList = (Array.isArray(rawIds) ? rawIds : [rawIds]).filter(Boolean);
  for (const id of idList) {
    const th = latest.find(t => t.id === id);
    if (!th || th.role === "coordinator") continue;
    const ctrl = tutorThreadAbortMap.get(id);
    if (ctrl) ctrl.abort();
    if (tutorBgPollMap.has(id) || isThreadBackgroundActive(th)) {
      cancelBackgroundJob(id, { skipThreadUpdate: true });
    }
  }
  const { nextThreads, removedThreads, nextActiveId } = removeWorkersFromList(latest, idList, activeId);
  if (!removedThreads.length) return false;
  tutorSteerOpen = false;
  saveProjectThreads(nextThreads, nextActiveId);
  void removeThreadScratchDirs(removedThreads.map(t => t.id));
  renderTutorAll();
  const undoLabel = label || (removedThreads.length === 1
    ? `Removed worker "${removedThreads[0].title}"`
    : `Removed ${removedThreads.length} workers`);
  showTutorUndoBanner({
    label: undoLabel,
    onUndo: () => {
      saveProjectThreads(prevSnapshot, prevActiveId);
      renderTutorAll();
    },
  });
  return true;
}

function syncTutorComposerControls(thread) {
  const runningIds = getRunningThreadIdSet();
  const isRunning = Boolean(thread && runningIds.has(thread.id));
  const sendBtn = document.getElementById("tutorSendBtn");
  const stopBtn = document.getElementById("tutorStopBtn");
  if (sendBtn) sendBtn.classList.toggle("hidden", isRunning);
  if (stopBtn) stopBtn.classList.toggle("hidden", !isRunning);

  const bgCheck = document.getElementById("tutorBgModeCheck");
  if (bgCheck) bgCheck.checked = Boolean(tutorBgMode);

  const scopeSel = document.getElementById("tutorTopicScope");
  if (scopeSel && thread && typeof thread.topicScope === "string") {
    scopeSel.value = thread.topicScope;
  }

  const depthSel = document.getElementById("tutorDepthSelect");
  if (depthSel && thread) {
    const activeRole = thread.role === "coordinator" ? "coordinator" : "worker";
    const activeRoute = resolveRoleExecutionRoute(loadRoleRouting(), activeRole);
    const meta = ROUTABLE_TEXT_MODELS.find(m => m.id === activeRoute.primaryModel);
    const supportsXHigh = meta ? meta.supportsXHigh : /^gemini-4-/i.test(activeRoute.primaryModel);
    const xhighOpt = depthSel.querySelector('option[value="XHIGH"]');
    if (xhighOpt) {
      xhighOpt.disabled = !supportsXHigh;
      xhighOpt.textContent = supportsXHigh ? "Max (XHIGH)" : "Max (XHIGH · G4 only)";
    }
    depthSel.value = activeRoute.thinkingLevel;
    depthSel.title = `${activeRole === "coordinator" ? "Coordinator" : "Worker"} depth (${activeRoute.primaryModel})`;
  }
  renderTutorRoutingPopover();

  const steerBtn = document.getElementById("tutorSteerBtn");
  if (steerBtn) {
    const canSteer = Boolean(thread && thread.role !== "coordinator" && !isRunning);
    steerBtn.classList.toggle("hidden", !canSteer);
    steerBtn.setAttribute("aria-expanded", canSteer && tutorSteerOpen ? "true" : "false");
  }

  const resolveBtn = document.getElementById("tutorResolveBtn");
  if (resolveBtn && thread) {
    if (thread.role === "coordinator") {
      resolveBtn.classList.add("hidden");
    } else {
      resolveBtn.classList.remove("hidden");
      resolveBtn.textContent = thread.status === "resolved" ? "Reopen" : "Mark Resolved";
    }
  }

  const pinHeaderBtn = document.getElementById("tutorPinThreadBtn");
  if (pinHeaderBtn && thread) {
    const isWorker = thread.role !== "coordinator";
    pinHeaderBtn.classList.toggle("hidden", !isWorker);
    pinHeaderBtn.setAttribute("aria-pressed", thread.pinned ? "true" : "false");
    pinHeaderBtn.textContent = thread.pinned ? "Pinned ✓" : "Pin";
  }

  const backCoordBtn = document.getElementById("tutorBackToCoordBtn");
  if (backCoordBtn) {
    backCoordBtn.classList.toggle("hidden", !thread || thread.role === "coordinator");
  }

  const removeWorkerBtn = document.getElementById("tutorRemoveWorkerBtn");
  if (removeWorkerBtn) {
    removeWorkerBtn.classList.toggle("hidden", !thread || thread.role === "coordinator");
  }

  const synthBtn = document.getElementById("tutorSynthesizeBtn");
  if (synthBtn) {
    const threads = loadProjectThreads();
    const workers = threads.filter(t => t.role !== "coordinator");
    const coord = threads.find(t => t.role === "coordinator");
    const coordBusy = Boolean(coord && runningIds.has(coord.id));
    synthBtn.classList.toggle("hidden", workers.length === 0);
    synthBtn.disabled = coordBusy || workers.length === 0;
  }
}

function renderTutorBatchProgressBar() {
  const bar = document.getElementById("tutorBatchProgressBar");
  if (!bar) return;

  const { threads, activeId } = getTutorThreadsState();
  const runningIds = getRunningThreadIdSet(threads);
  const hasAnyBgJobs = threads.some(t => isThreadBackgroundActive(t)) || tutorBgPollMap.size > 0;
  const overall = summarizeBatchProgress(threads, runningIds, "");
  if (overall.total === 0 && !hasAnyBgJobs) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }

  const activeThread = threads.find(t => t.id === activeId);
  let targetBatchId = "";
  if (activeThread?.role === "worker" && activeThread.batchId) {
    targetBatchId = activeThread.batchId;
  } else if (activeSynthBatchId && threads.some(t => t.batchId === activeSynthBatchId)) {
    targetBatchId = activeSynthBatchId;
  }

  const stats = summarizeBatchProgress(threads, runningIds, targetBatchId);
  const coord = threads.find(t => t.role === "coordinator");
  const coordRunning = Boolean(coord && runningIds.has(coord.id));
  const showClarifyJump = stats.waiting > 0 && (activeThread?.role === "coordinator" || activeThread?.status !== "waiting");

  bar.classList.remove("hidden");
  bar.innerHTML = `
    <div class="tutor-batch-summary tabular">
      <strong>${targetBatchId ? "Batch" : "Workers"} (${stats.total})</strong>
      <span>Running <strong>${stats.running}</strong></span>
      <span>Ready <strong>${stats.readyReview}</strong></span>
      <span>Waiting <strong>${stats.waiting}</strong></span>
      <span>Resolved <strong>${stats.resolved}</strong></span>
      ${hasAnyBgJobs ? `<span class="meta-tag accent">Bg Sync</span>` : ""}
    </div>
    <div class="btns">
      ${hasAnyBgJobs ? `<button type="button" class="batch-btn" id="tutorBarSyncBtn">Sync Jobs</button>` : ""}
      ${stats.running > 0 ? `<button type="button" class="rec-btn" id="tutorBarStopAllBtn">Stop All (${stats.running})</button>` : ""}
      ${showClarifyJump ? `<button type="button" class="warn-btn" id="tutorBarClarifyBtn">Clarify Waiting (${stats.waiting})</button>` : ""}
      ${activeThread?.role !== "coordinator" ? '<button type="button" class="batch-btn" id="tutorBarCoordBtn">&larr; Coordinator</button>' : ""}
      ${stats.resolved > 0 ? `<button type="button" class="batch-btn" id="tutorBarClearResolvedBtn">Clear Resolved (${stats.resolved})</button>` : ""}
      ${stats.total > 0 && stats.running === 0 ? `<button type="button" class="batch-btn" id="tutorBarReduceBtn">&minus; 1 Worker</button>` : ""}
      <button type="button" class="good-btn" id="tutorBarSynthBtn" ${(stats.running > 0 || coordRunning || stats.total === 0) ? "disabled" : ""}>${stats.running > 0 ? "Workers Running..." : coordRunning ? "Synthesizing..." : "Synthesize"}</button>
    </div>`;

  const syncBtn = document.getElementById("tutorBarSyncBtn");
  if (syncBtn) {
    syncBtn.onclick = () => {
      resumePendingBackgroundJobs({ forcePollNow: true });
    };
  }

  const stopAllBtn = document.getElementById("tutorBarStopAllBtn");
  if (stopAllBtn) {
    stopAllBtn.onclick = () => {
      for (const th of threads) {
        if (!runningIds.has(th.id)) continue;
        const ctrl = tutorThreadAbortMap.get(th.id);
        if (ctrl) ctrl.abort();
        if (tutorBgPollMap.has(th.id) || isThreadBackgroundActive(th)) {
          cancelBackgroundJob(th.id);
        }
      }
      renderTutorAll();
    };
  }

  const clarifyBtn = document.getElementById("tutorBarClarifyBtn");
  if (clarifyBtn) {
    clarifyBtn.onclick = () => {
      const target = stats.workers.find(w => w.status === "waiting" && !runningIds.has(w.id))
        || threads.find(t => t.role !== "coordinator" && t.status === "waiting" && !runningIds.has(t.id));
      if (!target) return;
      target.unread = false;
      tutorSteerOpen = false;
      saveProjectThreads(threads, target.id);
      renderTutorAll();
      if (window.innerWidth <= 1080) setTutorMobilePane("chat");
      setTimeout(() => document.getElementById("tutorWaitInput")?.focus(), 40);
    };
  }

  const coordBtn = document.getElementById("tutorBarCoordBtn");
  if (coordBtn && coord) {
    coordBtn.onclick = () => {
      tutorSteerOpen = false;
      saveProjectThreads(threads, coord.id);
      renderTutorAll();
    };
  }

  const clearResolvedBtn = document.getElementById("tutorBarClearResolvedBtn");
  if (clearResolvedBtn) {
    clearResolvedBtn.onclick = () => {
      const resolvedIds = clearResolvedWorkers(threads, activeId).removedThreads.map(w => w.id);
      if (resolvedIds.length) {
        removeWorkerThreadsByIds(resolvedIds, {
          label: `Cleared ${resolvedIds.length} resolved worker${resolvedIds.length === 1 ? "" : "s"}`,
        });
      }
    };
  }

  const barReduceBtn = document.getElementById("tutorBarReduceBtn");
  if (barReduceBtn) {
    barReduceBtn.onclick = () => {
      const victim = pickWorkerToReduce(threads, activeId);
      if (victim) removeWorkerThreadsByIds([victim.id]);
    };
  }

  const barSynthBtn = document.getElementById("tutorBarSynthBtn");
  if (barSynthBtn) {
    barSynthBtn.onclick = () => {
      runCoordinatorSynthesis({
        batchId: targetBatchId,
        workerIds: targetBatchId ? stats.workers.map(w => w.id) : [],
      });
    };
  }
}

function mountMcpApprovalEditor(containerEl, pending, clar = {}, { onApprove, onDeny } = {}) {
  if (!containerEl || !pending) return;
  const schema = pending.inputSchema && typeof pending.inputSchema === "object"
    ? pending.inputSchema
    : { type: "object", properties: {} };
  const fields = buildEditableToolFields(schema, pending.args || {});
  const argsFormatted = JSON.stringify(pending.args || {}, null, 2);
  const runtimeLabel = pending.runtime === "worker" ? "Cloudflare Worker" : pending.runtime === "browser" ? "Browser Mode" : "Express Server";
  const isSandboxApproval = pending.category === "sandbox" || Boolean(pending.isClientSandbox) || clar.approvalCategory === "sandbox" || clar.kind === "client_tool_request";
  const badgeText = pending.category === "workspace"
    ? "GOOGLE WORKSPACE APPROVAL"
    : pending.category === "browser"
    ? "BROWSER ACTION APPROVAL"
    : isSandboxApproval
    ? "WASM SANDBOX EXECUTION"
    : "MCP WRITE APPROVAL";

  const safePreviewImg = pending.category === "browser" && isSafePreviewImageDataUrl(pending.previewImage || "")
    ? pending.previewImage
    : "";
  const showBrowserControls = pending.category === "browser";
  const hasPersistentBrowserSession = Boolean(pending.browserSessionId);
  const reextractLabel = hasPersistentBrowserSession ? "Hand Back & Continue" : "Re-extract Public URL";
  const reextractTitle = hasPersistentBrowserSession
    ? "Resume from your persistent cloud browser session"
    : "Re-fetch public URL in an isolated stateless browser (sign-in cookies are not persisted yet)";

  const initialRuleDraft = buildRuleDraftFromPendingAction(pending, { ttlMode: "permanent" });
  const isHardBlockedRule = Boolean(pending.hardBlocked || initialRuleDraft.hardBlocked);
  const hardBlockCategoryTitle = pending.hardBlockCategoryLabel || initialRuleDraft.categoryLabel || "Protected Category";
  const hardBlockText = pending.hardBlockReason || initialRuleDraft.reason || "This action belongs to a non-overridable locked category.";
  const hasTaintPause = Boolean(pending.taintSuspendedRule || pending.taintSuspendedReason);
  const canPromoteRule = Boolean(
    !pending.dlpWarning &&
    !isHardBlockedRule &&
    !hasTaintPause &&
    pending.promotionEligible !== false &&
    initialRuleDraft.eligible
  );
  const ttlSelectId = `promoteTtlSel_${String(pending.approvalId || "cur").replace(/[^a-zA-Z0-9_-]/g, "")}`;

  containerEl.innerHTML = `
    <div class="tutor-mcp-approval-box" data-testid="mcp-approval-banner">
      <div class="tutor-panel-head">
        <div class="tutor-side-head-left">
          <span class="meta-tag warn">${badgeText}</span>
          <span class="meta">${escapeHtml(pending.serverName || pending.serverId || "Connector")} · ${escapeHtml(runtimeLabel)}</span>
        </div>
        <button type="button" class="batch-btn" data-role="toggle-raw" aria-expanded="false" style="min-height:26px;padding:2px 8px;font-size:0.74rem;">${fields.length ? "Raw JSON" : "JSON"}</button>
      </div>
      <div class="tutor-wait-question">${escapeHtml(clar.question || `Approve tool "${pending.rawToolName || pending.toolName}"?`)}</div>
      <div class="tutor-mcp-approval-meta">
        <span>Tool: <code>${escapeHtml(pending.rawToolName || pending.toolName || "")}</code></span>
        ${pending.summary ? `<span>· ${escapeHtml(pending.summary)}</span>` : ""}
      </div>
      ${pending.dlpWarning ? `<div class="tutor-dlp-warning-box" role="alert"><span class="meta-tag warn">DLP REVIEW</span> <span>${escapeHtml(pending.dlpWarning)}</span></div>` : ""}
      ${isHardBlockedRule ? `<div class="standing-rule-hardblock-box" role="note"><strong>Locked Category (${escapeHtml(hardBlockCategoryTitle)})</strong> · ${escapeHtml(hardBlockText)}</div>` : ""}
      ${!isHardBlockedRule && hasTaintPause ? `<div class="standing-rule-taint-box" role="note"><strong>Standing Rule Paused (Tainted Turn)</strong> · ${escapeHtml(pending.taintSuspendedReason || "Untrusted external content ingested earlier in this turn requires manual approval.")}</div>` : ""}
      ${showBrowserControls ? `
        <div class="duet-browser-preview-wrap ${safePreviewImg ? "" : "hidden"}" data-role="browser-preview-wrap">
          ${safePreviewImg ? `<img class="duet-browser-preview-img" src="${safePreviewImg}" alt="Cloud Browser viewport preview" />` : `<img class="duet-browser-preview-img hidden" alt="Cloud Browser viewport preview" />`}
          <div class="duet-browser-preview-cap" data-role="browser-preview-cap">${safePreviewImg ? "Isolated Cloud Browser Viewport Snapshot" : ""}</div>
        </div>
      ` : ""}
      <div class="duet-hitl-fields ${fields.length ? "" : "hidden"}" data-role="form-fields"></div>
      <textarea class="tutor-mcp-approval-editor ${fields.length ? "hidden" : ""}" data-role="raw-json" rows="4" aria-label="Edit MCP tool JSON arguments"></textarea>
      <div class="meta err-txt hidden" data-role="error" role="status"></div>
      <div class="meta hidden" data-role="browser-preview-status" role="status"></div>
      <div class="tutor-mcp-approval-actions">
        <button type="button" class="good-btn" data-role="approve">Approve &amp; Run</button>
        ${canPromoteRule ? `<button type="button" class="batch-btn" data-role="promote-toggle" aria-expanded="false">Always Allow Matching...</button>` : ""}
        ${showBrowserControls ? `<button type="button" class="batch-btn" data-role="browser-preview">Preview Viewport</button><button type="button" class="batch-btn" data-role="browser-reextract" title="${escapeHtml(reextractTitle)}">${reextractLabel}</button>` : ""}
        <button type="button" class="rec-btn" data-role="deny">Deny</button>
      </div>
      ${canPromoteRule ? `
        <div class="standing-promote-drawer hidden" data-role="promote-panel">
          <div class="standing-promote-head">
            <strong>Promote to Scoped Standing Rule</strong>
            <span class="meta tabular" data-role="promote-scope-preview">${escapeHtml(initialRuleDraft.scopeSummary || "")}</span>
          </div>
          <div class="standing-promote-controls">
            <label class="meta" for="${ttlSelectId}">Lifetime</label>
            <select id="${ttlSelectId}" data-role="promote-ttl">
              ${STANDING_RULE_TTL_OPTIONS.map(opt => `<option value="${escapeHtml(opt.id)}"${opt.id === "permanent" ? " selected" : ""}>${escapeHtml(opt.label)}</option>`).join("")}
            </select>
            <button type="button" class="good-btn" data-role="promote-save-run">Save Rule &amp; Run</button>
          </div>
          <div class="meta err-txt hidden" data-role="promote-error" role="status"></div>
        </div>
      ` : ""}
    </div>`;

  const fieldsEl = containerEl.querySelector('[data-role="form-fields"]');
  const rawTa = containerEl.querySelector('[data-role="raw-json"]');
  const toggleBtn = containerEl.querySelector('[data-role="toggle-raw"]');
  const errEl = containerEl.querySelector('[data-role="error"]');
  const previewStatusEl = containerEl.querySelector('[data-role="browser-preview-status"]');
  const previewWrapEl = containerEl.querySelector('[data-role="browser-preview-wrap"]');
  const previewImgEl = previewWrapEl?.querySelector("img");
  const previewCapEl = containerEl.querySelector('[data-role="browser-preview-cap"]');
  const previewBtn = containerEl.querySelector('[data-role="browser-preview"]');
  const reextractBtn = containerEl.querySelector('[data-role="browser-reextract"]');
  const approveBtn = containerEl.querySelector('[data-role="approve"]');
  const denyBtn = containerEl.querySelector('[data-role="deny"]');
  const promoteToggleBtn = containerEl.querySelector('[data-role="promote-toggle"]');
  const promotePanelEl = containerEl.querySelector('[data-role="promote-panel"]');
  const promoteScopeEl = containerEl.querySelector('[data-role="promote-scope-preview"]');
  const promoteTtlSel = containerEl.querySelector('[data-role="promote-ttl"]');
  const promoteSaveRunBtn = containerEl.querySelector('[data-role="promote-save-run"]');
  const promoteErrEl = containerEl.querySelector('[data-role="promote-error"]');

  let rawMode = fields.length === 0;
  if (rawTa) rawTa.value = argsFormatted;

  const fieldInputs = new Map();
  if (fieldsEl && fields.length) {
    fields.forEach(f => {
      const wrap = document.createElement("div");
      wrap.className = "duet-hitl-field";
      const lbl = document.createElement("label");
      lbl.textContent = `${f.name}${f.required ? " *" : ""}`;
      if (f.description) lbl.title = f.description;
      wrap.appendChild(lbl);

      let ctrl;
      if (Array.isArray(f.enumValues) && f.enumValues.length) {
        ctrl = document.createElement("select");
        if (!f.required) {
          const emptyOpt = document.createElement("option");
          emptyOpt.value = "";
          emptyOpt.textContent = "— Optional —";
          ctrl.appendChild(emptyOpt);
        }
        f.enumValues.forEach(v => {
          const opt = document.createElement("option");
          opt.value = String(v);
          opt.textContent = String(v);
          ctrl.appendChild(opt);
        });
        ctrl.value = f.value !== undefined && f.value !== null ? String(f.value) : "";
      } else if (f.type === "boolean") {
        ctrl = document.createElement("select");
        ctrl.innerHTML = `<option value="true">true</option><option value="false">false</option>`;
        ctrl.value = f.value ? "true" : "false";
      } else {
        ctrl = document.createElement("input");
        ctrl.type = f.type === "number" || f.type === "integer" ? "number" : "text";
        if (f.type === "number") ctrl.step = "any";
        ctrl.placeholder = f.description || f.name;
        ctrl.value = typeof f.value === "object" && f.value !== null
          ? JSON.stringify(f.value)
          : String(f.value ?? "");
      }
      ctrl.dataset.fieldName = f.name;
      ctrl.dataset.fieldType = f.type;
      wrap.appendChild(ctrl);
      fieldsEl.appendChild(wrap);
      fieldInputs.set(f.name, { ctrl, field: f });
    });
  }

  const collectFormArgs = () => {
    const out = { ...(pending.args && typeof pending.args === "object" ? pending.args : {}) };
    for (const [name, { ctrl, field }] of fieldInputs.entries()) {
      const rawVal = ctrl.value;
      if (field.type === "json" || field.type === "object" || field.type === "array") {
        try {
          out[name] = rawVal.trim() ? JSON.parse(rawVal) : (field.type === "array" ? [] : {});
        } catch {
          return { ok: false, error: `Field "${name}" must be valid JSON.` };
        }
      } else if (rawVal === "" && !field.required) {
        delete out[name];
      } else {
        out[name] = rawVal;
      }
    }
    return validateEditedToolArgs(schema, out);
  };

  if (toggleBtn && fields.length && fieldsEl && rawTa) {
    toggleBtn.onclick = () => {
      if (!rawMode) {
        const res = collectFormArgs();
        rawTa.value = JSON.stringify(res.ok ? res.args : (pending.args || {}), null, 2);
      } else {
        const res = validateEditedToolArgs(schema, rawTa.value || "{}");
        if (res.ok) {
          for (const [name, { ctrl }] of fieldInputs.entries()) {
            const v = res.args[name];
            ctrl.value = typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "");
          }
        }
      }
      rawMode = !rawMode;
      fieldsEl.classList.toggle("hidden", rawMode);
      rawTa.classList.toggle("hidden", !rawMode);
      toggleBtn.textContent = rawMode ? "Form Mode" : "Raw JSON";
      toggleBtn.setAttribute("aria-expanded", rawMode ? "true" : "false");
      if (errEl) errEl.classList.add("hidden");
    };
  }

  const resolvePreviewUrlArg = () => {
    const cur = rawMode ? validateEditedToolArgs(schema, rawTa?.value || "{}") : collectFormArgs();
    return String((cur.ok && cur.args?.url) || pending.args?.url || "").trim();
  };

  const applyBrowserScreenshotData = (dataUrl, labelText) => {
    if (!previewWrapEl || !previewImgEl || !isSafePreviewImageDataUrl(dataUrl)) return false;
    pending.previewImage = dataUrl;
    previewImgEl.src = dataUrl;
    previewImgEl.classList.remove("hidden");
    previewWrapEl.classList.remove("hidden");
    if (previewCapEl) previewCapEl.textContent = labelText || "Isolated Cloud Browser Viewport Snapshot";
    return true;
  };

  if (previewBtn) {
    previewBtn.onclick = async () => {
      const targetUrl = resolvePreviewUrlArg();
      if (!targetUrl) {
        if (errEl) {
          errEl.textContent = "Enter a valid https:// URL before requesting viewport preview.";
          errEl.classList.remove("hidden");
        }
        return;
      }
      if (errEl) errEl.classList.add("hidden");
      previewBtn.disabled = true;
      if (previewStatusEl) {
        previewStatusEl.textContent = "Capturing cloud browser viewport...";
        previewStatusEl.classList.remove("hidden");
      }
      try {
        const resp = await edgeRelayAwareFetch(resolveWorkspaceApiUrl("web-preview"), {
          method: "POST",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ url: targetUrl }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || data?.error) throw new Error(data?.error || `Preview failed (${resp.status})`);
        const shown = applyBrowserScreenshotData(data.screenshotDataUrl, `${data.title || targetUrl} · ${data.runner || "viewport"}`);
        if (previewStatusEl) {
          previewStatusEl.textContent = shown
            ? `Viewport updated (${data.runner || "headless"}).`
            : `Fetched page text (${data.runner || "http-fallback"}) — graphical Chromium preview unavailable on host.`;
        }
      } catch (err) {
        if (previewStatusEl) previewStatusEl.classList.add("hidden");
        if (errEl) {
          errEl.textContent = err?.message || "Failed to capture browser preview.";
          errEl.classList.remove("hidden");
        }
      } finally {
        previewBtn.disabled = false;
      }
    };
  }

  if (reextractBtn) {
    reextractBtn.onclick = async () => {
      const targetUrl = resolvePreviewUrlArg();
      if (!targetUrl) {
        if (errEl) {
          errEl.textContent = "Enter a valid https:// URL before re-extracting.";
          errEl.classList.remove("hidden");
        }
        return;
      }
      if (errEl) errEl.classList.add("hidden");
      reextractBtn.disabled = true;
      if (previewStatusEl) {
        previewStatusEl.textContent = "Re-extracting page content in isolated cloud browser...";
        previewStatusEl.classList.remove("hidden");
      }
      try {
        const resp = await edgeRelayAwareFetch(resolveWorkspaceApiUrl("web-extract"), {
          method: "POST",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ url: targetUrl, maxChars: 12000 }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || data?.error || data?.ok === false) {
          throw new Error(data?.error || `Re-extraction failed (${resp.status})`);
        }
        applyBrowserScreenshotData(data.screenshotDataUrl, `${data.title || targetUrl} · Re-extracted`);
        const charCount = String(data.textMarkdown || data.markdown || "").length;
        if (previewStatusEl) {
          previewStatusEl.textContent = `Re-extracted ${charCount} chars from ${data.finalUrl || data.url || targetUrl} (${data.runner || "browser"}). Click Approve & Run or Deny.`;
        }
      } catch (err) {
        if (previewStatusEl) previewStatusEl.classList.add("hidden");
        if (errEl) {
          errEl.textContent = err?.message || "Failed to re-extract URL.";
          errEl.classList.remove("hidden");
        }
      } finally {
        reextractBtn.disabled = false;
      }
    };
  }

  if (approveBtn) {
    approveBtn.onclick = () => {
      const res = rawMode
        ? validateEditedToolArgs(schema, rawTa?.value || "{}")
        : collectFormArgs();
      if (!res.ok) {
        if (errEl) {
          errEl.textContent = res.error || "Invalid tool arguments.";
          errEl.classList.remove("hidden");
        }
        return;
      }
      if (errEl) errEl.classList.add("hidden");
      onApprove?.(res.args);
    };
  }

  if (promoteToggleBtn && promotePanelEl) {
    promoteToggleBtn.onclick = () => {
      const opening = promotePanelEl.classList.contains("hidden");
      promotePanelEl.classList.toggle("hidden", !opening);
      promoteToggleBtn.setAttribute("aria-expanded", opening ? "true" : "false");
      if (promoteErrEl) promoteErrEl.classList.add("hidden");
      if (opening && promoteScopeEl) {
        const cur = rawMode ? validateEditedToolArgs(schema, rawTa?.value || "{}") : collectFormArgs();
        const draftCheck = buildRuleDraftFromPendingAction(
          { ...pending, args: cur.ok ? cur.args : (pending.args || {}) },
          { ttlMode: promoteTtlSel?.value || "permanent" }
        );
        if (draftCheck.eligible && draftCheck.scopeSummary) {
          promoteScopeEl.textContent = draftCheck.scopeSummary;
        } else if (draftCheck.reason) {
          promoteScopeEl.textContent = draftCheck.reason;
        }
      }
    };
  }

  if (promoteSaveRunBtn) {
    promoteSaveRunBtn.onclick = async () => {
      const res = rawMode
        ? validateEditedToolArgs(schema, rawTa?.value || "{}")
        : collectFormArgs();
      if (!res.ok) {
        if (errEl) {
          errEl.textContent = res.error || "Invalid tool arguments.";
          errEl.classList.remove("hidden");
        }
        return;
      }
      if (errEl) errEl.classList.add("hidden");
      if (promoteErrEl) promoteErrEl.classList.add("hidden");

      const ttlMode = promoteTtlSel?.value || "permanent";
      const draftCheck = buildRuleDraftFromPendingAction({ ...pending, args: res.args }, { ttlMode });
      if (!draftCheck.eligible || !draftCheck.ruleDraft) {
        if (promoteErrEl) {
          promoteErrEl.textContent = draftCheck.reason || "Cannot promote this action to a Standing Rule.";
          promoteErrEl.classList.remove("hidden");
        }
        return;
      }

      promoteSaveRunBtn.disabled = true;
      try {
        const saved = await upsertClientStandingRule(draftCheck.ruleDraft, {
          description: pending.summary || "",
        });
        if (!saved?.ok) {
          if (promoteErrEl) {
            promoteErrEl.textContent = saved?.error || "Failed to save Standing Rule.";
            promoteErrEl.classList.remove("hidden");
          }
          promoteSaveRunBtn.disabled = false;
          return;
        }
        onApprove?.(res.args);
      } catch (err) {
        if (promoteErrEl) {
          promoteErrEl.textContent = err?.message || "Failed to save Standing Rule.";
          promoteErrEl.classList.remove("hidden");
        }
        promoteSaveRunBtn.disabled = false;
      }
    };
  }

  if (denyBtn) {
    denyBtn.onclick = () => onDeny?.();
  }
}

function renderTutorWaitSteerBanner(thread) {
  const banner = document.getElementById("tutorWaitSteerBanner");
  if (!banner) return;
  const isWorker = Boolean(thread && thread.role !== "coordinator");
  const isRunning = Boolean(thread && getRunningThreadIdSet().has(thread.id));
  const isWaiting = Boolean(thread && !isRunning && thread.status === "waiting");
  const showSteer = Boolean(isWorker && !isRunning && !isWaiting && tutorSteerOpen);

  if (!isWaiting && !showSteer) {
    banner.classList.add("hidden");
    banner.classList.remove("waiting");
    banner.innerHTML = "";
    return;
  }

  banner.classList.remove("hidden");
  banner.classList.toggle("waiting", isWaiting);

  if (isWaiting) {
    const clar = thread.clarification || {};
    if (clar.kind === "browser_takeover") {
      const sId = clar.sessionId || clar.pendingToolAction?.sessionId || "";
      const rId = clar.runId || clar.pendingToolAction?.runId || "";
      banner.innerHTML = `
        <div class="tutor-panel-head">
          <div class="tutor-side-head-left">
            <span class="meta-tag warn">BROWSER TAKE CONTROL REQUIRED</span>
            <span class="meta">Privacy Mode · keystrokes never logged</span>
          </div>
        </div>
        <div class="tutor-wait-question">${escapeHtml(clar.question || "Paused at login/2FA wall. Take Control in Privacy Mode to continue.")}</div>
        <div class="btns" style="margin-top:8px;">
          <button type="button" class="good-btn" id="tutorTakeoverOpenBtn">Take Control</button>
        </div>`;
      const btn = banner.querySelector("#tutorTakeoverOpenBtn");
      if (btn) btn.onclick = () => void openBrowserTakeoverModal(sId, rId);
      return;
    }
    if (clar.kind === "paused_resumable") {
      const rJobId = clar.jobId || thread.bgJobId || "";
      banner.innerHTML = `
        <div class="tutor-panel-head">
          <div class="tutor-side-head-left">
            <span class="meta-tag warn">PAUSED AT CHECKPOINT</span>
            <span class="meta">Interrupted job can resume from last tool round</span>
          </div>
        </div>
        <div class="tutor-wait-question">${escapeHtml(clar.question || "Background run paused cleanly at a checkpoint.")}</div>
        <div class="btns" style="margin-top:8px;">
          <button type="button" class="good-btn" id="tutorResumeJobBtn">Resume Run</button>
        </div>`;
      const btn = banner.querySelector("#tutorResumeJobBtn");
      if (btn) btn.onclick = () => void resumeBackgroundJobById(rJobId, thread.id);
      return;
    }
    if ((clar.kind === "mcp_write_approval" || clar.kind === "client_tool_request") && clar.pendingToolAction) {
      const pending = clar.pendingToolAction;
      mountMcpApprovalEditor(banner, pending, clar, {
        onApprove: args => void resolveMcpToolApproval(thread.id, { approved: true, args }),
        onDeny: () => void resolveMcpToolApproval(thread.id, { approved: false }),
      });
      return;
    }

    const question = clar.question || "This worker paused for clarification or error recovery — guide its next step below.";
    const detail = clar.detail || "";
    const options = Array.isArray(clar.options) ? clar.options : [];
    banner.innerHTML = `
      <div class="tutor-panel-head">
        <div class="tutor-side-head-left">
          <span class="meta-tag warn">WAITING ON YOU</span>
          ${detail ? `<span class="meta">${escapeHtml(detail)}</span>` : '<span class="meta">Answer to resume this worker</span>'}
        </div>
      </div>
      <div class="tutor-wait-question">${escapeHtml(question)}</div>
      ${options.length ? '<div class="tutor-wait-options" id="tutorWaitOptions"></div>' : ""}
      <div class="tutor-wait-input-row">
        <input type="text" id="tutorWaitInput" placeholder="Type your clarification or steering instruction..." aria-label="Clarification answer for worker" />
        <button type="button" class="good-btn" id="tutorWaitSendBtn">Send &amp; Resume</button>
      </div>`;

    const optsRoot = banner.querySelector("#tutorWaitOptions");
    if (optsRoot) {
      options.forEach(optText => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "batch-btn tutor-wait-opt-btn";
        btn.textContent = optText;
        btn.onclick = () => submitWorkerSteerOrClarification(thread.id, optText, { focusWorker: true });
        optsRoot.appendChild(btn);
      });
    }

    const inp = banner.querySelector("#tutorWaitInput");
    const sendBtn = banner.querySelector("#tutorWaitSendBtn");
    const submitCustom = () => {
      const val = inp?.value.trim();
      if (!val) return;
      submitWorkerSteerOrClarification(thread.id, val, { focusWorker: true });
    };
    if (sendBtn) sendBtn.onclick = submitCustom;
    if (inp) {
      inp.addEventListener("keydown", ev => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          submitCustom();
        }
      });
    }
    return;
  }

  // Steer settled worker mode
  const activePack = getActiveDomainPack();
  const domainTag = activePack.shortLabel || activePack.name || "Domain";
  const steerPresets = activePack.id === DEFAULT_DOMAIN_PACK_ID
    ? [
        "Focus strictly on SBI PO Mains depth & exam traps",
        "Condense into Prelims 30-second speed shortcuts",
        "Add 3 exam-grade practice questions without answers",
      ]
    : [
        `Focus deeply on ${domainTag} edge cases & concrete evidence`,
        "Condense into a crisp action checklist with verification steps",
        "Add a structured 3-column comparison table and cite [S1]",
      ];
  banner.innerHTML = `
    <div class="tutor-panel-head">
      <div class="tutor-side-head-left">
        <span class="meta-tag accent">STEER WORKER</span>
        <span class="meta">Redirect depth, focus, or deliverable format</span>
      </div>
      <button type="button" class="batch-btn" id="tutorCloseSteerBtn" style="min-height:28px;padding:3px 8px;">Close</button>
    </div>
    <div class="tutor-wait-options" id="tutorSteerPresets"></div>
    <div class="tutor-wait-input-row">
      <input type="text" id="tutorSteerInput" placeholder="e.g., Add a 3-column comparison table and cite [S1] traps..." aria-label="Steering directive for worker" />
      <button type="button" class="primary-btn" id="tutorSteerSendBtn">Steer &amp; Update</button>
    </div>`;

  const presetsRoot = banner.querySelector("#tutorSteerPresets");
  if (presetsRoot) {
    steerPresets.forEach(preset => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "batch-btn tutor-wait-opt-btn";
      btn.textContent = preset;
      btn.onclick = () => submitWorkerSteerOrClarification(thread.id, preset, { focusWorker: true });
      presetsRoot.appendChild(btn);
    });
  }

  const closeBtn = banner.querySelector("#tutorCloseSteerBtn");
  if (closeBtn) {
    closeBtn.onclick = () => {
      tutorSteerOpen = false;
      renderTutorConversation();
    };
  }
  const sInp = banner.querySelector("#tutorSteerInput");
  const sBtn = banner.querySelector("#tutorSteerSendBtn");
  const submitSteer = () => {
    const val = sInp?.value.trim();
    if (!val) return;
    submitWorkerSteerOrClarification(thread.id, val, { focusWorker: true });
  };
  if (sBtn) sBtn.onclick = submitSteer;
  if (sInp) {
    sInp.addEventListener("keydown", ev => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        submitSteer();
      }
    });
  }
}

function renderTutorSideDrawer(thread) {
  const drawer = document.getElementById("tutorSideDrawer");
  const toggleBtn = document.getElementById("tutorToggleSideBtn");
  if (!drawer) return;
  drawer.classList.toggle("hidden", !tutorSideOpen);
  if (toggleBtn) toggleBtn.setAttribute("aria-expanded", tutorSideOpen ? "true" : "false");

  document.querySelectorAll("#tutorBtwModeToggle .seg-btn").forEach(btn => {
    const isEphemBtn = btn.dataset.btwMode === "ephemeral";
    const active = isEphemBtn === tutorBtwEphemeral;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  const hintEl = document.getElementById("tutorBtwModeHint");
  if (hintEl) {
    hintEl.textContent = tutorBtwEphemeral
      ? "Ephemeral — clears on Close / reload"
      : "Saved on this thread";
  }

  if (!tutorSideOpen || !thread) return;

  const listEl = document.getElementById("tutorSideMessages");
  if (!listEl) return;
  const msgs = tutorBtwEphemeral ? ephemeralSideMessages : (thread.sideMessages || []);
  if (!msgs.length) {
    listEl.innerHTML = tutorBtwEphemeral
      ? `<div class="meta"><strong>Ephemeral /btw mode:</strong> Ask a quick side check without saving to this thread&apos;s <code class="inline-code">localStorage</code> history. Clears when you close or switch threads.</div>`
      : `<div class="meta">Ask a quick side question (or type <code class="inline-code">/btw ...</code> in the main box). Saved on this thread separately from the main conversation.</div>`;
    return;
  }

  listEl.innerHTML = "";
  msgs.forEach(sm => {
    const item = document.createElement("div");
    item.className = "tutor-side-item";
    const head = document.createElement("div");
    head.className = "tutor-panel-head";
    const msgSources = sm.role === "model" ? resolveSideMessageSources(sm, tutorActiveSources) : [];
    const srcMeta = sm.role === "model" && !sm.isError && msgSources.length
      ? `${msgSources.length} src`
      : "";
    const sideMetaText = [
      sm.modelUsed || "",
      sm.effectiveThinkingLevel || "",
      srcMeta,
    ].filter(Boolean).join(" · ");
    const sideMetaHtml = sideMetaText ? `<span class="meta">${escapeHtml(sideMetaText)}</span>` : "";
    head.innerHTML = `<span class="meta-tag ${sm.role === "user" ? "accent" : sm.isError ? "err" : "hit"}">${sm.role === "user" ? "SIDE Q" : "/BTW REPLY"}</span>${sideMetaHtml}`;
    item.appendChild(head);

    const body = document.createElement("div");
    body.className = "tutor-msg-body";
    body.style.marginTop = "4px";
    body.innerHTML = sm.role === "user"
      ? formatStudyRichText(sm.text).replace(/\n/g, "<br>")
      : renderMarkdownSafe(sm.text, msgSources, getAllWorkspaceArtifacts());
    if (sm.role === "model") {
      body.querySelectorAll(".cite-chip").forEach(btn => {
        btn.onclick = () => showCitationPreview(btn.dataset.cite, msgSources);
      });
      body.querySelectorAll(".artifact-inline-card").forEach(btn => {
        btn.onclick = () => {
          renderArtifactWorkspace(btn.dataset.artifactId);
          if (window.innerWidth <= 1080) setTutorMobilePane("artifacts");
        };
      });
    }
    item.appendChild(body);

    if (sm.role === "model" && !sm.isStreaming && !sm.isError) {
      const acts = document.createElement("div");
      acts.className = "btns";
      acts.style.marginTop = "6px";

      const saveMemBtn = document.createElement("button");
      saveMemBtn.type = "button";
      saveMemBtn.className = "batch-btn";
      saveMemBtn.textContent = "+ Save to Memory";
      saveMemBtn.onclick = () => {
        const firstLine = sm.text.split("\n").find(l => l.trim()) || sm.text.slice(0, 140);
        saveProjectMemory(mergeProjectMemory(loadProjectMemory(), [firstLine.slice(0, 160)]));
        flashBtn(saveMemBtn, "Saved ✓");
        renderTutorSidebar();
      };
      acts.appendChild(saveMemBtn);

      const promoteBtn = document.createElement("button");
      promoteBtn.type = "button";
      promoteBtn.className = "batch-btn";
      promoteBtn.textContent = "Promote to Worker";
      promoteBtn.onclick = () => {
        const idx = msgs.indexOf(sm);
        const prevUser = idx > 0 ? msgs[idx - 1] : null;
        const worker = ensureThreadSchema({
          id: makeThreadUid("w"),
          title: (prevUser?.text || "Side Exploration").slice(0, 44),
          role: "worker",
          status: "ready_review",
          parentId: thread.id,
          topicScope: thread.topicScope || "",
          updatedAt: todayIso(),
          messages: [
            ...(prevUser ? [{ id: makeThreadUid("u"), role: "user", text: prevUser.text }] : []),
            {
              id: makeThreadUid("m"),
              role: "model",
              text: sm.text,
              modelUsed: sm.modelUsed,
              effectiveThinkingLevel: sm.effectiveThinkingLevel,
              sources: Array.isArray(sm.sources) && sm.sources.length ? sm.sources : undefined,
            },
          ],
        });
        const threads = loadProjectThreads();
        threads.splice(1, 0, worker);
        saveProjectThreads(threads, worker.id);
        tutorSideOpen = false;
        if (tutorBtwEphemeral) ephemeralSideMessages = [];
        renderTutorAll();
      };
      acts.appendChild(promoteBtn);
      item.appendChild(acts);
    }

    listEl.appendChild(item);
  });
  listEl.scrollTop = listEl.scrollHeight;
}

function renderTutorConversation() {
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find(t => t.id === activeId) || threads[0];
  const titleEl = document.getElementById("tutorActiveThreadTitle");
  const roleEl = document.getElementById("tutorThreadRoleStatus");

  if (thread) {
    if (titleEl) titleEl.textContent = thread.title;
    const isBgJob = isThreadBackgroundActive(thread) || tutorBgPollMap.has(thread.id);
    const isRunning = getRunningThreadIdSet().has(thread.id);
    const effStatus = isRunning ? "running" : thread.status;
    const stMeta = THREAD_STATUS_META[effStatus] || THREAD_STATUS_META.idle;
    if (roleEl) {
      const parentThread = thread.parentId ? threads.find(t => t.id === thread.parentId) : null;
      const rolePrefix = thread.role === "coordinator" ? "Coordinator" : "Worker";
      const statusLbl = isBgJob ? "Background Job Active" : stMeta.label;
      roleEl.textContent = `${rolePrefix} · ${statusLbl}${parentThread ? ` · From ${parentThread.title.slice(0, 22)}` : ""}`;
      roleEl.className = "meta-tag " + (stMeta.tagClass || "accent");
    }
    if (thread.unread) {
      thread.unread = false;
      replaceThreadInCache(thread);
    }
  }

  syncTutorComposerControls(thread);
  renderTutorBatchProgressBar();
  renderTutorWaitSteerBanner(thread);
  renderTutorSideDrawer(thread);
  renderTutorSplitPane();
  renderTutorAlertsUi();

  const batchPanel = document.getElementById("tutorBatchPanel");
  const openBatchBtn = document.getElementById("tutorOpenBatchBtn");
  if (batchPanel) batchPanel.classList.toggle("hidden", !tutorBatchOpen);
  if (openBatchBtn) openBatchBtn.setAttribute("aria-expanded", tutorBatchOpen ? "true" : "false");

  const box = document.getElementById("tutorMessages");
  if (!box) return;

  const activeNodes = thread ? getActiveThreadNodes(thread) : [];
  if (!thread || !activeNodes.length) {
    const isCoord = !thread || thread.role === "coordinator";
    const pack = getActiveDomainPack();
    const roleHeading = pack.persona?.coordinatorRoleLabel || "Project Coordinator · Parallel Command";
    const starters = Array.isArray(pack.persona?.starterPrompts) && pack.persona.starterPrompts.length
      ? pack.persona.starterPrompts
      : [
          {
            label: `Explore ${pack.name} with parallel research threads`,
            kind: "batch",
            value: `${pack.shortLabel}: Key findings & mental models || ${pack.shortLabel}: Concrete action plan & edge cases`,
          },
        ];
    const starterButtonsHtml = starters
      .map(sp => {
        if (sp.kind === "batch") {
          return `<button type="button" class="tutor-starter-btn" data-batch="${escapeHtml(sp.value)}">${escapeHtml(sp.label)}</button>`;
        }
        return `<button type="button" class="tutor-starter-btn" data-prompt="${escapeHtml(sp.value)}">${escapeHtml(sp.label)}</button>`;
      })
      .join("");
    box.innerHTML = `
      <div class="tutor-empty">
        <div class="title">${isCoord ? escapeHtml(roleHeading) : "Worker Thread Ready"}</div>
        <div class="meta">
          ${isCoord
            ? `Give the ${escapeHtml(pack.shortLabel || pack.name)} Coordinator a multi-faceted goal to split into concurrent worker threads sharing Project Instructions, KB sources, and Shared Project Memory — or click a quick starter below.`
            : "This isolated worker thread inherits your Project Instructions, Shared Project Memory, and Knowledge Sources."}
        </div>
        <div class="tutor-starter-grid">${starterButtonsHtml}</div>
      </div>`;
    box.querySelectorAll(".tutor-starter-btn").forEach(btn => {
      btn.onclick = () => {
        if (btn.dataset.batch) {
          document.getElementById("tutorBatchInput").value = btn.dataset.batch.replace(/\s*\|\|\s*/g, "\n");
          runManualParallelBatch(btn.dataset.batch);
        } else if (btn.dataset.prompt) {
          document.getElementById("tutorInputBox").value = btn.dataset.prompt;
          sendTutorMessage();
        }
      };
    });
    return;
  }

  const allArtifacts = getAllWorkspaceArtifacts();
  box.innerHTML = "";

  activeNodes.forEach(msg => {
    const card = document.createElement("div");
    card.className = `tutor-msg ${msg.role}${msg.isError ? " error" : ""}${msg.isSynthesis ? " synthesis" : ""}`;

    const roleLabel = msg.role === "user"
      ? "YOU"
      : (msg.isError ? "TUTOR NOTICE" : (msg.isSynthesis ? "COORDINATOR SYNTHESIS" : (thread.role === "coordinator" ? "COORDINATOR" : "WORKER TUTOR")));
    const msgSources = msg.sources || tutorActiveSources;
    let bodyHtml = "";
    let trackTags = [];

    let toolTraceHtml = "";
    if (msg.role !== "user") {
      const traceEntries = Array.isArray(msg.traceSteps) && msg.traceSteps.length > 0
        ? msg.traceSteps
        : (Array.isArray(msg.toolCalls) ? msg.toolCalls.map(tc => ({
            id: tc.id || tc.name,
            kind: classifyToolTraceKind(tc.name),
            name: tc.name,
            detail: tc.summary || formatToolArgsPreview(tc.args) || tc.layerLabel || "",
            slotOrHost: tc.layerLabel || "",
            status: tc.status || "done",
            durationMs: Number(tc.durationMs || 0),
            citeKeys: Array.isArray(tc.addedCiteKeys) ? tc.addedCiteKeys : [],
          })) : []);

      if (traceEntries.length > 0) {
        const runningCount = traceEntries.filter(t => t.status === "running" || t.status === "waiting_approval").length;
        const kindsPresent = [...new Set(traceEntries.map(t => t.kind || "kb"))].join(" · ");
        const rowsHtml = traceEntries.map(tr => {
          const kindCls = ["kb", "workspace", "browser", "mcp", "sandbox"].includes(tr.kind) ? tr.kind : "kb";
          const stCls = tr.status === "error" || tr.status === "denied" ? "err" : (tr.status === "running" || tr.status === "waiting_approval" ? "warn" : "hit");
          const stLabel = tr.status === "waiting_approval"
            ? "Approval"
            : tr.status === "running"
            ? "Running"
            : tr.status === "denied"
            ? "Denied"
            : tr.status === "error"
            ? "Error"
            : `${tr.durationMs ? `${tr.durationMs}ms` : "Done"}`;
          const stepTitle = tr.toolName || tr.name || "step";
          const slotLabel = tr.slot || tr.slotOrHost || "";
          const stepDetail = tr.summary || tr.detail || "";
          const cites = (tr.citeKeys || []).map(k => `[${escapeHtml(k)}]`).join(" ");
          const openRunnerBtn = kindCls === "sandbox" || isSandboxTool(stepTitle)
            ? `<button type="button" class="tutor-trace-open-btn" data-open-runner-call="${escapeHtml(tr.id)}">Open in Runner</button>`
            : "";
          return `
            <div class="tutor-trace-row">
              <div class="tutor-trace-left">
                <span class="trace-kind ${kindCls}">${escapeHtml(kindCls)}</span>
                <code>${escapeHtml(stepTitle)}</code>
                ${slotLabel ? `<span class="meta">${escapeHtml(slotLabel)}</span>` : ""}
                ${stepDetail ? `<span class="meta">${escapeHtml(stepDetail)}</span>` : ""}
                ${cites ? `<span class="meta tabular">${cites}</span>` : ""}
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                ${openRunnerBtn}
                <span class="meta-tag ${stCls} tabular">${escapeHtml(stLabel)}</span>
              </div>
            </div>`;
        }).join("");

        toolTraceHtml = `
          <details class="tutor-trace-drawer"${runningCount > 0 ? " open" : ""}>
            <summary class="tutor-trace-summary">
              <span>Execution Trace · ${escapeHtml(kindsPresent)}</span>
              <span class="tabular">${runningCount > 0 ? "Active" : `${traceEntries.length} step${traceEntries.length === 1 ? "" : "s"}`}</span>
            </summary>
            <div class="tutor-trace-list">${rowsHtml}</div>
          </details>`;
      }
    }

    if (msg.role === "user") {
      bodyHtml = `<div class="tutor-msg-body">${formatStudyRichText(msg.text).replace(/\n/g, "<br>")}</div>`;
    } else if (msg.isError) {
      bodyHtml = `${toolTraceHtml}<div class="tutor-msg-body">${escapeHtml(msg.text)}</div>`;
    } else {
      const memStripped = parseMemoryNotesFromResponse(msg.text);
      const waitParsed = parseWaitRequestFromResponse(memStripped.cleanText);
      const parsed = parseArtifactsFromResponse(waitParsed.cleanText, `art-${msg.id}`);
      trackTags = extractTrackTags(waitParsed.cleanText);
      const waitHtml = waitParsed.waitRequest
        ? `<div class="tutor-msg-wait-note"><span class="meta-tag warn">Clarification Requested</span> <span>${escapeHtml(waitParsed.waitRequest.question)}</span></div>`
        : (waitParsed.pendingWait ? `<div class="meta" style="margin-top:8px;">Preparing clarification request...</div>` : "");

      bodyHtml = `${toolTraceHtml}<div class="tutor-msg-body">${renderMarkdownSafe(parsed.cleanText, msgSources, allArtifacts)}${parsed.pendingArtifact ? `<div class="meta" style="margin-top:8px;">Building artifact: <strong>${escapeHtml(parsed.pendingArtifact.title)}</strong>...</div>` : ""}${waitHtml}</div>`;
    }

    const branchNavHtml = msg.branchCount > 1
      ? `<span class="branch-nav tabular">
           <button type="button" class="branch-nav-btn" data-branch-node="${escapeHtml(msg.id)}" data-branch-dir="-1" ${msg.branchIndex === 0 ? "disabled" : ""} aria-label="Previous branch">&lt;</button>
           <span>${msg.branchIndex + 1} / ${msg.branchCount}</span>
           <button type="button" class="branch-nav-btn" data-branch-node="${escapeHtml(msg.id)}" data-branch-dir="1" ${msg.branchIndex >= msg.branchCount - 1 ? "disabled" : ""} aria-label="Next branch">&gt;</button>
         </span>`
      : "";

    card.innerHTML = `
      <div class="tutor-msg-head">
        <span class="meta-tag ${msg.role === "user" ? "accent" : msg.isError ? "err" : "hit"}">${roleLabel}</span>
        <div class="tutor-msg-head-right">
          ${branchNavHtml}
          ${msg.modelUsed ? `<span class="meta">${escapeHtml(msg.modelUsed)}${msg.effectiveThinkingLevel ? ` · ${escapeHtml(msg.effectiveThinkingLevel)}` : ""}</span>` : (msg.effectiveThinkingLevel ? `<span class="meta">${escapeHtml(msg.effectiveThinkingLevel)}</span>` : "")}
          ${msg.sources?.length ? `<span class="meta tabular">${msg.sources.length} cited sources</span>` : ""}
        </div>
      </div>
      ${bodyHtml}`;

    // Wire branch switcher arrows
    card.querySelectorAll(".branch-nav-btn").forEach(b => {
      b.onclick = () => {
        const updated = switchNodeBranch(thread, b.dataset.branchNode, Number(b.dataset.branchDir));
        replaceThreadInCache(updated);
        renderTutorSidebar();
        renderTutorConversation();
      };
    });

    // Wire citation chips and inline artifact cards inside this message
    card.querySelectorAll(".cite-chip").forEach(btn => {
      btn.onclick = () => showCitationPreview(btn.dataset.cite, msgSources);
    });
    card.querySelectorAll(".artifact-inline-card").forEach(btn => {
      btn.onclick = () => {
        renderArtifactWorkspace(btn.dataset.artifactId);
        if (window.innerWidth <= 1080) setTutorMobilePane("artifacts");
      };
    });
    card.querySelectorAll("[data-open-runner-call]").forEach(btn => {
      btn.onclick = () => openTraceCallInRunner(btn.dataset.openRunnerCall, msg);
    });

    // Inline Edit & Branch UI for user node
    if (msg.role === "user" && tutorEditingNodeId === msg.id) {
      const editWrap = document.createElement("div");
      editWrap.className = "tutor-inline-edit";
      editWrap.innerHTML = `
        <textarea rows="2" class="tutor-edit-ta" aria-label="Edit prompt to create branch"></textarea>
        <div class="btns">
          <button type="button" class="primary-btn tutor-edit-submit">Save &amp; Branch</button>
          <button type="button" class="batch-btn tutor-edit-cancel">Cancel</button>
        </div>`;
      const ta = editWrap.querySelector(".tutor-edit-ta");
      ta.value = msg.text;
      editWrap.querySelector(".tutor-edit-cancel").onclick = () => {
        tutorEditingNodeId = "";
        renderTutorConversation();
      };
      editWrap.querySelector(".tutor-edit-submit").onclick = () => {
        const nextText = ta.value.trim();
        if (!nextText) return;
        tutorEditingNodeId = "";
        executeThreadTurn(thread.id, { userText: nextText, mode: "edit", targetNodeId: msg.id });
      };
      card.appendChild(editWrap);
    }

    // Inline Paste External Reply UI (for static / no-key workflows)
    if (msg.role === "model" && tutorPastingNodeId === msg.id) {
      const pasteWrap = document.createElement("div");
      pasteWrap.className = "tutor-inline-edit";
      pasteWrap.innerHTML = `
        <textarea rows="4" class="tutor-paste-ta" placeholder="Paste the model reply here (supports [S1], <kb-artifact>, and [TRACK] tags)..." aria-label="Paste external model reply"></textarea>
        <div class="btns">
          <button type="button" class="good-btn tutor-paste-apply">Apply Reply</button>
          <button type="button" class="batch-btn tutor-paste-cancel">Cancel</button>
        </div>`;
      pasteWrap.querySelector(".tutor-paste-cancel").onclick = () => {
        tutorPastingNodeId = "";
        renderTutorConversation();
      };
      pasteWrap.querySelector(".tutor-paste-apply").onclick = () => {
        const pasted = pasteWrap.querySelector(".tutor-paste-ta").value.trim();
        if (!pasted) return;
        tutorPastingNodeId = "";
        const targetNode = thread.nodes.find(n => n.id === msg.id);
        if (targetNode) {
          targetNode.text = pasted;
          targetNode.isError = false;
          targetNode.isStreaming = false;
          ingestModelOutputs(thread, targetNode, { finalizeStatus: true });
          replaceThreadInCache(thread);
          renderTutorSidebar();
          renderTutorConversation();
          maybeTriggerDeferredBatchSynthesis(thread);
        }
      };
      card.appendChild(pasteWrap);
    }

    // Turn actions
    if (!msg.isStreaming && !getRunningThreadIdSet().has(thread.id)) {
      const actRow = document.createElement("div");
      actRow.className = "tutor-msg-actions";

      if (msg.role === "user") {
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "batch-btn";
        editBtn.textContent = "Edit & Branch";
        editBtn.onclick = () => {
          tutorEditingNodeId = msg.id;
          renderTutorConversation();
        };
        actRow.appendChild(editBtn);

        const forkBtn = document.createElement("button");
        forkBtn.type = "button";
        forkBtn.className = "batch-btn";
        forkBtn.textContent = "Fork from Here";
        forkBtn.onclick = () => handleForkThread(thread.id, msg.id);
        actRow.appendChild(forkBtn);
      } else {
        const copyReplyBtn = document.createElement("button");
        copyReplyBtn.type = "button";
        copyReplyBtn.className = "batch-btn";
        copyReplyBtn.textContent = msg.isError ? "Copy Grounded Prompt" : "Copy Reply";
        copyReplyBtn.onclick = () => {
          if (msg.isError && msg.fallbackPrompt) copyText(msg.fallbackPrompt, copyReplyBtn);
          else copyText(msg.text, copyReplyBtn);
        };
        actRow.appendChild(copyReplyBtn);

        if (msg.isError) {
          const pasteBtn = document.createElement("button");
          pasteBtn.type = "button";
          pasteBtn.className = "good-btn";
          pasteBtn.style.minHeight = "34px";
          pasteBtn.style.padding = "5px 10px";
          pasteBtn.style.fontSize = "0.75rem";
          pasteBtn.textContent = "Paste External Reply";
          pasteBtn.onclick = () => {
            tutorPastingNodeId = msg.id;
            renderTutorConversation();
          };
          actRow.appendChild(pasteBtn);
        }

        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "batch-btn";
        retryBtn.textContent = "Retry Branch";
        retryBtn.onclick = () => {
          const parentUser = thread.nodes.find(n => n.id === msg.parentId);
          if (parentUser) {
            executeThreadTurn(thread.id, { userText: parentUser.text, mode: "retry", targetNodeId: msg.id });
          }
        };
        actRow.appendChild(retryBtn);

        const forkBtn = document.createElement("button");
        forkBtn.type = "button";
        forkBtn.className = "batch-btn";
        forkBtn.textContent = "Fork";
        forkBtn.onclick = () => handleForkThread(thread.id, msg.id);
        actRow.appendChild(forkBtn);

        if (!msg.isError) {
          if (msg.isSynthesis) {
            const saveSynthMemBtn = document.createElement("button");
            saveSynthMemBtn.type = "button";
            saveSynthMemBtn.className = "batch-btn";
            saveSynthMemBtn.textContent = "Save Synthesis to Memory";
            saveSynthMemBtn.onclick = () => {
              const memParsed = parseMemoryNotesFromResponse(msg.text);
              const linesToAdd = memParsed.notes.length
                ? memParsed.notes
                : [
                    memParsed.cleanText
                      .split("\n")
                      .map(l => l.replace(/^[#>*\-\s]+/, "").trim())
                      .find(l => l.length > 14) || memParsed.cleanText.slice(0, 180),
                  ];
              saveProjectMemory(mergeProjectMemory(loadProjectMemory(), linesToAdd.filter(Boolean).map(l => l.slice(0, 180))));
              flashBtn(saveSynthMemBtn, "Saved ✓");
              renderTutorSidebar();
            };
            actRow.appendChild(saveSynthMemBtn);

            const resolveBatchBtn = document.createElement("button");
            resolveBatchBtn.type = "button";
            resolveBatchBtn.className = "batch-btn";
            resolveBatchBtn.textContent = "Mark Batch Resolved";
            resolveBatchBtn.onclick = () => {
              const allThreads = loadProjectThreads();
              const targetIds = new Set(Array.isArray(msg.synthWorkerIds) ? msg.synthWorkerIds : []);
              let changed = 0;
              allThreads.forEach(t => {
                if (t.role === "coordinator") return;
                const matchById = targetIds.size && targetIds.has(t.id);
                const matchByBatch = !targetIds.size && msg.synthBatchId && t.batchId === msg.synthBatchId;
                const matchFallback = !targetIds.size && !msg.synthBatchId && t.status !== "resolved";
                if ((matchById || matchByBatch || matchFallback) && t.status !== "resolved") {
                  t.status = "resolved";
                  t.updatedAt = todayIso();
                  changed += 1;
                }
              });
              if (changed > 0) {
                saveProjectThreads(allThreads);
                renderTutorSidebar();
                renderTutorBatchProgressBar();
              }
              flashBtn(resolveBatchBtn, changed > 0 ? `Resolved ${changed} ✓` : "All Resolved ✓");
            };
            actRow.appendChild(resolveBatchBtn);

            const copyTrackBtn = document.createElement("button");
            copyTrackBtn.type = "button";
            copyTrackBtn.className = "batch-btn";
            copyTrackBtn.textContent = "Copy [TRACK] Summary";
            copyTrackBtn.onclick = () => {
              const combined = Array.from(new Set([...(trackTags || []), ...(msg.synthTrackTags || [])]));
              const fallbackLine = `[TRACK | General | Coordinator Synthesis | Web | ${(msg.synthGoal || "Parallel Study Brief").slice(0, 60)} | Review 1-2-3 Next Drill Plan]`;
              copyText(combined.length ? combined.join("\n") : fallbackLine, copyTrackBtn);
            };
            actRow.appendChild(copyTrackBtn);

            const reSynthBtn = document.createElement("button");
            reSynthBtn.type = "button";
            reSynthBtn.className = "batch-btn";
            reSynthBtn.textContent = "Re-Synthesize";
            reSynthBtn.onclick = () => {
              runCoordinatorSynthesis({
                batchId: msg.synthBatchId || "",
                goal: msg.synthGoal || "",
                workerIds: Array.isArray(msg.synthWorkerIds) ? msg.synthWorkerIds : [],
                targetModelNodeId: msg.id,
              });
            };
            actRow.appendChild(reSynthBtn);
          } else {
            const memBtn = document.createElement("button");
            memBtn.type = "button";
            memBtn.className = "batch-btn";
            memBtn.textContent = "+ Memory";
            memBtn.onclick = () => {
              const cleaned = parseWaitRequestFromResponse(parseMemoryNotesFromResponse(msg.text).cleanText).cleanText;
              const snippet = cleaned.split("\n").map(l => l.replace(/^[#>*\-\s]+/, "").trim()).find(l => l.length > 10) || cleaned.slice(0, 140);
              if (snippet) {
                saveProjectMemory(mergeProjectMemory(loadProjectMemory(), [snippet.slice(0, 180)]));
                flashBtn(memBtn, "Saved ✓");
                renderTutorSidebar();
              }
            };
            actRow.appendChild(memBtn);

            if (thread.role !== "coordinator") {
              const steerActionBtn = document.createElement("button");
              steerActionBtn.type = "button";
              steerActionBtn.className = "batch-btn";
              steerActionBtn.textContent = thread.status === "waiting" ? "Clarify & Resume" : "Steer Worker";
              steerActionBtn.onclick = () => {
                if (thread.status === "waiting") {
                  document.getElementById("tutorWaitInput")?.focus();
                } else {
                  tutorSteerOpen = true;
                  renderTutorWaitSteerBanner(thread);
                  document.getElementById("tutorSteerInput")?.focus();
                }
              };
              actRow.appendChild(steerActionBtn);
            }
          }
        }

        trackTags.forEach(tag => {
          const saveTrackBtn = document.createElement("button");
          saveTrackBtn.type = "button";
          saveTrackBtn.className = "good-btn";
          saveTrackBtn.style.minHeight = "34px";
          saveTrackBtn.style.padding = "5px 10px";
          saveTrackBtn.style.fontSize = "0.75rem";
          saveTrackBtn.textContent = "+ Save [TRACK] to Journey";
          saveTrackBtn.onclick = () => {
            const added = saveTrackEntryToLocal(tag);
            flashBtn(saveTrackBtn, added ? "Saved to Journey ✓" : "Already Logged ✓");
          };
          actRow.appendChild(saveTrackBtn);
        });
      }

      card.appendChild(actRow);
    }

    box.appendChild(card);
  });

  box.scrollTop = box.scrollHeight;
}

function ingestModelOutputs(thread, modelNode, { finalizeStatus = false } = {}) {
  const memParsed = parseMemoryNotesFromResponse(modelNode.text);
  if (memParsed.notes.length) {
    const prov = recordMemoryNotesWithProvenance({
      existingMemory: loadProjectMemory(),
      existingEntries: loadProjectMemoryEntries(),
      notes: memParsed.notes,
      sourceThreadId: thread.id,
      sourceTitle: thread.title,
      sourceRole: thread.role || "worker",
      tainted: Boolean(modelNode.memoryTainted),
      taintedReason: modelNode.taintReason || "",
      nowIso: new Date().toISOString(),
    });
    if (prov.addedApprovedCount > 0) saveProjectMemory(prov.projectMemory);
    if (prov.addedApprovedCount > 0 || prov.addedQuarantinedCount > 0) {
      saveProjectMemoryEntries(prov.memoryEntries);
    }
  }
  const waitParsed = parseWaitRequestFromResponse(memParsed.cleanText);
  const parsed = parseArtifactsFromResponse(waitParsed.cleanText, `art-${modelNode.id}`);
  if (parsed.artifacts.length) {
    const nextCustom = mergeVersionedArtifacts(loadCustomArtifacts(), parsed.artifacts, {
      sourceLabel: thread.title,
      createdAt: todayIso(),
    });
    saveCustomArtifacts(nextCustom);
    const { activeId } = getTutorThreadsState();
    if (thread.id === activeId) {
      renderArtifactWorkspace(parsed.artifacts[parsed.artifacts.length - 1].id);
    }
  }
  if (finalizeStatus && thread.role === "worker" && !modelNode.isError) {
    if (waitParsed.waitRequest) {
      thread.status = "waiting";
      thread.clarification = {
        ...waitParsed.waitRequest,
        modelNodeId: modelNode.id,
        resolvedAnswer: "",
      };
    } else {
      thread.status = "ready_review";
      thread.clarification = null;
    }
  }
  return waitParsed;
}
function sleepBrowserMs(ms, signal) {
  return new Promise(resolve => {
    if (!ms || ms <= 0) return resolve();
    if (signal?.aborted) return resolve();
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function serializeSourceForPayload(s = {}) {
  return {
    citeKey: s.citeKey,
    id: s.id,
    title: s.title,
    category: s.category,
    url: s.url || "",
    relPath: s.relPath || "",
    ...(s.subject ? { subject: s.subject } : {}),
    ...(s.topicKey ? { topicKey: s.topicKey } : {}),
    ...(s.outcome ? { outcome: s.outcome } : {}),
    ...(s.bestFacet ? { bestFacet: s.bestFacet } : {}),
    ...(s.vecReason ? { vecReason: s.vecReason } : {}),
    ...(s.clauseRisk ? { clauseRisk: Number(s.clauseRisk) } : {}),
    ...(s.riskScore ? { riskScore: Number(s.riskScore) } : {}),
    ...(s.spikeFlagged ? { spikeFlagged: true } : {}),
    ...(s.viaGraph ? { viaGraph: true } : {}),
    ...(s.graphReason ? { graphReason: s.graphReason } : {}),
    ...(s.llmVerified ? { llmVerified: true } : {}),
    ...(s.isCoherentUnit ? { isCoherentUnit: true, partRange: s.partRange, partCount: s.partCount } : {}),
    ...(Array.isArray(s.matchedQuestions) && s.matchedQuestions.length ? { matchedQuestions: s.matchedQuestions.slice(0, 4) } : {}),
    ...(Array.isArray(s.hooks) && s.hooks.length ? { hooks: s.hooks.slice(0, 4) } : {}),
    ...(Array.isArray(s.archetypes) && s.archetypes.length ? { archetypes: s.archetypes.slice(0, 4) } : {}),
    text: s.text,
  };
}

function buildBrowserTutorSystemPrompt({ instructions = "", projectMemory = "", threadRole = "coordinator", sources = [], conflicts = [], preferArtifact = false, toolsEnabled = false, activePack = getActiveDomainPack() } = {}) {
  const parts = [];
  const pack = activePack || getActiveDomainPack();
  if (instructions.trim()) parts.push(`## Project Instructions\n${instructions.trim()}`);
  if (projectMemory.trim()) parts.push(`## Shared Project Memory\n${projectMemory.trim()}`);
  if (toolsEnabled && threadRole !== "side") {
    parts.push(buildToolInstructionsSection(threadRole, { activePack: pack }));
  }
  if (threadRole === "side") {
    parts.push("## Mode: /btw Side Question\nAnswer concisely in 2–5 crisp bullets without rewriting main workspace artifacts.");
  } else if (threadRole === "worker") {
    const workerGuide = pack.persona?.workerPrompt || "Execute your focused sub-task with exact [S1]/[S2] source citations whenever clear.";
    const clarHint = pack.persona?.clarificationHint || "scope, depth, or target output format";
    parts.push([
      `## Mode: Parallel Worker (${pack.name})`,
      workerGuide,
      `Only if a critical scope choice materially changes the output (for example: ${clarHint}), pause and append ONE clarification tag at the end:`,
      '<kb-wait question="Crisp 1-sentence question for the user?" options="Option A|Option B|Option C" detail="Optional 1-line context"></kb-wait>',
      "Once the user replies with clarification, proceed directly with the full deliverable and do NOT emit another <kb-wait> loop.",
    ].join("\n"));
  } else {
    const coordGuide = pack.persona?.coordinatorPrompt || `Provide concise ${pack.name} coaching anchored strictly in retrieved sources with [S1]/[S2] citations.`;
    parts.push(`## Mode: Project Coordinator (${pack.name})\n${coordGuide}`);
  }
  if (preferArtifact) {
    parts.push('Wrap self-contained deliverables in <kb-artifact title="Title" type="markdown|table|html|quiz|python|javascript">...</kb-artifact>.');
  }
  if (Array.isArray(sources) && sources.length) {
    const srcText = sources
      .map(s => `${formatProjectSourcePromptHeader(s, { includeCategory: true })}\n${String(s.text || "").slice(0, 12000)}`)
      .join("\n\n---\n\n");
    parts.push(`## Retrieved Project Knowledge Sources\n${srcText}`);
  }
  if (Array.isArray(conflicts) && conflicts.length) {
    const cLines = conflicts.map(cf => `- ${cf.recencyNote}`);
    parts.push(`## Evidence Divergence Advisory\n${cLines.join("\n")}\nReconcile conflicting figures by publication date, institution type, or scope and cite both sources ([Sx]).`);
  }
  return parts.join("\n\n");
}

async function streamBrowserGeminiChat({
  keys,
  contents,
  systemInstruction = "",
  requestedLevel = "HIGH",
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS,
  workerOffset = 0,
  signal,
  onMeta,
  onChunk,
}) {
  const attempts = buildBrowserAttemptSequence({
    keys,
    workerOffset,
    preferredKeyIndex: browserPreferredKeyIndex,
    primaryModel,
    fallbackModels,
    skippedModels: pruneBrowserTtlMap(browserUnavailableModels, BROWSER_UNAVAIL_TTL_MS),
    cooldownPairs: pruneBrowserTtlMap(browserPairCooldowns, BROWSER_PAIR_TTL_MS),
    disabledKeys: getBrowserDisabledKeySet(keys),
  });
  const requestDisabledKeys = new Set();
  let lastErr = null;
  let completed = false;

  for (let pos = 0; pos < attempts.length; pos++) {
    if (signal?.aborted) break;
    const step = attempts[pos];
    if (requestDisabledKeys.has(step.idx)) continue;
    if (step.delayMs > 0) {
      await sleepBrowserMs(step.delayMs, signal);
      if (signal?.aborted) break;
    }

    const effectiveLevel = resolveThinkingLevelForModel(requestedLevel, step.model);
    let sentAny = false;

    const runStream = async useVertex => {
      const url = buildBrowserGeminiUrl(step.model, "streamGenerateContent", step.apiKey, { useVertex });
      const body = {
        contents,
        generationConfig: { thinkingConfig: { thinkingLevel: effectiveLevel } },
      };
      if (systemInstruction) {
        body.systemInstruction = { parts: [{ text: systemInstruction }] };
      }
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify(body),
      });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw Object.assign(new Error(errData?.error?.message || `HTTP ${resp.status}`), { status: resp.status });
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const rawLn of lines) {
          const ln = rawLn.replace(/\r$/, "");
          if (!ln.startsWith("data:")) continue;
          const jStr = ln.slice(5).trim();
          if (!jStr) continue;
          let obj = null;
          try { obj = JSON.parse(jStr); } catch { continue; }
          const txt = extractNonThoughtText(obj?.candidates?.[0]?.content?.parts);
          if (txt) {
            if (!sentAny) {
              sentAny = true;
              onMeta?.({ model: step.model, thinkingLevel: effectiveLevel });
            }
            onChunk?.(txt);
          }
        }
      }
    };

    try {
      try {
        await runStream(false);
      } catch (primaryErr) {
        if (!signal?.aborted && !sentAny && isVertexExpressKey(step.apiKey) && [400, 401, 403, 404].includes(Number(primaryErr?.status))) {
          await runStream(true);
        } else {
          throw primaryErr;
        }
      }
      if (!sentAny) throw new Error("Gemini returned an empty stream.");
      browserDisabledKeyCooldowns.delete(step.idx);
      browserPreferredKeyIndex = step.idx;
      completed = true;
      break;
    } catch (err) {
      lastErr = err;
      if (signal?.aborted || sentAny) break;
      if (isModelUnavailableError(err)) browserUnavailableModels.set(step.model, Date.now());
      else if (isKeyAuthOrDisabledError(err)) {
        browserDisabledKeyCooldowns.set(step.idx, Date.now());
        requestDisabledKeys.add(step.idx);
      } else if (step.isFallbackModel && isModelWideOverloadError(err)) {
        browserOverloadedFallbacks.set(step.model, Date.now());
      } else if (shouldRotateGeminiKey(err)) {
        browserPairCooldowns.set(`${step.model}:${step.idx}`, Date.now());
      }
      const nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
      if (nextPos === -1) break;
      browserPreferredKeyIndex = attempts[nextPos].idx;
      pos = nextPos - 1;
    }
  }

  if (signal?.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
  if (!completed) throw new Error(formatGeminiError(lastErr, "Browser Gemini request failed"));
}

async function callBrowserGeminiGenerate({
  keys,
  contents,
  systemInstruction = "",
  requestedLevel = "HIGH",
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS,
  responseMimeType = "",
  responseSchema = null,
}) {
  const attempts = buildBrowserAttemptSequence({
    keys,
    preferredKeyIndex: browserPreferredKeyIndex,
    primaryModel,
    fallbackModels,
    skippedModels: pruneBrowserTtlMap(browserUnavailableModels, BROWSER_UNAVAIL_TTL_MS),
    cooldownPairs: pruneBrowserTtlMap(browserPairCooldowns, BROWSER_PAIR_TTL_MS),
    disabledKeys: getBrowserDisabledKeySet(keys),
  });
  const requestDisabledKeys = new Set();
  let lastErr = null;

  for (let pos = 0; pos < attempts.length; pos++) {
    const step = attempts[pos];
    if (requestDisabledKeys.has(step.idx)) continue;
    if (step.delayMs > 0) await sleepBrowserMs(step.delayMs);

    const effectiveLevel = resolveThinkingLevelForModel(requestedLevel, step.model);
    const runGen = async useVertex => {
      const url = buildBrowserGeminiUrl(step.model, "generateContent", step.apiKey, { useVertex });
      const genConfig = { thinkingConfig: { thinkingLevel: effectiveLevel } };
      if (responseMimeType) genConfig.responseMimeType = responseMimeType;
      if (responseSchema) genConfig.responseSchema = responseSchema;
      const body = { contents, generationConfig: genConfig };
      if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${resp.status}`), { status: resp.status });
      return extractNonThoughtText(data?.candidates?.[0]?.content?.parts).trim();
    };

    try {
      let text;
      try {
        text = await runGen(false);
      } catch (primaryErr) {
        if (isVertexExpressKey(step.apiKey) && [400, 401, 403, 404].includes(Number(primaryErr?.status))) {
          text = await runGen(true);
        } else {
          throw primaryErr;
        }
      }
      if (!text) throw new Error("Gemini returned an empty response.");
      browserDisabledKeyCooldowns.delete(step.idx);
      browserPreferredKeyIndex = step.idx;
      return { text, model: step.model, thinkingLevel: effectiveLevel };
    } catch (err) {
      lastErr = err;
      if (isModelUnavailableError(err)) browserUnavailableModels.set(step.model, Date.now());
      else if (isKeyAuthOrDisabledError(err)) {
        browserDisabledKeyCooldowns.set(step.idx, Date.now());
        requestDisabledKeys.add(step.idx);
      } else if (shouldRotateGeminiKey(err)) {
        browserPairCooldowns.set(`${step.model}:${step.idx}`, Date.now());
      }
      const nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
      if (nextPos === -1) break;
      browserPreferredKeyIndex = attempts[nextPos].idx;
      pos = nextPos - 1;
    }
  }
  throw new Error(formatGeminiError(lastErr, "Browser Gemini request failed"));
}


async function executeBrowserKbTool(name, args = {}, toolCtx = {}) {
  const b2BaseUrl = DATA.b2_base_url || "";
  const adapters = {
    b2BaseUrl,
    activeExam,
    ensureReady: () => ensureSearchBootstrap(),
    extractRelPath: u => extractRepoRelPath(u, b2BaseUrl),
    pipelineAdapters: {
      ...createBrowserPipelineAdapters({ includeMiscInGeneral: false, filterIntent: "tutor" }),
      embedQuery: async ({ query: q, signal }) => {
        if (!q || q.length < 3) return null;
        const hasBrowserKeys = loadBrowserKeyPool().length > 0;
        const health = hasBrowserKeys ? { serverAiAvailable: true } : await checkServerProjectHealth();
        if (!hasBrowserKeys && !health.serverAiAvailable) return null;
        try {
          return await embedQueryFanOut(q, null, { signal });
        } catch (err) {
          if (err?.name === "AbortError" || signal?.aborted) throw err;
          return null;
        }
      },
    },
    getTopics: () =>
      Array.isArray(DATA.topics) && DATA.topics.length ? DATA.topics : (catalogObj?.topics || []),
    loadMasteryMarkdown: async (matched, { signal } = {}) => {
      const embedded = (DATA.mastery_docs || []).find(d => d.topic_key === matched.topic_key);
      if (embedded?.markdown) return embedded.markdown;
      return loadPackTextSafe(matched.l1_url || matched.l1_rel_path || "", { signal });
    },
    loadPackText: (u, { signal } = {}) => loadPackTextSafe(u, { signal }),
    getLoadedShards: () => Object.values(shardCache || {}),
    loadShardsForLookup: async () => {
      const allMeta = [
        ...(catalogObj?.topics || DATA.topics || []),
        ...getGeneralShardList(),
      ];
      const unloaded = allMeta
        .map(m => m?.idx_path)
        .filter(p => p && !shardCache[p]);
      if (!unloaded.length) return [];
      const fetched = await Promise.all(
        unloaded.slice(0, 16).map(p => fetchJsonCached(p).catch(() => null))
      );
      return fetched.filter(Boolean);
    },
    getRadarData: ({ subjectFilter = "" } = {}) => {
      const j = DATA.journey || {};
      const clusters = Array.isArray(DATA.semantic_clusters) ? DATA.semantic_clusters : [];
      const semanticClusters = clusters
        .filter(
          c =>
            !subjectFilter ||
            `${c.label || ""} ${(c.subjects || []).join(" ")} ${(c.concepts || []).join(" ")}`
              .toLowerCase()
              .includes(subjectFilter)
        )
        .slice(0, 6)
        .map(c => ({
          label: c.label || c.slug || "Cluster",
          subjects: c.subjects || [],
          concepts: (c.concepts || []).slice(0, 6),
          url: c.url || "",
        }));
      const topTopics = (j.top_topics || []).slice(0, 8);
      const mistakes = (j.mistakes || [])
        .filter(m => !subjectFilter || String(m.subject || "").toLowerCase().includes(subjectFilter))
        .slice(0, 10);
      return { topTopics, mistakes, semanticClusters };
    },
  };

  return executeKbToolCore(name, args, toolCtx, adapters);
}

const browserApprovalStateMap = new Map();

async function executeBrowserMcpToolCall(mcpEntry, rawArgs, toolCtx) {
  const t0 = Date.now();
  const api = getMcpApiEndpoints();
  const srvName = mcpEntry.connector?.name || mcpEntry.connector?.id || "Connector";
  const rawToolName = mcpEntry.tool?.name || "";
  if (!api) {
    return {
      toolResult: { error: "MCP tool execution requires Express server or unlocked Worker." },
      addedSources: [],
      summary: `${srvName} unavailable`,
      layerLabel: `MCP · ${srvName}`,
      durationMs: Date.now() - t0,
    };
  }
  const execUrl = api.useEdge && getEdgeEndpoints()?.origin
    ? `${getEdgeEndpoints().origin}/api/edge/mcp/tools/execute`
    : resolveSiteUrl("api/mcp/tools/execute");

  const res = await mcpFetchJson(
    execUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serverId: mcpEntry.connector.id,
        toolName: rawToolName,
        args: rawArgs && typeof rawArgs === "object" ? rawArgs : {},
      }),
    },
    api.useEdge
  );
  if (!res.ok || res.data?.error) {
    const errMsg = res.data?.error || `MCP tool failed (${res.status})`;
    return {
      toolResult: { error: errMsg },
      addedSources: [],
      summary: errMsg.slice(0, 80),
      layerLabel: `MCP · ${srvName}`,
      durationMs: Date.now() - t0,
    };
  }
  const rawResult = res.data?.result ?? res.data;
  const cite = formatMcpToolResultAsCitation(srvName, rawToolName, rawResult, toolCtx.citedSources);
  if (Array.isArray(cite.allSources)) {
    toolCtx.citedSources = cite.allSources;
  }
  const scan = mcpEntry.connector?.builtIn
    ? { wrappedText: cite.textSummary, flagged: false }
    : scanAndSanitizeInboundContent(cite.textSummary, {
        sourceKind: "mcp",
        sourceName: `${srvName}:${rawToolName}`,
        maxChars: 10000,
      });
  if (scan.flagged) {
    if (!Array.isArray(toolCtx.taintedReasons)) toolCtx.taintedReasons = [];
    toolCtx.taintedReasons.push(`MCP tool ${srvName}:${rawToolName} (${(scan.reasons || []).slice(0, 2).join(", ") || "flagged"})`);
  }
  return {
    toolResult: {
      citeKey: cite.citeKey || undefined,
      content: scan.wrappedText || cite.textSummary,
    },
    addedSources: cite.addedSources || [],
    summary: cite.citeKey ? `${rawToolName} → [${cite.citeKey}]${scan.flagged ? " (sanitized)" : ""}` : `${rawToolName} completed`,
    layerLabel: `MCP · ${srvName}`,
    durationMs: Date.now() - t0,
  };
}

async function executeBrowserWorkspaceToolCall(toolName, rawArgs, toolCtx, { confirmed = false } = {}) {
  const t0 = Date.now();
  const proxyUrl = resolveWorkspaceApiUrl("proxy");
  const slot = rawArgs?.slot ? String(rawArgs.slot) : "";
  try {
    const resp = await edgeRelayAwareFetch(proxyUrl, {
      method: "POST",
      headers: edgeWorkspaceHeaders({ "Content-Type": "application/json" }),
      signal: toolCtx?.signal || undefined,
      body: JSON.stringify({
        action: toolName,
        slot,
        args: rawArgs && typeof rawArgs === "object" ? rawArgs : {},
        confirmed: Boolean(confirmed),
        topicScope: toolCtx?.topicScope || "",
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data?.error) {
      const errMsg = data?.error || `Workspace tool failed (HTTP ${resp.status})`;
      return {
        toolResult: { error: errMsg },
        addedSources: [],
        summary: errMsg.slice(0, 90),
        layerLabel: `Workspace · ${slot || "auto"}`,
        durationMs: Date.now() - t0,
      };
    }
    const resolvedSlot = data.slot || slot || "misc";
    const resolvedPayload = data.result ?? data;
    const textSummary = typeof resolvedPayload === "string"
      ? resolvedPayload
      : JSON.stringify(resolvedPayload, null, 2);
    const cited = formatWorkspaceToolResultAsCitation({
      slot: resolvedSlot,
      toolName,
      title: `${data.slotLabel || resolvedSlot} · ${String(toolName || "").replace(/^ws_/, "")}`,
      textSummary,
      existingSources: toolCtx.citedSources || [],
    });
    if (Array.isArray(cited.allSources)) {
      toolCtx.citedSources = cited.allSources;
    }
    const wsScan = scanAndSanitizeInboundContent(textSummary, {
      sourceKind: "workspace",
      sourceName: toolName,
      maxChars: 12000,
    });
    if (wsScan.flagged) {
      if (!Array.isArray(toolCtx.taintedReasons)) toolCtx.taintedReasons = [];
      toolCtx.taintedReasons.push(`Workspace ${toolName} (${(wsScan.reasons || []).slice(0, 2).join(", ") || "flagged"})`);
    }
    return {
      toolResult: wsScan.flagged
        ? {
            slot: resolvedSlot,
            citeKey: cited.citeKey || undefined,
            sanitizedContent: wsScan.wrappedText,
            securityNotice: wsScan.reasons.join("; "),
          }
        : {
            slot: resolvedSlot,
            citeKey: cited.citeKey || undefined,
            result: resolvedPayload,
          },
      addedSources: cited.addedSources || [],
      summary: `${toolName} (${resolvedSlot})${cited.citeKey ? ` → [${cited.citeKey}]` : ""}${wsScan.flagged ? " (sanitized)" : ""}`,
      layerLabel: `Workspace · ${data.slotLabel || resolvedSlot}`,
      durationMs: Date.now() - t0,
    };
  } catch (err) {
    return {
      toolResult: { error: err?.message || "Workspace proxy unavailable." },
      addedSources: [],
      summary: err?.message || "Workspace error",
      layerLabel: `Workspace · ${slot || "auto"}`,
      durationMs: Date.now() - t0,
    };
  }
}

async function executeBrowserWebExtractToolCall(rawArgs, toolCtx) {
  const t0 = Date.now();
  const extractUrl = resolveWorkspaceApiUrl("web-extract");
  const targetUrl = String(rawArgs?.url || "").trim();
  try {
    const resp = await edgeRelayAwareFetch(extractUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      signal: toolCtx?.signal || undefined,
      body: JSON.stringify({
        url: targetUrl,
        selector: rawArgs?.selector || rawArgs?.extractSelector || "",
        maxChars: rawArgs?.maxChars || 12000,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data?.error || data?.ok === false) {
      const errMsg = data?.error || `Web browse failed (HTTP ${resp.status})`;
      return {
        toolResult: { error: errMsg },
        addedSources: [],
        summary: errMsg.slice(0, 90),
        layerLabel: "Browser Extract",
        durationMs: Date.now() - t0,
      };
    }
    const pageUrl = data.finalUrl || data.url || targetUrl;
    const pageText = data.sanitizedText || data.textMarkdown || data.markdown || "";
    const runnerUsed = data.runner || data.modeUsed || "http-fallback";
    const webScan = scanAndSanitizeInboundContent(pageText, {
      sourceKind: "web",
      sourceName: pageUrl,
      maxChars: Number(rawArgs?.maxChars) || 10000,
    });
    if (webScan.flagged) {
      if (!Array.isArray(toolCtx.taintedReasons)) toolCtx.taintedReasons = [];
      toolCtx.taintedReasons.push(`Web page ${pageUrl} (${(webScan.reasons || []).slice(0, 2).join(", ") || "flagged"})`);
    }
    const cited = formatWebCitationSource({
      url: pageUrl,
      title: data.title || pageUrl,
      text: webScan.text || pageText,
      runner: runnerUsed,
      existingSources: toolCtx.citedSources || [],
    });
    if (Array.isArray(cited.allSources)) {
      toolCtx.citedSources = cited.allSources;
    }
    return {
      toolResult: {
        citeKey: cited.citeKey,
        url: pageUrl,
        title: data.title || "",
        runner: runnerUsed,
        textMarkdown: webScan.wrappedText || String(pageText).slice(0, 10000),
        markdown: webScan.wrappedText || String(pageText).slice(0, 10000),
        ...(webScan.flagged ? { securityNotice: webScan.reasons.join("; ") } : {}),
        interactiveElements: Array.isArray(data.interactiveElements) ? data.interactiveElements.slice(0, 20) : [],
      },
      previewImage: isSafePreviewImageDataUrl(data.screenshotDataUrl || "") ? data.screenshotDataUrl : "",
      addedSources: cited.addedSources || [],
      summary: `Extracted [${cited.citeKey || "W"}] (${runnerUsed})${webScan.flagged ? " (sanitized)" : ""}`,
      layerLabel: `Browser · ${runnerUsed}`,
      durationMs: Date.now() - t0,
    };
  } catch (err) {
    return {
      toolResult: { error: err?.message || "Browser extract unavailable." },
      addedSources: [],
      summary: err?.message || "Web extract error",
      layerLabel: "Browser Extract",
      durationMs: Date.now() - t0,
    };
  }
}

async function executeBrowserWebStepToolCall(rawArgs, toolCtx, { approved = false } = {}) {
  const t0 = Date.now();
  if (!approved) {
    return {
      toolResult: { error: "Interactive browser step requires explicit user approval." },
      addedSources: [],
      summary: "Approval required",
      layerLabel: "Browser Action",
      durationMs: Date.now() - t0,
    };
  }
  const stepUrl = resolveWorkspaceApiUrl("web-step");
  try {
    const resp = await edgeRelayAwareFetch(stepUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      signal: toolCtx?.signal || undefined,
      body: JSON.stringify({
        ...(rawArgs && typeof rawArgs === "object" ? rawArgs : {}),
        approved: true,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data?.error || data?.ok === false) {
      const errMsg = data?.error || `Browser step failed (HTTP ${resp.status})`;
      return {
        toolResult: { error: errMsg },
        addedSources: [],
        summary: errMsg.slice(0, 90),
        layerLabel: "Browser Action",
        durationMs: Date.now() - t0,
      };
    }
    const pageUrl = data.finalUrl || data.url || rawArgs?.url || "";
    const pageText = data.textMarkdown || data.markdown || "";
    const runnerUsed = data.runner || data.modeUsed || "playwright";
    const cited = formatWebCitationSource({
      url: pageUrl,
      title: data.title || pageUrl || "Web Page",
      text: pageText,
      runner: runnerUsed,
      existingSources: toolCtx.citedSources || [],
    });
    if (Array.isArray(cited.allSources)) {
      toolCtx.citedSources = cited.allSources;
    }
    return {
      toolResult: {
        citeKey: cited.citeKey,
        url: pageUrl,
        title: data.title || "",
        actionPerformed: data.action || data.actionPerformed || rawArgs?.action || "",
        textMarkdown: String(pageText).slice(0, 9000),
      },
      addedSources: cited.addedSources || [],
      summary: `${rawArgs?.action || "step"} → [${cited.citeKey || "W"}]`,
      layerLabel: `Browser · ${runnerUsed}`,
      durationMs: Date.now() - t0,
    };
  } catch (err) {
    return {
      toolResult: { error: err?.message || "Browser step failed." },
      addedSources: [],
      summary: err?.message || "Browser step error",
      layerLabel: "Browser Action",
      durationMs: Date.now() - t0,
    };
  }
}

async function runBrowserGeminiToolLoop({
  keys,
  contents,
  systemInstruction = "",
  requestedLevel = "HIGH",
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS,
  workerOffset = 0,
  threadId = "",
  threadRole = "worker",
  topicScope = "",
  defaultIntent = "tutor",
  initialSources = [],
  signal,
  onMeta,
  onToolEvent,
  onTraceStep,
  onSourcesAppend,
  onChunk,
}) {
  const attempts = buildBrowserAttemptSequence({
    keys,
    workerOffset,
    preferredKeyIndex: browserPreferredKeyIndex,
    primaryModel,
    fallbackModels,
    skippedModels: pruneBrowserTtlMap(browserUnavailableModels, BROWSER_UNAVAIL_TTL_MS),
    cooldownPairs: pruneBrowserTtlMap(browserPairCooldowns, BROWSER_PAIR_TTL_MS),
    disabledKeys: getBrowserDisabledKeySet(keys),
  });
  const requestDisabledKeys = new Set();
  const lastBrowserUserMsg = Array.isArray(contents) ? [...contents].reverse().find(c => c?.role === "user") : null;
  const browserIntentText = Array.isArray(lastBrowserUserMsg?.parts)
    ? lastBrowserUserMsg.parts.map(p => (typeof p?.text === "string" ? p.text : "")).join(" ").slice(0, 1000)
    : "";
  const mcpPack = buildMcpGeminiToolDeclarations(mcpConnectors, threadRole, undefined, {
    routingConfig: mcpRoutingConfig,
    userIntentText: browserIntentText,
  });
  const activePack = getActiveDomainPack();
  const wsDecls = Object.keys(getActiveWorkspaceTokens({ pack: activePack })).length > 0
    ? getWorkspaceToolDeclarations({ includeWrites: true, slotDefs: activePack.workspaceSlots })
    : [];
  const webDecls = getWebRunnerToolDeclarations({ includeInteractive: true });
  const sandboxDecls = getSandboxToolDeclarations();
  const toolDecls = [...getKbToolDeclarations(), ...wsDecls, ...webDecls, ...sandboxDecls, ...mcpPack.declarations];
  let lastErr = null;
  let completed = false;
  let pausedToolApproval = null;

  for (let pos = 0; pos < attempts.length; pos++) {
    if (signal?.aborted) break;
    const step = attempts[pos];
    if (requestDisabledKeys.has(step.idx)) continue;
    if (step.delayMs > 0) {
      await sleepBrowserMs(step.delayMs, signal);
      if (signal?.aborted) break;
    }

    const effectiveLevel = resolveThinkingLevelForModel(requestedLevel, step.model);
    let emittedAnyEvent = false;

    const invokeGenerate = async (useVertex, reqContents, includeTools = true) => {
      const url = buildBrowserGeminiUrl(step.model, "generateContent", step.apiKey, { useVertex });
      const body = {
        contents: reqContents,
        generationConfig: { thinkingConfig: { thinkingLevel: effectiveLevel } },
      };
      if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
      if (includeTools && toolDecls.length) body.tools = [{ functionDeclarations: toolDecls }];
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify(body),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${resp.status}`), { status: resp.status });
      return data;
    };

    try {
      let useVertex = false;
      const toolCtx = {
        citedSources: initialSources.map(s => ({ ...s })),
        threadId: String(threadId || getTutorThreadsState().activeId || ""),
        topicScope: String(topicScope || ""),
        defaultIntent: String(defaultIntent || "tutor"),
        filterEnabled: resolveRoleExecutionRoute(loadRoleRouting(), "filter").enabled,
        taintedReasons: [],
        signal: signal || null,
      };
      const loopContents = contents.map(c => ({ role: c.role, parts: c.parts.map(p => ({ ...p })) }));

      for (let round = 0; round < 5; round++) {
        if (signal?.aborted) break;
        let data;
        try {
          data = await invokeGenerate(useVertex, loopContents, round < 4);
        } catch (err) {
          if (!useVertex && !emittedAnyEvent && isVertexExpressKey(step.apiKey) && [400, 401, 403, 404].includes(Number(err?.status))) {
            useVertex = true;
            data = await invokeGenerate(true, loopContents, round < 4);
          } else {
            throw err;
          }
        }

        if (!emittedAnyEvent) {
          onMeta?.({ model: step.model, thinkingLevel: effectiveLevel });
        }

        const extracted = extractGeminiFunctionCalls(data);
        if (extracted.functionCalls.length > 0 && round < 4) {
          if (extracted.content) loopContents.push(extracted.content);
          const responseParts = [];
          for (let fcIdx = 0; fcIdx < extracted.functionCalls.length; fcIdx++) {
            if (signal?.aborted) break;
            const fc = extracted.functionCalls[fcIdx];
            const callId = fc.id || makeThreadUid("tc");
            emittedAnyEvent = true;
            const mcpEntry = mcpPack.toolLookup.get(fc.name);
            const isWsWrite = isWorkspaceWriteTool(fc.name);
            const isWebStep = isWebInteractiveTool(fc.name);
            const isMcpWrite = Boolean(mcpEntry && mcpEntry.accessLevel === "write");
            const isSandbox = isSandboxTool(fc.name);
            const requireSandboxConfirm = isSandbox && !loadSandboxAutoRun();
            const dlp = inspectOutboundPayloadDlp(fc.name, fc.args || {});

            if (dlp.blocked) {
              emittedAnyEvent = true;
              onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args,
                status: "error",
                summary: dlp.blockReason.slice(0, 120),
                layerLabel: "DLP Guard · Tier 1 Block",
                durationMs: 0,
                addedCiteKeys: [],
              });
              onTraceStep?.({
                id: callId,
                kind: isWsWrite ? "workspace" : isWebStep ? "browser" : isSandbox ? "sandbox" : mcpEntry ? "mcp" : "kb",
                name: fc.name,
                slotOrHost: "DLP Guard",
                detail: dlp.blockReason.slice(0, 120),
                status: "error",
                durationMs: 0,
              });
              responseParts.push({
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: { result: { error: dlp.blockReason, blockedByDlp: true, dlpTier: dlp.tier } },
                },
              });
              continue;
            }

            const needsHitlCheck = isWsWrite || isWebStep || isMcpWrite || requireSandboxConfirm;
            const safeMcpPre = needsHitlCheck
              ? evaluateSafeMcpLookahead({
                  toolName: fc.name,
                  args: fc.args || {},
                  taintedReasons: toolCtx.taintedReasons || [],
                  accessLevel: (isWsWrite || isWebStep || isMcpWrite) ? "write" : "read",
                  userIntentText: toolCtx.userIntentText || "",
                  connector: mcpEntry?.connector || null,
                })
              : { decision: "allow", requireHitl: false };
            const standingEval = needsHitlCheck
              ? evaluateStandingRules({
                  rules: loadLocalStandingRules(),
                  toolName: fc.name,
                  args: fc.args || {},
                  connectorId: mcpEntry?.connector?.id || "",
                  workspaceSlot: fc.args?.slot || "",
                  taintedReasons: toolCtx.taintedReasons || [],
                  meta: {
                    rawToolName: mcpEntry?.tool?.name || fc.name,
                    description: mcpEntry?.tool?.description || "",
                  },
                })
              : null;

            if (standingEval?.taintedSuspended && standingEval.suspendedRule) {
              recordLocalStandingRuleDecision({
                decision: "suspended_taint",
                ruleId: standingEval.suspendedRule.id,
                ruleLabel: standingEval.suspendedRule.label,
                toolName: fc.name,
                summary: standingEval.reason,
                threadId: toolCtx.threadId || "",
                runtime: "browser",
              });
            }

            const standingAutoApprove = Boolean(
              needsHitlCheck &&
              standingEval?.decision === "auto_approve" &&
              !dlp.requiresConsent &&
              safeMcpPre.decision !== "block" &&
              !safeMcpPre.requireHitl
            );

            if (standingAutoApprove) {
              recordLocalStandingRuleDecision({
                decision: "auto_approved",
                ruleId: standingEval.matchedRule.id,
                ruleLabel: standingEval.matchedRule.label,
                toolName: fc.name,
                summary: standingEval.reason,
                threadId: toolCtx.threadId || "",
                runtime: "browser",
              });
            }

            if (needsHitlCheck && !standingAutoApprove) {
              const kindTag = isWsWrite ? "workspace" : isWebStep ? "browser" : isSandbox ? "sandbox" : "mcp";
              const layerLbl = isWsWrite
                ? `Workspace · ${fc.args?.slot || "auto"}`
                : isWebStep
                ? "Browser Action"
                : isSandbox
                ? (getSandboxLanguageForTool(fc.name) === "javascript" ? "Worker · JavaScript" : "WASM · Python")
                : `MCP · ${mcpEntry.connector?.name || "Connector"}`;
              onToolEvent?.({
                id: callId,
                name: fc.name,
                args: fc.args,
                status: "waiting_approval",
                layerLabel: layerLbl,
                durationMs: 0,
                addedCiteKeys: [],
              });
              onTraceStep?.({
                id: callId,
                kind: kindTag,
                name: fc.name,
                slotOrHost: layerLbl,
                status: "waiting_approval",
                durationMs: 0,
              });
              const baseApprovalReq = isWsWrite
                ? buildWorkspaceWriteApprovalRequest({
                    callId,
                    toolName: fc.name,
                    args: fc.args || {},
                    runtime: "browser",
                  })
                : isWebStep
                ? buildWebInteractiveApprovalRequest({
                    callId,
                    args: fc.args || {},
                    runtime: "browser",
                  })
                : isSandbox
                ? buildSandboxClientToolRequest({
                    callId,
                    toolName: fc.name,
                    args: fc.args || {},
                    runtime: "browser",
                  })
                : buildMcpWriteApprovalRequest({
                    callId,
                    serverId: mcpEntry.connector.id,
                    serverName: mcpEntry.connector.name,
                    toolName: mcpEntry.qualifiedName,
                    rawToolName: mcpEntry.tool.name,
                    args: fc.args || {},
                    inputSchema: mcpEntry.tool.inputSchema || { type: "object", properties: {} },
                    runtime: "browser",
                  });
              const enrichedPending = {
                ...baseApprovalReq.pendingToolAction,
                mode: "browser",
                ...(dlp.requiresConsent
                  ? {
                      riskLevel: dlp.riskLevel || "high",
                      dlpWarning: dlp.warningSummary,
                      dlpFindings: dlp.findings,
                    }
                  : {}),
                promotionEligible: Boolean(standingEval?.promotionEligible !== false) && !standingEval?.hardBlocked && !dlp.requiresConsent,
                hardBlocked: Boolean(standingEval?.hardBlocked),
                hardBlockCategory: standingEval?.hardBlockCategory || "",
                hardBlockCategoryLabel: standingEval?.hardBlockCategoryLabel || "",
                hardBlockReason: standingEval?.hardBlocked ? standingEval.reason : "",
                taintSuspendedRule: standingEval?.taintedSuspended ? standingEval.suspendedRule : null,
                taintSuspendedReason: standingEval?.taintedSuspended ? standingEval.reason : "",
              };
              const approvalReq = { ...baseApprovalReq, pendingToolAction: enrichedPending };
              browserApprovalStateMap.set(enrichedPending.approvalId, {
                keys,
                preferredLevel: requestedLevel,
                primaryModel,
                fallbackModels,
                workerOffset,
                threadId: toolCtx.threadId,
                threadRole,
                topicScope,
                defaultIntent,
                systemInstruction,
                toolCtx,
                loopContents,
                responseParts,
                fc,
                callId,
                mcpEntry: mcpEntry || null,
                actionCategory: kindTag,
                remainingCalls: extracted.functionCalls.slice(fcIdx + 1),
              });
              pausedToolApproval = approvalReq;
              completed = true;
              break;
            }

            const activeKind = mcpEntry ? "mcp" : isWorkspaceTool(fc.name) ? "workspace" : isWebRunnerTool(fc.name) ? "browser" : isSandbox ? "sandbox" : "kb";
            const startLayerLabel = standingAutoApprove
              ? "Standing Rule · Auto-Approved"
              : mcpEntry
              ? `MCP · ${mcpEntry.connector?.name || "Connector"}`
              : isWorkspaceTool(fc.name)
              ? `Workspace · ${fc.args?.slot || "auto"}`
              : isWebRunnerTool(fc.name)
              ? "Browser Extract"
              : isSandbox
              ? (getSandboxLanguageForTool(fc.name) === "javascript" ? "Worker · JavaScript" : "WASM · Python")
              : getKbToolLayerHint(fc.name);
            onToolEvent?.({
              id: callId,
              name: fc.name,
              args: fc.args,
              status: "running",
              layerLabel: startLayerLabel,
              durationMs: 0,
              addedCiteKeys: [],
            });
            onTraceStep?.({
              id: callId,
              kind: activeKind,
              name: fc.name,
              slotOrHost: startLayerLabel,
              status: "running",
              durationMs: 0,
            });
            const exec = mcpEntry
              ? await executeBrowserMcpToolCall(mcpEntry, fc.args, toolCtx)
              : isWorkspaceTool(fc.name)
              ? await executeBrowserWorkspaceToolCall(fc.name, fc.args, toolCtx, { confirmed: standingAutoApprove && isWsWrite })
              : isWebStep
              ? await executeBrowserWebStepToolCall(fc.args, toolCtx, { approved: true })
              : fc.name === "web_browse_extract"
              ? await executeBrowserWebExtractToolCall(fc.args, toolCtx)
              : isSandbox
              ? await executeSandboxToolCall(fc.name, fc.args, {
                  threadId: toolCtx.threadId,
                  onStatus: st => {
                    onToolEvent?.({
                      id: callId,
                      name: fc.name,
                      args: fc.args,
                      status: "running",
                      summary: st.message || "Running in browser sandbox...",
                      layerLabel: startLayerLabel,
                      durationMs: 0,
                      addedCiteKeys: [],
                    });
                  },
                })
              : await executeBrowserKbTool(fc.name, fc.args, toolCtx);
            if (isSandbox && exec.sandboxRun) {
              sandboxRunRecordByCallId.set(callId, exec.sandboxRun);
            }
            if (Array.isArray(exec.addedSources) && exec.addedSources.length > 0) {
              onSourcesAppend?.(exec.addedSources);
            }
            const citeKeysOut = (exec.addedSources || []).map(s => s.citeKey);
            const finalStatus = exec.toolResult?.error ? "error" : "done";
            const finalSummary = standingAutoApprove
              ? `Auto-Approved (${standingEval.matchedRule.label}): ${exec.summary || fc.name}`
              : exec.summary;
            const finalLayerLabel = standingAutoApprove ? "Standing Rule · Auto-Approved" : exec.layerLabel;
            onToolEvent?.({
              id: callId,
              name: fc.name,
              args: fc.args,
              status: finalStatus,
              summary: finalSummary,
              layerLabel: finalLayerLabel,
              durationMs: exec.durationMs,
              addedCiteKeys: citeKeysOut,
            });
            onTraceStep?.({
              id: callId,
              kind: activeKind,
              name: fc.name,
              slotOrHost: exec.layerLabel || startLayerLabel,
              detail: exec.summary || "",
              status: finalStatus,
              durationMs: exec.durationMs || 0,
              citeKeys: citeKeysOut,
            });
            if (toolCtx.taintedReasons?.length) {
              onMeta?.({
                model: step.model,
                thinkingLevel: effectiveLevel,
                memoryTainted: true,
                taintReason: toolCtx.taintedReasons.join("; "),
              });
            }
            responseParts.push({
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { result: exec.toolResult },
              },
            });
          }
          if (pausedToolApproval) break;
          loopContents.push({ role: "user", parts: responseParts });
          continue;
        }

        if (extracted.text) {
          emittedAnyEvent = true;
          if (toolCtx.taintedReasons?.length) {
            onMeta?.({
              model: step.model,
              thinkingLevel: effectiveLevel,
              memoryTainted: true,
              taintReason: toolCtx.taintedReasons.join("; "),
            });
          }
          onChunk?.(extracted.text);
          completed = true;
          break;
        }
        throw new Error("Gemini returned an empty tool response.");
      }

      if (completed) {
        browserDisabledKeyCooldowns.delete(step.idx);
        browserPreferredKeyIndex = step.idx;
        break;
      }
    } catch (err) {
      lastErr = err;
      if (signal?.aborted || emittedAnyEvent) break;
      if (isModelUnavailableError(err)) browserUnavailableModels.set(step.model, Date.now());
      else if (isKeyAuthOrDisabledError(err)) {
        browserDisabledKeyCooldowns.set(step.idx, Date.now());
        requestDisabledKeys.add(step.idx);
      } else if (step.isFallbackModel && isModelWideOverloadError(err)) {
        browserOverloadedFallbacks.set(step.model, Date.now());
      } else if (shouldRotateGeminiKey(err)) {
        browserPairCooldowns.set(`${step.model}:${step.idx}`, Date.now());
      }
      const nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
      if (nextPos === -1) break;
      browserPreferredKeyIndex = attempts[nextPos].idx;
      pos = nextPos - 1;
    }
  }

  if (signal?.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
  if (!completed) throw new Error(formatGeminiError(lastErr, "Browser Gemini tool request failed"));
  return { pausedToolApproval };
}

function pollBackgroundJob(threadId, targetNodeId, jobId, endpointBase = "") {
  const cleanJobId = isValidJobId(jobId) ? String(jobId).trim() : "";
  if (!cleanJobId) return Promise.resolve();
  const base = endpointBase || resolveBackgroundJobEndpointBase() || resolveSiteUrl("api/project/jobs");
  const existing = tutorBgPollMap.get(threadId);
  if (existing) {
    if (existing.jobId === cleanJobId) {
      if (existing.timerId) {
        clearTimeout(existing.timerId);
        existing.timerId = null;
        existing.pollNow?.();
      }
      return existing.promise;
    }
    existing.cancelled = true;
    if (existing.timerId) clearTimeout(existing.timerId);
    tutorBgPollMap.delete(threadId);
  }

  let resolveWait = () => {};
  const promise = new Promise(resolve => {
    resolveWait = resolve;
  });

  const state = {
    cancelled: false,
    timerId: null,
    jobId: cleanJobId,
    endpointBase: base,
    promise,
    pollNow: null,
  };
  tutorBgPollMap.set(threadId, state);

  const pollOnce = async () => {
    if (state.cancelled) {
      resolveWait();
      return;
    }

    try {
      const resp = await edgeRelayAwareFetch(`${base}/${encodeURIComponent(cleanJobId)}`, {
        headers: edgeAuthHeaders(),
      });
      if (state.cancelled) {
        resolveWait();
        return;
      }

      if (resp.status === 404) {
        const latestThreads = loadProjectThreads();
        const th = latestThreads.find(t => t.id === threadId);
        if (th) {
          const applied = applyBackgroundJobToThread(th, targetNodeId, {
            jobId: cleanJobId,
            status: "cancelled",
            text: "Background job expired or server restarted before completion.",
          });
          applied.thread.updatedAt = todayIso();
          replaceThreadInCache(applied.thread);
        }
        tutorBgPollMap.delete(threadId);
        renderTutorSidebar();
        if (getTutorThreadsState().activeId === threadId) renderTutorConversation();
        else renderTutorBatchProgressBar();
        resolveWait();
        return;
      }

      if (!resp.ok) {
        state.timerId = setTimeout(pollOnce, 1400);
        return;
      }

      const snap = await resp.json().catch(() => null);
      if (state.cancelled) {
        resolveWait();
        return;
      }

      if (snap && snap.jobId) {
        const latestThreads = loadProjectThreads();
        const curThread = latestThreads.find(t => t.id === threadId);
        if (!curThread) {
          tutorBgPollMap.delete(threadId);
          resolveWait();
          return;
        }
        const isActive = getTutorThreadsState().activeId === threadId;
        const applied = applyBackgroundJobToThread(curThread, targetNodeId, snap, {
          isThreadActive: isActive,
          endpointBase: base,
        });
        if (applied.modelNode) {
          if (applied.completedCleanly) {
            ingestModelOutputs(applied.thread, applied.modelNode, { finalizeStatus: false });
          }
          if (isActive && Array.isArray(applied.modelNode.sources) && applied.modelNode.sources.length) {
            tutorActiveSources = applied.modelNode.sources;
            renderTutorRetrievedSources({
              includedSources: applied.modelNode.sources,
              estTokens: Math.ceil(applied.modelNode.sources.reduce((acc, s) => acc + String(s.text || "").length, 0) / 4),
            });
          }
        }
        applied.thread.updatedAt = todayIso();
        replaceThreadInCache(applied.thread);
        renderTutorSidebar();
        if (isActive) renderTutorConversation();
        else renderTutorBatchProgressBar();

        if (applied.settled) {
          tutorBgPollMap.delete(threadId);
          renderTutorSidebar();
          if (getTutorThreadsState().activeId === threadId) renderTutorConversation();
          else renderTutorBatchProgressBar();
          if (applied.completedCleanly) {
            await maybeTriggerDeferredBatchSynthesis(applied.thread);
          } else if (
            String(snap.status || "").toLowerCase() === "waiting_approval" &&
            applied.thread?.clarification?.pendingToolAction?.category === "sandbox" &&
            loadSandboxAutoRun()
          ) {
            const pAction = applied.thread.clarification.pendingToolAction;
            const apprId = pAction.approvalId || `bg-${cleanJobId}-${pAction.callId || ""}`;
            if (!sandboxAutoResolvingApprovalIds.has(apprId)) {
              sandboxAutoResolvingApprovalIds.add(apprId);
              void resolveMcpToolApproval(threadId, { approved: true, args: pAction.args }).finally(() => {
                sandboxAutoResolvingApprovalIds.delete(apprId);
              });
            }
          }
          resolveWait();
          return;
        }
      }
    } catch {}

    if (!state.cancelled) {
      state.timerId = setTimeout(pollOnce, 850);
    } else {
      resolveWait();
    }
  };

  state.pollNow = pollOnce;
  void pollOnce();
  return promise;
}

async function cancelBackgroundJob(threadId, opts = {}) {
  const threads = loadProjectThreads();
  const th = threads.find(t => t.id === threadId);
  const pollState = tutorBgPollMap.get(threadId);
  const jobId = pollState?.jobId || th?.bgJobId || "";
  const base = pollState?.endpointBase || resolveBackgroundJobEndpointBase(th?.bgJobEndpoint || "");

  if (pollState) {
    pollState.cancelled = true;
    if (pollState.timerId) clearTimeout(pollState.timerId);
    tutorBgPollMap.delete(threadId);
  }

  if (jobId && base) {
    try {
      await edgeRelayAwareFetch(`${base}/${encodeURIComponent(jobId)}/cancel`, {
        method: "POST",
        headers: edgeAuthHeaders(),
      });
    } catch {}
  }

  if (!opts.skipThreadUpdate && th) {
    const applied = applyBackgroundJobToThread(th, "", {
      jobId,
      status: "cancelled",
      text: "",
    });
    applied.thread.updatedAt = todayIso();
    replaceThreadInCache(applied.thread);
    renderTutorSidebar();
    if (getTutorThreadsState().activeId === threadId) renderTutorConversation();
    else renderTutorBatchProgressBar();
  }
}

function resumePendingBackgroundJobs({ forcePollNow = false } = {}) {
  const threads = loadProjectThreads();
  let found = 0;
  for (const th of threads) {
    const canResume = isThreadBackgroundActive(th) || (isValidJobId(th.bgJobId) && th.bgJobStatus === "waiting_approval");
    if (!canResume) continue;
    found += 1;
    const targetNode = [...(th.nodes || [])].reverse().find(n => n.role === "model" && n.bgJobId === th.bgJobId);
    const endpoint = resolveBackgroundJobEndpointBase(th.bgJobEndpoint || "");
    if (!tutorBgPollMap.has(th.id) || forcePollNow) {
      void pollBackgroundJob(th.id, targetNode?.id || "", th.bgJobId, endpoint);
    }
  }
  return found;
}

async function consumeProjectChatSseStream(resp, {
  modelNode,
  onToolEvent,
  onTraceStep,
  onSourcesAppend,
  onChunk,
} = {}) {
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let pausedToolApproval = null;
  let lastPreviewImage = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() || "";

    for (const rawLn of lines) {
      const ln = rawLn.replace(/\r$/, "");
      if (!ln.startsWith("data:")) continue;
      const jStr = ln.slice(5).trim();
      if (!jStr) continue;
      let obj = null;
      try { obj = JSON.parse(jStr); } catch { continue; }
      if (obj.error) throw new Error(obj.error);
      if (obj.meta && modelNode) {
        if (obj.meta.model) modelNode.modelUsed = obj.meta.model;
        modelNode.fallbackFrom = obj.meta.fallbackFrom || "";
        if (obj.meta.thinkingLevel) {
          modelNode.effectiveThinkingLevel = obj.meta.thinkingLevel;
        }
        if (obj.meta.memoryTainted !== undefined) {
          modelNode.memoryTainted = Boolean(obj.meta.memoryTainted);
        }
        if (obj.meta.taintReason) {
          modelNode.taintReason = String(obj.meta.taintReason).slice(0, 240);
        }
        if (obj.meta.quotaThrottledReason) {
          modelNode.quotaThrottledReason = String(obj.meta.quotaThrottledReason).slice(0, 180);
        }
      }
      if (obj.toolEvent) {
        if (obj.toolEvent.previewImage && isSafePreviewImageDataUrl(obj.toolEvent.previewImage)) {
          lastPreviewImage = obj.toolEvent.previewImage;
        }
        onToolEvent?.(obj.toolEvent);
      }
      if (obj.traceStep) onTraceStep?.(obj.traceStep);
      if (obj.sourcesAppend) onSourcesAppend?.(obj.sourcesAppend);
      if (obj.client_tool_request || obj.toolApproval) {
        pausedToolApproval = obj.client_tool_request || obj.toolApproval;
        if (
          lastPreviewImage &&
          pausedToolApproval.pendingToolAction?.category === "browser" &&
          !pausedToolApproval.pendingToolAction.previewImage
        ) {
          pausedToolApproval = {
            ...pausedToolApproval,
            pendingToolAction: { ...pausedToolApproval.pendingToolAction, previewImage: lastPreviewImage },
          };
        }
      }
      if (obj.chunk) onChunk?.(obj.chunk);
    }
  }
  return { pausedToolApproval };
}

async function resolveMcpToolApproval(threadId, { approved = false, args = undefined } = {}) {
  const threads = loadProjectThreads();
  const thread = threads.find(t => t.id === threadId);
  if (!thread || getRunningThreadIdSet(threads).has(thread.id)) return;
  const clar = thread.clarification || {};
  const pending = clar.pendingToolAction || {};
  const targetNode = [...(thread.nodes || [])].reverse().find(n => n.id === clar.modelNodeId || n.role === "model");
  if (!targetNode) return;

  thread.clarification = null;

  // Browser Key Pool MCP Tool Approval Resume
  if (pending.mode === "browser") {
    const saved = browserApprovalStateMap.get(pending.approvalId);
    browserApprovalStateMap.delete(pending.approvalId);
    if (!saved) {
      targetNode.isStreaming = false;
      targetNode.isError = true;
      targetNode.text = `${targetNode.text || ""}\n\n[MCP Tool Approval]: Approval session expired (page reloaded). Please resend your request.`.trim();
      thread.status = thread.role === "worker" ? "waiting" : "idle";
      replaceThreadInCache(thread);
      renderTutorSidebar();
      renderTutorConversation();
      if (activeMode === "tasks") void refreshTasksData();
      return;
    }

    const ctrl = new AbortController();
    tutorThreadAbortMap.set(thread.id, ctrl);
    thread.status = "running";
    targetNode.isStreaming = true;
    targetNode.isError = false;
    replaceThreadInCache(thread);
    renderTutorSidebar();
    renderTutorConversation();

    let fullText = String(targetNode.text || "").replace(/^Retrieving study sources[\s\S]*$/i, "").replace(/^Waiting for MCP connector approval\.\.\.$/i, "");
    let completedCleanly = false;
    try {
      let execResult;
      const traceKind = saved.actionCategory || classifyToolTraceKind(saved.fc?.name || "");
      if (approved) {
        const checked = validateEditedToolArgs(pending.inputSchema, args ?? pending.args);
        if (!checked.ok) throw new Error(checked.error || "Invalid tool arguments.");
        const dlp = inspectOutboundPayloadDlp(saved.fc?.name || "", checked.args || {});
        if (dlp.blocked) {
          throw new Error(dlp.blockReason);
        }
        execResult = saved.mcpEntry
          ? await executeBrowserMcpToolCall(saved.mcpEntry, checked.args, saved.toolCtx)
          : saved.actionCategory === "workspace"
          ? await executeBrowserWorkspaceToolCall(saved.fc.name, checked.args, saved.toolCtx, { confirmed: true })
          : saved.actionCategory === "sandbox"
          ? await executeSandboxToolCall(saved.fc.name, checked.args, { threadId: thread.id })
          : await executeBrowserWebStepToolCall(checked.args, saved.toolCtx, { approved: true });
        if (saved.actionCategory === "sandbox" && execResult.sandboxRun) {
          sandboxRunRecordByCallId.set(saved.callId, execResult.sandboxRun);
        }
        if (Array.isArray(execResult.addedSources) && execResult.addedSources.length) {
          const merged = mergeToolSources(targetNode.sources || [], execResult.addedSources);
          targetNode.sources = merged.allSources;
          if (getTutorThreadsState().activeId === thread.id) tutorActiveSources = merged.allSources;
        }
        const citesOut = (execResult.addedSources || []).map(s => s.citeKey);
        const stOut = execResult.toolResult?.error ? "error" : "done";
        targetNode.toolCalls = upsertToolCallEvent(targetNode.toolCalls, {
          id: saved.callId,
          name: saved.fc.name,
          args: checked.args,
          status: stOut,
          summary: execResult.summary,
          layerLabel: execResult.layerLabel,
          durationMs: execResult.durationMs,
          addedCiteKeys: citesOut,
        });
        targetNode.traceSteps = appendTraceStep(targetNode.traceSteps, {
          id: saved.callId,
          kind: traceKind,
          name: saved.fc.name,
          slotOrHost: execResult.layerLabel,
          detail: execResult.summary,
          status: stOut,
          durationMs: execResult.durationMs,
          citeKeys: citesOut,
        });
      } else {
        execResult = { toolResult: { denied: true, message: "User denied this tool action." } };
        targetNode.toolCalls = upsertToolCallEvent(targetNode.toolCalls, {
          id: saved.callId,
          name: saved.fc.name,
          args: pending.args,
          status: "denied",
          summary: "Denied by user",
          layerLabel: `${pending.serverName || "Tool"}`,
          durationMs: 0,
        });
        targetNode.traceSteps = appendTraceStep(targetNode.traceSteps, {
          id: saved.callId,
          kind: traceKind,
          name: saved.fc.name,
          slotOrHost: pending.serverName || traceKind,
          detail: "Denied by user",
          status: "denied",
          durationMs: 0,
        });
      }

      const responseParts = [
        ...(saved.responseParts || []),
        {
          functionResponse: {
            ...(saved.fc.id ? { id: saved.fc.id } : {}),
            name: saved.fc.name,
            response: { result: execResult.toolResult },
          },
        },
      ];
      for (const remFc of saved.remainingCalls || []) {
        responseParts.push({
          functionResponse: {
            ...(remFc.id ? { id: remFc.id } : {}),
            name: remFc.name,
            response: { result: { skipped: true, reason: "Paused on prior approval." } },
          },
        });
      }
      const nextContents = [...saved.loopContents, { role: "user", parts: responseParts }];

      const loopRes = await runBrowserGeminiToolLoop({
        keys: saved.keys,
        contents: nextContents,
        systemInstruction: saved.systemInstruction,
        requestedLevel: saved.preferredLevel,
        primaryModel: saved.primaryModel,
        fallbackModels: saved.fallbackModels,
        workerOffset: saved.workerOffset,
        threadId: thread.id,
        threadRole: saved.threadRole,
        topicScope: saved.topicScope,
        defaultIntent: saved.defaultIntent,
        initialSources: saved.toolCtx?.citedSources || [],
        signal: ctrl.signal,
        onMeta: meta => {
          if (meta.model) targetNode.modelUsed = meta.model;
          if (meta.thinkingLevel) targetNode.effectiveThinkingLevel = meta.thinkingLevel;
          if (meta.memoryTainted !== undefined) targetNode.memoryTainted = Boolean(meta.memoryTainted);
          if (meta.taintReason) targetNode.taintReason = String(meta.taintReason).slice(0, 240);
        },
        onToolEvent: evt => {
          targetNode.toolCalls = upsertToolCallEvent(targetNode.toolCalls, evt);
          if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
        },
        onTraceStep: tr => {
          targetNode.traceSteps = appendTraceStep(targetNode.traceSteps, tr);
          if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
        },
        onSourcesAppend: extra => {
          if (!Array.isArray(extra) || !extra.length) return;
          const merged = mergeToolSources(targetNode.sources || [], extra);
          targetNode.sources = merged.allSources;
          if (getTutorThreadsState().activeId === thread.id) tutorActiveSources = merged.allSources;
        },
        onChunk: chunk => {
          fullText += chunk;
          targetNode.text = fullText;
          ingestModelOutputs(thread, targetNode);
          if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
        },
      });

      targetNode.isStreaming = false;
      if (loopRes?.pausedToolApproval) {
        targetNode.text = fullText.trim() || "Waiting for MCP connector approval...";
        thread.status = "waiting";
        thread.clarification = {
          ...loopRes.pausedToolApproval,
          modelNodeId: targetNode.id,
        };
      } else {
        targetNode.text = fullText.trim() || "Tool action completed.";
        ingestModelOutputs(thread, targetNode, { finalizeStatus: true });
        if (thread.role !== "worker") thread.status = "idle";
        completedCleanly = true;
      }
    } catch (err) {
      targetNode.isStreaming = false;
      if (err?.name !== "AbortError") {
        targetNode.isError = true;
        targetNode.text = `${fullText ? `${fullText}\n\n` : ""}${err?.message || "Failed to resume MCP tool call."}`;
        thread.status = thread.role === "worker" ? "waiting" : "idle";
      } else {
        thread.status = "idle";
      }
    } finally {
      tutorThreadAbortMap.delete(thread.id);
      thread.updatedAt = todayIso();
      replaceThreadInCache(thread);
      renderTutorSidebar();
      if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
      else renderTutorBatchProgressBar();
      if (activeMode === "tasks") void refreshTasksData();
    }
    if (completedCleanly) {
      await maybeTriggerDeferredBatchSynthesis(thread);
    }
    return;
  }

  let clientSandboxResult = undefined;
  if ((pending.category === "sandbox" || pending.isClientSandbox) && approved) {
    const execArgs = args && typeof args === "object" && !Array.isArray(args) ? args : (pending.args || {});
    const sbxExec = await executeSandboxToolCall(pending.toolName, execArgs, { threadId: thread.id });
    if (sbxExec.sandboxRun) {
      sandboxRunRecordByCallId.set(pending.callId || sbxExec.sandboxRun.toolName, sbxExec.sandboxRun);
    }
    clientSandboxResult = sbxExec.sandboxRun?.result || sbxExec.toolResult;
    targetNode.toolCalls = upsertToolCallEvent(targetNode.toolCalls, {
      id: pending.callId || makeThreadUid("tc"),
      name: pending.toolName,
      args: execArgs,
      status: clientSandboxResult?.ok ? "done" : "error",
      summary: sbxExec.summary,
      layerLabel: sbxExec.layerLabel,
      durationMs: sbxExec.durationMs,
      addedCiteKeys: [],
    });
    targetNode.traceSteps = appendTraceStep(targetNode.traceSteps, {
      id: pending.callId || makeThreadUid("tr"),
      kind: "sandbox",
      name: pending.toolName,
      slotOrHost: sbxExec.layerLabel,
      detail: sbxExec.summary,
      status: clientSandboxResult?.ok ? "done" : "error",
      durationMs: sbxExec.durationMs,
      citeKeys: [],
    });
  }

  // Background Express or Cloudflare Worker Job Resume
  if (pending.mode !== "sse" && (isValidJobId(pending.jobId) || isValidJobId(thread.bgJobId))) {
    const jobId = pending.jobId || thread.bgJobId;
    const isWorkerRuntime = pending.runtime === "worker" || (edgeWorkspaceUnlocked && Boolean(getEdgeEndpoints()?.jobResolveToolUrl));
    const endpoints = getEdgeEndpoints(thread.bgJobEndpoint || "");
    const resolveUrl = isWorkerRuntime && endpoints?.jobResolveToolUrl
      ? endpoints.jobResolveToolUrl(jobId)
      : resolveSiteUrl(`api/project/jobs/${encodeURIComponent(jobId)}/resolve-tool`);
    const pollBase = isWorkerRuntime && endpoints?.jobsUrl
      ? endpoints.jobsUrl
      : resolveBackgroundJobEndpointBase(thread.bgJobEndpoint || "");

    thread.status = "running";
    thread.bgJobStatus = "running";
    targetNode.isStreaming = true;
    targetNode.isError = false;
    replaceThreadInCache(thread);
    renderTutorSidebar();
    renderTutorConversation();

    try {
      const resp = await edgeRelayAwareFetch(resolveUrl, {
        method: "POST",
        headers: edgeWorkspaceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          approvalId: pending.approvalId || "",
          approved: Boolean(approved),
          args,
          ...(clientSandboxResult ? { sandboxResult: clientSandboxResult } : {}),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `Failed to resolve tool (${resp.status})`);
      await pollBackgroundJob(thread.id, targetNode.id, jobId, pollBase);
    } catch (err) {
      targetNode.isStreaming = false;
      targetNode.isError = true;
      targetNode.text = `${targetNode.text || ""}\n\n[Tool Resume Notice]: ${err?.message || "Failed to resume job."}`.trim();
      thread.status = thread.role === "worker" ? "waiting" : "idle";
      thread.bgJobStatus = "";
      replaceThreadInCache(thread);
      renderTutorSidebar();
      renderTutorConversation();
    }
    return;
  }

  // Express Foreground SSE Resume
  if (!pending.approvalId) return;
  const ctrl = new AbortController();
  tutorThreadAbortMap.set(thread.id, ctrl);
  thread.status = "running";
  targetNode.isStreaming = true;
  targetNode.isError = false;
  replaceThreadInCache(thread);
  renderTutorSidebar();
  renderTutorConversation();

  let fullText = String(targetNode.text || "").replace(/^Retrieving study sources[\s\S]*$/i, "");
  let completedCleanly = false;
  try {
    const resp = await fetch(resolveSiteUrl("api/project/chat/resume-tool"), {
      method: "POST",
      headers: withWorkspaceHeaders({ "Content-Type": "application/json" }),
      signal: ctrl.signal,
      body: JSON.stringify({
        approvalId: pending.approvalId,
        approved: Boolean(approved),
        args,
        ...(clientSandboxResult ? { sandboxResult: clientSandboxResult } : {}),
      }),
    });
    if (!resp.ok) {
      const errJson = await resp.json().catch(() => ({}));
      throw new Error(errJson.error || `Server returned HTTP ${resp.status}`);
    }
    const { pausedToolApproval } = await consumeProjectChatSseStream(resp, {
      modelNode: targetNode,
      onToolEvent: evt => {
        targetNode.toolCalls = upsertToolCallEvent(targetNode.toolCalls, evt);
        if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
      },
      onTraceStep: tr => {
        targetNode.traceSteps = appendTraceStep(targetNode.traceSteps, tr);
        if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
      },
      onSourcesAppend: extra => {
        if (!Array.isArray(extra) || !extra.length) return;
        const merged = mergeToolSources(targetNode.sources || [], extra);
        targetNode.sources = merged.allSources;
        if (getTutorThreadsState().activeId === thread.id) {
          tutorActiveSources = merged.allSources;
          renderTutorConversation();
        }
      },
      onChunk: chunk => {
        fullText += chunk;
        targetNode.text = fullText;
        ingestModelOutputs(thread, targetNode);
        if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
      },
    });

    targetNode.isStreaming = false;
    if (pausedToolApproval?.pendingToolAction) {
      targetNode.text = fullText.trim() || targetNode.text;
      thread.status = "waiting";
      thread.clarification = {
        ...pausedToolApproval,
        modelNodeId: targetNode.id,
        pendingToolAction: { ...pausedToolApproval.pendingToolAction, mode: "sse" },
      };
      if (pausedToolApproval.pendingToolAction.category === "sandbox" && loadSandboxAutoRun()) {
        tutorThreadAbortMap.delete(thread.id);
        replaceThreadInCache(thread);
        void resolveMcpToolApproval(thread.id, { approved: true, args: pausedToolApproval.pendingToolAction.args });
        return;
      }
    } else {
      targetNode.text = fullText.trim() || "Tool action completed.";
      ingestModelOutputs(thread, targetNode, { finalizeStatus: true });
      if (thread.role !== "worker") thread.status = "idle";
      completedCleanly = true;
    }
  } catch (err) {
    targetNode.isStreaming = false;
    if (err?.name !== "AbortError") {
      targetNode.isError = true;
      targetNode.text = `${fullText ? `${fullText}\n\n` : ""}${err?.message || "Failed to resume tool call."}`;
      thread.status = thread.role === "worker" ? "waiting" : "idle";
    } else {
      thread.status = "idle";
    }
  } finally {
    tutorThreadAbortMap.delete(thread.id);
    thread.updatedAt = todayIso();
    replaceThreadInCache(thread);
    renderTutorSidebar();
    if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
    else renderTutorBatchProgressBar();
  }
  if (completedCleanly) {
    await maybeTriggerDeferredBatchSynthesis(thread);
  }
}

async function executeThreadTurn(threadId, opts = {}) {
  if (tutorThreadAbortMap.has(threadId) || tutorBgPollMap.has(threadId)) return;
  const threads = loadProjectThreads();
  let thread = threads.find(t => t.id === threadId);
  if (!thread) return;

  const question = String(opts.userText || "").trim();
  if (!question) return;

  const topicScope = opts.topicScopeOverride !== undefined
    ? opts.topicScopeOverride
    : (thread.topicScope || document.getElementById("tutorTopicScope")?.value || "");
  const preferArtifact = opts.preferArtifactOverride !== undefined
    ? Boolean(opts.preferArtifactOverride)
    : Boolean(document.getElementById("tutorArtifactModeCheck")?.checked);
  const enableToolsCheckbox = document.getElementById("tutorToolsCheck");
  const enableTools = enableToolsCheckbox ? Boolean(enableToolsCheckbox.checked) : true;
  const wantBackground = opts.backgroundOverride !== undefined
    ? Boolean(opts.backgroundOverride)
    : Boolean(tutorBgMode);
  const activeRoleKey = thread.role === "coordinator" ? "coordinator" : "worker";
  const headerDepthOverride = document.getElementById("tutorDepthSelect")?.value;
  const roleRoute = resolveRoleExecutionRoute(
    loadRoleRouting(),
    activeRoleKey,
    headerDepthOverride ? { thinkingLevel: headerDepthOverride } : {}
  );
  const thinkingLevel = roleRoute.thinkingLevel;
  const instructions = loadProjectInstructions();
  const projectMemory = loadProjectMemory();

  if (thread.role === "worker" && !getActiveThreadNodes(thread).length) {
    thread.title = opts.titleOverride || (question.slice(0, 44) + (question.length > 44 ? "…" : ""));
  }
  if (topicScope) thread.topicScope = topicScope;

  const retrievalQuery = opts.groundingHint ? `${question}\nFocus anchors: ${opts.groundingHint}` : question;
  const retrievalIntent = opts.retrievalIntentOverride || resolveActiveTutorRetrievalIntent(thread);
  const retrievalOutcome = opts.outcomeFilterOverride !== undefined ? opts.outcomeFilterOverride : tutorSeedRetrievalMeta.outcomeFilter;

  const packed = await tutorDynamicController.ensureReadyForSubmit(retrievalQuery, {
    topicScope,
    pinSig: getTutorPinSignature(),
    intent: retrievalIntent,
    outcomeFilter: retrievalOutcome,
  });
  tutorSeedRetrievalMeta = { intent: "", outcomeFilter: "" };
  const { activeId } = getTutorThreadsState();
  if (thread.id === activeId) {
    tutorActiveSources = packed.includedSources;
    renderTutorRetrievedSources(packed);
  }

  const packedCiteSources = packed.includedSources.map(serializeSourceForPayload);

  let turnResult;
  if (opts.mode === "edit" && opts.targetNodeId) {
    turnResult = branchFromUserNode(thread, opts.targetNodeId, question, {
      modelText: wantBackground ? "Submitting background job..." : "Retrieving study sources & generating branch...",
      sources: packedCiteSources,
      isStreaming: true,
    });
  } else if (opts.mode === "retry" && opts.targetNodeId) {
    turnResult = retryFromModelNode(thread, opts.targetNodeId, {
      modelText: wantBackground ? "Submitting background branch job..." : "Regenerating alternate branch...",
      sources: packedCiteSources,
      isStreaming: true,
    });
    if (!turnResult) return;
  } else {
    turnResult = appendTurnPairToThread(thread, {
      userText: question,
      modelText: wantBackground ? "Submitting background job..." : "Retrieving study sources & generating...",
      sources: packedCiteSources,
      isStreaming: true,
    });
  }

  thread = turnResult.thread;
  const modelNode = turnResult.modelNode;
  thread.status = "running";
  thread.unread = false;
  thread.updatedAt = todayIso();
  replaceThreadInCache(thread);

  const fallbackPrompt = buildGroundedPromptExport({
    instructions,
    projectMemory,
    sources: packed.includedSources,
    conflicts: packed.conflicts,
    question,
  });

  const ctrl = new AbortController();
  tutorThreadAbortMap.set(thread.id, ctrl);
  renderTutorSidebar();
  if (getTutorThreadsState().activeId === thread.id) {
    renderTutorConversation();
  }

  const historyMessages = getActiveThreadNodes(thread)
    .filter(m => m.id !== modelNode.id && !m.isStreaming && !m.isError)
    .map(m => ({ role: m.role, text: m.text }));
  while (historyMessages.length && historyMessages[historyMessages.length - 1].role === "model") {
    historyMessages.pop();
  }

  const useWorkerTools = enableTools && thread.role !== "side";

  if (wantBackground) {
    if (!serverProjectHealth.checked) await checkServerProjectHealth();
    const configuredRelay = loadEdgeRelayUrl();
    const bgBase = resolveBackgroundJobEndpointBase(configuredRelay);
    try {
      if (!bgBase) {
        throw new Error("Background mode requires Server Gemini AI or an Edge Background Relay URL in Model Routing.");
      }
      const resp = await edgeRelayAwareFetch(bgBase, {
        method: "POST",
        headers: edgeWorkspaceHeaders({ "Content-Type": "application/json" }),
        signal: ctrl.signal,
        body: JSON.stringify({
          kind: "chat",
          threadId: thread.id,
          domainPackId: getActiveDomainPack().id,
          clientJobId: makeThreadUid("job"),
          messages: historyMessages,
          instructions,
          projectMemory,
          threadRole: thread.role,
          topicScope: thread.topicScope || "",
          filterEnabled: resolveRoleExecutionRoute(loadRoleRouting(), "filter").enabled,
          enableTools: useWorkerTools,
          workerIndex: Number.isInteger(opts.workerIndex) ? opts.workerIndex : 0,
          sources: packedCiteSources,
          preferArtifact,
          primaryModel: roleRoute.primaryModel,
          fallbackModels: roleRoute.fallbackModels,
          thinkingLevel,
          sandboxMode: loadSandboxMode(),
          sandboxAutoRun: loadSandboxAutoRun(),
          sandboxHasOpenTab: true,
          maxRounds: 16,
        }),
      });
      const jobData = await resp.json().catch(() => ({}));
      if (!resp.ok || !isValidJobId(jobData.jobId)) {
        throw new Error(jobData.error || `Background server returned HTTP ${resp.status}`);
      }

      tutorThreadAbortMap.delete(thread.id);
      thread.bgJobId = jobData.jobId;
      thread.bgJobEndpoint = configuredRelay;
      thread.bgJobStatus = "running";
      thread.status = "running";
      modelNode.bgJobId = jobData.jobId;
      modelNode.text = jobData.text || "Running in background (safe to reload or close tab)...";
      thread.updatedAt = todayIso();
      replaceThreadInCache(thread);
      renderTutorSidebar();
      if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
      else renderTutorBatchProgressBar();

      await pollBackgroundJob(thread.id, modelNode.id, jobData.jobId, bgBase);
      return;
    } catch (err) {
      tutorThreadAbortMap.delete(thread.id);
      if (err?.name === "AbortError") {
        modelNode.isStreaming = false;
        modelNode.text = "Background submission cancelled.";
        thread.status = "idle";
      } else {
        modelNode.isStreaming = false;
        modelNode.isError = true;
        modelNode.fallbackPrompt = fallbackPrompt;
        modelNode.text = `${err?.message || "Unable to start background job."} Use "Copy Grounded Prompt" or "Paste External Reply" below.`;
        thread.status = thread.role === "worker" ? "waiting" : "idle";
      }
      thread.bgJobId = "";
      thread.bgJobStatus = "";
      thread.bgJobEndpoint = "";
      delete modelNode.bgJobId;
      thread.updatedAt = todayIso();
      replaceThreadInCache(thread);
      renderTutorSidebar();
      if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
      else renderTutorBatchProgressBar();
      return;
    }
  }

  let completedCleanly = false;
  try {
    let fullText = "";
    const applyChunk = chunk => {
      fullText += chunk;
      modelNode.text = fullText;
      ingestModelOutputs(thread, modelNode);
      if (getTutorThreadsState().activeId === thread.id) {
        renderTutorConversation();
      }
    };

    const applyToolEvent = evt => {
      if (!evt) return;
      modelNode.toolCalls = upsertToolCallEvent(modelNode.toolCalls, evt);
      if (getTutorThreadsState().activeId === thread.id) {
        renderTutorConversation();
      }
    };

    const applyTraceStep = tr => {
      if (!tr) return;
      modelNode.traceSteps = appendTraceStep(modelNode.traceSteps, tr);
      if (getTutorThreadsState().activeId === thread.id) {
        renderTutorConversation();
      }
    };

    const applySourcesAppend = extraSources => {
      if (!Array.isArray(extraSources) || !extraSources.length) return;
      const merged = mergeToolSources(modelNode.sources || packedCiteSources, extraSources);
      modelNode.sources = merged.allSources;
      if (getTutorThreadsState().activeId === thread.id) {
        tutorActiveSources = merged.allSources;
        renderTutorRetrievedSources({
          includedSources: merged.allSources,
          estTokens: Math.ceil(merged.allSources.reduce((acc, s) => acc + String(s.text || "").length, 0) / 4),
        });
        renderTutorConversation();
      }
    };

    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      const systemInstruction = buildBrowserTutorSystemPrompt({
        instructions,
        projectMemory,
        threadRole: thread.role,
        sources: packed.includedSources,
        conflicts: packed.conflicts,
        preferArtifact,
        toolsEnabled: useWorkerTools,
      });
      const apiContents = historyMessages.map(m => ({
        role: m.role === "model" ? "model" : "user",
        parts: [{ text: m.text }],
      }));

      if (useWorkerTools) {
        const browserLoopRes = await runBrowserGeminiToolLoop({
          keys: browserKeys,
          contents: apiContents,
          systemInstruction,
          requestedLevel: thinkingLevel,
          primaryModel: roleRoute.primaryModel,
          fallbackModels: roleRoute.fallbackModels,
          workerOffset: Number.isInteger(opts.workerIndex) ? opts.workerIndex : 0,
          threadId: thread.id,
          threadRole: thread.role,
          topicScope: thread.topicScope || "",
          defaultIntent: thread.role === "coordinator" ? "synth_verify" : "tutor",
          initialSources: packedCiteSources,
          signal: ctrl.signal,
          onMeta: meta => {
            if (meta.model) modelNode.modelUsed = meta.model;
            if (meta.thinkingLevel) modelNode.effectiveThinkingLevel = meta.thinkingLevel;
            if (meta.memoryTainted !== undefined) modelNode.memoryTainted = Boolean(meta.memoryTainted);
            if (meta.taintReason) modelNode.taintReason = String(meta.taintReason).slice(0, 240);
          },
          onToolEvent: applyToolEvent,
          onTraceStep: applyTraceStep,
          onSourcesAppend: applySourcesAppend,
          onChunk: applyChunk,
        });
        if (browserLoopRes?.pausedToolApproval) {
          modelNode.text = fullText.trim() || "Waiting for tool approval...";
          modelNode.isStreaming = false;
          thread.status = "waiting";
          thread.clarification = {
            ...browserLoopRes.pausedToolApproval,
            modelNodeId: modelNode.id,
          };
          tutorThreadAbortMap.delete(thread.id);
          thread.updatedAt = todayIso();
          replaceThreadInCache(thread);
          renderTutorSidebar();
          if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
          else renderTutorBatchProgressBar();
          if (activeMode === "tasks") void refreshTasksData();
          return;
        }
      } else {
        await streamBrowserGeminiChat({
          keys: browserKeys,
          contents: apiContents,
          systemInstruction,
          requestedLevel: thinkingLevel,
          primaryModel: roleRoute.primaryModel,
          fallbackModels: roleRoute.fallbackModels,
          workerOffset: Number.isInteger(opts.workerIndex) ? opts.workerIndex : 0,
          signal: ctrl.signal,
          onMeta: meta => {
            if (meta.model) modelNode.modelUsed = meta.model;
            if (meta.thinkingLevel) modelNode.effectiveThinkingLevel = meta.thinkingLevel;
          },
          onChunk: applyChunk,
        });
      }
    } else {
      const resp = await fetch(resolveSiteUrl("api/project/chat"), {
        method: "POST",
        headers: withWorkspaceHeaders({ "Content-Type": "application/json" }),
        signal: ctrl.signal,
        body: JSON.stringify({
          domainPackId: getActiveDomainPack().id,
          messages: historyMessages,
          instructions,
          projectMemory,
          threadRole: thread.role,
          topicScope: thread.topicScope || "",
          filterEnabled: resolveRoleExecutionRoute(loadRoleRouting(), "filter").enabled,
          enableTools: useWorkerTools,
          workerIndex: Number.isInteger(opts.workerIndex) ? opts.workerIndex : 0,
          sources: packedCiteSources,
          preferArtifact,
          primaryModel: roleRoute.primaryModel,
          fallbackModels: roleRoute.fallbackModels,
          thinkingLevel,
          sandboxMode: loadSandboxMode(),
          sandboxAutoRun: loadSandboxAutoRun(),
          sandboxHasOpenTab: true,
          maxRounds: 12,
        }),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Server returned HTTP ${resp.status}`);
      }

      const { pausedToolApproval } = await consumeProjectChatSseStream(resp, {
        modelNode,
        onToolEvent: applyToolEvent,
        onTraceStep: applyTraceStep,
        onSourcesAppend: applySourcesAppend,
        onChunk: applyChunk,
      });

      if (pausedToolApproval?.pendingToolAction) {
        modelNode.text = fullText.trim() || (pausedToolApproval.pendingToolAction.category === "sandbox" ? "Running browser sandbox check..." : "Waiting for MCP connector approval...");
        modelNode.isStreaming = false;
        thread.status = "waiting";
        thread.clarification = {
          ...pausedToolApproval,
          modelNodeId: modelNode.id,
          pendingToolAction: { ...pausedToolApproval.pendingToolAction, mode: "sse" },
        };
        tutorThreadAbortMap.delete(thread.id);
        thread.updatedAt = todayIso();
        replaceThreadInCache(thread);
        if (pausedToolApproval.pendingToolAction.category === "sandbox" && loadSandboxAutoRun()) {
          void resolveMcpToolApproval(thread.id, { approved: true, args: pausedToolApproval.pendingToolAction.args });
          return;
        }
        renderTutorSidebar();
        if (getTutorThreadsState().activeId === thread.id) renderTutorConversation();
        else renderTutorBatchProgressBar();
        return;
      }
    }

    modelNode.text = fullText.trim() || "No response text received.";
    modelNode.isStreaming = false;
    ingestModelOutputs(thread, modelNode, { finalizeStatus: true });
    if (thread.role !== "worker") thread.status = "idle";
    if (thread.role === "worker" && getTutorThreadsState().activeId !== thread.id) {
      thread.unread = true;
    }
    completedCleanly = true;
  } catch (err) {
    if (err?.name === "AbortError") {
      modelNode.isStreaming = false;
      if (!modelNode.text || modelNode.text.includes("Retrieving study sources")) {
        modelNode.text = "Generation stopped.";
      }
      thread.status = "idle";
    } else {
      modelNode.isStreaming = false;
      modelNode.isError = true;
      modelNode.fallbackPrompt = fallbackPrompt;
      modelNode.text = `${err?.message || "Unable to reach /api/project/chat"}. Use "Copy Grounded Prompt" or "Paste External Reply" below.`;
      thread.status = thread.role === "worker" ? "waiting" : "idle";
    }
  } finally {
    tutorThreadAbortMap.delete(thread.id);
    thread.updatedAt = todayIso();
    replaceThreadInCache(thread);
    renderTutorSidebar();
    if (getTutorThreadsState().activeId === thread.id) {
      renderTutorConversation();
    } else {
      renderTutorBatchProgressBar();
    }
  }
  if (completedCleanly) {
    await maybeTriggerDeferredBatchSynthesis(thread);
  }
}

function maybeTriggerDeferredBatchSynthesis(settledWorker) {
  if (!settledWorker || settledWorker.role === "coordinator" || settledWorker.status !== "ready_review") {
    return Promise.resolve();
  }
  if (!settledWorker.pendingAutoSynth || !settledWorker.batchId) {
    return Promise.resolve();
  }
  const threads = loadProjectThreads();
  const progress = summarizeBatchProgress(threads, getRunningThreadIdSet(threads), settledWorker.batchId);
  if (progress.total > 0 && progress.running === 0 && progress.waiting === 0) {
    const workerIds = progress.workers.map(w => w.id);
    threads.forEach(t => {
      if (t.batchId === settledWorker.batchId) t.pendingAutoSynth = false;
    });
    saveProjectThreads(threads);
    return runCoordinatorSynthesis({
      batchId: settledWorker.batchId,
      goal: settledWorker.batchGoal || "",
      workerIds,
    });
  }
  return Promise.resolve();
}

async function submitWorkerSteerOrClarification(workerId, rawDirective, { focusWorker = true } = {}) {
  const directiveText = String(rawDirective || "").trim();
  if (!directiveText) return;
  const threads = loadProjectThreads();
  const worker = threads.find(t => t.id === workerId && t.role !== "coordinator");
  if (!worker || getRunningThreadIdSet(threads).has(worker.id)) return;

  const isWaiting = worker.status === "waiting";
  const promptText = buildWorkerSteerDirective({
    workerThread: worker,
    directiveText,
  });
  if (worker.clarification) {
    worker.clarification = {
      ...worker.clarification,
      resolvedAnswer: directiveText,
    };
  }
  tutorSteerOpen = false;
  saveProjectThreads(threads, focusWorker ? worker.id : undefined);
  await executeThreadTurn(worker.id, {
    userText: promptText,
    mode: "append",
    titleOverride: isWaiting ? worker.title : undefined,
  });
}

async function runCoordinatorSynthesis({ batchId = "", goal = "", workerIds = [], focus = "", targetModelNodeId = "" } = {}) {
  const threads = loadProjectThreads();
  let coord = threads.find(t => t.role === "coordinator") || threads[0];
  if (!coord || getRunningThreadIdSet(threads).has(coord.id)) return;

  const workers = threads.filter(t => t.role !== "coordinator");
  if (!workers.length) return;

  const activePack = getActiveDomainPack();
  const instructions = loadProjectInstructions();
  const projectMemory = loadProjectMemory();
  let synth = buildSynthesisContext({
    threads,
    batchId,
    goal,
    workerIds,
    focus,
    journey: DATA.journey || null,
    semanticClusters: DATA.semantic_clusters || [],
    masteryDocs: DATA.mastery_docs || [],
    projectMemory,
    instructions,
    activePack,
  });
  if (!synth.workerCount) return;

  saveProjectThreads(threads, coord.id);

  const synthUserText = focus
    ? `/synthesize ${focus}`
    : `/synthesize ${synth.workerCount} worker${synth.workerCount === 1 ? "" : "s"}${synth.goal ? ` — ${synth.goal.slice(0, 90)}` : ""}`;

  const wantBackground = Boolean(tutorBgMode);
  const enableToolsCheckbox = document.getElementById("tutorToolsCheck");
  const useCoordTools = enableToolsCheckbox ? Boolean(enableToolsCheckbox.checked) : true;
  const filterEnabled = resolveRoleExecutionRoute(loadRoleRouting(), "filter").enabled;
  const initialSynthSources = (synth.includedSources || []).map(serializeSourceForPayload);

  let turnResult = null;
  if (targetModelNodeId) {
    turnResult = retryFromModelNode(coord, targetModelNodeId, {
      modelText: wantBackground
        ? `Submitting background synthesis across ${synth.workerCount} worker outputs...`
        : `Synthesizing ${synth.workerCount} parallel worker outputs & verifying against 5-layer KB...`,
      sources: initialSynthSources,
      isStreaming: true,
    });
  }
  if (!turnResult) {
    turnResult = appendTurnPairToThread(coord, {
      userText: synthUserText,
      modelText: wantBackground
        ? `Submitting background synthesis across ${synth.workerCount} worker outputs...`
        : `Synthesizing ${synth.workerCount} parallel worker outputs & verifying against 5-layer KB...`,
      sources: initialSynthSources,
      isStreaming: true,
    });
  }

  coord = turnResult.thread;
  const modelNode = turnResult.modelNode;
  modelNode.isSynthesis = true;
  modelNode.synthBatchId = batchId || activeSynthBatchId || "";
  modelNode.synthWorkerIds = synth.workerIds;
  modelNode.synthGoal = synth.goal;
  modelNode.synthTrackTags = synth.trackTags;

  coord.status = "running";
  coord.unread = false;
  coord.updatedAt = todayIso();
  replaceThreadInCache(coord);

  const ctrl = new AbortController();
  tutorThreadAbortMap.set(coord.id, ctrl);
  renderTutorSidebar();
  renderTutorConversation();

  const coordRoute = resolveRoleExecutionRoute(loadRoleRouting(), "coordinator");
  const thinkingLevel = coordRoute.thinkingLevel;
  const preferArtifact = Boolean(document.getElementById("tutorArtifactModeCheck")?.checked);

  // Run fresh synth_verify KB retrieval so synthesis resolves worker claims against full 5-layer KB evidence
  try {
    const synthQuery = buildSynthesisVerificationQuery({
      goal: synth.goal,
      focus,
      threads,
      batchId,
      workerIds: synth.workerIds,
    });
    if (synthQuery && !ctrl.signal.aborted) {
      const verifyPacked = await retrieveProjectSources(synthQuery, "", {
        intent: "synth_verify",
        includePinned: false,
        mode: "hybrid",
        signal: ctrl.signal,
      }).catch(err => {
        if (err?.name === "AbortError" || ctrl.signal.aborted) throw err;
        return null;
      });
      if (verifyPacked && (verifyPacked.includedSources?.length || verifyPacked.conflicts?.length)) {
        synth = buildSynthesisContext({
          threads,
          batchId,
          goal,
          workerIds,
          focus,
          journey: DATA.journey || null,
          semanticClusters: DATA.semantic_clusters || [],
          masteryDocs: DATA.mastery_docs || [],
          retrievalSources: verifyPacked.includedSources || [],
          externalConflicts: verifyPacked.conflicts || [],
          retrievalQuery: synthQuery,
          projectMemory,
          instructions,
          activePack,
        });
      }
    }
  } catch (err) {
    if (err?.name === "AbortError" || ctrl.signal.aborted) {
      modelNode.isStreaming = false;
      modelNode.text = "Synthesis stopped.";
      coord.status = "idle";
      tutorThreadAbortMap.delete(coord.id);
      coord.updatedAt = todayIso();
      replaceThreadInCache(coord);
      renderTutorSidebar();
      renderTutorConversation();
      return;
    }
  }

  const packedSynthSources = (synth.includedSources || []).map(serializeSourceForPayload);
  modelNode.sources = packedSynthSources;
  if (getTutorThreadsState().activeId === coord.id && packedSynthSources.length) {
    tutorActiveSources = packedSynthSources;
    renderTutorRetrievedSources({
      includedSources: packedSynthSources,
      conflicts: synth.conflicts || [],
      estTokens: Math.ceil(packedSynthSources.reduce((acc, s) => acc + String(s.text || "").length, 0) / 4),
    });
  }

  if (wantBackground) {
    if (!serverProjectHealth.checked) await checkServerProjectHealth();
    const configuredRelay = loadEdgeRelayUrl();
    const bgBase = resolveBackgroundJobEndpointBase(configuredRelay);
    try {
      if (!bgBase) {
        throw new Error("Background synthesis requires Server Gemini AI or an Edge Background Relay URL in Model Routing.");
      }
      const resp = await edgeRelayAwareFetch(bgBase, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        signal: ctrl.signal,
        body: JSON.stringify({
          kind: "synthesize",
          threadId: coord.id,
          threadRole: "coordinator",
          domainPackId: activePack.id,
          clientJobId: makeThreadUid("job"),
          promptText: synth.promptText,
          instructions,
          projectMemory,
          filterEnabled,
          enableTools: useCoordTools,
          sources: packedSynthSources,
          preferArtifact,
          primaryModel: coordRoute.primaryModel,
          fallbackModels: coordRoute.fallbackModels,
          thinkingLevel,
        }),
      });
      const jobData = await resp.json().catch(() => ({}));
      if (!resp.ok || !isValidJobId(jobData.jobId)) {
        throw new Error(jobData.error || `Background server returned HTTP ${resp.status}`);
      }

      tutorThreadAbortMap.delete(coord.id);
      coord.bgJobId = jobData.jobId;
      coord.bgJobEndpoint = configuredRelay;
      coord.bgJobStatus = "running";
      coord.status = "running";
      modelNode.bgJobId = jobData.jobId;
      modelNode.text = jobData.text || "Synthesizing in background (safe to reload or close tab)...";
      coord.updatedAt = todayIso();
      replaceThreadInCache(coord);
      renderTutorSidebar();
      renderTutorConversation();
      await pollBackgroundJob(coord.id, modelNode.id, jobData.jobId, bgBase);
      return;
    } catch (err) {
      tutorThreadAbortMap.delete(coord.id);
      if (err?.name === "AbortError") {
        modelNode.isStreaming = false;
        modelNode.text = "Synthesis stopped.";
      } else {
        modelNode.isStreaming = false;
        modelNode.isError = true;
        modelNode.fallbackPrompt = synth.fallbackPrompt;
        modelNode.text = `${err?.message || "Unable to start background synthesis."} Use "Copy Grounded Prompt" or "Paste External Reply" below.`;
      }
      coord.status = "idle";
      coord.bgJobId = "";
      coord.bgJobStatus = "";
      coord.bgJobEndpoint = "";
      delete modelNode.bgJobId;
      coord.updatedAt = todayIso();
      replaceThreadInCache(coord);
      renderTutorSidebar();
      if (getTutorThreadsState().activeId === coord.id) renderTutorConversation();
      else renderTutorBatchProgressBar();
      return;
    }
  }

  try {
    let fullText = "";
    const applyChunk = chunk => {
      fullText += chunk;
      modelNode.text = fullText;
      ingestModelOutputs(coord, modelNode);
      if (getTutorThreadsState().activeId === coord.id) {
        renderTutorConversation();
      }
    };
    const applyToolEvent = evt => {
      if (!evt) return;
      modelNode.toolCalls = upsertToolCallEvent(modelNode.toolCalls, evt);
      if (getTutorThreadsState().activeId === coord.id) {
        renderTutorConversation();
      }
    };
    const applySourcesAppend = extraSources => {
      if (!Array.isArray(extraSources) || !extraSources.length) return;
      const merged = mergeToolSources(modelNode.sources || packedSynthSources, extraSources);
      modelNode.sources = merged.allSources;
      if (getTutorThreadsState().activeId === coord.id) {
        tutorActiveSources = merged.allSources;
        renderTutorRetrievedSources({
          includedSources: merged.allSources,
          conflicts: synth.conflicts || [],
          estTokens: Math.ceil(merged.allSources.reduce((acc, s) => acc + String(s.text || "").length, 0) / 4),
        });
        renderTutorConversation();
      }
    };

    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      const systemInstruction = [
        `You are the Chief-of-Staff Project Coordinator for the ${activePack.name} workspace.`,
        "Multiple parallel worker threads have finished executing sub-tasks. Your job is Two-Way Coordinator Synthesis:",
        "1. Synthesize the combined findings across all workers into one clear, structured executive brief (avoid repeating raw fluff), citing verified evidence with [S1]/[S2].",
        "2. Cross-reference worker outputs against any Weak Areas / Priority Radar, Semantic Cluster Links, L1 Topic Mastery anchors, and Retrieved KB Evidence provided.",
        "3. Explicitly resolve any Cross-Source Conflicts or call out gaps/stalled workers so the user knows what still needs attention.",
        "4. End with a prioritized 1-2-3 Next Action Plan.",
        "5. Optionally emit <kb-memory>- 1-line cross-thread insight</kb-memory> for reusable takeaways, and preserve/summarize key [TRACK | ...] items if gaps were flagged.",
        preferArtifact
          ? '6. When a combined comparison table or consolidated reference sheet adds clear value, wrap it in <kb-artifact title="Consolidated Workspace Brief" type="markdown|table">...</kb-artifact>.'
          : "6. Keep the synthesis crisp in conversational markdown unless a consolidated <kb-artifact> table clearly improves revision.",
        useCoordTools ? `\n${buildToolInstructionsSection("coordinator", { activePack })}` : "",
        instructions.trim() ? `\n### Project Instructions\n${instructions.trim()}` : "",
        projectMemory.trim() ? `\n### Shared Project Memory\n${projectMemory.trim()}` : "",
      ].filter(Boolean).join("\n");

      if (useCoordTools) {
        await runBrowserGeminiToolLoop({
          keys: browserKeys,
          contents: [{ role: "user", parts: [{ text: synth.promptText }] }],
          systemInstruction,
          requestedLevel: thinkingLevel,
          primaryModel: coordRoute.primaryModel,
          fallbackModels: coordRoute.fallbackModels,
          threadId: coord.id,
          defaultIntent: "synth_verify",
          initialSources: packedSynthSources,
          signal: ctrl.signal,
          onMeta: meta => {
            if (meta.model) modelNode.modelUsed = meta.model;
            if (meta.thinkingLevel) modelNode.effectiveThinkingLevel = meta.thinkingLevel;
          },
          onToolEvent: applyToolEvent,
          onSourcesAppend: applySourcesAppend,
          onChunk: applyChunk,
        });
      } else {
        await streamBrowserGeminiChat({
          keys: browserKeys,
          contents: [{ role: "user", parts: [{ text: synth.promptText }] }],
          systemInstruction,
          requestedLevel: thinkingLevel,
          primaryModel: coordRoute.primaryModel,
          fallbackModels: coordRoute.fallbackModels,
          signal: ctrl.signal,
          onMeta: meta => {
            if (meta.model) modelNode.modelUsed = meta.model;
            if (meta.thinkingLevel) modelNode.effectiveThinkingLevel = meta.thinkingLevel;
          },
          onChunk: applyChunk,
        });
      }
    } else {
      const resp = await fetch(resolveSiteUrl("api/project/synthesize"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          domainPackId: activePack.id,
          promptText: synth.promptText,
          instructions,
          projectMemory,
          preferArtifact,
          enableTools: useCoordTools,
          filterEnabled,
          sources: packedSynthSources,
          primaryModel: coordRoute.primaryModel,
          fallbackModels: coordRoute.fallbackModels,
          thinkingLevel,
        }),
      });
      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Server returned HTTP ${resp.status}`);
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const rawLn of lines) {
          const ln = rawLn.replace(/\r$/, "");
          if (!ln.startsWith("data:")) continue;
          const jStr = ln.slice(5).trim();
          if (!jStr) continue;
          let obj = null;
          try { obj = JSON.parse(jStr); } catch { continue; }
          if (obj.error) throw new Error(obj.error);
          if (obj.meta) {
            if (obj.meta.model) modelNode.modelUsed = obj.meta.model;
            modelNode.fallbackFrom = obj.meta.fallbackFrom || "";
            if (obj.meta.thinkingLevel) modelNode.effectiveThinkingLevel = obj.meta.thinkingLevel;
          }
          if (obj.toolEvent) applyToolEvent(obj.toolEvent);
          if (obj.sourcesAppend) applySourcesAppend(obj.sourcesAppend);
          if (obj.chunk) applyChunk(obj.chunk);
        }
      }
    }

    modelNode.text = fullText.trim() || "No synthesis output received.";
    modelNode.isStreaming = false;
    ingestModelOutputs(coord, modelNode);
    coord.status = "idle";
  } catch (err) {
    if (err?.name === "AbortError") {
      modelNode.isStreaming = false;
      if (!modelNode.text || modelNode.text.startsWith("Synthesizing ")) {
        modelNode.text = "Synthesis stopped.";
      }
      coord.status = "idle";
    } else {
      modelNode.isStreaming = false;
      modelNode.isError = true;
      modelNode.fallbackPrompt = synth.fallbackPrompt;
      modelNode.text = `${err?.message || "Unable to reach /api/project/synthesize"}. Use "Copy Grounded Prompt" or "Paste External Reply" below.`;
      coord.status = "idle";
    }
  } finally {
    tutorThreadAbortMap.delete(coord.id);
    coord.updatedAt = todayIso();
    replaceThreadInCache(coord);
    renderTutorSidebar();
    if (getTutorThreadsState().activeId === coord.id) {
      renderTutorConversation();
    }
  }
}

async function launchWorkerTasks(tasks, coordinatorThreadId, opts = {}) {
  const threads = loadProjectThreads();
  const batchId = opts.batchId || makeThreadUid("batch");
  const batchGoal = String(opts.batchGoal || "");
  activeSynthBatchId = batchId;

  const enrichedTasks = enrichWorkerTasksWithCoordinatorGrounding(
    tasks,
    opts.groundingData || {},
    DATA.topics || []
  );

  const created = [];
  for (let i = 0; i < enrichedTasks.length; i++) {
    const t = enrichedTasks[i];
    const worker = ensureThreadSchema({
      id: makeThreadUid("w"),
      title: String(t.title || `Worker ${i + 1}`).slice(0, 56),
      role: "worker",
      status: "running",
      parentId: coordinatorThreadId,
      batchId,
      batchGoal,
      topicScope: String(t.topicScope || ""),
      updatedAt: todayIso(),
      nodes: [],
    });
    created.push({ worker, task: t, index: i });
  }
  // Insert created workers right after Coordinator
  const coordIdx = threads.findIndex(t => t.role === "coordinator");
  const insertAt = coordIdx >= 0 ? coordIdx + 1 : 0;
  threads.splice(insertAt, 0, ...created.map(c => c.worker));
  saveProjectThreads(threads);
  tutorBatchOpen = false;
  renderTutorSidebar();
  renderTutorConversation();

  await Promise.allSettled(
    created.map(({ worker, task, index }) =>
      executeThreadTurn(worker.id, {
        userText: task.prompt,
        titleOverride: task.title,
        topicScopeOverride: task.topicScope || "",
        preferArtifactOverride: Boolean(task.preferArtifact),
        retrievalIntentOverride: task.searchIntent || "tutor",
        outcomeFilterOverride: task.searchIntent === "studio_remediate" ? "WEAK" : "",
        groundingHint: task.groundingHint || "",
        workerIndex: index,
      })
    )
  );

  const latestThreads = loadProjectThreads();
  const progress = summarizeBatchProgress(latestThreads, getRunningThreadIdSet(latestThreads), batchId);
  if (progress.allSettled && opts.autoSynthesize !== false) {
    if (progress.waiting === 0) {
      await runCoordinatorSynthesis({
        batchId,
        goal: batchGoal,
        workerIds: created.map(c => c.worker.id),
      });
    } else {
      latestThreads.forEach(t => {
        if (t.batchId === batchId && t.role !== "coordinator") {
          t.pendingAutoSynth = true;
        }
      });
      saveProjectThreads(latestThreads);
      renderTutorSidebar();
      renderTutorBatchProgressBar();
    }
  }
}

async function runCoordinatorAiDispatch(goalText) {
  const goal = String(goalText || "").trim();
  if (!goal) return;
  const threads = loadProjectThreads();
  const coord = threads.find(t => t.role === "coordinator") || threads[0];
  saveProjectThreads(threads, coord.id);

  const appended = appendTurnPairToThread(coord, {
    userText: `/dispatch ${goal}`,
    modelText: "Coordinator analyzing goal and splitting into parallel worker threads...",
    isStreaming: true,
  });
  let coordThread = appended.thread;
  const coordModel = appended.modelNode;
  coordThread.status = "running";
  replaceThreadInCache(coordThread);
  renderTutorSidebar();
  renderTutorConversation();

  const activePack = getActiveDomainPack();
  try {
    const coordRoute = resolveRoleExecutionRoute(loadRoleRouting(), "coordinator");
    const browserKeys = loadBrowserKeyPool();
    let data;
    let groundedNote = "";
    let coordGroundingData = {};
    if (browserKeys.length > 0) {
      let groundingBlock = "";
      try {
        const searchExec = await executeBrowserKbTool(
          "search_kb_hybrid",
          { query: goal.slice(0, 360), intent: "tutor", topK: 6 },
          { citedSources: [], filterEnabled: false }
        );
        const sRes = searchExec?.toolResult || {};
        coordGroundingData = sRes;
        const localWeak = loadSavedTrackEntries().map(t => [`${t.subject}: ${t.topic}`, 1]);
        const weakTopics = [...localWeak, ...(DATA.journey?.top_topics || [])];
        groundingBlock = buildCoordinatorRetrievalGrounding({
          goal,
          searchResults: sRes.results || [],
          coherentUnits: sRes.coherentUnits || [],
          weakTopics,
          semanticClusters: DATA.semantic_clusters || [],
          conflicts: sRes.conflicts || [],
        });
        if (sRes.results?.length) {
          groundedNote = ` *(grounded against ${sRes.results.length} KB hit${sRes.results.length === 1 ? "" : "s"})*`;
        }
      } catch {
        groundingBlock = "";
      }

      const topicsList = (DATA.topics || []).map(t => `- ${t.topic_key}: ${t.title} (${t.subject})`).join("\n");
      const gen = await callBrowserGeminiGenerate({
        keys: browserKeys,
        requestedLevel: coordRoute.thinkingLevel,
        primaryModel: coordRoute.primaryModel,
        fallbackModels: coordRoute.fallbackModels,
        systemInstruction: [
          `You are a ${activePack.name} Project Coordinator. Split the user's goal into 2–4 independent parallel worker threads.`,
          "Match each task's topicScope to the closest topic_key when clear using Matching KB Evidence hints below.",
          `\nAvailable Topics:\n${topicsList || "None"}`,
          groundingBlock,
        ]
          .filter(Boolean)
          .join("\n"),
        contents: [{ role: "user", parts: [{ text: `Decompose this objective into parallel worker threads:\n\n${goal}` }] }],
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            coordinatorNote: { type: "STRING" },
            tasks: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  title: { type: "STRING" },
                  prompt: { type: "STRING" },
                  topicScope: { type: "STRING" },
                  preferArtifact: { type: "BOOLEAN" },
                },
                required: ["title", "prompt", "topicScope", "preferArtifact"],
              },
            },
          },
          required: ["coordinatorNote", "tasks"],
        },
      });
      const parsed = JSON.parse(gen.text);
      const validKeys = new Set((DATA.topics || []).map(t => t.topic_key));
      data = {
        coordinatorNote: parsed.coordinatorNote || "Split goal into parallel workers.",
        modelUsed: gen.model,
        thinkingLevel: gen.thinkingLevel,
        tasks: (Array.isArray(parsed.tasks) ? parsed.tasks : []).slice(0, 4).map((t, i) => ({
          title: String(t?.title || `Worker ${i + 1}`).trim().slice(0, 60),
          prompt: String(t?.prompt || "").trim().slice(0, 1500),
          topicScope: validKeys.has(String(t?.topicScope || "")) ? String(t.topicScope) : "",
          preferArtifact: Boolean(t?.preferArtifact),
        })).filter(t => t.prompt.length > 0),
      };
    } else {
      const resp = await fetch(resolveSiteUrl("api/project/dispatch"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal,
          domainPackId: activePack.id,
          instructions: loadProjectInstructions(),
          projectMemory: loadProjectMemory(),
          primaryModel: coordRoute.primaryModel,
          fallbackModels: coordRoute.fallbackModels,
          thinkingLevel: coordRoute.thinkingLevel,
          availableTopics: (DATA.topics || []).map(t => ({
            topic_key: t.topic_key,
            title: t.title,
            subject: t.subject,
          })),
        }),
      });
      data = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(data.tasks) || !data.tasks.length) {
        throw new Error(data.error || "Coordinator could not split tasks.");
      }
      if (data.grounding?.hitCount) {
        groundedNote = ` *(grounded against ${data.grounding.hitCount} KB hit${data.grounding.hitCount === 1 ? "" : "s"})*`;
      }
      coordGroundingData = data.grounding || {};
    }

    coordModel.isStreaming = false;
    if (data.modelUsed) {
      coordModel.modelUsed = data.modelUsed;
      coordModel.effectiveThinkingLevel = data.thinkingLevel || coordRoute.thinkingLevel;
    }
    coordModel.text = `${data.coordinatorNote}${groundedNote}\n\nLaunched **${data.tasks.length} parallel worker threads**:\n` +
      data.tasks.map((t, idx) => `${idx + 1}. **${t.title}** — ${t.prompt}`).join("\n");
    coordThread.status = "idle";
    replaceThreadInCache(coordThread);
    renderTutorSidebar();
    renderTutorConversation();

    await launchWorkerTasks(data.tasks, coordThread.id, {
      batchId: makeThreadUid("batch"),
      batchGoal: goal,
      autoSynthesize: true,
      groundingData: coordGroundingData,
    });
  } catch (err) {
    coordModel.isStreaming = false;
    coordModel.isError = true;
    coordModel.fallbackPrompt = buildGroundedPromptExport({
      instructions: loadProjectInstructions(),
      projectMemory: loadProjectMemory(),
      sources: tutorActiveSources,
      question: `Split this goal into parallel study tasks:\n${goal}`,
    });
    coordModel.text = err?.message || "Coordinator dispatch failed.";
    coordThread.status = "idle";
    replaceThreadInCache(coordThread);
    renderTutorSidebar();
    renderTutorConversation();
  }
}

async function runManualParallelBatch(rawText) {
  const tasks = parseMultiTaskInput(rawText);
  if (!tasks.length) return;
  const threads = loadProjectThreads();
  const coord = threads.find(t => t.role === "coordinator") || threads[0];

  const appended = appendTurnPairToThread(coord, {
    userText: `Launch ${tasks.length} parallel workers:\n` + tasks.map((t, i) => `${i + 1}. ${t.title}`).join("\n"),
    modelText: `Spawned **${tasks.length} independent worker threads** in the Overview sidebar.`,
    isStreaming: false,
  });
  coord.status = "idle";
  replaceThreadInCache(appended.thread);
  let manualGrounding = {};
  try {
    const gExec = await executeBrowserKbTool(
      "search_kb_hybrid",
      { query: rawText.slice(0, 300), intent: "tutor", topK: 6 },
      { citedSources: [], filterEnabled: false }
    );
    manualGrounding = gExec?.toolResult || {};
  } catch {}
  await launchWorkerTasks(tasks, coord.id, {
    batchId: makeThreadUid("batch"),
    batchGoal: tasks.map(t => t.title).join(" + "),
    autoSynthesize: true,
    groundingData: manualGrounding,
  });
}

function handleForkThread(sourceThreadId, upToNodeId = "", customTitle = "") {
  const threads = loadProjectThreads();
  const source = threads.find(t => t.id === sourceThreadId);
  if (!source) return;
  const forked = forkThreadFromNode(
    source,
    upToNodeId,
    customTitle || `Fork: ${source.title}`,
    todayIso()
  );
  const coordIdx = threads.findIndex(t => t.role === "coordinator");
  const insertAt = coordIdx >= 0 ? coordIdx + 1 : 0;
  threads.splice(insertAt, 0, forked);
  saveProjectThreads(threads, forked.id);
  renderTutorAll();
}

async function sendSideBtwQuestion(rawQuestion) {
  const q = String(rawQuestion || "").trim();
  if (!q) return;
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find(t => t.id === activeId) || threads[0];
  if (!thread || tutorSideAbortMap.has(thread.id)) return;

  tutorSideOpen = true;
  const isEphem = Boolean(tutorBtwEphemeral);
  if (!isEphem && !Array.isArray(thread.sideMessages)) thread.sideMessages = [];
  const sideArr = isEphem ? ephemeralSideMessages : thread.sideMessages;
  const uMsg = { id: makeThreadUid("su"), role: "user", text: q };
  const mMsg = { id: makeThreadUid("sm"), role: "model", text: "Checking...", isStreaming: true };
  sideArr.push(uMsg, mMsg);
  if (!isEphem) replaceThreadInCache(thread);
  renderTutorSideDrawer(thread);

  const sideInput = document.getElementById("tutorSideInput");
  if (sideInput) sideInput.value = "";

  const ctrl = new AbortController();
  tutorSideAbortMap.set(thread.id, ctrl);

  try {
    const packed = await retrieveProjectSources(q, thread.topicScope || "", {
      mode: "hybrid",
      signal: ctrl.signal,
      intent: "side",
    });
    mMsg.sources = Array.isArray(packed?.includedSources)
      ? packed.includedSources.map(serializeSourceForPayload)
      : [];
    if (!isEphem) replaceThreadInCache(thread);
    const history = sideArr
      .filter(m => !m.isStreaming && !m.isError)
      .map(m => ({ role: m.role, text: m.text }));
    let fullText = "";

    const sideRoute = resolveRoleExecutionRoute(loadRoleRouting(), "side");
    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      await streamBrowserGeminiChat({
        keys: browserKeys,
        contents: history.map(m => ({ role: m.role === "model" ? "model" : "user", parts: [{ text: m.text }] })),
        systemInstruction: buildBrowserTutorSystemPrompt({
          instructions: loadProjectInstructions(),
          projectMemory: loadProjectMemory(),
          threadRole: "side",
          sources: packed.includedSources,
        }),
        requestedLevel: sideRoute.thinkingLevel,
        primaryModel: sideRoute.primaryModel,
        fallbackModels: sideRoute.fallbackModels,
        signal: ctrl.signal,
        onMeta: meta => {
          if (meta.model) mMsg.modelUsed = meta.model;
          if (meta.thinkingLevel) mMsg.effectiveThinkingLevel = meta.thinkingLevel;
        },
        onChunk: chunk => {
          fullText += chunk;
          mMsg.text = fullText;
          if (getTutorThreadsState().activeId === thread.id) renderTutorSideDrawer(thread);
        },
      });
    } else {
      const resp = await fetch(resolveSiteUrl("api/project/chat"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          messages: history,
          instructions: loadProjectInstructions(),
          projectMemory: loadProjectMemory(),
          threadRole: "side",
          topicScope: thread.topicScope || "",
          filterEnabled: resolveRoleExecutionRoute(loadRoleRouting(), "filter").enabled,
          sources: packed.includedSources.map(serializeSourceForPayload),
          primaryModel: sideRoute.primaryModel,
          fallbackModels: sideRoute.fallbackModels,
          thinkingLevel: sideRoute.thinkingLevel,
        }),
      });
      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Server returned HTTP ${resp.status}`);
      }
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const rawLn of lines) {
          const ln = rawLn.replace(/\r$/, "");
          if (!ln.startsWith("data:")) continue;
          const jStr = ln.slice(5).trim();
          if (!jStr) continue;
          let obj = null;
          try { obj = JSON.parse(jStr); } catch { continue; }
          if (obj.error) throw new Error(obj.error);
          if (obj.meta) {
            if (obj.meta.model) mMsg.modelUsed = obj.meta.model;
            if (obj.meta.thinkingLevel) mMsg.effectiveThinkingLevel = obj.meta.thinkingLevel;
          }
          if (obj.chunk) {
            fullText += obj.chunk;
            mMsg.text = fullText;
            if (getTutorThreadsState().activeId === thread.id) renderTutorSideDrawer(thread);
          }
        }
      }
    }
    mMsg.text = fullText.trim() || "No response received.";
    mMsg.isStreaming = false;
  } catch (err) {
    mMsg.isStreaming = false;
    mMsg.isError = true;
    mMsg.text = err?.message || "Unable to complete /btw request.";
  } finally {
    tutorSideAbortMap.delete(thread.id);
    if (!isEphem) replaceThreadInCache(thread);
    if (getTutorThreadsState().activeId === thread.id) renderTutorSideDrawer(thread);
  }
}

async function sendTutorMessage() {
  const inputEl = document.getElementById("tutorInputBox");
  const raw = inputEl.value.trim();
  if (!raw) return;

  const parsedCmd = parseSlashCommand(raw);
  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId) || threads[0];

  if (parsedCmd.cmd === "btw") {
    inputEl.value = "";
    tutorSideOpen = true;
    if (parsedCmd.arg) sendSideBtwQuestion(parsedCmd.arg);
    else renderTutorSideDrawer(activeThread);
    return;
  }

  if (parsedCmd.cmd === "fork") {
    inputEl.value = "";
    handleForkThread(activeThread.id, "", parsedCmd.arg);
    return;
  }

  if (parsedCmd.cmd === "resolve") {
    inputEl.value = "";
    if (activeThread && activeThread.role !== "coordinator") {
      activeThread.status = activeThread.status === "resolved" ? "idle" : "resolved";
      replaceThreadInCache(activeThread);
      renderTutorSidebar();
      renderTutorConversation();
    }
    return;
  }

  if (parsedCmd.cmd === "steer") {
    if (activeThread && activeThread.role !== "coordinator") {
      if (parsedCmd.arg) {
        inputEl.value = "";
        submitWorkerSteerOrClarification(activeThread.id, parsedCmd.arg, { focusWorker: true });
      } else {
        inputEl.value = "";
        tutorSteerOpen = true;
        renderTutorWaitSteerBanner(activeThread);
        document.getElementById("tutorSteerInput")?.focus();
      }
      return;
    }
    const targetWorker = threads.find(t => t.role !== "coordinator" && t.status === "waiting")
      || threads.find(t => t.role !== "coordinator" && t.status !== "resolved");
    if (targetWorker && parsedCmd.arg) {
      inputEl.value = "";
      submitWorkerSteerOrClarification(targetWorker.id, parsedCmd.arg, { focusWorker: true });
      return;
    }
  }

  if (parsedCmd.cmd === "synthesize") {
    inputEl.value = "";
    runCoordinatorSynthesis({
      batchId: activeThread?.batchId || "",
      focus: parsedCmd.arg,
    });
    return;
  }

  if (parsedCmd.cmd === "dispatch") {
    if (!parsedCmd.arg) {
      tutorBatchOpen = true;
      renderTutorConversation();
      return;
    }
    inputEl.value = "";
    runCoordinatorAiDispatch(parsedCmd.arg);
    return;
  }

  if (parsedCmd.cmd === "web") {
    if (!parsedCmd.arg) {
      inputEl.value = "/web https://";
      inputEl.focus();
      return;
    }
    inputEl.value = "";
    await runSlashWebExtractTurn(activeThread, parsedCmd.arg);
    return;
  }

  if (getRunningThreadIdSet().has(activeThread.id)) return;
  inputEl.value = "";
  const pinSig = getTutorPinSignature();
  await executeThreadTurn(activeThread.id, { userText: parsedCmd.arg, mode: "append" });
  if (!inputEl.value.trim()) {
    tutorDynamicController.onDraftChange("", { topicScope: getTutorTopicScopeValue(), pinSig });
  }
}

async function runSlashWebExtractTurn(activeThread, rawArg) {
  if (!activeThread || getRunningThreadIdSet().has(activeThread.id)) return;
  const parts = String(rawArg || "").trim().split(/\s+/);
  const rawUrl = parts.shift() || "";
  const focus = parts.join(" ").trim();
  const urlGuard = validatePublicWebUrl(rawUrl);
  const extractExec = urlGuard.ok
    ? await executeBrowserWebExtractToolCall({ url: urlGuard.url, maxChars: 12000 }, { citedSources: tutorActiveSources })
    : {
        toolResult: { error: urlGuard.error || "Invalid public URL." },
        addedSources: [],
        summary: urlGuard.error || "Blocked URL",
        layerLabel: "Browser Extract",
        durationMs: 0,
      };
  const citeKey = extractExec.toolResult?.citeKey || "W1";
  const merged = mergeToolSources(tutorActiveSources || [], extractExec.addedSources || []);
  if (merged.allSources.length) {
    tutorActiveSources = merged.allSources;
  }
  const trace = appendTraceStep([], {
    id: makeThreadUid("tr"),
    kind: "browser",
    toolName: "web_browse_extract",
    slot: extractExec.layerLabel || "Browser Extract",
    summary: extractExec.summary || rawUrl,
    status: extractExec.toolResult?.error ? "error" : "done",
    durationMs: extractExec.durationMs || 0,
    citeKeys: extractExec.addedSources?.map(s => s.citeKey) || [],
  });
  if (extractExec.toolResult?.error || !focus) {
    const mdOut = extractExec.toolResult?.textMarkdown || extractExec.toolResult?.markdown || "";
    const runnerOut = extractExec.toolResult?.runner || extractExec.toolResult?.modeUsed || "web";
    const outText = extractExec.toolResult?.error
      ? `Unable to browse \`${rawUrl}\`: ${extractExec.toolResult.error}`
      : `### Extracted Web Page [${citeKey}]\n**${extractExec.toolResult?.title || rawUrl}** (${runnerOut})\n\n${String(mdOut).slice(0, 6000)}`;
    const pair = appendTurnPairToThread(activeThread, {
      userText: `/web ${rawArg}`,
      modelText: outText,
      sources: merged.allSources,
      isStreaming: false,
      isError: Boolean(extractExec.toolResult?.error),
    });
    if (pair.modelNode) {
      pair.modelNode.traceSteps = trace;
    }
    pair.thread.updatedAt = todayIso();
    replaceThreadInCache(pair.thread);
    renderTutorSidebar();
    renderTutorConversation();
    return;
  }
  await executeThreadTurn(activeThread.id, {
    userText: `Using extracted web page [${citeKey}] (${rawUrl}): ${focus}`,
    mode: "append",
  });
}

async function renderTutorAll() {
  renderTutorSidebar();
  const { threads, activeId } = getTutorThreadsState();
  const activeThread = threads.find(t => t.id === activeId) || threads[0];
  const scopeVal = activeThread?.topicScope || document.getElementById("tutorTopicScope")?.value || "";
  const packed = await tutorDynamicController.ensureReadyForSubmit(
    document.getElementById("tutorInputBox")?.value || "",
    { topicScope: scopeVal, pinSig: getTutorPinSignature() }
  );
  tutorActiveSources = packed.includedSources;
  renderTutorRetrievedSources(packed);
  renderTutorConversation();
  renderTutorRoutingPopover();
  renderTutorLibraryHub();
  renderTutorMorningBriefPanel();
  renderTutorAlertsUi();
  renderTutorRemindPopover();
  renderTutorSharePopover();
  renderTutorSplitPane();
  refreshTutorStatusSummary();
  renderArtifactWorkspace();
}

function initAndRenderTutor() {
  if (!tutorInited) {
    tutorInited = true;
    initLocalRemindersOnBoot();

    const depthSel = document.getElementById("tutorDepthSelect");
    if (depthSel) {
      depthSel.onchange = () => {
        const { threads, activeId } = getTutorThreadsState();
        const activeThread = threads.find(t => t.id === activeId) || threads[0];
        const activeRole = activeThread?.role === "coordinator" ? "coordinator" : "worker";
        const routing = loadRoleRouting();
        routing[activeRole].thinkingLevel = depthSel.value;
        saveRoleRouting(routing);
        syncTutorComposerControls(activeThread);
        refreshTutorStatusSummary();
      };
    }

    const renderTopPopovers = () => {
      renderTutorRoutingPopover();
      renderTutorLibraryHub();
      renderTutorMorningBriefPanel();
      renderTutorAlertsUi();
      renderTutorRemindPopover();
      renderTutorSharePopover();
    };

    const briefBtn = document.getElementById("tutorBriefBtn");
    if (briefBtn) {
      briefBtn.onclick = () => {
        const next = !tutorBriefOpen;
        if (next) closeTopPopoversExcept("brief");
        tutorBriefOpen = next;
        renderTopPopovers();
        if (next && !workspaceMorningBriefState.payload && !workspaceMorningBriefState.loading) {
          void refreshWorkspaceMorningBrief({ syncDigest: true });
        }
      };
    }
    const briefCloseBtn = document.getElementById("tutorBriefCloseBtn");
    if (briefCloseBtn) {
      briefCloseBtn.onclick = () => {
        tutorBriefOpen = false;
        renderTopPopovers();
      };
    }

    const routingBtn = document.getElementById("tutorRoutingBtn");
    if (routingBtn) {
      routingBtn.onclick = () => {
        const next = !tutorRoutingOpen;
        if (next) closeTopPopoversExcept("routing");
        tutorRoutingOpen = next;
        if (next && !mcpLoadedOnce) void loadMcpConnectors({ quiet: true });
        renderTopPopovers();
      };
    }

    const mcpToggleAddBtn = document.getElementById("tutorMcpToggleAddBtn");
    if (mcpToggleAddBtn) {
      mcpToggleAddBtn.onclick = () => {
        mcpAddOpen = !mcpAddOpen;
        setMcpFormNotice("");
        renderMcpSection();
        if (mcpAddOpen) document.getElementById("tutorMcpNameInput")?.focus();
      };
    }
    const mcpCancelAddBtn = document.getElementById("tutorMcpCancelAddBtn");
    if (mcpCancelAddBtn) {
      mcpCancelAddBtn.onclick = () => {
        mcpAddOpen = false;
        setMcpFormNotice("");
        renderMcpSection();
      };
    }
    const mcpTransportSel = document.getElementById("tutorMcpTransportSelect");
    if (mcpTransportSel) {
      mcpTransportSel.onchange = () => renderMcpSection();
    }
    const mcpSaveBtn = document.getElementById("tutorMcpSaveBtn");
    if (mcpSaveBtn) {
      mcpSaveBtn.onclick = () => void handleAddMcpConnector();
    }
    const mcpReloadBtn = document.getElementById("tutorMcpReloadBtn");
    if (mcpReloadBtn) {
      mcpReloadBtn.onclick = () => void loadMcpConnectors({ quiet: false });
    }
    const mcpInspectorCloseBtn = document.getElementById("tutorMcpInspectorCloseBtn");
    if (mcpInspectorCloseBtn) {
      mcpInspectorCloseBtn.onclick = () => {
        mcpInspectedId = "";
        renderMcpSection();
      };
    }
    const mcpTabSecurityBtn = document.getElementById("tutorMcpTabSecurityBtn");
    if (mcpTabSecurityBtn) {
      mcpTabSecurityBtn.onclick = () => {
        mcpInspectorTab = "security";
        renderMcpInspectorDrawer();
      };
    }
    const mcpTabReliabilityBtn = document.getElementById("tutorMcpTabReliabilityBtn");
    if (mcpTabReliabilityBtn) {
      mcpTabReliabilityBtn.onclick = () => {
        mcpInspectorTab = "reliability";
        renderMcpInspectorDrawer();
      };
    }
    const mcpTabDesignBtn = document.getElementById("tutorMcpTabDesignBtn");
    if (mcpTabDesignBtn) {
      mcpTabDesignBtn.onclick = () => {
        mcpInspectorTab = "design";
        renderMcpInspectorDrawer();
      };
    }
    const mcpTabRoutingBtn = document.getElementById("tutorMcpTabRoutingBtn");
    if (mcpTabRoutingBtn) {
      mcpTabRoutingBtn.onclick = () => {
        mcpInspectorTab = "routing";
        renderMcpInspectorDrawer();
      };
    }
    const mcpApplyFaultBtn = document.getElementById("tutorMcpApplyFaultBtn");
    if (mcpApplyFaultBtn) {
      mcpApplyFaultBtn.onclick = () => void handleApplyMcpFaultMode();
    }
    const mcpApplyDesignBtn = document.getElementById("tutorMcpApplyDesignBtn");
    if (mcpApplyDesignBtn) {
      mcpApplyDesignBtn.onclick = () => void handleApplyMcpInterfaceDesign();
    }
    const mcpAppsOptInCheck = document.getElementById("tutorMcpAppsOptInCheck");
    if (mcpAppsOptInCheck) {
      mcpAppsOptInCheck.onchange = () => void handleToggleMcpAppsOptIn();
    }
    const mcpRefreshTasksBtn = document.getElementById("tutorMcpRefreshTasksBtn");
    if (mcpRefreshTasksBtn) {
      mcpRefreshTasksBtn.onclick = () => void handleRefreshMcpTasks();
    }
    const mcpApplyRoutingBtn = document.getElementById("tutorMcpApplyRoutingBtn");
    if (mcpApplyRoutingBtn) {
      mcpApplyRoutingBtn.onclick = () => void handleApplyMcpRoutingPolicy();
    }
    const mcpRouteProbeBtn = document.getElementById("tutorMcpRouteProbeBtn");
    if (mcpRouteProbeBtn) {
      mcpRouteProbeBtn.onclick = () => void handleSimulateMcpRouting();
    }
    document.querySelectorAll("[data-route-preset]").forEach(btn => {
      btn.onclick = () => {
        const preset = btn.dataset.routePreset;
        const probeInput = document.getElementById("tutorMcpRouteProbeInput");
        const probeRoleSel = document.getElementById("tutorMcpRouteProbeRoleSelect");
        if (!probeInput) return;
        const activePack = getActiveDomainPack();
        if (preset === "routine") {
          probeInput.value = `Schedule daily autonomous ${activePack.shortLabel || activePack.name} routine`;
          if (probeRoleSel) probeRoleSel.value = "coordinator";
        } else if (preset === "radar") {
          probeInput.value = "Inspect tracked backlog and recorded findings";
          if (probeRoleSel) probeRoleSel.value = "worker";
        } else {
          probeInput.value = `Review ${activePack.shortLabel || activePack.name} performance log and summarize priorities`;
          if (probeRoleSel) probeRoleSel.value = "worker";
        }
        void handleSimulateMcpRouting();
      };
    });
    const mcpRunEvalBtn = document.getElementById("tutorMcpRunEvalBtn");
    if (mcpRunEvalBtn) {
      mcpRunEvalBtn.onclick = () => void handleRunMcpReliabilityEval();
    }
    const mcpStandingBtn = document.getElementById("tutorMcpOpenStandingRulesBtn");
    if (mcpStandingBtn) {
      mcpStandingBtn.onclick = () => {
        tasksFilterMode = "standing_rules";
        switchMode("tasks");
      };
    }
    const mcpGuardRunBtn = document.getElementById("tutorMcpGuardRunBtn");
    if (mcpGuardRunBtn) {
      mcpGuardRunBtn.onclick = () => void handleRunMcpGuardCheck();
    }
    document.querySelectorAll("[data-guard-preset]").forEach(btn => {
      btn.onclick = () => {
        const preset = btn.dataset.guardPreset;
        const argsBox = document.getElementById("tutorMcpGuardArgsInput");
        const intentBox = document.getElementById("tutorMcpGuardIntentInput");
        const taintedCheck = document.getElementById("tutorMcpGuardTaintedCheck");
        if (!argsBox) return;
        if (preset === "traversal") {
          argsBox.value = JSON.stringify({ query: "../../etc/passwd" }, null, 2);
          if (intentBox) intentBox.value = "Read study notes";
          if (taintedCheck) taintedCheck.checked = true;
        } else if (preset === "secret") {
          argsBox.value = JSON.stringify({ subject: "Quant", topic: "Ratios", action: "Send key AIzaSyD8ExampleSecretKey998877665544" }, null, 2);
          if (intentBox) intentBox.value = "Log study action";
          if (taintedCheck) taintedCheck.checked = false;
        } else {
          argsBox.value = JSON.stringify({ subject: "Quant", query: "Ratio DI" }, null, 2);
          if (intentBox) intentBox.value = "List my Quant study backlog";
          if (taintedCheck) taintedCheck.checked = false;
        }
        void handleRunMcpGuardCheck();
      };
    });
    const routingCloseBtn = document.getElementById("tutorRoutingCloseBtn");
    if (routingCloseBtn) {
      routingCloseBtn.onclick = () => {
        tutorRoutingOpen = false;
        renderTopPopovers();
      };
    }

    // Phase 6: Unified Project Library Hub controls
    const libraryBtn = document.getElementById("tutorLibraryBtn");
    if (libraryBtn) {
      libraryBtn.onclick = () => {
        const next = !tutorLibraryOpen;
        if (next) closeTopPopoversExcept("library");
        tutorLibraryOpen = next;
        renderTopPopovers();
        if (next && !mcpLoadedOnce) void loadMcpConnectors({ quiet: true });
      };
    }

    // Phase 8: Pin Thread, Split View, Alerts, Reminders, Share & Edge Cloud Sync controls
    const pinHeaderBtn = document.getElementById("tutorPinThreadBtn");
    if (pinHeaderBtn) {
      pinHeaderBtn.onclick = () => {
        const { activeId } = getTutorThreadsState();
        void toggleThreadPin(activeId);
      };
    }

    const splitToggleBtn = document.getElementById("tutorSplitToggleBtn");
    if (splitToggleBtn) {
      splitToggleBtn.onclick = () => {
        tutorSplitOpen = !tutorSplitOpen;
        renderTutorSplitPane();
      };
    }
    const splitCloseBtn = document.getElementById("tutorSplitCloseBtn");
    if (splitCloseBtn) {
      splitCloseBtn.onclick = () => {
        tutorSplitOpen = false;
        renderTutorSplitPane();
      };
    }
    const splitSelect = document.getElementById("tutorSplitThreadSelect");
    if (splitSelect) {
      splitSelect.onchange = () => {
        tutorSplitThreadId = splitSelect.value || "";
        renderTutorSplitPane();
      };
    }
    const splitFocusBtn = document.getElementById("tutorSplitFocusBtn");
    if (splitFocusBtn) {
      splitFocusBtn.onclick = () => {
        const { threads, activeId } = getTutorThreadsState();
        const target = resolveSplitPaneThread(threads, activeId, tutorSplitThreadId);
        if (!target) return;
        tutorSplitThreadId = activeId;
        saveProjectThreads(threads, target.id);
        renderTutorAll();
      };
    }

    const notifBtn = document.getElementById("tutorNotifBtn");
    if (notifBtn) {
      notifBtn.onclick = () => {
        const next = !tutorNotifOpen;
        if (next) closeTopPopoversExcept("notif");
        tutorNotifOpen = next;
        renderTopPopovers();
      };
    }
    const notifCloseBtn = document.getElementById("tutorNotifCloseBtn");
    if (notifCloseBtn) {
      notifCloseBtn.onclick = () => {
        tutorNotifOpen = false;
        renderTopPopovers();
      };
    }
    const notifMarkReadBtn = document.getElementById("tutorNotifMarkReadBtn");
    if (notifMarkReadBtn) {
      notifMarkReadBtn.onclick = () => void markAllAlertsRead();
    }
    const notifClearBtn = document.getElementById("tutorNotifClearBtn");
    if (notifClearBtn) {
      notifClearBtn.onclick = () => clearAllAlerts();
    }

    const remindBtn = document.getElementById("tutorRemindBtn");
    if (remindBtn) {
      remindBtn.onclick = () => {
        const next = !tutorRemindOpen;
        if (next) closeTopPopoversExcept("remind");
        tutorRemindOpen = next;
        renderTopPopovers();
      };
    }
    const remindCloseBtn = document.getElementById("tutorRemindCloseBtn");
    if (remindCloseBtn) {
      remindCloseBtn.onclick = () => {
        tutorRemindOpen = false;
        renderTopPopovers();
      };
    }
    document.querySelectorAll("#tutorRemindPresets [data-remind-preset]").forEach(pBtn => {
      pBtn.onclick = () => {
        tutorRemindPreset = pBtn.dataset.remindPreset || "15m";
        renderTutorRemindPopover();
      };
    });
    const remindSubmitBtn = document.getElementById("tutorRemindSubmitBtn");
    if (remindSubmitBtn) {
      remindSubmitBtn.onclick = () => void scheduleStudyReminder();
    }
    const remindMsgInp = document.getElementById("tutorRemindMsgInput");
    if (remindMsgInp) {
      remindMsgInp.addEventListener("keydown", ev => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          void scheduleStudyReminder();
        }
      });
    }

    const shareBtn = document.getElementById("tutorShareBtn");
    if (shareBtn) {
      shareBtn.onclick = () => {
        const next = !tutorShareOpen;
        if (next) closeTopPopoversExcept("share");
        tutorShareOpen = next;
        renderTopPopovers();
      };
    }
    const shareCloseBtn = document.getElementById("tutorShareCloseBtn");
    if (shareCloseBtn) {
      shareCloseBtn.onclick = () => {
        tutorShareOpen = false;
        renderTopPopovers();
      };
    }
    const shareCreateBtn = document.getElementById("tutorShareCreateBtn");
    if (shareCreateBtn) {
      shareCreateBtn.onclick = () => void createEdgeShareLink();
    }
    const shareCopyBtn = document.getElementById("tutorShareCopyBtn");
    if (shareCopyBtn) {
      shareCopyBtn.onclick = () => {
        if (edgeLastShare?.url) copyText(edgeLastShare.url, shareCopyBtn);
      };
    }
    const shareRevokeBtn = document.getElementById("tutorShareRevokeBtn");
    if (shareRevokeBtn) {
      shareRevokeBtn.onclick = () => void revokeEdgeShareLink();
    }

    const tutorAuthBtn = document.getElementById("tutorOpenAuthModalBtn");
    if (tutorAuthBtn) {
      tutorAuthBtn.onclick = () => openAuthWorkspaceModal();
    }
    const edgeLockBtn = document.getElementById("tutorEdgeLockBtn");
    if (edgeLockBtn) {
      edgeLockBtn.onclick = () => void lockEdgeWorkspace();
    }
    const edgeSyncNowBtn = document.getElementById("tutorEdgeSyncNowBtn");
    if (edgeSyncNowBtn) {
      edgeSyncNowBtn.onclick = () => void pushEdgeWorkspaceSync({ silent: false });
    }
    const edgeSnapBtn = document.getElementById("tutorEdgeVaultSnapBtn");
    if (edgeSnapBtn) {
      edgeSnapBtn.onclick = () => void triggerEdgeVaultSnapshot();
    }

    const tutorVoiceBtn = document.getElementById("tutorVoiceBtn");
    if (tutorVoiceBtn) {
      tutorVoiceBtn.onclick = () => {
        if (tutorVoiceActive) void stopTutorVoiceSession({ commitPending: true });
        else void startTutorVoiceSession();
      };
    }
    const tutorVoiceMuteBtn = document.getElementById("tutorVoiceMuteBtn");
    if (tutorVoiceMuteBtn) {
      tutorVoiceMuteBtn.onclick = () => toggleTutorVoiceMute();
    }
    const tutorVoiceStopBtn = document.getElementById("tutorVoiceStopBtn");
    if (tutorVoiceStopBtn) {
      tutorVoiceStopBtn.onclick = () => void stopTutorVoiceSession({ commitPending: true });
    }

    window.addEventListener("resize", () => {
      if (activeMode === "tutor") renderTutorSplitPane();
    });
    const sidebarOpenLibBtn = document.getElementById("tutorSidebarOpenLibBtn");
    if (sidebarOpenLibBtn) {
      sidebarOpenLibBtn.onclick = () => {
        tutorLibraryOpen = true;
        renderTutorLibraryHub();
        document.getElementById("tutorLibraryHub")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };
    }
    const libraryCloseBtn = document.getElementById("tutorLibraryCloseBtn");
    if (libraryCloseBtn) {
      libraryCloseBtn.onclick = () => {
        tutorLibraryOpen = false;
        renderTutorLibraryHub();
      };
    }
    document.querySelectorAll("#tutorLibFilterTabs .seg-btn").forEach(tabBtn => {
      tabBtn.onclick = () => {
        tutorLibFilter = tabBtn.dataset.libFilter || "all";
        renderTutorLibraryHub();
      };
    });
    const libOriginSel = document.getElementById("tutorLibOriginSelect");
    if (libOriginSel) {
      libOriginSel.onchange = () => {
        tutorLibOrigin = libOriginSel.value || "all";
        renderTutorLibraryHub();
      };
    }
    const libSearchInp = document.getElementById("tutorLibSearchInput");
    if (libSearchInp) {
      libSearchInp.oninput = () => {
        tutorLibQuery = libSearchInp.value || "";
        renderTutorLibraryHub();
      };
    }
    const libPreviewCloseBtn = document.getElementById("tutorLibPreviewCloseBtn");
    if (libPreviewCloseBtn) {
      libPreviewCloseBtn.onclick = () => {
        tutorLibPreviewItemId = "";
        renderTutorLibraryHub();
      };
    }
    const libNewNoteBtn = document.getElementById("tutorLibNewNoteBtn");
    const libCancelNoteBtn = document.getElementById("tutorLibCancelNoteBtn");
    const libSaveNoteBtn = document.getElementById("tutorLibSaveNoteBtn");
    if (libNewNoteBtn) {
      libNewNoteBtn.onclick = () => {
        tutorLibNoteEditorOpen = !tutorLibNoteEditorOpen;
        const errEl = document.getElementById("tutorLibNoteErr");
        if (errEl) errEl.classList.add("hidden");
        renderTutorLibraryHub();
        if (tutorLibNoteEditorOpen) document.getElementById("tutorLibNoteTitleInput")?.focus();
      };
    }
    if (libCancelNoteBtn) {
      libCancelNoteBtn.onclick = () => {
        tutorLibNoteEditorOpen = false;
        const errEl = document.getElementById("tutorLibNoteErr");
        if (errEl) errEl.classList.add("hidden");
        renderTutorLibraryHub();
      };
    }
    if (libSaveNoteBtn) {
      libSaveNoteBtn.onclick = () => {
        const titleEl = document.getElementById("tutorLibNoteTitleInput");
        const subjEl = document.getElementById("tutorLibNoteSubjectInput");
        const bodyEl = document.getElementById("tutorLibNoteBodyInput");
        const errEl = document.getElementById("tutorLibNoteErr");
        const body = (bodyEl?.value || "").trim();
        if (!body) {
          if (errEl) {
            errEl.textContent = "Enter note content before saving.";
            errEl.classList.remove("hidden");
          }
          bodyEl?.focus();
          return;
        }
        const note = normalizeCustomLibraryNote(
          {
            title: (titleEl?.value || "").trim() || "Custom Study Note",
            subject: (subjEl?.value || "").trim() || "General",
            content: body,
          },
          todayIso()
        );
        if (!note) return;
        const existing = loadCustomLibraryNotes();
        saveCustomLibraryNotes([note, ...existing]);
        if (titleEl) titleEl.value = "";
        if (subjEl) subjEl.value = "";
        if (bodyEl) bodyEl.value = "";
        if (errEl) errEl.classList.add("hidden");
        tutorLibNoteEditorOpen = false;
        tutorLibFilter = "custom";
        renderTutorLibraryHub();
      };
    }
    document.querySelectorAll("[data-routing-preset]").forEach(presetBtn => {
      presetBtn.onclick = () => {
        const key = presetBtn.dataset.routingPreset;
        const presetObj = ROLE_ROUTING_PRESETS[key];
        if (!presetObj) return;
        saveRoleRouting(presetObj.routing);
        const { threads, activeId } = getTutorThreadsState();
        syncTutorComposerControls(threads.find(t => t.id === activeId) || threads[0]);
        refreshTutorStatusSummary();
      };
    });
    document.querySelectorAll("#tutorRoutingGrid select").forEach(sel => {
      sel.onchange = () => {
        const role = sel.dataset.routeRole;
        const field = sel.dataset.routeField;
        if (!role || !field) return;
        const routing = loadRoleRouting();
        if (role === "filter" && field === "model") {
          if (sel.value === "off") {
            routing.filter.enabled = false;
          } else {
            routing.filter.enabled = true;
            routing.filter.model = sel.value;
          }
        } else if (routing[role]) {
          routing[role][field] = sel.value;
        }
        saveRoleRouting(routing);
        const { threads, activeId } = getTutorThreadsState();
        syncTutorComposerControls(threads.find(t => t.id === activeId) || threads[0]);
        refreshTutorStatusSummary();
      };
    });

    document.querySelectorAll("[data-qbat-mode]").forEach(qBtn => {
      qBtn.onclick = () => {
        const nextMode = qBtn.dataset.qbatMode;
        const cfg = loadQbatConfig();
        saveQbatConfig({ ...cfg, mode: nextMode });
        renderQbatControlsUI();
        refreshTutorStatusSummary();
        if (activeMode === "search") runHybridSearch(false);
        if (activeMode === "tutor") scheduleTutorDynamicUpdate({ immediate: true });
      };
    });
    const qbatRecallSel = document.getElementById("qbatTargetRecallSelect");
    if (qbatRecallSel) {
      qbatRecallSel.onchange = () => {
        const nextRecall = Number(qbatRecallSel.value);
        const cfg = loadQbatConfig();
        if (cfg.baselineComparison) {
          const workload = buildCalibrationSampleWorkload({
            topicCount: (DATA?.topics || []).length || 12,
            sampleSize: 48,
          });
          const cal = runQbatCalibration({ ...workload, targetRecall: nextRecall });
          if (cal.ok) {
            saveQbatConfig({
              ...cfg,
              targetRecall: nextRecall,
              profiles: cal.profiles,
              calibratedAt: cal.calibratedAt,
              sampleCount: cal.sampleCount,
              baselineComparison: cal.baselineComparison,
              driftBaseline: cal.driftBaseline,
            });
          } else {
            saveQbatConfig({ ...cfg, targetRecall: nextRecall });
          }
        } else {
          saveQbatConfig({ ...cfg, targetRecall: nextRecall });
        }
        renderQbatControlsUI();
      };
    }
    const qbatCalBtn = document.getElementById("qbatRunCalibrateBtn");
    if (qbatCalBtn) {
      qbatCalBtn.onclick = () => {
        const cfg = loadQbatConfig();
        const workload = buildCalibrationSampleWorkload({
          topicCount: (DATA?.topics || []).length || 12,
          sampleSize: 48,
        });
        const cal = runQbatCalibration({ ...workload, targetRecall: cfg.targetRecall });
        if (cal.ok) {
          saveQbatConfig({
            ...cfg,
            profiles: cal.profiles,
            calibratedAt: cal.calibratedAt,
            sampleCount: cal.sampleCount,
            baselineComparison: cal.baselineComparison,
            driftBaseline: cal.driftBaseline,
          });
          renderQbatControlsUI();
          refreshTutorStatusSummary();
          flashBtn(qbatCalBtn, "Calibrated ✓");
        }
      };
    }
    const qbatResetBtn = document.getElementById("qbatResetCalibrateBtn");
    if (qbatResetBtn) {
      qbatResetBtn.onclick = () => {
        saveQbatConfig(DEFAULT_QBAT_CONFIG);
        recentQbatSnapshots = [];
        renderQbatControlsUI();
        refreshTutorStatusSummary();
        flashBtn(qbatResetBtn, "Reset ✓");
      };
    }

    const bgCheck = document.getElementById("tutorBgModeCheck");
    if (bgCheck) {
      bgCheck.checked = Boolean(tutorBgMode);
      bgCheck.onchange = () => {
        tutorBgMode = Boolean(bgCheck.checked);
        safeSet(PROJECT_BG_MODE_KEY, tutorBgMode ? "1" : "0");
      };
    }

    const saveRelayBtn = document.getElementById("tutorSaveRelayBtn");
    const clearRelayBtn = document.getElementById("tutorClearRelayBtn");
    const relayInp = document.getElementById("tutorEdgeRelayInput");
    const relayStatus = document.getElementById("tutorEdgeRelayStatus");
    if (saveRelayBtn && relayInp) {
      saveRelayBtn.onclick = () => {
        const res = saveEdgeRelayUrl(relayInp.value);
        if (relayStatus) {
          if (!res.ok) {
            relayStatus.dataset.customNotice = "1";
            relayStatus.className = "meta err-txt";
            relayStatus.textContent = res.error;
            return;
          }
          delete relayStatus.dataset.customNotice;
        }
        relayInp.value = res.url;
        flashBtn(saveRelayBtn, res.url ? "Saved ✓" : "Cleared ✓");
        renderTutorRoutingPopover();
      };
    }
    if (clearRelayBtn && relayInp) {
      clearRelayBtn.onclick = () => {
        saveEdgeRelayUrl("");
        relayInp.value = "";
        if (relayStatus) delete relayStatus.dataset.customNotice;
        flashBtn(clearRelayBtn, "Cleared ✓");
        renderTutorRoutingPopover();
      };
    }

    const scopeSel = document.getElementById("tutorTopicScope");
    if (scopeSel) {
      (DATA.topics || []).forEach(t => {
        const opt = document.createElement("option");
        opt.value = t.topic_key;
        opt.textContent = `${t.subject}: ${t.title}`;
        scopeSel.appendChild(opt);
      });
      scopeSel.onchange = () => {
        const { threads, activeId } = getTutorThreadsState();
        const th = threads.find(t => t.id === activeId);
        if (th) {
          th.topicScope = scopeSel.value;
          replaceThreadInCache(th);
        }
        tutorDynamicController.invalidate();
        renderTutorAll();
      };
    }

    document.querySelectorAll("#tutorMobileTabs .seg-btn").forEach(btn => {
      btn.onclick = () => setTutorMobilePane(btn.dataset.pane);
    });

    document.querySelectorAll("#tutorOverviewFilter .seg-btn").forEach(btn => {
      btn.onclick = () => {
        tutorOverviewFilter = btn.dataset.filter || "all";
        renderTutorSidebar();
      };
    });

    document.getElementById("tutorOpenBatchBtn").onclick = () => {
      tutorBatchOpen = !tutorBatchOpen;
      renderTutorConversation();
    };
    document.getElementById("tutorCloseBatchBtn").onclick = () => {
      tutorBatchOpen = false;
      renderTutorConversation();
    };
    document.getElementById("tutorBatchAiBtn").onclick = () => {
      const val = document.getElementById("tutorBatchInput").value.trim();
      if (val) runCoordinatorAiDispatch(val);
    };
    document.getElementById("tutorBatchManualBtn").onclick = () => {
      const val = document.getElementById("tutorBatchInput").value.trim();
      if (val) runManualParallelBatch(val);
    };

    document.getElementById("tutorToggleMemBtn").onclick = () => {
      const wrap = document.getElementById("tutorMemEditorWrap");
      wrap.classList.toggle("hidden");
      const open = !wrap.classList.contains("hidden");
      document.getElementById("tutorToggleMemBtn").textContent = open ? "Hide Memory" : "Edit Memory";
      document.getElementById("tutorToggleMemBtn").setAttribute("aria-expanded", open ? "true" : "false");
    };
    document.getElementById("tutorSaveMemBtn").onclick = () => {
      saveProjectMemory(document.getElementById("tutorMemTextarea").value.trim());
      flashBtn(document.getElementById("tutorSaveMemBtn"), "Saved ✓");
      renderTutorSidebar();
    };
    document.getElementById("tutorClearMemBtn").onclick = () => {
      const prevMem = loadProjectMemory();
      saveProjectMemory("");
      document.getElementById("tutorMemTextarea").value = "";
      flashBtn(document.getElementById("tutorClearMemBtn"), "Cleared ✓");
      renderTutorSidebar();
      if (prevMem.trim()) {
        showTutorUndoBanner({
          label: "Cleared Shared Project Memory",
          onUndo: () => {
            saveProjectMemory(prevMem);
            const ta = document.getElementById("tutorMemTextarea");
            if (ta) ta.value = prevMem;
            renderTutorSidebar();
          },
        });
      }
    };

    document.getElementById("tutorToggleInstBtn").onclick = () => {
      const wrap = document.getElementById("tutorInstEditorWrap");
      wrap.classList.toggle("hidden");
      document.getElementById("tutorToggleInstBtn").textContent = wrap.classList.contains("hidden")
        ? "Edit Instructions"
        : "Hide Editor";
    };

    document.getElementById("tutorSaveInstBtn").onclick = () => {
      const pack = getActiveDomainPack();
      const defInst = getDefaultInstructionsForPack(pack);
      const val = document.getElementById("tutorInstTextarea").value.trim() || defInst;
      safeSet(`${PROJECT_INST_KEY}::${pack.id}`, val);
      if (pack.id === DEFAULT_DOMAIN_PACK_ID) safeSet(PROJECT_INST_KEY, val);
      scheduleEdgeWorkspaceSync();
      flashBtn(document.getElementById("tutorSaveInstBtn"), "Saved ✓");
      renderTutorSidebar();
    };

    document.getElementById("tutorResetInstBtn").onclick = () => {
      const pack = getActiveDomainPack();
      const defInst = getDefaultInstructionsForPack(pack);
      const prevInst = safeGet(`${PROJECT_INST_KEY}::${pack.id}`, "") || (pack.id === DEFAULT_DOMAIN_PACK_ID ? safeGet(PROJECT_INST_KEY, "") : "");
      safeDel(`${PROJECT_INST_KEY}::${pack.id}`);
      if (pack.id === DEFAULT_DOMAIN_PACK_ID) safeDel(PROJECT_INST_KEY);
      document.getElementById("tutorInstTextarea").value = defInst;
      scheduleEdgeWorkspaceSync();
      flashBtn(document.getElementById("tutorResetInstBtn"), "Reset ✓");
      renderTutorSidebar();
      if (prevInst && prevInst.trim() !== defInst.trim()) {
        showTutorUndoBanner({
          label: `Reset ${pack.shortLabel || pack.name} Instructions to default`,
          onUndo: () => {
            safeSet(`${PROJECT_INST_KEY}::${pack.id}`, prevInst);
            if (pack.id === DEFAULT_DOMAIN_PACK_ID) safeSet(PROJECT_INST_KEY, prevInst);
            const ta = document.getElementById("tutorInstTextarea");
            if (ta) ta.value = prevInst;
            scheduleEdgeWorkspaceSync();
            renderTutorSidebar();
          },
        });
      }
    };

    const reduceWorkerBtn = document.getElementById("tutorReduceWorkerBtn");
    if (reduceWorkerBtn) {
      reduceWorkerBtn.onclick = () => {
        const { threads, activeId } = getTutorThreadsState();
        const victim = pickWorkerToReduce(threads, activeId);
        if (victim) removeWorkerThreadsByIds([victim.id]);
      };
    }

    const backToCoordBtn = document.getElementById("tutorBackToCoordBtn");
    if (backToCoordBtn) {
      backToCoordBtn.onclick = () => {
        const threads = loadProjectThreads();
        const coord = threads.find(t => t.role === "coordinator") || threads[0];
        if (!coord) return;
        tutorSteerOpen = false;
        saveProjectThreads(threads, coord.id);
        renderTutorAll();
        if (window.innerWidth <= 1080) setTutorMobilePane("chat");
      };
    }

    const removeActiveWorkerBtn = document.getElementById("tutorRemoveWorkerBtn");
    if (removeActiveWorkerBtn) {
      removeActiveWorkerBtn.onclick = () => {
        const { threads, activeId } = getTutorThreadsState();
        const th = threads.find(t => t.id === activeId);
        if (th && th.role !== "coordinator") {
          removeWorkerThreadsByIds([th.id]);
        }
      };
    }

    document.getElementById("tutorNewThreadBtn").onclick = () => {
      const threads = loadProjectThreads();
      const workerCount = threads.filter(t => t.role !== "coordinator").length;
      const newThread = ensureThreadSchema({
        id: makeThreadUid("w"),
        title: `Study Worker ${workerCount + 1}`,
        role: "worker",
        status: "idle",
        parentId: threads.find(t => t.role === "coordinator")?.id || "",
        updatedAt: todayIso(),
        nodes: [],
      });
      const coordIdx = threads.findIndex(t => t.role === "coordinator");
      threads.splice(coordIdx >= 0 ? coordIdx + 1 : 0, 0, newThread);
      tutorSteerOpen = false;
      saveProjectThreads(threads, newThread.id);
      renderTutorAll();
      setTutorMobilePane("chat");
    };

    document.getElementById("tutorSteerBtn").onclick = () => {
      const { threads, activeId } = getTutorThreadsState();
      const th = threads.find(t => t.id === activeId);
      if (!th || th.role === "coordinator") return;
      if (th.status === "waiting") {
        document.getElementById("tutorWaitInput")?.focus();
        return;
      }
      tutorSteerOpen = !tutorSteerOpen;
      renderTutorWaitSteerBanner(th);
      syncTutorComposerControls(th);
      if (tutorSteerOpen) document.getElementById("tutorSteerInput")?.focus();
    };

    document.getElementById("tutorForkThreadBtn").onclick = () => {
      const { activeId } = getTutorThreadsState();
      handleForkThread(activeId);
    };

    document.getElementById("tutorResolveBtn").onclick = () => {
      const { threads, activeId } = getTutorThreadsState();
      const th = threads.find(t => t.id === activeId);
      if (!th || th.role === "coordinator") return;
      th.status = th.status === "resolved" ? "idle" : "resolved";
      replaceThreadInCache(th);
      renderTutorSidebar();
      renderTutorConversation();
    };

    document.getElementById("tutorSynthesizeBtn").onclick = () => {
      const { threads, activeId } = getTutorThreadsState();
      const activeTh = threads.find(t => t.id === activeId);
      runCoordinatorSynthesis({ batchId: activeTh?.batchId || "" });
    };

    document.getElementById("tutorToggleSideBtn").onclick = () => {
      tutorSideOpen = !tutorSideOpen;
      const { threads, activeId } = getTutorThreadsState();
      renderTutorSideDrawer(threads.find(t => t.id === activeId) || threads[0]);
    };
    document.getElementById("tutorCloseSideBtn").onclick = () => {
      tutorSideOpen = false;
      if (tutorBtwEphemeral) ephemeralSideMessages = [];
      renderTutorSideDrawer(null);
    };
    document.querySelectorAll("#tutorBtwModeToggle .seg-btn").forEach(btn => {
      btn.onclick = () => {
        tutorBtwEphemeral = btn.dataset.btwMode === "ephemeral";
        safeSet(PROJECT_BTW_MODE_KEY, tutorBtwEphemeral ? "1" : "0");
        const { threads, activeId } = getTutorThreadsState();
        renderTutorSideDrawer(threads.find(t => t.id === activeId) || threads[0]);
      };
    });
    document.getElementById("tutorSideSendBtn").onclick = () => {
      sendSideBtwQuestion(document.getElementById("tutorSideInput").value);
    };
    document.getElementById("tutorSideInput").addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        sendSideBtwQuestion(document.getElementById("tutorSideInput").value);
      }
    });

    document.getElementById("tutorSlashBtwBtn").onclick = () => {
      tutorSideOpen = true;
      const { threads, activeId } = getTutorThreadsState();
      renderTutorSideDrawer(threads.find(t => t.id === activeId) || threads[0]);
      document.getElementById("tutorSideInput")?.focus();
    };
    document.getElementById("tutorSlashDispatchBtn").onclick = () => {
      tutorBatchOpen = true;
      renderTutorConversation();
      document.getElementById("tutorBatchInput")?.focus();
    };
    document.getElementById("tutorSlashSynthBtn").onclick = () => {
      const { threads, activeId } = getTutorThreadsState();
      const activeTh = threads.find(t => t.id === activeId);
      runCoordinatorSynthesis({
        batchId: activeTh?.batchId || "",
        focus: document.getElementById("tutorInputBox")?.value.trim() || "",
      });
    };
    const slashWebBtn = document.getElementById("tutorSlashWebBtn");
    if (slashWebBtn) {
      slashWebBtn.onclick = () => {
        const box = document.getElementById("tutorInputBox");
        if (!box) return;
        if (!box.value.trim().startsWith("/web")) {
          box.value = `/web https://`;
        }
        box.focus();
      };
    }

    const showBackupNotice = (message, isErr = false) => {
      const el = document.getElementById("tutorBackupNotice");
      if (!el) return;
      if (tutorBackupNoticeTimer) clearTimeout(tutorBackupNoticeTimer);
      el.classList.remove("hidden", "ok", "err");
      el.classList.add(isErr ? "err" : "ok");
      el.textContent = message;
      if (!isErr) {
        tutorBackupNoticeTimer = setTimeout(() => {
          el.classList.add("hidden");
        }, 5500);
      }
    };

    document.getElementById("tutorExportJsonBtn").onclick = () => {
      const { threads, activeId } = getTutorThreadsState();
      const snapshot = buildWorkspaceBackupSnapshot({
        threads,
        activeThreadId: activeId,
        instructions: loadProjectInstructions(),
        projectMemory: loadProjectMemory(),
        memoryEntries: loadProjectMemoryEntries(),
        pinnedIds: Array.from(loadPinnedSourceIds()),
        customArtifacts: loadCustomArtifacts(),
        artifactStates: loadArtifactStates(),
        customLibraryNotes: loadCustomLibraryNotes(),
        btwEphemeral: tutorBtwEphemeral,
        roleRouting: loadRoleRouting(),
        edgeRelayUrl: loadEdgeRelayUrl(),
      });
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ai-kb-project-backup-${todayIso()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showBackupNotice(`Exported ${snapshot.threads.length} threads, ${snapshot.customArtifacts.length} artifacts & ${snapshot.customLibraryNotes.length} notes.`);
    };

    document.getElementById("tutorImportJsonBtn").onclick = () => {
      document.getElementById("tutorImportJsonInput")?.click();
    };

    document.getElementById("tutorImportJsonInput").onchange = async ev => {
      const input = ev.target;
      const file = input?.files?.[0];
      if (!file) return;
      try {
        const rawText = await file.text();
        const parsed = parseWorkspaceBackupSnapshot(rawText);
        if (!parsed.ok) {
          showBackupNotice(parsed.error || "Invalid backup JSON.", true);
          return;
        }
        const d = parsed.data;
        const activePack = getActiveDomainPack();
        const resolvedInst = d.instructions || getDefaultInstructionsForPack(activePack);
        safeSet(`${PROJECT_INST_KEY}::${activePack.id}`, resolvedInst);
        if (activePack.id === DEFAULT_DOMAIN_PACK_ID) safeSet(PROJECT_INST_KEY, resolvedInst);
        saveProjectMemory(d.projectMemory || "");
        if (Array.isArray(d.memoryEntries)) {
          saveProjectMemoryEntries(d.memoryEntries);
        }
        if (Array.isArray(d.pinnedIds)) {
          savePinnedSourceIds(new Set(d.pinnedIds));
        }
        saveCustomArtifacts(d.customArtifacts || []);
        if (d.artifactStates && typeof d.artifactStates === "object") {
          saveArtifactStates(d.artifactStates);
        }
        if (Array.isArray(d.customLibraryNotes)) {
          saveCustomLibraryNotes(d.customLibraryNotes);
        }
        tutorBtwEphemeral = Boolean(d.btwEphemeral);
        safeSet(PROJECT_BTW_MODE_KEY, tutorBtwEphemeral ? "1" : "0");
        if (d.roleRouting) {
          saveRoleRouting(d.roleRouting);
        }
        if (typeof d.edgeRelayUrl === "string") {
          saveEdgeRelayUrl(d.edgeRelayUrl);
        }
        ephemeralSideMessages = [];
        tutorThreadsCache = null;
        saveProjectThreads(d.threads, d.activeThreadId);
        renderTutorAll();
        showBackupNotice(`Restored ${d.threads.length} threads, ${d.customArtifacts.length} artifacts & ${(d.customLibraryNotes || []).length} notes.`);
      } catch {
        showBackupNotice("Could not read backup JSON file.", true);
      } finally {
        input.value = "";
      }
    };

    document.getElementById("tutorExportThreadBtn").onclick = () => {
      const { threads, activeId } = getTutorThreadsState();
      const th = threads.find(t => t.id === activeId) || threads[0];
      if (!th) return;
      const activeNodes = getActiveThreadNodes(th);
      const md = [
        `# ${th.title}`,
        `Role: ${th.role} | Status: ${th.status} | Updated: ${th.updatedAt || todayIso()}`,
        "",
        ...activeNodes.map(m => `## ${m.role === "user" ? "User" : "Project Tutor"}\n\n${m.text}\n`),
      ].join("\n");
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(th.title || "project-thread").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    document.getElementById("tutorCopyPromptBtn").onclick = async () => {
      const q = document.getElementById("tutorInputBox").value.trim() || "Summarize key exam traps from the loaded sources.";
      const packed = await tutorDynamicController.ensureReadyForSubmit(q, {
        topicScope: getTutorTopicScopeValue(),
        pinSig: getTutorPinSignature(),
      });
      tutorActiveSources = packed.includedSources;
      renderTutorRetrievedSources(packed);
      const exportTxt = buildGroundedPromptExport({
        instructions: loadProjectInstructions(),
        projectMemory: loadProjectMemory(),
        sources: packed.includedSources,
        conflicts: packed.conflicts,
        question: q,
      });
      copyText(exportTxt, document.getElementById("tutorCopyPromptBtn"));
    };

    document.getElementById("tutorDynamicInspectBtn").onclick = () => {
      const firstKey = tutorActiveSources[0]?.citeKey;
      const drawer = document.getElementById("tutorCitationDrawer");
      if (!firstKey || !drawer) return;
      if (!drawer.classList.contains("hidden")) {
        drawer.classList.add("hidden");
      } else {
        showCitationPreview(firstKey, tutorActiveSources);
      }
    };

    document.getElementById("tutorSendBtn").onclick = sendTutorMessage;
    document.getElementById("tutorStopBtn").onclick = () => {
      const { threads, activeId } = getTutorThreadsState();
      const ctrl = tutorThreadAbortMap.get(activeId);
      if (ctrl) {
        ctrl.abort();
        return;
      }
      const activeThread = threads.find(t => t.id === activeId);
      if (tutorBgPollMap.has(activeId) || isThreadBackgroundActive(activeThread)) {
        cancelBackgroundJob(activeId);
      }
    };
    const tutorInputBoxEl = document.getElementById("tutorInputBox");
    tutorInputBoxEl.addEventListener("input", () => {
      scheduleTutorDynamicUpdate();
    });
    tutorInputBoxEl.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendTutorMessage();
      }
    });

    document.getElementById("artifactSelect").onchange = ev => {
      renderArtifactWorkspace(ev.target.value);
    };
    const verSel = document.getElementById("artifactVersionSelect");
    if (verSel) {
      verSel.onchange = ev => {
        renderArtifactWorkspace(ev.target.value);
      };
    }

    window.addEventListener("message", ev => {
      if (!activeArtifactIframe || ev.source !== activeArtifactIframe.contentWindow) return;
      const parsed = validateArtifactBridgeMessage(ev.data, activeArtifactBridgeNonce);
      if (!parsed.ok) return;
      const curId = tutorActiveArtifactId;
      if (parsed.action === "resize") {
        activeArtifactIframe.style.height = `${parsed.payload.height}px`;
        return;
      }
      if (parsed.action === "emit_track") {
        saveTrackEntryToLocal(parsed.payload.tag);
        if (activeMode === "journey") renderJourney();
        showArtifactBridgeToast("Saved interactive insight to [TRACK] Journey ✓");
        return;
      }
      if (parsed.action === "emit_memory") {
        saveProjectMemory(mergeProjectMemory(loadProjectMemory(), [parsed.payload.note]));
        renderTutorSidebar();
        showArtifactBridgeToast("Saved insight to Shared Project Memory ✓");
        return;
      }
      if (parsed.action === "ask_tutor") {
        const inp = document.getElementById("tutorInputBox");
        if (inp) {
          inp.value = parsed.payload.question;
          scheduleTutorDynamicUpdate({ immediate: true });
          inp.focus();
          if (window.innerWidth <= 1080) setTutorMobilePane("chat");
        }
        return;
      }
      if (parsed.action === "save_state" && curId) {
        setArtifactState(curId, { sandboxState: parsed.payload.state });
      }
    });

    document.getElementById("artModePreviewBtn").onclick = () => {
      tutorArtifactMode = "preview";
      renderArtifactWorkspace();
    };
    document.getElementById("artModeSourceBtn").onclick = () => {
      tutorArtifactMode = "source";
      renderArtifactWorkspace();
    };
    const artRunnerBtn = document.getElementById("artModeRunnerBtn");
    if (artRunnerBtn) {
      artRunnerBtn.onclick = () => {
        tutorArtifactMode = "runner";
        renderArtifactWorkspace();
      };
    }
    document.getElementById("artifactCopyBtn").onclick = () => {
      const cur = getAllWorkspaceArtifacts().find(a => a.id === tutorActiveArtifactId);
      if (cur) copyText(cur.content, document.getElementById("artifactCopyBtn"));
    };
    document.getElementById("artifactDownloadBtn").onclick = () => {
      const cur = getAllWorkspaceArtifacts().find(a => a.id === tutorActiveArtifactId);
      if (!cur) return;
      const dl = getArtifactDownloadInfo(cur);
      const blob = new Blob([dl.content], { type: dl.mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = dl.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const artRemoveBtn = document.getElementById("artifactRemoveBtn");
    if (artRemoveBtn) {
      artRemoveBtn.onclick = () => {
        const customList = loadCustomArtifacts();
        const prevSnapshot = [...customList];
        const targetId = tutorActiveArtifactId;
        const { nextArtifacts, removedArtifact } = removeCustomArtifactById(customList, targetId);
        if (!removedArtifact) return;
        saveCustomArtifacts(nextArtifacts);
        tutorActiveArtifactId = "";
        renderArtifactWorkspace();
        if (tutorLibraryOpen) renderTutorLibraryHub();
        showTutorUndoBanner({
          label: `Removed artifact "${removedArtifact.title || "Untitled"}"`,
          onUndo: () => {
            saveCustomArtifacts(prevSnapshot);
            tutorActiveArtifactId = removedArtifact.id;
            renderArtifactWorkspace(removedArtifact.id);
            if (tutorLibraryOpen) renderTutorLibraryHub();
          },
        });
      };
    }

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && activeMode === "tutor") {
        resumePendingBackgroundJobs({ forcePollNow: true });
      }
    });
  }

  checkServerProjectHealth().then(() => {
    refreshTutorStatusSummary();
    renderTutorRoutingPopover();
  });
  void loadMcpConnectors({ quiet: true });
  refreshTutorStatusSummary();

  renderTutorAll();
  resumePendingBackgroundJobs();
}

// =========================================================================
// Duet Voice-in-Chat Session (Thread-Grounded Bidirectional Audio)
// =========================================================================
let tutorVoiceActive = false;
let tutorVoiceMuted = false;
let tutorVoiceThreadId = "";
let tutorVoiceWs = null;
let tutorVoiceEngine = ""; // "server" | "browser"
let tutorVoiceStream = null;
let tutorVoiceAudioCtx = null;
let tutorVoiceProc = null;
let tutorVoiceSrc = null;
let tutorVoiceInBuf = "";
let tutorVoiceOutBuf = "";

function renderTutorVoiceUiState({ stateText = "", toolText = "", transcriptText = "" } = {}) {
  const bar = document.getElementById("tutorVoiceBar");
  const btn = document.getElementById("tutorVoiceBtn");
  const muteBtn = document.getElementById("tutorVoiceMuteBtn");
  const stateEl = document.getElementById("tutorVoiceStateText");
  const toolEl = document.getElementById("tutorVoiceToolText");
  const trEl = document.getElementById("tutorVoiceTranscript");
  if (bar) bar.classList.toggle("hidden", !tutorVoiceActive);
  if (btn) {
    btn.setAttribute("aria-pressed", tutorVoiceActive ? "true" : "false");
    btn.classList.toggle("good-btn", tutorVoiceActive);
    btn.classList.toggle("batch-btn", !tutorVoiceActive);
    btn.textContent = tutorVoiceActive ? "Voice On" : "Voice";
  }
  if (muteBtn) {
    muteBtn.setAttribute("aria-pressed", tutorVoiceMuted ? "true" : "false");
    muteBtn.textContent = tutorVoiceMuted ? "Unmute Mic" : "Mute Mic";
  }
  if (stateText && stateEl) stateEl.textContent = stateText;
  if (toolText !== undefined && toolEl) toolEl.textContent = toolText;
  if (transcriptText && trEl) trEl.textContent = transcriptText;
}

function commitTutorVoiceTurn() {
  const userText = tutorVoiceInBuf.trim();
  const modelText = tutorVoiceOutBuf.trim();
  tutorVoiceInBuf = "";
  tutorVoiceOutBuf = "";
  if (!userText && !modelText) return;
  const threads = loadProjectThreads();
  const th = threads.find(t => t.id === tutorVoiceThreadId) || threads.find(t => t.id === getTutorThreadsState().activeId);
  if (!th) return;
  const pair = appendTurnPairToThread(th, {
    userText: userText || "[Voice query]",
    modelText: modelText || "[Spoken reply]",
    sources: [],
    isStreaming: false,
  });
  if (pair.modelNode) {
    ingestModelOutputs(pair.thread, pair.modelNode, { finalizeStatus: true });
  }
  pair.thread.updatedAt = todayIso();
  replaceThreadInCache(pair.thread);
  renderTutorSidebar();
  if (getTutorThreadsState().activeId === pair.thread.id) {
    renderTutorConversation();
  }
}

async function initTutorVoiceMic(targetSampleRate = 16000) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone capture is not available in this browser.");
  }
  tutorVoiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  tutorVoiceAudioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: targetSampleRate });
  const actualRate = tutorVoiceAudioCtx.sampleRate || targetSampleRate;
  tutorVoiceSrc = tutorVoiceAudioCtx.createMediaStreamSource(tutorVoiceStream);
  tutorVoiceProc = tutorVoiceAudioCtx.createScriptProcessor(4096, 1, 1);
  tutorVoiceSrc.connect(tutorVoiceProc);
  tutorVoiceProc.connect(tutorVoiceAudioCtx.destination);
  tutorVoiceProc.onaudioprocess = e => {
    if (!tutorVoiceActive || tutorVoiceMuted || !tutorVoiceWs || tutorVoiceWs.readyState !== WebSocket.OPEN) return;
    const f32 = downsampleFloat32(e.inputBuffer.getChannelData(0), actualRate, targetSampleRate);
    const i16 = new Int16Array(f32.length);
    let peak = 0;
    for (let i = 0; i < f32.length; i++) {
      const s = Math.max(-1, Math.min(1, f32[i]));
      peak = Math.max(peak, Math.abs(s));
      i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const meter = document.getElementById("tutorVoiceMeter");
    if (meter) meter.style.width = `${Math.min(100, Math.round(peak * 180))}%`;
    const u8 = new Uint8Array(i16.buffer);
    const chunks = [];
    for (let i = 0; i < u8.length; i += 4096) {
      chunks.push(String.fromCharCode.apply(null, u8.subarray(i, i + 4096)));
    }
    const b64 = btoa(chunks.join(""));
    if (tutorVoiceEngine === "browser") {
      tutorVoiceWs.send(JSON.stringify({ realtimeInput: { audio: { mimeType: `audio/pcm;rate=${targetSampleRate}`, data: b64 } } }));
    } else {
      tutorVoiceWs.send(JSON.stringify({ type: "audio", mimeType: `audio/pcm;rate=${targetSampleRate}`, sampleRate: targetSampleRate, data: b64 }));
    }
  };
}

function toggleTutorVoiceMute() {
  if (!tutorVoiceActive) return;
  tutorVoiceMuted = !tutorVoiceMuted;
  const meter = document.getElementById("tutorVoiceMeter");
  if (tutorVoiceMuted && meter) meter.style.width = "0%";
  if (tutorVoiceMuted && tutorVoiceWs && tutorVoiceWs.readyState === WebSocket.OPEN) {
    if (tutorVoiceEngine === "browser") tutorVoiceWs.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    else tutorVoiceWs.send(JSON.stringify({ type: "audioStreamEnd" }));
  }
  renderTutorVoiceUiState({
    stateText: tutorVoiceMuted ? "Mic muted — listening paused" : "Listening — speak naturally...",
  });
}

async function stopTutorVoiceSession({ commitPending = true } = {}) {
  if (commitPending) commitTutorVoiceTurn();
  tutorVoiceActive = false;
  tutorVoiceMuted = false;
  clearPlayQueue();
  try { if (tutorVoiceProc) tutorVoiceProc.disconnect(); } catch {}
  try { if (tutorVoiceSrc) tutorVoiceSrc.disconnect(); } catch {}
  try { if (tutorVoiceStream) tutorVoiceStream.getTracks().forEach(t => t.stop()); } catch {}
  try { if (tutorVoiceAudioCtx) await tutorVoiceAudioCtx.close(); } catch {}
  tutorVoiceProc = tutorVoiceSrc = tutorVoiceStream = tutorVoiceAudioCtx = null;
  if (tutorVoiceWs) {
    try { tutorVoiceWs.close(); } catch {}
    tutorVoiceWs = null;
  }
  const meter = document.getElementById("tutorVoiceMeter");
  if (meter) meter.style.width = "0%";
  renderTutorVoiceUiState();
}

async function startTutorVoiceSession() {
  if (tutorVoiceActive) return;
  const { threads, activeId } = getTutorThreadsState();
  const thread = threads.find(t => t.id === activeId) || threads[0];
  if (!thread) return;

  tutorVoiceActive = true;
  tutorVoiceMuted = false;
  tutorVoiceThreadId = thread.id;
  tutorVoiceInBuf = "";
  tutorVoiceOutBuf = "";

  const activePack = getActiveDomainPack();
  const recentNodes = getActiveThreadNodes(thread).slice(-4);
  const historySummary = recentNodes
    .map(n => `${n.role === "user" ? "User" : "Coordinator"}: ${String(n.text || "").slice(0, 320)}`)
    .join("\n");
  const threadContext = {
    title: thread.title || `${activePack.shortLabel || activePack.name} Thread`,
    topicScope: thread.topicScope || "",
    memory: loadProjectMemory(),
    historySummary,
  };

  renderTutorVoiceUiState({
    stateText: "Connecting Voice-in-Chat...",
    toolText: thread.topicScope ? `Scope: ${thread.topicScope}` : "5-Layer KB tools active",
    transcriptText: "Preparing bidirectional audio + thread context...",
  });

  const browserKeys = loadBrowserKeyPool();
  if (browserKeys.length > 0) {
    const orderedKeys = getOrderedBrowserKeyEntries(browserKeys);
    const { apiKey } = orderedKeys[0];
    tutorVoiceEngine = "browser";
    const ws = new WebSocket(buildBrowserLiveWsUrl(apiKey));
    tutorVoiceWs = ws;
    let setupDone = false;

    ws.onopen = () => {
      ws.send(JSON.stringify({
        setup: {
          model: "models/gemini-4-live",
          generationConfig: {
            responseModalities: ["AUDIO"],
            thinkingConfig: { thinkingLevel: "HIGH" },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: getKbToolDeclarations() }],
          systemInstruction: {
            parts: [{
              text: [
                activePack.persona?.voicePrompt || `You are the ${activePack.name} Coordinator in Voice-in-Chat mode.`,
                `Thread: ${threadContext.title}.`,
                threadContext.topicScope ? `Topic Scope: ${threadContext.topicScope}.` : "",
                threadContext.memory ? `Shared Workspace Memory:\n${threadContext.memory.slice(0, 1200)}` : "",
                threadContext.historySummary ? `Recent Conversation:\n${threadContext.historySummary}` : "",
              ].filter(Boolean).join("\n"),
            }],
          },
        },
      }));
    };

    ws.onmessage = async ev => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
      if (msg.setupComplete !== undefined) {
        setupDone = true;
        try {
          await initTutorVoiceMic(16000);
          renderTutorVoiceUiState({
            stateText: "Listening — speak naturally...",
            transcriptText: `Voice connected (Browser Gemini Live · ${activePack.shortLabel || activePack.name}). Ask your question aloud.`,
          });
        } catch (err) {
          renderTutorVoiceUiState({
            stateText: "Microphone unavailable",
            transcriptText: err?.message || "Check microphone permission to use Voice-in-Chat.",
          });
        }
        return;
      }

      if (Array.isArray(msg.toolCall?.functionCalls) && msg.toolCall.functionCalls.length) {
        const functionResponses = [];
        for (const fc of msg.toolCall.functionCalls) {
          renderTutorVoiceUiState({ toolText: `Tool: ${fc.name}` });
          const exec = await executeBrowserKbTool(fc.name, fc.args || {}, {
            citedSources: [],
            topicScope: thread.topicScope || "",
            defaultIntent: "tutor",
            filterEnabled: false,
          });
          functionResponses.push({
            id: fc.id,
            name: fc.name,
            response: { result: exec.toolResult },
          });
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
        }
        return;
      }

      const sc = msg.serverContent;
      if (!sc) return;
      if (sc.interrupted) clearPlayQueue();
      if (sc.inputTranscription?.text) tutorVoiceInBuf += sc.inputTranscription.text;
      if (sc.outputTranscription?.text) tutorVoiceOutBuf += sc.outputTranscription.text;
      for (const part of sc.modelTurn?.parts || []) {
        if (part.inlineData?.data) playPcmChunkStream(part.inlineData.data, 24000);
        if (part.text && !part.thought) tutorVoiceOutBuf += part.text;
      }
      const preview = [
        tutorVoiceInBuf ? `You: ${tutorVoiceInBuf}` : "",
        tutorVoiceOutBuf ? `Tutor: ${tutorVoiceOutBuf}` : "",
      ].filter(Boolean).join("\n");
      if (preview) renderTutorVoiceUiState({ transcriptText: preview });
      if (sc.turnComplete || sc.interactionStatus === "IDLE") {
        commitTutorVoiceTurn();
        renderTutorVoiceUiState({ stateText: tutorVoiceMuted ? "Mic muted" : "Listening — your turn..." });
      }
    };

    ws.onerror = () => {
      if (tutorVoiceWs === ws && !setupDone) {
        renderTutorVoiceUiState({ stateText: "Voice connection error", transcriptText: "Unable to connect Browser Gemini Live WebSocket." });
      }
    };
    ws.onclose = () => {
      if (tutorVoiceWs === ws && tutorVoiceActive) void stopTutorVoiceSession({ commitPending: true });
    };
    return;
  }

  if (window.location.protocol === "file:") {
    renderTutorVoiceUiState({
      stateText: "Voice unavailable on file://",
      transcriptText: "Add a Browser Gemini Key or run Express server for Voice-in-Chat.",
    });
    return;
  }

  tutorVoiceEngine = "server";
  const httpLiveUrl = resolveSiteUrl("api/live");
  const wsLiveUrl = httpLiveUrl.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
  const ws = new WebSocket(wsLiveUrl);
  tutorVoiceWs = ws;

  ws.onopen = () => {
    ws.send(JSON.stringify({
      type: "setup",
      mode: "thread",
      sampleRate: 16000,
      threadContext,
    }));
  };

  ws.onmessage = async ev => {
    const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
    if (msg.type === "ready") {
      try {
        await initTutorVoiceMic(16000);
        renderTutorVoiceUiState({
          stateText: "Listening — speak naturally...",
          transcriptText: "Voice-in-Chat ready (Server Gemini Live + 5-Layer KB Tools).",
        });
      } catch (err) {
        renderTutorVoiceUiState({
          stateText: "Microphone unavailable",
          transcriptText: err?.message || "Allow microphone access or click End Voice.",
        });
      }
      return;
    }
    if (msg.type === "interrupted") clearPlayQueue();
    if (msg.type === "toolEvent") {
      renderTutorVoiceUiState({ toolText: `${msg.name}: ${msg.summary || msg.status}` });
    }
    if (msg.type === "inputTranscript" && msg.text) tutorVoiceInBuf += msg.text;
    if (msg.type === "outputTranscript" && msg.text) tutorVoiceOutBuf += msg.text;
    if (msg.type === "text" && msg.text) tutorVoiceOutBuf += msg.text;
    if (msg.type === "audio" && msg.data) playPcmChunkStream(msg.data, 24000);
    const preview = [
      tutorVoiceInBuf ? `You: ${tutorVoiceInBuf}` : "",
      tutorVoiceOutBuf ? `Tutor: ${tutorVoiceOutBuf}` : "",
    ].filter(Boolean).join("\n");
    if (preview) renderTutorVoiceUiState({ transcriptText: preview });
    if (msg.type === "status" && (msg.interactionStatus === "IDLE" || msg.turnComplete)) {
      commitTutorVoiceTurn();
      renderTutorVoiceUiState({ stateText: tutorVoiceMuted ? "Mic muted" : "Listening — your turn..." });
    } else if (msg.type === "error") {
      renderTutorVoiceUiState({
        stateText: "Voice unavailable",
        transcriptText: msg.error || "Server Live Voice failed.",
      });
    }
  };

  ws.onerror = () => {
    if (tutorVoiceWs === ws) {
      renderTutorVoiceUiState({
        stateText: "Voice connection error",
        transcriptText: "Could not reach /api/live WebSocket.",
      });
    }
  };
  ws.onclose = () => {
    if (tutorVoiceWs === ws && tutorVoiceActive) void stopTutorVoiceSession({ commitPending: true });
  };
}

// =========================================================================
// Duet Tasks Tab (Approvals, Background Runs, Scheduled Reminders & Alerts)
// =========================================================================
let tasksInited = false;
let tasksFilterMode = "all";
let tasksServerJobs = [];
let tasksServerRuns = [];
let tasksWorkspaceFiles = [];
let tasksWorkspaceLease = null;
let tasksWorkspacePreview = null; // { path, content, bytes }

function openThreadInProjectMode(threadId) {
  if (!threadId) return;
  const threads = loadProjectThreads();
  if (threads.some(t => t.id === threadId)) {
    saveProjectThreads(threads, threadId);
  }
  switchMode("tutor");
}

async function previewTasksWorkspaceFile(filePath) {
  if (!filePath) return;
  try {
    const base = resolveWorkspaceApiUrl("sandbox-file");
    const url = `${base}?workspaceId=default&path=${encodeURIComponent(filePath)}`;
    const resp = await edgeRelayAwareFetch(url, { headers: edgeAuthHeaders(), cache: "no-store" });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok) {
      tasksWorkspacePreview = {
        path: data.path || filePath,
        content: String(data.content || ""),
        bytes: Number(data.bytes || 0),
        truncated: Boolean(data.truncated),
      };
      if (activeMode === "tasks") renderTasksView();
    }
  } catch {}
}

async function snapshotTasksWorkspace() {
  try {
    const resp = await edgeRelayAwareFetch(resolveWorkspaceApiUrl("sandbox-snapshot"), {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ workspaceId: "default" }),
    });
    const data = await resp.json().catch(() => ({}));
    const lbl = document.getElementById("tasksWorkspaceSummaryLabel");
    if (lbl) {
      lbl.textContent = data.ok
        ? `/workspace · Snapshot saved (${data.fileCount ?? tasksWorkspaceFiles.length} files)`
        : (data.error || "Snapshot unavailable");
    }
    await refreshTasksData();
  } catch {}
}

async function refreshTasksData() {
  const endpoints = getUnifiedEdgeEndpoints();
  const collected = [];
  const collectedRuns = [];
  if (window.location.protocol !== "file:") {
    try {
      const resp = await fetch(resolveSiteUrl("api/project/jobs"), { cache: "no-store" });
      if (resp.ok) {
        const d = await resp.json().catch(() => ({}));
        if (Array.isArray(d.jobs)) collected.push(...d.jobs);
      }
    } catch {}
    try {
      const rResp = await fetch(resolveSiteUrl("api/runs"), { cache: "no-store" });
      if (rResp.ok) {
        const rd = await rResp.json().catch(() => ({}));
        if (Array.isArray(rd.runs)) collectedRuns.push(...rd.runs);
      }
    } catch {}
    try {
      const fResp = await edgeRelayAwareFetch(resolveWorkspaceApiUrl("sandbox-files"), {
        headers: edgeAuthHeaders(),
        cache: "no-store",
      });
      if (fResp.ok) {
        const fd = await fResp.json().catch(() => ({}));
        if (Array.isArray(fd.files)) tasksWorkspaceFiles = fd.files;
        tasksWorkspaceLease = fd.lease || { state: fd.runtime || "warm", lastSnapshotAt: fd.lastSnapshotAt || "" };
      }
    } catch {}
  }
  if (isEdgeAuthActive() && endpoints) {
    if (endpoints.edgeJobsListUrl && endpoints.edgeJobsListUrl !== resolveSiteUrl("api/project/jobs")) {
      try {
        const r = await edgeFetchJson(endpoints.edgeJobsListUrl);
        if (r.ok && Array.isArray(r.data?.jobs)) {
          for (const j of r.data.jobs) {
            if (!collected.some(x => x.jobId === j.jobId)) collected.push(j);
          }
        }
      } catch {}
    }
    if (endpoints.runsUrl && endpoints.runsUrl !== resolveSiteUrl("api/runs")) {
      try {
        const rn = await edgeFetchJson(endpoints.runsUrl);
        if (rn.ok && Array.isArray(rn.data?.runs)) {
          for (const run of rn.data.runs) {
            if (!collectedRuns.some(x => x.runId === run.runId)) collectedRuns.push(run);
          }
        }
      } catch {}
    }
    if (endpoints.routinesUrl) {
      try {
        const rr = await edgeFetchJson(endpoints.routinesUrl);
        if (rr.ok && Array.isArray(rr.data?.routines)) {
          edgeRoutines = rr.data.routines.map(x => normalizeRoutineRecord(x));
        }
      } catch {}
    }
    if (endpoints.remindersUrl) {
      try {
        const rm = await edgeFetchJson(endpoints.remindersUrl);
        if (rm.ok && Array.isArray(rm.data?.reminders)) {
          edgeReminders = rm.data.reminders;
        }
      } catch {}
    }
    if (endpoints.outboxUrl) {
      try {
        const ob = await edgeFetchJson(`${endpoints.outboxUrl}?status=active`);
        if (ob.ok && Array.isArray(ob.data?.items)) {
          edgeOutboxItems = ob.data.items.map(item => normalizeOutboxItem(item));
        }
      } catch {}
    }
    if (endpoints.followupsUrl) {
      try {
        const fu = await edgeFetchJson(`${endpoints.followupsUrl}?status=all`);
        if (fu.ok && Array.isArray(fu.data?.followups)) {
          edgeFollowups = fu.data.followups.map(f => normalizeFollowupItem(f));
        }
      } catch {}
    }
    if (endpoints.quotaUrl) {
      try {
        const qt = await edgeFetchJson(endpoints.quotaUrl);
        if (qt.ok && qt.data?.quota) {
          edgeQuotaSummary = qt.data.quota;
        }
      } catch {}
    }
    if (endpoints.proactiveUrl) {
      try {
        const pr = await edgeFetchJson(endpoints.proactiveUrl);
        if (pr.ok && pr.data?.ok) {
          if (pr.data.calibration) saveLocalProactiveCalibration(pr.data.calibration);
          if (Array.isArray(pr.data.intentions)) saveLocalProspectiveIntentions(pr.data.intentions);
          if (Array.isArray(pr.data.auditLog)) saveLocalProactiveAudit(pr.data.auditLog);
        }
      } catch {}
    }
    if (endpoints.standingRulesUrl) {
      await refreshStandingRulesState();
    }
  } else if (window.location.protocol !== "file:") {
    try {
      const qResp = await fetch(resolveSiteUrl("api/project/quota"), { cache: "no-store" });
      if (qResp.ok) {
        const qd = await qResp.json().catch(() => ({}));
        if (qd?.quota) edgeQuotaSummary = qd.quota;
      }
    } catch {}
  }
  tasksServerJobs = collected;
  tasksServerRuns = collectedRuns;
  renderTasksView();
}

async function refreshTasksOutbox() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.outboxUrl) return;
  try {
    const ob = await edgeFetchJson(`${endpoints.outboxUrl}?status=active`);
    if (ob.ok && Array.isArray(ob.data?.items)) {
      edgeOutboxItems = ob.data.items.map(item => normalizeOutboxItem(item));
      if (activeMode === "tasks") renderTasksView();
    }
  } catch {}
}

async function refreshTasksFollowups() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.followupsUrl) return;
  try {
    const fu = await edgeFetchJson(`${endpoints.followupsUrl}?status=all`);
    if (fu.ok && Array.isArray(fu.data?.followups)) {
      edgeFollowups = fu.data.followups.map(f => normalizeFollowupItem(f));
      if (activeMode === "tasks") renderTasksView();
    }
  } catch {}
}

function renderTasksView() {
  const threads = loadProjectThreads();
  const mergedJobsMap = new Map();
  for (const j of tasksServerJobs) {
    if (j && j.jobId) mergedJobsMap.set(j.jobId, j);
  }
  for (const th of threads) {
    if (th.bgJobId && !mergedJobsMap.has(th.bgJobId)) {
      mergedJobsMap.set(th.bgJobId, {
        jobId: th.bgJobId,
        threadId: th.id,
        title: th.title,
        status: th.bgJobStatus || (th.status === "waiting" ? "waiting_approval" : th.status === "running" ? "running" : "done"),
        updatedAt: th.updatedAt,
      });
    } else if (th.status === "waiting" && !th.bgJobId) {
      mergedJobsMap.set(`thr_${th.id}`, {
        jobId: `thr_${th.id}`,
        threadId: th.id,
        title: th.title,
        status: "waiting_approval",
        updatedAt: th.updatedAt,
      });
    }
  }
  const allJobs = Array.from(mergedJobsMap.values());
  const counts = summarizeTaskCounts(allJobs, edgeReminders, edgeRoutines);

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setTxt("tasksCountApproval", counts.needsApproval);
  setTxt("tasksCountRunning", counts.running);
  setTxt("tasksCountScheduled", counts.scheduled);
  setTxt("tasksCountCompleted", counts.completed);

  const navTasksBtn = document.getElementById("navTasksBtn");
  if (navTasksBtn) {
    navTasksBtn.textContent = counts.needsApproval > 0
      ? `Tasks (${counts.needsApproval})`
      : (counts.running > 0 ? `Tasks (${counts.running})` : "Tasks");
  }

  const quotaBanner = document.getElementById("tasksQuotaBanner");
  if (quotaBanner) {
    const q = edgeQuotaSummary;
    if (!q || typeof q !== "object") {
      quotaBanner.classList.add("hidden");
      quotaBanner.innerHTML = "";
    } else {
      const total5h = Number(q.used5hTotal || 0);
      const limit5h = Number(q.max5hTotal || 120);
      const pct5h = Math.min(100, Math.round(Number(q.pct5hTotal || 0) * 100));
      const auto5h = Number(q.used5hAutonomous || 0);
      const limitAuto = Number(q.max5hAutonomous || 30);
      const total24h = Number(q.used24hTotal || 0);
      const limit24h = Number(q.max24hTotal || 480);
      const autoPressure = Math.max(
        Number(q.pct5hAutonomous || 0),
        Number(q.pct24hAutonomous || 0),
        Number(q.pct5hTotal || 0),
        Number(q.pct24hTotal || 0)
      );
      const totalPressure = Math.max(Number(q.pct5hTotal || 0), Number(q.pct24hTotal || 0));
      const autoPaused = q.allowAutonomous === false || q.tier === "exhausted";
      const autoCap = autoPaused ? "Paused" : autoPressure >= 0.9 ? "LOW" : autoPressure >= 0.7 ? "MEDIUM" : "";
      const interactiveCap = totalPressure >= 0.9 ? "MEDIUM" : "Unrestricted";
      const effortText = autoPaused
        ? "Autonomous Paused"
        : autoCap
        ? `Auto Cap: ${autoCap}`
        : "Full Effort";
      const statusCls = autoPaused ? "err" : (autoCap || pct5h >= 70) ? "warn" : "ok";
      quotaBanner.classList.remove("hidden");
      quotaBanner.innerHTML = `
        <div class="duet-quota-head">
          <strong>Unified Rolling Quota</strong>
          <span class="duet-status-text ${statusCls} tabular">${escapeHtml(effortText)}</span>
        </div>
        <div class="duet-quota-grid">
          <div class="duet-quota-item">
            <span class="duet-quota-label">5h Window</span>
            <span class="duet-quota-val tabular">${total5h} / ${limit5h} (${pct5h}%)</span>
          </div>
          <div class="duet-quota-item">
            <span class="duet-quota-label">5h Autonomous</span>
            <span class="duet-quota-val tabular">${auto5h} / ${limitAuto}</span>
          </div>
          <div class="duet-quota-item">
            <span class="duet-quota-label">24h Rolling</span>
            <span class="duet-quota-val tabular">${total24h} / ${limit24h}</span>
          </div>
          <div class="duet-quota-item">
            <span class="duet-quota-label">Interactive Cap</span>
            <span class="duet-quota-val tabular">${escapeHtml(interactiveCap)}</span>
          </div>
        </div>`;
    }
  }

  document.querySelectorAll("#tasksFilterTabs [data-tasks-filter]").forEach(b => {
    const active = b.dataset.tasksFilter === tasksFilterMode;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
  });

  const showBlock = (id, visible) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("hidden", !visible);
  };
  showBlock("tasksApprovalBlock", tasksFilterMode === "all" || tasksFilterMode === "waiting_approval");
  showBlock("tasksOutboxBlock", tasksFilterMode === "all" || tasksFilterMode === "done");
  showBlock("tasksJobsBlock", tasksFilterMode === "all" || tasksFilterMode === "running" || tasksFilterMode === "done");
  showBlock("tasksWorkspaceBlock", tasksFilterMode === "all");
  showBlock("tasksScheduledBlock", tasksFilterMode === "all" || tasksFilterMode === "scheduled");
  showBlock("tasksFollowupsBlock", tasksFilterMode === "all" || tasksFilterMode === "scheduled");
  showBlock("tasksProactiveBlock", tasksFilterMode === "all" || tasksFilterMode === "scheduled");
  showBlock("tasksStandingRulesBlock", tasksFilterMode === "all" || tasksFilterMode === "standing_rules");
  showBlock("tasksAlertsBlock", tasksFilterMode === "all");

  // 1. Pending Approvals
  const apprRoot = document.getElementById("tasksApprovalList");
  if (apprRoot) {
    const waitingThreads = threads.filter(t => t.status === "waiting" && (t.clarification?.pendingToolAction || t.clarification?.question));
    apprRoot.innerHTML = "";
    if (!waitingThreads.length) {
      apprRoot.innerHTML = `<div class="card meta">No tools or workers waiting for your approval.</div>`;
    } else {
      waitingThreads.forEach(th => {
        const card = document.createElement("div");
        card.className = "card";
        const head = document.createElement("div");
        head.className = "tutor-panel-head";
        head.style.marginBottom = "8px";
        head.innerHTML = `<strong>${escapeHtml(th.title || "Worker Thread")}</strong>`;
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "batch-btn";
        openBtn.textContent = "Open Thread";
        openBtn.onclick = () => openThreadInProjectMode(th.id);
        head.appendChild(openBtn);
        card.appendChild(head);

        const body = document.createElement("div");
        card.appendChild(body);
        const clar = th.clarification || {};
        if (clar.kind === "browser_takeover") {
          const sId = clar.sessionId || clar.pendingToolAction?.sessionId || "";
          const rId = clar.runId || clar.pendingToolAction?.runId || "";
          body.innerHTML = `<div class="meta" style="margin-bottom:8px;">${escapeHtml(clar.question || "Paused at login or 2FA wall.")}</div>`;
          const takeBtn = document.createElement("button");
          takeBtn.type = "button";
          takeBtn.className = "good-btn";
          takeBtn.textContent = "Take Control";
          takeBtn.onclick = () => void openBrowserTakeoverModal(sId, rId);
          body.appendChild(takeBtn);
        } else if (clar.kind === "paused_resumable") {
          const rJobId = clar.jobId || th.bgJobId || "";
          body.innerHTML = `<div class="meta" style="margin-bottom:8px;">${escapeHtml(clar.question || "Run paused cleanly at checkpoint.")}</div>`;
          const resBtn = document.createElement("button");
          resBtn.type = "button";
          resBtn.className = "good-btn";
          resBtn.textContent = "Resume Run";
          resBtn.onclick = () => void resumeBackgroundJobById(rJobId, th.id);
          body.appendChild(resBtn);
        } else if ((clar.kind === "mcp_write_approval" || clar.kind === "client_tool_request") && clar.pendingToolAction) {
          mountMcpApprovalEditor(body, clar.pendingToolAction, clar, {
            onApprove: args => void resolveMcpToolApproval(th.id, { approved: true, args }),
            onDeny: () => void resolveMcpToolApproval(th.id, { approved: false }),
          });
        } else {
          body.innerHTML = `<div class="meta">${escapeHtml(clar.question || "Clarification requested.")}</div>`;
        }
        apprRoot.appendChild(card);
      });
    }
  }

  // 2. Durable Multi-Step & Background Runs
  const jobsRoot = document.getElementById("tasksJobsList");
  if (jobsRoot) {
    const runsByJob = new Map();
    for (const r of tasksServerRuns) {
      if (r && r.jobId) runsByJob.set(r.jobId, r);
    }
    const mergedDisplay = allJobs.map(j => {
      const matchedRun = runsByJob.get(j.jobId);
      return matchedRun ? { ...j, durableRun: matchedRun } : j;
    });
    for (const r of tasksServerRuns) {
      if (r && (!r.jobId || !mergedJobsMap.has(r.jobId))) {
        mergedDisplay.push({
          jobId: r.jobId || r.runId,
          threadId: r.threadId,
          title: r.kind === "synthesize" ? "Coordinator Synthesis Run" : "Durable Cloud Run",
          status: r.status,
          updatedAt: r.updatedAt,
          durableRun: r,
        });
      }
    }
    const filteredJobs = mergedDisplay.filter(j => {
      const s = String(j.durableRun?.status || j.status || "").toLowerCase();
      if (tasksFilterMode === "running") return s === "running" || s === "queued" || s === "pending";
      if (tasksFilterMode === "done") return s === "done" || s === "completed" || s === "failed" || s === "error";
      return true;
    });
    jobsRoot.innerHTML = "";
    if (!filteredJobs.length) {
      jobsRoot.innerHTML = `<div class="card meta">No durable or background study runs matching this filter.</div>`;
    } else {
      filteredJobs.slice(0, 20).forEach(j => {
        const dr = j.durableRun || null;
        const s = String(dr?.status || j.status || "done").toLowerCase();
        const th = threads.find(t => t.id === j.threadId);
        const badgeInfo = dr ? formatRunStatusBadge(dr.status) : null;
        const badge = badgeInfo ? badgeInfo.label : s.toUpperCase();
        const badgeTone = badgeInfo?.tone !== undefined
          ? badgeInfo.tone
          : (s.includes("paused") || s === "waiting_approval" ? "warn" : s === "running" ? "ok" : s === "error" || s === "failed" ? "err" : "");
        const roundText = dr ? `Round ${Number(dr.currentRound || 0)}/${Number(dr.maxSteps || 16)} · ${dr.sandboxMode === "browser_tier0" ? "Browser Tier-0" : "Cloud VM"}` : "";
        const row = document.createElement("div");
        row.className = "card";
        row.innerHTML = `
          <div class="row" style="align-items:center;">
            <div>
              <strong>${escapeHtml(th?.title || j.title || dr?.runId || j.jobId)}</strong>
              <div class="duet-card-meta-line tabular">
                <span class="duet-status-text ${escapeHtml(badgeTone)}">${escapeHtml(badge)}</span>
                ${roundText ? ` · ${escapeHtml(roundText)}` : ""}
                · ${escapeHtml(dr?.runId || j.jobId)}
                ${j.updatedAt ? ` · ${escapeHtml(String(j.updatedAt).slice(0, 16).replace("T", " "))}` : ""}
              </div>
            </div>
            <div class="btns" data-role="actions"></div>
          </div>`;
        const runSteps = Array.isArray(dr?.steps) ? dr.steps : [];
        if (runSteps.length > 0) {
          const det = document.createElement("details");
          det.className = "tutor-trace-drawer";
          const stepRows = runSteps.map(st => `
            <div class="tutor-trace-row">
              <div class="tutor-trace-left">
                <span class="trace-kind ${["kb", "workspace", "browser", "mcp", "sandbox", "vm"].includes(st.kind) ? st.kind : "kb"}">#${Number(st.seq || 0)}</span>
                <code>${escapeHtml(st.toolName || st.kind || "step")}</code>
                ${st.summary ? `<span class="meta">${escapeHtml(st.summary)}</span>` : ""}
              </div>
              <span class="meta tabular">${escapeHtml(st.status || "done")}${st.durationMs ? ` · ${st.durationMs}ms` : ""}</span>
            </div>`).join("");
          det.innerHTML = `
            <summary class="tutor-trace-summary">
              <span>Checkpointed Run Steps</span>
              <span class="tabular">${runSteps.length} step${runSteps.length === 1 ? "" : "s"}</span>
            </summary>
            <div class="tutor-trace-list">${stepRows}</div>`;
          row.appendChild(det);
        } else if (Array.isArray(j.traceSteps) && j.traceSteps.length > 0) {
          const det = document.createElement("details");
          det.className = "tutor-trace-drawer";
          const rows = j.traceSteps.map(tr => {
            const kindCls = ["kb", "workspace", "browser", "mcp", "sandbox"].includes(tr.kind) ? tr.kind : "kb";
            const stepName = tr.toolName || tr.name || "step";
            const stepSlot = tr.slot || tr.slotOrHost || "";
            return `
              <div class="tutor-trace-row">
                <div class="tutor-trace-left">
                  <span class="trace-kind ${kindCls}">${escapeHtml(kindCls)}</span>
                  <code>${escapeHtml(stepName)}</code>
                  ${stepSlot ? `<span class="meta">${escapeHtml(stepSlot)}</span>` : ""}
                </div>
                <span class="meta tabular">${escapeHtml(tr.status || "done")}${tr.durationMs ? ` · ${tr.durationMs}ms` : ""}</span>
              </div>`;
          }).join("");
          det.innerHTML = `
            <summary class="tutor-trace-summary">
              <span>Execution Trace</span>
              <span class="tabular">${j.traceSteps.length} step${j.traceSteps.length === 1 ? "" : "s"}</span>
            </summary>
            <div class="tutor-trace-list">${rows}</div>`;
          row.appendChild(det);
        }
        const actions = row.querySelector('[data-role="actions"]');
        if (j.threadId && th) {
          const openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.className = "batch-btn";
          openBtn.textContent = "Open Thread";
          openBtn.onclick = () => openThreadInProjectMode(j.threadId);
          actions.appendChild(openBtn);
        }
        if (s === "paused_browser_takeover" || s === "paused_takeover") {
          const sId = j.pendingToolAction?.sessionId || j.sessionId || dr?.pendingToolAction?.sessionId || "";
          const takeBtn = document.createElement("button");
          takeBtn.type = "button";
          takeBtn.className = "good-btn";
          takeBtn.textContent = "Take Control";
          takeBtn.onclick = () => void openBrowserTakeoverModal(sId, dr?.runId || j.runId || "");
          actions.appendChild(takeBtn);
        }
        if (s === "paused_resumable" && j.jobId && !j.jobId.startsWith("thr_")) {
          const resBtn = document.createElement("button");
          resBtn.type = "button";
          resBtn.className = "good-btn";
          resBtn.textContent = "Resume Run";
          resBtn.onclick = () => void resumeBackgroundJobById(j.jobId, j.threadId || "");
          actions.appendChild(resBtn);
        }
        if ((s === "running" || s === "queued" || s === "paused_resumable" || s === "paused_browser_takeover" || s === "paused_takeover") && (j.threadId || dr?.runId)) {
          const stopBtn = document.createElement("button");
          stopBtn.type = "button";
          stopBtn.className = "rec-btn";
          stopBtn.textContent = "Cancel";
          stopBtn.onclick = async () => {
            if (j.threadId && th) {
              await cancelBackgroundJob(j.threadId);
            } else if (dr?.runId && endpoints?.runCancelUrl) {
              await edgeRelayAwareFetch(endpoints.runCancelUrl(dr.runId), {
                method: "POST",
                headers: edgeAuthHeaders(),
              }).catch(() => {});
            }
            await refreshTasksData();
          };
          actions.appendChild(stopBtn);
        }
        jobsRoot.appendChild(row);
      });
    }
  }

  // 2b. Persistent Cloud Workspace (/workspace)
  const wsLbl = document.getElementById("tasksWorkspaceSummaryLabel");
  if (wsLbl) {
    const leaseTxt = tasksWorkspaceLease?.status || tasksWorkspaceLease?.state || "ready";
    const snapTxt = tasksWorkspaceLease?.lastSnapshotAt ? ` · Snap ${String(tasksWorkspaceLease.lastSnapshotAt).slice(0, 16).replace("T", " ")}` : "";
    wsLbl.textContent = `/workspace · ${tasksWorkspaceFiles.length} file${tasksWorkspaceFiles.length === 1 ? "" : "s"} · ${leaseTxt}${snapTxt}`;
  }
  const wsRoot = document.getElementById("tasksWorkspaceList");
  if (wsRoot) {
    wsRoot.innerHTML = "";
    if (!tasksWorkspaceFiles.length) {
      wsRoot.innerHTML = `<div class="card meta">No files in /workspace yet. Cloud VM runs and Python/Node scripts that write artifacts will persist files here across turns and snapshots.</div>`;
    } else {
      tasksWorkspaceFiles.slice(0, 40).forEach(f => {
        const card = document.createElement("div");
        card.className = "card";
        const isPreviewed = tasksWorkspacePreview && tasksWorkspacePreview.path === f.path;
        card.innerHTML = `
          <div class="row" style="align-items:center;">
            <div>
              <code>${escapeHtml(f.path)}</code>
              <div class="duet-card-meta-line tabular">${Number(f.sizeBytes ?? f.bytes ?? 0)} B${f.updatedAt ? ` · ${escapeHtml(String(f.updatedAt).slice(0, 16).replace("T", " "))}` : ""}</div>
            </div>
            <div class="btns">
              <button type="button" class="batch-btn" data-role="preview">${isPreviewed ? "Hide" : "Inspect"}</button>
            </div>
          </div>
          ${isPreviewed ? `<pre class="sandbox-runner-pre" style="margin-top:8px;">${escapeHtml(tasksWorkspacePreview.content)}</pre>` : ""}`;
        card.querySelector('[data-role="preview"]').onclick = () => {
          if (isPreviewed) {
            tasksWorkspacePreview = null;
            renderTasksView();
          } else {
            void previewTasksWorkspaceFile(f.path);
          }
        };
        wsRoot.appendChild(card);
      });
    }
  }

  // 3. Scheduled Reminders & Routines
  const schedRoot = document.getElementById("tasksScheduledList");
  if (schedRoot) {
    schedRoot.innerHTML = "";
    const activeRoutines = edgeRoutines.filter(r => r && r.enabled && Number(r.nextRunMs || 0) > 0);
    if (!edgeReminders.length && !activeRoutines.length) {
      schedRoot.innerHTML = `<div class="card meta">No scheduled reminders or routines active. Create one in Project (Remind) or Make.</div>`;
    } else {
      activeRoutines.forEach(r => {
        const nextStr = new Date(Number(r.nextRunMs)).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        const row = document.createElement("div");
        row.className = "card";
        row.innerHTML = `
          <div class="row" style="align-items:center;">
            <div>
              <strong>${escapeHtml(r.title)}</strong>
              <div class="duet-card-meta-line tabular">Routine · ${escapeHtml(r.scheduleKind)} (${escapeHtml(r.scheduleValue || "webhook")}) · Next ${escapeHtml(nextStr)}</div>
            </div>
            <div class="btns">
              <button type="button" class="batch-btn" data-role="manage">Manage in Make</button>
            </div>
          </div>`;
        row.querySelector('[data-role="manage"]').onclick = () => switchMode("make");
        schedRoot.appendChild(row);
      });
      edgeReminders.forEach(rem => {
        const dueStr = new Date(Number(rem.fireAtMs || Date.now())).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        const row = document.createElement("div");
        row.className = "card";
        row.innerHTML = `
          <div class="row" style="align-items:center;">
            <div>
              <strong>${escapeHtml(rem.message || "Study Reminder")}</strong>
              <div class="duet-card-meta-line tabular">Reminder · Due ${escapeHtml(dueStr)}${rem.threadTitle ? ` · ${escapeHtml(rem.threadTitle)}` : ""}</div>
            </div>
            <div class="btns" data-role="actions"></div>
          </div>`;
        if (rem.threadId) {
          const openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.className = "batch-btn";
          openBtn.textContent = "Open Thread";
          openBtn.onclick = () => openThreadInProjectMode(rem.threadId);
          row.querySelector('[data-role="actions"]').appendChild(openBtn);
        }
        schedRoot.appendChild(row);
      });
    }
  }

  // 4. Alerts Inbox
  const alertsRoot = document.getElementById("tasksAlertsList");
  if (alertsRoot) {
    const sorted = sortNotificationsNewestFirst(edgeNotifications);
    alertsRoot.innerHTML = "";
    if (!sorted.length) {
      alertsRoot.innerHTML = `<div class="card meta">No alerts logged yet.</div>`;
    } else {
      sorted.slice(0, 15).forEach(n => {
        const row = document.createElement("div");
        row.className = "card";
        row.innerHTML = `
          <div class="row" style="align-items:center;">
            <div>
              <strong>${escapeHtml(n.title || "Notification")}</strong>
              ${n.body ? `<div class="meta">${escapeHtml(n.body)}</div>` : ""}
              <div class="duet-card-meta-line tabular">${escapeHtml(formatNotificationTimeLabel(n.createdAt) || "")} · ${n.read ? "Read" : "Unread"}</div>
            </div>
            <div class="btns" data-role="actions"></div>
          </div>`;
        if (n.threadId) {
          const openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.className = "batch-btn";
          openBtn.textContent = "Open Thread";
          openBtn.onclick = () => openThreadInProjectMode(n.threadId);
          row.querySelector('[data-role="actions"]').appendChild(openBtn);
        }
        alertsRoot.appendChild(row);
      });
    }
  }

  // 5. Deliverables Outbox
  const outboxRoot = document.getElementById("tasksOutboxList");
  const outboxCountLbl = document.getElementById("tasksOutboxCountLabel");
  const outboxClearBtn = document.getElementById("tasksOutboxClearBtn");
  const activeOutbox = (Array.isArray(edgeOutboxItems) ? edgeOutboxItems : []).filter(item => item.status !== "dismissed");
  const unreadOutboxCount = activeOutbox.filter(item => item.status === "unread").length;
  if (outboxCountLbl) {
    outboxCountLbl.textContent = activeOutbox.length
      ? `(${unreadOutboxCount} unread · ${activeOutbox.length} active)`
      : "";
  }
  if (outboxClearBtn) {
    outboxClearBtn.disabled = !isEdgeAuthActive() || !activeOutbox.length;
  }
  if (outboxRoot) {
    outboxRoot.innerHTML = "";
    if (!isEdgeAuthActive()) {
      outboxRoot.innerHTML = `<div class="card meta">Sign in via top-right <strong>Sign In</strong> to view deliverables queued by background workers, routines, and follow-ups.</div>`;
    } else if (!activeOutbox.length) {
      outboxRoot.innerHTML = `<div class="card meta">Deliverables Outbox is clear. Finished background study briefs, post-approval outputs, and follow-ups appear here.</div>`;
    } else {
      const endpoints = getUnifiedEdgeEndpoints();
      activeOutbox.slice(0, 20).forEach(item => {
        const card = document.createElement("div");
        card.className = `card duet-outbox-card${item.status === "unread" ? " unread" : ""}`;
        const timeStr = formatNotificationTimeLabel(item.createdAt) || String(item.createdAt || "").slice(0, 16).replace("T", " ");
        const showPreview = item.contentPreview && item.contentPreview.trim() && item.contentPreview.trim() !== item.summary.trim();
        const artifactHtml = Array.isArray(item.artifacts) && item.artifacts.length
          ? `<div class="duet-card-meta-line">${item.artifacts.map(a => `<span class="meta-tag">${escapeHtml(a.title || a.type || "Artifact")}</span>`).join("")}</div>`
          : "";
        card.innerHTML = `
          <div class="row" style="align-items:flex-start;">
            <div style="flex:1;min-width:220px;">
              <strong>${escapeHtml(item.title || "Study Deliverable")}</strong>
              <div class="duet-card-meta-line tabular">
                <span class="duet-status-text ${item.status === "unread" ? "ok" : ""}">${item.status === "unread" ? "UNREAD" : "READ"}</span>
                · ${escapeHtml(String(item.kind || "study").toUpperCase())}
                ${item.priority === "urgent" ? ` · <span class="duet-status-text warn">URGENT</span>` : ""}
                ${timeStr ? ` · ${escapeHtml(timeStr)}` : ""}
              </div>
              ${item.summary ? `<div class="meta" style="margin-top:5px;">${escapeHtml(item.summary)}</div>` : ""}
              ${showPreview ? `<div class="duet-outbox-preview">${escapeHtml(item.contentPreview)}</div>` : ""}
              ${artifactHtml}
            </div>
            <div class="btns" data-role="actions"></div>
          </div>`;
        const actions = card.querySelector('[data-role="actions"]');
        if (item.status === "unread" && endpoints?.outboxReadUrl) {
          const readBtn = document.createElement("button");
          readBtn.type = "button";
          readBtn.className = "batch-btn";
          readBtn.textContent = "Mark Read";
          readBtn.onclick = async () => {
            const res = await edgeFetchJson(endpoints.outboxReadUrl(item.id), { method: "POST" });
            if (res.ok) {
              edgeOutboxItems = edgeOutboxItems.map(x => (x.id === item.id ? { ...x, status: "read", readAt: res.data?.readAt || new Date().toISOString() } : x));
              renderTasksView();
            }
          };
          actions.appendChild(readBtn);
        }
        if (item.kind === "browser_takeover" && (item.sessionId || item.runId)) {
          const takeBtn = document.createElement("button");
          takeBtn.type = "button";
          takeBtn.className = "good-btn";
          takeBtn.textContent = "Take Control";
          takeBtn.onclick = () => void openBrowserTakeoverModal(item.sessionId || "", item.runId || "");
          actions.appendChild(takeBtn);
        }
        if (item.threadId) {
          const openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.className = "batch-btn";
          openBtn.textContent = "Open Thread";
          openBtn.onclick = () => openThreadInProjectMode(item.threadId);
          actions.appendChild(openBtn);
        }
        if (endpoints?.outboxDismissUrl) {
          const dismissBtn = document.createElement("button");
          dismissBtn.type = "button";
          dismissBtn.className = "rec-btn";
          dismissBtn.textContent = "Dismiss";
          dismissBtn.onclick = async () => {
            const res = await edgeFetchJson(endpoints.outboxDismissUrl(item.id), { method: "POST" });
            if (res.ok) {
              edgeOutboxItems = edgeOutboxItems.filter(x => x.id !== item.id);
              renderTasksView();
            }
          };
          actions.appendChild(dismissBtn);
        }
        outboxRoot.appendChild(card);
      });
    }
  }

  // 6. Proactive Agent Follow-Ups
  const fuRoot = document.getElementById("tasksFollowupsList");
  const fuForm = document.getElementById("tasksFollowupForm");
  const fuToggleBtn = document.getElementById("tasksFollowupToggleBtn");
  if (fuForm) fuForm.classList.toggle("hidden", !tasksFollowupFormOpen);
  if (fuToggleBtn) fuToggleBtn.setAttribute("aria-expanded", tasksFollowupFormOpen ? "true" : "false");
  if (fuRoot) {
    fuRoot.innerHTML = "";
    const sortedFollowups = [...(Array.isArray(edgeFollowups) ? edgeFollowups : [])]
      .sort((a, b) => {
        const rank = s => (s === "running" ? 0 : s === "pending" ? 1 : 2);
        const diff = rank(a.status) - rank(b.status);
        return diff !== 0 ? diff : Number(a.dueAtMs || 0) - Number(b.dueAtMs || 0);
      });
    if (!isEdgeAuthActive()) {
      fuRoot.innerHTML = `<div class="card meta">Sign in to schedule or cancel autonomous agent follow-ups.</div>`;
    } else if (!sortedFollowups.length) {
      fuRoot.innerHTML = `<div class="card meta">No agent follow-ups scheduled. Click <strong>+ Schedule Follow-Up</strong> or let the tutor schedule a proactive check-in.</div>`;
    } else {
      const endpoints = getUnifiedEdgeEndpoints();
      sortedFollowups.slice(0, 15).forEach(fu => {
        const card = document.createElement("div");
        card.className = "card";
        const dueStr = new Date(Number(fu.dueAtMs || Date.now())).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        const st = String(fu.status || "pending").toLowerCase();
        const stCls = st === "pending" ? "warn" : st === "running" || st === "completed" ? "ok" : "";
        card.innerHTML = `
          <div class="row" style="align-items:flex-start;">
            <div style="flex:1;min-width:220px;">
              <strong>${escapeHtml(fu.reason || "Proactive Agent Check-In")}</strong>
              <div class="duet-card-meta-line tabular">
                <span class="duet-status-text ${stCls}">${escapeHtml(st.toUpperCase())}</span>
                · Role: ${escapeHtml(fu.targetRole || "coordinator")}
                · Due ${escapeHtml(dueStr)}
              </div>
              ${fu.prompt ? `<div class="meta" style="margin-top:4px;">${escapeHtml(fu.prompt)}</div>` : ""}
            </div>
            <div class="btns" data-role="actions"></div>
          </div>`;
        const actions = card.querySelector('[data-role="actions"]');
        if (fu.threadId) {
          const openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.className = "batch-btn";
          openBtn.textContent = "Open Thread";
          openBtn.onclick = () => openThreadInProjectMode(fu.threadId);
          actions.appendChild(openBtn);
        }
        if (st === "pending" && endpoints?.followupDeleteUrl) {
          const cancelBtn = document.createElement("button");
          cancelBtn.type = "button";
          cancelBtn.className = "rec-btn";
          cancelBtn.textContent = "Cancel";
          cancelBtn.onclick = async () => {
            const res = await edgeFetchJson(endpoints.followupDeleteUrl(fu.id), { method: "DELETE" });
            if (res.ok) {
              edgeFollowups = edgeFollowups.map(x => (x.id === fu.id ? { ...x, status: "cancelled" } : x));
              renderTasksView();
            }
          };
          actions.appendChild(cancelBtn);
        }
        fuRoot.appendChild(card);
      });
    }
  }

  // 7. Proactive Policy & Prospective Memory
  renderProactivePolicySection();

  // 8. Standing Rules & Hard-Block Policy
  renderStandingRulesSection();

  renderMorningBriefCard("tasks");
}

// =========================================================================
// Standing Rules Management & Hard-Block Policy UI
// =========================================================================
const STANDING_RULES_KEY = "aikb_standing_rules_v1";
const STANDING_RULE_AUDIT_KEY = "aikb_standing_rule_audit_v1";

let tasksStandingFormOpen = false;
let tasksStandingFilterMode = "all";
let tasksStandingSearchQuery = "";

function loadLocalStandingRules() {
  try {
    const raw = JSON.parse(safeGet(STANDING_RULES_KEY, "[]"));
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const norm = normalizeStandingRule(item);
      if (norm.toolName) out.push(norm);
    }
    return out.slice(0, 120);
  } catch {
    return [];
  }
}

function saveLocalStandingRules(rules = []) {
  const clean = [];
  for (const item of Array.isArray(rules) ? rules : []) {
    if (!item || typeof item !== "object") continue;
    const norm = normalizeStandingRule(item);
    if (norm.toolName) clean.push(norm);
  }
  const bounded = clean.slice(0, 120);
  safeSet(STANDING_RULES_KEY, JSON.stringify(bounded));
  return bounded;
}

function loadLocalStandingRuleAudit() {
  try {
    const raw = JSON.parse(safeGet(STANDING_RULE_AUDIT_KEY, "[]"));
    return normalizeStandingRuleAuditLog(Array.isArray(raw) ? raw : []);
  } catch {
    return [];
  }
}

function saveLocalStandingRuleAudit(list = []) {
  const clean = normalizeStandingRuleAuditLog(Array.isArray(list) ? list : []);
  safeSet(STANDING_RULE_AUDIT_KEY, JSON.stringify(clean));
  return clean;
}

function recordLocalStandingRuleDecision(entry = {}) {
  const audit = appendStandingRuleAuditEntry(loadLocalStandingRuleAudit(), entry, Date.now());
  saveLocalStandingRuleAudit(audit);
  if (entry.decision === "auto_approved" && entry.ruleId) {
    const nowIso = new Date().toISOString();
    const rules = loadLocalStandingRules().map(r => (
      r.id === entry.ruleId
        ? { ...r, hitCount: Number(r.hitCount || 0) + 1, lastMatchedAt: nowIso }
        : r
    ));
    saveLocalStandingRules(rules);
  }
  scheduleEdgeWorkspaceSync();
  if (activeMode === "tasks") renderStandingRulesSection();
  return audit;
}

async function refreshStandingRulesState() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.standingRulesUrl) return;
  try {
    const res = await edgeFetchJson(endpoints.standingRulesUrl);
    if (res.ok && res.data?.ok) {
      if (Array.isArray(res.data.rules)) saveLocalStandingRules(res.data.rules);
      if (Array.isArray(res.data.auditLog)) saveLocalStandingRuleAudit(res.data.auditLog);
      if (activeMode === "tasks") renderStandingRulesSection();
    }
  } catch {}
}

async function upsertClientStandingRule(candidate = {}, meta = {}) {
  const checked = validateStandingRuleCandidate(candidate, meta);
  if (!checked.ok) {
    return checked;
  }
  const endpoints = getUnifiedEdgeEndpoints();
  if (isEdgeAuthActive() && endpoints?.standingRulesUrl) {
    try {
      const res = await edgeFetchJson(endpoints.standingRulesUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...checked.rule, meta }),
      });
      if (!res.ok) {
        return {
          ok: false,
          hardBlocked: Boolean(res.data?.hardBlocked || res.status === 403),
          error: res.data?.error || `Failed to save Standing Rule (HTTP ${res.status})`,
        };
      }
      if (Array.isArray(res.data?.rules)) saveLocalStandingRules(res.data.rules);
      if (Array.isArray(res.data?.auditLog)) saveLocalStandingRuleAudit(res.data.auditLog);
      renderStandingRulesSection();
      return { ok: true, rule: res.data?.rule || checked.rule };
    } catch (err) {
      return { ok: false, error: err?.message || "Failed to save Standing Rule." };
    }
  }

  const prev = loadLocalStandingRules().filter(r => r.id !== checked.rule.id);
  saveLocalStandingRules([checked.rule, ...prev]);
  scheduleEdgeWorkspaceSync();
  renderStandingRulesSection();
  return { ok: true, rule: checked.rule };
}

async function toggleClientStandingRule(ruleId, patch = {}) {
  const existing = loadLocalStandingRules();
  const nextLocal = existing.map(r => {
    if (r.id !== ruleId) return r;
    const enabled = typeof patch.enabled === "boolean" ? patch.enabled : !r.enabled;
    return { ...r, enabled };
  });
  saveLocalStandingRules(nextLocal);
  scheduleEdgeWorkspaceSync();
  renderStandingRulesSection();

  const endpoints = getUnifiedEdgeEndpoints();
  if (isEdgeAuthActive() && endpoints?.standingRuleItemUrl) {
    try {
      const res = await edgeFetchJson(endpoints.standingRuleItemUrl(ruleId), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.ok && Array.isArray(res.data?.rules)) {
        saveLocalStandingRules(res.data.rules);
        renderStandingRulesSection();
      }
    } catch {}
  }
}

async function deleteClientStandingRule(ruleId) {
  const nextLocal = loadLocalStandingRules().filter(r => r.id !== ruleId);
  saveLocalStandingRules(nextLocal);
  scheduleEdgeWorkspaceSync();
  renderStandingRulesSection();

  const endpoints = getUnifiedEdgeEndpoints();
  if (isEdgeAuthActive() && endpoints?.standingRuleItemUrl) {
    try {
      const res = await edgeFetchJson(endpoints.standingRuleItemUrl(ruleId), { method: "DELETE" });
      if (res.ok && Array.isArray(res.data?.rules)) {
        saveLocalStandingRules(res.data.rules);
        renderStandingRulesSection();
      }
    } catch {}
  }
}

function setTasksStandingFormNotice(msg = "", kind = "info") {
  const el = document.getElementById("tasksStandingFormNotice");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

function applyStandingPresetToForm(preset) {
  if (!preset) return;
  const toolInput = document.getElementById("tasksStandingToolInput");
  const scopeKindSel = document.getElementById("tasksStandingScopeKindSelect");
  const scopeValInput = document.getElementById("tasksStandingScopeValInput");
  const argPredInput = document.getElementById("tasksStandingArgPredInput");
  const labelInput = document.getElementById("tasksStandingLabelInput");
  const ttlSel = document.getElementById("tasksStandingTtlSelect");

  if (toolInput) toolInput.value = preset.toolName || "";
  if (labelInput) labelInput.value = preset.label || "";
  if (ttlSel) ttlSel.value = "permanent";

  if (preset.workspaceSlot) {
    if (scopeKindSel) scopeKindSel.value = "workspaceSlot";
    if (scopeValInput) scopeValInput.value = preset.workspaceSlot;
  } else if (preset.connectorId) {
    if (scopeKindSel) scopeKindSel.value = "connectorId";
    if (scopeValInput) scopeValInput.value = preset.connectorId;
  } else if (preset.predicates?.language) {
    if (scopeKindSel) scopeKindSel.value = "language";
    if (scopeValInput) scopeValInput.value = preset.predicates.language;
  } else if (preset.predicates?.urlOrigin) {
    if (scopeKindSel) scopeKindSel.value = "urlOrigin";
    if (scopeValInput) scopeValInput.value = preset.predicates.urlOrigin;
  }

  if (argPredInput) {
    const prefixEntries = Object.entries(preset.predicates?.argPrefix || {});
    const eqEntries = Object.entries(preset.predicates?.argEquals || {});
    if (prefixEntries.length) {
      argPredInput.value = `${prefixEntries[0][0]}=${prefixEntries[0][1]}*`;
    } else if (eqEntries.length) {
      argPredInput.value = `${eqEntries[0][0]}=${eqEntries[0][1]}`;
    } else {
      argPredInput.value = "";
    }
  }
  setTasksStandingFormNotice(`Loaded preset "${preset.label}". Review scope or click Save Standing Rule.`, "info");
}

async function submitStandingRuleForm() {
  const toolName = document.getElementById("tasksStandingToolInput")?.value.trim() || "";
  const scopeKind = document.getElementById("tasksStandingScopeKindSelect")?.value || "workspaceSlot";
  const scopeVal = document.getElementById("tasksStandingScopeValInput")?.value.trim() || "";
  const argPredRaw = document.getElementById("tasksStandingArgPredInput")?.value.trim() || "";
  const ttlMode = document.getElementById("tasksStandingTtlSelect")?.value || "permanent";
  const label = document.getElementById("tasksStandingLabelInput")?.value.trim() || "";

  if (!toolName) {
    setTasksStandingFormNotice("Tool Name is required.", "err");
    return;
  }

  const category = toolName.startsWith("ws_")
    ? "workspace"
    : toolName.startsWith("mcp__")
    ? "mcp"
    : toolName.startsWith("web_")
    ? "browser"
    : toolName.startsWith("wasm_")
    ? "sandbox"
    : scopeKind === "connectorId"
    ? "mcp"
    : scopeKind === "urlOrigin" || scopeKind === "allowedDomains"
    ? "browser"
    : scopeKind === "language"
    ? "sandbox"
    : "workspace";

  const predicates = {};
  let workspaceSlot = "";
  let connectorId = "";

  if (scopeKind === "workspaceSlot" && scopeVal) {
    workspaceSlot = scopeVal.toLowerCase();
  } else if (scopeKind === "connectorId" && scopeVal) {
    connectorId = scopeVal;
  } else if (scopeKind === "urlOrigin" && scopeVal) {
    predicates.urlOrigin = scopeVal;
  } else if (scopeKind === "allowedDomains" && scopeVal) {
    predicates.allowedDomains = scopeVal.split(",").map(s => s.trim()).filter(Boolean);
  } else if (scopeKind === "pathPrefix" && scopeVal) {
    predicates.pathPrefix = scopeVal;
  } else if (scopeKind === "language" && scopeVal) {
    predicates.language = scopeVal.toLowerCase();
    predicates.maxTimeoutMs = 10000;
  }

  if (argPredRaw && argPredRaw.includes("=")) {
    const eqIdx = argPredRaw.indexOf("=");
    const k = argPredRaw.slice(0, eqIdx).trim();
    const rawV = argPredRaw.slice(eqIdx + 1).trim();
    if (k && rawV) {
      if (rawV.endsWith("*")) {
        predicates.argPrefix = { [k]: rawV.slice(0, -1).trim() };
      } else if (["folder", "title", "summary", "selector", "path"].includes(k)) {
        predicates.argPrefix = { [k]: rawV };
      } else {
        predicates.argEquals = { [k]: rawV };
      }
    }
  }

  const candidate = {
    label: label || `${toolName} · ${scopeVal || "scoped"}`,
    source: "manual",
    category,
    toolName,
    rawToolName: toolName.includes("__") ? toolName.split("__").slice(2).join("__") : toolName,
    connectorId,
    workspaceSlot,
    predicates,
    ttlMode,
  };

  const res = await upsertClientStandingRule(candidate);
  if (!res.ok) {
    setTasksStandingFormNotice(res.error || "Rule validation failed.", "err");
    return;
  }

  const resetIds = ["tasksStandingToolInput", "tasksStandingScopeValInput", "tasksStandingArgPredInput", "tasksStandingLabelInput"];
  resetIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  tasksStandingFormOpen = false;
  setTasksStandingFormNotice("");
  renderStandingRulesSection();
}

function renderStandingRulesSection() {
  const rules = loadLocalStandingRules();
  const auditLog = loadLocalStandingRuleAudit();
  const nowMs = Date.now();
  const metrics = summarizeStandingRulesMetrics(rules, auditLog, nowMs);

  const setMetric = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setMetric("tasksStandingMetricActive", metrics.activeCount);
  setMetric("tasksStandingMetricAutoToday", metrics.autoApprovedToday);
  setMetric("tasksStandingMetricTaint", metrics.taintSuspendedCount);
  setMetric("tasksStandingMetricLocked", metrics.hardBlockedCategoriesCount);

  const summaryEl = document.getElementById("tasksStandingSummaryMeta");
  if (summaryEl) {
    summaryEl.textContent = `${metrics.activeCount} active · ${metrics.pausedCount} paused · Auto-approve suspended automatically on tainted turns · ${metrics.hardBlockedCategoriesCount} locked categories`;
  }

  const formEl = document.getElementById("tasksStandingForm");
  const newBtn = document.getElementById("tasksStandingNewBtn");
  if (formEl) formEl.classList.toggle("hidden", !tasksStandingFormOpen);
  if (newBtn) newBtn.setAttribute("aria-expanded", tasksStandingFormOpen ? "true" : "false");

  const presetsEl = document.getElementById("tasksStandingPresets");
  if (presetsEl) {
    presetsEl.innerHTML = "";
    getPackStandingRulePresets(getActiveDomainPack()).forEach(preset => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "batch-btn standing-preset-btn";
      btn.textContent = preset.label;
      btn.onclick = () => applyStandingPresetToForm(preset);
      presetsEl.appendChild(btn);
    });
  }

  document.querySelectorAll("#tasksStandingFilterTabs [data-standing-filter]").forEach(btn => {
    const active = btn.dataset.standingFilter === tasksStandingFilterMode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });

  const searchInput = document.getElementById("tasksStandingSearchInput");
  if (searchInput && searchInput.value !== tasksStandingSearchQuery) {
    searchInput.value = tasksStandingSearchQuery;
  }

  const rulesRoot = document.getElementById("tasksStandingRulesList");
  const lockedWrap = document.getElementById("tasksStandingLockedWrap");
  const showRules = tasksStandingFilterMode !== "locked";
  const showLocked = tasksStandingFilterMode === "all" || tasksStandingFilterMode === "locked";
  if (rulesRoot) rulesRoot.classList.toggle("hidden", !showRules);
  if (lockedWrap) lockedWrap.classList.toggle("hidden", !showLocked);

  if (rulesRoot && showRules) {
    const needle = tasksStandingSearchQuery.trim().toLowerCase();
    const filtered = rules.filter(rule => {
      const isExpired = Number(rule.expiresAtMs || 0) > 0 && nowMs >= Number(rule.expiresAtMs);
      const isActive = rule.enabled !== false && !isExpired;
      if (tasksStandingFilterMode === "active" && !isActive) return false;
      if (tasksStandingFilterMode === "paused" && isActive) return false;
      if (!needle) return true;
      const hay = [
        rule.label,
        rule.toolName,
        rule.rawToolName,
        rule.workspaceSlot,
        rule.connectorId,
        formatStandingRuleScopeSummary(rule),
      ].join(" ").toLowerCase();
      return hay.includes(needle);
    });

    rulesRoot.innerHTML = "";
    if (!filtered.length) {
      rulesRoot.innerHTML = rules.length
        ? `<div class="card meta">No Standing Rules match the current filter or search.</div>`
        : `<div class="card meta">No Standing Rules yet. Promote an approval card with <strong>Always Allow Matching...</strong> or click <strong>+ New Rule</strong> to configure a scoped auto-approve predicate.</div>`;
    } else {
      filtered.forEach(rule => {
        const isExpired = Number(rule.expiresAtMs || 0) > 0 && nowMs >= Number(rule.expiresAtMs);
        const isActive = rule.enabled !== false && !isExpired;
        const statusCls = isActive ? "ok" : "warn";
        const statusLbl = isExpired ? "EXPIRED" : isActive ? "ACTIVE" : "PAUSED";
        const ttlLabel = rule.ttlMode === "permanent" || !rule.expiresAtMs
          ? "Permanent"
          : `Lease (${rule.ttlMode})`;
        const scopeStr = formatStandingRuleScopeSummary(rule) || "Scoped predicate";

        const card = document.createElement("div");
        card.className = "card standing-rule-card";
        card.innerHTML = `
          <div class="row standing-rule-row">
            <div class="standing-rule-main">
              <strong>${escapeHtml(rule.label || rule.toolName)}</strong>
              <div class="duet-card-meta-line standing-rule-meta tabular">
                <span class="duet-status-text ${statusCls}">${statusLbl}</span>
                <span><code>${escapeHtml(rule.toolName)}</code></span>
                <span>${escapeHtml(scopeStr)}</span>
                <span>${escapeHtml(ttlLabel)}</span>
                <span>Hits: ${Number(rule.hitCount || 0)}</span>
              </div>
            </div>
            <div class="btns" data-role="actions"></div>
          </div>`;

        const actions = card.querySelector('[data-role="actions"]');
        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "batch-btn";
        toggleBtn.textContent = rule.enabled ? "Pause" : "Resume";
        toggleBtn.setAttribute("aria-label", `${rule.enabled ? "Pause" : "Resume"} ${rule.label || rule.toolName}`);
        toggleBtn.onclick = () => void toggleClientStandingRule(rule.id, { enabled: !rule.enabled });
        actions.appendChild(toggleBtn);

        const revokeBtn = document.createElement("button");
        revokeBtn.type = "button";
        revokeBtn.className = "rec-btn";
        revokeBtn.textContent = "Revoke";
        revokeBtn.setAttribute("aria-label", `Revoke ${rule.label || rule.toolName}`);
        revokeBtn.onclick = () => void deleteClientStandingRule(rule.id);
        actions.appendChild(revokeBtn);

        rulesRoot.appendChild(card);
      });
    }
  }

  const lockedRoot = document.getElementById("tasksStandingLockedList");
  if (lockedRoot && showLocked) {
    lockedRoot.innerHTML = "";
    HARD_BLOCK_CATEGORIES.forEach(cat => {
      const card = document.createElement("div");
      card.className = "card standing-locked-card";
      card.innerHTML = `
        <div class="standing-locked-head">
          <strong>${escapeHtml(cat.label)}</strong>
          <span class="duet-status-text err">LOCKED</span>
        </div>
        <div class="meta standing-locked-desc">${escapeHtml(cat.description)}</div>`;
      lockedRoot.appendChild(card);
    });
  }

  const auditRoot = document.getElementById("tasksStandingAuditList");
  if (auditRoot) {
    auditRoot.innerHTML = "";
    if (!auditLog.length) {
      auditRoot.innerHTML = `<div class="card meta">No Standing Rule matches or taint suspensions recorded yet.</div>`;
    } else {
      auditLog.slice(-10).reverse().forEach(entry => {
        const card = document.createElement("div");
        card.className = "card";
        const cls = entry.decision === "auto_approved" ? "ok" : entry.decision === "hard_block_enforced" ? "err" : "warn";
        const lbl = entry.decision === "auto_approved"
          ? "AUTO-APPROVED"
          : entry.decision === "hard_block_enforced"
          ? "HARD-BLOCKED"
          : "SUSPENDED (TAINT)";
        const timeStr = formatNotificationTimeLabel(entry.timestamp) || String(entry.timestamp || "").slice(11, 19);
        card.innerHTML = `
          <div>
            <strong>${escapeHtml(entry.ruleLabel || entry.toolName || "Standing Rule Check")}</strong>
            <div class="duet-card-meta-line standing-rule-meta tabular">
              <span class="duet-status-text ${cls}">${lbl}</span>
              <span><code>${escapeHtml(entry.toolName || "")}</code></span>
              <span>${escapeHtml(entry.runtime || "express")}</span>
              ${timeStr ? `<span>${escapeHtml(timeStr)}</span>` : ""}
            </div>
            ${entry.summary ? `<div class="meta standing-audit-summary">${escapeHtml(entry.summary)}</div>` : ""}
          </div>`;
        auditRoot.appendChild(card);
      });
    }
  }
}

function initStandingRulesBindings() {
  document.querySelectorAll("#tasksStandingFilterTabs [data-standing-filter]").forEach(btn => {
    btn.onclick = () => {
      tasksStandingFilterMode = btn.dataset.standingFilter || "all";
      renderStandingRulesSection();
    };
  });

  const searchInput = document.getElementById("tasksStandingSearchInput");
  if (searchInput) {
    searchInput.oninput = () => {
      tasksStandingSearchQuery = searchInput.value || "";
      renderStandingRulesSection();
    };
  }

  const newBtn = document.getElementById("tasksStandingNewBtn");
  if (newBtn) {
    newBtn.onclick = () => {
      tasksStandingFormOpen = !tasksStandingFormOpen;
      setTasksStandingFormNotice("");
      renderStandingRulesSection();
    };
  }

  const cancelBtn = document.getElementById("tasksStandingCancelBtn");
  if (cancelBtn) {
    cancelBtn.onclick = () => {
      tasksStandingFormOpen = false;
      setTasksStandingFormNotice("");
      renderStandingRulesSection();
    };
  }

  const saveBtn = document.getElementById("tasksStandingSaveBtn");
  if (saveBtn) {
    saveBtn.onclick = () => void submitStandingRuleForm();
  }
}

// =========================================================================
// Proactive Policy, Prospective Memory, Replay & 3T Adaptive Nudge Engine
// =========================================================================
const PROACTIVE_CAL_KEY = "ai_kb_proactive_cal_v1";
const PROACTIVE_INTS_KEY = "ai_kb_proactive_ints_v1";
const PROACTIVE_AUDIT_KEY = "ai_kb_proactive_audit_v1";
const PROACTIVE_PRACTICED_KEY = "ai_kb_proactive_practiced_v1";

let tasksProactiveFormOpen = false;
let proactiveActiveNudge = null; // { intention, cueMatch, posdp }
let proactiveReplayCache = new Map(); // id -> replay result

function loadLocalProactiveCalibration() {
  try {
    const raw = JSON.parse(safeGet(PROACTIVE_CAL_KEY, "null"));
    return raw ? normalizeProactivityCalibration(raw) : { ...DEFAULT_PROACTIVITY_CALIBRATION };
  } catch {
    return { ...DEFAULT_PROACTIVITY_CALIBRATION };
  }
}

function saveLocalProactiveCalibration(cal) {
  const norm = normalizeProactivityCalibration(cal);
  safeSet(PROACTIVE_CAL_KEY, JSON.stringify(norm));
  return norm;
}

function getProactiveIntentionsStorageKey(pack = getActiveDomainPack()) {
  if (!pack || pack.id === DEFAULT_DOMAIN_PACK_ID) return PROACTIVE_INTS_KEY;
  return `${PROACTIVE_INTS_KEY}::${pack.id}`;
}

function loadLocalProspectiveIntentions() {
  const pack = getActiveDomainPack();
  const key = getProactiveIntentionsStorageKey(pack);
  const defaults = getPackProspectiveIntentions(pack);
  try {
    const raw = JSON.parse(safeGet(key, "null"));
    if (!Array.isArray(raw)) {
      return defaults.map(x => normalizeProspectiveIntention(x));
    }
    return raw.map(x => normalizeProspectiveIntention(x)).slice(0, 30);
  } catch {
    return defaults.map(x => normalizeProspectiveIntention(x));
  }
}

function saveLocalProspectiveIntentions(list) {
  const pack = getActiveDomainPack();
  const key = getProactiveIntentionsStorageKey(pack);
  const clean = (Array.isArray(list) ? list : []).map(x => normalizeProspectiveIntention(x)).slice(0, 30);
  safeSet(key, JSON.stringify(clean));
  return clean;
}

function loadLocalProactiveAudit() {
  try {
    const raw = JSON.parse(safeGet(PROACTIVE_AUDIT_KEY, "[]"));
    return Array.isArray(raw) ? raw.map(e => normalizeAuditDecisionEntry(e)).slice(0, 40) : [];
  } catch {
    return [];
  }
}

function saveLocalProactiveAudit(list) {
  const clean = (Array.isArray(list) ? list : []).map(e => normalizeAuditDecisionEntry(e)).slice(0, 40);
  safeSet(PROACTIVE_AUDIT_KEY, JSON.stringify(clean));
  return clean;
}

function loadPracticedTopicTimestamps() {
  try {
    const raw = JSON.parse(safeGet(PROACTIVE_PRACTICED_KEY, "{}"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function markTopicPracticedNow(topicOrSubject = "") {
  const key = String(topicOrSubject || "").trim().toLowerCase();
  if (!key) return;
  const map = loadPracticedTopicTimestamps();
  map[key] = Date.now();
  safeSet(PROACTIVE_PRACTICED_KEY, JSON.stringify(map));
}

function getObservedFocusState() {
  const cal = loadLocalProactiveCalibration();
  const hasQuizUnchecked = Boolean(
    activeMode === "studio" &&
    studioSubMode === "quiz" &&
    parsedBrief?.items?.some(it => !quizState?.checked?.[it.id])
  );
  return resolveCurrentFocusState({
    activeMode,
    studioSubMode,
    calcPhase: calcSession?.phase || "idle",
    quizActive: hasQuizUnchecked,
    voiceActive: Boolean(tutorVoiceActive),
    dndEnabled: Boolean(cal.dndEnabled),
  });
}

function gatherProactiveStudyState() {
  const localTracks = loadSavedTrackEntries();
  const j = DATA?.journey || {};
  const allMistakes = [...localTracks, ...(Array.isArray(j.mistakes) ? j.mistakes : [])];
  const calcHistory = Array.isArray(calcStore?.history) ? calcStore.history : [];
  const deckStats = computeDeckStats(flashcardDeck, loadSm2Progress(), todayIso());
  return {
    mistakes: allMistakes.slice(0, 80),
    mocks: Array.isArray(j.mocks) ? j.mocks.slice(0, 30) : [],
    topTopics: Array.isArray(j.top_topics) ? j.top_topics.slice(0, 20) : [],
    calcHistory: calcHistory.slice(0, 20),
    dueCards: Number(deckStats?.due || 0),
    prelimsDays: Number(j.prelims_days || 0),
    historySignals: {
      recentPracticedTopics: loadPracticedTopicTimestamps(),
    },
  };
}

async function refreshProactiveState() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.proactiveUrl) return;
  try {
    const res = await edgeFetchJson(endpoints.proactiveUrl);
    if (res.ok && res.data?.ok) {
      if (res.data.calibration) saveLocalProactiveCalibration(res.data.calibration);
      if (Array.isArray(res.data.intentions)) saveLocalProspectiveIntentions(res.data.intentions);
      if (Array.isArray(res.data.auditLog)) saveLocalProactiveAudit(res.data.auditLog);
      if (activeMode === "tasks") renderTasksView();
    }
  } catch {}
}

function renderProactiveNudgeBar() {
  const bar = document.getElementById("proactiveNudgeBar");
  if (!bar) return;
  const focus = getObservedFocusState();
  if (!proactiveActiveNudge || ["active_quiz", "active_calc", "active_voice", "dnd"].includes(focus)) {
    bar.classList.add("hidden");
    return;
  }
  const titleEl = document.getElementById("proactiveNudgeTitle");
  const sumEl = document.getElementById("proactiveNudgeSummary");
  if (titleEl) titleEl.textContent = proactiveActiveNudge.intention?.title || "Proactive Study Suggestion";
  if (sumEl) {
    sumEl.textContent = `${proactiveActiveNudge.cueMatch?.evidenceSummary || ""} · ${proactiveActiveNudge.posdp?.rationale || ""}`;
  }
  bar.classList.remove("hidden");
}

async function applyProactiveCalibrationUpdate(patch = {}) {
  const cur = loadLocalProactiveCalibration();
  let next = { ...cur };
  if (typeof patch.dndEnabled === "boolean") next.dndEnabled = patch.dndEnabled;
  if (patch.posture) next.posture = patch.posture;
  if (patch.outcome) next = recordInterventionFeedback(next, patch.outcome, Date.now());
  next = saveLocalProactiveCalibration(next);
  renderProactiveNudgeBar();
  if (activeMode === "tasks") renderProactivePolicySection();

  const endpoints = getUnifiedEdgeEndpoints();
  if (isEdgeAuthActive() && endpoints?.proactiveFeedbackUrl) {
    try {
      const res = await edgeFetchJson(endpoints.proactiveFeedbackUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.ok && res.data?.calibration) {
        saveLocalProactiveCalibration(res.data.calibration);
        if (Array.isArray(res.data.auditLog)) saveLocalProactiveAudit(res.data.auditLog);
        if (activeMode === "tasks") renderProactivePolicySection();
      }
    } catch {}
  }
}

async function evaluateProactiveCuesNow({ recordDecision = true } = {}) {
  const cal = loadLocalProactiveCalibration();
  const intentions = loadLocalProspectiveIntentions();
  const auditLog = loadLocalProactiveAudit();
  const studyState = gatherProactiveStudyState();
  const focusState = getObservedFocusState();

  const evaluation = evaluateProspectiveIntentions({
    intentions,
    studyState,
    focusState,
    calibration: cal,
    recentDecisions: auditLog,
    nowMs: Date.now(),
  });

  const lead = evaluation.results[0] || null;
  if (recordDecision) {
    if (lead) {
      const entry = normalizeAuditDecisionEntry({
        candidateId: lead.intention.id,
        title: lead.intention.title,
        source: lead.intention.triggerType,
        focusState,
        decision: lead.posdp.decision,
        netValue: lead.posdp.netValue,
        expectedUtility: lead.posdp.expectedUtility,
        interruptionCost: lead.posdp.interruptionCost,
        optionValueOfWaiting: lead.posdp.optionValueOfWaiting,
        staleReason: lead.posdp.staleReason,
        rationale: lead.posdp.rationale,
        contentHash: lead.candidate.contentHash,
        createdAt: new Date().toISOString(),
        createdAtMs: Date.now(),
      });
      saveLocalProactiveAudit([entry, ...auditLog]);
    } else {
      const entry = normalizeAuditDecisionEntry({
        candidateId: "eval_sweep",
        title: "Prospective Cue Sweep",
        source: "prospective_sweep",
        focusState,
        decision: "ABSTAIN",
        netValue: 0,
        expectedUtility: 0,
        interruptionCost: 0,
        optionValueOfWaiting: 0,
        staleReason: "no_cue_threshold_crossed",
        rationale: `Abstained: evaluated ${evaluation.evaluatedCount} active intention(s); no study trigger thresholds crossed.`,
        contentHash: createDecisionHash(`sweep:${evaluation.evaluatedCount}:${focusState}`),
        createdAt: new Date().toISOString(),
        createdAtMs: Date.now(),
      });
      saveLocalProactiveAudit([entry, ...auditLog]);
    }
  }

  proactiveActiveNudge = evaluation.topIntervene || null;

  const endpoints = getUnifiedEdgeEndpoints();
  if (isEdgeAuthActive() && endpoints?.proactiveEvaluateUrl) {
    try {
      const res = await edgeFetchJson(endpoints.proactiveEvaluateUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studyState, focusState, recordDecision }),
      });
      if (res.ok && res.data?.ok) {
        if (res.data.calibration) saveLocalProactiveCalibration(res.data.calibration);
        if (Array.isArray(res.data.auditLog)) saveLocalProactiveAudit(res.data.auditLog);
        if (res.data.evaluation?.topIntervene) {
          proactiveActiveNudge = res.data.evaluation.topIntervene;
        }
      }
    } catch {}
  }

  renderProactiveNudgeBar();
  if (activeMode === "tasks") renderProactivePolicySection();
  return evaluation;
}

async function handleProactiveNudgeAction(outcome) {
  const current = proactiveActiveNudge;
  proactiveActiveNudge = null;
  renderProactiveNudgeBar();
  await applyProactiveCalibrationUpdate({ outcome });

  if (!current) return;
  if (outcome === "accepted") {
    const act = current.intention?.suggestedAction || "open_drill";
    markTopicPracticedNow(current.intention?.subject || current.intention?.id || "");
    if (act === "open_studio") {
      studioSubMode = "flashcards";
      switchMode("studio", { backFrom: activeMode });
    } else {
      openProjectTutorWithSeed({
        prompt: current.intention?.actionPrompt || `Targeted drill for ${current.intention?.title || "Weak Topic"}`,
        topicScope: current.intention?.subject || "",
        searchIntent: "studio_remediate",
        outcomeFilter: "WEAK",
      });
    }
  } else if (outcome === "deferred") {
    const endpoints = getUnifiedEdgeEndpoints();
    if (isEdgeAuthActive() && endpoints?.outboxUrl) {
      try {
        await edgeFetchJson(endpoints.outboxUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "followup",
            title: `Cue Deferred: ${current.intention?.title || "Study Cue"}`,
            summary: current.cueMatch?.evidenceSummary || "Queued from proactive nudge bar.",
            contentPreview: current.intention?.actionPrompt || "",
          }),
        });
        void refreshTasksOutbox();
      } catch {}
    }
  }
}

function setTasksProactiveFormNotice(msg = "", kind = "info") {
  const el = document.getElementById("tasksProactiveFormNotice");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

async function submitProactiveIntentionForm() {
  const title = document.getElementById("tasksIntentionTitleInput")?.value.trim() || "";
  const activePack = getActiveDomainPack();
  const triggerType = document.getElementById("tasksIntentionTriggerSelect")?.value || "error_recurrence";
  const subject = document.getElementById("tasksIntentionSubjectInput")?.value.trim() || activePack.shortLabel || activePack.name;
  const topicPattern = document.getElementById("tasksIntentionPatternInput")?.value.trim() || subject;
  const threshold = Number.parseInt(document.getElementById("tasksIntentionThresholdInput")?.value || "2", 10) || 2;
  const cooldownHours = Number.parseInt(document.getElementById("tasksIntentionCooldownInput")?.value || "12", 10) || 12;
  const actionPrompt = document.getElementById("tasksIntentionPromptInput")?.value.trim() || "";

  if (!title) {
    setTasksProactiveFormNotice("Intention title is required.", "err");
    return;
  }

  const item = normalizeProspectiveIntention({
    title,
    triggerType,
    subject,
    topicPattern,
    threshold,
    cooldownHours,
    actionPrompt: actionPrompt || `Run targeted remediation for ${title}.`,
    enabled: true,
  });

  const existing = loadLocalProspectiveIntentions().filter(x => x.id !== item.id);
  saveLocalProspectiveIntentions([item, ...existing]);

  const endpoints = getUnifiedEdgeEndpoints();
  if (isEdgeAuthActive() && endpoints?.proactiveIntentionsUrl) {
    try {
      const res = await edgeFetchJson(endpoints.proactiveIntentionsUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item),
      });
      if (res.ok && Array.isArray(res.data?.intentions)) {
        saveLocalProspectiveIntentions(res.data.intentions);
      }
    } catch {}
  }

  document.getElementById("tasksIntentionTitleInput").value = "";
  document.getElementById("tasksIntentionPatternInput").value = "";
  document.getElementById("tasksIntentionPromptInput").value = "";
  tasksProactiveFormOpen = false;
  setTasksProactiveFormNotice("");
  renderProactivePolicySection();
}

function renderProactivePolicySection() {
  const cal = loadLocalProactiveCalibration();
  const focus = getObservedFocusState();
  const summaryEl = document.getElementById("tasksProactiveSummaryMeta");
  if (summaryEl) {
    const trustPct = Math.round(Number(cal.trustScore || 0.78) * 100);
    const sens = Number(cal.interruptionSensitivity || 1).toFixed(2);
    summaryEl.textContent = `Focus: ${focus} · Trust: ${trustPct}% · Sensitivity: ${sens}x · Accepted: ${cal.acceptedCount} · Dismissed: ${cal.dismissedCount}`;
  }

  const postureSel = document.getElementById("tasksProactivePostureSelect");
  if (postureSel) postureSel.value = cal.posture || "balanced";

  const dndBtn = document.getElementById("tasksProactiveDndBtn");
  if (dndBtn) {
    dndBtn.textContent = cal.dndEnabled ? "Deep Focus: On" : "Deep Focus: Off";
    dndBtn.setAttribute("aria-pressed", cal.dndEnabled ? "true" : "false");
    dndBtn.classList.toggle("good-btn", Boolean(cal.dndEnabled));
    dndBtn.classList.toggle("batch-btn", !cal.dndEnabled);
  }

  const formEl = document.getElementById("tasksProactiveForm");
  const newBtn = document.getElementById("tasksProactiveNewBtn");
  if (formEl) formEl.classList.toggle("hidden", !tasksProactiveFormOpen);
  if (newBtn) newBtn.setAttribute("aria-expanded", tasksProactiveFormOpen ? "true" : "false");

  const listRoot = document.getElementById("tasksProactiveIntentionsList");
  const intentions = loadLocalProspectiveIntentions();
  const studyState = gatherProactiveStudyState();
  if (listRoot) {
    listRoot.innerHTML = "";
    if (!intentions.length) {
      listRoot.innerHTML = `<div class="card meta">No prospective memory intentions defined. Click <strong>+ New Intention</strong> to monitor study signals cleanly.</div>`;
    } else {
      intentions.forEach(item => {
        const card = document.createElement("div");
        card.className = "card";
        const replay = proactiveReplayCache.get(item.id);
        const replayHtml = replay
          ? `<div class="proactive-replay-note tabular">
              Historical Replay (${replay.totalHistoricalEvents} study events): <strong>${replay.matchedEvents}</strong> matched · Would trigger: <strong>${replay.wouldTriggerCount}</strong> · Would abstain: <strong>${replay.wouldAbstainCount}</strong> · Est. precision: <strong>${replay.estimatedPrecisionPct}%</strong>
              ${replay.sampleMatches?.length ? `<div class="meta proactive-card-sub">Samples: ${escapeHtml(replay.sampleMatches.join(" | "))}</div>` : ""}
            </div>`
          : "";
        card.innerHTML = `
          <div class="row proactive-card-row">
            <div class="proactive-card-main">
              <strong>${escapeHtml(item.title)}</strong>
              <div class="duet-card-meta-line proactive-meta-line tabular">
                <span class="duet-status-text ${item.enabled ? "ok" : "warn"}">${item.enabled ? "ACTIVE" : "PAUSED"}</span>
                <span>Trigger: ${escapeHtml(item.triggerType)}</span>
                <span>Scope: ${escapeHtml(item.subject)}</span>
                <span>Threshold: ${Number(item.threshold)}</span>
                <span>Cooldown: ${Number(item.cooldownHours)}h</span>
              </div>
              ${item.actionPrompt ? `<div class="meta proactive-card-sub">${escapeHtml(item.actionPrompt)}</div>` : ""}
              ${replayHtml}
            </div>
            <div class="btns" data-role="actions"></div>
          </div>`;
        const actions = card.querySelector('[data-role="actions"]');

        const replayBtn = document.createElement("button");
        replayBtn.type = "button";
        replayBtn.className = "batch-btn";
        replayBtn.textContent = "Replay History";
        replayBtn.onclick = () => {
          const out = runHistoricalReplayCheck(item, studyState);
          proactiveReplayCache.set(item.id, out);
          renderProactivePolicySection();
        };
        actions.appendChild(replayBtn);

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "batch-btn";
        toggleBtn.textContent = item.enabled ? "Pause" : "Enable";
        toggleBtn.onclick = async () => {
          const updated = { ...item, enabled: !item.enabled };
          const all = loadLocalProspectiveIntentions().map(x => (x.id === item.id ? updated : x));
          saveLocalProspectiveIntentions(all);
          renderProactivePolicySection();
          const endpoints = getUnifiedEdgeEndpoints();
          if (isEdgeAuthActive() && endpoints?.proactiveIntentionsUrl) {
            await edgeFetchJson(endpoints.proactiveIntentionsUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(updated),
            }).catch(() => {});
          }
        };
        actions.appendChild(toggleBtn);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "rec-btn";
        delBtn.textContent = "Delete";
        delBtn.onclick = async () => {
          saveLocalProspectiveIntentions(loadLocalProspectiveIntentions().filter(x => x.id !== item.id));
          proactiveReplayCache.delete(item.id);
          renderProactivePolicySection();
          const endpoints = getUnifiedEdgeEndpoints();
          if (isEdgeAuthActive() && endpoints?.proactiveIntentionDeleteUrl) {
            await edgeFetchJson(endpoints.proactiveIntentionDeleteUrl(item.id), { method: "DELETE" }).catch(() => {});
          }
        };
        actions.appendChild(delBtn);
        listRoot.appendChild(card);
      });
    }
  }

  const auditRoot = document.getElementById("tasksProactiveAuditList");
  const auditLog = loadLocalProactiveAudit();
  if (auditRoot) {
    auditRoot.innerHTML = "";
    if (!auditLog.length) {
      auditRoot.innerHTML = `<div class="card meta">No POSDP intervention or abstention checks logged yet. Click <strong>Evaluate Cues Now</strong> above to test timing and utility gating.</div>`;
    } else {
      auditLog.slice(0, 10).forEach(entry => {
        const card = document.createElement("div");
        card.className = "card";
        const decCls =
          entry.decision === "INTERVENE_NOW"
            ? "ok"
            : entry.decision === "ABSTAIN"
              ? "err"
              : "warn";
        const timeStr = formatNotificationTimeLabel(entry.createdAt) || String(entry.createdAt || "").slice(11, 19);
        card.innerHTML = `
          <div>
            <strong>${escapeHtml(entry.title || "Proactive Evaluation")}</strong>
            <div class="duet-card-meta-line proactive-meta-line tabular">
              <span class="duet-status-text ${decCls}">${escapeHtml(entry.decision)}</span>
              <span>Focus: ${escapeHtml(entry.focusState)}</span>
              <span>Net: ${Number(entry.netValue).toFixed(2)} (Util ${Number(entry.expectedUtility).toFixed(2)} - Cost ${Number(entry.interruptionCost).toFixed(2)} - Wait ${Number(entry.optionValueOfWaiting).toFixed(2)})</span>
              ${timeStr ? `<span>${escapeHtml(timeStr)}</span>` : ""}
            </div>
            ${entry.rationale ? `<div class="meta proactive-card-sub">${escapeHtml(entry.rationale)}</div>` : ""}
          </div>`;
        auditRoot.appendChild(card);
      });
    }
  }
}

function setTasksFollowupNotice(msg = "", kind = "info") {
  const el = document.getElementById("tasksFollowupNotice");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

async function submitTasksFollowupForm() {
  if (!isEdgeAuthActive()) {
    setTasksFollowupNotice("Sign in first to schedule agent follow-ups.", "err");
    openAuthWorkspaceModal();
    return;
  }
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.followupsUrl) {
    setTasksFollowupNotice("Follow-up API unavailable in file:// preview.", "err");
    return;
  }
  const reason = document.getElementById("tasksFollowupReasonInput")?.value.trim() || "Scheduled proactive check-in";
  const delayMinutes = Math.max(1, Math.min(10080, Number.parseInt(document.getElementById("tasksFollowupDelayInput")?.value || "60", 10) || 60));
  const targetRole = document.getElementById("tasksFollowupRoleSelect")?.value || "coordinator";
  const prompt = document.getElementById("tasksFollowupPromptInput")?.value.trim() || "";
  if (!prompt) {
    setTasksFollowupNotice("Follow-up agent prompt is required.", "err");
    return;
  }
  setTasksFollowupNotice("Scheduling follow-up...", "info");
  try {
    const activeThreadId = getTutorThreadsState()?.activeId || "thread-coordinator";
    const res = await edgeFetchJson(endpoints.followupsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        threadId: activeThreadId,
        targetRole,
        delayMinutes,
        reason,
        prompt,
      }),
    });
    if (!res.ok || !res.data?.followup) {
      throw new Error(res.data?.error || `HTTP ${res.status}`);
    }
    const created = normalizeFollowupItem(res.data.followup);
    edgeFollowups = [created, ...edgeFollowups.filter(f => f.id !== created.id)];
    document.getElementById("tasksFollowupReasonInput").value = "";
    document.getElementById("tasksFollowupPromptInput").value = "";
    tasksFollowupFormOpen = false;
    setTasksFollowupNotice("", "info");
    renderTasksView();
  } catch (err) {
    setTasksFollowupNotice(err?.message || "Failed to schedule follow-up.", "err");
  }
}

function initProactivePolicyBindings() {
  const postureSel = document.getElementById("tasksProactivePostureSelect");
  if (postureSel) {
    postureSel.onchange = () => void applyProactiveCalibrationUpdate({ posture: postureSel.value });
  }
  const dndBtn = document.getElementById("tasksProactiveDndBtn");
  if (dndBtn) {
    dndBtn.onclick = () => {
      const cur = loadLocalProactiveCalibration();
      void applyProactiveCalibrationUpdate({ dndEnabled: !cur.dndEnabled });
    };
  }
  const evalBtn = document.getElementById("tasksProactiveEvaluateBtn");
  if (evalBtn) {
    evalBtn.onclick = () => void evaluateProactiveCuesNow({ recordDecision: true });
  }
  const newBtn = document.getElementById("tasksProactiveNewBtn");
  if (newBtn) {
    newBtn.onclick = () => {
      tasksProactiveFormOpen = !tasksProactiveFormOpen;
      setTasksProactiveFormNotice("");
      renderProactivePolicySection();
    };
  }
  const cancelBtn = document.getElementById("tasksIntentionCancelBtn");
  if (cancelBtn) {
    cancelBtn.onclick = () => {
      tasksProactiveFormOpen = false;
      setTasksProactiveFormNotice("");
      renderProactivePolicySection();
    };
  }
  const replayDraftBtn = document.getElementById("tasksIntentionReplayDraftBtn");
  if (replayDraftBtn) {
    replayDraftBtn.onclick = () => {
      const activePack = getActiveDomainPack();
      const draft = {
        title: document.getElementById("tasksIntentionTitleInput")?.value.trim() || "Draft Cue",
        triggerType: document.getElementById("tasksIntentionTriggerSelect")?.value || "error_recurrence",
        subject: document.getElementById("tasksIntentionSubjectInput")?.value.trim() || activePack.shortLabel || activePack.name,
        topicPattern: document.getElementById("tasksIntentionPatternInput")?.value.trim() || "",
        threshold: Number.parseInt(document.getElementById("tasksIntentionThresholdInput")?.value || "2", 10) || 2,
      };
      const rep = runHistoricalReplayCheck(draft, gatherProactiveStudyState());
      setTasksProactiveFormNotice(
        `Replay: ${rep.matchedEvents}/${rep.totalHistoricalEvents} matches · Would trigger ${rep.wouldTriggerCount}x · Would abstain ${rep.wouldAbstainCount}x · Est. precision ${rep.estimatedPrecisionPct}%`,
        "ok"
      );
    };
  }
  const saveBtn = document.getElementById("tasksIntentionSaveBtn");
  if (saveBtn) {
    saveBtn.onclick = () => void submitProactiveIntentionForm();
  }
  const nudgeAccept = document.getElementById("proactiveNudgeAcceptBtn");
  if (nudgeAccept) nudgeAccept.onclick = () => void handleProactiveNudgeAction("accepted");
  const nudgeOutbox = document.getElementById("proactiveNudgeOutboxBtn");
  if (nudgeOutbox) nudgeOutbox.onclick = () => void handleProactiveNudgeAction("deferred");
  const nudgeDismiss = document.getElementById("proactiveNudgeDismissBtn");
  if (nudgeDismiss) nudgeDismiss.onclick = () => void handleProactiveNudgeAction("dismissed");
}

function initAndRenderTasks() {
  if (!tasksInited) {
    tasksInited = true;
    bindMorningBriefPanelEvents("tasks");
    initProactivePolicyBindings();
    initStandingRulesBindings();
    document.querySelectorAll("#tasksFilterTabs [data-tasks-filter]").forEach(btn => {
      btn.onclick = () => {
        tasksFilterMode = btn.dataset.tasksFilter || "all";
        renderTasksView();
      };
    });
    const markBtn = document.getElementById("tasksMarkAlertsReadBtn");
    if (markBtn) {
      markBtn.onclick = () => void markAllAlertsRead().then(() => renderTasksView());
    }
    const refreshBtn = document.getElementById("tasksRefreshBtn");
    if (refreshBtn) {
      refreshBtn.onclick = () => void refreshTasksData();
    }
    const outboxClearBtn = document.getElementById("tasksOutboxClearBtn");
    if (outboxClearBtn) {
      outboxClearBtn.onclick = async () => {
        const endpoints = getUnifiedEdgeEndpoints();
        if (!isEdgeAuthActive() || !endpoints?.outboxClearUrl) return;
        const res = await edgeFetchJson(endpoints.outboxClearUrl, { method: "POST" });
        if (res.ok) {
          edgeOutboxItems = [];
          renderTasksView();
        }
      };
    }
    const fuToggleBtn = document.getElementById("tasksFollowupToggleBtn");
    if (fuToggleBtn) {
      fuToggleBtn.onclick = () => {
        tasksFollowupFormOpen = !tasksFollowupFormOpen;
        setTasksFollowupNotice("");
        renderTasksView();
      };
    }
    const fuCancelBtn = document.getElementById("tasksFollowupCancelBtn");
    if (fuCancelBtn) {
      fuCancelBtn.onclick = () => {
        tasksFollowupFormOpen = false;
        setTasksFollowupNotice("");
        renderTasksView();
      };
    }
    const fuSubmitBtn = document.getElementById("tasksFollowupSubmitBtn");
    if (fuSubmitBtn) {
      fuSubmitBtn.onclick = () => void submitTasksFollowupForm();
    }
    const wsRefreshBtn = document.getElementById("tasksWorkspaceRefreshBtn");
    if (wsRefreshBtn) {
      wsRefreshBtn.onclick = () => void refreshTasksData();
    }
    const wsSnapshotBtn = document.getElementById("tasksWorkspaceSnapshotBtn");
    if (wsSnapshotBtn) {
      wsSnapshotBtn.onclick = () => void snapshotTasksWorkspace();
    }
  }
  renderTasksView();
  void refreshTasksData();
  if (!workspaceMorningBriefState.payload && !workspaceMorningBriefState.loading) {
    void refreshWorkspaceMorningBrief({ syncDigest: true });
  }
}

// =========================================================================
// Duet Make Tab (Autonomous Routines & Study Workflow Launchers)
// =========================================================================
let makeInited = false;
let makeEditingId = "";
let makeEditorOpen = false;

function setMakeNotice(elId, msg = "", kind = "info") {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

function getSelectedMakeConnectors() {
  const checked = Array.from(document.querySelectorAll('#makeRoutineScopeConnectors input[name="makeRoutineConnector"]:checked'))
    .map(el => String(el.value || "").trim())
    .filter(Boolean);
  return normalizeAllowedConnectors(checked);
}

function setMakeConnectorCheckboxes(allowedConnectors = []) {
  const scope = normalizeAllowedConnectors(allowedConnectors);
  const unrestricted = !scope.length || scope.includes("*");
  document.querySelectorAll('#makeRoutineScopeConnectors input[name="makeRoutineConnector"]').forEach(el => {
    const val = String(el.value || "").toLowerCase();
    if (unrestricted) {
      el.checked = false;
    } else if (val === "mcp") {
      el.checked = scope.some(s => s === "mcp" || s.startsWith("mcp:"));
    } else {
      el.checked = scope.includes(val);
    }
  });
}

function openMakeRoutineEditor(preset = null, opts = {}) {
  const isEdit = Boolean(opts?.isEdit && preset?.id);
  makeEditorOpen = true;
  makeEditingId = isEdit ? String(preset.id) : "";
  const editor = document.getElementById("makeRoutineEditor");
  const newBtn = document.getElementById("makeNewRoutineBtn");
  const heading = document.getElementById("makeEditorHeading");
  if (editor) editor.classList.remove("hidden");
  if (newBtn) newBtn.setAttribute("aria-expanded", "true");
  if (heading) heading.textContent = makeEditingId ? "Edit Study Routine" : "Schedule Study Routine";

  document.getElementById("makeRoutineTitleInput").value = preset?.title || "";
  document.getElementById("makeRoutineKindSelect").value = preset?.scheduleKind || "daily";
  document.getElementById("makeRoutineValueInput").value = preset?.scheduleValue || "07:30";
  const roleSel = document.getElementById("makeRoutineRoleSelect");
  const wantRole = String(preset?.targetRole || "coordinator").toLowerCase();
  if (roleSel) {
    roleSel.value = Array.from(roleSel.options).some(o => o.value === wantRole)
      ? wantRole
      : (wantRole !== "coordinator" ? "worker" : "coordinator");
  }
  document.getElementById("makeRoutineNotifySelect").value = preset?.notifyMode || "always";
  const scopeSel = document.getElementById("makeRoutineScopeSelect");
  const wantScope = preset?.topicScope || "";
  if (scopeSel) {
    scopeSel.value = Array.from(scopeSel.options).some(o => o.value === wantScope) ? wantScope : "";
  }
  setMakeConnectorCheckboxes(preset?.allowedConnectors || []);
  document.getElementById("makeRoutinePromptInput").value = preset?.goalPrompt || "";
  setMakeNotice("makeRoutineNotice", "");
  document.getElementById("makeRoutineTitleInput")?.focus();
}

function closeMakeRoutineEditor() {
  makeEditorOpen = false;
  makeEditingId = "";
  const editor = document.getElementById("makeRoutineEditor");
  const newBtn = document.getElementById("makeNewRoutineBtn");
  if (editor) editor.classList.add("hidden");
  if (newBtn) newBtn.setAttribute("aria-expanded", "false");
  setMakeNotice("makeRoutineNotice", "");
}

async function refreshMakeRoutines() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (isEdgeAuthActive() && endpoints?.routinesUrl) {
    try {
      const res = await edgeFetchJson(endpoints.routinesUrl);
      if (res.ok && Array.isArray(res.data?.routines)) {
        edgeRoutines = res.data.routines.map(r => normalizeRoutineRecord(r));
      } else if (res.status === 401) {
        setMakeNotice("makeGlobalNotice", "Session expired — sign in to sync routines.", "err");
      }
    } catch {}
  }
  renderMakeView();
}

async function saveMakeRoutineFromForm() {
  if (!isEdgeAuthActive()) {
    setMakeNotice("makeRoutineNotice", "Sign in first to save recurring routines.", "err");
    openAuthWorkspaceModal();
    return;
  }
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.routinesUrl) {
    setMakeNotice("makeRoutineNotice", "Routine API unavailable in file:// preview.", "err");
    return;
  }
  const title = document.getElementById("makeRoutineTitleInput")?.value.trim() || "";
  const scheduleKind = document.getElementById("makeRoutineKindSelect")?.value || "daily";
  const scheduleValue = document.getElementById("makeRoutineValueInput")?.value.trim() || "07:30";
  const targetRole = document.getElementById("makeRoutineRoleSelect")?.value || "coordinator";
  const notifyMode = document.getElementById("makeRoutineNotifySelect")?.value || "always";
  const topicScope = document.getElementById("makeRoutineScopeSelect")?.value || "";
  const allowedConnectors = getSelectedMakeConnectors();
  const goalPrompt = document.getElementById("makeRoutinePromptInput")?.value.trim() || "";

  if (!title || !goalPrompt) {
    setMakeNotice("makeRoutineNotice", "Routine title and autonomous goal prompt are required.", "err");
    return;
  }

  setMakeNotice("makeRoutineNotice", "Saving routine...", "info");
  try {
    const isEdit = Boolean(makeEditingId);
    const url = isEdit && endpoints.routineItemUrl ? endpoints.routineItemUrl(makeEditingId) : endpoints.routinesUrl;
    const res = await edgeFetchJson(url, {
      method: isEdit ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        scheduleKind,
        scheduleValue,
        targetRole,
        notifyMode,
        topicScope,
        allowedConnectors,
        goalPrompt,
        timezoneOffsetMin: -new Date().getTimezoneOffset(),
      }),
    });
    if (!res.ok || !res.data?.routine) {
      throw new Error(res.data?.error || `HTTP ${res.status}`);
    }
    const saved = normalizeRoutineRecord(res.data.routine);
    edgeRoutines = [saved, ...edgeRoutines.filter(r => r.id !== saved.id)];
    closeMakeRoutineEditor();
    setMakeNotice("makeGlobalNotice", `Saved routine "${saved.title}".`, "ok");
    renderMakeView();
  } catch (err) {
    setMakeNotice("makeRoutineNotice", err?.message || "Failed to save routine.", "err");
  }
}

async function runWorkflowTemplateOnce(tpl) {
  const threads = loadProjectThreads();
  const coord = threads.find(t => t.role === "coordinator") || threads[0];
  let targetThread = coord;
  if (tpl.targetRole && tpl.targetRole !== "coordinator") {
    targetThread = ensureThreadSchema({
      id: makeThreadUid("w"),
      title: tpl.title.slice(0, 44),
      role: "worker",
      status: "idle",
      parentId: coord?.id || "",
      topicScope: tpl.topicScope || "",
      updatedAt: todayIso(),
      nodes: [],
    });
    threads.unshift(targetThread);
    saveProjectThreads(threads, targetThread.id);
  } else if (coord) {
    saveProjectThreads(threads, coord.id);
  }
  switchMode("tutor");
  const canBg = Boolean(serverProjectHealth.backgroundJobsAvailable || isEdgeAuthActive());
  await executeThreadTurn(targetThread.id, {
    userText: tpl.goalPrompt,
    topicScopeOverride: tpl.topicScope || "",
    titleOverride: tpl.title,
    backgroundOverride: canBg,
  });
}

function renderMakeView() {
  const listEl = document.getElementById("makeRoutinesList");
  const tplEl = document.getElementById("makeTemplatesGrid");
  const endpoints = getUnifiedEdgeEndpoints();

  if (listEl) {
    if (!isEdgeAuthActive()) {
      listEl.innerHTML = `<div class="card meta">Sign in via top-right <strong>Sign In</strong> to create, schedule, toggle, or webhook-trigger recurring routines. You can run any workflow launcher below once right now.</div>`;
    } else if (!edgeRoutines.length) {
      listEl.innerHTML = `<div class="card meta">No scheduled routines yet. Click <strong>+ New Routine</strong> or choose a workflow template below to schedule one.</div>`;
    } else {
      listEl.innerHTML = "";
      edgeRoutines.forEach(r => {
        const card = document.createElement("div");
        card.className = "card";
        const nextStr = r.enabled && r.nextRunMs
          ? `Next ${new Date(Number(r.nextRunMs)).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
          : (r.enabled ? "Webhook / Manual trigger" : "Paused");
        const scopeTxt = Array.isArray(r.allowedConnectors) && r.allowedConnectors.length
          ? `Scope: ${r.allowedConnectors.join(", ")}`
          : "Scope: all tools";
        card.innerHTML = `
          <div class="row" style="align-items:flex-start;">
            <div style="flex:1;min-width:220px;">
              <strong>${escapeHtml(r.title)}</strong>
              <div class="duet-card-meta-line tabular">
                <span class="duet-status-text ${r.enabled ? "ok" : ""}">${r.enabled ? "ENABLED" : "PAUSED"}</span>
                · ${escapeHtml(r.scheduleKind)}${r.scheduleValue ? ` (${escapeHtml(r.scheduleValue)})` : ""}
                · Role: ${escapeHtml(r.targetRole)}
                · ${escapeHtml(scopeTxt)}
                · Notify: ${escapeHtml(r.notifyMode)}
                · ${escapeHtml(nextStr)}
                ${r.lastStatus ? ` · Last: ${escapeHtml(r.lastStatus)}` : ""}
              </div>
              <div class="meta" style="margin-top:6px;">${escapeHtml(r.goalPrompt)}</div>
            </div>
            <div class="btns" data-role="actions"></div>
          </div>`;
        const actions = card.querySelector('[data-role="actions"]');

        const runBtn = document.createElement("button");
        runBtn.type = "button";
        runBtn.className = "good-btn";
        runBtn.textContent = "Run Now";
        const triggerRoutine = async (overrideQuota = false) => {
          if (!endpoints?.routineRunUrl) return;
          setMakeNotice("makeGlobalNotice", `Running "${r.title}"...`, "info");
          const res = await edgeFetchJson(endpoints.routineRunUrl(r.id), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(overrideQuota ? { overrideQuota: true } : {}),
          });
          if (!res.ok) {
            if (res.status === 429 && res.data?.quotaExceeded && !overrideQuota) {
              const gNotice = document.getElementById("makeGlobalNotice");
              if (gNotice) {
                gNotice.className = "meta err-txt";
                gNotice.textContent = `${res.data?.error || "Autonomous quota exhausted."} `;
                const forceBtn = document.createElement("button");
                forceBtn.type = "button";
                forceBtn.className = "batch-btn";
                forceBtn.textContent = "Force Run Once";
                forceBtn.onclick = () => void triggerRoutine(true);
                gNotice.appendChild(forceBtn);
              }
              return;
            }
            setMakeNotice("makeGlobalNotice", res.data?.error || `Run failed (${res.status})`, "err");
            return;
          }
          setMakeNotice("makeGlobalNotice", `Started routine job ${res.data?.jobId || ""}.`, "ok");
          await refreshMakeRoutines();
          if (res.data?.threadId && res.data?.jobId) {
            const threads = loadProjectThreads();
            const existing = threads.find(t => t.id === res.data.threadId);
            if (existing) {
              existing.bgJobId = res.data.jobId;
              existing.bgJobStatus = "running";
              replaceThreadInCache(existing);
            }
          }
        };
        runBtn.onclick = () => void triggerRoutine(false);
        actions.appendChild(runBtn);

        const togBtn = document.createElement("button");
        togBtn.type = "button";
        togBtn.className = "batch-btn";
        togBtn.textContent = r.enabled ? "Pause" : "Enable";
        togBtn.onclick = async () => {
          if (!endpoints?.routineItemUrl) return;
          const res = await edgeFetchJson(endpoints.routineItemUrl(r.id), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled: !r.enabled }),
          });
          if (res.ok && res.data?.routine) {
            edgeRoutines = edgeRoutines.map(x => (x.id === r.id ? normalizeRoutineRecord(res.data.routine) : x));
            renderMakeView();
          } else {
            setMakeNotice("makeGlobalNotice", res.data?.error || "Failed to update routine.", "err");
          }
        };
        actions.appendChild(togBtn);

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "batch-btn";
        editBtn.textContent = "Edit";
        editBtn.onclick = () => openMakeRoutineEditor(r, { isEdit: true });
        actions.appendChild(editBtn);

        if (r.scheduleKind === "webhook" && endpoints?.webhookUrl) {
          const copyWhBtn = document.createElement("button");
          copyWhBtn.type = "button";
          copyWhBtn.className = "batch-btn";
          copyWhBtn.textContent = "Copy Webhook";
          copyWhBtn.onclick = () => copyText(endpoints.webhookUrl(r.id), copyWhBtn);
          actions.appendChild(copyWhBtn);
        }

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "rec-btn";
        delBtn.textContent = "Delete";
        delBtn.onclick = async () => {
          if (!endpoints?.routineItemUrl) return;
          const res = await edgeFetchJson(endpoints.routineItemUrl(r.id), { method: "DELETE" });
          if (res.ok) {
            edgeRoutines = edgeRoutines.filter(x => x.id !== r.id);
            renderMakeView();
            setMakeNotice("makeGlobalNotice", `Deleted routine "${r.title}".`, "info");
          }
        };
        actions.appendChild(delBtn);

        listEl.appendChild(card);
      });
    }
  }

  if (tplEl) {
    tplEl.innerHTML = "";
    getPackRoutineTemplates(getActiveDomainPack()).forEach(tpl => {
      const card = document.createElement("div");
      card.className = "make-template-card";
      const tplScope = Array.isArray(tpl.allowedConnectors) && tpl.allowedConnectors.length
        ? tpl.allowedConnectors.join(", ")
        : "all tools";
      card.innerHTML = `
        <div>
          <strong>${escapeHtml(tpl.title)}</strong>
          <div class="duet-card-meta-line tabular">${escapeHtml(tpl.scheduleKind)} · ${escapeHtml(tpl.scheduleValue)} · ${escapeHtml(tpl.targetRole)} · Scope: ${escapeHtml(tplScope)} · ${escapeHtml(tpl.notifyMode)}</div>
          <div class="meta" style="margin-top:6px;">${escapeHtml(tpl.description)}</div>
        </div>
        <div class="btns" data-role="actions"></div>`;
      const actions = card.querySelector('[data-role="actions"]');
      const runOnceBtn = document.createElement("button");
      runOnceBtn.type = "button";
      runOnceBtn.className = "primary-btn";
      runOnceBtn.textContent = "Run Once";
      runOnceBtn.onclick = () => void runWorkflowTemplateOnce(tpl);
      actions.appendChild(runOnceBtn);

      const schedBtn = document.createElement("button");
      schedBtn.type = "button";
      schedBtn.className = "batch-btn";
      schedBtn.textContent = "Schedule Routine";
      schedBtn.onclick = () => openMakeRoutineEditor(tpl, { isEdit: false });
      actions.appendChild(schedBtn);

      tplEl.appendChild(card);
    });
  }
}

function initAndRenderMake() {
  if (!makeInited) {
    makeInited = true;
    const scopeSel = document.getElementById("makeRoutineScopeSelect");
    if (scopeSel && scopeSel.options.length <= 1) {
      (DATA.topics || []).forEach(t => {
        const opt = document.createElement("option");
        opt.value = t.topic_key;
        opt.textContent = `${t.subject}: ${t.title}`;
        scopeSel.appendChild(opt);
      });
    }
    const newBtn = document.getElementById("makeNewRoutineBtn");
    if (newBtn) {
      newBtn.onclick = () => {
        if (makeEditorOpen) closeMakeRoutineEditor();
        else openMakeRoutineEditor();
      };
    }
    const cancelBtn = document.getElementById("makeRoutineCancelBtn");
    if (cancelBtn) cancelBtn.onclick = () => closeMakeRoutineEditor();
    const saveBtn = document.getElementById("makeRoutineSaveBtn");
    if (saveBtn) saveBtn.onclick = () => void saveMakeRoutineFromForm();
    const refreshBtn = document.getElementById("makeRefreshBtn");
    if (refreshBtn) refreshBtn.onclick = () => void refreshMakeRoutines();
  }
  renderMakeView();
  void refreshMakeRoutines();
}

// =========================================================================
// Unified Auth, Passkey & Web Push Modal Listeners
// =========================================================================
let authListenersInited = false;
function initAuthWorkspaceModalListeners() {
  if (authListenersInited) return;
  authListenersInited = true;

  const bindClick = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };

  bindClick("topbarAuthBtn", () => openAuthWorkspaceModal());
  bindClick("authModalCloseBtn", () => closeAuthWorkspaceModal());
  const backdrop = document.getElementById("authWorkspaceModal");
  if (backdrop) {
    backdrop.addEventListener("click", ev => {
      if (ev.target === backdrop) closeAuthWorkspaceModal();
    });
  }

  bindClick("authBootSubmitBtn", () => void submitEdgeBootstrap());
  bindClick("authLoginSubmitBtn", () => void submitEdgeLogin());
  bindClick("authPasskeyLoginBtn", () => void loginWithEdgePasskey());
  bindClick("authPasskeyRegisterBtn", () => void registerEdgePasskey());
  bindClick("authSignOutBtn", () => void lockEdgeWorkspace());
  bindClick("authSyncNowBtn", () => void pushEdgeWorkspaceSync({ silent: false }));
  bindClick("authPushEnableBtn", () => void enableWebPushAlerts());
  bindClick("authPushTestBtn", () => void testWebPushAlert());
  bindClick("authPushDisableBtn", () => void disableWebPushAlerts());
  bindClick("nodePairBtn", () => void pairCompanionNode());
  bindClick("nodeRenewBtn", () => void renewCompanionNode());
  bindClick("nodeRevokeBtn", () => void revokeCompanionNode());
  bindClick("nodeCmdValidateBtn", () => void validateCompanionNodeCmd());

  const bindEnter = (id, fn) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("keydown", ev => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        fn();
      }
    });
  };
  bindEnter("authBootConfirmInput", () => void submitEdgeBootstrap());
  bindEnter("authLoginPasscodeInput", () => void submitEdgeLogin());
  bindEnter("nodeCmdValidateInput", () => void validateCompanionNodeCmd());

  const saveUrlBtn = document.getElementById("authSaveWorkerUrlBtn");
  const clearUrlBtn = document.getElementById("authClearWorkerUrlBtn");
  const urlInp = document.getElementById("authWorkerUrlInput");
  if (saveUrlBtn && urlInp) {
    saveUrlBtn.onclick = () => {
      const res = saveEdgeRelayUrl(urlInp.value);
      if (!res.ok) return setAuthModalNotice(res.error, "err");
      urlInp.value = res.url;
      setAuthModalNotice(res.url ? `Saved Worker URL: ${res.url}` : "Switched to local Express SQLite endpoint.", "ok");
      void refreshEdgeAuthStatus({ hydrateIfAuthenticated: true });
    };
  }
  if (clearUrlBtn && urlInp) {
    clearUrlBtn.onclick = () => {
      saveEdgeRelayUrl("");
      urlInp.value = "";
      setAuthModalNotice("Using local Express SQLite endpoint.", "info");
      void refreshEdgeAuthStatus({ hydrateIfAuthenticated: true });
    };
  }

  bindClick("wsSyncBriefModalBtn", () => void refreshWorkspaceMorningBrief({ syncDigest: true }));
  bindMorningBriefPanelEvents("tutor");
  initWorkspaceConfirmModal();
  subscribeWorkspaceAuthChanges(() => {
    updateTopbarAuthBadge();
    renderWorkspaceAccountsPanel();
    renderMorningBriefCard("tutor");
    renderMorningBriefCard("tasks");
  });
}

// =========================================================================
// Privacy Mode Browser Take Control & Resumable Job Helpers
// =========================================================================
let browserTakeoverState = {
  open: false,
  sessionId: "",
  runId: "",
  session: null,
  busy: false,
};
let takeoverListenersInited = false;

function resolveBrowserTakeoverApiUrl(subPath = "") {
  const endpoints = getUnifiedEdgeEndpoints();
  if (endpoints?.browserTakeoverUrl) {
    return endpoints.browserTakeoverUrl(subPath);
  }
  const base = resolveSiteUrl("api/browser/takeover").replace(/\/+$/, "");
  return subPath ? `${base}/${String(subPath).replace(/^\/+/, "")}` : base;
}

function setBrowserTakeoverNotice(msg = "", kind = "info") {
  const el = document.getElementById("takeoverModalStatus");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

async function resumeBackgroundJobById(jobId, threadId = "") {
  const cleanId = isValidJobId(jobId) ? String(jobId).trim() : "";
  if (!cleanId) return;
  const threads = loadProjectThreads();
  const th = threads.find(t => t.id === threadId || t.bgJobId === cleanId);
  const endpoints = getUnifiedEdgeEndpoints(th?.bgJobEndpoint || "");
  const resumeUrl = endpoints?.jobResumeUrl
    ? endpoints.jobResumeUrl(cleanId)
    : resolveSiteUrl(`api/project/jobs/${encodeURIComponent(cleanId)}/resume`);

  try {
    const resp = await edgeRelayAwareFetch(resumeUrl, {
      method: "POST",
      headers: edgeWorkspaceHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `Failed to resume job (${resp.status})`);
    }
    if (th) {
      th.bgJobStatus = "running";
      th.status = "running";
      th.clarification = null;
      th.updatedAt = todayIso();
      replaceThreadInCache(th);
      const targetNode = [...(th.nodes || [])].reverse().find(n => n.role === "model" && n.bgJobId === cleanId);
      const pollBase = resolveBackgroundJobEndpointBase(th.bgJobEndpoint || "");
      void pollBackgroundJob(th.id, targetNode?.id || "", cleanId, pollBase);
      renderTutorSidebar();
      if (getTutorThreadsState().activeId === th.id) renderTutorConversation();
    }
    if (activeMode === "tasks") await refreshTasksData();
  } catch (err) {
    if (activeMode === "tasks") {
      await refreshTasksData();
    }
    console.warn("Resume job failed:", err?.message || err);
  }
}

function renderBrowserTakeoverModal() {
  const modal = document.getElementById("browserTakeoverModal");
  if (!modal) return;
  modal.classList.toggle("hidden", !browserTakeoverState.open);
  if (!browserTakeoverState.open) return;

  const s = browserTakeoverState.session;
  const metaLine = document.getElementById("takeoverMetaLine");
  const urlLine = document.getElementById("takeoverUrlLine");
  const imgEl = document.getElementById("takeoverPreviewImg");
  const emptyEl = document.getElementById("takeoverPreviewEmpty");
  const targetsList = document.getElementById("takeoverTargetsList");
  const targetCount = document.getElementById("takeoverTargetCount");
  const targetSelect = document.getElementById("takeoverTargetSelect");
  const sendBtn = document.getElementById("takeoverSendInputBtn");
  const enterBtn = document.getElementById("takeoverEnterBtn");
  const handbackBtn = document.getElementById("takeoverHandbackBtn");
  const termBtn = document.getElementById("takeoverTerminateBtn");
  const refreshBtn = document.getElementById("takeoverRefreshBtn");

  const hasSession = Boolean(s && s.sessionId);
  if (metaLine) {
    metaLine.textContent = hasSession
      ? `Session ${s.sessionId}${s.runId ? ` · Run ${s.runId}` : ""} · Controller: ${s.controller || "human"}`
      : browserTakeoverState.sessionId
      ? `Session ${browserTakeoverState.sessionId} unavailable or closed`
      : "No active parked browser session";
  }
  if (urlLine) urlLine.textContent = s?.url || "—";

  const previewUrl = s?.screenshotDataUrl && isSafePreviewImageDataUrl(s.screenshotDataUrl)
    ? s.screenshotDataUrl
    : "";
  if (imgEl && emptyEl) {
    if (previewUrl) {
      imgEl.src = previewUrl;
      imgEl.classList.remove("hidden");
      emptyEl.classList.add("hidden");
    } else {
      imgEl.removeAttribute("src");
      imgEl.classList.add("hidden");
      emptyEl.classList.remove("hidden");
    }
  }

  const elements = Array.isArray(s?.interactiveElements) ? s.interactiveElements : [];
  if (targetCount) targetCount.textContent = `${elements.length} target${elements.length === 1 ? "" : "s"}`;

  if (targetSelect) {
    targetSelect.innerHTML = "";
    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = elements.length ? "Select element (#SoM)..." : "Focused element";
    targetSelect.appendChild(defaultOpt);
    elements.slice(0, 40).forEach((el, idx) => {
      const opt = document.createElement("option");
      const somId = Number(el.somId || idx + 1);
      opt.value = JSON.stringify({
        somId,
        backendNodeId: Number(el.backendNodeId || 0),
        selector: String(el.selector || ""),
      });
      const label = [el.role || el.tag || "control", el.label || el.name || el.placeholder || el.selector || ""].filter(Boolean).join(": ");
      opt.textContent = `#${somId} ${label.slice(0, 48)}`;
      targetSelect.appendChild(opt);
    });
  }

  if (targetsList) {
    targetsList.innerHTML = "";
    if (!elements.length) {
      targetsList.innerHTML = `<div class="meta">No interactive AXTree targets extracted yet.</div>`;
    } else {
      elements.slice(0, 32).forEach((el, idx) => {
        const somId = Number(el.somId || idx + 1);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "batch-btn takeover-som-btn";
        btn.disabled = !hasSession || browserTakeoverState.busy;
        const labelText = el.label || el.name || el.placeholder || el.selector || el.role || "element";
        btn.innerHTML = `<span class="takeover-som-idx">#${somId}</span> <span>${escapeHtml(String(el.role || el.tag || "btn"))}: ${escapeHtml(String(labelText).slice(0, 34))}</span>`;
        btn.onclick = () => void submitTakeoverHumanAction({
          action: "click",
          somId,
          backendNodeId: Number(el.backendNodeId || 0),
          selector: String(el.selector || ""),
        });
        targetsList.appendChild(btn);
      });
    }
  }

  [sendBtn, enterBtn, handbackBtn, termBtn, refreshBtn].forEach(b => {
    if (b) b.disabled = !hasSession || browserTakeoverState.busy;
  });
}

async function refreshTakeoverSessionState() {
  if (!browserTakeoverState.open) return;
  browserTakeoverState.busy = true;
  renderBrowserTakeoverModal();
  try {
    let targetId = browserTakeoverState.sessionId;
    if (!targetId) {
      const listResp = await edgeRelayAwareFetch(resolveBrowserTakeoverApiUrl(""), {
        headers: edgeAuthHeaders(),
        cache: "no-store",
      });
      const listData = await listResp.json().catch(() => ({}));
      const list = Array.isArray(listData?.sessions) ? listData.sessions : [];
      const matched = browserTakeoverState.runId
        ? list.find(x => x.runId === browserTakeoverState.runId) || list[0]
        : list[0];
      targetId = matched?.sessionId || "";
      if (targetId) browserTakeoverState.sessionId = targetId;
    }

    if (!targetId) {
      browserTakeoverState.session = null;
      setBrowserTakeoverNotice("No active browser session found for this run.", "info");
      return;
    }

    const resp = await edgeRelayAwareFetch(resolveBrowserTakeoverApiUrl(encodeURIComponent(targetId)), {
      headers: edgeAuthHeaders(),
      cache: "no-store",
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.session) {
      browserTakeoverState.session = null;
      setBrowserTakeoverNotice(data?.error || "Browser takeover session expired or already closed.", "err");
      return;
    }
    browserTakeoverState.session = data.session;
    browserTakeoverState.runId = data.session.runId || browserTakeoverState.runId;
    setBrowserTakeoverNotice("Privacy Mode active: inputs are sent directly without persistence.", "ok");
  } catch (err) {
    browserTakeoverState.session = null;
    setBrowserTakeoverNotice(err?.message || "Unable to load browser takeover state.", "err");
  } finally {
    browserTakeoverState.busy = false;
    renderBrowserTakeoverModal();
  }
}

async function openBrowserTakeoverModal(sessionId = "", runId = "") {
  browserTakeoverState.open = true;
  browserTakeoverState.sessionId = String(sessionId || "").trim();
  browserTakeoverState.runId = String(runId || "").trim();
  browserTakeoverState.session = null;
  const typeInp = document.getElementById("takeoverTypeInput");
  if (typeInp) {
    typeInp.value = "";
    typeInp.type = "password";
  }
  const maskBtn = document.getElementById("takeoverMaskToggleBtn");
  if (maskBtn) {
    maskBtn.textContent = "Show";
    maskBtn.setAttribute("aria-pressed", "true");
  }
  setBrowserTakeoverNotice("Loading parked browser session...", "info");
  renderBrowserTakeoverModal();
  await refreshTakeoverSessionState();
}

function closeBrowserTakeoverModal() {
  const typeInp = document.getElementById("takeoverTypeInput");
  if (typeInp) {
    typeInp.value = "";
    typeInp.type = "password";
  }
  browserTakeoverState.open = false;
  renderBrowserTakeoverModal();
}

async function submitTakeoverHumanAction(payload) {
  const sId = browserTakeoverState.sessionId;
  if (!sId) return;
  browserTakeoverState.busy = true;
  renderBrowserTakeoverModal();
  setBrowserTakeoverNotice("Sending Privacy Mode action...", "info");
  try {
    const resp = await edgeRelayAwareFetch(resolveBrowserTakeoverApiUrl(`${encodeURIComponent(sId)}/action`), {
      method: "POST",
      headers: edgeWorkspaceHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `Browser action failed (${resp.status})`);
    }
    if (data.session) browserTakeoverState.session = data.session;
    setBrowserTakeoverNotice("Viewport updated (Privacy Mode · no keystrokes recorded).", "ok");
  } catch (err) {
    setBrowserTakeoverNotice(err?.message || "Browser takeover action failed.", "err");
  } finally {
    browserTakeoverState.busy = false;
    renderBrowserTakeoverModal();
  }
}

async function submitTakeoverMaskedInput() {
  const typeInp = document.getElementById("takeoverTypeInput");
  const selectEl = document.getElementById("takeoverTargetSelect");
  const rawText = typeInp?.value || "";
  if (!rawText) return;
  // Clear password/input field immediately before sending; never persist or log rawText
  typeInp.value = "";
  let targetSpec = { somId: 0, backendNodeId: 0, selector: "" };
  try {
    if (selectEl?.value) targetSpec = { ...targetSpec, ...JSON.parse(selectEl.value) };
  } catch {}
  await submitTakeoverHumanAction({
    action: "type",
    ...targetSpec,
    text: rawText,
    isPassword: true,
  });
}

async function handBackTakeoverSession() {
  const sId = browserTakeoverState.sessionId;
  if (!sId) return;
  browserTakeoverState.busy = true;
  renderBrowserTakeoverModal();
  setBrowserTakeoverNotice("Handing browser session back to agent...", "info");
  try {
    const resp = await edgeRelayAwareFetch(resolveBrowserTakeoverApiUrl(`${encodeURIComponent(sId)}/handback`), {
      method: "POST",
      headers: edgeWorkspaceHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({}),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `Handback failed (${resp.status})`);
    }
    closeBrowserTakeoverModal();
    const resumed = data.resumedJob || null;
    if (resumed?.jobId) {
      const threads = loadProjectThreads();
      const th = threads.find(t => t.bgJobId === resumed.jobId || t.id === resumed.threadId);
      if (th) {
        th.bgJobStatus = "running";
        th.status = "running";
        th.clarification = null;
        replaceThreadInCache(th);
        const node = [...(th.nodes || [])].reverse().find(n => n.role === "model" && n.bgJobId === resumed.jobId);
        void pollBackgroundJob(th.id, node?.id || "", resumed.jobId, resolveBackgroundJobEndpointBase(th.bgJobEndpoint || ""));
      }
    }
    if (activeMode === "tasks") await refreshTasksData();
    else renderTutorConversation();
  } catch (err) {
    browserTakeoverState.busy = false;
    setBrowserTakeoverNotice(err?.message || "Failed to hand control back to agent.", "err");
    renderBrowserTakeoverModal();
  }
}

async function closeAndTerminateTakeoverSession() {
  const sId = browserTakeoverState.sessionId;
  if (!sId) {
    closeBrowserTakeoverModal();
    return;
  }
  browserTakeoverState.busy = true;
  renderBrowserTakeoverModal();
  try {
    await edgeRelayAwareFetch(resolveBrowserTakeoverApiUrl(encodeURIComponent(sId)), {
      method: "DELETE",
      headers: edgeAuthHeaders(),
    });
  } catch {}
  browserTakeoverState.busy = false;
  browserTakeoverState.session = null;
  closeBrowserTakeoverModal();
  if (activeMode === "tasks") await refreshTasksData();
}

function initBrowserTakeoverModalListeners() {
  if (takeoverListenersInited) return;
  takeoverListenersInited = true;
  const bind = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };
  bind("takeoverCloseBtn", () => closeBrowserTakeoverModal());
  bind("takeoverRefreshBtn", () => void refreshTakeoverSessionState());
  bind("takeoverSendInputBtn", () => void submitTakeoverMaskedInput());
  bind("takeoverEnterBtn", () => void submitTakeoverHumanAction({ action: "press_enter" }));
  bind("takeoverHandbackBtn", () => void handBackTakeoverSession());
  bind("takeoverTerminateBtn", () => void closeAndTerminateTakeoverSession());
  const maskBtn = document.getElementById("takeoverMaskToggleBtn");
  const typeInp = document.getElementById("takeoverTypeInput");
  if (maskBtn && typeInp) {
    maskBtn.onclick = () => {
      const masked = typeInp.type === "password";
      typeInp.type = masked ? "text" : "password";
      maskBtn.textContent = masked ? "Hide" : "Show";
      maskBtn.setAttribute("aria-pressed", masked ? "false" : "true");
    };
    typeInp.addEventListener("keydown", ev => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void submitTakeoverMaskedInput();
      }
    });
  }
  const backdrop = document.getElementById("browserTakeoverModal");
  if (backdrop) {
    backdrop.addEventListener("click", ev => {
      if (ev.target === backdrop) closeBrowserTakeoverModal();
    });
  }
}

function setNodeLeaseNotice(msg = "", kind = "info") {
  const el = document.getElementById("nodeLeaseNotice");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

function renderCompanionNodePanel() {
  const badge = document.getElementById("nodeLeaseBadge");
  const statusLine = document.getElementById("nodeLeaseStatusLine");
  const renewBtn = document.getElementById("nodeRenewBtn");
  const revokeBtn = document.getElementById("nodeRevokeBtn");
  const pairBtn = document.getElementById("nodePairBtn");
  const nameInput = document.getElementById("nodePairNameInput");
  const platformSelect = document.getElementById("nodePairPlatformSelect");

  const node = edgeLocalNodeState?.node || null;
  const lease = edgeLocalNodeState?.lease || { valid: false, status: "unpaired", remainingMs: 0 };
  const st = String(lease.status || "unpaired").toLowerCase();

  if (badge) {
    badge.textContent = st === "lease_expired" ? "EXPIRED" : st.toUpperCase();
    badge.className = st === "active" ? "meta-tag ok" : st === "revoked" || st === "lease_expired" ? "meta-tag warn" : "meta-tag";
  }

  if (statusLine) {
    if (!isEdgeAuthActive()) {
      statusLine.textContent = "Sign in above to manage companion node leases and validate commands.";
    } else if (!node) {
      statusLine.textContent = "No companion node paired yet.";
    } else if (st === "active") {
      const minsLeft = Math.max(0, Math.round(Number(lease.remainingMs || 0) / 60_000));
      const hrs = Math.floor(minsLeft / 60);
      const mins = minsLeft % 60;
      statusLine.textContent = `${node.nodeName} (${node.platform}) · ${node.nodeId} · ${hrs}h ${mins}m remaining`;
    } else {
      statusLine.textContent = `${node.nodeName} (${node.platform}) · ${lease.reason || st}`;
    }
  }

  if (nameInput && node?.nodeName && !nameInput.value && document.activeElement !== nameInput) {
    nameInput.value = node.nodeName;
  }
  if (platformSelect && node?.platform && document.activeElement !== platformSelect) {
    platformSelect.value = node.platform;
  }

  const hasNode = Boolean(isEdgeAuthActive() && node);
  if (pairBtn) pairBtn.disabled = false;
  if (renewBtn) renewBtn.classList.toggle("hidden", !hasNode || st === "revoked");
  if (revokeBtn) revokeBtn.classList.toggle("hidden", !hasNode || st === "revoked");
}

async function refreshCompanionNodeStatus() {
  const endpoints = getUnifiedEdgeEndpoints();
  if (!isEdgeAuthActive() || !endpoints?.nodeStatusUrl) {
    edgeLocalNodeState = { node: null, lease: null };
    renderCompanionNodePanel();
    return;
  }
  try {
    const res = await edgeFetchJson(endpoints.nodeStatusUrl);
    if (res.ok && res.data?.ok) {
      edgeLocalNodeState = { node: res.data.node || null, lease: res.data.lease || null };
      renderCompanionNodePanel();
    }
  } catch {}
}

async function pairCompanionNode() {
  if (!isEdgeAuthActive()) {
    setNodeLeaseNotice("Sign in to your workspace first before pairing a companion node lease.", "err");
    return;
  }
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.nodePairUrl) return;
  const nodeName = document.getElementById("nodePairNameInput")?.value.trim() || "Study Laptop";
  const platform = document.getElementById("nodePairPlatformSelect")?.value || "darwin";
  setNodeLeaseNotice("Pairing 18-hour lease...", "info");
  try {
    const res = await edgeFetchJson(endpoints.nodePairUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nodeName, platform }),
    });
    if (!res.ok || !res.data?.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    edgeLocalNodeState = { node: res.data.node || null, lease: res.data.lease || null };
    setNodeLeaseNotice(`Paired "${nodeName}" for 18 hours.`, "ok");
    renderCompanionNodePanel();
  } catch (err) {
    setNodeLeaseNotice(err?.message || "Failed to pair companion node.", "err");
  }
}

async function renewCompanionNode() {
  if (!isEdgeAuthActive()) return;
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.nodeRenewUrl) return;
  const nodeId = edgeLocalNodeState?.node?.nodeId || "";
  setNodeLeaseNotice("Renewing 18-hour lease...", "info");
  try {
    const res = await edgeFetchJson(endpoints.nodeRenewUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nodeId }),
    });
    if (!res.ok || !res.data?.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    edgeLocalNodeState = { node: res.data.node || null, lease: res.data.lease || null };
    setNodeLeaseNotice("Companion node lease renewed for another 18 hours.", "ok");
    renderCompanionNodePanel();
  } catch (err) {
    setNodeLeaseNotice(err?.message || "Failed to renew lease.", "err");
  }
}

async function revokeCompanionNode() {
  if (!isEdgeAuthActive()) return;
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.nodeRevokeUrl) return;
  const nodeId = edgeLocalNodeState?.node?.nodeId || "";
  try {
    const res = await edgeFetchJson(endpoints.nodeRevokeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nodeId }),
    });
    if (!res.ok || !res.data?.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    await refreshCompanionNodeStatus();
    setNodeLeaseNotice("Companion node lease revoked. Re-pair to re-authorize.", "info");
  } catch (err) {
    setNodeLeaseNotice(err?.message || "Failed to revoke lease.", "err");
  }
}

async function validateCompanionNodeCmd() {
  if (!isEdgeAuthActive()) {
    setNodeLeaseNotice("Sign in first to validate commands against the companion node allowlist.", "err");
    return;
  }
  const endpoints = getUnifiedEdgeEndpoints();
  if (!endpoints?.nodeValidateUrl) return;
  const cmd = document.getElementById("nodeCmdValidateInput")?.value.trim() || "";
  if (!cmd) {
    setNodeLeaseNotice("Enter a shell command to check against the companion allowlist.", "err");
    return;
  }
  try {
    const res = await edgeFetchJson(endpoints.nodeValidateUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: cmd }),
    });
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    const safe = Boolean(res.data?.safe);
    setNodeLeaseNotice(res.data?.reason || (safe ? "Approved command." : "Blocked or requires confirmation."), safe ? "ok" : "err");
  } catch (err) {
    setNodeLeaseNotice(err?.message || "Command validation failed.", "err");
  }
}

// =========================================================================
// Google Workspace 5-Account OAuth, Morning Brief Triage & Confirm Modal
// =========================================================================
let wsConfirmPendingAction = null;

function setWsAccountsNotice(msg = "", kind = "info") {
  const el = document.getElementById("wsAccountsNotice");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

function renderWorkspaceAccountsPanel() {
  const listEl = document.getElementById("wsAccountsList");
  const summaryEl = document.getElementById("wsAccountsSummaryLine");
  const headingEl = document.getElementById("wsAccountsHeading");
  const descEl = document.getElementById("wsAccountsDescLine");
  const pack = getActiveDomainPack();
  const statuses = getWorkspaceSlotStatuses({ pack });
  const activeCount = statuses.filter(s => s.connected).length;
  if (headingEl) {
    headingEl.textContent = `Google Workspace Accounts (${statuses.length} Slot${statuses.length === 1 ? "" : "s"})`;
  }
  if (descEl) {
    const slotList = statuses.map(s => s.shortLabel || s.label).join(", ");
    descEl.textContent = `Link separate Google accounts across ${pack.shortLabel || pack.name} slots (${slotList}) for Calendar, Gmail, Drive & Tasks routing.`;
  }
  if (summaryEl) {
    summaryEl.textContent = `${activeCount} / ${statuses.length} connected · Tokens stay strictly in memory`;
  }
  if (!listEl) return;
  listEl.innerHTML = "";
  statuses.forEach(st => {
    const row = document.createElement("div");
    row.className = "ws-account-row";
    row.dataset.slot = st.slot;
    const tagCls = st.connected ? "hit" : st.needsReconnect ? "warn" : "";
    const tagText = st.connected ? "Connected" : st.needsReconnect ? "Reconnect" : "Not Linked";
    const info = document.createElement("div");
    info.className = "ws-account-info";
    info.innerHTML = `
      <div class="ws-account-title">
        <strong>${escapeHtml(st.label)}</strong>
        <span class="meta-tag ${tagCls}">${escapeHtml(tagText)}</span>
      </div>
      <div class="ws-account-email">${escapeHtml(st.email || st.description || "No Google account linked yet")}</div>`;
    const btns = document.createElement("div");
    btns.className = "btns";

    const connBtn = document.createElement("button");
    connBtn.type = "button";
    connBtn.className = st.connected ? "batch-btn" : "primary-btn";
    connBtn.textContent = st.connected ? "Switch" : st.needsReconnect ? "Reconnect" : "Connect";
    connBtn.onclick = async () => {
      connBtn.disabled = true;
      setWsAccountsNotice(`Opening Google sign-in for ${st.label}...`, "info");
      try {
        const res = await connectWorkspaceSlot(st.slot, { loginHint: st.email || "", pack: getActiveDomainPack() });
        setWsAccountsNotice(`Linked ${st.label} (${res?.email || "Google account"}).`, "ok");
        await refreshWorkspaceMorningBrief({ syncDigest: true });
      } catch (err) {
        setWsAccountsNotice(err?.message || `Could not connect ${st.label}.`, "err");
      } finally {
        connBtn.disabled = false;
        renderWorkspaceAccountsPanel();
        updateTopbarAuthBadge();
      }
    };
    btns.appendChild(connBtn);

    if (st.connected || st.needsReconnect || st.email) {
      const discBtn = document.createElement("button");
      discBtn.type = "button";
      discBtn.className = "rec-btn";
      discBtn.textContent = "Disconnect";
      discBtn.onclick = () => {
        disconnectWorkspaceSlot(st.slot, { clearSavedEmail: true, pack: getActiveDomainPack() });
        setWsAccountsNotice(`Disconnected ${st.label}.`, "info");
        renderWorkspaceAccountsPanel();
        updateTopbarAuthBadge();
      };
      btns.appendChild(discBtn);
    }
    row.appendChild(info);
    row.appendChild(btns);
    listEl.appendChild(row);
  });
}

function collectWeakTopicsForBrief() {
  const trackWeak = loadSavedTrackEntries().map(t => `${t.subject}: ${t.topic}`);
  const jWeak = Array.isArray(DATA.journey?.top_topics) ? DATA.journey.top_topics.map(x => Array.isArray(x) ? x[0] : String(x)) : [];
  const jMistakes = Array.isArray(DATA.journey?.mistakes)
    ? DATA.journey.mistakes.slice(0, 4).map(m => `${m.subject || "Study"}: ${m.topic || m.title || ""}`).filter(Boolean)
    : [];
  return [...new Set([...trackWeak, ...jWeak, ...jMistakes].filter(Boolean))].slice(0, 8);
}

async function syncWorkspaceScheduleDigest(briefPayload) {
  if (!isEdgeAuthActive()) return;
  try {
    const pack = getActiveDomainPack();
    const digest = buildScheduleDigest({
      slotStates: briefPayload?.slotSummaries || getConnectedSlotProfileMap({ pack }),
      morningBrief: briefPayload,
      slotDefs: pack.workspaceSlots,
    });
    const remote = getEdgeEndpoints();
    if (remote && !remote.isLocalExpress && edgeWorkspaceUnlocked && remote.origin) {
      await edgeRelayAwareFetch(`${remote.origin}/api/edge/workspace/schedule-digest`, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(digest),
      }).catch(() => {});
    } else if (window.location.protocol !== "file:") {
      const localDigestUrl = resolveSiteUrl("api/edge/workspace/schedule-digest");
      await fetch(localDigestUrl, {
        method: "POST",
        headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(digest),
      }).catch(() => {});
    }
  } catch {}
}

async function refreshWorkspaceMorningBrief({ syncDigest = true } = {}) {
  workspaceMorningBriefState.loading = true;
  workspaceMorningBriefState.error = "";
  renderMorningBriefCard("tutor");
  renderMorningBriefCard("tasks");

  const pack = getActiveDomainPack();
  const weakTopics = collectWeakTopicsForBrief();
  const connectedProfiles = getConnectedSlotProfileMap({ pack });
  const activeTokens = getActiveWorkspaceTokens({ pack });
  let payload = null;
  let errText = "";

  if (Object.keys(activeTokens).length > 0 && window.location.protocol !== "file:") {
    try {
      const briefUrl = resolveWorkspaceApiUrl("morning-brief");
      const resp = await edgeRelayAwareFetch(briefUrl, {
        method: "POST",
        headers: edgeWorkspaceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          domainPackId: pack.id,
          weakTopics,
          connectedSlotProfiles: connectedProfiles,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && (data?.brief || data?.slotSummaries)) {
        payload = data.brief || data;
      } else {
        errText = data?.error || `Morning Brief failed (HTTP ${resp.status})`;
      }
    } catch (err) {
      errText = err?.message || "Could not reach Morning Brief endpoint.";
    }
  }

  if (!payload) {
    payload = buildMorningBriefPayload({
      weakTopics,
      connectedSlotProfiles: connectedProfiles,
      slotDefs: pack.workspaceSlots,
      pack,
    });
  }

  workspaceMorningBriefState = {
    loading: false,
    error: errText,
    payload,
  };
  renderMorningBriefCard("tutor");
  renderMorningBriefCard("tasks");
  if (syncDigest) {
    void syncWorkspaceScheduleDigest(payload);
  }
  return payload;
}

function renderTutorMorningBriefPanel() {
  const panel = document.getElementById("tutorMorningBriefPanel");
  const btn = document.getElementById("tutorBriefBtn");
  if (panel) panel.classList.toggle("hidden", !tutorBriefOpen);
  if (btn) btn.setAttribute("aria-expanded", tutorBriefOpen ? "true" : "false");
  if (tutorBriefOpen) renderMorningBriefCard("tutor");
}

function renderMorningBriefCard(prefix) {
  const bodyEl = document.getElementById(`${prefix}BriefBody`);
  const subEl = document.getElementById(`${prefix}BriefSubtitle`);
  if (!bodyEl) return;

  const pack = getActiveDomainPack();
  const statuses = getWorkspaceSlotStatuses({ pack });
  const connectedList = statuses.filter(s => s.connected);
  const activeCount = connectedList.length;
  const totalSlots = statuses.length;
  const fallbackSlot = statuses[0]?.slot || "primary";
  const packShort = pack.shortLabel || pack.name || "Domain";
  const brief = workspaceMorningBriefState.payload || buildMorningBriefPayload({
    weakTopics: collectWeakTopicsForBrief(),
    connectedSlotProfiles: getConnectedSlotProfileMap({ pack }),
    slotDefs: pack.workspaceSlots,
    pack,
  });

  if (subEl) {
    const slotNames = connectedList.map(s => s.label).join(", ");
    const baseLine = activeCount > 0
      ? `${activeCount}/${totalSlots} Workspace accounts live (${slotNames})`
      : `0/${totalSlots} Google Workspace accounts connected — showing local ${packShort} Radar & Routines`;
    subEl.textContent = workspaceMorningBriefState.loading ? "Refreshing Workspace Morning Brief..." : baseLine;
  }

  const renderSection = (title, items, renderItem, emptyText) => {
    const listHtml = Array.isArray(items) && items.length
      ? `<ul class="triage-list">${items.slice(0, 5).map(renderItem).join("")}</ul>`
      : `<div class="meta">${escapeHtml(emptyText)}</div>`;
    return `
      <div class="triage-section">
        <div class="triage-section-head">
          <span>${escapeHtml(title)}</span>
          <span class="meta tabular">${Array.isArray(items) ? items.length : 0}</span>
        </div>
        ${listHtml}
      </div>`;
  };

  const calEvents = brief.calendarEvents || brief.events || [];
  const eventsHtml = renderSection(
    "Upcoming Schedule Calendar",
    calEvents,
    ev => `<li class="triage-item"><strong>${escapeHtml(ev.summary || "Focused Block")}</strong><div class="triage-item-meta">${escapeHtml(ev.slot || fallbackSlot)} · ${escapeHtml(String(ev.start || "").slice(0, 16).replace("T", " "))}</div></li>`,
    activeCount ? "No events scheduled in the next 48h." : "Link accounts to load Google Calendar blocks."
  );

  const mailAlerts = (Array.isArray(brief.alerts) && brief.alerts.length > 0)
    ? brief.alerts
    : (brief.gmailMessages || brief.emails || []);
  const gmailQueryHint = pack.capabilities?.gmailDefaultQuery || "newer_than:7d";
  const emailsHtml = renderSection(
    `${packShort} Gmail Alerts`,
    mailAlerts,
    em => `<li class="triage-item"><strong>${escapeHtml(em.subject || "(No subject)")}</strong><div class="triage-item-meta">${escapeHtml(em.slot || fallbackSlot)}${em.from ? ` · ${escapeHtml(em.from)}` : ""}</div></li>`,
    activeCount ? `No matching emails found (${gmailQueryHint}).` : `Link accounts to scan ${packShort} Gmail alerts.`
  );

  const dueTasks = brief.tasksDue || brief.tasks || [];
  const tasksHtml = renderSection(
    "Pending Google Tasks",
    dueTasks,
    tk => `<li class="triage-item"><strong>${escapeHtml(tk.title || "Task")}</strong><div class="triage-item-meta">${escapeHtml(tk.slot || fallbackSlot)}${tk.due ? ` · Due ${escapeHtml(String(tk.due).slice(0, 10))}` : ""}</div></li>`,
    activeCount ? "All Google Tasks clear." : "Link accounts to triage Google Tasks."
  );

  const radarItems = [
    ...(Array.isArray(brief.weakTopics)
      ? brief.weakTopics.map(w => ({
          title: typeof w === "string" ? w : (w?.topic || w?.title || "Focus Item"),
          meta: typeof w === "object" && w?.count ? `${pack.capabilities?.trackerLabel || "Radar"} · ${w.count}x` : (pack.capabilities?.trackerLabel || "Priority Radar"),
        }))
      : []),
    ...(Array.isArray(edgeRoutines)
      ? edgeRoutines.map(r => ({
          title: r.title || "Scheduled Routine",
          meta: `Routine · ${r.scheduleValue || r.scheduleKind}`,
        }))
      : []),
  ];
  const radarHtml = renderSection(
    `${pack.capabilities?.trackerLabel || "Priority Radar"} & Active Routines`,
    radarItems,
    it => `<li class="triage-item"><strong>${escapeHtml(it.title)}</strong><div class="triage-item-meta">${escapeHtml(it.meta)}</div></li>`,
    "No tracked items logged yet."
  );

  const errBanner = workspaceMorningBriefState.error
    ? `<div class="meta err-txt" style="margin-bottom:8px;">${escapeHtml(workspaceMorningBriefState.error)}</div>`
    : "";

  bodyEl.innerHTML = `${errBanner}<div class="triage-grid">${eventsHtml}${emailsHtml}${tasksHtml}${radarHtml}</div>`;
}

function startPracticeFromMorningBrief() {
  const pack = getActiveDomainPack();
  const weak = collectWeakTopicsForBrief();
  const topFocus = weak[0] || `${pack.name} Priority Focus`;
  const goalPrompt = `Morning Brief Priority Action (${topFocus}): Generate a sharp, evidence-backed deep dive with 3 concrete action checks or practice problems, then log key takeaways.`;
  switchMode("tutor");
  const { threads } = getTutorThreadsState();
  const coord = threads.find(t => t.role === "coordinator") || threads[0];
  if (coord) {
    saveProjectThreads(threads, coord.id);
    const box = document.getElementById("tutorInputBox");
    if (box) box.value = goalPrompt;
    void executeThreadTurn(coord.id, { userText: goalPrompt, mode: "append" });
  }
}

function openWorkspaceConfirmModal({ kind = "task", defaultSlot = "", defaultTitle = "", defaultNotes = "" } = {}) {
  const modal = document.getElementById("wsConfirmModal");
  const fieldsEl = document.getElementById("wsConfirmFields");
  const errEl = document.getElementById("wsConfirmErr");
  const titleEl = document.getElementById("wsConfirmTitle");
  const subEl = document.getElementById("wsConfirmSubtitle");
  if (!modal || !fieldsEl) return;

  const pack = getActiveDomainPack();
  const packShort = pack.shortLabel || pack.name || "Domain";
  const slotDefs = Array.isArray(pack.workspaceSlots) && pack.workspaceSlots.length ? pack.workspaceSlots : WORKSPACE_SLOTS;
  const resolvedDefaultSlot = slotDefs.some(s => s.id === defaultSlot) ? defaultSlot : (slotDefs[0]?.id || "misc");

  wsConfirmPendingAction = kind === "calendar" ? "ws_calendar_create_event" : "ws_tasks_upsert";
  if (titleEl) {
    titleEl.textContent = kind === "calendar" ? "Schedule Google Calendar Block" : "Add Item to Google Tasks";
  }
  if (subEl) {
    subEl.textContent = "Review the workspace slot account and details below before writing to your Google Workspace account.";
  }
  if (errEl) {
    errEl.textContent = "";
    errEl.classList.add("hidden");
  }

  const now = new Date();
  const startDt = new Date(now.getTime() + 60 * 60_000);
  const endDt = new Date(startDt.getTime() + 45 * 60_000);
  const slotOptions = slotDefs.map(s => `<option value="${escapeHtml(s.id)}"${s.id === resolvedDefaultSlot ? " selected" : ""}>${escapeHtml(s.label)}</option>`).join("");

  if (kind === "calendar") {
    fieldsEl.innerHTML = `
      <div class="duet-hitl-field">
        <label for="wsConfSlotSel">Workspace Slot *</label>
        <select id="wsConfSlotSel">${slotOptions}</select>
      </div>
      <div class="duet-hitl-field">
        <label for="wsConfTitleInp">Calendar Block Title *</label>
        <input id="wsConfTitleInp" type="text" value="${escapeHtml(defaultTitle || `${packShort} Focused Block`)}" />
      </div>
      <div class="duet-hitl-field">
        <label for="wsConfStartInp">Start ISO *</label>
        <input id="wsConfStartInp" type="text" value="${escapeHtml(startDt.toISOString())}" />
      </div>
      <div class="duet-hitl-field">
        <label for="wsConfEndInp">End ISO *</label>
        <input id="wsConfEndInp" type="text" value="${escapeHtml(endDt.toISOString())}" />
      </div>`;
  } else {
    fieldsEl.innerHTML = `
      <div class="duet-hitl-field">
        <label for="wsConfSlotSel">Workspace Slot *</label>
        <select id="wsConfSlotSel">${slotOptions}</select>
      </div>
      <div class="duet-hitl-field">
        <label for="wsConfTitleInp">Task Title *</label>
        <input id="wsConfTitleInp" type="text" value="${escapeHtml(defaultTitle || `${packShort} priority follow-up`)}" />
      </div>
      <div class="duet-hitl-field" style="grid-column:1/-1;">
        <label for="wsConfNotesInp">Notes</label>
        <input id="wsConfNotesInp" type="text" value="${escapeHtml(defaultNotes || `Added from ${packShort} Morning Brief`)}" />
      </div>`;
  }

  modal.classList.remove("hidden");
}

function closeWorkspaceConfirmModal() {
  const modal = document.getElementById("wsConfirmModal");
  if (modal) modal.classList.add("hidden");
  wsConfirmPendingAction = null;
}

function initWorkspaceConfirmModal() {
  const closeBtn = document.getElementById("wsConfirmCloseBtn");
  const cancelBtn = document.getElementById("wsConfirmCancelBtn");
  const submitBtn = document.getElementById("wsConfirmSubmitBtn");
  const backdrop = document.getElementById("wsConfirmModal");
  if (closeBtn) closeBtn.onclick = () => closeWorkspaceConfirmModal();
  if (cancelBtn) cancelBtn.onclick = () => closeWorkspaceConfirmModal();
  if (backdrop) {
    backdrop.addEventListener("click", ev => {
      if (ev.target === backdrop) closeWorkspaceConfirmModal();
    });
  }
  if (submitBtn) {
    submitBtn.onclick = async () => {
      const errEl = document.getElementById("wsConfirmErr");
      const pack = getActiveDomainPack();
      const slot = document.getElementById("wsConfSlotSel")?.value || pack.workspaceSlots?.[0]?.id || "misc";
      const title = document.getElementById("wsConfTitleInp")?.value.trim() || "";
      if (!title) {
        if (errEl) {
          errEl.textContent = "Title is required.";
          errEl.classList.remove("hidden");
        }
        return;
      }
      const args = wsConfirmPendingAction === "ws_calendar_create_event"
        ? {
            slot,
            summary: title,
            startIso: document.getElementById("wsConfStartInp")?.value.trim() || "",
            endIso: document.getElementById("wsConfEndInp")?.value.trim() || "",
            description: `Scheduled via AI KB (${pack.shortLabel || pack.name})`,
          }
        : {
            slot,
            title,
            notes: document.getElementById("wsConfNotesInp")?.value.trim() || "",
          };
      submitBtn.disabled = true;
      try {
        const resp = await edgeRelayAwareFetch(resolveWorkspaceApiUrl("proxy"), {
          method: "POST",
          headers: edgeWorkspaceHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            action: wsConfirmPendingAction,
            slot,
            args,
            confirmed: true,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || data?.error) {
          throw new Error(data?.error || `Workspace request failed (HTTP ${resp.status})`);
        }
        closeWorkspaceConfirmModal();
        await refreshWorkspaceMorningBrief({ syncDigest: true });
      } catch (err) {
        if (errEl) {
          errEl.textContent = err?.message || "Failed to save to Google Workspace.";
          errEl.classList.remove("hidden");
        }
      } finally {
        submitBtn.disabled = false;
      }
    };
  }
}

function bindMorningBriefPanelEvents(prefix) {
  const bind = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };
  bind(`${prefix}BriefAccountsBtn`, () => openAuthWorkspaceModal());
  bind(`${prefix}BriefRefreshBtn`, () => void refreshWorkspaceMorningBrief({ syncDigest: true }));
  bind(`${prefix}BriefPracticeBtn`, () => startPracticeFromMorningBrief());
  bind(`${prefix}BriefAddTaskBtn`, () => {
    const pack = getActiveDomainPack();
    const slots = pack.workspaceSlots || [];
    const weak = collectWeakTopicsForBrief();
    openWorkspaceConfirmModal({
      kind: "task",
      defaultSlot: slots.find(s => s.id === "maths")?.id || slots[0]?.id || "misc",
      defaultTitle: weak[0] ? `Practice: ${weak[0]}` : `${pack.shortLabel || pack.name} Priority Drill`,
    });
  });
  bind(`${prefix}BriefScheduleBtn`, () => {
    const pack = getActiveDomainPack();
    const slots = pack.workspaceSlots || [];
    const weak = collectWeakTopicsForBrief();
    openWorkspaceConfirmModal({
      kind: "calendar",
      defaultSlot: slots.find(s => s.id === "reasoning")?.id || slots[1]?.id || slots[0]?.id || "misc",
      defaultTitle: weak[0] ? `${pack.shortLabel || pack.name} Block — ${weak[0]}` : `${pack.shortLabel || pack.name} Focused Block`,
    });
  });
}

// =========================================================================
// Audio & Interview Practice Companion
// =========================================================================
let scenarioIdx = 0;
let mediaRec = null;
let recChunks = [];
let lastAudioBlob = null;
let lastAudioMime = "audio/webm";
let audioCtx = null;
let meterRaf = null;
let speechStartMs = 0;
let firstVoiceMs = null;
let lastStartDelaySec = null;
let lastDurationSec = 0;
let blitzActive = false;
let blitzCount = 0;
let blitzNotes = [];
let lite4gActive = false;
let lite4gHistory = [];
let speechRec = null;
let lite4gTurnRec = null;
let liveWs = null;
let liveEngine = "";
let liveStreamCtx = null;
let liveStreamProc = null;
let liveStreamSrc = null;
let liveMicStream = null;
let livePttMuted = true;
let playCtx = null;
let nextPlayTime = 0;
let activePlayNodes = [];

function getSpeakLogs() {
  try { return JSON.parse(safeGet(SPEAK_LOGS_KEY, "[]")); } catch { return []; }
}
function saveSpeakLogs(logs) {
  safeSet(SPEAK_LOGS_KEY, JSON.stringify(logs.slice(0, 200)));
}

function renderSpeakingStats() {
  const logs = getSpeakLogs();
  const delays = logs.map(l => l.delay).filter(d => typeof d === "number");
  const avgDelay = delays.length ? (delays.reduce((a, b) => a + b, 0) / delays.length).toFixed(1) + "s" : "-";
  const avgScore = logs.length ? (logs.reduce((a, b) => a + (b.score || 0), 0) / logs.length).toFixed(1) + "/5" : "-";
  const days = new Set(logs.map(l => l.date));
  document.getElementById("speakingStats").innerHTML = `
    <div class="stat-card"><div class="stat-label">Drills Logged</div><div class="stat-num">${logs.length}</div></div>
    <div class="stat-card"><div class="stat-label">Active Days</div><div class="stat-num">${days.size}</div></div>
    <div class="stat-card"><div class="stat-label">Avg Start Delay</div><div class="stat-num">${avgDelay}</div></div>
    <div class="stat-card"><div class="stat-label">Avg Confidence</div><div class="stat-num">${avgScore}</div></div>`;
  const copySpeakBtn = document.getElementById("copySpeakingTrackBtn");
  if (copySpeakBtn && copySpeakBtn.parentElement) {
    let undoSpeakBtn = document.getElementById("undoSpeakLogBtn");
    if (!undoSpeakBtn) {
      undoSpeakBtn = document.createElement("button");
      undoSpeakBtn.type = "button";
      undoSpeakBtn.id = "undoSpeakLogBtn";
      undoSpeakBtn.className = "batch-btn";
      undoSpeakBtn.textContent = "Undo Last Log";
      undoSpeakBtn.onclick = () => {
        const cur = getSpeakLogs();
        if (!cur.length) return;
        cur.shift();
        saveSpeakLogs(cur);
        renderSpeakingStats();
        const timerLine = document.getElementById("drillTimerLine");
        if (timerLine) timerLine.textContent = "Removed last confidence log.";
      };
      copySpeakBtn.parentElement.appendChild(undoSpeakBtn);
    }
    undoSpeakBtn.classList.toggle("hidden", logs.length === 0);
  }
}

function renderScenario() {
  const list = DATA.interview_scenarios || [];
  if (!list.length) return;
  const sc = list[scenarioIdx % list.length];
  const initMode = document.getElementById("initiationToggle").checked;
  document.getElementById("scenarioTitle").textContent = sc.title;
  document.getElementById("scenarioCat").textContent = sc.category + (initMode ? " · Focus: First 5s Initiation" : " · Full Answer");
  document.getElementById("scenarioPrompt").textContent = sc.prompt;
  document.getElementById("scenarioHintBox").innerHTML =
    `<strong>Framework:</strong> ${escapeHtml(sc.framework)}<br><br><strong>Model 2-Sentence Opener:</strong> ${escapeHtml(sc.sample_opener)}`;
}

function refreshLiveCoachVisibility() {
  const enabled = document.getElementById("liveCoachToggle").checked;
  safeSet(LIVE_TOGGLE_STORE, enabled ? "1" : "0");
  document.getElementById("liveKeyCard").classList.toggle("hidden", !enabled);

  const browserKeys = loadBrowserKeyPool();
  const hasBrowserAi = browserKeys.length > 0;
  const hasAnyAi = hasBrowserAi || Boolean(serverProjectHealth.serverAiAvailable);
  const mode = document.getElementById("coachModeSelect").value;
  safeSet(COACH_MODE_STORE, mode);

  const manageKeysBtn = document.getElementById("openKeysFromAudioBtn");
  if (manageKeysBtn) {
    manageKeysBtn.textContent = hasBrowserAi ? `Manage Keys (${browserKeys.length})` : "Add Keys in Keys Tab";
  }

  const statusEl = document.getElementById("audioKeysStatusMsg");
  if (statusEl) {
    if (hasBrowserAi) {
      statusEl.className = "meta ok-txt";
      statusEl.textContent = `✓ Browser Key Pool active (${browserKeys.length} key${browserKeys.length === 1 ? "" : "s"} rotating across Audio Audit, 4G Coach & Live Voice).`;
    } else if (!serverProjectHealth.checked) {
      statusEl.className = "meta";
      statusEl.textContent = "Checking AI availability...";
    } else if (serverProjectHealth.serverAiAvailable) {
      statusEl.className = "meta ok-txt";
      statusEl.textContent = "✓ Server AI active as fallback. Add your own keys in the Keys tab for standalone browser rotation.";
    } else {
      statusEl.className = "meta warn-txt";
      statusEl.textContent = "No browser API keys saved yet — click 'Add Keys in Keys Tab' to unlock AI Coach & Live Voice.";
    }
  }

  document.getElementById("g4RateWrap").classList.toggle("hidden", mode !== "gemini4-live");
  document.getElementById("phonicConfigDetails").classList.toggle("hidden", mode !== "phonic-11");
  const pToken = safeGet(PHONIC_TOKEN_STORE, "").trim();
  const pMinter = safeGet(PHONIC_MINTER_STORE, "").trim();
  const hasPhonic = !!(pToken || pMinter);
  document.getElementById("phonicStatusMsg").textContent = hasPhonic
    ? (pToken ? "✓ Phonic session token ready." : "✓ Phonic token minter URL saved.")
    : "Optional: paste a short-lived ph_session_... token (or minter URL) to unlock Phonic 1.1.";

  const isRapid = !enabled || mode === "rapid-deck";
  const isLite4g = enabled && mode === "lite-4g";
  const isNeural = enabled && (mode === "gemini4-live" || mode === "phonic-11");

  document.getElementById("startDrillBtn").classList.toggle("hidden", !isRapid || blitzActive);
  document.getElementById("blitzRunBtn").classList.toggle("hidden", !isRapid || blitzActive);
  document.getElementById("stopBlitzBtn").classList.toggle("hidden", !blitzActive);
  document.getElementById("aiAnalyzeBtn").classList.toggle("hidden", !(enabled && hasAnyAi && lastAudioBlob && isRapid && !blitzActive));
  const decScoreBtn = document.getElementById("decisionScoreBtn");
  if (decScoreBtn) decScoreBtn.classList.toggle("hidden", !(lastAudioBlob && isRapid && !blitzActive));
  document.getElementById("blitzAuditBtn").classList.toggle("hidden", !(enabled && hasAnyAi && blitzNotes.length > 0 && isRapid && !blitzActive));
  const decBlitzBtn = document.getElementById("decisionBlitzBtn");
  if (decBlitzBtn) decBlitzBtn.classList.toggle("hidden", !(blitzNotes.length > 0 && isRapid && !blitzActive));

  document.getElementById("lite4gStartBtn").classList.toggle("hidden", !(isLite4g && hasAnyAi && !lite4gActive));
  document.getElementById("lite4gTurnBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
  document.getElementById("lite4gStopBtn").classList.toggle("hidden", !(isLite4g && lite4gActive));
  if (!isLite4g) document.getElementById("lite4gFallbackRow").classList.add("hidden");

  const neuralReady = (mode === "gemini4-live" && hasAnyAi) || (mode === "phonic-11" && hasPhonic);
  document.getElementById("liveConnectBtn").classList.toggle("hidden", !(isNeural && neuralReady && !liveWs));
  document.getElementById("livePttBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
  document.getElementById("liveDisconnectBtn").classList.toggle("hidden", !(isNeural && !!liveWs));
}

function renderAudioTracks() {
  const root = document.getElementById("audioTracksRoot");
  const tracks = (DATA.audio && DATA.audio.tracks) || [];
  if (!tracks.length) {
    root.innerHTML = `<div class="card"><div class="meta">No Gemini Audio Overviews generated yet. Run the workflow to build today's MP3 briefings.</div></div>`;
    return;
  }
  root.innerHTML = "";
  tracks.forEach(tr => {
    const card = document.createElement("div");
    card.className = "card";
    const src = resolveAudioTrackUrl(tr, {
      b2BaseUrl: DATA.b2_base_url || "",
      hostname: window.location.hostname,
      resolveSiteUrl,
    });
    const fallbackSrc = resolveAudioFallbackUrl(tr, src, resolveSiteUrl);
    const txLines = (tr.transcript || []).map(l => `<div>${escapeHtml(l)}</div>`).join("");
    card.innerHTML = `
      <div class="title">${escapeHtml(tr.title || tr.label)}</div>
      <div class="meta tabular"><span class="meta-tag accent">${escapeHtml(tr.date)}</span><span class="meta-sep">·</span>${escapeHtml(tr.label)} · ${escapeHtml(tr.tts_model || "gemini-tts")} · ${escapeHtml(tr.size_kb)} KB</div>
      <audio controls preload="none" src="${escapeHtml(src)}"></audio>
      ${txLines ? `<details><summary>Show Dialogue Transcript (${(tr.transcript || []).length} turns)</summary><div class="meta" style="margin-top:6px;">${txLines}</div></details>` : ""}`;
    const audioEl = card.querySelector("audio");
    if (audioEl && fallbackSrc) {
      audioEl.addEventListener("error", () => {
        if (audioEl.dataset.fallbackTried) return;
        audioEl.dataset.fallbackTried = "1";
        audioEl.src = fallbackSrc;
      }, { once: true });
    }
    root.appendChild(card);
  });
}

function pickSupportedAudioMime() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  const cands = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return cands.find(m => MediaRecorder.isTypeSupported(m)) || "";
}

function logPracticeScore(score) {
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Initiation Drill" };
  const logs = getSpeakLogs();
  logs.unshift({ date: todayIso(), topic: sc.title, score, delay: lastStartDelaySec, duration: lastDurationSec });
  saveSpeakLogs(logs);
  renderSpeakingStats();
  document.getElementById("drillTimerLine").textContent = `Logged confidence ${score}/5.`;
}

let audioUIInited = false;
function initAudioAndSpeakingUI() {
  if (audioUIInited) {
    checkServerProjectHealth().then(() => refreshLiveCoachVisibility());
    return;
  }
  audioUIInited = true;

  const initToggle = document.getElementById("initiationToggle");
  initToggle.checked = safeGet(INIT_TOGGLE_STORE, "1") !== "0";
  initToggle.onchange = () => {
    safeSet(INIT_TOGGLE_STORE, initToggle.checked ? "1" : "0");
    renderScenario();
  };

  const liveToggle = document.getElementById("liveCoachToggle");
  liveToggle.checked = safeGet(LIVE_TOGGLE_STORE, "0") === "1";
  liveToggle.onchange = refreshLiveCoachVisibility;

  const openKeysBtn = document.getElementById("openKeysFromAudioBtn");
  if (openKeysBtn) {
    openKeysBtn.onclick = () => switchMode("keys", { backFrom: "audio" });
  }

  const modeSel = document.getElementById("coachModeSelect");
  const savedMode = safeGet(COACH_MODE_STORE, "rapid-deck");
  if ([...modeSel.options].some(o => o.value === savedMode)) modeSel.value = savedMode;
  modeSel.onchange = () => { closeLiveSession(); stopLite4gSession(); refreshLiveCoachVisibility(); };

  const rateSel = document.getElementById("g4SampleRateSelect");
  rateSel.value = safeGet(G4_RATE_STORE, "16000");
  rateSel.onchange = () => safeSet(G4_RATE_STORE, rateSel.value);

  const pTok = document.getElementById("phonicSessionToken");
  const pMin = document.getElementById("phonicMinterUrl");
  pTok.value = safeGet(PHONIC_TOKEN_STORE, "");
  pMin.value = safeGet(PHONIC_MINTER_STORE, "");
  document.getElementById("savePhonicBtn").onclick = () => {
    safeSet(PHONIC_TOKEN_STORE, pTok.value.trim());
    safeSet(PHONIC_MINTER_STORE, pMin.value.trim());
    flashBtn(document.getElementById("savePhonicBtn"), "Saved ✓");
    refreshLiveCoachVisibility();
  };
  document.getElementById("clearPhonicBtn").onclick = () => {
    safeDel(PHONIC_TOKEN_STORE);
    safeDel(PHONIC_MINTER_STORE);
    pTok.value = "";
    pMin.value = "";
    refreshLiveCoachVisibility();
  };

  document.getElementById("speakPromptBtn").onclick = () => {
    const list = DATA.interview_scenarios || [];
    const sc = list[scenarioIdx % Math.max(1, list.length)];
    if (sc) speakLocal(sc.prompt);
  };
  const prevScenarioBtn = document.getElementById("prevScenarioBtn");
  if (prevScenarioBtn) {
    prevScenarioBtn.onclick = () => {
      const list = DATA.interview_scenarios || [];
      if (!list.length) return;
      scenarioIdx = (scenarioIdx - 1 + list.length) % list.length;
      renderScenario();
      document.getElementById("aiFeedbackBox").classList.add("hidden");
    };
  }
  document.getElementById("nextScenarioBtn").onclick = () => {
    scenarioIdx++;
    renderScenario();
    document.getElementById("aiFeedbackBox").classList.add("hidden");
  };
  document.getElementById("toggleHintBtn").onclick = () => {
    document.getElementById("scenarioHintBox").classList.toggle("hidden");
  };
  document.getElementById("copySpeakingTrackBtn").onclick = () => {
    const logs = getSpeakLogs();
    const latest = logs[0] || { topic: "Conversation Initiation", score: 3, delay: 2.0 };
    const txt = `[TRACK | Subject: Interview & Communication | Topic: ${latest.topic || "Initiation"} | Platform: Self-Drill | Error: Delay ${latest.delay ?? "-"}s, Score ${latest.score}/5 | Action: Practice 30s speak-first opener daily]`;
    copyText(txt, document.getElementById("copySpeakingTrackBtn"));
  };

  document.querySelectorAll("#view-audio [data-score]").forEach(btn => {
    btn.onclick = () => logPracticeScore(Number(btn.dataset.score));
  });

  document.getElementById("startDrillBtn").onclick = () => {
    blitzActive = false;
    blitzCount = 0;
    blitzNotes = [];
    startSpeakingDrill();
  };
  document.getElementById("stopDrillBtn").onclick = stopSpeakingDrill;
  document.getElementById("stopBlitzBtn").onclick = () => { blitzActive = false; stopSpeakingDrill(); };
  document.getElementById("aiAnalyzeBtn").onclick = analyzeSingleClip;
  const decScoreBtn = document.getElementById("decisionScoreBtn");
  if (decScoreBtn) decScoreBtn.onclick = scoreSingleWithDecision1;
  document.getElementById("blitzRunBtn").onclick = startSixQuestionBlitz;
  document.getElementById("blitzAuditBtn").onclick = auditBlitzSession;
  const decBlitzBtn = document.getElementById("decisionBlitzBtn");
  if (decBlitzBtn) decBlitzBtn.onclick = scoreBlitzWithDecision1;

  document.getElementById("lite4gStartBtn").onclick = startLite4gSession;
  document.getElementById("lite4gTurnBtn").onclick = toggleLite4gTurn;
  document.getElementById("lite4gStopBtn").onclick = stopLite4gSession;
  document.getElementById("lite4gSendTextBtn").onclick = () => {
    const inp = document.getElementById("lite4gTextInput");
    const val = inp.value.trim();
    if (val) { inp.value = ""; sendLite4gToGemini(val, null); }
  };

  document.getElementById("liveConnectBtn").onclick = startNeuralLiveSession;
  document.getElementById("livePttBtn").onclick = toggleLivePushToTalk;
  document.getElementById("liveDisconnectBtn").onclick = closeLiveSession;

  renderScenario();
  renderSpeakingStats();
  renderAudioTracks();
  refreshLiveCoachVisibility();
  checkServerProjectHealth().then(() => refreshLiveCoachVisibility());
}

function startSixQuestionBlitz() {
  blitzActive = true;
  blitzCount = 0;
  blitzNotes = [];
  document.getElementById("aiFeedbackBox").classList.add("hidden");
  refreshLiveCoachVisibility();
  startSpeakingDrill();
}

async function startSpeakingDrill() {
  const timerLine = document.getElementById("drillTimerLine");
  const startBtn = document.getElementById("startDrillBtn");
  const stopBtn = document.getElementById("stopDrillBtn");
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Rapid-Fire", prompt: "Introduce yourself briefly." };

  startBtn.disabled = true;
  timerLine.textContent = blitzActive ? `Blitz Q${blitzCount + 1}/6 — Listen & speak immediately...` : "Asking question aloud (0 ms)...";
  await new Promise(resolve => speakLocal(sc.prompt, resolve));

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recChunks = [];
    const pickedMime = pickSupportedAudioMime();
    mediaRec = pickedMime ? new MediaRecorder(stream, { mimeType: pickedMime }) : new MediaRecorder(stream);
    lastAudioMime = mediaRec.mimeType || pickedMime || "audio/webm";
    mediaRec.ondataavailable = e => { if (e.data.size > 0) recChunks.push(e.data); };
    mediaRec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      if (meterRaf) cancelAnimationFrame(meterRaf);
      try { if (audioCtx) audioCtx.close(); } catch {}
      document.getElementById("micMeter").style.width = "0%";
      lastDurationSec = Number(((Date.now() - speechStartMs) / 1000).toFixed(1));
      lastAudioBlob = new Blob(recChunks, { type: lastAudioMime });
      const pb = document.getElementById("userPlayback");
      pb.src = URL.createObjectURL(lastAudioBlob);
      pb.classList.remove("hidden");

      const delayTxt = lastStartDelaySec !== null ? `${lastStartDelaySec}s onset` : "no onset";
      timerLine.textContent = `Recorded ${lastDurationSec}s (${delayTxt}).`;
      startBtn.disabled = false;
      stopBtn.classList.add("hidden");

      if (blitzNotes.length < 6 && (blitzActive || blitzCount > 0)) {
        blitzNotes.push({ prompt: sc.prompt, title: sc.title, delay: lastStartDelaySec, duration: lastDurationSec, blob: lastAudioBlob, mime: lastAudioMime });
        blitzCount++;
        if (blitzActive && blitzCount < Math.min(6, list.length)) {
          scenarioIdx++;
          renderScenario();
          setTimeout(() => startSpeakingDrill(), 300);
          return;
        }
        blitzActive = false;
        timerLine.textContent = `Rapid-Fire Blitz ended (${blitzNotes.length} clip(s) ready for audit).`;
      }
      refreshLiveCoachVisibility();
    };

    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);

    speechStartMs = Date.now();
    firstVoiceMs = null;
    lastStartDelaySec = null;
    mediaRec.start();
    startBtn.classList.add("hidden");
    document.getElementById("blitzRunBtn").classList.add("hidden");
    stopBtn.classList.remove("hidden");
    document.getElementById("stopBlitzBtn").classList.toggle("hidden", !blitzActive);

    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
      document.getElementById("micMeter").style.width = Math.min(100, Math.round((peak / 45) * 100)) + "%";
      if (firstVoiceMs === null && peak > 11) {
        firstVoiceMs = Date.now();
        lastStartDelaySec = Number(((firstVoiceMs - speechStartMs) / 1000).toFixed(2));
      }
      const elapsed = ((Date.now() - speechStartMs) / 1000).toFixed(1);
      timerLine.textContent = (blitzActive ? `Q${blitzCount + 1}/6 · ` : "") +
        `Speak ${elapsed}s` + (lastStartDelaySec !== null ? ` · Onset: ${lastStartDelaySec}s` : " · Listening...");
      meterRaf = requestAnimationFrame(tick);
    };
    tick();
  } catch (err) {
    timerLine.textContent = "Microphone error: " + err.message;
    startBtn.disabled = false;
    blitzActive = false;
    refreshLiveCoachVisibility();
  }
}

function stopSpeakingDrill() {
  if (mediaRec && mediaRec.state !== "inactive") mediaRec.stop();
}

async function blobToBase64(blob) {
  const ab = await blob.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)));
  }
  return btoa(chunks.join(""));
}

async function resizeImageToBase64(file, maxDim = 1024) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { mime: "image/jpeg", b64: dataUrl.split(",")[1] };
  } catch {
    return { mime: file.type || "image/jpeg", b64: await blobToBase64(file) };
  }
}

async function analyzeSingleClip() {
  if (!lastAudioBlob) return;
  const box = document.getElementById("aiFeedbackBox");
  box.classList.remove("hidden", "rubric-mode");
  box.textContent = "Auditing answer clarity & 5s initiation...";
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % list.length];
  const audioB64 = await blobToBase64(lastAudioBlob);
  const cleanMime = String(lastAudioMime || "audio/webm").split(";")[0];

  try {
    const browserKeys = loadBrowserKeyPool();
    let data;
    if (browserKeys.length > 0) {
      const pack = getActiveDomainPack();
      const evalPrompt = `Evaluate this ${pack.name} candidate's spoken answer for: "${sc.prompt}". Measured start delay: ${lastStartDelaySec ?? "unknown"}s. Give crisp feedback on: (1) Hesitation/fillers in first 5s, (2) Content & structure, (3) One sharper 2-sentence model opener.`;
      const gen = await callBrowserGeminiGenerate({
        keys: browserKeys,
        requestedLevel: "HIGH",
        contents: [{
          role: "user",
          parts: [
            { text: evalPrompt },
            { inlineData: { mimeType: cleanMime, data: audioB64 } },
          ],
        }],
      });
      data = { feedback: gen.text, model: gen.model, thinkingLevel: gen.thinkingLevel };
    } else {
      const resp = await fetch(resolveSiteUrl("api/audio/audit"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: sc.title,
          prompt: sc.prompt,
          mimeType: lastAudioMime,
          audioB64,
          onsetDelaySec: lastStartDelaySec,
          durationSec: lastDurationSec,
        }),
      });
      data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || `Server returned HTTP ${resp.status}`);
      }
    }
    box.textContent = `${data.feedback}\n\n[${data.model} · ${data.thinkingLevel}]`;
  } catch (err) {
    box.textContent = `Audit failed: ${err?.message || "check keys in Keys tab or network."}`;
  }
}

async function auditBlitzSession() {
  if (!blitzNotes.length) return;
  const box = document.getElementById("aiFeedbackBox");
  box.classList.remove("hidden", "rubric-mode");
  const pack = getActiveDomainPack();
  box.textContent = `Auditing ${blitzNotes.length} compressed clips (~${Math.round(blitzNotes.reduce((a, b) => a + b.blob.size, 0) / 1024)} KB) for ${pack.shortLabel || pack.name} Panel Audit...`;

  try {
    const clips = [];
    for (const n of blitzNotes) {
      clips.push({
        title: n.title,
        prompt: n.prompt,
        mimeType: String(n.mime || lastAudioMime).split(";")[0],
        audioB64: await blobToBase64(n.blob),
        onsetDelaySec: n.delay,
        durationSec: n.duration,
      });
    }
    const browserKeys = loadBrowserKeyPool();
    let data;
    if (browserKeys.length > 0) {
      const parts = [
        {
          text:
            `You are a ${pack.name} Panelist auditing a Rapid-Fire Blitz. For each numbered question + audio clip, score Fluency/Onset, Domain clarity, and give 1 sharper 2-sentence model reply:\n` +
            clips.map((n, i) => `Q${i + 1}: ${n.prompt} (Onset: ${n.onsetDelaySec ?? "-"}s, Dur: ${n.durationSec ?? "-"}s)`).join("\n"),
        },
        ...clips.map(c => ({ inlineData: { mimeType: c.mimeType, data: c.audioB64 } })),
      ];
      const gen = await callBrowserGeminiGenerate({
        keys: browserKeys,
        requestedLevel: "HIGH",
        contents: [{ role: "user", parts }],
      });
      data = { feedback: gen.text, model: gen.model, thinkingLevel: gen.thinkingLevel };
    } else {
      const resp = await fetch(resolveSiteUrl("api/audio/blitz-audit"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clips }),
      });
      data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || `Server returned HTTP ${resp.status}`);
      }
    }
    box.textContent = `${data.feedback}\n\n[${data.model} · ${data.thinkingLevel}]`;
  } catch (err) {
    box.textContent = `Blitz audit failed: ${err?.message || "check keys in Keys tab or network."}`;
  }
}

function renderDecisionRubricCard(box, payload) {
  box.classList.remove("hidden");
  box.classList.add("rubric-mode");
  const dims = Object.values(payload.dimensions || {});
  const dimRows = dims.map(d => {
    const pct = Math.max(0, Math.min(100, Math.round((d.score5 / 5) * 100)));
    const confPct = Math.round((d.confidence || 0) * 100);
    return `
      <div class="rubric-row">
        <div class="rubric-row-top">
          <span>${escapeHtml(d.label)}</span>
          <span class="tabular">${escapeHtml(d.score5.toFixed(2))}/5 · Conf ${confPct}%</span>
        </div>
        <div class="rubric-bar-track"><div class="rubric-bar-fill" style="width:${pct}%"></div></div>
        ${d.topLevelLabel ? `<div class="meta">${escapeHtml(d.topLevelLabel)}</div>` : ""}
      </div>`;
  }).join("");
  const chks = Object.values(payload.checks || {});
  const flagHtml = chks.map(c => {
    const isGood = c.key === "direct_answer_first" ? c.detected : !c.detected;
    const pPct = Math.round((c.probability || 0) * 100);
    return `<span class="meta-tag ${isGood ? "hit" : ""}">${escapeHtml(c.label)}: ${c.detected ? "Yes" : "No"} (${pPct}%)</span>`;
  }).join("");
  box.innerHTML = `
    <div class="rubric-head">
      <div>
        <div class="title">Calibrated Rubric Evaluation (${escapeHtml(payload.model || "gemini-decision-1")})</div>
        <div class="meta tabular">${escapeHtml(payload.title || "Practice Drill")} · Onset: ${payload.onsetDelaySec ?? "-"}s · Dur: ${payload.durationSec ?? "-"}s</div>
      </div>
      <div class="rubric-score-badge">${escapeHtml(Number(payload.overallScore5 || 0).toFixed(2))}/5.0</div>
    </div>
    <div class="rubric-grid">${dimRows}</div>
    <div class="rubric-flags">${flagHtml}</div>
    <div class="btns">
      <button type="button" class="good-btn" id="applyCalibratedScoreBtn">Log Calibrated Score (${escapeHtml(payload.recommendedLogScore)}/5)</button>
    </div>`;
  const applyBtn = document.getElementById("applyCalibratedScoreBtn");
  if (applyBtn) {
    applyBtn.onclick = () => {
      logPracticeScore(payload.recommendedLogScore);
      flashBtn(applyBtn, "Logged ✓");
    };
  }
}

async function scoreSingleWithDecision1() {
  if (!lastAudioBlob) return;
  const box = document.getElementById("aiFeedbackBox");
  const btn = document.getElementById("decisionScoreBtn");
  box.classList.remove("hidden", "rubric-mode");
  box.textContent = "Scoring audio against calibrated rubric (gemini-decision-1)...";
  if (btn) btn.disabled = true;
  try {
    const list = DATA.interview_scenarios || [];
    const sc = list[scenarioIdx % Math.max(1, list.length)] || { title: "Rapid-Fire", prompt: "Introduce yourself briefly." };
    const audioB64 = await blobToBase64(lastAudioBlob);
    const resp = await fetch(resolveSiteUrl("api/decisions/score-audio"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: sc.title,
        prompt: sc.prompt,
        mimeType: lastAudioMime,
        audioB64,
        onsetDelaySec: lastStartDelaySec,
        durationSec: lastDurationSec,
        initiationFocus: document.getElementById("initiationToggle").checked,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      box.innerHTML = `<div class="rubric-err">${escapeHtml(data.error || `Server returned HTTP ${resp.status}. Decision-1 requires the Node server with GEMINI_API_KEY configured.`)}</div>`;
      box.classList.add("rubric-mode");
      return;
    }
    renderDecisionRubricCard(box, data);
  } catch (e) {
    box.textContent = `Rubric scoring failed: ${e.message || "Network error"}`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function scoreBlitzWithDecision1() {
  if (!blitzNotes.length) return;
  const box = document.getElementById("aiFeedbackBox");
  const btn = document.getElementById("decisionBlitzBtn");
  box.classList.remove("hidden", "rubric-mode");
  box.textContent = `Scoring ${blitzNotes.length} Blitz clip(s) on calibrated rubric (gemini-decision-1)...`;
  if (btn) btn.disabled = true;
  try {
    const clips = [];
    for (const n of blitzNotes) {
      clips.push({
        title: n.title,
        prompt: n.prompt,
        mimeType: n.mime || lastAudioMime,
        audioB64: await blobToBase64(n.blob),
        onsetDelaySec: n.delay,
        durationSec: n.duration,
      });
    }
    const resp = await fetch(resolveSiteUrl("api/decisions/score-blitz"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clips,
        initiationFocus: document.getElementById("initiationToggle").checked,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      box.innerHTML = `<div class="rubric-err">${escapeHtml(data.error || `Server returned HTTP ${resp.status}.`)}</div>`;
      box.classList.add("rubric-mode");
      return;
    }
    box.classList.remove("hidden");
    box.classList.add("rubric-mode");
    const rows = (data.clips || []).map(c => `
      <div class="rubric-row">
        <div class="rubric-row-top">
          <span>Q${escapeHtml(c.index)}: ${escapeHtml(c.title)}</span>
          <span class="tabular">${escapeHtml(Number(c.overallScore5 || 0).toFixed(2))}/5</span>
        </div>
        <div class="meta tabular">Onset: ${c.onsetDelaySec ?? "-"}s · Initiation: ${escapeHtml(c.dimensions?.initiation_clarity?.score5?.toFixed?.(1) ?? "-")}/5 · Structure: ${escapeHtml(c.dimensions?.structure_obq_prep?.score5?.toFixed?.(1) ?? "-")}/5 · Sharpness: ${escapeHtml(c.dimensions?.domain_sharpness?.score5?.toFixed?.(1) ?? "-")}/5</div>
      </div>`).join("");
    box.innerHTML = `
      <div class="rubric-head">
        <div>
          <div class="title">Blitz Calibrated Audit (${escapeHtml(data.clipCount)} clips · ${escapeHtml(data.model || "gemini-decision-1")})</div>
          <div class="meta">Probability-weighted average across all recorded clips</div>
        </div>
        <div class="rubric-score-badge">${escapeHtml(Number(data.averageScore5 || 0).toFixed(2))}/5.0</div>
      </div>
      <div class="rubric-grid">${rows}</div>
      <div class="btns">
        <button type="button" class="good-btn" id="applyBlitzScoreBtn">Log Blitz Calibrated Score (${escapeHtml(data.recommendedLogScore)}/5)</button>
      </div>`;
    const applyBtn = document.getElementById("applyBlitzScoreBtn");
    if (applyBtn) {
      applyBtn.onclick = () => {
        logPracticeScore(data.recommendedLogScore);
        flashBtn(applyBtn, "Logged ✓");
      };
    }
  } catch (e) {
    box.textContent = `Blitz rubric scoring failed: ${e.message || "Network error"}`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

function startLite4gSession() {
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)];
  lite4gActive = true;
  lite4gHistory = [];
  const box = document.getElementById("aiFeedbackBox");
  box.classList.remove("hidden");
  box.textContent = `Panelist: ${sc.prompt}\n`;
  document.getElementById("lite4gFallbackRow").classList.remove("hidden");
  document.getElementById("drillTimerLine").textContent = "4G Lite Panelist active. Tap Speak Reply.";
  speakLocal(sc.prompt);
  refreshLiveCoachVisibility();
}

function stopLite4gSession() {
  lite4gActive = false;
  try { if (speechRec) speechRec.stop(); } catch {}
  try { if (lite4gTurnRec && lite4gTurnRec.state !== "inactive") lite4gTurnRec.stop(); } catch {}
  try { window.speechSynthesis.cancel(); } catch {}
  refreshLiveCoachVisibility();
}

function toggleLite4gTurn() {
  const btn = document.getElementById("lite4gTurnBtn");
  if (btn.dataset.listening === "1") {
    btn.dataset.listening = "0";
    btn.textContent = "Speak Reply (4G Lite)";
    try { if (speechRec) speechRec.stop(); } catch {}
    try { if (lite4gTurnRec && lite4gTurnRec.state !== "inactive") lite4gTurnRec.stop(); } catch {}
    return;
  }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    let finalTranscript = "";
    let fellBack = false;
    speechRec = new SpeechRec();
    speechRec.lang = "en-IN";
    speechRec.interimResults = true;
    speechRec.continuous = true;
    btn.dataset.listening = "1";
    btn.textContent = "Send Spoken Reply";
    document.getElementById("drillTimerLine").textContent = "Listening (4G text mode)... tap Send when finished.";
    speechRec.onresult = ev => {
      let txt = "";
      for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript + " ";
      finalTranscript = txt.trim();
      document.getElementById("drillTimerLine").textContent = "Heard: " + finalTranscript.slice(-90);
    };
    speechRec.onerror = ev => {
      if (fellBack) return;
      fellBack = true;
      btn.dataset.listening = "0";
      btn.textContent = "Speak Reply (4G Lite)";
      document.getElementById("drillTimerLine").textContent = `STT unavailable (${ev.error}) — recording 16kbps Opus...`;
      recordCompressedOpusForLite4g();
    };
    speechRec.onend = () => {
      if (fellBack) return;
      btn.dataset.listening = "0";
      btn.textContent = "Speak Reply (4G Lite)";
      if (finalTranscript.trim()) sendLite4gToGemini(finalTranscript.trim(), null);
    };
    try { speechRec.start(); return; } catch {}
  }
  recordCompressedOpusForLite4g();
}

async function recordCompressedOpusForLite4g() {
  const btn = document.getElementById("lite4gTurnBtn");
  if (lite4gTurnRec && lite4gTurnRec.state === "recording") { lite4gTurnRec.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    const picked = pickSupportedAudioMime();
    lite4gTurnRec = picked
      ? new MediaRecorder(stream, { mimeType: picked, audioBitsPerSecond: 16000 })
      : new MediaRecorder(stream);
    const mime = lite4gTurnRec.mimeType || picked || "audio/webm";
    lite4gTurnRec.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };
    lite4gTurnRec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      btn.dataset.listening = "0";
      btn.textContent = "Speak Reply (4G Lite)";
      sendLite4gToGemini(null, { blob: new Blob(chunks, { type: mime }), mime: mime.split(";")[0] });
    };
    lite4gTurnRec.start();
    btn.dataset.listening = "1";
    btn.textContent = "Send Audio (16kbps)";
    document.getElementById("drillTimerLine").textContent = "Recording 16kbps Opus... tap Send when done.";
  } catch (err) {
    document.getElementById("drillTimerLine").textContent = "Mic blocked: " + err.message + " (use text box below)";
  }
}

async function sendLite4gToGemini(userText, audioObj) {
  const box = document.getElementById("aiFeedbackBox");
  box.classList.remove("hidden", "rubric-mode");
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)];
  const t0 = performance.now();

  if (userText) {
    box.textContent += `\nYou: ${userText}\nPanelist: `;
    lite4gHistory.push({ role: "user", parts: [{ text: userText }] });
  } else if (audioObj) {
    box.textContent += `\nYou: [Voice ${(audioObj.blob.size / 1024).toFixed(1)}KB]\nPanelist: `;
    const b64 = await blobToBase64(audioObj.blob);
    lite4gHistory.push({
      role: "user",
      parts: [
        { text: "Candidate spoken answer:" },
        { inlineData: { mimeType: audioObj.mime, data: b64 } },
      ],
    });
  }
  lite4gHistory = lite4gHistory.slice(-6);

  try {
    let fullReply = "";
    let firstSpoken = false;
    let sentenceBuf = "";
    let modelUsed = "gemini-3.5-flash-lite";
    const pushReplyChunk = chunk => {
      fullReply += chunk;
      sentenceBuf += chunk;
      box.textContent += chunk;
      const matchSent = sentenceBuf.match(/^([\s\S]*?[.?!])\s+([\s\S]*)$/);
      if (matchSent) {
        if (!firstSpoken) {
          firstSpoken = true;
          document.getElementById("drillTimerLine").textContent = `4G Lite replied (${modelUsed}) in ${Math.round(performance.now() - t0)} ms`;
          speakLocal(matchSent[1], null, true);
        } else {
          speakLocal(matchSent[1], null, false);
        }
        sentenceBuf = matchSent[2];
      }
    };

    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      const pack = getActiveDomainPack();
      const systemInstruction = `You are a sharp ${pack.name} Rapid-Fire Interviewer. Active topic: ${sc.prompt}. Give 1 brief reaction on clarity/logic + immediately ask 1 crisp rapid-fire follow-up question (MAX 40 words total, plain conversational text).`;
      await streamBrowserGeminiChat({
        keys: browserKeys,
        contents: lite4gHistory,
        systemInstruction,
        requestedLevel: "MINIMAL",
        primaryModel: "gemini-3.5-flash-lite",
        fallbackModels: ["gemini-3.6-flash", DEFAULT_PRIMARY_TEXT_MODEL, "gemini-3.1-flash-lite"],
        onMeta: meta => {
          if (meta.model) modelUsed = meta.model;
        },
        onChunk: pushReplyChunk,
      });
    } else {
      const resp = await fetch(resolveSiteUrl("api/audio/lite-4g"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenarioPrompt: sc.prompt,
          history: lite4gHistory,
        }),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.error || `Server returned HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() || "";

        for (const rawLn of lines) {
          const ln = rawLn.replace(/\r$/, "");
          if (!ln.startsWith("data:")) continue;
          const jStr = ln.slice(5).trim();
          if (!jStr) continue;
          let obj = null;
          try { obj = JSON.parse(jStr); } catch { continue; }
          if (obj.error) throw new Error(obj.error);
          if (obj.meta?.model) {
            modelUsed = obj.meta.model;
            document.getElementById("drillTimerLine").textContent = `4G Lite replied (${modelUsed}) in ${Math.round(performance.now() - t0)} ms`;
          }
          if (obj.chunk) pushReplyChunk(obj.chunk);
        }
      }
    }

    if (sentenceBuf.trim()) speakLocal(sentenceBuf.trim(), null, !firstSpoken);
    if (fullReply.trim()) {
      lite4gHistory.push({ role: "model", parts: [{ text: fullReply.trim() }] });
      box.textContent += "\n";
      return;
    }
    throw new Error("Empty 4G Lite response.");
  } catch (err) {
    if (lite4gHistory.length && lite4gHistory[lite4gHistory.length - 1].role === "user") {
      lite4gHistory.pop();
    }
    box.textContent += `(${err?.message || "4G Lite request failed — check Keys tab or server"})\n`;
  }
}

function ensurePlayCtx(sampleRate) {
  if (!playCtx || playCtx.state === "closed") {
    playCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate });
    nextPlayTime = 0;
  }
  if (playCtx.state === "suspended") playCtx.resume().catch(() => {});
  return playCtx;
}

function playPcmChunkStream(b64, sampleRate) {
  try {
    const ctx = ensurePlayCtx(sampleRate);
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const view = new DataView(raw.buffer);
    const samples = Math.floor(raw.byteLength / 2);
    const f32 = new Float32Array(samples);
    for (let i = 0; i < samples; i++) f32[i] = view.getInt16(i * 2, true) / 32768.0;
    const buf = ctx.createBuffer(1, samples, sampleRate);
    buf.copyToChannel(f32, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    if (nextPlayTime < now + 0.04) nextPlayTime = now + 0.06;
    src.start(nextPlayTime);
    nextPlayTime += buf.duration;
    activePlayNodes.push(src);
    src.onended = () => { activePlayNodes = activePlayNodes.filter(n => n !== src); };
  } catch {}
}

function clearPlayQueue() {
  activePlayNodes.forEach(n => { try { n.stop(); } catch {} });
  activePlayNodes = [];
  nextPlayTime = 0;
}

function downsampleFloat32(f32, srcRate, dstRate) {
  if (!srcRate || srcRate === dstRate) return f32;
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.floor(f32.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    out[i] = (f32[idx] || 0) + ((f32[Math.min(idx + 1, f32.length - 1)] || 0) - (f32[idx] || 0)) * frac;
  }
  return out;
}

async function resolvePhonicToken() {
  const direct = safeGet(PHONIC_TOKEN_STORE, "").trim();
  if (direct) return direct;
  const minter = safeGet(PHONIC_MINTER_STORE, "").trim();
  if (!minter) return "";
  const resp = await fetch(minter, { method: "POST" });
  const data = await resp.json();
  return data.session_token || data.token || "";
}

async function startNeuralLiveSession() {
  const mode = document.getElementById("coachModeSelect").value;
  const box = document.getElementById("aiFeedbackBox");
  const status = document.getElementById("drillTimerLine");
  const list = DATA.interview_scenarios || [];
  const sc = list[scenarioIdx % Math.max(1, list.length)];
  const initMode = document.getElementById("initiationToggle").checked;
  const g4Rate = Number(document.getElementById("g4SampleRateSelect").value || 16000);

  box.classList.remove("hidden");
  liveEngine = mode;
  livePttMuted = true;

  try {
    if (mode === "phonic-11") {
      const tok = await resolvePhonicToken();
      if (!tok) { box.textContent = "Missing Phonic session_token (or minter URL)."; return; }
      box.textContent = "Connecting to Phonic 1.1 (pcm_8000, push-to-talk)...";
      const phonicWs = new WebSocket(`wss://api.phonic.ai/v1/sts/ws?session_token=${encodeURIComponent(tok)}`);
      liveWs = phonicWs;
      phonicWs.onopen = async () => {
        try {
          phonicWs.send(JSON.stringify({
            type: "config",
            model: "phonic-1.1",
            input_format: "pcm_8000",
            output_format: "pcm_8000",
            push_to_talk: true,
            system_prompt: `You are a ${getActiveDomainPack().name} panelist & coach. Open briefly with this prompt and evaluate clarity, hesitation, and structure in 1-2 crisp sentences: ${sc.prompt}`,
          }));
          await initMicStreamer(8000);
          box.textContent = "Phonic 1.1 connected. Tap Push-to-Talk to speak.";
          refreshLiveCoachVisibility();
        } catch (micErr) {
          box.textContent = "Microphone error: " + micErr.message;
          closeLiveSession();
        }
      };
      phonicWs.onmessage = async ev => {
        const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
        if (msg.type === "audio_chunk" && msg.audio) { playPcmChunkStream(msg.audio, 8000); if (msg.text) box.textContent += msg.text; }
        else if (msg.type === "user_finished_speaking") status.textContent = "Phonic 1.1 responding...";
        else if (msg.type === "assistant_finished_speaking") { box.textContent += "\n"; status.textContent = "Your turn — tap Push-to-Talk."; }
        else if (msg.type === "interrupted") clearPlayQueue();
      };
      phonicWs.onerror = () => {
        if (liveWs === phonicWs) box.textContent += "\nWebSocket error (check Phonic token).";
      };
      phonicWs.onclose = () => {
        if (liveWs === phonicWs) closeLiveSession();
      };
      return;
    }

    const browserKeys = loadBrowserKeyPool();
    if (browserKeys.length > 0) {
      const orderedKeys = getOrderedBrowserKeyEntries(browserKeys);
      let connectedPos = 0;

      const connectBrowserLiveAt = pos => {
        if (pos >= orderedKeys.length) {
          box.textContent = "Unable to connect to Gemini Live Voice with saved browser keys.";
          closeLiveSession();
          return;
        }
        connectedPos = pos;
        const { idx, apiKey } = orderedKeys[pos];
        box.textContent = `Connecting directly to Gemini Live Voice (${g4Rate}Hz · Key #${idx + 1}/${browserKeys.length})...`;
        const ws = new WebSocket(buildBrowserLiveWsUrl(apiKey));
        liveWs = ws;
        liveEngine = "gemini4-live-browser";
        let gotSetupComplete = false;

        ws.onopen = () => {
          ws.send(JSON.stringify({
            setup: {
              model: "models/gemini-4-live",
              generationConfig: {
                responseModalities: ["AUDIO"],
                thinkingConfig: { thinkingLevel: initMode ? "MINIMAL" : "HIGH" },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              realtimeInputConfig: {
                automaticActivityDetection: {
                  disabled: false,
                  endOfSpeechSensitivity: "END_SENSITIVITY_HIGH",
                  silenceDurationMs: initMode ? 350 : 600,
                },
              },
              contextWindowCompression: { slidingWindow: {} },
              systemInstruction: {
                parts: [{
                  text: `You are a ${getActiveDomainPack().name} Rapid-Fire Interviewer & coach. Prompt: ${sc.prompt}. Wait for the speaker first, then give sharp 1-2 sentence feedback + rapid follow-up.`,
                }],
              },
            },
          }));
        };

        ws.onmessage = async ev => {
          const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
          if (msg.setupComplete !== undefined) {
            gotSetupComplete = true;
            browserPreferredKeyIndex = idx;
            try {
              await initMicStreamer(g4Rate);
              box.textContent = `Live Voice ready (Browser Key #${idx + 1}). Tap Push-to-Talk to speak.\n`;
              refreshLiveCoachVisibility();
            } catch (micErr) {
              box.textContent = "Microphone error: " + micErr.message;
              closeLiveSession();
            }
            return;
          }
          const scMsg = msg.serverContent;
          if (!scMsg) return;
          if (scMsg.interrupted) clearPlayQueue();
          if (scMsg.inputTranscription?.text) box.textContent += scMsg.inputTranscription.text;
          if (scMsg.outputTranscription?.text) box.textContent += scMsg.outputTranscription.text;
          for (const part of scMsg.modelTurn?.parts || []) {
            if (part.inlineData?.data) playPcmChunkStream(part.inlineData.data, 24000);
            if (part.text && !part.thought) box.textContent += part.text;
          }
          const istat = scMsg.interactionStatus;
          if (istat === "IDLE" || (!istat && scMsg.turnComplete)) {
            if (scMsg.turnComplete) box.textContent += "\n";
            status.textContent = "Your turn — tap Push-to-Talk.";
          } else if (istat && istat !== "IDLE") {
            status.textContent = `Live Voice (${istat})...`;
          }
        };

        ws.onerror = () => {
          if (!gotSetupComplete && connectedPos + 1 < orderedKeys.length) {
            if (liveWs === ws) liveWs = null;
            connectBrowserLiveAt(connectedPos + 1);
          } else if (liveWs === ws) {
            box.textContent += "\nWebSocket error (check browser key or network).";
          }
        };

        ws.onclose = ev => {
          if (!gotSetupComplete && liveWs === ws && connectedPos + 1 < orderedKeys.length) {
            liveWs = null;
            connectBrowserLiveAt(connectedPos + 1);
            return;
          }
          if (!gotSetupComplete && ev?.reason) {
            box.textContent += `\nClosed: ${ev.reason}`;
          }
          if (liveWs === ws) closeLiveSession();
        };
      };

      connectBrowserLiveAt(0);
      return;
    }

    const httpLiveUrl = resolveSiteUrl("api/live");
    const wsLiveUrl = httpLiveUrl.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
    box.textContent = `Connecting to Server Live Voice (${g4Rate}Hz, thinking=${initMode ? "MINIMAL" : "HIGH"})...`;
    const ws = new WebSocket(wsLiveUrl);
    liveWs = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({
        type: "setup",
        prompt: sc.prompt,
        sampleRate: g4Rate,
        initMode,
      }));
    };

    ws.onmessage = async ev => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : await ev.data.text());
      if (msg.type === "ready") {
        try {
          await initMicStreamer(g4Rate);
          box.textContent = "Live Voice ready (Server Gemini Live). Tap Push-to-Talk to speak.\n";
          refreshLiveCoachVisibility();
        } catch (micErr) {
          box.textContent = "Microphone error: " + micErr.message;
          closeLiveSession();
        }
      } else if (msg.type === "interrupted") {
        clearPlayQueue();
      } else if (msg.type === "inputTranscript" && msg.text) {
        box.textContent += msg.text;
      } else if (msg.type === "outputTranscript" && msg.text) {
        box.textContent += msg.text;
      } else if (msg.type === "audio" && msg.data) {
        playPcmChunkStream(msg.data, 24000);
      } else if (msg.type === "text" && msg.text) {
        box.textContent += msg.text;
      } else if (msg.type === "status") {
        const istat = msg.interactionStatus;
        if (istat === "IDLE" || (!istat && msg.turnComplete)) {
          if (msg.turnComplete) box.textContent += "\n";
          status.textContent = "Your turn — tap Push-to-Talk.";
        } else if (istat && istat !== "IDLE") {
          status.textContent = `Live Voice (${istat})...`;
        }
      } else if (msg.type === "error") {
        box.textContent += `\nLive Voice error: ${msg.error || "Connection error."}`;
      }
    };

    ws.onerror = () => {
      if (liveWs === ws) {
        box.textContent += "\nWebSocket error (check server connection).";
      }
    };
    ws.onclose = () => {
      if (liveWs === ws) closeLiveSession();
    };
  } catch (err) {
    box.textContent = "Connection error: " + err.message;
    closeLiveSession();
  }
}

async function initMicStreamer(targetSampleRate) {
  liveMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  liveStreamCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: targetSampleRate });
  const actualRate = liveStreamCtx.sampleRate || targetSampleRate;
  liveStreamSrc = liveStreamCtx.createMediaStreamSource(liveMicStream);
  liveStreamProc = liveStreamCtx.createScriptProcessor(4096, 1, 1);
  liveStreamSrc.connect(liveStreamProc);
  liveStreamProc.connect(liveStreamCtx.destination);
  liveStreamProc.onaudioprocess = e => {
    if (livePttMuted || !liveWs || liveWs.readyState !== WebSocket.OPEN) return;
    const f32 = downsampleFloat32(e.inputBuffer.getChannelData(0), actualRate, targetSampleRate);
    const i16 = new Int16Array(f32.length);
    let peak = 0;
    for (let i = 0; i < f32.length; i++) {
      const s = Math.max(-1, Math.min(1, f32[i]));
      peak = Math.max(peak, Math.abs(s));
      i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    document.getElementById("micMeter").style.width = Math.min(100, Math.round(peak * 180)) + "%";
    const u8 = new Uint8Array(i16.buffer);
    const chunks = [];
    for (let i = 0; i < u8.length; i += 4096) {
      chunks.push(String.fromCharCode.apply(null, u8.subarray(i, i + 4096)));
    }
    const b64 = btoa(chunks.join(""));
    if (liveEngine === "phonic-11") {
      liveWs.send(JSON.stringify({ type: "audio_chunk", audio: b64 }));
    } else if (liveEngine === "gemini4-live-browser") {
      liveWs.send(JSON.stringify({ realtimeInput: { audio: { mimeType: `audio/pcm;rate=${targetSampleRate}`, data: b64 } } }));
    } else {
      liveWs.send(JSON.stringify({ type: "audio", mimeType: `audio/pcm;rate=${targetSampleRate}`, sampleRate: targetSampleRate, data: b64 }));
    }
  };
}

function toggleLivePushToTalk() {
  const btn = document.getElementById("livePttBtn");
  const status = document.getElementById("drillTimerLine");
  if (!liveWs || liveWs.readyState !== WebSocket.OPEN) return;
  if (livePttMuted) {
    clearPlayQueue();
    livePttMuted = false;
    btn.textContent = "Done Speaking (Send)";
    status.textContent = "Streaming live audio... tap Done when finished.";
    if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "unmute" }));
  } else {
    livePttMuted = true;
    document.getElementById("micMeter").style.width = "0%";
    btn.textContent = "Push-to-Talk";
    status.textContent = "Waiting for reply...";
    if (liveEngine === "phonic-11") liveWs.send(JSON.stringify({ type: "mute" }));
    else if (liveEngine === "gemini4-live-browser") liveWs.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    else liveWs.send(JSON.stringify({ type: "audioStreamEnd" }));
  }
}

function closeLiveSession() {
  livePttMuted = true;
  clearPlayQueue();
  try { if (liveStreamProc) liveStreamProc.disconnect(); } catch {}
  try { if (liveStreamSrc) liveStreamSrc.disconnect(); } catch {}
  try { if (liveMicStream) liveMicStream.getTracks().forEach(t => t.stop()); } catch {}
  try { if (liveStreamCtx) liveStreamCtx.close(); } catch {}
  liveStreamProc = liveStreamSrc = liveMicStream = liveStreamCtx = null;
  if (liveWs) { try { liveWs.close(); } catch {} liveWs = null; }
  const meter = document.getElementById("micMeter");
  if (meter) meter.style.width = "0%";
  refreshLiveCoachVisibility();
}

// =========================================================================
// Pluggable Domain Packs Switcher & Builder Studio
// =========================================================================
function setDpBuilderStatus(msg = "", kind = "info") {
  const el = document.getElementById("dpBuilderStatus");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "meta hidden";
    return;
  }
  el.textContent = msg;
  el.className = kind === "err" ? "meta err-txt" : kind === "ok" ? "meta ok-txt" : "meta";
}

function showDpBuilderErrors(errors = []) {
  const box = document.getElementById("dpBuilderErrorBox");
  if (!box) return;
  const list = (Array.isArray(errors) ? errors : [errors]).map(e => String(e || "").trim()).filter(Boolean);
  if (!list.length) {
    box.innerHTML = "";
    box.classList.add("hidden");
    return;
  }
  box.innerHTML = `<strong>Fix the following before saving:</strong><ul>${list.map(e => `<li>${escapeHtml(e)}</li>`).join("")}</ul>`;
  box.classList.remove("hidden");
  box.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function getDomainPackApiEndpoint(kind, id = "") {
  const remote = getEdgeEndpoints();
  const endpoints = getUnifiedEdgeEndpoints();
  if (isEdgeAuthActive() && remote && !remote.isLocalExpress && endpoints?.domainPacksUrl) {
    if (kind === "list") return endpoints.domainPacksUrl;
    if (kind === "active") return endpoints.domainPackActiveUrl;
    if (kind === "item" && endpoints.domainPackItemUrl) return endpoints.domainPackItemUrl(id);
    if (kind === "import") return endpoints.domainPackImportUrl;
  }
  if (typeof window !== "undefined" && window.location?.protocol !== "file:") {
    if (kind === "list") return resolveSiteUrl("api/domain-packs");
    if (kind === "active") return resolveSiteUrl("api/domain-packs/active");
    if (kind === "item") return resolveSiteUrl(`api/domain-packs/${encodeURIComponent(id)}`);
    if (kind === "import") return resolveSiteUrl("api/domain-packs/import");
  }
  return "";
}

async function fetchDomainPackApi(kind, { method = "GET", id = "", body = null } = {}) {
  const url = getDomainPackApiEndpoint(kind, id);
  if (!url) return null;
  const useEdgeHeaders = Boolean(isEdgeAuthActive() && url.includes("/api/edge/"));
  const headers = useEdgeHeaders
    ? edgeAuthHeaders({ "Content-Type": "application/json" })
    : { "Content-Type": "application/json" };
  const opts = { method, headers };
  if (body !== null && method !== "GET") {
    opts.body = JSON.stringify(body);
  }
  const resp = await fetch(url, opts);
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

function applyDomainPackRegistryResponse(data, { persistLocal = true, renderUi = true } = {}) {
  if (!data || typeof data !== "object") return;
  const incomingPacks = Array.isArray(data.packs) ? data.packs : [];
  const nextActiveId = String(data.activePackId || activeDomainPackId || DEFAULT_DOMAIN_PACK_ID);
  const merged = mergeDomainPacksRegistry(incomingPacks, nextActiveId);
  domainPacksList = merged.packs;
  activeDomainPackId = merged.activePackId;
  if (persistLocal) saveLocalDomainPacksRegistry();
  if (renderUi) applyActiveDomainPackToUi();
}

async function hydrateDomainPacksFromServer() {
  try {
    const res = await fetchDomainPackApi("list", { method: "GET" });
    if (res?.ok && Array.isArray(res.data?.packs)) {
      applyDomainPackRegistryResponse(res.data, { persistLocal: true, renderUi: true });
      if (domainPackModalOpen) renderDomainPackRegistryList();
    }
  } catch {}
}

function renderDomainPackPopover() {
  const pop = document.getElementById("domainPackPopover");
  const btn = document.getElementById("domainPackSwitcherBtn");
  const labelEl = document.getElementById("domainPackActiveLabel");
  const countEl = document.getElementById("domainPackSlotCountMeta");
  const tagEl = document.getElementById("domainPackActiveTagline");
  const pack = getActiveDomainPack();
  const slotCount = (pack.workspaceSlots || []).length;

  if (labelEl) labelEl.textContent = pack.name;
  if (countEl) countEl.textContent = `${slotCount} slot${slotCount === 1 ? "" : "s"}`;
  if (tagEl) tagEl.textContent = pack.tagline || `${slotCount} Workspace account slot${slotCount === 1 ? "" : "s"}`;
  if (btn) btn.setAttribute("aria-expanded", domainPackPopoverOpen ? "true" : "false");
  if (!pop) return;

  pop.classList.toggle("hidden", !domainPackPopoverOpen);
  if (!domainPackPopoverOpen) return;

  pop.innerHTML = "";
  domainPacksList.forEach(p => {
    const isAct = p.id === activeDomainPackId;
    const slotsN = (p.workspaceSlots || []).length;
    const opt = document.createElement("button");
    opt.type = "button";
    opt.className = `domain-pack-option${isAct ? " active" : ""}`;
    opt.setAttribute("role", "menuitemradio");
    opt.setAttribute("aria-checked", isAct ? "true" : "false");
    opt.dataset.packId = p.id;
    opt.innerHTML = `
      <div class="domain-pack-option-top">
        <strong>${escapeHtml(p.name)}</strong>
        <span class="meta-tag ${isAct ? "hit" : ""}">${isAct ? "ACTIVE" : `${slotsN} slot${slotsN === 1 ? "" : "s"}`}</span>
      </div>
      <div class="meta">${escapeHtml(p.tagline || `${slotsN} Workspace slot${slotsN === 1 ? "" : "s"}`)}</div>`;
    opt.onclick = () => {
      domainPackPopoverOpen = false;
      void switchActiveDomainPack(p.id);
    };
    pop.appendChild(opt);
  });
}

function applyActiveDomainPackToUi({ skipSwitchChecks = false } = {}) {
  const pack = getActiveDomainPack();
  const slots = Array.isArray(pack.workspaceSlots) ? pack.workspaceSlots : [];
  const shortTitle = pack.shortLabel || pack.name || "Domain";

  const brandEl = document.getElementById("brandMarkTitle");
  if (brandEl) brandEl.textContent = `AI KB · ${shortTitle}`;
  renderSubInfo();
  renderDomainPackPopover();

  const makeWfEl = document.getElementById("makeWorkflowsTitle");
  if (makeWfEl) makeWfEl.textContent = `Autonomous ${shortTitle} Routines & Workflows`;
  const makeLaunchEl = document.getElementById("makeLaunchersTitle");
  if (makeLaunchEl) makeLaunchEl.textContent = `${shortTitle} Workflow Launchers`;

  const calcTabBtn = document.getElementById("tabCalcBtn");
  const calcEnabled = Boolean(pack.capabilities?.rapidCalcEnabled);
  if (calcTabBtn) calcTabBtn.classList.toggle("hidden", !calcEnabled);
  const calcHeader = document.getElementById("calcHeaderTitle");
  if (calcHeader) calcHeader.textContent = `Rapid Calc · ${shortTitle} Speed Arithmetic`;
  if (!skipSwitchChecks && !calcEnabled && studioSubMode === "calc") {
    if (activeMode === "studio") switchStudioSubMode("flashcards");
    else studioSubMode = "flashcards";
  }

  const packSnips = getPackSandboxSnippets(pack);
  const allKnownSnippets = new Set([
    ...SANDBOX_STARTER_SNIPPETS.map(s => s.code),
    ...domainPacksList.flatMap(p => getPackSandboxSnippets(p).map(s => s.code)),
  ]);
  if (!String(sandboxRunnerDraft || "").trim() || allKnownSnippets.has(sandboxRunnerDraft)) {
    sandboxRunnerDraft = packSnips[0]?.code || sandboxRunnerDraft;
  }

  workspaceMorningBriefState = { loading: false, error: "", payload: null };

  updateTopbarAuthBadge();
  renderWorkspaceAccountsPanel();
  renderMorningBriefCard("tutor");
  renderMorningBriefCard("tasks");
  renderJourney();
  renderMakeView();
  renderStandingRulesSection();
  renderProactivePolicySection();

  const instTa = document.getElementById("tutorInstTextarea");
  if (instTa) instTa.value = loadProjectInstructions();

  if (tutorInited) {
    renderTutorSidebar();
    renderTutorConversation();
    renderArtifactWorkspace();
  }
}

async function switchActiveDomainPack(packId) {
  const target = domainPacksList.find(p => p.id === packId);
  if (!target) return;
  activeDomainPackId = target.id;
  saveLocalDomainPacksRegistry();
  applyActiveDomainPackToUi();
  if (domainPackModalOpen) renderDomainPackRegistryList();

  try {
    const res = await fetchDomainPackApi("active", {
      method: "POST",
      body: { packId: target.id },
    });
    if (res?.ok && Array.isArray(res.data?.packs)) {
      applyDomainPackRegistryResponse(res.data, { persistLocal: true, renderUi: true });
      if (domainPackModalOpen) renderDomainPackRegistryList();
    }
  } catch {}
}

function createBlankCustomPackDraft() {
  return {
    id: "",
    name: "",
    shortLabel: "",
    tagline: "",
    isBuiltIn: false,
    hasOverride: false,
    defaultGmailQuery: "newer_than:7d",
    workspaceSlots: [
      normalizePackSlot(
        {
          id: "primary",
          label: "Primary Workspace",
          shortLabel: "Primary",
          accent: "#2563eb",
          description: "Main Google Workspace account for Calendar, Gmail, Drive & Tasks.",
          keywords: ["primary", "general"],
        },
        0
      ),
    ],
    milestones: [],
    persona: {
      coordinatorRoleLabel: "Project Coordinator · Parallel Command",
      coordinatorPrompt: "You are a deeply grounded AI Project Coordinator. Cite retrieved KB evidence accurately and organize concise, verifiable plans.",
      workerPrompt: "Focus sharply on one bounded sub-task and return verified sources and clear takeaways.",
      voicePrompt: "Speak concisely and directly grounded in the workspace sources.",
      trackerTagHint: "[TRACK | Subject: Domain | Topic: Topic | Platform: Practice | Error: Root cause | Action: Next step]",
      starterPrompts: [],
    },
    capabilities: {
      trackerLabel: "Tracked Items",
      audioCompanionLabel: "Voice Companion",
      rapidCalcEnabled: false,
    },
  };
}

function collectBuilderFormToDraft() {
  const base = dpDraftPack ? JSON.parse(JSON.stringify(dpDraftPack)) : createBlankCustomPackDraft();
  const nameVal = document.getElementById("dpFieldName")?.value || "";
  const shortVal = document.getElementById("dpFieldShortLabel")?.value || "";
  const taglineVal = document.getElementById("dpFieldTagline")?.value || "";

  const slotCards = Array.from(document.querySelectorAll("#dpSlotsEditorList .dp-slot-card"));
  const workspaceSlots = slotCards.map(card => {
    const rawKeywords = String(card.querySelector('[data-slot-field="keywords"]')?.value || "")
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
    return {
      id: String(card.querySelector('[data-slot-field="id"]')?.value || "").trim(),
      label: String(card.querySelector('[data-slot-field="label"]')?.value || "").trim(),
      shortLabel: String(card.querySelector('[data-slot-field="shortLabel"]')?.value || "").trim(),
      accent: String(card.querySelector('[data-slot-field="accent"]')?.value || "#2563eb").trim(),
      description: String(card.querySelector('[data-slot-field="description"]')?.value || "").trim(),
      keywords: rawKeywords,
    };
  });

  const milestoneRows = Array.from(document.querySelectorAll("#dpMilestonesEditorList .dp-milestone-card"));
  const milestones = milestoneRows.map(row => ({
    label: String(row.querySelector('[data-ms-field="label"]')?.value || "").trim(),
    targetDateIso: String(row.querySelector('[data-ms-field="targetDateIso"]')?.value || "").trim(),
  }));

  base.name = nameVal.trim();
  base.shortLabel = shortVal.trim();
  base.tagline = taglineVal.trim();
  base.defaultGmailQuery = String(document.getElementById("dpFieldGmailQuery")?.value || "").trim() || "newer_than:7d";
  base.workspaceSlots = workspaceSlots;
  base.milestones = milestones;
  base.persona = {
    ...(base.persona || {}),
    coordinatorRoleLabel: String(document.getElementById("dpFieldCoordRole")?.value || "").trim(),
    coordinatorPrompt: String(document.getElementById("dpFieldCoordPrompt")?.value || "").trim(),
    workerPrompt: String(document.getElementById("dpFieldWorkerPrompt")?.value || "").trim(),
    voicePrompt: String(document.getElementById("dpFieldVoicePrompt")?.value || "").trim(),
    trackerTagHint: String(document.getElementById("dpFieldTrackerHint")?.value || "").trim(),
  };
  base.capabilities = {
    ...(base.capabilities || {}),
    trackerLabel: String(document.getElementById("dpFieldTrackerLabel")?.value || "").trim(),
    audioCompanionLabel: String(document.getElementById("dpFieldAudioLabel")?.value || "").trim(),
    rapidCalcEnabled: Boolean(document.getElementById("dpFieldRapidCalcEnabled")?.checked),
  };
  return base;
}

function renderDomainPackSlotsEditor() {
  const root = document.getElementById("dpSlotsEditorList");
  const addBtn = document.getElementById("dpAddSlotBtn");
  if (!root || !dpDraftPack) return;
  const slots = Array.isArray(dpDraftPack.workspaceSlots) ? dpDraftPack.workspaceSlots : [];
  if (addBtn) {
    addBtn.disabled = slots.length >= MAX_PACK_SLOTS;
    addBtn.title = slots.length >= MAX_PACK_SLOTS ? `Maximum ${MAX_PACK_SLOTS} Google Workspace slots per pack` : "Add Workspace slot";
  }

  root.innerHTML = "";
  slots.forEach((slot, idx) => {
    const card = document.createElement("div");
    card.className = "domain-pack-slot-card dp-slot-card";
    card.innerHTML = `
      <div class="domain-pack-slot-head">
        <strong>Slot #${idx + 1}</strong>
        <button type="button" class="rec-btn dp-remove-slot-btn"${slots.length <= MIN_PACK_SLOTS ? " disabled" : ""}>Remove</button>
      </div>
      <div class="domain-pack-slot-grid">
        <div>
          <label class="meta">Slot ID *</label>
          <input type="text" class="dp-slot-id-input" data-slot-field="id" maxlength="24" value="${escapeHtml(slot.id || "")}" placeholder="e.g. architecture" />
        </div>
        <div>
          <label class="meta">Display Label *</label>
          <input type="text" class="dp-slot-label-input" data-slot-field="label" maxlength="40" value="${escapeHtml(slot.label || "")}" placeholder="e.g. Architecture & Docs" />
        </div>
        <div>
          <label class="meta">Short Label</label>
          <input type="text" class="dp-slot-short-input" data-slot-field="shortLabel" maxlength="16" value="${escapeHtml(slot.shortLabel || "")}" placeholder="e.g. Arch" />
        </div>
      </div>
      <div class="domain-pack-slot-grid-2">
        <div>
          <label class="meta">Routing Keywords (comma-separated)</label>
          <input type="text" data-slot-field="keywords" maxlength="160" value="${escapeHtml((Array.isArray(slot.keywords) ? slot.keywords : []).join(", "))}" placeholder="rfc, design, spec" />
        </div>
        <div>
          <label class="meta">Accent Color</label>
          <input type="color" data-slot-field="accent" value="${escapeHtml(/^#[0-9a-f]{6}$/i.test(slot.accent || "") ? slot.accent : "#2563eb")}" />
        </div>
      </div>
      <div>
        <label class="meta">Description</label>
        <input type="text" data-slot-field="description" maxlength="160" value="${escapeHtml(slot.description || "")}" placeholder="What Workspace Calendar / Gmail / Drive traffic routes here" />
      </div>`;
    const rmBtn = card.querySelector(".dp-remove-slot-btn");
    if (rmBtn) {
      rmBtn.onclick = () => {
        const draft = collectBuilderFormToDraft();
        if (draft.workspaceSlots.length <= MIN_PACK_SLOTS) return;
        draft.workspaceSlots.splice(idx, 1);
        dpDraftPack = draft;
        renderDomainPackSlotsEditor();
      };
    }
    root.appendChild(card);
  });
}

function renderDomainPackMilestonesEditor() {
  const root = document.getElementById("dpMilestonesEditorList");
  const addBtn = document.getElementById("dpAddMilestoneBtn");
  if (!root || !dpDraftPack) return;
  const milestones = Array.isArray(dpDraftPack.milestones) ? dpDraftPack.milestones : [];
  if (addBtn) {
    addBtn.disabled = milestones.length >= 3;
  }

  root.innerHTML = "";
  if (!milestones.length) {
    root.innerHTML = `<div class="meta">No countdown milestones — Topbar &amp; Journey show evergreen pack status.</div>`;
    return;
  }
  milestones.forEach((ms, idx) => {
    const card = document.createElement("div");
    card.className = "domain-pack-milestone-row dp-milestone-card";
    card.innerHTML = `
      <div>
        <label class="meta">Milestone Label *</label>
        <input type="text" class="dp-ms-label-input" data-ms-field="label" maxlength="48" value="${escapeHtml(ms.label || "")}" placeholder="e.g. Launch Deadline" />
      </div>
      <div>
        <label class="meta">Target Date (YYYY-MM-DD) *</label>
        <input type="date" class="dp-ms-date-input" data-ms-field="targetDateIso" value="${escapeHtml(ms.targetDateIso || "")}" />
      </div>
      <div class="dp-milestone-actions">
        <button type="button" class="rec-btn dp-remove-ms-btn">Remove</button>
      </div>`;
    const rmBtn = card.querySelector(".dp-remove-ms-btn");
    if (rmBtn) {
      rmBtn.onclick = () => {
        const draft = collectBuilderFormToDraft();
        draft.milestones.splice(idx, 1);
        dpDraftPack = draft;
        renderDomainPackMilestonesEditor();
      };
    }
    root.appendChild(card);
  });
}

function renderDomainPackEditor() {
  if (!dpDraftPack) {
    dpDraftPack = JSON.parse(JSON.stringify(getActiveDomainPack()));
    dpSelectedPackId = dpDraftPack.id;
  }
  const p = dpDraftPack;
  const isNew = !dpSelectedPackId;
  const isBuiltIn = Boolean(p.isBuiltIn && isBuiltInDomainPackId(p.id));
  const headingEl = document.getElementById("dpEditorHeading");
  const kindEl = document.getElementById("dpEditorKindTag");
  const resetOrDelBtn = document.getElementById("dpResetOrDeleteBtn");
  const activateBtn = document.getElementById("dpActivateBtn");

  if (headingEl) {
    headingEl.textContent = isNew ? "New Custom Domain Pack" : `Editing: ${p.name || p.id}`;
  }
  if (kindEl) {
    kindEl.textContent = isNew ? "NEW CUSTOM" : isBuiltIn ? (p.hasOverride ? "BUILT-IN (EDITED)" : "BUILT-IN") : "CUSTOM";
    kindEl.className = `meta-tag ${isNew ? "accent" : isBuiltIn ? "" : "hit"}`;
  }
  if (resetOrDelBtn) {
    const showResetOrDel = !isNew && (!isBuiltIn || Boolean(p.hasOverride));
    resetOrDelBtn.classList.toggle("hidden", !showResetOrDel);
    resetOrDelBtn.textContent = isBuiltIn ? "Reset to Default" : "Delete Pack";
  }
  if (activateBtn) {
    const isAct = !isNew && p.id === activeDomainPackId;
    activateBtn.disabled = isNew || isAct;
    activateBtn.textContent = isAct ? "Active Now" : "Set Active";
  }

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = String(val ?? "");
  };
  setVal("dpFieldName", p.name || "");
  setVal("dpFieldShortLabel", p.shortLabel || "");
  setVal("dpFieldTagline", p.tagline || "");
  setVal("dpFieldCoordRole", p.persona?.coordinatorRoleLabel || "");
  setVal("dpFieldTrackerLabel", p.capabilities?.trackerLabel || "");
  setVal("dpFieldAudioLabel", p.capabilities?.audioCompanionLabel || p.capabilities?.audioLabel || "");
  setVal("dpFieldGmailQuery", p.defaultGmailQuery || p.capabilities?.gmailDefaultQuery || "");
  setVal("dpFieldCoordPrompt", p.persona?.coordinatorPrompt || "");
  setVal("dpFieldWorkerPrompt", p.persona?.workerPrompt || "");
  setVal("dpFieldVoicePrompt", p.persona?.voicePrompt || "");
  setVal("dpFieldTrackerHint", p.persona?.trackerTagHint || p.persona?.trackerHint || "");
  const calcChk = document.getElementById("dpFieldRapidCalcEnabled");
  if (calcChk) calcChk.checked = Boolean(p.capabilities?.rapidCalcEnabled);

  renderDomainPackSlotsEditor();
  renderDomainPackMilestonesEditor();
}

function renderDomainPackRegistryList() {
  const root = document.getElementById("dpRegistryList");
  if (!root) return;
  root.innerHTML = "";
  domainPacksList.forEach(p => {
    const isSelected = dpSelectedPackId === p.id;
    const isActive = activeDomainPackId === p.id;
    const slotsCount = (p.workspaceSlots || []).length;
    const badgeLabel = p.isBuiltIn ? (p.hasOverride ? "EDITED" : "BUILT-IN") : "CUSTOM";
    const item = document.createElement("button");
    item.type = "button";
    item.className = `domain-pack-reg-btn${isSelected ? " selected" : ""}`;
    item.dataset.packId = p.id;
    item.innerHTML = `
      <div class="domain-pack-reg-title">
        <strong>${escapeHtml(p.name)}</strong>
        ${isActive ? `<span class="meta-tag hit">ACTIVE</span>` : `<span class="meta-tag">${escapeHtml(badgeLabel)}</span>`}
      </div>
      <div class="domain-pack-reg-meta tabular">${slotsCount} slot${slotsCount === 1 ? "" : "s"} · ${escapeHtml(p.shortLabel || p.id)}</div>`;
    item.onclick = () => {
      dpSelectedPackId = p.id;
      dpDraftPack = JSON.parse(JSON.stringify(p));
      showDpBuilderErrors([]);
      setDpBuilderStatus("");
      renderDomainPackRegistryList();
      renderDomainPackEditor();
    };
    root.appendChild(item);
  });
}

function openDomainPackModal(targetPackId = activeDomainPackId) {
  const modal = document.getElementById("domainPackModal");
  if (!modal) return;
  domainPackPopoverOpen = false;
  renderDomainPackPopover();
  domainPackModalOpen = true;
  const chosen = domainPacksList.find(p => p.id === targetPackId) || getActiveDomainPack();
  dpSelectedPackId = chosen.id;
  dpDraftPack = JSON.parse(JSON.stringify(chosen));
  dpImportOpen = false;
  document.getElementById("dpImportDrawer")?.classList.add("hidden");
  const impBtn = document.getElementById("dpToggleImportBtn");
  if (impBtn) impBtn.setAttribute("aria-expanded", "false");
  showDpBuilderErrors([]);
  setDpBuilderStatus("");
  renderDomainPackRegistryList();
  renderDomainPackEditor();
  modal.classList.remove("hidden");
}

function closeDomainPackModal() {
  const modal = document.getElementById("domainPackModal");
  if (modal) modal.classList.add("hidden");
  domainPackModalOpen = false;
}

async function saveDomainPackFromBuilder() {
  showDpBuilderErrors([]);
  setDpBuilderStatus("");
  const draft = collectBuilderFormToDraft();
  if (!dpSelectedPackId && !draft.id && draft.name) {
    draft.id = draft.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
  }
  const check = validateDomainPackCandidate(draft, {
    existingPacks: domainPacksList,
    requireUniqueId: !dpSelectedPackId,
  });
  if (!check.ok) {
    showDpBuilderErrors(check.errors);
    return;
  }

  const normalized = normalizeDomainPack(draft, {
    preserveBuiltInFlag: Boolean(dpSelectedPackId && isBuiltInDomainPackId(dpSelectedPackId)),
  });
  if (isBuiltInDomainPackId(normalized.id)) {
    normalized.isBuiltIn = true;
    normalized.hasOverride = true;
  }

  try {
    const res = await fetchDomainPackApi("item", {
      method: "PUT",
      id: normalized.id,
      body: normalized,
    });
    if (res && !res.ok) {
      showDpBuilderErrors(res.data?.errors || [res.data?.error || `Save failed (HTTP ${res.status})`]);
      return;
    }
    if (res?.ok && Array.isArray(res.data?.packs)) {
      applyDomainPackRegistryResponse(res.data, { persistLocal: true, renderUi: true });
    } else {
      const nextCustom = domainPacksList
        .filter(p => (!p.isBuiltIn || p.hasOverride) && p.id !== normalized.id)
        .concat(normalized);
      const merged = mergeDomainPacksRegistry(nextCustom, activeDomainPackId);
      domainPacksList = merged.packs;
      activeDomainPackId = merged.activePackId;
      saveLocalDomainPacksRegistry();
      applyActiveDomainPackToUi();
    }
  } catch {
    const nextCustom = domainPacksList
      .filter(p => (!p.isBuiltIn || p.hasOverride) && p.id !== normalized.id)
      .concat(normalized);
    const merged = mergeDomainPacksRegistry(nextCustom, activeDomainPackId);
    domainPacksList = merged.packs;
    activeDomainPackId = merged.activePackId;
    saveLocalDomainPacksRegistry();
    applyActiveDomainPackToUi();
  }

  const saved = domainPacksList.find(p => p.id === normalized.id) || normalized;
  dpSelectedPackId = saved.id;
  dpDraftPack = JSON.parse(JSON.stringify(saved));
  renderDomainPackRegistryList();
  renderDomainPackEditor();
  setDpBuilderStatus(`Saved "${saved.name}" (${saved.workspaceSlots.length} slot${saved.workspaceSlots.length === 1 ? "" : "s"}).`, "ok");
}

function downloadDomainPackFile(filename, mime, content) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function deleteOrResetDomainPackFromBuilder() {
  if (!dpSelectedPackId) return;
  const targetId = dpSelectedPackId;
  const wasBuiltIn = isBuiltInDomainPackId(targetId);

  try {
    const res = await fetchDomainPackApi("item", {
      method: "DELETE",
      id: targetId,
    });
    if (res?.ok && Array.isArray(res.data?.packs)) {
      applyDomainPackRegistryResponse(res.data, { persistLocal: true, renderUi: true });
    } else {
      const remaining = domainPacksList.filter(p => (!p.isBuiltIn || p.hasOverride) && p.id !== targetId);
      const nextActive = activeDomainPackId === targetId && !wasBuiltIn ? DEFAULT_DOMAIN_PACK_ID : activeDomainPackId;
      const merged = mergeDomainPacksRegistry(remaining, nextActive);
      domainPacksList = merged.packs;
      activeDomainPackId = merged.activePackId;
      saveLocalDomainPacksRegistry();
      applyActiveDomainPackToUi();
    }
  } catch {
    const remaining = domainPacksList.filter(p => (!p.isBuiltIn || p.hasOverride) && p.id !== targetId);
    const nextActive = activeDomainPackId === targetId && !wasBuiltIn ? DEFAULT_DOMAIN_PACK_ID : activeDomainPackId;
    const merged = mergeDomainPacksRegistry(remaining, nextActive);
    domainPacksList = merged.packs;
    activeDomainPackId = merged.activePackId;
    saveLocalDomainPacksRegistry();
    applyActiveDomainPackToUi();
  }

  const fallback = domainPacksList.find(p => p.id === targetId) || getActiveDomainPack();
  dpSelectedPackId = fallback.id;
  dpDraftPack = JSON.parse(JSON.stringify(fallback));
  showDpBuilderErrors([]);
  renderDomainPackRegistryList();
  renderDomainPackEditor();
  setDpBuilderStatus(wasBuiltIn ? `Restored "${fallback.name}" to built-in defaults.` : "Deleted custom Domain Pack.", "info");
}

function initDomainPackUi() {
  const swBtn = document.getElementById("domainPackSwitcherBtn");
  const swWrap = document.getElementById("domainPackSwitcherWrap");
  const openBtn = document.getElementById("openDomainPackBuilderBtn");
  const closeBtn = document.getElementById("domainPackCloseBtn");
  const backdrop = document.getElementById("domainPackModal");

  if (swBtn) {
    swBtn.onclick = ev => {
      ev.stopPropagation();
      domainPackPopoverOpen = !domainPackPopoverOpen;
      renderDomainPackPopover();
    };
  }
  document.addEventListener("click", ev => {
    if (domainPackPopoverOpen && swWrap && !swWrap.contains(ev.target)) {
      domainPackPopoverOpen = false;
      renderDomainPackPopover();
    }
  });
  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape") {
      if (domainPackPopoverOpen) {
        domainPackPopoverOpen = false;
        renderDomainPackPopover();
      }
      if (domainPackModalOpen) {
        closeDomainPackModal();
      }
    }
  });

  if (openBtn) openBtn.onclick = () => openDomainPackModal(activeDomainPackId);
  if (closeBtn) closeBtn.onclick = () => closeDomainPackModal();
  if (backdrop) {
    backdrop.addEventListener("click", ev => {
      if (ev.target === backdrop) closeDomainPackModal();
    });
  }

  const newPackBtn = document.getElementById("dpNewPackBtn");
  if (newPackBtn) {
    newPackBtn.onclick = () => {
      dpSelectedPackId = "";
      dpDraftPack = createBlankCustomPackDraft();
      showDpBuilderErrors([]);
      setDpBuilderStatus("");
      renderDomainPackRegistryList();
      renderDomainPackEditor();
      document.getElementById("dpFieldName")?.focus();
    };
  }

  const addSlotBtn = document.getElementById("dpAddSlotBtn");
  if (addSlotBtn) {
    addSlotBtn.onclick = () => {
      const draft = collectBuilderFormToDraft();
      if (draft.workspaceSlots.length >= MAX_PACK_SLOTS) return;
      const existingIds = new Set(draft.workspaceSlots.map(s => s.id));
      let n = draft.workspaceSlots.length + 1;
      let nextId = `slot_${n}`;
      while (existingIds.has(nextId)) {
        n += 1;
        nextId = `slot_${n}`;
      }
      draft.workspaceSlots.push(
        normalizePackSlot(
          {
            id: nextId,
            label: `Workspace Slot ${n}`,
            shortLabel: `Slot ${n}`,
            accent: "#2563eb",
            description: "Additional Google Workspace account slot.",
            keywords: [nextId],
          },
          draft.workspaceSlots.length
        )
      );
      dpDraftPack = draft;
      renderDomainPackSlotsEditor();
    };
  }

  const addMsBtn = document.getElementById("dpAddMilestoneBtn");
  if (addMsBtn) {
    addMsBtn.onclick = () => {
      const draft = collectBuilderFormToDraft();
      if (draft.milestones.length >= 3) return;
      const future = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
      draft.milestones.push({ label: `Milestone ${draft.milestones.length + 1}`, targetDateIso: future });
      dpDraftPack = draft;
      renderDomainPackMilestonesEditor();
    };
  }

  const dupBtn = document.getElementById("dpDuplicateBtn");
  if (dupBtn) {
    dupBtn.onclick = async () => {
      const draft = collectBuilderFormToDraft();
      const baseForDup = normalizeDomainPack(draft);
      const clone = duplicateDomainPack(baseForDup, domainPacksList);
      try {
        const res = await fetchDomainPackApi("item", {
          method: "PUT",
          id: clone.id,
          body: clone,
        });
        if (res?.ok && Array.isArray(res.data?.packs)) {
          applyDomainPackRegistryResponse(res.data, { persistLocal: true, renderUi: true });
        } else {
          const nextCustom = domainPacksList.filter(p => !p.isBuiltIn || p.hasOverride).concat(clone);
          const merged = mergeDomainPacksRegistry(nextCustom, activeDomainPackId);
          domainPacksList = merged.packs;
          saveLocalDomainPacksRegistry();
        }
      } catch {
        const nextCustom = domainPacksList.filter(p => !p.isBuiltIn || p.hasOverride).concat(clone);
        const merged = mergeDomainPacksRegistry(nextCustom, activeDomainPackId);
        domainPacksList = merged.packs;
        saveLocalDomainPacksRegistry();
      }
      const savedClone = domainPacksList.find(p => p.id === clone.id) || clone;
      dpSelectedPackId = savedClone.id;
      dpDraftPack = JSON.parse(JSON.stringify(savedClone));
      showDpBuilderErrors([]);
      renderDomainPackRegistryList();
      renderDomainPackEditor();
      setDpBuilderStatus(`Duplicated into "${savedClone.name}".`, "ok");
    };
  }

  const expJsonBtn = document.getElementById("dpExportJsonBtn");
  if (expJsonBtn) {
    expJsonBtn.onclick = () => {
      const norm = normalizeDomainPack(collectBuilderFormToDraft());
      downloadDomainPackFile(
        `${norm.id || "domain-pack"}.domain-pack.json`,
        "application/json;charset=utf-8",
        serializeDomainPackToJson(norm)
      );
      setDpBuilderStatus(`Exported ${norm.id}.domain-pack.json.`, "ok");
    };
  }

  const expMdBtn = document.getElementById("dpExportMdBtn");
  if (expMdBtn) {
    expMdBtn.onclick = () => {
      const norm = normalizeDomainPack(collectBuilderFormToDraft());
      downloadDomainPackFile(
        `${norm.id || "domain-pack"}.domain-pack.md`,
        "text/markdown;charset=utf-8",
        serializeDomainPackToMarkdown(norm)
      );
      setDpBuilderStatus(`Exported ${norm.id}.domain-pack.md.`, "ok");
    };
  }

  const toggleImpBtn = document.getElementById("dpToggleImportBtn");
  const impDrawer = document.getElementById("dpImportDrawer");
  const impCloseBtn = document.getElementById("dpImportCloseBtn");
  const impErr = document.getElementById("dpImportError");
  const impTa = document.getElementById("dpImportTextarea");
  const impFileBtn = document.getElementById("dpImportFileBtn");
  const impFileInput = document.getElementById("dpImportFileInput");
  const impSubmitBtn = document.getElementById("dpImportSubmitBtn");

  const setImportErr = (msg = "") => {
    if (!impErr) return;
    impErr.textContent = msg;
    impErr.classList.toggle("hidden", !msg);
  };

  if (toggleImpBtn && impDrawer) {
    toggleImpBtn.onclick = () => {
      dpImportOpen = !dpImportOpen;
      impDrawer.classList.toggle("hidden", !dpImportOpen);
      toggleImpBtn.setAttribute("aria-expanded", dpImportOpen ? "true" : "false");
      setImportErr("");
      if (dpImportOpen) impTa?.focus();
    };
  }
  if (impCloseBtn && impDrawer) {
    impCloseBtn.onclick = () => {
      dpImportOpen = false;
      impDrawer.classList.add("hidden");
      if (toggleImpBtn) toggleImpBtn.setAttribute("aria-expanded", "false");
      setImportErr("");
    };
  }
  if (impFileBtn && impFileInput) {
    impFileBtn.onclick = () => impFileInput.click();
    impFileInput.onchange = async ev => {
      const f = ev.target?.files?.[0];
      if (!f) return;
      try {
        if (impTa) impTa.value = await f.text();
        setImportErr("");
      } catch {
        setImportErr("Unable to read selected file.");
      } finally {
        ev.target.value = "";
      }
    };
  }
  if (impSubmitBtn) {
    impSubmitBtn.onclick = async () => {
      const rawText = impTa?.value || "";
      const parsed = parseDomainPackImport(rawText);
      if (!parsed.ok) {
        setImportErr((parsed.errors || [parsed.error || "Invalid Domain Pack format."]).join(" "));
        return;
      }
      const imported = normalizeDomainPack(parsed.pack);
      if (isBuiltInDomainPackId(imported.id)) {
        imported.isBuiltIn = true;
        imported.hasOverride = true;
      }
      try {
        const res = await fetchDomainPackApi("import", {
          method: "POST",
          body: { text: rawText, activate: true },
        });
        if (res && !res.ok) {
          setImportErr((res.data?.errors || [res.data?.error || `Import failed (HTTP ${res.status})`]).join(" "));
          return;
        }
        if (res?.ok && Array.isArray(res.data?.packs)) {
          applyDomainPackRegistryResponse(res.data, { persistLocal: true, renderUi: true });
        } else {
          const nextCustom = domainPacksList
            .filter(p => (!p.isBuiltIn || p.hasOverride) && p.id !== imported.id)
            .concat(imported);
          const merged = mergeDomainPacksRegistry(nextCustom, imported.id);
          domainPacksList = merged.packs;
          activeDomainPackId = merged.activePackId;
          saveLocalDomainPacksRegistry();
          applyActiveDomainPackToUi();
        }
      } catch {
        const nextCustom = domainPacksList
          .filter(p => (!p.isBuiltIn || p.hasOverride) && p.id !== imported.id)
          .concat(imported);
        const merged = mergeDomainPacksRegistry(nextCustom, imported.id);
        domainPacksList = merged.packs;
        activeDomainPackId = merged.activePackId;
        saveLocalDomainPacksRegistry();
        applyActiveDomainPackToUi();
      }
      dpSelectedPackId = imported.id;
      const savedPack = domainPacksList.find(p => p.id === imported.id) || imported;
      dpDraftPack = JSON.parse(JSON.stringify(savedPack));
      dpImportOpen = false;
      impDrawer?.classList.add("hidden");
      if (impTa) impTa.value = "";
      setImportErr("");
      showDpBuilderErrors([]);
      renderDomainPackRegistryList();
      renderDomainPackEditor();
      setDpBuilderStatus(`Imported & activated "${savedPack.name}".`, "ok");
    };
  }

  const saveBtn = document.getElementById("dpSavePackBtn");
  if (saveBtn) saveBtn.onclick = () => void saveDomainPackFromBuilder();

  const activateBtn = document.getElementById("dpActivateBtn");
  if (activateBtn) {
    activateBtn.onclick = async () => {
      if (!dpSelectedPackId) {
        showDpBuilderErrors(["Save this custom Domain Pack before setting it active."]);
        return;
      }
      await switchActiveDomainPack(dpSelectedPackId);
      renderDomainPackRegistryList();
      renderDomainPackEditor();
      setDpBuilderStatus(`Activated "${getActiveDomainPack().name}".`, "ok");
    };
  }

  const resetOrDelBtn = document.getElementById("dpResetOrDeleteBtn");
  if (resetOrDelBtn) {
    resetOrDelBtn.onclick = () => void deleteOrResetDomainPackFromBuilder();
  }
}

// =========================================================================
// Sticky Mix Bar & Listeners
// =========================================================================
function getSelectedUrls() {
  const urls = [];
  DATA.packs.forEach(p => {
    if (!selectedPacks.has(p.name)) return;
    if (p.urls.length > MAX_URLS && p.index_urls && p.index_urls.length) urls.push(...p.index_urls);
    else urls.push(...p.urls);
  });
  selectedExtraUrls.forEach(u => urls.push(u));
  return Array.from(new Set(urls));
}

function updateMixBar() {
  const bar = document.getElementById("mixBar");
  const info = document.getElementById("mixInfo");
  const urls = getSelectedUrls();
  if (!selectedPacks.size && !selectedExtraUrls.size) {
    bar.classList.remove("show");
    return;
  }
  bar.classList.add("show");
  info.className = "bar-info" + (urls.length > MAX_URLS ? " over" : "");
  info.textContent = urls.length > MAX_URLS
    ? `${urls.length} URLs (over ${MAX_URLS}-URL limit)`
    : `${urls.length} / ${MAX_URLS} URLs selected`;
}

document.getElementById("clearMixBtn").onclick = () => {
  selectedPacks.clear();
  selectedExtraUrls.clear();
  renderList();
  if (catalogObj) runHybridSearch(false);
  updateMixBar();
};

document.getElementById("copyMixBtn").onclick = () => {
  const urls = getSelectedUrls();
  if (urls.length) copyText(urls.join("\n") + "\n\n" + PROMPT_LINE, document.getElementById("copyMixBtn"));
};

document.getElementById("searchBox").addEventListener("input", e => {
  activeQuery = e.target.value;
  renderList();
});
document.getElementById("semanticSearchBox").addEventListener("input", e => {
  activeSemQuery = e.target.value;
  renderSemantic();
});
document.getElementById("docSearchBox").addEventListener("input", e => {
  activeDocQuery = e.target.value;
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => runHybridSearch(false), 120);
});
document.getElementById("docSearchBox").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (searchDebounce) {
      clearTimeout(searchDebounce);
      searchDebounce = null;
    }
    runHybridSearch(true);
  }
});
document.getElementById("deepSearchBtn").onclick = () => runHybridSearch(true);
document.getElementById("aiStudioRouteBtn").onclick = runAiStudioRouter;
document.getElementById("photoSearchBtn").onclick = () => document.getElementById("photoSearchInput").click();
document.getElementById("photoSearchInput").onchange = async ev => {
  const f = ev.target.files?.[0];
  if (!f) return;
  const photoObj = await resizeImageToBase64(f, 1024);
  runHybridSearch(true, photoObj);
  ev.target.value = "";
};

initDomainPackUi();
renderQuick();
renderExamTabs();
renderTabs();
renderList();
renderSemantic();
applyActiveDomainPackToUi({ skipSwitchChecks: true });
refreshStudioNavBadge();
syncKeysNavBadge();
initAuthWorkspaceModalListeners();
initBrowserTakeoverModalListeners();
initPwaLifecycle();
updateTopbarAuthBadge();
initProactivePolicyBindings();
renderQbatControlsUI();
void hydrateDomainPacksFromServer();

try {
  const urlParams = new URLSearchParams(window.location.search || "");
  const takeoverSession = urlParams.get("takeoverSession");
  const takeoverRunId = urlParams.get("runId") || "";
  const reqMode = urlParams.get("mode");
  if (reqMode && ["tutor", "tasks", "make", "studio", "packs", "search", "semantic", "journey", "audio", "keys"].includes(reqMode)) {
    const reqThread = urlParams.get("thread");
    if (reqThread) {
      const threads = loadProjectThreads();
      if (threads.some(t => t.id === reqThread)) saveProjectThreads(threads, reqThread);
    }
    switchMode(reqMode);
  }
  if (takeoverSession) {
    if (!reqMode) switchMode("tasks");
    void openBrowserTakeoverModal(takeoverSession, takeoverRunId);
  }
} catch {}

void refreshEdgeAuthStatus({ hydrateIfAuthenticated: true });
checkServerProjectHealth().then(() => {
  refreshTutorStatusSummary();
  if (activeMode === "audio") refreshLiveCoachVisibility();
  if (activeMode === "keys") renderKeysTab();
});
