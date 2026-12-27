/**
 * DeltaBox-style fast worktree checkpoint management (pure logic).
 *
 * Uses content-addressed Git tree OIDs captured via isolated temporary
 * GIT_INDEX_FILE snapshots so mutating edits, patches, and commands can
 * backtrack in milliseconds without touching .git/index or HEAD.
 */

export const DEFAULT_DELTABOX_MAX_CHECKPOINTS = 64;

const VALID_TREE_OID_RE = /^[a-f0-9]{40,64}$/i;

export interface DeltaBoxCheckpointRecord {
  id: string;
  sessionId: string;
  worktreeEpoch: number;
  treeOid: string;
  label: string;
  operation: string;
  targetPath: string;
  hypothesis: string;
  parentId: string;
  captureMs: number;
  fileCount: number;
  pinned: boolean;
  restoreMs: number;
  revertCount: number;
  createdAt: string;
  lastRevertedAt: string;
}

export interface CreateDeltaBoxCheckpointInput {
  id?: string;
  sessionId?: string;
  worktreeEpoch?: number;
  treeOid?: string;
  label?: string;
  operation?: string;
  targetPath?: string;
  hypothesis?: string;
  parentId?: string;
  captureMs?: number;
  fileCount?: number;
  pinned?: boolean;
  restoreMs?: number;
  revertCount?: number;
  createdAt?: string;
  lastRevertedAt?: string;
}

export interface BacktrackSelector {
  checkpointId?: string;
  stepsBack?: number;
  hypothesis?: string;
}

export interface BacktrackSelectionResult {
  ok: boolean;
  target: DeltaBoxCheckpointRecord | null;
  index: number;
  reason?: string;
  error?: string;
}

export interface DeltaBoxTimelineSummary {
  count: number;
  pinnedCount: number;
  latestId: string;
  latestTreeOid: string;
  latestEpoch: number;
  avgCaptureMs: number;
  maxCaptureMs: number;
  avgRestoreMs: number;
  maxRestoreMs: number;
  totalReverts: number;
}

function clampNonNegativeInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.floor(num);
}

function clampNonNegativeMs(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

function sanitizeText(value: unknown, maxLen: number): string {
  return String(value ?? '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, maxLen);
}

export function isValidDeltaBoxTreeOid(treeOid: unknown): boolean {
  return VALID_TREE_OID_RE.test(String(treeOid ?? '').trim());
}

export function createDeltaBoxCheckpointRecord(
  input: CreateDeltaBoxCheckpointInput = {}
): DeltaBoxCheckpointRecord {
  const treeOid = String(input.treeOid ?? '').trim().toLowerCase();
  const safeId = sanitizeText(input.id, 96) || `dbx_${Date.now().toString(36)}`;
  const createdAt = sanitizeText(input.createdAt, 64) || new Date().toISOString();
  return {
    id: safeId,
    sessionId: sanitizeText(input.sessionId, 128),
    worktreeEpoch: clampNonNegativeInt(input.worktreeEpoch, 0),
    treeOid: isValidDeltaBoxTreeOid(treeOid) ? treeOid : '',
    label: sanitizeText(input.label, 140),
    operation: sanitizeText(input.operation, 64) || 'checkpoint',
    targetPath: sanitizeText(input.targetPath, 260),
    hypothesis: sanitizeText(input.hypothesis, 240),
    parentId: sanitizeText(input.parentId, 96),
    captureMs: clampNonNegativeMs(input.captureMs),
    fileCount: clampNonNegativeInt(input.fileCount, 0),
    pinned: Boolean(input.pinned),
    restoreMs: clampNonNegativeMs(input.restoreMs),
    revertCount: clampNonNegativeInt(input.revertCount, 0),
    createdAt,
    lastRevertedAt: sanitizeText(input.lastRevertedAt, 64),
  };
}

/**
 * Skips redundant unpinned checkpoints when the content-addressed tree OID
 * matches the tip of the stack, keeping fast backtracking history tight
 * while preserving explicitly pinned or distinctly named manual snapshots.
 */
export function shouldDedupDeltaBoxCheckpoint(
  checkpoints: readonly DeltaBoxCheckpointRecord[] = [],
  nextTreeOid = '',
  label = '',
  pinned = false
): boolean {
  if (pinned) return false;
  if (!Array.isArray(checkpoints) || checkpoints.length === 0) return false;
  const cleanOid = String(nextTreeOid ?? '').trim().toLowerCase();
  if (!isValidDeltaBoxTreeOid(cleanOid)) return false;
  const latest = checkpoints[checkpoints.length - 1];
  if (!latest || String(latest.treeOid || '').toLowerCase() !== cleanOid) return false;
  const cleanLabel = sanitizeText(label, 140);
  if (!cleanLabel || cleanLabel === latest.label || cleanLabel.startsWith('pre:')) {
    return true;
  }
  return false;
}

/**
 * Prunes the DeltaBox stack to at most `maxCount` entries while always
 * retaining the root (index 0) snapshot and any pinned snapshots.
 */
export function pruneDeltaBoxStack(
  checkpoints: readonly DeltaBoxCheckpointRecord[] = [],
  maxCount: number = DEFAULT_DELTABOX_MAX_CHECKPOINTS
): DeltaBoxCheckpointRecord[] {
  if (!Array.isArray(checkpoints) || checkpoints.length === 0) return [];
  const cap = Math.max(1, clampNonNegativeInt(maxCount, DEFAULT_DELTABOX_MAX_CHECKPOINTS));
  if (checkpoints.length <= cap) return checkpoints.slice();

  let dropNeeded = checkpoints.length - cap;
  const keep = new Array<boolean>(checkpoints.length).fill(true);

  for (let i = 1; i < checkpoints.length && dropNeeded > 0; i += 1) {
    if (!checkpoints[i]?.pinned) {
      keep[i] = false;
      dropNeeded -= 1;
    }
  }

  return checkpoints.filter((_, idx) => keep[idx]);
}

/**
 * Resolves the target checkpoint for autonomous backtracking by explicit ID,
 * case-insensitive hypothesis match (newest first), or relative step offset.
 */
export function selectBacktrackTarget(
  checkpoints: readonly DeltaBoxCheckpointRecord[] = [],
  selector: BacktrackSelector = {}
): BacktrackSelectionResult {
  if (!Array.isArray(checkpoints) || checkpoints.length === 0) {
    return { ok: false, target: null, index: -1, error: 'No DeltaBox checkpoints available.' };
  }

  const cleanId = sanitizeText(selector.checkpointId, 96);
  if (cleanId) {
    for (let i = checkpoints.length - 1; i >= 0; i -= 1) {
      if (checkpoints[i]?.id === cleanId) {
        return { ok: true, target: checkpoints[i], index: i, reason: 'checkpoint_id' };
      }
    }
    return { ok: false, target: null, index: -1, error: `DeltaBox checkpoint "${cleanId}" not found.` };
  }

  const cleanHypothesis = sanitizeText(selector.hypothesis, 240).toLowerCase();
  if (cleanHypothesis) {
    for (let i = checkpoints.length - 1; i >= 0; i -= 1) {
      const candidate = checkpoints[i];
      const hay = `${candidate?.hypothesis || ''} ${candidate?.label || ''}`.toLowerCase();
      if (hay.includes(cleanHypothesis)) {
        return { ok: true, target: candidate, index: i, reason: 'hypothesis_match' };
      }
    }
    return { ok: false, target: null, index: -1, error: `No DeltaBox checkpoint matching hypothesis "${selector.hypothesis}".` };
  }

  if (selector.stepsBack !== undefined && selector.stepsBack !== null && selector.stepsBack !== ('' as unknown as number)) {
    const rawSteps = Number(selector.stepsBack);
    if (!Number.isFinite(rawSteps) || rawSteps < 0) {
      return { ok: false, target: null, index: -1, error: 'stepsBack must be a non-negative integer.' };
    }
    const steps = Math.floor(rawSteps);
    const idx = Math.max(0, checkpoints.length - 1 - steps);
    return { ok: true, target: checkpoints[idx], index: idx, reason: 'steps_back' };
  }

  const lastIdx = checkpoints.length - 1;
  return { ok: true, target: checkpoints[lastIdx], index: lastIdx, reason: 'latest' };
}

export function buildDeltaBoxTimelineSummary(
  checkpoints: readonly DeltaBoxCheckpointRecord[] = []
): DeltaBoxTimelineSummary {
  if (!Array.isArray(checkpoints) || checkpoints.length === 0) {
    return {
      count: 0,
      pinnedCount: 0,
      latestId: '',
      latestTreeOid: '',
      latestEpoch: 0,
      avgCaptureMs: 0,
      maxCaptureMs: 0,
      avgRestoreMs: 0,
      maxRestoreMs: 0,
      totalReverts: 0,
    };
  }

  let pinnedCount = 0;
  let captureSum = 0;
  let maxCaptureMs = 0;
  let restoreSum = 0;
  let restoreSamples = 0;
  let maxRestoreMs = 0;
  let totalReverts = 0;

  for (const cp of checkpoints) {
    if (!cp) continue;
    if (cp.pinned) pinnedCount += 1;
    const cap = clampNonNegativeMs(cp.captureMs);
    captureSum += cap;
    if (cap > maxCaptureMs) maxCaptureMs = cap;
    const revCount = clampNonNegativeInt(cp.revertCount, 0);
    totalReverts += revCount;
    if (revCount > 0 || (cp.restoreMs ?? 0) > 0) {
      const rest = clampNonNegativeMs(cp.restoreMs);
      restoreSum += rest;
      restoreSamples += 1;
      if (rest > maxRestoreMs) maxRestoreMs = rest;
    }
  }

  const latest = checkpoints[checkpoints.length - 1];
  return {
    count: checkpoints.length,
    pinnedCount,
    latestId: latest?.id || '',
    latestTreeOid: latest?.treeOid || '',
    latestEpoch: clampNonNegativeInt(latest?.worktreeEpoch, 0),
    avgCaptureMs: Math.round((captureSum / checkpoints.length) * 100) / 100,
    maxCaptureMs,
    avgRestoreMs: restoreSamples > 0 ? Math.round((restoreSum / restoreSamples) * 100) / 100 : 0,
    maxRestoreMs,
    totalReverts,
  };
}
