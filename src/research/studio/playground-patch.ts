// Restored from compiled artifact: dist/research/studio/playground-patch.js
/**
 * Unified Two-Way State & RFC 6902 JSON Patch engine for the AI Studio Playground.
 * Combines shared program state (Nightjar, arXiv:2512.14805), Shared Context Store
 * (CA-MCP, arXiv:2601.11595), a shared edit language for UI + NL edits
 * (arXiv:2608.26359), and AG-UI STATE_SNAPSHOT / STATE_DELTA patch streams.
 *
 * Pure zero-dependency module: zero node:* imports, browser- and server-safe.
 */
import type { DimSteerAxisId, DimSteerAxisValues } from './playground-dimsteer.js';
import type { PlaygroundModelId, PlaygroundThinkingLevel } from './playground-core.js';
export type JsonPatchOpKind = 'add' | 'replace' | 'remove' | 'test';
export type PatchActor = 'user' | 'agent' | 'system' | 'patch';
export interface JsonPatchOp {
    op: JsonPatchOpKind;
    path: string;
    value?: unknown;
}
export interface PlaygroundBranchSnapshot {
    model: PlaygroundModelId;
    thinkingLevel: PlaygroundThinkingLevel;
    outputText: string;
}
export interface PlaygroundSharedSnapshot {
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    targetRecall: number;
    useCacheWeaver: boolean;
    seedText: string;
    splitEnabled: boolean;
    evidenceIds: string[];
    rubricFocus: string[];
    dimSteerAxes: DimSteerAxisValues;
    branchA: PlaygroundBranchSnapshot;
    branchB: PlaygroundBranchSnapshot;
}
export interface PatchConflict {
    path: string;
    reason: string;
    expectedBaseRevision: number;
    actualRevision: number;
}
export interface PatchLogEntry {
    id: string;
    revision: number;
    baseRevision: number;
    actor: PatchActor;
    summary: string;
    ops: JsonPatchOp[];
    reverseOps: JsonPatchOp[];
    timestamp: string;
    undone?: boolean;
}
export interface PatchApplyResult {
    ok: boolean;
    nextSnapshot: PlaygroundSharedSnapshot;
    nextRevision: number;
    appliedOps: JsonPatchOp[];
    reverseOps: JsonPatchOp[];
    conflicts: PatchConflict[];
    error?: string;
    entry?: PatchLogEntry;
}
/**
 * Checks whether proposed ops touch paths already modified after `baseRevision`.
 */
/**
 * Atomically validates and applies an RFC 6902 patch batch with optional
 * optimistic-concurrency baseRevision conflict detection and inverse-op capture.
 */
/**
 * Generates minimal RFC 6902 diff operations between two snapshots so UI
 * edits and model tool-call edits share one identical edit language.
 */
/**
 * Replays a sequence of patch entries from a baseline snapshot up to `targetRevision`.
 * Clones `baseline` once and mutates the working copy in place with atomic LIFO
 * rollback on mid-entry failure, avoiding O(H · snapshotSize) full re-cloning.
 */
/**
 * Applies the inverse operations of a patch entry to perform exact Undo.
 */
/**
 * Declares the two-way MCP/Interactions API function-calling tools that let
 * Gemini read STATE_SNAPSHOT and emit validated RFC 6902 STATE_DELTA patches.
 */

/**
 * Unified Two-Way State & RFC 6902 JSON Patch engine for the AI Studio Playground.
 * Combines shared program state (Nightjar, arXiv:2512.14805), Shared Context Store
 * (CA-MCP, arXiv:2601.11595), a shared edit language for UI + NL edits
 * (arXiv:2608.26359), and AG-UI STATE_SNAPSHOT / STATE_DELTA patch streams.
 *
 * Pure zero-dependency module: zero node:* imports, browser- and server-safe.
 */
import { DEFAULT_DIMSTEER_AXES, normalizeDimSteerAxes, } from './playground-dimsteer.js';
const VALID_MODELS: readonly PlaygroundModelId[] = [
    'gemini-helium',
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
    'gemini-4-neon',
    'gemini-4-carbon',
    'gemini-4-argon',
];
const THINKING_BY_MODEL: Record<PlaygroundModelId, readonly PlaygroundThinkingLevel[]> = {
    'gemini-helium': ['minimal', 'low', 'medium', 'high', 'xhigh'],
    'gemini-3.5-flash-lite': ['minimal', 'low', 'medium', 'high'],
    'gemini-4-hydrogen': ['low', 'medium', 'high', 'xhigh'],
    'gemini-4-neon': ['low', 'medium', 'high', 'xhigh'],
    'gemini-4-carbon': ['low', 'medium', 'high'],
    'gemini-4-argon': ['low', 'medium', 'high'],
};
const DEFAULT_THINKING_BY_MODEL: Record<PlaygroundModelId, PlaygroundThinkingLevel> = {
    'gemini-helium': 'medium',
    'gemini-3.5-flash-lite': 'minimal',
    'gemini-4-hydrogen': 'high',
    'gemini-4-neon': 'high',
    'gemini-4-carbon': 'medium',
    'gemini-4-argon': 'medium',
};
const FORBIDDEN_SEGMENTS = ['__proto__', 'constructor', 'prototype'];
const MAX_BATCH_OPS = 24;
const MAX_STRING_LEN = 16000;
const MAX_ARRAY_LEN = 24;
export const ALLOWED_PATCH_PATHS = [
    '/systemInstruction',
    '/prompt',
    '/structuredOutput',
    '/jsonSchemaText',
    '/targetRecall',
    '/useCacheWeaver',
    '/seedText',
    '/splitEnabled',
    '/evidenceIds',
    '/evidenceIds/-',
    '/rubricFocus',
    '/rubricFocus/-',
    '/dimSteerAxes',
    '/dimSteerAxes/conciseness',
    '/dimSteerAxes/citationStrictness',
    '/dimSteerAxes/trapDepth',
    '/dimSteerAxes/formality',
    '/branchA/model',
    '/branchA/thinkingLevel',
    '/branchA/outputText',
    '/branchB/model',
    '/branchB/thinkingLevel',
    '/branchB/outputText',
];
export interface PlaygroundSnapshotInput {
    systemInstruction?: string;
    prompt?: string;
    structuredOutput?: boolean;
    jsonSchemaText?: string;
    targetRecall?: number;
    useCacheWeaver?: boolean;
    seedText?: string;
    splitEnabled?: boolean;
    evidenceIds?: readonly string[];
    rubricFocus?: readonly string[];
    dimSteerAxes?: Partial<DimSteerAxisValues>;
    branchA?: { model?: string; thinkingLevel?: string; outputText?: string };
    branchB?: { model?: string; thinkingLevel?: string; outputText?: string };
}
export function cloneSnapshot(snapshot: PlaygroundSnapshotInput): PlaygroundSharedSnapshot {
    const modelA: PlaygroundModelId = isValidModel(snapshot.branchA?.model) ? snapshot.branchA.model : 'gemini-helium';
    const modelB: PlaygroundModelId = isValidModel(snapshot.branchB?.model) ? snapshot.branchB.model : 'gemini-helium';
    return {
        systemInstruction: String(snapshot.systemInstruction ?? ''),
        prompt: String(snapshot.prompt ?? ''),
        structuredOutput: Boolean(snapshot.structuredOutput),
        jsonSchemaText: String(snapshot.jsonSchemaText ?? ''),
        targetRecall: clampRecall(snapshot.targetRecall),
        useCacheWeaver: Boolean(snapshot.useCacheWeaver),
        seedText: String(snapshot.seedText ?? ''),
        splitEnabled: Boolean(snapshot.splitEnabled),
        evidenceIds: Array.isArray(snapshot.evidenceIds)
            ? snapshot.evidenceIds.map((x) => String(x)).filter(Boolean).slice(0, MAX_ARRAY_LEN)
            : [],
        rubricFocus: Array.isArray(snapshot.rubricFocus)
            ? snapshot.rubricFocus.map((x) => String(x)).filter(Boolean).slice(0, MAX_ARRAY_LEN)
            : [],
        dimSteerAxes: normalizeDimSteerAxes(snapshot.dimSteerAxes ?? DEFAULT_DIMSTEER_AXES),
        branchA: {
            model: modelA,
            thinkingLevel: normalizeThinking(modelA, snapshot.branchA?.thinkingLevel),
            outputText: String(snapshot.branchA?.outputText ?? ''),
        },
        branchB: {
            model: modelB,
            thinkingLevel: normalizeThinking(modelB, snapshot.branchB?.thinkingLevel),
            outputText: String(snapshot.branchB?.outputText ?? ''),
        },
    };
}
function clampRecall(raw: unknown): number {
    const num = Number(raw);
    if (!Number.isFinite(num))
        return 0.9;
    return Number(Math.max(0.5, Math.min(0.99, num)).toFixed(2));
}
function isValidModel(raw: unknown): raw is PlaygroundModelId {
    return typeof raw === 'string' && (VALID_MODELS as readonly string[]).includes(raw);
}
function normalizeThinking(model: PlaygroundModelId, raw: unknown): PlaygroundThinkingLevel {
    const allowed = THINKING_BY_MODEL[model];
    if (typeof raw === 'string' && (allowed as readonly string[]).includes(raw)) {
        return raw as PlaygroundThinkingLevel;
    }
    return DEFAULT_THINKING_BY_MODEL[model];
}
function decodePointerSegment(seg: string): string {
    return seg.replace(/~1/g, '/').replace(/~0/g, '~');
}
function isIndexPath(path: string, prefix: string): number | null {
    if (!path.startsWith(prefix))
        return null;
    const tail = path.slice(prefix.length);
    if (!/^\d+$/.test(tail))
        return null;
    const idx = Number.parseInt(tail, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= MAX_ARRAY_LEN)
        return null;
    return idx;
}
export function isAllowedPatchPath(path: unknown): path is string {
    if (typeof path !== 'string' || !path.startsWith('/'))
        return false;
    const segments = path.slice(1).split('/').map(decodePointerSegment);
    for (const seg of segments) {
        if (FORBIDDEN_SEGMENTS.includes(seg))
            return false;
    }
    if (ALLOWED_PATCH_PATHS.includes(path))
        return true;
    if (isIndexPath(path, '/evidenceIds/') !== null)
        return true;
    if (isIndexPath(path, '/rubricFocus/') !== null)
        return true;
    return false;
}
function deepEqual(a: unknown, b: unknown): boolean {
    if (a === b)
        return true;
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length)
            return false;
        for (let i = 0; i < a.length; i += 1) {
            if (!deepEqual(a[i], b[i]))
                return false;
        }
        return true;
    }
    if (a !== null &&
        b !== null &&
        typeof a === 'object' &&
        typeof b === 'object' &&
        !Array.isArray(a) &&
        !Array.isArray(b)) {
        const recA = a as Record<string, unknown>;
        const recB = b as Record<string, unknown>;
        const keysA = Object.keys(recA);
        const keysB = Object.keys(recB);
        if (keysA.length !== keysB.length)
            return false;
        for (const k of keysA) {
            if (!Object.prototype.hasOwnProperty.call(recB, k) || !deepEqual(recA[k], recB[k])) {
                return false;
            }
        }
        return true;
    }
    return false;
}
function readValueAtPath(snapshot: PlaygroundSharedSnapshot, path: string): { exists: boolean; value: unknown } {
    switch (path) {
        case '/systemInstruction':
            return { exists: true, value: snapshot.systemInstruction };
        case '/prompt':
            return { exists: true, value: snapshot.prompt };
        case '/structuredOutput':
            return { exists: true, value: snapshot.structuredOutput };
        case '/jsonSchemaText':
            return { exists: true, value: snapshot.jsonSchemaText };
        case '/targetRecall':
            return { exists: true, value: snapshot.targetRecall };
        case '/useCacheWeaver':
            return { exists: true, value: snapshot.useCacheWeaver };
        case '/seedText':
            return { exists: true, value: snapshot.seedText };
        case '/splitEnabled':
            return { exists: true, value: snapshot.splitEnabled };
        case '/evidenceIds':
            return { exists: true, value: [...snapshot.evidenceIds] };
        case '/rubricFocus':
            return { exists: true, value: [...snapshot.rubricFocus] };
        case '/dimSteerAxes':
            return { exists: true, value: { ...snapshot.dimSteerAxes } };
        case '/dimSteerAxes/conciseness':
            return { exists: true, value: snapshot.dimSteerAxes.conciseness };
        case '/dimSteerAxes/citationStrictness':
            return { exists: true, value: snapshot.dimSteerAxes.citationStrictness };
        case '/dimSteerAxes/trapDepth':
            return { exists: true, value: snapshot.dimSteerAxes.trapDepth };
        case '/dimSteerAxes/formality':
            return { exists: true, value: snapshot.dimSteerAxes.formality };
        case '/branchA/model':
            return { exists: true, value: snapshot.branchA.model };
        case '/branchA/thinkingLevel':
            return { exists: true, value: snapshot.branchA.thinkingLevel };
        case '/branchA/outputText':
            return { exists: true, value: snapshot.branchA.outputText };
        case '/branchB/model':
            return { exists: true, value: snapshot.branchB.model };
        case '/branchB/thinkingLevel':
            return { exists: true, value: snapshot.branchB.thinkingLevel };
        case '/branchB/outputText':
            return { exists: true, value: snapshot.branchB.outputText };
        default: {
            const evIdx = isIndexPath(path, '/evidenceIds/');
            if (evIdx !== null) {
                return evIdx < snapshot.evidenceIds.length
                    ? { exists: true, value: snapshot.evidenceIds[evIdx] }
                    : { exists: false, value: undefined };
            }
            const rbIdx = isIndexPath(path, '/rubricFocus/');
            if (rbIdx !== null) {
                return rbIdx < snapshot.rubricFocus.length
                    ? { exists: true, value: snapshot.rubricFocus[rbIdx] }
                    : { exists: false, value: undefined };
            }
            return { exists: false, value: undefined };
        }
    }
}
export function validateJsonPatchOp(raw: unknown): { ok: true; op: JsonPatchOp } | { ok: false; error: string } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { ok: false, error: 'Patch operation must be a JSON object.' };
    }
    const rec = raw as Record<string, unknown>;
    const kind = String(rec.op || '');
    if (kind !== 'add' && kind !== 'replace' && kind !== 'remove' && kind !== 'test') {
        return { ok: false, error: `Unsupported op "${kind}". Allowed: add, replace, remove, test.` };
    }
    const path = String(rec.path || '');
    if (!isAllowedPatchPath(path)) {
        return { ok: false, error: `Disallowed or unsafe path "${path}".` };
    }
    if (kind === 'remove') {
        const isRemovableItem = isIndexPath(path, '/evidenceIds/') !== null ||
            isIndexPath(path, '/rubricFocus/') !== null;
        if (!isRemovableItem) {
            return { ok: false, error: `Path "${path}" cannot be removed; use replace instead.` };
        }
        return { ok: true, op: { op: 'remove', path } };
    }
    if (!Object.prototype.hasOwnProperty.call(rec, 'value')) {
        return { ok: false, error: `Operation "${kind}" on "${path}" requires a "value" field.` };
    }
    return { ok: true, op: { op: kind, path, value: rec.value } };
}
export function sanitizeJsonPatchOps(rawOps: unknown): { ok: true; ops: JsonPatchOp[] } | { ok: false; error: string } {
    if (!Array.isArray(rawOps)) {
        return { ok: false, error: 'Patch payload must be an array of RFC 6902 operations.' };
    }
    if (rawOps.length === 0) {
        return { ok: false, error: 'Patch array cannot be empty.' };
    }
    if (rawOps.length > MAX_BATCH_OPS) {
        return { ok: false, error: `Patch batch exceeds limit of ${MAX_BATCH_OPS} operations.` };
    }
    const ops: JsonPatchOp[] = [];
    for (let i = 0; i < rawOps.length; i += 1) {
        const check = validateJsonPatchOp(rawOps[i]);
        if (!check.ok)
            return { ok: false, error: `Op #${i + 1}: ${check.error}` };
        ops.push(check.op);
    }
    return { ok: true, ops };
}
function validateAndCoerceFieldValue(snapshot: PlaygroundSharedSnapshot, path: string, value: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
    switch (path) {
        case '/systemInstruction':
        case '/prompt':
        case '/jsonSchemaText':
        case '/branchA/outputText':
        case '/branchB/outputText': {
            if (typeof value !== 'string')
                return { ok: false, error: `${path} must be a string.` };
            if (value.length > MAX_STRING_LEN) {
                return { ok: false, error: `${path} exceeds ${MAX_STRING_LEN} characters.` };
            }
            return { ok: true, value };
        }
        case '/seedText': {
            if (typeof value !== 'string' && typeof value !== 'number') {
                return { ok: false, error: '/seedText must be a string or number.' };
            }
            const str = String(value).trim();
            if (str && !/^-?\d+$/.test(str)) {
                return { ok: false, error: '/seedText must be empty or an integer string.' };
            }
            return { ok: true, value: str.slice(0, 16) };
        }
        case '/structuredOutput':
        case '/useCacheWeaver':
        case '/splitEnabled': {
            if (typeof value !== 'boolean')
                return { ok: false, error: `${path} must be a boolean.` };
            return { ok: true, value };
        }
        case '/targetRecall': {
            if (typeof value !== 'number' || !Number.isFinite(value)) {
                return { ok: false, error: '/targetRecall must be a finite number (0.5–0.99).' };
            }
            if (value < 0.5 || value > 0.99) {
                return { ok: false, error: '/targetRecall must be between 0.5 and 0.99.' };
            }
            return { ok: true, value: Number(value.toFixed(2)) };
        }
        case '/evidenceIds':
        case '/rubricFocus': {
            if (!Array.isArray(value))
                return { ok: false, error: `${path} must be an array of strings.` };
            if (value.length > MAX_ARRAY_LEN) {
                return { ok: false, error: `${path} exceeds max length ${MAX_ARRAY_LEN}.` };
            }
            const clean = value.map((item) => {
                if (typeof item !== 'string')
                    return '';
                return item.trim().slice(0, 120);
            });
            if (clean.some((s) => !s)) {
                return { ok: false, error: `${path} entries must be non-empty strings.` };
            }
            return { ok: true, value: clean };
        }
        case '/evidenceIds/-':
        case '/rubricFocus/-': {
            if (typeof value !== 'string' || !value.trim()) {
                return { ok: false, error: `${path} value must be a non-empty string.` };
            }
            return { ok: true, value: value.trim().slice(0, 120) };
        }
        case '/dimSteerAxes': {
            if (!value || typeof value !== 'object' || Array.isArray(value)) {
                return { ok: false, error: '/dimSteerAxes must be an object with numeric axis values (0-100).' };
            }
            const rec = value as Record<string, unknown>;
            const validKeys: readonly DimSteerAxisId[] = ['conciseness', 'citationStrictness', 'trapDepth', 'formality'];
            for (const key of Object.keys(rec)) {
                if (!(validKeys as readonly string[]).includes(key)) {
                    return { ok: false, error: `/dimSteerAxes contains unknown axis "${key}".` };
                }
                const rawAxis = rec[key];
                if (typeof rawAxis !== 'number' || !Number.isFinite(rawAxis) || rawAxis < 0 || rawAxis > 100) {
                    return { ok: false, error: `/dimSteerAxes/${key} must be a finite number between 0 and 100.` };
                }
            }
            return {
                ok: true,
                value: normalizeDimSteerAxes({ ...snapshot.dimSteerAxes, ...rec }),
            };
        }
        case '/dimSteerAxes/conciseness':
        case '/dimSteerAxes/citationStrictness':
        case '/dimSteerAxes/trapDepth':
        case '/dimSteerAxes/formality': {
            if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
                return { ok: false, error: `${path} must be a finite number between 0 and 100.` };
            }
            return { ok: true, value: Math.round(value) };
        }
        case '/branchA/model':
        case '/branchB/model': {
            if (!isValidModel(value)) {
                return { ok: false, error: `${path} must be one of: ${VALID_MODELS.join(', ')}.` };
            }
            return { ok: true, value };
        }
        case '/branchA/thinkingLevel': {
            const allowed = THINKING_BY_MODEL[snapshot.branchA.model];
            if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
                return {
                    ok: false,
                    error: `/branchA/thinkingLevel "${String(value)}" is unsupported for ${snapshot.branchA.model} (allowed: ${allowed.join(', ')}).`,
                };
            }
            return { ok: true, value };
        }
        case '/branchB/thinkingLevel': {
            const allowed = THINKING_BY_MODEL[snapshot.branchB.model];
            if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
                return {
                    ok: false,
                    error: `/branchB/thinkingLevel "${String(value)}" is unsupported for ${snapshot.branchB.model} (allowed: ${allowed.join(', ')}).`,
                };
            }
            return { ok: true, value };
        }
        default: {
            if (isIndexPath(path, '/evidenceIds/') !== null || isIndexPath(path, '/rubricFocus/') !== null) {
                if (typeof value !== 'string' || !value.trim()) {
                    return { ok: false, error: `${path} value must be a non-empty string.` };
                }
                return { ok: true, value: value.trim().slice(0, 120) };
            }
            return { ok: false, error: `Unsupported path "${path}".` };
        }
    }
}
function writeValueAtPath(target: PlaygroundSharedSnapshot, op: JsonPatchOp, coercedValue: unknown): { ok: true; reverseOp: JsonPatchOp } | { ok: false; error: string } {
    const { path } = op;
    if (op.op === 'remove') {
        const evIdx = isIndexPath(path, '/evidenceIds/');
        if (evIdx !== null) {
            if (evIdx >= target.evidenceIds.length) {
                return { ok: false, error: `Index ${evIdx} out of bounds for /evidenceIds.` };
            }
            const prev = target.evidenceIds[evIdx];
            target.evidenceIds.splice(evIdx, 1);
            return { ok: true, reverseOp: { op: 'add', path, value: prev } };
        }
        const rbIdx = isIndexPath(path, '/rubricFocus/');
        if (rbIdx !== null) {
            if (rbIdx >= target.rubricFocus.length) {
                return { ok: false, error: `Index ${rbIdx} out of bounds for /rubricFocus.` };
            }
            const prev = target.rubricFocus[rbIdx];
            target.rubricFocus.splice(rbIdx, 1);
            return { ok: true, reverseOp: { op: 'add', path, value: prev } };
        }
        return { ok: false, error: `Path "${path}" is not removable.` };
    }
    if (path === '/evidenceIds/-') {
        if (target.evidenceIds.length >= MAX_ARRAY_LEN) {
            return { ok: false, error: `/evidenceIds is full (max ${MAX_ARRAY_LEN}).` };
        }
        const idx = target.evidenceIds.length;
        target.evidenceIds.push(coercedValue as string);
        return { ok: true, reverseOp: { op: 'remove', path: `/evidenceIds/${idx}` } };
    }
    if (path === '/rubricFocus/-') {
        if (target.rubricFocus.length >= MAX_ARRAY_LEN) {
            return { ok: false, error: `/rubricFocus is full (max ${MAX_ARRAY_LEN}).` };
        }
        const idx = target.rubricFocus.length;
        target.rubricFocus.push(coercedValue as string);
        return { ok: true, reverseOp: { op: 'remove', path: `/rubricFocus/${idx}` } };
    }
    const evIdx = isIndexPath(path, '/evidenceIds/');
    if (evIdx !== null) {
        if (op.op === 'add') {
            if (evIdx > target.evidenceIds.length || target.evidenceIds.length >= MAX_ARRAY_LEN) {
                return { ok: false, error: `Invalid add index ${evIdx} for /evidenceIds.` };
            }
            target.evidenceIds.splice(evIdx, 0, coercedValue as string);
            return { ok: true, reverseOp: { op: 'remove', path } };
        }
        if (evIdx >= target.evidenceIds.length) {
            return { ok: false, error: `Index ${evIdx} out of bounds for /evidenceIds.` };
        }
        const prev = target.evidenceIds[evIdx];
        target.evidenceIds[evIdx] = coercedValue as string;
        return { ok: true, reverseOp: { op: 'replace', path, value: prev } };
    }
    const rbIdx = isIndexPath(path, '/rubricFocus/');
    if (rbIdx !== null) {
        if (op.op === 'add') {
            if (rbIdx > target.rubricFocus.length || target.rubricFocus.length >= MAX_ARRAY_LEN) {
                return { ok: false, error: `Invalid add index ${rbIdx} for /rubricFocus.` };
            }
            target.rubricFocus.splice(rbIdx, 0, coercedValue as string);
            return { ok: true, reverseOp: { op: 'remove', path } };
        }
        if (rbIdx >= target.rubricFocus.length) {
            return { ok: false, error: `Index ${rbIdx} out of bounds for /rubricFocus.` };
        }
        const prev = target.rubricFocus[rbIdx];
        target.rubricFocus[rbIdx] = coercedValue as string;
        return { ok: true, reverseOp: { op: 'replace', path, value: prev } };
    }
    const prevRead = readValueAtPath(target, path);
    switch (path) {
        case '/systemInstruction':
            target.systemInstruction = coercedValue as string;
            break;
        case '/prompt':
            target.prompt = coercedValue as string;
            break;
        case '/structuredOutput':
            target.structuredOutput = coercedValue as boolean;
            break;
        case '/jsonSchemaText':
            target.jsonSchemaText = coercedValue as string;
            break;
        case '/targetRecall':
            target.targetRecall = coercedValue as number;
            break;
        case '/useCacheWeaver':
            target.useCacheWeaver = coercedValue as boolean;
            break;
        case '/seedText':
            target.seedText = coercedValue as string;
            break;
        case '/splitEnabled':
            target.splitEnabled = coercedValue as boolean;
            break;
        case '/evidenceIds':
            target.evidenceIds = [...(coercedValue as string[])];
            break;
        case '/rubricFocus':
            target.rubricFocus = [...(coercedValue as string[])];
            break;
        case '/dimSteerAxes':
            target.dimSteerAxes = { ...(coercedValue as DimSteerAxisValues) };
            break;
        case '/dimSteerAxes/conciseness':
            target.dimSteerAxes.conciseness = coercedValue as number;
            break;
        case '/dimSteerAxes/citationStrictness':
            target.dimSteerAxes.citationStrictness = coercedValue as number;
            break;
        case '/dimSteerAxes/trapDepth':
            target.dimSteerAxes.trapDepth = coercedValue as number;
            break;
        case '/dimSteerAxes/formality':
            target.dimSteerAxes.formality = coercedValue as number;
            break;
        case '/branchA/model': {
            target.branchA.model = coercedValue as PlaygroundModelId;
            target.branchA.thinkingLevel = normalizeThinking(target.branchA.model, target.branchA.thinkingLevel);
            break;
        }
        case '/branchA/thinkingLevel':
            target.branchA.thinkingLevel = coercedValue as PlaygroundThinkingLevel;
            break;
        case '/branchA/outputText':
            target.branchA.outputText = coercedValue as string;
            break;
        case '/branchB/model': {
            target.branchB.model = coercedValue as PlaygroundModelId;
            target.branchB.thinkingLevel = normalizeThinking(target.branchB.model, target.branchB.thinkingLevel);
            break;
        }
        case '/branchB/thinkingLevel':
            target.branchB.thinkingLevel = coercedValue as PlaygroundThinkingLevel;
            break;
        case '/branchB/outputText':
            target.branchB.outputText = coercedValue as string;
            break;
        default:
            return { ok: false, error: `Unsupported path "${path}".` };
    }
    return { ok: true, reverseOp: { op: 'replace', path, value: prevRead.value } };
}
function normalizeConflictRoot(path: string): string {
    if (path.startsWith('/evidenceIds'))
        return '/evidenceIds';
    if (path.startsWith('/rubricFocus'))
        return '/rubricFocus';
    return path;
}
function conflictPathsOverlap(rootA: string, rootB: string): boolean {
    if (rootA === rootB)
        return true;
    if (rootA === '/dimSteerAxes' && rootB.startsWith('/dimSteerAxes/'))
        return true;
    if (rootB === '/dimSteerAxes' && rootA.startsWith('/dimSteerAxes/'))
        return true;
    return false;
}
/**
 * Checks whether proposed ops touch paths already modified after `baseRevision`.
 */
export function detectPatchConflicts(ops: readonly JsonPatchOp[], baseRevision: number, currentRevision: number, history: readonly PatchLogEntry[]): PatchConflict[] {
    if (baseRevision === currentRevision)
        return [];
    if (baseRevision < 0 || baseRevision > currentRevision) {
        return [
            {
                path: '/',
                reason: `Invalid baseRevision ${baseRevision} (current revision is ${currentRevision}).`,
                expectedBaseRevision: baseRevision,
                actualRevision: currentRevision,
            },
        ];
    }
    const touchedSince = new Set<string>();
    for (const entry of history) {
        if (entry.undone)
            continue;
        if (entry.revision > baseRevision && entry.revision <= currentRevision) {
            for (const hOp of entry.ops) {
                touchedSince.add(normalizeConflictRoot(hOp.path));
            }
        }
    }
    const conflicts: PatchConflict[] = [];
    const seen = new Set<string>();
    for (const op of ops) {
        const root = normalizeConflictRoot(op.path);
        const conflictingRoot = [...touchedSince].find((touched) => conflictPathsOverlap(root, touched));
        if (conflictingRoot && !seen.has(root)) {
            seen.add(root);
            conflicts.push({
                path: op.path,
                reason: `Concurrent edit detected on ${root} between rev ${baseRevision} and rev ${currentRevision}.`,
                expectedBaseRevision: baseRevision,
                actualRevision: currentRevision,
            });
        }
    }
    return conflicts;
}
/**
 * Atomically validates and applies an RFC 6902 patch batch with optional
 * optimistic-concurrency baseRevision conflict detection and inverse-op capture.
 */
export function applyJsonPatchWithLog(params: {
    snapshot: PlaygroundSnapshotInput;
    currentRevision: number;
    baseRevision?: number;
    rawOps: unknown;
    actor: PatchActor;
    summary?: string;
    history?: readonly PatchLogEntry[];
    entryId?: string;
    timestamp?: string;
}): PatchApplyResult {
    const { snapshot, currentRevision, rawOps, actor, summary } = params;
    const baseRevision = params.baseRevision ?? currentRevision;
    const history = params.history ?? [];
    const sanitized = sanitizeJsonPatchOps(rawOps);
    if (!sanitized.ok) {
        return {
            ok: false,
            nextSnapshot: cloneSnapshot(snapshot),
            nextRevision: currentRevision,
            appliedOps: [],
            reverseOps: [],
            conflicts: [],
            error: sanitized.error,
        };
    }
    const conflicts = detectPatchConflicts(sanitized.ops, baseRevision, currentRevision, history);
    if (conflicts.length > 0) {
        return {
            ok: false,
            nextSnapshot: cloneSnapshot(snapshot),
            nextRevision: currentRevision,
            appliedOps: [],
            reverseOps: [],
            conflicts,
            error: conflicts.map((c) => c.reason).join(' '),
        };
    }
    const working = cloneSnapshot(snapshot);
    const appliedOps: JsonPatchOp[] = [];
    const reverseOps: JsonPatchOp[] = [];
    for (const op of sanitized.ops) {
        if (op.op === 'test') {
            const current = readValueAtPath(working, op.path);
            if (!current.exists || !deepEqual(current.value, op.value)) {
                return {
                    ok: false,
                    nextSnapshot: cloneSnapshot(snapshot),
                    nextRevision: currentRevision,
                    appliedOps: [],
                    reverseOps: [],
                    conflicts: [
                        {
                            path: op.path,
                            reason: `RFC 6902 test failed at ${op.path}: expected ${JSON.stringify(op.value)}, found ${JSON.stringify(current.value)}.`,
                            expectedBaseRevision: baseRevision,
                            actualRevision: currentRevision,
                        },
                    ],
                    error: `Test assertion failed at ${op.path}. Atomic rollback preserved rev ${currentRevision}.`,
                };
            }
            appliedOps.push(op);
            continue;
        }
        let coercedValue: unknown = undefined;
        if (op.op !== 'remove') {
            const check = validateAndCoerceFieldValue(working, op.path, op.value);
            if (!check.ok) {
                return {
                    ok: false,
                    nextSnapshot: cloneSnapshot(snapshot),
                    nextRevision: currentRevision,
                    appliedOps: [],
                    reverseOps: [],
                    conflicts: [],
                    error: check.error,
                };
            }
            coercedValue = check.value;
        }
        // Track implicit thinkingLevel normalization when model changes so undo stays exact.
        const prevThinkingA = working.branchA.thinkingLevel;
        const prevThinkingB = working.branchB.thinkingLevel;
        const writeRes = writeValueAtPath(working, op, coercedValue);
        if (!writeRes.ok) {
            return {
                ok: false,
                nextSnapshot: cloneSnapshot(snapshot),
                nextRevision: currentRevision,
                appliedOps: [],
                reverseOps: [],
                conflicts: [],
                error: writeRes.error,
            };
        }
        appliedOps.push(op.op === 'remove' ? { op: 'remove', path: op.path } : { op: op.op, path: op.path, value: coercedValue });
        if (op.path === '/branchA/model' && prevThinkingA !== working.branchA.thinkingLevel) {
            reverseOps.unshift({ op: 'replace', path: '/branchA/thinkingLevel', value: prevThinkingA });
        }
        if (op.path === '/branchB/model' && prevThinkingB !== working.branchB.thinkingLevel) {
            reverseOps.unshift({ op: 'replace', path: '/branchB/thinkingLevel', value: prevThinkingB });
        }
        reverseOps.unshift(writeRes.reverseOp);
    }
    const nextRevision = currentRevision + 1;
    const entry: PatchLogEntry = {
        id: params.entryId || `patch-${nextRevision}-${Date.now()}`,
        revision: nextRevision,
        baseRevision,
        actor,
        summary: String(summary || `Updated ${appliedOps.length} field(s)`).slice(0, 160),
        ops: appliedOps,
        reverseOps,
        timestamp: params.timestamp || new Date().toISOString(),
    };
    return {
        ok: true,
        nextSnapshot: working,
        nextRevision,
        appliedOps,
        reverseOps,
        conflicts: [],
        entry,
    };
}
/**
 * Generates minimal RFC 6902 diff operations between two snapshots so UI
 * edits and model tool-call edits share one identical edit language.
 */
export function createSnapshotDiffOps(prev: PlaygroundSharedSnapshot, next: PlaygroundSharedSnapshot): JsonPatchOp[] {
    const ops: JsonPatchOp[] = [];
    const scalarPaths = [
        'systemInstruction',
        'prompt',
        'structuredOutput',
        'jsonSchemaText',
        'targetRecall',
        'useCacheWeaver',
        'seedText',
        'splitEnabled',
    ] as const;
    for (const key of scalarPaths) {
        if (!deepEqual(prev[key], next[key])) {
            ops.push({ op: 'replace', path: `/${key}`, value: next[key] });
        }
    }
    if (!deepEqual(prev.evidenceIds, next.evidenceIds)) {
        ops.push({ op: 'replace', path: '/evidenceIds', value: [...next.evidenceIds] });
    }
    if (!deepEqual(prev.rubricFocus, next.rubricFocus)) {
        ops.push({ op: 'replace', path: '/rubricFocus', value: [...next.rubricFocus] });
    }
    const prevAxes = normalizeDimSteerAxes(prev.dimSteerAxes ?? DEFAULT_DIMSTEER_AXES);
    const nextAxes = normalizeDimSteerAxes(next.dimSteerAxes ?? DEFAULT_DIMSTEER_AXES);
    const axisKeys: readonly DimSteerAxisId[] = ['conciseness', 'citationStrictness', 'trapDepth', 'formality'];
    for (const axisKey of axisKeys) {
        if (prevAxes[axisKey] !== nextAxes[axisKey]) {
            ops.push({ op: 'replace', path: `/dimSteerAxes/${axisKey}`, value: nextAxes[axisKey] });
        }
    }
    const branchKeys = ['model', 'thinkingLevel', 'outputText'] as const;
    for (const key of branchKeys) {
        if (!deepEqual(prev.branchA[key], next.branchA[key])) {
            ops.push({ op: 'replace', path: `/branchA/${key}`, value: next.branchA[key] });
        }
        if (!deepEqual(prev.branchB[key], next.branchB[key])) {
            ops.push({ op: 'replace', path: `/branchB/${key}`, value: next.branchB[key] });
        }
    }
    return ops;
}
function rollbackUndoOpsInPlace(working: PlaygroundSharedSnapshot, undoOps: readonly JsonPatchOp[]): void {
    for (let i = 0; i < undoOps.length; i += 1) {
        const undoOp = undoOps[i];
        writeValueAtPath(working, undoOp, undoOp.value);
    }
}
/**
 * Replays a sequence of patch entries from a baseline snapshot up to `targetRevision`.
 * Clones `baseline` once and mutates the working copy in place with atomic LIFO
 * rollback on mid-entry failure, avoiding O(H · snapshotSize) full re-cloning.
 */
export function replayPatchLog(baseline: PlaygroundSnapshotInput, entries: readonly PatchLogEntry[], targetRevision?: number): { snapshot: PlaygroundSharedSnapshot; revision: number; appliedCount: number; error?: string } {
    const working = cloneSnapshot(baseline);
    let revision = 0;
    let appliedCount = 0;
    const maxRev = targetRevision ?? Number.POSITIVE_INFINITY;
    const sorted: PatchLogEntry[] = [];
    for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (!entry.undone && entry.revision <= maxRev) {
            sorted.push(entry);
        }
    }
    sorted.sort((a, b) => a.revision - b.revision);
    for (let eIdx = 0; eIdx < sorted.length; eIdx += 1) {
        const entry = sorted[eIdx];
        const sanitized = sanitizeJsonPatchOps(entry.ops);
        if (!sanitized.ok) {
            return {
                snapshot: working,
                revision,
                appliedCount,
                error: `Replay halted at rev ${entry.revision}: ${sanitized.error}`,
            };
        }
        const ops = sanitized.ops;
        const trackUndo = ops.length > 1;
        const undoOps: JsonPatchOp[] = [];
        for (let oIdx = 0; oIdx < ops.length; oIdx += 1) {
            const op = ops[oIdx];
            if (op.op === 'test') {
                const current = readValueAtPath(working, op.path);
                if (!current.exists || !deepEqual(current.value, op.value)) {
                    if (undoOps.length > 0)
                        rollbackUndoOpsInPlace(working, undoOps);
                    return {
                        snapshot: working,
                        revision,
                        appliedCount,
                        error: `Replay halted at rev ${entry.revision}: Test assertion failed at ${op.path}. Atomic rollback preserved rev ${revision}.`,
                    };
                }
                continue;
            }
            let coercedValue: unknown = undefined;
            if (op.op !== 'remove') {
                const check = validateAndCoerceFieldValue(working, op.path, op.value);
                if (!check.ok) {
                    if (undoOps.length > 0)
                        rollbackUndoOpsInPlace(working, undoOps);
                    return {
                        snapshot: working,
                        revision,
                        appliedCount,
                        error: `Replay halted at rev ${entry.revision}: ${check.error}`,
                    };
                }
                coercedValue = check.value;
            }
            const prevThinkingA = trackUndo ? working.branchA.thinkingLevel : '';
            const prevThinkingB = trackUndo ? working.branchB.thinkingLevel : '';
            const writeRes = writeValueAtPath(working, op, coercedValue);
            if (!writeRes.ok) {
                if (undoOps.length > 0)
                    rollbackUndoOpsInPlace(working, undoOps);
                return {
                    snapshot: working,
                    revision,
                    appliedCount,
                    error: `Replay halted at rev ${entry.revision}: ${writeRes.error}`,
                };
            }
            if (trackUndo) {
                if (op.path === '/branchA/model' && prevThinkingA !== working.branchA.thinkingLevel) {
                    undoOps.unshift({ op: 'replace', path: '/branchA/thinkingLevel', value: prevThinkingA });
                }
                if (op.path === '/branchB/model' && prevThinkingB !== working.branchB.thinkingLevel) {
                    undoOps.unshift({ op: 'replace', path: '/branchB/thinkingLevel', value: prevThinkingB });
                }
                undoOps.unshift(writeRes.reverseOp);
            }
        }
        revision = entry.revision;
        appliedCount += 1;
    }
    return { snapshot: working, revision, appliedCount };
}
/**
 * Applies the inverse operations of a patch entry to perform exact Undo.
 */
export function revertPatchEntry(snapshot: PlaygroundSnapshotInput, entry: PatchLogEntry): { ok: boolean; snapshot: PlaygroundSharedSnapshot; error?: string } {
    if (entry.reverseOps.length === 0) {
        return { ok: true, snapshot: cloneSnapshot(snapshot) };
    }
    const res = applyJsonPatchWithLog({
        snapshot,
        currentRevision: 0,
        baseRevision: 0,
        rawOps: entry.reverseOps,
        actor: 'system',
        summary: `Undo rev ${entry.revision}`,
    });
    return res.ok
        ? { ok: true, snapshot: res.nextSnapshot }
        : { ok: false, snapshot: cloneSnapshot(snapshot), error: res.error };
}
/**
 * Declares the two-way MCP/Interactions API function-calling tools that let
 * Gemini read STATE_SNAPSHOT and emit validated RFC 6902 STATE_DELTA patches.
 */
export function buildTwoWayPatchTools() {
    return [
        {
            type: 'function',
            name: 'read_playground_state',
            description: 'Read the current Playground STATE_SNAPSHOT, revision number, allowed patch paths, and available KB evidence chunk IDs.',
            parameters: {
                type: 'object',
                properties: {
                    includeOutputs: {
                        type: 'boolean',
                        description: 'Set true to include full branchA/branchB outputText.',
                    },
                },
            },
        },
        {
            type: 'function',
            name: 'patch_playground_state',
            description: 'Apply an atomic RFC 6902 JSON Patch (STATE_DELTA) to the Playground state. Supported ops: add, replace, remove, test. Allowed paths: ' +
                ALLOWED_PATCH_PATHS.join(', ') +
                ' (plus numeric array indices like /evidenceIds/0).',
            parameters: {
                type: 'object',
                properties: {
                    baseRevision: {
                        type: 'integer',
                        description: 'Current revision number from STATE_SNAPSHOT for conflict detection.',
                    },
                    rationale: {
                        type: 'string',
                        description: 'Short plain-English summary of why this patch is being applied.',
                    },
                    ops: {
                        type: 'array',
                        description: 'Ordered RFC 6902 patch operations applied atomically.',
                        items: {
                            type: 'object',
                            properties: {
                                op: { type: 'string', enum: ['add', 'replace', 'remove', 'test'] },
                                path: { type: 'string' },
                                value: {},
                            },
                            required: ['op', 'path'],
                        },
                    },
                },
                required: ['baseRevision', 'rationale', 'ops'],
            },
        },
    ];
}
export function summarizePatchOps(ops: readonly JsonPatchOp[]): string {
    if (ops.length === 0)
        return 'no-op';
    const labels = ops.slice(0, 3).map((o) => `${o.op} ${o.path}`);
    return ops.length > 3 ? `${labels.join(', ')} (+${ops.length - 3})` : labels.join(', ');
}
