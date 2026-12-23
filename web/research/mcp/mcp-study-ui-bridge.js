/**
 * Step 1: MCP Apps ui:// Study Artifacts & Bidirectional JSON-RPC Bridge
 *
 * Implements the io.modelcontextprotocol/ui extension contract:
 * - Tool metadata linking via _meta.ui.resourceUri (ui://study/<id>)
 * - text/html;profile=mcp-app interactive study widgets
 * - Typed bidirectional JSON-RPC 2.0 postMessage events:
 *   answer_submitted, node_clicked, request_hint, parameter_changed
 *
 * Pure zero-dependency TypeScript (browser & server safe).
 */
import { STUDY_VIEW_IDS, applyStudyArtifactJsonPatch, buildDefaultChartSeries, cloneProvenance, cloneStudyArtifactSpec, formatProvenanceMcpContext, hydrateStudyArtifactProvenance, resolveStudyElementProvenance, resolveSynchronizedSelection, sanitizeStudyProvenance, } from './mcp-study-schema.js';
import { STUDY_TRACE_DOMAINS, buildTraceForArtifactSpec, cloneStudyExecutionTrace, computeStepTrace as computeStepTracePure, } from './mcp-study-trace.js';
import { DEFAULT_STUDY_MALLEABLE_CONTROLS, STUDY_ABSTRACTION_LEVELS, STUDY_ANALOGY_DOMAINS, STUDY_DEPTH_LEVELS, STUDY_SCAFFOLD_LEVELS, buildMalleablePatchOps, cloneMalleableControls, diffMalleableControls, formatMalleableSummary, sanitizeMalleableControls, validateMalleableControls, } from './mcp-study-malleable.js';
import { STUDY_SCAFFOLDING_LADDER, STUDY_SCAFFOLDING_STAGE_LABELS, buildPedagogyPlan, buildSymbolLedgerForTopic, checkSymbolLedgerConsistency, escalateCognitiveScaffolding, sanitizeSymbolLedgerEntry, validateSymbolLedger, } from './mcp-study-pedagogy.js';
import { DEFAULT_STUDY_RAV_VISUAL_OVERRIDES, STUDY_RAV_MAX_REVISIONS, STUDY_RAV_PHASES, detectDomBoundingBoxOverlaps, evaluateStudyRavChecklist, planStudyRavRevisionPatch, sanitizeStudyRavVisualOverrides, } from './mcp-study-rav.js';
export * from './mcp-study-schema.js';
export * from './mcp-study-trace.js';
export * from './mcp-study-malleable.js';
export * from './mcp-study-pedagogy.js';
export * from './mcp-study-rav.js';
export const MCP_APP_HTML_MIME = 'text/html;profile=mcp-app';
export const MCP_STUDY_UI_URI_PREFIX = 'ui://study/';
export const MCP_STUDY_APPS_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none';";
export const MCP_STUDY_APPS_META_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";
export const MCP_STUDY_TOOL_NAMES = [
    'create_study_artifact',
    'update_artifact_state',
    'grade_interaction',
    'patch_artifact_schema',
    'compute_step_trace',
    'update_malleable_controls',
    'plan_study_pedagogy',
    'escalate_scaffolding',
    'verify_study_artifact',
];
export const STUDY_BRIDGE_EVENT_TYPES = [
    'answer_submitted',
    'node_clicked',
    'step_clicked',
    'series_clicked',
    'provenance_selected',
    'view_changed',
    'slide_changed',
    'trace_scrubbed',
    'malleable_controls_changed',
    'symbol_selected',
    'scaffold_escalated',
    'request_hint',
    'parameter_changed',
];
export const ALLOWED_STUDY_BRIDGE_METHODS = [
    'ui/event',
    'ui/resize',
    'tools/call',
    'resources/read',
];
export const STUDY_UI_ARTIFACT_TOOLS = [
    {
        name: 'create_study_artifact',
        description: 'Create an interactive HTML/JS study artifact exposed as a ui://study/<id> MCP Apps resource (text/html;profile=mcp-app) with bidirectional JSON-RPC postMessage events.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: {
            ui: {
                resourceUri: 'ui://study/seed-di-ratios',
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Optional stable artifact slug ID' },
                title: { type: 'string', description: 'Human-readable study artifact title' },
                subject: { type: 'string', description: 'Subject area (e.g., Quant, Reasoning, CS, Physics)' },
                topic: { type: 'string', description: 'Focused concept or subtopic' },
                description: { type: 'string', description: 'Short learning objective description' },
                questionPrompt: { type: 'string', description: 'Optional custom formative question prompt' },
                options: {
                    type: 'array',
                    description: 'Optional list of answer options',
                    items: {
                        type: 'object',
                        properties: {
                            id: { type: 'string' },
                            label: { type: 'string' },
                        },
                        required: ['id', 'label'],
                    },
                },
                correctOptionId: { type: 'string', description: 'Option ID marked as correct' },
                explanation: { type: 'string', description: 'Explanation returned after grading' },
                hints: {
                    type: 'array',
                    description: 'Progressive Socratic hints',
                    items: { type: 'string' },
                },
            },
            required: ['title'],
        },
    },
    {
        name: 'update_artifact_state',
        description: 'Update interactive state (selectedNodeId, parameters, hintTier) on an existing ui://study/<id> MCP Apps resource and return the synchronized state.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: {
            ui: {
                resourceUri: 'ui://study/seed-di-ratios',
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
        inputSchema: {
            type: 'object',
            properties: {
                artifactId: { type: 'string', description: 'Artifact ID or ui://study/<id> URI' },
                selectedNodeId: { type: 'string', description: 'Concept node ID clicked by learner' },
                parameters: {
                    type: 'object',
                    description: 'Map of parameter keys to numeric values',
                },
                hintTier: { type: 'integer', description: 'Progressive hint tier requested (0-3)' },
                requestHint: { type: 'boolean', description: 'When true, advances hintTier by 1 up to max hints' },
            },
            required: ['artifactId'],
        },
    },
    {
        name: 'grade_interaction',
        description: 'Grade a learner answer_submitted interaction on a ui://study/<id> artifact, update attempt/streak state, and return structured Glows & Grows feedback.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: {
            ui: {
                resourceUri: 'ui://study/seed-di-ratios',
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
        inputSchema: {
            type: 'object',
            properties: {
                artifactId: { type: 'string', description: 'Artifact ID or ui://study/<id> URI' },
                questionId: { type: 'string', description: 'Optional question ID when multiple questions exist' },
                selectedOptionId: { type: 'string', description: 'Option ID selected by the learner' },
                answer: { type: 'string', description: 'Alias for selectedOptionId' },
            },
            required: ['artifactId'],
        },
    },
    {
        name: 'patch_artifact_schema',
        description: 'Incrementally mutate the canonical StudyArtifactSpec JSON model (concepts, edges, steps, questions, parameters, sourceRefs, title, topic, description) using atomic RFC 6902 JSON Patch ops instead of regenerating HTML.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: {
            ui: {
                resourceUri: 'ui://study/seed-di-ratios',
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
        inputSchema: {
            type: 'object',
            properties: {
                artifactId: { type: 'string', description: 'Artifact ID or ui://study/<id> URI' },
                baseVersion: { type: 'integer', description: 'Optional optimistic concurrency check against spec version' },
                reason: { type: 'string', description: 'Short summary of why the spec is being patched' },
                patch: {
                    type: 'array',
                    description: 'Array of RFC 6902 patch ops (add, replace, remove, test)',
                    items: {
                        type: 'object',
                        properties: {
                            op: { type: 'string', enum: ['add', 'replace', 'remove', 'test'] },
                            path: { type: 'string', description: 'JSON Pointer starting with allowed root (e.g. /steps/-, /title)' },
                            value: {},
                        },
                        required: ['op', 'path'],
                    },
                },
            },
            required: ['artifactId', 'patch'],
        },
    },
    {
        name: 'compute_step_trace',
        description: 'Deterministically pre-compute a step-by-step execution trace ({ step, state, diff, annotation } JSON snapshots) server-side for math, finance, or algorithm walkthroughs and optionally attach it to a ui://study/<id> artifact for backend-free client-side playback.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: {
            ui: {
                resourceUri: 'ui://study/seed-di-ratios',
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
        inputSchema: {
            type: 'object',
            properties: {
                artifactId: { type: 'string', description: 'Optional artifact ID or ui://study/<id> URI to attach the trace to' },
                domain: {
                    type: 'string',
                    enum: ['successive_percent', 'compound_growth', 'binary_search', 'gradient_descent'],
                    description: 'Deterministic trace solver domain',
                },
                title: { type: 'string', description: 'Optional custom trace title' },
                parameters: { type: 'object', description: 'Numeric solver parameters (e.g. markupPct, discountPct, ratePct, lr)' },
                target: { type: 'number', description: 'Optional target value for binary_search or gradient_descent' },
                array: {
                    type: 'array',
                    description: 'Optional sorted numbers for binary_search',
                    items: { type: 'number' },
                },
                commit: { type: 'boolean', description: 'When true and artifactId is provided, persist trace onto the artifact spec' },
            },
        },
    },
    {
        name: 'update_malleable_controls',
        description: 'Update direct malleable prompting controls (depth, abstraction, scaffoldLevel, analogyDomain) on a ui://study/<id> artifact and rewrite its views in place while preserving source provenance.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: {
            ui: {
                resourceUri: 'ui://study/seed-di-ratios',
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
        inputSchema: {
            type: 'object',
            properties: {
                artifactId: { type: 'string', description: 'Artifact ID or ui://study/<id> URI' },
                depth: {
                    type: 'string',
                    enum: [...STUDY_DEPTH_LEVELS],
                    description: 'Explanation depth (intuition, balanced, rigorous)',
                },
                abstraction: {
                    type: 'string',
                    enum: [...STUDY_ABSTRACTION_LEVELS],
                    description: 'Representation abstraction (analogy, balanced, formal)',
                },
                scaffoldLevel: {
                    type: 'string',
                    enum: [...STUDY_SCAFFOLD_LEVELS],
                    description: 'Cognitive scaffold mode (worked_example, hint_only, cold_recall)',
                },
                analogyDomain: {
                    type: 'string',
                    enum: [...STUDY_ANALOGY_DOMAINS],
                    description: 'Target analogy domain (everyday, finance, cooking, sports, music, software)',
                },
            },
            required: ['artifactId'],
        },
    },
    {
        name: 'plan_study_pedagogy',
        description: 'Generate and enforce the pedagogy-first Symbol Ledger (symbol -> meaning -> color token -> units) and prerequisite learning plan BEFORE rendering SVG/Canvas/HTML widgets.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: {
            ui: {
                resourceUri: 'ui://study/seed-di-ratios',
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
        inputSchema: {
            type: 'object',
            properties: {
                artifactId: { type: 'string', description: 'Artifact ID or ui://study/<id> URI' },
                learningObjective: { type: 'string', description: 'Optional refined learning objective' },
                symbolLedger: {
                    type: 'array',
                    description: 'Optional custom Symbol Ledger entries overriding/extending notation',
                    items: {
                        type: 'object',
                        properties: {
                            symbol: { type: 'string' },
                            meaning: { type: 'string' },
                            colorToken: { type: 'string', enum: ['slate', 'blue', 'amber', 'green', 'teal', 'rose'] },
                            units: { type: 'string' },
                            role: { type: 'string' },
                            conceptId: { type: 'string' },
                            seriesId: { type: 'string' },
                        },
                        required: ['symbol', 'meaning', 'colorToken', 'units'],
                    },
                },
            },
            required: ['artifactId'],
        },
    },
    {
        name: 'escalate_scaffolding',
        description: 'Advance or inspect the 4-tier symbolic cognitive scaffolding ladder (Socratic Question -> Structural Hint -> Faded Worked Example -> Full Reveal) using attemptCount, hintTier, and misconceptionTag.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: {
            ui: {
                resourceUri: 'ui://study/seed-di-ratios',
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
        inputSchema: {
            type: 'object',
            properties: {
                artifactId: { type: 'string', description: 'Artifact ID or ui://study/<id> URI' },
                action: {
                    type: 'string',
                    enum: ['request_hint', 'wrong_attempt', 'correct_attempt', 'set_stage'],
                    description: 'Scaffolding escalation action',
                },
                targetStage: {
                    type: 'string',
                    enum: [...STUDY_SCAFFOLDING_LADDER],
                    description: 'Optional explicit stage when action is set_stage',
                },
                selectedOptionId: { type: 'string', description: 'Optional wrong option ID to tag misconception' },
            },
            required: ['artifactId'],
        },
    },
    {
        name: 'verify_study_artifact',
        description: 'Run Closed-Loop Visual Verification & Self-Correction (RaV: Writer -> Renderer -> Reviewer -> Reviser) over temporal captures and DOM bounds diagnostics, applying up to 2 targeted visual revisions before serving the final ui:// resource.',
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: {
            ui: {
                resourceUri: 'ui://study/seed-di-ratios',
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
        inputSchema: {
            type: 'object',
            properties: {
                artifactId: { type: 'string', description: 'Artifact ID or ui://study/<id> URI' },
                useVlm: { type: 'boolean', description: 'Enable optional multimodal VLM critic when Gemini API key is configured' },
                simulateDefect: {
                    type: 'string',
                    enum: ['svg_crowding', 'overflow', 'ledger_drift'],
                    description: 'Optional simulated layout/ledger defect to exercise RaV self-correction',
                },
            },
            required: ['artifactId'],
        },
    },
];
function escapeHtmlSafe(val) {
    return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function cleanText(val, maxLen) {
    return String(val ?? '')
        .replace(/[\u0000-\u001f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
export function sanitizeStudyArtifactId(raw) {
    const cleaned = String(raw ?? '')
        .trim()
        .toLowerCase()
        .replace(/^ui:\/\/study\//i, '')
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
    return cleaned;
}
export function buildStudyArtifactUri(id) {
    const clean = sanitizeStudyArtifactId(id) || 'artifact';
    return `${MCP_STUDY_UI_URI_PREFIX}${clean}`;
}
export function isStudyArtifactUri(uri) {
    return /^ui:\/\/study\/[a-z0-9][a-z0-9._-]{0,63}$/i.test(String(uri ?? '').trim());
}
export function extractStudyArtifactIdFromUri(uriOrId) {
    const raw = String(uriOrId ?? '').trim();
    if (!raw)
        return '';
    if (/^ui:\/\/study\//i.test(raw)) {
        return sanitizeStudyArtifactId(raw.slice(MCP_STUDY_UI_URI_PREFIX.length));
    }
    return sanitizeStudyArtifactId(raw);
}
function buildSeedArtifacts() {
    const nowIso = '2026-01-15T09:00:00.000Z';
    const diId = 'seed-di-ratios';
    const diUri = buildStudyArtifactUri(diId);
    const concepts = [
        {
            id: 'base',
            label: 'Initial Base',
            summary: 'Start from a clean reference value (100 units) so every change stays proportional and mental-math friendly.',
            formula: 'B_0 = 100',
            role: 'foundation',
        },
        {
            id: 'rise',
            label: 'Step 1: Markup (+r%)',
            summary: 'Multiply the base by (1 + r/100). Notice the new reference base is now larger than B_0.',
            formula: 'B_1 = B_0 × (1 + r/100)',
            role: 'mechanism',
        },
        {
            id: 'drop',
            label: 'Step 2: Discount (−d%)',
            summary: 'Apply the discount to B_1 (not B_0). Equal rise and fall percentages always produce a net decrease.',
            formula: 'B_2 = B_1 × (1 − d/100)',
            role: 'edge_case',
        },
        {
            id: 'net',
            label: 'Net Change',
            summary: 'Combine both factors directly to read the exact net percentage shift without computing intermediates.',
            formula: 'Net % = r − d − (r × d) / 100',
            role: 'transfer',
        },
    ];
    const edges = [
        { id: 'e-base-rise', sourceId: 'base', targetId: 'rise', label: '× (1 + r/100)', relation: 'leads_to' },
        { id: 'e-rise-drop', sourceId: 'rise', targetId: 'drop', label: '× (1 − d/100)', relation: 'leads_to' },
        { id: 'e-drop-net', sourceId: 'drop', targetId: 'net', label: 'compare to B_0', relation: 'applies_to' },
    ];
    const steps = [
        {
            id: 'step-1',
            order: 1,
            title: 'Anchor Reference Base',
            detail: 'Set B_0 = 100 so percentage changes map directly onto unit differences.',
            conceptId: 'base',
            formula: 'B_0 = 100',
        },
        {
            id: 'step-2',
            order: 2,
            title: 'Apply Markup Factor',
            detail: 'Scale B_0 upward by (1 + r/100). At r = 20%, B_1 becomes 120.',
            conceptId: 'rise',
            formula: 'B_1 = 100 × 1.20 = 120',
        },
        {
            id: 'step-3',
            order: 3,
            title: 'Apply Discount to New Base',
            detail: 'Take d% off B_1 rather than B_0. At d = 20%, subtracting 24 from 120 yields 96.',
            conceptId: 'drop',
            formula: 'B_2 = 120 × 0.80 = 96',
        },
        {
            id: 'step-4',
            order: 4,
            title: 'Read Direct Net Shift',
            detail: 'Compare B_2 back to 100 to verify the cross-term −(r×d)/100 = −4%.',
            conceptId: 'net',
            formula: 'Net % = 20 − 20 − (20×20)/100 = −4%',
        },
    ];
    const question = {
        id: 'q-di-net',
        prompt: 'A quantity increases by 20% and then decreases by 20%. What is the exact net percentage change?',
        options: [
            { id: 'a', label: '0% (no net change)' },
            { id: 'b', label: '−4% (net decrease)' },
            { id: 'c', label: '+4% (net increase)' },
            { id: 'd', label: '−2% (net decrease)' },
        ],
        correctOptionId: 'b',
        conceptId: 'drop',
        explanation: '100 × 1.20 = 120, then 120 × 0.80 = 96. The formula gives 20 − 20 − (20×20)/100 = −4%.',
        hints: [
            'Check whether the 20% decrease applies to 100 or to the new raised value 120.',
            'Compute 100 × 1.20 × 0.80, or apply Net % = r − d − (r × d) / 100.',
            'With r = 20 and d = 20: (20 × 20) / 100 = 4, so the result is a 4% decrease.',
        ],
    };
    const sourceRefs = [
        {
            id: 'src-di-1',
            sourceChunkId: 'quant-pct-01',
            title: 'Successive Change Multiplier Rule',
            excerpt: 'Sequential percentage shifts compose multiplicatively: (1 + r/100)(1 − d/100) = 1 + (r − d − rd/100)/100.',
            location: 'Quant Pack · §2.1',
        },
        {
            id: 'src-di-2',
            sourceChunkId: 'quant-pct-02',
            title: 'Base-Shift Trap Note',
            excerpt: 'When r = d, the net change is always −r²/100% because the reduction operates on a larger intermediate base.',
            location: 'Error Log · DI Base Shift',
        },
    ];
    const seedParams = { markupPct: 20, discountPct: 20 };
    const seedSpec = {
        id: diId,
        uri: diUri,
        title: 'Successive Percentage & Base-Shift Lab',
        subject: 'Quant',
        topic: 'Percentage Change & Ratios',
        description: 'Explore how multiplying factors compose when a base rises and then falls, then answer a targeted check.',
        mimeType: MCP_APP_HTML_MIME,
        version: 1,
        concepts,
        nodes: concepts.map(c => ({ ...c })),
        edges,
        steps,
        questions: [question],
        question: { ...question, options: question.options.map(o => ({ ...o })), hints: [...question.hints] },
        parameters: [
            { key: 'markupPct', label: 'Markup (r%)', min: 0, max: 60, step: 5, value: 20, unit: '%' },
            { key: 'discountPct', label: 'Discount (d%)', min: 0, max: 60, step: 5, value: 20, unit: '%' },
        ],
        chartSeries: buildDefaultChartSeries({
            id: diId,
            topic: 'Percentage Change & Ratios',
            parameters: seedParams,
            sourceRefs,
        }),
        sourceRefs,
        state: {
            selectedNodeId: 'base',
            selectedStepId: 'step-1',
            selectedSeriesId: 'series-base',
            activeView: 'map',
            activeSlideIndex: 0,
            activeQuestionIndex: 0,
            parameters: seedParams,
            hintTier: 0,
            lastAnswerOptionId: '',
            lastAnswerCorrect: null,
            lastFeedback: '',
            lastGlows: [],
            lastGrows: [],
            attempts: 0,
            correctCount: 0,
            streak: 0,
            lastEventType: 'initialized',
            activeProvenance: null,
            updatedAt: nowIso,
        },
        patchHistory: [],
        createdAt: nowIso,
        _meta: {
            ui: {
                resourceUri: diUri,
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
    };
    return [hydrateStudyArtifactProvenance(seedSpec)];
}
function buildDefaultArtifactFromInput(rawInput, id) {
    const nowIso = new Date().toISOString();
    const title = cleanText(rawInput.title || 'Interactive Study Widget', 100) || 'Interactive Study Widget';
    const subject = cleanText(rawInput.subject || 'General', 40) || 'General';
    const topic = cleanText(rawInput.topic || title, 80) || title;
    const description = cleanText(rawInput.description ||
        `Interactive MCP ui:// study artifact for ${topic}. Click nodes, tune parameters, request progressive hints, and submit answers over JSON-RPC postMessage.`, 280) || '';
    const uri = buildStudyArtifactUri(id);
    const rawNodes = Array.isArray(rawInput.nodes) ? rawInput.nodes : [];
    const nodes = rawNodes.length >= 2
        ? rawNodes.slice(0, 6).map((n, idx) => {
            const obj = n && typeof n === 'object' ? n : {};
            return {
                id: sanitizeStudyArtifactId(obj.id || `node-${idx + 1}`) || `node-${idx + 1}`,
                label: cleanText(obj.label || `Concept ${idx + 1}`, 48),
                summary: cleanText(obj.summary || `Key relationship for ${topic}.`, 240),
                formula: obj.formula ? cleanText(obj.formula, 80) : undefined,
            };
        })
        : [
            {
                id: 'definition',
                label: 'Core Definition',
                summary: `Anchor what ${topic} measures and verify the units or input domain before computing.`,
                formula: 'f(x; k) = k · x',
            },
            {
                id: 'mechanism',
                label: 'Key Mechanism',
                summary: `Observe how adjusting the scaling parameter shifts output magnitude inside ${subject}.`,
                formula: 'Δy = k · Δx',
            },
            {
                id: 'boundary',
                label: 'Edge Case',
                summary: 'Test extreme parameter values to catch sign flips, division by zero, or base-rate traps.',
                formula: 'x → 0 or k = 0',
            },
            {
                id: 'transfer',
                label: 'Applied Check',
                summary: 'Link the visual shift directly to the formative question below without guessing.',
            },
        ];
    const rawParams = Array.isArray(rawInput.parameters) ? rawInput.parameters : [];
    const parameters = rawParams.length >= 1
        ? rawParams.slice(0, 4).map((p, idx) => {
            const obj = p && typeof p === 'object' ? p : {};
            const min = Number.isFinite(Number(obj.min)) ? Number(obj.min) : 0;
            const maxRaw = Number.isFinite(Number(obj.max)) ? Number(obj.max) : 100;
            const max = maxRaw > min ? maxRaw : min + 100;
            const stepRaw = Number.isFinite(Number(obj.step)) && Number(obj.step) > 0 ? Number(obj.step) : 1;
            const valueRaw = Number.isFinite(Number(obj.value)) ? Number(obj.value) : Math.round((min + max) / 2);
            return {
                key: String(obj.key || `param${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32) || `param${idx + 1}`,
                label: cleanText(obj.label || `Parameter ${idx + 1}`, 40),
                min,
                max,
                step: stepRaw,
                value: Math.max(min, Math.min(max, valueRaw)),
                unit: obj.unit ? cleanText(obj.unit, 12) : '',
            };
        })
        : [
            { key: 'scale', label: 'Scale factor (k)', min: 1, max: 10, step: 1, value: 3, unit: '×' },
            { key: 'offset', label: 'Offset (b)', min: -20, max: 40, step: 5, value: 10, unit: '' },
        ];
    const rawOptions = Array.isArray(rawInput.options) ? rawInput.options : [];
    const options = rawOptions.length >= 2
        ? rawOptions.slice(0, 6).map((opt, idx) => {
            const obj = opt && typeof opt === 'object' ? opt : {};
            return {
                id: sanitizeStudyArtifactId(obj.id || String.fromCharCode(97 + idx)) || String.fromCharCode(97 + idx),
                label: cleanText(obj.label || `Option ${idx + 1}`, 120),
            };
        })
        : [
            { id: 'a', label: 'The output doubles immediately' },
            { id: 'b', label: 'The output changes proportionally to the scaling factor (k)' },
            { id: 'c', label: 'The output stays fixed regardless of k' },
            { id: 'd', label: 'The relationship becomes undefined for positive inputs' },
        ];
    const rawCorrect = sanitizeStudyArtifactId(rawInput.correctOptionId || '');
    const correctOptionId = options.some(o => o.id === rawCorrect) ? rawCorrect : options[Math.min(1, options.length - 1)].id;
    const rawHints = Array.isArray(rawInput.hints) ? rawInput.hints : [];
    const hints = rawHints.length > 0
        ? rawHints.slice(0, 4).map(h => cleanText(h, 200)).filter(Boolean)
        : [
            `Compare what changes in ${topic} when you move the parameter slider from its minimum to maximum.`,
            'Notice whether the slope or baseline changes when the parameter shifts.',
            `Re-read the Key Mechanism node to map directly to option "${correctOptionId.toUpperCase()}".`,
        ];
    const paramState = {};
    for (const param of parameters) {
        paramState[param.key] = param.value;
    }
    const concepts = nodes.map((n, idx) => ({
        ...n,
        role: idx === 0 ? 'foundation' : idx === 1 ? 'mechanism' : idx === 2 ? 'edge_case' : 'transfer',
    }));
    const rawEdges = Array.isArray(rawInput.edges) ? rawInput.edges : [];
    const conceptIdSet = new Set(concepts.map(c => c.id));
    const edges = rawEdges.length
        ? rawEdges
            .slice(0, 16)
            .map((e, idx) => {
            const obj = e && typeof e === 'object' ? e : {};
            const sourceId = sanitizeStudyArtifactId(obj.sourceId || '');
            const targetId = sanitizeStudyArtifactId(obj.targetId || '');
            if (!conceptIdSet.has(sourceId) || !conceptIdSet.has(targetId))
                return null;
            return {
                id: sanitizeStudyArtifactId(obj.id || `edge-${idx + 1}`) || `edge-${idx + 1}`,
                sourceId,
                targetId,
                label: cleanText(obj.label || 'leads to', 48),
                relation: 'leads_to',
            };
        })
            .filter((item) => item !== null)
        : concepts.slice(0, -1).map((c, idx) => ({
            id: `edge-${idx + 1}`,
            sourceId: c.id,
            targetId: concepts[idx + 1].id,
            label: idx === 0 ? 'drives' : idx === 1 ? 'tests' : 'verifies',
            relation: idx === 2 ? 'applies_to' : 'leads_to',
        }));
    const rawSteps = Array.isArray(rawInput.steps) ? rawInput.steps : [];
    const steps = rawSteps.length
        ? rawSteps.slice(0, 10).map((s, idx) => {
            const obj = s && typeof s === 'object' ? s : {};
            return {
                id: sanitizeStudyArtifactId(obj.id || `step-${idx + 1}`) || `step-${idx + 1}`,
                order: Number.isFinite(Number(obj.order)) ? Math.max(1, Math.trunc(Number(obj.order))) : idx + 1,
                title: cleanText(obj.title || `Step ${idx + 1}`, 80),
                detail: cleanText(obj.detail || `Walk through part ${idx + 1} of ${topic}.`, 280),
                conceptId: obj.conceptId && conceptIdSet.has(sanitizeStudyArtifactId(obj.conceptId))
                    ? sanitizeStudyArtifactId(obj.conceptId)
                    : concepts[Math.min(idx, concepts.length - 1)]?.id,
                formula: obj.formula ? cleanText(obj.formula, 80) : undefined,
            };
        })
        : concepts.map((c, idx) => ({
            id: `step-${idx + 1}`,
            order: idx + 1,
            title: c.label,
            detail: c.summary,
            conceptId: c.id,
            ...(c.formula ? { formula: c.formula } : {}),
        }));
    const rawSourceRefs = Array.isArray(rawInput.sourceRefs) ? rawInput.sourceRefs : [];
    const sourceRefs = rawSourceRefs.length
        ? rawSourceRefs.slice(0, 10).map((r, idx) => {
            const obj = r && typeof r === 'object' ? r : {};
            return {
                id: sanitizeStudyArtifactId(obj.id || `src-${idx + 1}`) || `src-${idx + 1}`,
                sourceChunkId: cleanText(obj.sourceChunkId || `chunk-${id}-${idx + 1}`, 64),
                title: cleanText(obj.title || `Source Note ${idx + 1}`, 120),
                excerpt: cleanText(obj.excerpt || `Grounded note for ${topic}.`, 320),
                location: obj.location ? cleanText(obj.location, 80) : undefined,
            };
        })
        : [
            {
                id: `src-${id}-1`,
                sourceChunkId: `chunk-${id}-1`,
                title: `${subject} Core Concept Note`,
                excerpt: `Canonical task-driven spec for ${topic}. Use JSON Patch operations to evolve steps, refs, or questions without regenerating HTML.`,
                location: `${subject} · Generated Spec`,
            },
        ];
    const primaryQuestion = {
        id: `q-${id}`,
        prompt: cleanText(rawInput.questionPrompt ||
            `In "${title}", which statement accurately describes how the core model behaves when you vary the primary parameter?`, 280) || `Check your understanding of ${topic}.`,
        options,
        correctOptionId,
        explanation: cleanText(rawInput.explanation ||
            `In ${topic}, varying the primary parameter adjusts the output directly along the modeled relationship shown above.`, 280) || '',
        hints,
    };
    return hydrateStudyArtifactProvenance({
        id,
        uri,
        title,
        subject,
        topic,
        description,
        mimeType: MCP_APP_HTML_MIME,
        version: 1,
        concepts,
        nodes: concepts.map(c => ({ ...c })),
        edges,
        steps,
        questions: [primaryQuestion],
        question: { ...primaryQuestion, options: primaryQuestion.options.map(o => ({ ...o })), hints: [...primaryQuestion.hints] },
        parameters,
        chartSeries: buildDefaultChartSeries({
            id,
            topic,
            parameters: paramState,
            sourceRefs,
        }),
        sourceRefs,
        state: {
            selectedNodeId: concepts[0]?.id || '',
            selectedStepId: steps[0]?.id || '',
            selectedSeriesId: 'series-base',
            activeView: 'map',
            activeSlideIndex: 0,
            activeQuestionIndex: 0,
            parameters: paramState,
            hintTier: 0,
            lastAnswerOptionId: '',
            lastAnswerCorrect: null,
            lastFeedback: '',
            lastGlows: [],
            lastGrows: [],
            attempts: 0,
            correctCount: 0,
            streak: 0,
            lastEventType: 'initialized',
            activeProvenance: null,
            updatedAt: nowIso,
        },
        patchHistory: [],
        createdAt: nowIso,
        _meta: {
            ui: {
                resourceUri: uri,
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
    });
}
function cloneArtifact(a) {
    return cloneStudyArtifactSpec(a);
}
export function buildStudyBridgeJsonRpcRequest({ id = `rpc-${Date.now().toString(36)}`, method, params = {}, nonce, }) {
    return {
        jsonrpc: '2.0',
        id,
        method,
        params: {
            ...params,
            _meta: {
                bridgeNonce: String(nonce || ''),
            },
        },
    };
}
export function validateStudyBridgeJsonRpcMessage(data, expectedNonce = '') {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, error: 'Invalid JSON-RPC envelope.' };
    }
    const msg = data;
    if (msg.jsonrpc !== '2.0') {
        return { ok: false, error: 'Expected jsonrpc "2.0".' };
    }
    const method = String(msg.method || '').trim();
    if (!ALLOWED_STUDY_BRIDGE_METHODS.includes(method)) {
        return { ok: false, error: `Disallowed bridge method "${method}".` };
    }
    const rawParams = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)
        ? msg.params
        : {};
    let serialized = '';
    try {
        serialized = JSON.stringify(rawParams);
    }
    catch {
        return { ok: false, error: 'Unserializable bridge params.' };
    }
    if (serialized.length > 16_000) {
        return { ok: false, error: 'Bridge params exceed 16 KB limit.' };
    }
    const meta = rawParams._meta && typeof rawParams._meta === 'object' && !Array.isArray(rawParams._meta)
        ? rawParams._meta
        : {};
    const msgNonce = String(meta.bridgeNonce ?? msg.nonce ?? '');
    if (!expectedNonce || msgNonce !== String(expectedNonce)) {
        return { ok: false, error: 'Invalid sandbox bridge nonce.' };
    }
    const id = typeof msg.id === 'string' || typeof msg.id === 'number' || msg.id === null
        ? msg.id
        : null;
    if (method === 'ui/resize') {
        const height = Math.max(220, Math.min(1400, Math.round(Number(rawParams.height) || 460)));
        return { ok: true, id, method, height, params: { height } };
    }
    if (method === 'ui/event') {
        const eventType = String(rawParams.eventType || '').trim();
        if (!STUDY_BRIDGE_EVENT_TYPES.includes(eventType)) {
            return { ok: false, error: `Unsupported bridge eventType "${eventType}".` };
        }
        const cleanPayload = rawParams.payload && typeof rawParams.payload === 'object' && !Array.isArray(rawParams.payload)
            ? rawParams.payload
            : {};
        return {
            ok: true,
            id,
            method,
            eventType,
            params: {
                artifactId: extractStudyArtifactIdFromUri(rawParams.artifactId || rawParams.resourceUri || ''),
                resourceUri: cleanText(rawParams.resourceUri || '', 120),
                eventType,
                payload: JSON.parse(JSON.stringify(cleanPayload)),
            },
        };
    }
    return {
        ok: true,
        id,
        method,
        params: JSON.parse(serialized),
    };
}
export function renderStudyArtifactHtml(artifact, { bridgeNonce = '' } = {}) {
    // Pedagogy-First Rendering Guard: ensure Symbol Ledger + Pedagogy Plan + color bindings exist BEFORE emitting SVG/HTML
    const plannedArtifact = hydrateStudyArtifactProvenance(cloneStudyArtifactSpec(artifact));
    const visualOverrides = sanitizeStudyRavVisualOverrides(plannedArtifact.visualOverrides, DEFAULT_STUDY_RAV_VISUAL_OVERRIDES);
    plannedArtifact.visualOverrides = visualOverrides;
    const consistency = checkSymbolLedgerConsistency({
        symbolLedger: plannedArtifact.symbolLedger,
        concepts: plannedArtifact.concepts,
        chartSeries: plannedArtifact.chartSeries,
    });
    const safeNonce = String(bridgeNonce || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const safeArtifactJson = JSON.stringify(plannedArtifact).replace(/</g, '\\u003c');
    const title = escapeHtmlSafe(plannedArtifact.title);
    const cardPadPx = Math.round(12 * visualOverrides.paddingScale);
    return `<!DOCTYPE html>
<html lang="en" data-pedagogy-planned="true" data-ledger-ok="${consistency.ok ? 'true' : 'false'}" data-rav-svg-h="${visualOverrides.svgHeight}" data-rav-wrap="${visualOverrides.wrapTextCss ? '1' : '0'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${MCP_STUDY_APPS_META_CSP}" />
<title>${title}</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #0b111e;
    --surface: #121a2c;
    --surface-2: #192338;
    --border: #26334d;
    --text: #e2e8f0;
    --muted: #94a3b8;
    --accent: #3b82f6;
    --accent-soft: rgba(59, 130, 246, 0.16);
    --ok: #22c55e;
    --warn: #f59e0b;
    --err: #ef4444;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 14px;
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
    font-size: 13px;
    line-height: 1.48;
  }
  .shell { display: flex; flex-direction: column; gap: 12px; }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 10px;
  }
  .head h1 { margin: 0; font-size: 15px; font-weight: 700; color: #f8fafc; }
  .meta-line { font-size: 12px; color: var(--muted); }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: ${cardPadPx}px;
    min-width: 0;
  }
  .kg-wrap { overflow-x: auto; max-width: 100%; margin-bottom: 8px; }
  .kg-wrap svg { display: block; width: 100%; height: auto; }
  body.rav-wrap .panel,
  body.rav-wrap .list-item,
  body.rav-wrap .node-btn,
  body.rav-wrap .edge-chip,
  body.rav-wrap .meta-line,
  body.rav-wrap .ledger-meaning,
  body.rav-wrap .scaffold-tier-cell {
    white-space: normal;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .panel-title { font-size: 12px; font-weight: 600; color: #cbd5e1; margin: 0 0 8px; }
  .node-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .node-btn {
    text-align: left;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: border-color .15s ease, background .15s ease;
  }
  .node-btn:hover { border-color: var(--accent); }
  .node-btn.active { border-color: var(--accent); background: var(--accent-soft); color: #bfdbfe; }
  .node-detail {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
    font-size: 12.5px;
    color: #cbd5e1;
  }
  .formula {
    display: inline-block;
    margin-top: 4px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    color: #93c5fd;
  }
  .param-row { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
  .param-head { display: flex; justify-content: space-between; font-size: 12px; color: #cbd5e1; font-variant-numeric: tabular-nums; }
  input[type="range"] { width: 100%; accent-color: var(--accent); cursor: pointer; }
  .viz-wrap { margin-top: 6px; background: #0e1626; border: 1px solid var(--border); border-radius: 6px; padding: 8px; }
  .viz-caption { font-size: 12px; color: var(--muted); margin-top: 4px; font-variant-numeric: tabular-nums; }
  .options { display: flex; flex-direction: column; gap: 6px; margin: 8px 0 10px; }
  .opt-btn {
    text-align: left;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-size: 12.5px;
    cursor: pointer;
  }
  .opt-btn:hover { border-color: var(--accent); }
  .opt-btn.selected { border-color: var(--accent); background: var(--accent-soft); color: #dbeafe; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .btn {
    min-height: 34px;
    padding: 6px 12px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
  .btn-primary:hover { background: #1d4ed8; }
  .btn:hover { border-color: var(--accent); }
  .feedback {
    margin-top: 10px;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: #0e1626;
    font-size: 12.5px;
  }
  .feedback.ok { border-color: rgba(34, 197, 94, 0.5); color: #bbf7d0; }
  .feedback.err { border-color: rgba(239, 68, 68, 0.5); color: #fecaca; }
  .feedback.hint { border-color: rgba(245, 158, 11, 0.45); color: #fde68a; }
  .stats-line { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; margin-left: auto; }
  .edge-row { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }
  .edge-chip {
    font-size: 11px;
    color: #93c5fd;
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 2px 6px;
  }
  .subtabs { display: flex; gap: 6px; margin-bottom: 8px; }
  .tab-btn {
    padding: 4px 10px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .tab-btn.active { border-color: var(--accent); background: var(--accent-soft); color: #bfdbfe; }
  .list-stack { display: flex; flex-direction: column; gap: 6px; }
  .list-item {
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: #0e1626;
    font-size: 12px;
  }
  .step-card {
    display: block;
    width: 100%;
    text-align: left;
    color: var(--text);
    cursor: pointer;
    transition: border-color .15s ease, background .15s ease;
  }
  .step-card:hover { border-color: var(--accent); }
  .step-card.active { border-color: var(--accent); background: var(--accent-soft); }
  .step-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .chunk-tag {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: #93c5fd;
    background: #121a2c;
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 1px 5px;
  }
  .viz-series-btn { cursor: pointer; outline: none; }
  .viz-series-btn:hover rect.bar-fill, .viz-series-btn.active rect.bar-fill { stroke: #93c5fd; stroke-width: 1.5; }
  .viz-series-btn:focus-visible rect.bar-fill { stroke: #f8fafc; stroke-width: 2; }
  .prov-panel {
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
    font-size: 12px;
  }
  .prov-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 6px; }
  @media (max-width: 640px) { .prov-grid { grid-template-columns: 1fr; } }
  .prov-kv { background: var(--surface); border: 1px solid var(--border); border-radius: 5px; padding: 6px 8px; }
  .prov-k { font-size: 10.5px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .prov-v { font-size: 12px; color: var(--text); margin-top: 2px; word-break: break-word; }
  .prov-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #bfdbfe; }
  .prov-assumptions { margin: 4px 0 0; padding-left: 16px; color: #cbd5e1; font-size: 11.5px; }
  .list-item strong { color: #f1f5f9; }
  .list-item-meta { color: var(--muted); font-size: 11.5px; margin-top: 2px; }
  .q-tabs { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 8px; }
  .view-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .view-tab {
    flex: 1 1 120px;
    min-height: 32px;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: border-color .15s ease, background .15s ease, color .15s ease;
  }
  .view-tab:hover { color: var(--text); border-color: var(--border); background: var(--surface-2); }
  .view-tab.active { border-color: var(--accent); background: var(--accent-soft); color: #dbeafe; }
  .sync-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 6px;
    font-size: 11.5px;
    color: var(--muted);
  }
  .sync-strip strong { color: #dbeafe; }
  .sync-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: #93c5fd;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
  }
  .kg-wrap {
    margin-bottom: 10px;
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px;
  }
  .kg-node { cursor: pointer; outline: none; }
  .kg-node rect { transition: stroke .15s ease, fill .15s ease; }
  .kg-node:hover rect { stroke: #60a5fa; }
  .kg-node.active rect { stroke: #3b82f6; stroke-width: 2; fill: rgba(59, 130, 246, 0.24); }
  .explainer-card {
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: #0e1626;
    transition: border-color .15s ease, background .15s ease;
  }
  .explainer-card.active { border-color: var(--accent); background: var(--accent-soft); }
  .explainer-span-btn {
    display: block;
    width: 100%;
    text-align: left;
    background: transparent;
    border: 0;
    padding: 0;
    color: var(--text);
    cursor: pointer;
    font-size: 12.5px;
  }
  .analogy-box {
    margin-top: 8px;
    padding: 7px 10px;
    border-left: 3px solid var(--accent);
    background: rgba(59, 130, 246, 0.08);
    border-radius: 0 5px 5px 0;
    font-size: 12px;
    color: #cbd5e1;
  }
  .micro-check {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px dashed var(--border);
  }
  .micro-opts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .micro-opt {
    padding: 5px 9px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-size: 11.5px;
    cursor: pointer;
  }
  .micro-opt:hover { border-color: var(--accent); }
  .micro-opt.ok { border-color: rgba(34, 197, 94, 0.65); background: rgba(34, 197, 94, 0.14); color: #bbf7d0; }
  .micro-opt.err { border-color: rgba(239, 68, 68, 0.65); background: rgba(239, 68, 68, 0.14); color: #fecaca; }
  .timeline-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }
  .timeline-rail {
    display: flex;
    gap: 6px;
    margin-bottom: 10px;
    flex-wrap: wrap;
  }
  .tl-dot {
    flex: 1 1 80px;
    text-align: left;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }
  .tl-dot.done { border-color: rgba(34, 197, 94, 0.45); color: #bbf7d0; }
  .tl-dot.active { border-color: var(--accent); background: var(--accent-soft); color: #dbeafe; }
  .tl-focus {
    padding: 10px 12px;
    border-radius: 7px;
    border: 1px solid rgba(59, 130, 246, 0.45);
    background: rgba(59, 130, 246, 0.08);
    margin-bottom: 10px;
  }
  .trace-card {
    padding: 11px 12px;
    border-radius: 8px;
    border: 1px solid rgba(59, 130, 246, 0.35);
    background: #0e1626;
    margin-bottom: 10px;
  }
  .trace-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
  .trace-scrubber-row { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
  .trace-scrubber-row input[type="range"] { flex: 1; accent-color: var(--accent); cursor: pointer; }
  .trace-badge {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(59, 130, 246, 0.45);
    background: var(--accent-soft);
    color: #dbeafe;
    white-space: nowrap;
  }
  .trace-speed {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 6px;
    font-size: 11px;
    cursor: pointer;
  }
  .trace-bars { display: flex; flex-direction: column; gap: 5px; margin: 8px 0; }
  .trace-bar-row { display: grid; grid-template-columns: 118px 1fr 64px; gap: 8px; align-items: center; font-size: 11px; }
  .trace-bar-label { color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .trace-bar-track { height: 10px; border-radius: 999px; background: #1e293b; overflow: hidden; position: relative; }
  .trace-bar-fill { height: 100%; border-radius: 999px; background: #3b82f6; }
  .trace-bar-fill.highlight { background: #22c55e; }
  .trace-bar-fill.neg { background: #f59e0b; }
  .trace-bar-val { text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #dbeafe; font-variant-numeric: tabular-nums; }
  .trace-state-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(112px, 1fr)); gap: 6px; margin-bottom: 8px; }
  .trace-kv { padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface); }
  .trace-kv-k { font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .trace-kv-v { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #e2e8f0; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .trace-diff-row { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; }
  .trace-diff-chip {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    padding: 2px 7px;
    border-radius: 5px;
    border: 1px solid rgba(34, 197, 94, 0.4);
    background: rgba(34, 197, 94, 0.08);
    color: #bbf7d0;
  }
  .trace-diff-chip.neg { border-color: rgba(245, 158, 11, 0.45); background: rgba(245, 158, 11, 0.08); color: #fde68a; }
  .slide-deck {
    padding: 14px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: #0e1626;
  }
  .slide-bullets { margin: 8px 0 10px; padding-left: 18px; color: #cbd5e1; font-size: 12.5px; }
  .slide-bullets li { margin-bottom: 4px; }
  .narration-box {
    margin-top: 10px;
    padding: 9px 11px;
    border-radius: 6px;
    border: 1px solid rgba(148, 163, 184, 0.35);
    background: var(--surface);
    color: #cbd5e1;
    font-size: 12px;
    line-height: 1.5;
  }
  .slide-nav { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }
  .gg-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
  @media (max-width: 640px) { .gg-grid { grid-template-columns: 1fr; } }
  .gg-card {
    padding: 9px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: #0e1626;
    font-size: 12px;
  }
  .gg-card.glows { border-color: rgba(34, 197, 94, 0.5); }
  .gg-card.grows { border-color: rgba(245, 158, 11, 0.5); }
  .gg-card ul { margin: 5px 0 0; padding-left: 16px; color: #cbd5e1; }
  .q-tab-matched { border-color: rgba(59, 130, 246, 0.75); }
  .malleable-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    padding: 8px 10px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .malleable-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .malleable-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    white-space: nowrap;
  }
  .malleable-seg {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .malleable-btn {
    padding: 4px 8px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: background .15s ease, color .15s ease;
  }
  .malleable-btn:hover { color: var(--text); }
  .malleable-btn.active { background: var(--accent-soft); color: #dbeafe; }
  .malleable-btn:focus-visible, .malleable-select:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .malleable-select {
    background: #0e1626;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 8px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .malleable-status {
    margin-left: auto;
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .scaffold-note {
    margin: 6px 0 8px;
    padding: 7px 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: #0e1626;
    font-size: 12px;
    color: #cbd5e1;
  }
  .adapt-note {
    margin-top: 4px;
    font-size: 11.5px;
    color: #93c5fd;
  }
  .ledger-panel {
    background: #0e1626;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 9px 11px;
  }
  .ledger-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 7px;
  }
  .ledger-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
    gap: 6px;
  }
  .ledger-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    text-align: left;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    font-size: 11.5px;
    transition: border-color .15s ease, background .15s ease;
  }
  .ledger-item:hover { border-color: var(--accent); }
  .ledger-item.active { border-color: var(--accent); background: var(--accent-soft); }
  .ledger-swatch {
    width: 10px;
    height: 10px;
    border-radius: 2px;
    flex-shrink: 0;
    margin-top: 3px;
  }
  .ledger-sym {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-weight: 700;
    color: #f8fafc;
  }
  .ledger-units {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: var(--muted);
  }
  .ledger-meaning {
    font-size: 11px;
    color: #cbd5e1;
    margin-top: 2px;
    line-height: 1.35;
  }
  .sym-inline-tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: #cbd5e1;
  }
  .sym-dot {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    display: inline-block;
    flex-shrink: 0;
  }
  .scaffold-ladder {
    margin: 8px 0 10px;
    padding: 9px 10px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: #0e1626;
  }
  .scaffold-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 6px;
    margin-bottom: 6px;
    font-size: 12px;
  }
  .scaffold-steps {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 5px;
    margin-bottom: 7px;
  }
  @media (max-width: 640px) { .scaffold-steps { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .scaffold-tier-cell {
    padding: 4px 7px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--surface);
    font-size: 10.5px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .scaffold-tier-cell.done { border-color: rgba(34, 197, 94, 0.45); color: #bbf7d0; }
  .scaffold-tier-cell.active { border-color: var(--accent); background: var(--accent-soft); color: #dbeafe; font-weight: 600; }
  .scaffold-meta-line {
    font-size: 11px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    margin-bottom: 5px;
  }
  .scaffold-prompt-box {
    font-size: 12px;
    color: #fde68a;
    background: rgba(245, 158, 11, 0.08);
    border: 1px solid rgba(245, 158, 11, 0.35);
    border-radius: 5px;
    padding: 6px 9px;
  }
  .scaffold-prompt-box.revealed {
    color: #bbf7d0;
    background: rgba(34, 197, 94, 0.09);
    border-color: rgba(34, 197, 94, 0.4);
  }
  @media (max-width: 640px) {
    .malleable-strip { flex-direction: column; align-items: stretch; gap: 8px; }
    .malleable-group { justify-content: space-between; }
    .malleable-status { margin-left: 0; text-align: right; }
  }
  .view-pane.hidden { display: none !important; }
</style>
</head>
<body class="${visualOverrides.wrapTextCss ? 'rav-wrap' : ''}">
<div class="shell" id="appRoot">
  <div class="head">
    <div>
      <h1 id="artTitle">${title}</h1>
      <div class="meta-line" id="artMeta">${escapeHtmlSafe(plannedArtifact.subject)} &middot; ${escapeHtmlSafe(plannedArtifact.topic)} &middot; ${escapeHtmlSafe(plannedArtifact.uri)}</div>
    </div>
    <div class="meta-line" id="artMime">text/html;profile=mcp-app &middot; v${Number(plannedArtifact.version || 1)}</div>
  </div>
  <div class="meta-line" id="artDesc">${escapeHtmlSafe(plannedArtifact.description)}</div>

  <div class="malleable-strip" id="malleableStrip" role="region" aria-label="Malleable prompting controls">
    <div class="malleable-group">
      <span class="malleable-label" id="malDepthLbl">Depth</span>
      <div class="malleable-seg" role="group" aria-labelledby="malDepthLbl" id="malDepthGroup">
        <button type="button" class="malleable-btn" data-mal-key="depth" data-mal-val="intuition" aria-pressed="false">Intuition</button>
        <button type="button" class="malleable-btn" data-mal-key="depth" data-mal-val="balanced" aria-pressed="true">Balanced</button>
        <button type="button" class="malleable-btn" data-mal-key="depth" data-mal-val="rigorous" aria-pressed="false">Rigorous</button>
      </div>
    </div>
    <div class="malleable-group">
      <span class="malleable-label" id="malAbsLbl">Abstraction</span>
      <div class="malleable-seg" role="group" aria-labelledby="malAbsLbl" id="malAbsGroup">
        <button type="button" class="malleable-btn" data-mal-key="abstraction" data-mal-val="analogy" aria-pressed="true">Analogy</button>
        <button type="button" class="malleable-btn" data-mal-key="abstraction" data-mal-val="balanced" aria-pressed="false">Balanced</button>
        <button type="button" class="malleable-btn" data-mal-key="abstraction" data-mal-val="formal" aria-pressed="false">Formal</button>
      </div>
    </div>
    <div class="malleable-group">
      <span class="malleable-label" id="malScafLbl">Scaffold</span>
      <div class="malleable-seg" role="group" aria-labelledby="malScafLbl" id="malScafGroup">
        <button type="button" class="malleable-btn" data-mal-key="scaffoldLevel" data-mal-val="worked_example" aria-pressed="false">Worked</button>
        <button type="button" class="malleable-btn" data-mal-key="scaffoldLevel" data-mal-val="hint_only" aria-pressed="true">Hint-Only</button>
        <button type="button" class="malleable-btn" data-mal-key="scaffoldLevel" data-mal-val="cold_recall" aria-pressed="false">Cold Recall</button>
      </div>
    </div>
    <div class="malleable-group">
      <label class="malleable-label" for="malDomainSel">Analogy Domain</label>
      <select class="malleable-select" id="malDomainSel" aria-label="Analogy domain">
        <option value="everyday">Everyday</option>
        <option value="finance">Finance</option>
        <option value="cooking">Cooking</option>
        <option value="sports">Sports</option>
        <option value="music">Music</option>
        <option value="software">Software</option>
      </select>
    </div>
    <span class="malleable-status" id="malStatus" role="status" aria-live="polite">v${Number(plannedArtifact.version || 1)}</span>
  </div>

  <div class="view-bar" role="tablist" aria-label="Synchronized study representations">
    <button type="button" class="view-tab" id="viewTabExplainer" data-view="explainer" role="tab" aria-selected="false">Immersive Explainer</button>
    <button type="button" class="view-tab active" id="viewTabMap" data-view="map" role="tab" aria-selected="true">Concept Map</button>
    <button type="button" class="view-tab" id="viewTabTimeline" data-view="timeline" role="tab" aria-selected="false">Step Timeline</button>
    <button type="button" class="view-tab" id="viewTabSlides" data-view="slides" role="tab" aria-selected="false">Summary Slides</button>
    <button type="button" class="view-tab" id="viewTabQuiz" data-view="quiz" role="tab" aria-selected="false">Formative Quiz</button>
  </div>

  <section class="ledger-panel" id="symbolLedgerPanel" aria-label="Pedagogy-first Symbol Ledger">
    <div class="ledger-head">
      <strong style="font-size:12px;">Symbol Ledger (Notation &amp; Color Contract)</strong>
      <span class="meta-line" id="ledgerMetaLine">Planned before render · ${consistency.coveragePct}% coverage</span>
    </div>
    <div class="ledger-grid" id="symbolLedgerGrid"></div>
  </section>

  <div class="sync-strip" id="syncAnchorBar" aria-live="polite">
    <div>Synced across views: <strong id="syncConceptLabel"></strong></div>
    <div style="display:flex;flex-wrap:wrap;gap:5px;" id="syncBadges"></div>
  </div>

  <section class="panel view-pane hidden" id="viewExplainer" role="tabpanel" aria-labelledby="viewTabExplainer">
    <h2 class="panel-title">Immersive Explainer (analogies &amp; inline micro-checks &middot; click any passage to sync across views)</h2>
    <div class="list-stack" id="explainerList"></div>
  </section>

  <div class="view-pane" id="viewMap" role="tabpanel" aria-labelledby="viewTabMap">
    <div class="grid">
      <section class="panel" aria-label="Concept nodes">
        <h2 class="panel-title">Concept Map &amp; Knowledge Graph (click to emit node_clicked + provenance)</h2>
        <div class="kg-wrap">
          <svg id="conceptGraphSvg" viewBox="0 0 560 ${visualOverrides.svgHeight}" width="100%" height="${visualOverrides.svgHeight}" role="group" aria-label="Interactive concept knowledge graph"></svg>
        </div>
        <div class="node-grid" id="nodeGrid"></div>
        <div class="edge-row" id="edgeRow"></div>
        <div class="node-detail" id="nodeDetail"></div>
      </section>
      <section class="panel" aria-label="Interactive parameters">
        <h2 class="panel-title">Parameters &amp; Series (click a bar to emit series_clicked + provenance)</h2>
        <div id="paramWrap"></div>
        <div class="viz-wrap">
          <svg id="vizSvg" viewBox="0 0 300 ${visualOverrides.chartHeight}" width="100%" height="${visualOverrides.chartHeight}" role="group" aria-label="Parameter outcome comparison chart series"></svg>
          <div class="viz-caption" id="vizCaption"></div>
        </div>
      </section>
    </div>
  </div>

  <section class="panel view-pane hidden" id="viewTimeline" role="tabpanel" aria-labelledby="viewTabTimeline">
    <div class="step-head" style="margin-bottom:8px;">
      <h2 class="panel-title" style="margin:0;">Pre-Computed Execution Trace &amp; Step Timeline</h2>
      <div class="timeline-controls" style="margin:0;">
        <button type="button" class="btn" id="tlPrevBtn">Prev</button>
        <button type="button" class="btn btn-primary" id="tlPlayBtn">Play Trace</button>
        <button type="button" class="btn" id="tlNextBtn">Next</button>
        <button type="button" class="btn" id="traceResetBtn">Reset</button>
        <select id="traceSpeedSel" class="trace-speed" aria-label="Playback speed">
          <option value="0.5">0.5×</option>
          <option value="1" selected>1×</option>
          <option value="2">2×</option>
        </select>
      </div>
    </div>
    <div class="trace-card" id="traceCard" aria-label="Scrubbable execution trace player">
      <div class="trace-head">
        <div>
          <strong id="traceTitle" style="font-size:12.5px;">Execution Trace</strong>
          <span class="chunk-tag" id="traceDomainTag" style="margin-left:6px;"></span>
        </div>
        <span class="trace-badge" id="traceStepBadge">Step 1 / 1</span>
      </div>
      <div class="trace-scrubber-row">
        <label for="traceScrubRange" class="meta-line" style="white-space:nowrap;">Scrub</label>
        <input type="range" id="traceScrubRange" min="0" max="1" step="0.02" value="0" aria-label="Scrub pre-computed execution trace" />
      </div>
      <div class="trace-bars" id="traceBars"></div>
      <div class="trace-state-grid" id="traceStateGrid"></div>
      <div class="trace-diff-row" id="traceDiffRow"></div>
      <div class="list-item-meta" id="traceAnnotation"></div>
      <code class="formula" id="traceFormula" style="display:none;"></code>
    </div>
    <div class="timeline-rail" id="timelineRail" role="group" aria-label="Timeline step selector"></div>
    <div class="tl-focus" id="timelineFocus"></div>
    <div class="subtabs" role="tablist">
      <button type="button" class="tab-btn active" id="tabStepsBtn" role="tab" aria-selected="true">Steps Walkthrough</button>
      <button type="button" class="tab-btn" id="tabSourcesBtn" role="tab" aria-selected="false">Source Refs</button>
    </div>
    <div id="stepsPane" class="list-stack"></div>
    <div id="sourcesPane" class="list-stack" style="display:none;"></div>
  </section>

  <section class="panel view-pane hidden" id="viewSlides" role="tabpanel" aria-labelledby="viewTabSlides">
    <div class="step-head" style="margin-bottom:8px;">
      <h2 class="panel-title" style="margin:0;">Summary Slides &amp; Narration Script</h2>
      <button type="button" class="btn" id="toggleNarrationBtn" aria-pressed="false">Show Narration Script</button>
    </div>
    <div class="q-tabs" id="slideDots"></div>
    <div class="slide-deck" id="slideCard"></div>
    <div class="narration-box" id="slideNarration" style="display:none;"></div>
    <div class="slide-nav">
      <button type="button" class="btn" id="slidePrevBtn">Prev Slide</button>
      <span class="meta-line" id="slideCounter"></span>
      <button type="button" class="btn btn-primary" id="slideNextBtn">Next Slide</button>
    </div>
  </section>

  <section class="panel view-pane hidden" id="viewQuiz" role="tabpanel" aria-labelledby="viewTabQuiz">
    <h2 class="panel-title">Formative Quiz &middot; Glows &amp; Grows &amp; Cognitive Scaffolding Ladder</h2>
    <div class="q-tabs" id="qTabs"></div>
    <div class="meta-line" id="qSyncNote" style="margin-bottom:6px;"></div>
    <div class="scaffold-ladder" id="scaffoldingLadder" aria-label="Symbolic cognitive scaffolding escalation">
      <div class="scaffold-head">
        <strong>Cognitive Scaffolding Escalation</strong>
        <span class="meta-line" id="scaffoldStageLabel">Cold Probe · Answer withheld</span>
      </div>
      <div class="scaffold-steps" id="scaffoldTierRail"></div>
      <div class="scaffold-meta-line" id="scaffoldStateMeta">Attempts: 0 · Hint Tier: 0/4 · Misconception: None recorded</div>
      <div class="scaffold-prompt-box" id="scaffoldPromptBox"></div>
    </div>
    <div class="scaffold-note" id="qScaffoldNote" style="display:none;"></div>
    <div id="qPrompt" style="font-weight:600;"></div>
    <div class="options" id="qOptions"></div>
    <div class="actions">
      <button type="button" class="btn btn-primary" id="submitAnswerBtn">Submit Answer</button>
      <button type="button" class="btn" id="requestHintBtn">Request Hint</button>
      <span class="stats-line" id="statsLine"></span>
    </div>
    <div id="hintBox" class="feedback hint" style="display:none;"></div>
    <div id="gradeBox" class="feedback" style="display:none;"></div>
    <div class="gg-grid" id="glowsGrowsGrid" style="display:none;">
      <div class="gg-card glows">
        <strong style="color:#86efac;">Glows (Strengths)</strong>
        <ul id="glowsList"></ul>
      </div>
      <div class="gg-card grows">
        <strong style="color:#fde68a;">Grows (Targeted Gaps)</strong>
        <ul id="growsList"></ul>
      </div>
    </div>
  </section>

  <section class="prov-panel" id="provenancePanel" aria-label="Embedded LLM-native provenance context">
    <div class="step-head">
      <strong>Embedded Provenance (LLM-Native MCP Context)</strong>
      <span class="chunk-tag" id="provChunkTag"></span>
    </div>
    <div class="meta-line" id="provTargetLine"></div>
    <div class="prov-grid">
      <div class="prov-kv">
        <div class="prov-k">Formula &amp; Derivation</div>
        <div class="prov-v prov-mono" id="provFormula"></div>
        <div class="list-item-meta" id="provDerivation"></div>
      </div>
      <div class="prov-kv">
        <div class="prov-k">Live Data Slice</div>
        <div class="prov-v prov-mono" id="provDataSlice"></div>
      </div>
    </div>
    <div class="prov-kv" style="margin-top:8px;">
      <div class="prov-k">Assumptions &amp; Source Excerpt</div>
      <ul class="prov-assumptions" id="provAssumptions"></ul>
      <div class="list-item-meta" id="provExcerpt" style="margin-top:4px;"></div>
    </div>
  </section>
</div>
<script>
(function(){
  var NONCE = ${JSON.stringify(safeNonce)};
  var ARTIFACT = ${safeArtifactJson};
  var selectedOptionId = (ARTIFACT.state && ARTIFACT.state.lastAnswerOptionId) || "";
  var reqCounter = 0;

  function sendRpc(method, params) {
    reqCounter += 1;
    var reqId = "ui_" + reqCounter + "_" + Date.now().toString(36);
    var p = params && typeof params === "object" ? Object.assign({}, params) : {};
    p._meta = { bridgeNonce: NONCE };
    var envelope = { jsonrpc: "2.0", id: reqId, method: method, params: p };
    try {
      window.parent.postMessage(envelope, "*");
    } catch (e) {}
    return reqId;
  }

  function emitEvent(eventType, payload) {
    return sendRpc("ui/event", {
      artifactId: ARTIFACT.id,
      resourceUri: ARTIFACT.uri,
      eventType: eventType,
      payload: payload || {}
    });
  }

  function reportHeight() {
    var h = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0);
    if (h > 0) sendRpc("ui/resize", { height: h });
  }

  window.__MCP_UI_BRIDGE__ = {
    nonce: NONCE,
    artifactId: ARTIFACT.id,
    resourceUri: ARTIFACT.uri,
    emitEvent: emitEvent,
    reportHeight: reportHeight
  };

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  var activeTab = "steps";
  var activeView = (ARTIFACT.state && ARTIFACT.state.activeView) || "map";
  var activeSlideIdx = (ARTIFACT.state && Number(ARTIFACT.state.activeSlideIndex)) || 0;
  var activeQIdx = (ARTIFACT.state && Number(ARTIFACT.state.activeQuestionIndex)) || 0;
  var showNarration = false;
  var microAnswers = {};
  var playTimer = null;
  var traceRafId = null;
  var tracePlayLastTs = 0;
  var tracePos = (ARTIFACT.state && Number(ARTIFACT.state.activeTraceStep)) || 0;
  var traceSpeed = 1;

  function getConcepts() {
    return Array.isArray(ARTIFACT.concepts) && ARTIFACT.concepts.length ? ARTIFACT.concepts : (ARTIFACT.nodes || []);
  }
  function getSteps() {
    return Array.isArray(ARTIFACT.steps) ? ARTIFACT.steps : [];
  }
  function getTrace() {
    return ARTIFACT.trace && Array.isArray(ARTIFACT.trace.snapshots) && ARTIFACT.trace.snapshots.length
      ? ARTIFACT.trace
      : null;
  }
  function getTraceSnapshots() {
    var tr = getTrace();
    return tr ? tr.snapshots : [];
  }
  function getExplainers() {
    return Array.isArray(ARTIFACT.explainerSegments) ? ARTIFACT.explainerSegments : [];
  }
  function getSlides() {
    return Array.isArray(ARTIFACT.slides) ? ARTIFACT.slides : [];
  }
  function getQuestions() {
    return Array.isArray(ARTIFACT.questions) && ARTIFACT.questions.length ? ARTIFACT.questions : [ARTIFACT.question];
  }
  function getActiveQuestion() {
    var qs = getQuestions();
    if (activeQIdx >= qs.length) activeQIdx = 0;
    return qs[activeQIdx] || qs[0];
  }
  function stopTracePlayer() {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
    }
    if (traceRafId) {
      cancelAnimationFrame(traceRafId);
      traceRafId = null;
    }
    tracePlayLastTs = 0;
    var btn = document.getElementById("tlPlayBtn");
    if (btn) btn.textContent = "Play Trace";
  }
  function syncByConcept(conceptId, explicitStepId) {
    var concepts = getConcepts();
    var steps = getSteps();
    var slides = getSlides();
    var qs = getQuestions();
    var targetId = conceptId || (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id) || "";
    ARTIFACT.state.selectedNodeId = targetId;
    if (explicitStepId) {
      ARTIFACT.state.selectedStepId = explicitStepId;
    } else {
      var st = steps.find(function(s) { return s.conceptId === targetId; });
      if (st) ARTIFACT.state.selectedStepId = st.id;
    }
    var sIdx = slides.findIndex(function(sl) { return sl.conceptId === targetId; });
    if (sIdx >= 0) {
      activeSlideIdx = sIdx;
      ARTIFACT.state.activeSlideIndex = sIdx;
    }
    var qIdx = qs.findIndex(function(q) { return q.conceptId === targetId; });
    if (qIdx >= 0) {
      activeQIdx = qIdx;
      ARTIFACT.state.activeQuestionIndex = qIdx;
    }
  }

  function getMalleableControls() {
    var mc = ARTIFACT.malleableControls || {};
    return {
      depth: mc.depth || "balanced",
      abstraction: mc.abstraction || "analogy",
      scaffoldLevel: mc.scaffoldLevel || "hint_only",
      analogyDomain: mc.analogyDomain || "everyday"
    };
  }

  function renderMalleableStrip(statusText) {
    var mc = getMalleableControls();
    var btns = document.querySelectorAll("[data-mal-key]");
    btns.forEach(function(btn) {
      var k = btn.getAttribute("data-mal-key");
      var v = btn.getAttribute("data-mal-val");
      var isAct = mc[k] === v;
      if (isAct) btn.classList.add("active");
      else btn.classList.remove("active");
      btn.setAttribute("aria-pressed", String(isAct));
    });
    var sel = document.getElementById("malDomainSel");
    if (sel && sel.value !== mc.analogyDomain) sel.value = mc.analogyDomain;
    var stEl = document.getElementById("malStatus");
    if (stEl) stEl.textContent = statusText || ("Spec v" + Number(ARTIFACT.version || 1));
  }

  function renderHeader() {
    var titleEl = document.getElementById("artTitle");
    var metaEl = document.getElementById("artMeta");
    var mimeEl = document.getElementById("artMime");
    var descEl = document.getElementById("artDesc");
    if (titleEl) titleEl.textContent = ARTIFACT.title || "";
    if (metaEl) metaEl.textContent = (ARTIFACT.subject || "") + " · " + (ARTIFACT.topic || "") + " · " + (ARTIFACT.uri || "");
    if (mimeEl) mimeEl.textContent = "text/html;profile=mcp-app · v" + Number(ARTIFACT.version || 1);
    if (descEl) descEl.textContent = ARTIFACT.description || "";
    renderMalleableStrip();
  }



  function buildLiveDataSlice(seriesId) {
    var p = (ARTIFACT.state && ARTIFACT.state.parameters) || {};
    if (typeof p.markupPct === "number" || typeof p.discountPct === "number") {
      var r = Number(p.markupPct || 0);
      var d = Number(p.discountPct || 0);
      var afterRise = Number((100 * (1 + r / 100)).toFixed(2));
      var finalVal = Number((afterRise * (1 - d / 100)).toFixed(2));
      var netPct = Number((finalVal - 100).toFixed(2));
      var crossTerm = Number(((-r * d) / 100).toFixed(2));
      var slice = {
        B_0: 100,
        markupPct: r,
        discountPct: d,
        B_1_afterMarkup: afterRise,
        B_2_final: finalVal,
        netPct: netPct,
        crossTermPct: crossTerm
      };
      if (seriesId === "series-base") slice.focusedValue = 100;
      else if (seriesId === "series-rise") slice.focusedValue = afterRise;
      else if (seriesId === "series-drop") slice.focusedValue = finalVal;
      return slice;
    }
    var keys = Object.keys(p);
    var kKey = keys[0] || "scale";
    var bKey = keys[1] || "offset";
    var k = keys.length ? Number(p[kKey] || 1) : 1;
    var b = keys.length > 1 ? Number(p[bKey] || 0) : 0;
    var scaled = Number((10 * k).toFixed(2));
    var out = Number((scaled + b).toFixed(2));
    var gen = { x: 10, scaled_kx: scaled, output: out };
    gen[kKey] = k;
    if (keys.length > 1) gen[bKey] = b;
    if (seriesId === "series-base") gen.focusedValue = 10;
    else if (seriesId === "series-rise") gen.focusedValue = scaled;
    else if (seriesId === "series-drop") gen.focusedValue = out;
    return gen;
  }

  function cloneProvWithLiveSlice(prov, seriesId) {
    if (!prov || typeof prov !== "object") return null;
    var copy = Object.assign({}, prov);
    var baseSlice = prov.dataSlice && typeof prov.dataSlice === "object" ? prov.dataSlice : {};
    copy.dataSlice = Object.assign({}, baseSlice, buildLiveDataSlice(seriesId || (prov.entityType === "series" ? prov.entityId : "")));
    copy.assumptions = Array.isArray(prov.assumptions) ? prov.assumptions.slice() : [];
    return copy;
  }

  function getActiveProvenance() {
    if (ARTIFACT.state && ARTIFACT.state.activeProvenance && ARTIFACT.state.activeProvenance.sourceChunkId) {
      return cloneProvWithLiveSlice(ARTIFACT.state.activeProvenance);
    }
    var concepts = getConcepts();
    var activeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id);
    var match = concepts.find(function(c) { return c.id === activeId; }) || concepts[0];
    return match && match.provenance ? cloneProvWithLiveSlice(match.provenance) : null;
  }

  function renderProvenancePanel(explicitProv) {
    var prov = explicitProv ? cloneProvWithLiveSlice(explicitProv) : getActiveProvenance();
    var chunkEl = document.getElementById("provChunkTag");
    var targetEl = document.getElementById("provTargetLine");
    var formulaEl = document.getElementById("provFormula");
    var derivEl = document.getElementById("provDerivation");
    var sliceEl = document.getElementById("provDataSlice");
    var assumpEl = document.getElementById("provAssumptions");
    var excerptEl = document.getElementById("provExcerpt");
    if (!chunkEl || !targetEl) return;
    if (!prov) {
      chunkEl.textContent = "unanchored";
      targetEl.textContent = "Click any node, chart bar, or step card to inspect embedded provenance.";
      return;
    }
    chunkEl.textContent = "chunk:" + prov.sourceChunkId;
    targetEl.textContent = prov.entityType + ":" + prov.entityId + (prov.sourceLocation ? " · " + prov.sourceLocation : "") + (prov.sourceTitle ? " · " + prov.sourceTitle : "");
    formulaEl.textContent = prov.formula || "—";
    derivEl.textContent = prov.derivation || "";
    sliceEl.textContent = JSON.stringify(prov.dataSlice || {});
    assumpEl.textContent = "";
    var list = Array.isArray(prov.assumptions) && prov.assumptions.length ? prov.assumptions : ["Standard model assumptions apply"];
    list.forEach(function(item) {
      assumpEl.appendChild(el("li", "", item));
    });
    excerptEl.textContent = prov.sourceExcerpt ? "Source: " + prov.sourceExcerpt : "";
  }

  function renderSyncStrip() {
    var conceptLbl = document.getElementById("syncConceptLabel");
    var badgesEl = document.getElementById("syncBadges");
    if (!conceptLbl || !badgesEl) return;
    var concepts = getConcepts();
    var steps = getSteps();
    var slides = getSlides();
    var qs = getQuestions();
    var activeNodeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id);
    var activeNode = concepts.find(function(c) { return c.id === activeNodeId; }) || concepts[0];
    var activeStepId = (ARTIFACT.state && ARTIFACT.state.selectedStepId) || (steps[0] && steps[0].id);
    var activeStepIdx = Math.max(0, steps.findIndex(function(s) { return s.id === activeStepId; }));
    var activeStep = steps[activeStepIdx] || steps[0];
    conceptLbl.textContent = activeNode ? activeNode.label : "Overview";
    badgesEl.textContent = "";
    if (activeStep) badgesEl.appendChild(el("span", "sync-badge", "Step " + (activeStep.order || activeStepIdx + 1)));
    if (slides.length) badgesEl.appendChild(el("span", "sync-badge", "Slide " + (Math.min(slides.length - 1, activeSlideIdx) + 1) + "/" + slides.length));
    if (qs.length) badgesEl.appendChild(el("span", "sync-badge", "Q" + (Math.min(qs.length - 1, activeQIdx) + 1)));
    if (activeNode && activeNode.provenance && activeNode.provenance.sourceChunkId) {
      badgesEl.appendChild(el("span", "sync-badge", "chunk:" + activeNode.provenance.sourceChunkId));
    }
  }

  function renderViewTabs() {
    var views = ["explainer", "map", "timeline", "slides", "quiz"];
    if (views.indexOf(activeView) < 0) activeView = "map";
    var tabIds = { explainer: "viewTabExplainer", map: "viewTabMap", timeline: "viewTabTimeline", slides: "viewTabSlides", quiz: "viewTabQuiz" };
    var paneIds = { explainer: "viewExplainer", map: "viewMap", timeline: "viewTimeline", slides: "viewSlides", quiz: "viewQuiz" };
    views.forEach(function(v) {
      var tb = document.getElementById(tabIds[v]);
      var pn = document.getElementById(paneIds[v]);
      var isAct = v === activeView;
      if (tb) {
        tb.className = "view-tab" + (isAct ? " active" : "");
        tb.setAttribute("aria-selected", String(isAct));
      }
      if (pn) {
        if (isAct) pn.classList.remove("hidden");
        else pn.classList.add("hidden");
      }
    });
  }

  function getSymbolLedger() {
    return Array.isArray(ARTIFACT.symbolLedger) ? ARTIFACT.symbolLedger : [];
  }

  function findLedgerEntryForConcept(concept) {
    if (!concept) return null;
    var ledger = getSymbolLedger();
    return (
      ledger.find(function(e) { return e.conceptId && e.conceptId === concept.id; }) ||
      (concept.symbol ? ledger.find(function(e) { return e.symbol === concept.symbol; }) : null) ||
      null
    );
  }

  function findLedgerEntryForSeries(seriesId) {
    var ledger = getSymbolLedger();
    return ledger.find(function(e) { return e.seriesId && e.seriesId === seriesId; }) || null;
  }

  function renderSymbolLedger() {
    var gridEl = document.getElementById("symbolLedgerGrid");
    var metaEl = document.getElementById("ledgerMetaLine");
    if (!gridEl) return;
    gridEl.textContent = "";
    var ledger = getSymbolLedger();
    var plan = ARTIFACT.pedagogyPlan || {};
    var activeNodeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || "";
    var activeSeriesId = (ARTIFACT.state && ARTIFACT.state.selectedSeriesId) || "";
    if (metaEl) {
      metaEl.textContent = plan.notationRule || ("Locked notation · " + ledger.length + " symbols registered");
    }
    ledger.forEach(function(entry) {
      var isAct =
        (entry.conceptId && entry.conceptId === activeNodeId) ||
        (entry.seriesId && entry.seriesId === activeSeriesId);
      var btn = el("button", "ledger-item" + (isAct ? " active" : ""));
      btn.type = "button";
      btn.setAttribute("data-symbol-id", entry.id);
      btn.setAttribute("data-symbol", entry.symbol);
      var sw = el("span", "ledger-swatch");
      sw.style.background = entry.colorHex || "#3b82f6";
      btn.appendChild(sw);
      var body = el("div");
      var topLine = el("div");
      topLine.appendChild(el("span", "ledger-sym", entry.symbol));
      topLine.appendChild(el("span", "ledger-units", " · " + entry.colorToken + " · " + entry.units));
      body.appendChild(topLine);
      body.appendChild(el("div", "ledger-meaning", entry.meaning));
      btn.appendChild(body);
      btn.addEventListener("click", function() {
        if (entry.conceptId) syncByConcept(entry.conceptId);
        if (entry.seriesId && ARTIFACT.state) ARTIFACT.state.selectedSeriesId = entry.seriesId;
        var concepts = getConcepts();
        var linked = concepts.find(function(c) { return c.id === entry.conceptId; });
        var prov = linked && linked.provenance ? cloneProvWithLiveSlice(linked.provenance) : null;
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("symbol_selected", {
          symbolId: entry.id,
          symbol: entry.symbol,
          colorToken: entry.colorToken,
          units: entry.units,
          conceptId: entry.conceptId || "",
          seriesId: entry.seriesId || "",
          provenance: prov
        });
      });
      gridEl.appendChild(btn);
    });
  }

  function renderConceptGraph() {
    var svg = document.getElementById("conceptGraphSvg");
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var ns = "http://www.w3.org/2000/svg";
    var concepts = getConcepts();
    var edges = Array.isArray(ARTIFACT.edges) ? ARTIFACT.edges : [];
    var activeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id);
    if (!concepts.length) return;

    var defs = document.createElementNS(ns, "defs");
    function addMarker(id, fill) {
      var marker = document.createElementNS(ns, "marker");
      marker.setAttribute("id", id);
      marker.setAttribute("viewBox", "0 0 10 10");
      marker.setAttribute("refX", "8");
      marker.setAttribute("refY", "5");
      marker.setAttribute("markerWidth", "6");
      marker.setAttribute("markerHeight", "6");
      marker.setAttribute("orient", "auto-start-reverse");
      var path = document.createElementNS(ns, "path");
      path.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
      path.setAttribute("fill", fill);
      marker.appendChild(path);
      defs.appendChild(marker);
    }
    addMarker("kgArrow", "#64748b");
    addMarker("kgArrowActive", "#60a5fa");
    svg.appendChild(defs);

    var count = concepts.length;
    var vo = ARTIFACT.visualOverrides || {};
    var gapScale = Math.max(1, Number(vo.nodeGapScale || 1));
    var baseSvgH = Math.max(110, Number(vo.svgHeight || 124));
    var compact = Boolean(vo.compactLabels);
    var useMultiRow = count > 4 || gapScale > 1.15 || baseSvgH >= 168;
    var pos = {};
    var finalSvgH = baseSvgH;
    if (useMultiRow) {
      var cols = count <= 4 ? 2 : 3;
      var rows = Math.ceil(count / cols);
      var gapX = Math.round(18 * gapScale);
      var gapY = Math.round(18 * gapScale);
      var nodeW = Math.min(148, Math.floor((524 - (cols - 1) * gapX) / cols));
      var nodeH = 50;
      var rowW = cols * nodeW + (cols - 1) * gapX;
      var startXGrid = Math.max(12, Math.round((560 - rowW) / 2));
      finalSvgH = Math.max(baseSvgH, 16 + rows * (nodeH + gapY));
      concepts.forEach(function(c, i) {
        var r = Math.floor(i / cols);
        var col = i % cols;
        pos[c.id] = { x: startXGrid + col * (nodeW + gapX), y: 12 + r * (nodeH + gapY), w: nodeW, h: nodeH };
      });
    } else {
      var gap = Math.round(22 * gapScale);
      var nodeW = Math.min(120, Math.floor((536 - (count - 1) * gap) / Math.max(1, count)));
      var totalW = count * nodeW + (count - 1) * gap;
      var startX = Math.max(12, Math.round((560 - totalW) / 2));
      concepts.forEach(function(c, i) {
        pos[c.id] = { x: startX + i * (nodeW + gap), y: i % 2 === 0 ? 16 : 58, w: nodeW, h: 48 };
      });
    }
    svg.setAttribute("viewBox", "0 0 560 " + finalSvgH);
    svg.setAttribute("height", String(finalSvgH));

    edges.forEach(function(edge) {
      var s = pos[edge.sourceId];
      var t = pos[edge.targetId];
      if (!s || !t) return;
      var activeEdge = edge.sourceId === activeId || edge.targetId === activeId;
      var line = document.createElementNS(ns, "line");
      if (t.x > s.x + 8) {
        line.setAttribute("x1", String(s.x + s.w));
        line.setAttribute("y1", String(s.y + s.h / 2));
        line.setAttribute("x2", String(t.x - 2));
        line.setAttribute("y2", String(t.y + t.h / 2));
      } else {
        line.setAttribute("x1", String(s.x + s.w / 2));
        line.setAttribute("y1", String(s.y + s.h));
        line.setAttribute("x2", String(t.x + t.w / 2));
        line.setAttribute("y2", String(t.y - 2));
      }
      line.setAttribute("stroke", activeEdge ? "#60a5fa" : "#475569");
      line.setAttribute("stroke-width", activeEdge ? "2" : "1.4");
      line.setAttribute("marker-end", activeEdge ? "url(#kgArrowActive)" : "url(#kgArrow)");
      svg.appendChild(line);
    });

    concepts.forEach(function(n, idx) {
      var p = pos[n.id];
      var ledgerEntry = findLedgerEntryForConcept(n);
      var hexColor = n.colorHex || (ledgerEntry && ledgerEntry.colorHex) || "#3b82f6";
      var symText = n.symbol || (ledgerEntry && ledgerEntry.symbol) || ("N" + (idx + 1));
      var g = document.createElementNS(ns, "g");
      g.setAttribute("class", "kg-node" + (n.id === activeId ? " active" : ""));
      g.setAttribute("role", "button");
      g.setAttribute("tabindex", "0");
      g.setAttribute("aria-label", "Graph node " + n.label + " (" + symText + ")");
      g.setAttribute("data-entity-type", "concept");
      g.setAttribute("data-entity-id", n.id);
      if (n.provenance && n.provenance.sourceChunkId) {
        g.setAttribute("data-source-chunk", n.provenance.sourceChunkId);
      }
      var rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", String(p.x));
      rect.setAttribute("y", String(p.y));
      rect.setAttribute("width", String(p.w));
      rect.setAttribute("height", String(p.h));
      rect.setAttribute("rx", "7");
      rect.setAttribute("fill", "#192338");
      rect.setAttribute("stroke", n.id === activeId ? hexColor : "#334155");
      rect.setAttribute("stroke-width", n.id === activeId ? "2" : "1.2");
      g.appendChild(rect);

      var accentBar = document.createElementNS(ns, "rect");
      accentBar.setAttribute("x", String(p.x + 2));
      accentBar.setAttribute("y", String(p.y + 6));
      accentBar.setAttribute("width", "4");
      accentBar.setAttribute("height", String(p.h - 12));
      accentBar.setAttribute("rx", "2");
      accentBar.setAttribute("fill", hexColor);
      g.appendChild(accentBar);

      var roleLbl = document.createElementNS(ns, "text");
      roleLbl.setAttribute("x", String(p.x + p.w / 2 + 2));
      roleLbl.setAttribute("y", String(p.y + 17));
      roleLbl.setAttribute("text-anchor", "middle");
      roleLbl.setAttribute("fill", hexColor);
      roleLbl.setAttribute("font-size", compact ? "9" : "9.5");
      roleLbl.setAttribute("font-weight", "700");
      roleLbl.textContent = symText + ((compact || p.w < 108) ? (" · #" + (idx + 1)) : (" · NODE " + (idx + 1)));
      g.appendChild(roleLbl);

      var maxChars = compact ? 11 : 15;
      var shortLbl = String(n.label || "").replace(/^Step \d+:\s*/i, "");
      if (shortLbl.length > maxChars) shortLbl = shortLbl.slice(0, maxChars - 1) + "…";
      var txt = document.createElementNS(ns, "text");
      txt.setAttribute("x", String(p.x + p.w / 2 + 2));
      txt.setAttribute("y", String(p.y + 34));
      txt.setAttribute("text-anchor", "middle");
      txt.setAttribute("fill", n.id === activeId ? "#dbeafe" : "#e2e8f0");
      txt.setAttribute("font-size", compact ? "10" : "11");
      txt.setAttribute("font-weight", "600");
      txt.textContent = shortLbl;
      g.appendChild(txt);

      function selectNode() {
        syncByConcept(n.id);
        var prov = cloneProvWithLiveSlice(n.provenance);
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("node_clicked", { nodeId: n.id, label: n.label, provenance: prov });
      }
      g.addEventListener("click", selectNode);
      g.addEventListener("keydown", function(ev) {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selectNode(); }
      });
      svg.appendChild(g);
    });
  }

  function renderExplainer() {
    var listEl = document.getElementById("explainerList");
    if (!listEl) return;
    listEl.textContent = "";
    var segs = getExplainers();
    var activeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || "";
    var concepts = getConcepts();
    segs.forEach(function(seg) {
      var isAct = seg.conceptId === activeId;
      var card = el("div", "explainer-card" + (isAct ? " active" : ""));
      card.setAttribute("data-source-chunk", seg.sourceChunkId || "");
      var spanBtn = el("button", "explainer-span-btn");
      spanBtn.type = "button";
      spanBtn.setAttribute("data-entity-type", "concept");
      spanBtn.setAttribute("data-entity-id", seg.conceptId);
      var head = el("div", "step-head");
      head.appendChild(el("strong", "", seg.heading));
      head.appendChild(el("span", "chunk-tag", seg.sourceChunkId || "chunk"));
      spanBtn.appendChild(head);
      var bodyParts = String(seg.body || "").split(" || ");
      spanBtn.appendChild(el("div", "list-item-meta", bodyParts[0] || ""));
      if (bodyParts.length > 1 && bodyParts[1]) {
        spanBtn.appendChild(el("div", "adapt-note", bodyParts.slice(1).join(" · ")));
      }
      spanBtn.addEventListener("click", function() {
        syncByConcept(seg.conceptId);
        var c = concepts.find(function(x) { return x.id === seg.conceptId; });
        var prov = c && c.provenance ? cloneProvWithLiveSlice(c.provenance) : null;
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("node_clicked", { nodeId: seg.conceptId, label: seg.heading, provenance: prov });
      });
      card.appendChild(spanBtn);
      if (seg.analogy) {
        var isFormalAnchor = seg.analogy.indexOf("Formal anchor") === 0;
        card.appendChild(el("div", "analogy-box", isFormalAnchor ? seg.analogy : ("Analogy: " + seg.analogy)));
      }
      if (seg.microCheckPrompt && Array.isArray(seg.microCheckOptions) && seg.microCheckOptions.length) {
        var mc = el("div", "micro-check");
        mc.appendChild(el("div", "meta-line", seg.microCheckPrompt));
        var optsWrap = el("div", "micro-opts");
        var chosen = microAnswers[seg.id] || "";
        seg.microCheckOptions.forEach(function(opt) {
          var cls = "micro-opt";
          if (chosen === opt.id) cls += opt.id === seg.microCheckAnswerId ? " ok" : " err";
          var ob = el("button", cls, opt.label);
          ob.type = "button";
          ob.addEventListener("click", function() {
            microAnswers[seg.id] = opt.id;
            renderExplainer();
          });
          optsWrap.appendChild(ob);
        });
        mc.appendChild(optsWrap);
        if (chosen) {
          mc.appendChild(el("div", "list-item-meta", chosen === seg.microCheckAnswerId ? "Spot on — anchored to this passage." : "Re-read the analogy above and compare the core formula."));
        }
        card.appendChild(mc);
      }
      listEl.appendChild(card);
    });
  }

  function renderSlides() {
    var dotsEl = document.getElementById("slideDots");
    var cardEl = document.getElementById("slideCard");
    var narrEl = document.getElementById("slideNarration");
    var counterEl = document.getElementById("slideCounter");
    var toggleBtn = document.getElementById("toggleNarrationBtn");
    var slides = getSlides();
    if (!dotsEl || !cardEl) return;
    dotsEl.textContent = "";
    cardEl.textContent = "";
    if (!slides.length) {
      cardEl.appendChild(el("div", "meta-line", "No summary slides available."));
      return;
    }
    if (activeSlideIdx >= slides.length) activeSlideIdx = slides.length - 1;
    if (activeSlideIdx < 0) activeSlideIdx = 0;
    var slide = slides[activeSlideIdx];
    var concepts = getConcepts();
    var matchedConcept = concepts.find(function(c) { return c.id === slide.conceptId; });

    slides.forEach(function(sl, idx) {
      var dot = el("button", "tab-btn" + (idx === activeSlideIdx ? " active" : ""), "Slide " + (idx + 1));
      dot.type = "button";
      dot.addEventListener("click", function() {
        activeSlideIdx = idx;
        syncByConcept(sl.conceptId);
        var c = concepts.find(function(x) { return x.id === sl.conceptId; });
        var prov = c && c.provenance ? cloneProvWithLiveSlice(c.provenance) : null;
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("slide_changed", { slideIndex: idx, slideId: sl.id, conceptId: sl.conceptId, provenance: prov });
      });
      dotsEl.appendChild(dot);
    });

    var head = el("div", "step-head");
    head.appendChild(el("strong", "", slide.title));
    head.appendChild(el("span", "chunk-tag", slide.sourceChunkId || "chunk"));
    cardEl.appendChild(head);
    if (matchedConcept) {
      cardEl.appendChild(el("div", "meta-line", "Synced concept: " + matchedConcept.label));
    }
    var ul = el("ul", "slide-bullets");
    (slide.bullets || []).forEach(function(b) { ul.appendChild(el("li", "", b)); });
    cardEl.appendChild(ul);
    if (slide.keyFormula) cardEl.appendChild(el("code", "formula", slide.keyFormula));
    if (narrEl) {
      narrEl.style.display = showNarration ? "block" : "none";
      narrEl.textContent = "Narration Script: " + String(slide.narrationScript || "").replace(/ \|\| /g, " — ");
    }
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-pressed", String(showNarration));
      toggleBtn.textContent = showNarration ? "Hide Narration Script" : "Show Narration Script";
    }
    if (counterEl) counterEl.textContent = "Slide " + (activeSlideIdx + 1) + " of " + slides.length;
  }

  function renderNodes() {
    renderConceptGraph();
    var grid = document.getElementById("nodeGrid");
    var edgeRow = document.getElementById("edgeRow");
    var detail = document.getElementById("nodeDetail");
    var concepts = getConcepts();
    var edges = Array.isArray(ARTIFACT.edges) ? ARTIFACT.edges : [];
    var labelById = {};
    grid.textContent = "";
    var activeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id);
    var activeNode = concepts[0];
    concepts.forEach(function(n) {
      labelById[n.id] = n.label;
      var ledgerEntry = findLedgerEntryForConcept(n);
      var btn = el("button", "node-btn" + (n.id === activeId ? " active" : ""));
      btn.type = "button";
      btn.setAttribute("data-entity-type", "concept");
      btn.setAttribute("data-entity-id", n.id);
      if (n.provenance && n.provenance.sourceChunkId) {
        btn.setAttribute("data-source-chunk", n.provenance.sourceChunkId);
      }
      var topRow = el("div", "sym-inline-tag");
      var dot = el("span", "sym-dot");
      dot.style.background = n.colorHex || (ledgerEntry && ledgerEntry.colorHex) || "#3b82f6";
      topRow.appendChild(dot);
      topRow.appendChild(el("span", "", (n.symbol || (ledgerEntry && ledgerEntry.symbol) || "") + " · " + (n.units || (ledgerEntry && ledgerEntry.units) || "units")));
      btn.appendChild(topRow);
      btn.appendChild(el("div", "", n.label));
      btn.addEventListener("click", function() {
        syncByConcept(n.id);
        var prov = cloneProvWithLiveSlice(n.provenance);
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("node_clicked", { nodeId: n.id, label: n.label, provenance: prov });
      });
      grid.appendChild(btn);
      if (n.id === activeId) activeNode = n;
    });
    if (edgeRow) {
      edgeRow.textContent = "";
      edges.forEach(function(edge) {
        var txt = (labelById[edge.sourceId] || edge.sourceId) + " -> " + (labelById[edge.targetId] || edge.targetId) + " (" + edge.label + ")";
        edgeRow.appendChild(el("span", "edge-chip", txt));
      });
    }
    detail.textContent = "";
    if (activeNode) {
      detail.appendChild(el("div", "", activeNode.summary));
      if (activeNode.formula) {
        detail.appendChild(el("code", "formula", activeNode.formula));
      }
    }
  }

  function interpolateTraceClient(snaps, rawPos) {
    var maxIdx = Math.max(0, snaps.length - 1);
    var pos = Math.max(0, Math.min(maxIdx, isFinite(rawPos) ? rawPos : 0));
    var fromIdx = Math.floor(pos);
    var toIdx = Math.min(maxIdx, Math.ceil(pos));
    var alpha = fromIdx === toIdx ? 0 : pos - fromIdx;
    var fromSnap = snaps[fromIdx];
    var toSnap = snaps[toIdx];
    var activeSnap = snaps[Math.round(pos)] || fromSnap;
    var bounds = {};
    var numKeys = [];
    var seen = {};
    snaps.forEach(function(sn) {
      var st = sn.state || {};
      Object.keys(st).forEach(function(k) {
        var v = st[k];
        if (typeof v === "number" && isFinite(v)) {
          if (!seen[k]) { seen[k] = true; numKeys.push(k); }
          if (!bounds[k]) bounds[k] = { min: Math.min(0, v), max: Math.max(1, v) };
          else {
            bounds[k].min = Math.min(bounds[k].min, v);
            bounds[k].max = Math.max(bounds[k].max, v);
          }
        }
      });
    });
    var display = {};
    var srcState = activeSnap.state || {};
    Object.keys(srcState).forEach(function(k) { display[k] = srcState[k]; });
    var numeric = {};
    numKeys.forEach(function(k) {
      var a = typeof (fromSnap.state && fromSnap.state[k]) === "number" ? fromSnap.state[k] : 0;
      var b = typeof (toSnap.state && toSnap.state[k]) === "number" ? toSnap.state[k] : a;
      var v = Math.round((a + (b - a) * alpha) * 100) / 100;
      numeric[k] = v;
      display[k] = v;
    });
    return { pos: pos, activeSnap: activeSnap, activeIdx: Math.round(pos), numeric: numeric, display: display, bounds: bounds, numKeys: numKeys };
  }

  function renderTracePlayer() {
    var card = document.getElementById("traceCard");
    if (!card) return;
    var tr = getTrace();
    var snaps = getTraceSnapshots();
    if (!tr || !snaps.length) {
      card.style.display = "none";
      return;
    }
    card.style.display = "block";
    var maxIdx = Math.max(0, snaps.length - 1);
    tracePos = Math.max(0, Math.min(maxIdx, tracePos));
    var frame = interpolateTraceClient(snaps, tracePos);

    var titleEl = document.getElementById("traceTitle");
    var domainEl = document.getElementById("traceDomainTag");
    var badgeEl = document.getElementById("traceStepBadge");
    var rangeEl = document.getElementById("traceScrubRange");
    var barsEl = document.getElementById("traceBars");
    var gridEl = document.getElementById("traceStateGrid");
    var diffEl = document.getElementById("traceDiffRow");
    var annEl = document.getElementById("traceAnnotation");
    var formEl = document.getElementById("traceFormula");

    if (titleEl) titleEl.textContent = tr.title || "Execution Trace";
    if (domainEl) domainEl.textContent = String(tr.domain || "trace").replace(/_/g, " ");
    if (badgeEl) {
      badgeEl.textContent = "Step " + (frame.activeIdx + 1) + " / " + snaps.length + " · t=" + frame.pos.toFixed(2);
    }
    if (rangeEl) {
      rangeEl.max = String(maxIdx);
      rangeEl.value = String(frame.pos);
    }
    if (barsEl) {
      barsEl.textContent = "";
      frame.numKeys.slice(0, 4).forEach(function(k) {
        var val = frame.numeric[k];
        var b = frame.bounds[k] || { min: 0, max: 1 };
        var pct;
        if (b.min < 0) {
          var maxAbs = Math.max(1e-6, Math.abs(b.min), Math.abs(b.max));
          pct = Math.abs(val) < 1e-6 ? 2 : Math.max(3, Math.min(100, (Math.abs(val) / maxAbs) * 100));
        } else {
          var span = Math.max(1e-6, b.max - b.min);
          pct = Math.abs(val - b.min) < 1e-6 ? 2 : Math.max(3, Math.min(100, ((val - b.min) / span) * 100));
        }
        var row = el("div", "trace-bar-row");
        row.appendChild(el("span", "trace-bar-label", k));
        var track = el("div", "trace-bar-track");
        var fillCls = "trace-bar-fill" + (k === frame.activeSnap.highlightKey ? " highlight" : (val < 0 ? " neg" : ""));
        var fill = el("div", fillCls);
        fill.style.width = pct.toFixed(1) + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "trace-bar-val", Number(val).toFixed(2)));
        barsEl.appendChild(row);
      });
    }
    if (gridEl) {
      gridEl.textContent = "";
      Object.keys(frame.display).forEach(function(k) {
        var kv = el("div", "trace-kv");
        kv.appendChild(el("div", "trace-kv-k", k));
        var v = frame.display[k];
        kv.appendChild(el("div", "trace-kv-v", typeof v === "number" ? Number(v).toFixed(2) : String(v)));
        gridEl.appendChild(kv);
      });
    }
    if (diffEl) {
      diffEl.textContent = "";
      (frame.activeSnap.diff || []).forEach(function(d) {
        var neg = typeof d.delta === "number" && d.delta < 0;
        var label = d.key + ": " + (d.before === null ? "∅" : String(d.before)) + " → " + String(d.after);
        if (typeof d.delta === "number") label += " (" + (d.delta >= 0 ? "+" : "") + d.delta + ")";
        diffEl.appendChild(el("span", "trace-diff-chip" + (neg ? " neg" : ""), label));
      });
    }
    if (annEl) annEl.textContent = frame.activeSnap.label + " — " + frame.activeSnap.annotation;
    if (formEl) {
      if (frame.activeSnap.formula) {
        formEl.style.display = "inline-block";
        formEl.textContent = frame.activeSnap.formula;
      } else {
        formEl.style.display = "none";
      }
    }
  }

  function renderStepsAndSources() {
    renderTracePlayer();
    var stepsBtn = document.getElementById("tabStepsBtn");
    var srcBtn = document.getElementById("tabSourcesBtn");
    var stepsPane = document.getElementById("stepsPane");
    var srcPane = document.getElementById("sourcesPane");
    var steps = Array.isArray(ARTIFACT.steps) ? ARTIFACT.steps : [];
    var refs = Array.isArray(ARTIFACT.sourceRefs) ? ARTIFACT.sourceRefs : [];
    var activeStepId = (ARTIFACT.state && ARTIFACT.state.selectedStepId) || (steps[0] && steps[0].id) || "";
    var activeIdx = Math.max(0, steps.findIndex(function(s) { return s.id === activeStepId; }));
    var railEl = document.getElementById("timelineRail");
    var focusEl = document.getElementById("timelineFocus");
    if (railEl) {
      railEl.textContent = "";
      steps.forEach(function(st, idx) {
        var cls = "tl-dot" + (idx < activeIdx ? " done" : "") + (idx === activeIdx ? " active" : "");
        var db = el("button", cls, (st.order || idx + 1) + ". " + st.title);
        db.type = "button";
        db.addEventListener("click", function() {
          stopTracePlayer();
          syncByConcept(st.conceptId || "", st.id);
          var prov = cloneProvWithLiveSlice(st.provenance);
          if (prov) ARTIFACT.state.activeProvenance = prov;
          renderAll();
          emitEvent("step_clicked", { stepId: st.id, order: st.order || idx + 1, title: st.title, conceptId: st.conceptId || "", provenance: prov });
        });
        railEl.appendChild(db);
      });
    }
    if (focusEl && steps[activeIdx]) {
      var cur = steps[activeIdx];
      focusEl.textContent = "";
      var fh = el("div", "step-head");
      fh.appendChild(el("strong", "", "Trace Step " + (cur.order || activeIdx + 1) + " of " + steps.length + " · " + cur.title));
      if (cur.provenance && cur.provenance.sourceChunkId) fh.appendChild(el("span", "chunk-tag", cur.provenance.sourceChunkId));
      focusEl.appendChild(fh);
      var curParts = String(cur.detail || "").split(" || ");
      focusEl.appendChild(el("div", "list-item-meta", curParts[0] || ""));
      if (curParts.length > 1 && curParts[1]) {
        focusEl.appendChild(el("div", "adapt-note", curParts.slice(1).join(" · ")));
      }
      if (cur.formula) focusEl.appendChild(el("code", "formula", cur.formula));
    }
    if (stepsBtn) {
      stepsBtn.textContent = "Steps (" + steps.length + ")";
      stepsBtn.className = "tab-btn" + (activeTab === "steps" ? " active" : "");
      stepsBtn.setAttribute("aria-selected", String(activeTab === "steps"));
    }
    if (srcBtn) {
      srcBtn.textContent = "Source Refs (" + refs.length + ")";
      srcBtn.className = "tab-btn" + (activeTab === "sources" ? " active" : "");
      srcBtn.setAttribute("aria-selected", String(activeTab === "sources"));
    }
    if (stepsPane) {
      stepsPane.style.display = activeTab === "steps" ? "flex" : "none";
      stepsPane.textContent = "";
      steps.forEach(function(st, idx) {
        var row = el("button", "list-item step-card" + (st.id === activeStepId ? " active" : ""));
        row.type = "button";
        row.setAttribute("data-entity-type", "step");
        row.setAttribute("data-entity-id", st.id);
        if (st.provenance && st.provenance.sourceChunkId) {
          row.setAttribute("data-source-chunk", st.provenance.sourceChunkId);
        }
        var head = el("div", "step-head");
        var titleWrap = el("div", "sym-inline-tag");
        var stDot = el("span", "sym-dot");
        stDot.style.background = st.colorHex || "#3b82f6";
        titleWrap.appendChild(stDot);
        titleWrap.appendChild(el("strong", "", (st.order || idx + 1) + ". " + st.title + (st.symbol ? " [" + st.symbol + "]" : "")));
        head.appendChild(titleWrap);
        if (st.provenance && st.provenance.sourceChunkId) {
          head.appendChild(el("span", "chunk-tag", st.provenance.sourceChunkId));
        }
        row.appendChild(head);
        var stParts = String(st.detail || "").split(" || ");
        row.appendChild(el("div", "list-item-meta", stParts[0] || ""));
        if (stParts.length > 1 && stParts[1]) {
          row.appendChild(el("div", "adapt-note", stParts.slice(1).join(" · ")));
        }
        if (st.formula) row.appendChild(el("code", "formula", st.formula));
        row.addEventListener("click", function() {
          stopTracePlayer();
          syncByConcept(st.conceptId || "", st.id);
          var prov = cloneProvWithLiveSlice(st.provenance);
          if (prov) ARTIFACT.state.activeProvenance = prov;
          renderAll();
          emitEvent("step_clicked", { stepId: st.id, order: st.order || idx + 1, title: st.title, conceptId: st.conceptId || "", provenance: prov });
        });
        stepsPane.appendChild(row);
      });
    }
    if (srcPane) {
      srcPane.style.display = activeTab === "sources" ? "flex" : "none";
      srcPane.textContent = "";
      if (!refs.length) {
        srcPane.appendChild(el("div", "list-item-meta", "No source references attached."));
      } else {
        refs.forEach(function(r) {
          var row = el("div", "list-item");
          row.setAttribute("data-source-chunk", r.sourceChunkId || r.id);
          row.appendChild(el("strong", "", r.title));
          row.appendChild(el("div", "list-item-meta", r.excerpt));
          row.appendChild(el("div", "list-item-meta", (r.location ? r.location + " · " : "") + "chunk:" + (r.sourceChunkId || r.id)));
          srcPane.appendChild(row);
        });
      }
    }
  }

  function seriesLedgerColor(seriesId, fallbackMeta, fallbackHex) {
    var entry = findLedgerEntryForSeries(seriesId);
    if (entry && entry.colorHex) return entry.colorHex;
    if (fallbackMeta && fallbackMeta.color) return fallbackMeta.color;
    return fallbackHex;
  }

  function computeVizValues() {
    var p = (ARTIFACT.state && ARTIFACT.state.parameters) || {};
    var seriesMeta = Array.isArray(ARTIFACT.chartSeries) ? ARTIFACT.chartSeries : [];
    if (typeof p.markupPct === "number" || typeof p.discountPct === "number") {
      var r = Number(p.markupPct || 0);
      var d = Number(p.discountPct || 0);
      var afterRise = 100 * (1 + r / 100);
      var finalVal = afterRise * (1 - d / 100);
      var netPct = finalVal - 100;
      return {
        bars: [
          { id: "series-base", label: "B₀ Base", val: 100, color: seriesLedgerColor("series-base", seriesMeta[0], "#94a3b8"), meta: seriesMeta[0] },
          { id: "series-rise", label: "B₁ +" + r + "%", val: afterRise, color: seriesLedgerColor("series-rise", seriesMeta[1], "#14b8a6"), meta: seriesMeta[1] },
          { id: "series-drop", label: "B₂ −" + d + "%", val: finalVal, color: seriesLedgerColor("series-drop", seriesMeta[2], "#22c55e"), meta: seriesMeta[2] }
        ],
        maxVal: Math.max(120, afterRise, finalVal),
        caption: "Net result B₂: " + finalVal.toFixed(1) + " units (" + (netPct >= 0 ? "+" : "") + netPct.toFixed(2) + "% vs B₀ = 100) · Symbol colors locked to ledger"
      };
    }
    var keys = Object.keys(p);
    var k = keys.length ? Number(p[keys[0]] || 1) : 1;
    var b = keys.length > 1 ? Number(p[keys[1]] || 0) : 0;
    var base = 10;
    var out = base * k + b;
    return {
      bars: [
        { id: "series-base", label: "x₀ Input", val: base, color: seriesLedgerColor("series-base", seriesMeta[0], "#94a3b8"), meta: seriesMeta[0] },
        { id: "series-rise", label: "y₁ Scaled", val: Math.max(0, base * k), color: seriesLedgerColor("series-rise", seriesMeta[1], "#14b8a6"), meta: seriesMeta[1] },
        { id: "series-drop", label: "y Final", val: Math.max(0, out), color: seriesLedgerColor("series-drop", seriesMeta[2], "#22c55e"), meta: seriesMeta[2] }
      ],
      maxVal: Math.max(20, Math.abs(base * k), Math.abs(out)),
      caption: "Output y at x₀=10: " + out.toFixed(1) + " units (k=" + k + ", b=" + b + ") · Symbol colors locked to ledger"
    };
  }

  function renderViz() {
    var svg = document.getElementById("vizSvg");
    var cap = document.getElementById("vizCaption");
    var data = computeVizValues();
    var activeSeriesId = (ARTIFACT.state && ARTIFACT.state.selectedSeriesId) || "";
    var vo = ARTIFACT.visualOverrides || {};
    var chartH = Math.max(76, Number(vo.chartHeight || 76));
    var compact = Boolean(vo.compactLabels);
    var rowStep = Math.max(22, Math.floor((chartH - 12) / Math.max(1, data.bars.length)));
    svg.setAttribute("viewBox", "0 0 300 " + chartH);
    svg.setAttribute("height", String(chartH));
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var ns = "http://www.w3.org/2000/svg";
    data.bars.forEach(function(bar, idx) {
      var y = 8 + idx * rowStep;
      var w = Math.max(4, Math.min(168, (bar.val / data.maxVal) * 168));
      var g = document.createElementNS(ns, "g");
      g.setAttribute("class", "viz-series-btn" + (activeSeriesId === bar.id ? " active" : ""));
      g.setAttribute("role", "button");
      g.setAttribute("tabindex", "0");
      g.setAttribute("aria-label", "Inspect provenance for " + bar.label + " (" + bar.val.toFixed(1) + ")");
      g.setAttribute("data-entity-type", "series");
      g.setAttribute("data-entity-id", bar.id);
      if (bar.meta && bar.meta.provenance && bar.meta.provenance.sourceChunkId) {
        g.setAttribute("data-source-chunk", bar.meta.provenance.sourceChunkId);
      }

      var hit = document.createElementNS(ns, "rect");
      hit.setAttribute("x", "0");
      hit.setAttribute("y", String(y - 2));
      hit.setAttribute("width", "300");
      hit.setAttribute("height", String(Math.max(19, rowStep - 2)));
      hit.setAttribute("fill", "transparent");
      g.appendChild(hit);

      var barLabelText = String(bar.label || "");
      if (compact && barLabelText.length > 11) barLabelText = barLabelText.slice(0, 10) + "…";
      var lbl = document.createElementNS(ns, "text");
      lbl.setAttribute("x", "4");
      lbl.setAttribute("y", String(y + 11));
      lbl.setAttribute("fill", "#94a3b8");
      lbl.setAttribute("font-size", compact ? "9.5" : "10");
      lbl.textContent = barLabelText;
      g.appendChild(lbl);

      var rect = document.createElementNS(ns, "rect");
      rect.setAttribute("class", "bar-fill");
      rect.setAttribute("x", "88");
      rect.setAttribute("y", String(y + 1));
      rect.setAttribute("width", String(w.toFixed(1)));
      rect.setAttribute("height", "12");
      rect.setAttribute("rx", "3");
      rect.setAttribute("fill", bar.color);
      g.appendChild(rect);

      var valT = document.createElementNS(ns, "text");
      valT.setAttribute("x", String(Math.min(264, 94 + w).toFixed(1)));
      valT.setAttribute("y", String(y + 11));
      valT.setAttribute("fill", "#e2e8f0");
      valT.setAttribute("font-size", "10");
      valT.textContent = bar.val.toFixed(1);
      g.appendChild(valT);

      function selectBar() {
        ARTIFACT.state.selectedSeriesId = bar.id;
        var prov = bar.meta && bar.meta.provenance ? cloneProvWithLiveSlice(bar.meta.provenance, bar.id) : null;
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderViz();
        renderProvenancePanel(prov);
        emitEvent("series_clicked", { seriesId: bar.id, label: bar.label, value: Number(bar.val.toFixed(2)), provenance: prov });
      }
      g.addEventListener("click", selectBar);
      g.addEventListener("keydown", function(ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          selectBar();
        }
      });
      svg.appendChild(g);
    });
    cap.textContent = data.caption;
  }

  function renderParams() {
    var wrap = document.getElementById("paramWrap");
    wrap.textContent = "";
    ARTIFACT.parameters.forEach(function(param) {
      var cur = (ARTIFACT.state && ARTIFACT.state.parameters && typeof ARTIFACT.state.parameters[param.key] === "number")
        ? ARTIFACT.state.parameters[param.key]
        : param.value;
      var row = el("div", "param-row");
      var head = el("div", "param-head");
      head.appendChild(el("span", "", param.label));
      var valSpan = el("span", "", String(cur) + (param.unit || ""));
      head.appendChild(valSpan);
      var input = document.createElement("input");
      input.type = "range";
      input.min = String(param.min);
      input.max = String(param.max);
      input.step = String(param.step);
      input.value = String(cur);
      input.setAttribute("aria-label", param.label);
      input.addEventListener("input", function() {
        var nextVal = Number(input.value);
        ARTIFACT.state.parameters[param.key] = nextVal;
        valSpan.textContent = String(nextVal) + (param.unit || "");
        renderViz();
        renderProvenancePanel();
      });
      input.addEventListener("change", function() {
        var nextVal = Number(input.value);
        ARTIFACT.state.parameters[param.key] = nextVal;
        renderProvenancePanel();
        emitEvent("parameter_changed", { key: param.key, value: nextVal, parameters: ARTIFACT.state.parameters, provenance: getActiveProvenance() });
      });
      row.appendChild(head);
      row.appendChild(input);
      wrap.appendChild(row);
    });
    renderViz();
  }

  function renderGlowsGrows(glows, grows) {
    var grid = document.getElementById("glowsGrowsGrid");
    var gl = document.getElementById("glowsList");
    var gr = document.getElementById("growsList");
    if (!grid || !gl || !gr) return;
    var gList = Array.isArray(glows) ? glows : [];
    var rList = Array.isArray(grows) ? grows : [];
    if (!gList.length && !rList.length) {
      grid.style.display = "none";
      return;
    }
    grid.style.display = "grid";
    gl.textContent = "";
    gr.textContent = "";
    gList.forEach(function(item) { gl.appendChild(el("li", "", item)); });
    rList.forEach(function(item) { gr.appendChild(el("li", "", item)); });
  }

  function renderQuestion() {
    var qs = getQuestions();
    var activeQ = getActiveQuestion();
    var qTabsEl = document.getElementById("qTabs");
    var qSyncNote = document.getElementById("qSyncNote");
    var promptEl = document.getElementById("qPrompt");
    var optsEl = document.getElementById("qOptions");
    var statsEl = document.getElementById("statsLine");
    var hintBox = document.getElementById("hintBox");
    var gradeBox = document.getElementById("gradeBox");
    var activeNodeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || "";
    var concepts = getConcepts();

    if (qTabsEl) {
      qTabsEl.textContent = "";
      if (qs.length > 1) {
        qs.forEach(function(q, idx) {
          var matched = q.conceptId && q.conceptId === activeNodeId;
          var tb = el("button", "tab-btn" + (idx === activeQIdx ? " active" : "") + (matched ? " q-tab-matched" : ""), "Q" + (idx + 1) + (matched ? " ●" : ""));
          tb.type = "button";
          tb.addEventListener("click", function() {
            activeQIdx = idx;
            ARTIFACT.state.activeQuestionIndex = idx;
            selectedOptionId = "";
            if (q.conceptId) syncByConcept(q.conceptId);
            renderAll();
            reportHeight();
          });
          qTabsEl.appendChild(tb);
        });
      }
    }
    if (qSyncNote) {
      var qConcept = activeQ.conceptId ? concepts.find(function(c) { return c.id === activeQ.conceptId; }) : null;
      qSyncNote.textContent = qConcept
        ? "Linked concept: " + qConcept.label + (qConcept.id === activeNodeId ? " (matches active selection)" : "")
        : "";
    }

    promptEl.textContent = activeQ.prompt;
    optsEl.textContent = "";
    activeQ.options.forEach(function(opt) {
      var btn = el("button", "opt-btn" + (selectedOptionId === opt.id ? " selected" : ""), opt.id.toUpperCase() + ". " + opt.label);
      btn.type = "button";
      btn.addEventListener("click", function() {
        selectedOptionId = opt.id;
        renderQuestion();
      });
      optsEl.appendChild(btn);
    });

    var st = ARTIFACT.state || {};
    var mc = getMalleableControls();
    var hints = Array.isArray(activeQ.hints) ? activeQ.hints : [];
    var scaffoldNote = document.getElementById("qScaffoldNote");
    var hintBtn = document.getElementById("requestHintBtn");
    if (scaffoldNote) {
      if (mc.scaffoldLevel === "worked_example") {
        scaffoldNote.style.display = "block";
        scaffoldNote.textContent = "Worked example mode: " + (activeQ.explanation || "Trace each multiplier step before selecting an option.");
      } else if (mc.scaffoldLevel === "cold_recall") {
        scaffoldNote.style.display = "block";
        scaffoldNote.textContent = "Cold recall mode: commit an answer from memory before unlocking hints.";
      } else {
        scaffoldNote.style.display = "none";
      }
    }
    if (hintBtn) {
      hintBtn.textContent = mc.scaffoldLevel === "cold_recall" ? "Unlock Socratic Hint" : "Request Hint";
    }
    var scaf = (st && st.scaffolding) || {};
    var attemptCount = Number(scaf.attemptCount !== undefined ? scaf.attemptCount : (st.attemptCount !== undefined ? st.attemptCount : (st.attempts || 0)));
    var scafTier = Number(scaf.hintTier !== undefined ? scaf.hintTier : (st.hintTier || 0));
    var scafStage = String(scaf.stage || (scafTier <= 0 ? "initial" : scafTier === 1 ? "socratic_question" : scafTier === 2 ? "structural_hint" : scafTier === 3 ? "faded_worked_example" : "full_reveal"));
    var misTag = String(scaf.misconceptionTag || st.misconceptionTag || "none");
    var misLabel = String(scaf.misconceptionLabel || (misTag === "none" ? "None recorded" : misTag));
    var tierNames = [
      { key: "socratic_question", lbl: "1. Socratic" },
      { key: "structural_hint", lbl: "2. Structural" },
      { key: "faded_worked_example", lbl: "3. Faded Example" },
      { key: "full_reveal", lbl: "4. Full Reveal" }
    ];
    var railEl = document.getElementById("scaffoldTierRail");
    if (railEl) {
      railEl.textContent = "";
      tierNames.forEach(function(tn, idx) {
        var tierNum = idx + 1;
        var cls = "scaffold-tier-cell" + (scafStage === tn.key ? " active" : (scafTier > tierNum ? " done" : ""));
        railEl.appendChild(el("div", cls, tn.lbl));
      });
    }
    var scafStageLbl = document.getElementById("scaffoldStageLabel");
    if (scafStageLbl) {
      var stageText = scafStage === "initial" ? "Cold Probe" : (tierNames.find(function(x) { return x.key === scafStage; }) || {}).lbl || scafStage;
      scafStageLbl.textContent = stageText + (scaf.answerWithheld === false ? " · Solution revealed" : " · Answer withheld");
    }
    var scafMetaEl = document.getElementById("scaffoldStateMeta");
    if (scafMetaEl) {
      scafMetaEl.textContent = "Attempts: " + attemptCount + " · Hint Tier: " + scafTier + "/4 · Misconception: " + misLabel;
    }
    var scafBox = document.getElementById("scaffoldPromptBox");
    if (scafBox) {
      var promptTxt = scaf.activePrompt || "Explore the Symbol Ledger first, then click Request Hint for Tier 1 (Socratic question).";
      scafBox.className = "scaffold-prompt-box" + (scaf.answerWithheld === false ? " revealed" : "");
      scafBox.textContent = promptTxt;
    }
    statsEl.textContent = "Attempts: " + attemptCount + " · Streak: " + Number(st.streak || 0) + " · Tier: " + scafTier + "/4";

    if (scafTier > 0 && (scaf.activePrompt || hints.length)) {
      var hIdx = Math.min(Math.max(0, hints.length - 1), Math.max(0, scafTier - 1));
      hintBox.style.display = "block";
      hintBox.textContent = scaf.activePrompt ? ("Tier " + scafTier + ": " + scaf.activePrompt) : ("Hint " + (hIdx + 1) + ": " + hints[hIdx]);
    } else {
      hintBox.style.display = "none";
    }

    if (st.lastFeedback) {
      gradeBox.style.display = "block";
      gradeBox.className = "feedback " + (st.lastAnswerCorrect ? "ok" : "err");
      gradeBox.textContent = st.lastFeedback;
    } else {
      gradeBox.style.display = "none";
    }
    renderGlowsGrows(st.lastGlows, st.lastGrows);
  }

  function renderAll() {
    renderHeader();
    renderViewTabs();
    renderSymbolLedger();
    renderSyncStrip();
    renderExplainer();
    renderNodes();
    renderStepsAndSources();
    renderSlides();
    renderParams();
    renderQuestion();
    renderProvenancePanel();
  }

  ["viewTabExplainer", "viewTabMap", "viewTabTimeline", "viewTabSlides", "viewTabQuiz"].forEach(function(tid) {
    var elTab = document.getElementById(tid);
    if (!elTab) return;
    elTab.addEventListener("click", function() {
      var nextView = elTab.getAttribute("data-view") || "map";
      stopTracePlayer();
      activeView = nextView;
      ARTIFACT.state.activeView = nextView;
      renderViewTabs();
      renderSyncStrip();
      reportHeight();
      emitEvent("view_changed", { view: nextView, selectedNodeId: ARTIFACT.state.selectedNodeId || "" });
    });
  });

  function emitMalleableUpdate(patch) {
    var cur = getMalleableControls();
    var next = Object.assign({}, cur, patch || {});
    ARTIFACT.malleableControls = next;
    renderMalleableStrip("Updating...");
    emitEvent("malleable_controls_changed", next);
  }

  document.querySelectorAll("[data-mal-key]").forEach(function(btn) {
    btn.addEventListener("click", function() {
      var key = btn.getAttribute("data-mal-key");
      var val = btn.getAttribute("data-mal-val");
      if (!key || !val) return;
      var cur = getMalleableControls();
      if (cur[key] === val) return;
      var p = {};
      p[key] = val;
      emitMalleableUpdate(p);
    });
  });

  var malDomainSel = document.getElementById("malDomainSel");
  if (malDomainSel) {
    malDomainSel.addEventListener("change", function() {
      var val = malDomainSel.value;
      if (!val) return;
      emitMalleableUpdate({ analogyDomain: val });
    });
  }

  function syncTraceToStepIndex(idx) {
    var snaps = getTraceSnapshots();
    if (!snaps.length) return;
    tracePos = Math.max(0, Math.min(snaps.length - 1, idx));
    if (ARTIFACT.state) ARTIFACT.state.activeTraceStep = Math.round(tracePos);
  }
  function stepTimelineBy(delta) {
    var steps = getSteps();
    var snaps = getTraceSnapshots();
    if (!steps.length && !snaps.length) return;
    if (steps.length) {
      var curId = (ARTIFACT.state && ARTIFACT.state.selectedStepId) || steps[0].id;
      var idx = Math.max(0, steps.findIndex(function(s) { return s.id === curId; }));
      var nextIdx = (idx + delta + steps.length) % steps.length;
      var st = steps[nextIdx];
      syncByConcept(st.conceptId || "", st.id);
      syncTraceToStepIndex(nextIdx);
      var prov = cloneProvWithLiveSlice(st.provenance);
      if (prov) ARTIFACT.state.activeProvenance = prov;
      renderAll();
      emitEvent("step_clicked", { stepId: st.id, order: st.order || nextIdx + 1, title: st.title, conceptId: st.conceptId || "", provenance: prov });
    } else {
      var nextT = Math.max(0, Math.min(snaps.length - 1, Math.round(tracePos) + delta));
      syncTraceToStepIndex(nextT);
      renderTracePlayer();
      emitEvent("trace_scrubbed", { stepIndex: nextT, position: tracePos });
    }
  }
  document.getElementById("tlPrevBtn").addEventListener("click", function() { stopTracePlayer(); stepTimelineBy(-1); });
  document.getElementById("tlNextBtn").addEventListener("click", function() { stopTracePlayer(); stepTimelineBy(1); });
  document.getElementById("traceResetBtn").addEventListener("click", function() {
    stopTracePlayer();
    syncTraceToStepIndex(0);
    var steps = getSteps();
    if (steps[0]) syncByConcept(steps[0].conceptId || "", steps[0].id);
    renderAll();
    emitEvent("trace_scrubbed", { stepIndex: 0, position: 0 });
  });
  document.getElementById("traceSpeedSel").addEventListener("change", function(ev) {
    var val = Number(ev.target.value);
    if (isFinite(val) && val > 0) traceSpeed = val;
  });
  document.getElementById("traceScrubRange").addEventListener("input", function(ev) {
    stopTracePlayer();
    var snaps = getTraceSnapshots();
    if (!snaps.length) return;
    tracePos = Math.max(0, Math.min(snaps.length - 1, Number(ev.target.value)));
    var nearest = Math.round(tracePos);
    var snap = snaps[nearest];
    if (snap && snap.conceptId && snap.conceptId !== (ARTIFACT.state && ARTIFACT.state.selectedNodeId)) {
      syncByConcept(snap.conceptId);
      renderViewTabs();
      renderSyncStrip();
      renderNodes();
    }
    renderTracePlayer();
  });
  document.getElementById("traceScrubRange").addEventListener("change", function(ev) {
    var snaps = getTraceSnapshots();
    if (!snaps.length) return;
    var pos = Math.max(0, Math.min(snaps.length - 1, Number(ev.target.value)));
    var nearest = Math.round(pos);
    tracePos = pos;
    if (ARTIFACT.state) ARTIFACT.state.activeTraceStep = nearest;
    emitEvent("trace_scrubbed", { stepIndex: nearest, position: Number(pos.toFixed(2)) });
  });
  document.getElementById("tlPlayBtn").addEventListener("click", function() {
    var btn = document.getElementById("tlPlayBtn");
    if (traceRafId || playTimer) {
      stopTracePlayer();
      return;
    }
    var snaps = getTraceSnapshots();
    var maxIdx = Math.max(0, snaps.length - 1);
    if (snaps.length > 1) {
      if (tracePos >= maxIdx - 0.01) tracePos = 0;
      btn.textContent = "Pause";
      tracePlayLastTs = 0;
      var lastSyncedIdx = Math.round(tracePos);
      function tick(ts) {
        if (!tracePlayLastTs) tracePlayLastTs = ts;
        var dt = Math.min(0.1, (ts - tracePlayLastTs) / 1000);
        tracePlayLastTs = ts;
        tracePos = Math.min(maxIdx, tracePos + dt * 0.72 * traceSpeed);
        var nearest = Math.round(tracePos);
        if (nearest !== lastSyncedIdx) {
          lastSyncedIdx = nearest;
          var snap = snaps[nearest];
          if (ARTIFACT.state) ARTIFACT.state.activeTraceStep = nearest;
          if (snap && snap.conceptId) {
            syncByConcept(snap.conceptId);
            renderSyncStrip();
            renderNodes();
          }
        }
        renderTracePlayer();
        if (tracePos >= maxIdx) {
          stopTracePlayer();
          emitEvent("trace_scrubbed", { stepIndex: maxIdx, position: maxIdx });
          return;
        }
        traceRafId = requestAnimationFrame(tick);
      }
      traceRafId = requestAnimationFrame(tick);
      return;
    }
    btn.textContent = "Pause";
    playTimer = setInterval(function() {
      var steps = getSteps();
      var curId = (ARTIFACT.state && ARTIFACT.state.selectedStepId) || (steps[0] && steps[0].id);
      var idx = steps.findIndex(function(s) { return s.id === curId; });
      if (idx >= steps.length - 1) {
        stopTracePlayer();
        return;
      }
      stepTimelineBy(1);
    }, 1800);
  });

  document.getElementById("toggleNarrationBtn").addEventListener("click", function() {
    showNarration = !showNarration;
    renderSlides();
    reportHeight();
  });
  function moveSlideBy(delta) {
    var slides = getSlides();
    if (!slides.length) return;
    activeSlideIdx = Math.max(0, Math.min(slides.length - 1, activeSlideIdx + delta));
    var sl = slides[activeSlideIdx];
    syncByConcept(sl.conceptId);
    var c = getConcepts().find(function(x) { return x.id === sl.conceptId; });
    var prov = c && c.provenance ? cloneProvWithLiveSlice(c.provenance) : null;
    if (prov) ARTIFACT.state.activeProvenance = prov;
    renderAll();
    emitEvent("slide_changed", { slideIndex: activeSlideIdx, slideId: sl.id, conceptId: sl.conceptId, provenance: prov });
  }
  document.getElementById("slidePrevBtn").addEventListener("click", function() { moveSlideBy(-1); });
  document.getElementById("slideNextBtn").addEventListener("click", function() { moveSlideBy(1); });

  document.getElementById("tabStepsBtn").addEventListener("click", function() {
    activeTab = "steps";
    renderStepsAndSources();
    reportHeight();
  });
  document.getElementById("tabSourcesBtn").addEventListener("click", function() {
    activeTab = "sources";
    renderStepsAndSources();
    reportHeight();
  });

  document.getElementById("submitAnswerBtn").addEventListener("click", function() {
    var gradeBox = document.getElementById("gradeBox");
    if (!selectedOptionId) {
      gradeBox.style.display = "block";
      gradeBox.className = "feedback hint";
      gradeBox.textContent = "Select an option before submitting.";
      reportHeight();
      return;
    }
    var activeQ = getActiveQuestion();
    emitEvent("answer_submitted", { questionId: activeQ.id, selectedOptionId: selectedOptionId, provenance: cloneProvWithLiveSlice(activeQ.provenance) });
  });

  document.getElementById("requestHintBtn").addEventListener("click", function() {
    var activeQ = getActiveQuestion();
    var hints = Array.isArray(activeQ.hints) ? activeQ.hints : [];
    var nextTier = Math.min(hints.length, Number((ARTIFACT.state && ARTIFACT.state.hintTier) || 0) + 1);
    emitEvent("request_hint", { questionId: activeQ.id, nextTier: nextTier, provenance: cloneProvWithLiveSlice(activeQ.provenance) });
  });

  window.addEventListener("message", function(ev) {
    var msg = ev && ev.data;
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
    if (msg.method === "ui/spec_patched" && msg.params && msg.params.artifact) {
      var patchMeta = msg.params._meta || {};
      if (NONCE && patchMeta.bridgeNonce && patchMeta.bridgeNonce !== NONCE) return;
      ARTIFACT = msg.params.artifact;
      activeView = (ARTIFACT.state && ARTIFACT.state.activeView) || activeView;
      activeSlideIdx = (ARTIFACT.state && Number(ARTIFACT.state.activeSlideIndex)) || 0;
      renderAll();
      reportHeight();
      return;
    }
    var res = msg.result;
    if (!res || typeof res !== "object") return;
    if (res.artifact) {
      ARTIFACT = res.artifact;
      if (res.artifact.state && res.artifact.state.activeView) activeView = res.artifact.state.activeView;
      if (res.artifact.state && typeof res.artifact.state.activeSlideIndex === "number") activeSlideIdx = res.artifact.state.activeSlideIndex;
      if (
        res.artifact.state &&
        typeof res.artifact.state.activeTraceStep === "number" &&
        !traceRafId &&
        res.eventType !== "trace_scrubbed" &&
        Math.round(tracePos) !== res.artifact.state.activeTraceStep
      ) {
        tracePos = res.artifact.state.activeTraceStep;
      }
      renderAll();
      reportHeight();
    } else if (res.state) {
      ARTIFACT.state = res.state;
      if (res.state.activeView) activeView = res.state.activeView;
      if (typeof res.state.activeSlideIndex === "number") activeSlideIdx = res.state.activeSlideIndex;
      if (
        typeof res.state.activeTraceStep === "number" &&
        !traceRafId &&
        res.eventType !== "trace_scrubbed" &&
        Math.round(tracePos) !== res.state.activeTraceStep
      ) {
        tracePos = res.state.activeTraceStep;
      }
      renderViewTabs();
      renderSymbolLedger();
      renderSyncStrip();
      renderExplainer();
      renderNodes();
      renderStepsAndSources();
      renderSlides();
      renderParams();
      renderQuestion();
      renderProvenancePanel(res.provenance || res.state.activeProvenance);
      reportHeight();
    }
    if (res.hint && typeof res.hint === "string") {
      var hb = document.getElementById("hintBox");
      hb.style.display = "block";
      hb.textContent = "Hint " + Number((ARTIFACT.state && ARTIFACT.state.hintTier) || 1) + ": " + res.hint;
      reportHeight();
    }
    if (res.grade && res.grade.feedback) {
      var gb = document.getElementById("gradeBox");
      gb.style.display = "block";
      gb.className = "feedback " + (res.grade.correct ? "ok" : "err");
      gb.textContent = res.grade.feedback;
      renderGlowsGrows(res.grade.glows, res.grade.grows);
      reportHeight();
    }
  });

  renderAll();
  window.addEventListener("load", function() {
    reportHeight();
    if (typeof ResizeObserver === "function" && document.body) {
      new ResizeObserver(reportHeight).observe(document.body);
    }
  });
})();
</script>
</body>
</html>`;
}
export function createStudyArtifactStore() {
    const artifacts = new Map();
    const eventLog = [];
    const MAX_EVENTS = 80;
    for (const seed of buildSeedArtifacts()) {
        artifacts.set(seed.id, seed);
    }
    const recordEvent = (entry) => {
        const rec = {
            ...entry,
            id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            ts: new Date().toISOString(),
        };
        eventLog.unshift(rec);
        if (eventLog.length > MAX_EVENTS) {
            eventLog.length = MAX_EVENTS;
        }
        return rec;
    };
    const resolve = (idOrUri) => {
        const cleanId = extractStudyArtifactIdFromUri(idOrUri);
        if (!cleanId)
            return null;
        return artifacts.get(cleanId) || null;
    };
    const createArtifact = (input = {}) => {
        const baseSlug = sanitizeStudyArtifactId(input.id || input.title || '') || `study-${Date.now().toString(36)}`;
        let finalId = baseSlug;
        let suffix = 2;
        while (artifacts.has(finalId) && !input.overwrite) {
            finalId = `${baseSlug.slice(0, 56)}-${suffix}`;
            suffix += 1;
        }
        const spec = buildDefaultArtifactFromInput(input, finalId);
        artifacts.set(finalId, spec);
        recordEvent({
            artifactId: spec.id,
            resourceUri: spec.uri,
            direction: 'host_to_iframe',
            method: 'tools/call',
            eventType: 'artifact_created',
            toolName: 'create_study_artifact',
            summary: `Created ${spec.uri} ("${spec.title}")`,
            payload: { title: spec.title, subject: spec.subject },
        });
        return {
            artifact: cloneArtifact(spec),
            resourceUri: spec.uri,
            mimeType: spec.mimeType,
            _meta: { ui: { ...spec._meta.ui } },
        };
    };
    const getArtifact = (idOrUri) => {
        const found = resolve(idOrUri);
        return found ? cloneArtifact(found) : null;
    };
    const listArtifacts = () => {
        return Array.from(artifacts.values())
            .map(a => cloneArtifact(a))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    };
    const listResources = () => {
        return listArtifacts().map(a => ({
            uri: a.uri,
            name: a.title,
            description: a.description,
            mimeType: MCP_APP_HTML_MIME,
            _meta: { ui: { ...a._meta.ui } },
        }));
    };
    const updateArtifactState = (idOrUri, patch = {}) => {
        const target = resolve(idOrUri);
        if (!target) {
            return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
        }
        const prev = target.state;
        const nextParams = { ...prev.parameters };
        const changedKeys = [];
        if (typeof patch.selectedNodeId === 'string') {
            const nodeId = sanitizeStudyArtifactId(patch.selectedNodeId);
            if (nodeId && target.concepts.some(n => n.id === nodeId) && nodeId !== prev.selectedNodeId) {
                target.state.selectedNodeId = nodeId;
                changedKeys.push('selectedNodeId');
            }
        }
        if (typeof patch.selectedStepId === 'string') {
            const stepId = sanitizeStudyArtifactId(patch.selectedStepId);
            if (stepId && target.steps.some(s => s.id === stepId) && stepId !== prev.selectedStepId) {
                target.state.selectedStepId = stepId;
                changedKeys.push('selectedStepId');
            }
        }
        if (typeof patch.selectedSeriesId === 'string') {
            const seriesId = sanitizeStudyArtifactId(patch.selectedSeriesId);
            if (seriesId && target.chartSeries.some(s => s.id === seriesId) && seriesId !== prev.selectedSeriesId) {
                target.state.selectedSeriesId = seriesId;
                changedKeys.push('selectedSeriesId');
            }
        }
        if (typeof patch.activeView === 'string') {
            const nextView = patch.activeView.trim();
            if (STUDY_VIEW_IDS.includes(nextView) && nextView !== prev.activeView) {
                target.state.activeView = nextView;
                changedKeys.push('activeView');
            }
        }
        if (patch.activeSlideIndex !== undefined && Number.isFinite(Number(patch.activeSlideIndex))) {
            const maxSlide = Math.max(0, (target.slides?.length || 1) - 1);
            const nextSlide = Math.max(0, Math.min(maxSlide, Math.trunc(Number(patch.activeSlideIndex))));
            if (nextSlide !== prev.activeSlideIndex) {
                target.state.activeSlideIndex = nextSlide;
                changedKeys.push('activeSlideIndex');
            }
        }
        if (patch.activeQuestionIndex !== undefined && Number.isFinite(Number(patch.activeQuestionIndex))) {
            const maxQ = Math.max(0, (target.questions?.length || 1) - 1);
            const nextQ = Math.max(0, Math.min(maxQ, Math.trunc(Number(patch.activeQuestionIndex))));
            if (nextQ !== prev.activeQuestionIndex) {
                target.state.activeQuestionIndex = nextQ;
                changedKeys.push('activeQuestionIndex');
            }
        }
        if (patch.activeTraceStep !== undefined && Number.isFinite(Number(patch.activeTraceStep))) {
            const maxT = Math.max(0, (target.trace?.snapshots.length || 1) - 1);
            const nextT = Math.max(0, Math.min(maxT, Math.trunc(Number(patch.activeTraceStep))));
            if (nextT !== prev.activeTraceStep) {
                target.state.activeTraceStep = nextT;
                changedKeys.push('activeTraceStep');
            }
        }
        if (patch.parameters && typeof patch.parameters === 'object' && !Array.isArray(patch.parameters)) {
            const pObj = patch.parameters;
            for (const specParam of target.parameters) {
                if (!(specParam.key in pObj))
                    continue;
                const val = Number(pObj[specParam.key]);
                if (!Number.isFinite(val))
                    continue;
                const clamped = Math.max(specParam.min, Math.min(specParam.max, val));
                if (nextParams[specParam.key] !== clamped) {
                    nextParams[specParam.key] = clamped;
                    if (!changedKeys.includes(`parameters.${specParam.key}`)) {
                        changedKeys.push(`parameters.${specParam.key}`);
                    }
                }
            }
            target.state.parameters = nextParams;
        }
        const reqQId = typeof patch.questionId === 'string' ? patch.questionId.trim() : '';
        const activeQ = (reqQId ? target.questions.find(q => q.id === reqQId) : undefined) ||
            target.questions[Math.max(0, Math.min(target.questions.length - 1, Number(target.state.activeQuestionIndex || 0)))] ||
            target.question;
        const maxHints = activeQ.hints.length;
        if (patch.requestHint === true && maxHints > 0) {
            const nextTier = Math.min(maxHints, prev.hintTier + 1);
            if (nextTier !== prev.hintTier) {
                target.state.hintTier = nextTier;
                changedKeys.push('hintTier');
            }
        }
        else if (patch.hintTier !== undefined && Number.isFinite(Number(patch.hintTier))) {
            const nextTier = Math.max(0, Math.min(maxHints, Math.trunc(Number(patch.hintTier))));
            if (nextTier !== prev.hintTier) {
                target.state.hintTier = nextTier;
                changedKeys.push('hintTier');
            }
        }
        if (patch.activeProvenance && typeof patch.activeProvenance === 'object') {
            const cleanProv = sanitizeStudyProvenance(patch.activeProvenance);
            if (cleanProv) {
                target.state.activeProvenance = cleanProv;
                changedKeys.push('activeProvenance');
            }
        }
        if (typeof patch.lastEventType === 'string' && patch.lastEventType.trim()) {
            target.state.lastEventType = cleanText(patch.lastEventType, 48);
        }
        target.version += 1;
        target.state.updatedAt = new Date().toISOString();
        const hydrated = hydrateStudyArtifactProvenance(target);
        artifacts.set(target.id, hydrated);
        return {
            ok: true,
            artifact: cloneArtifact(hydrated),
            resourceUri: hydrated.uri,
            changedKeys,
        };
    };
    const patchArtifactSchema = (idOrUri, ops, opts = {}) => {
        const target = resolve(idOrUri);
        if (!target) {
            return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
        }
        const res = applyStudyArtifactJsonPatch(target, ops, opts);
        if (!res.ok || !res.artifact) {
            return res;
        }
        artifacts.set(target.id, res.artifact);
        recordEvent({
            artifactId: res.artifact.id,
            resourceUri: res.artifact.uri,
            direction: 'host_to_iframe',
            method: 'tools/call',
            eventType: 'schema_patched',
            toolName: 'patch_artifact_schema',
            summary: `Patched v${res.prevVersion} -> v${res.version} (${(res.changedPaths || []).join(', ')})`,
            payload: {
                prevVersion: res.prevVersion,
                version: res.version,
                changedPaths: res.changedPaths,
                reason: res.historyEntry?.reason || '',
            },
        });
        return {
            ...res,
            artifact: cloneArtifact(res.artifact),
            resourceUri: res.artifact.uri,
        };
    };
    const gradeInteraction = (idOrUri, input = {}) => {
        const target = resolve(idOrUri);
        if (!target) {
            return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
        }
        const reqQuestionId = String(input.questionId || '').trim();
        const qIdx = reqQuestionId
            ? target.questions.findIndex(q => q.id === reqQuestionId)
            : -1;
        const activeQ = qIdx >= 0 ? target.questions[qIdx] : target.questions[0] || target.question;
        const chosenRaw = String(input.selectedOptionId ?? input.answer ?? '').trim();
        const chosenId = sanitizeStudyArtifactId(chosenRaw);
        if (!chosenId || !activeQ.options.some(o => o.id === chosenId)) {
            return { ok: false, error: 'Invalid or missing selectedOptionId.' };
        }
        const correct = chosenId === activeQ.correctOptionId;
        if (qIdx >= 0)
            target.state.activeQuestionIndex = qIdx;
        target.state.attempts += 1;
        target.state.attemptCount = target.state.attempts;
        target.state.lastAnswerOptionId = chosenId;
        target.state.lastAnswerCorrect = correct;
        target.state.lastEventType = 'answer_submitted';
        if (correct) {
            target.state.correctCount += 1;
            target.state.streak += 1;
        }
        else {
            target.state.streak = 0;
        }
        const nextScaffolding = escalateCognitiveScaffolding(target.state.scaffolding, correct ? 'correct_attempt' : 'wrong_attempt', {
            topic: target.topic,
            question: activeQ,
            symbolLedger: target.symbolLedger || [],
            selectedOptionId: chosenId,
        });
        target.state.scaffolding = nextScaffolding;
        target.state.hintTier = nextScaffolding.hintTier;
        target.state.misconceptionTag = nextScaffolding.misconceptionTag;
        const feedback = correct
            ? `Correct (${chosenId.toUpperCase()}). ${activeQ.explanation}`
            : `Not quite (${chosenId.toUpperCase()} · ${nextScaffolding.misconceptionLabel}). ${nextScaffolding.activePrompt}`;
        target.state.lastFeedback = feedback;
        target.version += 1;
        target.state.updatedAt = new Date().toISOString();
        const qProv = resolveStudyElementProvenance(target, 'question', activeQ.id, target.state.parameters);
        const qCtx = qProv ? formatProvenanceMcpContext(qProv, target) : null;
        if (qProv)
            target.state.activeProvenance = qProv;
        const glows = correct
            ? [`Selected the exact target option (${chosenId.toUpperCase()}).`, `Active streak: ${target.state.streak}.`]
            : [`Submitted attempt #${target.state.attempts} — diagnostic feedback active at ${STUDY_SCAFFOLDING_STAGE_LABELS[nextScaffolding.stage]}.`];
        const grows = correct
            ? ['Test an edge-case parameter change to confirm transfer.']
            : [
                `Misconception tag: ${nextScaffolding.misconceptionTag} (${nextScaffolding.misconceptionLabel}).`,
                nextScaffolding.activePrompt,
            ];
        target.state.lastGlows = glows;
        target.state.lastGrows = grows;
        return {
            ok: true,
            artifactId: target.id,
            resourceUri: target.uri,
            correct,
            selectedOptionId: chosenId,
            correctOptionId: activeQ.correctOptionId,
            score: correct ? 1 : 0,
            maxScore: 1,
            attempts: target.state.attempts,
            attemptCount: target.state.attemptCount,
            hintTier: target.state.hintTier,
            misconceptionTag: nextScaffolding.misconceptionTag,
            scaffolding: { ...nextScaffolding },
            streak: target.state.streak,
            feedback,
            explanation: activeQ.explanation,
            glows,
            grows,
            provenance: qProv,
            mcpContext: qCtx,
            state: {
                ...target.state,
                scaffolding: { ...nextScaffolding },
                parameters: { ...target.state.parameters },
                activeProvenance: qProv ? cloneProvenance(qProv) || null : target.state.activeProvenance || null,
            },
        };
    };
    const handleBridgeEvent = (idOrUri, eventType, payload = {}) => {
        const target = resolve(idOrUri);
        if (!target) {
            return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
        }
        if (eventType === 'node_clicked') {
            const nodeId = sanitizeStudyArtifactId(payload.nodeId || '');
            const synced = resolveSynchronizedSelection(target, { conceptId: nodeId });
            const prov = resolveStudyElementProvenance(target, 'concept', synced.selectedNodeId, target.state.parameters);
            const updated = updateArtifactState(target.id, {
                selectedNodeId: synced.selectedNodeId,
                selectedStepId: synced.selectedStepId,
                activeSlideIndex: synced.activeSlideIndex,
                activeQuestionIndex: synced.activeQuestionIndex,
                activeProvenance: prov || undefined,
                lastEventType: 'node_clicked',
            });
            if (!updated.ok || !updated.artifact)
                return { ok: false, error: updated.error || 'Failed updating node.' };
            const node = updated.artifact.nodes.find(n => n.id === updated.artifact?.state.selectedNodeId);
            const mcpContext = prov ? formatProvenanceMcpContext(prov, updated.artifact) : null;
            const summary = `Node "${node?.label || nodeId}" synced across views${prov ? ` · chunk:${prov.sourceChunkId}` : ''}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'node_clicked',
                toolName: 'update_artifact_state',
                summary,
                payload: {
                    nodeId: updated.artifact.state.selectedNodeId,
                    stepId: updated.artifact.state.selectedStepId || '',
                    slideIndex: updated.artifact.state.activeSlideIndex ?? 0,
                    sourceChunkId: prov?.sourceChunkId || '',
                },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'update_artifact_state',
                resourceUri: target.uri,
                summary,
                provenance: prov,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'step_clicked') {
            const stepId = sanitizeStudyArtifactId(payload.stepId || '');
            const stepObj = target.steps.find(s => s.id === stepId) || target.steps[0];
            const synced = resolveSynchronizedSelection(target, { stepId: stepObj?.id || stepId, conceptId: stepObj?.conceptId });
            const prov = resolveStudyElementProvenance(target, 'step', stepObj?.id || stepId, target.state.parameters);
            const updated = updateArtifactState(target.id, {
                selectedStepId: synced.selectedStepId,
                selectedNodeId: synced.selectedNodeId,
                activeSlideIndex: synced.activeSlideIndex,
                activeQuestionIndex: synced.activeQuestionIndex,
                activeProvenance: prov || undefined,
                lastEventType: 'step_clicked',
            });
            if (!updated.ok || !updated.artifact)
                return { ok: false, error: updated.error || 'Failed updating step.' };
            const mcpContext = prov ? formatProvenanceMcpContext(prov, updated.artifact) : null;
            const summary = `Step ${stepObj?.order || 1} "${stepObj?.title || stepId}" selected${prov ? ` · chunk:${prov.sourceChunkId}` : ''}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'step_clicked',
                toolName: 'update_artifact_state',
                summary,
                payload: {
                    stepId: stepObj?.id || stepId,
                    nodeId: synced.selectedNodeId,
                    slideIndex: synced.activeSlideIndex,
                    sourceChunkId: prov?.sourceChunkId || '',
                },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'update_artifact_state',
                resourceUri: target.uri,
                summary,
                provenance: prov,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'view_changed') {
            const rawView = String(payload.view || '').trim();
            const nextView = STUDY_VIEW_IDS.includes(rawView) ? rawView : 'map';
            const updated = updateArtifactState(target.id, {
                activeView: nextView,
                lastEventType: 'view_changed',
            });
            if (!updated.ok || !updated.artifact)
                return { ok: false, error: updated.error || 'Failed changing view.' };
            const prov = updated.artifact.state.activeProvenance || resolveStudyElementProvenance(updated.artifact, 'concept', updated.artifact.state.selectedNodeId, updated.artifact.state.parameters);
            const mcpContext = prov ? formatProvenanceMcpContext(prov, updated.artifact) : null;
            const summary = `Switched view to "${nextView}" (synced to ${updated.artifact.state.selectedNodeId})`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'view_changed',
                toolName: 'update_artifact_state',
                summary,
                payload: { view: nextView, selectedNodeId: updated.artifact.state.selectedNodeId },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'update_artifact_state',
                resourceUri: target.uri,
                summary,
                provenance: prov,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'slide_changed') {
            const rawIdx = Number(payload.slideIndex);
            const slideIdx = Number.isFinite(rawIdx) ? Math.trunc(rawIdx) : 0;
            const synced = resolveSynchronizedSelection(target, { slideIndex: slideIdx });
            const prov = resolveStudyElementProvenance(target, 'concept', synced.selectedNodeId, target.state.parameters);
            const updated = updateArtifactState(target.id, {
                activeSlideIndex: synced.activeSlideIndex,
                selectedNodeId: synced.selectedNodeId,
                selectedStepId: synced.selectedStepId,
                activeQuestionIndex: synced.activeQuestionIndex,
                activeProvenance: prov || undefined,
                lastEventType: 'slide_changed',
            });
            if (!updated.ok || !updated.artifact)
                return { ok: false, error: updated.error || 'Failed changing slide.' };
            const slide = updated.artifact.slides?.[updated.artifact.state.activeSlideIndex ?? 0];
            const mcpContext = prov ? formatProvenanceMcpContext(prov, updated.artifact) : null;
            const summary = `Slide ${(updated.artifact.state.activeSlideIndex ?? 0) + 1} "${slide?.title || ''}" synced${prov ? ` · chunk:${prov.sourceChunkId}` : ''}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'slide_changed',
                toolName: 'update_artifact_state',
                summary,
                payload: {
                    slideIndex: updated.artifact.state.activeSlideIndex ?? 0,
                    nodeId: synced.selectedNodeId,
                    sourceChunkId: prov?.sourceChunkId || '',
                },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'update_artifact_state',
                resourceUri: target.uri,
                summary,
                provenance: prov,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'series_clicked') {
            const seriesId = sanitizeStudyArtifactId(payload.seriesId || '');
            const seriesObj = target.chartSeries.find(s => s.id === seriesId) || target.chartSeries[0];
            const prov = resolveStudyElementProvenance(target, 'series', seriesObj?.id || seriesId, target.state.parameters);
            const updated = updateArtifactState(target.id, {
                selectedSeriesId: seriesObj?.id || seriesId,
                activeProvenance: prov || undefined,
                lastEventType: 'series_clicked',
            });
            if (!updated.ok || !updated.artifact)
                return { ok: false, error: updated.error || 'Failed updating chart series.' };
            const mcpContext = prov ? formatProvenanceMcpContext(prov, updated.artifact) : null;
            const summary = `Series "${seriesObj?.label || seriesId}" inspected${prov ? ` · chunk:${prov.sourceChunkId}` : ''}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'series_clicked',
                toolName: 'update_artifact_state',
                summary,
                payload: { seriesId: seriesObj?.id || seriesId, sourceChunkId: prov?.sourceChunkId || '' },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'update_artifact_state',
                resourceUri: target.uri,
                summary,
                provenance: prov,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'provenance_selected') {
            const validTypes = ['concept', 'series', 'step', 'question', 'parameter'];
            const rawType = String(payload.entityType || 'concept').trim();
            const entityType = validTypes.includes(rawType) ? rawType : 'concept';
            const entityId = String(payload.entityId || target.state.selectedNodeId || '').trim();
            const prov = resolveStudyElementProvenance(target, entityType, entityId, target.state.parameters);
            if (!prov) {
                return { ok: false, error: `Provenance target "${entityType}:${entityId}" not found.` };
            }
            const updated = updateArtifactState(target.id, {
                activeProvenance: prov,
                lastEventType: 'provenance_selected',
            });
            if (!updated.ok || !updated.artifact)
                return { ok: false, error: updated.error || 'Failed updating provenance.' };
            const mcpContext = formatProvenanceMcpContext(prov, updated.artifact);
            const summary = `Provenance anchored to ${prov.entityType}:${prov.entityId} · chunk:${prov.sourceChunkId}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'provenance_selected',
                toolName: 'update_artifact_state',
                summary,
                payload: { entityType: prov.entityType, entityId: prov.entityId, sourceChunkId: prov.sourceChunkId },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'update_artifact_state',
                resourceUri: target.uri,
                summary,
                provenance: prov,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'parameter_changed') {
            const nextParams = {};
            if (payload.parameters && typeof payload.parameters === 'object' && !Array.isArray(payload.parameters)) {
                Object.assign(nextParams, payload.parameters);
            }
            if (typeof payload.key === 'string' && payload.value !== undefined) {
                nextParams[payload.key] = payload.value;
            }
            const updated = updateArtifactState(target.id, {
                parameters: nextParams,
                lastEventType: 'parameter_changed',
            });
            if (!updated.ok || !updated.artifact)
                return { ok: false, error: updated.error || 'Failed updating parameters.' };
            const prevProv = updated.artifact.state.activeProvenance;
            const refreshedProv = prevProv
                ? resolveStudyElementProvenance(updated.artifact, prevProv.entityType, prevProv.entityId, updated.artifact.state.parameters)
                : resolveStudyElementProvenance(updated.artifact, 'concept', updated.artifact.state.selectedNodeId, updated.artifact.state.parameters);
            const storedForTrace = artifacts.get(target.id);
            if (storedForTrace && storedForTrace.trace?.domain === 'successive_percent') {
                const nextTrace = buildTraceForArtifactSpec(storedForTrace);
                storedForTrace.trace = nextTrace;
                updated.artifact.trace = cloneStudyExecutionTrace(nextTrace);
            }
            if (refreshedProv) {
                updated.artifact.state.activeProvenance = refreshedProv;
                const stored = artifacts.get(target.id);
                if (stored)
                    stored.state.activeProvenance = cloneProvenance(refreshedProv) || null;
            }
            const mcpContext = refreshedProv ? formatProvenanceMcpContext(refreshedProv, updated.artifact) : null;
            const summary = `Parameters updated: ${JSON.stringify(updated.artifact.state.parameters)}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'parameter_changed',
                toolName: 'update_artifact_state',
                summary,
                payload: { parameters: updated.artifact.state.parameters, sourceChunkId: refreshedProv?.sourceChunkId || '' },
                provenance: refreshedProv,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'update_artifact_state',
                resourceUri: target.uri,
                summary,
                provenance: refreshedProv,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'trace_scrubbed') {
            const snaps = target.trace?.snapshots || [];
            const rawStep = Number(payload.stepIndex ?? payload.position ?? 0);
            const stepIdx = Math.max(0, Math.min(Math.max(0, snaps.length - 1), Math.round(Number.isFinite(rawStep) ? rawStep : 0)));
            const snap = snaps[stepIdx];
            const synced = snap?.conceptId ? resolveSynchronizedSelection(target, { conceptId: snap.conceptId }) : null;
            const prov = synced
                ? resolveStudyElementProvenance(target, 'concept', synced.selectedNodeId, target.state.parameters)
                : target.state.activeProvenance || null;
            const updated = updateArtifactState(target.id, {
                activeTraceStep: stepIdx,
                ...(synced
                    ? {
                        selectedNodeId: synced.selectedNodeId,
                        selectedStepId: synced.selectedStepId,
                        activeSlideIndex: synced.activeSlideIndex,
                        activeQuestionIndex: synced.activeQuestionIndex,
                    }
                    : {}),
                ...(prov ? { activeProvenance: prov } : {}),
                lastEventType: 'trace_scrubbed',
            });
            if (!updated.ok || !updated.artifact)
                return { ok: false, error: updated.error || 'Failed updating trace step.' };
            const mcpContext = prov ? formatProvenanceMcpContext(prov, updated.artifact) : null;
            const summary = `Trace scrubbed to step ${stepIdx + 1}/${Math.max(1, snaps.length)}${snap ? ` "${snap.label}"` : ''}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'trace_scrubbed',
                toolName: 'update_artifact_state',
                summary,
                payload: { stepIndex: stepIdx, position: Number(payload.position ?? stepIdx) },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'update_artifact_state',
                resourceUri: target.uri,
                summary,
                provenance: prov,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'malleable_controls_changed') {
            const updated = updateMalleableControls(target.id, {
                ...(payload.depth !== undefined ? { depth: payload.depth } : {}),
                ...(payload.abstraction !== undefined ? { abstraction: payload.abstraction } : {}),
                ...(payload.scaffoldLevel !== undefined ? { scaffoldLevel: payload.scaffoldLevel } : {}),
                ...(payload.scaffold !== undefined ? { scaffoldLevel: payload.scaffold } : {}),
                ...(payload.analogyDomain !== undefined ? { analogyDomain: payload.analogyDomain } : {}),
                ...(payload.domain !== undefined ? { analogyDomain: payload.domain } : {}),
            });
            if (!updated.ok || !updated.artifact) {
                return { ok: false, error: updated.error || 'Failed updating malleable controls.' };
            }
            const prov = updated.artifact.state.activeProvenance ||
                resolveStudyElementProvenance(updated.artifact, 'concept', updated.artifact.state.selectedNodeId, updated.artifact.state.parameters);
            const mcpContext = prov ? formatProvenanceMcpContext(prov, updated.artifact) : null;
            return {
                ok: true,
                eventType,
                toolName: 'update_malleable_controls',
                resourceUri: updated.artifact.uri,
                summary: updated.summary || 'Updated malleable controls',
                provenance: prov,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'symbol_selected') {
            const conceptId = sanitizeStudyArtifactId(payload.conceptId || '');
            const seriesId = sanitizeStudyArtifactId(payload.seriesId || '');
            const symLabel = cleanText(payload.symbol || '', 24);
            const synced = conceptId ? resolveSynchronizedSelection(target, { conceptId }) : null;
            const prov = synced
                ? resolveStudyElementProvenance(target, 'concept', synced.selectedNodeId, target.state.parameters)
                : seriesId
                    ? resolveStudyElementProvenance(target, 'series', seriesId, target.state.parameters)
                    : target.state.activeProvenance || null;
            const updated = updateArtifactState(target.id, {
                ...(synced
                    ? {
                        selectedNodeId: synced.selectedNodeId,
                        selectedStepId: synced.selectedStepId,
                        activeSlideIndex: synced.activeSlideIndex,
                        activeQuestionIndex: synced.activeQuestionIndex,
                    }
                    : {}),
                ...(seriesId ? { selectedSeriesId: seriesId } : {}),
                ...(prov ? { activeProvenance: prov } : {}),
                lastEventType: 'symbol_selected',
            });
            if (!updated.ok || !updated.artifact) {
                return { ok: false, error: updated.error || 'Failed selecting symbol.' };
            }
            const mcpContext = prov ? formatProvenanceMcpContext(prov, updated.artifact) : null;
            const summary = `Symbol "${symLabel || payload.symbolId || 'token'}" anchored across views${prov ? ` · chunk:${prov.sourceChunkId}` : ''}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'symbol_selected',
                toolName: 'update_artifact_state',
                summary,
                payload: {
                    symbol: symLabel,
                    conceptId: synced?.selectedNodeId || '',
                    seriesId,
                    sourceChunkId: prov?.sourceChunkId || '',
                },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'update_artifact_state',
                resourceUri: target.uri,
                summary,
                provenance: prov,
                mcpContext,
                state: updated.artifact.state,
                artifact: updated.artifact,
            };
        }
        if (eventType === 'scaffold_escalated') {
            const action = String(payload.action || 'request_hint');
            const targetStage = payload.targetStage ? String(payload.targetStage) : undefined;
            const res = escalateScaffolding(target.id, {
                action,
                targetStage,
                selectedOptionId: typeof payload.selectedOptionId === 'string' ? payload.selectedOptionId : undefined,
            });
            if (!res.ok || !res.artifact) {
                return { ok: false, error: res.error || 'Failed escalating scaffolding.' };
            }
            const prov = res.artifact.state.activeProvenance || null;
            const mcpContext = prov ? formatProvenanceMcpContext(prov, res.artifact) : null;
            return {
                ok: true,
                eventType,
                toolName: 'escalate_scaffolding',
                resourceUri: res.artifact.uri,
                summary: res.scaffolding?.lastEscalationReason || 'Escalated cognitive scaffolding',
                hint: res.scaffolding?.activePrompt,
                provenance: prov,
                mcpContext,
                state: res.artifact.state,
                artifact: res.artifact,
            };
        }
        if (eventType === 'request_hint') {
            const reqQId = typeof payload.questionId === 'string' ? payload.questionId.trim() : '';
            const activeQ = (reqQId ? target.questions.find(q => q.id === reqQId) : undefined) || target.question;
            const nextScaf = escalateCognitiveScaffolding(target.state.scaffolding, 'request_hint', {
                topic: target.topic,
                question: activeQ,
                symbolLedger: target.symbolLedger || [],
            });
            target.state.scaffolding = nextScaf;
            target.state.hintTier = nextScaf.hintTier;
            target.state.attemptCount = nextScaf.attemptCount;
            target.state.misconceptionTag = nextScaf.misconceptionTag;
            target.state.lastEventType = 'request_hint';
            target.state.updatedAt = new Date().toISOString();
            target.version += 1;
            const prov = resolveStudyElementProvenance(target, 'question', activeQ.id, target.state.parameters);
            if (prov)
                target.state.activeProvenance = prov;
            const hydrated = hydrateStudyArtifactProvenance(target);
            artifacts.set(target.id, hydrated);
            const mcpContext = prov ? formatProvenanceMcpContext(prov, hydrated) : null;
            const hint = nextScaf.activePrompt;
            const summary = `${STUDY_SCAFFOLDING_STAGE_LABELS[nextScaf.stage]} (Tier ${nextScaf.hintTier}/4)${prov ? ` · chunk:${prov.sourceChunkId}` : ''}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'request_hint',
                toolName: 'escalate_scaffolding',
                summary,
                payload: {
                    hintTier: nextScaf.hintTier,
                    stage: nextScaf.stage,
                    answerWithheld: nextScaf.answerWithheld,
                    hint,
                    sourceChunkId: prov?.sourceChunkId || '',
                },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'escalate_scaffolding',
                resourceUri: target.uri,
                summary,
                hint,
                provenance: prov,
                mcpContext,
                state: cloneArtifact(hydrated).state,
                artifact: cloneArtifact(hydrated),
            };
        }
        if (eventType === 'answer_submitted') {
            const graded = gradeInteraction(target.id, {
                questionId: payload.questionId ?? '',
                selectedOptionId: payload.selectedOptionId ?? payload.answer ?? '',
            });
            if (!graded.ok) {
                return { ok: false, error: graded.error };
            }
            const after = getArtifact(target.id);
            const prov = graded.provenance || null;
            const mcpContext = graded.mcpContext || null;
            const summary = graded.correct
                ? `Graded correct (${graded.selectedOptionId.toUpperCase()}) · streak ${graded.streak}${prov ? ` · chunk:${prov.sourceChunkId}` : ''}`
                : `Graded incorrect (${graded.selectedOptionId.toUpperCase()}) · attempt #${graded.attempts}${prov ? ` · chunk:${prov.sourceChunkId}` : ''}`;
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'iframe_to_host',
                method: 'ui/event',
                eventType: 'answer_submitted',
                toolName: 'grade_interaction',
                summary,
                payload: {
                    selectedOptionId: graded.selectedOptionId,
                    correct: graded.correct,
                    score: graded.score,
                    sourceChunkId: prov?.sourceChunkId || '',
                },
                provenance: prov,
                mcpContext,
            });
            return {
                ok: true,
                eventType,
                toolName: 'grade_interaction',
                resourceUri: target.uri,
                summary,
                grade: graded,
                provenance: prov,
                mcpContext,
                state: graded.state,
                artifact: after || undefined,
            };
        }
        return { ok: false, error: `Unsupported event type "${eventType}".` };
    };
    const getEventLog = (idOrUri = '') => {
        const cleanId = idOrUri ? extractStudyArtifactIdFromUri(idOrUri) : '';
        const list = cleanId ? eventLog.filter(e => e.artifactId === cleanId) : eventLog;
        return list.map(e => ({
            ...e,
            payload: { ...e.payload },
            ...(e.provenance ? { provenance: cloneProvenance(e.provenance) || null } : {}),
            ...(e.mcpContext ? { mcpContext: { ...e.mcpContext, dataSlice: { ...e.mcpContext.dataSlice }, assumptions: [...e.mcpContext.assumptions] } } : {}),
        }));
    };
    const computeStepTrace = (input) => {
        const rawDomain = String(input.domain || '').trim();
        if (rawDomain && !STUDY_TRACE_DOMAINS.includes(rawDomain)) {
            return {
                ok: false,
                error: `Unsupported trace domain "${rawDomain}". Allowed: ${STUDY_TRACE_DOMAINS.join(', ')}.`,
            };
        }
        const cleanArtifactId = input.artifactId ? extractStudyArtifactIdFromUri(input.artifactId) : '';
        const target = cleanArtifactId ? artifacts.get(cleanArtifactId) || null : null;
        if (input.artifactId && !target) {
            return { ok: false, error: `Study artifact "${input.artifactId}" not found.` };
        }
        const mergedParams = {
            ...(target?.state?.parameters || {}),
            ...(input.parameters || {}),
        };
        const trace = computeStepTracePure({
            domain: (rawDomain || target?.trace?.domain || 'successive_percent'),
            title: input.title || (target ? `${target.title} · Execution Trace` : undefined),
            parameters: mergedParams,
            array: input.array,
            target: input.target,
            conceptIds: target?.concepts.map(c => c.id),
            sourceChunkIds: target?.concepts.map(c => c.provenance?.sourceChunkId || '').filter(Boolean),
        });
        const shouldCommit = Boolean(target && input.commit !== false);
        if (target && shouldCommit) {
            target.trace = cloneStudyExecutionTrace(trace);
            target.state.activeTraceStep = 0;
            target.state.lastEventType = 'trace_computed';
            target.state.updatedAt = new Date().toISOString();
            recordEvent({
                artifactId: target.id,
                resourceUri: target.uri,
                direction: 'host_to_iframe',
                method: 'tools/call',
                eventType: 'trace_computed',
                toolName: 'compute_step_trace',
                summary: `Computed ${trace.totalSteps}-step "${trace.domain}" execution trace`,
                payload: { domain: trace.domain, totalSteps: trace.totalSteps, parameters: trace.parameters },
            });
        }
        return {
            ok: true,
            trace: cloneStudyExecutionTrace(trace),
            ...(target ? { resourceUri: target.uri, artifact: cloneStudyArtifactSpec(target) } : {}),
        };
    };
    const updateMalleableControls = (idOrUri, controlsPatch = {}, opts = {}) => {
        const target = resolve(idOrUri);
        if (!target) {
            return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
        }
        const rawCheck = validateMalleableControls(controlsPatch);
        if (!rawCheck.ok) {
            return { ok: false, error: rawCheck.errors[0] };
        }
        const prevControls = sanitizeMalleableControls(target.malleableControls, DEFAULT_STUDY_MALLEABLE_CONTROLS);
        const nextControls = sanitizeMalleableControls(controlsPatch, prevControls);
        const diffs = diffMalleableControls(prevControls, nextControls);
        const summaryLabel = formatMalleableSummary(nextControls);
        const reason = diffs.length > 0
            ? `Malleable controls: ${diffs.map(d => `${d.key}=${d.after}`).join(', ')}`
            : `Malleable controls: ${summaryLabel}`;
        const ops = buildMalleablePatchOps({
            topic: target.topic,
            concepts: target.concepts,
            explainerSegments: target.explainerSegments,
            steps: target.steps,
            slides: target.slides,
            controls: nextControls,
        });
        const patched = applyStudyArtifactJsonPatch(target, ops, {
            baseVersion: opts.baseVersion,
            reason,
        });
        if (!patched.ok || !patched.artifact) {
            return { ok: false, error: patched.error || 'Failed updating malleable controls.' };
        }
        const updatedArt = patched.artifact;
        const maxHints = Math.max(0, updatedArt.question?.hints?.length || 0);
        if (nextControls.scaffoldLevel === 'cold_recall') {
            updatedArt.state.hintTier = 0;
        }
        else if (nextControls.scaffoldLevel === 'worked_example' && maxHints > 0 && updatedArt.state.hintTier === 0) {
            updatedArt.state.hintTier = 1;
        }
        updatedArt.state.lastEventType = 'malleable_controls_changed';
        updatedArt.malleableControls = cloneMalleableControls(nextControls);
        artifacts.set(target.id, updatedArt);
        const summary = `Updated in place v${patched.prevVersion} -> v${patched.version} · ${summaryLabel}`;
        recordEvent({
            artifactId: updatedArt.id,
            resourceUri: updatedArt.uri,
            direction: 'iframe_to_host',
            method: 'tools/call',
            eventType: 'malleable_controls_changed',
            toolName: 'update_malleable_controls',
            summary,
            payload: {
                ...nextControls,
                prevVersion: patched.prevVersion,
                version: patched.version,
                changedKeys: diffs.map(d => d.key),
            },
        });
        return {
            ok: true,
            resourceUri: updatedArt.uri,
            prevVersion: patched.prevVersion,
            version: patched.version,
            controls: cloneMalleableControls(nextControls),
            changed: diffs.length > 0,
            changedPaths: patched.changedPaths,
            historyEntry: patched.historyEntry,
            summary,
            artifact: cloneArtifact(updatedArt),
        };
    };
    const planStudyPedagogy = (idOrUri, input = {}) => {
        const target = resolve(idOrUri);
        if (!target) {
            return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
        }
        let nextLedger = target.symbolLedger || buildSymbolLedgerForTopic({
            topic: target.topic,
            parameters: target.parameters,
            concepts: target.concepts,
        });
        if (Array.isArray(input.symbolLedger) && input.symbolLedger.length > 0) {
            const ledgerValidation = validateSymbolLedger(input.symbolLedger);
            if (!ledgerValidation.ok) {
                return { ok: false, error: ledgerValidation.errors[0] };
            }
            nextLedger = input.symbolLedger
                .map((e, idx) => sanitizeSymbolLedgerEntry(e, idx))
                .filter((e) => e !== null);
        }
        const nextPlan = buildPedagogyPlan({
            topic: target.topic,
            learningObjective: input.learningObjective || target.pedagogyPlan?.learningObjective || target.description,
            concepts: target.concepts,
            symbolLedger: nextLedger,
            ledgerVersion: (target.pedagogyPlan?.ledgerVersion || 0) + 1,
        });
        const prevVersion = target.version;
        target.symbolLedger = nextLedger;
        target.pedagogyPlan = nextPlan;
        target.version += 1;
        target.state.lastEventType = 'pedagogy_planned';
        target.state.updatedAt = new Date().toISOString();
        const hydrated = hydrateStudyArtifactProvenance(target);
        artifacts.set(target.id, hydrated);
        const consistency = checkSymbolLedgerConsistency({
            symbolLedger: hydrated.symbolLedger,
            concepts: hydrated.concepts,
            chartSeries: hydrated.chartSeries,
        });
        recordEvent({
            artifactId: hydrated.id,
            resourceUri: hydrated.uri,
            direction: 'host_to_iframe',
            method: 'tools/call',
            eventType: 'pedagogy_planned',
            toolName: 'plan_study_pedagogy',
            summary: `Planned Symbol Ledger v${nextPlan.ledgerVersion} (${nextLedger.length} symbols, ${consistency.coveragePct}% coverage, spec v${prevVersion}->v${hydrated.version})`,
            payload: {
                ledgerVersion: nextPlan.ledgerVersion,
                symbolCount: nextLedger.length,
                coveragePct: consistency.coveragePct,
            },
        });
        return {
            ok: true,
            resourceUri: hydrated.uri,
            symbolLedger: hydrated.symbolLedger,
            pedagogyPlan: hydrated.pedagogyPlan,
            consistency,
            artifact: cloneArtifact(hydrated),
        };
    };
    const escalateScaffolding = (idOrUri, input = {}) => {
        const target = resolve(idOrUri);
        if (!target) {
            return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
        }
        const action = input.action || 'request_hint';
        const activeQ = target.questions[Math.max(0, Math.min(target.questions.length - 1, Number(target.state.activeQuestionIndex || 0)))] ||
            target.question;
        const nextScaf = escalateCognitiveScaffolding(target.state.scaffolding, action, {
            topic: target.topic,
            question: activeQ,
            symbolLedger: target.symbolLedger || [],
            selectedOptionId: input.selectedOptionId,
            targetStage: input.targetStage,
        });
        target.state.scaffolding = nextScaf;
        target.state.attemptCount = nextScaf.attemptCount;
        target.state.attempts = Math.max(target.state.attempts, nextScaf.attemptCount);
        target.state.hintTier = nextScaf.hintTier;
        target.state.misconceptionTag = nextScaf.misconceptionTag;
        target.state.lastEventType = 'scaffold_escalated';
        target.state.updatedAt = new Date().toISOString();
        target.version += 1;
        const hydrated = hydrateStudyArtifactProvenance(target);
        artifacts.set(target.id, hydrated);
        recordEvent({
            artifactId: hydrated.id,
            resourceUri: hydrated.uri,
            direction: 'host_to_iframe',
            method: 'tools/call',
            eventType: 'scaffold_escalated',
            toolName: 'escalate_scaffolding',
            summary: nextScaf.lastEscalationReason,
            payload: {
                stage: nextScaf.stage,
                hintTier: nextScaf.hintTier,
                attemptCount: nextScaf.attemptCount,
                misconceptionTag: nextScaf.misconceptionTag,
                answerWithheld: nextScaf.answerWithheld,
            },
        });
        return {
            ok: true,
            resourceUri: hydrated.uri,
            scaffolding: { ...nextScaf },
            state: cloneArtifact(hydrated).state,
            artifact: cloneArtifact(hydrated),
        };
    };
    const applyRavRevision = (idOrUri, input = {}) => {
        const target = resolve(idOrUri);
        if (!target) {
            return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
        }
        const prevVersion = target.version;
        const baseOverrides = sanitizeStudyRavVisualOverrides(target.visualOverrides, DEFAULT_STUDY_RAV_VISUAL_OVERRIDES);
        const nextOverrides = sanitizeStudyRavVisualOverrides({ ...baseOverrides, ...(input.visualOverrides || {}) }, baseOverrides);
        target.visualOverrides = nextOverrides;
        let repairedLedgerCount = 0;
        if (input.repairLedger) {
            const rebuiltLedger = buildSymbolLedgerForTopic({
                topic: target.topic,
                parameters: target.parameters,
                concepts: target.concepts,
            });
            if (!Array.isArray(target.symbolLedger) || target.symbolLedger.length === 0) {
                target.symbolLedger = rebuiltLedger;
                repairedLedgerCount += rebuiltLedger.length;
            }
            const ledger = target.symbolLedger || [];
            target.concepts = target.concepts.map((c, idx) => {
                const entry = ledger.find(e => e.conceptId === c.id) ||
                    ledger[idx] ||
                    rebuiltLedger[idx];
                if (!entry)
                    return c;
                if (c.symbol !== entry.symbol || c.colorHex !== entry.colorHex || c.colorToken !== entry.colorToken) {
                    repairedLedgerCount += 1;
                }
                return {
                    ...c,
                    symbol: entry.symbol,
                    colorToken: entry.colorToken,
                    colorHex: entry.colorHex,
                    units: c.units || entry.units,
                };
            });
            target.chartSeries = target.chartSeries.map((s, idx) => {
                const entry = ledger.find(e => e.seriesId === s.id) ||
                    ledger[idx] ||
                    rebuiltLedger[idx];
                if (!entry)
                    return s;
                if (s.symbol !== entry.symbol || s.color !== entry.colorHex) {
                    repairedLedgerCount += 1;
                }
                return {
                    ...s,
                    symbol: entry.symbol,
                    colorToken: entry.colorToken,
                    color: entry.colorHex,
                };
            });
            target.pedagogyPlan = buildPedagogyPlan({
                topic: target.topic,
                learningObjective: target.pedagogyPlan?.learningObjective || target.description,
                concepts: target.concepts,
                symbolLedger: ledger,
                ledgerVersion: (target.pedagogyPlan?.ledgerVersion || 1) + 1,
            });
        }
        target.version += 1;
        target.state.lastEventType = 'rav_revised';
        target.state.updatedAt = new Date().toISOString();
        const reason = cleanText(input.rationale || `RaV revision #${input.attempt || 1}`, 140);
        target.patchHistory = [
            {
                version: target.version,
                prevVersion,
                opsCount: 1,
                paths: ['/visualOverrides', ...(input.repairLedger ? ['/symbolLedger'] : [])],
                reason,
                ts: target.state.updatedAt,
            },
            ...target.patchHistory,
        ].slice(0, 24);
        const hydrated = hydrateStudyArtifactProvenance(target);
        artifacts.set(target.id, hydrated);
        recordEvent({
            artifactId: hydrated.id,
            resourceUri: hydrated.uri,
            direction: 'host_to_iframe',
            method: 'tools/call',
            eventType: 'rav_revised',
            toolName: 'verify_study_artifact',
            summary: `${reason} (spec v${prevVersion}->v${hydrated.version})`,
            payload: {
                attempt: Number(input.attempt || 1),
                visualOverrides: nextOverrides,
                repairedLedgerCount,
                version: hydrated.version,
            },
        });
        return {
            ok: true,
            resourceUri: hydrated.uri,
            repairedLedgerCount,
            artifact: cloneArtifact(hydrated),
        };
    };
    const recordRavResult = (idOrUri, summary) => {
        const target = resolve(idOrUri);
        if (!target) {
            return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
        }
        const cleanSummary = {
            ...summary,
            domSummary: { ...summary.domSummary },
            checklist: summary.checklist.map(c => ({ ...c })),
            revisions: summary.revisions.map(r => ({
                ...r,
                targetDefects: [...r.targetDefects],
                appliedOverrides: { ...r.appliedOverrides },
            })),
        };
        target.ravSummary = cleanSummary;
        target.state.ravSummary = cleanSummary;
        target.state.lastEventType = 'rav_verified';
        target.state.updatedAt = new Date().toISOString();
        artifacts.set(target.id, target);
        recordEvent({
            artifactId: target.id,
            resourceUri: target.uri,
            direction: 'host_to_iframe',
            method: 'tools/call',
            eventType: 'rav_verified',
            toolName: 'verify_study_artifact',
            summary: `RaV ${cleanSummary.passed ? 'PASSED' : 'FLAGGED'} (${cleanSummary.overallScore}/100, revisions=${cleanSummary.revisionCount}/${cleanSummary.maxRevisions}, runner=${cleanSummary.runner})`,
            payload: {
                passed: cleanSummary.passed,
                overallScore: cleanSummary.overallScore,
                revisionCount: cleanSummary.revisionCount,
                runner: cleanSummary.runner,
            },
        });
        return {
            ok: true,
            artifact: cloneArtifact(target),
        };
    };
    const verifyArtifactStatic = (idOrUri, options = {}) => {
        const startedMs = Date.now();
        const initialTarget = resolve(idOrUri);
        if (!initialTarget) {
            const emptyChecklist = evaluateStudyRavChecklist({
                artifactTitle: 'Missing artifact',
                conceptCount: 0,
                hasTrace: false,
                hasQuestion: false,
                hasPedagogyPlan: false,
                symbolConsistency: { ok: false, coveragePct: 0, issues: [] },
                captures: [],
            });
            const now = new Date().toISOString();
            const missingSummary = {
                verified: false,
                passed: false,
                runner: 'structural_probe',
                vlmUsed: false,
                revisionCount: 0,
                maxRevisions: STUDY_RAV_MAX_REVISIONS,
                overallScore: 0,
                domSummary: {
                    maxOverflowPx: 0,
                    overlapCount: 0,
                    clippedCount: 0,
                    consoleErrorCount: 1,
                    interactiveStagesChanged: 0,
                },
                checklist: emptyChecklist.checklist,
                revisions: [],
                verifiedAt: now,
            };
            return {
                ok: false,
                artifactId: idOrUri,
                resourceUri: idOrUri,
                specVersion: 0,
                phases: [...STUDY_RAV_PHASES],
                vlmSummary: 'Artifact not found.',
                captures: [],
                critic: emptyChecklist,
                durationMs: Date.now() - startedMs,
                ...missingSummary,
            };
        }
        const maxRevs = Math.max(0, Math.min(STUDY_RAV_MAX_REVISIONS, Number(options.maxRevisions ?? STUDY_RAV_MAX_REVISIONS)));
        const simDefect = options.simulateDefect || null;
        if (simDefect === 'ledger_drift' && Array.isArray(initialTarget.concepts) && initialTarget.concepts[0]) {
            initialTarget.concepts[0] = { ...initialTarget.concepts[0], colorHex: '#000000', symbol: 'DRIFT?' };
        }
        else if (simDefect === 'svg_crowding') {
            initialTarget.visualOverrides = sanitizeStudyRavVisualOverrides({
                ...DEFAULT_STUDY_RAV_VISUAL_OVERRIDES,
                svgHeight: 118,
                nodeGapScale: 1,
                compactLabels: false,
            });
        }
        else if (simDefect === 'overflow') {
            initialTarget.visualOverrides = sanitizeStudyRavVisualOverrides({
                ...DEFAULT_STUDY_RAV_VISUAL_OVERRIDES,
                wrapTextCss: false,
                compactLabels: false,
                paddingScale: 1,
            });
        }
        const revisions = [];
        let latestCaptures = [];
        let latestCritic = evaluateStudyRavChecklist({
            artifactTitle: initialTarget.title,
            conceptCount: initialTarget.concepts.length,
            hasTrace: Boolean(initialTarget.trace?.snapshots?.length),
            hasQuestion: Boolean(initialTarget.questions?.length),
            hasPedagogyPlan: Boolean(initialTarget.pedagogyPlan && initialTarget.symbolLedger?.length),
            visualOverrides: initialTarget.visualOverrides,
            symbolConsistency: checkSymbolLedgerConsistency({
                symbolLedger: initialTarget.symbolLedger,
                concepts: initialTarget.concepts,
                chartSeries: initialTarget.chartSeries,
            }),
            captures: [],
        });
        for (let attempt = 0; attempt <= maxRevs; attempt += 1) {
            const current = getArtifact(initialTarget.id);
            const overrides = sanitizeStudyRavVisualOverrides(current.visualOverrides, DEFAULT_STUDY_RAV_VISUAL_OVERRIDES);
            const count = current.concepts.length;
            const gap = Math.round(22 * overrides.nodeGapScale);
            const singleRowW = Math.min(120, Math.floor((536 - (count - 1) * gap) / Math.max(1, count)));
            const useMultiRow = count > 4 || overrides.nodeGapScale > 1.15 || overrides.svgHeight >= 168;
            const cols = useMultiRow ? (count <= 4 ? 2 : 3) : count;
            const rects = current.concepts.map((c, idx) => {
                if (useMultiRow) {
                    const r = Math.floor(idx / cols);
                    const col = idx % cols;
                    const cellW = Math.min(148, Math.floor((524 - (cols - 1) * 20) / cols));
                    return {
                        id: c.id,
                        kind: 'svg_node',
                        label: c.label,
                        x: 16 + col * (cellW + Math.round(18 * overrides.nodeGapScale)),
                        y: 12 + r * (50 + Math.round(18 * overrides.nodeGapScale)),
                        width: cellW,
                        height: 50,
                    };
                }
                const crampedWidth = simDefect === 'svg_crowding' && attempt === 0 ? singleRowW + 28 : singleRowW;
                return {
                    id: c.id,
                    kind: 'svg_node',
                    label: c.label,
                    x: 12 + idx * (singleRowW + gap),
                    y: idx % 2 === 0 ? 16 : 58,
                    width: crampedWidth,
                    height: 48,
                };
            });
            const overlaps = detectDomBoundingBoxOverlaps(rects, 1);
            const overflowPx = simDefect === 'overflow' && attempt === 0 && !overrides.wrapTextCss ? 64 : 0;
            const baseDiag = {
                viewportWidth: 900,
                viewportHeight: 760,
                scrollWidth: 900 + overflowPx,
                overflowPx,
                clippedElements: simDefect === 'overflow' && attempt === 0 && !overrides.wrapTextCss
                    ? [{ selector: '.node-btn', text: current.concepts[0]?.label || 'Label', scrollWidth: 260, clientWidth: 196 }]
                    : [],
                overlappingPairs: overlaps,
                consoleErrors: [],
                interactiveCount: current.concepts.length + current.steps.length + current.questions.length,
                renderedLedgerCount: (current.symbolLedger || []).length,
                svgNodeCount: current.concepts.length,
                svgLabelCount: current.concepts.length * 2,
            };
            const nowIso = new Date().toISOString();
            latestCaptures = [
                {
                    stage: 'initial',
                    label: 'Before Interaction (Concept Map)',
                    activeView: 'map',
                    summaryText: `${current.concepts.length} concept nodes · SVG ${overrides.svgHeight}px`,
                    stateChanged: false,
                    domDiagnostics: baseDiag,
                    capturedAt: nowIso,
                },
                {
                    stage: 'during',
                    label: 'During Interaction (Node + Trace Scrub)',
                    activeView: 'timeline',
                    summaryText: `Switched view -> timeline (${current.trace?.totalSteps || 0} trace steps)`,
                    stateChanged: true,
                    domDiagnostics: { ...baseDiag, overflowPx: 0, scrollWidth: 900, overlappingPairs: [], clippedElements: [] },
                    capturedAt: nowIso,
                },
                {
                    stage: 'after',
                    label: 'After Interaction (Scaffolded Quiz)',
                    activeView: 'quiz',
                    summaryText: `Switched view -> quiz (${current.questions.length} item(s))`,
                    stateChanged: true,
                    domDiagnostics: { ...baseDiag, overflowPx: 0, scrollWidth: 900, overlappingPairs: [], clippedElements: [] },
                    capturedAt: nowIso,
                },
            ];
            const consistency = checkSymbolLedgerConsistency({
                symbolLedger: current.symbolLedger,
                concepts: current.concepts,
                chartSeries: current.chartSeries,
            });
            latestCritic = evaluateStudyRavChecklist({
                artifactTitle: current.title,
                conceptCount: current.concepts.length,
                hasTrace: Boolean(current.trace?.snapshots?.length),
                hasQuestion: Boolean(current.questions?.length),
                hasPedagogyPlan: Boolean(current.pedagogyPlan && current.symbolLedger?.length),
                visualOverrides: overrides,
                symbolConsistency: consistency,
                captures: latestCaptures,
            });
            if (latestCritic.passed || attempt >= maxRevs) {
                break;
            }
            const plan = planStudyRavRevisionPatch({
                attempt: attempt + 1,
                currentOverrides: overrides,
                defects: latestCritic.defects,
                conceptCount: current.concepts.length,
            });
            if (!plan.shouldRevise) {
                break;
            }
            const revised = applyRavRevision(current.id, {
                visualOverrides: plan.nextOverrides,
                repairLedger: plan.repairLedger,
                rationale: plan.rationale,
                attempt: attempt + 1,
            });
            revisions.push({
                attempt: attempt + 1,
                patchId: `rav-patch-${attempt + 1}`,
                rationale: plan.rationale,
                targetDefects: [...plan.targetDefects],
                appliedOverrides: { ...plan.appliedDelta },
                repairedLedgerCount: Number(revised.repairedLedgerCount || 0),
                ts: new Date().toISOString(),
            });
        }
        const finalArtifact = getArtifact(initialTarget.id);
        const verifiedAt = new Date().toISOString();
        const firstDiag = latestCaptures[0]?.domDiagnostics;
        const summary = {
            verified: true,
            passed: latestCritic.passed,
            runner: 'structural_probe',
            vlmUsed: false,
            revisionCount: revisions.length,
            maxRevisions: maxRevs,
            overallScore: latestCritic.overallScore,
            domSummary: {
                maxOverflowPx: Math.max(...latestCaptures.map(c => c.domDiagnostics.overflowPx), 0),
                overlapCount: latestCaptures.reduce((n, c) => n + c.domDiagnostics.overlappingPairs.length, 0),
                clippedCount: latestCaptures.reduce((n, c) => n + c.domDiagnostics.clippedElements.length, 0),
                consoleErrorCount: firstDiag ? firstDiag.consoleErrors.length : 0,
                interactiveStagesChanged: latestCaptures.filter(c => c.stage !== 'initial' && c.stateChanged).length,
            },
            checklist: latestCritic.checklist,
            revisions,
            verifiedAt,
        };
        recordRavResult(finalArtifact.id, summary);
        const updatedFinal = getArtifact(finalArtifact.id);
        return {
            ok: true,
            artifactId: updatedFinal.id,
            resourceUri: updatedFinal.uri,
            specVersion: updatedFinal.version,
            phases: [...STUDY_RAV_PHASES],
            vlmSummary: 'Deterministic structural & bounding-box probe completed (offline mode).',
            captures: latestCaptures,
            critic: latestCritic,
            durationMs: Math.max(1, Date.now() - startedMs),
            ...summary,
            artifact: updatedFinal,
        };
    };
    return {
        createArtifact,
        getArtifact,
        listArtifacts,
        listResources,
        updateArtifactState,
        patchArtifactSchema,
        gradeInteraction,
        handleBridgeEvent,
        computeStepTrace,
        updateMalleableControls,
        planStudyPedagogy,
        escalateScaffolding,
        applyRavRevision,
        recordRavResult,
        verifyArtifactStatic,
        getEventLog,
    };
}
//# sourceMappingURL=mcp-study-ui-bridge.js.map