import { STUDY_ABSTRACTION_LEVELS, STUDY_ANALOGY_DOMAINS, STUDY_DEPTH_LEVELS, STUDY_SCAFFOLD_LEVELS, } from './mcp-study-malleable.js';
import { STUDY_SCAFFOLDING_LADDER, } from './mcp-study-pedagogy.js';
import { buildDynamicArtifactCsp, sanitizeUntrustedSourceText, } from './mcp-study-security.js';
export const MCP_APP_HTML_MIME = 'text/html;profile=mcp-app';
export const MCP_STUDY_UI_URI_PREFIX = 'ui://study/';
export const MCP_STUDY_APPS_CSP = buildDynamicArtifactCsp().httpHeaderCsp;
export const MCP_STUDY_APPS_META_CSP = buildDynamicArtifactCsp().metaCsp;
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
    'record_memory_event',
    'get_memory_state',
    'create_contrast_artifact',
    'inspect_artifact_security',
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
                    enum: [
                        'successive_percent',
                        'compound_growth',
                        'binary_search',
                        'gradient_descent',
                        'mixture_replacement',
                        'circular_seating',
                        'floor_constraint',
                        'dijkstra_shortest_path',
                    ],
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
    {
        name: 'record_memory_event',
        description: 'Persist a learner interaction event (conceptId, correct, hintTier, responseTimeMs, confusedWith) into the LECTOR adaptive memory store, recompute semantic interference & co-mistake pair scores, and optionally auto-generate a Side-by-Side Contrast Artifact on miss.',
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
                conceptId: { type: 'string', description: 'Concept ID practiced or missed' },
                conceptLabel: { type: 'string', description: 'Optional human-readable concept label' },
                correct: { type: 'boolean', description: 'Whether the learner answered correctly' },
                hintTier: { type: 'integer', description: 'Highest hint tier used (0-4)' },
                responseTimeMs: { type: 'integer', description: 'Response latency in milliseconds' },
                confusedWith: { type: 'string', description: 'Optional confusable sibling concept ID' },
                misconceptionTag: { type: 'string', description: 'Optional symbolic misconception tag' },
                autoContrast: { type: 'boolean', description: 'Auto-generate a Side-by-Side Contrast Artifact when correct=false' },
            },
            required: ['conceptId', 'correct'],
        },
    },
    {
        name: 'get_memory_state',
        description: 'Return the LECTOR adaptive memory snapshot including per-concept stability/retention/interference-adjusted intervals, ranked semantic interference & co-mistake pairs, due review queue, and Irec just-in-time Socratic recall callouts.',
        annotations: { readOnlyHint: true, destructiveHint: false },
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
                artifactId: { type: 'string', description: 'Optional artifact ID or URI to compute targeted Irec JIT callouts' },
            },
        },
    },
    {
        name: 'create_contrast_artifact',
        description: 'Generate a Side-by-Side Contrast Artifact (ui://study/contrast-<a>-vs-<b>) comparing missed concept A against its highest-interference confusable sibling B with shared cues, discriminator table, and targeted recall check.',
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
                artifactId: { type: 'string', description: 'Optional source artifact ID or URI' },
                conceptAId: { type: 'string', description: 'Target/missed concept ID' },
                conceptBId: { type: 'string', description: 'Optional confusable sibling concept ID (auto-selected by semantic similarity + co-mistake rate if omitted)' },
            },
        },
    },
    {
        name: 'inspect_artifact_security',
        description: 'Run static and schema safety inspection on MCP tool metadata, user-provided source text, and rendered ui:// HTML before registration or rendering to block hidden prompt overrides, unauthorized outbound calls, and deceptive overlays.',
        annotations: { readOnlyHint: true, destructiveHint: false },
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
                artifactId: { type: 'string', description: 'Optional artifact ID or URI to inspect' },
                allowlistScriptOrigins: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional HTTPS origins explicitly allowlisted for script-src (defaults to none)',
                },
                allowlistConnectOrigins: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional HTTPS origins explicitly allowlisted for connect-src (defaults to none)',
                },
                probeHtml: { type: 'string', description: 'Optional raw HTML snippet to test against static sandbox inspection' },
                probeTools: {
                    type: 'array',
                    items: { type: 'object' },
                    description: 'Optional tool metadata definitions to scan for MCPTox poisoning patterns',
                },
            },
        },
    },
];
export function escapeHtmlSafe(val) {
    return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
export function cleanText(val, maxLen) {
    return sanitizeUntrustedSourceText(val, maxLen).text;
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
    return /^ui:\/\/study\/[a-z0-9][a-z0-9_-]{0,63}$/i.test(String(uri ?? '').trim());
}
export function extractStudyArtifactIdFromUri(uriOrId) {
    const raw = String(uriOrId ?? '').trim();
    if (!raw)
        return '';
    if (raw.includes('://') || /^[a-z][a-z0-9+.-]*:/i.test(raw)) {
        if (!isStudyArtifactUri(raw))
            return '';
        return sanitizeStudyArtifactId(raw.slice(MCP_STUDY_UI_URI_PREFIX.length));
    }
    return sanitizeStudyArtifactId(raw);
}
//# sourceMappingURL=mcp-study-ui-protocol.js.map