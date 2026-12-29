/**
 * Pure runtime-agnostic Standing Rules engine:
 * - Non-overridable Hard-Blocked categories (financial, destructive, credential, external_send)
 * - Deterministic scoped auto-approve predicate matching
 * - Fail-closed taint suspension when turns ingest untrusted external data
 * - One-click HITL approval promotion drafts & bounded audit log helpers
 * Shared across Browser UI, Express server, Cloudflare Worker, and unit tests.
 */
import { canonicalCavJson, randomHexToken, sha256HexSync } from './primitives.js';
import { logSwallowed } from '../error-log.js';
export const HARD_BLOCK_CATEGORIES = [
    {
        id: 'financial',
        label: 'Financial & Payments',
        description: 'Payments, bank transfers, UPI, payment cards, billing, and checkout submissions.',
    },
    {
        id: 'destructive',
        label: 'Destructive Actions',
        description: 'Deletions, purges, drops, shell removals, and irreversible overwrites or revocations.',
    },
    {
        id: 'credential',
        label: 'Credentials & Auth',
        description: 'Passwords, passkeys, API keys, OAuth tokens, OTPs, and sign-in/2FA form fills.',
    },
    {
        id: 'external_send',
        label: 'External Send & Publish',
        description: 'Sending emails, outbound messages, public posts, replies, and external webhooks.',
    },
];
export const STANDING_RULE_PRESETS = [
    {
        id: 'preset-drive-notes',
        label: 'Save Quant Study Notes to Drive',
        category: 'workspace',
        toolName: 'ws_drive_save_note',
        workspaceSlot: 'maths',
        predicates: {
            argPrefix: { folder: 'SBI PO' },
        },
    },
    {
        id: 'preset-tasks-study',
        label: 'Add Study Tasks in Reasoning Slot',
        category: 'workspace',
        toolName: 'ws_tasks_upsert',
        workspaceSlot: 'reasoning',
        predicates: {
            argPrefix: { title: 'Drill' },
        },
    },
    {
        id: 'preset-wasm-python',
        label: 'Run Local WASM Python Calculations',
        category: 'sandbox',
        toolName: 'wasm_run_python',
        predicates: {
            language: 'python',
            maxTimeoutMs: 10000,
        },
    },
];
export function getPackStandingRulePresets(pack = null) {
    const presets = pack?.workflows?.standingRulePresets;
    return Array.isArray(presets) && presets.length ? presets : STANDING_RULE_PRESETS;
}
const EXPLICIT_EXTERNAL_SEND_TOOLS = new Set([
    'ws_gmail_send_draft',
]);
const EXPLICIT_CREDENTIAL_TOOLS = new Set([
    'browser_request_credential_fill',
]);
const FINANCIAL_TOOL_RE = /(?:^|[_.:-])(pay|payment|payout|transfer|wire|upi|bank|billing|invoice|charge|refund|checkout|purchase|order|wallet|card|razorpay|stripe)(?:$|[_.:-])/i;
const FINANCIAL_TEXT_RE = /\b(?:payment|pay\s+now|checkout|place\s+order|confirm\s+order|bank\s+transfer|wire\s+transfer|upi|neft|rtgs|imps|iban|ifsc|razorpay|stripe|credit\s+card|debit\s+card|wallet\s+debit|billing|invoice\s+pay)\b/i;
const DESTRUCTIVE_TOOL_RE = /(?:^|[_.:-])(delete|remove|rm|unlink|rmdir|purge|wipe|erase|destroy|drop|truncate|revoke|reset|format|shred|nuke)(?:$|[_.:-])/i;
const DESTRUCTIVE_TEXT_RE = /\b(?:rm\s+-rf|rmdir|unlink|shred|mkfs|drop\s+table|drop\s+database|truncate\s+table|delete\s+all|purge\s+all|wipe\s+workspace|revoke\s+all)\b/i;
const DESTRUCTIVE_SELECTOR_RE = /(?:delete|remove|purge|destroy|terminate|close[_-]?account|revoke)/i;
const CREDENTIAL_TOOL_RE = /(?:^|[_.:-])(password|passwd|secret|credential|auth|login|signin|sign_in|token|apikey|api_key|passkey|otp|2fa|mfa|ssh_key|private_key)(?:$|[_.:-])/i;
const CREDENTIAL_SELECTOR_RE = /(?:passw(?:or)?d|passwd|pwd|cvv|cvc|otp|2fa|mfa|pin\b|secret|api[_-]?key|access[_-]?token|auth[_-]?code|type\s*=\s*["']?password)/i;
const CREDENTIAL_ARG_KEY_RE = /^(?:password|passwd|pwd|secret|api_?key|access_?token|refresh_?token|private_?key|otp|cvv|cvc|pin)$/i;
const EXTERNAL_SEND_TOOL_RE = /(?:^|[_.:-])(send|email|mail|post|publish|reply|forward|broadcast|webhook|tweet|dm|notify_external|send_sms|send_message|post_message)(?:$|[_.:-])/i;
const EXTERNAL_SEND_EXCLUDE_RE = /(?:^|[_.:-])(?:create_draft|draft|list|search|read|get|fetch|extract)(?:$|[_.:-])/i;
function makeRuleId(prefix = 'sr') {
    return `${prefix}_${Date.now().toString(36)}_${randomHexToken(4)}`;
}
function collectArgEntries(val, prefix = '', out = [], depth = 0) {
    if (depth > 10 || out.length >= 240)
        return out;
    if (val === null || val === undefined)
        return out;
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
        out.push({ key: prefix.split('.').pop() || prefix || 'value', path: prefix || 'value', text: String(val) });
        return out;
    }
    if (Array.isArray(val)) {
        val.slice(0, 60).forEach((item, idx) => collectArgEntries(item, `${prefix}[${idx}]`, out, depth + 1));
        return out;
    }
    if (typeof val === 'object') {
        for (const [k, v] of Object.entries(val).slice(0, 80)) {
            collectArgEntries(v, prefix ? `${prefix}.${k}` : k, out, depth + 1);
        }
    }
    return out;
}
/**
 * Strictly non-overridable classifier for Financial, Destructive, Credential,
 * and External Send categories. Evaluates tool name, raw MCP name/description,
 * and structured argument keys/values.
 */
export function classifyHardBlockedAction(toolName = '', args = {}, meta = {}) {
    const cleanTool = String(toolName || '').trim();
    const rawTool = String(meta?.rawToolName || cleanTool.split('__').pop() || cleanTool).trim();
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const entries = collectArgEntries(safeArgs);
    const desc = String(meta?.description || meta?.toolDescription || '').trim();
    const combinedName = `${cleanTool} ${rawTool}`;
    // 1. Financial & Payments
    if (FINANCIAL_TOOL_RE.test(combinedName) || (desc && /\b(?:charge|transfer|payment|payout|invoice|checkout|purchase)\b/i.test(desc))) {
        return {
            hardBlocked: true,
            category: 'financial',
            categoryLabel: 'Financial & Payments',
            reason: `Hard-blocked from Standing Rules: "${rawTool || cleanTool}" involves financial or payment operations.`,
        };
    }
    for (const entry of entries) {
        if (FINANCIAL_TOOL_RE.test(entry.key) || FINANCIAL_TEXT_RE.test(entry.text)) {
            return {
                hardBlocked: true,
                category: 'financial',
                categoryLabel: 'Financial & Payments',
                reason: `Hard-blocked from Standing Rules: argument "${entry.path}" references financial or payment data.`,
            };
        }
    }
    // 2. Destructive Actions
    if (DESTRUCTIVE_TOOL_RE.test(combinedName)) {
        return {
            hardBlocked: true,
            category: 'destructive',
            categoryLabel: 'Destructive Actions',
            reason: `Hard-blocked from Standing Rules: "${rawTool || cleanTool}" performs a destructive or irreversible action.`,
        };
    }
    if (cleanTool === 'web_interactive_step') {
        const sel = String(safeArgs.selector || '');
        const act = String(safeArgs.action || '').toLowerCase();
        if (DESTRUCTIVE_SELECTOR_RE.test(sel) || (act === 'click' && /\b(?:delete|remove|terminate|revoke)\b/i.test(sel))) {
            return {
                hardBlocked: true,
                category: 'destructive',
                categoryLabel: 'Destructive Actions',
                reason: 'Hard-blocked from Standing Rules: browser target appears destructive.',
            };
        }
    }
    for (const entry of entries) {
        if (DESTRUCTIVE_TEXT_RE.test(entry.text)) {
            return {
                hardBlocked: true,
                category: 'destructive',
                categoryLabel: 'Destructive Actions',
                reason: `Hard-blocked from Standing Rules: "${entry.path}" contains a destructive command or operation.`,
            };
        }
    }
    // 3. Credentials & Auth
    if (EXPLICIT_CREDENTIAL_TOOLS.has(cleanTool) || CREDENTIAL_TOOL_RE.test(combinedName)) {
        return {
            hardBlocked: true,
            category: 'credential',
            categoryLabel: 'Credentials & Auth',
            reason: `Hard-blocked from Standing Rules: "${rawTool || cleanTool}" touches credentials or authentication state.`,
        };
    }
    if (cleanTool === 'web_interactive_step') {
        const sel = String(safeArgs.selector || '');
        const act = String(safeArgs.action || '').toLowerCase();
        if (CREDENTIAL_SELECTOR_RE.test(sel) && (!act || act === 'fill' || act === 'type' || act === 'click' || act === 'submit')) {
            return {
                hardBlocked: true,
                category: 'credential',
                categoryLabel: 'Credentials & Auth',
                reason: 'Hard-blocked from Standing Rules: credential, password, or OTP input cannot be auto-approved.',
            };
        }
    }
    for (const entry of entries) {
        if (CREDENTIAL_ARG_KEY_RE.test(entry.key)) {
            return {
                hardBlocked: true,
                category: 'credential',
                categoryLabel: 'Credentials & Auth',
                reason: `Hard-blocked from Standing Rules: argument "${entry.path}" carries credential or secret material.`,
            };
        }
    }
    // 4. External Send & Publish
    if (EXPLICIT_EXTERNAL_SEND_TOOLS.has(cleanTool) ||
        (EXTERNAL_SEND_TOOL_RE.test(combinedName) && !EXTERNAL_SEND_EXCLUDE_RE.test(rawTool))) {
        return {
            hardBlocked: true,
            category: 'external_send',
            categoryLabel: 'External Send & Publish',
            reason: `Hard-blocked from Standing Rules: "${rawTool || cleanTool}" sends or publishes data externally.`,
        };
    }
    if (cleanTool === 'web_interactive_step') {
        const act = String(safeArgs.action || '').toLowerCase();
        const sel = String(safeArgs.selector || '');
        if (act === 'submit' || act.split(/\s+/).includes('submit') || (act === 'click' && /\b(?:send|publish|post|submit[_-]?payment|confirm[_-]?transfer)\b/i.test(sel))) {
            return {
                hardBlocked: true,
                category: 'external_send',
                categoryLabel: 'External Send & Publish',
                reason: 'Hard-blocked from Standing Rules: external form submission cannot be auto-approved.',
            };
        }
    }
    return {
        hardBlocked: false,
        category: '',
        categoryLabel: '',
        reason: '',
    };
}
function normalizeStringMap(rawMap, maxEntries = 8, maxValLen = 160) {
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap))
        return {};
    const out = {};
    for (const [k, v] of Object.entries(rawMap).slice(0, maxEntries)) {
        const cleanKey = String(k || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48);
        if (!cleanKey)
            continue;
        const cleanVal = String(v ?? '').trim().slice(0, maxValLen);
        if (!cleanVal || cleanVal === '*')
            continue;
        out[cleanKey] = cleanVal;
    }
    return out;
}
function canonicalizeStandingPath(val) {
    const raw = String(val ?? '').trim();
    if (!raw)
        return { path: '', invalid: false };
    if (raw.includes('\0'))
        return { path: '', invalid: true };
    let decoded = raw;
    try {
        decoded = decodeURIComponent(raw);
    }
    catch (err) {
        logSwallowed('standing-rules:decodeURIComponent', err);
        decoded = raw;
    }
    if (decoded.includes('\0'))
        return { path: '', invalid: true };
    const slashNorm = raw.replace(/\\/g, '/');
    const hadTrailingSlash = slashNorm.endsWith('/');
    const parts = [];
    for (const seg of slashNorm.split('/')) {
        if (!seg || seg === '.')
            continue;
        const lowerSeg = seg.toLowerCase();
        if (seg === '..' || lowerSeg === '%2e%2e' || lowerSeg === '.%2e' || lowerSeg === '%2e.') {
            if (parts.length === 0)
                return { path: '', invalid: true };
            parts.pop();
            continue;
        }
        if (lowerSeg.includes('%2f') || lowerSeg.includes('%5c')) {
            return { path: '', invalid: true };
        }
        parts.push(seg);
    }
    if (parts.length === 0)
        return { path: '', invalid: false };
    return { path: `${parts.join('/')}${hadTrailingSlash ? '/' : ''}`, invalid: false };
}
export function normalizeStandingPredicates(raw = {}) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = {};
    if (typeof src.urlOrigin === 'string' && src.urlOrigin.trim()) {
        try {
            const u = new URL(src.urlOrigin.trim());
            if (u.protocol === 'http:' || u.protocol === 'https:') {
                out.urlOrigin = u.origin.toLowerCase();
            }
        }
        catch (err) {
            logSwallowed('standing-rules:urlOrigin', err);
        }
    }
    if (Array.isArray(src.allowedDomains) && src.allowedDomains.length) {
        const domains = Array.from(new Set(src.allowedDomains
            .map((d) => String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0])
            .filter((d) => d && d !== '*' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(d)))).slice(0, 12);
        if (domains.length)
            out.allowedDomains = domains;
    }
    if (typeof src.pathPrefix === 'string' && src.pathPrefix.trim()) {
        const canon = canonicalizeStandingPath(src.pathPrefix);
        if (!canon.invalid && canon.path && canon.path !== '*') {
            out.pathPrefix = canon.path.slice(0, 160);
        }
    }
    if (Array.isArray(src.actionAllowlist) && src.actionAllowlist.length) {
        const actions = Array.from(new Set(src.actionAllowlist
            .map((a) => String(a || '').trim().toLowerCase())
            .filter((a) => a && a !== '*' && a !== 'submit' && !DESTRUCTIVE_TOOL_RE.test(a)))).slice(0, 8);
        if (actions.length)
            out.actionAllowlist = actions;
    }
    const argEquals = normalizeStringMap(src.argEquals);
    if (Object.keys(argEquals).length)
        out.argEquals = argEquals;
    const argPrefix = normalizeStringMap(src.argPrefix);
    if (Object.keys(argPrefix).length)
        out.argPrefix = argPrefix;
    if (typeof src.language === 'string' && ['python', 'javascript'].includes(src.language.trim().toLowerCase())) {
        out.language = src.language.trim().toLowerCase();
    }
    if (Number.isFinite(Number(src.maxTimeoutMs)) && Number(src.maxTimeoutMs) > 0) {
        out.maxTimeoutMs = Math.max(1000, Math.min(15000, Math.round(Number(src.maxTimeoutMs))));
    }
    return out;
}
function formatStandingRuleScopeSummary(rule = {}) {
    const parts = [];
    if (rule.connectorId)
        parts.push(`connector:${rule.connectorId}`);
    if (rule.workspaceSlot)
        parts.push(`slot:${rule.workspaceSlot}`);
    const p = rule.predicates || {};
    if (p.urlOrigin)
        parts.push(`origin=${p.urlOrigin}`);
    if (Array.isArray(p.allowedDomains) && p.allowedDomains.length)
        parts.push(`domains=${p.allowedDomains.join(',')}`);
    if (p.pathPrefix)
        parts.push(`path~=${p.pathPrefix}`);
    if (Array.isArray(p.actionAllowlist) && p.actionAllowlist.length)
        parts.push(`action=${p.actionAllowlist.join('|')}`);
    if (p.language)
        parts.push(`lang=${p.language}`);
    if (p.maxTimeoutMs)
        parts.push(`timeout<=${p.maxTimeoutMs}ms`);
    if (p.argEquals) {
        for (const [k, v] of Object.entries(p.argEquals))
            parts.push(`${k}=${v}`);
    }
    if (p.argPrefix) {
        for (const [k, v] of Object.entries(p.argPrefix))
            parts.push(`${k}^=${v}`);
    }
    return parts.join(' · ') || 'exact tool scope';
}
function computeStandingRuleExpiryMs(ttlMode = 'permanent', nowMs = Date.now()) {
    const mode = String(ttlMode || 'permanent').trim().toLowerCase();
    if (mode === '24h')
        return nowMs + 24 * 60 * 60 * 1000;
    if (mode === '7d')
        return nowMs + 7 * 24 * 60 * 60 * 1000;
    return 0;
}
export function normalizeStandingRule(input = {}, nowMs = Date.now()) {
    const raw = input && typeof input === 'object' ? input : {};
    const toolName = String(raw.toolName || '').trim().slice(0, 120);
    const category = ['workspace', 'mcp', 'browser', 'sandbox'].includes(String(raw.category || '').toLowerCase())
        ? String(raw.category).toLowerCase()
        : toolName.startsWith('ws_')
            ? 'workspace'
            : toolName.startsWith('mcp__')
                ? 'mcp'
                : toolName.startsWith('web_')
                    ? 'browser'
                    : 'sandbox';
    const connectorId = String(raw.connectorId || raw.serverId || '').trim().slice(0, 64);
    const workspaceSlot = String(raw.workspaceSlot || raw.slot || '').trim().toLowerCase().slice(0, 32);
    const predicates = normalizeStandingPredicates(raw.predicates || {});
    const hasExplicitTtlMode = ['permanent', '24h', '7d'].includes(String(raw.ttlMode || '').toLowerCase());
    const rawExpProvided = raw.expiresAtMs !== undefined && raw.expiresAtMs !== null && raw.expiresAtMs !== '';
    let expiresAtMs;
    let malformedExpiry = false;
    if (rawExpProvided) {
        const parsedExp = Number(raw.expiresAtMs);
        if (Number.isFinite(parsedExp) && parsedExp > 0) {
            expiresAtMs = Math.trunc(parsedExp);
        }
        else if (parsedExp === 0 && (typeof raw.expiresAtMs === 'number' || String(raw.expiresAtMs).trim() === '0')) {
            expiresAtMs = 0;
        }
        else {
            // Fail-closed: malformed, NaN, Infinity, or negative lease becomes immediately expired (never permanent).
            expiresAtMs = Math.max(1, nowMs - 1);
            malformedExpiry = true;
        }
    }
    else {
        const defaultMode = hasExplicitTtlMode ? String(raw.ttlMode).toLowerCase() : 'permanent';
        expiresAtMs = computeStandingRuleExpiryMs(defaultMode, nowMs);
    }
    const ttlMode = malformedExpiry
        ? (hasExplicitTtlMode && String(raw.ttlMode).toLowerCase() !== 'permanent' ? String(raw.ttlMode).toLowerCase() : '24h')
        : hasExplicitTtlMode
            ? String(raw.ttlMode).toLowerCase()
            : expiresAtMs > 0
                ? '24h'
                : 'permanent';
    const nowIso = new Date(nowMs).toISOString();
    const normalized = {
        id: String(raw.id || makeRuleId('sr')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || makeRuleId('sr'),
        label: String(raw.label || '').trim().slice(0, 140),
        enabled: raw.enabled !== false && raw.enabled !== 0 && !malformedExpiry,
        source: ['promoted_from_hitl', 'rules_panel', 'preset'].includes(String(raw.source || ''))
            ? String(raw.source)
            : 'rules_panel',
        category,
        toolName,
        rawToolName: String(raw.rawToolName || (toolName.startsWith('mcp__') ? toolName.split('__').slice(2).join('__') : toolName)).slice(0, 96),
        connectorId,
        workspaceSlot,
        predicates,
        ttlMode: expiresAtMs === 0 ? 'permanent' : ttlMode,
        expiresAtMs,
        hitCount: Math.max(0, Math.trunc(Number(raw.hitCount || 0))),
        lastMatchedAt: String(raw.lastMatchedAt || ''),
        createdAt: String(raw.createdAt || nowIso),
        updatedAt: String(raw.updatedAt || nowIso),
    };
    if (!normalized.label) {
        normalized.label = `${normalized.rawToolName || normalized.toolName} (${formatStandingRuleScopeSummary(normalized)})`.slice(0, 140);
    }
    return normalized;
}
/**
 * Validate a candidate Standing Rule before saving.
 * Rejects wildcard tools, missing narrowing predicates, and all hard-blocked categories.
 */
export function validateStandingRuleCandidate(input = {}, meta = {}) {
    const rule = normalizeStandingRule(input);
    if (!rule.toolName || rule.toolName === '*' || rule.toolName.includes('*')) {
        return {
            ok: false,
            hardBlocked: false,
            error: 'A specific tool name is required (wildcard tool names are not permitted).',
        };
    }
    const hardBlock = classifyHardBlockedAction(rule.toolName, {
        ...(rule.predicates?.argEquals || {}),
        ...(rule.predicates?.argPrefix || {}),
        ...(rule.predicates?.pathPrefix ? { path: rule.predicates.pathPrefix } : {}),
        ...(rule.predicates?.actionAllowlist?.length ? { action: rule.predicates.actionAllowlist.join(' ') } : {}),
    }, { rawToolName: rule.rawToolName, description: meta?.description || '' });
    if (hardBlock.hardBlocked) {
        return {
            ok: false,
            hardBlocked: true,
            category: hardBlock.category,
            error: hardBlock.reason,
        };
    }
    const hasPredicate = Boolean(rule.predicates.urlOrigin) ||
        Boolean(rule.predicates.allowedDomains?.length) ||
        Boolean(rule.predicates.pathPrefix) ||
        Boolean(rule.predicates.actionAllowlist?.length) ||
        Boolean(rule.predicates.language) ||
        Boolean(rule.predicates.maxTimeoutMs) ||
        Object.keys(rule.predicates.argEquals || {}).length > 0 ||
        Object.keys(rule.predicates.argPrefix || {}).length > 0;
    if (rule.category === 'browser' && !rule.predicates.urlOrigin && !rule.predicates.allowedDomains?.length) {
        return {
            ok: false,
            hardBlocked: false,
            error: 'Browser rules must be scoped to a specific origin or domain allowlist.',
        };
    }
    if (rule.category === 'mcp' && !rule.connectorId) {
        return {
            ok: false,
            hardBlocked: false,
            error: 'MCP rules must be scoped to a specific connector.',
        };
    }
    if (!hasPredicate && !rule.workspaceSlot && !rule.connectorId) {
        return {
            ok: false,
            hardBlocked: false,
            error: 'Add at least one narrowing scope (slot, connector, domain, path, or argument constraint).',
        };
    }
    return {
        ok: true,
        hardBlocked: false,
        rule,
    };
}
/**
 * Derive a narrow, safe Standing Rule draft directly from a pending HITL approval card.
 */
export function buildRuleDraftFromPendingAction(pendingAction = {}, { ttlMode = 'permanent', nowMs = Date.now() } = {}) {
    const pa = pendingAction && typeof pendingAction === 'object' ? pendingAction : {};
    const toolName = String(pa.toolName || '').trim();
    const rawToolName = String(pa.rawToolName || toolName.split('__').pop() || toolName).trim();
    const args = pa.args && typeof pa.args === 'object' && !Array.isArray(pa.args) ? pa.args : {};
    if (!toolName) {
        return { eligible: false, hardBlocked: false, reason: 'Missing tool name.' };
    }
    const hardBlock = classifyHardBlockedAction(toolName, args, {
        rawToolName,
        description: pa.summary || '',
    });
    if (hardBlock.hardBlocked) {
        return {
            eligible: false,
            hardBlocked: true,
            category: hardBlock.category,
            categoryLabel: hardBlock.categoryLabel,
            reason: hardBlock.reason,
        };
    }
    const category = ['workspace', 'mcp', 'browser', 'sandbox'].includes(String(pa.category || '').toLowerCase())
        ? String(pa.category).toLowerCase()
        : toolName.startsWith('ws_')
            ? 'workspace'
            : toolName.startsWith('mcp__')
                ? 'mcp'
                : toolName.startsWith('web_')
                    ? 'browser'
                    : 'sandbox';
    const predicates = {};
    let workspaceSlot = '';
    let connectorId = '';
    let label = '';
    if (category === 'workspace') {
        workspaceSlot = String(pa.slot || args.slot || 'misc').trim().toLowerCase();
        const argPrefix = {};
        const argEquals = {};
        if (typeof args.folder === 'string' && args.folder.trim()) {
            argPrefix.folder = args.folder.trim().slice(0, 80);
        }
        else if (typeof args.tasklist === 'string' && args.tasklist.trim()) {
            argEquals.tasklist = args.tasklist.trim().slice(0, 80);
        }
        else if (typeof args.title === 'string' && args.title.trim()) {
            argPrefix.title = args.title.trim().split(/[:\-\n]/)[0].trim().slice(0, 48);
        }
        else if (typeof args.summary === 'string' && args.summary.trim()) {
            argPrefix.summary = args.summary.trim().split(/[:\-\n]/)[0].trim().slice(0, 48);
        }
        else if (typeof args.to === 'string' && args.to.trim()) {
            argEquals.to = args.to.trim().slice(0, 120);
        }
        if (Object.keys(argPrefix).length)
            predicates.argPrefix = argPrefix;
        if (Object.keys(argEquals).length)
            predicates.argEquals = argEquals;
        label = `${rawToolName} · ${pa.slotLabel || workspaceSlot}`;
    }
    else if (category === 'browser') {
        const rawUrl = String(args.url || '').trim();
        if (!rawUrl) {
            return {
                eligible: false,
                hardBlocked: false,
                reason: 'Browser step has no explicit URL origin to scope safely.',
            };
        }
        try {
            predicates.urlOrigin = new URL(rawUrl).origin.toLowerCase();
        }
        catch {
            return {
                eligible: false,
                hardBlocked: false,
                reason: 'Browser step URL cannot be parsed into a valid origin.',
            };
        }
        const act = String(args.action || 'click').trim().toLowerCase();
        if (act === 'submit') {
            return {
                eligible: false,
                hardBlocked: true,
                category: 'external_send',
                categoryLabel: 'External Send & Publish',
                reason: 'Form submissions cannot be promoted into a Standing Rule.',
            };
        }
        predicates.actionAllowlist = [act];
        if (typeof args.selector === 'string' && args.selector.trim()) {
            predicates.argPrefix = { selector: args.selector.trim().slice(0, 64) };
        }
        label = `Browser ${act} on ${predicates.urlOrigin}`;
    }
    else if (category === 'sandbox') {
        predicates.language = toolName === 'wasm_run_js' ? 'javascript' : 'python';
        predicates.maxTimeoutMs = Math.max(1000, Math.min(15000, Number(args.timeoutMs || 8000) || 8000));
        label = `Run ${predicates.language === 'javascript' ? 'JS' : 'Python'} in local WASM sandbox`;
    }
    else {
        connectorId = String(pa.serverId || (toolName.startsWith('mcp__') ? toolName.split('__')[1] : '') || '').trim();
        const scopeKeys = ['path', 'folder', 'repo', 'project', 'team_id', 'issue_id', 'database_id', 'parent_page_id', 'page_id', 'channel', 'board_id', 'workspace', 'title'];
        const argEquals = {};
        const argPrefix = {};
        for (const k of scopeKeys) {
            const val = args[k];
            if (typeof val === 'string' && val.trim()) {
                if (k === 'path') {
                    predicates.pathPrefix = val.trim().replace(/^\/+/, '').slice(0, 120);
                }
                else if (k === 'title') {
                    argPrefix.title = val.trim().split(/[:\-\n]/)[0].trim().slice(0, 48);
                }
                else {
                    argEquals[k] = val.trim().slice(0, 96);
                }
                break;
            }
        }
        if (Object.keys(argEquals).length)
            predicates.argEquals = argEquals;
        if (Object.keys(argPrefix).length)
            predicates.argPrefix = argPrefix;
        label = `${pa.serverName || connectorId || 'MCP'} · ${rawToolName}`;
    }
    const candidate = {
        label,
        source: 'promoted_from_hitl',
        category,
        toolName,
        rawToolName,
        connectorId,
        workspaceSlot,
        predicates,
        ttlMode,
        expiresAtMs: computeStandingRuleExpiryMs(ttlMode, nowMs),
    };
    const checked = validateStandingRuleCandidate(candidate, { description: pa.summary || '' });
    if (!checked.ok || !checked.rule) {
        return {
            eligible: false,
            hardBlocked: Boolean(checked.hardBlocked),
            category: checked.category || '',
            reason: checked.error,
        };
    }
    return {
        eligible: true,
        hardBlocked: false,
        ruleDraft: checked.rule,
        scopeSummary: formatStandingRuleScopeSummary(checked.rule),
    };
}
function getNestedValue(obj, key) {
    if (!obj || typeof obj !== 'object')
        return undefined;
    if (Object.prototype.hasOwnProperty.call(obj, key))
        return obj[key];
    const parts = String(key).split('.');
    let cur = obj;
    for (const p of parts) {
        if (!cur || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, p))
            return undefined;
        cur = cur[p];
    }
    return cur;
}
export function doesStandingRuleMatch(rule, { toolName = '', args = {}, connectorId = '', workspaceSlot = '', nowMs = Date.now(), } = {}) {
    if (!rule || rule.enabled === false)
        return false;
    if (Number(rule.expiresAtMs || 0) > 0 && nowMs >= Number(rule.expiresAtMs))
        return false;
    const cleanTool = String(toolName || '').trim();
    if (!cleanTool || cleanTool !== rule.toolName)
        return false;
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const effConnector = String(connectorId || (cleanTool.startsWith('mcp__') ? cleanTool.split('__')[1] : '') || '').trim();
    if (rule.connectorId && effConnector !== rule.connectorId)
        return false;
    const effSlot = String(workspaceSlot || safeArgs.slot || '').trim().toLowerCase();
    if (rule.workspaceSlot && effSlot && effSlot !== rule.workspaceSlot)
        return false;
    if (rule.workspaceSlot && !effSlot)
        return false;
    const p = rule.predicates || {};
    if (p.urlOrigin) {
        const rawUrl = String(safeArgs.url || '').trim();
        if (!rawUrl)
            return false;
        try {
            if (new URL(rawUrl).origin.toLowerCase() !== p.urlOrigin)
                return false;
        }
        catch {
            return false;
        }
    }
    if (Array.isArray(p.allowedDomains) && p.allowedDomains.length) {
        const rawUrl = String(safeArgs.url || '').trim();
        if (!rawUrl)
            return false;
        try {
            const host = new URL(rawUrl).hostname.toLowerCase();
            const hit = p.allowedDomains.some((d) => host === d || host.endsWith(`.${d}`));
            if (!hit)
                return false;
        }
        catch {
            return false;
        }
    }
    if (p.pathPrefix) {
        const rawPath = String(safeArgs.path || safeArgs.filePath || safeArgs.file || '').trim();
        const target = canonicalizeStandingPath(rawPath);
        const pref = canonicalizeStandingPath(p.pathPrefix);
        if (target.invalid || pref.invalid || !target.path || !pref.path)
            return false;
        const targetLower = target.path.toLowerCase();
        const prefLower = pref.path.toLowerCase();
        const covered = prefLower.endsWith('/')
            ? targetLower.startsWith(prefLower) || `${targetLower}/` === prefLower
            : targetLower === prefLower || targetLower.startsWith(`${prefLower}/`);
        if (!covered)
            return false;
    }
    if (Array.isArray(p.actionAllowlist) && p.actionAllowlist.length) {
        const act = String(safeArgs.action || '').trim().toLowerCase();
        if (!act || !p.actionAllowlist.includes(act))
            return false;
    }
    if (p.language) {
        const lang = cleanTool === 'wasm_run_js' ? 'javascript' : cleanTool === 'wasm_run_python' ? 'python' : String(safeArgs.language || '').toLowerCase();
        if (lang !== p.language)
            return false;
    }
    if (Number(p.maxTimeoutMs || 0) > 0) {
        const reqTimeout = Number(safeArgs.timeoutMs || 8000);
        if (!Number.isFinite(reqTimeout) || reqTimeout > Number(p.maxTimeoutMs))
            return false;
    }
    if (p.argEquals && typeof p.argEquals === 'object') {
        for (const [k, expected] of Object.entries(p.argEquals)) {
            const actual = getNestedValue(safeArgs, k);
            if (actual === undefined || String(actual).trim().toLowerCase() !== String(expected).trim().toLowerCase()) {
                return false;
            }
        }
    }
    if (p.argPrefix && typeof p.argPrefix === 'object') {
        for (const [k, prefix] of Object.entries(p.argPrefix)) {
            const actual = getNestedValue(safeArgs, k);
            if (actual === undefined || !String(actual).trim().toLowerCase().startsWith(String(prefix).trim().toLowerCase())) {
                return false;
            }
        }
    }
    return true;
}
/**
 * Evaluate Standing Rules for a tool call that requires write/execution authorization.
 * Precedence:
 *   1. Hard-block classifier (financial, destructive, credential, external_send) -> NEVER auto-approves
 *   2. Turn taint suspension (taintedReasons.length > 0) -> suspends all Standing Rules for this turn
 *   3. Exact scoped Standing Rule predicate match -> auto-approves with audit metadata
 *   4. Otherwise -> falls back to HITL (promotionEligible: true)
 */
export function evaluateStandingRules({ toolName = '', args = {}, connectorId = '', workspaceSlot = '', taintedReasons = [], rules = [], meta = {}, nowMs = Date.now(), } = {}) {
    const cleanTool = String(toolName || '').trim();
    const taintList = Array.isArray(taintedReasons) ? taintedReasons.filter(Boolean) : [];
    const isTainted = taintList.length > 0;
    const hardBlock = classifyHardBlockedAction(cleanTool, args, meta);
    if (hardBlock.hardBlocked) {
        return {
            decision: 'require_hitl',
            matched: false,
            hardBlocked: true,
            hardBlockCategory: hardBlock.category,
            hardBlockCategoryLabel: hardBlock.categoryLabel,
            taintedSuspended: false,
            suspendedRule: null,
            matchedRule: null,
            promotionEligible: false,
            policy: 'standing_rule_hard_block',
            reason: hardBlock.reason,
        };
    }
    const ruleList = Array.isArray(rules) ? rules : [];
    const matchingRule = ruleList.find(r => doesStandingRuleMatch(r, { toolName: cleanTool, args, connectorId, workspaceSlot, nowMs })) || null;
    if (isTainted) {
        return {
            decision: 'require_hitl',
            matched: false,
            hardBlocked: false,
            hardBlockCategory: '',
            hardBlockCategoryLabel: '',
            taintedSuspended: Boolean(matchingRule),
            suspendedRule: matchingRule ? { id: matchingRule.id, label: matchingRule.label } : null,
            matchedRule: null,
            promotionEligible: true,
            policy: matchingRule ? 'standing_rule_taint_suspended' : 'require_hitl',
            reason: matchingRule
                ? `Standing Rule "${matchingRule.label}" paused for this turn because external content was ingested (${taintList[0]}).`
                : '',
        };
    }
    if (matchingRule) {
        return {
            decision: 'auto_approve',
            matched: true,
            hardBlocked: false,
            hardBlockCategory: '',
            hardBlockCategoryLabel: '',
            taintedSuspended: false,
            suspendedRule: null,
            matchedRule: matchingRule,
            promotionEligible: false,
            policy: 'standing_rule_auto_approve',
            reason: `Auto-approved by Standing Rule "${matchingRule.label}".`,
        };
    }
    return {
        decision: 'require_hitl',
        matched: false,
        hardBlocked: false,
        hardBlockCategory: '',
        hardBlockCategoryLabel: '',
        taintedSuspended: false,
        suspendedRule: null,
        matchedRule: null,
        promotionEligible: true,
        policy: 'require_hitl',
        reason: '',
    };
}
export function normalizeStandingRuleAuditLog(rawLog = []) {
    if (!Array.isArray(rawLog))
        return [];
    const out = [];
    for (const item of rawLog) {
        if (!item || typeof item !== 'object')
            continue;
        const norm = {
            id: String(item.id || makeRuleId('sra')).slice(0, 48),
            timestamp: String(item.timestamp || new Date().toISOString()),
            decision: String(item.decision || 'auto_approved'),
            ruleId: String(item.ruleId || '').slice(0, 48),
            ruleLabel: String(item.ruleLabel || '').slice(0, 140),
            toolName: String(item.toolName || '').slice(0, 120),
            summary: String(item.summary || '').slice(0, 220),
            threadId: String(item.threadId || '').slice(0, 64),
            runtime: String(item.runtime || 'express').slice(0, 24),
        };
        if (typeof item.prevHash === 'string' && /^[a-f0-9]{64}$/i.test(item.prevHash)) {
            norm.prevHash = item.prevHash.toLowerCase();
        }
        if (typeof item.entryHash === 'string' && /^[a-f0-9]{64}$/i.test(item.entryHash)) {
            norm.entryHash = item.entryHash.toLowerCase();
        }
        out.push(norm);
    }
    return out.slice(-100);
}
export function appendStandingRuleAuditEntry(rawLog = [], entry = {}, nowMs = Date.now()) {
    const list = normalizeStandingRuleAuditLog(rawLog);
    const last = list.length ? list[list.length - 1] : null;
    const prevHash = last?.entryHash || sha256HexSync('cav-audit-genesis-v1');
    const body = {
        id: String(entry.id || makeRuleId('sra')).slice(0, 48),
        timestamp: String(entry.timestamp || new Date(nowMs).toISOString()),
        decision: ['auto_approved', 'suspended_taint', 'hard_block_enforced'].includes(String(entry.decision || ''))
            ? String(entry.decision)
            : 'auto_approved',
        ruleId: String(entry.ruleId || '').slice(0, 48),
        ruleLabel: String(entry.ruleLabel || '').slice(0, 140),
        toolName: String(entry.toolName || '').slice(0, 120),
        summary: String(entry.summary || '').slice(0, 220),
        threadId: String(entry.threadId || '').slice(0, 64),
        runtime: String(entry.runtime || 'express').slice(0, 24),
    };
    const entryHash = sha256HexSync(canonicalCavJson({ prevHash, body }));
    list.push({
        ...body,
        prevHash,
        entryHash,
    });
    return list.slice(-100);
}
export function summarizeStandingRulesMetrics(rules = [], auditLog = [], nowMs = Date.now()) {
    const list = Array.isArray(rules) ? rules : [];
    const activeCount = list.filter(r => r.enabled !== false && (!r.expiresAtMs || nowMs < r.expiresAtMs)).length;
    const pausedCount = list.filter(r => r.enabled === false).length;
    const dayStart = new Date(nowMs);
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayCutoffMs = dayStart.getTime();
    let autoApprovedToday = 0;
    let taintSuspendedCount = 0;
    for (const item of Array.isArray(auditLog) ? auditLog : []) {
        const ts = Date.parse(item.timestamp || '');
        if (item.decision === 'auto_approved' && Number.isFinite(ts) && ts >= dayCutoffMs) {
            autoApprovedToday += 1;
        }
        else if (item.decision === 'suspended_taint') {
            taintSuspendedCount += 1;
        }
    }
    return {
        totalCount: list.length,
        activeCount,
        pausedCount,
        autoApprovedToday,
        taintSuspendedCount,
        hardBlockedCategoriesCount: HARD_BLOCK_CATEGORIES.length,
    };
}
//# sourceMappingURL=standing-rules.js.map