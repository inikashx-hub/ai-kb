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

import {
  type StudyArtifactNode,
  type StudyArtifactParameter,
  type StudyArtifactQuestion,
  type StudyArtifactSpec,
  type StudyArtifactState,
  type StudyConcept,
  type StudyEdge,
  type StudyJsonPatchOp,
  type StudyPatchApplyResult,
  type StudyPatchHistoryEntry,
  type StudySourceRef,
  type StudyStep,
  applyStudyArtifactJsonPatch,
  cloneStudyArtifactSpec,
} from './mcp-study-schema.js';

export * from './mcp-study-schema.js';

export const MCP_APP_HTML_MIME = 'text/html;profile=mcp-app';
export const MCP_STUDY_UI_URI_PREFIX = 'ui://study/';
export const MCP_STUDY_APPS_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none';";
export const MCP_STUDY_APPS_META_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";

export const MCP_STUDY_TOOL_NAMES = [
  'create_study_artifact',
  'update_artifact_state',
  'grade_interaction',
  'patch_artifact_schema',
] as const;

export type StudyBridgeEventType =
  | 'answer_submitted'
  | 'node_clicked'
  | 'request_hint'
  | 'parameter_changed';

export const STUDY_BRIDGE_EVENT_TYPES: readonly StudyBridgeEventType[] = [
  'answer_submitted',
  'node_clicked',
  'request_hint',
  'parameter_changed',
];

export const ALLOWED_STUDY_BRIDGE_METHODS = [
  'ui/event',
  'ui/resize',
  'tools/call',
  'resources/read',
] as const;

export type StudyBridgeMethod = (typeof ALLOWED_STUDY_BRIDGE_METHODS)[number];

export interface StudyBridgeEventRecord {
  id: string;
  artifactId: string;
  resourceUri: string;
  direction: 'iframe_to_host' | 'host_to_iframe';
  method: string;
  eventType: string;
  toolName: string;
  summary: string;
  payload: Record<string, unknown>;
  ts: string;
}

export interface StudyGradeResult {
  ok: true;
  artifactId: string;
  resourceUri: string;
  correct: boolean;
  selectedOptionId: string;
  correctOptionId: string;
  score: number;
  maxScore: number;
  attempts: number;
  streak: number;
  feedback: string;
  explanation: string;
  glows: string[];
  grows: string[];
  state: StudyArtifactState;
}

export interface StudyBridgeValidationResult {
  ok: boolean;
  error?: string;
  id?: string | number | null;
  method?: StudyBridgeMethod;
  eventType?: StudyBridgeEventType;
  height?: number;
  params?: Record<string, unknown>;
}

export interface StudyToolDefinition {
  name: string;
  description: string;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
  };
  _meta: {
    ui: {
      resourceUri: string;
      mimeType: string;
      visibility: Array<'model' | 'app'>;
    };
  };
  inputSchema: Record<string, unknown>;
}

export const STUDY_UI_ARTIFACT_TOOLS: StudyToolDefinition[] = [
  {
    name: 'create_study_artifact',
    description:
      'Create an interactive HTML/JS study artifact exposed as a ui://study/<id> MCP Apps resource (text/html;profile=mcp-app) with bidirectional JSON-RPC postMessage events.',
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
    description:
      'Update interactive state (selectedNodeId, parameters, hintTier) on an existing ui://study/<id> MCP Apps resource and return the synchronized state.',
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
    description:
      'Grade a learner answer_submitted interaction on a ui://study/<id> artifact, update attempt/streak state, and return structured Glows & Grows feedback.',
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
    description:
      'Incrementally mutate the canonical StudyArtifactSpec JSON model (concepts, edges, steps, questions, parameters, sourceRefs, title, topic, description) using atomic RFC 6902 JSON Patch ops instead of regenerating HTML.',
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
];

function escapeHtmlSafe(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanText(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeStudyArtifactId(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^ui:\/\/study\//i, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned;
}

export function buildStudyArtifactUri(id: string): string {
  const clean = sanitizeStudyArtifactId(id) || 'artifact';
  return `${MCP_STUDY_UI_URI_PREFIX}${clean}`;
}

export function isStudyArtifactUri(uri: unknown): boolean {
  return /^ui:\/\/study\/[a-z0-9][a-z0-9._-]{0,63}$/i.test(String(uri ?? '').trim());
}

export function extractStudyArtifactIdFromUri(uriOrId: unknown): string {
  const raw = String(uriOrId ?? '').trim();
  if (!raw) return '';
  if (/^ui:\/\/study\//i.test(raw)) {
    return sanitizeStudyArtifactId(raw.slice(MCP_STUDY_UI_URI_PREFIX.length));
  }
  return sanitizeStudyArtifactId(raw);
}

function buildSeedArtifacts(): StudyArtifactSpec[] {
  const nowIso = '2026-01-15T09:00:00.000Z';
  const diId = 'seed-di-ratios';
  const diUri = buildStudyArtifactUri(diId);
  const concepts: StudyConcept[] = [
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
  const edges: StudyEdge[] = [
    { id: 'e-base-rise', sourceId: 'base', targetId: 'rise', label: '× (1 + r/100)', relation: 'leads_to' },
    { id: 'e-rise-drop', sourceId: 'rise', targetId: 'drop', label: '× (1 − d/100)', relation: 'leads_to' },
    { id: 'e-drop-net', sourceId: 'drop', targetId: 'net', label: 'compare to B_0', relation: 'applies_to' },
  ];
  const steps: StudyStep[] = [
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
  const question: StudyArtifactQuestion = {
    id: 'q-di-net',
    prompt: 'A quantity increases by 20% and then decreases by 20%. What is the exact net percentage change?',
    options: [
      { id: 'a', label: '0% (no net change)' },
      { id: 'b', label: '−4% (net decrease)' },
      { id: 'c', label: '+4% (net increase)' },
      { id: 'd', label: '−2% (net decrease)' },
    ],
    correctOptionId: 'b',
    explanation: '100 × 1.20 = 120, then 120 × 0.80 = 96. The formula gives 20 − 20 − (20×20)/100 = −4%.',
    hints: [
      'Check whether the 20% decrease applies to 100 or to the new raised value 120.',
      'Compute 100 × 1.20 × 0.80, or apply Net % = r − d − (r × d) / 100.',
      'With r = 20 and d = 20: (20 × 20) / 100 = 4, so the result is a 4% decrease.',
    ],
  };
  const sourceRefs: StudySourceRef[] = [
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
  return [
    {
      id: diId,
      uri: diUri,
      title: 'Successive Percentage & Base-Shift Lab',
      subject: 'Quant',
      topic: 'Percentage Change & Ratios',
      description:
        'Explore how multiplying factors compose when a base rises and then falls, then answer a targeted check.',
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
      sourceRefs,
      state: {
        selectedNodeId: 'base',
        selectedStepId: 'step-1',
        activeQuestionIndex: 0,
        parameters: { markupPct: 20, discountPct: 20 },
        hintTier: 0,
        lastAnswerOptionId: '',
        lastAnswerCorrect: null,
        lastFeedback: '',
        attempts: 0,
        correctCount: 0,
        streak: 0,
        lastEventType: 'initialized',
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
    },
  ];
}

function buildDefaultArtifactFromInput(rawInput: Record<string, unknown>, id: string): StudyArtifactSpec {
  const nowIso = new Date().toISOString();
  const title = cleanText(rawInput.title || 'Interactive Study Widget', 100) || 'Interactive Study Widget';
  const subject = cleanText(rawInput.subject || 'General', 40) || 'General';
  const topic = cleanText(rawInput.topic || title, 80) || title;
  const description =
    cleanText(
      rawInput.description ||
        `Interactive MCP ui:// study artifact for ${topic}. Click nodes, tune parameters, request progressive hints, and submit answers over JSON-RPC postMessage.`,
      280
    ) || '';
  const uri = buildStudyArtifactUri(id);

  const rawNodes = Array.isArray(rawInput.nodes) ? rawInput.nodes : [];
  const nodes: StudyArtifactNode[] =
    rawNodes.length >= 2
      ? rawNodes.slice(0, 6).map((n, idx) => {
          const obj = n && typeof n === 'object' ? (n as Record<string, unknown>) : {};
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
  const parameters: StudyArtifactParameter[] =
    rawParams.length >= 1
      ? rawParams.slice(0, 4).map((p, idx) => {
          const obj = p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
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
  const options =
    rawOptions.length >= 2
      ? rawOptions.slice(0, 6).map((opt, idx) => {
          const obj = opt && typeof opt === 'object' ? (opt as Record<string, unknown>) : {};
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
  const hints =
    rawHints.length > 0
      ? rawHints.slice(0, 4).map(h => cleanText(h, 200)).filter(Boolean)
      : [
          `Compare what changes in ${topic} when you move the parameter slider from its minimum to maximum.`,
          'Notice whether the slope or baseline changes when the parameter shifts.',
          `Re-read the Key Mechanism node to map directly to option "${correctOptionId.toUpperCase()}".`,
        ];

  const paramState: Record<string, number> = {};
  for (const param of parameters) {
    paramState[param.key] = param.value;
  }

  const concepts: StudyConcept[] = nodes.map((n, idx) => ({
    ...n,
    role: idx === 0 ? 'foundation' : idx === 1 ? 'mechanism' : idx === 2 ? 'edge_case' : 'transfer',
  }));
  const rawEdges = Array.isArray(rawInput.edges) ? rawInput.edges : [];
  const conceptIdSet = new Set(concepts.map(c => c.id));
  const edges: StudyEdge[] = rawEdges.length
    ? rawEdges
        .slice(0, 16)
        .map((e, idx): StudyEdge | null => {
          const obj = e && typeof e === 'object' ? (e as Record<string, unknown>) : {};
          const sourceId = sanitizeStudyArtifactId(obj.sourceId || '');
          const targetId = sanitizeStudyArtifactId(obj.targetId || '');
          if (!conceptIdSet.has(sourceId) || !conceptIdSet.has(targetId)) return null;
          return {
            id: sanitizeStudyArtifactId(obj.id || `edge-${idx + 1}`) || `edge-${idx + 1}`,
            sourceId,
            targetId,
            label: cleanText(obj.label || 'leads to', 48),
            relation: 'leads_to',
          };
        })
        .filter((item): item is StudyEdge => item !== null)
    : concepts.slice(0, -1).map((c, idx) => ({
        id: `edge-${idx + 1}`,
        sourceId: c.id,
        targetId: concepts[idx + 1].id,
        label: idx === 0 ? 'drives' : idx === 1 ? 'tests' : 'verifies',
        relation: idx === 2 ? 'applies_to' : 'leads_to',
      }));

  const rawSteps = Array.isArray(rawInput.steps) ? rawInput.steps : [];
  const steps: StudyStep[] = rawSteps.length
    ? rawSteps.slice(0, 10).map((s, idx) => {
        const obj = s && typeof s === 'object' ? (s as Record<string, unknown>) : {};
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
  const sourceRefs: StudySourceRef[] = rawSourceRefs.length
    ? rawSourceRefs.slice(0, 10).map((r, idx) => {
        const obj = r && typeof r === 'object' ? (r as Record<string, unknown>) : {};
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

  const primaryQuestion: StudyArtifactQuestion = {
    id: `q-${id}`,
    prompt:
      cleanText(
        rawInput.questionPrompt ||
          `In "${title}", which statement accurately describes how the core model behaves when you vary the primary parameter?`,
        280
      ) || `Check your understanding of ${topic}.`,
    options,
    correctOptionId,
    explanation:
      cleanText(
        rawInput.explanation ||
          `In ${topic}, varying the primary parameter adjusts the output directly along the modeled relationship shown above.`,
        280
      ) || '',
    hints,
  };

  return {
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
    sourceRefs,
    state: {
      selectedNodeId: concepts[0]?.id || '',
      selectedStepId: steps[0]?.id || '',
      activeQuestionIndex: 0,
      parameters: paramState,
      hintTier: 0,
      lastAnswerOptionId: '',
      lastAnswerCorrect: null,
      lastFeedback: '',
      attempts: 0,
      correctCount: 0,
      streak: 0,
      lastEventType: 'initialized',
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
  };
}

function cloneArtifact(a: StudyArtifactSpec): StudyArtifactSpec {
  return cloneStudyArtifactSpec(a);
}

export function buildStudyBridgeJsonRpcRequest({
  id = `rpc-${Date.now().toString(36)}`,
  method,
  params = {},
  nonce,
}: {
  id?: string | number | null;
  method: StudyBridgeMethod;
  params?: Record<string, unknown>;
  nonce: string;
}): Record<string, unknown> {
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

export function validateStudyBridgeJsonRpcMessage(
  data: unknown,
  expectedNonce = ''
): StudyBridgeValidationResult {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: 'Invalid JSON-RPC envelope.' };
  }
  const msg = data as Record<string, unknown>;
  if (msg.jsonrpc !== '2.0') {
    return { ok: false, error: 'Expected jsonrpc "2.0".' };
  }
  const method = String(msg.method || '').trim() as StudyBridgeMethod;
  if (!ALLOWED_STUDY_BRIDGE_METHODS.includes(method)) {
    return { ok: false, error: `Disallowed bridge method "${method}".` };
  }
  const rawParams = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)
    ? (msg.params as Record<string, unknown>)
    : {};
  let serialized = '';
  try {
    serialized = JSON.stringify(rawParams);
  } catch {
    return { ok: false, error: 'Unserializable bridge params.' };
  }
  if (serialized.length > 16_000) {
    return { ok: false, error: 'Bridge params exceed 16 KB limit.' };
  }
  const meta = rawParams._meta && typeof rawParams._meta === 'object' && !Array.isArray(rawParams._meta)
    ? (rawParams._meta as Record<string, unknown>)
    : {};
  const msgNonce = String(meta.bridgeNonce ?? msg.nonce ?? '');
  if (!expectedNonce || msgNonce !== String(expectedNonce)) {
    return { ok: false, error: 'Invalid sandbox bridge nonce.' };
  }
  const id =
    typeof msg.id === 'string' || typeof msg.id === 'number' || msg.id === null
      ? msg.id
      : null;

  if (method === 'ui/resize') {
    const height = Math.max(220, Math.min(1400, Math.round(Number(rawParams.height) || 460)));
    return { ok: true, id, method, height, params: { height } };
  }

  if (method === 'ui/event') {
    const eventType = String(rawParams.eventType || '').trim() as StudyBridgeEventType;
    if (!STUDY_BRIDGE_EVENT_TYPES.includes(eventType)) {
      return { ok: false, error: `Unsupported bridge eventType "${eventType}".` };
    }
    const cleanPayload = rawParams.payload && typeof rawParams.payload === 'object' && !Array.isArray(rawParams.payload)
      ? (rawParams.payload as Record<string, unknown>)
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
        payload: JSON.parse(JSON.stringify(cleanPayload)) as Record<string, unknown>,
      },
    };
  }

  return {
    ok: true,
    id,
    method,
    params: JSON.parse(serialized) as Record<string, unknown>,
  };
}

export function renderStudyArtifactHtml(
  artifact: StudyArtifactSpec,
  { bridgeNonce = '' }: { bridgeNonce?: string } = {}
): string {
  const safeNonce = String(bridgeNonce || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const safeArtifactJson = JSON.stringify(artifact).replace(/</g, '\\u003c');
  const title = escapeHtmlSafe(artifact.title);

  return `<!DOCTYPE html>
<html lang="en">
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
    padding: 12px;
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
  .list-item strong { color: #f1f5f9; }
  .list-item-meta { color: var(--muted); font-size: 11.5px; margin-top: 2px; }
  .q-tabs { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 8px; }
</style>
</head>
<body>
<div class="shell" id="appRoot">
  <div class="head">
    <div>
      <h1 id="artTitle">${title}</h1>
      <div class="meta-line" id="artMeta">${escapeHtmlSafe(artifact.subject)} &middot; ${escapeHtmlSafe(artifact.topic)} &middot; ${escapeHtmlSafe(artifact.uri)}</div>
    </div>
    <div class="meta-line" id="artMime">text/html;profile=mcp-app &middot; v${Number(artifact.version || 1)}</div>
  </div>
  <div class="meta-line" id="artDesc">${escapeHtmlSafe(artifact.description)}</div>
  <div class="grid">
    <section class="panel" aria-label="Concept nodes">
      <h2 class="panel-title">Concept Map &amp; Edges (click to emit node_clicked)</h2>
      <div class="node-grid" id="nodeGrid"></div>
      <div class="edge-row" id="edgeRow"></div>
      <div class="node-detail" id="nodeDetail"></div>
    </section>
    <section class="panel" aria-label="Interactive parameters">
      <h2 class="panel-title">Parameters (slide to emit parameter_changed)</h2>
      <div id="paramWrap"></div>
      <div class="viz-wrap">
        <svg id="vizSvg" viewBox="0 0 300 72" width="100%" height="72" role="img" aria-label="Parameter outcome comparison"></svg>
        <div class="viz-caption" id="vizCaption"></div>
      </div>
    </section>
  </div>
  <section class="panel" aria-label="Steps and source references">
    <div class="subtabs" role="tablist">
      <button type="button" class="tab-btn active" id="tabStepsBtn" role="tab" aria-selected="true">Steps Walkthrough</button>
      <button type="button" class="tab-btn" id="tabSourcesBtn" role="tab" aria-selected="false">Source Refs</button>
    </div>
    <div id="stepsPane" class="list-stack"></div>
    <div id="sourcesPane" class="list-stack" style="display:none;"></div>
  </section>
  <section class="panel" aria-label="Formative check">
    <h2 class="panel-title">Quick Check (submit to emit answer_submitted &middot; hint to emit request_hint)</h2>
    <div class="q-tabs" id="qTabs"></div>
    <div id="qPrompt" style="font-weight:600;"></div>
    <div class="options" id="qOptions"></div>
    <div class="actions">
      <button type="button" class="btn btn-primary" id="submitAnswerBtn">Submit Answer</button>
      <button type="button" class="btn" id="requestHintBtn">Request Hint</button>
      <span class="stats-line" id="statsLine"></span>
    </div>
    <div id="hintBox" class="feedback hint" style="display:none;"></div>
    <div id="gradeBox" class="feedback" style="display:none;"></div>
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
  var activeQIdx = (ARTIFACT.state && Number(ARTIFACT.state.activeQuestionIndex)) || 0;

  function getConcepts() {
    return Array.isArray(ARTIFACT.concepts) && ARTIFACT.concepts.length ? ARTIFACT.concepts : (ARTIFACT.nodes || []);
  }
  function getQuestions() {
    return Array.isArray(ARTIFACT.questions) && ARTIFACT.questions.length ? ARTIFACT.questions : [ARTIFACT.question];
  }
  function getActiveQuestion() {
    var qs = getQuestions();
    if (activeQIdx >= qs.length) activeQIdx = 0;
    return qs[activeQIdx] || qs[0];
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
  }

  function renderNodes() {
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
      var btn = el("button", "node-btn" + (n.id === activeId ? " active" : ""), n.label);
      btn.type = "button";
      btn.addEventListener("click", function() {
        ARTIFACT.state.selectedNodeId = n.id;
        renderNodes();
        emitEvent("node_clicked", { nodeId: n.id, label: n.label });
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

  function renderStepsAndSources() {
    var stepsBtn = document.getElementById("tabStepsBtn");
    var srcBtn = document.getElementById("tabSourcesBtn");
    var stepsPane = document.getElementById("stepsPane");
    var srcPane = document.getElementById("sourcesPane");
    var steps = Array.isArray(ARTIFACT.steps) ? ARTIFACT.steps : [];
    var refs = Array.isArray(ARTIFACT.sourceRefs) ? ARTIFACT.sourceRefs : [];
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
        var row = el("div", "list-item");
        row.appendChild(el("strong", "", (st.order || idx + 1) + ". " + st.title));
        row.appendChild(el("div", "list-item-meta", st.detail));
        if (st.formula) row.appendChild(el("code", "formula", st.formula));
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
          row.appendChild(el("strong", "", r.title));
          row.appendChild(el("div", "list-item-meta", r.excerpt));
          row.appendChild(el("div", "list-item-meta", (r.location ? r.location + " · " : "") + "chunk:" + (r.sourceChunkId || r.id)));
          srcPane.appendChild(row);
        });
      }
    }
  }

  function computeVizValues() {
    var p = (ARTIFACT.state && ARTIFACT.state.parameters) || {};
    if (typeof p.markupPct === "number" || typeof p.discountPct === "number") {
      var r = Number(p.markupPct || 0);
      var d = Number(p.discountPct || 0);
      var afterRise = 100 * (1 + r / 100);
      var finalVal = afterRise * (1 - d / 100);
      var netPct = finalVal - 100;
      return {
        bars: [
          { label: "Base", val: 100, color: "#64748b" },
          { label: "After +" + r + "%", val: afterRise, color: "#3b82f6" },
          { label: "After −" + d + "%", val: finalVal, color: netPct >= 0 ? "#22c55e" : "#f59e0b" }
        ],
        maxVal: Math.max(120, afterRise, finalVal),
        caption: "Net result: " + finalVal.toFixed(1) + " (" + (netPct >= 0 ? "+" : "") + netPct.toFixed(2) + "% vs base 100)"
      };
    }
    var keys = Object.keys(p);
    var k = keys.length ? Number(p[keys[0]] || 1) : 1;
    var b = keys.length > 1 ? Number(p[keys[1]] || 0) : 0;
    var base = 10;
    var out = base * k + b;
    return {
      bars: [
        { label: "Input x", val: base, color: "#64748b" },
        { label: "Scaled k·x", val: Math.max(0, base * k), color: "#3b82f6" },
        { label: "Final k·x+b", val: Math.max(0, out), color: "#22c55e" }
      ],
      maxVal: Math.max(20, Math.abs(base * k), Math.abs(out)),
      caption: "Computed output at x=10: " + out.toFixed(1) + " (k=" + k + ", b=" + b + ")"
    };
  }

  function renderViz() {
    var svg = document.getElementById("vizSvg");
    var cap = document.getElementById("vizCaption");
    var data = computeVizValues();
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var ns = "http://www.w3.org/2000/svg";
    data.bars.forEach(function(bar, idx) {
      var y = 8 + idx * 21;
      var w = Math.max(4, Math.min(180, (bar.val / data.maxVal) * 180));
      var lbl = document.createElementNS(ns, "text");
      lbl.setAttribute("x", "4");
      lbl.setAttribute("y", String(y + 11));
      lbl.setAttribute("fill", "#94a3b8");
      lbl.setAttribute("font-size", "10");
      lbl.textContent = bar.label;
      svg.appendChild(lbl);

      var rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", "86");
      rect.setAttribute("y", String(y + 1));
      rect.setAttribute("width", String(w.toFixed(1)));
      rect.setAttribute("height", "12");
      rect.setAttribute("rx", "3");
      rect.setAttribute("fill", bar.color);
      svg.appendChild(rect);

      var valT = document.createElementNS(ns, "text");
      valT.setAttribute("x", String((92 + w).toFixed(1)));
      valT.setAttribute("y", String(y + 11));
      valT.setAttribute("fill", "#e2e8f0");
      valT.setAttribute("font-size", "10");
      valT.textContent = bar.val.toFixed(1);
      svg.appendChild(valT);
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
      });
      input.addEventListener("change", function() {
        var nextVal = Number(input.value);
        ARTIFACT.state.parameters[param.key] = nextVal;
        emitEvent("parameter_changed", { key: param.key, value: nextVal, parameters: ARTIFACT.state.parameters });
      });
      row.appendChild(head);
      row.appendChild(input);
      wrap.appendChild(row);
    });
    renderViz();
  }

  function renderQuestion() {
    var qs = getQuestions();
    var activeQ = getActiveQuestion();
    var qTabsEl = document.getElementById("qTabs");
    var promptEl = document.getElementById("qPrompt");
    var optsEl = document.getElementById("qOptions");
    var statsEl = document.getElementById("statsLine");
    var hintBox = document.getElementById("hintBox");
    var gradeBox = document.getElementById("gradeBox");

    if (qTabsEl) {
      qTabsEl.textContent = "";
      if (qs.length > 1) {
        qs.forEach(function(q, idx) {
          var tb = el("button", "tab-btn" + (idx === activeQIdx ? " active" : ""), "Q" + (idx + 1));
          tb.type = "button";
          tb.addEventListener("click", function() {
            activeQIdx = idx;
            selectedOptionId = "";
            renderQuestion();
            reportHeight();
          });
          qTabsEl.appendChild(tb);
        });
      }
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
    var hints = Array.isArray(activeQ.hints) ? activeQ.hints : [];
    statsEl.textContent = "Attempts: " + Number(st.attempts || 0) + " · Streak: " + Number(st.streak || 0) + " · Hint Tier: " + Number(st.hintTier || 0) + "/" + hints.length;

    if (Number(st.hintTier || 0) > 0 && hints.length) {
      var hIdx = Math.min(hints.length - 1, Number(st.hintTier) - 1);
      hintBox.style.display = "block";
      hintBox.textContent = "Hint " + (hIdx + 1) + ": " + hints[hIdx];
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
  }

  function renderAll() {
    renderHeader();
    renderNodes();
    renderStepsAndSources();
    renderParams();
    renderQuestion();
  }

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
    emitEvent("answer_submitted", { questionId: activeQ.id, selectedOptionId: selectedOptionId });
  });

  document.getElementById("requestHintBtn").addEventListener("click", function() {
    var activeQ = getActiveQuestion();
    var hints = Array.isArray(activeQ.hints) ? activeQ.hints : [];
    var nextTier = Math.min(hints.length, Number((ARTIFACT.state && ARTIFACT.state.hintTier) || 0) + 1);
    emitEvent("request_hint", { questionId: activeQ.id, nextTier: nextTier });
  });

  window.addEventListener("message", function(ev) {
    var msg = ev && ev.data;
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
    if (msg.method === "ui/spec_patched" && msg.params && msg.params.artifact) {
      var patchMeta = msg.params._meta || {};
      if (NONCE && patchMeta.bridgeNonce && patchMeta.bridgeNonce !== NONCE) return;
      ARTIFACT = msg.params.artifact;
      renderAll();
      reportHeight();
      return;
    }
    var res = msg.result;
    if (!res || typeof res !== "object") return;
    if (res.artifact) {
      ARTIFACT = res.artifact;
      renderAll();
      reportHeight();
    } else if (res.state) {
      ARTIFACT.state = res.state;
      renderNodes();
      renderParams();
      renderQuestion();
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

export interface StudyArtifactStore {
  createArtifact: (input?: Record<string, unknown>) => {
    artifact: StudyArtifactSpec;
    resourceUri: string;
    mimeType: string;
    _meta: { ui: { resourceUri: string; mimeType: string; visibility: Array<'model' | 'app'> } };
  };
  getArtifact: (idOrUri: string) => StudyArtifactSpec | null;
  listArtifacts: () => StudyArtifactSpec[];
  listResources: () => Array<{
    uri: string;
    name: string;
    description: string;
    mimeType: string;
    _meta: { ui: { resourceUri: string; mimeType: string; visibility: Array<'model' | 'app'> } };
  }>;
  updateArtifactState: (
    idOrUri: string,
    patch?: Record<string, unknown>
  ) => { ok: boolean; error?: string; artifact?: StudyArtifactSpec; resourceUri?: string; changedKeys?: string[] };
  patchArtifactSchema: (
    idOrUri: string,
    ops: unknown,
    opts?: { baseVersion?: number; reason?: string }
  ) => StudyPatchApplyResult & { resourceUri?: string };
  gradeInteraction: (
    idOrUri: string,
    input?: Record<string, unknown>
  ) => StudyGradeResult | { ok: false; error: string };
  handleBridgeEvent: (
    idOrUri: string,
    eventType: StudyBridgeEventType,
    payload?: Record<string, unknown>
  ) => {
    ok: boolean;
    error?: string;
    eventType?: StudyBridgeEventType;
    toolName?: string;
    resourceUri?: string;
    summary?: string;
    hint?: string;
    grade?: StudyGradeResult;
    state?: StudyArtifactState;
    artifact?: StudyArtifactSpec;
  };
  getEventLog: (idOrUri?: string) => StudyBridgeEventRecord[];
}

export function createStudyArtifactStore(): StudyArtifactStore {
  const artifacts = new Map<string, StudyArtifactSpec>();
  const eventLog: StudyBridgeEventRecord[] = [];
  const MAX_EVENTS = 80;

  for (const seed of buildSeedArtifacts()) {
    artifacts.set(seed.id, seed);
  }

  const recordEvent = (entry: Omit<StudyBridgeEventRecord, 'id' | 'ts'>): StudyBridgeEventRecord => {
    const rec: StudyBridgeEventRecord = {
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

  const resolve = (idOrUri: string): StudyArtifactSpec | null => {
    const cleanId = extractStudyArtifactIdFromUri(idOrUri);
    if (!cleanId) return null;
    return artifacts.get(cleanId) || null;
  };

  const createArtifact = (input: Record<string, unknown> = {}) => {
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

  const getArtifact = (idOrUri: string): StudyArtifactSpec | null => {
    const found = resolve(idOrUri);
    return found ? cloneArtifact(found) : null;
  };

  const listArtifacts = (): StudyArtifactSpec[] => {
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

  const updateArtifactState = (idOrUri: string, patch: Record<string, unknown> = {}) => {
    const target = resolve(idOrUri);
    if (!target) {
      return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
    }
    const prev = target.state;
    const nextParams = { ...prev.parameters };
    const changedKeys: string[] = [];

    if (typeof patch.selectedNodeId === 'string') {
      const nodeId = sanitizeStudyArtifactId(patch.selectedNodeId);
      if (nodeId && target.concepts.some(n => n.id === nodeId) && nodeId !== prev.selectedNodeId) {
        target.state.selectedNodeId = nodeId;
        changedKeys.push('selectedNodeId');
      }
    }

    if (patch.parameters && typeof patch.parameters === 'object' && !Array.isArray(patch.parameters)) {
      const pObj = patch.parameters as Record<string, unknown>;
      for (const specParam of target.parameters) {
        if (!(specParam.key in pObj)) continue;
        const val = Number(pObj[specParam.key]);
        if (!Number.isFinite(val)) continue;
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
    const activeQ =
      (reqQId ? target.questions.find(q => q.id === reqQId) : undefined) ||
      target.questions[Math.max(0, Math.min(target.questions.length - 1, Number(target.state.activeQuestionIndex || 0)))] ||
      target.question;
    const maxHints = activeQ.hints.length;
    if (patch.requestHint === true && maxHints > 0) {
      const nextTier = Math.min(maxHints, prev.hintTier + 1);
      if (nextTier !== prev.hintTier) {
        target.state.hintTier = nextTier;
        changedKeys.push('hintTier');
      }
    } else if (patch.hintTier !== undefined && Number.isFinite(Number(patch.hintTier))) {
      const nextTier = Math.max(0, Math.min(maxHints, Math.trunc(Number(patch.hintTier))));
      if (nextTier !== prev.hintTier) {
        target.state.hintTier = nextTier;
        changedKeys.push('hintTier');
      }
    }

    if (typeof patch.lastEventType === 'string' && patch.lastEventType.trim()) {
      target.state.lastEventType = cleanText(patch.lastEventType, 48);
    }

    target.version += 1;
    target.state.updatedAt = new Date().toISOString();
    return {
      ok: true,
      artifact: cloneArtifact(target),
      resourceUri: target.uri,
      changedKeys,
    };
  };

  const patchArtifactSchema = (
    idOrUri: string,
    ops: unknown,
    opts: { baseVersion?: number; reason?: string } = {}
  ): StudyPatchApplyResult & { resourceUri?: string } => {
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

  const gradeInteraction = (
    idOrUri: string,
    input: Record<string, unknown> = {}
  ): StudyGradeResult | { ok: false; error: string } => {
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
    if (qIdx >= 0) target.state.activeQuestionIndex = qIdx;
    target.state.attempts += 1;
    target.state.lastAnswerOptionId = chosenId;
    target.state.lastAnswerCorrect = correct;
    target.state.lastEventType = 'answer_submitted';
    if (correct) {
      target.state.correctCount += 1;
      target.state.streak += 1;
    } else {
      target.state.streak = 0;
    }
    const feedback = correct
      ? `Correct (${chosenId.toUpperCase()}). ${activeQ.explanation}`
      : `Not quite (${chosenId.toUpperCase()}). Try inspecting the concept nodes or requesting a hint.`;
    target.state.lastFeedback = feedback;
    target.version += 1;
    target.state.updatedAt = new Date().toISOString();

    const glows = correct
      ? [`Selected the exact target option (${chosenId.toUpperCase()}).`, `Active streak: ${target.state.streak}.`]
      : [`Submitted attempt #${target.state.attempts} — active recall engaged.`];
    const grows = correct
      ? ['Test an edge-case parameter change to confirm transfer.']
      : [`Review the formula in the Concept Map and compare option ${chosenId.toUpperCase()} against the base change.`];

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
      streak: target.state.streak,
      feedback,
      explanation: activeQ.explanation,
      glows,
      grows,
      state: { ...target.state, parameters: { ...target.state.parameters } },
    };
  };

  const handleBridgeEvent = (
    idOrUri: string,
    eventType: StudyBridgeEventType,
    payload: Record<string, unknown> = {}
  ) => {
    const target = resolve(idOrUri);
    if (!target) {
      return { ok: false, error: `Study artifact "${idOrUri}" not found.` };
    }

    if (eventType === 'node_clicked') {
      const nodeId = sanitizeStudyArtifactId(payload.nodeId || '');
      const updated = updateArtifactState(target.id, {
        selectedNodeId: nodeId,
        lastEventType: 'node_clicked',
      });
      if (!updated.ok || !updated.artifact) return { ok: false, error: updated.error || 'Failed updating node.' };
      const node = updated.artifact.nodes.find(n => n.id === updated.artifact?.state.selectedNodeId);
      const summary = `Node "${node?.label || nodeId}" selected`;
      recordEvent({
        artifactId: target.id,
        resourceUri: target.uri,
        direction: 'iframe_to_host',
        method: 'ui/event',
        eventType: 'node_clicked',
        toolName: 'update_artifact_state',
        summary,
        payload: { nodeId: updated.artifact.state.selectedNodeId },
      });
      return {
        ok: true,
        eventType,
        toolName: 'update_artifact_state',
        resourceUri: target.uri,
        summary,
        state: updated.artifact.state,
        artifact: updated.artifact,
      };
    }

    if (eventType === 'parameter_changed') {
      const nextParams: Record<string, unknown> = {};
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
      if (!updated.ok || !updated.artifact) return { ok: false, error: updated.error || 'Failed updating parameters.' };
      const summary = `Parameters updated: ${JSON.stringify(updated.artifact.state.parameters)}`;
      recordEvent({
        artifactId: target.id,
        resourceUri: target.uri,
        direction: 'iframe_to_host',
        method: 'ui/event',
        eventType: 'parameter_changed',
        toolName: 'update_artifact_state',
        summary,
        payload: { parameters: updated.artifact.state.parameters },
      });
      return {
        ok: true,
        eventType,
        toolName: 'update_artifact_state',
        resourceUri: target.uri,
        summary,
        state: updated.artifact.state,
        artifact: updated.artifact,
      };
    }

    if (eventType === 'request_hint') {
      const updated = updateArtifactState(target.id, {
        requestHint: true,
        lastEventType: 'request_hint',
      });
      if (!updated.ok || !updated.artifact) return { ok: false, error: updated.error || 'Failed revealing hint.' };
      const tier = updated.artifact.state.hintTier;
      const hintIdx = Math.max(0, Math.min(updated.artifact.question.hints.length - 1, tier - 1));
      const hint = updated.artifact.question.hints[hintIdx] || 'Inspect the Concept Map nodes to trace the relationship.';
      const summary = `Revealed hint tier ${tier}/${updated.artifact.question.hints.length}`;
      recordEvent({
        artifactId: target.id,
        resourceUri: target.uri,
        direction: 'iframe_to_host',
        method: 'ui/event',
        eventType: 'request_hint',
        toolName: 'update_artifact_state',
        summary,
        payload: { hintTier: tier, hint },
      });
      return {
        ok: true,
        eventType,
        toolName: 'update_artifact_state',
        resourceUri: target.uri,
        summary,
        hint,
        state: updated.artifact.state,
        artifact: updated.artifact,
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
      const summary = graded.correct
        ? `Graded correct (${graded.selectedOptionId.toUpperCase()}) · streak ${graded.streak}`
        : `Graded incorrect (${graded.selectedOptionId.toUpperCase()}) · attempt #${graded.attempts}`;
      recordEvent({
        artifactId: target.id,
        resourceUri: target.uri,
        direction: 'iframe_to_host',
        method: 'ui/event',
        eventType: 'answer_submitted',
        toolName: 'grade_interaction',
        summary,
        payload: { selectedOptionId: graded.selectedOptionId, correct: graded.correct, score: graded.score },
      });
      return {
        ok: true,
        eventType,
        toolName: 'grade_interaction',
        resourceUri: target.uri,
        summary,
        grade: graded,
        state: graded.state,
        artifact: after || undefined,
      };
    }

    return { ok: false, error: `Unsupported event type "${eventType}".` };
  };

  const getEventLog = (idOrUri = ''): StudyBridgeEventRecord[] => {
    const cleanId = idOrUri ? extractStudyArtifactIdFromUri(idOrUri) : '';
    const list = cleanId ? eventLog.filter(e => e.artifactId === cleanId) : eventLog;
    return list.map(e => ({ ...e, payload: { ...e.payload } }));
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
    getEventLog,
  };
}
