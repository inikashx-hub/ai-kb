/**
 * Step 2: Canonical StudyArtifactSpec Schema & RFC 6902 JSON-Patch Engine
 *
 * Separates structured task-driven study data from reusable interactive view
 * templates so both learners and MCP tools evolve an artifact incrementally
 * via validated, atomic JSON Patch operations instead of regenerating HTML.
 *
 * Pure zero-dependency TypeScript (browser & server safe).
 */

import {
  type StudyExecutionTrace,
  buildTraceForArtifactSpec,
  cloneStudyExecutionTrace,
  validateStudyExecutionTrace,
} from './mcp-study-trace.js';
import {
  type StudyMalleableControls,
  DEFAULT_STUDY_MALLEABLE_CONTROLS,
  cloneMalleableControls,
  sanitizeMalleableControls,
  validateMalleableControls,
} from './mcp-study-malleable.js';
import {
  type StudyColorToken,
  type StudyMisconceptionTag,
  type StudyPedagogyPlan,
  type StudyScaffoldingState,
  type StudySymbolLedgerEntry,
  STUDY_COLOR_TOKENS,
  buildPedagogyPlan,
  buildSymbolLedgerForTopic,
  createInitialScaffoldingState,
  resolveColorHex,
  sanitizeSymbolLedgerEntry,
  validateSymbolLedger,
} from './mcp-study-pedagogy.js';
import {
  type StudyRavSummary,
  type StudyRavVisualOverrides,
  DEFAULT_STUDY_RAV_VISUAL_OVERRIDES,
  cloneStudyRavVisualOverrides,
  sanitizeStudyRavVisualOverrides,
} from './mcp-study-rav.js';
import {
  type StudyContrastColumn,
  type StudyContrastComparisonRow,
  type StudyContrastSpec,
  type StudyJitCallout,
} from './mcp-study-memory.js';
import { sanitizeUntrustedSourceText } from './mcp-study-security.js';

export type StudyProvenanceEntityType =
  | 'concept'
  | 'series'
  | 'step'
  | 'question'
  | 'parameter';

export type StudyViewId = 'explainer' | 'map' | 'timeline' | 'slides' | 'quiz';

export const STUDY_VIEW_IDS: readonly StudyViewId[] = [
  'explainer',
  'map',
  'timeline',
  'slides',
  'quiz',
];

export interface StudyExplainerSegment {
  id: string;
  conceptId: string;
  heading: string;
  body: string;
  analogy: string;
  sourceChunkId: string;
  microCheckPrompt?: string;
  microCheckOptions?: Array<{ id: string; label: string }>;
  microCheckAnswerId?: string;
}

export interface StudySummarySlide {
  id: string;
  index: number;
  title: string;
  bullets: string[];
  keyFormula?: string;
  conceptId: string;
  sourceChunkId: string;
  narrationScript: string;
}

export interface StudyArtifactProvenance {
  entityType: StudyProvenanceEntityType;
  entityId: string;
  sourceChunkId: string;
  sourceTitle?: string;
  sourceExcerpt?: string;
  sourceLocation?: string;
  formula?: string;
  derivation?: string;
  dataSlice: Record<string, unknown>;
  assumptions: string[];
  vizSpec?: Record<string, unknown>;
}

export interface StudyProvenanceMcpContext {
  resourceUri: string;
  artifactId: string;
  specVersion: number;
  anchored: true;
  entityType: StudyProvenanceEntityType;
  entityId: string;
  sourceChunkId: string;
  sourceTitle?: string;
  sourceExcerpt?: string;
  sourceLocation?: string;
  formula?: string;
  derivation?: string;
  dataSlice: Record<string, unknown>;
  assumptions: string[];
  vizSpec?: Record<string, unknown>;
  groundingPrompt: string;
}

export interface StudyChartSeries {
  id: string;
  label: string;
  role?: 'baseline' | 'intermediate' | 'output' | 'comparison';
  formula: string;
  color: string;
  symbol?: string;
  colorToken?: StudyColorToken;
  units?: string;
  provenance: StudyArtifactProvenance;
}

export interface StudyConcept {
  id: string;
  label: string;
  summary: string;
  formula?: string;
  role?: 'foundation' | 'mechanism' | 'edge_case' | 'transfer';
  symbol?: string;
  colorToken?: StudyColorToken;
  colorHex?: string;
  units?: string;
  provenance?: StudyArtifactProvenance;
}

/** Backward-compatible alias for Step 1 callers */
export type StudyArtifactNode = StudyConcept;

export interface StudyEdge {
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  relation?: 'leads_to' | 'depends_on' | 'contrasts' | 'applies_to';
}

export interface StudyStep {
  id: string;
  order: number;
  title: string;
  detail: string;
  conceptId?: string;
  formula?: string;
  symbol?: string;
  colorToken?: StudyColorToken;
  colorHex?: string;
  units?: string;
  provenance?: StudyArtifactProvenance;
}

export interface StudySourceRef {
  id: string;
  sourceChunkId: string;
  title: string;
  excerpt: string;
  location?: string;
}

export interface StudyArtifactParameter {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  provenance?: StudyArtifactProvenance;
}

export interface StudyArtifactQuestion {
  id: string;
  prompt: string;
  options: Array<{ id: string; label: string }>;
  correctOptionId: string;
  explanation: string;
  hints: string[];
  conceptId?: string;
  provenance?: StudyArtifactProvenance;
}

export interface StudyArtifactState {
  selectedNodeId: string;
  selectedStepId?: string;
  selectedSeriesId?: string;
  activeView?: StudyViewId;
  activeSlideIndex?: number;
  activeQuestionIndex?: number;
  activeTraceStep?: number;
  parameters: Record<string, number>;
  hintTier: number;
  attemptCount?: number;
  misconceptionTag?: StudyMisconceptionTag;
  scaffolding?: StudyScaffoldingState;
  lastAnswerOptionId: string;
  lastAnswerCorrect: boolean | null;
  lastFeedback: string;
  lastGlows?: string[];
  lastGrows?: string[];
  attempts: number;
  correctCount: number;
  streak: number;
  lastEventType: string;
  activeProvenance?: StudyArtifactProvenance | null;
  ravSummary?: StudyRavSummary | null;
  updatedAt: string;
}

export type StudyJsonPatchOpKind = 'add' | 'replace' | 'remove' | 'test';

export interface StudyJsonPatchOp {
  op: StudyJsonPatchOpKind;
  path: string;
  value?: unknown;
}

export interface StudyPatchHistoryEntry {
  version: number;
  prevVersion: number;
  opsCount: number;
  paths: string[];
  reason: string;
  ts: string;
}

export interface StudyArtifactSpec {
  id: string;
  uri: string;
  title: string;
  subject: string;
  topic: string;
  description: string;
  mimeType: string;
  version: number;
  concepts: StudyConcept[];
  /** Synced mirror of concepts for Step 1 compatibility */
  nodes: StudyConcept[];
  edges: StudyEdge[];
  steps: StudyStep[];
  questions: StudyArtifactQuestion[];
  /** Synced mirror of questions[0] for Step 1 compatibility */
  question: StudyArtifactQuestion;
  parameters: StudyArtifactParameter[];
  chartSeries: StudyChartSeries[];
  sourceRefs: StudySourceRef[];
  explainerSegments?: StudyExplainerSegment[];
  slides?: StudySummarySlide[];
  trace?: StudyExecutionTrace;
  malleableControls?: StudyMalleableControls;
  symbolLedger?: StudySymbolLedgerEntry[];
  pedagogyPlan?: StudyPedagogyPlan;
  visualOverrides?: StudyRavVisualOverrides;
  ravSummary?: StudyRavSummary | null;
  contrastSpec?: StudyContrastSpec | null;
  jitCallouts?: StudyJitCallout[];
  state: StudyArtifactState;
  patchHistory: StudyPatchHistoryEntry[];
  createdAt: string;
  _meta: {
    ui: {
      resourceUri: string;
      mimeType: string;
      visibility: Array<'model' | 'app'>;
    };
  };
}

export interface StudySpecValidationResult {
  ok: boolean;
  errors: string[];
}

export interface StudyPatchApplyResult {
  ok: boolean;
  error?: string;
  validationErrors?: string[];
  artifact?: StudyArtifactSpec;
  prevVersion?: number;
  version?: number;
  changedPaths?: string[];
  appliedOps?: StudyJsonPatchOp[];
  historyEntry?: StudyPatchHistoryEntry;
}

export const ALLOWED_PATCH_OPS: readonly StudyJsonPatchOpKind[] = [
  'add',
  'replace',
  'remove',
  'test',
];

const ALLOWED_PATCH_ROOTS: readonly string[] = [
  'title',
  'subject',
  'topic',
  'description',
  'concepts',
  'edges',
  'steps',
  'questions',
  'parameters',
  'chartSeries',
  'sourceRefs',
  'explainerSegments',
  'slides',
  'trace',
  'malleableControls',
  'symbolLedger',
  'pedagogyPlan',
  'visualOverrides',
  'contrastSpec',
  'jitCallouts',
];

const FORBIDDEN_POINTER_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PATCH_OPS = 24;
const MAX_PATCH_DEPTH = 5;
const MAX_PATCH_BYTES = 32_000;
const MAX_HISTORY_ENTRIES = 25;

function cleanStr(val: unknown, maxLen: number): string {
  return sanitizeUntrustedSourceText(val, maxLen).text;
}

function sanitizeKey(val: unknown, maxLen = 64): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

function clonePlainRecord(rec: unknown): Record<string, unknown> {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return {};
  try {
    return JSON.parse(JSON.stringify(rec)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function cloneProvenance(
  prov?: StudyArtifactProvenance | null
): StudyArtifactProvenance | undefined {
  if (!prov || typeof prov !== 'object') return undefined;
  return {
    entityType: prov.entityType,
    entityId: prov.entityId,
    sourceChunkId: prov.sourceChunkId,
    ...(prov.sourceTitle ? { sourceTitle: prov.sourceTitle } : {}),
    ...(prov.sourceExcerpt ? { sourceExcerpt: prov.sourceExcerpt } : {}),
    ...(prov.sourceLocation ? { sourceLocation: prov.sourceLocation } : {}),
    ...(prov.formula ? { formula: prov.formula } : {}),
    ...(prov.derivation ? { derivation: prov.derivation } : {}),
    dataSlice: clonePlainRecord(prov.dataSlice),
    assumptions: Array.isArray(prov.assumptions) ? [...prov.assumptions] : [],
    ...(prov.vizSpec ? { vizSpec: clonePlainRecord(prov.vizSpec) } : {}),
  };
}

export function sanitizeStudyProvenance(
  raw: unknown,
  fallback: Partial<StudyArtifactProvenance> = {}
): StudyArtifactProvenance | undefined {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!src && !fallback.sourceChunkId) return undefined;
  const validTypes: StudyProvenanceEntityType[] = ['concept', 'series', 'step', 'question', 'parameter'];
  const rawType = String(src?.entityType || fallback.entityType || 'concept').trim() as StudyProvenanceEntityType;
  const entityType = validTypes.includes(rawType) ? rawType : (fallback.entityType || 'concept');
  const entityId = sanitizeKey(src?.entityId ?? fallback.entityId ?? 'item') || 'item';
  const sourceChunkId = cleanStr(src?.sourceChunkId ?? fallback.sourceChunkId ?? '', 64);
  if (!sourceChunkId) return undefined;
  const sourceTitle = cleanStr(src?.sourceTitle ?? fallback.sourceTitle ?? '', 120);
  const sourceExcerpt = cleanStr(src?.sourceExcerpt ?? fallback.sourceExcerpt ?? '', 360);
  const sourceLocation = cleanStr(src?.sourceLocation ?? fallback.sourceLocation ?? '', 80);
  const formula = cleanStr(src?.formula ?? fallback.formula ?? '', 160);
  const derivation = cleanStr(src?.derivation ?? fallback.derivation ?? '', 260);
  const rawAssumptions = Array.isArray(src?.assumptions)
    ? src!.assumptions
    : Array.isArray(fallback.assumptions)
      ? fallback.assumptions
      : [];
  const assumptions = rawAssumptions
    .slice(0, 8)
    .map(a => cleanStr(a, 180))
    .filter(Boolean);
  const dataSlice =
    src?.dataSlice && typeof src.dataSlice === 'object' && !Array.isArray(src.dataSlice)
      ? (sanitizeJsonValue(src.dataSlice) as Record<string, unknown>)
      : clonePlainRecord(fallback.dataSlice);
  const vizSpec =
    src?.vizSpec && typeof src.vizSpec === 'object' && !Array.isArray(src.vizSpec)
      ? (sanitizeJsonValue(src.vizSpec) as Record<string, unknown>)
      : fallback.vizSpec
        ? clonePlainRecord(fallback.vizSpec)
        : undefined;
  return {
    entityType,
    entityId,
    sourceChunkId,
    ...(sourceTitle ? { sourceTitle } : {}),
    ...(sourceExcerpt ? { sourceExcerpt } : {}),
    ...(sourceLocation ? { sourceLocation } : {}),
    ...(formula ? { formula } : {}),
    ...(derivation ? { derivation } : {}),
    dataSlice,
    assumptions,
    ...(vizSpec ? { vizSpec } : {}),
  };
}

export function cloneStudyArtifactSpec(spec: StudyArtifactSpec): StudyArtifactSpec {
  const concepts = spec.concepts.map(c => ({
    ...c,
    ...(c.provenance ? { provenance: cloneProvenance(c.provenance) } : {}),
  }));
  const questions = spec.questions.map(q => ({
    ...q,
    options: q.options.map(o => ({ ...o })),
    hints: [...q.hints],
    ...(q.provenance ? { provenance: cloneProvenance(q.provenance) } : {}),
  }));
  const chartSeries: StudyChartSeries[] = Array.isArray(spec.chartSeries)
    ? spec.chartSeries.map(s => ({
        ...s,
        provenance: cloneProvenance(s.provenance) || {
          entityType: 'series',
          entityId: s.id,
          sourceChunkId: spec.sourceRefs[0]?.sourceChunkId || `chunk-${spec.id}`,
          formula: s.formula,
          dataSlice: {},
          assumptions: [],
        },
      }))
    : [];
  return {
    ...spec,
    concepts,
    nodes: concepts.map(c => ({
      ...c,
      ...(c.provenance ? { provenance: cloneProvenance(c.provenance) } : {}),
    })),
    edges: spec.edges.map(e => ({ ...e })),
    steps: spec.steps.map(s => ({
      ...s,
      ...(s.provenance ? { provenance: cloneProvenance(s.provenance) } : {}),
    })),
    questions,
    question: questions[0]
      ? {
          ...questions[0],
          options: questions[0].options.map(o => ({ ...o })),
          hints: [...questions[0].hints],
          ...(questions[0].provenance ? { provenance: cloneProvenance(questions[0].provenance) } : {}),
        }
      : { id: 'q-empty', prompt: '', options: [], correctOptionId: '', explanation: '', hints: [] },
    parameters: spec.parameters.map(p => ({
      ...p,
      ...(p.provenance ? { provenance: cloneProvenance(p.provenance) } : {}),
    })),
    chartSeries,
    sourceRefs: spec.sourceRefs.map(r => ({ ...r })),
    ...(Array.isArray(spec.explainerSegments)
      ? {
          explainerSegments: spec.explainerSegments.map(seg => ({
            ...seg,
            ...(seg.microCheckOptions
              ? { microCheckOptions: seg.microCheckOptions.map(o => ({ ...o })) }
              : {}),
          })),
        }
      : {}),
    ...(Array.isArray(spec.slides)
      ? { slides: spec.slides.map(sl => ({ ...sl, bullets: [...sl.bullets] })) }
      : {}),
    ...(spec.trace ? { trace: cloneStudyExecutionTrace(spec.trace) } : {}),
    malleableControls: cloneMalleableControls(spec.malleableControls),
    ...(Array.isArray(spec.symbolLedger)
      ? { symbolLedger: spec.symbolLedger.map(entry => ({ ...entry })) }
      : {}),
    ...(spec.pedagogyPlan
      ? {
          pedagogyPlan: {
            ...spec.pedagogyPlan,
            prereqOrder: [...spec.pedagogyPlan.prereqOrder],
          },
        }
      : {}),
    visualOverrides: cloneStudyRavVisualOverrides(spec.visualOverrides || DEFAULT_STUDY_RAV_VISUAL_OVERRIDES),
    ...(spec.ravSummary !== undefined
      ? { ravSummary: spec.ravSummary ? { ...spec.ravSummary } : null }
      : {}),
    ...(spec.contrastSpec !== undefined
      ? {
          contrastSpec: spec.contrastSpec
            ? {
                ...spec.contrastSpec,
                conceptA: { ...spec.contrastSpec.conceptA },
                conceptB: { ...spec.contrastSpec.conceptB },
                comparisonRows: spec.contrastSpec.comparisonRows.map(r => ({ ...r })),
              }
            : null,
        }
      : {}),
    ...(Array.isArray(spec.jitCallouts)
      ? { jitCallouts: spec.jitCallouts.map(c => ({ ...c })) }
      : {}),
    state: {
      ...spec.state,
      attemptCount: Number(spec.state.attemptCount ?? spec.state.attempts ?? 0),
      parameters: { ...spec.state.parameters },
      ...(spec.state.scaffolding ? { scaffolding: { ...spec.state.scaffolding } } : {}),
      ...(Array.isArray(spec.state.lastGlows) ? { lastGlows: [...spec.state.lastGlows] } : {}),
      ...(Array.isArray(spec.state.lastGrows) ? { lastGrows: [...spec.state.lastGrows] } : {}),
      ...(spec.state.activeProvenance !== undefined
        ? { activeProvenance: spec.state.activeProvenance ? cloneProvenance(spec.state.activeProvenance) || null : null }
        : {}),
      ...(spec.state.ravSummary !== undefined
        ? { ravSummary: spec.state.ravSummary ? { ...spec.state.ravSummary } : null }
        : {}),
    },
    patchHistory: spec.patchHistory.map(h => ({ ...h, paths: [...h.paths] })),
    _meta: {
      ui: {
        ...spec._meta.ui,
        visibility: [...spec._meta.ui.visibility],
      },
    },
  };
}

export function parseJsonPointer(
  pointer: string
): { ok: true; segments: string[] } | { ok: false; error: string } {
  if (typeof pointer !== 'string' || !pointer.startsWith('/')) {
    return { ok: false, error: `Invalid JSON Pointer "${String(pointer)}" (must start with "/").` };
  }
  const rawSegments = pointer.slice(1).split('/');
  if (rawSegments.length === 0 || rawSegments.length > MAX_PATCH_DEPTH) {
    return { ok: false, error: `Pointer depth out of range (${rawSegments.length}, max ${MAX_PATCH_DEPTH}).` };
  }
  const segments: string[] = [];
  for (const seg of rawSegments) {
    const decoded = seg.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!decoded) {
      return { ok: false, error: `Empty segment in JSON Pointer "${pointer}".` };
    }
    if (FORBIDDEN_POINTER_SEGMENTS.has(decoded)) {
      return { ok: false, error: `Forbidden pointer segment "${decoded}".` };
    }
    segments.push(decoded);
  }
  if (!ALLOWED_PATCH_ROOTS.includes(segments[0])) {
    return {
      ok: false,
      error: `Root field "/${segments[0]}" is immutable or unsupported. Allowed: ${ALLOWED_PATCH_ROOTS.map(r => `/${r}`).join(', ')}.`,
    };
  }
  return { ok: true, segments };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function sanitizeJsonValue(val: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated:max-depth]';
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') return cleanStr(val, 400);
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'boolean') return val;
  if (Array.isArray(val)) {
    return val.slice(0, 24).map(item => sanitizeJsonValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>).slice(0, 24)) {
      if (FORBIDDEN_POINTER_SEGMENTS.has(k)) continue;
      out[k] = sanitizeJsonValue(v, depth + 1);
    }
    return out;
  }
  return null;
}

function resolveParent(
  root: Record<string, unknown>,
  segments: string[]
): { ok: true; parent: Record<string, unknown> | unknown[]; key: string } | { ok: false; error: string } {
  let cursor: unknown = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    if (Array.isArray(cursor)) {
      const idx = Number.parseInt(seg, 10);
      if (!/^\d+$/.test(seg) || idx < 0 || idx >= cursor.length) {
        return { ok: false, error: `Array index "${seg}" out of bounds.` };
      }
      cursor = cursor[idx];
    } else if (cursor && typeof cursor === 'object') {
      const rec = cursor as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(rec, seg)) {
        return { ok: false, error: `Path segment "${seg}" does not exist.` };
      }
      cursor = rec[seg];
    } else {
      return { ok: false, error: `Cannot traverse non-object at "${seg}".` };
    }
  }
  if (!cursor || typeof cursor !== 'object') {
    return { ok: false, error: 'Parent target is not an object or array.' };
  }
  return {
    ok: true,
    parent: cursor as Record<string, unknown> | unknown[],
    key: segments[segments.length - 1],
  };
}

function readPointerValue(root: Record<string, unknown>, segments: string[]): { found: boolean; value: unknown } {
  let cursor: unknown = root;
  for (const seg of segments) {
    if (Array.isArray(cursor)) {
      if (!/^\d+$/.test(seg)) return { found: false, value: undefined };
      const idx = Number.parseInt(seg, 10);
      if (idx < 0 || idx >= cursor.length) return { found: false, value: undefined };
      cursor = cursor[idx];
    } else if (cursor && typeof cursor === 'object') {
      const rec = cursor as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(rec, seg)) return { found: false, value: undefined };
      cursor = rec[seg];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: cursor };
}

function applySingleOp(
  draft: Record<string, unknown>,
  op: StudyJsonPatchOp
): { ok: true } | { ok: false; error: string } {
  const ptr = parseJsonPointer(op.path);
  if (!ptr.ok) return ptr;
  const segs = ptr.segments;

  if (op.op === 'test') {
    const cur = readPointerValue(draft, segs);
    if (!cur.found || !deepEqual(cur.value, sanitizeJsonValue(op.value))) {
      return { ok: false, error: `Test assertion failed at "${op.path}".` };
    }
    return { ok: true };
  }

  const parentRes = resolveParent(draft, segs);
  if (!parentRes.ok) return parentRes;
  const { parent, key } = parentRes;
  const cleanVal = sanitizeJsonValue(op.value);

  if (Array.isArray(parent)) {
    if (op.op === 'add') {
      if (key === '-') {
        parent.push(cleanVal);
        return { ok: true };
      }
      if (!/^\d+$/.test(key)) return { ok: false, error: `Invalid array index "${key}" at "${op.path}".` };
      const idx = Number.parseInt(key, 10);
      if (idx < 0 || idx > parent.length) return { ok: false, error: `Array index ${idx} out of bounds at "${op.path}".` };
      parent.splice(idx, 0, cleanVal);
      return { ok: true };
    }
    if (!/^\d+$/.test(key)) return { ok: false, error: `Invalid array index "${key}" at "${op.path}".` };
    const idx = Number.parseInt(key, 10);
    if (idx < 0 || idx >= parent.length) return { ok: false, error: `Array index ${idx} out of bounds at "${op.path}".` };
    if (op.op === 'replace') {
      parent[idx] = cleanVal;
      return { ok: true };
    }
    if (op.op === 'remove') {
      parent.splice(idx, 1);
      return { ok: true };
    }
  } else {
    if (op.op === 'add') {
      parent[key] = cleanVal;
      return { ok: true };
    }
    if (op.op === 'replace') {
      if (!Object.prototype.hasOwnProperty.call(parent, key)) {
        return { ok: false, error: `Cannot replace missing property "${op.path}".` };
      }
      parent[key] = cleanVal;
      return { ok: true };
    }
    if (op.op === 'remove') {
      if (!Object.prototype.hasOwnProperty.call(parent, key)) {
        return { ok: false, error: `Cannot remove missing property "${op.path}".` };
      }
      delete parent[key];
      return { ok: true };
    }
  }

  return { ok: false, error: `Unsupported op "${op.op}".` };
}

export function validateStudyArtifactSpec(spec: unknown): StudySpecValidationResult {
  const errors: string[] = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { ok: false, errors: ['Artifact spec must be an object.'] };
  }
  const s = spec as Record<string, unknown>;
  if (typeof s.title !== 'string' || !cleanStr(s.title, 120)) errors.push('title must be a non-empty string.');
  if (typeof s.subject !== 'string' || !cleanStr(s.subject, 60)) errors.push('subject must be a non-empty string.');
  if (typeof s.topic !== 'string' || !cleanStr(s.topic, 100)) errors.push('topic must be a non-empty string.');
  if (s.description !== undefined && typeof s.description !== 'string') {
    errors.push('description must be a string.');
  }
  if (!Number.isInteger(s.version) || Number(s.version) < 1) {
    errors.push('version must be a positive integer.');
  }

  const concepts = Array.isArray(s.concepts) ? s.concepts : [];
  if (concepts.length < 2 || concepts.length > 12) {
    errors.push('concepts must contain between 2 and 12 items.');
  }
  const conceptIds = new Set<string>();
  concepts.forEach((raw, idx) => {
    const c = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!c) {
      errors.push(`concepts[${idx}] must be an object.`);
      return;
    }
    const id = sanitizeKey(c.id);
    if (!id) errors.push(`concepts[${idx}].id is required.`);
    else if (conceptIds.has(id)) errors.push(`Duplicate concept id "${id}".`);
    else conceptIds.add(id);
    if (typeof c.label !== 'string' || !cleanStr(c.label, 64)) errors.push(`concepts[${idx}].label is required.`);
    if (typeof c.summary !== 'string' || !cleanStr(c.summary, 320)) errors.push(`concepts[${idx}].summary is required.`);
  });

  const edges = Array.isArray(s.edges) ? s.edges : [];
  if (edges.length > 24) errors.push('edges cannot exceed 24 items.');
  edges.forEach((raw, idx) => {
    const e = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!e) {
      errors.push(`edges[${idx}] must be an object.`);
      return;
    }
    const src = sanitizeKey(e.sourceId);
    const tgt = sanitizeKey(e.targetId);
    if (!src || !conceptIds.has(src)) errors.push(`edges[${idx}].sourceId "${src}" does not match a concept.`);
    if (!tgt || !conceptIds.has(tgt)) errors.push(`edges[${idx}].targetId "${tgt}" does not match a concept.`);
    if (typeof e.label !== 'string' || !cleanStr(e.label, 48)) errors.push(`edges[${idx}].label is required.`);
  });

  const steps = Array.isArray(s.steps) ? s.steps : [];
  if (steps.length < 1 || steps.length > 12) {
    errors.push('steps must contain between 1 and 12 items.');
  }
  steps.forEach((raw, idx) => {
    const st = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!st) {
      errors.push(`steps[${idx}] must be an object.`);
      return;
    }
    if (typeof st.title !== 'string' || !cleanStr(st.title, 80)) errors.push(`steps[${idx}].title is required.`);
    if (typeof st.detail !== 'string' || !cleanStr(st.detail, 320)) errors.push(`steps[${idx}].detail is required.`);
    if (st.conceptId && !conceptIds.has(sanitizeKey(st.conceptId))) {
      errors.push(`steps[${idx}].conceptId "${String(st.conceptId)}" does not match a concept.`);
    }
  });

  const parameters = Array.isArray(s.parameters) ? s.parameters : [];
  if (parameters.length < 1 || parameters.length > 6) {
    errors.push('parameters must contain between 1 and 6 items.');
  }
  const paramKeys = new Set<string>();
  parameters.forEach((raw, idx) => {
    const p = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!p) {
      errors.push(`parameters[${idx}] must be an object.`);
      return;
    }
    const key = String(p.key || '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32);
    if (!key) errors.push(`parameters[${idx}].key is required.`);
    else if (paramKeys.has(key)) errors.push(`Duplicate parameter key "${key}".`);
    else paramKeys.add(key);
    const min = Number(p.min);
    const max = Number(p.max);
    const step = Number(p.step);
    const value = Number(p.value);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
      errors.push(`parameters[${idx}] requires finite min < max.`);
    }
    if (!Number.isFinite(step) || step <= 0) {
      errors.push(`parameters[${idx}].step must be > 0.`);
    }
    if (!Number.isFinite(value)) {
      errors.push(`parameters[${idx}].value must be finite.`);
    }
  });

  const questions = Array.isArray(s.questions) ? s.questions : [];
  if (questions.length < 1 || questions.length > 8) {
    errors.push('questions must contain between 1 and 8 items.');
  }
  questions.forEach((raw, idx) => {
    const q = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!q) {
      errors.push(`questions[${idx}] must be an object.`);
      return;
    }
    if (typeof q.prompt !== 'string' || !cleanStr(q.prompt, 320)) errors.push(`questions[${idx}].prompt is required.`);
    if (q.explanation !== undefined && typeof q.explanation !== 'string') {
      errors.push(`questions[${idx}].explanation must be a string.`);
    }
    const opts = Array.isArray(q.options) ? q.options : [];
    if (opts.length < 2 || opts.length > 6) {
      errors.push(`questions[${idx}].options must contain between 2 and 6 items.`);
      return;
    }
    const optIds = new Set<string>();
    opts.forEach((optRaw, oIdx) => {
      const o = optRaw && typeof optRaw === 'object' ? (optRaw as Record<string, unknown>) : null;
      const oid = o ? sanitizeKey(o.id) : '';
      if (!oid) errors.push(`questions[${idx}].options[${oIdx}].id is required.`);
      else optIds.add(oid);
      if (!o || typeof o.label !== 'string' || !cleanStr(o.label, 160)) errors.push(`questions[${idx}].options[${oIdx}].label is required.`);
    });
    const correctId = sanitizeKey(q.correctOptionId);
    if (!correctId || !optIds.has(correctId)) {
      errors.push(`questions[${idx}].correctOptionId "${correctId}" does not match any option.`);
    }
  });

  const sourceRefs = Array.isArray(s.sourceRefs) ? s.sourceRefs : [];
  if (sourceRefs.length > 12) errors.push('sourceRefs cannot exceed 12 items.');
  sourceRefs.forEach((raw, idx) => {
    const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!r) {
      errors.push(`sourceRefs[${idx}] must be an object.`);
      return;
    }
    if (typeof r.title !== 'string' || !cleanStr(r.title, 120)) errors.push(`sourceRefs[${idx}].title is required.`);
    if (typeof r.excerpt !== 'string' || !cleanStr(r.excerpt, 360)) errors.push(`sourceRefs[${idx}].excerpt is required.`);
  });

  const checkProv = (rawProv: unknown, pathLabel: string) => {
    if (rawProv === undefined || rawProv === null) return;
    if (typeof rawProv !== 'object' || Array.isArray(rawProv)) {
      errors.push(`${pathLabel}.provenance must be an object.`);
      return;
    }
    const p = rawProv as Record<string, unknown>;
    if (!cleanStr(p.sourceChunkId, 64)) {
      errors.push(`${pathLabel}.provenance.sourceChunkId must be a non-empty string.`);
    }
    if (p.assumptions !== undefined && !Array.isArray(p.assumptions)) {
      errors.push(`${pathLabel}.provenance.assumptions must be an array.`);
    }
  };
  concepts.forEach((raw, idx) => {
    if (raw && typeof raw === 'object') checkProv((raw as Record<string, unknown>).provenance, `concepts[${idx}]`);
  });
  const stepIds = new Set<string>();
  steps.forEach((raw, idx) => {
    if (raw && typeof raw === 'object') {
      const st = raw as Record<string, unknown>;
      const sid = sanitizeKey(st.id);
      if (sid) {
        if (stepIds.has(sid)) errors.push(`Duplicate step id "${sid}".`);
        else stepIds.add(sid);
      }
      checkProv(st.provenance, `steps[${idx}]`);
    }
  });
  questions.forEach((raw, idx) => {
    if (raw && typeof raw === 'object') checkProv((raw as Record<string, unknown>).provenance, `questions[${idx}]`);
  });
  const chartSeries = Array.isArray(s.chartSeries) ? s.chartSeries : [];
  if (chartSeries.length > 8) errors.push('chartSeries cannot exceed 8 items.');
  chartSeries.forEach((raw, idx) => {
    const cs = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!cs) {
      errors.push(`chartSeries[${idx}] must be an object.`);
      return;
    }
    if (!sanitizeKey(cs.id)) errors.push(`chartSeries[${idx}].id is required.`);
    if (!cleanStr(cs.label, 64)) errors.push(`chartSeries[${idx}].label is required.`);
    checkProv(cs.provenance, `chartSeries[${idx}]`);
  });

  const explainerSegments = Array.isArray(s.explainerSegments) ? s.explainerSegments : [];
  if (explainerSegments.length > 12) errors.push('explainerSegments cannot exceed 12 items.');
  explainerSegments.forEach((raw, idx) => {
    const seg = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!seg) {
      errors.push(`explainerSegments[${idx}] must be an object.`);
      return;
    }
    if (!cleanStr(seg.heading, 100)) errors.push(`explainerSegments[${idx}].heading is required.`);
    if (!cleanStr(seg.body, 480)) errors.push(`explainerSegments[${idx}].body is required.`);
    if (seg.conceptId && !conceptIds.has(sanitizeKey(seg.conceptId))) {
      errors.push(`explainerSegments[${idx}].conceptId "${String(seg.conceptId)}" does not match a concept.`);
    }
  });

  const slides = Array.isArray(s.slides) ? s.slides : [];
  if (slides.length > 12) errors.push('slides cannot exceed 12 items.');
  slides.forEach((raw, idx) => {
    const sl = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!sl) {
      errors.push(`slides[${idx}] must be an object.`);
      return;
    }
    if (!cleanStr(sl.title, 100)) errors.push(`slides[${idx}].title is required.`);
    if (!Array.isArray(sl.bullets) || sl.bullets.length === 0) {
      errors.push(`slides[${idx}].bullets must be a non-empty array.`);
    }
    if (sl.conceptId && !conceptIds.has(sanitizeKey(sl.conceptId))) {
      errors.push(`slides[${idx}].conceptId "${String(sl.conceptId)}" does not match a concept.`);
    }
  });

  if (s.trace !== undefined) {
    const trCheck = validateStudyExecutionTrace(s.trace);
    if (!trCheck.ok) {
      errors.push(...trCheck.errors);
    }
  }

  if (s.malleableControls !== undefined) {
    const mcCheck = validateMalleableControls(s.malleableControls);
    if (!mcCheck.ok) {
      errors.push(...mcCheck.errors);
    }
  }

  if (s.symbolLedger !== undefined) {
    const ledgerCheck = validateSymbolLedger(s.symbolLedger);
    if (!ledgerCheck.ok) {
      errors.push(...ledgerCheck.errors);
    }
  }

  if (s.pedagogyPlan !== undefined) {
    const p = s.pedagogyPlan;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      errors.push('pedagogyPlan must be an object.');
    } else {
      const pp = p as Record<string, unknown>;
      if (!cleanStr(pp.learningObjective, 220)) {
        errors.push('pedagogyPlan.learningObjective is required.');
      }
      if (!cleanStr(pp.notationRule, 240)) {
        errors.push('pedagogyPlan.notationRule is required.');
      }
    }
  }

  if (s.visualOverrides !== undefined) {
    if (!s.visualOverrides || typeof s.visualOverrides !== 'object' || Array.isArray(s.visualOverrides)) {
      errors.push('visualOverrides must be an object.');
    } else {
      const vo = s.visualOverrides as Record<string, unknown>;
      const numericKeys = ['svgHeight', 'chartHeight', 'nodeGapScale', 'paddingScale'];
      const booleanKeys = ['compactLabels', 'wrapTextCss', 'enforceLedgerSync'];
      const allowedKeys = new Set([...numericKeys, ...booleanKeys]);
      for (const key of Object.keys(vo)) {
        if (!allowedKeys.has(key)) {
          errors.push(`visualOverrides.${key} is not a supported field.`);
        } else if (numericKeys.includes(key)) {
          const v = vo[key];
          if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
            errors.push(`visualOverrides.${key} must be a positive finite number.`);
          }
        } else if (booleanKeys.includes(key) && typeof vo[key] !== 'boolean') {
          errors.push(`visualOverrides.${key} must be a boolean.`);
        }
      }
      sanitizeStudyRavVisualOverrides(s.visualOverrides);
    }
  }

  if (s.contrastSpec !== undefined && s.contrastSpec !== null) {
    if (typeof s.contrastSpec !== 'object' || Array.isArray(s.contrastSpec)) {
      errors.push('contrastSpec must be an object or null.');
    } else {
      const cs = s.contrastSpec as Record<string, unknown>;
      if (!cs.conceptA || typeof cs.conceptA !== 'object' || Array.isArray(cs.conceptA)) {
        errors.push('contrastSpec.conceptA must be an object.');
      }
      if (!cs.conceptB || typeof cs.conceptB !== 'object' || Array.isArray(cs.conceptB)) {
        errors.push('contrastSpec.conceptB must be an object.');
      }
    }
  }

  if (s.jitCallouts !== undefined) {
    if (!Array.isArray(s.jitCallouts)) {
      errors.push('jitCallouts must be an array.');
    } else {
      s.jitCallouts.forEach((item, idx) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          errors.push(`jitCallouts[${idx}] must be an object.`);
        }
      });
    }
  }

  return { ok: errors.length === 0, errors };
}

/** Canonical parameter keys for `computeLiveDataSlice` modes. */
export interface LiveDataSliceParameters {
  markupPct?: number;
  discountPct?: number;
  principal?: number;
  ratePct?: number;
  periods?: number;
  lr?: number;
  x0?: number;
  target?: number;
  iterations?: number;
  length?: number;
  [key: string]: number | undefined;
}

export function computeLiveDataSlice(
  parameters: LiveDataSliceParameters,
  seriesId = ''
): {
  mode: 'successive_pct' | 'compound_growth' | 'binary_search' | 'gradient_descent' | 'linear_scale';
  values: { base: number; intermediate: number; final: number; delta: number };
  slice: Record<string, unknown>;
} {
  const finiteNum = (v: unknown, fallback: number, min = -1e6, max = 1e6): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  const safeRound = (n: number, digits: number): number => {
    if (!Number.isFinite(n)) return 0;
    return Number(Math.max(-1e9, Math.min(1e9, n)).toFixed(digits));
  };
  const p = parameters && typeof parameters === 'object' ? parameters : {};
  if (typeof p.markupPct === 'number' || typeof p.discountPct === 'number') {
    const r = finiteNum(p.markupPct, 0, -99, 1000);
    const d = finiteNum(p.discountPct, 0, -100, 99.9);
    const base = 100;
    const afterRise = safeRound(base * (1 + r / 100), 2);
    const finalVal = safeRound(afterRise * (1 - d / 100), 2);
    const netPct = safeRound(finalVal - base, 2);
    const crossTerm = safeRound((-r * d) / 100, 2);
    const slice: Record<string, unknown> = {
      B_0: base,
      markupPct: r,
      discountPct: d,
      B_1_afterMarkup: afterRise,
      B_2_final: finalVal,
      netPct,
      crossTermPct: crossTerm,
    };
    if (seriesId === 'series-base') slice.focusedValue = base;
    else if (seriesId === 'series-rise') slice.focusedValue = afterRise;
    else if (seriesId === 'series-drop') slice.focusedValue = finalVal;
    return {
      mode: 'successive_pct',
      values: { base, intermediate: afterRise, final: finalVal, delta: netPct },
      slice,
    };
  }
  if (typeof p.principal === 'number' || typeof p.ratePct === 'number' || typeof p.periods === 'number') {
    const principal = Math.max(1, finiteNum(p.principal, 1000, 1, 1e9));
    const ratePct = finiteNum(p.ratePct, 10, -99, 1000);
    const periods = Math.max(1, Math.min(20, Math.round(finiteNum(p.periods, 5, 1, 20))));
    const growthFactor = safeRound((1 + ratePct / 100) ** periods, 4);
    const afterOne = safeRound(principal * (1 + ratePct / 100), 2);
    const finalVal = safeRound(principal * growthFactor, 2);
    const totalInterest = safeRound(finalVal - principal, 2);
    const ignoredKeys = Object.keys(p).filter((k) => k !== 'principal' && k !== 'ratePct' && k !== 'periods');
    const slice: Record<string, unknown> = {
      principal,
      ratePct,
      periods,
      afterPeriod1: afterOne,
      finalBalance: finalVal,
      totalInterest,
      growthFactor,
      ...(ignoredKeys.length > 0 ? { unrecognizedParameters: ignoredKeys } : {}),
    };
    if (seriesId === 'series-base') slice.focusedValue = principal;
    else if (seriesId === 'series-rise') slice.focusedValue = afterOne;
    else if (seriesId === 'series-drop') slice.focusedValue = finalVal;
    return {
      mode: 'compound_growth',
      values: { base: principal, intermediate: afterOne, final: finalVal, delta: totalInterest },
      slice,
    };
  }
  if (typeof p.lr === 'number' || typeof p.x0 === 'number') {
    const x0 = finiteNum(p.x0, 8, -1e4, 1e4);
    const target = finiteNum(p.target, 2, -1e4, 1e4);
    const lr = finiteNum(p.lr, 0.25, 0, 10);
    const iterations = Math.max(1, Math.min(20, Math.round(finiteNum(p.iterations, 6, 1, 20))));
    const initialLoss = safeRound((x0 - target) ** 2, 4);
    const x1 = safeRound(x0 - lr * 2 * (x0 - target), 4);
    let xFinal = x0;
    for (let i = 0; i < iterations; i += 1) {
      xFinal = xFinal - lr * 2 * (xFinal - target);
      if (!Number.isFinite(xFinal) || Math.abs(xFinal) > 1e6) {
        xFinal = Math.sign(xFinal || 1) * 1e6;
        break;
      }
    }
    xFinal = safeRound(xFinal, 4);
    const finalLoss = safeRound((xFinal - target) ** 2, 4);
    const lossDelta = safeRound(finalLoss - initialLoss, 4);
    const x1Loss = safeRound((x1 - target) ** 2, 4);
    const slice: Record<string, unknown> = {
      x0,
      target,
      lr,
      iterations,
      x1,
      xFinal,
      initialLoss,
      finalLoss,
      lossDelta,
    };
    if (seriesId === 'series-base') slice.focusedValue = initialLoss;
    else if (seriesId === 'series-rise') slice.focusedValue = x1Loss;
    else if (seriesId === 'series-drop') slice.focusedValue = finalLoss;
    return {
      mode: 'gradient_descent',
      values: { base: initialLoss, intermediate: x1Loss, final: finalLoss, delta: lossDelta },
      slice,
    };
  }
  if (typeof p.target === 'number' && typeof p.length === 'number') {
    const length = Math.max(1, Math.round(finiteNum(p.length, 16, 1, 1e9)));
    const target = finiteNum(p.target, 0, -1e9, 1e9);
    const maxProbes = Math.max(1, Math.ceil(Math.log2(length + 1)));
    const halfWindow = Math.max(1, Math.floor(length / 2));
    const slice: Record<string, unknown> = {
      target,
      length,
      halfWindow,
      maxProbes,
    };
    if (seriesId === 'series-base') slice.focusedValue = length;
    else if (seriesId === 'series-rise') slice.focusedValue = halfWindow;
    else if (seriesId === 'series-drop') slice.focusedValue = maxProbes;
    return {
      mode: 'binary_search',
      values: { base: length, intermediate: halfWindow, final: maxProbes, delta: safeRound(maxProbes - length, 2) },
      slice,
    };
  }
  const keys = Object.keys(p);
  const kKey = keys[0] || 'scale';
  const bKey = keys[1] || 'offset';
  const k = keys.length ? finiteNum(p[kKey], 1) : 1;
  const b = keys.length > 1 ? finiteNum(p[bKey], 0) : 0;
  const base = 10;
  const scaled = safeRound(base * k, 2);
  const finalVal = safeRound(scaled + b, 2);
  const slice: Record<string, unknown> = {
    x: base,
    [kKey]: k,
    ...(keys.length > 1 ? { [bKey]: b } : {}),
    scaled_kx: scaled,
    output: finalVal,
  };
  if (seriesId === 'series-base') slice.focusedValue = base;
  else if (seriesId === 'series-rise') slice.focusedValue = scaled;
  else if (seriesId === 'series-drop') slice.focusedValue = finalVal;
  return {
    mode: 'linear_scale',
    values: { base, intermediate: scaled, final: finalVal, delta: safeRound(finalVal - base, 2) },
    slice,
  };
}

export function buildDefaultChartSeries(spec: {
  id: string;
  topic: string;
  parameters: Record<string, number>;
  sourceRefs: StudySourceRef[];
}): StudyChartSeries[] {
  const firstRef = spec.sourceRefs[0];
  const secondRef = spec.sourceRefs[1] || firstRef;
  const baseChunk = firstRef?.sourceChunkId || `chunk-${spec.id}-1`;
  const trapChunk = secondRef?.sourceChunkId || baseChunk;
  const live = computeLiveDataSlice(spec.parameters);

  if (live.mode === 'successive_pct') {
    return [
      {
        id: 'series-base',
        label: 'Base (B₀)',
        role: 'baseline',
        formula: 'B_0 = 100',
        color: '#64748b',
        provenance: {
          entityType: 'series',
          entityId: 'series-base',
          sourceChunkId: baseChunk,
          sourceTitle: firstRef?.title || 'Reference Base Rule',
          sourceExcerpt: firstRef?.excerpt || `Reference base anchored for ${spec.topic}.`,
          sourceLocation: firstRef?.location || 'Viz Bar 1',
          formula: 'B_0 = 100',
          derivation: 'Anchor starting reference quantity at 100 units so percentage shifts read as direct units.',
          dataSlice: { ...live.slice, focusedValue: live.values.base },
          assumptions: ['Positive baseline reference (B_0 > 0)', 'Normalized 100-unit scale'],
          vizSpec: { chartType: 'bar', seriesIndex: 0, xAxis: 'stage', yAxis: 'value', unit: 'units' },
        },
      },
      {
        id: 'series-rise',
        label: 'After Markup (+r%)',
        role: 'intermediate',
        formula: 'B_1 = B_0 × (1 + r/100)',
        color: '#3b82f6',
        provenance: {
          entityType: 'series',
          entityId: 'series-rise',
          sourceChunkId: baseChunk,
          sourceTitle: firstRef?.title || 'Successive Change Multiplier Rule',
          sourceExcerpt: firstRef?.excerpt || 'Sequential percentage shifts compose multiplicatively.',
          sourceLocation: firstRef?.location || 'Viz Bar 2',
          formula: 'B_1 = B_0 × (1 + r/100)',
          derivation: 'Multiply B_0 by (1 + markupPct/100); establishes the new active reference base B_1.',
          dataSlice: { ...live.slice, focusedValue: live.values.intermediate },
          assumptions: ['Markup applies directly to B_0', 'r% expressed as percentage points in [0, 100]'],
          vizSpec: { chartType: 'bar', seriesIndex: 1, xAxis: 'stage', yAxis: 'value', unit: 'units' },
        },
      },
      {
        id: 'series-drop',
        label: 'Final After Discount (−d%)',
        role: 'output',
        formula: 'B_2 = B_1 × (1 − d/100) = B_0 × (1 + (r − d − rd/100)/100)',
        color: live.values.delta >= 0 ? '#22c55e' : '#f59e0b',
        provenance: {
          entityType: 'series',
          entityId: 'series-drop',
          sourceChunkId: trapChunk,
          sourceTitle: secondRef?.title || 'Base-Shift Trap Note',
          sourceExcerpt: secondRef?.excerpt || 'When r = d, net change is −r²/100% because reduction acts on a larger base.',
          sourceLocation: secondRef?.location || 'Viz Bar 3',
          formula: 'Net % = r − d − (r × d) / 100',
          derivation: 'Apply discount multiplier (1 − d/100) to intermediate base B_1, then subtract B_0.',
          dataSlice: { ...live.slice, focusedValue: live.values.final },
          assumptions: ['Discount operates on B_1 rather than B_0', 'Cross-term −rd/100 drives asymmetry'],
          vizSpec: { chartType: 'bar', seriesIndex: 2, xAxis: 'stage', yAxis: 'value', unit: '%' },
        },
      },
    ];
  }

  return [
    {
      id: 'series-base',
      label: 'Input x',
      role: 'baseline',
      formula: 'x = 10',
      color: '#64748b',
      provenance: {
        entityType: 'series',
        entityId: 'series-base',
        sourceChunkId: baseChunk,
        sourceTitle: firstRef?.title || 'Model Baseline',
        sourceExcerpt: firstRef?.excerpt || `Baseline input evaluation for ${spec.topic}.`,
        sourceLocation: firstRef?.location || 'Viz Bar 1',
        formula: 'x = 10',
        derivation: 'Fixed probe input x = 10 used to compare scaling and offset parameter shifts.',
        dataSlice: { ...live.slice, focusedValue: live.values.base },
        assumptions: ['Fixed probe point x = 10', 'Linear response domain'],
        vizSpec: { chartType: 'bar', seriesIndex: 0, xAxis: 'stage', yAxis: 'value' },
      },
    },
    {
      id: 'series-rise',
      label: 'Scaled k·x',
      role: 'intermediate',
      formula: 'y_1 = k · x',
      color: '#3b82f6',
      provenance: {
        entityType: 'series',
        entityId: 'series-rise',
        sourceChunkId: baseChunk,
        sourceTitle: firstRef?.title || 'Scaling Term',
        sourceExcerpt: firstRef?.excerpt || `Multiplicative scaling stage for ${spec.topic}.`,
        sourceLocation: firstRef?.location || 'Viz Bar 2',
        formula: 'y_1 = k · x',
        derivation: 'Apply primary scaling factor k to baseline probe x.',
        dataSlice: { ...live.slice, focusedValue: live.values.intermediate },
        assumptions: ['k acts linearly on x', 'No saturation cap in probe range'],
        vizSpec: { chartType: 'bar', seriesIndex: 1, xAxis: 'stage', yAxis: 'value' },
      },
    },
    {
      id: 'series-drop',
      label: 'Final k·x + b',
      role: 'output',
      formula: 'y = k · x + b',
      color: '#22c55e',
      provenance: {
        entityType: 'series',
        entityId: 'series-drop',
        sourceChunkId: trapChunk,
        sourceTitle: secondRef?.title || 'Combined Output',
        sourceExcerpt: secondRef?.excerpt || `Affine output combining scaling and offset in ${spec.topic}.`,
        sourceLocation: secondRef?.location || 'Viz Bar 3',
        formula: 'y = k · x + b',
        derivation: 'Shift scaled output y_1 by additive offset parameter b.',
        dataSlice: { ...live.slice, focusedValue: live.values.final },
        assumptions: ['Additive offset independent of k', 'Consistent units between k·x and b'],
        vizSpec: { chartType: 'bar', seriesIndex: 2, xAxis: 'stage', yAxis: 'value' },
      },
    },
  ];
}

export function hydrateStudyArtifactProvenance(spec: StudyArtifactSpec): StudyArtifactSpec {
  const refs = Array.isArray(spec.sourceRefs) ? spec.sourceRefs : [];
  const defaultRef = refs[0] || {
    id: `src-${spec.id}-1`,
    sourceChunkId: `chunk-${spec.id}-1`,
    title: `${spec.subject} Reference`,
    excerpt: `Grounded note for ${spec.topic}.`,
    location: `${spec.subject} · Spec`,
  };
  const altRef = refs[1] || defaultRef;
  const live = computeLiveDataSlice(spec.state?.parameters || {});

  const concepts: StudyConcept[] = spec.concepts.map((c, idx) => {
    const ref = c.role === 'edge_case' || c.role === 'transfer' ? altRef : defaultRef;
    const prov = sanitizeStudyProvenance(c.provenance, {
      entityType: 'concept',
      entityId: c.id,
      sourceChunkId: ref.sourceChunkId || `chunk-${spec.id}-${idx + 1}`,
      sourceTitle: ref.title,
      sourceExcerpt: ref.excerpt,
      sourceLocation: ref.location || `${spec.subject} · Concept ${idx + 1}`,
      formula: c.formula || '',
      derivation: c.summary,
      dataSlice: live.slice,
      assumptions: [
        `Role: ${c.role || 'mechanism'} inside ${spec.topic}`,
        'Evaluated against current slider parameter state',
      ],
    });
    return { ...c, provenance: prov };
  });

  const conceptById = new Map(concepts.map(c => [c.id, c]));

  const steps: StudyStep[] = spec.steps.map((st, idx) => {
    const linkedConcept = st.conceptId ? conceptById.get(st.conceptId) : undefined;
    const ref =
      linkedConcept?.provenance?.sourceChunkId
        ? refs.find(r => r.sourceChunkId === linkedConcept.provenance?.sourceChunkId) || defaultRef
        : defaultRef;
    const prov = sanitizeStudyProvenance(st.provenance, {
      entityType: 'step',
      entityId: st.id,
      sourceChunkId: linkedConcept?.provenance?.sourceChunkId || ref.sourceChunkId,
      sourceTitle: ref.title,
      sourceExcerpt: ref.excerpt,
      sourceLocation: ref.location || `Step ${st.order || idx + 1}`,
      formula: st.formula || linkedConcept?.formula || '',
      derivation: st.detail,
      dataSlice: { ...live.slice, stepOrder: st.order || idx + 1 },
      assumptions: linkedConcept?.provenance?.assumptions?.length
        ? [...linkedConcept.provenance.assumptions]
        : [`Step ${st.order || idx + 1} holds sequentially in ${spec.topic}`],
    });
    return { ...st, provenance: prov };
  });

  const questions: StudyArtifactQuestion[] = spec.questions.map((q, idx) => {
    const prov = sanitizeStudyProvenance(q.provenance, {
      entityType: 'question',
      entityId: q.id,
      sourceChunkId: altRef.sourceChunkId || defaultRef.sourceChunkId,
      sourceTitle: altRef.title,
      sourceExcerpt: altRef.excerpt,
      sourceLocation: altRef.location || `Formative Check Q${idx + 1}`,
      formula: concepts[concepts.length - 1]?.formula || '',
      derivation: q.explanation,
      dataSlice: { ...live.slice, questionId: q.id },
      assumptions: [
        'Single best option matches canonical formula derivation',
        'Answer feedback remains strictly anchored to source excerpt',
      ],
    });
    return { ...q, provenance: prov };
  });

  const baseSeries =
    Array.isArray(spec.chartSeries) && spec.chartSeries.length > 0
      ? spec.chartSeries
      : buildDefaultChartSeries({
          id: spec.id,
          topic: spec.topic,
          parameters: spec.state?.parameters || {},
          sourceRefs: refs.length ? refs : [defaultRef],
        });

  const chartSeries: StudyChartSeries[] = baseSeries.map((s, idx) => {
    const seriesLive = computeLiveDataSlice(spec.state?.parameters || {}, s.id);
    const ref = idx >= 2 ? altRef : defaultRef;
    const prov = sanitizeStudyProvenance(s.provenance, {
      entityType: 'series',
      entityId: s.id,
      sourceChunkId: ref.sourceChunkId,
      sourceTitle: ref.title,
      sourceExcerpt: ref.excerpt,
      sourceLocation: ref.location || `Viz Series ${idx + 1}`,
      formula: s.formula,
      derivation: `Rendered series "${s.label}" computed directly from live parameter state.`,
      dataSlice: seriesLive.slice,
      assumptions: ['Series values recompute deterministically from parameter state'],
      vizSpec: { chartType: 'bar', seriesIndex: idx, xAxis: 'stage', yAxis: 'value' },
    })!;
    return {
      ...s,
      provenance: {
        ...prov,
        dataSlice: seriesLive.slice,
      },
    };
  });

  const activeProv =
    spec.state?.activeProvenance && spec.state.activeProvenance.sourceChunkId
      ? {
          ...cloneProvenance(spec.state.activeProvenance)!,
          dataSlice:
            spec.state.activeProvenance.entityType === 'series'
              ? computeLiveDataSlice(spec.state?.parameters || {}, spec.state.activeProvenance.entityId).slice
              : { ...spec.state.activeProvenance.dataSlice, ...live.slice },
        }
      : concepts.find(c => c.id === spec.state?.selectedNodeId)?.provenance || concepts[0]?.provenance || null;

  const hydratedQuestions: StudyArtifactQuestion[] = questions.map((q, idx) => {
    if (q.conceptId && conceptById.has(q.conceptId)) return q;
    const matched =
      idx === 0
        ? concepts.find(c => c.role === 'edge_case' || c.role === 'transfer') || concepts[concepts.length - 1] || concepts[0]
        : concepts[Math.min(idx, concepts.length - 1)] || concepts[0];
    return { ...q, conceptId: matched?.id };
  });

  const analogyTemplates: Record<string, string> = {
    foundation: 'Think of setting a clean starting peg on a measuring tape at 100 so every move reads straight off the scale.',
    mechanism: 'Like stepping onto an escalator that multiplies your height before the next stage even begins.',
    edge_case: 'Picture filling a bucket up 20% and pouring 20% out of the FULLER bucket — you pour out more than you added.',
    transfer: 'Like checking a receipt discount after tax: multiplying factors once lets you verify any final total at a glance.',
  };

  const existingSegs = Array.isArray(spec.explainerSegments) ? spec.explainerSegments : [];
  const explainerSegments: StudyExplainerSegment[] =
    existingSegs.length > 0
      ? existingSegs.map((seg, idx) => {
          const linked = conceptById.get(seg.conceptId) || concepts[Math.min(idx, concepts.length - 1)] || concepts[0];
          return {
            ...seg,
            id: sanitizeKey(seg.id) || `exp-${idx + 1}`,
            conceptId: linked?.id || seg.conceptId,
            sourceChunkId: cleanStr(seg.sourceChunkId || linked?.provenance?.sourceChunkId || defaultRef.sourceChunkId, 64),
          };
        })
      : concepts.map((c, idx) => {
          const roleKey = c.role || (idx === 0 ? 'foundation' : idx === 1 ? 'mechanism' : idx === 2 ? 'edge_case' : 'transfer');
          const nextConcept = concepts[(idx + 1) % concepts.length];
          return {
            id: `exp-${c.id}`,
            conceptId: c.id,
            heading: `${idx + 1}. ${c.label}`,
            body: c.summary,
            analogy: analogyTemplates[roleKey] || `Picture "${c.label}" as a concrete checkpoint inside ${spec.topic}.`,
            sourceChunkId: c.provenance?.sourceChunkId || defaultRef.sourceChunkId,
            microCheckPrompt: `Quick check: what does "${c.label}" anchor in ${spec.topic}?`,
            microCheckOptions: [
              { id: 'yes', label: c.formula ? `It applies ${c.formula} directly` : `It defines the ${roleKey.replace('_', ' ')} step` },
              { id: 'no', label: nextConcept ? `It replaces "${nextConcept.label}" without changing the base` : 'It can always be skipped safely' },
            ],
            microCheckAnswerId: 'yes',
          };
        });

  const existingSlides = Array.isArray(spec.slides) ? spec.slides : [];
  const slides: StudySummarySlide[] =
    existingSlides.length > 0
      ? existingSlides.map((sl, idx) => {
          const linked = conceptById.get(sl.conceptId) || concepts[Math.min(idx, concepts.length - 1)] || concepts[0];
          return {
            ...sl,
            id: sanitizeKey(sl.id) || `slide-${idx + 1}`,
            index: idx,
            conceptId: linked?.id || sl.conceptId,
            sourceChunkId: cleanStr(sl.sourceChunkId || linked?.provenance?.sourceChunkId || defaultRef.sourceChunkId, 64),
            bullets: Array.isArray(sl.bullets) ? sl.bullets.map(b => cleanStr(b, 220)).filter(Boolean) : [linked?.summary || spec.description],
          };
        })
      : concepts.map((c, idx) => {
          const matchingStep = steps.find(st => st.conceptId === c.id) || steps[idx];
          const excerpt = c.provenance?.sourceExcerpt || defaultRef.excerpt;
          const bullets = [
            c.summary,
            matchingStep ? `Walkthrough Step ${matchingStep.order}: ${matchingStep.detail}` : '',
            c.provenance?.assumptions?.[0] ? `Key assumption: ${c.provenance.assumptions[0]}` : '',
          ].filter(Boolean);
          return {
            id: `slide-${c.id}`,
            index: idx,
            title: `${idx + 1}/${concepts.length} · ${c.label}`,
            bullets,
            ...(c.formula ? { keyFormula: c.formula } : {}),
            conceptId: c.id,
            sourceChunkId: c.provenance?.sourceChunkId || defaultRef.sourceChunkId,
            narrationScript: `Slide ${idx + 1}: ${c.label}. ${c.summary}${c.formula ? ` Watch the relation ${c.formula}.` : ''} Source context: ${excerpt}`,
          };
        });

  const activeView: StudyViewId =
    spec.state?.activeView && STUDY_VIEW_IDS.includes(spec.state.activeView)
      ? spec.state.activeView
      : 'map';
  const activeSlideIndex = Math.max(
    0,
    Math.min(Math.max(0, slides.length - 1), Number(spec.state?.activeSlideIndex || 0))
  );

  const hydratedTrace = spec.trace
    ? cloneStudyExecutionTrace(spec.trace)
    : buildTraceForArtifactSpec({
        id: spec.id,
        title: spec.title,
        subject: spec.subject,
        concepts,
        steps,
        parameters: spec.parameters,
        state: spec.state,
      });
  const activeTraceStep = Math.max(
    0,
    Math.min(
      Math.max(0, (hydratedTrace?.snapshots.length || 1) - 1),
      Number(spec.state?.activeTraceStep || 0)
    )
  );

  // Step 7: Pedagogy-first Symbol Ledger planned BEFORE rendering/binding colors & notation
  const rawLedger = Array.isArray(spec.symbolLedger) ? spec.symbolLedger : [];
  const parsedLedger = rawLedger
    .map((entry, idx) => sanitizeSymbolLedgerEntry(entry, idx))
    .filter((entry): entry is StudySymbolLedgerEntry => entry !== null);
  const symbolLedger =
    parsedLedger.length > 0
      ? parsedLedger
      : buildSymbolLedgerForTopic({
          topic: spec.topic,
          parameters: spec.parameters,
          concepts,
        });

  const ledgerByConcept = new Map<string, StudySymbolLedgerEntry>();
  const ledgerBySeries = new Map<string, StudySymbolLedgerEntry>();
  for (const entry of symbolLedger) {
    if (entry.conceptId && !ledgerByConcept.has(entry.conceptId)) {
      ledgerByConcept.set(entry.conceptId, entry);
    }
    if (entry.seriesId && !ledgerBySeries.has(entry.seriesId)) {
      ledgerBySeries.set(entry.seriesId, entry);
    }
  }

  const ledgerBoundConcepts: StudyConcept[] = concepts.map((c, idx) => {
    const matched =
      ledgerByConcept.get(c.id) ||
      (c.symbol ? symbolLedger.find(e => e.symbol.toLowerCase() === c.symbol?.toLowerCase()) : undefined) ||
      symbolLedger[idx % symbolLedger.length];
    const token =
      c.colorToken && STUDY_COLOR_TOKENS.includes(c.colorToken)
        ? c.colorToken
        : matched?.colorToken || STUDY_COLOR_TOKENS[idx % STUDY_COLOR_TOKENS.length];
    const resolved = resolveColorHex(token);
    return {
      ...c,
      symbol: c.symbol || matched?.symbol || `S${idx + 1}`,
      colorToken: resolved.colorToken,
      colorHex: resolved.colorHex,
      units: c.units || matched?.units || 'units',
    };
  });

  const boundConceptById = new Map(ledgerBoundConcepts.map(c => [c.id, c]));

  const ledgerBoundSteps: StudyStep[] = steps.map((st, idx) => {
    const linked = st.conceptId ? boundConceptById.get(st.conceptId) : ledgerBoundConcepts[idx % ledgerBoundConcepts.length];
    const matched =
      (st.conceptId ? ledgerByConcept.get(st.conceptId) : undefined) ||
      (linked?.symbol ? symbolLedger.find(e => e.symbol === linked.symbol) : undefined) ||
      symbolLedger[idx % symbolLedger.length];
    const token = linked?.colorToken || matched?.colorToken || 'blue';
    const resolved = resolveColorHex(token);
    return {
      ...st,
      symbol: st.symbol || linked?.symbol || matched?.symbol || `S${idx + 1}`,
      colorToken: resolved.colorToken,
      colorHex: resolved.colorHex,
      units: st.units || linked?.units || matched?.units || 'units',
    };
  });

  const ledgerBoundSeries: StudyChartSeries[] = chartSeries.map((cs, idx) => {
    const matched =
      ledgerBySeries.get(cs.id) ||
      symbolLedger.find(e => e.role === (cs.role === 'baseline' ? 'baseline' : cs.role === 'intermediate' ? 'intermediate' : 'output')) ||
      symbolLedger[idx % symbolLedger.length];
    const token = matched?.colorToken || (idx === 0 ? 'slate' : idx === 1 ? 'blue' : 'green');
    const resolved = resolveColorHex(token);
    return {
      ...cs,
      color: resolved.colorHex,
      symbol: cs.symbol || matched?.symbol,
      colorToken: resolved.colorToken,
      units: cs.units || matched?.units,
    };
  });

  const pedagogyPlan =
    spec.pedagogyPlan && spec.pedagogyPlan.learningObjective
      ? {
          ...spec.pedagogyPlan,
          plannedBeforeRender: true,
          antiAnswerLeakGuard: true,
          prereqOrder:
            Array.isArray(spec.pedagogyPlan.prereqOrder) && spec.pedagogyPlan.prereqOrder.length
              ? [...spec.pedagogyPlan.prereqOrder]
              : ledgerBoundConcepts.map(c => c.id),
        }
      : buildPedagogyPlan({
          topic: spec.topic,
          learningObjective: spec.description,
          concepts: ledgerBoundConcepts,
          symbolLedger,
          ledgerVersion: spec.version || 1,
        });

  const activeQuestion =
    hydratedQuestions[Math.max(0, Math.min(hydratedQuestions.length - 1, Number(spec.state?.activeQuestionIndex || 0)))] ||
    hydratedQuestions[0];
  const initialScaffolding =
    spec.state?.scaffolding && typeof spec.state.scaffolding === 'object'
      ? { ...spec.state.scaffolding }
      : createInitialScaffoldingState({
          topic: spec.topic,
          question: activeQuestion,
          symbolLedger,
          attemptCount: Number(spec.state?.attemptCount ?? spec.state?.attempts ?? 0),
          hintTier: Number(spec.state?.hintTier ?? 0),
        });

  return {
    ...spec,
    concepts: ledgerBoundConcepts,
    nodes: ledgerBoundConcepts.map(c => ({ ...c, ...(c.provenance ? { provenance: cloneProvenance(c.provenance) } : {}) })),
    steps: ledgerBoundSteps,
    questions: hydratedQuestions,
    question: {
      ...hydratedQuestions[0],
      options: hydratedQuestions[0].options.map(o => ({ ...o })),
      hints: [...hydratedQuestions[0].hints],
      ...(hydratedQuestions[0].provenance ? { provenance: cloneProvenance(hydratedQuestions[0].provenance) } : {}),
    },
    chartSeries: ledgerBoundSeries,
    explainerSegments,
    slides,
    ...(hydratedTrace ? { trace: hydratedTrace } : {}),
    malleableControls: sanitizeMalleableControls(spec.malleableControls, DEFAULT_STUDY_MALLEABLE_CONTROLS),
    symbolLedger,
    pedagogyPlan,
    state: {
      ...spec.state,
      attemptCount: Number(spec.state?.attemptCount ?? spec.state?.attempts ?? 0),
      misconceptionTag: spec.state?.misconceptionTag || initialScaffolding.misconceptionTag,
      scaffolding: initialScaffolding,
      activeView,
      activeSlideIndex,
      activeTraceStep,
      activeProvenance: activeProv ? cloneProvenance(activeProv) || null : null,
    },
  };
}

export function resolveSynchronizedSelection(
  spec: StudyArtifactSpec,
  input: { conceptId?: string; stepId?: string; slideIndex?: number; questionId?: string }
): {
  selectedNodeId: string;
  selectedStepId: string;
  activeSlideIndex: number;
  activeQuestionIndex: number;
  sourceChunkId: string;
} {
  const concepts = spec.concepts || [];
  const steps = spec.steps || [];
  const slides = Array.isArray(spec.slides) ? spec.slides : [];
  const questions = spec.questions || [];

  let conceptId = input.conceptId ? sanitizeKey(input.conceptId) : '';
  let stepId = input.stepId ? sanitizeKey(input.stepId) : '';
  let slideIdx =
    typeof input.slideIndex === 'number' && Number.isFinite(input.slideIndex)
      ? Math.max(0, Math.min(Math.max(0, slides.length - 1), Math.trunc(input.slideIndex)))
      : -1;
  let qIdx = input.questionId
    ? questions.findIndex(q => q.id === sanitizeKey(input.questionId) || q.id === input.questionId)
    : -1;

  if (!conceptId && stepId) {
    const st = steps.find(s => s.id === stepId);
    if (st?.conceptId) conceptId = st.conceptId;
  }
  if (!conceptId && slideIdx >= 0 && slides[slideIdx]) {
    conceptId = slides[slideIdx].conceptId;
  }
  if (!conceptId && qIdx >= 0 && questions[qIdx]?.conceptId) {
    conceptId = String(questions[qIdx].conceptId);
  }
  if (!conceptId || !concepts.some(c => c.id === conceptId)) {
    conceptId = concepts.some(c => c.id === spec.state?.selectedNodeId)
      ? spec.state.selectedNodeId
      : concepts[0]?.id || '';
  }

  if (!stepId || !steps.some(s => s.id === stepId)) {
    const matchedStep = steps.find(s => s.conceptId === conceptId) || steps.find(s => s.id === spec.state?.selectedStepId) || steps[0];
    stepId = matchedStep?.id || '';
  }
  if (slideIdx < 0) {
    const matchedSlideIdx = slides.findIndex(sl => sl.conceptId === conceptId);
    slideIdx = matchedSlideIdx >= 0 ? matchedSlideIdx : Math.max(0, Math.min(Math.max(0, slides.length - 1), Number(spec.state?.activeSlideIndex || 0)));
  }
  if (qIdx < 0) {
    const matchedQIdx = questions.findIndex(q => q.conceptId === conceptId);
    qIdx = matchedQIdx >= 0 ? matchedQIdx : Math.max(0, Math.min(Math.max(0, questions.length - 1), Number(spec.state?.activeQuestionIndex || 0)));
  }
  const activeConcept = concepts.find(c => c.id === conceptId) || concepts[0];
  const sourceChunkId = activeConcept?.provenance?.sourceChunkId || spec.sourceRefs[0]?.sourceChunkId || '';

  return {
    selectedNodeId: conceptId,
    selectedStepId: stepId,
    activeSlideIndex: slideIdx,
    activeQuestionIndex: qIdx,
    sourceChunkId,
  };
}

export function resolveStudyElementProvenance(
  spec: StudyArtifactSpec,
  entityType: StudyProvenanceEntityType,
  entityId: string,
  liveParams?: Record<string, number>
): StudyArtifactProvenance | null {
  const params = liveParams || spec.state?.parameters || {};
  const hydrated = hydrateStudyArtifactProvenance({
    ...spec,
    state: { ...spec.state, parameters: params },
  });
  const cleanId = sanitizeKey(entityId);
  const live = computeLiveDataSlice(params, entityType === 'series' ? cleanId : '');

  if (entityType === 'concept') {
    const match = hydrated.concepts.find(c => c.id === cleanId) || hydrated.concepts[0];
    if (!match?.provenance) return null;
    return { ...cloneProvenance(match.provenance)!, dataSlice: { ...match.provenance.dataSlice, ...live.slice } };
  }
  if (entityType === 'step') {
    const match = hydrated.steps.find(s => s.id === cleanId) || hydrated.steps[0];
    if (!match?.provenance) return null;
    return {
      ...cloneProvenance(match.provenance)!,
      dataSlice: { ...match.provenance.dataSlice, ...live.slice, stepOrder: match.order },
    };
  }
  if (entityType === 'series') {
    const match = hydrated.chartSeries.find(s => s.id === cleanId) || hydrated.chartSeries[0];
    if (!match?.provenance) return null;
    return { ...cloneProvenance(match.provenance)!, dataSlice: live.slice };
  }
  if (entityType === 'question') {
    const match = hydrated.questions.find(q => q.id === cleanId) || hydrated.questions[0];
    if (!match?.provenance) return null;
    return {
      ...cloneProvenance(match.provenance)!,
      dataSlice: { ...match.provenance.dataSlice, ...live.slice, questionId: match.id },
    };
  }
  if (entityType === 'parameter') {
    const match = hydrated.parameters.find(p => p.key === entityId || sanitizeKey(p.key) === cleanId);
    const baseRef = hydrated.sourceRefs[0];
    return {
      entityType: 'parameter',
      entityId: match?.key || cleanId,
      sourceChunkId: match?.provenance?.sourceChunkId || baseRef?.sourceChunkId || `chunk-${spec.id}-param`,
      sourceTitle: match?.provenance?.sourceTitle || baseRef?.title || 'Interactive Parameter',
      sourceExcerpt: match?.provenance?.sourceExcerpt || baseRef?.excerpt || `Parameter bound inside ${spec.topic}.`,
      sourceLocation: match?.provenance?.sourceLocation || baseRef?.location || 'Parameter Control',
      formula: match?.provenance?.formula || hydrated.chartSeries[2]?.formula || '',
      derivation: match ? `Tunable range [${match.min}, ${match.max}] step ${match.step}${match.unit ? ' ' + match.unit : ''}.` : '',
      dataSlice: { ...live.slice, activeParameterKey: match?.key || entityId },
      assumptions: match?.provenance?.assumptions || ['Values clamped strictly within defined [min, max] bounds'],
    };
  }
  return null;
}

export function formatProvenanceMcpContext(
  provenance: StudyArtifactProvenance,
  spec: Pick<StudyArtifactSpec, 'id' | 'uri' | 'version' | 'topic'>
): StudyProvenanceMcpContext {
  const assumptionsText = provenance.assumptions.length
    ? provenance.assumptions.join('; ')
    : 'Standard model assumptions apply';
  const sliceText = JSON.stringify(provenance.dataSlice || {});
  const groundingPrompt = [
    `Anchor explanation to ${spec.uri} (v${spec.version}) · ${provenance.entityType}:${provenance.entityId}`,
    `sourceChunkId=${provenance.sourceChunkId}`,
    provenance.formula ? `formula=${provenance.formula}` : '',
    `dataSlice=${sliceText}`,
    `assumptions=[${assumptionsText}]`,
  ]
    .filter(Boolean)
    .join(' | ');
  return {
    resourceUri: spec.uri,
    artifactId: spec.id,
    specVersion: spec.version,
    anchored: true,
    entityType: provenance.entityType,
    entityId: provenance.entityId,
    sourceChunkId: provenance.sourceChunkId,
    ...(provenance.sourceTitle ? { sourceTitle: provenance.sourceTitle } : {}),
    ...(provenance.sourceExcerpt ? { sourceExcerpt: provenance.sourceExcerpt } : {}),
    ...(provenance.sourceLocation ? { sourceLocation: provenance.sourceLocation } : {}),
    ...(provenance.formula ? { formula: provenance.formula } : {}),
    ...(provenance.derivation ? { derivation: provenance.derivation } : {}),
    dataSlice: clonePlainRecord(provenance.dataSlice),
    assumptions: [...provenance.assumptions],
    ...(provenance.vizSpec ? { vizSpec: clonePlainRecord(provenance.vizSpec) } : {}),
    groundingPrompt,
  };
}

function normalizePatchedSpec(draft: Record<string, unknown>, base: StudyArtifactSpec): StudyArtifactSpec {
  const concepts: StudyConcept[] = (Array.isArray(draft.concepts) ? draft.concepts : []).map((raw, idx) => {
    const c = raw as Record<string, unknown>;
    const validRoles = ['foundation', 'mechanism', 'edge_case', 'transfer'];
    const role = typeof c.role === 'string' && validRoles.includes(c.role)
      ? (c.role as StudyConcept['role'])
      : undefined;
    const rawToken = typeof c.colorToken === 'string' && STUDY_COLOR_TOKENS.includes(c.colorToken as StudyColorToken)
      ? (c.colorToken as StudyColorToken)
      : undefined;
    const colorResolved = rawToken ? resolveColorHex(rawToken) : undefined;
    const prov = sanitizeStudyProvenance(c.provenance);
    return {
      id: sanitizeKey(c.id) || `concept-${idx + 1}`,
      label: cleanStr(c.label, 64),
      summary: cleanStr(c.summary, 320),
      ...(c.formula ? { formula: cleanStr(c.formula, 96) } : {}),
      ...(role ? { role } : {}),
      ...(c.symbol ? { symbol: cleanStr(c.symbol, 16) } : {}),
      ...(colorResolved ? { colorToken: colorResolved.colorToken, colorHex: colorResolved.colorHex } : {}),
      ...(c.units ? { units: cleanStr(c.units, 24) } : {}),
      ...(prov ? { provenance: prov } : {}),
    };
  });

  const edges: StudyEdge[] = (Array.isArray(draft.edges) ? draft.edges : []).map((raw, idx) => {
    const e = raw as Record<string, unknown>;
    const validRels = ['leads_to', 'depends_on', 'contrasts', 'applies_to'];
    const relation = typeof e.relation === 'string' && validRels.includes(e.relation)
      ? (e.relation as StudyEdge['relation'])
      : 'leads_to';
    return {
      id: sanitizeKey(e.id) || `edge-${idx + 1}`,
      sourceId: sanitizeKey(e.sourceId),
      targetId: sanitizeKey(e.targetId),
      label: cleanStr(e.label, 48),
      relation,
    };
  });

  const steps: StudyStep[] = (Array.isArray(draft.steps) ? draft.steps : []).map((raw, idx) => {
    const st = raw as Record<string, unknown>;
    const orderNum = Number.isFinite(Number(st.order)) ? Math.max(1, Math.trunc(Number(st.order))) : idx + 1;
    const rawToken = typeof st.colorToken === 'string' && STUDY_COLOR_TOKENS.includes(st.colorToken as StudyColorToken)
      ? (st.colorToken as StudyColorToken)
      : undefined;
    const colorResolved = rawToken ? resolveColorHex(rawToken) : undefined;
    const prov = sanitizeStudyProvenance(st.provenance);
    return {
      id: sanitizeKey(st.id) || `step-${idx + 1}`,
      order: orderNum,
      title: cleanStr(st.title, 80),
      detail: cleanStr(st.detail, 320),
      ...(st.conceptId ? { conceptId: sanitizeKey(st.conceptId) } : {}),
      ...(st.formula ? { formula: cleanStr(st.formula, 96) } : {}),
      ...(st.symbol ? { symbol: cleanStr(st.symbol, 16) } : {}),
      ...(colorResolved ? { colorToken: colorResolved.colorToken, colorHex: colorResolved.colorHex } : {}),
      ...(st.units ? { units: cleanStr(st.units, 24) } : {}),
      ...(prov ? { provenance: prov } : {}),
    };
  });

  const parameters: StudyArtifactParameter[] = (Array.isArray(draft.parameters) ? draft.parameters : []).map((raw, idx) => {
    const p = raw as Record<string, unknown>;
    const min = Number(p.min);
    const max = Number(p.max);
    const step = Number(p.step);
    const value = Math.max(min, Math.min(max, Number(p.value)));
    const prov = sanitizeStudyProvenance(p.provenance);
    return {
      key: String(p.key || `param${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32) || `param${idx + 1}`,
      label: cleanStr(p.label, 48),
      min,
      max,
      step,
      value,
      unit: p.unit ? cleanStr(p.unit, 12) : '',
      ...(prov ? { provenance: prov } : {}),
    };
  });

  const questions: StudyArtifactQuestion[] = (Array.isArray(draft.questions) ? draft.questions : []).map((raw, idx) => {
    const q = raw as Record<string, unknown>;
    const options = (Array.isArray(q.options) ? q.options : []).map((optRaw, oIdx) => {
      const o = optRaw as Record<string, unknown>;
      return {
        id: sanitizeKey(o.id) || String.fromCharCode(97 + oIdx),
        label: cleanStr(o.label, 160),
      };
    });
    const hints = Array.isArray(q.hints)
      ? q.hints.slice(0, 5).map(h => cleanStr(h, 240)).filter(Boolean)
      : [];
    const prov = sanitizeStudyProvenance(q.provenance);
    return {
      id: sanitizeKey(q.id) || `q-${base.id}-${idx + 1}`,
      prompt: cleanStr(q.prompt, 320),
      options,
      correctOptionId: sanitizeKey(q.correctOptionId),
      explanation: cleanStr(q.explanation, 320),
      hints: hints.length ? hints : ['Inspect the concept map and steps to trace the key change.'],
      ...(q.conceptId ? { conceptId: sanitizeKey(q.conceptId) } : {}),
      ...(prov ? { provenance: prov } : {}),
    };
  });

  const sourceRefs: StudySourceRef[] = (Array.isArray(draft.sourceRefs) ? draft.sourceRefs : []).map((raw, idx) => {
    const r = raw as Record<string, unknown>;
    return {
      id: sanitizeKey(r.id) || `src-${idx + 1}`,
      sourceChunkId: cleanStr(r.sourceChunkId || r.id || `chunk-${idx + 1}`, 64),
      title: cleanStr(r.title, 120),
      excerpt: cleanStr(r.excerpt, 360),
      ...(r.location ? { location: cleanStr(r.location, 80) } : {}),
    };
  });

  const rawSeries = Array.isArray(draft.chartSeries) ? draft.chartSeries : base.chartSeries;
  const chartSeries: StudyChartSeries[] = (Array.isArray(rawSeries) ? rawSeries : []).map((raw, idx) => {
    const s = raw as Record<string, unknown>;
    const validRoles = ['baseline', 'intermediate', 'output', 'comparison'];
    const role = typeof s.role === 'string' && validRoles.includes(s.role)
      ? (s.role as StudyChartSeries['role'])
      : undefined;
    const rawToken = typeof s.colorToken === 'string' && STUDY_COLOR_TOKENS.includes(s.colorToken as StudyColorToken)
      ? (s.colorToken as StudyColorToken)
      : undefined;
    const colorResolved = rawToken ? resolveColorHex(rawToken) : undefined;
    const prov = sanitizeStudyProvenance(s.provenance, {
      entityType: 'series',
      entityId: sanitizeKey(s.id) || `series-${idx + 1}`,
      sourceChunkId: sourceRefs[0]?.sourceChunkId || `chunk-${base.id}-1`,
      formula: cleanStr(s.formula || '', 160),
    })!;
    return {
      id: sanitizeKey(s.id) || `series-${idx + 1}`,
      label: cleanStr(s.label, 64),
      ...(role ? { role } : {}),
      formula: cleanStr(s.formula || '', 160),
      color: colorResolved ? colorResolved.colorHex : cleanStr(s.color || '#3b82f6', 24) || '#3b82f6',
      ...(s.symbol ? { symbol: cleanStr(s.symbol, 16) } : {}),
      ...(colorResolved ? { colorToken: colorResolved.colorToken } : {}),
      ...(s.units ? { units: cleanStr(s.units, 24) } : {}),
      provenance: prov,
    };
  });

  const nextParams: Record<string, number> = {};
  for (const param of parameters) {
    const prevVal = base.state.parameters[param.key];
    nextParams[param.key] =
      typeof prevVal === 'number' && Number.isFinite(prevVal)
        ? Math.max(param.min, Math.min(param.max, prevVal))
        : param.value;
  }

  const nextSelectedNodeId = concepts.some(c => c.id === base.state.selectedNodeId)
    ? base.state.selectedNodeId
    : concepts[0]?.id || '';
  const nextSelectedStepId = steps.some(st => st.id === base.state.selectedStepId)
    ? base.state.selectedStepId
    : steps[0]?.id || '';
  const maxQIdx = Math.max(0, questions.length - 1);
  const nextActiveQIdx = Math.max(0, Math.min(maxQIdx, Number(base.state.activeQuestionIndex || 0)));
  const activeQ = questions[nextActiveQIdx] || questions[0];
  const nextHintTier = Math.max(0, Math.min(activeQ.hints.length, base.state.hintTier));

  const rawExplainers = Array.isArray(draft.explainerSegments) ? draft.explainerSegments : base.explainerSegments;
  const explainerSegments: StudyExplainerSegment[] | undefined = Array.isArray(rawExplainers)
    ? rawExplainers.map((raw, idx) => {
        const seg = raw as Record<string, unknown>;
        const opts = Array.isArray(seg.microCheckOptions)
          ? seg.microCheckOptions.slice(0, 4).map((oRaw, oIdx) => {
              const o = oRaw as Record<string, unknown>;
              return { id: sanitizeKey(o.id) || String.fromCharCode(97 + oIdx), label: cleanStr(o.label, 140) };
            })
          : undefined;
        return {
          id: sanitizeKey(seg.id) || `exp-${idx + 1}`,
          conceptId: sanitizeKey(seg.conceptId) || concepts[Math.min(idx, concepts.length - 1)]?.id || '',
          heading: cleanStr(seg.heading, 100),
          body: cleanStr(seg.body, 480),
          analogy: cleanStr(seg.analogy || '', 320),
          sourceChunkId: cleanStr(seg.sourceChunkId || sourceRefs[0]?.sourceChunkId || `chunk-${base.id}-1`, 64),
          ...(seg.microCheckPrompt ? { microCheckPrompt: cleanStr(seg.microCheckPrompt, 220) } : {}),
          ...(opts?.length ? { microCheckOptions: opts } : {}),
          ...(seg.microCheckAnswerId ? { microCheckAnswerId: sanitizeKey(seg.microCheckAnswerId) } : {}),
        };
      })
    : undefined;

  const rawSlides = Array.isArray(draft.slides) ? draft.slides : base.slides;
  const slides: StudySummarySlide[] | undefined = Array.isArray(rawSlides)
    ? rawSlides.map((raw, idx) => {
        const sl = raw as Record<string, unknown>;
        const bullets = Array.isArray(sl.bullets) ? sl.bullets.slice(0, 6).map(b => cleanStr(b, 220)).filter(Boolean) : [];
        return {
          id: sanitizeKey(sl.id) || `slide-${idx + 1}`,
          index: idx,
          title: cleanStr(sl.title, 100),
          bullets,
          ...(sl.keyFormula ? { keyFormula: cleanStr(sl.keyFormula, 96) } : {}),
          conceptId: sanitizeKey(sl.conceptId) || concepts[Math.min(idx, concepts.length - 1)]?.id || '',
          sourceChunkId: cleanStr(sl.sourceChunkId || sourceRefs[0]?.sourceChunkId || `chunk-${base.id}-1`, 64),
          narrationScript: cleanStr(sl.narrationScript || bullets.join(' '), 480),
        };
      })
    : undefined;

  const symbolLedger: StudySymbolLedgerEntry[] | undefined = Array.isArray(draft.symbolLedger)
    ? draft.symbolLedger
        .map((entry, idx) => sanitizeSymbolLedgerEntry(entry, idx))
        .filter((e): e is StudySymbolLedgerEntry => Boolean(e))
    : Array.isArray(base.symbolLedger)
      ? base.symbolLedger.map(entry => ({ ...entry }))
      : undefined;

  const rawPed = draft.pedagogyPlan && typeof draft.pedagogyPlan === 'object' && !Array.isArray(draft.pedagogyPlan)
    ? (draft.pedagogyPlan as Record<string, unknown>)
    : null;
  const pedagogyPlan: StudyPedagogyPlan | undefined = rawPed
    ? {
        plannedBeforeRender: rawPed.plannedBeforeRender !== false,
        learningObjective: cleanStr(rawPed.learningObjective || base.pedagogyPlan?.learningObjective || `Master ${base.topic}`, 220),
        prereqOrder: Array.isArray(rawPed.prereqOrder)
          ? rawPed.prereqOrder.map(x => sanitizeKey(x)).filter(Boolean)
          : base.pedagogyPlan?.prereqOrder
            ? [...base.pedagogyPlan.prereqOrder]
            : concepts.map(c => c.id),
        antiAnswerLeakGuard: rawPed.antiAnswerLeakGuard !== false,
        ledgerVersion: Number.isFinite(Number(rawPed.ledgerVersion))
          ? Math.max(1, Math.trunc(Number(rawPed.ledgerVersion)))
          : base.pedagogyPlan?.ledgerVersion || 1,
        notationRule: cleanStr(rawPed.notationRule || base.pedagogyPlan?.notationRule || 'Keep symbol notation consistent across views.', 240),
      }
    : base.pedagogyPlan
      ? {
          ...base.pedagogyPlan,
          prereqOrder: [...base.pedagogyPlan.prereqOrder],
        }
      : undefined;

  const sanitizeContrastCol = (raw: unknown): StudyContrastColumn => {
    const col = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    return {
      conceptId: sanitizeKey(col.conceptId),
      label: cleanStr(col.label, 80),
      role: cleanStr(col.role, 32),
      coreRule: cleanStr(col.coreRule, 280),
      formula: cleanStr(col.formula, 120),
      typicalTrap: cleanStr(col.typicalTrap, 220),
      whenToApply: cleanStr(col.whenToApply, 220),
      workedCue: cleanStr(col.workedCue, 220),
      artifactId: sanitizeKey(col.artifactId) || base.id,
    };
  };

  let contrastSpec: StudyContrastSpec | null | undefined;
  if (draft.contrastSpec === null) {
    contrastSpec = null;
  } else if (draft.contrastSpec && typeof draft.contrastSpec === 'object' && !Array.isArray(draft.contrastSpec)) {
    const cs = draft.contrastSpec as Record<string, unknown>;
    const rows: StudyContrastComparisonRow[] = Array.isArray(cs.comparisonRows)
      ? cs.comparisonRows.slice(0, 12).map(rRaw => {
          const r = rRaw && typeof rRaw === 'object' && !Array.isArray(rRaw) ? (rRaw as Record<string, unknown>) : {};
          return {
            dimension: cleanStr(r.dimension, 64),
            conceptAValue: cleanStr(r.conceptAValue, 180),
            conceptBValue: cleanStr(r.conceptBValue, 180),
            discriminator: cleanStr(r.discriminator, 180),
          };
        })
      : [];
    contrastSpec = {
      id: sanitizeKey(cs.id) || `contrast-${base.id}`,
      sourceArtifactId: sanitizeKey(cs.sourceArtifactId) || base.id,
      conceptA: sanitizeContrastCol(cs.conceptA),
      conceptB: sanitizeContrastCol(cs.conceptB),
      sharedSurface: cleanStr(cs.sharedSurface, 260),
      keyDiscriminator: cleanStr(cs.keyDiscriminator, 260),
      interferenceScore: Number.isFinite(Number(cs.interferenceScore)) ? Math.max(0, Math.min(1, Number(cs.interferenceScore))) : 0,
      semanticSimilarity: Number.isFinite(Number(cs.semanticSimilarity)) ? Math.max(0, Math.min(1, Number(cs.semanticSimilarity))) : 0,
      coMistakeCount: Number.isFinite(Number(cs.coMistakeCount)) ? Math.max(0, Math.trunc(Number(cs.coMistakeCount))) : 0,
      coMistakeRate: Number.isFinite(Number(cs.coMistakeRate)) ? Math.max(0, Math.min(1, Number(cs.coMistakeRate))) : 0,
      comparisonRows: rows,
      socraticCheck: cleanStr(cs.socraticCheck, 280),
      createdAt: cleanStr(cs.createdAt || new Date().toISOString(), 48),
    };
  } else if (base.contrastSpec !== undefined) {
    contrastSpec = base.contrastSpec
      ? {
          ...base.contrastSpec,
          conceptA: { ...base.contrastSpec.conceptA },
          conceptB: { ...base.contrastSpec.conceptB },
          comparisonRows: base.contrastSpec.comparisonRows.map(r => ({ ...r })),
        }
      : null;
  }

  const validSeverities = ['high', 'medium', 'info'];
  const validSources = ['direct_mistake', 'semantic_sibling', 'confusion_pair'];
  const jitCallouts: StudyJitCallout[] | undefined = Array.isArray(draft.jitCallouts)
    ? draft.jitCallouts
        .slice(0, 12)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((c, idx) => ({
          id: sanitizeKey(c.id) || `jit-${idx + 1}`,
          conceptId: sanitizeKey(c.conceptId),
          conceptLabel: cleanStr(c.conceptLabel, 80),
          ...(c.relatedConceptId ? { relatedConceptId: sanitizeKey(c.relatedConceptId) } : {}),
          ...(c.relatedConceptLabel ? { relatedConceptLabel: cleanStr(c.relatedConceptLabel, 80) } : {}),
          severity: (typeof c.severity === 'string' && validSeverities.includes(c.severity)
            ? c.severity
            : 'info') as StudyJitCallout['severity'],
          source: (typeof c.source === 'string' && validSources.includes(c.source)
            ? c.source
            : 'direct_mistake') as StudyJitCallout['source'],
          headline: cleanStr(c.headline, 120),
          socraticPrompt: cleanStr(c.socraticPrompt, 280),
          misconceptionTag: cleanStr(c.misconceptionTag || 'none', 64),
          hintTierSeen: Number.isFinite(Number(c.hintTierSeen)) ? Math.max(0, Math.trunc(Number(c.hintTierSeen))) : 0,
          wrongCount: Number.isFinite(Number(c.wrongCount)) ? Math.max(0, Math.trunc(Number(c.wrongCount))) : 0,
          similarityScore: Number.isFinite(Number(c.similarityScore)) ? Math.max(0, Math.min(1, Number(c.similarityScore))) : 0,
          ts: cleanStr(c.ts || new Date().toISOString(), 48),
        }))
    : Array.isArray(base.jitCallouts)
      ? base.jitCallouts.map(c => ({ ...c }))
      : undefined;

  return hydrateStudyArtifactProvenance({
    id: base.id,
    uri: base.uri,
    title: cleanStr(draft.title, 120),
    subject: cleanStr(draft.subject, 60),
    topic: cleanStr(draft.topic, 100),
    description: cleanStr(draft.description, 320),
    mimeType: base.mimeType,
    version: base.version + 1,
    concepts,
    nodes: concepts.map(c => ({ ...c })),
    edges,
    steps,
    questions,
    question: {
      ...questions[0],
      options: questions[0].options.map(o => ({ ...o })),
      hints: [...questions[0].hints],
    },
    parameters,
    chartSeries,
    sourceRefs,
    ...(explainerSegments ? { explainerSegments } : {}),
    ...(slides ? { slides } : {}),
    ...(draft.trace && typeof draft.trace === 'object'
      ? { trace: cloneStudyExecutionTrace(draft.trace as StudyExecutionTrace) }
      : {}),
    malleableControls: sanitizeMalleableControls(
      draft.malleableControls ?? base.malleableControls,
      base.malleableControls ?? DEFAULT_STUDY_MALLEABLE_CONTROLS
    ),
    ...(symbolLedger && symbolLedger.length > 0 ? { symbolLedger } : {}),
    ...(pedagogyPlan ? { pedagogyPlan } : {}),
    visualOverrides: sanitizeStudyRavVisualOverrides(
      draft.visualOverrides ?? base.visualOverrides ?? DEFAULT_STUDY_RAV_VISUAL_OVERRIDES
    ),
    ...(base.ravSummary !== undefined
      ? { ravSummary: base.ravSummary ? { ...base.ravSummary } : null }
      : {}),
    ...(contrastSpec !== undefined ? { contrastSpec } : {}),
    ...(jitCallouts !== undefined ? { jitCallouts } : {}),
    state: {
      ...base.state,
      selectedNodeId: nextSelectedNodeId,
      selectedStepId: nextSelectedStepId,
      activeQuestionIndex: nextActiveQIdx,
      parameters: nextParams,
      hintTier: nextHintTier,
      lastEventType: 'schema_patched',
      updatedAt: new Date().toISOString(),
    },
    patchHistory: base.patchHistory.map(h => ({ ...h, paths: [...h.paths] })),
    createdAt: base.createdAt,
    _meta: {
      ui: {
        ...base._meta.ui,
        visibility: [...base._meta.ui.visibility],
      },
    },
  });
}

export function applyStudyArtifactJsonPatch(
  spec: StudyArtifactSpec,
  rawOps: unknown,
  opts: { baseVersion?: number; reason?: string } = {}
): StudyPatchApplyResult {
  if (!Array.isArray(rawOps) || rawOps.length === 0) {
    return { ok: false, error: 'Patch must be a non-empty array of JSON Patch operations.' };
  }
  if (rawOps.length > MAX_PATCH_OPS) {
    return { ok: false, error: `Too many patch operations (${rawOps.length}, max ${MAX_PATCH_OPS}).` };
  }
  let serialized = '';
  try {
    serialized = JSON.stringify(rawOps);
  } catch {
    return { ok: false, error: 'Patch payload is not JSON-serializable.' };
  }
  if (serialized.length > MAX_PATCH_BYTES) {
    return { ok: false, error: `Patch payload exceeds ${MAX_PATCH_BYTES} byte limit.` };
  }

  if (opts.baseVersion !== undefined) {
    if (opts.baseVersion === null || typeof opts.baseVersion !== 'number' || !Number.isFinite(opts.baseVersion)) {
      return {
        ok: false,
        error: `Invalid baseVersion "${String(opts.baseVersion)}": expected a finite number.`,
      };
    }
    if (opts.baseVersion !== spec.version) {
      return {
        ok: false,
        error: `Version conflict: expected v${opts.baseVersion}, current spec is v${spec.version}. Reload before patching.`,
      };
    }
  }

  const normalizedOps: StudyJsonPatchOp[] = [];
  for (let i = 0; i < rawOps.length; i++) {
    const item = rawOps[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `Patch op[${i}] must be an object.` };
    }
    const obj = item as Record<string, unknown>;
    const opKind = String(obj.op || '').trim() as StudyJsonPatchOpKind;
    if (!ALLOWED_PATCH_OPS.includes(opKind)) {
      return {
        ok: false,
        error: `Patch op[${i}] has unsupported op "${opKind}". Allowed: ${ALLOWED_PATCH_OPS.join(', ')}.`,
      };
    }
    const pathStr = String(obj.path || '').trim();
    const ptrCheck = parseJsonPointer(pathStr);
    if (!ptrCheck.ok) {
      return { ok: false, error: `Patch op[${i}]: ${ptrCheck.error}` };
    }
    if ((opKind === 'add' || opKind === 'replace' || opKind === 'test') && !('value' in obj)) {
      return { ok: false, error: `Patch op[${i}] ("${opKind}") requires a "value" field.` };
    }
    normalizedOps.push(
      opKind === 'remove' ? { op: opKind, path: pathStr } : { op: opKind, path: pathStr, value: obj.value }
    );
  }

  const draft = JSON.parse(JSON.stringify(cloneStudyArtifactSpec(spec))) as Record<string, unknown>;
  for (let i = 0; i < normalizedOps.length; i++) {
    const res = applySingleOp(draft, normalizedOps[i]);
    if (!res.ok) {
      return { ok: false, error: `Patch op[${i}] failed (atomic rollback): ${res.error}` };
    }
  }

  const validation = validateStudyArtifactSpec(draft);
  if (!validation.ok) {
    return {
      ok: false,
      error: `Schema validation failed (atomic rollback): ${validation.errors[0]}`,
      validationErrors: validation.errors,
    };
  }

  const nextSpec = normalizePatchedSpec(draft, spec);
  const changedPaths = Array.from(new Set(normalizedOps.map(o => o.path)));
  const historyEntry: StudyPatchHistoryEntry = {
    version: nextSpec.version,
    prevVersion: spec.version,
    opsCount: normalizedOps.length,
    paths: changedPaths,
    reason: cleanStr(opts.reason || 'Incremental JSON-Patch update', 140) || 'Incremental JSON-Patch update',
    ts: nextSpec.state.updatedAt,
  };
  nextSpec.patchHistory = [historyEntry, ...nextSpec.patchHistory].slice(0, MAX_HISTORY_ENTRIES);

  return {
    ok: true,
    artifact: nextSpec,
    prevVersion: spec.version,
    version: nextSpec.version,
    changedPaths,
    appliedOps: normalizedOps,
    historyEntry,
  };
}

export function buildStudyPatchPresets(
  spec: StudyArtifactSpec
): Array<{ id: string; label: string; reason: string; ops: StudyJsonPatchOp[] }> {
  const firstConceptId = spec.concepts[0]?.id || 'base';
  const nextStepOrder = spec.steps.length + 1;
  const nextStepId = `step-${nextStepOrder}`;
  const nextSrcNum = spec.sourceRefs.length + 1;
  return [
    {
      id: 'add-step',
      label: '+ Add Step',
      reason: 'Add verification walkthrough step',
      ops: [
        {
          op: 'add',
          path: '/steps/-',
          value: {
            id: nextStepId,
            order: nextStepOrder,
            title: 'Boundary Check',
            detail: `Test an extreme input value in ${spec.topic} to confirm whether the relationship reverses or saturates.`,
            conceptId: firstConceptId,
          },
        },
      ],
    },
    {
      id: 'add-source',
      label: '+ Add Source Ref',
      reason: 'Attach source chunk reference',
      ops: [
        {
          op: 'add',
          path: '/sourceRefs/-',
          value: {
            id: `src-${nextSrcNum}`,
            sourceChunkId: `chunk-${spec.id}-${nextSrcNum}`,
            title: `${spec.subject} Worked Note #${nextSrcNum}`,
            excerpt: `Cross-check units and reference base before locking your final answer for ${spec.topic}.`,
            location: 'Revision Card',
          },
        },
      ],
    },
    {
      id: 'add-question',
      label: '+ Add Question',
      reason: 'Append follow-up transfer question',
      ops: [
        {
          op: 'add',
          path: '/questions/-',
          value: {
            id: `q-${spec.id}-${spec.questions.length + 1}`,
            prompt: `In ${spec.topic}, what should you verify first before applying the shortcut formula?`,
            options: [
              { id: 'a', label: 'The reference base and units for each step' },
              { id: 'b', label: 'Ignore intermediate base shifts completely' },
              { id: 'c', label: 'Assume every percentage change is purely additive' },
            ],
            correctOptionId: 'a',
            explanation: 'Confirming the active reference base prevents compounding and sign errors.',
            hints: [
              'Ask what quantity each factor multiplies.',
              'Review the Source Refs tab for the invariant check.',
            ],
          },
        },
      ],
    },
  ];
}
