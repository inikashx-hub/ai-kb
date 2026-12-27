import { createCodingExecOps } from './lib/coding-exec-ops.mjs';
import { createCodingBgTaskQueries } from './lib/coding-bg-task-queries.mjs';
import { createCodingHistoryCheckpointsManager } from './lib/coding-history-checkpoints.mjs';
import { createCodingShipAndReviewManager } from './lib/coding-ship-review.mjs';
/**
 * server-coding.mjs
 *
 * Isolated Coding Session Manager (Git Worktrees + Sandbox Scratch Workspaces,
 * Worktree File Read/Write/Edit/Patch/Glob/Grep Tools, FeAVL Revision History & Rollback,
 * TypeScript/Syntax Diagnostics, GitHub PR Creation, and Live WebSocket Event Streaming).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createFeavlDocHistoryStore } from './web/lib/feavl-core.mjs';
import {
  applyHunksToText,
  buildInlineReviewComment,
  buildShipChecklistSummary,
  buildTurnCheckpointRecord,
  appendProvenanceEdge,
  canClaimTeamTask,
  compileRepoPolicies,
  computeRenamePreviewSummary,
  createTeamMessageRecord,
  createTeamPermissionRequest,
  createTeamTaskRecord,
  diagnoseSkillsHealth,
  evaluateExpectedWorktreeEpoch,
  evaluateHookRunOutcome,
  evaluatePluginBundle,
  evaluateRepoPolicies,
  formatLspSymbolKind,
  getHooksForEvent,
  getLspServerForPath,
  isRepoRuleFilename,
  layerRepoRuleFiles,
  lineColFromOffset,
  matchCodingGlob,
  normalizeEditPlan,
  normalizeHookEventName,
  normalizeProvenanceIds,
  offsetFromLineCol,
  parseCodexOrUnifiedPatch,
  parseHooksConfigJson,
  parseLspConfigJson,
  parsePluginManifestJson,
  parseSkillMarkdown,
  quarantineProvenanceSubgraph,
  runBuiltinPreToolHook,
  runStaticSecurityAudit,
  splitCodingShellCommand,
  summarizeTeamState,
  DEFAULT_EGRESS_NETWORK_POLICY,
  SANDBOX_DENIED_CREDENTIAL_SUBPATHS,
  buildAllowlistedEgressEnv,
  buildIdeIntegrationConfig,
  buildSandboxedSpawnSpec,
  buildTeleportSessionBundle,
  detectHardBlockedCommand,
  evaluateExecutionPermission,
  normalizePermissionPolicy,
  normalizePortableSurface,
  redactBrokeredSecretsFromOutput,
  sanitizeSandboxEnv,
  validateTeleportSessionBundle,
  CODE_PACK_SLOT_IDS,
  buildCodePackBriefSummary,
  serializePublicConnectorBinding,
  validateRepoConnectorInput,
  appendStratumL2LedgerEntry,
  buildShipStratumPayload,
  computeGitCoChangeEdges,
  createEmptyStratumStore,
  evaluateStratumL1ProvenanceGate,
  markStaleL1Notes,
  normalizeStratumStore,
  recordStratumL1Hits,
  reverifyStaleStratumL1Notes,
  selectRelevantStratumContext,
  summarizeSymbolGraphForStratum,
  upsertStratumL1Note,
  appendSubtaskEpisode,
  buildMemCoderL1NoteCandidates,
  createSubtaskEpisode,
  distillCommitEntriesToMemory,
  parseGitCommitLogForDistillation,
  applyAcePlaybookDeltas,
  createEmptyAcePlaybook,
  normalizeAcePlaybook,
  selectRelevantPlaybookBullets,
  createEmptyAssayLedger,
  evaluateAssayEvidenceDecay,
  formatAssayEvidencePromptBlock,
  getAssayVerificationStatus,
  normalizeAssayLedger,
  recordAssayEvidence,
  checkSymbolSignatureCompatibility,
  computeTaskBoardReadiness,
  createLeaseRecord,
  detectTaskBoardDagCycle,
  evaluateWriteLeaseConflict,
  parseSubagentFrontmatter,
  pruneExpiredLeases,
  resolveSubagentToolAllowlist,
  DEFAULT_DELTABOX_MAX_CHECKPOINTS,
  buildDeltaBoxTimelineSummary,
  createDeltaBoxCheckpointRecord,
  isValidDeltaBoxTreeOid,
  pruneDeltaBoxStack,
  selectBacktrackTarget,
  shouldDedupDeltaBoxCheckpoint,
  HOOK_BLOCKING_EXIT_CODE,
  HOOK_EVENT_DESCRIPTIONS,
  isAutoFormatOrLintHook,
  isBlockingHookExitCode,
  summarizeBlockingHookFeedback,
  analyzeDeltaResidue,
  LEGO_RL_SCHEMA_VERSION,
  createLegoRlTrajectoryBuilder,
  serializeLegoRlTrajectoryJsonl,
  parseGitPluginSpec,
  parseServerSkillCommand,
  resolveServerSkillMatch,
} from './web/lib/coding-session-core.mjs';
import { createCodingTelemetryAndAssayStore } from './lib/coding-telemetry-assay.mjs';
import { createCodingHooksAndPluginsManager } from './lib/coding-hooks-plugins.mjs';
import { createCodingLspManager } from './lib/coding-lsp-intel.mjs';
import { createCodingLocalizationManager } from './lib/coding-localization.mjs';
import { createCodingVerifyManager } from './lib/coding-verify.mjs';
import { createCodingUltracodeManager } from './lib/coding-ultracode.mjs';
import { createCodingTeamBoardManager } from './lib/coding-team-board.mjs';
import { createCodingTeleportAndConnectorsManager } from './lib/coding-teleport-connectors.mjs';
import { createCodingStratumMemoryManager } from './lib/coding-stratum-memory.mjs';
import {
  ALLOWED_CODING_COMMANDS,
  DEFAULT_LIST_FILES_MAX_RESULTS,
  DEFAULT_LIST_FILES_WALK_CAP,
  DEFAULT_MAX_PATCH_BYTES,
  DEFAULT_MAX_WRITE_BYTES,
  DEFAULT_NON_GIT_COPY_MAX_FILES,
  MAX_LIST_FILES_RESULTS,
  createCodingSandboxPolicyManager,
  resolveSandboxDockerImage,
  truncatePatchWithNotice,
} from './lib/coding-sandbox-policy.mjs';
import { normalizeWorkspaceId } from './server-sandbox.mjs';
import { buildCodeGraph } from './code/repo-graph.mjs';
import {
  applyExactEdit,
  applySymbolEdit,
  computeLineDiff,
  decideVisualScreenshotEscalation,
  evaluateMinimalEditGuardrail,
  evaluatePreviewProbeBoundary,
  extractDeterministicDomProbeFromHtml,
  parseSymbolHeader,
  runStaticDiagnostics,
  validateLocalDevServerUrl,
} from './code/workspace-core.mjs';
import {
  compactContext,
  prepareAgentContext,
  runWithAdmissionGate,
} from './code/agent-core.mjs';

const VALID_SESSION_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const SHELL_BINARY_RE = /^(?:sh|bash|zsh)$/;
const COMPOUND_SHELL_SYNTAX_RE = /(?:[|&;<>`$()]|\|\||&&|\n)/;

import {
  TEXT_SNAPSHOT_EXTS,
  SKIP_DIRS,
  sanitizeRelPath,
  resolveInsideDir,
  runGitSync,
  isReadOnlyExecCommand,
  captureWorktreeSnapshot,
  listSnapshotChangedPaths,
  restoreWorktreeSnapshot,
  hydrateSnapshotFromTreeOid,
  checkChangedFilesDiagnosticsDelta,
  discoverRepoRulesFromDir,
  walkTrackableFiles,
  formatLineNumbered,
  parseGitStatusMap,
  parseNumstatDiff,
  parseGithubSlug,
  resolveTscBinary,
  parseTscOutputLines,
} from './lib/coding-worktree-helpers.mjs';

export {
  isReadOnlyExecCommand,
  captureWorktreeSnapshot,
  listSnapshotChangedPaths,
  restoreWorktreeSnapshot,
  hydrateSnapshotFromTreeOid,
  discoverRepoRulesFromDir,
};


export function createCodingSessionManager({
  sandboxRuntime = null,
  defaultBaseDir = '',
  dataDir = path.join(process.cwd(), '.data'),
  microVmWorker = null,
  egressProxy = null,
  credentialBroker = null,
  ensureCredentialBroker = null,
  jobStore = null,
  getJobStore = null,
  onBroadcast = null,
  onTaskComplete = null,
  maxBgTasksPerWorkspace = 8,
  ablation = null,
} = {}) {
  const ablationConfig = {
    stratum: ablation?.stratum !== false,
    assay: ablation?.assay !== false,
    dra: ablation?.dra !== false,
    retrace: ablation?.retrace !== false,
    ultracode: ablation?.ultracode !== false,
    elite: ablation?.elite !== false,
    legoRl: ablation?.legoRl !== false,
  };
  let bgJobStoreRef = jobStore;
  let bgGetJobStoreFn = getJobStore;
  let bgOnBroadcastFn = onBroadcast;
  let bgOnTaskCompleteFn = onTaskComplete;
  const bgTasks = new Map();
  const BG_TASK_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
  const MAX_BG_LOG_CHARS = 240_000;
  const MAX_BG_TASKS_PER_WS = Math.max(1, Math.min(32, Number(maxBgTasksPerWorkspace) || 8));
  const resolveJobStore = () => {
    if (typeof bgGetJobStoreFn === 'function') {
      try {
        const s = bgGetJobStoreFn();
        if (s) return s;
      } catch (err) {
        console.warn('[server-coding] bgGetJobStore lookup failed:', String(err?.message || err));
      }
    }
    return bgJobStoreRef || null;
  };
  const attachBackgroundRuntime = ({
    jobStore: nextStore,
    getJobStore: nextGetStore,
    onBroadcast: nextBroadcast,
    onTaskComplete: nextOnComplete,
  } = {}) => {
    if (nextStore !== undefined) bgJobStoreRef = nextStore;
    if (nextGetStore !== undefined) bgGetJobStoreFn = nextGetStore;
    if (nextBroadcast !== undefined) bgOnBroadcastFn = nextBroadcast;
    if (nextOnComplete !== undefined) bgOnTaskCompleteFn = nextOnComplete;
    return { ok: true };
  };
  const resolveCredentialBroker = async () => {
    if (credentialBroker && typeof credentialBroker.rpc === 'function') return credentialBroker;
    if (typeof ensureCredentialBroker === 'function') {
      try {
        const b = await ensureCredentialBroker();
        if (b && typeof b.rpc === 'function') return b;
      } catch (err) {
        console.warn('[server-coding] ensureCredentialBroker failed:', String(err?.message || err));
      }
    }
    return null;
  };
  const resolvedDataDir = path.resolve(dataDir || path.join(process.cwd(), '.data'));
  fs.mkdirSync(resolvedDataDir, { recursive: true });

  const writeJsonAtomicSync = (filePath, payload, mode = 0o600) => {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode });
    fs.renameSync(tmpPath, filePath);
    try {
      fs.chmodSync(filePath, mode);
    } catch (err) {
      console.warn(`[server-coding] chmod failed for ${filePath}:`, String(err?.message || err));
    }
  };

  const localKeysFilePath = path.resolve(resolvedDataDir, '.local-keys.json');
  const readLocalKeysStore = () => {
    try {
      if (!fs.existsSync(localKeysFilePath)) return {};
      const parsed = JSON.parse(fs.readFileSync(localKeysFilePath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  const loadOrCreateLocalKey = (keyName, envSecret = '') => {
    const cleanEnv = String(envSecret || '').trim();
    if (cleanEnv) {
      return crypto.createHash('sha256').update(cleanEnv).digest();
    }
    const store = readLocalKeysStore();
    const existingHex = String(store[keyName] || '').trim();
    if (/^[0-9a-f]{64}$/i.test(existingHex)) {
      return Buffer.from(existingHex, 'hex');
    }
    const freshHex = crypto.randomBytes(32).toString('hex');
    store[keyName] = freshHex;
    try {
      writeJsonAtomicSync(localKeysFilePath, store, 0o600);
    } catch (err) {
      console.warn(`[server-coding] Failed to persist local key "${keyName}":`, String(err?.message || err));
    }
    return Buffer.from(freshHex, 'hex');
  };

  const codingStateFilePath = path.resolve(resolvedDataDir, 'coding-state.json');
  const {
    stratumDir,
    stratumStores,
    loadWorkspaceLegoTrajectories,
    recordLegoRlTrajectory,
    listLegoRlTrajectories,
    getLegoRlTrajectory,
    exportLegoRlTrajectoriesJsonl,
    computeWorktreeFileHashes,
    refreshSessionAssayDecay,
    recordSessionAssayChecks,
    findFreshAssayRecord,
    resolveStratumRepoKey,
    getStratumFilePath,
    loadStratumStore,
    persistStratumStore,
    getGitHeadCommit,
    getGitChangedFilesBetween,
    readGitLogCoChangeRaw,
    readGitLogDistillRaw,
  } = createCodingTelemetryAndAssayStore({
    resolvedDataDir,
    normalizeWorkspaceId,
    writeJsonAtomicSync,
    emitSessionEvent: (...args) => emitSessionEvent(...args),
    resolveInsideDir,
    runGitSync,
    maxTrajectoriesPerWs: 250,
  });

  const sessions = new Map(); // sessionId -> session
  const teamBoards = new Map(); // workspaceId -> { tasks, messages, permissions }
  const permissionPolicies = new Map(); // workspaceId -> policy
  const subscribers = new Map(); // sessionId -> Set<fn>
  const sessionCodeGraphs = new Map(); // sessionId -> { graph, files, epoch }
  const invalidateSessionCodeGraph = sessionId => {
    if (sessionId) sessionCodeGraphs.delete(String(sessionId));
  };
  const bumpWorktreeEpoch = (s, reason = 'mutation') => {
    if (!s || typeof s !== 'object') return 0;
    const nextEpoch = Math.max(0, Number(s.worktreeEpoch) || 0) + 1;
    s.worktreeEpoch = nextEpoch;
    s.lastEpochReason = String(reason || 'mutation').slice(0, 48);
    invalidateSessionCodeGraph(s.sessionId);
    if (ablationConfig.assay) {
      try {
        refreshSessionAssayDecay(s);
      } catch (err) {
        console.warn(`[server-coding] Assay decay refresh failed for session ${s.sessionId}:`, String(err?.message || err));
      }
    }
    return nextEpoch;
  };
  const recordDeltaBoxCheckpoint = (
    s,
    {
      operation = 'checkpoint',
      targetPath = '',
      label = '',
      hypothesis = '',
      pinned = false,
      snapshot = null,
    } = {}
  ) => {
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : captureWorktreeSnapshot(s.worktreeDir);
    if (!snap?.ok || !isValidDeltaBoxTreeOid(snap.treeOid)) {
      return { ok: false, checkpoint: null, snapshot: snap, deduplicated: false, captureMs: snap?.durationMs || 0 };
    }
    if (!Array.isArray(s.deltaboxCheckpoints)) s.deltaboxCheckpoints = [];
    const effectiveLabel = String(label || `pre:${operation}`).trim().slice(0, 140);
    if (shouldDedupDeltaBoxCheckpoint(s.deltaboxCheckpoints, snap.treeOid, effectiveLabel, Boolean(pinned))) {
      const existing = s.deltaboxCheckpoints[s.deltaboxCheckpoints.length - 1];
      return { ok: true, checkpoint: existing, snapshot: snap, deduplicated: true, captureMs: snap.durationMs || 0 };
    }
    const parent = s.deltaboxCheckpoints[s.deltaboxCheckpoints.length - 1];
    const id = `dbx_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const record = createDeltaBoxCheckpointRecord({
      id,
      sessionId: s.sessionId,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      treeOid: snap.treeOid,
      label: effectiveLabel,
      operation,
      targetPath,
      hypothesis,
      parentId: parent?.id || '',
      captureMs: snap.durationMs || 0,
      fileCount: snap.paths instanceof Set ? snap.paths.size : 0,
      pinned: Boolean(pinned),
    });
    s.deltaboxCheckpoints.push(record);
    s.deltaboxCheckpoints = pruneDeltaBoxStack(s.deltaboxCheckpoints, DEFAULT_DELTABOX_MAX_CHECKPOINTS);
    emitSessionEvent(s.sessionId, {
      type: 'deltabox_checkpoint',
      sessionId: s.sessionId,
      checkpointId: record.id,
      treeOid: record.treeOid,
      operation: record.operation,
      targetPath: record.targetPath,
      captureMs: record.captureMs,
      pinned: record.pinned,
    });
    return { ok: true, checkpoint: record, snapshot: snap, deduplicated: false, captureMs: record.captureMs };
  };
  const worktreesRoot = path.resolve(resolvedDataDir, 'coding-worktrees');
  fs.mkdirSync(worktreesRoot, { recursive: true });

  const resolveStratumTargetDir = (workspaceId = 'default', sessionId = '') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    if (sessionId) {
      const chk = requireSession(cleanWs, sessionId);
      if (!chk.ok) return chk;
      return {
        ok: true,
        workspaceId: cleanWs,
        session: chk.session,
        repoRoot: chk.session.repoRoot || chk.session.worktreeDir,
        worktreeDir: chk.session.worktreeDir,
      };
    }
    const baseRoot = defaultBaseDir && fs.existsSync(path.join(defaultBaseDir, cleanWs))
      ? path.join(defaultBaseDir, cleanWs)
      : process.cwd();
    return { ok: true, workspaceId: cleanWs, session: null, repoRoot: baseRoot, worktreeDir: baseRoot };
  };

  const serializePersistedSession = s => ({
    sessionId: s.sessionId,
    workspaceId: s.workspaceId,
    title: s.title,
    branch: s.branch,
    baseRef: s.baseRef,
    repoRoot: s.repoRoot,
    worktreeDir: s.worktreeDir,
    isGitWorktree: Boolean(s.isGitWorktree),
    status: s.status || 'active',
    checkpoints: Array.isArray(s.checkpoints) ? s.checkpoints.slice(-40) : [],
    deltaboxCheckpoints: Array.isArray(s.deltaboxCheckpoints)
      ? pruneDeltaBoxStack(s.deltaboxCheckpoints, DEFAULT_DELTABOX_MAX_CHECKPOINTS)
      : [],
    reviewComments: Array.isArray(s.reviewComments) ? s.reviewComments.slice(-120) : [],
    hookRuns: Array.isArray(s.hookRuns) ? s.hookRuns.slice(-80) : [],
    recentFailures: Array.isArray(s.recentFailures) ? s.recentFailures.slice(-20) : [],
    attemptedHypotheses: Array.isArray(s.attemptedHypotheses) ? s.attemptedHypotheses.slice(-20) : [],
    rejectedPatches: Array.isArray(s.rejectedPatches) ? s.rejectedPatches.slice(-20) : [],
    modifiedFiles: Array.from(s.modifiedFiles || []),
    worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
    editPlan: s.editPlan || null,
    lastDiagnostics: s.lastDiagnostics || null,
    assayLedger: s.assayLedger ? normalizeAssayLedger(s.assayLedger) : createEmptyAssayLedger(),
    pullRequestUrl: s.pullRequestUrl || '',
    pullRequestNumber: Number(s.pullRequestNumber || 0),
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  });

  const persistCodingState = () => {
    try {
      const payload = {
        version: 1,
        updatedAt: new Date().toISOString(),
        sessions: Array.from(sessions.values()).map(serializePersistedSession),
        teamBoards: Object.fromEntries(
          Array.from(teamBoards.entries()).map(([ws, board]) => [
            ws,
            {
              tasks: Array.isArray(board?.tasks) ? board.tasks.slice(-120) : [],
              messages: Array.isArray(board?.messages) ? board.messages.slice(-200) : [],
              permissions: Array.isArray(board?.permissions) ? board.permissions.slice(-80) : [],
              leases: pruneExpiredLeases(Array.isArray(board?.leases) ? board.leases : []).slice(-120),
            },
          ])
        ),
        permissionPolicies: Object.fromEntries(permissionPolicies.entries()),
      };
      writeJsonAtomicSync(codingStateFilePath, payload, 0o600);
    } catch (err) {
      console.warn('[server-coding] persistCodingState failed:', String(err?.message || err));
    }
  };

  try {
    if (fs.existsSync(codingStateFilePath)) {
      const raw = JSON.parse(fs.readFileSync(codingStateFilePath, 'utf8'));
      if (Array.isArray(raw?.sessions)) {
        for (const item of raw.sessions) {
          if (!item?.sessionId || !item?.worktreeDir) continue;
          if (!fs.existsSync(item.worktreeDir)) continue;
          sessions.set(item.sessionId, {
            sessionId: String(item.sessionId),
            workspaceId: normalizeWorkspaceId(item.workspaceId || 'default'),
            title: String(item.title || 'Coding Session').slice(0, 140),
            branch: String(item.branch || 'main'),
            baseRef: String(item.baseRef || 'HEAD'),
            repoRoot: String(item.repoRoot || item.worktreeDir),
            worktreeDir: String(item.worktreeDir),
            isGitWorktree: Boolean(item.isGitWorktree),
            status: String(item.status || 'active'),
            history: createFeavlDocHistoryStore({ maxVersionsPerDoc: 40 }),
            checkpoints: Array.isArray(item.checkpoints) ? item.checkpoints : [],
            deltaboxCheckpoints: Array.isArray(item.deltaboxCheckpoints)
              ? pruneDeltaBoxStack(item.deltaboxCheckpoints, DEFAULT_DELTABOX_MAX_CHECKPOINTS)
              : [],
            reviewComments: Array.isArray(item.reviewComments) ? item.reviewComments : [],
            hookRuns: Array.isArray(item.hookRuns) ? item.hookRuns : [],
            recentFailures: Array.isArray(item.recentFailures) ? item.recentFailures : [],
            attemptedHypotheses: Array.isArray(item.attemptedHypotheses) ? item.attemptedHypotheses.slice(-20) : [],
            rejectedPatches: Array.isArray(item.rejectedPatches) ? item.rejectedPatches.slice(-20) : [],
            modifiedFiles: new Set(Array.isArray(item.modifiedFiles) ? item.modifiedFiles : []),
            worktreeEpoch: Math.max(0, Number(item.worktreeEpoch) || 0),
            editPlan: item.editPlan && typeof item.editPlan === 'object' ? item.editPlan : null,
            lastDiagnostics: item.lastDiagnostics || null,
            assayLedger: item.assayLedger ? normalizeAssayLedger(item.assayLedger) : createEmptyAssayLedger(),
            pullRequestUrl: String(item.pullRequestUrl || ''),
            pullRequestNumber: Number(item.pullRequestNumber || 0),
            createdAt: item.createdAt || new Date().toISOString(),
            updatedAt: item.updatedAt || new Date().toISOString(),
          });
        }
      }
      if (raw?.teamBoards && typeof raw.teamBoards === 'object' && !Array.isArray(raw.teamBoards)) {
        for (const [ws, board] of Object.entries(raw.teamBoards)) {
          if (!board || typeof board !== 'object') continue;
          teamBoards.set(normalizeWorkspaceId(ws), {
            tasks: Array.isArray(board.tasks) ? board.tasks.slice(-120) : [],
            messages: Array.isArray(board.messages) ? board.messages.slice(-200) : [],
            permissions: Array.isArray(board.permissions) ? board.permissions.slice(-80) : [],
            leases: pruneExpiredLeases(Array.isArray(board.leases) ? board.leases : []).slice(-120),
          });
        }
      }
      if (raw?.permissionPolicies && typeof raw.permissionPolicies === 'object' && !Array.isArray(raw.permissionPolicies)) {
        for (const [ws, pol] of Object.entries(raw.permissionPolicies)) {
          if (!pol || typeof pol !== 'object') continue;
          permissionPolicies.set(normalizeWorkspaceId(ws), normalizePermissionPolicy(pol));
        }
      }
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.warn('[server-coding] Failed to load persisted coding state:', String(err?.message || err));
    }
  }

  const emitSessionEvent = (sessionId, evt) => {
    const subs = subscribers.get(sessionId);
    if (!subs || !subs.size) return;
    for (const fn of subs) {
      try {
        fn(evt);
      } catch (err) {
        console.warn(`[server-coding] session event listener failed for ${sessionId}:`, String(err?.message || err));
      }
    }
  };

  const subscribeSession = (sessionId, listener) => {
    const sid = String(sessionId || '').trim();
    if (!sid || typeof listener !== 'function') return () => {};
    if (!subscribers.has(sid)) subscribers.set(sid, new Set());
    subscribers.get(sid).add(listener);
    return () => {
      const set = subscribers.get(sid);
      if (set) {
        set.delete(listener);
        if (set.size === 0) subscribers.delete(sid);
      }
    };
  };

  const serializePublicSession = s => ({
    sessionId: s.sessionId,
    workspaceId: s.workspaceId,
    title: s.title,
    branch: s.branch,
    baseRef: s.baseRef,
    worktreeDir: s.worktreeDir,
    isGitWorktree: Boolean(s.isGitWorktree),
    status: s.status,
    worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
    recentFailures: Array.isArray(s.recentFailures) ? s.recentFailures.slice(-10) : [],
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  });

  const recordSessionFailure = (s, entry = {}) => {
    if (!s || typeof s !== 'object') return;
    if (!Array.isArray(s.recentFailures)) s.recentFailures = [];
    s.recentFailures.push({
      kind: String(entry.kind || 'exec_failure').slice(0, 32),
      target: String(entry.target || 'workspace').slice(0, 96),
      signature: String(entry.signature || '').slice(0, 120),
      message: String(entry.message || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      atMs: Number(entry.atMs) || Date.now(),
    });
    if (s.recentFailures.length > 20) {
      s.recentFailures = s.recentFailures.slice(-20);
    }
    persistCodingState();
  };

  const clearSessionFailures = (s, kind = '', target = '') => {
    if (!s || !Array.isArray(s.recentFailures) || !s.recentFailures.length) return;
    const prevLen = s.recentFailures.length;
    s.recentFailures = s.recentFailures.filter(f => {
      if (kind && f.kind !== kind) return true;
      if (target && f.target !== target) return true;
      return false;
    });
    if (s.recentFailures.length !== prevLen) {
      persistCodingState();
    }
  };

  const requireSession = (workspaceId, sessionId) => {
    const sid = String(sessionId || '').trim();
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    if (!VALID_SESSION_ID_RE.test(sid)) {
      return { ok: false, status: 400, error: 'Invalid coding sessionId format.' };
    }
    const s = sessions.get(sid);
    if (!s) {
      return { ok: false, status: 404, error: `Coding session "${sid}" not found.` };
    }
    if (s.workspaceId !== cleanWs) {
      return { ok: false, status: 403, error: 'Coding session belongs to another workspace.' };
    }
    return { ok: true, session: s };
  };

  const snapshotWorkspaceFiles = (session, sourceLabel = 'sync') => {
    const files = walkTrackableFiles(session.worktreeDir, session.worktreeDir);
    for (const rel of files) {
      try {
        const abs = path.join(session.worktreeDir, rel);
        const content = fs.readFileSync(abs, 'utf8');
        session.history.commitVersion(rel, content, { source: sourceLabel });
      } catch (err) {
        console.warn(`[server-coding] snapshot commitVersion failed for ${rel}:`, String(err?.message || err));
      }
    }
    return files;
  };

  const getSessionSummary = (workspaceId = 'default', sessionId = '') => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    return { ok: true, session: serializePublicSession(chk.session) };
  };

  const listSessions = (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const out = [];
    for (const s of sessions.values()) {
      if (s.workspaceId === cleanWs) {
        out.push(serializePublicSession(s));
      }
    }
    out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return out;
  };

  const startSession = async ({
    workspaceId = 'default',
    title = 'Coding Session',
    branchName = '',
    baseRef = 'HEAD',
    repoDir = '',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const sessionId = `cs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const safeBranch = String(branchName || `aikb/${sessionId}`)
      .trim()
      .replace(/[^a-zA-Z0-9._/-]/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || `aikb/${sessionId}`;
    const safeBase = String(baseRef || 'HEAD').trim().replace(/[^a-zA-Z0-9._/-]/g, '') || 'HEAD';

    const wsWorktreesDir = path.join(worktreesRoot, cleanWs);
    fs.mkdirSync(wsWorktreesDir, { recursive: true });
    const worktreeDir = path.join(wsWorktreesDir, sessionId);

    const explicitRepoDir = repoDir ? path.resolve(String(repoDir)) : '';
    const repoCandidate = defaultBaseDir
      ? path.resolve(defaultBaseDir, cleanWs)
      : process.cwd();
    const gitOriginDir =
      (explicitRepoDir && fs.existsSync(path.join(explicitRepoDir, '.git')) && explicitRepoDir) ||
      (fs.existsSync(path.join(repoCandidate, '.git')) && repoCandidate) ||
      (defaultBaseDir && fs.existsSync(path.join(path.resolve(defaultBaseDir), '.git')) && path.resolve(defaultBaseDir)) ||
      (fs.existsSync(path.join(process.cwd(), '.git')) ? process.cwd() : '');
    const hasGitRepo = Boolean(gitOriginDir);

    let isGitWorktree = false;
    if (hasGitRepo && gitOriginDir) {
      const wtRes = runGitSync(gitOriginDir, ['worktree', 'add', '-b', safeBranch, worktreeDir, safeBase]);
      if (wtRes.ok && fs.existsSync(worktreeDir)) {
        isGitWorktree = true;
      }
    }

    if (!isGitWorktree) {
      fs.mkdirSync(worktreeDir, { recursive: true });
      if (sandboxRuntime?.listFiles && sandboxRuntime?.readFile) {
        try {
          const listing = await sandboxRuntime.listFiles(cleanWs, '');
          const items = Array.isArray(listing?.files)
            ? listing.files
            : (Array.isArray(listing?.entries) ? listing.entries : []);
          let copied = 0;
          let copyTruncated = false;
          for (const item of items) {
            if (copied >= DEFAULT_NON_GIT_COPY_MAX_FILES) {
              copyTruncated = true;
              break;
            }
            const rawRel = typeof item === 'string' ? item : String(item?.path || item?.name || '');
            const relPath = rawRel.replace(/^\/+/, '');
            if (!relPath) continue;
            if (typeof item === 'object' && item?.type && item.type !== 'file') continue;
            const segs = relPath.split('/');
            if (segs.some(seg => seg.startsWith('.') || seg === 'node_modules')) continue;
            const rf = await sandboxRuntime.readFile(cleanWs, relPath, DEFAULT_MAX_WRITE_BYTES);
            if (rf?.ok && typeof rf.content === 'string') {
              const target = resolveInsideDir(worktreeDir, relPath);
              fs.mkdirSync(path.dirname(target.absPath), { recursive: true });
              fs.writeFileSync(target.absPath, rf.content, 'utf8');
              copied += 1;
            }
          }
          if (copyTruncated) {
            console.warn(`[server-coding] Non-git startSession copy reached ${DEFAULT_NON_GIT_COPY_MAX_FILES} files limit for workspace ${cleanWs}.`);
          }
        } catch (err) {
          console.warn('[server-coding] Non-git startSession fallback copy failed:', String(err?.message || err));
        }
      }
      runGitSync(worktreeDir, ['init', '-b', safeBranch]);
      runGitSync(worktreeDir, ['config', 'user.email', 'agent@ai-kb.local']);
      runGitSync(worktreeDir, ['config', 'user.name', 'AI KB Agent']);
      runGitSync(worktreeDir, ['add', '-A']);
      runGitSync(worktreeDir, ['commit', '--allow-empty', '-m', 'Initial coding session base']);
    }

    const nowIso = new Date().toISOString();
    const session = {
      sessionId,
      workspaceId: cleanWs,
      title: String(title || 'Coding Session').slice(0, 140),
      branch: safeBranch,
      baseRef: safeBase,
      repoRoot: gitOriginDir || worktreeDir,
      worktreeDir,
      isGitWorktree,
      status: 'active',
      history: createFeavlDocHistoryStore({ maxVersionsPerDoc: 40 }),
      checkpoints: [],
      deltaboxCheckpoints: [],
      reviewComments: [],
      hookRuns: [],
      recentFailures: [],
      attemptedHypotheses: [],
      rejectedPatches: [],
      modifiedFiles: new Set(),
      worktreeEpoch: 0,
      lastDiagnostics: null,
      pullRequestUrl: '',
      pullRequestNumber: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    snapshotWorkspaceFiles(session, 'base');
    sessions.set(sessionId, session);
    persistCodingState();
    runLifecycleHooks({
      workspaceId: cleanWs,
      sessionId,
      event: 'WorktreeCreate',
      toolName: 'code_start_session',
      args: { branch: safeBranch, title: session.title },
    }).catch(() => {});
    runLifecycleHooks({
      workspaceId: cleanWs,
      sessionId,
      event: 'SessionStart',
      toolName: 'code_session_start',
      args: { branch: safeBranch, title: session.title },
      context: { stage: 'start' },
    }).catch(() => {});

    // Phase 2: Auto-refresh & auto-inject Stratum L0/L1 memory + layered AGENTS.md/CLAUDE.md rules
    let stratumContext = null;
    let repoRules = null;
    if (ablationConfig.stratum) {
      try {
        const ref = refreshStratumMemory({
          workspaceId: cleanWs,
          sessionId,
          maxCommits: 40,
          buildSymbols: true,
        });
      if (ref?.ok) {
        const selected = selectRelevantStratumContext(ref.store, {
          query: session.title,
          maxL0Hubs: 5,
          maxL0Edges: 6,
          maxL1Notes: 8,
          maxL2Entries: 3,
          maxChars: 2800,
        });
        if (selected.l1Notes.length > 0) {
          const bumped = recordStratumL1Hits(ref.store, selected.l1Notes.map(n => n.id));
          if (bumped > 0) persistStratumStore(ref.store);
        }
        stratumContext = {
          repoKey: ref.repoKey,
          headCommit: ref.headCommit,
          l0Stats: {
            files: ref.l0?.symbolSummary?.files || 0,
            symbols: ref.l0?.symbolSummary?.symbols || 0,
            edges: ref.l0?.symbolSummary?.edges || 0,
            coChangeEdges: (ref.l0?.coChangeEdges || []).length,
          },
          l1Count: (ref.l1Notes || []).length,
          staleL1Count: selected.staleL1Count,
          l2Count: (ref.l2Ledger || []).length,
          l1Notes: selected.l1Notes,
          l0HubFiles: selected.l0HubFiles,
          l0CoChangeEdges: selected.l0CoChangeEdges,
          l2Entries: selected.l2Entries,
          promptContext: selected.promptContext,
        };
      }
      } catch (err) {
        console.warn(`[server-coding] Stratum memory preload failed for workspace ${cleanWs}:`, String(err?.message || err));
      }
    }
    try {
      const resolvedUserDir = path.join(resolvedDataDir, 'user-rules', cleanWs);
      const discovered = discoverRepoRulesFromDir(session.worktreeDir, { userRulesDir: resolvedUserDir });
      if (discovered?.ok) {
        repoRules = {
          fileCount: Array.isArray(discovered.files) ? discovered.files.length : 0,
          files: (discovered.files || []).map(f => ({ path: f.path, scope: f.scope })),
          totalChars: discovered.totalChars || 0,
          promptBlock: discovered.combinedPrompt || '',
        };
      }
    } catch (err) {
      console.warn('[server-coding] startSession repo rules discovery failed:', String(err?.message || err));
    }

    const pub = serializePublicSession(session);
    emitSessionEvent(sessionId, { type: 'coding_ready', session: pub, stratumContext: stratumContext ? { l1Count: stratumContext.l1Count, staleL1Count: stratumContext.staleL1Count, l0CoChangeEdges: stratumContext.l0Stats.coChangeEdges } : null });
    return {
      ok: true,
      session: pub,
      ...(stratumContext ? { stratumContext } : {}),
      ...(repoRules ? { repoRules } : {}),
    };
  };

  const {
    listFiles,
    readFile,
    writeFile,
    editFile,
    applyPatch,
    grepFiles,
    execInSession,
    emitBgEvent,
    killChildProcessTree,
    appendBgLog,
    pruneStaleBgTasks,
    serializeBgTask,
    settleBgTask,
    createBgTaskId,
    execBgInSession,
  } = createCodingExecOps({
    getBgOnBroadcast: () => bgOnBroadcastFn,
    getBgOnTaskComplete: () => bgOnTaskCompleteFn,
    bgTasks,
    MAX_BG_LOG_CHARS,
    MAX_BG_TASKS_PER_WS,
    resolveJobStore,
    invalidateSessionCodeGraph,
    bumpWorktreeEpoch,
    recordDeltaBoxCheckpoint,
    persistCodingState,
    emitSessionEvent,
    recordSessionFailure,
    clearSessionFailures,
    requireSession,
    snapshotWorkspaceFiles,
    getOrCreateTeamBoard: (...args) => getOrCreateTeamBoard(...args),
    getWorkspacePermissionPolicy: (...args) => getWorkspacePermissionPolicy(...args),
    getDetectedSandboxCaps: (...args) => getDetectedSandboxCaps(...args),
    collectKnownConnectorSecrets: (...args) => collectKnownConnectorSecrets(...args),
    microVmWorker,
    egressProxy,
    SHELL_BINARY_RE,
    COMPOUND_SHELL_SYNTAX_RE,
  });

  const {
    trackAsyncMcpTask,
    getBackgroundTaskStatus,
    getBackgroundTaskLogs,
    stopBackgroundTask,
  } = createCodingBgTaskQueries({
    bgTasks,
    BG_TASK_ID_RE,
    resolveJobStore,
    getCollectKnownConnectorSecrets: () => collectKnownConnectorSecrets,
    createBgTaskId,
    pruneStaleBgTasks,
    emitBgEvent,
    appendBgLog,
    settleBgTask,
    serializeBgTask,
    killChildProcessTree,
  });

  const {
    getDiff,
    diffSessionFileVersions,
    getFileHistory,
    rollbackSessionFile,
    runDiagnostics,
    captureTurnCheckpoint,
    listCheckpoints,
    rewindToCheckpoint,
    createDeltaBoxCheckpoint,
    listDeltaBoxCheckpoints,
    revertToDeltaBoxCheckpoint,
  } = createCodingHistoryCheckpointsManager({
    requireSession,
    getOrCreateTeamBoard: (...args) => getOrCreateTeamBoard(...args),
    snapshotWorkspaceFiles,
    recordDeltaBoxCheckpoint,
    bumpWorktreeEpoch,
    persistCodingState,
    emitSessionEvent,
    recordSessionFailure,
    clearSessionFailures,
  });

  const {
    collectSessionDiffContext,
    evaluateSessionRepoPolicies,
    createPullRequestFromSession,
    runSecurityAudit,
    getBranchStack,
    listInlineReviewComments,
    addInlineReviewComment,
    clearInlineReviewComments,
    probeDevServerBoundary,
    runShipChecks,
  } = createCodingShipAndReviewManager({
    dataDir,
    requireSession,
    resolveIntelRoot: (...args) => resolveIntelRoot(...args),
    resolveCredentialBroker,
    getDiff,
    runDiagnostics,
    execInSession,
    persistCodingState,
    emitSessionEvent,
    refreshSessionAssayDecay,
    recordSessionAssayChecks,
    getAssayVerificationStatus,
    refreshStratumMemory: (...args) => refreshStratumMemory(...args),
    loadStratumStore,
    persistStratumStore,
    getGitHeadCommit,
    recordLegoRlTrajectory,
  });

  const closeSession = async ({ workspaceId = 'default', sessionId = '', removeBranch = false } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    if (s.isGitWorktree && s.repoRoot) {
      runGitSync(s.repoRoot, ['worktree', 'remove', '--force', s.worktreeDir]);
      if (removeBranch && s.branch) {
        runGitSync(s.repoRoot, ['branch', '-D', s.branch]);
      }
    }
    try {
      if (fs.existsSync(s.worktreeDir)) {
        fs.rmSync(s.worktreeDir, { recursive: true, force: true });
      }
    } catch (err) {
      console.warn(`[server-coding] worktree cleanup failed for ${s.worktreeDir}:`, String(err?.message || err));
    }
    sessions.delete(s.sessionId);
    invalidateSessionCodeGraph(s.sessionId);
    persistCodingState();
    emitSessionEvent(s.sessionId, { type: 'session_closed', sessionId: s.sessionId });
    subscribers.delete(s.sessionId);
    return { ok: true, sessionId: s.sessionId };
  };

  const discoverRepoRules = ({
    workspaceId = 'default',
    sessionId = '',
    activePath = '',
    userRulesDir = '',
    maxFileChars = 4000,
    maxTotalChars = 14_000,
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const resolvedUserDir = userRulesDir || path.join(dataDir || path.join(process.cwd(), '.data'), 'user-rules', cleanWs);
    if (sessionId) {
      const chk = requireSession(workspaceId, sessionId);
      if (!chk.ok) return chk;
      const out = discoverRepoRulesFromDir(chk.session.worktreeDir, {
        activePath,
        userRulesDir: resolvedUserDir,
        maxFileChars,
        maxTotalChars,
      });
      return { ...out, sessionId: chk.session.sessionId, branch: chk.session.branch };
    }
    const baseRoot = defaultBaseDir && fs.existsSync(path.join(defaultBaseDir, cleanWs))
      ? path.join(defaultBaseDir, cleanWs)
      : process.cwd();
    return discoverRepoRulesFromDir(baseRoot, {
      activePath,
      userRulesDir: resolvedUserDir,
      maxFileChars,
      maxTotalChars,
    });
  };


  const LSP_IDLE_TTL_MS = 5 * 60 * 1000;
  const LSP_PRELOAD_MAX_FILES = 160;
  const lspDaemonPool = new Map(); // realRoot -> warm tsc --lsp --stdio daemon

  const closeLspDaemon = daemon => {
    if (!daemon || daemon.disposing) return;
    daemon.disposing = true;
    if (daemon.idleTimer) {
      clearTimeout(daemon.idleTimer);
      daemon.idleTimer = null;
    }
    if (lspDaemonPool.get(daemon.realRoot) === daemon) {
      lspDaemonPool.delete(daemon.realRoot);
    }
    try {
      if (!daemon.closed) {
        daemon.request('shutdown', null, 1000).catch(() => {});
        daemon.notify('exit', null);
      }
    } catch (err) {
      console.warn('[server-coding] LSP daemon graceful shutdown failed:', String(err?.message || err));
    }
    setTimeout(() => {
      try {
        if (daemon.proc && !daemon.proc.killed) daemon.proc.kill('SIGKILL');
      } catch (err) {
        if (err?.code !== 'ESRCH') {
          console.warn('[server-coding] LSP daemon SIGKILL failed:', String(err?.message || err));
        }
      }
    }, 200).unref();
  };

  const touchLspDaemonIdleTimer = daemon => {
    if (!daemon || daemon.closed || daemon.disposing) return;
    if (daemon.idleTimer) clearTimeout(daemon.idleTimer);
    daemon.idleTimer = setTimeout(() => {
      closeLspDaemon(daemon);
    }, LSP_IDLE_TTL_MS);
    if (typeof daemon.idleTimer.unref === 'function') {
      daemon.idleTimer.unref();
    }
  };

  const getLspPoolStats = () => ({
    activeDaemons: lspDaemonPool.size,
    idleTtlMs: LSP_IDLE_TTL_MS,
    daemons: Array.from(lspDaemonPool.values()).map(d => ({
      rootDir: d.realRoot,
      pid: d.pid || null,
      openDocsCount: d.openDocs.size,
      reuseCount: d.reuseCount,
      didOpenCount: d.didOpenCount,
      didChangeCount: d.didChangeCount,
      requestCount: d.requestCount,
      createdAt: d.createdAt,
      lastUsedAt: d.lastUsedAt,
    })),
  });

  const dispose = () => {
    for (const task of bgTasks.values()) {
      if (task.timer) { clearTimeout(task.timer); task.timer = null; }
      if (task.killTimer) { clearTimeout(task.killTimer); task.killTimer = null; }
      if (task.child && !task.settled) {
        killChildProcessTree(task.child, 'SIGKILL');
      }
      if (task.abortController && !task.settled) {
        try {
          task.abortController.abort(new Error('Session manager disposed'));
        } catch (err) {
          console.warn(`[server-coding] dispose task abort failed for ${task.taskId}:`, String(err?.message || err));
        }
      }
    }
    bgTasks.clear();
    subscribers.clear();
    for (const daemon of Array.from(lspDaemonPool.values())) {
      closeLspDaemon(daemon);
    }
    lspDaemonPool.clear();
  };

  // ========================================================================
  // Category 2: LSP (.lsp.json + TS Language Service), Security Review,
  // Stacked Branch Review, Inline Comments & Ship Pipeline
  // ========================================================================

  const resolveIntelRoot = (workspaceId = 'default', sessionId = '') => {
    const sid = String(sessionId || '').trim();
    if (sid) {
      const chk = requireSession(workspaceId, sid);
      if (!chk.ok) return chk;
      return { ok: true, rootDir: chk.session.worktreeDir, session: chk.session, mode: 'worktree' };
    }
    const base = path.resolve(process.cwd());
    if (!fs.existsSync(base)) {
      return { ok: false, status: 404, error: 'Repository root not found.' };
    }
    return { ok: true, rootDir: base, session: null, mode: 'repo' };
  };

  const {
    loadLspConfig,
    lspHover,
    lspDefinition,
    lspReferences,
    lspSymbols,
    lspRename,
    resolveLocalTscBin,
    runTsLspSession,
  } = createCodingLspManager({
    resolveIntelRoot,
    resolveInsideDir,
    sanitizeRelPath,
    SKIP_DIRS,
    lspDaemonPool,
    closeLspDaemon,
    touchLspDaemonIdleTimer,
    lspPreloadMaxFiles: LSP_PRELOAD_MAX_FILES,
    snapshotWorkspaceFiles,
    bumpWorktreeEpoch,
    persistCodingState,
    emitSessionEvent,
  });


  const {
    loadHooksConfig,
    runLifecycleHooks,
    discoverSkillsAndPlugins,
    loadSkillContent,
    runSkillDoctor,
    evalPlugin,
    installGitPlugin,
    resolveServerSkill,
  } = createCodingHooksAndPluginsManager({
    resolveIntelRoot,
    resolveInsideDir,
    sanitizeRelPath,
    SKIP_DIRS,
    captureWorktreeSnapshot,
    listSnapshotChangedPaths,
    bumpWorktreeEpoch,
    persistCodingState,
    emitSessionEvent,
    runDiagnostics: (...args) => runDiagnostics(...args),
    runSecurityAudit: (...args) => runSecurityAudit(...args),
  });

  // ==========================================================================
  // Category 3: Peer-to-Peer Agent Teams (Task Board, Mailbox, Permissions)
  // ==========================================================================

  const discoverSubagents = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, mode } = rootRes;
    const realRoot = fs.realpathSync(rootDir);
    const subagents = [];
    const seenPaths = new Set();
    const seenNames = new Set();

    const scanAgentsDir = (dir, depth = 0, scope = 'repo') => {
      if (depth > 3 || subagents.length >= 60) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (ent.isSymbolicLink()) continue;
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          scanAgentsDir(abs, depth + 1, scope);
        } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
          try {
            const realAbs = fs.realpathSync(abs);
            if (!realAbs.startsWith(realRoot + path.sep)) continue;
            const rel = path.relative(realRoot, realAbs).replace(/\\/g, '/');
            if (!rel || rel.startsWith('..') || seenPaths.has(rel)) continue;
            const st = fs.statSync(realAbs);
            if (st.size > 64 * 1024) continue;
            const parsed = parseSubagentFrontmatter(fs.readFileSync(realAbs, 'utf8'), rel, scope);
            if (seenNames.has(parsed.name)) {
              parsed.issues.push(`Duplicate subagent name "${parsed.name}" (first definition wins).`);
              continue;
            }
            seenPaths.add(rel);
            seenNames.add(parsed.name);
            subagents.push(parsed);
          } catch (err) {
            console.warn('[server-coding] subagent definition parse failed:', String(err?.message || err));
          }
        }
      }
    };

    const candidateDirs = [
      { dir: '.claude/agents', scope: 'claude' },
      { dir: '.agents', scope: 'repo' },
    ];
    for (const c of candidateDirs) {
      try {
        const safe = resolveInsideDir(realRoot, c.dir);
        if (fs.existsSync(safe.absPath) && !fs.lstatSync(safe.absPath).isSymbolicLink() && fs.statSync(safe.absPath).isDirectory()) {
          scanAgentsDir(safe.absPath, 0, c.scope);
        }
      } catch (err) {
        console.warn('[server-coding] subagents directory scan failed:', String(err?.message || err));
      }
    }

    return { ok: true, mode, subagents };
  };

  const resolveSubagentDefinition = ({ workspaceId = 'default', sessionId = '', name = '', availableTools = [] } = {}) => {
    const disc = discoverSubagents({ workspaceId, sessionId });
    if (!disc.ok) return disc;
    const key = String(name || '').trim().toLowerCase();
    const def = disc.subagents.find(a => a.name.toLowerCase() === key);
    if (!def) {
      return { ok: false, status: 404, error: `Subagent "${name}" not found in .agents/ or .claude/agents/.` };
    }
    const effectiveTools = availableTools.length
      ? resolveSubagentToolAllowlist(def, availableTools)
      : def.tools;
    return { ok: true, subagent: def, effectiveTools };
  };

  const getOrCreateTeamBoard = workspaceId => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    let board = teamBoards.get(ws);
    if (!board) {
      board = { tasks: [], messages: [], permissions: [], leases: [] };
      teamBoards.set(ws, board);
    } else if (!Array.isArray(board.leases)) {
      board.leases = [];
    }
    return { ws, board };
  };

  const {
    getTeamState,
    listTeamLeases,
    acquireTeamLease,
    releaseTeamLease,
    createTeamTask,
    quarantineTeamOutput,
    updateTeamTask,
    sendTeamMessage,
    markTeamMessagesRead,
    requestTeamPermission,
    mergeSubagentWorktree,
    resolveTeamPermission,
  } = createCodingTeamBoardManager({
    getOrCreateTeamBoard,
    persistCodingState,
    sanitizeRelPath,
    requireSession,
    runGitSync,
    resolveInsideDir,
    execInSession,
    resolveLocalTscBin,
    runTsLspSession,
    bumpWorktreeEpoch,
  });

  // ==========================================================================
  // Category 4: Execution Security, OS Sandbox, Teleport / Resume & IDE Bridge
  // ==========================================================================

  const {
    getDetectedSandboxCaps,
    getWorkspacePermissionPolicy,
    getPermissionPolicy,
    updatePermissionPolicy,
    previewExecPermission,
    getSandboxStatus,
  } = createCodingSandboxPolicyManager({
    normalizeWorkspaceId,
    permissionPolicies,
    persistCodingState,
    microVmWorker,
    egressProxy,
    credentialBroker,
    ensureCredentialBroker,
  });

  const {
    createTeleportBundle,
    listTeleportBundles,
    resumeTeleportBundle,
    getIdeConfig,
    collectKnownConnectorSecrets,
    getCodeSlotConnectors,
    upsertCodeSlotConnector,
    deleteCodeSlotConnector,
    getCodePackBrief,
  } = createCodingTeleportAndConnectorsManager({
    resolvedDataDir,
    normalizeWorkspaceId,
    writeJsonAtomicSync,
    loadOrCreateLocalKey,
    getWorkspacePermissionPolicy,
    updatePermissionPolicy,
    requireSession,
    getDiff,
    sessions,
    listSessions,
    resolveCredentialBroker,
  });

  const {
    declareEditPlan,
    getEditPlan,
    resolveMemoryProvenanceInputs,
    refreshStratumMemory,
    getStratumMemory,
    recordStratumL1Note,
    deleteStratumL1Note,
    recordStratumL2Entry,
    recordSubtaskEpisode,
    distillCommitsToMemory,
    applyPlaybookDeltas,
    getAcePlaybook,
  } = createCodingStratumMemoryManager({
    requireSession,
    persistCodingState,
    emitSessionEvent,
    sandboxRuntime,
    ablationConfig,
    resolveStratumTargetDir,
    loadStratumStore,
    persistStratumStore,
    getGitHeadCommit,
    readGitLogCoChangeRaw,
    readGitLogDistillRaw,
    getGitChangedFilesBetween,
    sessionCodeGraphs,
    walkTrackableFiles,
  });

  const prepareCodingToolHistory = (messages = [], options = {}) =>
    prepareAgentContext(messages, options);

  const compactCodingToolHistory = (entries = [], options = {}) =>
    compactContext(entries, options);

  const { localizeSessionFiles } = createCodingLocalizationManager({
    requireSession,
    sessionCodeGraphs,
    walkTrackableFiles,
    loadStratumStore,
  });

  const { verifyPatch, pruneDeltaResidue } = createCodingVerifyManager({
    requireSession,
    getDiff,
    runDiagnostics,
    runSecurityAudit,
    execInSession,
    probeDevServerBoundary,
    walkTrackableFiles,
    resolveInsideDir,
    recordDeltaBoxCheckpoint,
    bumpWorktreeEpoch,
    snapshotWorkspaceFiles,
    refreshSessionAssayDecay,
    findFreshAssayRecord,
    recordSessionAssayChecks,
    getAssayVerificationStatus,
    persistCodingState,
    emitSessionEvent,
    recordSubtaskEpisode,
    applyPlaybookDeltas,
    recordLegoRlTrajectory,
    ablation: ablationConfig,
  });

  const { runUltracodeScaling } = createCodingUltracodeManager({
    requireSession,
    runGitSync,
    localizeSessionFiles,
    startSession,
    hydrateSnapshotFromTreeOid,
    restoreWorktreeSnapshot,
    bumpWorktreeEpoch,
    getDiff,
    runDiagnostics,
    runSecurityAudit,
    execInSession,
    recordDeltaBoxCheckpoint,
    resolveInsideDir,
    verifyPatch: (...args) => verifyPatch(...args),
    mergeSubagentWorktree,
    snapshotWorkspaceFiles,
    closeSession,
    persistCodingState,
    emitSessionEvent,
    recordSubtaskEpisode,
    applyPlaybookDeltas,
    recordLegoRlTrajectory,
    ablation: ablationConfig,
  });

  return {
    listSessions,
    getSessionSummary,
    getWorktreeEpoch: (workspaceId = 'default', sessionId = '') => {
      const chk = requireSession(workspaceId, sessionId);
      if (!chk.ok) return chk;
      return {
        ok: true,
        sessionId: chk.session.sessionId,
        worktreeEpoch: Math.max(0, Number(chk.session.worktreeEpoch) || 0),
      };
    },
    startSession,
    listFiles,
    readFile,
    writeFile,
    editFile,
    applyPatch,
    grepFiles,
    localizeSessionFiles,
    declareEditPlan,
    getEditPlan,
    refreshStratumMemory,
    getStratumMemory,
    recordStratumL1Note,
    deleteStratumL1Note,
    recordStratumL2Entry,
    recordSubtaskEpisode,
    distillCommitsToMemory,
    applyPlaybookDeltas,
    getAcePlaybook,
    getAssayEvidence: ({ workspaceId = 'default', sessionId = '', requiredKinds = [] } = {}) => {
      const chk = requireSession(workspaceId, sessionId);
      if (!chk.ok) return chk;
      const s = chk.session;
      const decayReport = refreshSessionAssayDecay(s);
      if (decayReport && decayReport.newlyDecayedIds.length > 0) {
        persistCodingState();
      }
      const ledger = s.assayLedger ? normalizeAssayLedger(s.assayLedger) : createEmptyAssayLedger();
      const status = getAssayVerificationStatus(ledger, Array.isArray(requiredKinds) ? requiredKinds : []);
      return {
        ok: true,
        sessionId: s.sessionId,
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        ...status,
        records: ledger.records,
        promptBlock: formatAssayEvidencePromptBlock(ledger),
        newlyDecayedIds: decayReport ? decayReport.newlyDecayedIds : [],
      };
    },
    prepareCodingToolHistory,
    compactCodingToolHistory,
    execInSession,
    getDiff,
    diffSessionFileVersions,
    getFileHistory,
    rollbackSessionFile,
    runDiagnostics,
    createPullRequestFromSession,
    discoverRepoRules,
    captureTurnCheckpoint,
    listCheckpoints,
    rewindToCheckpoint,
    createDeltaBoxCheckpoint,
    listDeltaBoxCheckpoints,
    revertToDeltaBoxCheckpoint,
    loadLspConfig,
    lspHover,
    lspDefinition,
    lspReferences,
    lspSymbols,
    lspRename,
    runSecurityAudit,
    getBranchStack,
    listInlineReviewComments,
    addInlineReviewComment,
    clearInlineReviewComments,
    runShipChecks,
    verifyPatch,
    pruneDeltaResidue,
    runUltracodeScaling,
    probeDevServerBoundary,
    evaluateRepoPolicies: ({ workspaceId = 'default', sessionId = '', ...opts } = {}) => {
      const chk = requireSession(workspaceId, sessionId);
      if (!chk.ok) return chk;
      return { ok: true, sessionId: chk.session.sessionId, ...evaluateSessionRepoPolicies(chk.session, opts) };
    },
    loadHooksConfig,
    runLifecycleHooks,
    discoverSkillsAndPlugins,
    loadSkillContent,
    runSkillDoctor,
    evalPlugin,
    installGitPlugin,
    resolveServerSkill,
    discoverSubagents,
    resolveSubagentDefinition,
    getTeamState,
    createTeamTask,
    updateTeamTask,
    quarantineTeamOutput,
    listTeamLeases,
    acquireTeamLease,
    releaseTeamLease,
    mergeSubagentWorktree,
    sendTeamMessage,
    markTeamMessagesRead,
    requestTeamPermission,
    resolveTeamPermission,
    runAdmittedFileMutation: async ({ workspaceId = 'default', sessionId = '', toolCall = {}, maxRetries = 1, onRetry = null } = {}) => {
      const chk = requireSession(workspaceId, sessionId);
      if (!chk.ok) return chk;
      const s = chk.session;
      const preSnap = captureWorktreeSnapshot(s.worktreeDir);
      const filesMap = new Map();
      const targetRel = String(toolCall?.path || toolCall?.args?.path || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
      if (targetRel && !targetRel.includes('..')) {
        try {
          const { absPath } = resolveInsideDir(s.worktreeDir, targetRel);
          if (fs.existsSync(absPath)) {
            filesMap.set(targetRel, fs.readFileSync(absPath, 'utf8'));
          }
        } catch (err) {
          console.warn(`[server-coding] admitted mutation pre-read failed for ${targetRel}:`, String(err?.message || err));
        }
      }
      const res = await runWithAdmissionGate(toolCall, {
        permissionMode: 'auto',
        forceAdmissionGate: true,
        files: filesMap,
        maxRetries,
        onRetry,
        onCommitFile: (rel, content) => {
          const { absPath } = resolveInsideDir(s.worktreeDir, rel);
          fs.mkdirSync(path.dirname(absPath), { recursive: true });
          fs.writeFileSync(absPath, content, 'utf8');
        },
        onRollbackFile: (rel, content) => {
          const { absPath } = resolveInsideDir(s.worktreeDir, rel);
          fs.mkdirSync(path.dirname(absPath), { recursive: true });
          fs.writeFileSync(absPath, content, 'utf8');
        },
        onDeleteFile: rel => {
          const { absPath } = resolveInsideDir(s.worktreeDir, rel);
          if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
        },
      });
      if (res?.rolledBack && preSnap.ok) {
        restoreWorktreeSnapshot(s.worktreeDir, preSnap);
      } else if (res?.ok && res.path) {
        if (!s.modifiedFiles) s.modifiedFiles = new Set();
        s.modifiedFiles.add(res.path);
        bumpWorktreeEpoch(s, 'admitted_mutation');
        persistCodingState();
      }
      return {
        ...res,
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        transaction: {
          snapshotted: preSnap.ok,
          backend: preSnap.mode,
          treeOid: preSnap.treeOid,
          rolledBack: Boolean(res?.rolledBack),
          snapshotMs: preSnap.durationMs,
        },
      };
    },
    getPermissionPolicy,
    updatePermissionPolicy,
    previewExecPermission,
    getSandboxStatus,
    createTeleportBundle,
    listTeleportBundles,
    resumeTeleportBundle,
    getIdeConfig,
    getCodeSlotConnectors,
    upsertCodeSlotConnector,
    deleteCodeSlotConnector,
    getCodePackBrief,
    attachBackgroundRuntime,
    execBgInSession,
    trackAsyncMcpTask,
    getBackgroundTaskStatus,
    getBackgroundTaskLogs,
    stopBackgroundTask,
    recordLegoRlTrajectory,
    listLegoRlTrajectories,
    getLegoRlTrajectory,
    exportLegoRlTrajectoriesJsonl,
    getAblationConfig: () => ({ ...ablationConfig }),
    closeSession,
    subscribeSession,
    getLspPoolStats,
    dispose,
  };
}

