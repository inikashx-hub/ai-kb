// Cross-runtime Agent libOS (arXiv:2606.03895) three-plane runtime substrate.
import { canonicalizeJson, sha256HexSync } from "./primitives.js";
import { evaluateIfcToolFlow, normalizeIfcLabel } from "./security-ifc.js";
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
function normalizeRelWorkspacePath(raw = '') {
    const unix = String(raw || '').replace(/\x00/g, '').trim().replace(/\\/g, '/');
    if (!unix)
        return '';
    const stack = [];
    for (const seg of unix.split('/')) {
        if (!seg || seg === '.')
            continue;
        if (seg === '..') {
            if (stack.length > 0)
                stack.pop();
            continue;
        }
        stack.push(seg);
    }
    return stack.join('/');
}
export function classifyWorkspaceArtifactKind(relPath = '') {
    const norm = normalizeRelWorkspacePath(relPath);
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
    const rawSeq = Number(src.seq);
    const seq = Number.isFinite(rawSeq) ? Math.max(1, Math.trunc(rawSeq)) : 1;
    const rawRound = Number(src.round);
    const round = Number.isFinite(rawRound) ? Math.max(0, Math.trunc(rawRound)) : 0;
    const plane = clampCleanStr(src.plane || 'evidence', 32) || 'evidence';
    const eventKind = clampCleanStr(src.eventKind || src.kind || 'step', 48) || 'step';
    const toolName = clampCleanStr(src.toolName || '', 120);
    const status = clampCleanStr(src.status || 'done', 32) || 'done';
    const authorRole = normalizeTrustRole(String(src.authorRole || 'worker'), 'worker');
    const trustRole = normalizeTrustRole(String(src.trustRole || (src.selfAuthored ? 'self_authored' : authorRole)), 'self_authored');
    const artifactKind = clampCleanStr(src.artifactKind || '', 48);
    const artifactKey = clampCleanStr(src.artifactKey || '', 200);
    const contentDigestSha256 = normalizeSha256Hex(String(src.contentDigestSha256 || ''));
    const provenanceHash = normalizeSha256Hex(String(src.provenanceHash || ''));
    const admissionDecision = clampCleanStr(src.admissionDecision || 'allow', 48) || 'allow';
    const ifcLabelDigest = normalizeSha256Hex(String(src.ifcLabelDigest || ''));
    const progentPolicyDigest = normalizeSha256Hex(String(src.progentPolicyDigest || ''));
    const summaryDigestSha256 = normalizeSha256Hex(String(src.summaryDigestSha256 || ''), src.summary !== undefined ? sha256HexSync(String(src.summary || '')) : '');
    const prevEvidenceHash = normalizeSha256Hex(String(src.prevEvidenceHash || ''), prevEvidenceHashFallback);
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
    const storedEvidenceHash = normalizeSha256Hex(String(src.evidenceHash || ''), '');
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
        : (typeof raw?.prevEvidenceHash === 'string' ? raw.prevEvidenceHash : LIBOS_GENESIS_EVIDENCE_HASH);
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
        const rawObj = (raw && typeof raw === 'object' ? raw : {});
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
        if (String(rawObj.prevEvidenceHash || '').toLowerCase() !== expectedPrevHash) {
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
        if (String(rawObj.evidenceHash || '').toLowerCase() !== norm.expectedEvidenceHash) {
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
    const rawKey = clampCleanStr(artifactKey, 240);
    const cleanKey = normalizeRelWorkspacePath(rawKey) || rawKey;
    const pathKind = classifyWorkspaceArtifactKind(cleanKey);
    const requestedKind = artifactKind ? clampCleanStr(artifactKind, 48) : '';
    const resolvedKind = pathKind === 'workspace_skill'
        ? 'workspace_skill'
        : pathKind === 'workspace_script' && (!requestedKind || requestedKind === 'workspace_file')
            ? 'workspace_script'
            : requestedKind || pathKind;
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
        ? Array.from(new Set(inputVarDigests.map((d) => normalizeSha256Hex(String(d || '')) || clampCleanStr(d, 64)).filter(Boolean))).slice(0, 24)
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
export function normalizeArtifactProvenanceRecord(rawInput = null) {
    if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput))
        return null;
    const raw = rawInput;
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
        authorRole: normalizeTrustRole(String(raw.authorRole || 'worker'), 'worker'),
        trustRole: normalizeTrustRole(String(raw.trustRole || 'self_authored'), 'self_authored'),
        maxTrustRole: normalizeTrustRole(String(raw.maxTrustRole || 'self_authored'), 'self_authored'),
        selfAuthored: raw.selfAuthored !== false,
        tainted: Boolean(raw.tainted),
        taintReason: clampCleanStr(raw.taintReason || '', 180),
        ifcLabel: normalizeIfcLabel(raw.ifcLabel, {
            confidentiality: raw.tainted ? 'external_connector' : 'internal',
            integrity: raw.tainted ? 'workspace_tainted' : 'trusted_internal',
        }),
        inputVarDigests: Array.isArray(raw.inputVarDigests) ? raw.inputVarDigests.slice(0, 24).map((d) => String(d || '').slice(0, 64)) : [],
        contentDigestSha256: normalizeSha256Hex(String(raw.contentDigestSha256 || '')),
        parentEvidenceHash: normalizeSha256Hex(String(raw.parentEvidenceHash || ''), LIBOS_GENESIS_EVIDENCE_HASH),
        stepEvidenceHash: normalizeSha256Hex(String(raw.stepEvidenceHash || '')),
        endorsed: Boolean(raw.endorsed),
        endorsementId: clampCleanStr(raw.endorsementId || '', 80),
        endorsedBy: clampCleanStr(raw.endorsedBy || '', 64),
        endorsedAt: clampCleanStr(raw.endorsedAt || '', 48),
        createdAt: clampCleanStr(raw.createdAt || '', 48),
    };
    const expectedProvenanceHash = sha256HexSync(canonicalizeJson(buildProvenanceHashSeed(base)));
    const rawHadStoredFlag = typeof raw.hasStoredProvenanceHash === 'boolean' ? raw.hasStoredProvenanceHash : true;
    const storedProvenanceHash = normalizeSha256Hex(String(raw.provenanceHash || ''), '');
    const hasStoredProvenanceHash = rawHadStoredFlag && Boolean(storedProvenanceHash);
    return {
        ...base,
        provenanceHash: storedProvenanceHash || expectedProvenanceHash,
        expectedProvenanceHash,
        hasStoredProvenanceHash,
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
    if (!norm.hasStoredProvenanceHash || norm.provenanceHash !== norm.expectedProvenanceHash) {
        return {
            ok: false,
            valid: false,
            tampered: true,
            missing: false,
            privilegeEscalationDetected: false,
            reason: norm.hasStoredProvenanceHash
                ? `Provenance hash mismatch for "${norm.artifactKey}" (manifest tampered).`
                : `Missing provenance hash for "${norm.artifactKey}" (unverified or tampered manifest).`,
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
    if (!norm.endorsed && (norm.selfAuthored || norm.tainted || norm.authorRole === 'external_untrusted' || norm.authorRole === 'autonomous_routine') && compareTrustRoles(norm.trustRole, computedCeiling) > 0) {
        return {
            ok: false,
            valid: false,
            tampered: false,
            missing: false,
            privilegeEscalationDetected: true,
            reason: `Artifact "${norm.artifactKey}" illegally holds elevated trust role "${norm.trustRole}" (ceiling: "${computedCeiling}").`,
            record: norm,
        };
    }
    if (claimedTrustRole) {
        const claimed = normalizeTrustRole(claimedTrustRole, computedCeiling);
        if (!norm.endorsed && (norm.selfAuthored || norm.tainted || norm.authorRole === 'external_untrusted' || norm.authorRole === 'autonomous_routine') && compareTrustRoles(claimed, computedCeiling) > 0) {
            return {
                ok: false,
                valid: false,
                tampered: false,
                missing: false,
                privilegeEscalationDetected: true,
                reason: `Replay privilege escalation blocked: "${norm.artifactKey}" (authored by ${norm.authorRole}${norm.runId ? ` in ${norm.runId}` : ''}) cannot acquire "${claimed}" role without explicit Passkey/HITL endorsement.`,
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
    const normalized = [];
    let idx = 0;
    for (const [k, v] of Object.entries(rawArtifacts)) {
        const val = v && typeof v === 'object' && !Array.isArray(v) ? v : null;
        const norm = normalizeArtifactProvenanceRecord(val ? { ...val, artifactKey: val.artifactKey || k } : null);
        if (norm)
            normalized.push({ rec: norm, idx });
        idx += 1;
    }
    normalized.sort((a, b) => {
        if (a.rec.createdAt < b.rec.createdAt)
            return -1;
        if (a.rec.createdAt > b.rec.createdAt)
            return 1;
        return a.idx - b.idx;
    });
    const kept = normalized.length > 300 ? normalized.slice(-300) : normalized;
    const artifacts = {};
    for (const { rec } of kept) {
        artifacts[rec.artifactKey] = rec;
    }
    return {
        version: LIBOS_SUBSTRATE_VERSION,
        artifacts,
        updatedAt: clampCleanStr(src.updatedAt || '', 48),
    };
}
export function upsertWorkspaceArtifactProvenance(manifest = null, recordInput = {}) {
    const normManifest = normalizeWorkspaceProvenanceManifest(manifest);
    const rawLookupKey = clampCleanStr(recordInput.artifactKey || recordInput.path || '', 240);
    const normLookupKey = normalizeRelWorkspacePath(rawLookupKey) || rawLookupKey;
    const existing = normManifest.artifacts[normLookupKey] || normManifest.artifacts[rawLookupKey];
    const isIncomingEndorsed = Boolean(recordInput.endorsed && (recordInput.endorsementId || recordInput.endorsedBy));
    const rec = createArtifactProvenanceRecord({
        ...recordInput,
        tainted: Boolean(recordInput.tainted || (existing?.tainted && !isIncomingEndorsed)),
        taintReason: recordInput.taintReason || existing?.taintReason || '',
        parentEvidenceHash: recordInput.parentEvidenceHash || existing?.stepEvidenceHash || LIBOS_GENESIS_EVIDENCE_HASH,
    });
    const normRec = normalizeArtifactProvenanceRecord(rec);
    if (normRec)
        normManifest.artifacts[rec.artifactKey] = normRec;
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
function collectCommandPathTargets(rawCmd, seenTargets, forceTokenize = false) {
    const text = String(rawCmd ?? '').trim();
    if (!text)
        return;
    const shouldTokenize = forceTokenize || /[\s;|&()<>'"\n\r\t]/.test(text);
    const rawTokens = shouldTokenize ? text.split(/[\s;|&()<>'"`\n\r\t]+/) : [text];
    for (const tok of rawTokens) {
        let clean = tok.trim();
        if (!clean)
            continue;
        if (clean.startsWith('-')) {
            const eqIdx = clean.indexOf('=');
            if (eqIdx > 0 && eqIdx < clean.length - 1) {
                clean = clean.slice(eqIdx + 1).trim();
            }
            else {
                continue;
            }
        }
        const norm = normalizeRelWorkspacePath(clean);
        if (norm)
            seenTargets.add(norm);
    }
}
function extractScriptTargetsFromArgs(toolName = '', args = {}) {
    const seenTargets = new Set();
    if (toolName === 'vm_write_file' || toolName === 'vm_edit_file' || toolName === 'vm_read_file') {
        const p = normalizeRelWorkspacePath(String(args?.path || ''));
        if (p)
            seenTargets.add(p);
    }
    else if (toolName === 'load_workspace_skill' ||
        toolName === 'replay_workspace_script' ||
        toolName === 'wasm_run_python' ||
        toolName === 'wasm_run_js' ||
        toolName === 'sandbox_run_python') {
        for (const candidate of [args?.path, args?.skillPath, args?.scriptPath, args?.file, args?.target]) {
            const p = normalizeRelWorkspacePath(String(candidate || ''));
            if (p)
                seenTargets.add(p);
        }
    }
    else if (toolName === 'vm_exec' || toolName === 'bash') {
        collectCommandPathTargets(args?.command, seenTargets);
        collectCommandPathTargets(args?.script, seenTargets, true);
        const rawArgs = Array.isArray(args?.args) ? args.args : [];
        let nextIsShellPayload = false;
        for (const item of rawArgs) {
            const s = String(item || '').trim();
            if (!s)
                continue;
            if (s === '-c' || s === '-lc' || s === '-ic' || s === '-xc' || s === '--command') {
                nextIsShellPayload = true;
                continue;
            }
            collectCommandPathTargets(s, seenTargets, nextIsShellPayload);
            nextIsShellPayload = false;
        }
    }
    return Array.from(seenTargets);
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
    const manifestByNormKey = new Map();
    if (manifest) {
        const parseRecTime = (rec) => {
            const ts = rec.createdAt ? Date.parse(rec.createdAt) : NaN;
            return Number.isFinite(ts) ? ts : 0;
        };
        for (const [k, rec] of Object.entries(manifest.artifacts)) {
            const recTs = parseRecTime(rec);
            const prevExact = manifestByNormKey.get(k);
            if (!prevExact || recTs >= parseRecTime(prevExact)) {
                manifestByNormKey.set(k, rec);
            }
            const nk = normalizeRelWorkspacePath(k);
            if (nk && nk !== k) {
                const prevNorm = manifestByNormKey.get(nk);
                if (!prevNorm || recTs >= parseRecTime(prevNorm)) {
                    manifestByNormKey.set(nk, rec);
                }
            }
        }
    }
    const contentsByNormKey = new Map();
    if (targetContentsByPath && typeof targetContentsByPath === 'object') {
        for (const [k, v] of Object.entries(targetContentsByPath)) {
            contentsByNormKey.set(k, v);
            const nk = normalizeRelWorkspacePath(k);
            if (nk && !contentsByNormKey.has(nk)) {
                contentsByNormKey.set(nk, v);
            }
        }
    }
    const ifcFlow = (ifcState || meta?.ifcState)
        ? evaluateIfcToolFlow({ toolName: cleanTool, args: safeArgs, effectClasses, meta, ifcState })
        : null;
    if (cleanTool === 'vm_write_file' || cleanTool === 'vm_edit_file') {
        const relPath = targets[0] || '';
        const artKind = classifyWorkspaceArtifactKind(relPath);
        const existing = (targetArtifactProvenance ? normalizeArtifactProvenanceRecord(targetArtifactProvenance) : null)
            || (relPath ? manifestByNormKey.get(relPath) ?? null : null);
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
        (claimedTrustRole || (manifest && targets.some(p => {
            const rec = manifestByNormKey.get(p);
            return rec?.artifactKind === 'workspace_skill' || classifyWorkspaceArtifactKind(p) === 'workspace_skill';
        }))));
    if (isExecTool || isPrivilegedSkillRead) {
        const provenanceRecords = [];
        const seenRecKeys = new Set();
        if (targetArtifactProvenance) {
            const n = normalizeArtifactProvenanceRecord(targetArtifactProvenance);
            if (n) {
                provenanceRecords.push(n);
                seenRecKeys.add(normalizeRelWorkspacePath(n.artifactKey) || n.artifactKey);
            }
        }
        if (manifest) {
            for (const p of targets) {
                const matched = manifestByNormKey.get(p);
                if (matched) {
                    const mk = normalizeRelWorkspacePath(matched.artifactKey) || matched.artifactKey;
                    if (!seenRecKeys.has(mk)) {
                        provenanceRecords.push(matched);
                        seenRecKeys.add(mk);
                    }
                }
            }
        }
        for (const rec of provenanceRecords) {
            const normKey = normalizeRelWorkspacePath(rec.artifactKey);
            const actualContent = contentsByNormKey.has(rec.artifactKey)
                ? contentsByNormKey.get(rec.artifactKey)
                : (normKey && contentsByNormKey.has(normKey) ? contentsByNormKey.get(normKey) : undefined);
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
            const isSkillConfinedRead = isPrivilegedSkillRead &&
                (rec.artifactKind === 'workspace_skill' || classifyWorkspaceArtifactKind(rec.artifactKey) === 'workspace_skill');
            if (!isExecTool && !isSkillConfinedRead)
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
        const requestedRole = String(claimedTrustRole || safeArgs?.trustRole || safeArgs?.claimedTrustRole || '');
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
        const episodeAction = String(safeArgs?.action || '').trim().toLowerCase();
        if (cleanTool === 'resolve_quarantined_episode' && episodeAction === 'approve' && !confirmed) {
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
    if (ifcFlow && (ifcFlow.requiresEndorsement || ifcFlow.requiresDeclassification) && !confirmed) {
        return {
            decision: 'require_hitl',
            allowed: false,
            requireHitl: true,
            requiresPasskey: true,
            requiresEndorsement: Boolean(ifcFlow.requiresEndorsement),
            requiresDeclassification: Boolean(ifcFlow.requiresDeclassification),
            tampered: false,
            privilegeEscalationDetected: false,
            policy: 'agent_libos_ifc_flow_denied',
            reason: [ifcFlow.endorsementReason, ifcFlow.declassificationReason].filter(Boolean).join(' ')
                || `IFC policy denied flow into "${cleanTool}".`,
            authorRole: normalizeTrustRole(authorRole, 'worker'),
            ifcFlow,
        };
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
//# sourceMappingURL=security-libos.js.map