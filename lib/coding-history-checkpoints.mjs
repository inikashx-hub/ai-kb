/**
 * lib/coding-history-checkpoints.mjs
 *
 * Extracted diff inspection, FeAVL version history & rollback, TypeScript/syntax
 * diagnostics, turn checkpoints/rewind, and DeltaBox checkpoint management from
 * server-coding.mjs.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  buildDeltaBoxTimelineSummary,
  buildTurnCheckpointRecord,
  evaluateExpectedWorktreeEpoch,
  evaluateWriteLeaseConflict,
  selectBacktrackTarget,
} from '../web/lib/coding-session-core.mjs';
import {
  DEFAULT_MAX_PATCH_BYTES,
  truncatePatchWithNotice,
} from './coding-sandbox-policy.mjs';
import {
  hydrateSnapshotFromTreeOid,
  parseNumstatDiff,
  parseTscOutputLines,
  resolveInsideDir,
  resolveTscBinary,
  restoreWorktreeSnapshot,
  runGitSync,
} from './coding-worktree-helpers.mjs';

export function createCodingHistoryCheckpointsManager({
  requireSession,
  getOrCreateTeamBoard,
  snapshotWorkspaceFiles,
  recordDeltaBoxCheckpoint,
  bumpWorktreeEpoch,
  persistCodingState,
  emitSessionEvent,
  recordSessionFailure,
  clearSessionFailures,
}) {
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
          console.warn(`[coding-history] getDiff untracked read failed for ${uPath}:`, String(err?.message || err));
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
    } catch (err) {
      console.warn(`[coding-history] Checkpoint commit ref failed for session ${s.sessionId}:`, String(err?.message || err));
    } finally {
      try {
        if (fs.existsSync(tmpIndexPath)) fs.unlinkSync(tmpIndexPath);
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[coding-history] tmpIndex cleanup failed for ${tmpIndexPath}:`, String(err?.message || err));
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

    snapshotWorkspaceFiles(s, 'pre_rewind');

    const diffStatRes = runGitSync(s.worktreeDir, ['diff', '--name-only', target.gitCommit]);
    const changedFiles = String(diffStatRes.stdout || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    const restoreRes = runGitSync(s.worktreeDir, ['read-tree', '--reset', '-u', target.gitCommit]);
    if (!restoreRes.ok) {
      return { ok: false, status: 500, error: restoreRes.stderr || 'Failed to restore worktree tree.' };
    }
    runGitSync(s.worktreeDir, ['clean', '-fd']);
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

  return {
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
  };
}
