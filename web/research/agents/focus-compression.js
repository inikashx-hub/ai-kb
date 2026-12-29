/**
 * Focus: Active Context Compression — Autonomous Memory Management in LLM Agents
 * (arXiv:2601.07190)
 *
 * Gives coding and research agents explicit memory-control primitives
 * (`start_focus`, `complete_focus`, `checkpoint_focus`) so the model proactively
 * brackets exploration/debugging phases, distills verified findings into a
 * persistent `<focus-knowledge>` block, and prunes raw intermediate tool logs
 * (verbose file reads, searches, test logs) immediately upon subtask success
 * without waiting for `compactionByteThreshold`.
 */
import { canonicalStringify, formatHash61Hex, hashString61, } from '../data/hashrope.js';
import { classifyTurnCompressionPartition } from '../security/coma-budget.js';
export const FOCUS_MEMORY_VERSION = 1;
export const DEFAULT_FOCUS_MAX_BLOCKS = 24;
export const DEFAULT_FOCUS_MAX_KNOWLEDGE_CHARS = 8000;
export const FOCUS_TOOL_NAMES = Object.freeze([
    'start_focus',
    'complete_focus',
    'checkpoint_focus',
    'consolidate_phase',
]);
export const FOCUS_TOOL_NAME_SET = new Set(FOCUS_TOOL_NAMES);
export function isFocusMemoryTool(toolName = '') {
    return FOCUS_TOOL_NAME_SET.has(String(toolName || '').trim());
}
export const START_FOCUS_DECLARATION = {
    name: 'start_focus',
    description: 'Begin a bracketed Focus exploration or debugging phase before reading multiple files, running diagnostics, or searching sources. Pair with complete_focus once the subtask finishes to distill findings into persistent memory and discard verbose intermediate logs.',
    parameters: {
        type: 'OBJECT',
        properties: {
            phaseLabel: {
                type: 'STRING',
                description: 'Short label for this subtask phase (e.g. "Inspect auth token validation").',
            },
            objective: {
                type: 'STRING',
                description: 'What specific question, bug, or requirement this phase aims to resolve.',
            },
            targetScope: {
                type: 'ARRAY',
                items: { type: 'STRING' },
                description: 'Optional list of target file paths, modules, URLs, or topics.',
            },
        },
        required: ['phaseLabel'],
    },
};
export const COMPLETE_FOCUS_DECLARATION = {
    name: 'complete_focus',
    description: 'Complete the active Focus phase, write concise distilled findings into the persistent Knowledge block, and immediately prune raw intermediate file reads, searches, and test logs from conversation history to keep context lean.',
    parameters: {
        type: 'OBJECT',
        properties: {
            knowledgeSummary: {
                type: 'STRING',
                description: 'Concise factual distillation of what was discovered, changed, or verified in this phase.',
            },
            phaseId: {
                type: 'STRING',
                description: 'Optional phaseId returned by start_focus (defaults to the active phase).',
            },
            verifiedFacts: {
                type: 'ARRAY',
                items: { type: 'STRING' },
                description: 'Key verified facts, API contracts, line references, or test outcomes to retain.',
            },
            fileRefs: {
                type: 'ARRAY',
                items: { type: 'STRING' },
                description: 'Relevant workspace file paths or symbols touched/verified.',
            },
            artifactIds: {
                type: 'ARRAY',
                items: { type: 'STRING' },
                description: 'Optional [[OFFLOAD:...]] or art_* IDs worth keeping referenced.',
            },
            outcome: {
                type: 'STRING',
                description: 'Phase outcome: succeeded, partial, or blocked (default succeeded).',
            },
            pruneRawLogs: {
                type: 'BOOLEAN',
                description: 'Whether to prune intermediate tool logs in the completed phase (default true).',
            },
            keepRecentTurns: {
                type: 'INTEGER',
                description: 'Optional trailing non-anchor turns to leave unpruned inside the phase (default 0).',
            },
        },
        required: ['knowledgeSummary'],
    },
};
export const CHECKPOINT_FOCUS_DECLARATION = {
    name: 'checkpoint_focus',
    description: 'One-shot Focus consolidation for coding and research subtasks: distill findings into the persistent Knowledge block and discard verbose intermediate file reads/test logs immediately after a subtask succeeds without waiting for global compaction.',
    parameters: {
        type: 'OBJECT',
        properties: {
            phaseLabel: {
                type: 'STRING',
                description: 'Short label for the completed subtask (e.g. "Fixed parser EOF & passed tests").',
            },
            knowledgeSummary: {
                type: 'STRING',
                description: 'Concise factual summary of findings, edits, and verification results to retain.',
            },
            verifiedFacts: {
                type: 'ARRAY',
                items: { type: 'STRING' },
                description: 'Key verified facts, signatures, or test assertions.',
            },
            fileRefs: {
                type: 'ARRAY',
                items: { type: 'STRING' },
                description: 'Workspace file paths inspected or modified.',
            },
            artifactIds: {
                type: 'ARRAY',
                items: { type: 'STRING' },
                description: 'Artifact IDs to keep referenced.',
            },
            outcome: {
                type: 'STRING',
                description: 'Subtask status: succeeded, partial, or blocked (default succeeded).',
            },
            keepRecentTurns: {
                type: 'INTEGER',
                description: 'Optional number of most-recent non-anchor turns to preserve verbatim (default 0).',
            },
        },
        required: ['phaseLabel', 'knowledgeSummary'],
    },
};
export function getFocusToolDeclarations({ includeStartComplete = true, includeCheckpoint = true, } = {}) {
    const out = [];
    if (includeStartComplete !== false) {
        out.push(START_FOCUS_DECLARATION, COMPLETE_FOCUS_DECLARATION);
    }
    if (includeCheckpoint !== false) {
        out.push(CHECKPOINT_FOCUS_DECLARATION);
    }
    return out;
}
function clampStr(val = '', maxLen = 400) {
    return String(val ?? '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
function sanitizeStringList(arr, { maxItems = 12, maxItemLen = 200 } = {}) {
    if (!Array.isArray(arr))
        return [];
    const out = [];
    const seen = new Set();
    for (const item of arr) {
        const clean = clampStr(item, maxItemLen);
        if (!clean || seen.has(clean))
            continue;
        seen.add(clean);
        out.push(clean);
        if (out.length >= maxItems)
            break;
    }
    return out;
}
function estimateBytes(val) {
    try {
        return JSON.stringify(val).length;
    }
    catch {
        return 256;
    }
}
function computeTurnHash(turn = {}) {
    return formatHash61Hex(hashString61(`FOCUS_TURN:${canonicalStringify(turn || {})}`));
}
export function isFocusKnowledgeTurn(turn = {}) {
    const cls = classifyTurnCompressionPartition(turn, -1);
    if (cls.isUntrustedExternal)
        return false;
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    let hasFocusTag = false;
    for (const p of parts) {
        if (typeof p?.text !== 'string')
            continue;
        if (/<\s*\/?\s*(?:untrusted[-_]external|untrusted[-_]workspace[-_]signal)/i.test(p.text)) {
            return false;
        }
        if (p.text.includes('<focus-knowledge>') || p.text === 'Continuing task with consolidated focus memory.') {
            hasFocusTag = true;
        }
    }
    return hasFocusTag;
}
function isSummaryBridgeOrAnchor(turn = {}) {
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    return parts.some((p) => typeof p?.text === 'string' &&
        (p.text.includes('<session-summary>') ||
            p.text.includes('<recap-context-anchor>') ||
            p.text === 'Continuing task from compacted session state.' ||
            p.text === 'Continuing conversation within active context budget.'));
}
function normalizeActivePhase(raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const phaseId = clampStr(raw.phaseId || '', 64);
    const phaseLabel = clampStr(raw.phaseLabel || '', 140);
    if (!phaseId && !phaseLabel)
        return null;
    return {
        phaseId: phaseId || `phase_${formatHash61Hex(hashString61(phaseLabel || 'phase')).slice(0, 10)}`,
        phaseLabel: phaseLabel || 'Exploration phase',
        objective: clampStr(raw.objective || '', 320),
        targetScope: sanitizeStringList(raw.targetScope, { maxItems: 12, maxItemLen: 160 }),
        startTurnIdx: Math.max(1, Math.round(Number(raw.startTurnIdx) || 1)),
        startTurnHash: clampStr(raw.startTurnHash || '', 40),
        startedRound: Math.max(0, Math.round(Number(raw.startedRound) || 0)),
        startBytes: Math.max(0, Math.round(Number(raw.startBytes) || 0)),
        startedAt: clampStr(raw.startedAt || '', 64) || new Date().toISOString(),
    };
}
function normalizeFocusOutcome(raw) {
    const value = String(raw || '').trim().toLowerCase();
    if (value === 'succeeded' || value === 'partial' || value === 'blocked' || value === 'failed') {
        return value;
    }
    return value ? 'partial' : 'succeeded';
}
function normalizeKnowledgeBlock(raw, idx = 0) {
    if (!raw || typeof raw !== 'object')
        return null;
    const summary = clampStr(raw.summary || raw.knowledgeSummary || '', 1600);
    const phaseLabel = clampStr(raw.phaseLabel || `Phase ${idx + 1}`, 140);
    if (!summary && !phaseLabel)
        return null;
    return {
        blockId: clampStr(raw.blockId || `fk_${idx + 1}`, 64),
        phaseId: clampStr(raw.phaseId || '', 64),
        phaseLabel,
        objective: clampStr(raw.objective || '', 280),
        summary,
        verifiedFacts: sanitizeStringList(raw.verifiedFacts, { maxItems: 12, maxItemLen: 240 }),
        fileRefs: sanitizeStringList(raw.fileRefs, { maxItems: 16, maxItemLen: 180 }),
        artifactIds: sanitizeStringList(raw.artifactIds, { maxItems: 12, maxItemLen: 80 }),
        outcome: normalizeFocusOutcome(raw.outcome),
        startedRound: Math.max(0, Math.round(Number(raw.startedRound) || 0)),
        completedRound: Math.max(0, Math.round(Number(raw.completedRound) || 0)),
        prunedTurnCount: Math.max(0, Math.round(Number(raw.prunedTurnCount) || 0)),
        prunedBytes: Math.max(0, Math.round(Number(raw.prunedBytes) || 0)),
        digest61: clampStr(raw.digest61 || '', 40),
        createdAt: clampStr(raw.createdAt || '', 64) || new Date().toISOString(),
    };
}
export function normalizeFocusState(raw = null) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const knowledgeBlocks = (Array.isArray(src.knowledgeBlocks) ? src.knowledgeBlocks : [])
        .map((b, i) => normalizeKnowledgeBlock(b, i))
        .filter(Boolean);
    const slicedBlocks = knowledgeBlocks.slice(-DEFAULT_FOCUS_MAX_BLOCKS);
    const activePhase = normalizeActivePhase(src.activePhase);
    const knowledgeText = renderFocusKnowledgeBlockMarkdown(slicedBlocks, activePhase);
    const rawStats = src.stats && typeof src.stats === 'object' ? src.stats : {};
    return {
        version: FOCUS_MEMORY_VERSION,
        activePhase,
        knowledgeBlocks: slicedBlocks,
        stats: {
            phasesStarted: Math.max(slicedBlocks.length + (activePhase ? 1 : 0), Math.round(Number(rawStats.phasesStarted) || 0)),
            phasesCompleted: Math.max(slicedBlocks.length, Math.round(Number(rawStats.phasesCompleted) || 0)),
            totalPrunedTurns: Math.max(0, Math.round(Number(rawStats.totalPrunedTurns) || 0)),
            totalPrunedBytes: Math.max(0, Math.round(Number(rawStats.totalPrunedBytes) || 0)),
            knowledgeChars: knowledgeText.length,
        },
    };
}
export function renderFocusKnowledgeBlockMarkdown(knowledgeBlocks = [], activePhase = null, { maxChars = DEFAULT_FOCUS_MAX_KNOWLEDGE_CHARS } = {}) {
    const rawMax = Number(maxChars);
    const effectiveMaxChars = Number.isFinite(rawMax)
        ? Math.max(0, Math.floor(rawMax))
        : DEFAULT_FOCUS_MAX_KNOWLEDGE_CHARS;
    const blocks = Array.isArray(knowledgeBlocks) ? knowledgeBlocks : [];
    if (!blocks.length && !activePhase)
        return '';
    const lines = ['<focus-knowledge>'];
    if (blocks.length > 0) {
        lines.push(`Consolidated Phases (${blocks.length}):`);
        for (let i = 0; i < blocks.length; i++) {
            const b = blocks[i];
            lines.push(`[${i + 1}] ${b.phaseLabel} (${b.outcome}, rounds ${b.startedRound}-${b.completedRound}, pruned ${b.prunedTurnCount} turns): ${b.summary}`);
            if (b.verifiedFacts?.length) {
                lines.push(`  Facts: ${b.verifiedFacts.join('; ')}`);
            }
            if (b.fileRefs?.length) {
                lines.push(`  Files: ${b.fileRefs.join(', ')}`);
            }
            if (b.artifactIds?.length) {
                lines.push(`  Artifacts: ${b.artifactIds.join(', ')}`);
            }
        }
    }
    if (activePhase) {
        lines.push(`Active Focus Phase: ${activePhase.phaseLabel}` +
            (activePhase.objective ? ` — ${activePhase.objective}` : ''));
    }
    lines.push('</focus-knowledge>');
    let text = lines.join('\n');
    if (text.length > effectiveMaxChars && blocks.length > 2) {
        const trimmed = [...blocks];
        while (trimmed.length > 1) {
            trimmed.shift();
            const body = [
                '<focus-knowledge>',
                `Consolidated Phases (latest ${trimmed.length} of ${blocks.length}):`,
                ...trimmed.map((b, i) => {
                    const parts = [`[${i + 1}] ${b.phaseLabel} (${b.outcome}): ${b.summary}`];
                    if (b.verifiedFacts?.length)
                        parts.push(`  Facts: ${b.verifiedFacts.join('; ')}`);
                    if (b.fileRefs?.length)
                        parts.push(`  Files: ${b.fileRefs.join(', ')}`);
                    return parts.join('\n');
                }),
                activePhase ? `Active Focus Phase: ${activePhase.phaseLabel}` : '',
                '</focus-knowledge>',
            ].filter(Boolean).join('\n');
            text = body;
            if (text.length <= effectiveMaxChars)
                break;
        }
    }
    const openTag = '<focus-knowledge>';
    const closeTag = '</focus-knowledge>';
    if (text.length <= effectiveMaxChars)
        return text;
    if (effectiveMaxChars <= closeTag.length)
        return closeTag.slice(0, effectiveMaxChars);
    const suffix = `\n${closeTag}`;
    if (effectiveMaxChars <= openTag.length + suffix.length)
        return closeTag;
    const bodyBudget = effectiveMaxChars - suffix.length;
    return `${text.slice(0, bodyBudget).replace(/\s+$/, '')}${suffix}`;
}
/**
 * Start a bracketed Focus exploration phase.
 */
export function startFocusPhase({ focusState = null, args = {}, contents = [], round = 0, protectedTailCount = 0, } = {}) {
    const prev = normalizeFocusState(focusState);
    const msgs = Array.isArray(contents) ? contents : [];
    const tailGuard = Math.max(0, Math.min(msgs.length, Number(protectedTailCount) || 0));
    const anchorTurnIdx = Math.max(1, msgs.length - tailGuard);
    const anchorTurn = msgs[Math.max(0, anchorTurnIdx - 1)] || null;
    const totalBytes = msgs.reduce((s, t) => s + estimateBytes(t), 0);
    const phaseLabel = clampStr(args?.phaseLabel || args?.label || 'Focused investigation', 140) || 'Focused investigation';
    const objective = clampStr(args?.objective || args?.goal || '', 320);
    const targetScope = sanitizeStringList(args?.targetScope, { maxItems: 12, maxItemLen: 160 });
    const phaseSeed = `${round}:${anchorTurnIdx}:${phaseLabel}:${Date.now().toString(36)}`;
    const phaseId = `fp_${formatHash61Hex(hashString61(phaseSeed)).slice(0, 12)}`;
    const nextActive = {
        phaseId,
        phaseLabel,
        objective,
        targetScope,
        startTurnIdx: anchorTurnIdx,
        startTurnHash: anchorTurn ? computeTurnHash(anchorTurn) : '',
        startedRound: Math.max(0, Math.round(Number(round) || 0)),
        startBytes: totalBytes,
        startedAt: new Date().toISOString(),
    };
    const nextState = normalizeFocusState({
        ...prev,
        activePhase: nextActive,
        stats: {
            ...prev.stats,
            phasesStarted: prev.stats.phasesStarted + 1,
        },
    });
    return {
        focusState: nextState,
        phase: nextActive,
        result: {
            ok: true,
            phaseId,
            phaseLabel,
            objective,
            startTurnIdx: anchorTurnIdx,
            startedRound: nextActive.startedRound,
            previousPhaseReplaced: Boolean(prev.activePhase),
        },
    };
}
function hasTurnFunctionCall(turn = {}) {
    return Array.isArray(turn?.parts) && turn.parts.some((p) => Boolean(p?.functionCall));
}
function hasTurnFunctionResponse(turn = {}) {
    return Array.isArray(turn?.parts) && turn.parts.some((p) => Boolean(p?.functionResponse));
}
function isTurnResponseError(turn = {}) {
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    for (const p of parts) {
        const resp = p?.functionResponse?.response;
        if (!resp || typeof resp !== 'object')
            continue;
        const inner = resp.result && typeof resp.result === 'object' ? resp.result : resp;
        if (inner.ok === false ||
            resp.ok === false ||
            Boolean(inner.error) ||
            Boolean(resp.error) ||
            Boolean(inner.denied) ||
            Boolean(inner.blocked)) {
            return true;
        }
    }
    return false;
}
function repairAdjacentAlternation(turns = []) {
    const out = [];
    for (const t of turns) {
        if (!t || !Array.isArray(t.parts) || !t.parts.length)
            continue;
        const role = t.role === 'model' ? 'model' : 'user';
        if (!out.length) {
            if (role === 'model')
                continue;
            out.push({ role, parts: t.parts });
            continue;
        }
        const prev = out[out.length - 1];
        if (prev.role === role) {
            const prevHasCall = hasTurnFunctionCall(prev);
            const prevHasResp = hasTurnFunctionResponse(prev);
            const curHasCall = hasTurnFunctionCall(t);
            const curHasResp = hasTurnFunctionResponse(t);
            if (role === 'model' && !prevHasCall && !curHasCall) {
                out[out.length - 1] = { role: 'model', parts: [...prev.parts, ...t.parts] };
            }
            else if (role === 'user' && !prevHasResp && !curHasResp) {
                out[out.length - 1] = { role: 'user', parts: [...prev.parts, ...t.parts] };
            }
            else if (role === 'model') {
                out.push({ role: 'user', parts: [{ text: 'Continuing conversation.' }] });
                out.push({ role, parts: t.parts });
            }
            else {
                out.push({ role: 'model', parts: [{ text: 'Acknowledged.' }] });
                out.push({ role, parts: t.parts });
            }
        }
        else {
            out.push({ role, parts: t.parts });
        }
    }
    return out;
}
/**
 * Complete / checkpoint a Focus phase: distills verified findings into the persistent
 * `<focus-knowledge>` block and prunes verbose intermediate tool logs inside the bracket.
 */
export function consolidateFocusPhase({ focusState = null, toolName = 'complete_focus', args = {}, contents = [], currentRound = 0, protectedTailCount = 0, keepRecentTurns = 0, } = {}) {
    const prev = normalizeFocusState(focusState);
    const msgs = Array.isArray(contents) ? contents : [];
    const active = prev.activePhase;
    const knowledgeSummary = clampStr(args?.knowledgeSummary || args?.summary || args?.findings || '', 1600);
    const phaseLabel = clampStr(args?.phaseLabel || active?.phaseLabel || (toolName === 'checkpoint_focus' || toolName === 'consolidate_phase' ? 'Subtask Checkpoint' : 'Exploration Phase'), 140);
    const objective = clampStr(args?.objective || active?.objective || '', 280);
    const verifiedFacts = sanitizeStringList(args?.verifiedFacts, { maxItems: 12, maxItemLen: 240 });
    const fileRefs = sanitizeStringList([...(active?.targetScope || []), ...(Array.isArray(args?.fileRefs) ? args.fileRefs : [])], { maxItems: 16, maxItemLen: 180 });
    const artifactIds = sanitizeStringList(args?.artifactIds, { maxItems: 12, maxItemLen: 80 });
    const outcome = normalizeFocusOutcome(args?.outcome);
    const pruneRawLogs = args?.pruneRawLogs !== false;
    const recentKeep = Math.max(0, Math.min(12, Math.round(Number(args?.keepRecentTurns ?? keepRecentTurns) || 0)));
    const tailGuard = Math.max(0, Math.min(msgs.length, Number(protectedTailCount) || 0));
    const tailBoundary = Math.max(1, msgs.length - tailGuard);
    let spanStart = 1;
    if (active) {
        if (active.startTurnHash) {
            const hashIdx = msgs.findIndex((t, i) => i >= 1 && i < tailBoundary && computeTurnHash(t) === active.startTurnHash);
            if (hashIdx >= 1) {
                spanStart = hashIdx + 1;
            }
            else {
                spanStart = Math.max(1, Math.min(tailBoundary, active.startTurnIdx));
            }
        }
        else {
            spanStart = Math.max(1, Math.min(tailBoundary, active.startTurnIdx));
        }
    }
    else {
        for (let i = tailBoundary - 1; i >= 1; i--) {
            if (isFocusKnowledgeTurn(msgs[i]) || isSummaryBridgeOrAnchor(msgs[i])) {
                spanStart = i + 1;
                break;
            }
        }
    }
    let spanEnd = Math.max(spanStart, tailBoundary - recentKeep);
    while (spanEnd < tailBoundary && hasTurnFunctionResponse(msgs[spanEnd])) {
        spanEnd -= 1;
        if (spanEnd <= spanStart) {
            spanEnd = spanStart;
            break;
        }
    }
    while (spanStart < spanEnd && hasTurnFunctionResponse(msgs[spanStart])) {
        spanStart -= 1;
        if (spanStart < 1) {
            spanStart = 1;
            break;
        }
    }
    const keepSet = new Set();
    if (msgs.length > 0)
        keepSet.add(0);
    let protectedPolicyCount = msgs.length > 0 ? 1 : 0;
    let untrustedPrunedCount = 0;
    for (let i = 1; i < msgs.length; i++) {
        const turn = msgs[i];
        if (!turn)
            continue;
        const comaCls = classifyTurnCompressionPartition(turn, i);
        if (isFocusKnowledgeTurn(turn))
            continue;
        // COMA invariant: never prune trusted_policy turns (standing rules, security/progent/camel/rac policy anchors, system turns)
        if (comaCls.isTrustedPolicy) {
            keepSet.add(i);
            protectedPolicyCount += 1;
            continue;
        }
        if (i >= tailBoundary) {
            keepSet.add(i);
            continue;
        }
        if (!pruneRawLogs || i < spanStart || i >= spanEnd) {
            keepSet.add(i);
            continue;
        }
        const role = turn.role === 'model' ? 'model' : 'user';
        const isCall = hasTurnFunctionCall(turn);
        const isResp = hasTurnFunctionResponse(turn);
        if (role === 'user' && !isResp && !comaCls.isUntrustedExternal) {
            keepSet.add(i);
            continue;
        }
        if (outcome !== 'succeeded' && isResp && isTurnResponseError(turn)) {
            keepSet.add(i);
            if (i - 1 >= 1 && msgs[i - 1]?.role === 'model' && hasTurnFunctionCall(msgs[i - 1])) {
                keepSet.add(i - 1);
            }
            continue;
        }
        if (isCall || isResp || comaCls.isUntrustedExternal) {
            if (comaCls.isUntrustedExternal)
                untrustedPrunedCount += 1;
            continue;
        }
    }
    for (let i = 1; i < msgs.length; i++) {
        if (!keepSet.has(i))
            continue;
        if (hasTurnFunctionResponse(msgs[i]) && i - 1 >= 1 && hasTurnFunctionCall(msgs[i - 1])) {
            keepSet.add(i - 1);
        }
        if (hasTurnFunctionCall(msgs[i]) && i + 1 < msgs.length && hasTurnFunctionResponse(msgs[i + 1])) {
            keepSet.add(i + 1);
        }
    }
    let prunedTurnCount = 0;
    let prunedBytes = 0;
    for (let i = 1; i < tailBoundary; i++) {
        if (isFocusKnowledgeTurn(msgs[i]))
            continue;
        if (!keepSet.has(i)) {
            prunedTurnCount += 1;
            prunedBytes += estimateBytes(msgs[i]);
        }
    }
    const blockSeq = prev.knowledgeBlocks.length + 1;
    const blockId = `fk_${blockSeq}_${formatHash61Hex(hashString61(`${phaseLabel}:${knowledgeSummary}:${currentRound}`)).slice(0, 8)}`;
    const newBlock = normalizeKnowledgeBlock({
        blockId,
        phaseId: active?.phaseId || clampStr(args?.phaseId || blockId, 64),
        phaseLabel,
        objective,
        summary: knowledgeSummary || `Completed ${phaseLabel}`,
        verifiedFacts,
        fileRefs,
        artifactIds,
        outcome,
        startedRound: active ? active.startedRound : Math.max(0, Number(currentRound) || 0),
        completedRound: Math.max(0, Math.round(Number(currentRound) || 0)),
        prunedTurnCount,
        prunedBytes,
        digest61: formatHash61Hex(hashString61(`FOCUS_BLOCK:${canonicalStringify({ phaseLabel, knowledgeSummary, verifiedFacts, fileRefs })}`)),
    }, blockSeq - 1);
    const nextBlocks = [...prev.knowledgeBlocks, newBlock].slice(-DEFAULT_FOCUS_MAX_BLOCKS);
    const nextState = normalizeFocusState({
        version: FOCUS_MEMORY_VERSION,
        activePhase: null,
        knowledgeBlocks: nextBlocks,
        stats: {
            phasesStarted: prev.stats.phasesStarted + (active ? 0 : 1),
            phasesCompleted: prev.stats.phasesCompleted + 1,
            totalPrunedTurns: prev.stats.totalPrunedTurns + prunedTurnCount,
            totalPrunedBytes: prev.stats.totalPrunedBytes + prunedBytes,
        },
    });
    const knowledgeMarkdown = renderFocusKnowledgeBlockMarkdown(nextBlocks, null);
    const keptRemainder = [];
    for (let i = 1; i < msgs.length; i++) {
        if (keepSet.has(i))
            keptRemainder.push(msgs[i]);
    }
    const assembled = [];
    if (msgs[0]) {
        assembled.push(msgs[0]);
    }
    if (knowledgeMarkdown) {
        const firstRemRole = keptRemainder[0]?.role || '';
        if (!firstRemRole || firstRemRole === 'user') {
            assembled.push({ role: 'model', parts: [{ text: knowledgeMarkdown }] });
        }
        else {
            if (assembled.length > 0 && assembled[assembled.length - 1].role === 'user') {
                assembled.push({
                    role: 'model',
                    parts: [{ text: 'Continuing task with consolidated focus memory.' }],
                });
            }
            assembled.push({ role: 'user', parts: [{ text: knowledgeMarkdown }] });
        }
    }
    assembled.push(...keptRemainder);
    const finalContents = repairAdjacentAlternation(assembled);
    const afterAnchorBytes = knowledgeMarkdown.length;
    const netSavedBytes = Math.max(0, prunedBytes - (prev.knowledgeBlocks.length === 0 ? afterAnchorBytes : 0));
    return {
        focusState: nextState,
        contents: finalContents,
        compacted: prunedTurnCount > 0 || finalContents.length !== msgs.length,
        prunedTurnCount,
        prunedBytes,
        savedBytes: netSavedBytes,
        knowledgeBlock: newBlock,
        knowledgeMarkdown,
        result: {
            ok: true,
            blockId: newBlock.blockId,
            phaseId: newBlock.phaseId,
            phaseLabel: newBlock.phaseLabel,
            outcome: newBlock.outcome,
            prunedTurns: prunedTurnCount,
            prunedBytes,
            savedBytes: netSavedBytes,
            totalKnowledgeBlocks: nextBlocks.length,
            totalPrunedTurns: nextState.stats.totalPrunedTurns,
            knowledgeChars: knowledgeMarkdown.length,
            comaProtectedPolicyCount: protectedPolicyCount,
            untrustedPrunedCount,
        },
    };
}
//# sourceMappingURL=focus-compression.js.map