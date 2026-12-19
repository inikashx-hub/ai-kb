/**
 * checkpoint-elision.ts
 *
 * Semantics-Aware No-Op Checkpoint Elision ("Crab", arXiv:2604.28138):
 *
 *   1. Operation & Path Semantics Classification:
 *      Identifies strictly read-only turns/tools (`vm_list_files`, `vm_read_file`,
 *      read-only `vm_exec` like `ls`/`cat`/`grep`, KB/web/memory reads) and
 *      ephemeral/scratch paths (`.tmp/`, `.cache/`, `__pycache__/`, `*.pyc`, etc.)
 *      that do not mutate recovery-relevant OS/workspace state.
 *
 *   2. Lightweight Dirty-State Manifests & Minimal Delta Envelopes:
 *      Replaces unconditional full `tar.gz` workspace archive round-trips with
 *      content-addressed manifest diffs (`stateEpoch`, `manifestHash`, upserts,
 *      deletes) and `none` | `delta` | `full` sync mode selection.
 *
 *   3. Turn-Boundary Checkpoint Elision & Overlapped LLM-Wait Sync:
 *      Tracks workspace epoch + control-plane state across agent turns, eliding
 *      redundant workspace snapshots on clean/no-op turns and scheduling async
 *      delta syncs concurrently while waiting on LLM inference.
 *
 * Zero Node-only dependencies so it runs identically across Express, microVM
 * workers, Cloudflare Workers, and unit harnesses.
 */

export const CRAB_DELTA_FORMAT = 'crab_delta_v1';
export const DEFAULT_MAX_DELTA_BYTES = 512 * 1024;
export const DEFAULT_EPOCH_HISTORY_LIMIT = 12;

export interface WorkspaceFileManifestEntry {
  path: string;
  size: number;
  mtimeMs: number;
  mode?: number;
  sha256: string;
  binary?: boolean;
}

export interface WorkspaceManifestDiff {
  changed: boolean;
  added: string[];
  modified: string[];
  deleted: string[];
  changedPaths: string[];
  unchangedCount: number;
  totalChangedBytes: number;
}

export interface WorkspaceDeltaUpsert {
  path: string;
  contentB64: string;
  sha256: string;
  size: number;
  mode: number;
  mtimeMs: number;
  binary?: boolean;
}

export interface WorkspaceDeltaEnvelope {
  format: typeof CRAB_DELTA_FORMAT;
  workspaceId: string;
  baseEpoch: number;
  targetEpoch: number;
  targetManifestHash: string;
  upserts: WorkspaceDeltaUpsert[];
  deletes: string[];
  totalDeltaBytes: number;
  fallbackToFull: boolean;
  taintState?: Record<string, any> | null;
  provenanceManifest?: Record<string, any> | null;
}

export type MicroVmSyncMode = 'none' | 'delta' | 'full';

export interface SandboxOpSemantics {
  toolName: string;
  command?: string;
  semantics: 'read_only' | 'potentially_mutating';
  canMutateFs: boolean;
  reason: string;
}

const READ_ONLY_VM_TOOLS = new Set([
  'vm_list_files',
  'vm_read_file',
]);

const READ_ONLY_VM_EXEC_COMMANDS = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'pwd',
  'stat',
  'find',
  'which',
  'echo',
]);

const MUTATING_AGENT_TOOLS = new Set([
  'vm_write_file',
  'vm_edit_file',
  'vm_exec',
  'wasm_run_python',
  'wasm_run_js',
  'code_exec',
  'ptc_exec',
  'coding_session_write',
  'coding_session_edit',
  'coding_session_exec',
  'coding_session_rollback',
]);

export const READ_ONLY_AGENT_TOOLS = new Set([
  'vm_list_files',
  'vm_read_file',
  'search_kb',
  'search_kb_hybrid',
  'read_run_artifact',
  'restore_tool_output',
  'scs_read',
  'remem_timeline',
  'recall_memories',
  'web_browse_extract',
  'discover_mcp_tools',
  'checkpoint_focus',
  'declassify_run_artifact',
]);

const EPHEMERAL_BASENAMES = new Set([
  '.ds_store',
  'thumbs.db',
]);

const EPHEMERAL_EXTENSIONS = [
  '.pyc',
  '.pyo',
  '.tmp',
  '.swp',
  '.swo',
  '.bak~',
];

const EPHEMERAL_SEGMENT_RE = /(?:^|\/)(?:\.tmp|\.cache|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.browser-profile|\.aikb-net)(?:\/|$)/i;

/**
 * Normalize a relative workspace path for manifest comparison (rejects traversal/dotfiles/nulls).
 */
export function normalizeManifestPath(rawPath = ''): string {
  const cleaned = String(rawPath || '').replace(/\\/g, '/').trim().replace(/^\.\//, '').replace(/\/+$/, '');
  if (!cleaned || cleaned.length > 240 || /[\x00-\x1f\x7f]/.test(cleaned) || cleaned.startsWith('/')) {
    return '';
  }
  const parts = cleaned.split('/').filter(Boolean);
  if (!parts.length) return '';
  for (const part of parts) {
    if (part === '.' || part === '..' || part.startsWith('.')) return '';
    if (part.length > 100) return '';
  }
  return parts.join('/');
}

/**
 * Determine whether a path is ephemeral scratch/cache state that should NOT
 * trigger a recovery checkpoint or microVM archive sync.
 */
export function isEphemeralWorkspacePath(rawPath = ''): boolean {
  const raw = String(rawPath || '').replace(/\\/g, '/').trim();
  if (!raw) return true;
  if (EPHEMERAL_SEGMENT_RE.test(raw)) return true;
  const parts = raw.split('/').filter(Boolean);
  if (parts.some(p => p.startsWith('.'))) return true;
  const base = (parts[parts.length - 1] || '').toLowerCase();
  if (EPHEMERAL_BASENAMES.has(base)) return true;
  for (const ext of EPHEMERAL_EXTENSIONS) {
    if (base.endsWith(ext)) return true;
  }
  return false;
}

export function isRecoveryRelevantWorkspacePath(rawPath = ''): boolean {
  const norm = normalizeManifestPath(rawPath);
  if (!norm) return false;
  return !isEphemeralWorkspacePath(norm);
}

/**
 * Fast synchronous 128-bit dual FNV-1a hash helper (zero Node crypto dependency).
 * Used for deterministic manifest & control-plane state fingerprints.
 */
export function computeStableDigestHex(input: unknown = ''): string {
  const str = typeof input === 'string' ? input : JSON.stringify(input ?? '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + (i & 0xff));
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/**
 * Compute deterministic fingerprint over recovery-relevant workspace files.
 * Excludes volatile mtimeMs so identical-content rewrites preserve the same hash.
 */
export function computeManifestFingerprint(
  files: Record<string, WorkspaceFileManifestEntry> = {},
  extra: { taintDigest?: string; provenanceHash?: string } = {}
): string {
  const keys = Object.keys(files || {}).sort();
  const parts: string[] = [];
  for (const k of keys) {
    const f = files[k];
    if (!f) continue;
    const mode = Number(f.mode ?? 0o644) & 0o777;
    const size = Math.max(0, Math.floor(Number(f.size) || 0));
    const sha = String(f.sha256 || '');
    parts.push(`${k}|${size}|${mode.toString(8)}|${sha}`);
  }
  if (extra.taintDigest) parts.push(`__taint:${extra.taintDigest}`);
  if (extra.provenanceHash) parts.push(`__prov:${extra.provenanceHash}`);
  const joined = parts.join('\n');
  return `${computeStableDigestHex(joined)}_${keys.length}`;
}

/**
 * Diff two workspace manifests using content SHA-256 + mode + size.
 * Identical content + mode writes are detected as non-mutating no-ops.
 */
export function diffWorkspaceManifests(
  prevFiles: Record<string, WorkspaceFileManifestEntry> = {},
  nextFiles: Record<string, WorkspaceFileManifestEntry> = {}
): WorkspaceManifestDiff {
  const prev = prevFiles && typeof prevFiles === 'object' ? prevFiles : {};
  const next = nextFiles && typeof nextFiles === 'object' ? nextFiles : {};
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];
  let unchangedCount = 0;
  let totalChangedBytes = 0;

  const nextKeys = Object.keys(next).sort();
  for (const pathKey of nextKeys) {
    const n = next[pathKey];
    const p = prev[pathKey];
    if (!p) {
      added.push(pathKey);
      totalChangedBytes += Math.max(0, Number(n?.size) || 0);
      continue;
    }
    const pMode = Number(p.mode ?? 0o644) & 0o777;
    const nMode = Number(n.mode ?? 0o644) & 0o777;
    if (
      String(p.sha256 || '') !== String(n.sha256 || '') ||
      Number(p.size || 0) !== Number(n.size || 0) ||
      pMode !== nMode
    ) {
      modified.push(pathKey);
      totalChangedBytes += Math.max(0, Number(n?.size) || 0);
    } else {
      unchangedCount += 1;
    }
  }

  const prevKeys = Object.keys(prev).sort();
  for (const pathKey of prevKeys) {
    if (!Object.prototype.hasOwnProperty.call(next, pathKey)) {
      deleted.push(pathKey);
    }
  }

  const changedPaths = [...added, ...modified, ...deleted];
  return {
    changed: changedPaths.length > 0,
    added,
    modified,
    deleted,
    changedPaths,
    unchangedCount,
    totalChangedBytes,
  };
}

/**
 * Classify whether a sandbox/VM operation can mutate recovery-relevant OS state.
 */
export function classifySandboxOperationSemantics(
  toolName = '',
  args: Record<string, any> = {}
): SandboxOpSemantics {
  const name = String(toolName || '').trim();
  if (READ_ONLY_VM_TOOLS.has(name)) {
    return {
      toolName: name,
      semantics: 'read_only',
      canMutateFs: false,
      reason: `read_only_tool:${name}`,
    };
  }
  if (name === 'vm_exec') {
    const rawCmd = String(args?.command || args?.cmd || '').trim();
    const baseCmd = rawCmd.split('/').pop()?.toLowerCase() || '';
    const cmdArgs = Array.isArray(args?.args) ? args.args.map(a => String(a || '')) : [];
    const hasMutatingFindFlag =
      baseCmd === 'find' && cmdArgs.some(a => /^-?(?:delete|exec|execdir|ok|okdir|fls|fprint)/i.test(a));
    if (READ_ONLY_VM_EXEC_COMMANDS.has(baseCmd) && !hasMutatingFindFlag) {
      return {
        toolName: name,
        command: baseCmd,
        semantics: 'read_only',
        canMutateFs: false,
        reason: `read_only_exec:${baseCmd}`,
      };
    }
    return {
      toolName: name,
      command: baseCmd,
      semantics: 'potentially_mutating',
      canMutateFs: true,
      reason: `mutating_exec:${baseCmd || 'unknown'}`,
    };
  }
  return {
    toolName: name,
    semantics: 'potentially_mutating',
    canMutateFs: true,
    reason: `mutating_tool:${name || 'unknown'}`,
  };
}

/**
 * Choose microVM wire sync mode (`none` | `delta` | `full`) given epochs and payload sizes.
 */
export function selectMicroVmSyncMode({
  hostEpoch = 0,
  workerKnownEpoch = -1,
  hostManifestHash = '',
  workerKnownHash = '',
  deltaAvailable = false,
  deltaBytes = 0,
  maxDeltaBytes = DEFAULT_MAX_DELTA_BYTES,
  fullArchiveEstimatedBytes = 0,
}: {
  hostEpoch?: number;
  workerKnownEpoch?: number;
  hostManifestHash?: string;
  workerKnownHash?: string;
  deltaAvailable?: boolean;
  deltaBytes?: number;
  maxDeltaBytes?: number;
  fullArchiveEstimatedBytes?: number;
} = {}): MicroVmSyncMode {
  const sameEpoch =
    Number.isFinite(workerKnownEpoch) &&
    workerKnownEpoch >= 0 &&
    Number(hostEpoch) === Number(workerKnownEpoch) &&
    (!hostManifestHash || !workerKnownHash || hostManifestHash === workerKnownHash);

  if (sameEpoch) {
    return 'none';
  }
  if (
    deltaAvailable &&
    Number(deltaBytes) >= 0 &&
    Number(deltaBytes) <= Math.max(1024, Number(maxDeltaBytes) || DEFAULT_MAX_DELTA_BYTES) &&
    (fullArchiveEstimatedBytes <= 0 || Number(deltaBytes) <= fullArchiveEstimatedBytes)
  ) {
    return 'delta';
  }
  return 'full';
}

export interface TurnCheckpointEvaluationInput {
  round: number;
  calls?: Array<{ name?: string; args?: Record<string, any> }>;
  preWorkspaceEpoch?: number;
  postWorkspaceEpoch?: number;
  preWorkspaceHash?: string;
  postWorkspaceHash?: string;
  ropeRootHash?: string;
  compactionSummary?: string;
  focusState?: any;
  ifcState?: any;
  progentPolicy?: any;
  ptcState?: any;
  capabilityVars?: any;
}

export interface TurnCheckpointElisionDecision {
  round: number;
  elideWorkspaceSnapshot: boolean;
  workspaceMutated: boolean;
  allCallsReadOnly: boolean;
  hasSandboxMutationCheck: boolean;
  reason: string;
  preWorkspaceEpoch: number;
  postWorkspaceEpoch: number;
  stateDigestChanged: boolean;
}

/**
 * Evaluate turn-boundary checkpoint elision for an agent round.
 */
export function evaluateTurnCheckpointElision(
  input: TurnCheckpointEvaluationInput,
  prevState: { workspaceEpoch?: number; workspaceHash?: string; controlDigest?: string } = {}
): { decision: TurnCheckpointElisionDecision; nextState: { workspaceEpoch: number; workspaceHash: string; controlDigest: string } } {
  const calls = Array.isArray(input.calls) ? input.calls : [];
  const callSemantics = calls.map(c => {
    const name = String(c?.name || '').trim();
    if (name === 'vm_list_files' || name === 'vm_read_file' || name === 'vm_exec') {
      return {
        name,
        canMutateWorkspace: classifySandboxOperationSemantics(name, c?.args || {}).canMutateFs,
      };
    }
    if (MUTATING_AGENT_TOOLS.has(name)) {
      return { name, canMutateWorkspace: true };
    }
    if (READ_ONLY_AGENT_TOOLS.has(name)) {
      return { name, canMutateWorkspace: false };
    }
    return {
      name,
      // MCP/external tools without direct local workspace access do not mutate OS sandbox FS unless name starts with vm_/coding_
      canMutateWorkspace: /^(?:vm_|coding_|wasm_run_|code_exec|ptc_exec)/i.test(name),
    };
  });

  const allCallsReadOnly = callSemantics.length > 0 && callSemantics.every(s => !s.canMutateWorkspace);
  const preEp = Number.isFinite(input.preWorkspaceEpoch) ? Number(input.preWorkspaceEpoch) : Number(prevState.workspaceEpoch ?? 0);
  const postEp = Number.isFinite(input.postWorkspaceEpoch) ? Number(input.postWorkspaceEpoch) : preEp;
  const preHash = String(input.preWorkspaceHash || prevState.workspaceHash || '');
  const postHash = String(input.postWorkspaceHash || preHash);

  const hasEpochTracker = Number.isFinite(input.preWorkspaceEpoch) || Number.isFinite(input.postWorkspaceEpoch);
  const epochChanged = postEp !== preEp || (Boolean(postHash) && Boolean(preHash) && postHash !== preHash);

  // Semantic check: even if a sandbox tool *could* mutate FS (`wasm_run_python` or `vm_exec touch`),
  // if `postWorkspaceEpoch === preWorkspaceEpoch`, actual manifest diff proved it was a no-op!
  const workspaceMutated = hasEpochTracker ? epochChanged : !allCallsReadOnly;
  const elideWorkspaceSnapshot = !workspaceMutated;

  const focusRevision = Number(input.focusState?.revision ?? input.focusState?.blocks?.length ?? 0);
  const capCount = input.capabilityVars && typeof input.capabilityVars === 'object' ? Object.keys(input.capabilityVars).length : 0;
  const controlDigest = computeStableDigestHex({
    compactionSummary: String(input.compactionSummary || ''),
    focusRevision,
    ifcDigest: input.ifcState?.events?.length || 0,
    progentVersion: input.progentPolicy?.version || input.progentPolicy?.revision || 0,
    ptcDigest: input.ptcState?.turnCount || input.ptcState?.revision || 0,
    capCount,
  });
  const stateDigestChanged = controlDigest !== String(prevState.controlDigest || '');

  let reason = 'workspace_mutated';
  if (elideWorkspaceSnapshot) {
    if (allCallsReadOnly) reason = 'read_only_turn';
    else if (hasEpochTracker && !epochChanged) reason = 'noop_os_state_unchanged';
    else reason = 'clean_turn';
  }

  return {
    decision: {
      round: Number(input.round || 0),
      elideWorkspaceSnapshot,
      workspaceMutated,
      allCallsReadOnly,
      hasSandboxMutationCheck: hasEpochTracker,
      reason,
      preWorkspaceEpoch: preEp,
      postWorkspaceEpoch: postEp,
      stateDigestChanged,
    },
    nextState: {
      workspaceEpoch: postEp,
      workspaceHash: postHash,
      controlDigest,
    },
  };
}

export interface TurnCheckpointElisionStats {
  totalTurns: number;
  elidedWorkspaceCheckpoints: number;
  committedWorkspaceCheckpoints: number;
  readOnlyTurns: number;
  noopTurnsElided: number;
  elisionRate: number;
  estimatedBytesSaved: number;
  overlappedSyncsScheduled: number;
  overlappedSyncsCompleted: number;
  overlapWaitSavedMs: number;
}

export function createTurnCheckpointElisionTracker({
  estimatedSnapshotBytes = 64 * 1024,
  initialWorkspaceEpoch = 0,
  initialWorkspaceHash = '',
} = {}) {
  let prevState = {
    workspaceEpoch: Number(initialWorkspaceEpoch) || 0,
    workspaceHash: String(initialWorkspaceHash || ''),
    controlDigest: '',
  };
  let totalTurns = 0;
  let elidedWorkspaceCheckpoints = 0;
  let committedWorkspaceCheckpoints = 0;
  let readOnlyTurns = 0;
  let noopTurnsElided = 0;
  let estimatedBytesSaved = 0;
  let overlappedSyncsScheduled = 0;
  let overlappedSyncsCompleted = 0;
  let overlapWaitSavedMs = 0;
  const estBytes = Math.max(0, Number(estimatedSnapshotBytes) || 0);

  return {
    evaluateRound(input: TurnCheckpointEvaluationInput & { estimatedBytesPerSnapshot?: number }) {
      const res = evaluateTurnCheckpointElision(input, prevState);
      prevState = res.nextState;
      totalTurns += 1;
      if (res.decision.elideWorkspaceSnapshot) {
        elidedWorkspaceCheckpoints += 1;
        estimatedBytesSaved += Math.max(0, Number(input.estimatedBytesPerSnapshot ?? estBytes) || 0);
        if (res.decision.allCallsReadOnly) readOnlyTurns += 1;
        else noopTurnsElided += 1;
      } else {
        committedWorkspaceCheckpoints += 1;
      }
      return {
        ...res.decision,
        stats: this.getStats(),
      };
    },
    recordOverlappedSyncScheduled() {
      overlappedSyncsScheduled += 1;
    },
    recordOverlappedSyncCompleted(durationMs = 0, { waitedMs = 0 } = {}) {
      overlappedSyncsCompleted += 1;
      const saved = Math.max(0, Number(durationMs || 0) - Number(waitedMs || 0));
      overlapWaitSavedMs += saved;
    },
    getStats(): TurnCheckpointElisionStats {
      return {
        totalTurns,
        elidedWorkspaceCheckpoints,
        committedWorkspaceCheckpoints,
        readOnlyTurns,
        noopTurnsElided,
        elisionRate: totalTurns > 0 ? Number((elidedWorkspaceCheckpoints / totalTurns).toFixed(4)) : 0,
        estimatedBytesSaved,
        overlappedSyncsScheduled,
        overlappedSyncsCompleted,
        overlapWaitSavedMs: Math.round(overlapWaitSavedMs),
      };
    },
  };
}

export interface OverlappedSyncTaskResult {
  key: string;
  ok: boolean;
  durationMs: number;
  waitedMs: number;
  overlapped: boolean;
  elided?: boolean;
  error?: string;
}

/**
 * Overlapped Delta Sync Scheduler:
 * Runs workspace delta sync / snapshot persistence asynchronously *during* LLM
 * inference wait time instead of blocking at the tool-turn boundary.
 *
 * Guarantees strict per-key causal ordering (tasks for the same `key` chain)
 * and provides a `flush(key?)` barrier before dependent reads, mutations,
 * hibernation, or loop completion.
 */
export function createOverlappedSyncScheduler({
  nowFn = () => Date.now(),
}: { nowFn?: () => number } = {}) {
  const queues = new Map<string, Promise<void>>();
  const activeCounts = new Map<string, number>();
  let scheduledCount = 0;
  let completedCount = 0;
  let failedCount = 0;
  let totalDurationMs = 0;
  let totalFlushWaitMs = 0;
  let flushCount = 0;

  const schedule = (key = 'default', taskFn: () => Promise<any>): Promise<OverlappedSyncTaskResult> => {
    const cleanKey = String(key || 'default');
    scheduledCount += 1;
    const prev = queues.get(cleanKey) || Promise.resolve();
    activeCounts.set(cleanKey, (activeCounts.get(cleanKey) || 0) + 1);

    let resultMeta: OverlappedSyncTaskResult = {
      key: cleanKey,
      ok: true,
      durationMs: 0,
      waitedMs: 0,
      overlapped: true,
    };

    const next = prev
      .catch(() => {})
      .then(async () => {
        const t0 = nowFn();
        try {
          const res = await taskFn();
          const dt = Math.max(0, nowFn() - t0);
          totalDurationMs += dt;
          completedCount += 1;
          resultMeta = {
            key: cleanKey,
            ok: true,
            durationMs: dt,
            waitedMs: 0,
            overlapped: true,
            elided: Boolean(res?.elided),
          };
        } catch (err: any) {
          const dt = Math.max(0, nowFn() - t0);
          totalDurationMs += dt;
          failedCount += 1;
          resultMeta = {
            key: cleanKey,
            ok: false,
            durationMs: dt,
            waitedMs: 0,
            overlapped: true,
            error: String(err?.message || err || 'Overlapped sync failed'),
          };
        } finally {
          const rem = (activeCounts.get(cleanKey) || 1) - 1;
          if (rem <= 0) activeCounts.delete(cleanKey);
          else activeCounts.set(cleanKey, rem);
        }
      });

    const settledPromise = next.then(() => resultMeta);
    queues.set(cleanKey, next);
    next.finally(() => {
      if (queues.get(cleanKey) === next) {
        queues.delete(cleanKey);
      }
    });
    return settledPromise;
  };

  const flush = async (key?: string): Promise<{ waitedMs: number; flushedKeys: number }> => {
    const t0 = nowFn();
    if (key !== undefined && key !== null && key !== '') {
      const cleanKey = String(key);
      const pending = queues.get(cleanKey);
      if (!pending) return { waitedMs: 0, flushedKeys: 0 };
      await pending.catch(() => {});
      const waitedMs = Math.max(0, nowFn() - t0);
      totalFlushWaitMs += waitedMs;
      flushCount += 1;
      return { waitedMs, flushedKeys: 1 };
    }
    const all = Array.from(queues.values());
    if (all.length === 0) return { waitedMs: 0, flushedKeys: 0 };
    await Promise.allSettled(all);
    const waitedMs = Math.max(0, nowFn() - t0);
    totalFlushWaitMs += waitedMs;
    flushCount += 1;
    return { waitedMs, flushedKeys: all.length };
  };

  const hasPending = (key?: string): boolean => {
    if (key) return (activeCounts.get(String(key)) || 0) > 0;
    return activeCounts.size > 0;
  };

  const getStats = () => ({
    scheduledCount,
    completedCount,
    failedCount,
    inFlightCount: Array.from(activeCounts.values()).reduce((a, b) => a + b, 0),
    totalDurationMs: Math.round(totalDurationMs),
    totalFlushWaitMs: Math.round(totalFlushWaitMs),
    overlapWaitSavedMs: Math.max(0, Math.round(totalDurationMs - totalFlushWaitMs)),
    flushCount,
  });

  return {
    schedule,
    flush,
    hasPending,
    getStats,
  };
}
