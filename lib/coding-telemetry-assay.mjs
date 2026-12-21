/**
 * lib/coding-telemetry-assay.mjs
 *
 * Extracted cohesive persistence & telemetry subsystem for server-coding.mjs (Step 8):
 *   1. LEGO-RL JSONL trajectory store (per-workspace runs & steps).
 *   2. Assay content-addressed SHA-256 worktree hashing & evidence decay refresh.
 *   3. Stratum repo memory file store & git-log extraction helpers.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  LEGO_RL_SCHEMA_VERSION,
  createEmptyAssayLedger,
  createEmptyStratumStore,
  evaluateAssayEvidenceDecay,
  getAssayVerificationStatus,
  normalizeAssayLedger,
  normalizeStratumStore,
  recordAssayEvidence,
  serializeLegoRlTrajectoryJsonl,
} from '../web/lib/coding-session-core.mjs';

export function createCodingTelemetryAndAssayStore({
  resolvedDataDir,
  normalizeWorkspaceId,
  writeJsonAtomicSync,
  emitSessionEvent,
  resolveInsideDir,
  runGitSync,
  maxTrajectoriesPerWs = 250,
}) {
  const legoTrajectoriesDir = path.resolve(resolvedDataDir, 'lego-rl-trajectories');
  const legoTrajectoriesCache = new Map(); // workspaceId -> LegoRlRunTrajectory[]
  const stratumDir = path.resolve(resolvedDataDir, 'stratum-memory');
  fs.mkdirSync(stratumDir, { recursive: true });
  const stratumStores = new Map(); // repoKey -> StratumStoreState

  const getLegoTrajectoryRunsPath = (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    return path.resolve(legoTrajectoriesDir, `${cleanWs}.runs.jsonl`);
  };

  const getLegoTrajectoryStepsPath = (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    return path.resolve(legoTrajectoriesDir, `${cleanWs}.steps.jsonl`);
  };

  const loadWorkspaceLegoTrajectories = (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    if (legoTrajectoriesCache.has(cleanWs)) return legoTrajectoriesCache.get(cleanWs);
    const items = [];
    const runsPath = getLegoTrajectoryRunsPath(cleanWs);
    try {
      if (fs.existsSync(runsPath)) {
        const raw = fs.readFileSync(runsPath, 'utf8');
        for (const line of raw.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const obj = JSON.parse(trimmed);
            if (obj && obj.schemaVersion === LEGO_RL_SCHEMA_VERSION && obj.trajectoryId) {
              items.push(obj);
            }
          } catch (err) {
            console.warn('[coding-telemetry-assay] Skipping malformed LEGO-RL trajectory line:', String(err?.message || err));
          }
        }
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        console.warn(`[coding-telemetry-assay] Failed loading LEGO-RL trajectories from ${runsPath}:`, String(err?.message || err));
      }
    }
    const capped = items.slice(-maxTrajectoriesPerWs);
    legoTrajectoriesCache.set(cleanWs, capped);
    return capped;
  };

  const recordLegoRlTrajectory = (trajectory, { workspaceId = '' } = {}) => {
    if (!trajectory || typeof trajectory !== 'object' || !trajectory.trajectoryId) {
      return { ok: false, error: 'Invalid LEGO-RL trajectory payload.' };
    }
    const cleanWs = normalizeWorkspaceId(workspaceId || trajectory.workspaceId || 'default');
    const normalized = {
      ...trajectory,
      schemaVersion: LEGO_RL_SCHEMA_VERSION,
      workspaceId: cleanWs,
    };
    const list = loadWorkspaceLegoTrajectories(cleanWs);
    const existingIdx = list.findIndex(item => item.trajectoryId === normalized.trajectoryId);
    if (existingIdx >= 0) list[existingIdx] = normalized;
    else list.push(normalized);
    if (list.length > maxTrajectoriesPerWs) {
      list.splice(0, list.length - maxTrajectoriesPerWs);
    }
    legoTrajectoriesCache.set(cleanWs, list);

    try {
      fs.mkdirSync(legoTrajectoriesDir, { recursive: true });
      const runsPath = getLegoTrajectoryRunsPath(cleanWs);
      const stepsPath = getLegoTrajectoryStepsPath(cleanWs);
      fs.appendFileSync(runsPath, `${JSON.stringify(normalized)}\n`, { encoding: 'utf8', mode: 0o600 });
      const stepLines = serializeLegoRlTrajectoryJsonl(normalized);
      if (stepLines) {
        fs.appendFileSync(stepsPath, stepLines, { encoding: 'utf8', mode: 0o600 });
      }
    } catch (err) {
      console.warn('[coding-telemetry-assay] Failed persisting LEGO-RL trajectory:', String(err?.message || err));
    }

    if (normalized.sessionId) {
      emitSessionEvent(normalized.sessionId, {
        type: 'lego_rl_trajectory_recorded',
        sessionId: normalized.sessionId,
        trajectoryId: normalized.trajectoryId,
        source: normalized.source || 'live_loop',
        resolved: Boolean(normalized.resolved),
        reward: Number(normalized.reward || 0),
        stepCount: Array.isArray(normalized.steps) ? normalized.steps.length : 0,
      });
    }
    return {
      ok: true,
      trajectoryId: normalized.trajectoryId,
      workspaceId: cleanWs,
      stepCount: Array.isArray(normalized.steps) ? normalized.steps.length : 0,
      reward: Number(normalized.reward || 0),
      resolved: Boolean(normalized.resolved),
    };
  };

  const listLegoRlTrajectories = ({
    workspaceId = 'default',
    sessionId = '',
    harnessVersion = '',
    source = '',
    limit = 50,
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    let list = [...loadWorkspaceLegoTrajectories(cleanWs)];
    if (sessionId) list = list.filter(t => String(t.sessionId || '') === String(sessionId));
    if (harnessVersion) list = list.filter(t => String(t.harnessVersion || '') === String(harnessVersion));
    if (source) list = list.filter(t => String(t.source || '') === String(source));
    const cap = Math.max(1, Math.min(maxTrajectoriesPerWs, Number(limit) || 50));
    const sliced = list.slice(-cap).reverse();
    return {
      ok: true,
      schemaVersion: LEGO_RL_SCHEMA_VERSION,
      workspaceId: cleanWs,
      total: list.length,
      trajectories: sliced,
    };
  };

  const getLegoRlTrajectory = ({ workspaceId = 'default', trajectoryId = '' } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const cleanId = String(trajectoryId || '').trim();
    const list = loadWorkspaceLegoTrajectories(cleanWs);
    const found = list.find(t => t.trajectoryId === cleanId) || null;
    if (!found) return { ok: false, status: 404, error: `Trajectory "${cleanId}" not found.` };
    return { ok: true, trajectory: found };
  };

  const exportLegoRlTrajectoriesJsonl = ({
    workspaceId = 'default',
    sessionId = '',
    harnessVersion = '',
    source = '',
    limit = 100,
  } = {}) => {
    const listed = listLegoRlTrajectories({ workspaceId, sessionId, harnessVersion, source, limit });
    const ordered = [...listed.trajectories].reverse();
    return {
      ok: true,
      schemaVersion: LEGO_RL_SCHEMA_VERSION,
      workspaceId: listed.workspaceId,
      trajectoryCount: ordered.length,
      jsonl: serializeLegoRlTrajectoryJsonl(ordered),
    };
  };

  const computeWorktreeFileHashes = (worktreeDir, relPaths = []) => {
    const out = {};
    if (!worktreeDir || !Array.isArray(relPaths) || relPaths.length === 0) return out;
    const seen = [];
    for (const raw of relPaths) {
      const clean = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
      if (!clean || seen.includes(clean)) continue;
      seen.push(clean);
      if (seen.length > 500) {
        console.warn(`[coding-telemetry-assay] Reached 500-file Assay hash cap; remaining files starting at "${clean}" skipped.`);
        break;
      }
      try {
        const { absPath } = resolveInsideDir(worktreeDir, clean);
        const st = fs.statSync(absPath);
        if (!st.isFile()) continue;
        if (st.size > 4 * 1024 * 1024) {
          console.warn(`[coding-telemetry-assay] Skipping Assay hash for "${clean}" (${st.size} bytes > 4 MB cap).`);
          continue;
        }
        const buf = fs.readFileSync(absPath);
        out[clean] = crypto.createHash('sha256').update(buf).digest('hex');
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[coding-telemetry-assay] Failed hashing file ${clean}:`, String(err?.message || err));
        }
      }
    }
    return out;
  };

  const refreshSessionAssayDecay = s => {
    if (!s || typeof s !== 'object') return null;
    if (!s.assayLedger || !Array.isArray(s.assayLedger.records)) return null;
    const freshRecords = s.assayLedger.records.filter(r => r && r.decayState === 'fresh');
    if (freshRecords.length === 0) return null;
    const boundPaths = [];
    for (const rec of freshRecords) {
      const fh = rec.fileHashes && typeof rec.fileHashes === 'object' ? rec.fileHashes : {};
      for (const p of Object.keys(fh)) {
        if (!boundPaths.includes(p)) boundPaths.push(p);
      }
    }
    const liveHashes = computeWorktreeFileHashes(s.worktreeDir, boundPaths);
    const decayReport = evaluateAssayEvidenceDecay(s.assayLedger, liveHashes, {
      currentWorktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
    });
    s.assayLedger = decayReport.ledger;
    return decayReport;
  };

  const recordSessionAssayChecks = (s, checks = [], boundFiles = []) => {
    if (!s || typeof s !== 'object' || !Array.isArray(checks) || checks.length === 0) {
      return getAssayVerificationStatus(s?.assayLedger);
    }
    const fileHashes = computeWorktreeFileHashes(s.worktreeDir, boundFiles);
    let ledger = s.assayLedger ? normalizeAssayLedger(s.assayLedger) : createEmptyAssayLedger();
    const epoch = Math.max(0, Number(s.worktreeEpoch) || 0);
    for (const check of checks) {
      if (!check || !check.kind) continue;
      const res = recordAssayEvidence(ledger, {
        kind: check.kind,
        command: check.command || '',
        passed: Boolean(check.passed),
        summary: check.summary || '',
        fileHashes,
        worktreeEpoch: epoch,
      });
      ledger = res.ledger;
    }
    s.assayLedger = ledger;
    return getAssayVerificationStatus(s.assayLedger);
  };

  const findFreshAssayRecord = (s, kind, command = '', requiredFiles = []) => {
    if (!s || typeof s !== 'object' || !s.assayLedger || !Array.isArray(s.assayLedger.records)) return null;
    const targetKind = String(kind || '').trim().toLowerCase();
    if (!targetKind) return null;
    const cleanCmd = String(command || '').trim();
    const normReq = [];
    for (const raw of Array.isArray(requiredFiles) ? requiredFiles : []) {
      const clean = String(raw || '').trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
      if (clean && !normReq.includes(clean)) normReq.push(clean);
    }
    if (normReq.length === 0) return null;

    for (let i = s.assayLedger.records.length - 1; i >= 0; i -= 1) {
      const rec = s.assayLedger.records[i];
      if (!rec || rec.kind !== targetKind) continue;
      if (rec.decayState !== 'fresh' || rec.passed !== true) continue;
      if (cleanCmd && String(rec.command || '').trim() !== cleanCmd) continue;
      const fh = rec.fileHashes && typeof rec.fileHashes === 'object' ? rec.fileHashes : {};
      const boundKeys = Object.keys(fh);
      if (boundKeys.length === 0) continue;
      const coversAll = normReq.every(p => Object.prototype.hasOwnProperty.call(fh, p));
      if (!coversAll) continue;
      return rec;
    }
    return null;
  };

  const resolveStratumRepoKey = (workspaceId = 'default', repoRoot = '') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    let realRoot = '';
    if (repoRoot) {
      try {
        realRoot = fs.realpathSync(repoRoot);
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[coding-telemetry-assay] Failed resolving realpath for ${repoRoot}:`, String(err?.message || err));
        }
        realRoot = path.resolve(repoRoot);
      }
    }
    return `${cleanWs}::${realRoot || 'workspace'}`;
  };

  const getStratumFilePath = repoKey => {
    const hash = crypto.createHash('sha256').update(String(repoKey || 'default')).digest('hex').slice(0, 20);
    const abs = path.resolve(stratumDir, `${hash}.json`);
    if (!abs.startsWith(stratumDir + path.sep)) {
      throw new Error('Stratum store path escapes data directory.');
    }
    return abs;
  };

  const loadStratumStore = (workspaceId = 'default', repoRoot = '') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const repoKey = resolveStratumRepoKey(cleanWs, repoRoot);
    if (stratumStores.has(repoKey)) return stratumStores.get(repoKey);
    let store = createEmptyStratumStore({ repoKey, workspaceId: cleanWs });
    try {
      const fp = getStratumFilePath(repoKey);
      if (fs.existsSync(fp)) {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
        store = normalizeStratumStore(parsed, { repoKey, workspaceId: cleanWs });
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        console.warn(`[coding-telemetry-assay] Failed loading Stratum store for ${repoKey}:`, String(err?.message || err));
      }
    }
    stratumStores.set(repoKey, store);
    return store;
  };

  const persistStratumStore = store => {
    if (!store || !store.repoKey) return;
    try {
      const fp = getStratumFilePath(store.repoKey);
      writeJsonAtomicSync(fp, store, 0o600);
    } catch (err) {
      console.warn(`[coding-telemetry-assay] Failed persisting Stratum store for ${store.repoKey}:`, String(err?.message || err));
    }
  };

  const getGitHeadCommit = dir => {
    if (!dir || !fs.existsSync(path.join(dir, '.git'))) return '';
    const r = runGitSync(dir, ['rev-parse', 'HEAD'], 8_000);
    return r.ok ? String(r.stdout || '').trim().slice(0, 64) : '';
  };

  const getGitChangedFilesBetween = (dir, fromCommit, toCommit = 'HEAD') => {
    if (!dir || !fromCommit || !fs.existsSync(path.join(dir, '.git'))) return [];
    const r = runGitSync(dir, ['diff', '--name-only', `${fromCommit}..${toCommit}`], 10_000);
    if (!r.ok) return [];
    return String(r.stdout || '')
      .split(/\r?\n/)
      .map(s => s.trim().replace(/\\/g, '/'))
      .filter(Boolean);
  };

  const readGitLogCoChangeRaw = (dir, maxCommits = 60) => {
    if (!dir || !fs.existsSync(path.join(dir, '.git'))) return '';
    const cap = Math.max(5, Math.min(200, Number(maxCommits) || 60));
    const r = runGitSync(dir, ['log', '-n', String(cap), '--format=__STRATUM_COMMIT__%H|%aI', '--name-only'], 12_000);
    return r.ok ? String(r.stdout || '') : '';
  };

  const readGitLogDistillRaw = (dir, maxCommits = 60) => {
    if (!dir || !fs.existsSync(path.join(dir, '.git'))) return '';
    const cap = Math.max(5, Math.min(200, Number(maxCommits) || 60));
    const r = runGitSync(
      dir,
      ['log', '-n', String(cap), '--format=__MEMCODER_COMMIT__%H%x1f%aI%x1f%s%x1f%b%n__MEMCODER_FILES__', '--name-only'],
      12_000
    );
    return r.ok ? String(r.stdout || '') : '';
  };

  return {
    legoTrajectoriesDir,
    stratumDir,
    stratumStores,
    getLegoTrajectoryRunsPath,
    getLegoTrajectoryStepsPath,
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
  };
}
