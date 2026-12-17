/**
 * Bounded Self-Healing Micro-Loops & Schema-First Diagnostics
 * (Self-Healing Agentic Orchestrators, arXiv:2606.01416 & arXiv:2603.13404)
 *
 * Implements a deterministic, token-budgeted finite-state recovery loop
 * (`detect -> classify -> repair -> verify`) inside the tool execution harness:
 *  - Isolates security/policy blocks (CaMeL, Progent, RAC, DLP, HITL) as terminal `blocked`
 *  - Distinguishes auth errors, transient timeouts/429s (read-only retries), malformed args,
 *    and external SaaS / MCP / Shadow-API schema drift
 *  - Repairs malformed arguments deterministically against declared JSON Schema
 *    (JSON string parsing, snake_case<->camelCase aliasing, scalar/array coercion,
 *    case-insensitive enum canonicalization, default backfill, unknown key stripping)
 *  - Caps recovery per-call, per-run, and by token burn budget to eliminate runaway retries
 *  - Emits compact, token-bounded schema-first diagnostic envelopes on exhaustion
 */
export const SELF_HEALING_VERSION = '2606.01416-2603.13404-v1';
export const SELF_HEALING_STATES = [
    'detect',
    'classify',
    'repair',
    'verify',
    'healed',
    'exhausted',
    'blocked',
];
export const FAILURE_CATEGORIES = [
    'security_blocked',
    'malformed_args',
    'schema_drift',
    'transient_timeout',
    'rate_limit',
    'auth_error',
    'non_retryable',
];
export const DEFAULT_MAX_HEAL_ATTEMPTS_PER_CALL = 2;
export const DEFAULT_MAX_HEAL_ATTEMPTS_PER_RUN = 6;
export const DEFAULT_MAX_REPAIR_TOKEN_BUDGET = 1200;
export const DEFAULT_REPAIR_BACKOFF_MS = [120, 350];
export const DEFAULT_CONNECTOR_DRIFT_CIRCUIT_THRESHOLD = 3;
const SECURITY_BLOCK_TEXT_RE = /\b(?:CaMeL\s+Guard|Progent(?:\s+Guard)?|RAC\s+Lineage|DLP\s+Guard|capability\s+(?:gate|data-?flow)|authorization\s+drift|commit\s+verification\s+failed|receipt\s+verification\s+failed|quarantined\s+artifact|denied\s+by\s+(?:user|student|policy|standing\s+rule))\b/i;
const AUTH_ERROR_TEXT_RE = /\b(?:401|403|unauthorized|unauthenticated|invalid_grant|token\s+expired|access\s+token\s+expired|expired\s+credentials|oauth\s+required|re-?authorize)\b/i;
const RATE_LIMIT_TEXT_RE = /\b(?:429|rate[_\s-]?limit(?:ed)?|too\s+many\s+requests|resource_exhausted|quota\s+exceeded|retry[-_\s]?after)\b/i;
const TRANSIENT_TIMEOUT_TEXT_RE = /\b(?:408|502|503|504|timed?\s*out|timeout(?:Error)?|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EPIPE|temporarily\s+unavailable|service\s+unavailable|bad\s+gateway|gateway\s+timeout|upstream\s+(?:hangup|reset)|network\s+error|fetch\s+failed)\b/i;
const SCHEMA_DRIFT_TEXT_RE = /\b(?:schema[_\s-]?drift|shadow[_\s-]?(?:api[_\s-]?)?drift|unknown\s+(?:field|property|key|parameter|argument|column)|unrecognized\s+key|additional\s+propert(?:y|ies)\s+(?:not\s+allowed|forbidden)|unexpected\s+(?:field|property|key)|deprecated\s+(?:field|parameter|endpoint)|field\s+["'`]?[a-zA-Z0-9_.-]+["'`]?\s+does\s+not\s+exist|column\s+["'`]?[a-zA-Z0-9_.-]+["'`]?\s+does\s+not\s+exist|contract\s+mismatch|response\s+schema\s+mismatch)\b/i;
const MALFORMED_ARGS_TEXT_RE = /\b(?:400|422|missing\s+required|required\s+(?:field|property|parameter|argument)|invalid\s+(?:arg(?:ument)?s?|param(?:eter)?s?|type|input|json|enum|format)|expected\s+(?:string|number|integer|boolean|array|object)|validation\s+(?:error|failed)|schema\s+validation|malformed\s+(?:json|args|arguments|request|input)|must\s+be\s+(?:a|an|one\s+of)\b|bad\s+request)\b/i;
export function estimateDiagnosticTokens(input) {
    if (input === null || input === undefined)
        return 0;
    let text = '';
    if (typeof input === 'string') {
        text = input;
    }
    else {
        try {
            text = JSON.stringify(input) || '';
        }
        catch {
            text = String(input);
        }
    }
    if (!text)
        return 0;
    return Math.max(1, Math.ceil(text.length / 4));
}
function normalizeSchemaType(rawType) {
    const t = String(rawType || '').trim().toLowerCase();
    if (!t)
        return '';
    if (t === 'int' || t === 'int32' || t === 'int64')
        return 'integer';
    if (t === 'float' || t === 'double')
        return 'number';
    if (t === 'bool')
        return 'boolean';
    return t;
}
function unwrapParametersSchema(schema) {
    if (!schema || typeof schema !== 'object')
        return null;
    if (schema.parameters && typeof schema.parameters === 'object') {
        return schema.parameters;
    }
    if (schema.inputSchema && typeof schema.inputSchema === 'object') {
        return schema.inputSchema;
    }
    return schema;
}
function normalizePropertyLookupKey(key = '') {
    return String(key || '')
        .trim()
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/[\s-]+/g, '_')
        .toLowerCase()
        .replace(/_+/g, '');
}
function stableArgsEqual(a, b) {
    try {
        return JSON.stringify(a) === JSON.stringify(b);
    }
    catch {
        return false;
    }
}
export function isToolFailureResult(result, error) {
    if (error)
        return true;
    if (!result || typeof result !== 'object')
        return false;
    if (result.paused === true)
        return false;
    if (result.denied ||
        result.blockedByDlp ||
        result.dlpBlocked ||
        result.progentBlocked ||
        result.racBlocked ||
        result.unconditionalBlock ||
        result.authExpired ||
        result.takeoverRequired ||
        result.isError === true ||
        result.ok === false) {
        return true;
    }
    if (typeof result.error === 'string' && result.error.trim().length > 0) {
        return true;
    }
    if (result.error && typeof result.error === 'object') {
        return true;
    }
    return false;
}
export function extractErrorTextFromResult(result, error) {
    const candidates = [];
    if (error) {
        if (typeof error === 'string')
            candidates.push(error);
        else if (typeof error?.message === 'string')
            candidates.push(error.message);
        else
            candidates.push(String(error));
    }
    if (result && typeof result === 'object') {
        if (typeof result.error === 'string')
            candidates.push(result.error);
        else if (typeof result.error?.message === 'string')
            candidates.push(result.error.message);
        if (typeof result.reason === 'string')
            candidates.push(result.reason);
        if (typeof result.message === 'string')
            candidates.push(result.message);
        if (Array.isArray(result.content)) {
            for (const blk of result.content) {
                if (blk?.type === 'text' && typeof blk.text === 'string') {
                    candidates.push(blk.text);
                }
            }
        }
        else if (typeof result.content === 'string' && result.ok === false) {
            candidates.push(result.content);
        }
    }
    return candidates
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join(' | ')
        .slice(0, 1200);
}
function extractMentionedKeysFromErrorText(errText = '') {
    const unknownSet = new Set();
    const missingSet = new Set();
    const text = String(errText || '');
    const unknownPatterns = [
        /(?:unknown|unexpected|unrecognized|deprecated|invalid)\s+(?:field|property|key|parameter|argument)s?[:\s]+["'`]?([a-zA-Z0-9_.-]{1,64})["'`]?/gi,
        /additional\s+propert(?:y|ies)[^a-zA-Z0-9_.-]*["'`]([a-zA-Z0-9_.-]{1,64})["'`]/gi,
        /field\s+["'`]([a-zA-Z0-9_.-]{1,64})["'`]\s+does\s+not\s+exist/gi,
    ];
    for (const re of unknownPatterns) {
        let m;
        while ((m = re.exec(text)) !== null) {
            if (m[1])
                unknownSet.add(m[1]);
        }
    }
    const missingPatterns = [
        /missing\s+required\s+(?:field|property|parameter|argument)?s?[:\s]+["'`]?([a-zA-Z0-9_.-]{1,64})["'`]?/gi,
        /["'`]([a-zA-Z0-9_.-]{1,64})["'`]\s+(?:is|are)\s+required\b/gi,
    ];
    for (const re of missingPatterns) {
        let m;
        while ((m = re.exec(text)) !== null) {
            if (m[1])
                missingSet.add(m[1]);
        }
    }
    return {
        unknownKeys: Array.from(unknownSet).slice(0, 12),
        missingFields: Array.from(missingSet).slice(0, 12),
    };
}
export function inspectArgsAgainstSchema(args, rawSchema) {
    const schema = unwrapParametersSchema(rawSchema);
    const stringifiedArgs = typeof args === 'string';
    let parsedObj = {};
    if (stringifiedArgs) {
        try {
            const p = JSON.parse(args);
            if (p && typeof p === 'object' && !Array.isArray(p))
                parsedObj = p;
        }
        catch {
            // keep empty
        }
    }
    else if (args && typeof args === 'object' && !Array.isArray(args)) {
        parsedObj = args;
    }
    const details = {
        missingRequired: [],
        typeMismatches: [],
        unknownKeys: [],
        aliasCandidates: [],
        enumViolations: [],
        stringifiedArgs,
    };
    if (!schema || typeof schema !== 'object')
        return details;
    const props = schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)
        ? schema.properties
        : {};
    const propKeys = Object.keys(props);
    const normToProp = new Map();
    const ambiguousNorms = new Set();
    for (const pk of propKeys) {
        const nk = normalizePropertyLookupKey(pk);
        if (!nk)
            continue;
        if (normToProp.has(nk) && normToProp.get(nk) !== pk) {
            ambiguousNorms.add(nk);
        }
        else {
            normToProp.set(nk, pk);
        }
    }
    const reqKeys = Array.isArray(schema.required) ? schema.required.map((k) => String(k || '').trim()).filter(Boolean) : [];
    for (const rk of reqKeys) {
        const val = parsedObj[rk];
        if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
            const normRk = normalizePropertyLookupKey(rk);
            const hasAlias = Object.keys(parsedObj).some((ak) => ak !== rk && !ambiguousNorms.has(normRk) && normalizePropertyLookupKey(ak) === normRk);
            if (!hasAlias) {
                details.missingRequired.push(rk);
            }
        }
    }
    for (const [k, v] of Object.entries(parsedObj)) {
        if (!(k in props)) {
            const nk = normalizePropertyLookupKey(k);
            const mapped = nk && !ambiguousNorms.has(nk) ? normToProp.get(nk) : undefined;
            if (mapped) {
                details.aliasCandidates.push({ from: k, to: mapped });
            }
            else if (propKeys.length > 0) {
                details.unknownKeys.push(k);
            }
            continue;
        }
        const spec = props[k] || {};
        const expectedType = normalizeSchemaType(spec.type);
        if (expectedType && v !== undefined && v !== null) {
            const actualType = Array.isArray(v) ? 'array' : typeof v;
            if (expectedType === 'integer') {
                if (typeof v !== 'number' || !Number.isInteger(v)) {
                    details.typeMismatches.push({ field: k, expected: 'integer', actual: actualType });
                }
            }
            else if (expectedType === 'number') {
                if (typeof v !== 'number' || !Number.isFinite(v)) {
                    details.typeMismatches.push({ field: k, expected: 'number', actual: actualType });
                }
            }
            else if (expectedType === 'boolean') {
                if (typeof v !== 'boolean') {
                    details.typeMismatches.push({ field: k, expected: 'boolean', actual: actualType });
                }
            }
            else if (expectedType === 'array') {
                if (!Array.isArray(v)) {
                    details.typeMismatches.push({ field: k, expected: 'array', actual: actualType });
                }
            }
            else if (expectedType === 'object') {
                if (typeof v !== 'object' || Array.isArray(v)) {
                    details.typeMismatches.push({ field: k, expected: 'object', actual: actualType });
                }
            }
            else if (expectedType === 'string') {
                if (typeof v !== 'string') {
                    details.typeMismatches.push({ field: k, expected: 'string', actual: actualType });
                }
            }
        }
        if (Array.isArray(spec.enum) && spec.enum.length > 0 && v !== undefined && v !== null) {
            if (!spec.enum.includes(v)) {
                details.enumViolations.push({ field: k, allowed: spec.enum.slice(0, 12), actual: v });
            }
        }
    }
    return details;
}
export function classifyToolFailureDiagnostic({ toolName = '', args = {}, result = null, error = null, schema = null, accessLevel = 'read', httpStatus = 0, } = {}) {
    const cleanName = String(toolName || '').trim();
    const cleanAccess = accessLevel === 'write' ? 'write' : 'read';
    const errText = extractErrorTextFromResult(result, error);
    const status = Number(httpStatus || result?.status || result?.httpStatus || error?.status || error?.statusCode || 0) || 0;
    const schemaIssues = inspectArgsAgainstSchema(args, schema);
    const mentioned = extractMentionedKeysFromErrorText(errText);
    const code = String(result?.code || error?.code || '').trim().toLowerCase();
    // 1. Security / policy blocks are ALWAYS terminal (`blocked`) and NEVER healed/bypassed.
    const isSecurityBlocked = Boolean(result?.denied ||
        result?.blockedByDlp ||
        result?.dlpBlocked ||
        result?.progentBlocked ||
        result?.racBlocked ||
        result?.unconditionalBlock ||
        result?.policyBlocked ||
        result?.approvalRequired ||
        result?.requiresApproval ||
        result?.takeoverRequired ||
        code === 'receipt_verification_failed' ||
        SECURITY_BLOCK_TEXT_RE.test(errText));
    if (isSecurityBlocked) {
        return {
            toolName: cleanName,
            category: 'security_blocked',
            healable: false,
            terminalState: 'blocked',
            reason: 'security_policy_or_hitl_block',
            httpStatus: status,
            accessLevel: cleanAccess,
            unknownKeys: [],
            missingFields: [],
            schemaIssues,
            compactError: errText.slice(0, 260) || 'Blocked by security policy or HITL gate.',
        };
    }
    // 2. Authentication / credential expiration requires user re-auth, not retries.
    const isAuthError = Boolean(result?.authExpired || status === 401 || status === 403 || AUTH_ERROR_TEXT_RE.test(errText));
    if (isAuthError) {
        return {
            toolName: cleanName,
            category: 'auth_error',
            healable: false,
            terminalState: 'exhausted',
            reason: 'authentication_or_permission_required',
            httpStatus: status,
            accessLevel: cleanAccess,
            unknownKeys: [],
            missingFields: [],
            schemaIssues,
            compactError: errText.slice(0, 260) || 'Authentication expired or forbidden.',
        };
    }
    // 3. Rate limit (HTTP 429) — bounded backoff retry for read-only calls only.
    if (status === 429 || code === 'rate_limit' || RATE_LIMIT_TEXT_RE.test(errText)) {
        return {
            toolName: cleanName,
            category: 'rate_limit',
            healable: cleanAccess === 'read',
            terminalState: cleanAccess === 'read' ? 'repair' : 'exhausted',
            reason: cleanAccess === 'read' ? 'transient_rate_limit_read_only' : 'rate_limit_write_guard',
            httpStatus: status || 429,
            accessLevel: cleanAccess,
            unknownKeys: [],
            missingFields: [],
            schemaIssues,
            compactError: errText.slice(0, 260) || 'Upstream rate limit encountered.',
        };
    }
    // 4. Transient network / timeout / 5xx — bounded backoff retry for read-only calls only.
    if (status === 408 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        error?.name === 'TimeoutError' ||
        code === 'transient_timeout' ||
        TRANSIENT_TIMEOUT_TEXT_RE.test(errText)) {
        return {
            toolName: cleanName,
            category: 'transient_timeout',
            healable: cleanAccess === 'read',
            terminalState: cleanAccess === 'read' ? 'repair' : 'exhausted',
            reason: cleanAccess === 'read' ? 'transient_timeout_read_only' : 'transient_timeout_write_guard',
            httpStatus: status,
            accessLevel: cleanAccess,
            unknownKeys: [],
            missingFields: [],
            schemaIssues,
            compactError: errText.slice(0, 260) || 'Transient tool timeout or upstream error.',
        };
    }
    // 5. External SaaS / MCP / Shadow-API schema drift.
    if (result?.schemaDrift === true ||
        code === 'schema_drift' ||
        code === 'schema_mismatch' ||
        SCHEMA_DRIFT_TEXT_RE.test(errText)) {
        return {
            toolName: cleanName,
            category: 'schema_drift',
            healable: true,
            terminalState: 'repair',
            reason: 'external_schema_drift_detected',
            httpStatus: status,
            accessLevel: cleanAccess,
            unknownKeys: Array.from(new Set([...mentioned.unknownKeys, ...schemaIssues.unknownKeys])).slice(0, 12),
            missingFields: Array.from(new Set([...mentioned.missingFields, ...schemaIssues.missingRequired])).slice(0, 12),
            schemaIssues,
            compactError: errText.slice(0, 260) || 'External tool schema drift detected.',
        };
    }
    // 6. Malformed or coercible arguments (against schema OR validation error response).
    const hasSchemaMismatch = schemaIssues.stringifiedArgs ||
        schemaIssues.missingRequired.length > 0 ||
        schemaIssues.typeMismatches.length > 0 ||
        schemaIssues.aliasCandidates.length > 0 ||
        schemaIssues.enumViolations.length > 0;
    if (hasSchemaMismatch || status === 400 || status === 422 || MALFORMED_ARGS_TEXT_RE.test(errText)) {
        return {
            toolName: cleanName,
            category: 'malformed_args',
            healable: true,
            terminalState: 'repair',
            reason: hasSchemaMismatch ? 'schema_validation_mismatch' : 'tool_argument_validation_error',
            httpStatus: status,
            accessLevel: cleanAccess,
            unknownKeys: Array.from(new Set([...mentioned.unknownKeys, ...schemaIssues.unknownKeys])).slice(0, 12),
            missingFields: Array.from(new Set([...mentioned.missingFields, ...schemaIssues.missingRequired])).slice(0, 12),
            schemaIssues,
            compactError: errText.slice(0, 260) || 'Malformed or invalid tool arguments.',
        };
    }
    // 7. Non-retryable domain/runtime failure.
    return {
        toolName: cleanName,
        category: 'non_retryable',
        healable: false,
        terminalState: 'exhausted',
        reason: 'non_retryable_tool_failure',
        httpStatus: status,
        accessLevel: cleanAccess,
        unknownKeys: mentioned.unknownKeys,
        missingFields: mentioned.missingFields,
        schemaIssues,
        compactError: errText.slice(0, 260) || 'Tool call failed.',
    };
}
function coerceValueForProperty(rawVal, propSpec) {
    const expectedType = normalizeSchemaType(propSpec?.type);
    let val = rawVal;
    let note = '';
    if (val === undefined || val === null) {
        return { ok: true, value: val };
    }
    if (expectedType === 'integer') {
        if (typeof val === 'number') {
            if (Number.isInteger(val))
                return { ok: true, value: val };
            if (Number.isFinite(val))
                return { ok: true, value: Math.round(val), note: 'rounded_to_integer' };
        }
        else if (typeof val === 'string' && /^-?\d+(?:\.0+)?$/.test(val.trim())) {
            const n = Number.parseInt(val.trim(), 10);
            if (Number.isSafeInteger(n))
                return { ok: true, value: n, note: 'coerced_string_to_integer' };
        }
        return { ok: false, value: val };
    }
    if (expectedType === 'number') {
        if (typeof val === 'number' && Number.isFinite(val)) {
            return { ok: true, value: val };
        }
        if (typeof val === 'string' && val.trim() !== '') {
            const n = Number(val.trim());
            if (Number.isFinite(n))
                return { ok: true, value: n, note: 'coerced_string_to_number' };
        }
        return { ok: false, value: val };
    }
    if (expectedType === 'boolean') {
        if (typeof val === 'boolean')
            return { ok: true, value: val };
        if (typeof val === 'string') {
            const low = val.trim().toLowerCase();
            if (low === 'true' || low === '1' || low === 'yes') {
                return { ok: true, value: true, note: 'coerced_string_to_boolean' };
            }
            if (low === 'false' || low === '0' || low === 'no') {
                return { ok: true, value: false, note: 'coerced_string_to_boolean' };
            }
        }
        else if (val === 1 || val === 0) {
            return { ok: true, value: Boolean(val), note: 'coerced_num_to_boolean' };
        }
        return { ok: false, value: val };
    }
    if (expectedType === 'array') {
        if (Array.isArray(val))
            return { ok: true, value: val };
        if (typeof val === 'string') {
            const s = val.trim();
            if (s.startsWith('[') && s.endsWith(']')) {
                try {
                    const parsed = JSON.parse(s);
                    if (Array.isArray(parsed))
                        return { ok: true, value: parsed, note: 'parsed_json_array' };
                }
                catch { }
            }
            if (s) {
                const itemType = normalizeSchemaType(propSpec?.items?.type || 'string');
                if (itemType === 'string') {
                    const items = s.includes(',') ? s.split(',').map((x) => x.trim()).filter(Boolean) : [s];
                    return { ok: true, value: items, note: 'wrapped_string_as_array' };
                }
            }
        }
        return { ok: false, value: val };
    }
    if (expectedType === 'object') {
        if (typeof val === 'object' && !Array.isArray(val))
            return { ok: true, value: val };
        if (typeof val === 'string') {
            const s = val.trim();
            if (s.startsWith('{') && s.endsWith('}')) {
                try {
                    const parsed = JSON.parse(s);
                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                        return { ok: true, value: parsed, note: 'parsed_json_object' };
                    }
                }
                catch { }
            }
        }
        return { ok: false, value: val };
    }
    if (expectedType === 'string') {
        if (typeof val === 'string') {
            // Enum case-insensitive canonicalization below
        }
        else if (typeof val === 'number' || typeof val === 'boolean') {
            val = String(val);
            note = 'coerced_scalar_to_string';
        }
        else {
            return { ok: false, value: val };
        }
    }
    // Enum canonicalization
    if (Array.isArray(propSpec?.enum) && propSpec.enum.length > 0 && !propSpec.enum.includes(val)) {
        const valLow = String(val).trim().toLowerCase();
        const match = propSpec.enum.find((cand) => String(cand).trim().toLowerCase() === valLow);
        if (match !== undefined) {
            return { ok: true, value: match, note: note ? `${note}+enum_case` : 'canonicalized_enum_case' };
        }
        return { ok: false, value: val };
    }
    return { ok: true, value: val, ...(note ? { note } : {}) };
}
/**
 * Deterministically repair tool arguments against a JSON Schema / Gemini function declaration.
 */
export function repairToolArgumentsFromSchema({ toolName = '', args = {}, schema = null, diagnostic = null, allowStripUnknown = false, } = {}) {
    const cleanToolName = String(toolName || '').trim();
    const unwrapped = unwrapParametersSchema(schema);
    const changes = [];
    let working = {};
    if (typeof args === 'string') {
        try {
            const parsed = JSON.parse(args);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                working = { ...parsed };
                changes.push('parsed_stringified_json_args');
            }
        }
        catch {
            working = {};
        }
    }
    else if (args && typeof args === 'object' && !Array.isArray(args)) {
        working = { ...args };
    }
    const origObj = args && typeof args === 'object' && !Array.isArray(args)
        ? args
        : {};
    if (!unwrapped || typeof unwrapped !== 'object') {
        // Even without a schema object, if diagnostic explicitly names unknown drifted keys, strip them if requested
        if (allowStripUnknown && Array.isArray(diagnostic?.unknownKeys) && diagnostic.unknownKeys.length > 0) {
            for (const uk of diagnostic.unknownKeys) {
                if (uk in working) {
                    delete working[uk];
                    changes.push(`stripped_drifted_key:${uk}`);
                }
            }
        }
        const changed = !stableArgsEqual(origObj, working) || typeof args === 'string';
        return {
            toolName: cleanToolName,
            repaired: changes.length > 0 && changed,
            argsChanged: changed,
            args: working,
            changes,
            missingRequired: [],
            typeMismatches: [],
            unknownKeys: [],
            enumViolations: [],
            valid: true,
        };
    }
    const props = unwrapped.properties && typeof unwrapped.properties === 'object' && !Array.isArray(unwrapped.properties)
        ? unwrapped.properties
        : {};
    const propKeys = Object.keys(props);
    const normToProp = new Map();
    const ambiguousNorms = new Set();
    for (const pk of propKeys) {
        const nk = normalizePropertyLookupKey(pk);
        if (!nk)
            continue;
        if (normToProp.has(nk) && normToProp.get(nk) !== pk) {
            ambiguousNorms.add(nk);
        }
        else {
            normToProp.set(nk, pk);
        }
    }
    // Step 1: Remap snake_case / camelCase / case-drifted alias keys
    for (const key of Object.keys(working)) {
        if (key in props)
            continue;
        const nk = normalizePropertyLookupKey(key);
        const canonicalKey = nk && !ambiguousNorms.has(nk) ? normToProp.get(nk) : undefined;
        if (canonicalKey && !(canonicalKey in working)) {
            working[canonicalKey] = working[key];
            delete working[key];
            changes.push(`aliased:${key}->${canonicalKey}`);
        }
    }
    // Step 2: Strip unknown keys on schema_drift or explicit additionalProperties: false
    const explicitlyFlaggedUnknown = new Set(Array.isArray(diagnostic?.unknownKeys) ? diagnostic.unknownKeys : []);
    const shouldStripAllUnknown = Boolean(allowStripUnknown ||
        unwrapped.additionalProperties === false ||
        diagnostic?.category === 'schema_drift');
    if (propKeys.length > 0) {
        for (const key of Object.keys(working)) {
            if (key in props)
                continue;
            if (shouldStripAllUnknown || explicitlyFlaggedUnknown.has(key)) {
                delete working[key];
                changes.push(`stripped_unknown:${key}`);
            }
        }
    }
    else if (explicitlyFlaggedUnknown.size > 0 && allowStripUnknown) {
        for (const key of Object.keys(working)) {
            if (explicitlyFlaggedUnknown.has(key)) {
                delete working[key];
                changes.push(`stripped_drifted_key:${key}`);
            }
        }
    }
    // Step 3: Coerce scalar / array / object / enum values against schema properties
    for (const key of Object.keys(working)) {
        if (!(key in props))
            continue;
        const coerced = coerceValueForProperty(working[key], props[key]);
        if (coerced.ok && coerced.note) {
            working[key] = coerced.value;
            changes.push(`${key}:${coerced.note}`);
        }
    }
    // Step 4: Backfill defaults for missing required fields when schema defines default or singleton enum
    const reqKeys = Array.isArray(unwrapped.required)
        ? unwrapped.required.map((k) => String(k || '').trim()).filter(Boolean)
        : [];
    for (const rk of reqKeys) {
        const val = working[rk];
        if (val !== undefined && val !== null && (typeof val !== 'string' || val.trim() !== '')) {
            continue;
        }
        const spec = props[rk];
        if (!spec || typeof spec !== 'object')
            continue;
        if (spec.default !== undefined) {
            working[rk] = spec.default;
            changes.push(`backfilled_default:${rk}`);
        }
        else if (Array.isArray(spec.enum) && spec.enum.length === 1) {
            working[rk] = spec.enum[0];
            changes.push(`backfilled_singleton_enum:${rk}`);
        }
    }
    const postCheck = inspectArgsAgainstSchema(working, unwrapped);
    const valid = postCheck.missingRequired.length === 0 &&
        postCheck.typeMismatches.length === 0 &&
        postCheck.enumViolations.length === 0;
    const argsChanged = typeof args === 'string' || !stableArgsEqual(origObj, working);
    return {
        toolName: cleanToolName,
        repaired: argsChanged && valid,
        argsChanged,
        args: working,
        changes,
        missingRequired: postCheck.missingRequired,
        typeMismatches: postCheck.typeMismatches,
        unknownKeys: postCheck.unknownKeys,
        enumViolations: postCheck.enumViolations,
        valid,
    };
}
/**
 * Build a compact, token-bounded schema-first diagnostic envelope returned to the planner
 * or emitted in telemetry/traces without flooding prompt context.
 */
export function buildSchemaFirstDiagnosticEnvelope({ toolName = '', args = {}, schema = null, diagnostic, repairResult = null, attempts = 0, state = 'exhausted', budgetRemainingTokens = 0, connectorId = '', }) {
    const unwrapped = unwrapParametersSchema(schema);
    const props = unwrapped?.properties && typeof unwrapped.properties === 'object' && !Array.isArray(unwrapped.properties)
        ? unwrapped.properties
        : {};
    const expectedProperties = Object.entries(props)
        .slice(0, 12)
        .map(([k, spec]) => ({
        name: k,
        type: normalizeSchemaType(spec?.type) || 'any',
        required: Array.isArray(unwrapped?.required) ? unwrapped.required.includes(k) : false,
        ...(Array.isArray(spec?.enum) && spec.enum.length > 0 ? { enum: spec.enum.slice(0, 6) } : {}),
    }));
    const missingRequired = repairResult?.missingRequired?.length
        ? repairResult.missingRequired
        : diagnostic.missingFields;
    const invalidTypes = repairResult?.typeMismatches || diagnostic.schemaIssues?.typeMismatches || [];
    const enumViolations = repairResult?.enumViolations || diagnostic.schemaIssues?.enumViolations || [];
    const unknownKeys = Array.from(new Set([
        ...(diagnostic.unknownKeys || []),
        ...(repairResult?.unknownKeys || []),
        ...(diagnostic.schemaIssues?.unknownKeys || []),
    ])).slice(0, 8);
    let nextActionHint = 'Review error details and choose an alternative approach.';
    if (diagnostic.category === 'security_blocked') {
        nextActionHint = 'Blocked by security policy or approval gate; do not retry with mutated parameters.';
    }
    else if (diagnostic.category === 'auth_error') {
        nextActionHint = 'Credentials expired or missing permissions; ask the user to reconnect or re-authorize.';
    }
    else if (diagnostic.category === 'schema_drift') {
        nextActionHint = unknownKeys.length
            ? `External connector schema drifted (unexpected keys: ${unknownKeys.join(', ')}). Re-inspect tool declaration or fall back.`
            : 'External connector schema drifted; re-discover updated tool schema or switch fallback.';
    }
    else if (missingRequired.length > 0) {
        nextActionHint = `Supply missing required parameter(s): ${missingRequired.join(', ')}.`;
    }
    else if (invalidTypes.length > 0) {
        nextActionHint = `Fix parameter type(s): ${invalidTypes.map((m) => `${m.field} (${m.expected})`).join(', ')}.`;
    }
    else if (enumViolations.length > 0) {
        nextActionHint = `Use valid enum value for: ${enumViolations.map((e) => `${e.field}=[${e.allowed.join('|')}]`).join(', ')}.`;
    }
    else if (diagnostic.category === 'transient_timeout' || diagnostic.category === 'rate_limit') {
        nextActionHint =
            diagnostic.accessLevel === 'write'
                ? 'Write action timed out or was rate-limited; verify external state before retrying.'
                : 'Upstream timed out or rate-limited after bounded retries; try another source or inform the user.';
    }
    return {
        version: SELF_HEALING_VERSION,
        state,
        toolName: String(toolName || diagnostic.toolName || ''),
        ...(connectorId ? { connectorId } : {}),
        category: diagnostic.category,
        attempts: Math.max(0, Math.round(Number(attempts) || 0)),
        budgetRemainingTokens: Math.max(0, Math.round(Number(budgetRemainingTokens) || 0)),
        missingRequired: missingRequired.slice(0, 8),
        invalidTypes: invalidTypes.slice(0, 8),
        enumViolations: enumViolations.slice(0, 6),
        unknownKeys,
        expectedProperties,
        providedKeys: args && typeof args === 'object' && !Array.isArray(args) ? Object.keys(args).slice(0, 12) : [],
        repairChanges: Array.isArray(repairResult?.changes) ? repairResult.changes.slice(0, 8) : [],
        compactError: String(diagnostic.compactError || '').slice(0, 220),
        nextActionHint: nextActionHint.slice(0, 240),
    };
}
export function normalizeSelfHealingState(rawState = null, { maxAttemptsPerCall = DEFAULT_MAX_HEAL_ATTEMPTS_PER_CALL, maxAttemptsPerRun = DEFAULT_MAX_HEAL_ATTEMPTS_PER_RUN, maxRepairTokenBudget = DEFAULT_MAX_REPAIR_TOKEN_BUDGET, } = {}) {
    const src = rawState && typeof rawState === 'object' ? rawState : {};
    const clampedPerCall = Math.max(0, Math.min(5, Math.round(Number(src.maxAttemptsPerCall ?? maxAttemptsPerCall) || DEFAULT_MAX_HEAL_ATTEMPTS_PER_CALL)));
    const clampedPerRun = Math.max(0, Math.min(24, Math.round(Number(src.maxAttemptsPerRun ?? maxAttemptsPerRun) || DEFAULT_MAX_HEAL_ATTEMPTS_PER_RUN)));
    const clampedTokenBudget = Math.max(0, Math.min(16_000, Math.round(Number(src.maxRepairTokenBudget ?? maxRepairTokenBudget) || DEFAULT_MAX_REPAIR_TOKEN_BUDGET)));
    const cleanAttemptsMap = {};
    if (src.attemptsByCallKey && typeof src.attemptsByCallKey === 'object') {
        for (const [k, v] of Object.entries(src.attemptsByCallKey).slice(-48)) {
            if (k)
                cleanAttemptsMap[String(k).slice(0, 120)] = Math.max(0, Math.round(Number(v) || 0));
        }
    }
    const cleanDriftMap = {};
    if (src.driftByConnector && typeof src.driftByConnector === 'object') {
        for (const [k, v] of Object.entries(src.driftByConnector).slice(-32)) {
            if (k)
                cleanDriftMap[String(k).slice(0, 64)] = Math.max(0, Math.round(Number(v) || 0));
        }
    }
    const circuitBrokenConnectors = Array.isArray(src.circuitBrokenConnectors)
        ? Array.from(new Set(src.circuitBrokenConnectors.map((c) => String(c || '').trim()).filter(Boolean))).slice(0, 24)
        : [];
    const s = src.stats && typeof src.stats === 'object' ? src.stats : {};
    const repairTokensBurned = Math.max(0, Math.round(Number(src.repairTokensBurned ?? s.repairTokensBurned ?? 0) || 0));
    return {
        version: SELF_HEALING_VERSION,
        maxAttemptsPerCall: clampedPerCall,
        maxAttemptsPerRun: clampedPerRun,
        maxRepairTokenBudget: clampedTokenBudget,
        repairTokensBurned,
        runAttempts: Math.max(0, Math.round(Number(src.runAttempts) || 0)),
        attemptsByCallKey: cleanAttemptsMap,
        driftByConnector: cleanDriftMap,
        circuitBrokenConnectors,
        recentEvents: Array.isArray(src.recentEvents) ? src.recentEvents.slice(-24).map((e) => ({ ...e })) : [],
        stats: {
            detectedCount: Math.max(0, Math.round(Number(s.detectedCount) || 0)),
            healedCount: Math.max(0, Math.round(Number(s.healedCount) || 0)),
            argRepairsCount: Math.max(0, Math.round(Number(s.argRepairsCount) || 0)),
            schemaDriftRepairsCount: Math.max(0, Math.round(Number(s.schemaDriftRepairsCount) || 0)),
            transientRetriesCount: Math.max(0, Math.round(Number(s.transientRetriesCount) || 0)),
            exhaustedCount: Math.max(0, Math.round(Number(s.exhaustedCount) || 0)),
            securityBlockedCount: Math.max(0, Math.round(Number(s.securityBlockedCount) || 0)),
            circuitBrokenCount: Math.max(0, Math.round(Number(s.circuitBrokenCount) || 0)),
            repairTokensBurned,
            replanningAvoidedCount: Math.max(0, Math.round(Number(s.replanningAvoidedCount) || 0)),
        },
    };
}
export function createSelfHealingController({ maxAttemptsPerCall = DEFAULT_MAX_HEAL_ATTEMPTS_PER_CALL, maxAttemptsPerRun = DEFAULT_MAX_HEAL_ATTEMPTS_PER_RUN, maxRepairTokenBudget = DEFAULT_MAX_REPAIR_TOKEN_BUDGET, backoffMs = DEFAULT_REPAIR_BACKOFF_MS, connectorDriftCircuitThreshold = DEFAULT_CONNECTOR_DRIFT_CIRCUIT_THRESHOLD, initialState = null, } = {}) {
    const state = normalizeSelfHealingState(initialState, {
        maxAttemptsPerCall,
        maxAttemptsPerRun,
        maxRepairTokenBudget,
    });
    const backoffs = Array.isArray(backoffMs) && backoffMs.length > 0
        ? backoffMs.map((ms) => Math.max(0, Math.min(5000, Math.round(Number(ms) || 0))))
        : [...DEFAULT_REPAIR_BACKOFF_MS];
    const driftThreshold = Math.max(1, Math.min(10, Math.round(Number(connectorDriftCircuitThreshold) || DEFAULT_CONNECTOR_DRIFT_CIRCUIT_THRESHOLD)));
    const pushEvent = (evt) => {
        state.recentEvents.push({
            ts: Date.now(),
            ...evt,
        });
        if (state.recentEvents.length > 24) {
            state.recentEvents.splice(0, state.recentEvents.length - 24);
        }
    };
    const canAttemptHeal = ({ callKey, connectorId = '', category, estimatedTokens = 0, }) => {
        const budgetRemaining = Math.max(0, state.maxRepairTokenBudget - state.repairTokensBurned);
        const cleanKey = String(callKey || 'call').slice(0, 120);
        const priorForCall = state.attemptsByCallKey[cleanKey] || 0;
        if (category === 'security_blocked') {
            return {
                allowed: false,
                reason: 'security_blocked',
                state: 'blocked',
                attemptIndex: priorForCall,
                delayMs: 0,
                budgetRemainingTokens: budgetRemaining,
            };
        }
        if (category === 'auth_error' || category === 'non_retryable') {
            return {
                allowed: false,
                reason: category,
                state: 'exhausted',
                attemptIndex: priorForCall,
                delayMs: 0,
                budgetRemainingTokens: budgetRemaining,
            };
        }
        if (connectorId && state.circuitBrokenConnectors.includes(connectorId)) {
            return {
                allowed: false,
                reason: 'connector_circuit_open',
                state: 'exhausted',
                attemptIndex: priorForCall,
                delayMs: 0,
                budgetRemainingTokens: budgetRemaining,
            };
        }
        if (priorForCall >= state.maxAttemptsPerCall) {
            return {
                allowed: false,
                reason: 'max_attempts_per_call_reached',
                state: 'exhausted',
                attemptIndex: priorForCall,
                delayMs: 0,
                budgetRemainingTokens: budgetRemaining,
            };
        }
        if (state.runAttempts >= state.maxAttemptsPerRun) {
            return {
                allowed: false,
                reason: 'max_attempts_per_run_reached',
                state: 'exhausted',
                attemptIndex: priorForCall,
                delayMs: 0,
                budgetRemainingTokens: budgetRemaining,
            };
        }
        const needed = Math.max(0, Math.round(Number(estimatedTokens) || 0));
        if (state.repairTokensBurned + needed > state.maxRepairTokenBudget) {
            return {
                allowed: false,
                reason: 'repair_token_budget_exhausted',
                state: 'exhausted',
                attemptIndex: priorForCall,
                delayMs: 0,
                budgetRemainingTokens: budgetRemaining,
            };
        }
        const isBackoffCat = category === 'transient_timeout' || category === 'rate_limit';
        const delayMs = isBackoffCat ? backoffs[Math.min(priorForCall, backoffs.length - 1)] : 0;
        return {
            allowed: true,
            reason: 'ok',
            state: 'repair',
            attemptIndex: priorForCall + 1,
            delayMs,
            budgetRemainingTokens: budgetRemaining,
        };
    };
    const recordDetected = ({ toolName, callKey, connectorId = '', category, round = 0, compactError = '', }) => {
        state.stats.detectedCount += 1;
        if (category === 'security_blocked') {
            state.stats.securityBlockedCount += 1;
        }
        pushEvent({
            state: category === 'security_blocked' ? 'blocked' : 'detect',
            toolName,
            callKey,
            ...(connectorId ? { connectorId } : {}),
            category,
            round,
            compactError: String(compactError || '').slice(0, 140),
        });
    };
    const recordHealAttempt = ({ toolName, callKey, connectorId = '', category, round = 0, repairChanges = [], tokensUsed = 0, schemaRefreshed = false, verifiedOk = false, }) => {
        const cleanKey = String(callKey || 'call').slice(0, 120);
        state.runAttempts += 1;
        state.attemptsByCallKey[cleanKey] = (state.attemptsByCallKey[cleanKey] || 0) + 1;
        const burn = Math.max(0, Math.round(Number(tokensUsed) || 0));
        state.repairTokensBurned += burn;
        state.stats.repairTokensBurned = state.repairTokensBurned;
        if (category === 'malformed_args') {
            state.stats.argRepairsCount += 1;
        }
        else if (category === 'schema_drift') {
            state.stats.schemaDriftRepairsCount += 1;
        }
        else if (category === 'transient_timeout' || category === 'rate_limit') {
            state.stats.transientRetriesCount += 1;
        }
        if (verifiedOk) {
            state.stats.healedCount += 1;
            state.stats.replanningAvoidedCount += 1;
            if (connectorId && state.driftByConnector[connectorId]) {
                state.driftByConnector[connectorId] = 0;
            }
        }
        pushEvent({
            state: verifiedOk ? 'healed' : 'verify',
            toolName,
            callKey: cleanKey,
            ...(connectorId ? { connectorId } : {}),
            category,
            round,
            attempt: state.attemptsByCallKey[cleanKey],
            schemaRefreshed,
            repairChanges: repairChanges.slice(0, 6),
            tokensUsed: burn,
            verifiedOk,
        });
    };
    const recordExhausted = ({ toolName, callKey, connectorId = '', category, round = 0, reason = 'exhausted', tokensUsed = 0, }) => {
        const burn = Math.max(0, Math.round(Number(tokensUsed) || 0));
        if (burn > 0) {
            state.repairTokensBurned += burn;
            state.stats.repairTokensBurned = state.repairTokensBurned;
        }
        if (category !== 'security_blocked') {
            state.stats.exhaustedCount += 1;
        }
        if (connectorId && category === 'schema_drift') {
            state.driftByConnector[connectorId] = (state.driftByConnector[connectorId] || 0) + 1;
            if (state.driftByConnector[connectorId] >= driftThreshold &&
                !state.circuitBrokenConnectors.includes(connectorId)) {
                state.circuitBrokenConnectors.push(connectorId);
                state.stats.circuitBrokenCount += 1;
            }
        }
        pushEvent({
            state: category === 'security_blocked' ? 'blocked' : 'exhausted',
            toolName,
            callKey,
            ...(connectorId ? { connectorId } : {}),
            category,
            round,
            reason,
            tokensUsed: burn,
        });
    };
    const exportState = () => ({
        ...state,
        attemptsByCallKey: { ...state.attemptsByCallKey },
        driftByConnector: { ...state.driftByConnector },
        circuitBrokenConnectors: [...state.circuitBrokenConnectors],
        recentEvents: state.recentEvents.map((e) => ({ ...e })),
        stats: { ...state.stats },
    });
    const getStats = () => ({
        ...state.stats,
        runAttempts: state.runAttempts,
        maxAttemptsPerCall: state.maxAttemptsPerCall,
        maxAttemptsPerRun: state.maxAttemptsPerRun,
        maxRepairTokenBudget: state.maxRepairTokenBudget,
        budgetRemainingTokens: Math.max(0, state.maxRepairTokenBudget - state.repairTokensBurned),
        circuitBrokenConnectors: [...state.circuitBrokenConnectors],
    });
    return {
        canAttemptHeal,
        recordDetected,
        recordHealAttempt,
        recordExhausted,
        exportState,
        getStats,
        getRecentEvents: () => state.recentEvents.map((e) => ({ ...e })),
    };
}
//# sourceMappingURL=self-healing.js.map