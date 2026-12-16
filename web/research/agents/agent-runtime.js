/**
 * agent-runtime.ts
 *
 * Shared pure-ESM agent runtime & approval helpers used by both:
 *   - server.js (Express local runtime)
 *   - workers/worker-workspace/worker.mjs (Cloudflare Durable Object runtime)
 */
import { buildToolInstructionsSection, extractTrackTags, formatProjectSourcePromptHeader, parseMemoryNotesFromResponse, parseWaitRequestFromResponse, } from '../studio/project-helpers.js';
import { DEFAULT_DOMAIN_PACK_ID, getBuiltInDomainPack } from '../studio/domain-packs.js';
import { inspectOutboundPayloadDlp } from '../security/security-core.js';
import { computeArgDigestSha256Async } from '../security/structural-policy.js';
import { extractTransientWorkspaceTokens, mergeWorkspaceTokenMaps } from '../workspace/workspace-token-helpers.js';
import { canonicalizeSystemPromptSections } from './contextpilot.js';
export { extractTrackTags };
export function parseMemoryNotes(rawText) {
    return parseMemoryNotesFromResponse(rawText);
}
export function mergeMemoryLines(existing, additions, maxChars = 6000) {
    const lines = String(existing || '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map(l => l.trimEnd())
        .filter(l => l.trim().length > 0);
    const seen = new Set(lines.map(l => l.replace(/^[-*•]\s*/, '').trim().toLowerCase()));
    for (const note of additions || []) {
        const clean = String(note || '').replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ').trim();
        if (clean.length < 4)
            continue;
        const norm = clean.toLowerCase();
        if (seen.has(norm))
            continue;
        seen.add(norm);
        lines.push(`- ${clean}`);
    }
    while (lines.join('\n').length > maxChars && lines.length > 1) {
        lines.shift();
    }
    return lines.join('\n').slice(0, maxChars);
}
export function parseWaitTag(rawText) {
    return parseWaitRequestFromResponse(rawText);
}
export function parseArtifacts(rawText, idPrefix = 'art', { artifactLabel = 'Workspace Artifact' } = {}) {
    const artifacts = [];
    let seq = 0;
    const labelStem = String(artifactLabel || 'Workspace Artifact').trim() || 'Workspace Artifact';
    const closedRe = /<(kb-artifact|artifact)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    const cleanText = String(rawText || '').replace(closedRe, (_m, _tag, attrStr, body) => {
        const attrs = {};
        const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let am;
        while ((am = attrRe.exec(attrStr || '')) !== null) {
            attrs[am[1].toLowerCase()] = (am[2] ?? am[3] ?? '').trim();
        }
        const content = String(body || '').trim();
        if (!content)
            return '';
        seq += 1;
        const id = `${idPrefix}-${seq}`;
        const type = ['html', 'svg', 'quiz', 'table', 'markdown'].includes((attrs.type || '').toLowerCase())
            ? attrs.type.toLowerCase()
            : (/^(?:<!doctype html|<html|<svg)/i.test(content) ? 'html' : 'markdown');
        const title = attrs.title || `${labelStem} ${seq}`;
        artifacts.push({ id, title, type, content });
        return `\n\n[[ARTIFACT:${id}|${title}|${type}]]\n\n`;
    });
    return { cleanText, artifacts };
}
/**
 * Resolve effective Google Workspace OAuth tokens by merging ephemeral request
 * headers/body tokens over sealed Vault tokens (only when same-origin/internal).
 */
export async function resolveMergedWorkspaceTokensCore({ request = null, activePack = null, seedTokens = null, resolveVaultedTokensAsync = null, allowVault = true, preferTransient = true, } = {}) {
    const pack = activePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
    const transient = {
        ...(seedTokens && typeof seedTokens === 'object' ? seedTokens : {}),
        ...(request ? extractTransientWorkspaceTokens(request, pack?.workspaceSlots) : {}),
    };
    let vaulted = {};
    if (allowVault && typeof resolveVaultedTokensAsync === 'function') {
        try {
            vaulted = await resolveVaultedTokensAsync({
                packId: pack?.id,
                slotDefs: pack?.workspaceSlots,
            });
        }
        catch { }
    }
    return preferTransient
        ? mergeWorkspaceTokenMaps(transient, vaulted, pack?.workspaceSlots)
        : mergeWorkspaceTokenMaps(vaulted, transient, pack?.workspaceSlots);
}
/**
 * Shared system prompt builder across Express and Cloudflare Worker tutors.
 */
export function buildTutorSystemPromptLayoutCore({ instructions = '', sources = [], conflicts = [], preferArtifact = false, projectMemory = '', knowledgeGraphContext = '', threadRole = 'worker', toolsEnabled = false, mcpConnectors = [], activePack = null, maxSources = 14, maxSourceChars = 12000, readDiskSource = null, priorSourceOrder = [], } = {}) {
    const pack = activePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
    const packName = String(pack?.name || 'Workspace').trim() || 'Workspace';
    const roleLabel = String(pack?.persona?.roleLabel || 'Project Assistant & Knowledge Specialist').trim();
    const groundingGuidance = String(pack?.persona?.groundingGuidance || '').trim() ||
        `what is missing from loaded sources before giving general ${packName} guidance`;
    const styleDirective = String(pack?.persona?.styleDirective || '').trim() ||
        `Keep explanations concise, structured, and high-signal for ${packName}.`;
    const trackerTagHint = pack?.persona?.trackerTagHint ||
        '[TRACK | Subject: <Area> | Topic: <Topic> | Platform: <Source> | Error: <Issue> | Action: <1-line action>]';
    const clarificationHint = pack?.persona?.clarificationHint || 'scope, depth, or target deliverable format';
    const quizTopicHint = pack?.persona?.quizDefaultTopic || 'General';
    const customCoordPersona = String(pack?.persona?.coordinatorPrompt || '').trim();
    const customWorkerPersona = String(pack?.persona?.workerPrompt || '').trim();
    const staticParts = [
        `You are the dedicated ${packName} ${roleLabel} working inside the user's curated workspace.`,
        'Follow the Project Instructions below strictly while grounding every factual claim in the numbered Project Knowledge Sources.',
        '',
        '### Grounding & Citation Rules',
        '- When referencing rules, numbers, edge cases, or examples from a loaded source, cite it inline with [S1], [S2], etc.',
        `- If the loaded sources do not cover part of the question, state clearly ${groundingGuidance}.`,
        `- ${styleDirective}`,
        `- Whenever you diagnose a gap, bug, or recurring issue, append a single structured line at the end: ${trackerTagHint}`,
        '- If you uncover a reusable rule, recurring blind spot, or cross-topic pattern worth sharing with sibling worker threads, optionally append <kb-memory>- Concise 1-line takeaway</kb-memory> at the end.',
    ];
    if (customCoordPersona && threadRole === 'coordinator') {
        staticParts.push('', `### Domain Pack Persona (${packName})`, customCoordPersona);
    }
    else if (customWorkerPersona && threadRole !== 'coordinator' && threadRole !== 'side') {
        staticParts.push('', `### Domain Pack Worker Directive (${packName})`, customWorkerPersona);
    }
    if (toolsEnabled && threadRole !== 'side') {
        staticParts.push('', buildToolInstructionsSection(threadRole, { activePack: pack }));
        const activeMcp = (Array.isArray(mcpConnectors) ? mcpConnectors : [])
            .filter((c) => c && c.enabled !== false && Array.isArray(c.tools) && c.tools.length > 0)
            .slice()
            .sort((a, b) => String(a.id || a.name || '').localeCompare(String(b.id || b.name || '')));
        if (activeMcp.length) {
            staticParts.push('', '### Connected External MCP Tools', '- Read-only MCP tools execute automatically and cite returned data cleanly.', '- Write/mutating MCP tools (marked [WRITE — requires user approval]) will pause the thread and ask the user for confirmation before executing. Only call write tools when the user asks to record, log, save, or modify records.', ...activeMcp.map((c) => `- ${c.name} (${c.transport}): ${c.tools.map((t) => t.name).slice(0, 8).join(', ')}`));
        }
    }
    if (threadRole === 'side') {
        staticParts.push('', '### Side-Thread (/btw) Mode', '- Answer this quick side question crisply and directly in 3-6 lines so the user can stay focused on their main thread.');
    }
    else if (threadRole === 'coordinator') {
        staticParts.push('', `### ${pack.persona?.coordinatorRoleLabel || 'Project Coordinator Mode'}`, '- Act as the chief-of-staff coordinator across the user\'s parallel threads, synthesizing takeaways from Shared Project Memory and guiding priorities.');
    }
    else if (threadRole === 'critic') {
        staticParts.push('', '### Adversarial Review Critic Mode', '- Critically audit calculations, edge cases, hidden assumptions, and trap options before signing off on recommendations.', '- Verify conflicting numbers or claims across [S#] sources and flag unresolved gaps explicitly.');
    }
    else if (threadRole === 'synthesizer') {
        staticParts.push('', '### Cross-Source Briefing Synthesizer Mode', '- Merge schedule deltas, tracker signals, email/calendar alerts, and active workspace priorities into one cohesive action plan.');
    }
    else {
        const workerRoleLabel = threadRole && threadRole !== 'worker'
            ? `${threadRole.charAt(0).toUpperCase()}${threadRole.slice(1)} Specialist Worker`
            : 'Parallel Worker';
        staticParts.push('', `### ${workerRoleLabel} Clarification Protocol (<kb-wait>)`, '- Execute focused tasks directly with exact [S1]/[S2] source citations whenever the prompt is clear.', `- Only if a critical scope choice would materially change the deliverable (for example: ${clarificationHint}), pause and append ONE clarification tag at the end:`, '  <kb-wait question="Crisp 1-sentence question for the user?" options="Option A|Option B|Option C" detail="Optional 1-line context"></kb-wait>', '- Once the user replies with clarification, proceed directly with the full answer and do NOT emit another <kb-wait> loop.');
    }
    staticParts.push('', '### Interactive Artifacts Protocol', preferArtifact
        ? '- The user explicitly requested an interactive Artifact deliverable for this turn. Wrap the main structured deliverable (reference sheet, comparison table, interactive check, runnable Python/JS script, or self-contained HTML+JS explainer) inside <kb-artifact title="Concise Descriptive Title" key="stable-slug" type="markdown|table|html|quiz|python|javascript">...</kb-artifact>.'
        : '- When the user asks for a reusable reference sheet, comparison table, interactive check, runnable Python/JS verification script, or visual explainer, wrap that standalone deliverable in <kb-artifact title="Concise Descriptive Title" key="stable-slug" type="markdown|table|html|quiz|python|javascript">...</kb-artifact> and keep conversational guidance outside the tag.', '- For type="html", output clean self-contained HTML + inline <style> + inline <script> (dark slate palette compatible, zero external CDNs or network calls; optional host bridge window.__AIKB_BRIDGE__.emitTrack({subject,topic,error,action}) and saveState(obj)).', `- For type="quiz", output valid JSON matching {"questions":[{"id":"q1","question":"...","options":["...","...","...","..."],"correctIndex":0,"explanation":"...","subject":"${quizTopicHint}","topic":"..."}],"timeLimitSec":300,"negativeMark":0.25}.`);
    const dynamicSections = [];
    const cleanMem = String(projectMemory || '').trim().slice(0, 6000);
    if (cleanMem) {
        dynamicSections.push({ heading: 'Shared Project Memory (Cross-Thread Insights)', body: cleanMem });
    }
    const cleanKg = String(knowledgeGraphContext || '').trim().slice(0, 3200);
    if (cleanKg) {
        dynamicSections.push({ heading: 'Unified Cross-Session Knowledge Graph', body: cleanKg });
    }
    if (Array.isArray(conflicts) && conflicts.length) {
        dynamicSections.push({
            heading: 'Evidence Divergence Advisory',
            body: [
                ...conflicts.map((c) => `- ${c.recencyNote}`),
                'Reconcile differing figures by date, institution, or scope and cite both [Sx].',
            ].join('\n'),
        });
    }
    const slicedSources = Array.isArray(sources) ? sources.slice(0, maxSources) : [];
    return canonicalizeSystemPromptSections({
        staticParts,
        instructions,
        sources: slicedSources,
        priorSourceOrder,
        dynamicSections,
        formatSourceBlock: (s) => {
            const key = String(s.citeKey || 'S?').slice(0, 8);
            const title = String(s.title || 'Source').slice(0, 140);
            const diskText = typeof readDiskSource === 'function' && s.relPath ? readDiskSource(s.relPath) : '';
            const body = String(diskText || s.text || '').trim().slice(0, maxSourceChars);
            if (!body)
                return '';
            const header = formatProjectSourcePromptHeader({ ...s, citeKey: key, title }, { includeCategory: true });
            return `\n${header}\n${body}`;
        },
    });
}
export function buildTutorSystemPromptCore(opts = {}) {
    return buildTutorSystemPromptLayoutCore(opts).systemInstruction;
}
const SENSITIVE_FIELD_NAME_RE = /^(?:access_?token|refresh_?token|auth_?token|api_?key|secret|password|passwd|private_?key|authorization|x-api-key|totpSecret|workspaceTokens|authHeaders)$/i;
/**
 * Strip raw tokens, API keys, and headers from checkpoint / serialized toolCtx objects,
 * replacing them with opaque enclave handle markers when present.
 */
export function sanitizeCheckpointTokens(value, depth = 0) {
    if (depth > 8 || value === null || value === undefined)
        return value;
    if (typeof value !== 'object')
        return value;
    if (Array.isArray(value)) {
        return value.map(v => sanitizeCheckpointTokens(v, depth + 1));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
        if (SENSITIVE_FIELD_NAME_RE.test(k)) {
            if (v && typeof v === 'object' && !Array.isArray(v)) {
                const redacted = {};
                for (const [slotKey, slotVal] of Object.entries(v)) {
                    if (typeof slotVal === 'string' && slotVal.startsWith('cap_')) {
                        redacted[slotKey] = slotVal;
                    }
                    else if (slotVal) {
                        redacted[slotKey] = '[ENCLAVE_HANDLE_REQUIRED]';
                    }
                }
                out[k] = redacted;
            }
            else if (typeof v === 'string' && v.startsWith('cap_')) {
                out[k] = v;
            }
            else {
                out[k] = '[REDACTED]';
            }
            continue;
        }
        out[k] = sanitizeCheckpointTokens(v, depth + 1);
    }
    return out;
}
/**
 * Shared verification gate for POST /jobs/:jobId/resolve-tool across Express & Worker.
 */
export async function validateAndAuthorizeToolApprovalCore({ jobId = '', expectedApprovalId = '', body = {}, pendingArgs = {}, pendingToolName = '', pendingArgDigestSha256 = '', requiresPasskey = false, requiresEndorsement = false, requiresDeclassification = false, passkeyCount = 0, verifyPasskey = null, pushToken = '', pushAuthMode = '', verifyAndConsumePushActionToken = null, verifySameOrigin = null, hasOriginOrReferer = false, } = {}) {
    const effectiveRequiresPasskey = Boolean(requiresPasskey || requiresEndorsement || requiresDeclassification);
    const incomingApprovalId = String(body?.approvalId || '').trim();
    const cleanExpectedId = String(expectedApprovalId || '').trim();
    if (incomingApprovalId && cleanExpectedId && incomingApprovalId !== cleanExpectedId) {
        return {
            ok: false,
            status: 409,
            body: { error: 'Approval ID mismatch or stale notification' },
        };
    }
    const cleanToken = String(pushToken || '').trim();
    if (pushAuthMode === 'push_action' && !cleanToken) {
        return {
            ok: false,
            status: 401,
            body: { error: 'Push action token required' },
        };
    }
    if (cleanToken) {
        if (typeof verifyAndConsumePushActionToken !== 'function') {
            return {
                ok: false,
                status: 503,
                body: { error: 'Push action token verifier unavailable' },
            };
        }
        const ver = await verifyAndConsumePushActionToken(cleanToken, {
            expectedJobId: jobId,
            expectedApprovalId: cleanExpectedId || incomingApprovalId,
        });
        if (!ver?.ok) {
            return {
                ok: false,
                status: 401,
                body: { error: 'Invalid, expired, or already-used push action token', reason: ver?.reason || 'invalid' },
            };
        }
    }
    else if (hasOriginOrReferer && typeof verifySameOrigin === 'function') {
        const originCheck = verifySameOrigin();
        if (!originCheck?.ok) {
            return {
                ok: false,
                status: 403,
                body: { error: 'Cross-site tool approval request rejected' },
            };
        }
    }
    let submittedArgDigestSha256 = '';
    if (body?.approved) {
        const editedArgs = body.args && typeof body.args === 'object' && !Array.isArray(body.args)
            ? body.args
            : (pendingArgs || {});
        if (pendingToolName) {
            submittedArgDigestSha256 = await computeArgDigestSha256Async(pendingToolName, editedArgs);
            const lockedDigest = String(pendingArgDigestSha256 || '').trim() ||
                (await computeArgDigestSha256Async(pendingToolName, pendingArgs || {}));
            const claimedDigest = String(body?.argDigestSha256 || '').trim();
            if (claimedDigest && claimedDigest !== submittedArgDigestSha256) {
                return {
                    ok: false,
                    status: 409,
                    body: {
                        error: 'Argument integrity check failed: submitted arguments do not match claimed SHA-256 digest.',
                        code: 'arg_digest_mismatch',
                        expectedArgDigestSha256: submittedArgDigestSha256,
                    },
                };
            }
            if (lockedDigest && submittedArgDigestSha256 !== lockedDigest && !claimedDigest && body?.confirmEditedArgs !== true) {
                return {
                    ok: false,
                    status: 409,
                    body: {
                        error: 'Argument tamper detected: modified arguments must be reviewed and re-hashed before approval.',
                        code: 'arg_tamper_detected',
                        lockedArgDigestSha256: lockedDigest,
                        submittedArgDigestSha256,
                    },
                };
            }
        }
        const resumeDlp = inspectOutboundPayloadDlp(pendingToolName, editedArgs);
        if (resumeDlp.blocked) {
            return {
                ok: false,
                status: 400,
                body: { error: resumeDlp.blockReason, blockedByDlp: true, dlpTier: resumeDlp.tier },
            };
        }
        if (effectiveRequiresPasskey) {
            if (Number(passkeyCount || 0) <= 0) {
                return {
                    ok: false,
                    status: 428,
                    body: {
                        error: 'Passkey enrollment required: register a WebAuthn Passkey before authorizing high-risk, credential, IFC-restricted, or tainted actions.',
                        requiresPasskey: true,
                        passkeyRequired: true,
                        requiresEndorsement: Boolean(requiresEndorsement),
                        requiresDeclassification: Boolean(requiresDeclassification),
                        enrollmentRequired: true,
                        code: 'passkey_enrollment_required',
                        argDigestSha256: submittedArgDigestSha256,
                    },
                };
            }
            if (typeof verifyPasskey !== 'function') {
                return {
                    ok: false,
                    status: 401,
                    body: {
                        error: 'Passkey verification required for high-risk, IFC-restricted, or tainted action.',
                        requiresPasskey: true,
                        passkeyRequired: true,
                        requiresEndorsement: Boolean(requiresEndorsement),
                        requiresDeclassification: Boolean(requiresDeclassification),
                    },
                };
            }
            const pk = await verifyPasskey(body?.passkeyAssertion, {
                expectedJobId: jobId,
                expectedApprovalId: cleanExpectedId || incomingApprovalId,
                expectedArgDigestSha256: submittedArgDigestSha256 || String(pendingArgDigestSha256 || '').trim(),
            });
            if (!pk?.ok) {
                return {
                    ok: false,
                    status: pk?.status || 401,
                    body: {
                        error: pk?.error || 'Valid Passkey biometric signature bound to these arguments is required.',
                        requiresPasskey: true,
                        passkeyRequired: true,
                        requiresEndorsement: Boolean(requiresEndorsement),
                        requiresDeclassification: Boolean(requiresDeclassification),
                        code: pk?.code || 'passkey_required',
                        argDigestSha256: submittedArgDigestSha256,
                    },
                };
            }
        }
    }
    return {
        ok: true,
        approvalId: cleanExpectedId || incomingApprovalId,
        approved: Boolean(body?.approved),
        verifiedByPushToken: Boolean(cleanToken),
        submittedArgDigestSha256,
        requiresEndorsement: Boolean(requiresEndorsement),
        requiresDeclassification: Boolean(requiresDeclassification),
    };
}
export function buildApprovalResolvedEvent({ jobId = '', approvalId = '', threadId = '', approved = false, status = 'running', } = {}) {
    return {
        type: 'approval_resolved',
        jobId: String(jobId || ''),
        approvalId: String(approvalId || ''),
        threadId: String(threadId || ''),
        approved: Boolean(approved),
        status,
    };
}
export function buildWorkerWaitClarification({ pendingAction = {}, targetNodeId = '' } = {}) {
    return {
        kind: 'mcp_write_approval',
        question: `Approve external write action "${pendingAction.rawToolName}" on ${pendingAction.serverName}?`,
        detail: pendingAction.summary || 'Review arguments before running this external write tool.',
        options: ['Approve & Run', 'Deny'],
        modelNodeId: targetNodeId || '',
        resolvedAnswer: '',
        pendingToolAction: pendingAction,
    };
}
export function buildApprovalNotificationPayload({ threadId = '', jobId = '', runId = '', pendingAction = {}, approval = null, resolveUrl = '', } = {}) {
    const toolLabel = pendingAction.rawToolName || pendingAction.toolName || '';
    return {
        kind: 'worker_waiting',
        threadId,
        title: toolLabel ? `Approval Required: ${toolLabel}` : 'Approval Needed',
        body: pendingAction.summary || approval?.question || 'External write tool waiting for confirmation.',
        extraPush: {
            jobId,
            approvalId: pendingAction.approvalId || '',
            runId,
            toolName: toolLabel,
            summary: pendingAction.summary || approval?.question || '',
            pendingToolAction: pendingAction,
            approval,
            resolveUrl,
        },
    };
}
//# sourceMappingURL=agent-runtime.js.map