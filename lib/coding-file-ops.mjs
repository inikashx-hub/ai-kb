/**
 * lib/coding-file-ops.mjs
 *
 * Extracted worktree file operations subsystem from server-coding.mjs:
 * listFiles, readFile, writeFile, editFile, applyPatch, and grepFiles.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  applyHunksToText,
  evaluateExecutionPermission,
  evaluateExpectedWorktreeEpoch,
  evaluateWriteLeaseConflict,
  matchCodingGlob,
  parseCodexOrUnifiedPatch,
} from '../web/lib/coding-session-core.mjs';
import {
  DEFAULT_LIST_FILES_MAX_RESULTS,
  DEFAULT_LIST_FILES_WALK_CAP,
  DEFAULT_MAX_WRITE_BYTES,
  MAX_LIST_FILES_RESULTS,
} from './coding-sandbox-policy.mjs';
import {
  applyExactEdit,
  applySymbolEdit,
  computeLineDiff,
  evaluateMinimalEditGuardrail,
  parseSymbolHeader,
  runStaticDiagnostics,
} from '../code/workspace-core.mjs';
import {
  captureWorktreeSnapshot,
  checkChangedFilesDiagnosticsDelta,
  formatLineNumbered,
  parseGitStatusMap,
  resolveInsideDir,
  restoreWorktreeSnapshot,
  walkTrackableFiles,
} from './coding-worktree-helpers.mjs';

export function createCodingFileOpsManager({
  requireSession,
  getWorkspacePermissionPolicy,
  getOrCreateTeamBoard,
  recordDeltaBoxCheckpoint,
  bumpWorktreeEpoch,
  persistCodingState,
  emitSessionEvent,
}) {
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
          console.warn(`[coding-file-ops] listFiles stat failed for ${rel}:`, String(err?.message || err));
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
          console.warn(`[coding-file-ops] writeFile pre-write backup read failed for ${cleanRel}:`, String(err?.message || err));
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
            console.warn(`[coding-file-ops] editFile rollback write failed for ${absPath}:`, String(rbErr?.message || rbErr));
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
            console.warn(`[coding-file-ops] applyPatch backup read failed for ${target.relPath}:`, String(err?.message || err));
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
          console.warn(`[coding-file-ops] pre-delete snapshot read failed for ${target.relPath}:`, String(err?.message || err));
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
          console.warn(`[coding-file-ops] applyPatch in-memory rollback failed for ${b.restorePath || b.removeDest}:`, String(rbErr?.message || rbErr));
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
              console.warn(`[coding-file-ops] applyPatch move dest backup read failed for ${destRel}:`, String(err?.message || err));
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
      } catch (err) {
        console.warn(`[coding-file-ops] grepFiles read failed for ${rel}:`, String(err?.message || err));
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

  return {
    listFiles,
    readFile,
    writeFile,
    editFile,
    applyPatch,
    grepFiles,
  };
}
