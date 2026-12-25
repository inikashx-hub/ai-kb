import {
  createStudyUiBridgeHost,
  type StudyBridgeEventRecord,
} from "../mcp-study-bridge.js";
import { type McpSubTab } from "../mcp-helpers.js";

export interface WorkbenchLedgerEntry {
  id?: string;
  symbol?: string;
  meaning?: string;
  colorToken?: string;
  colorHex?: string;
  units?: string;
  role?: string;
}

export interface WorkbenchPedagogyPlan {
  plannedBeforeRender?: boolean;
  ledgerVersion?: number;
  notationRule?: string;
}

export interface WorkbenchScaffoldingState {
  attemptCount?: number;
  hintTier?: number;
  stage?: string;
  misconceptionTag?: string;
  misconceptionLabel?: string;
  activePrompt?: string;
  answerWithheld?: boolean;
}

export interface WorkbenchRavChecklistItem {
  id?: string;
  label?: string;
  passed?: boolean;
  score?: number;
  details?: string;
}

export interface WorkbenchRavRevision {
  attempt?: number;
  patchId?: string;
  rationale?: string;
  targetDefects?: string[];
  repairedLedgerCount?: number;
  ts?: string;
}

export interface WorkbenchRavCapture {
  stage?: string;
  label?: string;
  activeView?: string;
  summaryText?: string;
  stateChanged?: boolean;
  screenshotDataUrl?: string;
  domDiagnostics?: {
    overflowPx?: number;
    overlappingPairs?: unknown[];
    clippedElements?: unknown[];
    consoleErrors?: unknown[];
  };
}

export interface WorkbenchRavSummary {
  verified?: boolean;
  passed?: boolean;
  runner?: string;
  vlmUsed?: boolean;
  revisionCount?: number;
  maxRevisions?: number;
  overallScore?: number;
  domSummary?: {
    maxOverflowPx?: number;
    overlapCount?: number;
    clippedCount?: number;
    consoleErrorCount?: number;
    interactiveStagesChanged?: number;
  };
  checklist?: WorkbenchRavChecklistItem[];
  revisions?: WorkbenchRavRevision[];
  verifiedAt?: string;
}

export interface WorkbenchRavReport extends WorkbenchRavSummary {
  artifactId?: string;
  resourceUri?: string;
  specVersion?: number;
  vlmSummary?: string;
  durationMs?: number;
  captures?: WorkbenchRavCapture[];
}


export interface WorkbenchMemorySummary {
  totalEvents?: number;
  correctEvents?: number;
  wrongEvents?: number;
  monitoredConcepts?: number;
  confusablePairsCount?: number;
  highInterferenceCount?: number;
  dueNowCount?: number;
  avgRetentionPct?: number;
}
export interface WorkbenchConfusionPair {
  pairKey?: string;
  conceptAId?: string;
  conceptALabel?: string;
  conceptBId?: string;
  conceptBLabel?: string;
  semanticSimilarity?: number;
  coMistakeCount?: number;
  coMistakeRate?: number;
  interferenceScore?: number;
  recommendedAction?: string;
  contrastUri?: string;
}
export interface WorkbenchJitCallout {
  id?: string;
  headline?: string;
  socraticPrompt?: string;
  severity?: string;
  source?: string;
}
export interface WorkbenchMemoryEventItem {
  conceptId?: string;
  conceptLabel?: string;
  correct?: boolean;
  hintTier?: number;
  responseTimeMs?: number;
  confusedWith?: string;
  misconceptionTag?: string;
  ts?: string;
}
export interface WorkbenchMemorySnapshot {
  summary?: WorkbenchMemorySummary;
  confusionPairs?: WorkbenchConfusionPair[];
  jitCallouts?: WorkbenchJitCallout[];
  recentEvents?: WorkbenchMemoryEventItem[];
  contrastArtifacts?: Array<{ id?: string; uri?: string; title?: string }>;
}

export interface WorkbenchSecurityReport {
  ok?: boolean;
  blocked?: boolean;
  score?: number;
  riskLevel?: string;
  isolationMode?: string;
  blockingCount?: number;
  warningCount?: number;
  inspectedToolsCount?: number;
  sanitizedFieldsCount?: number;
  csp?: {
    metaCsp?: string;
    httpHeaderCsp?: string;
    connectSrc?: string;
    scriptSrc?: string;
    externalScriptsBlocked?: boolean;
    networkExfiltrationBlocked?: boolean;
  };
  findings?: WorkbenchSecurityFinding[];
  allowedMethods?: string[];
  confirmRequiredEvents?: string[];
}
export interface WorkbenchSecurityFinding {
  id?: string;
  severity?: string;
  category?: string;
  source?: string;
  target?: string;
  blocking?: boolean;
  message?: string;
  snippet?: string;
}
export interface PendingConfirmUiItem {
  req: {
    id: string;
    method: string;
    eventType: string;
    actionTier: "read_only" | "state_mutating" | "external";
    resourceUri: string;
    reason: string;
    payload: Record<string, unknown>;
  };
  resolve: (approved: boolean) => void;
}

export const SCOPED_SUB_TABS = new Set<McpSubTab>(["security", "pool", "benchmarks", "design"]);

export const twoWayOneTimeSecrets = new Map<string, string>();
export const twoWayElicitDrafts = new Map<string, { values: Record<string, any>; fieldErrors: Record<string, string> }>();
export const reverseSseFrames: any[] = [];
export const studyBridgeHost = createStudyUiBridgeHost();

export const wb = {
  playgroundArgsDirty: false,
  playgroundSelectedKey: "",
  playgroundLoading: false,
  resourceLoading: false,
  webSearchLoading: false,
  guardLoading: false,
  lineageLoading: false,
  evalRunning: false,
  gatewayFormConnectorId: "",
  gatewayFormDirty: false,
  gatewayPolicyStatusMsg: "",
  gatewaySaving: false,
  gatewaySimLoading: false,
  twoWaySaving: false,
  twoWayActionLoading: false,
  twoWayFormStatusMsg: "",
  twoWaySelectedSiteId: "",
  reverseSubSaving: false,
  reverseSampleRunning: false,
  reverseSubStatusMsg: "",
  reverseSampleStatusMsg: "",
  reverseSampleOutput: (null) as any,
  reverseSseController: (null) as AbortController | null,
  scaleSyncRunning: false,
  scaleSyncStatusMsg: "",
  crossSiteMstiLoading: false,
  crossSiteSimLoading: false,
  autoMcpLoading: false,
  autoMcpStatusMsg: "",
  mcpAppsLoading: false,
  mcpAppsStatusMsg: "",
  mcpStudyCreating: false,
  mcpStudyPatching: false,
  mcpStudyPatchStatusMsg: "",
  mcpStudyPedagogyLoading: false,
  mcpStudyPedagogyStatusMsg: "",
  mcpStudyRavLoading: false,
  mcpStudyRavStatusMsg: "",
  mcpStudyRavShowCaptures: false,
  mcpStudyRavReport: (null) as WorkbenchRavReport | null,
  mcpStudyMemoryLoading: false,
  mcpStudyMemoryStatusMsg: "",
  mcpStudyMemorySnapshot: (null) as WorkbenchMemorySnapshot | null,
  triggerStudyContrastHandler: null as ((conceptAId?: string, conceptBId?: string) => Promise<void>) | null,
  mcpStudySecurityLoading: false,
  mcpStudySecurityStatusMsg: "",
  mcpStudySecurityReport: (null) as WorkbenchSecurityReport | null,
  mcpStudyRequireConfirm: true,
  mcpStudyBlockedCallsCount: 0,
  mcpStudyPendingConfirm: (null) as PendingConfirmUiItem | null,
  mcpStudyShowSpec: false,
  mcpStudyBridgeEvents: ([]) as StudyBridgeEventRecord[],
  mcpStudyActiveProvenance: (null) as Record<string, unknown> | null,
  mcpStudyActiveMcpContext: (null) as Record<string, unknown> | null,
  mcpScsStatusMsg: "",
  onReloadConnectorsGlobal: undefined as (() => Promise<void>) | undefined,
  refreshPoolAndTasks: (async () => {}) as () => Promise<void>,
  inspectSharedContextEntry: (async (_id: string) => {}) as (entryId: string) => Promise<void>,
  renderPlaygroundPane: (() => {}) as () => void,
  refreshMcpWorkbenchForTab: (async (_tab?: string) => {}) as (tab?: string) => Promise<void>,
};
