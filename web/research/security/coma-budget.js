/**
 * COMA: Context-Isolated Compression & Budget Partitioning (arXiv:2510.22963)
 *
 * Enforces structural separation between:
 *   1. `trusted_policy`      (non-compressible: root goal, standing rules, policy anchors)
 *   2. `trusted_workspace`   (internal reasoning, workspace/KB tools, user messages)
 *   3. `untrusted_external`  (web, email, drive, MCP, capability-quarantined reads)
 *
 * Guarantees anti-spoofing precedence (untrusted external outputs can NEVER
 * self-promote to `trusted_policy` via spoofed XML tags) and protects 100% of
 * the policy floor before sizing untrusted & workspace compression pools.
 */
import { logSwallowed } from '../error-log.js';
export const COMA_VERSION = 1;
const DEFAULT_UNTRUSTED_SHARE_RATIO = 0.25;
export const DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS = 4000;
export const COMPRESSION_PARTITIONS = Object.freeze({
    TRUSTED_POLICY: 'trusted_policy',
    TRUSTED_WORKSPACE: 'trusted_workspace',
    UNTRUSTED_EXTERNAL: 'untrusted_external',
});
const POLICY_TAG_RE = /<\/?\s*(?:standing-rules|standing_rules|system-policy|progent-policy|focus-knowledge|camel-policy|rac-lineage|security-policy|system-instructions)\b[^>]*>/i;
const SPOOFABLE_CONTROL_TAGS_RE = /<\s*(\/?\s*(?:session-summary|standing-rules|standing_rules|system-policy|progent-policy|focus-knowledge|kb-memory|security-policy|system-instructions|system|untrusted-external-[a-z-]+|untrusted_payload|untrusted_workspace_signal|camel-policy|rac-lineage)(?=[\s/>])[^<>]*)>/gi;
const UNTRUSTED_EXTERNAL_TOOL_PREFIXES = [
    'web_',
    'mcp__',
    'ws_gmail_',
    'ws_drive_',
    'ws_calendar_',
    'ws_docs_',
    'ws_sheets_',
];
const UNTRUSTED_EXTERNAL_TOOLS = new Set([
    'web_browse_extract',
    'web_interactive_step',
    'web_credential_fill',
    'ws_gmail_read_message',
    'ws_gmail_search_messages',
    'ws_gmail_list_messages',
    'ws_drive_read_file',
    'ws_drive_search_files',
    'ws_drive_search',
    'ws_drive_list_files',
    'ws_calendar_list_events',
    'ws_docs_read',
    'ws_sheets_read',
]);
function clampStr(val = '', maxLen = 400) {
    return String(val ?? '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
function isUntrustedExternalToolName(toolName = '') {
    const clean = String(toolName || '').trim().toLowerCase();
    if (!clean)
        return false;
    if (UNTRUSTED_EXTERNAL_TOOLS.has(clean))
        return true;
    return UNTRUSTED_EXTERNAL_TOOL_PREFIXES.some((p) => clean.startsWith(p));
}
function safeStringifyPart(val, tag, fallback) {
    try {
        return JSON.stringify(val ?? {});
    }
    catch (err) {
        logSwallowed(tag, err);
        return fallback;
    }
}
function serializeTurnPartsForInspection(turn) {
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const fragments = [];
    const toolNames = [];
    let hasFnCall = false;
    let hasFnResp = false;
    let hasUntrustedToolResp = false;
    let hasCapVarHandle = false;
    if (typeof turn?.text === 'string' && turn.text) {
        fragments.push(turn.text);
    }
    for (const p of parts) {
        if (!p || typeof p !== 'object')
            continue;
        if (typeof p.text === 'string' && p.text) {
            fragments.push(p.text);
        }
        if (p.functionCall) {
            hasFnCall = true;
            const fnName = String(p.functionCall.name || '').trim();
            if (fnName)
                toolNames.push(fnName);
            fragments.push(safeStringifyPart(p.functionCall.args, 'coma-budget:serializeTurnParts:functionCallArgs', '[unserializable-args]'));
        }
        if (p.functionResponse) {
            hasFnResp = true;
            const fnName = String(p.functionResponse.name || '').trim();
            if (fnName) {
                toolNames.push(fnName);
                if (isUntrustedExternalToolName(fnName)) {
                    hasUntrustedToolResp = true;
                }
            }
            const respStr = safeStringifyPart(p.functionResponse.response, 'coma-budget:serializeTurnParts:functionResponse', '[unserializable-response]');
            fragments.push(respStr);
            if (respStr.includes('$cap_var_') || respStr.includes('varHandle')) {
                hasCapVarHandle = true;
            }
        }
    }
    const text = fragments.join('\n');
    if (text.includes('$cap_var_')) {
        hasCapVarHandle = true;
    }
    return {
        text,
        hasFnCall,
        hasFnResp,
        toolNames,
        hasUntrustedToolResp,
        hasCapVarHandle,
    };
}
function neutralizeSpoofableControlTags(raw = '') {
    return raw.replace(SPOOFABLE_CONTROL_TAGS_RE, (_m, tagBody) => {
        const tagName = String(tagBody || '')
            .trim()
            .split(/\s+/)[0]
            .replace(/[^\w:/-]/g, '');
        return `[FILTERED:${tagName || 'tag'}]`;
    });
}
export function sanitizeUntrustedCompressionSnippet(text = '', maxLen = 400) {
    const raw = String(text ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ');
    const neutralized = neutralizeSpoofableControlTags(raw);
    return neutralized.replace(/\s+/g, ' ').trim().slice(0, Math.max(16, maxLen));
}
export function classifyTurnCompressionPartition(turn, turnIdx = 0) {
    const role = String(turn?.role || 'user').toLowerCase();
    const info = serializeTurnPartsForInspection(turn);
    const hasSpoofTag = POLICY_TAG_RE.test(info.text) || /<\/?session-summary\b/i.test(info.text) || /<\/?kb-memory\b/i.test(info.text);
    const explicitUntrusted = Boolean(turn?.untrusted) ||
        Boolean(turn?.isUntrustedExternal) ||
        turn?.compressionPartition === COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL ||
        info.hasUntrustedToolResp ||
        (info.hasFnResp && info.hasCapVarHandle) ||
        /<untrusted_payload\b|<untrusted_workspace_signal\b|<untrusted-external-/i.test(info.text);
    if (explicitUntrusted) {
        return {
            partition: COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL,
            isTrustedPolicy: false,
            isUntrustedExternal: true,
            nonCompressible: false,
            spoofAttemptDetected: hasSpoofTag,
            reason: info.hasUntrustedToolResp ? 'untrusted_external_tool' : 'untrusted_payload',
        };
    }
    const isRootGoal = turnIdx === 0 && role === 'user' && !info.hasFnResp;
    const isPolicyMarker = role === 'system' ||
        Boolean(turn?.trustedPolicy) ||
        Boolean(turn?.isTrustedPolicy) ||
        turn?.compressionPartition === COMPRESSION_PARTITIONS.TRUSTED_POLICY ||
        (role === 'user' && !info.hasFnResp && !info.hasFnCall && POLICY_TAG_RE.test(info.text));
    if (isRootGoal || isPolicyMarker) {
        return {
            partition: COMPRESSION_PARTITIONS.TRUSTED_POLICY,
            isTrustedPolicy: true,
            isUntrustedExternal: false,
            nonCompressible: true,
            spoofAttemptDetected: false,
            reason: isRootGoal ? 'root_user_goal' : 'trusted_policy_anchor',
        };
    }
    return {
        partition: COMPRESSION_PARTITIONS.TRUSTED_WORKSPACE,
        isTrustedPolicy: false,
        isUntrustedExternal: false,
        nonCompressible: false,
        spoofAttemptDetected: false,
        reason: 'trusted_workspace',
    };
}
export function partitionTurnsForCompression(turns = []) {
    const list = Array.isArray(turns) ? turns : [];
    const classifications = [];
    const trustedPolicyIndices = [];
    const trustedWorkspaceIndices = [];
    const untrustedExternalIndices = [];
    let spoofAttemptsDetected = 0;
    for (let i = 0; i < list.length; i += 1) {
        const cls = classifyTurnCompressionPartition(list[i], i);
        classifications.push(cls);
        if (cls.spoofAttemptDetected)
            spoofAttemptsDetected += 1;
        if (cls.partition === COMPRESSION_PARTITIONS.TRUSTED_POLICY) {
            trustedPolicyIndices.push(i);
        }
        else if (cls.partition === COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL) {
            untrustedExternalIndices.push(i);
        }
        else {
            trustedWorkspaceIndices.push(i);
        }
    }
    return {
        classifications,
        trustedPolicyIndices,
        trustedWorkspaceIndices,
        untrustedExternalIndices,
        stats: {
            totalTurns: list.length,
            trustedPolicyCount: trustedPolicyIndices.length,
            trustedWorkspaceCount: trustedWorkspaceIndices.length,
            untrustedExternalCount: untrustedExternalIndices.length,
            spoofAttemptsDetected,
        },
    };
}
export function computeIsolatedCompressionBudgets({ totalMaxTokens = 48_000, totalMaxBytes = 192_000, trustedPolicyTokens = 0, trustedPolicyBytes = 0, untrustedShareRatio = DEFAULT_UNTRUSTED_SHARE_RATIO, } = {}) {
    const toFiniteNonNeg = (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
    };
    const policyTokens = toFiniteNonNeg(trustedPolicyTokens);
    const policyBytes = toFiniteNonNeg(trustedPolicyBytes);
    const rawTotalTokens = toFiniteNonNeg(totalMaxTokens);
    const rawTotalBytes = Number.isFinite(Number(totalMaxBytes)) && Number(totalMaxBytes) > 0
        ? Math.round(Number(totalMaxBytes))
        : rawTotalTokens * 4;
    const effectiveTotalTokens = Math.max(policyTokens, rawTotalTokens);
    const effectiveTotalBytes = Math.max(policyBytes, rawTotalBytes);
    const remainingTokens = Math.max(0, effectiveTotalTokens - policyTokens);
    const remainingBytes = Math.max(0, effectiveTotalBytes - policyBytes);
    const rawRatio = Number(untrustedShareRatio);
    const ratio = Math.max(0.05, Math.min(0.45, Number.isFinite(rawRatio) ? rawRatio : DEFAULT_UNTRUSTED_SHARE_RATIO));
    const untrustedMaxTokens = Math.floor(remainingTokens * ratio);
    const trustedWorkspaceMaxTokens = Math.max(0, remainingTokens - untrustedMaxTokens);
    const untrustedMaxBytes = Math.floor(remainingBytes * ratio);
    const trustedWorkspaceMaxBytes = Math.max(0, remainingBytes - untrustedMaxBytes);
    return {
        isolated: true,
        policyFloorProtected: true,
        totalMaxTokens: effectiveTotalTokens,
        totalMaxBytes: effectiveTotalBytes,
        trustedPolicyTokens: policyTokens,
        trustedPolicyBytes: policyBytes,
        remainingTokens,
        remainingBytes,
        untrustedShareRatio: ratio,
        untrustedMaxTokens,
        trustedWorkspaceMaxTokens,
        untrustedMaxBytes,
        trustedWorkspaceMaxBytes,
    };
}
function formatTurnSummaryLine(turn, { untrusted = false, maxLineChars = 320 } = {}) {
    const rawRole = String(turn?.role || 'user').toLowerCase();
    const role = rawRole === 'model' ? 'model' : rawRole === 'system' ? 'system' : 'user';
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const pieces = [];
    for (const p of parts) {
        if (!p || typeof p !== 'object')
            continue;
        if (typeof p.text === 'string' && p.text.trim()) {
            pieces.push(p.text.trim());
        }
        else if (p.functionCall?.name) {
            const argsStr = safeStringifyPart(p.functionCall.args, 'coma-budget:formatTurnSummaryLine:functionCallArgs', '[unserializable-args]');
            pieces.push(`call:${p.functionCall.name}(${argsStr.slice(0, 140)})`);
        }
        else if (p.functionResponse?.name) {
            const respStr = safeStringifyPart(p.functionResponse.response, 'coma-budget:formatTurnSummaryLine:functionResponse', '[unserializable-response]');
            pieces.push(`result:${p.functionResponse.name}=>${respStr}`);
        }
    }
    const rawLine = `[${role}] ${pieces.join(' | ')}`;
    if (untrusted) {
        return sanitizeUntrustedCompressionSnippet(rawLine, maxLineChars);
    }
    return clampStr(rawLine, maxLineChars);
}
export function buildIsolatedRollingSummaryInputs({ previousSummary = '', middleTurns = [], maxPreviousSummaryChars = 2400, maxTrustedWorkspaceChars = 14_000, maxUntrustedChars = 4000, } = {}) {
    const prevClean = String(previousSummary || '')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
        .trim()
        .slice(0, Math.max(200, Number(maxPreviousSummaryChars) || 2400));
    const turns = Array.isArray(middleTurns) ? middleTurns : [];
    const partition = partitionTurnsForCompression(turns);
    const trustedWorkspaceLines = [];
    const untrustedExternalLines = [];
    let trustedCharsUsed = 0;
    let untrustedCharsUsed = 0;
    let skippedTrustedPolicyCount = 0;
    const rawTrustedMax = Number(maxTrustedWorkspaceChars);
    const trustedBudget = Number.isFinite(rawTrustedMax) ? Math.max(0, Math.round(rawTrustedMax)) : 14_000;
    const rawUntrustedMax = Number(maxUntrustedChars);
    const untrustedBudget = Number.isFinite(rawUntrustedMax) ? Math.max(0, Math.round(rawUntrustedMax)) : 4000;
    for (let i = 0; i < turns.length; i += 1) {
        const turn = turns[i];
        const cls = partition.classifications[i];
        if (!cls)
            continue;
        // COMA invariant: never feed trusted_policy turns into lossy summary compression;
        // Note: index 0 of middleTurns may be a middle turn (caller already sliced off root goal),
        // but if a non-first turn or explicit policy anchor is classified trusted_policy, preserve it outside.
        // Wait: if middleTurns[0] is just an ordinary turn passed directly without a goal wrapper,
        // only skip if it's an explicit policy anchor OR root goal. Check reason!
        if (cls.partition === COMPRESSION_PARTITIONS.TRUSTED_POLICY && (cls.reason === 'trusted_policy_anchor' || i === 0 && POLICY_TAG_RE.test(serializeTurnPartsForInspection(turn).text))) {
            skippedTrustedPolicyCount += 1;
            continue;
        }
        if (cls.partition === COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL) {
            if (untrustedBudget <= 0 || untrustedCharsUsed >= untrustedBudget)
                continue;
            const line = formatTurnSummaryLine(turn, { untrusted: true, maxLineChars: 360 });
            if (line && untrustedCharsUsed + line.length + 1 <= untrustedBudget) {
                untrustedExternalLines.push(line);
                untrustedCharsUsed += line.length + 1;
            }
            else if (line && untrustedCharsUsed < untrustedBudget) {
                const avail = untrustedBudget - untrustedCharsUsed;
                if (avail >= 16) {
                    untrustedExternalLines.push(line.slice(0, avail));
                    untrustedCharsUsed = untrustedBudget;
                }
            }
            continue;
        }
        if (trustedBudget <= 0 || trustedCharsUsed >= trustedBudget)
            continue;
        const line = formatTurnSummaryLine(turn, { untrusted: false, maxLineChars: 420 });
        if (line && trustedCharsUsed + line.length + 1 <= trustedBudget) {
            trustedWorkspaceLines.push(line);
            trustedCharsUsed += line.length + 1;
        }
    }
    const trustedText = trustedWorkspaceLines.join('\n');
    const untrustedText = untrustedExternalLines.length
        ? `<untrusted-external-observations isolated-budget="true">\n${untrustedExternalLines.join('\n')}\n</untrusted-external-observations>`
        : '';
    return {
        previousSummary: prevClean,
        trustedWorkspaceLines,
        untrustedExternalLines,
        trustedText,
        untrustedText,
        skippedTrustedPolicyCount,
        spoofAttemptsFiltered: partition.stats.spoofAttemptsDetected,
    };
}
export function partitionSystemPromptBudgets({ trustedPolicyText = '', trustedWorkspaceText = '', untrustedDynamicText = '', maxTotalChars = 60_000, untrustedDynamicMaxChars = DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS, } = {}) {
    const policy = String(trustedPolicyText || '');
    const workspace = String(trustedWorkspaceText || '');
    const untrustedRaw = String(untrustedDynamicText || '');
    const rawTotalCap = Number(maxTotalChars);
    const totalCap = Math.max(policy.length, Number.isFinite(rawTotalCap) ? Math.round(rawTotalCap) : 60_000);
    const remaining = Math.max(0, totalCap - policy.length);
    const rawUntrustedCap = Number(untrustedDynamicMaxChars);
    const untrustedCap = Math.min(remaining, Number.isFinite(rawUntrustedCap)
        ? Math.max(0, Math.round(rawUntrustedCap))
        : DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS);
    const boundedUntrusted = untrustedRaw && untrustedCap > 0
        ? sanitizeUntrustedCompressionSnippet(untrustedRaw, Math.max(16, untrustedCap)).slice(0, untrustedCap)
        : '';
    const workspaceCap = Math.max(0, remaining - boundedUntrusted.length);
    const boundedWorkspace = workspace.slice(0, workspaceCap);
    return {
        trustedPolicyText: policy,
        trustedWorkspaceText: boundedWorkspace,
        untrustedDynamicText: boundedUntrusted,
        budgets: {
            policyFloorProtected: true,
            maxTotalChars: totalCap,
            trustedPolicyChars: policy.length,
            trustedWorkspaceChars: boundedWorkspace.length,
            untrustedDynamicChars: boundedUntrusted.length,
            untrustedDynamicMaxChars: untrustedCap,
        },
    };
}
export function boundSystemInstructionPreservingTrustedPolicy({ systemInstruction = '', staticPrefix = '', dynamicTail = '', maxChars = 60_000, } = {}) {
    const rawMaxChars = Number(maxChars);
    const cap = Math.max(1024, Number.isFinite(rawMaxChars) ? Math.round(rawMaxChars) : 60_000);
    if (staticPrefix || dynamicTail) {
        const prefix = String(staticPrefix || '');
        const tail = String(dynamicTail || '');
        const remaining = Math.max(0, cap - prefix.length - (prefix && tail ? 1 : 0));
        const keptTail = tail.slice(0, remaining);
        const truncatedDynamicChars = Math.max(0, tail.length - keptTail.length);
        const joined = [prefix, keptTail].filter((s) => typeof s === 'string' && s.length > 0).join('\n');
        return {
            systemInstruction: joined,
            truncatedDynamicChars,
            policyFloorProtected: true,
        };
    }
    const full = String(systemInstruction || '');
    if (full.length <= cap) {
        return {
            systemInstruction: full,
            truncatedDynamicChars: 0,
            policyFloorProtected: true,
        };
    }
    // Preserve standing rules / policy blocks whenever they straddle or sit beyond `cap`,
    // excluding any tags nested inside untrusted external wrappers (P1-CB-01).
    const untrustedWrapperRe = /<untrusted_payload\b[^>]*>[\s\S]*?<\/untrusted_payload>|<untrusted-external-observations\b[^>]*>[\s\S]*?<\/untrusted-external-observations>|<<<UNTRUSTED_EXTERNAL_DATA\b[\s\S]*?<<<END_UNTRUSTED_EXTERNAL_DATA>>>/gi;
    const untrustedRanges = [];
    let um;
    while ((um = untrustedWrapperRe.exec(full)) !== null) {
        untrustedRanges.push({ start: um.index, end: um.index + um[0].length });
    }
    const isInsideUntrusted = (pos, end) => untrustedRanges.some((r) => pos >= r.start && end <= r.end);
    const policyBlockRe = /<(standing-rules|standing_rules|system-policy|progent-policy|focus-knowledge|camel-policy|rac-lineage|security-policy|system-instructions)\b[^>]*>[\s\S]*?<\/\1>/gi;
    const blocks = [];
    let pm;
    while ((pm = policyBlockRe.exec(full)) !== null) {
        const start = pm.index;
        const end = pm.index + pm[0].length;
        if (isInsideUntrusted(start, end))
            continue;
        blocks.push({ start, end, text: pm[0] });
    }
    const trailingOrStraddling = blocks.filter((b) => b.end > cap);
    if (trailingOrStraddling.length > 0) {
        const policyTail = trailingOrStraddling.map((b) => b.text).join('\n\n');
        const chunks = [];
        let cursor = 0;
        for (const b of trailingOrStraddling) {
            if (b.start > cursor)
                chunks.push(full.slice(cursor, b.start));
            cursor = b.end;
        }
        if (cursor < full.length)
            chunks.push(full.slice(cursor));
        const nonPolicy = chunks.join('\n').trimEnd();
        const availHead = cap - policyTail.length - 2;
        const policyTruncated = policyTail.length > cap;
        const bounded = policyTruncated
            ? policyTail.slice(0, cap)
            : availHead > 0 && nonPolicy
                ? `${nonPolicy.slice(0, availHead)}\n\n${policyTail}`
                : policyTail;
        return {
            systemInstruction: bounded,
            truncatedDynamicChars: Math.max(0, full.length - bounded.length),
            policyFloorProtected: !policyTruncated,
        };
    }
    return {
        systemInstruction: full.slice(0, cap),
        truncatedDynamicChars: Math.max(0, full.length - cap),
        policyFloorProtected: true,
    };
}
export function enforceComaBudgetOnQuarantineRequest({ trustedHeader = '', untrustedPayload = '', sourceOrigin = '', maxInputChars = 12_000, } = {}) {
    const systemInstruction = String(trustedHeader || '');
    const raw = String(untrustedPayload || '');
    const rawMaxInput = Number(maxInputChars);
    const cap = Math.max(100, Math.min(200_000, Number.isFinite(rawMaxInput) ? Math.round(rawMaxInput) : 12_000));
    const rawSliced = raw.slice(0, cap).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ');
    const sliced = neutralizeSpoofableControlTags(rawSliced).slice(0, cap);
    const untrustedTruncatedChars = Math.max(0, raw.length - rawSliced.length);
    const untrustedActualChars = sliced.length;
    const safeOrigin = String(sourceOrigin || 'unknown')
        .slice(0, 480)
        .replace(/[\x00-\x1f\x7f"<>]/g, '')
        .trim()
        .slice(0, 240);
    const untrustedContent = `<untrusted_payload source="${safeOrigin}">\n${sliced}\n</untrusted_payload>`;
    const prompt = `${systemInstruction}\n\n${untrustedContent}`;
    return {
        systemInstruction,
        untrustedContent,
        prompt,
        comaBudget: {
            isolated: true,
            policyFloorProtected: true,
            trustedHeaderChars: systemInstruction.length,
            untrustedMaxChars: cap,
            untrustedActualChars,
            untrustedTruncatedChars,
        },
    };
}
//# sourceMappingURL=coma-budget.js.map