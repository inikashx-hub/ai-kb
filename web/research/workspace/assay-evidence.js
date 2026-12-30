/**
 * Step 6: Assay content-addressed evidence decay (arXiv:2609.36170).
 *
 * Binds verification evidence (diagnostics, tests, security, mutation, JVR, DRA,
 * blind verification) to exact content hashes of the files it inspected so that:
 *   - Unrelated edits do NOT falsely invalidate already-proven evidence.
 *   - Modifying or deleting ANY bound file immediately decays that evidence,
 *     pinpointing the exact files that invalidated it and checks needing rerun.
 *   - Unscoped evidence (empty fileHashes) decays conservatively on epoch bump.
 *
 * Pure, runtime-agnostic helpers with zero Node/DOM dependencies and zero `any`.
 */
import { randomHex } from './crypto-utils.js';
const DEFAULT_MAX_ASSAY_RECORDS = 32;
const VALID_CHECK_KINDS = [
    'diagnostics',
    'tests',
    'security',
    'mutation',
    'repro_jvr',
    'blind_verify',
    'dra',
];
function normalizeRelPath(raw) {
    return String(raw ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
}
function normalizeFileHashMap(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return out;
    const entries = Object.entries(raw);
    for (const [k, v] of entries) {
        const cleanPath = normalizeRelPath(k);
        const cleanHash = String(v ?? '').trim();
        if (!cleanPath || !cleanHash)
            continue;
        if (cleanPath.split('/').some(seg => seg === '..'))
            continue;
        out[cleanPath] = cleanHash.slice(0, 128);
    }
    return out;
}
/**
 * Pure deterministic dual-lane 64-bit FNV-1a digest (128-bit hex total).
 * Used when Node's crypto SHA-256 is unavailable (e.g., browser / pure tests).
 */
export function computeAssayContentDigest(content) {
    const s = String(content ?? '');
    let h1 = 0x811c9dc5;
    let h2 = 0x050c5d1f;
    let h3 = 0x9e3779b9;
    let h4 = 0x85ebca6b;
    for (let i = 0; i < s.length; i += 1) {
        const c = s.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= c ^ (i & 0xff);
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
        h3 ^= c + ((i << 3) & 0xff);
        h3 = Math.imul(h3, 0xc2b2ae35) >>> 0;
        h4 ^= (c * 31) ^ h1;
        h4 = Math.imul(h4, 0x27d4eb2f) >>> 0;
    }
    return [
        h1.toString(16).padStart(8, '0'),
        h2.toString(16).padStart(8, '0'),
        h3.toString(16).padStart(8, '0'),
        h4.toString(16).padStart(8, '0'),
    ].join('');
}
/**
 * Order-independent canonical manifest hash over a set of filePath -> digest pairs.
 */
export function computeAssayManifestHash(fileHashes) {
    const clean = normalizeFileHashMap(fileHashes);
    const sortedKeys = Object.keys(clean).sort();
    if (sortedKeys.length === 0)
        return computeAssayContentDigest('__empty_assay_manifest__');
    const canonical = sortedKeys.map(k => `${k}=${clean[k]}`).join('\n');
    return computeAssayContentDigest(canonical);
}
export function createEmptyAssayLedger() {
    return {
        version: 1,
        records: [],
        updatedAt: new Date().toISOString(),
    };
}
export function normalizeAssayLedger(raw) {
    const base = createEmptyAssayLedger();
    if (!raw || typeof raw !== 'object')
        return base;
    const obj = raw;
    const rawRecords = Array.isArray(obj.records) ? obj.records : [];
    const records = [];
    for (const r of rawRecords) {
        if (!r || typeof r !== 'object')
            continue;
        const rec = r;
        const rawKind = String(rec.kind || '').trim().toLowerCase();
        if (!VALID_CHECK_KINDS.includes(rawKind))
            continue;
        const fileHashes = normalizeFileHashMap(rec.fileHashes);
        const decayState = rec.decayState === 'decayed' ? 'decayed' : 'fresh';
        const item = {
            id: String(rec.id || `asy_${randomHex(4)}`).trim(),
            kind: rawKind,
            command: String(rec.command || '').trim().slice(0, 120),
            passed: Boolean(rec.passed),
            summary: String(rec.summary || '').replace(/\s+/g, ' ').trim().slice(0, 220),
            manifestHash: String(rec.manifestHash || computeAssayManifestHash(fileHashes)),
            fileHashes,
            worktreeEpoch: Math.max(0, Math.floor(Number(rec.worktreeEpoch) || 0)),
            decayState,
            decayedByFiles: Array.isArray(rec.decayedByFiles)
                ? rec.decayedByFiles.map(f => normalizeRelPath(f)).filter(Boolean).slice(0, 20)
                : [],
            decayedReason: String(rec.decayedReason || '').slice(0, 200),
            recordedAt: String(rec.recordedAt || base.updatedAt),
        };
        if (rec.decayedAt)
            item.decayedAt = String(rec.decayedAt);
        records.push(item);
    }
    return {
        version: 1,
        records: records.slice(-DEFAULT_MAX_ASSAY_RECORDS),
        updatedAt: String(obj.updatedAt || base.updatedAt),
    };
}
/**
 * Record fresh verification evidence bound to exact file content hashes.
 * Replaces any older record for the same `(kind, command)` slot so status stays current.
 */
export function recordAssayEvidence(ledger, input, opts = {}) {
    if (!VALID_CHECK_KINDS.includes(input.kind)) {
        throw new Error(`Invalid Assay check kind: "${String(input.kind)}".`);
    }
    const cur = normalizeAssayLedger(ledger);
    const maxRecords = Math.max(8, Math.min(100, Math.floor(Number(opts.maxRecords) || DEFAULT_MAX_ASSAY_RECORDS)));
    const nowIso = String(input.nowIso || new Date().toISOString());
    const command = String(input.command || '').trim().slice(0, 120);
    const fileHashes = normalizeFileHashMap(input.fileHashes);
    const manifestHash = computeAssayManifestHash(fileHashes);
    const record = {
        id: `asy_${randomHex(4)}`,
        kind: input.kind,
        command,
        passed: Boolean(input.passed),
        summary: String(input.summary || (input.passed ? `${input.kind} passed` : `${input.kind} failed`))
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 220),
        manifestHash,
        fileHashes,
        worktreeEpoch: Math.max(0, Math.floor(Number(input.worktreeEpoch) || 0)),
        decayState: 'fresh',
        decayedByFiles: [],
        decayedReason: '',
        recordedAt: nowIso,
    };
    // Replace previous record with same (kind, command)
    const filtered = cur.records.filter(r => !(r.kind === record.kind && r.command === record.command));
    filtered.push(record);
    return {
        ledger: {
            version: 1,
            records: filtered.slice(-maxRecords),
            updatedAt: nowIso,
        },
        record,
    };
}
/**
 * Evaluate content-addressed decay on all fresh records against live file hashes.
 * Once a record decays, it stays decayed until a fresh check replaces it (fail-closed).
 */
export function evaluateAssayEvidenceDecay(ledger, currentFileHashes, opts = {}) {
    const cur = normalizeAssayLedger(ledger);
    const live = normalizeFileHashMap(currentFileHashes);
    const nowIso = String(opts.nowIso || new Date().toISOString());
    const currentEpoch = typeof opts.currentWorktreeEpoch === 'number' && Number.isFinite(opts.currentWorktreeEpoch)
        ? Math.max(0, Math.floor(opts.currentWorktreeEpoch))
        : null;
    const strictAddedFiles = Boolean(opts.strictAddedFiles);
    const newlyDecayedIds = [];
    const nextRecords = cur.records.map(r => {
        if (r.decayState === 'decayed')
            return r;
        const boundPaths = Object.keys(r.fileHashes);
        if (boundPaths.length === 0) {
            // Unscoped evidence cannot prove unaffected files; decay conservatively on epoch bump
            if (currentEpoch !== null && currentEpoch > r.worktreeEpoch) {
                newlyDecayedIds.push(r.id);
                return {
                    ...r,
                    decayState: 'decayed',
                    decayedByFiles: [],
                    decayedReason: `Unscoped evidence decayed after worktreeEpoch ${r.worktreeEpoch} -> ${currentEpoch}.`,
                    decayedAt: nowIso,
                };
            }
            return r;
        }
        const changedFiles = [];
        for (const rel of boundPaths) {
            const expected = r.fileHashes[rel];
            const actual = live[rel];
            if (actual === undefined || actual !== expected) {
                changedFiles.push(rel);
            }
        }
        if (strictAddedFiles) {
            for (const rel of Object.keys(live)) {
                if (r.fileHashes[rel] === undefined) {
                    changedFiles.push(rel);
                }
            }
        }
        if (changedFiles.length > 0) {
            newlyDecayedIds.push(r.id);
            const preview = changedFiles.slice(0, 4).join(', ');
            return {
                ...r,
                decayState: 'decayed',
                decayedByFiles: changedFiles.slice(0, 20),
                decayedReason: `Content hash changed or removed for: ${preview}${changedFiles.length > 4 ? ` (+${changedFiles.length - 4} more)` : ''}.`,
                decayedAt: nowIso,
            };
        }
        return r;
    });
    const freshRecords = nextRecords.filter(r => r.decayState === 'fresh');
    const decayedRecords = nextRecords.filter(r => r.decayState === 'decayed');
    const needsRerunKinds = [];
    for (const r of decayedRecords) {
        if (!needsRerunKinds.includes(r.kind))
            needsRerunKinds.push(r.kind);
    }
    const updatedLedger = {
        version: 1,
        records: nextRecords,
        updatedAt: newlyDecayedIds.length > 0 ? nowIso : cur.updatedAt,
    };
    const summary = decayedRecords.length === 0
        ? `Assay: ${freshRecords.length} fresh evidence record(s), 0 decayed.`
        : `Assay: ${freshRecords.length} fresh, ${decayedRecords.length} decayed (re-run: ${needsRerunKinds.join(', ')}).`;
    return {
        ledger: updatedLedger,
        newlyDecayedIds,
        freshRecords,
        decayedRecords,
        needsRerunKinds,
        summary,
    };
}
export function getAssayVerificationStatus(ledger, requiredKinds = []) {
    const cur = normalizeAssayLedger(ledger);
    const freshPassedKinds = [];
    const failedKinds = [];
    const decayedKinds = [];
    for (const r of cur.records) {
        if (r.decayState === 'decayed') {
            if (!decayedKinds.includes(r.kind))
                decayedKinds.push(r.kind);
        }
        else if (r.passed) {
            if (!freshPassedKinds.includes(r.kind))
                freshPassedKinds.push(r.kind);
        }
        else {
            if (!failedKinds.includes(r.kind))
                failedKinds.push(r.kind);
        }
    }
    const missingKinds = [];
    const required = Array.isArray(requiredKinds) ? requiredKinds : [];
    for (const k of required) {
        if (!freshPassedKinds.includes(k) && !decayedKinds.includes(k) && !failedKinds.includes(k)) {
            if (!missingKinds.includes(k))
                missingKinds.push(k);
        }
    }
    const needsRerunKinds = [];
    for (const k of [...decayedKinds, ...failedKinds]) {
        if (!needsRerunKinds.includes(k))
            needsRerunKinds.push(k);
    }
    const allRequiredFreshPassed = required.length > 0
        ? required.every(k => freshPassedKinds.includes(k) && !failedKinds.includes(k) && !decayedKinds.includes(k))
        : decayedKinds.length === 0 && failedKinds.length === 0 && freshPassedKinds.length > 0;
    const freshCount = cur.records.filter(r => r.decayState === 'fresh').length;
    const decayedCount = cur.records.filter(r => r.decayState === 'decayed').length;
    const parts = [];
    if (freshPassedKinds.length > 0)
        parts.push(`fresh=${freshPassedKinds.join(',')}`);
    if (decayedKinds.length > 0)
        parts.push(`decayed=${decayedKinds.join(',')}`);
    if (failedKinds.length > 0)
        parts.push(`failed=${failedKinds.join(',')}`);
    if (missingKinds.length > 0)
        parts.push(`missing=${missingKinds.join(',')}`);
    return {
        totalRecords: cur.records.length,
        freshCount,
        decayedCount,
        freshPassedKinds,
        failedKinds,
        decayedKinds,
        missingKinds,
        needsRerunKinds,
        allRequiredFreshPassed,
        summary: parts.length > 0 ? `Assay [${parts.join(' | ')}]` : 'Assay [no evidence recorded]',
    };
}
export function formatAssayEvidencePromptBlock(ledger, maxChars = 900) {
    const cur = normalizeAssayLedger(ledger);
    if (cur.records.length === 0)
        return '';
    const lines = [];
    let used = 0;
    for (const r of cur.records) {
        const stateTag = r.decayState === 'decayed' ? 'DECAYED' : r.passed ? 'FRESH_PASS' : 'FRESH_FAIL';
        const detail = r.decayState === 'decayed'
            ? (r.decayedReason || 'content changed')
            : r.summary;
        const line = `- [ASSAY ${r.kind}:${stateTag}] ${detail.slice(0, 160)}`;
        if (used + line.length + 1 > maxChars && lines.length > 0)
            break;
        lines.push(line);
        used += line.length + 1;
    }
    return lines.join('\n');
}
//# sourceMappingURL=assay-evidence.js.map