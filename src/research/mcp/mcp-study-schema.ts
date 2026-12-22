/**
 * Step 2: Canonical StudyArtifactSpec Schema & RFC 6902 JSON-Patch Engine
 *
 * Separates structured task-driven study data from reusable interactive view
 * templates so both learners and MCP tools evolve an artifact incrementally
 * via validated, atomic JSON Patch operations instead of regenerating HTML.
 *
 * Pure zero-dependency TypeScript (browser & server safe).
 */

export interface StudyConcept {
  id: string;
  label: string;
  summary: string;
  formula?: string;
  role?: 'foundation' | 'mechanism' | 'edge_case' | 'transfer';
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
}

export interface StudyArtifactQuestion {
  id: string;
  prompt: string;
  options: Array<{ id: string; label: string }>;
  correctOptionId: string;
  explanation: string;
  hints: string[];
}

export interface StudyArtifactState {
  selectedNodeId: string;
  selectedStepId?: string;
  activeQuestionIndex?: number;
  parameters: Record<string, number>;
  hintTier: number;
  lastAnswerOptionId: string;
  lastAnswerCorrect: boolean | null;
  lastFeedback: string;
  attempts: number;
  correctCount: number;
  streak: number;
  lastEventType: string;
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
  sourceRefs: StudySourceRef[];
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

export const ALLOWED_PATCH_ROOTS: readonly string[] = [
  'title',
  'subject',
  'topic',
  'description',
  'concepts',
  'edges',
  'steps',
  'questions',
  'parameters',
  'sourceRefs',
];

const FORBIDDEN_POINTER_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PATCH_OPS = 24;
const MAX_PATCH_DEPTH = 5;
const MAX_PATCH_BYTES = 32_000;
const MAX_HISTORY_ENTRIES = 25;

function cleanStr(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeKey(val: unknown, maxLen = 64): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

export function cloneStudyArtifactSpec(spec: StudyArtifactSpec): StudyArtifactSpec {
  const concepts = spec.concepts.map(c => ({ ...c }));
  const questions = spec.questions.map(q => ({
    ...q,
    options: q.options.map(o => ({ ...o })),
    hints: [...q.hints],
  }));
  return {
    ...spec,
    concepts,
    nodes: concepts.map(c => ({ ...c })),
    edges: spec.edges.map(e => ({ ...e })),
    steps: spec.steps.map(s => ({ ...s })),
    questions,
    question: questions[0]
      ? {
          ...questions[0],
          options: questions[0].options.map(o => ({ ...o })),
          hints: [...questions[0].hints],
        }
      : { id: 'q-empty', prompt: '', options: [], correctOptionId: '', explanation: '', hints: [] },
    parameters: spec.parameters.map(p => ({ ...p })),
    sourceRefs: spec.sourceRefs.map(r => ({ ...r })),
    state: {
      ...spec.state,
      parameters: { ...spec.state.parameters },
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
  if (depth > 6) return null;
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
  if (!cleanStr(s.title, 120)) errors.push('title must be a non-empty string.');
  if (!cleanStr(s.subject, 60)) errors.push('subject must be a non-empty string.');
  if (!cleanStr(s.topic, 100)) errors.push('topic must be a non-empty string.');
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
    if (!cleanStr(c.label, 64)) errors.push(`concepts[${idx}].label is required.`);
    if (!cleanStr(c.summary, 320)) errors.push(`concepts[${idx}].summary is required.`);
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
    if (!cleanStr(e.label, 48)) errors.push(`edges[${idx}].label is required.`);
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
    if (!cleanStr(st.title, 80)) errors.push(`steps[${idx}].title is required.`);
    if (!cleanStr(st.detail, 320)) errors.push(`steps[${idx}].detail is required.`);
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
    if (!cleanStr(q.prompt, 320)) errors.push(`questions[${idx}].prompt is required.`);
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
      if (!o || !cleanStr(o.label, 160)) errors.push(`questions[${idx}].options[${oIdx}].label is required.`);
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
    if (!cleanStr(r.title, 120)) errors.push(`sourceRefs[${idx}].title is required.`);
    if (!cleanStr(r.excerpt, 360)) errors.push(`sourceRefs[${idx}].excerpt is required.`);
  });

  return { ok: errors.length === 0, errors };
}

function normalizePatchedSpec(draft: Record<string, unknown>, base: StudyArtifactSpec): StudyArtifactSpec {
  const concepts: StudyConcept[] = (Array.isArray(draft.concepts) ? draft.concepts : []).map((raw, idx) => {
    const c = raw as Record<string, unknown>;
    const validRoles = ['foundation', 'mechanism', 'edge_case', 'transfer'];
    const role = typeof c.role === 'string' && validRoles.includes(c.role)
      ? (c.role as StudyConcept['role'])
      : undefined;
    return {
      id: sanitizeKey(c.id) || `concept-${idx + 1}`,
      label: cleanStr(c.label, 64),
      summary: cleanStr(c.summary, 320),
      ...(c.formula ? { formula: cleanStr(c.formula, 96) } : {}),
      ...(role ? { role } : {}),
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
    return {
      id: sanitizeKey(st.id) || `step-${idx + 1}`,
      order: orderNum,
      title: cleanStr(st.title, 80),
      detail: cleanStr(st.detail, 320),
      ...(st.conceptId ? { conceptId: sanitizeKey(st.conceptId) } : {}),
      ...(st.formula ? { formula: cleanStr(st.formula, 96) } : {}),
    };
  });

  const parameters: StudyArtifactParameter[] = (Array.isArray(draft.parameters) ? draft.parameters : []).map((raw, idx) => {
    const p = raw as Record<string, unknown>;
    const min = Number(p.min);
    const max = Number(p.max);
    const step = Number(p.step);
    const value = Math.max(min, Math.min(max, Number(p.value)));
    return {
      key: String(p.key || `param${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32) || `param${idx + 1}`,
      label: cleanStr(p.label, 48),
      min,
      max,
      step,
      value,
      unit: p.unit ? cleanStr(p.unit, 12) : '',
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
    return {
      id: sanitizeKey(q.id) || `q-${base.id}-${idx + 1}`,
      prompt: cleanStr(q.prompt, 320),
      options,
      correctOptionId: sanitizeKey(q.correctOptionId),
      explanation: cleanStr(q.explanation, 320),
      hints: hints.length ? hints : ['Inspect the concept map and steps to trace the key change.'],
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

  return {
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
    sourceRefs,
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
  };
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

  if (opts.baseVersion !== undefined && Number.isFinite(Number(opts.baseVersion))) {
    if (Number(opts.baseVersion) !== spec.version) {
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
