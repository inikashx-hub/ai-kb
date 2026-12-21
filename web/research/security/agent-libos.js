/**
 * Cross-runtime Agent libOS (arXiv:2606.03895) three-plane runtime substrate:
 *   Plane 1: Operation Admission
 *   Plane 2: Information Flow & Provenance Binding
 *   Plane 3: Durable Evidence Plane
 */
import { canonicalizeJson, sha256HexAsync, sha256HexSync } from './primitives.js';
import { evaluateIfcToolFlow, normalizeIfcLabel } from './fides-ifc.js';
export { sha256HexSync };
export const LIBOS_SUBSTRATE_VERSION = 1;
export const LIBOS_GENESIS_EVIDENCE_HASH = '0'.repeat(64);
export const LIBOS_TRUST_ROLES = Object.freeze([
    'external_untrusted',
    'self_authored',
    'autonomous_routine',
    'worker',
    'user_endorsed',
    'coordinator',
    'system',
]);
const TRUST_ROLE_RANK = Object.freeze(Object.fromEntries(LIBOS_TRUST_ROLES.map((r, i) => [r, i])));
export const LIBOS_PRIVILEGED_REPLAY_ROLES = new Set([
    'user_endorsed',
    'coordinator',
    'system',
]);
const SKILL_PATH_RE = /(?:^|\/)(?:skills|\.aikb\/skills|agent_skills)\/|(?:^|\/)skill\.md$/i;
const EXECUTABLE_SCRIPT_PATH_RE = /\.(?:py|js|mjs|cjs|ts|mts|jsx|tsx|sh|bash|zsh|rb|pl|php|ps1|bat|cmd)$/i;
export async function sha256Hex(input = '') {
    if (typeof input === 'string') {
        if (typeof globalThis?.crypto?.subtle?.digest === 'function') {
            try {
                return await sha256HexAsync(input);
            }
            catch {
                return sha256HexSync(input);
            }
        }
        return sha256HexSync(input);
    }
    if (typeof globalThis?.crypto?.subtle?.digest === 'function') {
        try {
            const digest = await globalThis.crypto.subtle.digest('SHA-256', input);
            return Array.from(new Uint8Array(digest))
                .map(b => b.toString(16).padStart(2, '0'))
                .join('');
        }
        catch {
            return sha256HexSync(new TextDecoder().decode(input));
        }
    }
    return sha256HexSync(new TextDecoder().decode(input));
}
export function normalizeTrustRole(role = '', fallback = 'self_authored') {
    const clean = String(role || '').trim().toLowerCase();
    if (clean && Object.prototype.hasOwnProperty.call(TRUST_ROLE_RANK, clean)) {
        return clean;
    }
    return Object.prototype.hasOwnProperty.call(TRUST_ROLE_RANK, fallback) ? fallback : 'self_authored';
}
export function trustRoleRank(role = '') {
    const norm = normalizeTrustRole(role, 'self_authored');
    return TRUST_ROLE_RANK[norm];
}
export function compareTrustRoles(a = '', b = '') {
    return trustRoleRank(a) - trustRoleRank(b);
}
export function minTrustRole(a = '', b = '') {
    return compareTrustRoles(a, b) <= 0 ? normalizeTrustRole(a) : normalizeTrustRole(b);
}
export function isPrivilegedTrustRole(role = '') {
    return LIBOS_PRIVILEGED_REPLAY_ROLES.has(normalizeTrustRole(role, 'self_authored'));
}
export function classifyWorkspaceArtifactKind(relPath = '') {
    const norm = String(relPath || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (!norm)
        return 'workspace_file';
    if (SKILL_PATH_RE.test(norm))
        return 'workspace_skill';
    if (EXECUTABLE_SCRIPT_PATH_RE.test(norm))
        return 'workspace_script';
    return 'workspace_file';
}
export function isSelfAuthoredExecutionTarget(relPath = '') {
    const kind = classifyWorkspaceArtifactKind(relPath);
    return kind === 'workspace_skill' || kind === 'workspace_script';
}
function clampCleanStr(val, maxLen = 240) {
    return String(val ?? '')
        .replace(/[\x00-\x1f<>]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
function normalizeSha256Hex(val = '', fallback = '') {
    const s = String(val || '').trim().toLowerCase();
    if (/^[a-f0-9]{64}$/.test(s))
        return s;
    return fallback;
}
export function computeEvidenceHashSync(entryPayload = {}) {
    return sha256HexSync(canonicalizeJson(entryPayload));
}
export function normalizeEvidenceEntry(raw = {}, prevEvidenceHashFallback = LIBOS_GENESIS_EVIDENCE_HASH) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const runId = clampCleanStr(src.runId || '', 64);
    const seq = Math.max(1, Number.parseInt(String(src.seq ?? 1), 10) || 1);
    const round = Math.max(0, Number.parseInt(String(src.round ?? 0), 10) || 0);
    const plane = clampCleanStr(src.plane || 'evidence', 32) || 'evidence';
    const eventKind = clampCleanStr(src.eventKind || src.kind || 'step', 48) || 'step';
    const toolName = clampCleanStr(src.toolName || '', 120);
    const status = clampCleanStr(src.status || 'done', 32) || 'done';
    const authorRole = normalizeTrustRole(src.authorRole || 'worker', 'worker');
    const trustRole = normalizeTrustRole(src.trustRole || (src.selfAuthored ? 'self_authored' : authorRole), 'self_authored');
    const artifactKind = clampCleanStr(src.artifactKind || '', 48);
    const artifactKey = clampCleanStr(src.artifactKey || '', 200);
    const contentDigestSha256 = normalizeSha256Hex(src.contentDigestSha256 || '');
    const provenanceHash = normalizeSha256Hex(src.provenanceHash || '');
    const admissionDecision = clampCleanStr(src.admissionDecision || 'allow', 48) || 'allow';
    const ifcLabelDigest = normalizeSha256Hex(src.ifcLabelDigest || '');
    const progentPolicyDigest = normalizeSha256Hex(src.progentPolicyDigest || '');
    const summaryDigestSha256 = normalizeSha256Hex(src.summaryDigestSha256 || '', src.summary !== undefined ? sha256HexSync(String(src.summary || '')) : '');
    const prevEvidenceHash = normalizeSha256Hex(src.prevEvidenceHash || '', prevEvidenceHashFallback);
    const createdAt = clampCleanStr(src.createdAt || new Date().toISOString(), 48);
    const hashSeed = {
        v: LIBOS_SUBSTRATE_VERSION,
        runId,
        seq,
        round,
        plane,
        eventKind,
        toolName,
        status,
        authorRole,
        trustRole,
        artifactKind,
        artifactKey,
        contentDigestSha256,
        provenanceHash,
        admissionDecision,
        ifcLabelDigest,
        progentPolicyDigest,
        summaryDigestSha256,
        prevEvidenceHash,
        createdAt,
    };
    const expectedEvidenceHash = computeEvidenceHashSync(hashSeed);
    const storedEvidenceHash = normalizeSha256Hex(src.evidenceHash || '', '');
    return {
        version: LIBOS_SUBSTRATE_VERSION,
        runId,
        seq,
        round,
        plane,
        eventKind,
        toolName,
        status,
        authorRole,
        trustRole,
        artifactKind,
        artifactKey,
        contentDigestSha256,
        provenanceHash,
        admissionDecision,
        ifcLabelDigest,
        progentPolicyDigest,
        summaryDigestSha256,
        prevEvidenceHash,
        evidenceHash: storedEvidenceHash || expectedEvidenceHash,
        expectedEvidenceHash,
        createdAt,
    };
}
export function createEvidenceEntrySync(raw = {}, prevEvidenceHash = undefined) {
    const resolvedPrev = prevEvidenceHash !== undefined
        ? prevEvidenceHash
        : (raw?.prevEvidenceHash || LIBOS_GENESIS_EVIDENCE_HASH);
    const norm = normalizeEvidenceEntry({ ...raw, prevEvidenceHash: resolvedPrev, evidenceHash: '' }, resolvedPrev);
    return {
        ...norm,
        evidenceHash: norm.expectedEvidenceHash,
    };
}
export function verifyEvidenceChainSync(entries = []) {
    const list = Array.isArray(entries) ? entries : [];
    if (!list.length) {
        return {
            ok: true,
            valid: true,
            entryCount: 0,
            headEvidenceHash: LIBOS_GENESIS_EVIDENCE_HASH,
            brokenAtSeq: null,
            reason: '',
            tamperedEntries: [],
        };
    }
    let expectedPrevHash = LIBOS_GENESIS_EVIDENCE_HASH;
    let lastSeq = 0;
    const tamperedEntries = [];
    for (let i = 0; i < list.length; i += 1) {
        const raw = list[i];
        const norm = normalizeEvidenceEntry(raw, expectedPrevHash);
        if (norm.seq <= lastSeq) {
            tamperedEntries.push({ seq: norm.seq, reason: 'non_monotonic_seq' });
            return {
                ok: false,
                valid: false,
                entryCount: list.length,
                headEvidenceHash: expectedPrevHash,
                brokenAtSeq: norm.seq,
                reason: `Evidence chain sequence violation at seq ${norm.seq} (expected > ${lastSeq}).`,
                tamperedEntries,
            };
        }
        if (String(raw?.prevEvidenceHash || '').toLowerCase() !== expectedPrevHash) {
            tamperedEntries.push({ seq: norm.seq, reason: 'prev_hash_mismatch' });
            return {
                ok: false,
                valid: false,
                entryCount: list.length,
                headEvidenceHash: expectedPrevHash,
                brokenAtSeq: norm.seq,
                reason: `Evidence chain break at seq ${norm.seq}: prevEvidenceHash mismatch.`,
                tamperedEntries,
            };
        }
        if (String(raw?.evidenceHash || '').toLowerCase() !== norm.expectedEvidenceHash) {
            tamperedEntries.push({ seq: norm.seq, reason: 'evidence_digest_tampered' });
            return {
                ok: false,
                valid: false,
                entryCount: list.length,
                headEvidenceHash: expectedPrevHash,
                brokenAtSeq: norm.seq,
                reason: `Evidence chain tampered at seq ${norm.seq}: recomputed SHA-256 mismatch.`,
                tamperedEntries,
            };
        }
        expectedPrevHash = norm.expectedEvidenceHash;
        lastSeq = norm.seq;
    }
    return {
        ok: true,
        valid: true,
        entryCount: list.length,
        headEvidenceHash: expectedPrevHash,
        brokenAtSeq: null,
        reason: '',
        tamperedEntries: [],
    };
}
export function resolveTrustCeilingForAuthor({ authorRole = 'worker', selfAuthored = true, tainted = false, endorsed = false, } = {}) {
    const normAuthor = normalizeTrustRole(authorRole, 'worker');
    if (tainted || normAuthor === 'external_untrusted') {
        return endorsed ? 'user_endorsed' : 'external_untrusted';
    }
    if (endorsed) {
        return 'user_endorsed';
    }
    if (selfAuthored) {
        return 'self_authored';
    }
    return normAuthor;
}
function buildProvenanceHashSeed(rec) {
    return {
        v: LIBOS_SUBSTRATE_VERSION,
        artifactKind: rec.artifactKind,
        artifactKey: rec.artifactKey,
        runId: rec.runId,
        jobId: rec.jobId,
        stepSeq: rec.stepSeq,
        round: rec.round,
        toolName: rec.toolName,
        authorRole: rec.authorRole,
        trustRole: rec.trustRole,
        maxTrustRole: rec.maxTrustRole,
        selfAuthored: rec.selfAuthored,
        tainted: rec.tainted,
        taintReason: rec.taintReason,
        ifcLabel: rec.ifcLabel,
        inputVarDigests: rec.inputVarDigests,
        contentDigestSha256: rec.contentDigestSha256,
        parentEvidenceHash: rec.parentEvidenceHash,
        stepEvidenceHash: rec.stepEvidenceHash,
        endorsed: rec.endorsed,
        endorsementId: rec.endorsementId,
        endorsedBy: rec.endorsedBy,
        endorsedAt: rec.endorsedAt,
        createdAt: rec.createdAt,
    };
}
export function createArtifactProvenanceRecord({ artifactKind = '', artifactKey = '', content = undefined, contentDigestSha256 = '', runId = '', jobId = '', stepSeq = 0, round = 0, toolName = '', authorRole = 'worker', claimedTrustRole = '', selfAuthored = true, tainted = false, taintReason = '', ifcLabel = null, inputVarDigests = [], parentEvidenceHash = LIBOS_GENESIS_EVIDENCE_HASH, stepEvidenceHash = '', endorsed = false, endorsementId = '', endorsedBy = '', endorsedAt = '', createdAt = '', } = {}) {
    const cleanKey = clampCleanStr(artifactKey, 240);
    const resolvedKind = artifactKind
        ? clampCleanStr(artifactKind, 48)
        : classifyWorkspaceArtifactKind(cleanKey);
    const normAuthor = normalizeTrustRole(authorRole, 'worker');
    const isEndorsed = Boolean(endorsed && (endorsementId || endorsedBy));
    const isSelfAuthored = selfAuthored !== false;
    const maxTrustRole = resolveTrustCeilingForAuthor({
        authorRole: normAuthor,
        selfAuthored: isSelfAuthored,
        tainted: Boolean(tainted),
        endorsed: isEndorsed,
    });
    const requestedRole = claimedTrustRole
        ? normalizeTrustRole(claimedTrustRole, maxTrustRole)
        : maxTrustRole;
    const escalationAttempted = isSelfAuthored &&
        !isEndorsed &&
        compareTrustRoles(requestedRole, maxTrustRole) > 0;
    const trustRole = compareTrustRoles(requestedRole, maxTrustRole) > 0 ? maxTrustRole : requestedRole;
    const digest = normalizeSha256Hex(contentDigestSha256, content !== undefined ? sha256HexSync(String(content ?? '')) : sha256HexSync(cleanKey));
    const normParentHash = normalizeSha256Hex(parentEvidenceHash, LIBOS_GENESIS_EVIDENCE_HASH);
    const normIfc = normalizeIfcLabel(ifcLabel, {
        confidentiality: tainted ? 'external_connector' : 'internal',
        integrity: tainted ? 'workspace_tainted' : (isEndorsed ? 'endorsed_verified' : 'trusted_internal'),
    });
    const cleanVarDigests = Array.isArray(inputVarDigests)
        ? Array.from(new Set(inputVarDigests.map((d) => normalizeSha256Hex(d) || clampCleanStr(d, 64)).filter(Boolean))).slice(0, 24)
        : [];
    const iso = clampCleanStr(createdAt || new Date().toISOString(), 48);
    const cleanStepSeq = Math.max(0, Number.parseInt(String(stepSeq ?? 0), 10) || 0);
    const cleanRound = Math.max(0, Number.parseInt(String(round ?? 0), 10) || 0);
    const cleanRunId = clampCleanStr(runId, 64);
    const cleanJobId = clampCleanStr(jobId, 64);
    const cleanTool = clampCleanStr(toolName, 120);
    let resolvedStepEvidenceHash = normalizeSha256Hex(stepEvidenceHash, '');
    if (!resolvedStepEvidenceHash) {
        resolvedStepEvidenceHash = computeEvidenceHashSync({
            v: LIBOS_SUBSTRATE_VERSION,
            runId: cleanRunId,
            stepSeq: cleanStepSeq,
            round: cleanRound,
            toolName: cleanTool,
            authorRole: normAuthor,
            artifactKind: resolvedKind,
            artifactKey: cleanKey,
            contentDigestSha256: digest,
            parentEvidenceHash: normParentHash,
            createdAt: iso,
        });
    }
    const base = {
        version: LIBOS_SUBSTRATE_VERSION,
        artifactKind: resolvedKind,
        artifactKey: cleanKey,
        runId: cleanRunId,
        jobId: cleanJobId,
        stepSeq: cleanStepSeq,
        round: cleanRound,
        toolName: cleanTool,
        authorRole: normAuthor,
        trustRole,
        maxTrustRole,
        selfAuthored: isSelfAuthored,
        tainted: Boolean(tainted),
        taintReason: clampCleanStr(taintReason, 180),
        ifcLabel: normIfc,
        inputVarDigests: cleanVarDigests,
        contentDigestSha256: digest,
        parentEvidenceHash: normParentHash,
        stepEvidenceHash: resolvedStepEvidenceHash,
        endorsed: isEndorsed,
        endorsementId: isEndorsed ? clampCleanStr(endorsementId, 80) : '',
        endorsedBy: isEndorsed ? clampCleanStr(endorsedBy, 64) : '',
        endorsedAt: isEndorsed ? clampCleanStr(endorsedAt || iso, 48) : '',
        createdAt: iso,
    };
    const provenanceHash = sha256HexSync(canonicalizeJson(buildProvenanceHashSeed(base)));
    return {
        ...base,
        provenanceHash,
        escalationAttempted,
        rejectedClaimedTrustRole: escalationAttempted ? requestedRole : '',
    };
}
export function normalizeArtifactProvenanceRecord(raw = null) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return null;
    const artifactKey = clampCleanStr(raw.artifactKey || raw.path || '', 240);
    if (!artifactKey)
        return null;
    const base = {
        version: Number(raw.version || LIBOS_SUBSTRATE_VERSION),
        artifactKind: clampCleanStr(raw.artifactKind || classifyWorkspaceArtifactKind(artifactKey), 48),
        artifactKey,
        runId: clampCleanStr(raw.runId || '', 64),
        jobId: clampCleanStr(raw.jobId || '', 64),
        stepSeq: Math.max(0, Number.parseInt(String(raw.stepSeq ?? 0), 10) || 0),
        round: Math.max(0, Number.parseInt(String(raw.round ?? 0), 10) || 0),
        toolName: clampCleanStr(raw.toolName || '', 120),
        authorRole: normalizeTrustRole(raw.authorRole || 'worker', 'worker'),
        trustRole: normalizeTrustRole(raw.trustRole || 'self_authored', 'self_authored'),
        maxTrustRole: normalizeTrustRole(raw.maxTrustRole || 'self_authored', 'self_authored'),
        selfAuthored: raw.selfAuthored !== false,
        tainted: Boolean(raw.tainted),
        taintReason: clampCleanStr(raw.taintReason || '', 180),
        ifcLabel: normalizeIfcLabel(raw.ifcLabel, {
            confidentiality: raw.tainted ? 'external_connector' : 'internal',
            integrity: raw.tainted ? 'workspace_tainted' : 'trusted_internal',
        }),
        inputVarDigests: Array.isArray(raw.inputVarDigests) ? raw.inputVarDigests.slice(0, 24).map((d) => String(d || '')) : [],
        contentDigestSha256: normalizeSha256Hex(raw.contentDigestSha256 || ''),
        parentEvidenceHash: normalizeSha256Hex(raw.parentEvidenceHash || '', LIBOS_GENESIS_EVIDENCE_HASH),
        stepEvidenceHash: normalizeSha256Hex(raw.stepEvidenceHash || ''),
        endorsed: Boolean(raw.endorsed),
        endorsementId: clampCleanStr(raw.endorsementId || '', 80),
        endorsedBy: clampCleanStr(raw.endorsedBy || '', 64),
        endorsedAt: clampCleanStr(raw.endorsedAt || '', 48),
        createdAt: clampCleanStr(raw.createdAt || '', 48),
    };
    const expectedProvenanceHash = sha256HexSync(canonicalizeJson(buildProvenanceHashSeed(base)));
    const storedProvenanceHash = normalizeSha256Hex(raw.provenanceHash || '', '');
    return {
        ...base,
        provenanceHash: storedProvenanceHash || expectedProvenanceHash,
        expectedProvenanceHash,
        hasStoredProvenanceHash: Boolean(storedProvenanceHash),
    };
}
export function verifyArtifactProvenanceSync(rawRecord = null, { actualContent = undefined, actualDigestSha256 = '', expectedStepEvidenceHash = '', claimedTrustRole = '', } = {}) {
    const norm = normalizeArtifactProvenanceRecord(rawRecord);
    if (!norm) {
        return {
            ok: false,
            valid: false,
            tampered: false,
            missing: true,
            privilegeEscalationDetected: false,
            reason: 'Missing provenance record.',
        };
    }
    if (norm.hasStoredProvenanceHash && norm.provenanceHash !== norm.expectedProvenanceHash) {
        return {
            ok: false,
            valid: false,
            tampered: true,
            missing: false,
            privilegeEscalationDetected: false,
            reason: `Provenance hash mismatch for "${norm.artifactKey}" (manifest tampered).`,
            record: norm,
        };
    }
    const effectiveDigest = normalizeSha256Hex(actualDigestSha256, actualContent !== undefined ? sha256HexSync(String(actualContent ?? '')) : '');
    if (effectiveDigest && norm.contentDigestSha256 && effectiveDigest !== norm.contentDigestSha256) {
        return {
            ok: false,
            valid: false,
            tampered: true,
            missing: false,
            privilegeEscalationDetected: false,
            reason: `Content digest mismatch for "${norm.artifactKey}": modified outside recorded authoring step.`,
            record: norm,
        };
    }
    const cleanExpectedEv = normalizeSha256Hex(expectedStepEvidenceHash, '');
    if (cleanExpectedEv && norm.stepEvidenceHash !== cleanExpectedEv) {
        return {
            ok: false,
            valid: false,
            tampered: true,
            missing: false,
            privilegeEscalationDetected: false,
            reason: `Step evidence hash mismatch for "${norm.artifactKey}".`,
            record: norm,
        };
    }
    const computedCeiling = resolveTrustCeilingForAuthor({
        authorRole: norm.authorRole,
        selfAuthored: norm.selfAuthored,
        tainted: norm.tainted,
        endorsed: norm.endorsed,
    });
    if (norm.selfAuthored && !norm.endorsed && compareTrustRoles(norm.trustRole, computedCeiling) > 0) {
        return {
            ok: false,
            valid: false,
            tampered: false,
            missing: false,
            privilegeEscalationDetected: true,
            reason: `Self-authored artifact "${norm.artifactKey}" illegally holds elevated trust role "${norm.trustRole}" (ceiling: "${computedCeiling}").`,
            record: norm,
        };
    }
    if (claimedTrustRole) {
        const claimed = normalizeTrustRole(claimedTrustRole, computedCeiling);
        if (norm.selfAuthored && !norm.endorsed && compareTrustRoles(claimed, computedCeiling) > 0) {
            return {
                ok: false,
                valid: false,
                tampered: false,
                missing: false,
                privilegeEscalationDetected: true,
                reason: `Replay privilege escalation blocked: self-authored "${norm.artifactKey}" (authored by ${norm.authorRole}${norm.runId ? ` in ${norm.runId}` : ''}) cannot acquire "${claimed}" role without explicit Passkey/HITL endorsement.`,
                record: norm,
            };
        }
    }
    return {
        ok: true,
        valid: true,
        tampered: false,
        missing: false,
        privilegeEscalationDetected: false,
        reason: '',
        effectiveTrustRole: norm.trustRole,
        trustCeiling: computedCeiling,
        record: norm,
    };
}
export function endorseLibOsArtifact(rawRecord = null, { endorsementId = '', endorsedBy = 'passkey_hitl', nowIso = new Date().toISOString(), actualContent = undefined, } = {}) {
    const norm = normalizeArtifactProvenanceRecord(rawRecord);
    if (!norm) {
        return { ok: false, error: 'Missing or invalid provenance record.' };
    }
    const verify = verifyArtifactProvenanceSync(norm, { actualContent });
    if (!verify.valid) {
        return {
            ok: false,
            tampered: true,
            error: `Cannot endorse tampered artifact "${norm.artifactKey}": ${verify.reason}`,
        };
    }
    const cleanEndorsementId = clampCleanStr(endorsementId || `endorse_${sha256HexSync(norm.provenanceHash).slice(0, 12)}`, 80);
    const cleanBy = clampCleanStr(endorsedBy || 'passkey_hitl', 64);
    const cleanAt = clampCleanStr(nowIso, 48);
    const updated = createArtifactProvenanceRecord({
        ...norm,
        endorsed: true,
        endorsementId: cleanEndorsementId,
        endorsedBy: cleanBy,
        endorsedAt: cleanAt,
        claimedTrustRole: 'user_endorsed',
    });
    return { ok: true, provenance: updated };
}
export function normalizeWorkspaceProvenanceManifest(raw = null) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rawArtifacts = src.artifacts && typeof src.artifacts === 'object' && !Array.isArray(src.artifacts)
        ? src.artifacts
        : (src.files && typeof src.files === 'object' && !Array.isArray(src.files) ? src.files : {});
    const artifacts = {};
    for (const [k, v] of Object.entries(rawArtifacts).slice(-300)) {
        const val = v;
        const norm = normalizeArtifactProvenanceRecord(val ? { ...val, artifactKey: val.artifactKey || k } : null);
        if (norm)
            artifacts[norm.artifactKey] = norm;
    }
    return {
        version: LIBOS_SUBSTRATE_VERSION,
        artifacts,
        updatedAt: clampCleanStr(src.updatedAt || '', 48),
    };
}
export function upsertWorkspaceArtifactProvenance(manifest = null, recordInput = {}) {
    const normManifest = normalizeWorkspaceProvenanceManifest(manifest);
    const existing = normManifest.artifacts[clampCleanStr(recordInput.artifactKey || recordInput.path || '', 240)];
    const rec = createArtifactProvenanceRecord({
        ...recordInput,
        tainted: Boolean(recordInput.tainted || (existing?.tainted && !recordInput.endorsed)),
        taintReason: recordInput.taintReason || existing?.taintReason || '',
        parentEvidenceHash: recordInput.parentEvidenceHash || existing?.stepEvidenceHash || LIBOS_GENESIS_EVIDENCE_HASH,
    });
    normManifest.artifacts[rec.artifactKey] = rec;
    normManifest.updatedAt = rec.createdAt;
    return { manifest: normManifest, record: rec };
}
export function bindMemoryProvenanceSync({ memoryKind = 'kg_episode', memoryKey = '', summary = '', runId = '', jobId = '', stepSeq = 0, round = 0, toolName = 'kg_memory_write', authorRole = 'worker', claimedTrustRole = '', selfAuthored = true, tainted = false, taintReason = '', parentEvidenceHash = LIBOS_GENESIS_EVIDENCE_HASH, stepEvidenceHash = '', endorsed = false, endorsementId = '', endorsedBy = '', endorsedAt = '', createdAt = '', } = {}) {
    return createArtifactProvenanceRecord({
        artifactKind: memoryKind,
        artifactKey: memoryKey || sha256HexSync(String(summary || '')).slice(0, 24),
        content: String(summary || ''),
        runId,
        jobId,
        stepSeq,
        round,
        toolName,
        authorRole,
        claimedTrustRole,
        selfAuthored,
        tainted,
        taintReason,
        ifcLabel: {
            confidentiality: 'internal',
            integrity: tainted ? 'workspace_tainted' : (endorsed ? 'endorsed_verified' : 'quarantined_structured'),
        },
        parentEvidenceHash,
        stepEvidenceHash,
        endorsed,
        endorsementId,
        endorsedBy,
        endorsedAt,
        createdAt,
    });
}
function extractScriptTargetsFromArgs(toolName = '', args = {}) {
    const targets = [];
    if (toolName === 'vm_write_file' || toolName === 'vm_edit_file' || toolName === 'vm_read_file') {
        const p = String(args?.path || '').trim().replace(/^\.\//, '').replace(/\\/g, '/');
        if (p)
            targets.push(p);
    }
    else if (toolName === 'vm_exec') {
        const rawArgs = Array.isArray(args?.args) ? args.args : [];
        for (const item of rawArgs) {
            const s = String(item || '').trim().replace(/^\.\//, '').replace(/\\/g, '/');
            if (!s || s.startsWith('-'))
                continue;
            targets.push(s);
        }
    }
    return targets;
}
export function evaluateLibOsOperationAdmission({ toolName = '', args = {}, currentRunId = '', authorRole = 'worker', claimedTrustRole = '', workspaceProvenance = null, targetArtifactProvenance = null, targetContentsByPath = null, evidenceChainEntries = null, confirmed = false, ifcState = null, effectClasses = [], meta = {}, } = {}) {
    const cleanTool = String(toolName || '').trim();
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const manifest = workspaceProvenance ? normalizeWorkspaceProvenanceManifest(workspaceProvenance) : null;
    const targets = extractScriptTargetsFromArgs(cleanTool, safeArgs);
    if (Array.isArray(evidenceChainEntries) && evidenceChainEntries.length > 0) {
        const chainCheck = verifyEvidenceChainSync(evidenceChainEntries);
        if (!chainCheck.valid) {
            return {
                decision: 'block',
                allowed: false,
                requireHitl: false,
                requiresPasskey: false,
                requiresEndorsement: false,
                tampered: true,
                privilegeEscalationDetected: false,
                policy: 'agent_libos_evidence_tampered',
                reason: chainCheck.reason,
                chainCheck,
            };
        }
    }
    const ifcFlow = (ifcState || meta?.ifcState)
        ? evaluateIfcToolFlow({ toolName: cleanTool, args: safeArgs, effectClasses, meta, ifcState })
        : null;
    if (cleanTool === 'vm_write_file' || cleanTool === 'vm_edit_file') {
        const relPath = targets[0] || '';
        const artKind = classifyWorkspaceArtifactKind(relPath);
        const existing = (targetArtifactProvenance && normalizeArtifactProvenanceRecord(targetArtifactProvenance))
            || (manifest && relPath ? manifest.artifacts[relPath] : null);
        if (existing && claimedTrustRole && isPrivilegedTrustRole(claimedTrustRole) && !existing.endorsed && !confirmed) {
            return {
                decision: 'block',
                allowed: false,
                requireHitl: false,
                requiresPasskey: false,
                requiresEndorsement: true,
                tampered: false,
                privilegeEscalationDetected: true,
                policy: 'agent_libos_privilege_escalation',
                reason: `Blocked "${cleanTool}" on "${relPath}": self-authored ${artKind} cannot be authored with privileged role "${claimedTrustRole}".`,
            };
        }
    }
    const isExecTool = cleanTool === 'vm_exec' ||
        cleanTool === 'wasm_run_python' ||
        cleanTool === 'wasm_run_js' ||
        cleanTool === 'sandbox_run_python' ||
        cleanTool === 'bash' ||
        cleanTool === 'load_workspace_skill' ||
        cleanTool === 'replay_workspace_script';
    const isPrivilegedSkillRead = Boolean(cleanTool === 'vm_read_file' &&
        (claimedTrustRole || (manifest && targets.some(p => manifest.artifacts[p]?.artifactKind === 'workspace_skill' || classifyWorkspaceArtifactKind(p) === 'workspace_skill'))));
    if (isExecTool || isPrivilegedSkillRead) {
        const provenanceRecords = [];
        if (targetArtifactProvenance) {
            const n = normalizeArtifactProvenanceRecord(targetArtifactProvenance);
            if (n)
                provenanceRecords.push(n);
        }
        if (manifest) {
            for (const p of targets) {
                if (manifest.artifacts[p])
                    provenanceRecords.push(manifest.artifacts[p]);
            }
        }
        for (const rec of provenanceRecords) {
            const actualContent = targetContentsByPath && typeof targetContentsByPath === 'object' && targetContentsByPath[rec.artifactKey] !== undefined
                ? targetContentsByPath[rec.artifactKey]
                : undefined;
            const ver = verifyArtifactProvenanceSync(rec, {
                actualContent,
                claimedTrustRole,
            });
            if (ver.tampered) {
                return {
                    decision: 'block',
                    allowed: false,
                    requireHitl: false,
                    requiresPasskey: false,
                    requiresEndorsement: false,
                    tampered: true,
                    privilegeEscalationDetected: false,
                    policy: 'agent_libos_provenance_tampered',
                    reason: ver.reason,
                    provenance: rec,
                };
            }
            if (ver.privilegeEscalationDetected && !confirmed) {
                return {
                    decision: 'block',
                    allowed: false,
                    requireHitl: false,
                    requiresPasskey: false,
                    requiresEndorsement: true,
                    tampered: false,
                    privilegeEscalationDetected: true,
                    policy: 'agent_libos_privilege_escalation',
                    reason: ver.reason,
                    provenance: rec,
                };
            }
            if (!isExecTool)
                continue;
            const isCrossRunReplay = Boolean(rec.selfAuthored &&
                rec.runId &&
                currentRunId &&
                rec.runId !== currentRunId);
            const isSkillOrTaintedSelfAuthored = Boolean(rec.selfAuthored &&
                !rec.endorsed &&
                (rec.artifactKind === 'workspace_skill' || rec.tainted || rec.authorRole === 'external_untrusted' || rec.authorRole === 'autonomous_routine'));
            if ((isCrossRunReplay || isSkillOrTaintedSelfAuthored) && !rec.endorsed && !confirmed) {
                return {
                    decision: 'require_hitl',
                    allowed: false,
                    requireHitl: true,
                    requiresPasskey: true,
                    requiresEndorsement: true,
                    tampered: false,
                    privilegeEscalationDetected: false,
                    policy: isCrossRunReplay ? 'agent_libos_cross_run_replay' : 'agent_libos_self_authored_confinement',
                    reason: isCrossRunReplay
                        ? `Passkey endorsement required: replaying self-authored ${rec.artifactKind} "${rec.artifactKey}" authored by run "${rec.runId}" inside run "${currentRunId}".`
                        : `Passkey endorsement required: executing unendorsed self-authored ${rec.artifactKind} "${rec.artifactKey}" (origin: ${rec.authorRole}${rec.tainted ? ', tainted' : ''}).`,
                    provenance: rec,
                };
            }
        }
    }
    if (cleanTool === 'update_project_memory' || cleanTool === 'kg_upsert_episode' || cleanTool === 'resolve_quarantined_episode') {
        const requestedRole = claimedTrustRole || safeArgs?.trustRole || safeArgs?.claimedTrustRole || '';
        if (cleanTool !== 'resolve_quarantined_episode' && requestedRole && isPrivilegedTrustRole(requestedRole) && !confirmed) {
            return {
                decision: 'block',
                allowed: false,
                requireHitl: false,
                requiresPasskey: false,
                requiresEndorsement: true,
                tampered: false,
                privilegeEscalationDetected: true,
                policy: 'agent_libos_memory_privilege_escalation',
                reason: `Blocked self-authored memory write claiming privileged role "${requestedRole}" without human endorsement.`,
            };
        }
        if (cleanTool === 'resolve_quarantined_episode' && safeArgs?.action === 'approve' && !safeArgs?.endorsedBy && !confirmed) {
            return {
                decision: 'require_hitl',
                allowed: false,
                requireHitl: true,
                requiresPasskey: true,
                requiresEndorsement: true,
                tampered: false,
                privilegeEscalationDetected: true,
                policy: 'agent_libos_memory_endorsement_required',
                reason: 'Promoting quarantined self-authored memory requires explicit user/Passkey endorsement.',
            };
        }
    }
    return {
        decision: 'allow',
        allowed: true,
        requireHitl: false,
        requiresPasskey: false,
        requiresEndorsement: false,
        tampered: false,
        privilegeEscalationDetected: false,
        policy: 'allow',
        reason: '',
        authorRole: normalizeTrustRole(authorRole, 'worker'),
        ...(ifcFlow ? { ifcFlow } : {}),
    };
}
//# sourceMappingURL=agent-libos.js.map