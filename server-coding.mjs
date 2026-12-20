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
  DEFAULT_PERMISSION_POLICY,
  SANDBOX_DENIED_CREDENTIAL_SUBPATHS,
  buildAllowlistedEgressEnv,
  buildIdeIntegrationConfig,
  buildSandboxedSpawnSpec,
  buildTeleportSessionBundle,
  detectHardBlockedCommand,
  evaluateExecutionPermission,
  normalizePermissionMode,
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
const DEFAULT_LIST_FILES_WALK_CAP = 10_000;
const DEFAULT_LIST_FILES_MAX_RESULTS = 500;
const MAX_LIST_FILES_RESULTS = 2_000;
const DEFAULT_NON_GIT_COPY_MAX_FILES = 2_000;
const DEFAULT_MAX_WRITE_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_PATCH_BYTES = 2 * 1024 * 1024;
const DEFAULT_SANDBOX_DOCKER_IMAGE = 'node:20-alpine';
const SHELL_BINARY_RE = /^(?:sh|bash|zsh)$/;
const COMPOUND_SHELL_SYNTAX_RE = /(?:[|&;<>`$()]|\|\||&&|\n)/;
const resolveSandboxDockerImage = () => {
  const raw = String(process.env.AIKB_SANDBOX_DOCKER_IMAGE || DEFAULT_SANDBOX_DOCKER_IMAGE).trim();
  return /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,127}$/.test(raw) ? raw : DEFAULT_SANDBOX_DOCKER_IMAGE;
};
const truncatePatchWithNotice = (rawPatch = '', maxBytes = DEFAULT_MAX_PATCH_BYTES) => {
  const text = String(rawPatch || '');
  const originalPatchBytes = Buffer.byteLength(text, 'utf8');
  if (originalPatchBytes <= maxBytes) {
    return {
      patch: text,
      patchTruncated: false,
      originalPatchBytes,
      maxPatchBytes: maxBytes,
    };
  }
  const notice = `\n... [PATCH TRUNCATED: showing first ${maxBytes} of ${originalPatchBytes} bytes]`;
  const sliceBudget = Math.max(0, maxBytes - Buffer.byteLength(notice, 'utf8'));
  const sliced = Buffer.from(text, 'utf8').subarray(0, sliceBudget).toString('utf8');
  return {
    patch: `${sliced}${notice}`,
    patchTruncated: true,
    originalPatchBytes,
    maxPatchBytes: maxBytes,
  };
};
// Fallback allowlist enforced ONLY when no OS/container sandbox (bwrap, docker, sandbox-exec, or MicroVM) is active.
const ALLOWED_CODING_COMMANDS = new Set([
  'git',
  'node',
  'npm',
  'npx',
  'tsx',
  'bun',
  'python',
  'python3',
  'pytest',
  'tsc',
  'eslint',
  'vitest',
  'jest',
  'ruff',
  'cargo',
  'go',
  'make',
  'ls',
  'cat',
  'head',
  'tail',
  'grep',
  'rg',
  'find',
  'wc',
  'sed',
  'awk',
  'sort',
  'uniq',
  'diff',
  'mkdir',
  'cp',
  'mv',
  'touch',
  'rm',
  'echo',
  'pwd',
  'which',
]);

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
        void err;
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
        void err;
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

  const listFiles = ({
    workspaceId = 'default',
    sessionId = '',
    dirPath = '',
    pattern = '**/*',
    maxResults = DEFAULT_LIST_FILES_MAX_RESULTS,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    try {
      const target = dirPath
        ? resolveInsideDir(s.worktreeDir, dirPath, { allowRoot: true })
        : { relPath: '', absPath: s.worktreeDir };
      if (!fs.existsSync(target.absPath)) {
        return { ok: false, status: 404, error: `Directory "${dirPath}" not found.` };
      }
      const rawFiles = walkTrackableFiles(target.absPath, s.worktreeDir, [], 0, {
        maxFiles: DEFAULT_LIST_FILES_WALK_CAP,
        maxDepth: 16,
        maxFileSizeBytes: DEFAULT_MAX_WRITE_BYTES,
        includeAllText: true,
      });
      const statusMap = parseGitStatusMap(s.worktreeDir);
      const cap = Math.max(1, Math.min(MAX_LIST_FILES_RESULTS, Number(maxResults) || DEFAULT_LIST_FILES_MAX_RESULTS));
      const matched = [];
      let resultsTruncated = false;
      for (const rel of rawFiles) {
        if (pattern && pattern !== '**/*' && !matchCodingGlob(rel, pattern)) continue;
        if (matched.length >= cap) {
          resultsTruncated = true;
          break;
        }
        let size = 0;
        try {
          size = fs.statSync(path.join(s.worktreeDir, rel)).size;
        } catch (err) {
          console.warn(`[server-coding] listFiles stat failed for ${rel}:`, String(err?.message || err));
        }
        matched.push({
          path: rel,
          size,
          gitStatus: statusMap.get(rel) || '',
        });
      }
      const walkTruncated = rawFiles.length >= DEFAULT_LIST_FILES_WALK_CAP;
      return {
        ok: true,
        sessionId: s.sessionId,
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        pattern: String(pattern || '**/*'),
        totalWalked: rawFiles.length,
        totalMatched: matched.length,
        truncated: walkTruncated || resultsTruncated,
        maxWalkFiles: DEFAULT_LIST_FILES_WALK_CAP,
        files: matched,
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to list files') };
    }
  };

  const readFile = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    startLine = 1,
    endLine = Infinity,
    maxChars = 48_000,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      const policy = getWorkspacePermissionPolicy(workspaceId);
      const perm = evaluateExecutionPermission(policy, {
        toolName: 'code_read_file',
        subject: cleanRel,
        isRead: true,
      });
      if (perm.decision === 'deny') {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: perm.matchedRule,
          error: perm.reason,
        };
      }
      if (!fs.existsSync(absPath)) {
        return { ok: false, status: 404, error: `File "${cleanRel}" not found in worktree.` };
      }
      const st = fs.statSync(absPath);
      if (st.isDirectory()) {
        return { ok: false, status: 400, error: `"${cleanRel}" is a directory; use code_glob to list files.` };
      }
      const raw = fs.readFileSync(absPath, 'utf8');
      const sliced = formatLineNumbered(raw, startLine, endLine);
      const versions = s.history.listVersions(cleanRel);
      return {
        ok: true,
        sessionId: s.sessionId,
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        path: cleanRel,
        size: st.size,
        totalLines: sliced.totalLines,
        startLine: sliced.startLine,
        endLine: sliced.endLine,
        hasMoreBefore: Boolean(sliced.hasMoreBefore),
        hasMoreAfter: Boolean(sliced.hasMoreAfter),
        nextStartLine: sliced.nextStartLine ?? null,
        content: sliced.rawSlice.slice(0, maxChars),
        numberedContent: (sliced.numberedContent || sliced.emptyNote || '').slice(0, maxChars),
        truncated: sliced.rawSlice.length > maxChars || Boolean(sliced.hasMoreAfter),
        versions,
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to read file') };
    }
  };

  const writeFile = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    content = '',
    captureSnapshot = false,
    expectedEpoch = undefined,
    agentName = '',
    leaseOwner = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      const actorOwner = String(leaseOwner || agentName || '').trim();
      const { board: leaseBoard } = getOrCreateTeamBoard(workspaceId);
      const leaseChk = evaluateWriteLeaseConflict(leaseBoard.leases || [], {
        owner: actorOwner,
        path: cleanRel,
      });
      if (!leaseChk.allowed) {
        return {
          ok: false,
          status: 409,
          leaseConflict: true,
          lease: leaseChk.conflict,
          error: leaseChk.reason,
        };
      }
      const policy = getWorkspacePermissionPolicy(workspaceId);
      const perm = evaluateExecutionPermission(policy, {
        toolName: 'code_write_file',
        subject: cleanRel,
        isEdit: true,
      });
      if (perm.decision === 'deny') {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: perm.matchedRule,
          error: perm.reason,
        };
      }
      const text = String(content ?? '');
      const textBytes = Buffer.byteLength(text, 'utf8');
      if (textBytes > DEFAULT_MAX_WRITE_BYTES) {
        return {
          ok: false,
          status: 400,
          maxWriteBytes: DEFAULT_MAX_WRITE_BYTES,
          error: `File content (${textBytes} bytes) exceeds ${Math.round(DEFAULT_MAX_WRITE_BYTES / (1024 * 1024))} MB worktree limit.`,
        };
      }
      const dbx = captureSnapshot
        ? recordDeltaBoxCheckpoint(s, {
            operation: 'code_write_file',
            targetPath: cleanRel,
            label: `pre:code_write_file`,
          })
        : { ok: false, checkpoint: null, captureMs: 0 };
      const existed = fs.existsSync(absPath);
      if (!existed) {
        s.history.commitVersion(cleanRel, '', { source: 'base_missing' });
      } else if (s.history.listVersions(cleanRel).length === 0) {
        try {
          s.history.commitVersion(cleanRel, fs.readFileSync(absPath, 'utf8'), { source: 'pre_write' });
        } catch (err) {
          console.warn(`[server-coding] writeFile pre-write backup read failed for ${cleanRel}:`, String(err?.message || err));
        }
      }
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, text, 'utf8');
      if (!s.modifiedFiles) s.modifiedFiles = new Set();
      s.modifiedFiles.add(cleanRel);
      const rev = s.history.commitVersion(cleanRel, text, { source: 'code_write_file' });
      s.updatedAt = new Date().toISOString();
      const worktreeEpoch = bumpWorktreeEpoch(s, 'code_write_file');
      persistCodingState();
      const lines = text === '' ? 0 : text.split(/\r?\n/).length;
      emitSessionEvent(s.sessionId, {
        type: 'file_changed',
        sessionId: s.sessionId,
        path: cleanRel,
        op: existed ? 'write' : 'create',
        lines,
        worktreeEpoch,
      });
      return {
        ok: true,
        sessionId: s.sessionId,
        path: cleanRel,
        created: !existed,
        bytes: textBytes,
        lines,
        revision: rev,
        worktreeEpoch,
        transaction: {
          snapshotted: Boolean(captureSnapshot && dbx.ok),
          backend: captureSnapshot && dbx.ok ? (dbx.snapshot?.mode || 'git_temp_index') : 'in_memory_file_backup',
          treeOid: captureSnapshot && dbx.ok ? (dbx.checkpoint?.treeOid || '') : '',
          rolledBack: false,
          snapshotMs: captureSnapshot && dbx.ok ? (dbx.captureMs || 0) : 0,
        },
        ...(dbx.ok && dbx.checkpoint ? { checkpointId: dbx.checkpoint.id, checkpointMs: dbx.captureMs } : {}),
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to write file') };
    }
  };

  const editFile = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    symbol = '',
    oldText = '',
    newText = '',
    replaceAll = false,
    allowWhitespaceFallback = true,
    syntaxGate = true,
    enforceMinimalEdit = false,
    captureSnapshot = false,
    expectedEpoch = undefined,
    agentName = '',
    leaseOwner = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      const actorOwner = String(leaseOwner || agentName || '').trim();
      const { board: leaseBoard } = getOrCreateTeamBoard(workspaceId);
      const leaseChk = evaluateWriteLeaseConflict(leaseBoard.leases || [], {
        owner: actorOwner,
        path: cleanRel,
        symbol: String(symbol || '').trim(),
      });
      if (!leaseChk.allowed) {
        return {
          ok: false,
          status: 409,
          leaseConflict: true,
          lease: leaseChk.conflict,
          error: leaseChk.reason,
        };
      }
      const policy = getWorkspacePermissionPolicy(workspaceId);
      const perm = evaluateExecutionPermission(policy, {
        toolName: 'code_edit_file',
        subject: cleanRel,
        isEdit: true,
      });
      if (perm.decision === 'deny') {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: perm.matchedRule,
          error: perm.reason,
        };
      }
      if (!fs.existsSync(absPath)) {
        return { ok: false, status: 404, error: `File "${cleanRel}" not found in worktree.` };
      }
      const explicitSymbol = String(symbol || '').trim();
      const search = String(oldText ?? '');
      const replace = String(newText ?? '');
      const headerFallback = !explicitSymbol && /^\s*replace\s+(?:async\s+function|function|class|const|let|var|method)\s+[A-Za-z_$]/i.test(search)
        ? parseSymbolHeader(search)
        : null;
      if (!explicitSymbol && !headerFallback && !search) {
        return { ok: false, status: 400, error: 'oldText (or symbol) must be non-empty for code_edit_file.' };
      }
      const current = fs.readFileSync(absPath, 'utf8');
      // Snapshot current version first if not tracked yet
      if (s.history.listVersions(cleanRel).length === 0) {
        s.history.commitVersion(cleanRel, current, { source: 'pre_edit' });
      }

      const patched = explicitSymbol
        ? applySymbolEdit(current, explicitSymbol, replace)
        : headerFallback
          ? applySymbolEdit(current, headerFallback, replace)
          : applyExactEdit(current, search, replace, {
              replaceAll: Boolean(replaceAll),
              allowWhitespaceFallback: allowWhitespaceFallback !== false,
            });

      if (!patched.ok) {
        return {
          ok: false,
          status: 400,
          matchMode: patched.matchMode || 'none',
          error: patched.count > 1 && !replaceAll
            ? `oldText matched ${patched.count} occurrences in "${cleanRel}". Provide more surrounding context or pass replaceAll: true.`
            : `${patched.error || 'oldText not found'} (in "${cleanRel}").`,
        };
      }

      const nextContent = patched.after;
      const count = patched.count || 1;
      const matchMode = patched.matchMode || 'exact';

      const diagnostics = syntaxGate !== false
        ? runStaticDiagnostics(nextContent, cleanRel)
        : null;
      if (diagnostics && !diagnostics.ok) {
        return {
          ok: false,
          status: 400,
          gated: true,
          matchMode,
          diagnostics,
          error: `Pre-commit syntax gate rejected edit to "${cleanRel}": ${diagnostics.summary}`,
        };
      }

      const minimalEdit = evaluateMinimalEditGuardrail(current, nextContent, {
        path: cleanRel,
        enforce: Boolean(enforceMinimalEdit),
      });
      if (minimalEdit.rejected) {
        return {
          ok: false,
          status: 400,
          minimalEditRejected: true,
          matchMode,
          minimalEdit,
          error: minimalEdit.message,
        };
      }

      const preSnap = captureSnapshot
        ? captureWorktreeSnapshot(s.worktreeDir)
        : { ok: false, mode: 'in_memory_file_backup', treeOid: '', durationMs: 0 };
      const dbx = preSnap.ok
        ? recordDeltaBoxCheckpoint(s, {
            operation: 'code_edit_file',
            targetPath: cleanRel,
            label: 'pre:code_edit_file',
            snapshot: preSnap,
          })
        : { ok: false, checkpoint: null, captureMs: 0 };
      let rolledBack = false;
      try {
        // Diagnostics already ran pre-write on this exact nextContent string; no duplicate post-write pass.
        fs.writeFileSync(absPath, nextContent, 'utf8');
      } catch (writeErr) {
        if (preSnap.ok) {
          restoreWorktreeSnapshot(s.worktreeDir, preSnap);
          rolledBack = true;
        } else {
          try {
            fs.writeFileSync(absPath, current, 'utf8');
            rolledBack = true;
          } catch (rbErr) {
            console.warn(`[server-coding] editFile rollback write failed for ${absPath}:`, String(rbErr?.message || rbErr));
          }
        }
        return {
          ok: false,
          status: 500,
          rolledBack,
          transaction: {
            snapshotted: preSnap.ok,
            backend: preSnap.mode,
            treeOid: preSnap.treeOid,
            rolledBack,
            reason: 'write_exception',
            snapshotMs: preSnap.durationMs,
          },
          error: `Edit failed and rolled back "${cleanRel}": ${String(writeErr?.message || writeErr)}`,
        };
      }
      if (!s.modifiedFiles) s.modifiedFiles = new Set();
      s.modifiedFiles.add(cleanRel);
      const rev = s.history.commitVersion(cleanRel, nextContent, { source: 'code_edit_file' });
      s.updatedAt = new Date().toISOString();
      const worktreeEpoch = bumpWorktreeEpoch(s, 'code_edit_file');
      persistCodingState();

      // Compute single-file diff in memory instead of spawning a git subprocess on every routine edit.
      const diffText = current !== nextContent ? (computeLineDiff(current, nextContent, cleanRel).diff || '') : '';
      emitSessionEvent(s.sessionId, {
        type: 'file_changed',
        sessionId: s.sessionId,
        path: cleanRel,
        op: 'edit',
        replacements: count,
        matchMode,
        worktreeEpoch,
      });
      return {
        ok: true,
        sessionId: s.sessionId,
        path: cleanRel,
        replacements: count,
        matchMode,
        worktreeEpoch,
        ...(patched.symbol ? { symbol: patched.symbol } : {}),
        ...(diagnostics ? { diagnostics } : {}),
        minimalEdit,
        transaction: {
          snapshotted: preSnap.ok,
          backend: preSnap.mode,
          treeOid: preSnap.treeOid,
          rolledBack: false,
          snapshotMs: preSnap.durationMs,
        },
        revision: rev,
        diff: diffText.slice(0, 16_000),
        ...(dbx.ok && dbx.checkpoint ? { checkpointId: dbx.checkpoint.id, checkpointMs: dbx.captureMs } : {}),
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to edit file') };
    }
  };

  const applyPatch = ({
    workspaceId = 'default',
    sessionId = '',
    patch = '',
    skipDeletes = false,
    dryRun = false,
    syntaxGate = true,
    enforceMinimalEdit = false,
    captureSnapshot = false,
    expectedEpoch = undefined,
    agentName = '',
    leaseOwner = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    if (!dryRun) {
      const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    const parsed = parseCodexOrUnifiedPatch(patch);
    if (!parsed.ok) {
      return { ok: false, status: 400, error: parsed.error || 'Invalid patch payload.' };
    }

    // Phase 1: Validate all paths & dry-run every update before writing any file (atomic apply)
    const stagedWrites = [];
    const skippedDeletes = [];
    const minimalEditWarnings = [];
    const policy = getWorkspacePermissionPolicy(workspaceId);
    const actorOwner = String(leaseOwner || agentName || '').trim();
    const { board: leaseBoard } = getOrCreateTeamBoard(workspaceId);
    for (const op of parsed.files) {
      let target;
      try {
        target = resolveInsideDir(s.worktreeDir, op.path);
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid patch path') };
      }
      if (!dryRun) {
        const leaseChk = evaluateWriteLeaseConflict(leaseBoard.leases || [], {
          owner: actorOwner,
          path: target.relPath,
        });
        if (!leaseChk.allowed) {
          return {
            ok: false,
            status: 409,
            leaseConflict: true,
            lease: leaseChk.conflict,
            error: leaseChk.reason,
          };
        }
      }
      const perm = evaluateExecutionPermission(policy, {
        toolName: 'code_apply_patch',
        subject: target.relPath,
        isEdit: true,
      });
      if (perm.decision === 'deny') {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: perm.matchedRule,
          error: perm.reason,
        };
      }

      if (op.op === 'add') {
        const nextContent = String(op.content ?? '');
        let diagChecked = false;
        if (syntaxGate !== false) {
          const diag = runStaticDiagnostics(nextContent, target.relPath);
          diagChecked = true;
          if (!diag.ok) {
            return {
              ok: false,
              status: 400,
              gated: true,
              diagnostics: diag,
              error: `Pre-commit syntax gate rejected added file "${target.relPath}": ${diag.summary}`,
            };
          }
        }
        const existed = fs.existsSync(target.absPath);
        let prevContent = null;
        if (existed) {
          try {
            prevContent = fs.readFileSync(target.absPath, 'utf8');
          } catch (err) {
            console.warn(`[server-coding] applyPatch backup read failed for ${target.relPath}:`, String(err?.message || err));
          }
        }
        stagedWrites.push({
          op: 'add',
          relPath: target.relPath,
          absPath: target.absPath,
          nextContent,
          existed,
          prevContent,
          diagChecked,
        });
      } else if (op.op === 'delete') {
        if (skipDeletes) {
          skippedDeletes.push(target.relPath);
          continue;
        }
        if (!fs.existsSync(target.absPath)) {
          return { ok: false, status: 404, error: `Cannot delete missing file "${target.relPath}".` };
        }
        let prevContent = null;
        try {
          prevContent = fs.readFileSync(target.absPath, 'utf8');
        } catch (err) {
          console.warn(`[server-coding] pre-delete snapshot read failed for ${target.relPath}:`, String(err?.message || err));
        }
        stagedWrites.push({
          op: 'delete',
          relPath: target.relPath,
          absPath: target.absPath,
          prevContent,
        });
      } else {
        if (!fs.existsSync(target.absPath)) {
          return { ok: false, status: 404, error: `Cannot patch missing file "${target.relPath}".` };
        }
        const curText = fs.readFileSync(target.absPath, 'utf8');
        if (!dryRun && s.history.listVersions(target.relPath).length === 0) {
          s.history.commitVersion(target.relPath, curText, { source: 'pre_patch' });
        }
        const applied = applyHunksToText(curText, op.hunks || []);
        if (!applied.ok) {
          return { ok: false, status: 409, error: `${target.relPath}: ${applied.error}` };
        }
        let moveTarget = null;
        if (op.moveTo) {
          try {
            moveTarget = resolveInsideDir(s.worktreeDir, op.moveTo);
          } catch (err) {
            return { ok: false, status: 400, error: String(err?.message || 'Invalid moveTo path') };
          }
        }
        let diagChecked = false;
        if (syntaxGate !== false) {
          const diagPath = op.moveTo ? (moveTarget?.relPath || target.relPath) : target.relPath;
          const diag = runStaticDiagnostics(applied.text, diagPath);
          diagChecked = true;
          if (!diag.ok) {
            return {
              ok: false,
              status: 400,
              gated: true,
              diagnostics: diag,
              error: `Pre-commit syntax gate rejected patch for "${diagPath}": ${diag.summary}`,
            };
          }
        }
        const guard = evaluateMinimalEditGuardrail(curText, applied.text, {
          path: target.relPath,
          enforce: Boolean(enforceMinimalEdit),
        });
        if (guard.rejected) {
          return {
            ok: false,
            status: 400,
            minimalEditRejected: true,
            minimalEdit: guard,
            error: guard.message,
          };
        }
        if (guard.warn) {
          minimalEditWarnings.push({
            path: target.relPath,
            lineChurnRatio: guard.lineChurnRatio,
            tokenChurnRatio: guard.tokenChurnRatio,
            message: guard.message,
          });
        }
        stagedWrites.push({
          op: 'update',
          relPath: target.relPath,
          absPath: target.absPath,
          prevContent: curText,
          nextContent: applied.text,
          moveTarget,
          diagChecked,
        });
      }
    }

    if (dryRun) {
      return {
        ok: true,
        dryRunOnly: true,
        sessionId: s.sessionId,
        format: parsed.format,
        appliedFiles: stagedWrites.map(st => ({ path: st.moveTarget ? st.moveTarget.relPath : st.relPath, op: st.op, dryRun: true })),
        ...(skippedDeletes.length ? { skippedDeletes } : {}),
        ...(minimalEditWarnings.length ? { minimalEditWarnings } : {}),
      };
    }

    // Phase 2: Lazy snapshot by default (in-memory per-file backups); full temp-index snapshot when requested or large (>10 files)
    const needsFullSnapshot = Boolean(captureSnapshot) || stagedWrites.length > 10;
    const preSnap = needsFullSnapshot
      ? captureWorktreeSnapshot(s.worktreeDir)
      : { ok: false, mode: 'in_memory_file_backup', treeOid: '', durationMs: 0 };
    const dbx = preSnap.ok
      ? recordDeltaBoxCheckpoint(s, {
          operation: 'code_apply_patch',
          targetPath: stagedWrites[0]?.relPath || '',
          label: 'pre:code_apply_patch',
          snapshot: preSnap,
        })
      : { ok: false, checkpoint: null, captureMs: 0 };
    const changedFiles = [];
    const uncheckedPaths = [];
    const appliedBackups = [];
    const rollbackInMemory = () => {
      const startMs = Date.now();
      let restored = true;
      for (let i = appliedBackups.length - 1; i >= 0; i--) {
        const b = appliedBackups[i];
        try {
          if (b.removeDest && fs.existsSync(b.removeDest)) {
            fs.unlinkSync(b.removeDest);
          }
          if (b.restorePath && b.prevContent !== null) {
            fs.mkdirSync(path.dirname(b.restorePath), { recursive: true });
            fs.writeFileSync(b.restorePath, b.prevContent, 'utf8');
          }
        } catch (rbErr) {
          restored = false;
          console.warn(`[server-coding] applyPatch in-memory rollback failed for ${b.restorePath || b.removeDest}:`, String(rbErr?.message || rbErr));
        }
      }
      return { restored, durationMs: Date.now() - startMs };
    };
    try {
      for (const st of stagedWrites) {
        if (st.op === 'delete') {
          if (st.prevContent !== null) {
            s.history.commitVersion(st.relPath, st.prevContent, { source: 'pre_delete' });
          }
          fs.unlinkSync(st.absPath);
          appliedBackups.push({ restorePath: st.absPath, prevContent: st.prevContent, removeDest: null });
          changedFiles.push({ path: st.relPath, op: 'delete' });
        } else if (st.op === 'add') {
          if (!st.existed) s.history.commitVersion(st.relPath, '', { source: 'base_missing' });
          fs.mkdirSync(path.dirname(st.absPath), { recursive: true });
          fs.writeFileSync(st.absPath, st.nextContent, 'utf8');
          appliedBackups.push({
            restorePath: st.existed ? st.absPath : null,
            prevContent: st.existed ? st.prevContent : null,
            removeDest: st.existed ? null : st.absPath,
          });
          s.history.commitVersion(st.relPath, st.nextContent, { source: 'code_apply_patch' });
          changedFiles.push({ path: st.relPath, op: st.existed ? 'overwrite' : 'add' });
          if (!st.diagChecked) uncheckedPaths.push(st.relPath);
        } else if (st.op === 'update') {
          const destAbs = st.moveTarget ? st.moveTarget.absPath : st.absPath;
          const destRel = st.moveTarget ? st.moveTarget.relPath : st.relPath;
          const moved = Boolean(st.moveTarget && destAbs !== st.absPath);
          let prevDestContent = null;
          const destExisted = moved && fs.existsSync(destAbs);
          if (destExisted) {
            try {
              prevDestContent = fs.readFileSync(destAbs, 'utf8');
            } catch (err) {
              console.warn(`[server-coding] applyPatch move dest backup read failed for ${destRel}:`, String(err?.message || err));
            }
          }
          fs.mkdirSync(path.dirname(destAbs), { recursive: true });
          fs.writeFileSync(destAbs, st.nextContent, 'utf8');
          if (moved && fs.existsSync(st.absPath)) {
            fs.unlinkSync(st.absPath);
          }
          appliedBackups.push({
            restorePath: st.absPath,
            prevContent: st.prevContent,
            removeDest: moved && !destExisted ? destAbs : null,
          });
          if (destExisted && prevDestContent !== null) {
            appliedBackups.push({ restorePath: destAbs, prevContent: prevDestContent, removeDest: null });
          }
          s.history.commitVersion(destRel, st.nextContent, { source: 'code_apply_patch' });
          changedFiles.push({ path: destRel, op: st.moveTarget ? 'rename' : 'update' });
          if (!st.diagChecked) uncheckedPaths.push(destRel);
        }
      }
      // Only re-run delta diagnostics for files not already gated on the exact same text in Phase 1.
      if (syntaxGate !== false && preSnap.ok && uncheckedPaths.length > 0) {
        const deltaCheck = checkChangedFilesDiagnosticsDelta(s.worktreeDir, preSnap, uncheckedPaths);
        if (deltaCheck.regressed) {
          const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
          return {
            ok: false,
            status: 400,
            gated: true,
            rolledBack: Boolean(rb.restored),
            admission: deltaCheck,
            transaction: {
              snapshotted: preSnap.ok,
              backend: preSnap.mode,
              treeOid: preSnap.treeOid,
              rolledBack: Boolean(rb.restored),
              reason: 'post_patch_diagnostics_regression',
              snapshotMs: preSnap.durationMs,
              restoreMs: rb.durationMs,
            },
            error: `Admission gate rolled back patch (${deltaCheck.baselineErrors} -> ${deltaCheck.afterErrors} errors): ${deltaCheck.regressions.map(r => `${r.path}: ${r.summary}`).join('; ')}`,
          };
        }
      }
    } catch (patchErr) {
      const rb = preSnap.ok ? restoreWorktreeSnapshot(s.worktreeDir, preSnap) : rollbackInMemory();
      return {
        ok: false,
        status: 500,
        rolledBack: Boolean(rb.restored),
        transaction: {
          snapshotted: preSnap.ok,
          backend: preSnap.mode,
          treeOid: preSnap.treeOid,
          rolledBack: Boolean(rb.restored),
          reason: 'patch_commit_exception',
          snapshotMs: preSnap.durationMs,
          restoreMs: rb.durationMs,
        },
        error: `Patch failed and rolled back atomically: ${String(patchErr?.message || patchErr)}`,
      };
    }

    if (!s.modifiedFiles) s.modifiedFiles = new Set();
    for (const cf of changedFiles) {
      s.modifiedFiles.add(cf.path);
    }
    s.updatedAt = new Date().toISOString();
    const worktreeEpoch = bumpWorktreeEpoch(s, 'code_apply_patch');
    persistCodingState();
    for (const cf of changedFiles) {
      emitSessionEvent(s.sessionId, { type: 'file_changed', sessionId: s.sessionId, worktreeEpoch, ...cf });
    }
    return {
      ok: true,
      sessionId: s.sessionId,
      format: parsed.format,
      appliedFiles: changedFiles,
      worktreeEpoch,
      transaction: {
        snapshotted: preSnap.ok,
        backend: preSnap.mode,
        treeOid: preSnap.treeOid,
        rolledBack: false,
        snapshotMs: preSnap.durationMs,
      },
      ...(skippedDeletes.length ? { skippedDeletes } : {}),
      ...(minimalEditWarnings.length ? { minimalEditWarnings } : {}),
      ...(dbx.ok && dbx.checkpoint ? { checkpointId: dbx.checkpoint.id, checkpointMs: dbx.captureMs } : {}),
    };
  };

  const grepFiles = ({
    workspaceId = 'default',
    sessionId = '',
    pattern = '',
    glob = '**/*',
    caseInsensitive = false,
    contextLines = 0,
    maxResults = 60,
    includeSnippets = false,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cleanPattern = String(pattern || '');
    if (!cleanPattern.trim()) {
      return { ok: false, status: 400, error: 'Search pattern is required.' };
    }
    let rx;
    const flags = caseInsensitive ? 'i' : '';
    try {
      rx = new RegExp(cleanPattern, flags);
    } catch {
      const escaped = cleanPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      rx = new RegExp(escaped, flags);
    }

    const ctxN = Math.max(0, Math.min(3, Number(contextLines) || 0));
    const cap = Math.max(1, Math.min(500, Number(maxResults) || 60));
    const files = walkTrackableFiles(s.worktreeDir, s.worktreeDir, [], 0, {
      maxFiles: DEFAULT_LIST_FILES_WALK_CAP,
      maxDepth: 16,
      maxFileSizeBytes: DEFAULT_MAX_WRITE_BYTES,
      includeAllText: true,
    });

    const matches = [];
    let truncated = false;
    for (const rel of files) {
      if (glob && glob !== '**/*' && !matchCodingGlob(rel, glob)) continue;
      let raw = '';
      try {
        raw = fs.readFileSync(path.join(s.worktreeDir, rel), 'utf8');
      } catch {
        continue;
      }
      if (raw.includes('\0')) continue;
      const lines = raw.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const m = rx.exec(lines[i]);
        if (!m) continue;
        matches.push({
          path: rel,
          line: i + 1,
          column: (m.index ?? 0) + 1,
          text: lines[i].slice(0, 320),
          ...(ctxN > 0
            ? {
                before: lines.slice(Math.max(0, i - ctxN), i).map(l => l.slice(0, 220)),
                after: lines.slice(i + 1, i + 1 + ctxN).map(l => l.slice(0, 220)),
              }
            : {}),
        });
        if (matches.length >= cap) {
          truncated = true;
          break;
        }
      }
      if (truncated) break;
    }

    const fileCounts = new Map();
    for (const hit of matches) {
      let bucket = fileCounts.get(hit.path);
      if (!bucket) {
        bucket = { path: hit.path, hitCount: 0, lines: [] };
        fileCounts.set(hit.path, bucket);
      }
      bucket.hitCount += 1;
      if (bucket.lines.length < 12) bucket.lines.push(hit.line);
    }
    const filesSummary = Array.from(fileCounts.values()).sort(
      (a, b) => b.hitCount - a.hitCount || a.path.localeCompare(b.path)
    );
    const summaryText = matches.length === 0
      ? `OK: search found 0 matches for "${cleanPattern}".`
      : [
          `${matches.length} match(es) across ${filesSummary.length} file(s) for "${cleanPattern}":`,
          ...filesSummary.map(f => `- ${f.path}: ${f.hitCount} hit(s)`),
        ].join('\n');

    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      pattern: cleanPattern,
      glob: String(glob || '**/*'),
      totalMatches: matches.length,
      fileCount: filesSummary.length,
      truncated,
      files: filesSummary,
      includeSnippets: Boolean(includeSnippets),
      output: summaryText,
      matches: includeSnippets ? matches : [],
    };
  };

  const execInSession = async ({
    workspaceId = 'default',
    sessionId = '',
    command = '',
    args = [],
    cwd = '',
    timeoutMs = 20_000,
    approved = false,
    commandLine = '',
    transactional = true,
    rollbackOnFailure = true,
    admissionGate = true,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    const rawCommandLine = String(commandLine || '').trim();
    const cleanCmd = path.basename(String(command || '').trim());
    const cleanArgs = (Array.isArray(args) ? args : []).map(a => String(a ?? '')).slice(0, 80);
    const effectiveCmdLine = String(rawCommandLine || [cleanCmd, ...cleanArgs].filter(Boolean).join(' ')).trim();

    const policy = getWorkspacePermissionPolicy(workspaceId);
    const sandboxCaps = getDetectedSandboxCaps();
    const microVmActive = Boolean(
      policy.sandboxEnabled &&
      policy.preferMicroVm !== false &&
      microVmWorker?.isAvailable?.() &&
      typeof microVmWorker.executeVmTool === 'function'
    );
    const isKernelOrContainerSandboxed = Boolean(
      policy.sandboxEnabled &&
      (sandboxCaps.backend === 'bwrap' || sandboxCaps.backend === 'docker' || sandboxCaps.backend === 'sandbox-exec')
    );
    const canUseCompoundShell =
      Boolean(policy.allowCompoundShellInSandbox !== false) &&
      (isKernelOrContainerSandboxed || microVmActive);
    const isShellCmd = SHELL_BINARY_RE.test(cleanCmd);
    const useCompoundShell = Boolean(
      canUseCompoundShell &&
      effectiveCmdLine &&
      (isShellCmd || !cleanCmd || (rawCommandLine && COMPOUND_SHELL_SYNTAX_RE.test(rawCommandLine)))
    );

    const hardBlock = detectHardBlockedCommand(effectiveCmdLine);
    if (hardBlock.blocked) {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: 'HARD_BLOCK',
        hardBlocked: true,
        sandboxBackend: sandboxCaps.backend,
        error: hardBlock.reason,
      };
    }

    if (!effectiveCmdLine) {
      return {
        ok: false,
        status: 400,
        sandboxBackend: sandboxCaps.backend,
        error: 'Command is required for coding session execution.',
      };
    }

    // Only enforce the static binary allowlist when no kernel/container/MicroVM sandbox is active.
    if (!isKernelOrContainerSandboxed && !microVmActive && (!cleanCmd || !ALLOWED_CODING_COMMANDS.has(cleanCmd))) {
      return {
        ok: false,
        status: 400,
        sandboxBackend: sandboxCaps.backend,
        error: `Command "${cleanCmd || '(empty)'}" requires an OS/container sandbox (bwrap, Docker, sandbox-exec, or SANDBOX_WORKER_URL) because no sandbox backend is active. Fallback allowlist: ${Array.from(ALLOWED_CODING_COMMANDS).join(', ')}`,
      };
    }

    const permEval = evaluateExecutionPermission(policy, {
      toolName: 'code_exec',
      subject: effectiveCmdLine,
      commandLine: effectiveCmdLine,
      sandboxed: Boolean(policy.sandboxEnabled && (sandboxCaps.osIsolated || microVmActive)),
    });

    if (permEval.decision === 'deny') {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: permEval.matchedRule,
        hardBlocked: permEval.hardBlocked,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        error: permEval.reason,
      };
    }

    if (permEval.decision === 'ask' && !approved) {
      return {
        ok: false,
        status: 409,
        requiresApproval: true,
        permissionDecision: 'ask',
        matchedRule: permEval.matchedRule,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        commandLine: effectiveCmdLine,
        error: permEval.reason,
      };
    }

    let execCwd = s.worktreeDir;
    if (cwd) {
      try {
        execCwd = resolveInsideDir(s.worktreeDir, cwd, { allowRoot: true }).absPath;
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid cwd') };
      }
    }

    const homeDir = os.homedir();
    const existingCredPaths = SANDBOX_DENIED_CREDENTIAL_SUBPATHS
      .map(rel => path.join(homeDir, rel))
      .filter(p => {
        try {
          return fs.existsSync(p);
        } catch {
          return false;
        }
      });

    const egressInfo = buildAllowlistedEgressEnv({
      networkIsolated: Boolean(policy.networkIsolated),
      allowlistedDomains: Array.isArray(policy.egressAllowlist) ? policy.egressAllowlist : [],
      egressProxyUrl: typeof egressProxy?.getProxyEnv === 'function'
        ? (egressProxy.getProxyEnv()?.HTTPS_PROXY || egressProxy.getProxyEnv()?.HTTP_PROXY || '')
        : '',
      caCertPath: typeof egressProxy?.getCaCertPath === 'function' ? String(egressProxy.getCaCertPath() || '') : '',
    });

    const spawnSpec = buildSandboxedSpawnSpec({
      backend: policy.sandboxEnabled ? sandboxCaps.backend : 'constrained_exec',
      worktreeDir: s.worktreeDir,
      execCwd,
      command: cleanCmd || 'sh',
      args: cleanArgs,
      homeDir,
      existingCredPaths,
      networkIsolated: Boolean(policy.networkIsolated),
      allowLocalPorts: Array.isArray(policy.allowLocalPorts) ? policy.allowLocalPorts : [],
      allowCompoundShell: useCompoundShell,
      compoundCommandLine: effectiveCmdLine,
      egressProxyUrl: egressInfo.proxyActive ? (egressInfo.env.HTTPS_PROXY || '') : '',
      egressCaCertPath: egressInfo.proxyActive ? (egressInfo.env.SSL_CERT_FILE || '') : '',
      allowlistedDomains: egressInfo.allowlistedDomains,
      dockerImage: resolveSandboxDockerImage(),
    });

    const clampedTimeout = Math.max(1000, Math.min(60_000, Number(timeoutMs) || 20_000));
    const startedAt = Date.now();
    const safeEnv = sanitizeSandboxEnv(process.env, {
      egressEnv: egressInfo.env,
      networkPolicy: egressInfo.networkPolicy,
    });
    const redactionSecrets = collectKnownConnectorSecrets(workspaceId);
    const scrubOut = text => redactBrokeredSecretsFromOutput(text, redactionSecrets);
    const execLabelCmd = cleanCmd || 'sh';
    const shouldSnapshot = transactional !== false && (useCompoundShell || !isReadOnlyExecCommand(execLabelCmd, cleanArgs));
    const preSnap = shouldSnapshot ? captureWorktreeSnapshot(s.worktreeDir) : { ok: false, mode: 'skipped', treeOid: '', paths: new Set(), durationMs: 0 };
    const dbx = shouldSnapshot && preSnap.ok
      ? recordDeltaBoxCheckpoint(s, {
          operation: `code_exec:${execLabelCmd}`,
          targetPath: String(cleanArgs[0] || '').slice(0, 120),
          label: `pre:code_exec:${execLabelCmd}`,
          snapshot: preSnap,
        })
      : { ok: false, checkpoint: null, captureMs: 0 };

    // Prefer configured remote MicroVM worker when sandbox + preferMicroVm are enabled.
    if (microVmActive) {
      try {
        const relCwd = path.relative(s.worktreeDir, execCwd) || '.';
        const mvmRes = await microVmWorker.executeVmTool(
          'vm_exec',
          {
            command: useCompoundShell ? 'sh' : execLabelCmd,
            args: useCompoundShell ? ['-lc', effectiveCmdLine] : cleanArgs,
            commandLine: effectiveCmdLine,
            cwd: relCwd,
            timeoutMs: clampedTimeout,
            networkPolicy: egressInfo.networkPolicy,
            allowlistedDomains: egressInfo.allowlistedDomains,
          },
          { workspaceId }
        );
        const unsupported =
          mvmRes &&
          mvmRes.ok === false &&
          (mvmRes.status === 404 || mvmRes.status === 405 || mvmRes.status === 501);
        if (!unsupported && mvmRes && typeof mvmRes === 'object') {
          const durationMs = Date.now() - startedAt;
          const exitCode = Number(mvmRes.exitCode ?? (mvmRes.ok ? 0 : 1));
          const mvmOk = Boolean(mvmRes.ok !== false && exitCode === 0);
          if (shouldSnapshot && mvmOk) {
            bumpWorktreeEpoch(s, 'code_exec_microvm');
          }
          emitSessionEvent(s.sessionId, {
            type: mvmOk ? 'terminal_done' : 'terminal_error',
            exitCode,
            durationMs,
            sandboxBackend: 'microvm_worker',
          });
          return {
            ok: mvmOk,
            stdout: scrubOut(String(mvmRes.stdout || mvmRes.output || '')),
            stderr: scrubOut(String(mvmRes.stderr || '')),
            exitCode,
            durationMs,
            rolledBack: false,
            transaction: {
              snapshotted: preSnap.ok,
              backend: 'microvm_worker',
              treeOid: preSnap.treeOid,
              changed: false,
              rolledBack: false,
              snapshotMs: preSnap.durationMs,
            },
            sandboxBackend: 'microvm_worker',
            osIsolated: true,
            networkPolicy: egressInfo.networkPolicy,
            egressProxyActive: egressInfo.proxyActive,
            sandlockProfile: spawnSpec.sandlockProfile,
            ...(mvmOk ? {} : { error: scrubOut(String(mvmRes.error || `MicroVM exited ${exitCode}`)) }),
          };
        }
      } catch (err) {
        emitSessionEvent(s.sessionId, {
          type: 'terminal_chunk',
          stream: 'stderr',
          text: scrubOut(`[microvm_worker fallback] ${String(err?.message || err)}\n`),
        });
      }
    }

    return await new Promise(resolve => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const child = spawn(spawnSpec.spawnCommand, spawnSpec.spawnArgs, {
        cwd: execCwd,
        shell: false,
        env: safeEnv,
      });
      const execTarget = `${cleanCmd}${cleanArgs[0] ? ` ${cleanArgs[0]}` : ''}`.slice(0, 96);
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch (err) {
          if (err?.code !== 'ESRCH') {
            console.warn('[server-coding] execInSession timeout SIGKILL failed:', String(err?.message || err));
          }
        }
        if (!settled) {
          settled = true;
          const durationMs = Date.now() - startedAt;
          let rolledBack = false;
          let tx = { snapshotted: preSnap.ok, backend: preSnap.mode, treeOid: preSnap.treeOid, changed: false, rolledBack: false, snapshotMs: preSnap.durationMs };
          if (preSnap.ok && rollbackOnFailure !== false) {
            const delta = listSnapshotChangedPaths(s.worktreeDir, preSnap);
            if (delta.changed) {
              const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
              rolledBack = Boolean(rb.restored);
              tx = { ...tx, changed: true, changedPaths: delta.paths.slice(0, 40), rolledBack, reason: 'exec_timeout', restoreMs: rb.durationMs, removedPaths: rb.removedPaths };
            }
          }
          recordSessionFailure(s, {
            kind: 'exec_failure',
            target: execTarget,
            signature: `${cleanCmd}:${cleanArgs[0] || ''}:timeout`,
            message: `Timed out after ${clampedTimeout}ms`,
            atMs: Date.now(),
          });
          emitSessionEvent(s.sessionId, { type: 'terminal_error', error: `Timed out after ${clampedTimeout}ms`, rolledBack });
          resolve({
            ok: false,
            stdout: scrubOut(stdout),
            stderr: scrubOut(stderr),
            exitCode: 124,
            durationMs,
            rolledBack,
            transaction: tx,
            sandboxBackend: spawnSpec.backend,
            osIsolated: spawnSpec.osIsolated,
            networkPolicy: spawnSpec.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY,
            egressProxyActive: egressInfo.proxyActive,
            sandlockProfile: spawnSpec.sandlockProfile,
            error: `Command timed out after ${clampedTimeout}ms${rolledBack ? ' (worktree rolled back to pre-exec snapshot)' : ''}`,
          });
        }
      }, clampedTimeout);

      child.stdout?.on('data', chunk => {
        const str = scrubOut(chunk.toString('utf8'));
        if (stdout.length < 160_000) stdout += str;
        emitSessionEvent(s.sessionId, { type: 'terminal_chunk', stream: 'stdout', text: str });
      });
      child.stderr?.on('data', chunk => {
        const str = scrubOut(chunk.toString('utf8'));
        if (stderr.length < 160_000) stderr += str;
        emitSessionEvent(s.sessionId, { type: 'terminal_chunk', stream: 'stderr', text: str });
      });
      child.on('error', err => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        const durationMs = Date.now() - startedAt;
        let rolledBack = false;
        if (preSnap.ok && rollbackOnFailure !== false) {
          const delta = listSnapshotChangedPaths(s.worktreeDir, preSnap);
          if (delta.changed) {
            const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
            rolledBack = Boolean(rb.restored);
          }
        }
        const msg = String(err?.message || 'Failed to spawn command');
        recordSessionFailure(s, {
          kind: 'exec_failure',
          target: execTarget,
          signature: `${cleanCmd}:${cleanArgs[0] || ''}:spawn_err`,
          message: msg,
          atMs: Date.now(),
        });
        emitSessionEvent(s.sessionId, { type: 'terminal_error', error: msg, rolledBack });
        resolve({ ok: false, stdout, stderr: stderr || msg, exitCode: 1, durationMs, rolledBack, error: msg });
      });
      child.on('close', code => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        const durationMs = Date.now() - startedAt;
        s.updatedAt = new Date().toISOString();
        const exitCode = Number(code ?? 0);
        let rolledBack = false;
        let admissionRejected = false;
        let admission = null;
        let tx = {
          snapshotted: preSnap.ok,
          backend: preSnap.mode,
          treeOid: preSnap.treeOid,
          changed: false,
          rolledBack: false,
          snapshotMs: preSnap.durationMs,
        };
        if (preSnap.ok) {
          const delta = listSnapshotChangedPaths(s.worktreeDir, preSnap);
          if (delta.changed) {
            tx.changed = true;
            tx.changedPaths = delta.paths.slice(0, 40);
            if (exitCode !== 0 && rollbackOnFailure !== false) {
              const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
              rolledBack = Boolean(rb.restored);
              tx.rolledBack = rolledBack;
              tx.reason = 'exec_nonzero_exit';
              tx.restoreMs = rb.durationMs;
              tx.removedPaths = rb.removedPaths;
            } else if (exitCode === 0 && admissionGate !== false) {
              const deltaCheck = checkChangedFilesDiagnosticsDelta(s.worktreeDir, preSnap, delta.paths);
              admission = deltaCheck;
              if (deltaCheck.regressed) {
                const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
                rolledBack = Boolean(rb.restored);
                admissionRejected = true;
                tx.rolledBack = rolledBack;
                tx.reason = 'exec_diagnostics_regression';
                tx.restoreMs = rb.durationMs;
                tx.removedPaths = rb.removedPaths;
              }
            }
          }
        }
        if (!rolledBack) {
          snapshotWorkspaceFiles(s, `exec:${cleanCmd}`);
          if (tx.changed || !isReadOnlyExecCommand(cleanCmd, cleanArgs)) {
            bumpWorktreeEpoch(s, `code_exec:${cleanCmd}`);
          } else {
            invalidateSessionCodeGraph(s.sessionId);
          }
        }
        const worktreeEpoch = Math.max(0, Number(s.worktreeEpoch) || 0);
        persistCodingState();
        const ok = exitCode === 0 && !admissionRejected;
        if (!ok) {
          recordSessionFailure(s, {
            kind: 'exec_failure',
            target: execTarget,
            signature: `${cleanCmd}:${cleanArgs[0] || ''}:${admissionRejected ? 'admission_rollback' : `exit_${exitCode}`}`,
            message: admissionRejected
              ? `Admission gate rolled back syntax regression: ${(admission?.regressions || []).map(r => `${r.path}: ${r.summary}`).join('; ')}`
              : String(stderr || stdout || `Exited with status ${exitCode}`),
            atMs: Date.now(),
          });
        } else {
          clearSessionFailures(s, 'exec_failure', execTarget);
        }
        emitSessionEvent(s.sessionId, {
          type: 'terminal_done',
          exitCode,
          durationMs,
          rolledBack,
          admissionRejected,
          worktreeEpoch,
          sandboxBackend: spawnSpec.backend,
          osIsolated: spawnSpec.osIsolated,
        });
        resolve({
          ok,
          stdout,
          stderr,
          exitCode,
          durationMs,
          rolledBack,
          admissionRejected,
          worktreeEpoch,
          ...(admission ? { admission } : {}),
          transaction: tx,
          sandboxBackend: spawnSpec.backend,
          osIsolated: spawnSpec.osIsolated,
          usedCompoundShell: spawnSpec.usedCompoundShell,
          permissionDecision: permEval.decision,
          matchedRule: permEval.matchedRule,
          mode: permEval.mode,
          ...(dbx.ok && dbx.checkpoint ? { checkpointId: dbx.checkpoint.id, checkpointMs: dbx.captureMs } : {}),
          ...(admissionRejected
            ? {
                error: `Admission gate rolled back exec "${cleanCmd}" (${admission.baselineErrors} -> ${admission.afterErrors} errors): ${admission.regressions.map(r => `${r.path}: ${r.summary}`).join('; ')}`,
              }
            : {}),
        });
      });
    });
  };

  // ========================================================================
  // Phase 6(1): Non-Blocking Background Tasks & Async MCP Tracking
  // Backed by server-jobs.mjs + WebSocket streaming + coordinator auto-wake
  // ========================================================================

  const emitBgEvent = (task, evt) => {
    if (!task || !evt) return;
    const payload = {
      ...evt,
      taskId: task.taskId,
      jobId: task.taskId,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId || '',
      kind: task.kind,
      ts: new Date().toISOString(),
    };
    if (task.sessionId) {
      emitSessionEvent(task.sessionId, payload);
    }
    if (typeof bgOnBroadcastFn === 'function') {
      try {
        bgOnBroadcastFn(payload);
      } catch (err) {
        console.warn('[server-coding] bg event broadcast failed:', String(err?.message || err));
      }
    }
  };

  const killChildProcessTree = (child, signal = 'SIGTERM') => {
    if (!child) return;
    try {
      if (process.platform !== 'win32' && Number.isInteger(child.pid) && child.pid > 0) {
        process.kill(-child.pid, signal);
        return;
      }
    } catch (err) {
      if (err?.code !== 'ESRCH') {
        console.warn('[server-coding] process group kill failed:', String(err?.message || err));
      }
    }
    try {
      child.kill(signal);
    } catch (err) {
      if (err?.code !== 'ESRCH') {
        console.warn('[server-coding] child kill failed:', String(err?.message || err));
      }
    }
  };

  const appendBgLog = (task, stream, scrubbedText) => {
    const chunk = String(scrubbedText || '');
    if (!chunk) return;
    const appendBounded = (prev, next) => {
      const combined = prev + next;
      if (combined.length <= MAX_BG_LOG_CHARS) return combined;
      task.truncated = true;
      return combined.slice(combined.length - MAX_BG_LOG_CHARS);
    };
    task.combinedLog = appendBounded(task.combinedLog || '', chunk);
    if (stream === 'stderr') {
      task.stderr = appendBounded(task.stderr || '', chunk);
    } else {
      task.stdout = appendBounded(task.stdout || '', chunk);
    }
    task.totalLogChars = Number(task.totalLogChars || 0) + chunk.length;
    task.updatedAt = new Date().toISOString();
    const store = resolveJobStore();
    if (store && typeof store.appendChunk === 'function') {
      try {
        store.appendChunk(task.taskId, chunk);
      } catch (err) {
        console.warn(`[server-coding] jobStore.appendChunk failed for ${task.taskId}:`, String(err?.message || err));
      }
    }
    emitBgEvent(task, {
      type: 'bg_task_log',
      stream: stream === 'stderr' ? 'stderr' : 'stdout',
      chunk,
      totalChars: task.totalLogChars,
    });
  };

  const pruneStaleBgTasks = () => {
    if (bgTasks.size <= 128) return;
    const entries = Array.from(bgTasks.entries())
      .filter(([, t]) => t.status !== 'running')
      .sort((a, b) => (a[1].updatedAt < b[1].updatedAt ? -1 : 1));
    while (bgTasks.size > 128 && entries.length > 0) {
      const [oldId] = entries.shift();
      bgTasks.delete(oldId);
    }
  };

  const serializeBgTask = (task) => {
    if (!task) return null;
    return {
      taskId: task.taskId,
      jobId: task.taskId,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId || '',
      kind: task.kind,
      status: task.status,
      label: task.label || '',
      command: task.command || '',
      args: Array.isArray(task.args) ? [...task.args] : [],
      serverId: task.serverId || '',
      toolName: task.toolName || '',
      exitCode: task.exitCode === undefined ? null : task.exitCode,
      durationMs: Number(task.durationMs || (task.status === 'running' ? Math.max(0, Date.now() - task.startedAtMs) : 0)),
      error: String(task.error || ''),
      logBytes: Number(task.totalLogChars || 0),
      truncated: Boolean(task.truncated),
      wakeOnComplete: Boolean(task.wakeOnComplete),
      wakeThreadId: String(task.wakeThreadId || ''),
      sandboxBackend: String(task.sandboxBackend || ''),
      osIsolated: Boolean(task.osIsolated),
      networkPolicy: String(task.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY),
      worktreeEpoch: task.worktreeEpoch === undefined ? null : Number(task.worktreeEpoch),
      startedAt: task.startedAt,
      updatedAt: task.updatedAt,
      finishedAt: task.finishedAt || '',
    };
  };

  const fireBgTaskCompleteWake = (task) => {
    if (!task || !task.wakeOnComplete || task.status === 'cancelled') return;
    if (typeof bgOnTaskCompleteFn !== 'function') return;
    const tail = String(task.combinedLog || '').slice(-1800);
    const payload = {
      taskId: task.taskId,
      jobId: task.taskId,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId || '',
      kind: task.kind,
      status: task.status,
      label: task.label || task.command || task.toolName || task.taskId,
      command: task.command || '',
      args: Array.isArray(task.args) ? [...task.args] : [],
      exitCode: task.exitCode === undefined ? null : task.exitCode,
      durationMs: Number(task.durationMs || 0),
      error: String(task.error || ''),
      logTail: tail,
      wakeThreadId: String(task.wakeThreadId || ''),
      actorUserId: String(task.actorUserId || ''),
      worktreeEpoch: task.worktreeEpoch === undefined ? null : Number(task.worktreeEpoch),
    };
    Promise.resolve()
      .then(() => bgOnTaskCompleteFn(payload))
      .catch(() => {});
  };

  const settleBgTask = (task, { status, exitCode = null, error = '' }) => {
    if (!task || task.settled) return;
    task.settled = true;
    if (task.timer) {
      clearTimeout(task.timer);
      task.timer = null;
    }
    if (task.killTimer) {
      clearTimeout(task.killTimer);
      task.killTimer = null;
    }
    const nowMs = Date.now();
    task.status = status;
    task.exitCode = exitCode;
    task.error = String(error || '').slice(0, 1200);
    task.durationMs = Math.max(0, nowMs - task.startedAtMs);
    task.finishedAt = new Date(nowMs).toISOString();
    task.updatedAt = task.finishedAt;
    task.child = null;
    task.abortController = null;

    const store = resolveJobStore();
    if (store) {
      try {
        if (typeof store.upsertTraceStep === 'function') {
          store.upsertTraceStep(task.taskId, {
            id: `bg_${task.taskId}_end`,
            type: task.kind,
            label: task.label || task.command || task.toolName || task.taskId,
            status: status === 'done' ? 'done' : 'error',
            summary: status === 'done'
              ? `Exited ${exitCode ?? 0} in ${task.durationMs}ms`
              : (task.error || `Exited ${exitCode ?? 1}`),
            durationMs: task.durationMs,
          });
        }
        if (status === 'done' && typeof store.finishJob === 'function') {
          store.finishJob(task.taskId, { model: task.label || task.command || task.toolName });
        } else if (status === 'cancelled' && typeof store.cancelJob === 'function') {
          store.cancelJob(task.taskId);
        } else if (typeof store.failJob === 'function') {
          store.failJob(task.taskId, task.error || `Task exited with status ${exitCode ?? 1}`);
        }
      } catch (err) {
        console.warn(`[server-coding] jobStore settle failed for ${task.taskId}:`, String(err?.message || err));
      }
    }

    const evtType = status === 'done'
      ? 'bg_task_completed'
      : status === 'cancelled'
        ? 'bg_task_stopped'
        : 'bg_task_failed';
    emitBgEvent(task, {
      type: evtType,
      status: task.status,
      exitCode: task.exitCode,
      durationMs: task.durationMs,
      error: task.error,
      label: task.label || '',
      worktreeEpoch: task.worktreeEpoch,
    });

    fireBgTaskCompleteWake(task);
  };

  const countRunningBgTasksForWorkspace = (workspaceId) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    let count = 0;
    for (const t of bgTasks.values()) {
      if (t.workspaceId === cleanWs && t.status === 'running') count += 1;
    }
    return count;
  };

  const createBgTaskId = ({ kind, workspaceId, actorUserId, primaryModel }) => {
    const store = resolveJobStore();
    if (store && typeof store.createJob === 'function') {
      try {
        const created = store.createJob({
          kind,
          workspaceId,
          actorUserId,
          primaryModel: String(primaryModel || kind).slice(0, 80),
          status: 'running',
        });
        if (created?.jobId) return String(created.jobId);
      } catch (err) {
        console.warn('[server-coding] createBgTaskId job store registration failed:', String(err?.message || err));
      }
    }
    return `bg_${crypto.randomBytes(6).toString('hex')}`;
  };

  const execBgInSession = async ({
    workspaceId = 'default',
    sessionId = '',
    command = '',
    args = [],
    cwd = '',
    timeoutMs = 120_000,
    approved = false,
    commandLine = '',
    label = '',
    wakeOnComplete = true,
    wakeThreadId = '',
    actorUserId = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cleanWs = normalizeWorkspaceId(workspaceId);

    if (countRunningBgTasksForWorkspace(cleanWs) >= MAX_BG_TASKS_PER_WS) {
      return {
        ok: false,
        status: 429,
        error: `Background task limit reached (${MAX_BG_TASKS_PER_WS} active tasks for workspace). Wait for a task to finish or stop one with code_task_stop.`,
      };
    }

    const rawCommandLine = String(commandLine || '').trim();
    const cleanCmd = path.basename(String(command || '').trim());
    const cleanArgs = (Array.isArray(args) ? args : []).map(a => String(a ?? '')).slice(0, 80);
    const effectiveCmdLine = String(rawCommandLine || [cleanCmd, ...cleanArgs].filter(Boolean).join(' ')).trim();

    const policy = getWorkspacePermissionPolicy(cleanWs);
    const sandboxCaps = getDetectedSandboxCaps();
    const isKernelOrContainerSandboxed = Boolean(
      policy.sandboxEnabled &&
      (sandboxCaps.backend === 'bwrap' || sandboxCaps.backend === 'docker' || sandboxCaps.backend === 'sandbox-exec')
    );
    const canUseCompoundShell =
      Boolean(policy.allowCompoundShellInSandbox !== false) &&
      isKernelOrContainerSandboxed;
    const isShellCmd = SHELL_BINARY_RE.test(cleanCmd);
    const useCompoundShell = Boolean(
      canUseCompoundShell &&
      effectiveCmdLine &&
      (isShellCmd || !cleanCmd || (rawCommandLine && COMPOUND_SHELL_SYNTAX_RE.test(rawCommandLine)))
    );

    const hardBlock = detectHardBlockedCommand(effectiveCmdLine);
    if (hardBlock.blocked) {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: 'HARD_BLOCK',
        hardBlocked: true,
        sandboxBackend: sandboxCaps.backend,
        error: hardBlock.reason,
      };
    }

    if (!effectiveCmdLine) {
      return {
        ok: false,
        status: 400,
        sandboxBackend: sandboxCaps.backend,
        error: 'Command is required for background coding session execution.',
      };
    }

    if (!isKernelOrContainerSandboxed && (!cleanCmd || !ALLOWED_CODING_COMMANDS.has(cleanCmd))) {
      return {
        ok: false,
        status: 400,
        sandboxBackend: sandboxCaps.backend,
        error: `Command "${cleanCmd || '(empty)'}" requires an OS/container sandbox (bwrap, Docker, or sandbox-exec) because no sandbox backend is active. Fallback allowlist: ${Array.from(ALLOWED_CODING_COMMANDS).join(', ')}`,
      };
    }

    const permEval = evaluateExecutionPermission(policy, {
      toolName: 'code_exec',
      subject: effectiveCmdLine,
      commandLine: effectiveCmdLine,
      sandboxed: Boolean(policy.sandboxEnabled && sandboxCaps.osIsolated),
    });

    if (permEval.decision === 'deny') {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: permEval.matchedRule,
        hardBlocked: permEval.hardBlocked,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        error: permEval.reason,
      };
    }

    if (permEval.decision === 'ask' && !approved) {
      return {
        ok: false,
        status: 409,
        requiresApproval: true,
        permissionDecision: 'ask',
        matchedRule: permEval.matchedRule,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        commandLine: effectiveCmdLine,
        error: permEval.reason,
      };
    }

    let execCwd = s.worktreeDir;
    if (cwd) {
      try {
        execCwd = resolveInsideDir(s.worktreeDir, cwd, { allowRoot: true }).absPath;
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid cwd') };
      }
    }

    const homeDir = os.homedir();
    const existingCredPaths = SANDBOX_DENIED_CREDENTIAL_SUBPATHS
      .map(rel => path.join(homeDir, rel))
      .filter(p => {
        try { return fs.existsSync(p); } catch { return false; }
      });

    const egressInfo = buildAllowlistedEgressEnv({
      networkIsolated: Boolean(policy.networkIsolated),
      allowlistedDomains: Array.isArray(policy.egressAllowlist) ? policy.egressAllowlist : [],
      egressProxyUrl: typeof egressProxy?.getProxyEnv === 'function'
        ? (egressProxy.getProxyEnv()?.HTTPS_PROXY || egressProxy.getProxyEnv()?.HTTP_PROXY || '')
        : '',
      caCertPath: typeof egressProxy?.getCaCertPath === 'function' ? String(egressProxy.getCaCertPath() || '') : '',
    });

    const spawnSpec = buildSandboxedSpawnSpec({
      backend: policy.sandboxEnabled ? sandboxCaps.backend : 'constrained_exec',
      worktreeDir: s.worktreeDir,
      execCwd,
      command: cleanCmd || 'sh',
      args: cleanArgs,
      homeDir,
      existingCredPaths,
      networkIsolated: Boolean(policy.networkIsolated),
      allowLocalPorts: Array.isArray(policy.allowLocalPorts) ? policy.allowLocalPorts : [],
      allowCompoundShell: useCompoundShell,
      compoundCommandLine: effectiveCmdLine,
      egressProxyUrl: egressInfo.proxyActive ? (egressInfo.env.HTTPS_PROXY || '') : '',
      egressCaCertPath: egressInfo.proxyActive ? (egressInfo.env.SSL_CERT_FILE || '') : '',
      allowlistedDomains: egressInfo.allowlistedDomains,
      dockerImage: resolveSandboxDockerImage(),
    });

    const clampedTimeout = Math.max(1000, Math.min(1_800_000, Number(timeoutMs) || 120_000));
    const safeEnv = sanitizeSandboxEnv(process.env, {
      egressEnv: egressInfo.env,
      networkPolicy: egressInfo.networkPolicy,
    });
    const redactionSecrets = collectKnownConnectorSecrets(cleanWs);
    const scrubOut = text => redactBrokeredSecretsFromOutput(text, redactionSecrets);

    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const taskLabel = String(label || effectiveCmdLine).trim().slice(0, 120);
    const taskId = createBgTaskId({
      kind: 'code_exec_bg',
      workspaceId: cleanWs,
      actorUserId: String(actorUserId || ''),
      primaryModel: taskLabel,
    });

    const task = {
      taskId,
      workspaceId: cleanWs,
      sessionId: s.sessionId,
      kind: 'code_exec_bg',
      status: 'running',
      label: taskLabel,
      command: cleanCmd,
      args: cleanArgs,
      serverId: '',
      toolName: '',
      exitCode: null,
      error: '',
      stdout: '',
      stderr: '',
      combinedLog: '',
      totalLogChars: 0,
      truncated: false,
      wakeOnComplete: wakeOnComplete !== false,
      wakeThreadId: String(wakeThreadId || '').trim().slice(0, 120),
      actorUserId: String(actorUserId || '').trim().slice(0, 80),
      sandboxBackend: spawnSpec.backend,
      osIsolated: Boolean(spawnSpec.osIsolated),
      networkPolicy: spawnSpec.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      startedAtMs,
      startedAt,
      updatedAt: startedAt,
      finishedAt: '',
      durationMs: 0,
      settled: false,
      child: null,
      abortController: null,
      timer: null,
      killTimer: null,
    };

    pruneStaleBgTasks();
    bgTasks.set(taskId, task);

    const store = resolveJobStore();
    if (store && typeof store.upsertTraceStep === 'function') {
      try {
        store.upsertTraceStep(taskId, {
          id: `bg_${taskId}_start`,
          type: 'code_exec_bg',
          label: taskLabel,
          status: 'running',
          summary: `Started "${effectiveCmdLine}"`,
        });
      } catch (err) {
        console.warn(`[server-coding] bg task start trace step failed for ${taskId}:`, String(err?.message || err));
      }
    }

    emitBgEvent(task, {
      type: 'bg_task_started',
      status: 'running',
      label: taskLabel,
      command: cleanCmd,
      args: cleanArgs,
      sandboxBackend: spawnSpec.backend,
      networkPolicy: task.networkPolicy,
    });

    let child;
    try {
      child = spawn(spawnSpec.spawnCommand, spawnSpec.spawnArgs, {
        cwd: execCwd,
        shell: false,
        detached: process.platform !== 'win32',
        env: safeEnv,
      });
    } catch (err) {
      const msg = scrubOut(String(err?.message || 'Failed to spawn background command'));
      settleBgTask(task, { status: 'error', exitCode: 1, error: msg });
      return {
        ok: false,
        status: 500,
        taskId,
        jobId: taskId,
        sessionId: s.sessionId,
        error: msg,
      };
    }

    task.child = child;
    task.timer = setTimeout(() => {
      if (task.settled) return;
      killChildProcessTree(child, 'SIGTERM');
      task.killTimer = setTimeout(() => killChildProcessTree(child, 'SIGKILL'), 2000);
      task.killTimer.unref?.();
      settleBgTask(task, {
        status: 'error',
        exitCode: 124,
        error: `Background command timed out after ${clampedTimeout}ms.`,
      });
    }, clampedTimeout);
    task.timer.unref?.();

    child.stdout?.on('data', chunk => {
      if (task.settled) return;
      appendBgLog(task, 'stdout', scrubOut(chunk.toString('utf8')));
    });
    child.stderr?.on('data', chunk => {
      if (task.settled) return;
      appendBgLog(task, 'stderr', scrubOut(chunk.toString('utf8')));
    });
    child.on('error', err => {
      if (task.settled) return;
      const msg = scrubOut(String(err?.message || 'Background process error'));
      appendBgLog(task, 'stderr', `${msg}\n`);
      settleBgTask(task, { status: 'error', exitCode: 1, error: msg });
    });
    child.on('close', code => {
      if (task.settled) return;
      const exitCode = Number(code ?? 0);
      try {
        if (!isReadOnlyExecCommand(cleanCmd, cleanArgs)) {
          bumpWorktreeEpoch(s, `code_exec_bg:${cleanCmd}`);
          task.worktreeEpoch = Math.max(0, Number(s.worktreeEpoch) || 0);
          persistCodingState();
        } else {
          invalidateSessionCodeGraph(s.sessionId);
        }
      } catch (err) {
        console.warn('[server-coding] bg task post-exit worktree sync failed:', String(err?.message || err));
      }
      settleBgTask(task, {
        status: exitCode === 0 ? 'done' : 'error',
        exitCode,
        error: exitCode === 0 ? '' : `Command exited with status ${exitCode}.`,
      });
    });

    return {
      ok: true,
      status: 202,
      taskId,
      jobId: taskId,
      sessionId: s.sessionId,
      taskStatus: 'running',
      label: taskLabel,
      command: cleanCmd,
      args: cleanArgs,
      sandboxBackend: spawnSpec.backend,
      osIsolated: Boolean(spawnSpec.osIsolated),
      networkPolicy: task.networkPolicy,
      wakeOnComplete: task.wakeOnComplete,
      startedAt,
      timeoutMs: clampedTimeout,
    };
  };

  const trackAsyncMcpTask = ({
    workspaceId = 'default',
    sessionId = '',
    serverId = '',
    toolName = '',
    label = '',
    promise = null,
    abortController = null,
    wakeOnComplete = true,
    wakeThreadId = '',
    actorUserId = '',
    timeoutMs = 300_000,
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const taskLabel = String(label || `${serverId}:${toolName}` || 'async_mcp').trim().slice(0, 120);
    const taskId = createBgTaskId({
      kind: 'async_mcp',
      workspaceId: cleanWs,
      actorUserId: String(actorUserId || ''),
      primaryModel: taskLabel,
    });
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const redactionSecrets = collectKnownConnectorSecrets(cleanWs);
    const scrubOut = text => redactBrokeredSecretsFromOutput(text, redactionSecrets);

    const task = {
      taskId,
      workspaceId: cleanWs,
      sessionId: String(sessionId || '').trim(),
      kind: 'async_mcp',
      status: 'running',
      label: taskLabel,
      command: '',
      args: [],
      serverId: String(serverId || '').slice(0, 80),
      toolName: String(toolName || '').slice(0, 120),
      exitCode: null,
      error: '',
      stdout: '',
      stderr: '',
      combinedLog: '',
      totalLogChars: 0,
      truncated: false,
      wakeOnComplete: wakeOnComplete !== false,
      wakeThreadId: String(wakeThreadId || '').trim().slice(0, 120),
      actorUserId: String(actorUserId || '').trim().slice(0, 80),
      sandboxBackend: 'mcp_async',
      osIsolated: false,
      networkPolicy: 'brokered_mcp',
      worktreeEpoch: null,
      startedAtMs,
      startedAt,
      updatedAt: startedAt,
      finishedAt: '',
      durationMs: 0,
      settled: false,
      child: null,
      abortController: abortController || null,
      timer: null,
      killTimer: null,
    };

    pruneStaleBgTasks();
    bgTasks.set(taskId, task);
    emitBgEvent(task, {
      type: 'bg_task_started',
      status: 'running',
      label: taskLabel,
      serverId: task.serverId,
      toolName: task.toolName,
    });

    const clampedTimeout = Math.max(1000, Math.min(1_800_000, Number(timeoutMs) || 300_000));
    task.timer = setTimeout(() => {
      if (task.settled) return;
      try {
        task.abortController?.abort(new Error('Async MCP task timed out'));
      } catch (err) {
        console.warn(`[server-coding] async MCP abort on timeout failed for ${task.taskId}:`, String(err?.message || err));
      }
      settleBgTask(task, { status: 'error', exitCode: 124, error: `Async MCP task timed out after ${clampedTimeout}ms.` });
    }, clampedTimeout);
    task.timer.unref?.();

    if (promise && typeof promise.then === 'function') {
      Promise.resolve(promise)
        .then(result => {
          if (task.settled) return;
          const summaryText = typeof result === 'string'
            ? result
            : JSON.stringify(result ?? { ok: true }, null, 2);
          appendBgLog(task, 'stdout', scrubOut(summaryText));
          settleBgTask(task, { status: 'done', exitCode: 0, error: '' });
        })
        .catch(err => {
          if (task.settled) return;
          const msg = scrubOut(String(err?.message || err || 'Async MCP task failed.'));
          appendBgLog(task, 'stderr', `${msg}\n`);
          settleBgTask(task, { status: 'error', exitCode: 1, error: msg });
        });
    }

    return {
      ok: true,
      status: 202,
      taskId,
      jobId: taskId,
      task: serializeBgTask(task),
    };
  };

  const getBackgroundTaskStatus = ({
    workspaceId = 'default',
    taskId = '',
    sessionId = '',
    status = '',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const cleanTid = String(taskId || '').trim();
    if (cleanTid) {
      if (!BG_TASK_ID_RE.test(cleanTid)) {
        return { ok: false, status: 400, error: 'Invalid taskId format.' };
      }
      const live = bgTasks.get(cleanTid);
      if (live) {
        if (live.workspaceId !== cleanWs) {
          return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
        }
        return { ok: true, task: serializeBgTask(live) };
      }
      const store = resolveJobStore();
      const persisted = store && typeof store.getJob === 'function' ? store.getJob(cleanTid) : null;
      if (persisted && (persisted.kind === 'code_exec_bg' || persisted.kind === 'async_mcp')) {
        if (normalizeWorkspaceId(persisted.workspaceId) !== cleanWs) {
          return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
        }
        return {
          ok: true,
          task: {
            taskId: persisted.jobId,
            jobId: persisted.jobId,
            workspaceId: persisted.workspaceId,
            sessionId: '',
            kind: persisted.kind,
            status: persisted.status,
            label: persisted.modelUsed || persisted.kind,
            command: persisted.modelUsed || '',
            args: [],
            exitCode: persisted.status === 'done' ? 0 : (persisted.status === 'error' ? 1 : null),
            durationMs: 0,
            error: String(persisted.error || ''),
            logBytes: String(persisted.text || '').length,
            truncated: false,
            wakeOnComplete: false,
            wakeThreadId: '',
            sandboxBackend: '',
            osIsolated: false,
            networkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
            worktreeEpoch: null,
            startedAt: persisted.createdAt,
            updatedAt: persisted.updatedAt,
            finishedAt: persisted.status === 'running' ? '' : persisted.updatedAt,
          },
        };
      }
      return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
    }

    const cleanSid = String(sessionId || '').trim();
    const cleanStatus = String(status || '').trim().toLowerCase();
    const seen = new Set();
    const tasks = [];
    for (const t of bgTasks.values()) {
      if (t.workspaceId !== cleanWs) continue;
      if (cleanSid && t.sessionId !== cleanSid) continue;
      if (cleanStatus && t.status !== cleanStatus) continue;
      seen.add(t.taskId);
      tasks.push(serializeBgTask(t));
    }
    const store = resolveJobStore();
    if (store && typeof store.listJobs === 'function' && !cleanSid) {
      try {
        const persisted = store.listJobs([], { workspaceId: cleanWs });
        for (const j of persisted) {
          if (seen.has(j.jobId)) continue;
          if (j.kind !== 'code_exec_bg' && j.kind !== 'async_mcp') continue;
          if (cleanStatus && j.status !== cleanStatus) continue;
          tasks.push({
            taskId: j.jobId,
            jobId: j.jobId,
            workspaceId: j.workspaceId,
            sessionId: '',
            kind: j.kind,
            status: j.status,
            label: j.modelUsed || j.kind,
            command: j.modelUsed || '',
            args: [],
            exitCode: j.status === 'done' ? 0 : (j.status === 'error' ? 1 : null),
            durationMs: 0,
            error: String(j.error || ''),
            logBytes: Number(j.textLength || 0),
            truncated: false,
            wakeOnComplete: false,
            wakeThreadId: '',
            sandboxBackend: '',
            osIsolated: false,
            networkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
            worktreeEpoch: null,
            startedAt: j.createdAt,
            updatedAt: j.updatedAt,
            finishedAt: j.status === 'running' ? '' : j.updatedAt,
          });
        }
      } catch (err) {
        console.warn('[server-coding] jobStore list hydrate failed:', String(err?.message || err));
      }
    }
    tasks.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return {
      ok: true,
      tasks,
      runningCount: tasks.filter(t => t.status === 'running').length,
      totalCount: tasks.length,
    };
  };

  const getBackgroundTaskLogs = ({
    workspaceId = 'default',
    taskId = '',
    offset = 0,
    tailLines = 0,
    maxChars = 8000,
    stream = 'all',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const cleanTid = String(taskId || '').trim();
    if (!cleanTid || !BG_TASK_ID_RE.test(cleanTid)) {
      return { ok: false, status: 400, error: 'Valid taskId is required.' };
    }
    const clampedMax = Math.max(1, Math.min(64_000, Number(maxChars) || 8000));
    const cleanStream = ['stdout', 'stderr', 'all'].includes(String(stream || '').toLowerCase())
      ? String(stream).toLowerCase()
      : 'all';

    let rawLog = '';
    let taskStatus = '';
    let exitCode = null;
    let truncatedBuffer = false;
    const live = bgTasks.get(cleanTid);
    if (live) {
      if (live.workspaceId !== cleanWs) {
        return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
      }
      rawLog = cleanStream === 'stdout' ? live.stdout : cleanStream === 'stderr' ? live.stderr : live.combinedLog;
      taskStatus = live.status;
      exitCode = live.exitCode;
      truncatedBuffer = Boolean(live.truncated);
    } else {
      const store = resolveJobStore();
      const persisted = store && typeof store.getJob === 'function' ? store.getJob(cleanTid) : null;
      if (!persisted || (persisted.kind !== 'code_exec_bg' && persisted.kind !== 'async_mcp')) {
        return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
      }
      if (normalizeWorkspaceId(persisted.workspaceId) !== cleanWs) {
        return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
      }
      rawLog = String(persisted.text || '');
      taskStatus = persisted.status;
      exitCode = persisted.status === 'done' ? 0 : (persisted.status === 'error' ? 1 : null);
    }

    let sliced = '';
    let nextOffset = rawLog.length;
    const tail = Math.max(0, Math.floor(Number(tailLines) || 0));
    if (tail > 0) {
      const lines = rawLog.split('\n');
      sliced = lines.slice(-tail).join('\n');
      if (sliced.length > clampedMax) sliced = sliced.slice(sliced.length - clampedMax);
    } else {
      const start = Math.max(0, Math.min(rawLog.length, Math.floor(Number(offset) || 0)));
      sliced = rawLog.slice(start, start + clampedMax);
      nextOffset = start + sliced.length;
    }

    return {
      ok: true,
      taskId: cleanTid,
      status: taskStatus,
      exitCode,
      stream: cleanStream,
      logs: sliced,
      nextOffset,
      totalChars: rawLog.length,
      hasMore: nextOffset < rawLog.length,
      truncatedBuffer,
    };
  };

  const stopBackgroundTask = ({
    workspaceId = 'default',
    taskId = '',
    reason = 'Stopped by user.',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const cleanTid = String(taskId || '').trim();
    if (!cleanTid || !BG_TASK_ID_RE.test(cleanTid)) {
      return { ok: false, status: 400, error: 'Valid taskId is required.' };
    }
    const task = bgTasks.get(cleanTid);
    if (!task) {
      const store = resolveJobStore();
      const persisted = store && typeof store.getJob === 'function' ? store.getJob(cleanTid) : null;
      if (persisted && (persisted.kind === 'code_exec_bg' || persisted.kind === 'async_mcp') && normalizeWorkspaceId(persisted.workspaceId) === cleanWs) {
        if (persisted.status === 'running' && typeof store.cancelJob === 'function') {
          store.cancelJob(cleanTid);
        }
        return { ok: true, taskId: cleanTid, status: 'cancelled', alreadyStopped: persisted.status !== 'running' };
      }
      return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
    }
    if (task.workspaceId !== cleanWs) {
      return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
    }
    if (task.settled || task.status !== 'running') {
      return { ok: true, taskId: cleanTid, status: task.status, alreadyStopped: true, task: serializeBgTask(task) };
    }
    const child = task.child;
    const ac = task.abortController;
    settleBgTask(task, {
      status: 'cancelled',
      exitCode: null,
      error: String(reason || 'Stopped by user.').slice(0, 240),
    });
    if (ac) {
      try {
        ac.abort(new Error('Cancelled by user'));
      } catch (err) {
        console.warn('[server-coding] cancel bg task abort failed:', String(err?.message || err));
      }
    }
    if (child) {
      killChildProcessTree(child, 'SIGTERM');
      const forceTimer = setTimeout(() => killChildProcessTree(child, 'SIGKILL'), 1500);
      forceTimer.unref?.();
    }
    return {
      ok: true,
      taskId: cleanTid,
      status: 'cancelled',
      alreadyStopped: false,
      task: serializeBgTask(task),
    };
  };

  const getDiff = async ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    snapshotWorkspaceFiles(s, 'diff_check');

    const numRes = runGitSync(s.worktreeDir, ['diff', '--numstat', s.baseRef || 'HEAD']);
    const patchRes = runGitSync(s.worktreeDir, ['diff', s.baseRef || 'HEAD']);
    const parsed = parseNumstatDiff(numRes.stdout);

    // Also include modified files from FeAVL if untracked by git
    const statusRes = runGitSync(s.worktreeDir, ['status', '--short']);
    const untracked = String(statusRes.stdout || '')
      .split(/\r?\n/)
      .filter(l => l.startsWith('?? '))
      .map(l => l.slice(3).trim())
      .filter(Boolean);
    const untrackedPatches = [];
    for (const uPath of untracked) {
      if (!parsed.files.some(f => f.path === uPath)) {
        let content = '';
        let lines = 0;
        try {
          const absUntracked = path.join(s.worktreeDir, uPath);
          if (fs.existsSync(absUntracked) && fs.statSync(absUntracked).isFile()) {
            content = fs.readFileSync(absUntracked, 'utf8');
            lines = content ? content.split(/\r?\n/).length : 0;
          }
        } catch (err) {
          console.warn(`[server-coding] getDiff untracked read failed for ${uPath}:`, String(err?.message || err));
        }
        parsed.files.push({ path: uPath, additions: lines, deletions: 0, untracked: true });
        parsed.totalFiles += 1;
        parsed.totalAdditions += lines;
        if (content && untrackedPatches.length < 10) {
          const addedLines = content.split(/\r?\n/).slice(0, 80).map(l => `+${l}`).join('\n');
          untrackedPatches.push(`diff --git a/${uPath} b/${uPath}\nnew file\n--- /dev/null\n+++ b/${uPath}\n@@ -0,0 +1,${Math.min(lines, 80)} @@\n${addedLines}`);
        }
      }
    }

    if (!s.modifiedFiles) s.modifiedFiles = new Set();
    const prevModSize = s.modifiedFiles.size;
    for (const f of parsed.files) {
      if (f?.path) s.modifiedFiles.add(f.path);
    }
    if (s.modifiedFiles.size !== prevModSize) {
      persistCodingState();
    }
    const rawFullPatch = [patchRes.stdout, ...untrackedPatches].filter(Boolean).join('\n');
    const patchInfo = truncatePatchWithNotice(rawFullPatch, DEFAULT_MAX_PATCH_BYTES);
    const out = {
      ok: true,
      sessionId: s.sessionId,
      branch: s.branch,
      totalFiles: parsed.totalFiles,
      totalAdditions: parsed.totalAdditions,
      totalDeletions: parsed.totalDeletions,
      files: parsed.files,
      patch: patchInfo.patch,
      patchTruncated: patchInfo.patchTruncated,
      originalPatchBytes: patchInfo.originalPatchBytes,
      maxPatchBytes: patchInfo.maxPatchBytes,
    };
    emitSessionEvent(s.sessionId, { type: 'diff', ...out });
    return out;
  };

  const diffSessionFileVersions = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    fromVersion = 'base',
    toVersion = 'latest',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    try {
      const { relPath: cleanRel } = resolveInsideDir(s.worktreeDir, relPath);
      snapshotWorkspaceFiles(s, 'history_check');
      const diff = s.history.diffVersions(cleanRel, fromVersion, toVersion);
      if (!diff.ok) return { ...diff, status: 404 };
      return { ...diff, sessionId: s.sessionId };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Diff failed') };
    }
  };

  const getFileHistory = ({ workspaceId = 'default', sessionId = '', path: relPath = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    snapshotWorkspaceFiles(s, 'history_check');
    if (relPath) {
      try {
        const { relPath: cleanRel } = resolveInsideDir(s.worktreeDir, relPath);
        const versions = s.history.listVersions(cleanRel);
        return { ok: true, sessionId: s.sessionId, path: cleanRel, versions };
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'History lookup failed') };
      }
    }
    const keys = s.history.listDocKeys();
    return {
      ok: true,
      sessionId: s.sessionId,
      files: keys.map(k => ({ path: k, versions: s.history.listVersions(k) })),
      stats: s.history.getStats(),
    };
  };

  const rollbackSessionFile = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    version = 'base',
    expectedEpoch = undefined,
    agentName = '',
    leaseOwner = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      const actorOwner = String(leaseOwner || agentName || '').trim();
      const { board: leaseBoard } = getOrCreateTeamBoard(workspaceId);
      const leaseChk = evaluateWriteLeaseConflict(leaseBoard.leases || [], {
        owner: actorOwner,
        path: cleanRel,
      });
      if (!leaseChk.allowed) {
        return {
          ok: false,
          status: 409,
          leaseConflict: true,
          lease: leaseChk.conflict,
          error: leaseChk.reason,
        };
      }
      let resolvedVersion = version;
      if (String(version || '').trim().toLowerCase() === 'previous') {
        const versions = s.history.listVersions(cleanRel);
        resolvedVersion = versions.length >= 2 ? String(versions[versions.length - 2].version) : 'base';
      }
      const targetContent = s.history.getVersionContent(cleanRel, resolvedVersion);
      if (targetContent === null) {
        return { ok: false, status: 404, error: `No version "${resolvedVersion}" found for "${cleanRel}".` };
      }
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, targetContent, 'utf8');
      const rev = s.history.commitVersion(cleanRel, targetContent, {
        source: 'rollback',
        reason: `Rolled back to version ${resolvedVersion}`,
      });
      s.updatedAt = new Date().toISOString();
      if (!Array.isArray(s.rejectedPatches)) s.rejectedPatches = [];
      s.rejectedPatches.push(`Rolled back ${cleanRel} to version ${resolvedVersion}`);
      if (s.rejectedPatches.length > 20) s.rejectedPatches = s.rejectedPatches.slice(-20);
      const worktreeEpoch = bumpWorktreeEpoch(s, 'code_rollback');
      persistCodingState();
      emitSessionEvent(s.sessionId, {
        type: 'file_changed',
        sessionId: s.sessionId,
        path: cleanRel,
        op: 'rollback',
        worktreeEpoch,
      });
      return { ok: true, sessionId: s.sessionId, path: cleanRel, restoredVersion: resolvedVersion, revision: rev, worktreeEpoch };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Rollback failed') };
    }
  };

  const runDiagnostics = async ({ workspaceId = 'default', sessionId = '', relPath = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const diagnostics = [];

    let targets = [];
    if (relPath) {
      try {
        const res = resolveInsideDir(s.worktreeDir, relPath);
        if (fs.existsSync(res.absPath)) targets = [res.relPath];
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid diagnostics path') };
      }
    } else {
      const statusOut = runGitSync(s.worktreeDir, ['status', '--short']);
      targets = String(statusOut.stdout || '')
        .split(/\r?\n/)
        .map(l => l.slice(3).trim())
        .filter(Boolean)
        .slice(0, 30);
    }

    let usedTsc = false;
    const tsTargets = targets.filter(t => /\.(ts|tsx)$/i.test(t));
    const tscBin = resolveTscBinary(s.worktreeDir);
    if (tscBin && (tsTargets.length > 0 || (!relPath && fs.existsSync(path.join(s.worktreeDir, 'tsconfig.json'))))) {
      usedTsc = true;
      const hasTsconfig = fs.existsSync(path.join(s.worktreeDir, 'tsconfig.json'));
      const tscArgs = hasTsconfig
        ? ['--noEmit', '--pretty', 'false']
        : ['--noEmit', '--pretty', 'false', '--target', 'ES2022', '--moduleResolution', 'bundler', ...tsTargets.slice(0, 10)];
      const tscRun = spawnSync(tscBin, tscArgs, {
        cwd: s.worktreeDir,
        encoding: 'utf8',
        timeout: 25_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const parsedTsc = parseTscOutputLines(`${tscRun.stdout || ''}\n${tscRun.stderr || ''}`, s.worktreeDir);
      for (const item of parsedTsc) {
        if (relPath && item.path !== relPath && !item.path.endsWith(`/${relPath}`)) continue;
        diagnostics.push(item);
        if (diagnostics.length >= 40) break;
      }
    }

    for (const fileRel of targets) {
      const abs = path.join(s.worktreeDir, fileRel);
      if (!fs.existsSync(abs)) continue;
      if (/\.(js|mjs|cjs)$/i.test(fileRel)) {
        const check = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8', timeout: 8000 });
        if (check.status !== 0) {
          diagnostics.push({
            path: fileRel,
            severity: 'error',
            engine: 'node --check',
            message: String(check.stderr || check.stdout || 'Syntax check failed').trim().slice(0, 600),
          });
        }
      } else if (/\.py$/i.test(fileRel)) {
        const pyCheck = spawnSync('python3', ['-m', 'py_compile', abs], { encoding: 'utf8', timeout: 8000 });
        if (pyCheck.status !== 0) {
          diagnostics.push({
            path: fileRel,
            severity: 'error',
            engine: 'py_compile',
            message: String(pyCheck.stderr || pyCheck.stdout || 'Python syntax check failed').trim().slice(0, 600),
          });
        }
      } else if (/\.json$/i.test(fileRel)) {
        try {
          JSON.parse(fs.readFileSync(abs, 'utf8'));
        } catch (jsonErr) {
          diagnostics.push({
            path: fileRel,
            severity: 'error',
            engine: 'json',
            message: String(jsonErr?.message || 'Invalid JSON').slice(0, 300),
          });
        }
      }
    }

    const errorCount = diagnostics.filter(d => d.severity === 'error').length;
    const warningCount = diagnostics.filter(d => d.severity === 'warning').length;
    if (errorCount > 0) {
      for (const d of diagnostics.filter(x => x.severity === 'error').slice(0, 3)) {
        recordSessionFailure(s, {
          kind: 'diagnostics',
          target: d.path || relPath || 'workspace',
          signature: `${d.engine || 'diag'}:${d.path || ''}:${String(d.message || '').slice(0, 48)}`,
          message: d.message || 'Diagnostic check failed',
          atMs: Date.now(),
        });
      }
    } else {
      clearSessionFailures(s, 'diagnostics', relPath || '');
    }
    const out = {
      ok: true,
      sessionId: s.sessionId,
      engine: usedTsc ? 'tsc+node/python/json' : 'node/python/json-syntax',
      checkedFiles: targets.length,
      errorCount,
      warningCount,
      diagnostics,
    };
    s.lastDiagnostics = {
      errorCount,
      warningCount,
      checkedFiles: targets.length,
      checkedAt: new Date().toISOString(),
    };
    persistCodingState();
    emitSessionEvent(s.sessionId, { type: 'diagnostics', ...out });
    return out;
  };

  const collectSessionDiffContext = (s) => {
    const changedSet = new Set();
    let hasHead = false;
    try {
      const headRes = runGitSync(s.worktreeDir, ['rev-parse', '--verify', 'HEAD']);
      hasHead = Boolean(headRes.ok);
    } catch (err) {
      console.warn('[server-coding] git rev-parse HEAD failed:', String(err?.message || err));
    }
    if (!hasHead) {
      for (const rel of s.modifiedFiles || []) {
        if (rel) changedSet.add(rel);
      }
    }
    const diffNamesRes = runGitSync(s.worktreeDir, hasHead ? ['diff', '--name-only', 'HEAD'] : ['diff', '--name-only']);
    if (diffNamesRes.ok && diffNamesRes.stdout) {
      for (const line of diffNamesRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) changedSet.add(trimmed);
      }
    }
    const untrackedRes = runGitSync(s.worktreeDir, ['ls-files', '--others', '--exclude-standard']);
    const untrackedFiles = [];
    if (untrackedRes.ok && untrackedRes.stdout) {
      for (const line of untrackedRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) {
          changedSet.add(trimmed);
          untrackedFiles.push(trimmed);
        }
      }
    }
    const diffRes = runGitSync(s.worktreeDir, hasHead ? ['diff', 'HEAD'] : ['diff']);
    const parts = [];
    if (diffRes.ok && diffRes.stdout) {
      parts.push(diffRes.stdout.slice(0, 128 * 1024));
    }
    let realRoot = '';
    try {
      realRoot = fs.realpathSync(s.worktreeDir);
    } catch (err) {
      console.warn('[server-coding] worktree realpathSync failed:', String(err?.message || err));
    }
    let extraBytes = 0;
    const maxExtraBytes = 64 * 1024;
    if (realRoot && untrackedFiles.length > 0) {
      for (const rel of untrackedFiles.slice(0, 25)) {
        if (extraBytes >= maxExtraBytes) break;
        try {
          const full = path.join(realRoot, rel);
          if (!fs.existsSync(full)) continue;
          const lst = fs.lstatSync(full);
          if (lst.isSymbolicLink() || !lst.isFile() || lst.size > 32 * 1024) continue;
          const realFile = fs.realpathSync(full);
          if (realFile !== realRoot && !realFile.startsWith(realRoot + path.sep)) continue;
          const raw = fs.readFileSync(realFile, 'utf8');
          if (raw.includes('\0')) continue;
          const added = raw.split(/\r?\n/).map(l => `+${l}`).join('\n');
          const chunk = `diff --git a/${rel} b/${rel}\n--- /dev/null\n+++ b/${rel}\n${added}`;
          extraBytes += chunk.length;
          parts.push(chunk.slice(0, maxExtraBytes));
        } catch (err) {
          console.warn(`[server-coding] untracked diff chunk read failed for ${rel}:`, String(err?.message || err));
        }
      }
    }
    return {
      changedFiles: Array.from(changedSet).sort(),
      diffText: parts.join('\n'),
    };
  };

  const evaluateSessionRepoPolicies = (
    s,
    {
      commitMessage = '',
      prTitle = '',
      prBody = '',
      diagnostics = undefined,
      testRun = undefined,
      lintPassed = undefined,
      changedFiles = undefined,
      diffText = undefined,
      userRulesDir = '',
    } = {}
  ) => {
    const cleanWs = normalizeWorkspaceId(s.workspaceId || 'default');
    const resolvedUserDir = userRulesDir || path.join(dataDir || path.join(process.cwd(), '.data'), 'user-rules', cleanWs);
    const rules = discoverRepoRulesFromDir(s.worktreeDir, { userRulesDir: resolvedUserDir });
    const ctx = (Array.isArray(changedFiles) && typeof diffText === 'string')
      ? { changedFiles, diffText }
      : collectSessionDiffContext(s);
    const report = evaluateRepoPolicies(rules.policies || {}, {
      changedFiles: Array.isArray(changedFiles) ? changedFiles : ctx.changedFiles,
      diffText: typeof diffText === 'string' ? diffText : ctx.diffText,
      commitMessage,
      prTitle,
      prBody,
      diagnostics,
      testRun,
      lintPassed,
    });
    return {
      ...report,
      ruleSources: (rules.files || []).map(f => f.path),
      ...(rules.prTemplatePath ? { prTemplatePath: rules.prTemplatePath } : {}),
      policies: rules.policies,
    };
  };

  const createPullRequestFromSession = async ({
    workspaceId = 'default',
    sessionId = '',
    title = '',
    body = '',
    baseBranch = 'main',
    remoteName = 'origin',
    githubToken = '',
    commitMessage = '',
    draft = false,
    localCommitOnly = false,
    skipPolicyGate = false,
    lintPassed = undefined,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    const cleanTitle = String(title || s.title || `AI KB: ${s.branch}`).trim().slice(0, 140);
    const cleanBase = String(baseBranch || 'main').trim() || 'main';
    const cleanRemote = String(remoteName || 'origin').trim().replace(/[^a-zA-Z0-9._-]/g, '') || 'origin';
    const msg = String(commitMessage || cleanTitle).trim().slice(0, 240);

    // Pre-PR repo policy gate (SWE-CC): evaluate before staging, committing, or pushing.
    let policyReport = null;
    if (!skipPolicyGate) {
      const prelim = evaluateSessionRepoPolicies(s, {
        commitMessage: msg,
        prTitle: cleanTitle,
        prBody: String(body || ''),
        lintPassed,
      });
      if (prelim.policies?.requireLintCheck && lintPassed === undefined) {
        const diag = await runDiagnostics({ workspaceId, sessionId });
        policyReport = evaluateSessionRepoPolicies(s, {
          commitMessage: msg,
          prTitle: cleanTitle,
          prBody: String(body || ''),
          diagnostics: diag,
          lintPassed,
        });
      } else {
        policyReport = prelim;
      }
      if (!policyReport.ok) {
        return {
          ok: false,
          status: 422,
          policyBlocked: true,
          repoPolicies: policyReport,
          actionableDiff: policyReport.actionableDiff,
          error: `Pre-PR policy check failed: ${policyReport.summary}`,
        };
      }
    }

    runGitSync(s.worktreeDir, ['add', '-A']);
    const statusRes = runGitSync(s.worktreeDir, ['status', '--porcelain']);
    let commitCreated = false;
    if (statusRes.stdout.trim()) {
      const commitRes = runGitSync(s.worktreeDir, ['commit', '-m', msg]);
      if (!commitRes.ok) {
        return { ok: false, status: 400, error: commitRes.stderr || 'git commit failed' };
      }
      commitCreated = true;
    }

    if (localCommitOnly) {
      return {
        ok: true,
        localCommitOnly: true,
        commitCreated,
        sessionId: s.sessionId,
        branch: s.branch,
        baseBranch: cleanBase,
        ...(policyReport ? { repoPolicies: policyReport } : {}),
      };
    }

    const remoteUrlRes = runGitSync(s.worktreeDir, ['remote', 'get-url', cleanRemote]);
    const slug = parseGithubSlug(remoteUrlRes.stdout);
    if (!remoteUrlRes.ok || !slug) {
      return {
        ok: false,
        status: 400,
        error: `No GitHub remote "${cleanRemote}" configured on this coding worktree.`,
      };
    }
    if (!String(githubToken || '').trim()) {
      return {
        ok: false,
        status: 401,
        error: 'GitHub OAuth token is required to push branch and open a Pull Request. Connect GitHub in MCP Connectors.',
      };
    }

    // Pass GitHub token safely via ephemeral 0o700 GIT_ASKPASS script (never embedded in URLs or argv)
    const tokenVal = String(githubToken || '').trim();
    const askPassDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-askpass-'));
    const askPassPath = path.join(askPassDir, 'askpass.sh');
    let pushRes;
    try {
      fs.writeFileSync(
        askPassPath,
        '#!/bin/sh\ncase "$1" in\n  *Username*) printf "%s\\n" "x-access-token" ;;\n  *) printf "%s\\n" "$AIKB_GIT_TOKEN" ;;\nesac\n',
        { encoding: 'utf8', mode: 0o700 }
      );
      pushRes = runGitSync(s.worktreeDir, ['push', '-u', cleanRemote, s.branch], 30_000, {
        GIT_ASKPASS: askPassPath,
        GIT_TERMINAL_PROMPT: '0',
        AIKB_GIT_TOKEN: tokenVal,
      });
    } finally {
      try {
        fs.rmSync(askPassDir, { recursive: true, force: true });
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn('[server-coding] askPassDir cleanup failed:', String(err?.message || err));
        }
      }
    }
    if (!pushRes.ok) {
      const safeErr = redactBrokeredSecretsFromOutput(pushRes.stderr || 'git push failed', [tokenVal]);
      return { ok: false, status: 400, error: safeErr };
    }

    // Prefer out-of-process credential broker for GitHub PR API call so raw token stays isolated.
    let prData = {};
    let prOk = false;
    let prStatus = 500;
    let prViaBroker = false;
    const broker = await resolveCredentialBroker();
    if (broker) {
      try {
        const synced = await broker.rpc('coding.syncConnectorToken', {
          workspaceId,
          slotId: 'github',
          provider: 'github',
          token: tokenVal,
        });
        if (synced?.ok && synced.handle) {
          const brokerRes = await broker.rpc('coding.githubCreatePr', {
            handle: synced.handle,
            owner: slug.owner,
            repo: slug.repo,
            title: cleanTitle,
            body: String(body || ''),
            head: s.branch,
            base: cleanBase,
            draft: Boolean(draft),
          });
          prViaBroker = true;
          prOk = Boolean(brokerRes?.ok);
          prStatus = Number(brokerRes?.status || (prOk ? 201 : 400));
          prData = prOk
            ? { number: brokerRes.prNumber, html_url: brokerRes.url, draft: brokerRes.draft }
            : { message: brokerRes?.error || `GitHub PR creation failed (${prStatus})` };
        }
      } catch (err) {
        console.warn('[server-coding] brokered GitHub PR creation failed:', String(err?.message || err));
      }
    }
    if (!prViaBroker) {
      const resp = await fetch(`https://api.github.com/repos/${slug.owner}/${slug.repo}/pulls`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${tokenVal}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'ai-kb-coding-agent',
        },
        body: JSON.stringify({
          title: cleanTitle,
          body: String(body || ''),
          head: s.branch,
          base: cleanBase,
          ...(draft ? { draft: true } : {}),
        }),
      });
      prStatus = resp.status;
      prOk = resp.ok;
      prData = await resp.json().catch(() => ({}));
    }
    if (!prOk) {
      return {
        ok: false,
        status: prStatus,
        brokered: prViaBroker,
        error: redactBrokeredSecretsFromOutput(
          prData?.message || `GitHub PR creation failed (${prStatus})`,
          [tokenVal]
        ),
      };
    }
    const prUrl = prData.html_url || prData.url || '';
    s.pullRequestUrl = prUrl;
    s.pullRequestNumber = Number(prData.number || 0);
    persistCodingState();
    return {
      ok: true,
      draft: Boolean(draft || prData?.draft),
      brokered: prViaBroker,
      sessionId: s.sessionId,
      prNumber: prData.number,
      url: prUrl,
      branch: s.branch,
      baseBranch: cleanBase,
    };
  };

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

  const captureTurnCheckpoint = ({
    workspaceId = 'default',
    sessionId = '',
    threadId = '',
    turnIndex = 0,
    nodeCount = 0,
    lastNodeId = '',
    label = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    if (!Array.isArray(s.checkpoints)) s.checkpoints = [];

    const checkpointId = `cp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const tmpIndexPath = path.join(os.tmpdir(), `aikb-idx-${checkpointId}`);
    let commitHash = '';
    let worktreeDirty = false;
    try {
      const statusOut = runGitSync(s.worktreeDir, ['status', '--porcelain']);
      worktreeDirty = Boolean(statusOut.stdout.trim());

      const headOut = runGitSync(s.worktreeDir, ['rev-parse', 'HEAD']);
      const parentSha = headOut.ok ? headOut.stdout.trim() : '';

      const indexEnv = { GIT_INDEX_FILE: tmpIndexPath };
      if (parentSha) {
        runGitSync(s.worktreeDir, ['read-tree', parentSha], 15_000, indexEnv);
      } else {
        runGitSync(s.worktreeDir, ['read-tree', '--empty'], 15_000, indexEnv);
      }
      runGitSync(s.worktreeDir, ['add', '-A'], 15_000, indexEnv);
      const treeRes = runGitSync(s.worktreeDir, ['write-tree'], 15_000, indexEnv);
      if (treeRes.ok && treeRes.stdout.trim()) {
        const treeSha = treeRes.stdout.trim();
        const commitArgs = ['commit-tree', treeSha];
        if (parentSha) commitArgs.push('-p', parentSha);
        commitArgs.push('-m', `aikb checkpoint ${checkpointId}: ${String(label || `turn ${turnIndex}`).slice(0, 80)}`);
        const commitRes = runGitSync(s.worktreeDir, commitArgs, 15_000, {
          GIT_AUTHOR_NAME: 'AI KB Checkpoint',
          GIT_AUTHOR_EMAIL: 'checkpoint@ai-kb.local',
          GIT_COMMITTER_NAME: 'AI KB Checkpoint',
          GIT_COMMITTER_EMAIL: 'checkpoint@ai-kb.local',
        });
        if (commitRes.ok && commitRes.stdout.trim()) {
          commitHash = commitRes.stdout.trim();
          const refName = `refs/aikb-checkpoints/${s.sessionId}/${checkpointId}`;
          runGitSync(s.worktreeDir, ['update-ref', refName, commitHash]);
        }
      }
    } catch {
      // Non-fatal: still record metadata checkpoint
    } finally {
      try {
        if (fs.existsSync(tmpIndexPath)) fs.unlinkSync(tmpIndexPath);
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[server-coding] tmpIndex cleanup failed for ${tmpIndexPath}:`, String(err?.message || err));
        }
      }
    }

    const record = buildTurnCheckpointRecord({
      checkpointId,
      sessionId: s.sessionId,
      threadId,
      turnIndex,
      nodeCount,
      lastNodeId,
      label,
      gitCommit: commitHash,
      gitBranch: s.branch,
      worktreeDirty,
    });
    s.checkpoints.push(record);
    if (s.checkpoints.length > 40) {
      s.checkpoints = s.checkpoints.slice(-40);
    }
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    return { ok: true, checkpoint: record, totalCheckpoints: s.checkpoints.length };
  };

  const listCheckpoints = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cps = Array.isArray(s.checkpoints) ? s.checkpoints.slice().reverse() : [];
    return { ok: true, sessionId: s.sessionId, branch: s.branch, checkpoints: cps };
  };

  const rewindToCheckpoint = ({
    workspaceId = 'default',
    sessionId = '',
    checkpointId = '',
    expectedEpoch = undefined,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    const cleanCpId = String(checkpointId || '').trim();
    const cps = Array.isArray(s.checkpoints) ? s.checkpoints : [];
    const target = cps.find(c => c.checkpointId === cleanCpId);
    if (!target) {
      return { ok: false, status: 404, error: `Checkpoint "${cleanCpId}" not found.` };
    }
    if (!target.gitCommit) {
      return { ok: false, status: 400, error: `Checkpoint "${cleanCpId}" has no git snapshot commit.` };
    }

    // Snapshot current worktree files into FeAVL history so individual file versions remain recoverable
    snapshotWorkspaceFiles(s, 'pre_rewind');

    // Compute which files differ from target commit
    const diffStatRes = runGitSync(s.worktreeDir, ['diff', '--name-only', target.gitCommit]);
    const changedFiles = String(diffStatRes.stdout || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    // Restore tracked + snapshot files from target checkpoint commit tree into working directory without moving branch history
    const restoreRes = runGitSync(s.worktreeDir, ['read-tree', '--reset', '-u', target.gitCommit]);
    if (!restoreRes.ok) {
      return { ok: false, status: 500, error: restoreRes.stderr || 'Failed to restore worktree tree.' };
    }
    // Remove untracked files that did not exist at checkpoint time (respecting .gitignore & .git)
    runGitSync(s.worktreeDir, ['clean', '-fd']);
    // Re-sync git index to HEAD so `git diff` stays clean against baseRef/HEAD for the restored working tree
    const headCheck = runGitSync(s.worktreeDir, ['rev-parse', 'HEAD']);
    if (headCheck.ok && headCheck.stdout.trim()) {
      runGitSync(s.worktreeDir, ['reset', '--mixed', headCheck.stdout.trim()]);
    }

    snapshotWorkspaceFiles(s, 'post_rewind');
    s.updatedAt = new Date().toISOString();
    const worktreeEpoch = bumpWorktreeEpoch(s, 'checkpoint_rewind');
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'session_rewound',
      sessionId: s.sessionId,
      checkpointId: target.checkpointId,
      restoredCommit: target.gitCommit,
      changedFiles,
      worktreeEpoch,
    });
    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch,
      checkpoint: target,
      restoredCommit: target.gitCommit,
      changedFiles,
    };
  };

  const createDeltaBoxCheckpoint = ({
    workspaceId = 'default',
    sessionId = '',
    label = '',
    hypothesis = '',
    pinned = false,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    if (!Array.isArray(s.deltaboxCheckpoints)) s.deltaboxCheckpoints = [];
    const dbx = recordDeltaBoxCheckpoint(s, {
      operation: 'manual_checkpoint',
      label: String(label || 'Manual checkpoint').trim(),
      hypothesis: String(hypothesis || '').trim(),
      pinned: Boolean(pinned),
    });
    if (!dbx.ok || !dbx.checkpoint) {
      return {
        ok: false,
        status: 400,
        error: dbx.snapshot?.error || 'Failed to capture DeltaBox checkpoint.',
      };
    }
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    return {
      ok: true,
      sessionId: s.sessionId,
      checkpoint: dbx.checkpoint,
      deduplicated: dbx.deduplicated,
      captureMs: dbx.captureMs,
      summary: buildDeltaBoxTimelineSummary(s.deltaboxCheckpoints),
    };
  };

  const listDeltaBoxCheckpoints = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cps = Array.isArray(s.deltaboxCheckpoints) ? s.deltaboxCheckpoints.slice() : [];
    return {
      ok: true,
      sessionId: s.sessionId,
      checkpoints: cps.slice().reverse(),
      summary: buildDeltaBoxTimelineSummary(cps),
    };
  };

  const revertToDeltaBoxCheckpoint = ({
    workspaceId = 'default',
    sessionId = '',
    checkpointId = '',
    stepsBack = undefined,
    hypothesis = '',
    expectedEpoch = undefined,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    const cps = Array.isArray(s.deltaboxCheckpoints) ? s.deltaboxCheckpoints : [];
    const pick = selectBacktrackTarget(cps, { checkpointId, stepsBack, hypothesis });
    if (!pick.ok || !pick.target) {
      return { ok: false, status: 404, error: pick.error || 'DeltaBox checkpoint not found.' };
    }
    const target = pick.target;
    const snap = hydrateSnapshotFromTreeOid(s.worktreeDir, target.treeOid);
    if (!snap.ok) {
      return { ok: false, status: 400, error: snap.error || 'DeltaBox tree object unavailable.' };
    }
    const rb = restoreWorktreeSnapshot(s.worktreeDir, snap);
    if (!rb.ok || !rb.restored) {
      return { ok: false, status: 500, error: rb.error || 'Failed to restore DeltaBox checkpoint.' };
    }
    target.restoreMs = rb.durationMs;
    target.revertCount = Math.max(0, Number(target.revertCount) || 0) + 1;
    target.lastRevertedAt = new Date().toISOString();
    s.updatedAt = new Date().toISOString();
    const worktreeEpoch = bumpWorktreeEpoch(s, 'deltabox_revert');
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'deltabox_reverted',
      sessionId: s.sessionId,
      checkpointId: target.id,
      treeOid: target.treeOid,
      restoreMs: rb.durationMs,
      removedPaths: rb.removedPaths,
      worktreeEpoch,
    });
    return {
      ok: true,
      sessionId: s.sessionId,
      checkpointId: target.id,
      treeOid: target.treeOid,
      reason: pick.reason,
      restoreMs: rb.durationMs,
      removedPaths: rb.removedPaths,
      worktreeEpoch,
      summary: buildDeltaBoxTimelineSummary(cps),
    };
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

  const runSecurityAudit = async ({ workspaceId = 'default', sessionId = '', scope = 'worktree' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, session, mode } = rootRes;
    const effectiveScope = mode === 'repo' ? 'repo' : (scope === 'diff' ? 'diff' : 'worktree');
    const filesToScan = [];
    const seenPaths = new Set();
    const realRoot = fs.realpathSync(rootDir);

    const addFileSafe = abs => {
      if (filesToScan.length >= 160) return;
      try {
        if (fs.lstatSync(abs).isSymbolicLink()) return;
        const st = fs.statSync(abs);
        if (!st.isFile() || st.size <= 0 || st.size > 160_000) return;
        const rel = path.relative(realRoot, abs).replace(/\\/g, '/');
        if (!rel || rel.startsWith('..') || seenPaths.has(rel)) return;
        seenPaths.add(rel);
        filesToScan.push({ path: rel, content: fs.readFileSync(abs, 'utf8') });
      } catch (err) {
        console.warn(`[server-coding] security audit file read failed for ${abs}:`, String(err?.message || err));
      }
    };

    const walk = (dir, depth = 0) => {
      if (depth > 6 || filesToScan.length >= 160) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (filesToScan.length >= 160) break;
        if (ent.isSymbolicLink()) continue;
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          walk(path.join(dir, ent.name), depth + 1);
        } else if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (!TEXT_SNAPSHOT_EXTS.has(ext) && ent.name !== '.env.example') continue;
          addFileSafe(path.join(dir, ent.name));
        }
      }
    };

    if (effectiveScope === 'diff' && session) {
      const diffRes = await getDiff({ workspaceId, sessionId });
      const changed = Array.isArray(diffRes?.files) ? diffRes.files : [];
      for (const f of changed.slice(0, 120)) {
        if (filesToScan.length >= 160) break;
        try {
          const safe = resolveInsideDir(realRoot, f.path);
          if (!fs.existsSync(safe.absPath)) continue;
          const st = fs.statSync(safe.absPath);
          if (st.isDirectory()) {
            walk(safe.absPath, 0);
          } else if (st.isFile()) {
            addFileSafe(safe.absPath);
          }
        } catch (err) {
          console.warn('[server-coding] security audit path scan failed:', String(err?.message || err));
        }
      }
    } else {
      walk(realRoot, 0);
    }

    const report = runStaticSecurityAudit(filesToScan, { scope: effectiveScope });
    return { ...report, mode, sessionId: session?.sessionId || '' };
  };

  const getBranchStack = async ({ workspaceId = 'default', sessionId = '', baseRef = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const ref = String(baseRef || s.baseRef || 'HEAD~5').trim();
    const layers = [];
    if (s.isGitWorktree) {
      let range = `${ref}..HEAD`;
      let logRes = runGitSync(s.worktreeDir, ['log', '--format=%x1e%H%x1f%s%x1f%an%x1f%aI', '--numstat', '-n', '20', range]);
      if (!logRes.ok) {
        logRes = runGitSync(s.worktreeDir, ['log', '--format=%x1e%H%x1f%s%x1f%an%x1f%aI', '--numstat', '-n', '8']);
      }
      if (logRes.ok && logRes.stdout.trim()) {
        const blocks = logRes.stdout.split('\x1e').map(b => b.trim()).filter(Boolean);
        blocks.forEach((blk, idx) => {
          const lines = blk.split(/\r?\n/);
          const [sha = '', subject = '', author = '', date = ''] = (lines[0] || '').split('\x1f');
          let filesChanged = 0;
          let insertions = 0;
          let deletions = 0;
          for (const statLine of lines.slice(1)) {
            const parts = statLine.trim().split('\t');
            if (parts.length < 3) continue;
            filesChanged += 1;
            insertions += Number(parts[0]) || 0;
            deletions += Number(parts[1]) || 0;
          }
          if (sha) {
            layers.push({
              index: idx + 1,
              sha: sha.trim(),
              shortSha: sha.trim().slice(0, 7),
              subject: subject.trim().slice(0, 160),
              author: author.trim().slice(0, 80),
              date: date.trim().slice(0, 48),
              filesChanged,
              insertions,
              deletions,
              isWorkingTree: false,
            });
          }
        });
      }
    }
    const diffRes = await getDiff({ workspaceId, sessionId });
    const dirtyFiles = Array.isArray(diffRes?.files) ? diffRes.files : [];
    if (dirtyFiles.length > 0) {
      layers.unshift({
        index: 0,
        sha: 'WORKING_TREE',
        shortSha: 'WORK',
        subject: `Uncommitted changes (${dirtyFiles.length} file(s))`,
        author: 'local',
        date: new Date().toISOString(),
        filesChanged: dirtyFiles.length,
        insertions: dirtyFiles.reduce((s0, f) => s0 + (Number(f.additions) || 0), 0),
        deletions: dirtyFiles.reduce((s0, f) => s0 + (Number(f.deletions) || 0), 0),
        isWorkingTree: true,
      });
    }
    const comments = Array.isArray(s.reviewComments) ? s.reviewComments : [];
    return {
      ok: true,
      sessionId: s.sessionId,
      branch: s.branch,
      baseRef: ref,
      layers,
      dirtyFilesCount: dirtyFiles.length,
      reviewComments: comments,
    };
  };

  const listInlineReviewComments = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    return {
      ok: true,
      sessionId: chk.session.sessionId,
      comments: Array.isArray(chk.session.reviewComments) ? chk.session.reviewComments : [],
    };
  };

  const addInlineReviewComment = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    line = 1,
    severity = 'suggestion',
    body = '',
    layerSha = '',
    author = 'reviewer',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const built = buildInlineReviewComment({ path: relPath, line, severity, body, layerSha, author });
    if (!built.ok) return { ok: false, status: 400, error: built.error };
    if (!Array.isArray(chk.session.reviewComments)) chk.session.reviewComments = [];
    chk.session.reviewComments.push(built.comment);
    if (chk.session.reviewComments.length > 100) {
      chk.session.reviewComments = chk.session.reviewComments.slice(-100);
    }
    persistCodingState();
    return { ok: true, comment: built.comment, total: chk.session.reviewComments.length };
  };

  const clearInlineReviewComments = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    chk.session.reviewComments = [];
    persistCodingState();
    return { ok: true, total: 0 };
  };

  const probeDevServerBoundary = async ({
    workspaceId = 'default',
    sessionId = '',
    devServerUrl = '',
    boundary = 'ship',
    changedFiles = null,
    consoleErrors = [],
    needsVisualConfirmation = false,
    force = false,
    timeoutMs = 6_000,
    fetchFn = globalThis.fetch,
    visualPreviewFn = null,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    let effectiveChanged = Array.isArray(changedFiles) ? changedFiles : null;
    if (!effectiveChanged) {
      const fromSet = s.modifiedFiles ? Array.from(s.modifiedFiles) : [];
      const diffRes = runGitSync(s.worktreeDir, ['diff', '--name-only', s.baseRef || 'HEAD']);
      const fromGit = diffRes.ok
        ? String(diffRes.stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
        : [];
      effectiveChanged = Array.from(new Set([...fromSet, ...fromGit]));
    }

    const boundaryResult = evaluatePreviewProbeBoundary({
      boundary,
      changedFiles: effectiveChanged,
      force: Boolean(force),
    });
    if (!boundaryResult.shouldProbe) {
      return {
        ok: true,
        skipped: true,
        sessionId: s.sessionId,
        boundary: boundaryResult,
        deterministic: null,
        escalation: { escalate: false, reason: boundaryResult.reason },
        visualPreview: null,
        screenshotEscalated: false,
        summary: `[DEV-PROBE SKIPPED] ${boundaryResult.reason} (boundary=${boundaryResult.boundary}, uiFiles=${boundaryResult.uiFiles.length})`,
      };
    }

    const urlCheck = validateLocalDevServerUrl(devServerUrl);
    if (!urlCheck.ok) {
      return {
        ok: false,
        status: 400,
        skipped: false,
        sessionId: s.sessionId,
        boundary: boundaryResult,
        error: urlCheck.error,
        screenshotEscalated: false,
      };
    }

    const t0 = Date.now();
    const clampedTimeout = Math.max(500, Math.min(20_000, Number(timeoutMs) || 6_000));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), clampedTimeout);
    let httpStatus = 0;
    let htmlBody = '';
    let fetchError = '';
    try {
      const res = await fetchFn(urlCheck.url, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' },
      });
      httpStatus = Number(res?.status || 0);
      const rawText = await res.text();
      htmlBody = rawText.length > 512 * 1024 ? rawText.slice(0, 512 * 1024) : rawText;
    } catch (err) {
      fetchError = String(err?.message || 'Failed to reach local dev server');
    } finally {
      clearTimeout(timer);
    }

    const extraErrors = (Array.isArray(consoleErrors) ? consoleErrors : [])
      .map(e => String(e || '').trim())
      .filter(Boolean);
    if (fetchError) extraErrors.unshift(`Dev-server probe fetch failed: ${fetchError}`);

    const deterministic = extractDeterministicDomProbeFromHtml(htmlBody, {
      httpStatus,
      url: urlCheck.url,
      consoleErrors: extraErrors,
    });
    deterministic.durationMs = Date.now() - t0;

    const escalation = decideVisualScreenshotEscalation({
      boundaryResult,
      deterministicProbe: deterministic,
      needsVisualConfirmation: Boolean(needsVisualConfirmation),
    });

    let visualPreview = null;
    if (escalation.escalate) {
      try {
        const previewRunner = typeof visualPreviewFn === 'function'
          ? visualPreviewFn
          : async ({ url, timeoutMs: pTimeout }) => {
              const mod = await import('./server-browser.mjs');
              return mod.runWebVisualPreview(
                { url, timeoutMs: pTimeout, allowHttpFallback: false },
                { allowLoopbackForTest: true }
              );
            };
        const shotRes = await previewRunner({
          url: urlCheck.url,
          timeoutMs: Math.min(clampedTimeout * 2, 15_000),
        });
        visualPreview = {
          ok: Boolean(shotRes?.ok),
          runner: String(shotRes?.runner || 'playwright'),
          chromiumUnavailable: Boolean(shotRes?.chromiumUnavailable),
          hasScreenshot: Boolean(shotRes?.screenshotDataUrl),
          screenshotDataUrl: String(shotRes?.screenshotDataUrl || ''),
          interactiveCount: Array.isArray(shotRes?.interactiveElements) ? shotRes.interactiveElements.length : 0,
          ...(shotRes?.error ? { error: String(shotRes.error) } : {}),
        };
      } catch (err) {
        visualPreview = {
          ok: false,
          runner: 'error',
          chromiumUnavailable: false,
          hasScreenshot: false,
          screenshotDataUrl: '',
          interactiveCount: 0,
          error: String(err?.message || 'Playwright screenshot escalation failed'),
        };
      }
    }

    const screenshotEscalated = Boolean(escalation.escalate);
    return {
      ok: Boolean(deterministic.ok),
      skipped: false,
      sessionId: s.sessionId,
      boundary: boundaryResult,
      deterministic,
      escalation,
      visualPreview,
      screenshotEscalated,
      summary: screenshotEscalated
        ? `${deterministic.summary} · escalated to Playwright screenshot (${escalation.reason})`
        : `${deterministic.summary} · screenshot skipped (${escalation.reason})`,
    };
  };

  const runShipChecks = async ({
    workspaceId = 'default',
    sessionId = '',
    baseRef = '',
    runTests = false,
    testCommand = 'npm test',
    devServerUrl = '',
    needsVisualConfirmation = false,
    commitMessage = '',
    prTitle = '',
    prBody = '',
    lintPassed = undefined,
    racState = null,
    tainted = false,
    taintedReasons = [],
    source = 'internal_ship',
    findings = [],
    hypotheses = [],
    rejectedPatches = [],
    buildCommands = [],
    flakyTests = [],
    gotchas = [],
    rootCause = '',
    skipStratumWriteback = false,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const diag = await runDiagnostics({ workspaceId, sessionId });
    const security = await runSecurityAudit({ workspaceId, sessionId, scope: 'diff' });
    const stack = await getBranchStack({ workspaceId, sessionId, baseRef });
    let testRun = { ok: false, exitCode: 0, command: '', skipped: true };
    if (runTests) {
      const parsed = splitCodingShellCommand(String(testCommand || 'npm test').trim());
      if (parsed.command) {
        const res = await execInSession({
          workspaceId,
          sessionId,
          command: parsed.command,
          args: parsed.args || [],
          timeoutMs: 45_000,
        });
        testRun = {
          ok: Boolean(res.ok && res.exitCode === 0),
          exitCode: Number(res.exitCode ?? (res.ok ? 0 : 1)),
          command: String(testCommand || 'npm test').trim(),
          skipped: false,
          stdoutTail: String(res.stdout || '').slice(-1200),
          stderrTail: String(res.stderr || '').slice(-1200),
        };
      }
    }
    const repoPolicies = evaluateSessionRepoPolicies(s, {
      commitMessage,
      prTitle,
      prBody,
      diagnostics: diag,
      testRun,
      lintPassed,
    });
    const previewProbe = devServerUrl
      ? await probeDevServerBoundary({
          workspaceId,
          sessionId,
          devServerUrl,
          boundary: 'ship',
          needsVisualConfirmation,
        })
      : null;
    let dra = null;
    try {
      const shipDiff = await getDiff({ workspaceId, sessionId });
      const shipPatchInfo = truncatePatchWithNotice(String(shipDiff?.patch || ''), DEFAULT_MAX_PATCH_BYTES);
      dra = analyzeDeltaResidue(shipPatchInfo.patch, {
        originalRequest: String(prTitle || prBody || s.title || '').trim(),
        targetFiles: Array.isArray(s.activePlan?.targetFiles) ? s.activePlan.targetFiles : [],
      });
    } catch (err) {
      console.warn('[server-coding] ship delta residue analysis failed:', String(err?.message || err));
    }
    const checklist = buildShipChecklistSummary({
      diagnostics: diag,
      security,
      stackLayers: stack.layers || [],
      dirtyFilesCount: stack.dirtyFilesCount || 0,
      testRun,
      policyReport: repoPolicies,
      ...(dra ? { draFlaggedHunks: dra.flaggedHunks, draSummary: dra.summary } : {}),
    });

    let assayEvidence = getAssayVerificationStatus(s.assayLedger);
    try {
      refreshSessionAssayDecay(s);
      const shipBoundFiles = [];
      for (const p of Array.from(s.modifiedFiles || [])) {
        if (p && !shipBoundFiles.includes(p)) shipBoundFiles.push(p);
      }
      const shipStatusMap = parseGitStatusMap(s.worktreeDir);
      for (const p of shipStatusMap.keys()) {
        if (p && !shipBoundFiles.includes(p)) shipBoundFiles.push(p);
      }
      const planTargets = Array.isArray(s.editPlan?.targetFiles)
        ? s.editPlan.targetFiles
        : Array.isArray(s.activePlan?.targetFiles)
          ? s.activePlan.targetFiles
          : [];
      for (const p of planTargets) {
        if (p && !shipBoundFiles.includes(p)) shipBoundFiles.push(p);
      }
      const shipAssayChecks = [
        {
          kind: 'diagnostics',
          command: 'diagnostics',
          passed: Boolean(diag?.ok && Number(diag?.errorCount || 0) === 0),
          summary: `${Number(diag?.errorCount || 0)} error(s), ${Number(diag?.warningCount || 0)} warning(s)`,
        },
        {
          kind: 'security',
          command: 'security:diff',
          passed: security?.passed !== false,
          summary: String(security?.summary || (security?.passed !== false ? 'security passed' : 'security failed')),
        },
      ];
      if (dra) {
        shipAssayChecks.push({
          kind: 'dra',
          command: 'dra:diff',
          passed: Number(dra.flaggedHunks || 0) === 0,
          summary: String(dra.summary || `${Number(dra.flaggedHunks || 0)} flagged hunk(s)`),
        });
      }
      if (!testRun.skipped) {
        shipAssayChecks.push({
          kind: 'tests',
          command: String(testRun.command || 'npm test'),
          passed: Boolean(testRun.ok),
          summary: testRun.ok ? `passed (${testRun.command})` : `failed exit ${testRun.exitCode} (${testRun.command})`,
        });
      }
      assayEvidence = recordSessionAssayChecks(s, shipAssayChecks, shipBoundFiles);
      persistCodingState();
    } catch (err) {
      void err;
    }

    // Phase 2: Write verified findings back to Stratum ONLY after passing /ship checks
    // and passing RAC-lineage provenance gating (never writing tainted web/MCP text to L1).
    let stratumUpdate = null;
    if (!skipStratumWriteback && checklist?.readyToShip) {
      try {
        const ref = refreshStratumMemory({
          workspaceId,
          sessionId: s.sessionId,
          maxCommits: 40,
          buildSymbols: false,
        });
        const store = ref?.ok ? ref.store : loadStratumStore(workspaceId, s.repoRoot || s.worktreeDir);
        const headCommit = ref?.headCommit || getGitHeadCommit(s.worktreeDir) || getGitHeadCommit(s.repoRoot);
        const changedFilesSet = new Set(Array.from(s.modifiedFiles || []));
        const statusMap = parseGitStatusMap(s.worktreeDir);
        for (const p of statusMap.keys()) changedFilesSet.add(p);
        const changedFiles = Array.from(changedFilesSet);

        const derived = buildShipStratumPayload({
          sessionId: s.sessionId,
          branch: s.branch,
          title: prTitle || s.title,
          commitHash: headCommit,
          changedFiles,
          editPlan: s.editPlan || null,
          recentFailures: s.recentFailures || [],
          diagnostics: diag,
          security,
          testRun,
          checklist,
          findings,
          hypotheses: [...(Array.isArray(s.attemptedHypotheses) ? s.attemptedHypotheses : []), ...(Array.isArray(hypotheses) ? hypotheses : [])],
          rejectedPatches: [...(Array.isArray(s.rejectedPatches) ? s.rejectedPatches : []), ...(Array.isArray(rejectedPatches) ? rejectedPatches : [])],
          buildCommands,
          flakyTests,
          gotchas,
          rootCause,
        });

        let l1Added = 0;
        let l1Updated = 0;
        let l1Blocked = 0;
        const blockedReasons = [];
        let anyTaintedBlock = Boolean(tainted || (Array.isArray(taintedReasons) && taintedReasons.length > 0));

        for (const cand of derived.l1Candidates) {
          const gate = evaluateStratumL1ProvenanceGate({
            title: cand.title,
            content: cand.content,
            command: cand.command,
            source,
            verifiedBy: 'ship_check',
            tainted: Boolean(tainted),
            taintedReasons,
            racState,
            sessionId: s.sessionId,
            workspaceId,
          });
          if (!gate.allowed) {
            anyTaintedBlock = true;
            l1Blocked += 1;
            blockedReasons.push(gate.reason);
          }
          const res = upsertStratumL1Note(
            store,
            {
              ...cand,
              pinnedCommit: headCommit,
              verifiedBy: 'ship_check',
              source,
            },
            gate
          );
          if (res.action === 'added') l1Added += 1;
          else if (res.action === 'updated') l1Updated += 1;
        }

        // Re-verify stale L1 notes touching changed files ONLY under a clean passing RAC provenance gate
        const reverifyGate = evaluateStratumL1ProvenanceGate({
          title: prTitle || s.title,
          content: 'Passing /ship check re-verification',
          source,
          verifiedBy: 'ship_reverify',
          tainted: Boolean(tainted),
          taintedReasons,
          racState,
          sessionId: s.sessionId,
          workspaceId,
        });
        const reverifyRes = reverifyStaleStratumL1Notes(
          store,
          changedFiles,
          headCommit,
          reverifyGate
        );
        if (reverifyRes.skippedUntrusted && store.l1Notes.some(n => n.stale && n.files.some(f => changedFiles.includes(f)))) {
          anyTaintedBlock = true;
        }

        const l2Entry = appendStratumL2LedgerEntry(store, {
          ...derived.l2Entry,
          tainted: anyTaintedBlock,
        });
        persistStratumStore(store);

        stratumUpdate = {
          updated: l1Added > 0 || l1Updated > 0 || reverifyRes.reverifiedIds.length > 0 || Boolean(l2Entry),
          headCommit,
          l1Added,
          l1Updated,
          l1Reverified: reverifyRes.reverifiedIds.length,
          l1Blocked,
          blockedReasons: blockedReasons.slice(0, 6),
          l2Recorded: true,
          l2EntryId: l2Entry.id,
          taintedBlocked: anyTaintedBlock,
        };
        emitSessionEvent(s.sessionId, {
          type: 'stratum_updated',
          sessionId: s.sessionId,
          ...stratumUpdate,
        });
      } catch (err) {
        console.warn('[server-coding] Stratum memory update failed:', String(err?.message || err));
      }
    }

    let legoTrajectoryId = '';
    try {
      const shipDiffForTraj = await getDiff({ workspaceId, sessionId });
      const builder = createLegoRlTrajectoryBuilder({
        sessionId: s.sessionId,
        workspaceId,
        domainPackId: 'software-engineering',
        source: 'ship_check',
        promptText: prTitle || s.title || '',
      });
      builder.setFinalDiff({
        patch: String(shipDiffForTraj?.patch || ''),
        totalFiles: Number(shipDiffForTraj?.totalFiles || 0),
        additions: Number(shipDiffForTraj?.totalAdditions || 0),
        deletions: Number(shipDiffForTraj?.totalDeletions || 0),
        draFlaggedHunks: Number(dra?.flaggedHunks || 0),
        draChurnRatio: Number(dra?.churnRatio || 0),
      });
      const shipTestOutcome = {
        status: testRun.skipped ? 'skipped' : testRun.ok ? 'passed' : 'failed',
        command: String(testRun.command || ''),
        exitCode: testRun.skipped ? null : Number(testRun.exitCode ?? (testRun.ok ? 0 : 1)),
        diagnosticsPassed: Number(diag?.errorCount || 0) === 0,
        securityPassed: security?.passed !== false,
        draFlaggedHunks: dra ? Number(dra.flaggedHunks || 0) : null,
      };
      builder.recordToolStep({
        round: 0,
        stepSeq: 0,
        toolName: 'code_ship_check',
        accessLevel: 'read',
        args: { prTitle, runTests, testCommand },
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        toolResult: { readyToShip: Boolean(checklist?.readyToShip), testRun, diagErrorCount: Number(diag?.errorCount || 0) },
        testOutcome: shipTestOutcome,
      });
      const finalized = builder.finalize({
        completed: true,
        resolved: Boolean(checklist?.readyToShip),
        testOutcome: shipTestOutcome,
      });
      const rec = recordLegoRlTrajectory(finalized, { workspaceId });
      if (rec?.ok) legoTrajectoryId = rec.trajectoryId;
    } catch (err) {
      console.warn('[server-coding] LEGO-RL trajectory recording failed:', String(err?.message || err));
    }

    return {
      ok: true,
      sessionId: s.sessionId,
      branch: s.branch,
      checklist,
      diagnostics: diag,
      security,
      stack,
      testRun,
      repoPolicies,
      assayEvidence,
      ...(dra ? { dra } : {}),
      ...(s.lastVerification ? { lastVerification: s.lastVerification } : {}),
      ...(previewProbe ? { previewProbe } : {}),
      ...(stratumUpdate ? { stratumUpdate } : {}),
      ...(legoTrajectoryId ? { legoTrajectoryId } : {}),
    };
  };

  // ==========================================================================
  // Category 3: Lifecycle Hooks (.hooks.json) & Modular Skills/Plugins
  // ==========================================================================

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

  let cachedSandboxCaps = null;
  const getDetectedSandboxCaps = () => {
    if (cachedSandboxCaps) return cachedSandboxCaps;
    const hasBin = bin => {
      try {
        const res = spawnSync('which', [bin], { encoding: 'utf8', timeout: 2000 });
        return res.status === 0 && Boolean(String(res.stdout || '').trim());
      } catch {
        return false;
      }
    };
    const available = [];
    const hasBwrap = hasBin('bwrap');
    const hasDocker = hasBin('docker');
    const hasSandboxExec = hasBin('sandbox-exec');
    const hasUnshare = hasBin('unshare');
    if (hasBwrap) available.push('bwrap');
    if (hasDocker) available.push('docker');
    if (hasSandboxExec) available.push('sandbox-exec');
    if (hasUnshare) available.push('unshare');

    let usableBwrap = false;
    if (hasBwrap) {
      try {
        const probe = spawnSync(
          'bwrap',
          ['--ro-bind', '/', '/', '--unshare-pid', '--unshare-net', '--', 'true'],
          { encoding: 'utf8', timeout: 3000 }
        );
        usableBwrap = probe.status === 0;
      } catch {
        usableBwrap = false;
      }
    }

    const dockerImage = resolveSandboxDockerImage();
    let usableDocker = false;
    if (hasDocker && process.env.AIKB_ENABLE_DOCKER_CODING_SANDBOX !== '0') {
      try {
        const infoProbe = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
          encoding: 'utf8',
          timeout: 2500,
        });
        if (infoProbe.status === 0 && String(infoProbe.stdout || '').trim()) {
          const imgProbe = spawnSync('docker', ['image', 'inspect', dockerImage], {
            stdio: 'ignore',
            timeout: 2000,
          });
          usableDocker = imgProbe.status === 0;
        }
      } catch {
        usableDocker = false;
      }
    }

    let usableUnshare = false;
    if (hasUnshare) {
      try {
        const probe = spawnSync('unshare', ['--user', '--map-root-user', '--uts', 'true'], {
          encoding: 'utf8',
          timeout: 2000,
        });
        usableUnshare = probe.status === 0;
      } catch {
        usableUnshare = false;
      }
    }

    const probeLinuxSeccomp = () => {
      if (process.platform !== 'linux') return false;
      try {
        const status = fs.readFileSync('/proc/self/status', 'utf8');
        return /^Seccomp:/m.test(status);
      } catch {
        return false;
      }
    };
    const probeLinuxLandlock = () => {
      if (process.platform !== 'linux') return false;
      try {
        const release = os.release();
        const parts = release.split('.').map(n => parseInt(n, 10));
        // Landlock LSM landed in Linux 5.13+.
        if (parts[0] > 5 || (parts[0] === 5 && (parts[1] || 0) >= 13)) {
          return true;
        }
        return false;
      } catch {
        return false;
      }
    };
    const hasSeccomp = probeLinuxSeccomp();
    const hasLandlock = probeLinuxLandlock();
    const microVmAvail = Boolean(microVmWorker?.isAvailable?.());
    const egressAvail = Boolean(egressProxy && (typeof egressProxy.getProxyEnv === 'function' || egressProxy.proxyUrl));
    const brokerAvail = Boolean(credentialBroker || typeof ensureCredentialBroker === 'function');

    let caps;
    if (usableBwrap) {
      caps = {
        backend: 'bwrap',
        label: 'Bubblewrap (bwrap) + Sandlock profile',
        isolationTier: microVmAvail ? 'microvm_worker' : 'bwrap_sandlock',
        osIsolated: true,
        supportsCompoundShell: true,
        networkIsolated: true,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'Full Linux mount/PID/IPC/UTS/network namespace isolation with read-only host mounts, real compound shell inside sandbox, and offline default egress.',
      };
    } else if (usableDocker) {
      caps = {
        backend: 'docker',
        label: `Docker Container Sandbox (${dockerImage})`,
        isolationTier: microVmAvail ? 'microvm_worker' : 'docker_container',
        osIsolated: true,
        supportsCompoundShell: true,
        networkIsolated: true,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        dockerImage,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'Read-only hardened Docker container with --cap-drop=ALL, no-new-privileges, --network=none offline default, and real compound shell inside workspace mount.',
      };
    } else if (hasSandboxExec) {
      caps = {
        backend: 'sandbox-exec',
        label: 'macOS Seatbelt (sandbox-exec)',
        isolationTier: microVmAvail ? 'microvm_worker' : 'sandbox_exec',
        osIsolated: true,
        supportsCompoundShell: true,
        networkIsolated: true,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: false,
        seccompSupported: false,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'macOS Seatbelt profile confining writes to the active worktree and /tmp with real shell inside sandbox and offline default egress.',
      };
    } else if (usableUnshare) {
      caps = {
        backend: 'unshare',
        label: 'Linux unshare namespaces',
        isolationTier: microVmAvail ? 'microvm_worker' : 'unshare_net',
        osIsolated: true,
        supportsCompoundShell: false,
        networkIsolated: true,
        filesystemConfined: false,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'Unprivileged UTS/IPC/network namespace isolation with strict shell: false argv execution.',
      };
    } else {
      caps = {
        backend: 'constrained_exec',
        label: 'Constrained Allowlist Exec (shell: false)',
        isolationTier: microVmAvail ? 'microvm_worker' : 'constrained_exec',
        osIsolated: false,
        supportsCompoundShell: false,
        networkIsolated: false,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: hasBwrap || hasDocker || hasUnshare
          ? 'Sandbox binary present but unavailable in current kernel/daemon (or Docker image not cached); enforcing fallback allowlist, worktree cwd confinement, and brokered secret redaction.'
          : 'No OS/container sandbox detected; enforcing fallback allowlist, worktree cwd confinement, and brokered secret redaction. Install bwrap, cache Docker sandbox image, or configure SANDBOX_WORKER_URL for full sandboxed shell grammar.',
      };
    }
    cachedSandboxCaps = caps;
    return caps;
  };

  const getWorkspacePermissionPolicy = (workspaceId = 'default') => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    let pol = permissionPolicies.get(ws);
    if (!pol) {
      pol = normalizePermissionPolicy(DEFAULT_PERMISSION_POLICY);
      permissionPolicies.set(ws, pol);
    }
    return pol;
  };

  const getPermissionPolicy = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    return {
      ok: true,
      workspaceId: ws,
      policy: getWorkspacePermissionPolicy(ws),
      sandbox: getDetectedSandboxCaps(),
    };
  };

  const updatePermissionPolicy = ({ workspaceId = 'default', patch = {} } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const current = getWorkspacePermissionPolicy(ws);
    const merged = normalizePermissionPolicy({
      ...current,
      ...(patch && typeof patch === 'object' ? patch : {}),
      mode: patch?.mode !== undefined ? normalizePermissionMode(patch.mode) : current.mode,
      updatedAt: new Date().toISOString(),
    });
    permissionPolicies.set(ws, merged);
    persistCodingState();
    return {
      ok: true,
      workspaceId: ws,
      policy: merged,
      sandbox: getDetectedSandboxCaps(),
    };
  };

  const previewExecPermission = ({ workspaceId = 'default', commandLine = '', toolName = 'code_exec' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const policy = getWorkspacePermissionPolicy(ws);
    const sandbox = getDetectedSandboxCaps();
    const subject = String(commandLine || '').trim();
    const evaluation = evaluateExecutionPermission(policy, {
      toolName,
      subject,
      commandLine: subject,
      sandboxed: Boolean(policy.sandboxEnabled && sandbox.osIsolated),
    });
    return {
      ok: true,
      workspaceId: ws,
      evaluation,
      sandbox,
    };
  };

  const getSandboxStatus = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const policy = getWorkspacePermissionPolicy(ws);
    const sandbox = getDetectedSandboxCaps();
    return {
      ok: true,
      workspaceId: ws,
      sandbox,
      policy,
      defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
      egressProxy: {
        available: Boolean(egressProxy && (typeof egressProxy.getProxyEnv === 'function' || egressProxy.proxyUrl)),
        allowlistCount: Array.isArray(policy.egressAllowlist) ? policy.egressAllowlist.length : 0,
      },
      credentialBroker: {
        available: Boolean(credentialBroker || typeof ensureCredentialBroker === 'function'),
        mode: 'isolated_unix_socket',
      },
      microVmWorker: {
        available: Boolean(microVmWorker?.isAvailable?.()),
      },
      allowedBinariesCount: ALLOWED_CODING_COMMANDS.size,
      allowlistEnforcedWhenUnsandboxed: true,
      compoundShellSupported: Boolean(sandbox.supportsCompoundShell),
      dockerImage: resolveSandboxDockerImage(),
      limits: {
        listFilesWalkCap: DEFAULT_LIST_FILES_WALK_CAP,
        listFilesMaxResults: MAX_LIST_FILES_RESULTS,
        nonGitCopyMaxFiles: DEFAULT_NON_GIT_COPY_MAX_FILES,
        maxWriteBytes: DEFAULT_MAX_WRITE_BYTES,
        maxPatchBytes: DEFAULT_MAX_PATCH_BYTES,
      },
    };
  };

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
      for (const rel of walkTrackableFiles(s.worktreeDir, s.worktreeDir, [], 0, { maxFiles: 250 })) {
        try {
          filesMap.set(rel, fs.readFileSync(path.join(s.worktreeDir, rel), 'utf8'));
        } catch (err) {
          console.warn(`[server-coding] verify file read failed for ${rel}:`, String(err?.message || err));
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
