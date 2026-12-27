/**
 * lib/coding-team-board.mjs
 *
 * Extracted Agent Teams subsystem for server-coding.mjs:
 *   - Team task board DAG, claims, quarantine propagation, and messaging
 *   - File/symbol write leases with expiration pruning
 *   - Team permission requests & decisions
 *   - 3-layer STORM-style pre-merge gate for parallel child subagent worktrees
 */

import fs from 'node:fs';
import {
  appendProvenanceEdge,
  canClaimTeamTask,
  checkSymbolSignatureCompatibility,
  computeTaskBoardReadiness,
  createLeaseRecord,
  createTeamMessageRecord,
  createTeamPermissionRequest,
  createTeamTaskRecord,
  detectTaskBoardDagCycle,
  evaluateWriteLeaseConflict,
  normalizeProvenanceIds,
  pruneExpiredLeases,
  quarantineProvenanceSubgraph,
  runBuiltinPreToolHook,
  splitCodingShellCommand,
  summarizeTeamState,
} from '../web/lib/coding-session-core.mjs';
import { runStaticDiagnostics } from '../code/workspace-core.mjs';

export function createCodingTeamBoardManager({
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
}) {
  const getTeamState = ({ workspaceId = 'default', viewerName = 'coordinator' } = {}) => {
    const { ws, board } = getOrCreateTeamBoard(workspaceId);
    board.leases = pruneExpiredLeases(board.leases || []);
    return {
      ok: true,
      workspaceId: ws,
      tasks: board.tasks,
      messages: board.messages.slice(-80),
      permissions: board.permissions.slice(-40),
      leases: board.leases,
      readiness: computeTaskBoardReadiness(board.tasks),
      summary: summarizeTeamState({ ...board, viewerName }),
    };
  };

  const listTeamLeases = ({ workspaceId = 'default' } = {}) => {
    const { ws, board } = getOrCreateTeamBoard(workspaceId);
    board.leases = pruneExpiredLeases(board.leases || []);
    return { ok: true, workspaceId: ws, leases: board.leases };
  };

  const acquireTeamLease = ({
    workspaceId = 'default',
    owner = '',
    sessionId = '',
    branch = '',
    path: relPath = '',
    symbol = '',
    reason = '',
    ttlMs = undefined,
  } = {}) => {
    const { ws, board } = getOrCreateTeamBoard(workspaceId);
    board.leases = pruneExpiredLeases(board.leases || []);
    const conflictChk = evaluateWriteLeaseConflict(board.leases, { owner, path: relPath, symbol });
    if (!conflictChk.allowed) {
      return {
        ok: false,
        status: 409,
        leaseConflict: true,
        conflict: conflictChk.conflict,
        error: conflictChk.reason,
      };
    }
    const created = createLeaseRecord({ owner, sessionId, branch, path: relPath, symbol, reason, ttlMs });
    if (!created.ok) return { ok: false, status: 400, error: created.error };
    // Renew existing identical lease for same owner instead of duplicating
    const idx = board.leases.findIndex(
      l => l.owner === created.lease.owner && l.path === created.lease.path && l.symbol === created.lease.symbol
    );
    if (idx >= 0) board.leases[idx] = created.lease;
    else board.leases.push(created.lease);
    if (board.leases.length > 120) board.leases = board.leases.slice(-120);
    persistCodingState();
    return { ok: true, workspaceId: ws, lease: created.lease, leases: board.leases };
  };

  const releaseTeamLease = ({ workspaceId = 'default', leaseId = '', owner = '', path: relPath = '', symbol = '' } = {}) => {
    const { ws, board } = getOrCreateTeamBoard(workspaceId);
    board.leases = pruneExpiredLeases(board.leases || []);
    const before = board.leases.length;
    if (leaseId) {
      board.leases = board.leases.filter(l => !(l.id === String(leaseId) && (!owner || l.owner === String(owner))));
    } else if (owner && relPath) {
      const cleanOwner = String(owner).trim();
      const cleanPath = sanitizeRelPath(relPath);
      const cleanSym = String(symbol || '').trim();
      board.leases = board.leases.filter(
        l => !(l.owner === cleanOwner && l.path === cleanPath && (!cleanSym || l.symbol === cleanSym))
      );
    } else if (owner) {
      const cleanOwner = String(owner).trim();
      board.leases = board.leases.filter(l => l.owner !== cleanOwner);
    }
    const released = before - board.leases.length;
    if (released > 0) persistCodingState();
    return { ok: true, workspaceId: ws, released, leases: board.leases };
  };

  const createTeamTask = ({
    workspaceId = 'default',
    title = '',
    description = '',
    priority = 'normal',
    blockedBy = [],
    provenanceId = [],
    tags = [],
    createdBy = 'coordinator',
  } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const parentTasks = (Array.isArray(blockedBy) ? blockedBy : [])
      .map(id => board.tasks.find(t => t.id === String(id)))
      .filter(Boolean);
    const inheritedProvenance = normalizeProvenanceIds(
      provenanceId,
      blockedBy,
      ...parentTasks.map(t => t.provenanceId || [])
    );
    const built = createTeamTaskRecord({ title, description, priority, blockedBy, provenanceId: inheritedProvenance, tags, createdBy });
    if (!built.ok) return { ok: false, status: 400, error: built.error };
    if (detectTaskBoardDagCycle(board.tasks, built.task.id, built.task.blockedBy || [])) {
      return { ok: false, status: 400, error: 'Task dependency cycle detected in Team Task Board DAG.' };
    }
    const taintedParent = parentTasks.find(t => t.quarantined || t.status === 'quarantined')
      || board.tasks.find(t => t.quarantined && inheritedProvenance.includes(t.id))
      || board.messages.find(m => m.quarantined && inheritedProvenance.includes(m.id));
    if (taintedParent) {
      built.task.previousStatus = built.task.status;
      built.task.quarantined = true;
      built.task.status = 'quarantined';
      built.task.taintOriginId = taintedParent.taintOriginId || taintedParent.id;
      built.task.quarantineReason = taintedParent.quarantineReason || `Inherited quarantine from ${taintedParent.id}`;
      built.task.quarantinedBy = taintedParent.quarantinedBy || 'airlock';
      built.task.quarantinedAt = new Date().toISOString();
    }
    board.tasks.push(built.task);
    if (board.tasks.length > 120) board.tasks = board.tasks.slice(-120);
    persistCodingState();
    return { ok: true, task: built.task, quarantined: Boolean(built.task.quarantined), summary: summarizeTeamState(board) };
  };

  const quarantineTeamOutput = ({ workspaceId = 'default', originId = '', reason = '', flaggedBy = 'airlock' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const report = quarantineProvenanceSubgraph(board, originId, { reason, flaggedBy });
    if (!report.ok) return { ok: false, status: 400, error: report.reason, report };
    persistCodingState();
    return { ok: true, report, summary: summarizeTeamState(board) };
  };

  const updateTeamTask = ({
    workspaceId = 'default',
    taskId = '',
    action = 'claim',
    agentName = 'worker-1',
    reason = '',
    flaggedBy = 'airlock',
  } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const task = board.tasks.find(t => t.id === String(taskId || '').trim());
    if (!task) return { ok: false, status: 404, error: 'Team task not found.' };
    const actor = String(agentName || 'worker-1').trim().slice(0, 64);
    const act = String(action || 'claim').trim().toLowerCase();
    const nowIso = new Date().toISOString();

    if (act === 'quarantine') {
      const report = quarantineProvenanceSubgraph(board, task.id, {
        reason: reason || `Task ${task.id} flagged by ${flaggedBy}`,
        flaggedBy: flaggedBy || actor,
        nowIso,
      });
      persistCodingState();
      return { ok: true, task, report, quarantined: true, summary: summarizeTeamState(board) };
    } else if (act === 'claim' || act === 'start') {
      const check = canClaimTeamTask(task, board.tasks, actor);
      if (!check.ok) return { ok: false, status: 409, quarantined: Boolean(check.quarantined), error: check.reason };
      task.assignee = actor;
      task.status = act === 'start' ? 'in_progress' : 'claimed';
      task.updatedAt = nowIso;
    } else if (act === 'release') {
      if (task.quarantined || task.status === 'quarantined') {
        return { ok: false, status: 409, quarantined: true, error: `Airlock quarantine: ${task.quarantineReason || 'cannot release quarantined task'}.` };
      }
      task.assignee = '';
      task.status = task.blockedBy.some(id => board.tasks.find(x => x.id === id && x.status !== 'done')) ? 'blocked' : 'todo';
      task.updatedAt = nowIso;
    } else if (act === 'complete' || act === 'done') {
      if (task.quarantined || task.status === 'quarantined') {
        return { ok: false, status: 409, quarantined: true, error: `Airlock quarantine: ${task.quarantineReason || 'cannot complete quarantined task'}.` };
      }
      task.status = 'done';
      if (!task.assignee) task.assignee = actor;
      task.updatedAt = nowIso;
      for (const other of board.tasks) {
        if (!other.quarantined && other.status === 'blocked' && other.blockedBy.includes(task.id)) {
          const remaining = other.blockedBy.some(id => board.tasks.find(x => x.id === id && x.status !== 'done'));
          if (!remaining) {
            other.status = 'todo';
            other.updatedAt = nowIso;
          }
        }
      }
    } else if (act === 'reopen') {
      if (task.quarantined || task.status === 'quarantined') {
        return { ok: false, status: 409, quarantined: true, error: `Airlock quarantine: ${task.quarantineReason || 'cannot reopen quarantined task'}.` };
      }
      task.status = 'todo';
      task.updatedAt = nowIso;
    } else {
      return { ok: false, status: 400, error: `Unknown task action "${action}".` };
    }
    persistCodingState();
    return { ok: true, task, summary: summarizeTeamState(board) };
  };

  const sendTeamMessage = ({
    workspaceId = 'default',
    from = 'coordinator',
    to = 'broadcast',
    body = '',
    taskId = '',
    replyToId = '',
    provenanceId = [],
    flagged = false,
    flagReason = '',
  } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const parentTask = taskId ? board.tasks.find(t => t.id === String(taskId).trim()) : null;
    const parentMsg = replyToId ? board.messages.find(m => m.id === String(replyToId).trim()) : null;
    const inheritedProvenance = normalizeProvenanceIds(
      provenanceId,
      taskId,
      replyToId,
      parentTask?.provenanceId || [],
      parentMsg?.provenanceId || []
    );
    const built = createTeamMessageRecord({ from, to, body, taskId, replyToId, provenanceId: inheritedProvenance });
    if (!built.ok) return { ok: false, status: 400, error: built.error };
    if (parentTask || parentMsg) {
      appendProvenanceEdge(built.message, [parentTask?.id || '', parentMsg?.id || '']);
    }
    board.messages.push(built.message);
    if (board.messages.length > 200) board.messages = board.messages.slice(-200);

    const secretCheck = runBuiltinPreToolHook('block-secrets', { toolName: 'team_send_message', args: { body } });
    let quarantine = null;
    if (flagged || secretCheck.blocked) {
      quarantine = quarantineProvenanceSubgraph(board, built.message.id, {
        reason: flagReason || secretCheck.summary || 'Flagged team message output',
        flaggedBy: secretCheck.blocked ? 'hook:block-secrets' : 'airlock',
      });
    } else if (parentTask?.quarantined || parentMsg?.quarantined) {
      const origin = parentTask?.quarantined ? parentTask : parentMsg;
      built.message.quarantined = true;
      built.message.taintOriginId = origin.taintOriginId || origin.id;
      built.message.quarantineReason = origin.quarantineReason || `Inherited quarantine from ${origin.id}`;
      built.message.quarantinedBy = origin.quarantinedBy || 'airlock';
      built.message.quarantinedAt = new Date().toISOString();
    }

    persistCodingState();
    return {
      ok: true,
      message: built.message,
      quarantined: Boolean(built.message.quarantined),
      ...(quarantine ? { quarantine } : {}),
      summary: summarizeTeamState(board),
    };
  };

  const markTeamMessagesRead = ({ workspaceId = 'default', viewerName = 'coordinator' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const viewer = String(viewerName || 'coordinator').trim().slice(0, 64);
    for (const m of board.messages) {
      if ((m.to === 'broadcast' || m.to === viewer) && !m.readBy.includes(viewer)) {
        m.readBy.push(viewer);
      }
    }
    persistCodingState();
    return { ok: true, summary: summarizeTeamState({ ...board, viewerName: viewer }) };
  };

  const requestTeamPermission = ({ workspaceId = 'default', agentName = '', toolName = '', summary = '', risk = 'medium' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const built = createTeamPermissionRequest({ agentName, toolName, summary, risk });
    if (!built.ok) return { ok: false, status: 400, error: built.error };
    board.permissions.push(built.request);
    if (board.permissions.length > 80) board.permissions = board.permissions.slice(-80);
    persistCodingState();
    return { ok: true, request: built.request, summary: summarizeTeamState(board) };
  };

  const mergeSubagentWorktree = async ({
    workspaceId = 'default',
    sessionId = '',
    childSessionId = '',
    childBranch = '',
    dryRun = true,
    verifyCommand = '',
  } = {}) => {
    const parentChk = requireSession(workspaceId, sessionId);
    if (!parentChk.ok) return parentChk;
    const parent = parentChk.session;
    if (!parent.isGitWorktree) {
      return { ok: false, status: 400, error: 'Parent session is not a git worktree.' };
    }

    let child = null;
    if (childSessionId) {
      const childChk = requireSession(workspaceId, childSessionId);
      if (!childChk.ok) return childChk;
      child = childChk.session;
    }

    const rawChildRef = String(childBranch || child?.branch || '').trim();
    if (!rawChildRef || rawChildRef.startsWith('-') || !/^[A-Za-z0-9._/\-]+$/.test(rawChildRef)) {
      return { ok: false, status: 400, error: 'Valid childBranch or childSessionId is required.' };
    }
    if (rawChildRef === parent.branch) {
      return { ok: false, status: 400, error: 'Child branch must differ from parent branch.' };
    }

    const safeAbort = () => {
      try {
        runGitSync(parent.worktreeDir, ['merge', '--abort'], 10_000);
      } catch (err) {
        console.warn('[coding-team-board] git merge --abort failed:', String(err?.message || err));
      }
    };

    const mergeBaseRes = runGitSync(parent.worktreeDir, ['merge-base', 'HEAD', rawChildRef], 10_000);
    if (!mergeBaseRes.ok || !String(mergeBaseRes.stdout || '').trim()) {
      return { ok: false, status: 400, error: `Cannot find merge-base between HEAD and "${rawChildRef}".` };
    }
    const mergeBase = String(mergeBaseRes.stdout || '').trim();

    const listDiffFiles = (a, b) => {
      const r = runGitSync(parent.worktreeDir, ['diff', '--name-only', a, b], 10_000);
      if (!r.ok) return [];
      return String(r.stdout || '')
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean);
    };

    const parentChanged = new Set(listDiffFiles(mergeBase, 'HEAD'));
    const childChanged = new Set(listDiffFiles(mergeBase, rawChildRef));
    const sharedFiles = Array.from(parentChanged).filter(f => childChanged.has(f));
    const allChanged = Array.from(new Set([...parentChanged, ...childChanged]));

    const signatureIssues = [];
    const readGitShow = (ref, file) => {
      const r = runGitSync(parent.worktreeDir, ['show', `${ref}:${file}`], 10_000);
      return r.ok ? String(r.stdout || '') : '';
    };
    const sharedJsTs = sharedFiles.filter(rel => /\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/i.test(rel));
    for (const rel of sharedJsTs) {
      const baseText = readGitShow(mergeBase, rel);
      const parentText = readGitShow('HEAD', rel);
      const childText = readGitShow(rawChildRef, rel);
      const issues = checkSymbolSignatureCompatibility(rel, baseText, parentText, childText);
      signatureIssues.push(...issues);
    }
    const sigErrors = signatureIssues.filter(i => i.severity === 'error');
    const signatureLayer = {
      ok: sigErrors.length === 0,
      summary: sigErrors.length === 0
        ? (signatureIssues.length
          ? `${signatureIssues.length} warning(s) across ${sharedFiles.length} shared file(s).`
          : `Compatible across ${sharedFiles.length} shared file(s).`)
        : `${sigErrors.length} breaking signature conflict(s) across shared file(s).`,
      details: { issues: signatureIssues, lspChecked: false, lspSymbolsCount: 0 },
    };

    const mergeRes = runGitSync(parent.worktreeDir, ['merge', '--no-commit', '--no-ff', rawChildRef], 20_000);
    const textualOk = mergeRes.ok;
    const conflictFiles = textualOk
      ? []
      : String(runGitSync(parent.worktreeDir, ['diff', '--name-only', '--diff-filter=U'], 10_000).stdout || '')
          .split(/\r?\n/)
          .map(s => s.trim())
          .filter(Boolean);
    const textualLayer = {
      ok: textualOk,
      summary: textualOk
        ? `Clean textual merge of "${rawChildRef}" (${childChanged.size} child file(s)).`
        : `Textual merge conflict in ${conflictFiles.length || '1+'} file(s).`,
      details: { conflictFiles, stderr: String(mergeRes.stderr || '').slice(0, 600) },
    };

    if (!textualOk) {
      safeAbort();
      return {
        ok: false,
        status: 409,
        dryRun: Boolean(dryRun),
        merged: false,
        parentBranch: parent.branch,
        childBranch: rawChildRef,
        sharedFiles,
        layers: {
          textualMerge: textualLayer,
          verification: { ok: false, summary: 'Skipped due to Layer 1 merge conflict.' },
          signatureCompatibility: signatureLayer,
        },
        signatureIssues,
        error: textualLayer.summary,
      };
    }

    const diagErrors = [];
    for (const rel of allChanged.slice(0, 60)) {
      if (!/\.(?:[cm]?js|[cm]?ts|jsx|tsx|json)$/i.test(rel)) continue;
      try {
        const safe = resolveInsideDir(parent.worktreeDir, rel);
        if (!fs.existsSync(safe.absPath) || !fs.statSync(safe.absPath).isFile()) continue;
        const diag = runStaticDiagnostics(fs.readFileSync(safe.absPath, 'utf8'), safe.relPath);
        if (!diag.ok) {
          diagErrors.push({ path: safe.relPath, summary: diag.summary || 'syntax error' });
        }
      } catch (err) {
        console.warn('[coding-team-board] file diagnostics check failed:', String(err?.message || err));
      }
    }

    let verifyCmdRes = null;
    if (diagErrors.length === 0 && verifyCommand && String(verifyCommand).trim()) {
      const parsedCmd = splitCodingShellCommand(String(verifyCommand).trim());
      if (!parsedCmd.command) {
        verifyCmdRes = { ok: false, exitCode: 1, error: 'Verification command could not be parsed.' };
      } else {
        verifyCmdRes = await execInSession({
          workspaceId,
          sessionId: parent.sessionId,
          command: parsedCmd.command,
          args: parsedCmd.args || [],
          timeoutMs: 45_000,
        });
      }
    }
    const verifyOk = diagErrors.length === 0 && (!verifyCmdRes || (verifyCmdRes.ok && Number(verifyCmdRes.exitCode ?? 0) === 0));
    const verificationLayer = {
      ok: verifyOk,
      summary: verifyOk
        ? (verifyCmdRes ? `Diagnostics + "${verifyCommand}" passed.` : `Static diagnostics passed (${allChanged.length} file(s)).`)
        : (diagErrors.length
          ? `${diagErrors.length} file(s) failed syntax diagnostics after merge.`
          : `Verification command failed: ${verifyCmdRes?.error || verifyCmdRes?.stderr || `exit ${verifyCmdRes?.exitCode}`}`),
      details: { diagErrors, ...(verifyCmdRes ? { exitCode: verifyCmdRes.exitCode, stdout: String(verifyCmdRes.stdout || '').slice(0, 800), stderr: String(verifyCmdRes.stderr || '').slice(0, 800) } : {}) },
    };

    if (sharedJsTs.length > 0 && resolveLocalTscBin()) {
      try {
        let lspSymbolsCount = 0;
        const lspIssues = [];
        for (const rel of sharedJsTs.slice(0, 12)) {
          const safe = resolveInsideDir(parent.worktreeDir, rel);
          if (!fs.existsSync(safe.absPath) || !fs.statSync(safe.absPath).isFile()) continue;
          await runTsLspSession(parent.worktreeDir, rel, async ({ request, resolveTarget }) => {
            const tgt = resolveTarget(rel);
            if (!tgt?.ok) return;
            const symRes = await request('textDocument/documentSymbol', {
              textDocument: { uri: tgt.uri },
            });
            const countItems = items => {
              if (!Array.isArray(items)) return 0;
              return items.reduce((n, it) => n + 1 + countItems(it?.children), 0);
            };
            lspSymbolsCount += countItems(symRes);
            const diagRes = await request('textDocument/diagnostic', {
              textDocument: { uri: tgt.uri },
            }).catch(() => null);
            const items = Array.isArray(diagRes?.items) ? diagRes.items : [];
            for (const d of items) {
              if (Number(d?.severity) === 1) {
                lspIssues.push({
                  file: rel,
                  symbol: '',
                  severity: 'error',
                  message: `LSP error on merged file: ${String(d?.message || '').slice(0, 200)}`,
                });
              }
            }
          });
        }
        signatureLayer.details.lspChecked = true;
        signatureLayer.details.lspSymbolsCount = lspSymbolsCount;
        if (lspIssues.length > 0) {
          signatureIssues.push(...lspIssues);
          signatureLayer.details.issues = signatureIssues;
          signatureLayer.ok = false;
          signatureLayer.summary = `${signatureIssues.filter(i => i.severity === 'error').length} signature/LSP conflict(s) across ${sharedJsTs.length} shared file(s).`;
        } else if (signatureLayer.ok) {
          signatureLayer.summary = `Compatible across ${sharedJsTs.length} shared file(s) (LSP verified ${lspSymbolsCount} symbol(s)).`;
        }
      } catch (lspErr) {
        console.warn('[coding-team-board] LSP merge check failed:', String(lspErr?.message || lspErr));
        signatureLayer.details.lspChecked = false;
      }
    }

    const allOk = textualLayer.ok && verificationLayer.ok && signatureLayer.ok;
    let merged = false;
    if (dryRun || !allOk) {
      safeAbort();
    } else {
      const commitRes = runGitSync(parent.worktreeDir, ['commit', '--no-edit'], 15_000);
      if (!commitRes.ok) {
        safeAbort();
        return {
          ok: false,
          status: 500,
          dryRun: false,
          merged: false,
          parentBranch: parent.branch,
          childBranch: rawChildRef,
          sharedFiles,
          layers: { textualMerge: textualLayer, verification: verificationLayer, signatureCompatibility: signatureLayer },
          signatureIssues,
          error: `Merge commit failed: ${String(commitRes.stderr || commitRes.stdout || '').slice(0, 300)}`,
        };
      }
      merged = true;
      for (const rel of childChanged) {
        if (!parent.modifiedFiles) parent.modifiedFiles = new Set();
        parent.modifiedFiles.add(rel);
      }
      bumpWorktreeEpoch(parent, 'merge_subagent');
      persistCodingState();
    }

    return {
      ok: allOk,
      status: allOk ? 200 : 409,
      dryRun: Boolean(dryRun),
      merged,
      parentBranch: parent.branch,
      childBranch: rawChildRef,
      sharedFiles,
      layers: {
        textualMerge: textualLayer,
        verification: verificationLayer,
        signatureCompatibility: signatureLayer,
      },
      signatureIssues,
      ...(allOk ? {} : { error: !verificationLayer.ok ? verificationLayer.summary : signatureLayer.summary }),
    };
  };

  const resolveTeamPermission = ({ workspaceId = 'default', requestId = '', decision = 'approved_once', decidedBy = 'user' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const reqObj = board.permissions.find(p => p.id === String(requestId || '').trim());
    if (!reqObj) return { ok: false, status: 404, error: 'Permission request not found.' };
    const dec = String(decision || '').trim().toLowerCase();
    if (dec !== 'approved_once' && dec !== 'approved_always' && dec !== 'denied') {
      return { ok: false, status: 400, error: `Invalid decision "${decision}".` };
    }
    reqObj.status = dec;
    reqObj.decidedBy = String(decidedBy || 'user').trim().slice(0, 64);
    reqObj.decidedAt = new Date().toISOString();
    persistCodingState();
    return { ok: true, request: reqObj, summary: summarizeTeamState(board) };
  };

  return {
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
  };
}
