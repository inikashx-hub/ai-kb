/**
 * RFC 8291 Web Push encryption + VAPID JWT signing, async Outbox queue,
 * follow-up timers, companion node leases, and scoped push approval action tokens.
 */
import { base64UrlToBytes, bytesToBase64Url, bytesToUtf8, concatBytes, createBoundedLruCache, importHmacKey, randomTokenBase64Url, sha256Bytes, utf8ToBytes, } from './duet-crypto.js';
function rawP1363FromEcPrivateKeyJwk(jwk) {
    return base64UrlToBytes(jwk.d || '');
}
export async function generateVapidKeyPair() {
    const kp = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
    const rawPub = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', kp.publicKey));
    return {
        publicKey: bytesToBase64Url(rawPub),
        privateKeyJwk: jwk,
        privateKey: bytesToBase64Url(rawP1363FromEcPrivateKeyJwk(jwk)),
    };
}
const vapidKeyCache = createBoundedLruCache(8);
export async function importVapidPrivateKey(privateKeyB64U, publicKeyB64U) {
    const dBytes = base64UrlToBytes(privateKeyB64U);
    const pubBytes = base64UrlToBytes(publicKeyB64U);
    if (pubBytes.length !== 65 || pubBytes[0] !== 0x04 || dBytes.length !== 32) {
        throw new Error('Invalid VAPID P-256 keypair format.');
    }
    const cacheKey = bytesToBase64Url(await sha256Bytes(concatBytes(dBytes, pubBytes)));
    const cached = vapidKeyCache.get(cacheKey);
    if (cached)
        return cached;
    const jwk = {
        kty: 'EC',
        crv: 'P-256',
        x: bytesToBase64Url(pubBytes.slice(1, 33)),
        y: bytesToBase64Url(pubBytes.slice(33, 65)),
        d: bytesToBase64Url(dBytes),
        ext: true,
    };
    const promise = globalThis.crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    vapidKeyCache.set(cacheKey, promise);
    return promise.catch(err => {
        vapidKeyCache.delete(cacheKey, promise);
        throw err;
    });
}
export async function buildVapidAuthHeader({ endpoint, subject = 'mailto:study@localhost', publicKey, privateKey, ttlSec = 12 * 60 * 60, nowSec = Math.floor(Date.now() / 1000), }) {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') {
        throw new Error('VAPID push endpoint must use https:.');
    }
    const headerB64 = bytesToBase64Url(utf8ToBytes(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const claimsB64 = bytesToBase64Url(utf8ToBytes(JSON.stringify({
        aud: parsed.origin,
        exp: nowSec + Math.min(86_400, Math.max(60, Number(ttlSec || 43_200))),
        sub: String(subject || 'mailto:study@localhost'),
    })));
    const unsigned = `${headerB64}.${claimsB64}`;
    const key = await importVapidPrivateKey(privateKey, publicKey);
    const sigBuf = await globalThis.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8ToBytes(unsigned));
    const jwt = `${unsigned}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
    return `vapid t=${jwt}, k=${publicKey}`;
}
async function hkdfExpand(prkBytes, infoBytes, length) {
    const hmacKey = await globalThis.crypto.subtle.importKey('raw', prkBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const input = concatBytes(infoBytes, new Uint8Array([0x01]));
    const out = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', hmacKey, input));
    return out.slice(0, length);
}
async function hkdfExtract(saltBytes, ikmBytes) {
    const key = await globalThis.crypto.subtle.importKey('raw', saltBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, ikmBytes));
}
export async function encryptWebPushPayload(subscription, payloadInput) {
    const p256dh = subscription?.keys?.p256dh || subscription?.p256dh;
    const auth = subscription?.keys?.auth || subscription?.auth;
    const uaPublicBytes = base64UrlToBytes(p256dh);
    const authSecretBytes = base64UrlToBytes(auth);
    if (uaPublicBytes.length !== 65 || authSecretBytes.length < 12) {
        throw new Error('Invalid push subscription keys.');
    }
    const plaintext = typeof payloadInput === 'string'
        ? utf8ToBytes(payloadInput)
        : utf8ToBytes(JSON.stringify(payloadInput ?? {}));
    const asKp = await globalThis.crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const asPublicBytes = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', asKp.publicKey));
    const uaPublicKey = await globalThis.crypto.subtle.importKey('raw', uaPublicBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const ecdhSecret = new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKp.privateKey, 256));
    const salt = new Uint8Array(16);
    globalThis.crypto.getRandomValues(salt);
    const prkKey = await hkdfExtract(authSecretBytes, ecdhSecret);
    const keyInfo = concatBytes(utf8ToBytes('WebPush: info\x00'), uaPublicBytes, asPublicBytes);
    const ikm = await hkdfExpand(prkKey, keyInfo, 32);
    const prk = await hkdfExtract(salt, ikm);
    const cek = await hkdfExpand(prk, utf8ToBytes('Content-Encoding: aes128gcm\x00'), 16);
    const nonce = await hkdfExpand(prk, utf8ToBytes('Content-Encoding: nonce\x00'), 12);
    const aesKey = await globalThis.crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
    const recordSize = 4096;
    const maxPlainPerRecord = recordSize - 17; // 1-byte delimiter + 16-byte AES-GCM tag
    const recordChunks = [];
    const totalLen = plaintext.length;
    let offset = 0;
    let seq = 0;
    do {
        const end = Math.min(totalLen, offset + maxPlainPerRecord);
        const isFinal = end >= totalLen;
        const chunk = plaintext.subarray(offset, end);
        const paddedRecord = concatBytes(chunk, new Uint8Array([isFinal ? 0x02 : 0x01]));
        const iv = new Uint8Array(nonce);
        let seqRem = seq;
        for (let i = iv.length - 1; i >= 0 && seqRem > 0; i -= 1) {
            iv[i] ^= seqRem & 0xff;
            seqRem = Math.floor(seqRem / 256);
        }
        const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, aesKey, paddedRecord));
        recordChunks.push(ct);
        offset = end;
        seq += 1;
    } while (offset < totalLen);
    const rs = new Uint8Array(4);
    new DataView(rs.buffer).setUint32(0, recordSize, false);
    const header = concatBytes(salt, rs, new Uint8Array([asPublicBytes.length]), asPublicBytes);
    return concatBytes(header, ...recordChunks);
}
export const DEFAULT_OUTBOX_LIMIT = 50;
function sanitizePushUrl(raw) {
    const s = String(raw || '').trim();
    if (!s)
        return '';
    if (s.startsWith('/') && !s.startsWith('//'))
        return s;
    if (!/^https?:\/\//i.test(s))
        return '';
    if (typeof URL.canParse === 'function' && !URL.canParse(s))
        return '';
    const parsed = new URL(s);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? s : '';
}
export function normalizeOutboxItem(raw = {}, nowIso = new Date().toISOString()) {
    const cleanId = String(raw?.id || '').trim() ||
        `ob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const validKinds = ['brief', 'routine', 'synthesize', 'approval', 'followup', 'study', 'remediation', 'browser_takeover'];
    const kind = validKinds.includes(String(raw?.kind || '').toLowerCase())
        ? String(raw.kind).toLowerCase()
        : 'study';
    const validStatus = ['unread', 'read', 'dismissed'];
    const status = validStatus.includes(String(raw?.status || '').toLowerCase())
        ? String(raw.status).toLowerCase()
        : 'unread';
    const validPriorities = ['urgent', 'normal', 'low'];
    const priority = validPriorities.includes(String(raw?.priority || '').toLowerCase())
        ? String(raw.priority).toLowerCase()
        : 'normal';
    const rawArtifacts = Array.isArray(raw?.artifacts) ? raw.artifacts : [];
    const artifacts = rawArtifacts.slice(0, 6).map((a) => {
        const id = String(a?.id || '').trim().slice(0, 64);
        const title = String(a?.title || (id ? 'Deliverable Artifact' : '')).trim().slice(0, 120);
        const type = String(a?.type || 'markdown').slice(0, 32);
        const content = typeof a?.content === 'string' && a.content ? a.content.slice(0, 48_000) : '';
        const artifactKey = String(a?.artifactKey || '').trim().slice(0, 64);
        const version = Number.isFinite(Number(a?.version)) && Number(a.version) >= 1 ? Math.trunc(Number(a.version)) : 0;
        const out = { id, title, type };
        if (content)
            out.content = content;
        if (artifactKey)
            out.artifactKey = artifactKey;
        if (version > 0)
            out.version = version;
        return out;
    }).filter((a) => Boolean(a.id || a.title));
    return {
        id: cleanId.slice(0, 64),
        kind,
        title: String(raw?.title || 'Study Deliverable').slice(0, 140),
        summary: String(raw?.summary || '').slice(0, 480),
        threadId: String(raw?.threadId || '').slice(0, 80),
        jobId: String(raw?.jobId || '').slice(0, 64),
        routineId: String(raw?.routineId || '').slice(0, 48),
        sessionId: String(raw?.sessionId || rawArtifacts[0]?.sessionId || '').slice(0, 80),
        runId: String(raw?.runId || rawArtifacts[0]?.runId || '').slice(0, 80),
        url: sanitizePushUrl(raw?.url || rawArtifacts[0]?.url || '').slice(0, 320),
        contentPreview: String(raw?.contentPreview || raw?.text || '').slice(0, 2400),
        artifacts,
        status,
        priority,
        createdAt: String(raw?.createdAt || nowIso),
        readAt: raw?.readAt ? String(raw.readAt) : (status === 'read' ? nowIso : null),
    };
}
export function filterActiveOutboxItems(items = [], statusFilter = 'active') {
    const list = (Array.isArray(items) ? items : []).map(i => normalizeOutboxItem(i));
    if (statusFilter === 'unread') {
        return list.filter(i => i.status === 'unread');
    }
    if (statusFilter === 'read') {
        return list.filter(i => i.status === 'read');
    }
    if (statusFilter === 'dismissed') {
        return list.filter(i => i.status === 'dismissed');
    }
    return list.filter(i => i.status !== 'dismissed');
}
export function buildOutboxDigestSummary(items = []) {
    const unread = filterActiveOutboxItems(items, 'unread');
    if (!unread.length) {
        return { count: 0, text: 'No pending deliverables.', titles: [] };
    }
    const titles = unread.slice(0, 3).map(i => i.title);
    const headline = unread.length === 1
        ? `1 new study deliverable: "${titles[0]}"`
        : `${unread.length} new study deliverables (${titles.slice(0, 2).join(', ')}${unread.length > 2 ? '…' : ''})`;
    return {
        count: unread.length,
        text: headline,
        titles,
    };
}
export const DEFAULT_FOLLOWUP_DELAY_MIN = 60;
export const MAX_FOLLOWUP_DELAY_MIN = 7 * 24 * 60;
export function normalizeFollowupItem(raw = {}, nowMs = Date.now()) {
    const cleanId = String(raw?.id || '').trim() ||
        `fu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const delayMin = Math.max(1, Math.min(MAX_FOLLOWUP_DELAY_MIN, Number(raw?.delayMinutes || DEFAULT_FOLLOWUP_DELAY_MIN)));
    const dueAtMs = Number.isFinite(Number(raw?.dueAtMs)) && Number(raw.dueAtMs) > 0
        ? Math.trunc(Number(raw.dueAtMs))
        : nowMs + delayMin * 60_000;
    const validStatus = ['pending', 'running', 'completed', 'cancelled'];
    const status = validStatus.includes(String(raw?.status || '').toLowerCase())
        ? String(raw.status).toLowerCase()
        : 'pending';
    return {
        id: cleanId.slice(0, 64),
        threadId: String(raw?.threadId || 'thread-coordinator').slice(0, 80),
        targetRole: String(raw?.targetRole || 'coordinator').slice(0, 24),
        dueAtMs,
        prompt: String(raw?.prompt || '').trim().slice(0, 2000),
        reason: String(raw?.reason || 'Scheduled proactive check-in').slice(0, 200),
        status,
        createdAt: String(raw?.createdAt || new Date(nowMs).toISOString()),
    };
}
export function isFollowupDue(followup, nowMs = Date.now()) {
    if (!followup || typeof followup !== 'object')
        return false;
    return followup.status === 'pending' && Number(followup.dueAtMs || 0) <= nowMs;
}
export const LOCAL_NODE_DEFAULT_LEASE_MS = 18 * 60 * 60 * 1000;
export const LOCAL_NODE_ALLOWED_PLATFORMS = ['darwin', 'linux', 'win32'];
export const LOCAL_NODE_COMMAND_ALLOWLIST = new Set([
    'git', 'npm', 'node', 'ls', 'pwd', 'cat', 'echo', 'grep', 'mkdir', 'touch', 'head', 'tail', 'stat'
]);
const DANGEROUS_COMMAND_PATTERNS = [
    /\brm\s+-[rf]{1,2}\s+[/~]/i,
    /\bcurl\b.{0,60}\|\s*(?:bash|sh|zsh)/i,
    /\bwget\b.{0,60}\|\s*(?:bash|sh|zsh)/i,
    /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
    /\bdd\s+if=.*of=\/dev\/(?:sd|hd|nvme)/i,
    /\bmkfs\b/i,
    /\bchmod\s+-[R\s]*777\s+[/~]/i,
];
export function createLocalNodeLease({ nodeId = '', nodeName = 'My Mac', platform = 'darwin', capabilities = ['fs_read', 'terminal_exec'], nowMs = Date.now(), leaseMs = LOCAL_NODE_DEFAULT_LEASE_MS, } = {}) {
    const cleanId = String(nodeId || '').trim() || `node_${randomTokenBase64Url(8).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}`;
    const cleanPlatform = LOCAL_NODE_ALLOWED_PLATFORMS.includes(String(platform || '').toLowerCase())
        ? String(platform).toLowerCase()
        : 'darwin';
    const cleanCapabilities = Array.isArray(capabilities)
        ? capabilities.map(c => String(c).trim()).filter(Boolean).slice(0, 8)
        : ['fs_read', 'terminal_exec'];
    return {
        nodeId: cleanId.slice(0, 48),
        nodeName: String(nodeName || 'Companion Node').trim().slice(0, 64),
        platform: cleanPlatform,
        status: 'active',
        capabilities: cleanCapabilities,
        leaseExpiresAtMs: nowMs + Math.max(60_000, Number(leaseMs) || LOCAL_NODE_DEFAULT_LEASE_MS),
        pairedAt: new Date(nowMs).toISOString(),
        lastHeartbeatAt: new Date(nowMs).toISOString(),
        leaseDurationMs: leaseMs,
    };
}
export function evaluateLocalNodeLease(nodeState, nowMs = Date.now()) {
    if (!nodeState || typeof nodeState !== 'object' || !nodeState.nodeId) {
        return { valid: false, status: 'unpaired', remainingMs: 0, reason: 'No companion node paired.' };
    }
    if (nodeState.status === 'revoked') {
        return { valid: false, status: 'revoked', remainingMs: 0, reason: 'Local companion node lease was revoked.' };
    }
    const exp = Number(nodeState.leaseExpiresAtMs || 0);
    if (nowMs >= exp) {
        return {
            valid: false,
            status: 'lease_expired',
            remainingMs: 0,
            reason: '18-hour companion node lease expired. Re-confirmation required.',
        };
    }
    return {
        valid: true,
        status: 'active',
        remainingMs: exp - nowMs,
        reason: '',
    };
}
export function validateLocalNodeCommand(commandInput = '', _opts = {}) {
    const cmd = String(commandInput || '').trim();
    if (!cmd)
        return { safe: false, allowed: false, binary: '', requiresApproval: true, reason: 'Command cannot be empty.' };
    for (const pat of DANGEROUS_COMMAND_PATTERNS) {
        if (pat.test(cmd)) {
            return {
                safe: false,
                allowed: false,
                binary: cmd.split(/\s+/)[0] || '',
                requiresApproval: true,
                isDangerous: true,
                reason: 'Detected destructive command pattern.',
            };
        }
    }
    const parts = cmd.split(/\s+/);
    const binary = parts[0]?.replace(/^.*[/\\]/, '').toLowerCase() || '';
    if (/[;&|`<>]|\$\(|\r|\n/.test(cmd)) {
        return {
            safe: false,
            allowed: false,
            binary,
            requiresApproval: true,
            reason: 'Shell control operators or redirection require human confirmation.',
        };
    }
    if (!LOCAL_NODE_COMMAND_ALLOWLIST.has(binary)) {
        return {
            safe: false,
            allowed: false,
            binary,
            requiresApproval: true,
            reason: `Command binary "${binary}" is outside default companion allowlist. Human confirmation required.`,
        };
    }
    const args = parts.slice(1);
    if (binary === 'node') {
        const safeNodeCall = args.length > 0 &&
            (args[0] === '-v' || args[0] === '--version' || args[0] === '--check' || args[0] === '--test') &&
            !args.some(arg => /^(?:-e|--eval|-p|--print|-r|--require|--import|--loader|--test-reporter)(?:=|$)/.test(arg));
        if (!safeNodeCall) {
            return {
                safe: false,
                allowed: false,
                binary,
                requiresApproval: true,
                reason: 'Arbitrary Node.js script execution or loader flags require human confirmation.',
            };
        }
    }
    if (binary === 'npm' && /^(?:exec|x|publish|install|i|un|uninstall)$/i.test(args[0] || '')) {
        return {
            safe: false,
            allowed: false,
            binary,
            requiresApproval: true,
            reason: `npm ${args[0]} requires human confirmation.`,
        };
    }
    if (binary === 'git' && args.some(arg => /^(?:-c|--config-env|--exec-path|--upload-pack|--receive-pack|--ext-diff|--no-index|--output)(?:=|$)/.test(arg))) {
        return {
            safe: false,
            allowed: false,
            binary,
            requiresApproval: true,
            reason: 'Git config or command override flags require human confirmation.',
        };
    }
    if (/(?:^|[\s/\\])(?:\.ssh|\.aws|\.gnupg|\.kube|\.env(?:\.(?!example$|sample$|template$)[a-z0-9._-]+)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_rsa|id_ed25519|\/etc\/shadow|\/etc\/passwd)(?:$|[\s/\\])/i.test(cmd)) {
        return {
            safe: false,
            allowed: false,
            binary,
            requiresApproval: true,
            reason: 'Accessing sensitive credential files requires human confirmation.',
        };
    }
    return {
        safe: true,
        allowed: true,
        binary,
        requiresApproval: false,
        reason: 'Approved command in allowlist.',
    };
}
export const DEFAULT_PUSH_ACTION_TTL_MS = 15 * 60 * 1000;
export async function createPushActionToken(payload = {}, secretInput, ttlMs = DEFAULT_PUSH_ACTION_TTL_MS, nowMs = Date.now()) {
    const jobId = String(payload?.jobId || '').trim().slice(0, 80);
    if (!jobId)
        throw new Error('Push action token requires jobId.');
    const body = {
        kind: 'push_action',
        jti: String(payload?.jti || randomTokenBase64Url(16)).slice(0, 64),
        jobId,
        approvalId: String(payload?.approvalId || '').trim().slice(0, 80),
        runId: String(payload?.runId || '').trim().slice(0, 80),
        threadId: String(payload?.threadId || '').trim().slice(0, 80),
        iat: Number(nowMs),
        exp: Number(nowMs) + Math.max(30_000, Number(ttlMs || DEFAULT_PUSH_ACTION_TTL_MS)),
    };
    const encodedPayload = bytesToBase64Url(utf8ToBytes(JSON.stringify(body)));
    const key = await importHmacKey(secretInput);
    const sig = await globalThis.crypto.subtle.sign('HMAC', key, utf8ToBytes(encodedPayload));
    return `${encodedPayload}.${bytesToBase64Url(new Uint8Array(sig))}`;
}
export async function verifyPushActionToken(token, secretInput, { expectedJobId = '', expectedApprovalId = '', nowMs = Date.now() } = {}) {
    const raw = String(token || '').trim();
    const dot = raw.indexOf('.');
    if (dot <= 0 || dot >= raw.length - 1) {
        return { ok: false, reason: 'malformed' };
    }
    const encodedPayload = raw.slice(0, dot);
    const encodedSig = raw.slice(dot + 1);
    if (!encodedPayload || !encodedSig || encodedSig.includes('.')) {
        return { ok: false, reason: 'malformed' };
    }
    try {
        const key = await importHmacKey(secretInput);
        const sigBytes = base64UrlToBytes(encodedSig);
        const valid = await globalThis.crypto.subtle.verify('HMAC', key, sigBytes, utf8ToBytes(encodedPayload));
        if (!valid)
            return { ok: false, reason: 'invalid_signature' };
        const parsed = JSON.parse(bytesToUtf8(base64UrlToBytes(encodedPayload)));
        if (!parsed || typeof parsed !== 'object' || parsed.kind !== 'push_action' || !parsed.jti || !parsed.jobId) {
            return { ok: false, reason: 'invalid_payload' };
        }
        const now = Number(nowMs);
        if (!Number.isFinite(now) || !Number.isFinite(parsed.exp) || parsed.exp <= now) {
            return { ok: false, reason: 'expired' };
        }
        const cleanExpJob = String(expectedJobId || '').trim();
        if (cleanExpJob && parsed.jobId !== cleanExpJob) {
            return { ok: false, reason: 'job_mismatch' };
        }
        const cleanExpAppr = String(expectedApprovalId || '').trim();
        if (cleanExpAppr && String(parsed.approvalId || '').trim() !== cleanExpAppr) {
            return { ok: false, reason: 'approval_mismatch' };
        }
        return { ok: true, payload: parsed };
    }
    catch {
        return { ok: false, reason: 'invalid_token' };
    }
}
export function doesApprovalRequireInput(pendingAction = null, approval = null) {
    const act = pendingAction && typeof pendingAction === 'object' ? pendingAction : {};
    const appr = approval && typeof approval === 'object' ? approval : {};
    const kind = String(act.kind || '').toLowerCase();
    const cat = String(act.category || '').toLowerCase();
    if (kind === 'browser_takeover' || kind === 'sandbox_browser_exec' || kind === 'credential_injection' || cat === 'credential_injection')
        return true;
    if (cat === 'sandbox' || act.isClientSandbox === true)
        return true;
    if (act.dlpWarning || act.hardBlocked || act.tainted === true || act.requiresPasskey === true || act.requiresInput === true || appr.requiresInput === true)
        return true;
    const reqFields = Array.isArray(act.inputSchema?.required) ? act.inputSchema.required : [];
    if (reqFields.length > 0) {
        const args = act.args && typeof act.args === 'object' ? act.args : {};
        for (const field of reqFields) {
            const val = args[field];
            if (val === undefined || val === null || val === '') {
                return true;
            }
        }
    }
    return false;
}
export function buildApprovalPushPayload({ title = 'Approval Needed', body = 'Review pending write action.', jobId = '', approvalId = '', runId = '', threadId = '', toolName = '', summary = '', pendingToolAction = null, approval = null, actionToken = '', resolveUrl = '', defaultUrl = '', } = {}) {
    const act = pendingToolAction && typeof pendingToolAction === 'object'
        ? pendingToolAction
        : approval?.pendingToolAction && typeof approval.pendingToolAction === 'object'
            ? approval.pendingToolAction
            : {};
    const cleanJobId = String(jobId || act.jobId || '').trim().slice(0, 80);
    const cleanApprovalId = String(approvalId || act.approvalId || '').trim().slice(0, 80);
    const cleanThreadId = String(threadId || '').trim().slice(0, 80);
    const cleanRunId = String(runId || act.runId || '').trim().slice(0, 80);
    const cleanToolName = String(toolName || act.rawToolName || act.toolName || '').trim().slice(0, 120);
    const requiresInput = doesApprovalRequireInput(act, approval);
    const focusKey = cleanApprovalId || cleanJobId;
    const generatedUrl = focusKey
        ? `/?mode=home&focusApproval=${encodeURIComponent(focusKey)}${cleanThreadId ? `&thread=${encodeURIComponent(cleanThreadId)}` : ''}`
        : '/?mode=home';
    const fallbackUrl = sanitizePushUrl(defaultUrl) || generatedUrl;
    const choiceOptions = Array.isArray(act?.choiceOptions)
        ? act.choiceOptions
        : Array.isArray(approval?.choiceOptions)
            ? approval.choiceOptions
            : [];
    const isPreference = (act.kind === 'preference_choice' || choiceOptions.length >= 2) && !requiresInput;
    const actions = cleanJobId
        ? isPreference && choiceOptions.length > 0
            ? [
                ...choiceOptions.slice(0, 3).map((opt, idx) => ({
                    action: `choice:${String(opt?.id || `choice_${idx + 1}`)}`,
                    title: String(opt?.label || `Option ${idx + 1}`).slice(0, 32),
                })),
                { action: 'deny', title: 'Deny' },
            ]
            : [
                { action: 'approve', title: requiresInput ? 'Review & Approve' : 'Approve' },
                { action: 'deny', title: 'Deny' },
            ]
        : [];
    const argDigestSha256 = String(act?.previewReceipt?.argDigestSha256 || act?.argDigestSha256 || approval?.argDigestSha256 || '').trim();
    const commitDigestSha256 = String(act?.previewReceipt?.commitDigestSha256 || approval?.previewReceipt?.commitDigestSha256 || '').trim();
    const previewDiffSummary = String(act?.previewReceipt?.diffSummary || approval?.previewReceipt?.diffSummary || '').slice(0, 220);
    return {
        title: String(title || 'Approval Needed').slice(0, 140),
        body: String(body || previewDiffSummary || summary || act.summary || 'Review pending write action.').slice(0, 400),
        kind: act.kind === 'preference_choice' || choiceOptions.length >= 2 ? 'preference_choice' : 'worker_waiting',
        threadId: cleanThreadId,
        jobId: cleanJobId,
        approvalId: cleanApprovalId,
        runId: cleanRunId,
        toolName: cleanToolName,
        requiresInput,
        url: fallbackUrl,
        resolveUrl: sanitizePushUrl(resolveUrl) || (cleanJobId ? `/api/project/jobs/${encodeURIComponent(cleanJobId)}/resolve-tool` : ''),
        ...(choiceOptions.length > 0 ? { choiceOptions } : {}),
        ...(previewDiffSummary ? { previewDiffSummary } : {}),
        ...(argDigestSha256 ? { argDigestSha256 } : {}),
        ...(commitDigestSha256 ? { commitDigestSha256 } : {}),
        ...(actionToken ? { actionToken: String(actionToken) } : {}),
        actions,
    };
}
//# sourceMappingURL=duet-push.js.map