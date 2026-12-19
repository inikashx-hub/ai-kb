/**
 * code/agent-core.mjs
 *
 * Knowledge-Triage context preparation/compaction (pinning invariants outside
 * the Compaction Cliff) and atomic admission-gated file mutation runner.
 */

import {
  applyExactEdit,
  applySymbolEdit,
  evaluateMinimalEditGuardrail,
  runStaticDiagnostics,
} from './workspace-core.mjs';
import {
  KNOWLEDGE_TRIAGE_TIERS,
  classifyKnowledgeTriageTier,
  decomposeEvidenceToRecord,
  formatStructuredFailureRecord,
} from '../web/lib/agent-loop-core.mjs';
import {
  createDtocPointerForPayload,
  normalizeDtocState,
  renderDtocCompactionManifest,
} from '../web/lib/dtoc-placeholders-core.mjs';

export {
  KNOWLEDGE_TRIAGE_TIERS,
  classifyKnowledgeTriageTier,
  decomposeEvidenceToRecord,
  formatStructuredFailureRecord,
};

function serializeEntryText(entry) {
  if (typeof entry === 'string') return entry;
  if (!entry || typeof entry !== 'object') return String(entry ?? '');
  if (typeof entry.content === 'string') return entry.content;
  if (typeof entry.text === 'string') return entry.text;
  if (Array.isArray(entry.parts)) {
    return entry.parts
      .map(p => (typeof p === 'string' ? p : p?.text || (p?.functionResponse ? JSON.stringify(p.functionResponse) : JSON.stringify(p))))
      .join('\n');
  }
  try {
    return JSON.stringify(entry);
  } catch {
    return String(entry);
  }
}

function estimateTokens(text = '') {
  return Math.ceil(String(text || '').length / 4);
}

function formatPlanInvariantText(activePlan) {
  if (!activePlan) return '';
  if (typeof activePlan === 'string') {
    const clean = activePlan.trim();
    return clean ? `<edit-plan>\n${clean}\n</edit-plan>` : '';
  }
  if (typeof activePlan !== 'object') return '';
  const goal = String(activePlan.goal || '').trim();
  const files = Array.isArray(activePlan.targetFiles) ? activePlan.targetFiles : [];
  const invs = Array.isArray(activePlan.invariants) ? activePlan.invariants : [];
  const cmds = Array.isArray(activePlan.verificationCommands) ? activePlan.verificationCommands : [];
  const parts = ['Active Declared Edit Plan:'];
  if (activePlan.planId) parts.push(`planId: ${activePlan.planId}`);
  if (goal) parts.push(`goal: ${goal}`);
  if (files.length) parts.push(`targetFiles: ${files.join(', ')}`);
  if (invs.length) parts.push(`invariants: ${invs.join(' ; ')}`);
  if (cmds.length) parts.push(`verification: ${cmds.join(' && ')}`);
  return parts.length > 1 ? `<edit-plan>\n${parts.join('\n')}\n</edit-plan>` : '';
}

/**
 * Compact an array of history/tool entries using Knowledge Triage compaction:
 *  - INVARIANT entries (repo rules, user constraints, active plan, system) are pinned verbatim
 *  - EVIDENCE entries (failing test traces, diagnostics, diffs) decompose to StructuredFailureRecord
 *  - EPHEMERAL entries (raw glob/grep/read dumps) offload to DTOC pointers (`[[DTOC:...]]`)
 */
export function compactContext(
  entries = [],
  {
    maxTokens = 8_000,
    keepRecent = 6,
    maxEvidenceChars = 600,
    maxEphemeralChars = 220,
    dtocState = null,
    workspaceId = 'default',
    runId = '',
    round = 0,
    ephemeralOffloadMinBytes = 120,
  } = {}
) {
  const list = Array.isArray(entries) ? entries : [];
  let activeDtoc = normalizeDtocState(dtocState);
  if (list.length === 0) {
    return {
      ok: true,
      entries: [],
      dtocState: activeDtoc,
      offloadedArtifacts: [],
      dtocManifest: '',
      evidenceRecords: [],
      stats: {
        inputCount: 0,
        outputCount: 0,
        originalTokens: 0,
        compactedTokens: 0,
        pinnedCount: 0,
        droppedCount: 0,
        compactedCount: 0,
        savedTokens: 0,
        triageCounts: { INVARIANT: 0, EVIDENCE: 0, EPHEMERAL: 0 },
        evidenceRecordCount: 0,
        offloadedEphemeralCount: 0,
      },
    };
  }

  let originalTokens = 0;
  const triageCounts = { INVARIANT: 0, EVIDENCE: 0, EPHEMERAL: 0 };
  const annotated = list.map((entry, idx) => {
    const text = serializeEntryText(entry);
    originalTokens += estimateTokens(text);
    const cls = classifyKnowledgeTriageTier(entry, idx);
    triageCounts[cls.tier] = (triageCounts[cls.tier] || 0) + 1;
    return { entry, idx, text, tier: cls.tier, triage: cls };
  });

  const recentCutoff = Math.max(0, annotated.length - Math.max(0, Number(keepRecent) || 0));
  let pinnedCount = 0;
  let compactedCount = 0;
  let droppedCount = 0;
  const evidenceRecords = [];
  const offloadedArtifacts = [];
  const ephemeralPlaceholderIds = [];

  const out = annotated.map(item => {
    const isRecent = item.idx >= recentCutoff;
    if (item.tier === KNOWLEDGE_TRIAGE_TIERS.INVARIANT) {
      pinnedCount += 1;
      return item.entry;
    }
    if (isRecent || originalTokens <= maxTokens) {
      return item.entry;
    }
    compactedCount += 1;
    const role = item.entry?.role || 'tool';
    if (item.tier === KNOWLEDGE_TRIAGE_TIERS.EVIDENCE) {
      const record = decomposeEvidenceToRecord(item.entry, {
        maxChars: maxEvidenceChars,
        toolNameHint: item.triage.toolName || item.entry?.toolName || role,
      });
      evidenceRecords.push(record);
      return {
        ...(typeof item.entry === 'object' && item.entry ? item.entry : {}),
        role,
        tier: KNOWLEDGE_TRIAGE_TIERS.EVIDENCE,
        compacted: true,
        evidenceRecord: record,
        content: record.summaryText,
      };
    }

    const rawText = item.text;
    const minBytes = Math.max(0, Number(ephemeralOffloadMinBytes) || 0);
    if (rawText.length >= minBytes && !/\[\[DTOC:[a-zA-Z0-9_-]+/.test(rawText)) {
      const ptr = createDtocPointerForPayload({
        payload: rawText,
        toolName: item.triage.toolName || item.entry?.toolName || 'ephemeral_dump',
        turnIdx: item.idx,
        round,
        workspaceId,
        runId,
        dtocState: activeDtoc,
        headChars: 80,
        tailChars: 40,
      });
      activeDtoc = ptr.dtocState;
      if (ptr.artifact) offloadedArtifacts.push(ptr.artifact);
      ephemeralPlaceholderIds.push(ptr.placeholderId);
      const compactTag = `[DTOC:${ptr.placeholderId} art=${ptr.artifactId} ${ptr.bytes}B/${ptr.lineCount}L]`;
      const availPreview = Math.max(24, (Number(maxEphemeralChars) || 220) - compactTag.length - 1);
      const shortPreview = rawText.replace(/\s+/g, ' ').trim().slice(0, availPreview);
      return {
        ...(typeof item.entry === 'object' && item.entry ? item.entry : {}),
        role,
        tier: KNOWLEDGE_TRIAGE_TIERS.EPHEMERAL,
        compacted: true,
        offloaded: true,
        placeholderId: ptr.placeholderId,
        artifactId: ptr.artifactId,
        content: shortPreview ? `${compactTag} ${shortPreview}` : compactTag,
      };
    }

    const preview = rawText.replace(/\s+/g, ' ').trim().slice(0, maxEphemeralChars);
    return {
      ...(typeof item.entry === 'object' && item.entry ? item.entry : {}),
      role,
      tier: KNOWLEDGE_TRIAGE_TIERS.EPHEMERAL,
      compacted: true,
      content: preview ? `[Compacted Output] ${preview}${rawText.length > maxEphemeralChars ? '...' : ''}` : '[Compacted empty output]',
    };
  });

  // If still over budget, drop oldest compacted EPHEMERAL entries (never INVARIANT or recent);
  // offloaded DTOC pointers stay registered in activeDtoc + dtocManifest so nothing is lost.
  let totalTokens = out.reduce((sum, e) => sum + estimateTokens(serializeEntryText(e)), 0);
  const finalEntries = [];
  for (let i = 0; i < out.length; i++) {
    const isProtected = annotated[i].tier === KNOWLEDGE_TRIAGE_TIERS.INVARIANT || i >= recentCutoff;
    if (!isProtected && totalTokens > maxTokens && annotated[i].tier === KNOWLEDGE_TRIAGE_TIERS.EPHEMERAL) {
      totalTokens -= estimateTokens(serializeEntryText(out[i]));
      droppedCount += 1;
      continue;
    }
    finalEntries.push(out[i]);
  }

  const dtocManifest = ephemeralPlaceholderIds.length
    ? renderDtocCompactionManifest(activeDtoc, ephemeralPlaceholderIds)
    : '';
  const compactedTokens = finalEntries.reduce((sum, e) => sum + estimateTokens(serializeEntryText(e)), 0);
  return {
    ok: true,
    entries: finalEntries,
    dtocState: activeDtoc,
    offloadedArtifacts,
    dtocManifest,
    evidenceRecords,
    stats: {
      inputCount: list.length,
      outputCount: finalEntries.length,
      originalTokens,
      compactedTokens,
      pinnedCount,
      compactedCount,
      droppedCount,
      savedTokens: Math.max(0, originalTokens - compactedTokens),
      triageCounts,
      evidenceRecordCount: evidenceRecords.length,
      offloadedEphemeralCount: ephemeralPlaceholderIds.length,
    },
  };
}

/**
 * Prepare normalized agent message history ready for model invocation,
 * applying Knowledge Triage compaction when above `maxTokens`.
 */
export function prepareAgentContext(
  messages = [],
  {
    systemPrompt = '',
    maxTokens = 16_000,
    keepRecent = 8,
    repoRules = '',
    activePlan = null,
    dtocState = null,
    workspaceId = 'default',
    runId = '',
    round = 0,
  } = {}
) {
  const input = Array.isArray(messages) ? [...messages] : [];
  const headerEntries = [];
  if (systemPrompt && String(systemPrompt).trim()) {
    headerEntries.push({ role: 'system', tier: KNOWLEDGE_TRIAGE_TIERS.INVARIANT, pinned: true, content: String(systemPrompt).trim() });
  }
  if (repoRules && String(repoRules).trim()) {
    headerEntries.push({ role: 'system', tier: KNOWLEDGE_TRIAGE_TIERS.INVARIANT, pinned: true, content: String(repoRules).trim() });
  }
  const planText = formatPlanInvariantText(activePlan);
  if (planText) {
    headerEntries.push({ role: 'system', tier: KNOWLEDGE_TRIAGE_TIERS.INVARIANT, pinned: true, content: planText });
  }

  const reservedTokens = headerEntries.reduce((s, e) => s + estimateTokens(e.content), 0);
  const remainingBudget = Math.max(64, maxTokens - reservedTokens);
  const compacted = compactContext(input, {
    maxTokens: remainingBudget,
    keepRecent,
    dtocState,
    workspaceId,
    runId,
    round,
  });

  const combined = [...headerEntries, ...compacted.entries];
  const finalTokens = combined.reduce((s, e) => s + estimateTokens(serializeEntryText(e)), 0);

  return {
    ok: true,
    messages: combined,
    dtocState: compacted.dtocState,
    offloadedArtifacts: compacted.offloadedArtifacts,
    dtocManifest: compacted.dtocManifest,
    evidenceRecords: compacted.evidenceRecords,
    stats: {
      ...compacted.stats,
      reservedTokens,
      totalTokens: finalTokens,
      withinBudget: finalTokens <= maxTokens,
    },
  };
}

function normalizeMutationArgs(toolCall = {}) {
  const rawArgs = toolCall?.args && typeof toolCall.args === 'object' ? toolCall.args : toolCall;
  const name = String(toolCall?.name || toolCall?.toolName || toolCall?.op || '').trim().toLowerCase();
  const relPath = String(rawArgs?.path || toolCall?.path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  return { name, args: rawArgs, path: relPath };
}

/**
 * Execute a file mutation through an admission gate with pre-commit syntax
 * verification, minimal-edit checks, optional bounded retry, and rollback on failure.
 */
export async function runWithAdmissionGate(
  toolCall = {},
  {
    permissionMode = 'auto',
    forceAdmissionGate = true,
    files = new Map(),
    maxRetries = 1,
    enforceMinimalEdit = false,
    onRetry = null,
    onCommitFile = null,
    onRollbackFile = null,
    onDeleteFile = null,
  } = {}
) {
  const { name, args, path: relPath } = normalizeMutationArgs(toolCall);
  if (!relPath) {
    return { ok: false, rolledBack: false, error: 'Admission gate requires a target relative file path.' };
  }
  if (permissionMode === 'read-only' || permissionMode === 'plan') {
    return { ok: false, rolledBack: false, error: `Permission mode "${permissionMode}" disallows file mutations.` };
  }

  const filesMap = files instanceof Map ? files : new Map(Object.entries(files || {}));
  const existed = filesMap.has(relPath);
  const previousContent = existed ? String(filesMap.get(relPath) ?? '') : '';

  const rollback = reason => {
    try {
      if (existed && typeof onRollbackFile === 'function') {
        onRollbackFile(relPath, previousContent);
      } else if (!existed && typeof onDeleteFile === 'function') {
        onDeleteFile(relPath);
      }
    } catch {}
    return { ok: false, path: relPath, rolledBack: true, reason, error: reason };
  };

  if (name === 'delete' || name === 'code_delete_file') {
    if (!existed) {
      return { ok: false, path: relPath, rolledBack: false, error: `File "${relPath}" does not exist.` };
    }
    try {
      if (typeof onDeleteFile === 'function') onDeleteFile(relPath);
      return { ok: true, path: relPath, op: 'delete', rolledBack: false, attempts: 1 };
    } catch (err) {
      return rollback(String(err?.message || 'Delete failed'));
    }
  }

  let currentArgs = { ...args };
  const attemptsLimit = Math.max(1, 1 + Math.max(0, Number(maxRetries) || 0));
  let lastError = '';

  for (let attempt = 1; attempt <= attemptsLimit; attempt++) {
    let nextContent = '';
    let op = 'write';

    if (name === 'code_edit_file' || name === 'edit' || currentArgs.oldText !== undefined || currentArgs.symbol) {
      op = 'edit';
      if (!existed) {
        return { ok: false, path: relPath, rolledBack: false, error: `Cannot edit missing file "${relPath}".` };
      }
      const patched = currentArgs.symbol
        ? applySymbolEdit(previousContent, currentArgs.symbol, currentArgs.newText ?? '')
        : applyExactEdit(previousContent, currentArgs.oldText ?? '', currentArgs.newText ?? '', {
            replaceAll: Boolean(currentArgs.replaceAll),
            allowWhitespaceFallback: currentArgs.allowWhitespaceFallback !== false,
          });
      if (!patched.ok) {
        lastError = patched.error || 'Edit failed to match target content.';
        if (attempt < attemptsLimit && typeof onRetry === 'function') {
          const retryPatch = await onRetry({ attempt, path: relPath, error: lastError, args: currentArgs });
          if (retryPatch && typeof retryPatch === 'object') {
            currentArgs = { ...currentArgs, ...retryPatch };
            continue;
          }
        }
        return { ok: false, path: relPath, rolledBack: false, attempts: attempt, error: lastError };
      }
      nextContent = patched.after;
    } else {
      nextContent = String(currentArgs.content ?? currentArgs.newText ?? '');
    }

    if (forceAdmissionGate || permissionMode === 'auto') {
      const diag = runStaticDiagnostics(nextContent, relPath);
      if (!diag.ok) {
        lastError = `Admission gate syntax rejection in "${relPath}": ${diag.summary}`;
        if (attempt < attemptsLimit && typeof onRetry === 'function') {
          const retryPatch = await onRetry({ attempt, path: relPath, error: lastError, diagnostics: diag, args: currentArgs });
          if (retryPatch && typeof retryPatch === 'object') {
            currentArgs = { ...currentArgs, ...retryPatch };
            continue;
          }
        }
        return { ok: false, path: relPath, rolledBack: false, gated: true, diagnostics: diag, attempts: attempt, error: lastError };
      }

      if (existed) {
        const guard = evaluateMinimalEditGuardrail(previousContent, nextContent, {
          path: relPath,
          enforce: Boolean(enforceMinimalEdit),
        });
        if (guard.rejected) {
          return { ok: false, path: relPath, rolledBack: false, minimalEditRejected: true, minimalEdit: guard, attempts: attempt, error: guard.message };
        }
      }
    }

    try {
      if (typeof onCommitFile === 'function') onCommitFile(relPath, nextContent);
      // Verify post-commit invariant
      const postDiag = (forceAdmissionGate || permissionMode === 'auto') ? runStaticDiagnostics(nextContent, relPath) : { ok: true };
      if (!postDiag.ok) {
        return rollback(`Post-commit syntax check failed in "${relPath}": ${postDiag.summary}`);
      }
      return {
        ok: true,
        path: relPath,
        op,
        rolledBack: false,
        attempts: attempt,
        bytes: nextContent.length,
        diagnostics: postDiag,
      };
    } catch (err) {
      return rollback(`Write exception on "${relPath}": ${String(err?.message || err)}`);
    }
  }

  return { ok: false, path: relPath, rolledBack: false, error: lastError || 'Admission gate exhausted retries.' };
}
