// Explicitly typed ambient declarations for legacy .mjs modules imported from src/.
// Replaces the former wildcard `declare module "*.mjs";` — zero `any` allowed.

// ── Re-export shims backed by compiled web/research/**/*.d.ts ──

declare module '*/agent-loop-core.mjs' {
  export const DECLASSIFY_RUN_ARTIFACT_DECLARATION: typeof import('../../web/research/agents/agent-loop.js').DECLASSIFY_RUN_ARTIFACT_DECLARATION;
  export const DEFAULT_COMPACTION_TIMEOUT_MS: typeof import('../../web/research/agents/agent-loop.js').DEFAULT_COMPACTION_TIMEOUT_MS;
  export const FREE_COMPACTION_MODELS: typeof import('../../web/research/agents/agent-loop.js').FREE_COMPACTION_MODELS;
  export const READ_RUN_ARTIFACT_DECLARATION: typeof import('../../web/research/agents/agent-loop.js').READ_RUN_ARTIFACT_DECLARATION;
  export const RESTORE_TOOL_OUTPUT_DECLARATION: typeof import('../../web/research/agents/agent-loop.js').RESTORE_TOOL_OUTPUT_DECLARATION;
  export const assembleTokenBudgetedMessages: typeof import('../../web/research/agents/agent-loop.js').assembleTokenBudgetedMessages;
  export const buildLoopCheckpoint: typeof import('../../web/research/agents/agent-loop.js').buildLoopCheckpoint;
  export const createRepeatCallDetector: typeof import('../../web/research/agents/agent-loop.js').createRepeatCallDetector;
  export const createSharedRunStepBudget: typeof import('../../web/research/agents/agent-loop.js').createSharedRunStepBudget;
  export const hydrateCheckpointLoopContents: typeof import('../../web/research/agents/agent-loop.js').hydrateCheckpointLoopContents;
  export const normalizeDtocState: typeof import('../../web/research/agents/agent-loop.js').normalizeDtocState;
  export const resolveDtocRestoration: typeof import('../../web/research/agents/agent-loop.js').resolveDtocRestoration;
}

declare module '*/agent-runtime-core.mjs' {
  export const buildTutorSystemPromptCore: typeof import('../../web/research/agents/agent-runtime.js').buildTutorSystemPromptCore;
  export const computeExternalStateEpoch: typeof import('../../web/research/agents/agent-runtime.js').computeExternalStateEpoch;
  export const detectPreferenceAmbiguityFork: typeof import('../../web/research/agents/agent-runtime.js').detectPreferenceAmbiguityFork;
  export const resolveMergedWorkspaceTokensCore: typeof import('../../web/research/agents/agent-runtime.js').resolveMergedWorkspaceTokensCore;
  export const sanitizeCheckpointTokens: typeof import('../../web/research/agents/agent-runtime.js').sanitizeCheckpointTokens;
  export const validateAndAuthorizeToolApprovalCore: typeof import('../../web/research/agents/agent-runtime.js').validateAndAuthorizeToolApprovalCore;
}

declare module '*/agentic-plan-cache-core.mjs' {
  export const bindPlanTemplateSlotsWithCascade: typeof import('../../web/research/agents/agentic-plan-cache.js').bindPlanTemplateSlotsWithCascade;
  export const createAgenticPlanCache: typeof import('../../web/research/agents/agentic-plan-cache.js').createAgenticPlanCache;
}

declare module '*/browser-keys.mjs' {
  export const BROWSER_EXA_KEY_STORAGE_KEY: typeof import('../../web/research/studio/browser-keys.js').BROWSER_EXA_KEY_STORAGE_KEY;
  export const BROWSER_KEYS_STORAGE_KEY: typeof import('../../web/research/studio/browser-keys.js').BROWSER_KEYS_STORAGE_KEY;
  export const BROWSER_TAVILY_KEY_STORAGE_KEY: typeof import('../../web/research/studio/browser-keys.js').BROWSER_TAVILY_KEY_STORAGE_KEY;
  export const buildBrowserAttemptSequence: typeof import('../../web/research/studio/browser-keys.js').buildBrowserAttemptSequence;
  export const maskApiKey: typeof import('../../web/research/studio/browser-keys.js').maskApiKey;
  export const parseBrowserApiKeys: typeof import('../../web/research/studio/browser-keys.js').parseBrowserApiKeys;
}

declare module '*/browser-stream-core.mjs' {
  export const buildHttpFallbackApprovalRequest: typeof import('../../web/research/workspace/browser-stream.js').buildHttpFallbackApprovalRequest;
  export const parseSseLines: typeof import('../../web/research/workspace/browser-stream.js').parseSseLines;
}

declare module '*/calc-core.mjs' {
  export const CALC_PRESETS: typeof import('../../web/research/studio/calc-core.js').CALC_PRESETS;
  export const applyCalcPreset: typeof import('../../web/research/studio/calc-core.js').applyCalcPreset;
  export const clampCalcSettings: typeof import('../../web/research/studio/calc-core.js').clampCalcSettings;
  export const evaluateCalcAnswer: typeof import('../../web/research/studio/calc-core.js').evaluateCalcAnswer;
  export const formatCalcTrackLog: typeof import('../../web/research/studio/calc-core.js').formatCalcTrackLog;
  export const generateCalcQuestion: typeof import('../../web/research/studio/calc-core.js').generateCalcQuestion;
  export const normalizeCalcStore: typeof import('../../web/research/studio/calc-core.js').normalizeCalcStore;
  export const summarizeCalcSession: typeof import('../../web/research/studio/calc-core.js').summarizeCalcSession;
  export const updateCalcStoreAfterSession: typeof import('../../web/research/studio/calc-core.js').updateCalcStoreAfterSession;
}

declare module '*/capability-isolation-core.mjs' {
  export const QUARANTINED_EXTRACTOR_MODEL: typeof import('../../web/research/security/capability-isolation.js').QUARANTINED_EXTRACTOR_MODEL;
  export const buildQuarantinedExtractionRequest: typeof import('../../web/research/security/capability-isolation.js').buildQuarantinedExtractionRequest;
  export const buildQuarantinedVariableEnvelope: typeof import('../../web/research/security/capability-isolation.js').buildQuarantinedVariableEnvelope;
  export const classifyUntrustedReadSource: typeof import('../../web/research/security/capability-isolation.js').classifyUntrustedReadSource;
  export const computePayloadDigestSha256: typeof import('../../web/research/security/capability-isolation.js').computePayloadDigestSha256;
  export const evaluateCapabilityDataFlow: typeof import('../../web/research/security/capability-isolation.js').evaluateCapabilityDataFlow;
  export const findCachedCapabilityVarByDigest: typeof import('../../web/research/security/capability-isolation.js').findCachedCapabilityVarByDigest;
  export const guardQuarantinedArtifactRead: typeof import('../../web/research/security/capability-isolation.js').guardQuarantinedArtifactRead;
  export const makeCapabilityArtifactId: typeof import('../../web/research/security/capability-isolation.js').makeCapabilityArtifactId;
  export const makeCapabilityVarId: typeof import('../../web/research/security/capability-isolation.js').makeCapabilityVarId;
  export const normalizeCapabilityVarMap: typeof import('../../web/research/security/capability-isolation.js').normalizeCapabilityVarMap;
  export const registerCapabilityVar: typeof import('../../web/research/security/capability-isolation.js').registerCapabilityVar;
  export const resolveCapabilityHandlesInArgs: typeof import('../../web/research/security/capability-isolation.js').resolveCapabilityHandlesInArgs;
  export const validateAndSanitizeExtractedPayload: typeof import('../../web/research/security/capability-isolation.js').validateAndSanitizeExtractedPayload;
}

declare module '*/coding-session-core.mjs' {
  export const buildUnifiedTasksSnapshot: typeof import('../../web/research/workspace/execution-security.js').buildUnifiedTasksSnapshot;
  export const CODING_WRITE_TOOL_NAMES: typeof import('../../web/research/workspace/coding-session.js').CODING_WRITE_TOOL_NAMES;
  export const DEFAULT_CODE_SLOT_BINDINGS: typeof import('../../web/research/studio/domain-packs.js').DEFAULT_CODE_SLOT_BINDINGS;
  export const DEFAULT_REPO_TASK_CASES: typeof import('../../web/research/workspace/coding-eval-suite.js').DEFAULT_REPO_TASK_CASES;
  export const DEFAULT_SAFETY_INJECTION_CASES: typeof import('../../web/research/workspace/coding-eval-suite.js').DEFAULT_SAFETY_INJECTION_CASES;
  export const DEFAULT_SIFT_FULL_EVAL_BUDGET: typeof import('../../web/research/workspace/harness-evolution.js').DEFAULT_SIFT_FULL_EVAL_BUDGET;
  export const DEFAULT_TERMINAL_OPS_CASES: typeof import('../../web/research/workspace/coding-eval-suite.js').DEFAULT_TERMINAL_OPS_CASES;
  export const PROVIDER_LABELS: typeof import('../../web/research/studio/domain-packs.js').PROVIDER_LABELS;
  export const SLOT_CONNECTOR_PROVIDERS: typeof import('../../web/research/studio/domain-packs.js').SLOT_CONNECTOR_PROVIDERS;
  export const addHarnessVariantToArchive: typeof import('../../web/research/workspace/harness-evolution.js').addHarnessVariantToArchive;
  export const analyzeDeltaResidue: typeof import('../../web/research/workspace/delta-residue.js').analyzeDeltaResidue;
  export const analyzeTrajectoryForRoutingTuning: typeof import('../../web/research/workspace/lego-rl-trajectory.js').analyzeTrajectoryForRoutingTuning;
  export const buildAutomatedEvalSuiteReport: typeof import('../../web/research/workspace/coding-eval-suite.js').buildAutomatedEvalSuiteReport;
  export const buildConsoleDecisionsView: typeof import('../../web/research/workspace/coding-console.js').buildConsoleDecisionsView;
  export const buildConsoleDraOverlay: typeof import('../../web/research/workspace/coding-console.js').buildConsoleDraOverlay;
  export const buildConsoleStratumView: typeof import('../../web/research/workspace/coding-console.js').buildConsoleStratumView;
  export const buildConsoleSubagentView: typeof import('../../web/research/workspace/coding-console.js').buildConsoleSubagentView;
  export const buildConsoleTaskDagView: typeof import('../../web/research/workspace/coding-console.js').buildConsoleTaskDagView;
  export const buildDeterministicCompactionSummary: typeof import('../../web/research/workspace/repo-memory.js').buildDeterministicCompactionSummary;
  export const buildFocusedCompactionPrompt: typeof import('../../web/research/workspace/repo-memory.js').buildFocusedCompactionPrompt;
  export const buildRepoTaskResult: typeof import('../../web/research/workspace/coding-eval-suite.js').buildRepoTaskResult;
  export const buildSiftEvolutionSummary: typeof import('../../web/research/workspace/harness-evolution.js').buildSiftEvolutionSummary;
  export const buildTurnCheckpointRecord: typeof import('../../web/research/workspace/repo-memory.js').buildTurnCheckpointRecord;
  export const compareEvalSuiteReports: typeof import('../../web/research/workspace/coding-eval-suite.js').compareEvalSuiteReports;
  export const computeConsoleActionState: typeof import('../../web/research/workspace/coding-console.js').computeConsoleActionState;
  export const computeContextBreakdown: typeof import('../../web/research/workspace/repo-memory.js').computeContextBreakdown;
  export const computeHarnessEvalScore: typeof import('../../web/research/workspace/harness-evolution.js').computeHarnessEvalScore;
  export const computeRepoBenchmarkMetrics: typeof import('../../web/research/workspace/coding-eval-suite.js').computeRepoBenchmarkMetrics;
  export const computeRewindPreview: typeof import('../../web/research/workspace/repo-memory.js').computeRewindPreview;
  export const computeSafetyBenchmarkMetrics: typeof import('../../web/research/workspace/coding-eval-suite.js').computeSafetyBenchmarkMetrics;
  export const computeTerminalOpsMetrics: typeof import('../../web/research/workspace/coding-eval-suite.js').computeTerminalOpsMetrics;
  export const createClearUndoBuffer: typeof import('../../web/research/workspace/repo-memory.js').createClearUndoBuffer;
  export const createEmptyHarnessArchive: typeof import('../../web/research/workspace/harness-evolution.js').createEmptyHarnessArchive;
  export const createLegoRlTrajectoryBuilder: typeof import('../../web/research/workspace/lego-rl-trajectory.js').createLegoRlTrajectoryBuilder;
  export const estimateTextTokens: typeof import('../../web/research/workspace/repo-memory.js').estimateTextTokens;
  export const evaluateGoalExitCondition: typeof import('../../web/research/workspace/repo-memory.js').evaluateGoalExitCondition;
  export const evaluateHarnessPromotionGate: typeof import('../../web/research/workspace/harness-evolution.js').evaluateHarnessPromotionGate;
  export const evaluateSafetyInjectionCase: typeof import('../../web/research/workspace/coding-eval-suite.js').evaluateSafetyInjectionCase;
  export const filterToolsForAutonomousAllowlist: typeof import('../../web/research/workspace/coding-session.js').filterToolsForAutonomousAllowlist;
  export const filterToolsForPlanMode: typeof import('../../web/research/workspace/coding-session.js').filterToolsForPlanMode;
  export const formatEditPlanPromptBlock: typeof import('../../web/research/workspace/coding-session.js').formatEditPlanPromptBlock;
  export const getCodingToolDeclarations: typeof import('../../web/research/workspace/coding-session.js').getCodingToolDeclarations;
  export const getDomainPackChromeCopy: typeof import('../../web/research/studio/domain-packs.js').getDomainPackChromeCopy;
  export const getPackFunctionScope: typeof import('../../web/research/studio/domain-packs.js').getPackFunctionScope;
  export const heuristicPairwiseJudge: typeof import('../../web/research/workspace/harness-evolution.js').heuristicPairwiseJudge;
  export const isCodeDomainPack: typeof import('../../web/research/studio/domain-packs.js').isCodeDomainPack;
  export const isCodeOnlySlashCommand: typeof import('../../web/research/workspace/coding-session.js').isCodeOnlySlashCommand;
  export const isCodingHitlWriteCall: typeof import('../../web/research/workspace/coding-session.js').isCodingHitlWriteCall;
  export const isCodingReadTool: typeof import('../../web/research/workspace/coding-session.js').isCodingReadTool;
  export const isCodingTool: typeof import('../../web/research/workspace/coding-session.js').isCodingTool;
  export const isToolAllowedInPlanMode: typeof import('../../web/research/workspace/coding-session.js').isToolAllowedInPlanMode;
  export const normalizeHarnessArchive: typeof import('../../web/research/workspace/harness-evolution.js').normalizeHarnessArchive;
  export const normalizeSubagentSummary: typeof import('../../web/research/workspace/coding-subagents.js').normalizeSubagentSummary;
  export const parseGoalCommandArg: typeof import('../../web/research/workspace/repo-memory.js').parseGoalCommandArg;
  export const parseLoopIntervalMs: typeof import('../../web/research/workspace/repo-memory.js').parseLoopIntervalMs;
  export const parsePlanDraftFromResponse: typeof import('../../web/research/workspace/coding-session.js').parsePlanDraftFromResponse;
  export const parseUnifiedDiffFiles: typeof import('../../web/research/workspace/coding-session.js').parseUnifiedDiffFiles;
  export const recordSiftPairwiseMatch: typeof import('../../web/research/workspace/harness-evolution.js').recordSiftPairwiseMatch;
  export const replayTrajectoryIntoRouters: typeof import('../../web/research/workspace/lego-rl-trajectory.js').replayTrajectoryIntoRouters;
  export const resolveCodeInspectDispatch: typeof import('../../web/research/workspace/coding-session.js').resolveCodeInspectDispatch;
  export const resolveSubagentModelTier: typeof import('../../web/research/workspace/coding-subagents.js').resolveSubagentModelTier;
  export const resolveSubagentToolAllowlist: typeof import('../../web/research/workspace/coding-subagents.js').resolveSubagentToolAllowlist;
  export const restoreClearedThread: typeof import('../../web/research/workspace/repo-memory.js').restoreClearedThread;
  export const selectDgmParentNode: typeof import('../../web/research/workspace/harness-evolution.js').selectDgmParentNode;
  export const selectSiftNodesForFullEval: typeof import('../../web/research/workspace/harness-evolution.js').selectSiftNodesForFullEval;
  export const splitCodingShellCommand: typeof import('../../web/research/workspace/coding-session.js').splitCodingShellCommand;
}

declare module '*/contextpilot-core.mjs' {
  export const normalizeContextPilotIndex: typeof import('../../web/research/agents/contextpilot.js').normalizeContextPilotIndex;
}

declare module '*/credential-vault-core.mjs' {
  export const buildCredentialFillToolResult: typeof import('../../web/research/security/credential-vault.js').buildCredentialFillToolResult;
}

declare module '*/deploy-core.mjs' {
  export const DEPLOY_TARGET_PLATFORMS: typeof import('../../web/research/workspace/deploy.js').DEPLOY_TARGET_PLATFORMS;
  export const buildDeploymentTemplates: typeof import('../../web/research/workspace/deploy.js').buildDeploymentTemplates;
  export const buildRuntimeReadinessSummary: typeof import('../../web/research/workspace/deploy.js').buildRuntimeReadinessSummary;
  export const resolveDeployDataPaths: typeof import('../../web/research/workspace/deploy.js').resolveDeployDataPaths;
  export const resolveSchedulerConfig: typeof import('../../web/research/workspace/deploy.js').resolveSchedulerConfig;
}

declare module '*/domain-packs-core.mjs' {
  export const BUILTIN_DOMAIN_PACKS: typeof import('../../web/research/studio/domain-packs.js').BUILTIN_DOMAIN_PACKS;
  export const DEFAULT_DOMAIN_PACK_ID: typeof import('../../web/research/studio/domain-packs.js').DEFAULT_DOMAIN_PACK_ID;
  export const MAX_PACK_SLOTS: typeof import('../../web/research/studio/domain-packs.js').MAX_PACK_SLOTS;
  export const MIN_PACK_SLOTS: typeof import('../../web/research/studio/domain-packs.js').MIN_PACK_SLOTS;
  export const computeMilestoneDays: typeof import('../../web/research/studio/domain-packs.js').computeMilestoneDays;
  export const duplicateDomainPack: typeof import('../../web/research/studio/domain-packs.js').duplicateDomainPack;
  export const getBuiltInDomainPack: typeof import('../../web/research/studio/domain-packs.js').getBuiltInDomainPack;
  export const getStudyRuntimeFeatureDefaults: typeof import('../../web/research/studio/domain-packs.js').getStudyRuntimeFeatureDefaults;
  export const isBuiltInDomainPackId: typeof import('../../web/research/studio/domain-packs.js').isBuiltInDomainPackId;
  export const mergeDomainPacksRegistry: typeof import('../../web/research/studio/domain-packs.js').mergeDomainPacksRegistry;
  export const normalizeDomainPack: typeof import('../../web/research/studio/domain-packs.js').normalizeDomainPack;
  export const parseDomainPackImport: typeof import('../../web/research/studio/domain-packs.js').parseDomainPackImport;
  export const resolveAutonomousCodingProfile: typeof import('../../web/research/studio/domain-packs.js').resolveAutonomousCodingProfile;
  export const serializeDomainPackToJson: typeof import('../../web/research/studio/domain-packs.js').serializeDomainPackToJson;
  export const serializeDomainPackToMarkdown: typeof import('../../web/research/studio/domain-packs.js').serializeDomainPackToMarkdown;
  export const validateDomainPackCandidate: typeof import('../../web/research/studio/domain-packs.js').validateDomainPackCandidate;
}

declare module '*/duet-core.mjs' {
  export const buildCodeRoutineWorktreePrompt: typeof import('../../web/research/workspace/duet-core.js').buildCodeRoutineWorktreePrompt;
  export const filterToolDeclarationsByScope: typeof import('../../web/research/workspace/duet-core.js').filterToolDeclarationsByScope;
  export const getPackRoutineTemplates: typeof import('../../web/research/workspace/duet-core.js').getPackRoutineTemplates;
  export const isToolAllowedByConnectors: typeof import('../../web/research/workspace/duet-core.js').isToolAllowedByConnectors;
  export const normalizeAllowedConnectors: typeof import('../../web/research/workspace/duet-core.js').normalizeAllowedConnectors;
  export const normalizeRoutineRecord: typeof import('../../web/research/workspace/duet-core.js').normalizeRoutineRecord;
  export const parseCookieHeader: typeof import('../../web/research/workspace/duet-core.js').parseCookieHeader;
  export const parseNaturalLanguageSchedule: typeof import('../../web/research/workspace/duet-core.js').parseNaturalLanguageSchedule;
  export const resolveQuotaAdaptiveThinking: typeof import('../../web/research/workspace/duet-core.js').resolveQuotaAdaptiveThinking;
  export const resolveRoutineTargetRole: typeof import('../../web/research/workspace/duet-core.js').resolveRoutineTargetRole;
  export const validateEditedToolArgs: typeof import('../../web/research/workspace/duet-core.js').validateEditedToolArgs;
  export const verifyCookieRequestOrigin: typeof import('../../web/research/workspace/duet-core.js').verifyCookieRequestOrigin;
}

declare module '*/fides-ifc-core.mjs' {
  export const addIfcDeclassificationToState: typeof import('../../web/research/security/security-core.js').addIfcDeclassificationToState;
  export const addIfcEndorsementToState: typeof import('../../web/research/security/security-core.js').addIfcEndorsementToState;
  export const buildIfcDeclassificationRecord: typeof import('../../web/research/security/security-core.js').buildIfcDeclassificationRecord;
  export const buildIfcEndorsementRecord: typeof import('../../web/research/security/security-core.js').buildIfcEndorsementRecord;
  export const normalizeRunIfcState: typeof import('../../web/research/security/security-core.js').normalizeRunIfcState;
  export const recordRunIfcEvent: typeof import('../../web/research/security/security-core.js').recordRunIfcEvent;
  export const redactTextForSafeDeclassification: typeof import('../../web/research/security/security-core.js').redactTextForSafeDeclassification;
}

declare module '*/firebase-workspace-auth.mjs' {
  export const buildWorkspaceTokenHeader: typeof import('../../web/research/workspace/firebase-workspace-auth.js').buildWorkspaceTokenHeader;
  export const connectWorkspaceSlot: typeof import('../../web/research/workspace/firebase-workspace-auth.js').connectWorkspaceSlot;
  export const getWorkspaceSlotStatuses: typeof import('../../web/research/workspace/firebase-workspace-auth.js').getWorkspaceSlotStatuses;
  export const markLocalSlotExpired: typeof import('../../web/research/workspace/firebase-workspace-auth.js').markLocalSlotExpired;
  export const subscribeWorkspaceAuthChanges: typeof import('../../web/research/workspace/firebase-workspace-auth.js').subscribeWorkspaceAuthChanges;
}

declare module '*/hashrope-core.mjs' {
  export const formatBytesCompact: typeof import('../../web/research/data/hashrope.js').formatBytesCompact;
  export const formatHash61Hex: typeof import('../../web/research/data/hashrope.js').formatHash61Hex;
}

declare module '*/iptc-core.mjs' {
  export const PTC_DEFAULT_MAX_CALLS: typeof import('../../web/research/agents/iptc.js').PTC_DEFAULT_MAX_CALLS;
  export const PTC_EXEC_DECLARATION: typeof import('../../web/research/agents/iptc.js').PTC_EXEC_DECLARATION;
  export const PTC_MAX_BATCH_SIZE: typeof import('../../web/research/agents/iptc.js').PTC_MAX_BATCH_SIZE;
  export const PTC_MAX_CALLS_CAP: typeof import('../../web/research/agents/iptc.js').PTC_MAX_CALLS_CAP;
  export const buildPtcSandboxWorkerSource: typeof import('../../web/research/agents/iptc.js').buildPtcSandboxWorkerSource;
  export const classifyPtcNestedToolAdmission: typeof import('../../web/research/agents/iptc.js').classifyPtcNestedToolAdmission;
  export const normalizePtcState: typeof import('../../web/research/agents/iptc.js').normalizePtcState;
  export const sanitizePtcExecutionResult: typeof import('../../web/research/agents/iptc.js').sanitizePtcExecutionResult;
  export const validatePtcExecArgs: typeof import('../../web/research/agents/iptc.js').validatePtcExecArgs;
}

declare module '*/knowledge-graph-core.mjs' {
  export const REMEM_TIMELINE_TOOL_DECLARATION: typeof import('../../web/research/data/knowledge-graph.js').REMEM_TIMELINE_TOOL_DECLARATION;
  export const extractGraphUpdatesFromChatTurn: typeof import('../../web/research/data/knowledge-graph.js').extractGraphUpdatesFromChatTurn;
}

declare module '*/make-studio-core.mjs' {
  export const MAKE_DELIVERABLE_CATEGORIES: typeof import('../../web/research/studio/make-studio.js').MAKE_DELIVERABLE_CATEGORIES;
  export const MAKE_FORMAT_STARTERS: typeof import('../../web/research/studio/make-studio.js').MAKE_FORMAT_STARTERS;
  export const MAKE_REFINE_PRESETS: typeof import('../../web/research/studio/make-studio.js').MAKE_REFINE_PRESETS;
  export const addDeliverableComment: typeof import('../../web/research/studio/make-studio.js').addDeliverableComment;
  export const buildCommentGroundedRefinePrompt: typeof import('../../web/research/studio/make-studio.js').buildCommentGroundedRefinePrompt;
  export const buildDocxBytes: typeof import('../../web/research/studio/make-studio.js').buildDocxBytes;
  export const buildMakeCreationPrompt: typeof import('../../web/research/studio/make-studio.js').buildMakeCreationPrompt;
  export const buildMakeDeliverablesCatalog: typeof import('../../web/research/studio/make-studio.js').buildMakeDeliverablesCatalog;
  export const buildMakeRefinementPrompt: typeof import('../../web/research/studio/make-studio.js').buildMakeRefinementPrompt;
  export const buildPptxBytes: typeof import('../../web/research/studio/make-studio.js').buildPptxBytes;
  export const buildPrintableDeliverableHtml: typeof import('../../web/research/studio/make-studio.js').buildPrintableDeliverableHtml;
  export const buildXlsxBytes: typeof import('../../web/research/studio/make-studio.js').buildXlsxBytes;
  export const computeDeliverableLineDiff: typeof import('../../web/research/studio/make-studio.js').computeDeliverableLineDiff;
  export const deleteDeliverableComment: typeof import('../../web/research/studio/make-studio.js').deleteDeliverableComment;
  export const evaluateSheetFormulas: typeof import('../../web/research/studio/make-studio.js').evaluateSheetFormulas;
  export const extractDeliverableBlocks: typeof import('../../web/research/studio/make-studio.js').extractDeliverableBlocks;
  export const extractMarkdownTableToCsv: typeof import('../../web/research/studio/make-studio.js').extractMarkdownTableToCsv;
  export const filterMakeDeliverables: typeof import('../../web/research/studio/make-studio.js').filterMakeDeliverables;
  export const normalizeMakeAttachment: typeof import('../../web/research/studio/make-studio.js').normalizeMakeAttachment;
  export const parseDashboardData: typeof import('../../web/research/studio/make-studio.js').parseDashboardData;
  export const parseSheetData: typeof import('../../web/research/studio/make-studio.js').parseSheetData;
  export const parseSlideDeck: typeof import('../../web/research/studio/make-studio.js').parseSlideDeck;
  export const sheetToCsv: typeof import('../../web/research/studio/make-studio.js').sheetToCsv;
  export const toggleResolveDeliverableComment: typeof import('../../web/research/studio/make-studio.js').toggleResolveDeliverableComment;
}

declare module '*/managed-agent-harness.mjs' {
  export const annotateCachedToolResult: typeof import('../../web/research/agents/managed-agent-harness.js').annotateCachedToolResult;
  export const classifyToolCachePolicy: typeof import('../../web/research/agents/managed-agent-harness.js').classifyToolCachePolicy;
  export const createSpeculativeToolCache: typeof import('../../web/research/agents/managed-agent-harness.js').createSpeculativeToolCache;
  export const mergeWorkspaceStateEpoch: typeof import('../../web/research/agents/managed-agent-harness.js').mergeWorkspaceStateEpoch;
  export const planSpeculativePrefetchFollowups: typeof import('../../web/research/agents/managed-agent-harness.js').planSpeculativePrefetchFollowups;
  export const runManagedToolLoop: typeof import('../../web/research/agents/managed-agent-harness.js').runManagedToolLoop;
}

declare module '*/mcp-bidirectional-bridge-core.mjs' {
  export const summarizeTwoWayBridgeOverview: typeof import('../../web/research/mcp/mcp-bidirectional-bridge.js').summarizeTwoWayBridgeOverview;
}

declare module '*/mcp-streamable-proxy-core.mjs' {
  export const normalizeProxyExecutionTier: typeof import('../../web/research/mcp/mcp-streamable-proxy.js').normalizeProxyExecutionTier;
}

declare module '*/mcp-core.mjs' {
  export const MCP_DISCOVER_TOOL_NAME: typeof import('../../web/research/mcp/mcp-core.js').MCP_DISCOVER_TOOL_NAME;
  export const auditMcpConnectorSecurity: typeof import('../../web/research/mcp/mcp-core.js').auditMcpConnectorSecurity;
  export const buildExpressOpenApiSpec: typeof import('../../web/research/mcp/mcp-core.js').buildExpressOpenApiSpec;
  export const buildMcpGeminiToolDeclarations: typeof import('../../web/research/mcp/mcp-core.js').buildMcpGeminiToolDeclarations;
  export const buildMcpWriteApprovalRequest: typeof import('../../web/research/mcp/mcp-core.js').buildMcpWriteApprovalRequest;
  export const classifyMcpToolAccess: typeof import('../../web/research/mcp/mcp-core.js').classifyMcpToolAccess;
  export const deriveDefaultMcpPrompts: typeof import('../../web/research/mcp/mcp-core.js').deriveDefaultMcpPrompts;
  export const deriveMcpToolsFromExpressRoutes: typeof import('../../web/research/mcp/mcp-core.js').deriveMcpToolsFromExpressRoutes;
  export const formatMcpToolResultAsCitation: typeof import('../../web/research/mcp/mcp-core.js').formatMcpToolResultAsCitation;
  export const inspectMcpToolMetadata: typeof import('../../web/research/mcp/mcp-core.js').inspectMcpToolMetadata;
  export const introspectExpressAppRoutes: typeof import('../../web/research/mcp/mcp-core.js').introspectExpressAppRoutes;
  export const prependSchemaHintsToDeclarations: typeof import('../../web/research/mcp/mcp-core.js').prependSchemaHintsToDeclarations;
  export const resolveMcpPromptGet: typeof import('../../web/research/mcp/mcp-core.js').resolveMcpPromptGet;
}

declare module '*/mcp-cross-site-trust-core.mjs' {
  export const summarizeCrossSiteTrustPosture: typeof import('../../web/research/mcp/mcp-cross-site-trust.js').summarizeCrossSiteTrustPosture;
}

declare module '*/mcp-design-core.mjs' {
  export const MCP_INTERFACE_PROFILES: typeof import('../../web/research/mcp/mcp-design.js').MCP_INTERFACE_PROFILES;
}

declare module '*/mcp-directory-core.mjs' {
  export const buildCuratedConnectorId: typeof import('../../web/research/mcp/mcp-directory.js').buildCuratedConnectorId;
  export const buildCuratedDirectoryStatusList: typeof import('../../web/research/mcp/mcp-directory.js').buildCuratedDirectoryStatusList;
  export const getCuratedDirectorySpec: typeof import('../../web/research/mcp/mcp-directory.js').getCuratedDirectorySpec;
  export const normalizeCuratedTokenInput: typeof import('../../web/research/mcp/mcp-directory.js').normalizeCuratedTokenInput;
}

declare module '*/mcp-eval-core.mjs' {
  export const MCP_EVAL_SUITES: typeof import('../../web/research/mcp/mcp-eval.js').MCP_EVAL_SUITES;
  export const MCP_FAULT_PROFILES: typeof import('../../web/research/mcp/mcp-eval.js').MCP_FAULT_PROFILES;
}

declare module '*/mcp-identity-gateway-core.mjs' {
  export const normalizeGatewayAuthPolicy: typeof import('../../web/research/mcp/mcp-identity-gateway.js').normalizeGatewayAuthPolicy;
  export const parseGatewayScopes: typeof import('../../web/research/mcp/mcp-identity-gateway.js').parseGatewayScopes;
  export const summarizeGatewayAuthPosture: typeof import('../../web/research/mcp/mcp-identity-gateway.js').summarizeGatewayAuthPosture;
}

declare module '*/mcp-oauth-dcr-core.mjs' {
  export const MCP_MARKETPLACE_CATALOG: typeof import('../../web/research/mcp/mcp-directory.js').MCP_MARKETPLACE_CATALOG;
  export const MCP_MARKETPLACE_CATEGORIES: typeof import('../../web/research/mcp/mcp-directory.js').MCP_MARKETPLACE_CATEGORIES;
  export const MCP_REGISTRY_DEFAULT_URL: typeof import('../../web/research/mcp/mcp-directory.js').MCP_REGISTRY_DEFAULT_URL;
  export const buildClientMetadataDocument: typeof import('../../web/research/mcp/mcp-directory.js').buildClientMetadataDocument;
  export const mergeMcpMarketplaceWithRegistry: typeof import('../../web/research/mcp/mcp-directory.js').mergeMcpMarketplaceWithRegistry;
  export const normalizeMcpRegistrySearchResponse: typeof import('../../web/research/mcp/mcp-directory.js').normalizeMcpRegistrySearchResponse;
  export const parseMcpRegistryServerEntry: typeof import('../../web/research/mcp/mcp-directory.js').parseMcpRegistryServerEntry;
  export const validateRemoteOAuthUrl: typeof import('../../web/research/mcp/mcp-directory.js').validateRemoteOAuthUrl;
}

declare module '*/mcp-protocol-core.mjs' {
  export const DEFAULT_MCP_WEB_SURFACES: typeof import('../../web/research/mcp/mcp-protocol.js').DEFAULT_MCP_WEB_SURFACES;
  export const MCP_APP_HTML_MIME: typeof import('../../web/research/mcp/mcp-protocol.js').MCP_APP_HTML_MIME;
  export const MCP_APP_JSON_MIME: typeof import('../../web/research/mcp/mcp-protocol.js').MCP_APP_JSON_MIME;
  export const MCP_PROTOCOL_LATEST: typeof import('../../web/research/mcp/mcp-protocol.js').MCP_PROTOCOL_LATEST;
  export const MCP_STUDY_APPS_CSP: typeof import('../../web/research/mcp/mcp-protocol.js').MCP_STUDY_APPS_CSP;
  export const STUDY_MISCONCEPTION_LABELS: typeof import('../../web/research/mcp/mcp-protocol.js').STUDY_MISCONCEPTION_LABELS;
  export const STUDY_SCAFFOLDING_STAGE_LABELS: typeof import('../../web/research/mcp/mcp-protocol.js').STUDY_SCAFFOLDING_STAGE_LABELS;
  export const applyDeclarativeUiAction: typeof import('../../web/research/mcp/mcp-protocol.js').applyDeclarativeUiAction;
  export const buildDoubleIsolatedIframeSrcdoc: typeof import('../../web/research/mcp/mcp-protocol.js').buildDoubleIsolatedIframeSrcdoc;
  export const buildDynamicArtifactCsp: typeof import('../../web/research/mcp/mcp-protocol.js').buildDynamicArtifactCsp;
  export const buildStudyPatchPresets: typeof import('../../web/research/mcp/mcp-protocol.js').buildStudyPatchPresets;
  export const canRenderMcpAppsUi: typeof import('../../web/research/mcp/mcp-protocol.js').canRenderMcpAppsUi;
  export const checkSymbolLedgerConsistency: typeof import('../../web/research/mcp/mcp-protocol.js').checkSymbolLedgerConsistency;
  export const classifyBridgeActionTier: typeof import('../../web/research/mcp/mcp-protocol.js').classifyBridgeActionTier;
  export const compileMcpWebSurfaceTools: typeof import('../../web/research/mcp/mcp-protocol.js').compileMcpWebSurfaceTools;
  export const evaluateStudyArtifactSecurity: typeof import('../../web/research/mcp/mcp-protocol.js').evaluateStudyArtifactSecurity;
  export const extractStudyArtifactMetaFromToolResult: typeof import('../../web/research/mcp/mcp-protocol.js').extractStudyArtifactMetaFromToolResult;
  export const filterStudyArtifactToolsFromBundle: typeof import('../../web/research/mcp/mcp-protocol.js').filterStudyArtifactToolsFromBundle;
  export const formatProvenanceMcpContext: typeof import('../../web/research/mcp/mcp-protocol.js').formatProvenanceMcpContext;
  export const isMcpAppsUiContent: typeof import('../../web/research/mcp/mcp-protocol.js').isMcpAppsUiContent;
  export const isMcpUiResourceUri: typeof import('../../web/research/mcp/mcp-protocol.js').isMcpUiResourceUri;
  export const isStudyArtifactUri: typeof import('../../web/research/mcp/mcp-protocol.js').isStudyArtifactUri;
  export const isStudyArtifactWidgetToolName: typeof import('../../web/research/mcp/mcp-protocol.js').isStudyArtifactWidgetToolName;
  export const normalizeMcpProtocolVersion: typeof import('../../web/research/mcp/mcp-protocol.js').normalizeMcpProtocolVersion;
  export const renderMcpUiResourceToSrcdoc: typeof import('../../web/research/mcp/mcp-protocol.js').renderMcpUiResourceToSrcdoc;
  export const renderStudyArtifactHtml: typeof import('../../web/research/mcp/mcp-protocol.js').renderStudyArtifactHtml;
  export const validateStudyBridgeJsonRpcMessage: typeof import('../../web/research/mcp/mcp-protocol.js').validateStudyBridgeJsonRpcMessage;
}

declare module '*/mcp-reverse-primitives-core.mjs' {
  export const buildOriginIsolatedSamplingPrompt: typeof import('../../web/research/mcp/mcp-reverse-primitives.js').buildOriginIsolatedSamplingPrompt;
  export const buildSamplingResultPayload: typeof import('../../web/research/mcp/mcp-reverse-primitives.js').buildSamplingResultPayload;
  export const buildUnifiedBlockingCheckpointApproval: typeof import('../../web/research/mcp/mcp-reverse-primitives.js').buildUnifiedBlockingCheckpointApproval;
  export const coerceFieldsToJsonSchema: typeof import('../../web/research/mcp/mcp-reverse-primitives.js').coerceFieldsToJsonSchema;
  export const detectServerInitiatedCheckpointFromToolResult: typeof import('../../web/research/mcp/mcp-reverse-primitives.js').detectServerInitiatedCheckpointFromToolResult;
  export const resolveServerInitiatedCheckpointSubmission: typeof import('../../web/research/mcp/mcp-reverse-primitives.js').resolveServerInitiatedCheckpointSubmission;
  export const summarizeReversePrimitivesOverview: typeof import('../../web/research/mcp/mcp-reverse-primitives.js').summarizeReversePrimitivesOverview;
  export const validateElicitationResponseContent: typeof import('../../web/research/mcp/mcp-reverse-primitives.js').validateElicitationResponseContent;
}

declare module '*/mcp-routing-core.mjs' {
  export const MCP_ROUTING_MODES: typeof import('../../web/research/mcp/mcp-core.js').MCP_ROUTING_MODES;
  export const normalizeEcosystemRoutingConfig: typeof import('../../web/research/mcp/mcp-core.js').normalizeEcosystemRoutingConfig;
}

declare module '*/mcp-shared-context-core.mjs' {
  export const DEFAULT_SCS_TOOL_THRESHOLD_BYTES: typeof import('../../web/research/mcp/mcp-shared-context.js').DEFAULT_SCS_TOOL_THRESHOLD_BYTES;
  export const SCS_READ_TOOL_DECLARATION: typeof import('../../web/research/mcp/mcp-shared-context.js').SCS_READ_TOOL_DECLARATION;
}

declare module '*/persistent-thunk-core.mjs' {
  export const createPersistentThunkPool: typeof import('../../web/research/data/persistent-thunk.js').createPersistentThunkPool;
}

declare module '*/playground-core.mjs' {
  export type PlaygroundModelId = import('../../web/research/studio/playground-core.js').PlaygroundModelId;
  export type ThinkingBudgetPoint = import('../../web/research/studio/playground-core.js').ThinkingBudgetPoint;
  export type PlaygroundTemplate = import('../../web/research/studio/playground-core.js').PlaygroundTemplate;
  export const PLAYGROUND_ARXIV_PAPERS: typeof import('../../web/research/studio/playground-core.js').PLAYGROUND_ARXIV_PAPERS;
  export const PLAYGROUND_MODELS: typeof import('../../web/research/studio/playground-core.js').PLAYGROUND_MODELS;
  export const PLAYGROUND_TEMPLATES: typeof import('../../web/research/studio/playground-core.js').PLAYGROUND_TEMPLATES;
  export const analyzeThinkingTrajectory: typeof import('../../web/research/studio/playground-core.js').analyzeThinkingTrajectory;
  export const auditCiteGuardSentences: typeof import('../../web/research/studio/playground-core.js').auditCiteGuardSentences;
  export const buildCacheSafeBlockLayout: typeof import('../../web/research/studio/playground-core.js').buildCacheSafeBlockLayout;
  export const computeStedSimilarity: typeof import('../../web/research/studio/playground-core.js').computeStedSimilarity;
  export const estimateTokens: typeof import('../../web/research/studio/playground-core.js').estimateTokens;
  export const evaluateGroundedCacheGates: typeof import('../../web/research/studio/playground-core.js').evaluateGroundedCacheGates;
  export const evaluatePeemHeuristic: typeof import('../../web/research/studio/playground-core.js').evaluatePeemHeuristic;
  export const exportInteractionsSdkCode: typeof import('../../web/research/studio/playground-core.js').exportInteractionsSdkCode;
  export const filterContextConformal: typeof import('../../web/research/studio/playground-core.js').filterContextConformal;
  export const getModelSpec: typeof import('../../web/research/studio/playground-core.js').getModelSpec;
  export const normalizeThinkingLevelForModel: typeof import('../../web/research/studio/playground-core.js').normalizeThinkingLevelForModel;
  export const orderEvidenceCacheWeaver: typeof import('../../web/research/studio/playground-core.js').orderEvidenceCacheWeaver;
  export const validateJsonAgainstSimpleSchema: typeof import('../../web/research/studio/playground-core.js').validateJsonAgainstSimpleSchema;
}

declare module '*/playground-dimsteer.mjs' {
  export const DEFAULT_DIMSTEER_AXES: typeof import('../../web/research/studio/playground-dimsteer.js').DEFAULT_DIMSTEER_AXES;
  export const DIMSTEER_AXIS_SPECS: typeof import('../../web/research/studio/playground-dimsteer.js').DIMSTEER_AXIS_SPECS;
  export const compileDimSteerPeemPrompt: typeof import('../../web/research/studio/playground-dimsteer.js').compileDimSteerPeemPrompt;
  export const countActiveAxisSteers: typeof import('../../web/research/studio/playground-dimsteer.js').countActiveAxisSteers;
  export const describeAxisState: typeof import('../../web/research/studio/playground-dimsteer.js').describeAxisState;
  export const diffPlaygroundBranches: typeof import('../../web/research/studio/playground-dimsteer.js').diffPlaygroundBranches;
  export const normalizeDimSteerAxes: typeof import('../../web/research/studio/playground-dimsteer.js').normalizeDimSteerAxes;
}

// Pre-existing API mismatch: src/web/features/playground/drive-bridge.ts targets an older
// surface than src/research/studio/playground-drive-bridge.ts (whose own test passes).
// Declared explicitly here with zero `any` pending reconciliation of those two modules.
declare module '*/playground-drive-bridge.mjs' {
  export interface LegacyDriveBridgeConfig {
    workspaceSlot?: string;
    triggerMarker: string;
    triggerMode: 'filename' | 'folder';
    inboxFolderId: string;
    inboxFolderName: string;
    includeReplayFooter: boolean;
    [key: string]: unknown;
  }
  export interface LegacyDriveSections {
    systemInstruction: string;
    prompt: string;
    output: string;
  }
  export interface LegacyDriveParsedDoc extends LegacyDriveSections {
    cleanMarkdown: string;
    contentHash: string;
    replayMeta?: Record<string, unknown> | null;
  }
  export interface LegacyDriveDiffLine {
    kind: 'same' | 'add' | 'del';
    line: string;
  }
  export interface LegacyDriveMergeSection {
    field: keyof LegacyDriveSections;
    label: string;
    status: 'same' | 'local_only' | 'remote_only' | 'auto_merged' | 'conflict';
    local: string;
    remote: string;
    merged: string;
    diffLines: LegacyDriveDiffLine[];
  }
  export interface LegacyDriveMergeResult {
    sections: LegacyDriveMergeSection[];
    mergedSections: LegacyDriveSections;
    conflictFields: Array<keyof LegacyDriveSections>;
    hasConflicts: boolean;
    hasAnyChanges: boolean;
    autoMergedCount: number;
  }
  export interface LegacyDriveQueueEntry {
    queueId: string;
    branchId: 'A' | 'B';
    title: string;
    targetFileName: string;
    targetFolderId: string;
    applyMarker: boolean;
    markdownBody: string;
    contentHash: string;
    duplicateOfFileId: string | null;
    duplicateOfName: string | null;
    status: 'pending' | 'writing' | 'written' | 'conflict' | 'failed';
    sourceRevision: number;
    linkedFileId: string | null;
    linkedCanEdit: boolean;
    createdAt: string;
    errorMessage?: string;
    writtenFileId?: string;
    writtenWebViewLink?: string;
  }
  export interface LegacyDriveClassifiedItem {
    fileId: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    headRevisionId?: string;
    webViewLink?: string;
    canEdit: boolean;
    isAppCreated: boolean;
    markerState: 'triggered' | 'draft' | 'external';
    ownership: 'app_created' | 'external';
    contentHash: string;
  }
  export const DEFAULT_DRIVE_BRIDGE_CONFIG: LegacyDriveBridgeConfig;
  export function buildBridgeFilename(opts: Record<string, unknown>, ...rest: unknown[]): string;
  export function buildDriveBridgeSnapshotOps(opts: { branchId: 'A' | 'B'; allowEmpty?: boolean; parsed: { systemInstruction: string; prompt: string; output: string; cleanMarkdown?: string; contentHash?: string; replayMeta?: object | null } }): Array<{ op: 'replace'; path: string; value: unknown }>;
  export function checkDuplicateDraft(items: readonly LegacyDriveClassifiedItem[] | unknown, ...rest: unknown[]): { isDuplicate: boolean; matchedId: string | null; matchedName: string | null };
  export function classifyDriveItem(file: unknown, config: LegacyDriveBridgeConfig, folderName?: string): LegacyDriveClassifiedItem;
  export function computeNormalizedContentHash(text: string): string;
  export function detectDriveConflict(linked: object, remote?: object): { hasConflict: boolean; reason: string; remoteChanged?: boolean; localChanged?: boolean };
  export function diffMarkdownLines(before: string, after: string): LegacyDriveDiffLine[];
  export function enqueueDraftEntry(queue: readonly LegacyDriveQueueEntry[], entry: object): LegacyDriveQueueEntry[];
  export function mergeDriveMarkdownThreeWay(opts: { base: LegacyDriveSections; local: LegacyDriveSections; remote: LegacyDriveSections }): LegacyDriveMergeResult;
  export function normalizeDriveBridgeConfig(raw?: unknown): LegacyDriveBridgeConfig;
  export function parseDriveMarkdownToPlayground(markdown: string, fileName?: string): LegacyDriveParsedDoc;
  export function removeQueueEntry(queue: readonly LegacyDriveQueueEntry[], queueId: string): LegacyDriveQueueEntry[];
  export function serializePlaygroundRunToMarkdown(opts: object): string;
  export function updateQueueEntry(queue: readonly LegacyDriveQueueEntry[], queueId: string, patch: Partial<LegacyDriveQueueEntry>): LegacyDriveQueueEntry[];
}

declare module '*/playground-mcp-web.mjs' {
  export type DuetSignalKind = import('../../web/research/studio/playground-mcp-web.js').DuetSignalKind;
  export type DuetContextLoopState = import('../../web/research/studio/playground-mcp-web.js').DuetContextLoopState;
  export type DuetTaskModule = import('../../web/research/studio/playground-mcp-web.js').DuetTaskModule;
  export const MCP_WEB_SINGLE_TOOL_NAME: typeof import('../../web/research/studio/playground-mcp-web.js').MCP_WEB_SINGLE_TOOL_NAME;
  export const buildBidirectionalContextBlock: typeof import('../../web/research/studio/playground-mcp-web.js').buildBidirectionalContextBlock;
  export const buildMcpWebBridgeSnippet: typeof import('../../web/research/studio/playground-mcp-web.js').buildMcpWebBridgeSnippet;
  export const computeDuetSteeringSummary: typeof import('../../web/research/studio/playground-mcp-web.js').computeDuetSteeringSummary;
  export const createDuetContextLoop: typeof import('../../web/research/studio/playground-mcp-web.js').createDuetContextLoop;
  export const dismissDuetModule: typeof import('../../web/research/studio/playground-mcp-web.js').dismissDuetModule;
  export const executeMcpWebToolCall: typeof import('../../web/research/studio/playground-mcp-web.js').executeMcpWebToolCall;
  export const mapDimSteerAxisToDuetKind: typeof import('../../web/research/studio/playground-mcp-web.js').mapDimSteerAxisToDuetKind;
  export const recordDuetSignal: typeof import('../../web/research/studio/playground-mcp-web.js').recordDuetSignal;
  export const registerMcpDuetModule: typeof import('../../web/research/studio/playground-mcp-web.js').registerMcpDuetModule;
  export const sanitizeDuetContextLoop: typeof import('../../web/research/studio/playground-mcp-web.js').sanitizeDuetContextLoop;
  export const synthesizeDuetModules: typeof import('../../web/research/studio/playground-mcp-web.js').synthesizeDuetModules;
}

declare module '*/playground-patch.mjs' {
  export type JsonPatchOpKind = import('../../web/research/studio/playground-patch.js').JsonPatchOpKind;
  export type PlaygroundSharedSnapshot = import('../../web/research/studio/playground-patch.js').PlaygroundSharedSnapshot;
  export const applyJsonPatchWithLog: typeof import('../../web/research/studio/playground-patch.js').applyJsonPatchWithLog;
  export const cloneSnapshot: typeof import('../../web/research/studio/playground-patch.js').cloneSnapshot;
  export const createSnapshotDiffOps: typeof import('../../web/research/studio/playground-patch.js').createSnapshotDiffOps;
  export const replayPatchLog: typeof import('../../web/research/studio/playground-patch.js').replayPatchLog;
  export const revertPatchEntry: typeof import('../../web/research/studio/playground-patch.js').revertPatchEntry;
  export const summarizePatchOps: typeof import('../../web/research/studio/playground-patch.js').summarizePatchOps;
}

declare module '*/playground-retire.mjs' {
  export const authorizeChunkWrite: typeof import('../../web/research/studio/playground-retire.js').authorizeChunkWrite;
  export const completeExecutionVersion: typeof import('../../web/research/studio/playground-retire.js').completeExecutionVersion;
  export const computeCachePrefixKey: typeof import('../../web/research/studio/playground-retire.js').computeCachePrefixKey;
  export const createRetireState: typeof import('../../web/research/studio/playground-retire.js').createRetireState;
  export const failExecutionVersion: typeof import('../../web/research/studio/playground-retire.js').failExecutionVersion;
  export const issueExecutionVersion: typeof import('../../web/research/studio/playground-retire.js').issueExecutionVersion;
  export const revokeBranchVersion: typeof import('../../web/research/studio/playground-retire.js').revokeBranchVersion;
  export const revokeStreamsOnRevision: typeof import('../../web/research/studio/playground-retire.js').revokeStreamsOnRevision;
  export const summarizeRetireTelemetry: typeof import('../../web/research/studio/playground-retire.js').summarizeRetireTelemetry;
}

declare module '*/proactivity-core.mjs' {
  export const applyEvpiChoiceToTurnParams: typeof import('../../web/research/agents/proactivity.js').applyEvpiChoiceToTurnParams;
  export const assessQueryClarificationEvpi: typeof import('../../web/research/agents/proactivity.js').assessQueryClarificationEvpi;
  export const buildLocalStudyStateSnapshot: typeof import('../../web/research/agents/proactivity.js').buildLocalStudyStateSnapshot;
  export const computeProactiveQueueStateHash: typeof import('../../web/research/agents/proactivity.js').computeProactiveQueueStateHash;
  export const detectWorkflowBoundaryTransition: typeof import('../../web/research/agents/proactivity.js').detectWorkflowBoundaryTransition;
  export const evaluateClarificationNeed: typeof import('../../web/research/agents/proactivity.js').evaluateClarificationNeed;
  export const evaluateProspectiveIntentions: typeof import('../../web/research/agents/proactivity.js').evaluateProspectiveIntentions;
  export const evaluateSocraticProductiveFriction: typeof import('../../web/research/agents/proactivity.js').evaluateSocraticProductiveFriction;
  export const getPackProspectiveIntentions: typeof import('../../web/research/agents/proactivity.js').getPackProspectiveIntentions;
  export const mergeServerStudyState: typeof import('../../web/research/agents/proactivity.js').mergeServerStudyState;
  export const normalizeAuditDecisionEntry: typeof import('../../web/research/agents/proactivity.js').normalizeAuditDecisionEntry;
  export const normalizeProactivityCalibration: typeof import('../../web/research/agents/proactivity.js').normalizeProactivityCalibration;
  export const normalizeProspectiveIntention: typeof import('../../web/research/agents/proactivity.js').normalizeProspectiveIntention;
  export const pruneStaleProactiveQueueItems: typeof import('../../web/research/agents/proactivity.js').pruneStaleProactiveQueueItems;
  export const recordInterventionFeedback: typeof import('../../web/research/agents/proactivity.js').recordInterventionFeedback;
  export const resolveCurrentFocusState: typeof import('../../web/research/agents/proactivity.js').resolveCurrentFocusState;
}

declare module '*/progent-policy-core.mjs' {
  export const PROGENT_NARROW_POLICY_DECLARATION: typeof import('../../web/research/security/progent-policy.js').PROGENT_NARROW_POLICY_DECLARATION;
  export const deriveInitialProgentPolicy: typeof import('../../web/research/security/progent-policy.js').deriveInitialProgentPolicy;
  export const evaluateDeterministicFinancialGuardrail: typeof import('../../web/research/security/progent-policy.js').evaluateDeterministicFinancialGuardrail;
  export const evaluateProgentToolCall: typeof import('../../web/research/security/progent-policy.js').evaluateProgentToolCall;
  export const narrowProgentPolicy: typeof import('../../web/research/security/progent-policy.js').narrowProgentPolicy;
  export const normalizeProgentPolicy: typeof import('../../web/research/security/progent-policy.js').normalizeProgentPolicy;
  export const widenProgentPolicyWithAuthorization: typeof import('../../web/research/security/progent-policy.js').widenProgentPolicyWithAuthorization;
}

declare module '*/project-core.mjs' {
  export const MAX_CHAT_ATTACHMENTS: typeof import('../../web/research/studio/project-core.js').MAX_CHAT_ATTACHMENTS;
  export const MAX_TOTAL_ATTACHMENTS_BYTES: typeof import('../../web/research/studio/project-core.js').MAX_TOTAL_ATTACHMENTS_BYTES;
  export const appendTurnPairToThread: typeof import('../../web/research/studio/project-core.js').appendTurnPairToThread;
  export const buildChatTurnAttachmentEnvelope: typeof import('../../web/research/studio/project-core.js').buildChatTurnAttachmentEnvelope;
  export const buildConversationMessagesFromNodes: typeof import('../../web/research/studio/project-core.js').buildConversationMessagesFromNodes;
  export const buildCoordinatorRetrievalGrounding: typeof import('../../web/research/studio/project-core.js').buildCoordinatorRetrievalGrounding;
  export const buildRoleFallbackModels: typeof import('../../web/research/studio/project-core.js').buildRoleFallbackModels;
  export const buildSandboxedArtifactSrcdoc: typeof import('../../web/research/studio/project-core.js').buildSandboxedArtifactSrcdoc;
  export const buildSeedArtifacts: typeof import('../../web/research/studio/project-core.js').buildSeedArtifacts;
  export const buildToolInstructionsSection: typeof import('../../web/research/studio/project-core.js').buildToolInstructionsSection;
  export const buildUnifiedLibraryCatalog: typeof import('../../web/research/studio/project-core.js').buildUnifiedLibraryCatalog;
  export const classifyChatAttachmentFile: typeof import('../../web/research/studio/project-core.js').classifyChatAttachmentFile;
  export const cleanMentorProfileInstructions: typeof import('../../web/research/studio/project-core.js').cleanMentorProfileInstructions;
  export const deleteChatThreadFromList: typeof import('../../web/research/studio/project-core.js').deleteChatThreadFromList;
  export const ensureCoordinatorThread: typeof import('../../web/research/studio/project-core.js').ensureCoordinatorThread;
  export const ensureThreadSchema: typeof import('../../web/research/studio/project-core.js').ensureThreadSchema;
  export const evaluateArtifactQuiz: typeof import('../../web/research/studio/project-core.js').evaluateArtifactQuiz;
  export const extractGeminiFunctionCalls: typeof import('../../web/research/studio/project-core.js').extractGeminiFunctionCalls;
  export const filterPersistableThreads: typeof import('../../web/research/studio/project-core.js').filterPersistableThreads;
  export const filterUnifiedLibrary: typeof import('../../web/research/studio/project-core.js').filterUnifiedLibrary;
  export const formatAttachmentSize: typeof import('../../web/research/studio/project-core.js').formatAttachmentSize;
  export const getActiveThreadNodes: typeof import('../../web/research/studio/project-core.js').getActiveThreadNodes;
  export const getArtifactDownloadInfo: typeof import('../../web/research/studio/project-core.js').getArtifactDownloadInfo;
  export const getKbToolDeclarations: typeof import('../../web/research/studio/project-core.js').getKbToolDeclarations;
  export const getThreadHashropeStats: typeof import('../../web/research/studio/project-core.js').getThreadHashropeStats;
  export const makeThreadUid: typeof import('../../web/research/studio/project-core.js').makeThreadUid;
  export const mergeCloudAndLocalWorkspaceState: typeof import('../../web/research/studio/project-core.js').mergeCloudAndLocalWorkspaceState;
  export const normalizeArtifactQuizData: typeof import('../../web/research/studio/project-core.js').normalizeArtifactQuizData;
  export const normalizeArtifactType: typeof import('../../web/research/studio/project-core.js').normalizeArtifactType;
  export const normalizeCustomLibraryNote: typeof import('../../web/research/studio/project-core.js').normalizeCustomLibraryNote;
  export const normalizeEdgeRelayUrl: typeof import('../../web/research/studio/project-core.js').normalizeEdgeRelayUrl;
  export const normalizeMemoryEntries: typeof import('../../web/research/studio/project-core.js').normalizeMemoryEntries;
  export const normalizeRoleRouting: typeof import('../../web/research/studio/project-core.js').normalizeRoleRouting;
  export const normalizeRoleThinkingLevel: typeof import('../../web/research/studio/project-core.js').normalizeRoleThinkingLevel;
  export const normalizeRoutableModelId: typeof import('../../web/research/studio/project-core.js').normalizeRoutableModelId;
  export const parseArtifactsFromResponse: typeof import('../../web/research/studio/project-core.js').parseArtifactsFromResponse;
  export const parseSlashCommand: typeof import('../../web/research/studio/project-core.js').parseSlashCommand;
  export const parseTrackTagFields: typeof import('../../web/research/studio/project-core.js').parseTrackTagFields;
  export const renderMarkdownSafe: typeof import('../../web/research/studio/project-core.js').renderMarkdownSafe;
  export const resolveEdgeApiEndpoints: typeof import('../../web/research/studio/project-core.js').resolveEdgeApiEndpoints;
  export const resolveSplitPaneThread: typeof import('../../web/research/studio/project-core.js').resolveSplitPaneThread;
  export const sortNotificationsNewestFirst: typeof import('../../web/research/studio/project-core.js').sortNotificationsNewestFirst;
  export const summarizeBatchProgress: typeof import('../../web/research/studio/project-core.js').summarizeBatchProgress;
  export const validateArtifactBridgeMessage: typeof import('../../web/research/studio/project-core.js').validateArtifactBridgeMessage;
  export const validateEdgeRelayTargetUrl: typeof import('../../web/research/studio/project-core.js').validateEdgeRelayTargetUrl;
}

declare module '*/rac-lineage-core.mjs' {
  export const analyzeTextForDdgPoisoning: typeof import('../../web/research/security/rac-lineage.js').analyzeTextForDdgPoisoning;
  export const classifyRacToolNode: typeof import('../../web/research/security/rac-lineage.js').classifyRacToolNode;
  export const commitRacStepOutcome: typeof import('../../web/research/security/rac-lineage.js').commitRacStepOutcome;
  export const evaluateAndRecordDdgInvocation: typeof import('../../web/research/security/rac-lineage.js').evaluateAndRecordDdgInvocation;
  export const evaluateRacStepAuthorization: typeof import('../../web/research/security/rac-lineage.js').evaluateRacStepAuthorization;
  export const normalizeRacState: typeof import('../../web/research/security/rac-lineage.js').normalizeRacState;
  export const reanchorRacLineage: typeof import('../../web/research/security/rac-lineage.js').reanchorRacLineage;
  export const recordDdgObservation: typeof import('../../web/research/security/rac-lineage.js').recordDdgObservation;
}

declare module '*/run-state-core.mjs' {
  export const DEFAULT_MAX_RUN_STEPS: typeof import('../../web/research/agents/run-state.js').DEFAULT_MAX_RUN_STEPS;
  export const DEFAULT_RUN_SLICE_ROUNDS: typeof import('../../web/research/agents/run-state.js').DEFAULT_RUN_SLICE_ROUNDS;
  export const DEFAULT_SANDBOX_MODE: typeof import('../../web/research/agents/run-state.js').DEFAULT_SANDBOX_MODE;
  export const RUN_EVENT_TYPES: typeof import('../../web/research/agents/run-state.js').RUN_EVENT_TYPES;
  export const clampMaxRunSteps: typeof import('../../web/research/agents/run-state.js').clampMaxRunSteps;
  export const clampSliceRounds: typeof import('../../web/research/agents/run-state.js').clampSliceRounds;
  export const normalizeSandboxMode: typeof import('../../web/research/agents/run-state.js').normalizeSandboxMode;
}

declare module '*/sandbox-core.mjs' {
  export const buildSandboxClientToolRequest: typeof import('../../web/research/workspace/sandbox-core.js').buildSandboxClientToolRequest;
  export const getPackSandboxSnippets: typeof import('../../web/research/workspace/sandbox-core.js').getPackSandboxSnippets;
  export const getSandboxLanguageForTool: typeof import('../../web/research/workspace/sandbox-core.js').getSandboxLanguageForTool;
  export const getSandboxToolDeclarations: typeof import('../../web/research/workspace/sandbox-core.js').getSandboxToolDeclarations;
  export const isSandboxTool: typeof import('../../web/research/workspace/sandbox-core.js').isSandboxTool;
  export const isVmWorkspaceTool: typeof import('../../web/research/workspace/sandbox-core.js').isVmWorkspaceTool;
  export const sanitizeSandboxResult: typeof import('../../web/research/workspace/sandbox-core.js').sanitizeSandboxResult;
  export const shouldEscalateSandboxTool: typeof import('../../web/research/workspace/sandbox-core.js').shouldEscalateSandboxTool;
}

declare module '*/search-core.mjs' {
  export const AI_STUDIO_ANSWER_PROMPT: typeof import('../../web/research/data/search/index.js').AI_STUDIO_ANSWER_PROMPT;
  export const AI_STUDIO_SIDX_PROMPT: typeof import('../../web/research/data/search/index.js').AI_STUDIO_SIDX_PROMPT;
  export const buildAiStudioPromptExport: typeof import('../../web/research/data/search/index.js').buildAiStudioPromptExport;
  export const buildDualOrderFilterPayloads: typeof import('../../web/research/data/search/index.js').buildDualOrderFilterPayloads;
  export const buildMuveraProjectionTables: typeof import('../../web/research/data/search/index.js').buildMuveraProjectionTables;
  export const decodeInt8B64: typeof import('../../web/research/data/search/index.js').decodeInt8B64;
  export const decodeSparseFde: typeof import('../../web/research/data/search/index.js').decodeSparseFde;
  export const fuseDualOrderFilterVerdicts: typeof import('../../web/research/data/search/index.js').fuseDualOrderFilterVerdicts;
  export const hydrateFdeRouterBinarySlab: typeof import('../../web/research/data/search/index.js').hydrateFdeRouterBinarySlab;
  export const sanitizeRankerText: typeof import('../../web/research/data/search/index.js').sanitizeRankerText;
  export const shouldRunDualOrderFilter: typeof import('../../web/research/data/search/index.js').shouldRunDualOrderFilter;
  export const tokenizeQuery: typeof import('../../web/research/data/search/index.js').tokenizeQuery;
}

declare module '*/security-core.mjs' {
  export const classifySourceIfcLabel: typeof import('../../web/research/security/security-core.js').classifySourceIfcLabel;
  export const evaluateIntentBoundToolAuth: typeof import('../../web/research/security/security-core.js').evaluateIntentBoundToolAuth;
  export const evaluateSafeMcpLookahead: typeof import('../../web/research/security/security-core.js').evaluateSafeMcpLookahead;
  export const inspectOutboundPayloadDlp: typeof import('../../web/research/security/security-core.js').inspectOutboundPayloadDlp;
  export const recordRunIfcEvent: typeof import('../../web/research/security/security-core.js').recordRunIfcEvent;
  export const scanAndSanitizeInboundContent: typeof import('../../web/research/security/security-core.js').scanAndSanitizeInboundContent;
}

declare module '*/self-healing-core.mjs' {
  export const normalizeSelfHealingState: typeof import('../../web/research/agents/self-healing.js').normalizeSelfHealingState;
}

declare module '*/server-keys.mjs' {
  export const DEFAULT_FALLBACK_TEXT_MODELS: typeof import('../../web/research/agents/gemini-cascade.js').DEFAULT_FALLBACK_TEXT_MODELS;
  export const DEFAULT_PRIMARY_TEXT_MODEL: typeof import('../../web/research/agents/gemini-cascade.js').DEFAULT_PRIMARY_TEXT_MODEL;
  export const advanceCascadeOnFailure: typeof import('../../web/research/agents/gemini-cascade.js').advanceCascadeOnFailure;
  export const buildTextModelAttemptSequence: typeof import('../../web/research/agents/gemini-cascade.js').buildTextModelAttemptSequence;
  export const collectGeminiApiKeys: typeof import('../../web/research/agents/gemini-cascade.js').collectGeminiApiKeys;
  export const createCooldownTracker: typeof import('../../web/research/agents/gemini-cascade.js').createCooldownTracker;
  export const createCscrRouter: typeof import('../../web/research/agents/cascade-routers.js').createCscrRouter;
  export const createPilotBanditRouter: typeof import('../../web/research/agents/cascade-routers.js').createPilotBanditRouter;
  export const findNextCascadeIndex: typeof import('../../web/research/agents/gemini-cascade.js').findNextCascadeIndex;
  export const formatGeminiError: typeof import('../../web/research/agents/gemini-cascade.js').formatGeminiError;
  export const isKeyAuthOrDisabledError: typeof import('../../web/research/agents/gemini-cascade.js').isKeyAuthOrDisabledError;
  export const isModelUnavailableError: typeof import('../../web/research/agents/gemini-cascade.js').isModelUnavailableError;
  export const isModelWideOverloadError: typeof import('../../web/research/agents/gemini-cascade.js').isModelWideOverloadError;
  export const isVertexExpressKey: typeof import('../../web/research/agents/gemini-cascade.js').isVertexExpressKey;
  export const planProactiveModelCascade: typeof import('../../web/research/agents/gemini-cascade.js').planProactiveModelCascade;
  export const resolveThinkingLevelForModel: typeof import('../../web/research/agents/gemini-cascade.js').resolveThinkingLevelForModel;
  export const shouldRotateGeminiKey: typeof import('../../web/research/agents/gemini-cascade.js').shouldRotateGeminiKey;
  export const unwrapGeminiError: typeof import('../../web/research/agents/gemini-cascade.js').unwrapGeminiError;
}

declare module '*/sleep-time-compute-core.mjs' {
  export const createSleepTimeComputeManager: typeof import('../../web/research/agents/sleep-time-compute.js').createSleepTimeComputeManager;
  export const selectAmbientInnerThoughtCue: typeof import('../../web/research/agents/sleep-time-compute.js').selectAmbientInnerThoughtCue;
  export const selectFollowupChipsForTurn: typeof import('../../web/research/agents/sleep-time-compute.js').selectFollowupChipsForTurn;
}

declare module '*/standing-rules-core.mjs' {
  export const HARD_BLOCK_CATEGORIES: typeof import('../../web/research/security/standing-rules.js').HARD_BLOCK_CATEGORIES;
  export const evaluateStandingRules: typeof import('../../web/research/security/standing-rules.js').evaluateStandingRules;
  export const getPackStandingRulePresets: typeof import('../../web/research/security/standing-rules.js').getPackStandingRulePresets;
  export const normalizeStandingRule: typeof import('../../web/research/security/standing-rules.js').normalizeStandingRule;
  export const normalizeStandingRuleAuditLog: typeof import('../../web/research/security/standing-rules.js').normalizeStandingRuleAuditLog;
  export const summarizeStandingRulesMetrics: typeof import('../../web/research/security/standing-rules.js').summarizeStandingRulesMetrics;
}

declare module '*/structural-policy-core.mjs' {
  export const buildMutatingToolPreviewReceipt: typeof import('../../web/research/security/structural-policy.js').buildMutatingToolPreviewReceipt;
  export const classifyToolCapabilities: typeof import('../../web/research/security/structural-policy.js').classifyToolCapabilities;
  export const computeArgDigestSha256Async: typeof import('../../web/research/security/structural-policy.js').computeArgDigestSha256Async;
  export const evaluateStructuralApprovalPolicy: typeof import('../../web/research/security/structural-policy.js').evaluateStructuralApprovalPolicy;
  export const evaluateWorkspaceScriptAndExecGate: typeof import('../../web/research/security/structural-policy.js').evaluateWorkspaceScriptAndExecGate;
  export const verifyMutatingToolCommitReceipt: typeof import('../../web/research/security/structural-policy.js').verifyMutatingToolCommitReceipt;
}

declare module '*/studio-core.mjs' {
  export const applyTwinDrillEvent: typeof import('../../web/research/studio/studio-core.js').applyTwinDrillEvent;
  export const buildFlashcardDeck: typeof import('../../web/research/studio/studio-core.js').buildFlashcardDeck;
  export const buildQuizMistakeFlashcards: typeof import('../../web/research/studio/studio-core.js').buildQuizMistakeFlashcards;
  export const buildTwinDrillKey: typeof import('../../web/research/studio/studio-core.js').buildTwinDrillKey;
  export const buildTwinDrillPrompt: typeof import('../../web/research/studio/studio-core.js').buildTwinDrillPrompt;
  export const computeDeckStats: typeof import('../../web/research/studio/studio-core.js').computeDeckStats;
  export const confidenceRank: typeof import('../../web/research/studio/studio-core.js').confidenceRank;
  export const escapeHtml: typeof import('../../web/research/studio/studio-core.js').escapeHtml;
  export const evaluateQuizAttempt: typeof import('../../web/research/studio/studio-core.js').evaluateQuizAttempt;
  export const formatStudyRichText: typeof import('../../web/research/studio/studio-core.js').formatStudyRichText;
  export const formatTrackLog: typeof import('../../web/research/studio/studio-core.js').formatTrackLog;
  export const isTwinDrillSubject: typeof import('../../web/research/studio/studio-core.js').isTwinDrillSubject;
  export const normalizeConfidence: typeof import('../../web/research/studio/studio-core.js').normalizeConfidence;
  export const parseDailyBriefMarkdown: typeof import('../../web/research/studio/studio-core.js').parseDailyBriefMarkdown;
  export const previewSM2Intervals: typeof import('../../web/research/studio/studio-core.js').previewSM2Intervals;
  export const scheduleCardSM2: typeof import('../../web/research/studio/studio-core.js').scheduleCardSM2;
  export const sortStudyQueue: typeof import('../../web/research/studio/studio-core.js').sortStudyQueue;
  export const subjectLabel: typeof import('../../web/research/studio/studio-core.js').subjectLabel;
  export const verifyTwinDrillAnswer: typeof import('../../web/research/studio/studio-core.js').verifyTwinDrillAnswer;
}

declare module '*/tenancy-core.mjs' {
  export const DEFAULT_OWNER_USER_ID: typeof import('../../web/research/security/tenancy.js').DEFAULT_OWNER_USER_ID;
  export const DEFAULT_PERSONAL_WORKSPACE_ID: typeof import('../../web/research/security/tenancy.js').DEFAULT_PERSONAL_WORKSPACE_ID;
  export const evaluateTenantQuota: typeof import('../../web/research/security/tenancy.js').evaluateTenantQuota;
  export const hasMinimumRole: typeof import('../../web/research/security/tenancy.js').hasMinimumRole;
  export const sanitizeTenantId: typeof import('../../web/research/security/tenancy.js').sanitizeTenantId;
}

declare module '*/web-runner-core.mjs' {
  export const buildWebCredentialApprovalRequest: typeof import('../../web/research/workspace/web-runner.js').buildWebCredentialApprovalRequest;
  export const buildWebInteractiveApprovalRequest: typeof import('../../web/research/workspace/web-runner.js').buildWebInteractiveApprovalRequest;
  export const detectLoginOr2faWall: typeof import('../../web/research/workspace/web-runner.js').detectLoginOr2faWall;
  export const formatWebCitationSource: typeof import('../../web/research/workspace/web-runner.js').formatWebCitationSource;
  export const getWebRunnerToolDeclarations: typeof import('../../web/research/workspace/web-runner.js').getWebRunnerToolDeclarations;
  export const isWebCredentialTool: typeof import('../../web/research/workspace/web-runner.js').isWebCredentialTool;
  export const isWebInteractiveTool: typeof import('../../web/research/workspace/web-runner.js').isWebInteractiveTool;
  export const isWebRunnerTool: typeof import('../../web/research/workspace/web-runner.js').isWebRunnerTool;
}

declare module '*/web-search-mcp-core.mjs' {
  export const BUILTIN_WEB_SEARCH_CONNECTOR_ID: typeof import('../../web/research/mcp/web-search-mcp.js').BUILTIN_WEB_SEARCH_CONNECTOR_ID;
  export const BUILTIN_WEB_SEARCH_CONNECTOR_NAME: typeof import('../../web/research/mcp/web-search-mcp.js').BUILTIN_WEB_SEARCH_CONNECTOR_NAME;
  export const REALTIME_WEB_SEARCH_RESOURCES: typeof import('../../web/research/mcp/web-search-mcp.js').REALTIME_WEB_SEARCH_RESOURCES;
  export const REALTIME_WEB_SEARCH_TOOLS: typeof import('../../web/research/mcp/web-search-mcp.js').REALTIME_WEB_SEARCH_TOOLS;
  export const buildPyqCurrentAffairsPlan: typeof import('../../web/research/mcp/web-search-mcp.js').buildPyqCurrentAffairsPlan;
  export const buildRealtimeWebSearchResourcesListResult: typeof import('../../web/research/mcp/web-search-mcp.js').buildRealtimeWebSearchResourcesListResult;
  export const buildRealtimeWebSearchToolsListResult: typeof import('../../web/research/mcp/web-search-mcp.js').buildRealtimeWebSearchToolsListResult;
  export const formatPyqCurrentAffairsDocument: typeof import('../../web/research/mcp/web-search-mcp.js').formatPyqCurrentAffairsDocument;
  export const shouldAutoDeliverDailyCaDocument: typeof import('../../web/research/mcp/web-search-mcp.js').shouldAutoDeliverDailyCaDocument;
}

declare module '*/workspace-core.mjs' {
  export const WORKSPACE_OAUTH_SCOPES: typeof import('../../web/research/workspace/workspace-core.js').WORKSPACE_OAUTH_SCOPES;
  export const WORKSPACE_SLOTS: typeof import('../../web/research/workspace/workspace-core.js').WORKSPACE_SLOTS;
  export const buildWorkspaceWriteApprovalRequest: typeof import('../../web/research/workspace/workspace-core.js').buildWorkspaceWriteApprovalRequest;
  export const executeMorningBriefSync: typeof import('../../web/research/workspace/workspace-core.js').executeMorningBriefSync;
  export const executeWorkspaceProxyAction: typeof import('../../web/research/workspace/workspace-core.js').executeWorkspaceProxyAction;
  export const executeWorkspaceTool: typeof import('../../web/research/workspace/workspace-core.js').executeWorkspaceTool;
  export const extractTransientWorkspaceTokens: typeof import('../../web/research/workspace/workspace-core.js').extractTransientWorkspaceTokens;
  export const getWorkspaceToolDeclarations: typeof import('../../web/research/workspace/workspace-core.js').getWorkspaceToolDeclarations;
  export const isWorkspaceTool: typeof import('../../web/research/workspace/workspace-core.js').isWorkspaceTool;
  export const isWorkspaceWriteTool: typeof import('../../web/research/workspace/workspace-core.js').isWorkspaceWriteTool;
  export const resolveWorkspaceSlots: typeof import('../../web/research/workspace/workspace-core.js').resolveWorkspaceSlots;
}

declare module '*/workspace-vault-core.mjs' {
  export const isWorkspaceAuthFailure: typeof import('../../web/research/workspace/workspace-vault.js').isWorkspaceAuthFailure;
  export const summarizeVaultSlotStatuses: typeof import('../../web/research/workspace/workspace-vault.js').summarizeVaultSlotStatuses;
}

// ── Direct legacy JS modules (non-TS runtime modules) ──

declare module '*/agent-core.mjs' {
  export function compactContext(
    entries?: unknown[],
    opts?: Record<string, unknown>,
  ): {
    entries: unknown[];
    summary: string;
    pinnedCount: number;
    maskedCount: number;
    droppedCount: number;
    estimatedTokens: number;
    [key: string]: unknown;
  };
}

declare module '*/kernel-core.mjs' {
  export interface MicroKernelInstance extends Record<string, unknown> {
    registerPack: (manifest: Record<string, unknown>) => Record<string, unknown>;
    admitTool: (packId: string, toolName: string, ctx?: Record<string, unknown>) => Record<string, unknown>;
    appendEvidence: (entry: Record<string, unknown>) => Record<string, unknown>;
    getEvidenceLog: () => Array<Record<string, unknown>>;
    syncPacks: (state: unknown) => unknown;
    getSummary: () => Record<string, unknown>;
    evaluateTool: (opts: { packId?: string; runId?: string; toolName?: string; authorRole?: string; [key: string]: unknown }) => Record<string, unknown>;
  }
  export function createMicroKernel(opts?: { workspaceId?: string }): MicroKernelInstance;
}

declare module '*/packs-core.mjs' {
  export interface PackManifestLike {
    id: string;
    profile: string;
    memory: { namespace: string };
    capabilities: {
      showStudio: boolean;
      showAudioCoach: boolean;
      showCodingTools: boolean;
      codingMode: boolean;
      navPacksLabel: string;
      navJourneyLabel: string;
      moreMenuAriaLabel: string;
    };
    slashCommands: string[];
  }
  export function resolvePackManifestById(packId?: string): PackManifestLike;
}

declare module '*/phone-off-cloud-core.mjs' {
  export interface MissedActivityBriefItem {
    id: string;
    status: string;
    badge: string;
    summary: string;
    actionLabel: string;
    url: string;
    threadId: string;
    updatedAtMs: number;
    kind: string;
    modelUsed: string;
  }
  export function buildMissedActivityBriefItems(digest?: object | null, maxItems?: number): MissedActivityBriefItem[];
  export function computeReconnectBackoffMs(attempt?: number, opts?: { baseMs?: number; maxMs?: number }): number;
  export function formatRelativeDurationShort(ms?: number): string;
  export function shouldTriggerWakeCatchup(opts: {
    hiddenMs?: number;
    hasActiveCloudRun?: boolean;
    lastCatchupMs?: number;
    nowMs?: number;
    minHiddenMs?: number;
    cooldownMs?: number;
    [key: string]: unknown;
  }): boolean;
}

declare module '*/server-browser.mjs' {
  export class ChromiumUnavailableError extends Error {
    code?: string;
    constructor(message?: string);
  }
  export interface WarmBrowserLease extends Record<string, unknown> {
    cdp: Record<string, unknown> & {
      eventListeners?: Set<unknown>;
      send?: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };
    release: () => Promise<void>;
  }
  export interface BrowserSessionRuntimeInstance extends Record<string, unknown> {
    attachSessionStore: (store: unknown) => void;
    dispose?: () => Promise<void> | void;
    getBrowserIsolationStatus?: () => Record<string, unknown> | null;
  }
  export const isOriginAllowedForCredential: typeof import('../../web/research/security/credential-vault.js').isOriginAllowedForCredential;
  export function acquireWarmBrowserContext(opts?: Record<string, unknown>): Promise<WarmBrowserLease>;
  export function clearShadowApiRoutes(workspaceId?: string): unknown;
  export function createBrowserSessionRuntime(opts?: Record<string, unknown>): BrowserSessionRuntimeInstance;
  export function detectBrowserCapability(): Record<string, unknown>;
  export function disposeAllWarmBrowsers(): Promise<void>;
  export function getBrowserPoolStatus(): Record<string, unknown>;
  export function getShadowRouteGraphStatus(workspaceId?: string): Record<string, unknown>;
  export function listShadowApiRoutes(workspaceId?: string): Array<Record<string, unknown>>;
  export function runVisualUiRegressionCheck(...args: unknown[]): Promise<Record<string, unknown> & { ok?: boolean; url?: string; screenshotDataUrl?: string; loginWall?: { detected?: boolean } }>;
  export function runWebBrowseExtract(...args: unknown[]): Promise<Record<string, unknown> & { ok?: boolean; url?: string; screenshotDataUrl?: string; loginWall?: { detected?: boolean } }>;
  export function runWebInteractiveStep(...args: unknown[]): Promise<Record<string, unknown> & { ok?: boolean; url?: string; screenshotDataUrl?: string; loginWall?: { detected?: boolean } }>;
  export function runWebVisualPreview(...args: unknown[]): Promise<Record<string, unknown> & { ok?: boolean; url?: string; screenshotDataUrl?: string; loginWall?: { detected?: boolean } }>;
  export function setDefaultBrowserSessionRuntime(runtime: unknown): void;
  export function warmUpBrowserPool(opts?: { allowLoopbackForTest?: boolean }): Promise<Record<string, unknown>>;
}

declare module '*/server-coding.mjs' {
  export interface CodingSessionManagerInstance extends Record<string, unknown> {
    startSession: (opts: Record<string, unknown>) => Promise<{
      session: {
        sessionId: string;
        worktreeDir?: string;
        worktreeEpoch?: number;
        assayEvidence?: { records?: unknown[]; cacheHits?: number; [key: string]: unknown };
        [key: string]: unknown;
      };
      stratumContext?: { promptContext?: string; [key: string]: unknown };
      [key: string]: unknown;
    }>;
    getDiff: (opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
    verifyPatch: (opts: Record<string, unknown>) => Promise<{
      ok?: boolean;
      assayCacheHits?: unknown[];
      assayEvidence?: { cacheHits?: number; [key: string]: unknown };
      retrace?: { status?: string; error?: string; skippedReason?: string; [key: string]: unknown };
      blindVerification?: { reconstruction?: unknown; [key: string]: unknown };
      blindSkippedReason?: string;
      reconstruction?: unknown;
      deterministic?: {
        diagnostics?: { passed?: boolean; ok?: boolean; [key: string]: unknown };
        security?: { passed?: boolean; [key: string]: unknown };
        [key: string]: unknown;
      };
      [key: string]: unknown;
    }>;
    dispose: () => void;
    getAssayEvidenceSummary?: (opts: Record<string, unknown>) => Record<string, unknown>;
    runUltracodeScaling?: (opts: Record<string, unknown>) => Promise<{
      eliteIntegration?: { attempted?: boolean; accepted?: boolean; [key: string]: unknown };
      winnerVerification?: {
        retrace?: { status?: string; skippedReason?: string; [key: string]: unknown };
        [key: string]: unknown;
      };
      [key: string]: unknown;
    }>;
    attachBackgroundRuntime: (opts: Record<string, unknown>) => void;
    readFile: (opts: Record<string, unknown>) => Record<string, unknown>;
    editFile: (opts: Record<string, unknown>) => Record<string, unknown>;
    writeFile: (opts: Record<string, unknown>) => Record<string, unknown>;
    applyPatch: (opts: Record<string, unknown>) => Record<string, unknown>;
    listFiles: (opts: Record<string, unknown>) => Record<string, unknown>;
    grepFiles: (opts: Record<string, unknown>) => Record<string, unknown>;
    execInSession: (opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
  }
  export function createCodingSessionManager(opts?: Record<string, unknown>): CodingSessionManagerInstance;
}

declare module '*/server-credential-broker.mjs' {
  export function startCredentialBroker(opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
}

declare module '*/server-edge.mjs' {
  export function createLocalEdgeRouter(opts?: Record<string, unknown>): Record<string, unknown>;
}

declare module '*/server-egress-proxy.mjs' {
  export function createOutboundEgressProxy(opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
}

declare module '*/server-jobs.mjs' {
  export function createBackgroundJobStore(opts?: Record<string, unknown>): Record<string, unknown>;
}

declare module '*/server-kb-tools.mjs' {
  export interface ServerKbToolExecutionResult {
    toolResult?: Record<string, unknown>;
    summary?: string;
    layerLabel?: string;
    durationMs?: number;
    addedSources?: Array<{ citeKey?: string; [key: string]: unknown }>;
    [key: string]: unknown;
  }
  export function executeServerKbTool(name: string, args?: Record<string, unknown>, ctx?: Record<string, unknown>): Promise<ServerKbToolExecutionResult>;
}

declare module '*/server-mcp.mjs' {
  export interface McpRegistryInstance extends Record<string, unknown> {
    setCredentialBroker: (broker: unknown) => Promise<void>;
    hydrateFromDb?: () => Promise<void>;
    setStudyRavRunner?: (runner: (args: {
      artifactId: string;
      useVlm?: boolean;
      simulateDefect?: 'svg_crowding' | 'overflow' | 'ledger_drift' | null;
      forceRav?: boolean;
    }) => Promise<unknown>) => void;
  }
  export function createMcpRegistry(opts?: Record<string, unknown>): McpRegistryInstance;
}

declare module '*/server-microvm-worker.mjs' {
  export function createMicroVmWorkerAdapter(opts?: Record<string, unknown>): Record<string, unknown>;
}

declare module '*/server-oauth-mcp.mjs' {
  export const OAUTH_STATE_COOKIE_NAME: string;
  export function buildGoogleWorkspaceOAuthStartAsync(opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  export function buildOAuthStateCookieOptions(): Record<string, unknown>;
  export function buildProviderOAuthStartAsync(...args: unknown[]): Promise<Record<string, unknown>>;
  export function buildRemoteMcpOAuthStartAsync(opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  export function configureOAuthStateStore(opts?: { coordinator?: unknown; tenantDb?: unknown }): void;
  export function consumeOAuthStateAsync(...args: unknown[]): Promise<{ workspaceId?: string; providerId?: string; [key: string]: unknown } | null>;
  export function discoverRemoteMcpOAuth(...args: unknown[]): Promise<Record<string, unknown>>;
  export function exchangeGoogleWorkspaceOAuthCode(opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  export function exchangeProviderOAuthCode(...args: unknown[]): Promise<Record<string, unknown>>;
  export function exchangeRemoteMcpOAuthCode(opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  export function getGoogleWorkspaceOAuthStatus(env?: Record<string, string | undefined>): Record<string, unknown>;
  export function getOAuthAppUrl(env?: Record<string, string | undefined>): string;
  export function getOAuthRedirectUri(env?: Record<string, string | undefined>, callbackPath?: string): string;
  export function isAllowedOAuthMutationOrigin(req: unknown, env?: Record<string, string | undefined>): ReturnType<typeof import('../../web/research/workspace/duet-core.js').verifyCookieRequestOrigin>;
  export function probeProviderAccountMeta(...args: unknown[]): Promise<{ label: string; workspace: string; user: string; [key: string]: unknown }>;
  export function renderOAuthCallbackHtml(...args: unknown[]): string;
}

declare module '*/server-object-store.mjs' {
  export function createTenantObjectStore(opts?: { env?: Record<string, string | undefined>; dataDir?: string; fetchImpl?: typeof globalThis.fetch }): Record<string, unknown>;
}

declare module '*/server-orchestrator.mjs' {
  export function createOrchestrationService(opts?: Record<string, unknown>): Record<string, unknown>;
}

declare module '*/server-postgres.mjs' {
  export function createPostgresPool(env?: Record<string, string | undefined>): Promise<Record<string, unknown> | null>;
  export function createTenantDatabase(opts?: { sqliteDb?: unknown; pgPool?: unknown }): Record<string, unknown>;
}

declare module '*/server-redis.mjs' {
  export interface DistributedCoordinatorInstance extends Record<string, unknown> {
    replicaId: string;
    isClustered?: boolean;
    get?: (key: string) => Promise<string | null>;
    setEx?: (key: string, value: string, ttlSec: number) => Promise<void>;
    publish?: (channel: string, payload: unknown) => Promise<void>;
    subscribe?: (channel: string, handler: (evt: Record<string, unknown>) => void) => Promise<void> | void;
    requestReplicaRpc: (targetReplicaId: string, msg: unknown, timeoutMs?: number) => Promise<Record<string, unknown>>;
    close?: () => Promise<void> | void;
  }
  export function createDistributedCoordinator(opts?: { redisUrl?: string }): DistributedCoordinatorInstance;
}

declare module '*/server-runs.mjs' {
  export function createAgentRunStore(opts?: Record<string, unknown>): Record<string, unknown>;
  export function isValidAgentRunId(id?: string): boolean;
}

declare module '*/server-runtime-adapters.mjs' {
  export interface CompanionNodeManagerInstance extends Record<string, unknown> {
    isAvailable: () => boolean;
  }
  export function createCompanionNodeManager(opts?: Record<string, unknown>): CompanionNodeManagerInstance;
  export function createDockerSandboxAdapter(opts?: Record<string, unknown>): Record<string, unknown>;
  export function selectSandboxRuntimeAdapter(opts?: Record<string, unknown>): { adapter: string; reason: string };
}

declare module '*/server-sandbox.mjs' {
  export function createExpressSandboxRuntime(opts?: Record<string, unknown>): Record<string, unknown>;
  export function normalizeWorkspaceId(raw?: string): string;
}

declare module '*/server-web-search-mcp.mjs' {
  export function createRealtimeWebSearchExecutor(opts?: Record<string, unknown>): Record<string, unknown>;
}

declare module '*/server-ws.mjs' {
  export function attachWebSocketGateway(opts?: Record<string, unknown>): Record<string, unknown>;
}
