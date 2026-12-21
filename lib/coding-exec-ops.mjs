import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {
  spawn,
} from "node:child_process";
import {
  applyHunksToText,
  evaluateExpectedWorktreeEpoch,
  matchCodingGlob,
  parseCodexOrUnifiedPatch,
  DEFAULT_EGRESS_NETWORK_POLICY,
  SANDBOX_DENIED_CREDENTIAL_SUBPATHS,
  buildAllowlistedEgressEnv,
  buildSandboxedSpawnSpec,
  detectHardBlockedCommand,
  evaluateExecutionPermission,
  redactBrokeredSecretsFromOutput,
  sanitizeSandboxEnv,
  evaluateWriteLeaseConflict,
} from "../web/lib/coding-session-core.mjs";
import {
  ALLOWED_CODING_COMMANDS,
  DEFAULT_LIST_FILES_WALK_CAP,
  DEFAULT_MAX_WRITE_BYTES,
  resolveSandboxDockerImage,
} from "./coding-sandbox-policy.mjs";
import {
  normalizeWorkspaceId,
} from "../server-sandbox.mjs";
import {
  applyExactEdit,
  applySymbolEdit,
  computeLineDiff,
  evaluateMinimalEditGuardrail,
  parseSymbolHeader,
  runStaticDiagnostics,
} from "../code/workspace-core.mjs";
import {
  resolveInsideDir,
  isReadOnlyExecCommand,
  captureWorktreeSnapshot,
  listSnapshotChangedPaths,
  restoreWorktreeSnapshot,
  checkChangedFilesDiagnosticsDelta,
  walkTrackableFiles,
} from "./coding-worktree-helpers.mjs";

export function createCodingExecOps({
  getBgOnBroadcast,
  getBgOnTaskComplete,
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
  getOrCreateTeamBoard,
  getWorkspacePermissionPolicy,
  getDetectedSandboxCaps,
  collectKnownConnectorSecrets,
  microVmWorker,
  egressProxy,
  SHELL_BINARY_RE,
  COMPOUND_SHELL_SYNTAX_RE,
}) {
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
    if (typeof getBgOnBroadcast() === 'function') {
      try {
        getBgOnBroadcast()(payload);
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
    if (typeof getBgOnTaskComplete() !== 'function') return;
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
      .then(() => getBgOnTaskComplete()(payload))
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

  return {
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
  };
}
