/**
 * agent-runtime.ts
 *
 * Shared pure-ESM agent runtime & approval helpers used by both:
 *   - server.js (Express local runtime)
 *   - workers/worker-workspace/worker.mjs (Cloudflare Durable Object runtime)
 */
import { buildToolInstructionsSection, extractTrackTags, formatProjectSourcePromptHeader, parseMemoryNotesFromResponse, parseWaitRequestFromResponse, } from '../studio/project-helpers.js';
import { DEFAULT_DOMAIN_PACK_ID, getBuiltInDomainPack } from '../studio/domain-packs.js';
import { isCodeDomainPack } from '../studio/domain-packs.js';
import { resolveCodeInspectDispatch } from '../workspace/coding-session.js';
import { inspectOutboundPayloadDlp } from '../security/security-core.js';
import { buildMutatingToolPreviewReceipt, canonicalizeJson, computeArgDigestSha256Async, verifyMutatingToolCommitReceipt, } from '../security/structural-policy.js';
import { extractTransientWorkspaceTokens, mergeWorkspaceTokenMaps } from '../workspace/workspace-core.js';
import { canonicalizeSystemPromptSections } from './contextpilot.js';
import { resolveServerInitiatedCheckpointSubmission } from '../mcp/mcp-reverse-primitives.js';
import { isStudyArtifactWidgetToolName } from '../mcp/mcp-study-ui-bridge.js';
import { logSwallowed } from '../error-log.js';
export { extractTrackTags };
function asRuntimeRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : null;
}
export function parseMemoryNotes(rawText) {
    return parseMemoryNotesFromResponse(rawText);
}
export function mergeMemoryLines(existing, additions, maxChars = 6000) {
    const cap = Number.isFinite(Number(maxChars)) ? Math.max(0, Math.trunc(Number(maxChars))) : 6000;
    if (cap === 0)
        return '';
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
    let totalLen = lines.reduce((sum, l, idx) => sum + l.length + (idx > 0 ? 1 : 0), 0);
    let startIdx = 0;
    while (totalLen > cap && startIdx < lines.length - 1) {
        totalLen -= lines[startIdx].length + 1;
        startIdx += 1;
    }
    return lines.slice(startIdx).join('\n').slice(0, cap);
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
        const rawType = (attrs.type || '').trim().toLowerCase();
        const type = ['html', 'svg', 'quiz', 'table', 'markdown', 'json', 'code', 'mermaid', 'diff', 'text'].includes(rawType)
            ? rawType
            : (/^(?:<!doctype html|<html|<svg)/i.test(content) ? 'html' : 'markdown');
        const title = (attrs.title || '').trim() || `${labelStem} ${seq}`;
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
        catch (err) {
            logSwallowed('agent-runtime:resolveMergedWorkspaceTokensCore', err);
        }
    }
    return preferTransient
        ? mergeWorkspaceTokenMaps(transient, vaulted, pack?.workspaceSlots)
        : mergeWorkspaceTokenMaps(vaulted, transient, pack?.workspaceSlots);
}
/**
 * Shared system prompt builder across Express and Cloudflare Worker tutors.
 */
export function buildTutorSystemPromptLayoutCore({ instructions = '', sources = [], conflicts = [], preferArtifact = false, visualArtifacts = false, projectMemory = '', knowledgeGraphContext = '', threadRole = 'worker', toolsEnabled = false, mcpConnectors = [], activePack = null, maxSources = 14, maxSourceChars = 12000, readDiskSource = null, priorSourceOrder = [], standingRulesPrompt = '', securityPolicyParts = [], trustedPolicyParts = [], untrustedDynamicSections = [], codingSessionContext = '', repoRulesContext = '', planMode = false, socraticFrictionContext = '', maxTotalChars = 60_000, untrustedDynamicMaxChars = 12_000, } = {}) {
    const pack = activePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
    const isCodePack = isCodeDomainPack(pack);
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
            const mcpLines = activeMcp
                .map((c) => {
                const visibleTools = (c.tools || [])
                    .map((t) => String(t?.name || '').trim())
                    .filter((name) => Boolean(name) && (Boolean(visualArtifacts) || !isStudyArtifactWidgetToolName(name, { connector: c, tool: { name } })));
                return visibleTools.length
                    ? `- ${c.name} (${c.transport}): ${visibleTools.slice(0, 8).join(', ')}`
                    : '';
            })
                .filter(Boolean);
            if (mcpLines.length) {
                staticParts.push('', '### Connected External MCP Tools', '- Read-only MCP tools execute automatically and cite returned data cleanly.', '- Write/mutating MCP tools (marked [WRITE — requires user approval]) will pause the thread and ask the user for confirmation before executing. Only call write tools when the user asks to record, log, save, or modify records.', ...mcpLines);
            }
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
        : '- When the user asks for a reusable reference sheet, comparison table, interactive check, runnable Python/JS verification script, or visual explainer, wrap that standalone deliverable in <kb-artifact title="Concise Descriptive Title" key="stable-slug" type="markdown|table|html|quiz|python|javascript">...</kb-artifact> and keep conversational guidance outside the tag.', '- For type="html", output clean self-contained HTML + inline <style> + inline <script> (dark slate palette compatible, zero external CDNs or network calls; optional host bridge window.__AIKB_BRIDGE__.emitTrack({subject,topic,error,action}) and saveState(obj)).', `- For type="quiz", output valid JSON matching {"questions":[{"id":"q1","question":"...","options":["...","...","...","..."],"correctIndex":0,"distractorBugs":["","...","...","..."],"explanation":"...","subject":"${quizTopicHint}","topic":"..."}],"timeLimitSec":300,"marksPerQuestion":1,"negativeMark":0.25}. Anchor each question on the correct solution first, derive every wrong option from one realistic student mistake (sign flip, wrong % base, reading "at least" as "exact", skipping 100%), and keep "distractorBugs" aligned to options ("" at correctIndex) hidden until grading.`);
    if (visualArtifacts) {
        staticParts.push('', '### Visually Interactive Study Artifacts (Enabled)', '- Visually Interactive Artifacts mode is ON for this turn: pair concise explanations with a genuinely interactive visual widget instead of dense text walls whenever illustrating concepts, puzzles, data interpretation sets, formulas, workflows, or comparisons.', toolsEnabled
            ? '- Preferred: call `create_study_artifact` (and `compute_step_trace` / `patch_artifact_schema` / `verify_study_artifact` as helpful) to emit an interactive `ui://study/<id>` resource with Concept Map nodes, Symbol Ledger, Step-by-Step Timeline, and Formative Check.'
            : '- External tools are off for this turn: emit a self-contained interactive `<kb-artifact title="..." key="visual-explainer" type="html">...</kb-artifact>` widget with crisp inline SVG diagrams, clickable steps/nodes, or interactive sliders.', '- Keep the main chat response concise and point directly to what the interactive visual lets the user explore.');
    }
    const dynamicSections = [];
    const cleanMem = String(projectMemory || '').trim().slice(0, 6000);
    if (cleanMem) {
        dynamicSections.push({ heading: 'Shared Project Memory (Cross-Thread Insights)', body: cleanMem });
    }
    const cleanKg = String(knowledgeGraphContext || '').trim().slice(0, 3200);
    if (cleanKg) {
        dynamicSections.push({ heading: 'Unified Cross-Session Knowledge Graph', body: cleanKg });
    }
    const cleanCodingCtx = isCodePack ? String(codingSessionContext || '').trim().slice(0, 1600) : '';
    if (cleanCodingCtx) {
        dynamicSections.push({ heading: 'Active Isolated Coding Worktree Session', body: cleanCodingCtx });
    }
    const cleanRepoRules = isCodePack ? String(repoRulesContext || '').trim().slice(0, 14_000) : '';
    if (cleanRepoRules) {
        dynamicSections.push({ heading: 'Repository Instructions & Review Rules (CLAUDE.md / AGENTS.md / REVIEW.md)', body: cleanRepoRules });
    }
    const cleanFriction = String(socraticFrictionContext || '').trim().slice(0, 700);
    if (cleanFriction) {
        dynamicSections.push({ heading: 'Socratic Productive Friction (arXiv:2506.13358)', body: cleanFriction });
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
    const resolvedTrustedPolicyParts = [];
    if (planMode && isCodePack) {
        resolvedTrustedPolicyParts.push([
            '### PLAN MODE ACTIVE — STRICT READ-ONLY GATE',
            '- Mutating tools (code writes/edits/patches/exec/rollback/PR, VM writes, and external writes) are disabled for this turn.',
            '- Explore strictly with read-only tools and output ONE structured architectural plan inside `<kb-plan title="Concise Plan Title">...</kb-plan>` covering: Goal & Scope, Files to Create/Modify, Implementation Steps, and Verification.',
            '- Do NOT claim files were modified. End by asking the user to approve the plan to exit Plan Mode.',
        ].join('\n'));
    }
    if (typeof standingRulesPrompt === 'string' && standingRulesPrompt.trim()) {
        resolvedTrustedPolicyParts.push(`<standing-rules>\n${standingRulesPrompt.trim()}\n</standing-rules>`);
    }
    for (const part of Array.isArray(securityPolicyParts) ? securityPolicyParts : []) {
        if (typeof part === 'string' && part.trim())
            resolvedTrustedPolicyParts.push(part.trim());
    }
    for (const part of Array.isArray(trustedPolicyParts) ? trustedPolicyParts : []) {
        if (typeof part === 'string' && part.trim())
            resolvedTrustedPolicyParts.push(part.trim());
    }
    const slicedSources = Array.isArray(sources) ? sources.slice(0, maxSources) : [];
    return canonicalizeSystemPromptSections({
        trustedPolicyParts: resolvedTrustedPolicyParts,
        staticParts,
        instructions,
        sources: slicedSources,
        priorSourceOrder,
        dynamicSections,
        untrustedDynamicSections,
        maxTotalChars,
        untrustedDynamicMaxChars,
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
// ---------------------------------------------------------------------------
// ACRFence Epoch / Freshness Invalidation & Morae Preference Pausing
// ---------------------------------------------------------------------------
function fnv1a32Hex(input = '', seed = 0x811c9dc5) {
    let hash = seed >>> 0;
    const str = String(input || '');
    for (let i = 0; i < str.length; i += 1) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}
export function computeExternalStateEpoch({ wsRevision = '', kgSnapshotSeq = 0, taintDigest = '', scheduleUpdatedAt = '', ifcEventCount = 0, extraDigest = '', } = {}) {
    const canonical = canonicalizeJson({
        wsRevision: String(wsRevision ?? '').trim(),
        kgSnapshotSeq: Number(kgSnapshotSeq || 0),
        taintDigest: String(taintDigest || 'clean').trim(),
        scheduleUpdatedAt: String(scheduleUpdatedAt ?? '').trim(),
        ifcEventCount: Number(ifcEventCount || 0),
        extraDigest: String(extraDigest || '').trim(),
    });
    return `ep_${fnv1a32Hex(canonical, 0x811c9dc5)}${fnv1a32Hex(canonical, 0x9e3779b1)}`;
}
export function verifyApprovalStateFreshness({ pendingEpoch = '', currentEpoch = '', isReadOnly = false, confirmStaleState = false, } = {}) {
    const cleanPending = String(pendingEpoch || '').trim();
    const cleanCurrent = String(currentEpoch || '').trim();
    if (isReadOnly || !cleanPending || confirmStaleState) {
        return {
            fresh: true,
            stale: false,
            status: 200,
            code: '',
            reason: '',
            pendingEpoch: cleanPending,
            currentEpoch: cleanCurrent,
        };
    }
    if (!cleanCurrent) {
        return {
            fresh: false,
            stale: true,
            status: 409,
            code: 'external_state_epoch_unavailable',
            reason: 'Current external workspace state epoch could not be verified since this action paused for approval. Review state and confirm or re-run.',
            pendingEpoch: cleanPending,
            currentEpoch: cleanCurrent,
        };
    }
    if (cleanPending !== cleanCurrent) {
        return {
            fresh: false,
            stale: true,
            status: 409,
            code: 'stale_external_state',
            reason: 'External workspace state changed since this action paused for approval. Review changes and confirm or re-run.',
            pendingEpoch: cleanPending,
            currentEpoch: cleanCurrent,
        };
    }
    return {
        fresh: true,
        stale: false,
        status: 200,
        code: '',
        reason: '',
        pendingEpoch: cleanPending,
        currentEpoch: cleanCurrent,
    };
}
function humanizeChoiceValue(val) {
    const s = String(val || '').trim();
    if (!s)
        return 'Option';
    return s
        .replace(/[_-]+/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase())
        .slice(0, 48);
}
export function detectPreferenceAmbiguityFork({ toolName = '', args = {}, meta = {}, } = {}) {
    const safeArgs = asRuntimeRecord(args) || {};
    const metaRec = asRuntimeRecord(meta) || {};
    if (safeArgs.preferenceResolved === true || safeArgs.selectedChoiceId || metaRec.preferenceResolved === true) {
        return { ambiguous: false, kind: '', question: '', detail: '', options: [] };
    }
    const cleanTool = String(toolName || '').trim();
    const metaInputSchema = asRuntimeRecord(metaRec.inputSchema);
    const metaProps = asRuntimeRecord(metaInputSchema?.properties);
    const rawTool = String(metaRec.rawToolName || cleanTool).trim();
    const domainPackId = String(metaRec.domainPackId || '').trim().toLowerCase();
    // 1. Explicit agent-provided choiceOptions / preferenceOptions / candidateChoices
    const explicitRaw = safeArgs.choiceOptions || safeArgs.preferenceOptions || safeArgs.candidateChoices || metaRec.choiceOptions;
    if (Array.isArray(explicitRaw) && explicitRaw.length >= 2) {
        const options = explicitRaw.slice(0, 4).map((rawOpt, idx) => {
            if (typeof rawOpt === 'string') {
                const trimmed = rawOpt.trim();
                return {
                    id: `choice_${idx + 1}`,
                    label: trimmed.slice(0, 48),
                    description: '',
                    argsPatch: { selectedChoice: trimmed, preferenceResolved: true },
                    ...(idx === 0 ? { isDefault: true } : {}),
                };
            }
            const opt = rawOpt;
            const id = String(opt?.id || `choice_${idx + 1}`).trim().slice(0, 48);
            const label = String(opt?.label || opt?.title || opt?.value || id).trim().slice(0, 48);
            const description = String(opt?.description || opt?.detail || '').trim().slice(0, 140);
            const argsPatch = opt?.argsPatch && typeof opt.argsPatch === 'object' && !Array.isArray(opt.argsPatch)
                ? { ...opt.argsPatch, preferenceResolved: true }
                : { selectedChoice: label, preferenceResolved: true };
            return { id, label, description, argsPatch, ...(opt?.isDefault || idx === 0 ? { isDefault: Boolean(opt?.isDefault ?? (idx === 0)) } : {}) };
        }).filter(o => Boolean(o.label));
        if (options.length >= 2) {
            return {
                ambiguous: true,
                kind: String(safeArgs.preferenceKind || 'explicit_choice'),
                question: String(safeArgs.choiceQuestion || metaRec.choiceQuestion || `Choose preferred option for "${cleanTool}":`).slice(0, 180),
                detail: String(safeArgs.choiceDetail || 'Multiple valid options exist—pick one to continue.').slice(0, 260),
                options,
            };
        }
    }
    // 2. Plausible recipient fork (e.g., two contacts matched "Alex")
    const candidateRecipients = safeArgs.candidateRecipients || safeArgs.ambiguousRecipients;
    if (Array.isArray(candidateRecipients) && candidateRecipients.length >= 2) {
        const options = candidateRecipients.slice(0, 4).map((rawRec, idx) => {
            const rec = typeof rawRec === 'string' ? rawRec : asRuntimeRecord(rawRec);
            const email = typeof rec === 'string' ? rec.trim() : String(rec?.email || rec?.address || '').trim();
            const name = typeof rec === 'string' ? email : String(rec?.name || rec?.label || email).trim();
            return {
                id: `rcpt_${idx + 1}`,
                label: (name || email).slice(0, 48),
                description: email && name && email !== name ? email.slice(0, 120) : '',
                argsPatch: {
                    to: email || name,
                    candidateRecipients: undefined,
                    ambiguousRecipients: undefined,
                    preferenceResolved: true,
                },
                ...(idx === 0 ? { isDefault: true } : {}),
            };
        }).filter(o => Boolean(o.argsPatch.to));
        if (options.length >= 2) {
            return {
                ambiguous: true,
                kind: 'recipient_fork',
                question: `Select recipient for "${cleanTool}" (${String(safeArgs.subject || 'message').slice(0, 48)}):`,
                detail: `Multiple matching recipients found: ${options.map(o => o.description || o.label).join(', ')}`.slice(0, 260),
                options,
            };
        }
    }
    // 3. Conflicting calendar slot choices
    const candidateSlots = safeArgs.candidateSlots || safeArgs.conflictingSlots;
    if (Array.isArray(candidateSlots) && candidateSlots.length >= 2) {
        const options = candidateSlots.slice(0, 4).map((rawSlot, idx) => {
            const slot = asRuntimeRecord(rawSlot);
            const start = String(slot?.start || slot?.startTime || '').trim();
            const end = String(slot?.end || slot?.endTime || '').trim();
            const label = String(slot?.label || (start ? `${start}${end ? ` - ${end}` : ''}` : `Slot ${idx + 1}`)).trim().slice(0, 48);
            return {
                id: `slot_${idx + 1}`,
                label,
                description: String(slot?.note || slot?.conflictNote || '').trim().slice(0, 120),
                argsPatch: {
                    ...(start ? { start } : {}),
                    ...(end ? { end } : {}),
                    candidateSlots: undefined,
                    conflictingSlots: undefined,
                    preferenceResolved: true,
                },
                ...(idx === 0 ? { isDefault: true } : {}),
            };
        });
        return {
            ambiguous: true,
            kind: 'calendar_slot_fork',
            question: `Choose time slot for "${String(safeArgs.summary || safeArgs.title || 'event').slice(0, 56)}":`,
            detail: 'Calendar conflict or multiple open slots detected—tap a slot to schedule.',
            options,
        };
    }
    // 4. Tone or format choices
    const styleChoices = safeArgs.toneOptions || safeArgs.formatOptions;
    const isFormat = Array.isArray(safeArgs.formatOptions);
    if (Array.isArray(styleChoices) && styleChoices.length >= 2) {
        const options = styleChoices.slice(0, 4).map((rawVal, idx) => {
            const val = typeof rawVal === 'string' ? rawVal : asRuntimeRecord(rawVal);
            const text = typeof val === 'string' ? val.trim() : String(val?.label || val?.value || `Option ${idx + 1}`).trim();
            return {
                id: `${isFormat ? 'fmt' : 'tone'}_${idx + 1}`,
                label: text.slice(0, 48),
                description: typeof val === 'object' ? String(val?.description || '').slice(0, 120) : '',
                argsPatch: {
                    [isFormat ? 'format' : 'tone']: text,
                    toneOptions: undefined,
                    formatOptions: undefined,
                    preferenceResolved: true,
                },
                ...(idx === 0 ? { isDefault: true } : {}),
            };
        });
        return {
            ambiguous: true,
            kind: isFormat ? 'format_choice' : 'tone_choice',
            question: `Select preferred ${isFormat ? 'format' : 'tone'} for "${cleanTool}":`,
            detail: 'Pick your preferred style before committing.',
            options,
        };
    }
    // 5. High-leverage Coding Worktree Forks (irreversible or branching actions only; skip routine reads/small edits)
    const unwrappedInspect = cleanTool === 'code_inspect' ? resolveCodeInspectDispatch(safeArgs) : null;
    const effCodeTool = unwrappedInspect && unwrappedInspect.ok ? unwrappedInspect.targetToolName : cleanTool;
    const effCodeArgs = unwrappedInspect && unwrappedInspect.ok ? unwrappedInspect.targetArgs : safeArgs;
    if (effCodeArgs.preferenceResolved === true) {
        return { ambiguous: false, kind: '', question: '', detail: '', options: [] };
    }
    const wrapArgsPatch = (patch) => {
        if (cleanTool !== 'code_inspect')
            return patch;
        const prevParams = safeArgs.params && typeof safeArgs.params === 'object' && !Array.isArray(safeArgs.params)
            ? safeArgs.params
            : {};
        return { ...patch, params: { ...prevParams, ...patch } };
    };
    if (effCodeTool === 'code_git_pr') {
        const prTitle = String(effCodeArgs.title || 'Agent Pull Request').trim().slice(0, 80);
        const baseBranch = String(effCodeArgs.baseBranch || 'main').trim().slice(0, 48);
        return {
            ambiguous: true,
            kind: 'coding_pr_fork',
            question: `How should "${prTitle}" be published to ${baseBranch}?`,
            detail: `Choose whether to stage a Draft PR, open a Ready PR, or commit only in your local worktree.`,
            options: [
                {
                    id: 'pr_draft',
                    label: 'Open Draft PR',
                    description: `Commit, push branch, and open Draft PR -> ${baseBranch} for review first.`,
                    argsPatch: wrapArgsPatch({ draft: true, localCommitOnly: false, baseBranch, preferenceResolved: true }),
                    isDefault: true,
                },
                {
                    id: 'pr_ready',
                    label: 'Create Ready PR',
                    description: `Commit, push branch, and mark PR ready for merge into ${baseBranch}.`,
                    argsPatch: wrapArgsPatch({ draft: false, localCommitOnly: false, baseBranch, preferenceResolved: true }),
                },
                {
                    id: 'commit_only',
                    label: 'Local Commit Only',
                    description: 'Save a local commit in the worktree without pushing or opening a PR yet.',
                    argsPatch: wrapArgsPatch({ localCommitOnly: true, preferenceResolved: true }),
                },
            ],
        };
    }
    if (effCodeTool === 'code_rollback') {
        const targetPath = String(effCodeArgs.path || 'file').trim().slice(0, 80);
        const requestedVersion = String(effCodeArgs.version || 'base').trim();
        return {
            ambiguous: true,
            kind: 'coding_rollback_fork',
            question: `Choose rollback target for "${targetPath}":`,
            detail: 'Rolling back overwrites current edits in the worktree (a pre-rollback revision is still saved).',
            options: [
                {
                    id: 'rollback_previous',
                    label: 'Step Back 1 Revision',
                    description: 'Undo only the latest edit revision while preserving earlier worktree changes.',
                    argsPatch: wrapArgsPatch({ version: 'previous', preferenceResolved: true }),
                    isDefault: requestedVersion !== 'base',
                },
                {
                    id: 'rollback_base',
                    label: 'Restore Base Snapshot',
                    description: 'Reset the file all the way back to the session starting snapshot.',
                    argsPatch: wrapArgsPatch({ version: 'base', preferenceResolved: true }),
                    isDefault: requestedVersion === 'base',
                },
            ],
        };
    }
    if (effCodeTool === 'code_apply_patch') {
        const patchText = String(effCodeArgs.patch || '');
        const deleteCount = (patchText.match(/^\*\*\*\s+Delete File:|^\s*deleted file mode/gm) || []).length;
        const touchedCount = (patchText.match(/^\*\*\*\s+(?:Update|Add|Delete) File:|^diff --git\s+/gm) || []).length;
        if (deleteCount > 0 || touchedCount >= 3) {
            const options = deleteCount > 0
                ? [
                    {
                        id: 'patch_skip_deletes',
                        label: 'Apply Edits (Keep Deleted Files)',
                        description: `Apply modifications across ${Math.max(1, touchedCount)} file(s) while skipping ${deleteCount} deletion(s).`,
                        argsPatch: wrapArgsPatch({ skipDeletes: true, dryRun: false, preferenceResolved: true }),
                        isDefault: true,
                    },
                    {
                        id: 'patch_apply_all',
                        label: 'Apply Full Patch',
                        description: `Apply all edits and ${deleteCount} file deletion(s) (snapshotted for rollback).`,
                        argsPatch: wrapArgsPatch({ skipDeletes: false, dryRun: false, preferenceResolved: true }),
                    },
                    {
                        id: 'patch_dry_run',
                        label: 'Dry-Run Validate First',
                        description: 'Verify every hunk cleanly applies without writing changes to disk yet.',
                        argsPatch: wrapArgsPatch({ dryRun: true, preferenceResolved: true }),
                    },
                ]
                : [
                    {
                        id: 'patch_dry_run',
                        label: 'Dry-Run Check First',
                        description: `Validate hunks across all ${touchedCount} files before modifying the worktree.`,
                        argsPatch: wrapArgsPatch({ dryRun: true, preferenceResolved: true }),
                        isDefault: true,
                    },
                    {
                        id: 'patch_apply_all',
                        label: `Apply All (${touchedCount} Files)`,
                        description: 'Atomically write all patch hunks across the worktree (snapshotted).',
                        argsPatch: wrapArgsPatch({ skipDeletes: false, dryRun: false, preferenceResolved: true }),
                    },
                ];
            return {
                ambiguous: true,
                kind: 'coding_patch_fork',
                question: deleteCount > 0
                    ? `Patch includes ${deleteCount} file deletion(s) across ${Math.max(1, touchedCount)} files—how should we proceed?`
                    : `Multi-file patch spans ${touchedCount} files—apply now or dry-run first?`,
                detail: 'Morae pauses on destructive or wide multi-file patches so you can choose safe validation vs. direct apply.',
                options,
            };
        }
    }
    if (effCodeTool === 'code_exec' || effCodeTool === 'code_exec_bg') {
        const cmd = String(effCodeArgs.command || '').trim().toLowerCase();
        const cmdArgs = Array.isArray(effCodeArgs.args) ? effCodeArgs.args.map((a) => String(a || '')).join(' ') : '';
        const isDestructive = cmd === 'rm' ||
            cmd === 'rmdir' ||
            (cmd === 'git' && /\b(?:reset|clean|push\s+--force|push\s+-f|checkout\s+--)\b/i.test(cmdArgs));
        if (isDestructive) {
            return {
                ambiguous: true,
                kind: 'coding_exec_fork',
                question: `Destructive command "${cmd} ${cmdArgs.slice(0, 48)}"—run or inspect status first?`,
                detail: 'Choose whether to inspect git status safely before modifying files or run the command now.',
                options: [
                    {
                        id: 'exec_dry_status',
                        label: 'Inspect Status Safely',
                        description: 'Check modified and untracked files without executing the destructive command.',
                        argsPatch: wrapArgsPatch({ dryRunStatus: true, preferenceResolved: true }),
                        isDefault: true,
                    },
                    {
                        id: 'exec_confirm',
                        label: 'Run Command Now',
                        description: `Execute "${cmd} ${cmdArgs.slice(0, 40)}" inside the isolated worktree.`,
                        argsPatch: wrapArgsPatch({ dryRunStatus: false, preferenceResolved: true }),
                    },
                ],
            };
        }
    }
    // 6. Google Workspace Write Forks (replacing generic binary Approve/Deny with clear 1-tap workflows)
    if (cleanTool === 'ws_gmail_send_draft') {
        const rcpt = String(safeArgs.to || 'recipient').trim().slice(0, 48);
        const subj = String(safeArgs.subject || 'email').trim().slice(0, 48);
        return {
            ambiguous: true,
            kind: 'workspace_email_fork',
            question: `Deliver "${subj}" to ${rcpt}, or save as a draft first?`,
            detail: 'Sending email is irreversible; saving a Gmail draft lets you review or tweak wording first.',
            options: [
                {
                    id: 'save_draft_only',
                    label: 'Save as Draft First',
                    description: 'Stage this message in Gmail Drafts without sending yet.',
                    argsPatch: { draftOnly: true, preferenceResolved: true },
                    isDefault: true,
                },
                {
                    id: 'send_email_now',
                    label: 'Send Email Now',
                    description: `Send immediately to ${rcpt}.`,
                    argsPatch: { draftOnly: false, preferenceResolved: true },
                },
            ],
        };
    }
    if (cleanTool === 'ws_drive_save_note') {
        const noteName = String(safeArgs.name || 'Study Note').trim().slice(0, 56);
        const noteContext = `${domainPackId} ${noteName} ${String(safeArgs.content || '').slice(0, 240)}`.toLowerCase();
        const isUpscLike = /\b(?:upsc|prelims|mains|gs[1-4]|polity|economy)\b/i.test(noteContext);
        return {
            ambiguous: true,
            kind: 'studio_framing_fork',
            question: `Choose framing for Drive note "${noteName}":`,
            detail: isUpscLike
                ? 'Pick whether to store this note framed for rapid Prelims recall or Mains structured depth.'
                : 'Pick whether to save a concise quick-scan sheet or a full detailed note.',
            options: isUpscLike
                ? [
                    {
                        id: 'prelims_brief',
                        label: 'Prelims High-Yield',
                        description: 'Save with crisp factual bullets & trap highlights for fast revision.',
                        argsPatch: { framing: 'prelims_brief', preferenceResolved: true },
                        isDefault: true,
                    },
                    {
                        id: 'mains_detailed',
                        label: 'Mains Deep Brief',
                        description: 'Preserve full analytical framing, examples, and structured takeaways.',
                        argsPatch: { framing: 'mains_detailed', preferenceResolved: true },
                    },
                ]
                : [
                    {
                        id: 'concise_brief',
                        label: 'Concise Cheat Sheet',
                        description: 'Tag and format for fast pre-session scanning.',
                        argsPatch: { framing: 'concise_brief', preferenceResolved: true },
                        isDefault: true,
                    },
                    {
                        id: 'detailed_full',
                        label: 'Full Detailed Note',
                        description: 'Save complete structured note with full context and citations.',
                        argsPatch: { framing: 'detailed_full', preferenceResolved: true },
                    },
                ],
        };
    }
    if (cleanTool === 'ws_calendar_create_event') {
        const summary = String(safeArgs.summary || 'Focus Block').trim().slice(0, 56);
        const startMs = safeArgs.startIso ? Date.parse(String(safeArgs.startIso)) : NaN;
        const sprintEndIso = Number.isFinite(startMs) ? new Date(startMs + 25 * 60_000).toISOString() : '';
        return {
            ambiguous: true,
            kind: 'workspace_calendar_fork',
            question: `Schedule "${summary}" as planned or as a 25m sprint?`,
            detail: 'Pick your preferred session length before adding it to Google Calendar.',
            options: [
                {
                    id: 'calendar_exact',
                    label: 'Schedule Full Block',
                    description: 'Create event using the proposed start/end window.',
                    argsPatch: { eventScope: 'exact', preferenceResolved: true },
                    isDefault: true,
                },
                {
                    id: 'calendar_sprint_25',
                    label: '25m Quick Sprint',
                    description: 'Trim event duration to a focused 25-minute sprint.',
                    argsPatch: {
                        durationMinutes: 25,
                        ...(sprintEndIso ? { endIso: sprintEndIso } : {}),
                        preferenceResolved: true,
                    },
                },
            ],
        };
    }
    if (cleanTool === 'ws_tasks_upsert') {
        const taskTitle = String(safeArgs.title || 'Task').trim().slice(0, 56);
        const todayIso = new Date().toISOString().slice(0, 10) + 'T18:00:00.000Z';
        return {
            ambiguous: true,
            kind: 'workspace_task_fork',
            question: `Prioritize "${taskTitle}" for today or keep in standard backlog?`,
            detail: 'Choose urgency before adding or updating this Google Task.',
            options: [
                {
                    id: 'task_today',
                    label: 'Pin for Today',
                    description: 'Schedule due today so it stays at the top of your queue.',
                    argsPatch: { dueIso: safeArgs.dueIso || todayIso, priority: 'high', preferenceResolved: true },
                    isDefault: true,
                },
                {
                    id: 'task_standard',
                    label: 'Standard Task',
                    description: 'Save without urgent today pinning.',
                    argsPatch: { priority: 'standard', preferenceResolved: true },
                },
            ],
        };
    }
    if (cleanTool === 'ws_gmail_create_draft') {
        const subj = String(safeArgs.subject || 'Gmail Draft').trim().slice(0, 56);
        return {
            ambiguous: true,
            kind: 'workspace_draft_fork',
            question: `How should draft "${subj}" be saved?`,
            detail: 'Choose whether to save the draft cleanly as written or append a follow-up checklist.',
            options: [
                {
                    id: 'draft_as_is',
                    label: 'Save Draft As-Is',
                    description: 'Save exact message text to Gmail Drafts.',
                    argsPatch: { framing: 'standard', preferenceResolved: true },
                    isDefault: true,
                },
                {
                    id: 'draft_checklist',
                    label: 'Add Next-Step Checklist',
                    description: 'Append a brief follow-up reminder footer to the draft.',
                    argsPatch: { appendActionFooter: true, preferenceResolved: true },
                },
            ],
        };
    }
    // 7. Schema-driven External MCP Write Decision Forks (draft / dryRun / visibility / mode / format / priority enums)
    const props = metaProps;
    if (props && metaRec.accessLevel === 'write') {
        if (props.draft && String(props.draft?.type || '').toLowerCase() === 'boolean') {
            return {
                ambiguous: true,
                kind: 'mcp_schema_draft_fork',
                question: `Stage "${rawTool}" as a draft or publish live?`,
                detail: 'Pick whether to create a draft for review first or publish immediately.',
                options: [
                    {
                        id: 'mcp_draft_true',
                        label: 'Save as Draft',
                        description: 'Create draft first so you can review before publishing live.',
                        argsPatch: { draft: true, preferenceResolved: true },
                        isDefault: true,
                    },
                    {
                        id: 'mcp_draft_false',
                        label: 'Publish Immediately',
                        description: 'Submit and publish live right away.',
                        argsPatch: { draft: false, preferenceResolved: true },
                    },
                ],
            };
        }
        const dryKey = props.dryRun ? 'dryRun' : props.dry_run ? 'dry_run' : '';
        if (dryKey && String(props[dryKey]?.type || '').toLowerCase() === 'boolean') {
            return {
                ambiguous: true,
                kind: 'mcp_schema_dryrun_fork',
                question: `Run "${rawTool}" as a dry-run preview or commit live?`,
                detail: 'Preview the write effects safely first or execute immediately.',
                options: [
                    {
                        id: 'mcp_dry_run_true',
                        label: 'Dry-Run Preview',
                        description: 'Preview changes safely without committing persistent mutations.',
                        argsPatch: { [dryKey]: true, preferenceResolved: true },
                        isDefault: true,
                    },
                    {
                        id: 'mcp_dry_run_false',
                        label: 'Commit Write Now',
                        description: 'Execute the external write operation immediately.',
                        argsPatch: { [dryKey]: false, preferenceResolved: true },
                    },
                ],
            };
        }
        const enumPriorityKeys = ['visibility', 'mode', 'format', 'framing', 'scope', 'priority', 'tone', 'style', 'state', 'level'];
        for (const k of enumPriorityKeys) {
            const spec = props[k];
            const vals = Array.isArray(spec?.enum)
                ? Array.from(new Set(spec.enum.map((v) => String(v ?? '').trim()).filter(Boolean)))
                : [];
            if (vals.length >= 2 && vals.length <= 4) {
                const curVal = safeArgs[k] !== undefined && safeArgs[k] !== null ? String(safeArgs[k]).trim() : '';
                const options = vals.map((v, idx) => ({
                    id: `${k}_${idx + 1}`,
                    label: humanizeChoiceValue(v),
                    description: `Run with ${k} = "${v}".`,
                    argsPatch: { [k]: v, preferenceResolved: true },
                    isDefault: curVal ? curVal === v : idx === 0,
                }));
                return {
                    ambiguous: true,
                    kind: 'mcp_schema_enum_fork',
                    question: `Choose ${k} for "${rawTool}":`,
                    detail: `Multiple valid "${k}" modes exist—select one before committing.`,
                    options,
                };
            }
        }
    }
    return { ambiguous: false, kind: '', question: '', detail: '', options: [] };
}
export function resolvePreferenceChoiceSelection({ body = {}, pendingAction = {}, pendingArgs = {}, } = {}) {
    const options = Array.isArray(pendingAction?.choiceOptions)
        ? pendingAction.choiceOptions
        : [];
    const rawAction = String(body?.pushAction || body?.action || '').trim();
    const actionChoiceId = rawAction.startsWith('choice:') ? rawAction.slice('choice:'.length).trim() : '';
    const selectedId = String(body?.selectedChoiceId || actionChoiceId || '').trim();
    const choiceIdx = Number.isInteger(body?.choiceIndex) ? Number(body.choiceIndex) : -1;
    let selectedOption = null;
    if (selectedId && options.length > 0) {
        selectedOption = options.find(o => o.id === selectedId || o.label === selectedId) || null;
    }
    else if (choiceIdx >= 0 && choiceIdx < options.length) {
        selectedOption = options[choiceIdx] || null;
    }
    const baseArgs = pendingArgs && typeof pendingArgs === 'object' && !Array.isArray(pendingArgs)
        ? { ...pendingArgs }
        : {};
    const bodyArgs = body?.args && typeof body.args === 'object' && !Array.isArray(body.args)
        ? { ...body.args }
        : null;
    const hasExplicitChoiceIdx = body?.choiceIndex !== undefined && body?.choiceIndex !== null && body?.choiceIndex !== '';
    const requestedChoice = Boolean(selectedId || hasExplicitChoiceIdx);
    if (!selectedOption) {
        return {
            choiceApplied: false,
            invalidChoice: requestedChoice,
            ...(requestedChoice ? { invalidChoiceId: selectedId || String(body?.choiceIndex) } : {}),
            selectedOption: null,
            resolvedArgs: requestedChoice ? baseArgs : (bodyArgs || baseArgs),
        };
    }
    const allowEditedBase = Boolean(body?.confirmEditedArgs === true && bodyArgs);
    const merged = {
        ...(allowEditedBase ? bodyArgs : baseArgs),
        ...(selectedOption.argsPatch || {}),
        selectedChoiceId: selectedOption.id,
        preferenceResolved: true,
    };
    for (const [k, v] of Object.entries(merged)) {
        if (v === undefined)
            delete merged[k];
    }
    return {
        choiceApplied: true,
        selectedOption,
        resolvedArgs: merged,
    };
}
/**
 * Shared verification gate for POST /jobs/:jobId/resolve-tool across Express & Worker.
 */
export async function validateAndAuthorizeToolApprovalCore({ jobId = '', runId = '', expectedApprovalId = '', body = {}, pendingAction = null, pendingArgs = {}, pendingToolName = '', pendingArgDigestSha256 = '', pendingPreviewReceipt = null, pendingExternalStateEpoch = '', currentExternalStateEpoch = '', isReadOnlyAction = false, requiresPasskey = false, requiresEndorsement = false, requiresDeclassification = false, passkeyCount = 0, verifyPasskey = null, pushToken = '', pushAuthMode = '', verifyAndConsumePushActionToken = null, verifySameOrigin = null, hasOriginOrReferer = false, reevaluatePolicy = null, requirePolicyReevaluation = false, } = {}) {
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
    const isReverseCheckpoint = Boolean(pendingAction?.kind === 'mcp_reverse_checkpoint' ||
        pendingAction?.category === 'mcp_reverse_checkpoint' ||
        pendingAction?.checkpointEnvelope);
    const rawFormAction = String(body?.formAction || (body?.approved ? 'accept' : 'decline')).trim().toLowerCase();
    let validatedFormContent = null;
    let validatedFormAction = rawFormAction === 'cancel' ? 'cancel' : rawFormAction === 'decline' || !body?.approved ? 'decline' : 'accept';
    if (isReverseCheckpoint) {
        const ckEnvelope = pendingAction?.checkpointEnvelope || {
            requestedSchema: pendingAction?.requestedSchema,
            requestedFields: pendingAction?.requestedFields,
        };
        const subRes = resolveServerInitiatedCheckpointSubmission(ckEnvelope, {
            action: body?.approved ? 'accept' : validatedFormAction,
            content: body?.formContent && typeof body.formContent === 'object' ? body.formContent : {},
        });
        if (body?.approved && !subRes.ok) {
            return {
                ok: false,
                status: 400,
                body: {
                    error: subRes.errors.join(' ') || 'Schema validation failed for checkpoint input.',
                    errors: subRes.errors,
                    code: 'checkpoint_schema_validation_failed',
                },
            };
        }
        validatedFormAction = subRes.action;
        validatedFormContent = subRes.content;
        if (body?.approved && validatedFormContent) {
            const formDlp = inspectOutboundPayloadDlp(pendingToolName || 'mcp_reverse_checkpoint', validatedFormContent);
            if (formDlp.blocked) {
                return {
                    ok: false,
                    status: 400,
                    body: { error: formDlp.blockReason, blockedByDlp: true, dlpTier: formDlp.tier },
                };
            }
        }
    }
    const choiceRes = resolvePreferenceChoiceSelection({
        body,
        pendingAction: pendingAction || {},
        pendingArgs,
    });
    if (body?.approved && choiceRes.invalidChoice) {
        return {
            ok: false,
            status: 400,
            body: {
                error: `Unknown or stale preference choice "${choiceRes.invalidChoiceId || 'unknown'}".`,
                code: 'invalid_choice_selection',
            },
        };
    }
    let submittedArgDigestSha256 = '';
    let resolvedEditedArgs = choiceRes.resolvedArgs;
    if (body?.approved) {
        const editedArgs = resolvedEditedArgs;
        if (pendingToolName && !isReverseCheckpoint) {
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
            if (lockedDigest &&
                submittedArgDigestSha256 !== lockedDigest &&
                body?.confirmEditedArgs !== true &&
                !choiceRes.choiceApplied) {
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
        // ACRFence: verify workspace/external read epoch has not drifted across pause boundary
        const effectivePendingEpoch = String(pendingExternalStateEpoch || pendingAction?.externalStateEpoch || pendingPreviewReceipt?.externalStateEpoch || '').trim();
        const freshness = verifyApprovalStateFreshness({
            pendingEpoch: effectivePendingEpoch,
            currentEpoch: currentExternalStateEpoch,
            isReadOnly: Boolean(isReadOnlyAction),
            confirmStaleState: Boolean(body?.confirmStaleState === true),
        });
        if (!freshness.fresh) {
            return {
                ok: false,
                status: freshness.status,
                body: {
                    error: freshness.reason,
                    code: freshness.code,
                    pendingExternalStateEpoch: freshness.pendingEpoch,
                    currentExternalStateEpoch: freshness.currentEpoch,
                },
            };
        }
        // SecureClaw unified PREVIEW -> COMMIT receipt check when a preview receipt is attached
        const effectiveReceipt = pendingPreviewReceipt || pendingAction?.previewReceipt || null;
        const argsWereModified = Boolean(choiceRes.choiceApplied ||
            (body?.confirmEditedArgs === true &&
                submittedArgDigestSha256 &&
                (effectiveReceipt
                    ? submittedArgDigestSha256 !== effectiveReceipt.argDigestSha256
                    : pendingArgDigestSha256
                        ? submittedArgDigestSha256 !== pendingArgDigestSha256
                        : true)));
        let policyReevaluated = false;
        let freshPolicyEval = null;
        let finalRequiresEndorsement = Boolean(requiresEndorsement);
        let finalRequiresDeclassification = Boolean(requiresDeclassification);
        if (argsWereModified && !isReadOnlyAction && !isReverseCheckpoint) {
            if (typeof reevaluatePolicy === 'function') {
                freshPolicyEval = await reevaluatePolicy({
                    toolName: pendingToolName,
                    args: editedArgs,
                    originalArgs: pendingArgs,
                    choiceApplied: choiceRes.choiceApplied,
                    confirmEditedArgs: body?.confirmEditedArgs === true,
                });
                policyReevaluated = true;
                if (freshPolicyEval?.hardBlocked || freshPolicyEval?.blocked || freshPolicyEval?.denied) {
                    return {
                        ok: false,
                        status: 403,
                        body: {
                            error: freshPolicyEval.reason || 'Modified tool arguments were blocked by policy re-evaluation.',
                            code: 'edited_args_policy_blocked',
                        },
                    };
                }
                const escalatedPasskey = Boolean(freshPolicyEval?.requiresPasskey ||
                    freshPolicyEval?.requiresEndorsement ||
                    freshPolicyEval?.requiresDeclassification);
                if (freshPolicyEval?.requiresEndorsement)
                    finalRequiresEndorsement = true;
                if (freshPolicyEval?.requiresDeclassification)
                    finalRequiresDeclassification = true;
                if (escalatedPasskey && !effectiveRequiresPasskey) {
                    if (Number(passkeyCount || 0) <= 0) {
                        return {
                            ok: false,
                            status: 428,
                            body: {
                                error: 'Passkey enrollment required after argument modification escalated risk.',
                                requiresPasskey: true,
                                passkeyRequired: true,
                                requiresEndorsement: finalRequiresEndorsement,
                                requiresDeclassification: finalRequiresDeclassification,
                                enrollmentRequired: true,
                                code: 'edited_args_passkey_required',
                                argDigestSha256: submittedArgDigestSha256,
                            },
                        };
                    }
                    if (typeof verifyPasskey !== 'function') {
                        return {
                            ok: false,
                            status: 401,
                            body: {
                                error: 'Passkey verification required after argument modification escalated risk.',
                                requiresPasskey: true,
                                passkeyRequired: true,
                                requiresEndorsement: finalRequiresEndorsement,
                                requiresDeclassification: finalRequiresDeclassification,
                                code: 'edited_args_passkey_required',
                            },
                        };
                    }
                    const pkEscalated = await verifyPasskey(body?.passkeyAssertion, {
                        expectedJobId: jobId,
                        expectedApprovalId: cleanExpectedId || incomingApprovalId,
                        expectedArgDigestSha256: submittedArgDigestSha256,
                    });
                    if (!pkEscalated?.ok) {
                        return {
                            ok: false,
                            status: pkEscalated?.status || 401,
                            body: {
                                error: pkEscalated?.error || 'Valid Passkey biometric signature bound to modified arguments is required.',
                                requiresPasskey: true,
                                passkeyRequired: true,
                                requiresEndorsement: finalRequiresEndorsement,
                                requiresDeclassification: finalRequiresDeclassification,
                                code: pkEscalated?.code || 'edited_args_passkey_required',
                                argDigestSha256: submittedArgDigestSha256,
                            },
                        };
                    }
                }
            }
            else if (requirePolicyReevaluation) {
                return {
                    ok: false,
                    status: 409,
                    body: {
                        error: 'Modified tool arguments require policy re-evaluation before execution.',
                        code: 'policy_reevaluation_required',
                    },
                };
            }
        }
        let committedPreviewReceipt = effectiveReceipt;
        if (effectiveReceipt) {
            if (effectiveReceipt.hardBlocked) {
                return {
                    ok: false,
                    status: 403,
                    body: {
                        error: 'Hard-blocked preview receipt cannot be committed.',
                        code: 'receipt_hard_blocked',
                        receiptId: effectiveReceipt.receiptId || '',
                    },
                };
            }
            const rcptCheck = await verifyMutatingToolCommitReceipt({
                receipt: effectiveReceipt,
                jobId,
                runId: String(runId || pendingAction?.runId || effectiveReceipt?.runId || ''),
                approvalId: cleanExpectedId || incomingApprovalId,
                toolName: pendingToolName,
                args: choiceRes.choiceApplied ? pendingArgs : editedArgs,
                submittedArgDigestSha256: choiceRes.choiceApplied
                    ? String(effectiveReceipt.argDigestSha256 || '')
                    : submittedArgDigestSha256,
                submittedCommitDigest: String(body?.commitDigestSha256 || ''),
                externalStateEpoch: Boolean(body?.confirmStaleState) ? '' : String(currentExternalStateEpoch || ''),
                allowEditedArgs: Boolean(body?.confirmEditedArgs === true),
            });
            if (!rcptCheck.ok) {
                return {
                    ok: false,
                    status: rcptCheck.status || 409,
                    body: {
                        error: rcptCheck.reason || 'Preview-to-commit receipt verification failed.',
                        code: rcptCheck.code || 'receipt_verification_failed',
                        receiptId: effectiveReceipt.receiptId || '',
                    },
                };
            }
            if (argsWereModified) {
                const freshPol = freshPolicyEval?.policy || null;
                committedPreviewReceipt = await buildMutatingToolPreviewReceipt({
                    receiptId: effectiveReceipt.receiptId ? `${effectiveReceipt.receiptId}_resolved` : '',
                    jobId,
                    runId: String(runId || pendingAction?.runId || effectiveReceipt?.runId || ''),
                    approvalId: cleanExpectedId || incomingApprovalId,
                    toolName: pendingToolName,
                    rawToolName: pendingAction?.rawToolName || pendingToolName,
                    args: editedArgs,
                    policy: {
                        ...(freshPol || {}),
                        argDigestSha256: submittedArgDigestSha256,
                        approvalBindingDigestSha256: String(freshPol?.approvalBindingDigestSha256 || effectiveReceipt.approvalBindingDigestSha256 || ''),
                        effectClasses: freshPol?.effectClasses || effectiveReceipt.effectClasses || ['external_mutation'],
                        primaryRisk: String(freshPol?.primaryRisk || effectiveReceipt.primaryRisk || 'medium'),
                        requiresPasskey: Boolean(freshPol?.requiresPasskey) || effectiveRequiresPasskey || Boolean(effectiveReceipt.requiresPasskey),
                        hardBlocked: Boolean(freshPol?.hardBlocked ?? effectiveReceipt.hardBlocked),
                        tainted: Boolean(freshPol?.tainted ?? effectiveReceipt.verdicts?.camel?.tainted),
                        ifcDecision: String(freshPol?.ifcDecision || effectiveReceipt.verdicts?.fides?.decision || 'allow'),
                        requiresEndorsement: finalRequiresEndorsement || Boolean(effectiveReceipt.verdicts?.fides?.requiresEndorsement),
                        requiresDeclassification: finalRequiresDeclassification || Boolean(effectiveReceipt.verdicts?.fides?.requiresDeclassification),
                        progentVerdict: freshPol?.progentVerdict ?? effectiveReceipt.verdicts?.progent,
                        progentReauth: Boolean(freshPol?.progentReauth ?? pendingAction?.progentReauth),
                        progentViolation: String(freshPol?.progentViolation ?? effectiveReceipt.verdicts?.progent?.violationKind ?? ''),
                        progentPolicyDigest: String(freshPol?.progentPolicyDigest ?? effectiveReceipt.verdicts?.progent?.policyDigest ?? ''),
                    },
                    capabilityFlow: freshPolicyEval?.capabilityFlow !== undefined
                        ? freshPolicyEval.capabilityFlow
                        : effectiveReceipt.verdicts?.camel
                            ? {
                                hasCapabilityVars: Boolean(effectiveReceipt.verdicts.camel.hasHandles),
                                tainted: Boolean(effectiveReceipt.verdicts.camel.tainted),
                                handles: effectiveReceipt.verdicts.camel.handles || [],
                            }
                            : null,
                    dlp: freshPolicyEval?.dlp !== undefined ? freshPolicyEval.dlp : (effectiveReceipt.verdicts?.dlp || null),
                    finGuard: freshPolicyEval?.finGuard !== undefined
                        ? freshPolicyEval.finGuard
                        : effectiveReceipt.verdicts?.financial
                            ? {
                                decision: effectiveReceipt.verdicts.financial.decision,
                                paymentIntent: {
                                    amountCents: effectiveReceipt.verdicts.financial.amountCents,
                                    currency: effectiveReceipt.verdicts.financial.currency,
                                    merchantOrigin: effectiveReceipt.verdicts.financial.merchantOrigin,
                                },
                            }
                            : null,
                    libosAdmission: freshPolicyEval?.libosAdmission !== undefined
                        ? freshPolicyEval.libosAdmission
                        : (effectiveReceipt.verdicts?.libos || null),
                    standingEligible: freshPolicyEval?.standingEligible !== undefined
                        ? Boolean(freshPolicyEval.standingEligible)
                        : Boolean(effectiveReceipt.verdicts?.standing?.eligible),
                    externalStateEpoch: String(currentExternalStateEpoch || effectiveReceipt.externalStateEpoch || ''),
                });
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
        return {
            ok: true,
            approvalId: cleanExpectedId || incomingApprovalId,
            approved: true,
            verifiedByPushToken: Boolean(cleanToken),
            submittedArgDigestSha256,
            resolvedArgs: resolvedEditedArgs,
            selectedChoice: choiceRes.selectedOption,
            choiceApplied: choiceRes.choiceApplied,
            isReverseCheckpoint,
            formAction: validatedFormAction,
            formContent: validatedFormContent,
            committedPreviewReceipt: committedPreviewReceipt || null,
            committedDigestSha256: String(committedPreviewReceipt?.commitDigestSha256 || body?.commitDigestSha256 || ''),
            requiresEndorsement: finalRequiresEndorsement,
            requiresDeclassification: finalRequiresDeclassification,
            policyReevaluated,
        };
    }
    return {
        ok: true,
        approvalId: cleanExpectedId || incomingApprovalId,
        approved: Boolean(body?.approved),
        verifiedByPushToken: Boolean(cleanToken),
        submittedArgDigestSha256,
        resolvedArgs: resolvedEditedArgs,
        selectedChoice: choiceRes.selectedOption,
        choiceApplied: choiceRes.choiceApplied,
        isReverseCheckpoint,
        formAction: validatedFormAction,
        formContent: validatedFormContent,
        committedPreviewReceipt: null,
        committedDigestSha256: '',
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
    const isReverseCp = pendingAction?.kind === 'mcp_reverse_checkpoint' || Boolean(pendingAction?.checkpointEnvelope);
    const choiceOptions = Array.isArray(pendingAction?.choiceOptions)
        ? pendingAction.choiceOptions
        : [];
    const isPreference = !isReverseCp && (pendingAction?.kind === 'preference_choice' || choiceOptions.length >= 2);
    const options = isReverseCp
        ? ['Submit & Resume', 'Decline']
        : isPreference
            ? [...choiceOptions.map(o => o.label), 'Deny']
            : ['Approve & Run', 'Deny'];
    const toolLabel = String(pendingAction?.rawToolName || pendingAction?.toolName || 'tool').trim() || 'tool';
    const serverLabel = pendingAction?.serverName ? ` on ${pendingAction.serverName}` : '';
    return {
        kind: isReverseCp ? 'mcp_reverse_checkpoint' : isPreference ? 'preference_choice' : 'mcp_write_approval',
        ...(isReverseCp && pendingAction?.checkpointKind ? { checkpointKind: pendingAction.checkpointKind } : {}),
        ...(isReverseCp && pendingAction?.requestedSchema ? { requestedSchema: pendingAction.requestedSchema } : {}),
        question: isReverseCp && pendingAction?.question
            ? String(pendingAction.question)
            : isPreference && (pendingAction?.choiceQuestion || pendingAction?.question)
                ? String(pendingAction.choiceQuestion || pendingAction.question)
                : `Approve external write action "${toolLabel}"${serverLabel}?`,
        detail: pendingAction.detail || pendingAction.summary || 'Review arguments before running this external write tool.',
        options,
        ...(choiceOptions.length > 0 ? { choiceOptions } : {}),
        modelNodeId: targetNodeId || '',
        resolvedAnswer: '',
        pendingToolAction: pendingAction,
    };
}
export function buildApprovalNotificationPayload({ threadId = '', jobId = '', runId = '', pendingAction = {}, approval = null, resolveUrl = '', } = {}) {
    const toolLabel = pendingAction.rawToolName || pendingAction.toolName || '';
    const isReverseCp = pendingAction?.kind === 'mcp_reverse_checkpoint' || Boolean(pendingAction?.checkpointEnvelope);
    const choiceOptions = Array.isArray(pendingAction?.choiceOptions) ? pendingAction.choiceOptions : [];
    const isPreference = !isReverseCp && (pendingAction?.kind === 'preference_choice' || choiceOptions.length >= 2);
    return {
        kind: isReverseCp ? 'mcp_reverse_checkpoint' : isPreference ? 'preference_choice' : 'worker_waiting',
        threadId,
        title: isReverseCp
            ? String(pendingAction.question || `Input Requested: ${toolLabel || 'MCP Task'}`).slice(0, 140)
            : isPreference
                ? (pendingAction.choiceQuestion || `Choice Needed: ${toolLabel || 'Action'}`).slice(0, 140)
                : (toolLabel ? `Approval Required: ${toolLabel}` : 'Approval Needed'),
        body: pendingAction.previewReceipt?.diffSummary || pendingAction.summary || approval?.question || 'External write tool waiting for confirmation.',
        extraPush: {
            jobId,
            approvalId: pendingAction.approvalId || '',
            runId,
            toolName: toolLabel,
            summary: pendingAction.previewReceipt?.diffSummary || pendingAction.summary || approval?.question || '',
            ...(choiceOptions.length > 0 ? { choiceOptions } : {}),
            pendingToolAction: pendingAction,
            approval,
            resolveUrl,
        },
    };
}
//# sourceMappingURL=agent-runtime.js.map