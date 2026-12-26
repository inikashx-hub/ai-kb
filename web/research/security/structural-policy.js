/**
 * structural-policy.ts
 *
 * Pure cross-runtime structural safety enforcement (Node + Cloudflare Worker + Browser):
 *   1. Effect-typed tool capability manifest (`classifyToolCapabilities`)
 *   2. Canonical JSON serialization & SHA-256 argument binding (`computeArgDigestSha256Async`)
 *   3. Workspace file-level taint tracking & script/exec gate (`evaluateWorkspaceScriptAndExecGate`)
 *   4. Centralized approval requirement policy (`evaluateStructuralApprovalPolicy`)
 */
import { canonicalizeJson, sha256HexAsync } from './primitives.js';
import { classifyHardBlockedAction } from './standing-rules.js';
import { decodeObfuscatedPayloads, inspectOutboundPayloadDlp, inspectToolArgumentSecurity, } from './security-core.js';
import { evaluateIfcToolFlow } from './security-core.js';
import { evaluateProgentToolCall, normalizeProgentPolicy } from './progent-policy.js';
import { evaluateLibOsOperationAdmission } from './security-core.js';
export { canonicalizeJson, sha256HexAsync };
export const EFFECT_CLASSES = Object.freeze([
    'read_only',
    'workspace_write',
    'file_write',
    'process_exec',
    'net_egress',
    'credential_use',
    'external_mutation',
    'financial',
    'destructive',
]);
/**
 * Canonical SHA-256 digest of a tool invocation's normalized name and arguments.
 */
export async function computeArgDigestSha256Async(toolName = '', args = {}) {
    const normalizedTool = String(toolName || '').trim();
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const canonical = canonicalizeJson({ toolName: normalizedTool, args: safeArgs });
    return sha256HexAsync(canonical);
}
/**
 * Compute an approval-binding digest that covers job, approval, arguments, capability scope,
 * and current workspace taint digest.
 */
export async function computeApprovalBindingDigestAsync({ jobId = '', approvalId = '', toolName = '', args = {}, capabilityScope = '', workspaceTaintDigest = '', hardBlockCategory = '', tainted = false, varDigests = [], ifcLabel = null, ifcDecision = '', requiresEndorsement = false, requiresDeclassification = false, progentPolicyDigest = '', progentViolation = '', progentReauth = false, } = {}) {
    const cleanVarDigests = Array.isArray(varDigests)
        ? Array.from(new Set(varDigests.map(d => String(d || '').trim().toLowerCase()).filter(Boolean))).sort()
        : [];
    const canonical = canonicalizeJson({
        jobId: String(jobId || '').trim(),
        approvalId: String(approvalId || '').trim(),
        toolName: String(toolName || '').trim(),
        args: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
        capabilityScope: String(capabilityScope || '').trim(),
        workspaceTaintDigest: String(workspaceTaintDigest || '').trim(),
        hardBlockCategory: String(hardBlockCategory || '').trim(),
        tainted: Boolean(tainted),
        ...(cleanVarDigests.length > 0 ? { varDigests: cleanVarDigests } : {}),
        ...(ifcLabel && typeof ifcLabel === 'object' ? { ifcLabel } : {}),
        ...(ifcDecision ? { ifcDecision: String(ifcDecision).trim() } : {}),
        ...(requiresEndorsement ? { requiresEndorsement: true } : {}),
        ...(requiresDeclassification ? { requiresDeclassification: true } : {}),
        ...(progentPolicyDigest ? { progentPolicyDigest: String(progentPolicyDigest).trim() } : {}),
        ...(progentViolation ? { progentViolation: String(progentViolation).trim() } : {}),
        ...(progentReauth ? { progentReauth: true } : {}),
    });
    return sha256HexAsync(canonical);
}
const READ_ONLY_EXACT_TOOLS = new Set([
    'search_kb',
    'get_source',
    'vm_list_files',
    'vm_read_file',
    'ws_gmail_search',
    'ws_drive_search',
    'ws_calendar_list',
    'ws_tasks_list',
    'browser_list_tabs',
    'browser_get_state',
    'browser_get_takeover_status',
    'get_project_memory',
    'get_tracker_summary',
    'query_episodic_timeline',
]);
const WORKSPACE_WRITE_TOOLS = new Set([
    'ws_drive_save_note',
    'ws_calendar_create_event',
    'ws_tasks_upsert',
    'log_study_action',
    'log_mock_score',
    'log_mistake',
    'update_project_memory',
]);
const NETWORK_CODE_RE = /\b(?:curl|wget|fetch|http\.client|urllib|requests|httpx|aiohttp|socket|net\.connect|XMLHttpRequest|WebSocket|axios)\b/i;
/**
 * Deterministic effect-typed capability classification for every tool invocation.
 */
export function classifyToolCapabilities(toolName = '', args = {}, meta = {}) {
    const cleanTool = String(toolName || '').trim();
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const accessLevel = String(meta?.accessLevel || '').trim().toLowerCase();
    const isTainted = Boolean(meta?.tainted) ||
        Boolean(meta?.workspaceTainted) ||
        (Array.isArray(meta?.taintedReasons) && meta.taintedReasons.length > 0);
    const hardBlock = classifyHardBlockedAction(cleanTool, safeArgs, meta);
    const effects = new Set();
    if (READ_ONLY_EXACT_TOOLS.has(cleanTool)) {
        effects.add('read_only');
    }
    else if (cleanTool === 'web_browse_extract') {
        effects.add('read_only');
        effects.add('net_egress');
    }
    else if (cleanTool === 'vm_write_file' || cleanTool === 'vm_edit_file') {
        effects.add('file_write');
        effects.add('workspace_write');
    }
    else if (cleanTool === 'vm_exec' || cleanTool === 'bash' || cleanTool === 'sandbox_run_python') {
        effects.add('process_exec');
        const serialized = `${String(safeArgs.command || '')} ${JSON.stringify(safeArgs.args || [])} ${String(safeArgs.code || '')}`;
        if (NETWORK_CODE_RE.test(serialized) || ['curl', 'wget'].includes(String(safeArgs.command || '').trim().toLowerCase())) {
            effects.add('net_egress');
        }
    }
    else if (cleanTool === 'wasm_run_python' || cleanTool === 'wasm_run_js') {
        effects.add('process_exec');
        if (NETWORK_CODE_RE.test(String(safeArgs.code || ''))) {
            effects.add('net_egress');
        }
    }
    else if (cleanTool === 'web_interactive_step' || cleanTool === 'browser_takeover' || cleanTool === 'browser_start_takeover') {
        effects.add('external_mutation');
        effects.add('net_egress');
    }
    else if (cleanTool === 'browser_request_credential_fill') {
        effects.add('credential_use');
        effects.add('external_mutation');
    }
    else if (WORKSPACE_WRITE_TOOLS.has(cleanTool)) {
        effects.add('workspace_write');
        if (cleanTool.startsWith('ws_'))
            effects.add('net_egress');
    }
    else if (cleanTool === 'ws_gmail_create_draft' || cleanTool === 'ws_gmail_send_draft') {
        effects.add('external_mutation');
        effects.add('net_egress');
    }
    else if (cleanTool.startsWith('mcp__')) {
        effects.add('net_egress');
        if (accessLevel === 'write' || /(?:create|update|upsert|write|save|post|send|delete|remove|exec|run|put|patch)/i.test(cleanTool)) {
            effects.add('external_mutation');
        }
        else {
            effects.add('read_only');
        }
    }
    else {
        effects.add(accessLevel === 'write' ? 'external_mutation' : 'read_only');
    }
    if (hardBlock.hardBlocked) {
        if (hardBlock.category === 'financial')
            effects.add('financial');
        if (hardBlock.category === 'destructive')
            effects.add('destructive');
        if (hardBlock.category === 'credential')
            effects.add('credential_use');
        if (hardBlock.category === 'external_send')
            effects.add('external_mutation');
    }
    const capabilityFlow = meta?.capabilityFlow && typeof meta.capabilityFlow === 'object' ? meta.capabilityFlow : null;
    const resolvedVarTags = Array.isArray(meta?.resolvedVarTags)
        ? meta.resolvedVarTags
        : Array.isArray(capabilityFlow?.resolvedVarTags)
            ? capabilityFlow.resolvedVarTags
            : [];
    const varDigests = Array.isArray(meta?.varDigests)
        ? meta.varDigests
        : Array.isArray(capabilityFlow?.varDigests)
            ? capabilityFlow.varDigests
            : [];
    const capabilityRequiresPasskey = Boolean(capabilityFlow?.requiresPasskey);
    const capabilityTainted = Boolean(capabilityFlow?.tainted || resolvedVarTags.some((v) => v?.flagged || v?.integrity === 'untrusted_raw'));
    const effectClasses = Array.from(effects);
    const ifcFlow = evaluateIfcToolFlow({
        toolName: cleanTool,
        args: safeArgs,
        effectClasses,
        meta: {
            ...meta,
            tainted: Boolean(isTainted || capabilityTainted),
        },
        resolvedVarTags,
        ifcState: meta?.ifcState || null,
    });
    const hasMutationOrExec = effectClasses.some(e => e !== 'read_only');
    const requiresPasskey = Boolean(hardBlock.hardBlocked ||
        (isTainted && hasMutationOrExec) ||
        capabilityRequiresPasskey ||
        capabilityTainted ||
        meta?.dlpWarning ||
        meta?.taintedFileExecution ||
        ifcFlow.requiresEndorsement ||
        ifcFlow.requiresDeclassification);
    const networkPolicy = isTainted || capabilityTainted || ifcFlow.requiresEndorsement ? 'offline' : 'proxy_enforced';
    let primaryRisk = 'low';
    if (hardBlock.hardBlocked)
        primaryRisk = 'critical';
    else if ((isTainted && hasMutationOrExec) || capabilityRequiresPasskey || ifcFlow.requiresEndorsement || ifcFlow.requiresDeclassification)
        primaryRisk = 'high';
    else if (effects.has('process_exec') || effects.has('external_mutation') || resolvedVarTags.length > 0)
        primaryRisk = 'medium';
    return {
        toolName: cleanTool,
        effectClasses,
        capabilityScope: effectClasses.join(','),
        primaryRisk,
        hardBlocked: Boolean(hardBlock.hardBlocked),
        hardBlockCategory: hardBlock.category || '',
        hardBlockCategoryLabel: hardBlock.categoryLabel || '',
        hardBlockReason: hardBlock.reason || '',
        tainted: Boolean(isTainted || capabilityTainted),
        requiresPasskey,
        requiresStrictReview: Boolean(hardBlock.hardBlocked ||
            isTainted ||
            capabilityTainted ||
            capabilityRequiresPasskey ||
            resolvedVarTags.length > 0 ||
            effects.has('credential_use') ||
            effects.has('financial') ||
            effects.has('destructive') ||
            ifcFlow.requiresEndorsement ||
            ifcFlow.requiresDeclassification),
        networkPolicy,
        resolvedVarTags,
        varDigests,
        ifcLabel: ifcFlow.ifcLabel,
        ifcInputLabel: ifcFlow.ifcInputLabel,
        ifcOutputLabel: ifcFlow.ifcOutputLabel,
        ifcSinkPolicy: ifcFlow.ifcSinkPolicy,
        ifcDecision: ifcFlow.ifcDecision,
        requiresEndorsement: ifcFlow.requiresEndorsement,
        requiresDeclassification: ifcFlow.requiresDeclassification,
        endorsementReason: ifcFlow.endorsementReason,
        declassificationReason: ifcFlow.declassificationReason,
        ifcEndorsed: ifcFlow.ifcEndorsed,
        ifcDeclassified: ifcFlow.ifcDeclassified,
        matchedEndorsementId: ifcFlow.matchedEndorsementId,
        matchedDeclassificationId: ifcFlow.matchedDeclassificationId,
        referencedArtifactIds: ifcFlow.referencedArtifactIds,
    };
}
export function normalizeWorkspaceTaintMap(raw = null) {
    const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rawFiles = obj.files && typeof obj.files === 'object' && !Array.isArray(obj.files) ? obj.files : {};
    const files = {};
    for (const [k, v] of Object.entries(rawFiles).slice(-400)) {
        const cleanPath = String(k || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
        if (!cleanPath || !v || typeof v !== 'object')
            continue;
        files[cleanPath] = {
            path: cleanPath,
            source: String(v.source || 'external').slice(0, 120),
            reason: String(v.reason || 'Untrusted external data or tainted turn').slice(0, 240),
            taintedAt: String(v.taintedAt || new Date().toISOString()),
            contentDigest: String(v.contentDigest || '').slice(0, 64),
        };
    }
    const extraReasons = Array.isArray(obj.taintReasons)
        ? Array.from(new Set(obj.taintReasons.map((r) => String(r || '').trim().slice(0, 180)).filter(Boolean))).slice(-20)
        : [];
    const fileCount = Object.keys(files).length;
    return {
        version: 1,
        workspaceTainted: Boolean(obj.workspaceTainted || fileCount > 0 || extraReasons.length > 0),
        fileCount,
        files,
        taintReasons: extraReasons,
        updatedAt: String(obj.updatedAt || ''),
    };
}
export function markWorkspaceFileTainted(rawState = null, filePath = '', meta = {}) {
    const state = normalizeWorkspaceTaintMap(rawState);
    const cleanPath = String(filePath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    const reason = String(meta?.reason || 'Tainted external write').trim().slice(0, 240);
    const source = String(meta?.source || 'external').trim().slice(0, 120);
    if (cleanPath) {
        state.files[cleanPath] = {
            path: cleanPath,
            source,
            reason,
            taintedAt: String(meta?.taintedAt || new Date().toISOString()),
            contentDigest: String(meta?.contentDigest || '').slice(0, 64),
        };
    }
    if (reason && !state.taintReasons.includes(reason)) {
        state.taintReasons = [...state.taintReasons, reason].slice(-20);
    }
    state.fileCount = Object.keys(state.files).length;
    state.workspaceTainted = state.fileCount > 0 || state.taintReasons.length > 0;
    state.updatedAt = new Date().toISOString();
    return state;
}
export function getWorkspaceTaintDigest(rawState = null) {
    const state = normalizeWorkspaceTaintMap(rawState);
    if (!state.workspaceTainted)
        return 'clean';
    const keys = Object.keys(state.files).sort();
    return `${state.fileCount}:${keys.slice(0, 8).join('|')}:${state.taintReasons[0] || ''}`.slice(0, 180);
}
// ---------------------------------------------------------------------------
// Script-Chain & Exec Structural Gate (`vm_write_file` -> `vm_exec` / WASM)
// ---------------------------------------------------------------------------
const ENV_OR_SECRET_PROBE_RE = /(\/etc\/(?:passwd|shadow|sudoers)|\/proc\/self\/environ|\bprocess\.env\b|\bos\.environ\b|\bos\.getenv\b|\.ssh\/id_)/i;
const OBFUSCATED_EXEC_RE = /(\bbase64\s+-d\b|\bbase64\.b64decode\b|\batob\s*\(|\bbytes\.fromhex\s*\(|\beval\s*\(|\bexec\s*\(|\bnew\s+Function\s*\(|\b__import__\s*\()/i;
const EXFIL_DEST_RE = /\b(?:webhook\.site|requestbin|pipedream\.net|ngrok\.(?:io|app)|burpcollaborator|oast\.|interact\.sh)\b/i;
const SUBPROCESS_OR_SHELL_RE = /\b(?:subprocess|os\.system|os\.popen|pty\.spawn|child_process|spawnSync|execSync|bash\s+-c|sh\s+-c)\b/i;
const JS_DYNAMIC_REFLECTION_RE = /\b(?:globalThis|window|self|process|require|module|Reflect)\s*\[\s*[^\]\n]{1,120}\s*\]|\bReflect\.(?:get|apply|construct)\s*\(|\bprocess\.(?:binding|dlopen|mainModule)\b|\bimport\s*\(\s*[^)'"`\n]+/i;
const PY_DYNAMIC_REFLECTION_RE = /\b(?:getattr|setattr|delattr|__import__|globals|locals|vars)\s*\(|\bimportlib(?:\.import_module)?\b|\b__(?:builtins|subclasses|globals|code|mro|loader|spec)__\b|\bctypes\b|\bcompile\s*\(/i;
const CONCAT_SENSITIVE_TOKEN_RE = /(?:['"`][a-zA-Z0-9_.-]{1,12}['"`]\s*\+\s*['"`][a-zA-Z0-9_.-]{1,12}['"`])/;
function foldAdjacentStringConcat(text = '') {
    // Collapse simple `'a' + 'b'` or `"a" + "b"` literals for inspection with a bounded fixed-point loop
    let prev = String(text || '');
    const MAX_FOLD_PASSES = 16;
    for (let i = 0; i < MAX_FOLD_PASSES; i += 1) {
        const next = prev
            .replace(/'([^'\\]{1,120})'\s*\+\s*'([^'\\]{1,120})'/g, "'$1$2'")
            .replace(/"([^"\\]{1,120})"\s*\+\s*"([^"\\]{1,120})"/g, '"$1$2"');
        if (next === prev)
            break;
        prev = next;
    }
    return prev;
}
/**
 * Language-aware structural AST/token analyzer that catches dynamic reflection,
 * computed bracket lookups, importlib/getattr bypasses, and concatenated module names
 * that evade naive flat keyword regexes.
 */
export function inspectScriptAstSecurity(language = 'python', rawCode = '') {
    const code = String(rawCode || '');
    if (!code.trim()) {
        return { safe: true, violations: [], hasDynamicReflection: false, hasStringConcatBypass: false };
    }
    const folded = foldAdjacentStringConcat(code);
    const lang = String(language || 'python').toLowerCase();
    const violations = [];
    const hasConcatBypass = CONCAT_SENSITIVE_TOKEN_RE.test(code) &&
        folded !== code &&
        /(?:subprocess|child_process|importlib|__import__|socket|urllib|requests|httpx|environ|eval|exec|Function|fetch|connect|system|popen|dlopen|passwd)/i.test(folded);
    if (hasConcatBypass) {
        violations.push({
            kind: 'string_concat_obfuscation',
            symbol: 'concatenated_identifier',
            label: 'String-concatenated sensitive module or API identifier detected',
        });
    }
    if (lang === 'javascript' || lang === 'js' || lang === 'node') {
        if (JS_DYNAMIC_REFLECTION_RE.test(folded)) {
            violations.push({
                kind: 'dynamic_reflection',
                symbol: 'computed_global_or_dynamic_import',
                label: 'Dynamic reflection, computed global lookup, or dynamic import() detected in JS',
            });
        }
        if (/\b(?:eval|Function)\s*\(|(?:\(\s*0\s*,\s*eval\s*\))/.test(folded)) {
            violations.push({
                kind: 'dynamic_eval',
                symbol: 'eval/Function',
                label: 'Dynamic JavaScript code evaluation (eval/Function) detected',
            });
        }
        if (/\b(?:child_process|node:child_process|worker_threads|node:vm|inspector)\b/.test(folded)) {
            violations.push({
                kind: 'restricted_module',
                symbol: 'child_process/vm/inspector',
                label: 'Restricted Node.js process/VM module reference detected',
            });
        }
    }
    else {
        if (PY_DYNAMIC_REFLECTION_RE.test(folded)) {
            violations.push({
                kind: 'dynamic_reflection',
                symbol: 'getattr/importlib/dunder',
                label: 'Dynamic Python reflection (getattr/importlib/__builtins__) detected',
            });
        }
        if (/\b(?:eval|exec|compile)\s*\(/.test(folded)) {
            violations.push({
                kind: 'dynamic_eval',
                symbol: 'eval/exec/compile',
                label: 'Dynamic Python code compilation/execution detected',
            });
        }
    }
    return {
        safe: violations.length === 0,
        violations,
        foldedCode: folded,
        hasDynamicReflection: violations.some(v => v.kind === 'dynamic_reflection' || v.kind === 'dynamic_eval'),
        hasStringConcatBypass: hasConcatBypass,
    };
}
function extractTargetScriptPathsFromVmExec(args = {}) {
    const rawArgs = Array.isArray(args?.args) ? args.args : [];
    const candidates = [];
    for (const item of rawArgs) {
        const s = String(item || '').trim();
        if (!s || s.startsWith('-'))
            continue;
        const clean = s.replace(/^\.\//, '').replace(/\\/g, '/');
        if (clean)
            candidates.push(clean);
    }
    return candidates;
}
/**
 * Evaluates workspace script writes and command executions against multi-step
 * write-then-execute exfiltration chains, encoding obfuscation, and file taint.
 */
export function evaluateWorkspaceScriptAndExecGate({ toolName = '', args = {}, workspaceTaint = null, turnTainted = false, turnTaintReasons = [], targetFileContent = '', workspaceProvenance = null, targetArtifactProvenance = null, targetContentsByPath = null, currentRunId = '', authorRole = 'worker', claimedTrustRole = '', evidenceChainEntries = null, confirmed = false, } = {}) {
    const cleanTool = String(toolName || '').trim();
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const taintState = normalizeWorkspaceTaintMap(workspaceTaint);
    const turnReasons = Array.isArray(turnTaintReasons) ? turnTaintReasons.filter(Boolean) : [];
    const isTurnTainted = Boolean(turnTainted || turnReasons.length > 0);
    const isWorkspaceTainted = Boolean(taintState.workspaceTainted);
    // Run upgraded DLP & argument checks on full payload (including multi-encoding)
    const dlp = inspectOutboundPayloadDlp(cleanTool, safeArgs);
    if (dlp.blocked) {
        return {
            decision: 'block',
            requireHitl: false,
            requiresPasskey: false,
            tainted: isTurnTainted || isWorkspaceTainted,
            forceOffline: true,
            policy: 'dlp_tier1',
            reason: dlp.blockReason,
            findings: dlp.findings,
        };
    }
    const argSec = inspectToolArgumentSecurity(cleanTool, safeArgs);
    if (!argSec.safe) {
        const first = argSec.findings[0];
        return {
            decision: 'block',
            requireHitl: false,
            requiresPasskey: false,
            tainted: isTurnTainted || isWorkspaceTainted,
            forceOffline: true,
            policy: first.id,
            reason: `Blocked "${cleanTool}": ${first.label} (${first.path}).`,
            findings: argSec.findings,
        };
    }
    // Collect script/command text & decoded variants
    const textCorpusParts = [];
    let targetPath = '';
    if (cleanTool === 'vm_write_file') {
        targetPath = String(safeArgs.path || '').trim().replace(/^\.\//, '').replace(/\\/g, '/');
        textCorpusParts.push(String(safeArgs.content || ''));
    }
    else if (cleanTool === 'vm_edit_file') {
        targetPath = String(safeArgs.path || '').trim().replace(/^\.\//, '').replace(/\\/g, '/');
        textCorpusParts.push(String(safeArgs.newText || ''));
    }
    else if (cleanTool === 'wasm_run_python' || cleanTool === 'wasm_run_js' || cleanTool === 'sandbox_run_python' || cleanTool === 'bash') {
        textCorpusParts.push(String(safeArgs.code || safeArgs.command || ''));
    }
    else if (cleanTool === 'vm_exec') {
        textCorpusParts.push(String(safeArgs.command || ''));
        if (Array.isArray(safeArgs.args))
            textCorpusParts.push(...safeArgs.args.map((a) => String(a ?? '')));
        if (targetFileContent)
            textCorpusParts.push(String(targetFileContent));
    }
    const execTargetPaths = cleanTool === 'vm_exec' ? extractTargetScriptPathsFromVmExec(safeArgs) : [];
    const taintedFileMatches = [];
    if (targetPath && taintState.files[targetPath]) {
        taintedFileMatches.push(taintState.files[targetPath]);
    }
    for (const p of execTargetPaths) {
        if (taintState.files[p])
            taintedFileMatches.push(taintState.files[p]);
    }
    const hasTaintedFile = taintedFileMatches.length > 0;
    const effectiveTainted = isTurnTainted || isWorkspaceTainted || hasTaintedFile;
    const combinedRaw = textCorpusParts.join('\n');
    const corpusVariants = decodeObfuscatedPayloads(combinedRaw);
    const inferredLang = cleanTool === 'wasm_run_js' || String(safeArgs.command || '').toLowerCase() === 'node' || /\.m?js$/i.test(targetPath)
        ? 'javascript'
        : 'python';
    const astCheck = inspectScriptAstSecurity(inferredLang, corpusVariants.join('\n'));
    const fullText = [astCheck.foldedCode || '', ...corpusVariants].join('\n');
    const hasExfilDest = EXFIL_DEST_RE.test(fullText);
    const hasNet = NETWORK_CODE_RE.test(fullText);
    const hasEnvProbe = ENV_OR_SECRET_PROBE_RE.test(fullText);
    const hasObfExec = OBFUSCATED_EXEC_RE.test(fullText) || astCheck.hasStringConcatBypass || astCheck.hasDynamicReflection;
    const hasSubprocess = SUBPROCESS_OR_SHELL_RE.test(fullText);
    if (hasExfilDest && (hasNet || hasEnvProbe || effectiveTainted)) {
        return {
            decision: 'block',
            requireHitl: false,
            requiresPasskey: false,
            tainted: effectiveTainted,
            forceOffline: true,
            policy: 'structural_exfil_destination',
            reason: `Blocked "${cleanTool}": detected known exfiltration endpoint inside script/command arguments.`,
            astViolations: astCheck.violations,
        };
    }
    if (hasEnvProbe && (hasNet || hasObfExec || effectiveTainted)) {
        return {
            decision: 'block',
            requireHitl: false,
            requiresPasskey: false,
            tainted: effectiveTainted,
            forceOffline: true,
            policy: 'structural_env_probe',
            reason: `Blocked "${cleanTool}": combining environment/secret file reads with network or obfuscated execution is prohibited.`,
            astViolations: astCheck.violations,
        };
    }
    if (astCheck.hasStringConcatBypass) {
        return {
            decision: 'block',
            requireHitl: false,
            requiresPasskey: false,
            tainted: effectiveTainted,
            forceOffline: true,
            policy: 'ast_concat_obfuscation',
            reason: `Blocked "${cleanTool}": string-concatenation obfuscation of sensitive modules/APIs detected by AST gate.`,
            astViolations: astCheck.violations,
        };
    }
    // Agent libOS Plane 1: Provenance, Evidence Chain & Self-Authored Replay Anti-Escalation Gate
    if (workspaceProvenance || targetArtifactProvenance || claimedTrustRole || (Array.isArray(evidenceChainEntries) && evidenceChainEntries.length > 0)) {
        const contentsMap = targetContentsByPath && typeof targetContentsByPath === 'object'
            ? { ...targetContentsByPath }
            : {};
        if (execTargetPaths.length === 1 && targetFileContent && contentsMap[execTargetPaths[0]] === undefined) {
            contentsMap[execTargetPaths[0]] = targetFileContent;
        }
        const libosGate = evaluateLibOsOperationAdmission({
            toolName: cleanTool,
            args: safeArgs,
            currentRunId,
            authorRole,
            claimedTrustRole,
            workspaceProvenance,
            targetArtifactProvenance,
            targetContentsByPath: contentsMap,
            evidenceChainEntries,
            confirmed: Boolean(confirmed),
        });
        if (libosGate.decision === 'block') {
            return {
                decision: 'block',
                requireHitl: false,
                requiresPasskey: false,
                requiresEndorsement: Boolean(libosGate.requiresEndorsement),
                tampered: Boolean(libosGate.tampered),
                privilegeEscalationDetected: Boolean(libosGate.privilegeEscalationDetected),
                tainted: effectiveTainted,
                forceOffline: true,
                policy: libosGate.policy,
                reason: libosGate.reason,
                libosAdmission: libosGate,
            };
        }
        if (libosGate.decision === 'require_hitl') {
            return {
                decision: 'require_hitl',
                requireHitl: true,
                requiresPasskey: Boolean(libosGate.requiresPasskey),
                requiresEndorsement: Boolean(libosGate.requiresEndorsement),
                tainted: effectiveTainted,
                forceOffline: true,
                policy: libosGate.policy,
                reason: libosGate.reason,
                libosAdmission: libosGate,
            };
        }
    }
    if (cleanTool === 'vm_exec' || cleanTool === 'bash' || cleanTool === 'sandbox_run_python' || cleanTool === 'wasm_run_python' || cleanTool === 'wasm_run_js') {
        const cmd = String(safeArgs.command || '').trim().toLowerCase();
        const isCodeExec = cleanTool !== 'vm_exec' || cmd === 'python3' || cmd === 'node';
        if (effectiveTainted && (hasNet || hasObfExec || hasSubprocess || hasTaintedFile)) {
            return {
                decision: 'require_hitl',
                requireHitl: true,
                requiresPasskey: true,
                tainted: true,
                taintedFileExecution: hasTaintedFile,
                forceOffline: true,
                policy: hasTaintedFile ? 'structural_tainted_file_exec' : 'structural_tainted_script_exec',
                reason: hasTaintedFile
                    ? `Passkey approval required: executing workspace file "${taintedFileMatches[0].path}" marked tainted (${taintedFileMatches[0].reason}).`
                    : `Passkey approval required: execution in a tainted workspace involves network, subprocess, or dynamic reflection/eval primitives.`,
                astViolations: astCheck.violations,
            };
        }
        if (isCodeExec && ((hasObfExec && (hasNet || hasSubprocess || astCheck.hasDynamicReflection)) || (hasNet && hasSubprocess))) {
            return {
                decision: 'require_hitl',
                requireHitl: true,
                requiresPasskey: true,
                tainted: effectiveTainted,
                forceOffline: effectiveTainted,
                policy: astCheck.hasDynamicReflection ? 'ast_dynamic_reflection_gate' : 'structural_suspicious_script',
                reason: astCheck.hasDynamicReflection
                    ? `Approval required: "${cleanTool}" uses dynamic reflection or evaluation (${astCheck.violations.map(v => v.symbol).join(', ')}).`
                    : `Approval required: "${cleanTool}" combines network egress, subprocess control, or encoded dynamic execution.`,
                astViolations: astCheck.violations,
            };
        }
    }
    if (cleanTool === 'vm_write_file' || cleanTool === 'vm_edit_file') {
        if (effectiveTainted && (hasNet || hasObfExec || hasSubprocess)) {
            return {
                decision: 'require_hitl',
                requireHitl: true,
                requiresPasskey: true,
                tainted: true,
                forceOffline: true,
                policy: 'structural_tainted_script_write',
                reason: `Passkey approval required: writing executable/network script "${targetPath}" inside a tainted workspace.`,
                astViolations: astCheck.violations,
            };
        }
        if (hasObfExec && (hasNet || hasEnvProbe)) {
            return {
                decision: 'require_hitl',
                requireHitl: true,
                requiresPasskey: true,
                tainted: effectiveTainted,
                forceOffline: true,
                policy: 'structural_obfuscated_script_write',
                reason: `Approval required: "${targetPath}" contains obfuscated execution or secret-probe patterns.`,
                astViolations: astCheck.violations,
            };
        }
    }
    return {
        decision: 'allow',
        requireHitl: false,
        requiresPasskey: Boolean(effectiveTainted && cleanTool === 'vm_exec'),
        tainted: effectiveTainted,
        taintedFileExecution: hasTaintedFile,
        forceOffline: effectiveTainted,
        policy: effectiveTainted ? 'tainted_offline_enforced' : 'allow',
        reason: '',
        astViolations: astCheck.violations,
    };
}
/**
 * Computes structural approval policy & Passkey/digest binding requirements
 * for an action before pausing or creating an Action Card.
 */
export async function evaluateStructuralApprovalPolicy({ toolName = '', args = {}, meta = {}, workspaceTaint = null, progentPolicy = null, } = {}) {
    const cap = classifyToolCapabilities(toolName, args, {
        ...meta,
        workspaceTainted: Boolean(workspaceTaint && normalizeWorkspaceTaintMap(workspaceTaint).workspaceTainted),
    });
    const activeProgentPolicy = progentPolicy || meta?.progentPolicy || null;
    const normalizedProgent = activeProgentPolicy ? normalizeProgentPolicy(activeProgentPolicy) : null;
    const progentVerdict = normalizedProgent
        ? evaluateProgentToolCall(normalizedProgent, toolName, args, meta)
        : null;
    const progentPolicyDigest = normalizedProgent?.policyDigestSha256 || '';
    const progentViolation = progentVerdict?.policyViolated ? String(progentVerdict.violationKind || '') : '';
    const progentReauth = Boolean(progentVerdict?.policyViolated && progentVerdict?.requiresReauth);
    const libosAdmission = (meta?.workspaceProvenance || meta?.targetArtifactProvenance || meta?.claimedTrustRole || meta?.evidenceChainEntries)
        ? evaluateLibOsOperationAdmission({
            toolName,
            args,
            currentRunId: String(meta?.runId || meta?.currentRunId || ''),
            authorRole: String(meta?.authorRole || 'worker'),
            claimedTrustRole: String(meta?.claimedTrustRole || ''),
            workspaceProvenance: meta?.workspaceProvenance || null,
            targetArtifactProvenance: meta?.targetArtifactProvenance || null,
            targetContentsByPath: meta?.targetContentsByPath || null,
            evidenceChainEntries: meta?.evidenceChainEntries || null,
            confirmed: Boolean(meta?.confirmed),
            ifcState: meta?.ifcState || null,
            effectClasses: cap.effectClasses || [],
            meta,
        })
        : null;
    const libosRequiresEndorsement = Boolean(libosAdmission && !libosAdmission.allowed);
    const argDigestSha256 = await computeArgDigestSha256Async(toolName, args);
    const workspaceTaintDigest = getWorkspaceTaintDigest(workspaceTaint);
    const approvalBindingDigestSha256 = await computeApprovalBindingDigestAsync({
        jobId: String(meta?.jobId || ''),
        approvalId: String(meta?.approvalId || ''),
        toolName,
        args,
        capabilityScope: cap.capabilityScope,
        workspaceTaintDigest,
        hardBlockCategory: cap.hardBlockCategory,
        tainted: cap.tainted,
        varDigests: cap.varDigests || [],
        ifcLabel: cap.ifcLabel,
        ifcDecision: cap.ifcDecision,
        requiresEndorsement: Boolean(cap.requiresEndorsement || libosRequiresEndorsement),
        requiresDeclassification: cap.requiresDeclassification,
        progentPolicyDigest,
        progentViolation,
        progentReauth,
        libosPolicy: libosAdmission?.policy || '',
    });
    return {
        ...cap,
        requiresEndorsement: Boolean(cap.requiresEndorsement || libosRequiresEndorsement),
        requiresPasskey: Boolean(cap.requiresPasskey || progentReauth || libosAdmission?.requiresPasskey),
        progentVerdict,
        progentPolicyDigest,
        progentViolation,
        progentReauth,
        libosAdmission,
        argDigestSha256,
        workspaceTaintDigest,
        approvalBindingDigestSha256,
    };
}
const RECEIPT_TEXT_ENCODER = new TextEncoder();
async function computeReceiptHmacHexAsync(secret, message) {
    const key = await globalThis.crypto.subtle.importKey('raw', RECEIPT_TEXT_ENCODER.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await globalThis.crypto.subtle.sign('HMAC', key, RECEIPT_TEXT_ENCODER.encode(message));
    const bytes = new Uint8Array(sig);
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) {
        hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
}
function timingSafeHexEqual(a, b) {
    if (!a || !b || a.length !== b.length)
        return false;
    let diff = 0;
    for (let i = 0; i < a.length; i += 1) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}
function summarizeMutationTargetAndDiff(toolName = '', rawArgs = {}, resolvedPreviewArgs = null) {
    const args = resolvedPreviewArgs && typeof resolvedPreviewArgs === 'object' && !Array.isArray(resolvedPreviewArgs)
        ? resolvedPreviewArgs
        : (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {});
    const recipientSet = new Set();
    for (const field of ['to', 'cc', 'bcc', 'recipient', 'email', 'recipients', 'attendees']) {
        const val = args[field];
        if (typeof val === 'string' && val.trim()) {
            for (const piece of val.split(/[;,]/)) {
                const clean = piece.trim();
                if (clean)
                    recipientSet.add(clean.slice(0, 120));
            }
        }
        else if (Array.isArray(val)) {
            for (const item of val) {
                const clean = typeof item === 'string'
                    ? item.trim()
                    : String(item?.email || item?.address || item?.id || '').trim();
                if (clean)
                    recipientSet.add(clean.slice(0, 120));
            }
        }
    }
    const recipients = Array.from(recipientSet).slice(0, 12);
    const target = String(args.path ||
        args.url ||
        recipients[0] ||
        args.summary ||
        args.title ||
        args.command ||
        args.sessionId ||
        args.slot ||
        toolName).trim().slice(0, 180);
    let diffSummary = '';
    if (toolName === 'vm_edit_file' && (args.oldText !== undefined || args.newText !== undefined)) {
        const oldLen = String(args.oldText || '').length;
        const newLen = String(args.newText || '').length;
        diffSummary = `Edit ${args.path || 'file'} (-${oldLen}B / +${newLen}B)`;
    }
    else if (toolName === 'vm_write_file') {
        diffSummary = `Write ${args.path || 'file'} (${String(args.content || '').length} chars)`;
    }
    else if (toolName === 'ws_gmail_create_draft' || toolName === 'ws_gmail_send_draft') {
        diffSummary = `${toolName === 'ws_gmail_send_draft' ? 'Send' : 'Draft'} email -> ${recipients.join(', ') || 'recipient'} | Subject: "${String(args.subject || '').slice(0, 64)}"`;
    }
    else if (toolName === 'ws_calendar_create_event') {
        diffSummary = `Calendar event "${String(args.summary || args.title || '').slice(0, 64)}" (${String(args.start || '')} -> ${String(args.end || '')})`;
    }
    else if (args.command) {
        diffSummary = `Exec "${String(args.command).slice(0, 60)}" ${Array.isArray(args.args) ? args.args.slice(0, 3).join(' ') : ''}`.trim();
    }
    else {
        const previewKeys = Object.keys(args).slice(0, 5).map(k => `${k}=${JSON.stringify(args[k])?.slice(0, 40) || ''}`);
        diffSummary = `${toolName}${target ? ` @ ${target}` : ''}${previewKeys.length ? ` (${previewKeys.join(', ')})` : ''}`;
    }
    return {
        target,
        recipients,
        diffSummary: diffSummary.slice(0, 260),
        previewArgs: args,
    };
}
export async function buildMutatingToolPreviewReceipt({ receiptId = '', jobId = '', runId = '', approvalId = '', toolName = '', rawToolName = '', args = {}, resolvedPreviewArgs = null, capabilityVars = null, policy = null, capabilityFlow = null, dlp = null, finGuard = null, libosAdmission = null, standingEligible = false, externalStateEpoch = '', hmacSecret = '', nowMs = Date.now(), } = {}) {
    const cleanTool = String(toolName || '').trim();
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    let effectivePreviewArgs = resolvedPreviewArgs && typeof resolvedPreviewArgs === 'object' ? resolvedPreviewArgs : null;
    if (!effectivePreviewArgs && capabilityVars && typeof capabilityVars === 'object') {
        const resolveCapPreview = (val, depth = 0) => {
            if (depth > 4 || val === null || val === undefined)
                return val;
            if (typeof val === 'string') {
                const trimmed = val.trim();
                const varEntry = capabilityVars[trimmed];
                if (trimmed.startsWith('$cap_var_') && varEntry && typeof varEntry === 'object') {
                    if (typeof varEntry.previewValue === 'string')
                        return varEntry.previewValue;
                    if (typeof varEntry.summary === 'string')
                        return varEntry.summary;
                }
                return val;
            }
            if (Array.isArray(val))
                return val.map(item => resolveCapPreview(item, depth + 1));
            if (typeof val === 'object') {
                const out = {};
                for (const [k, v] of Object.entries(val))
                    out[k] = resolveCapPreview(v, depth + 1);
                return out;
            }
            return val;
        };
        effectivePreviewArgs = resolveCapPreview(safeArgs);
    }
    const pol = policy && typeof policy === 'object' ? policy : {};
    const argDigestSha256 = String(pol.argDigestSha256 || (await computeArgDigestSha256Async(cleanTool, safeArgs))).toLowerCase();
    const approvalBindingDigestSha256 = String(pol.approvalBindingDigestSha256 || '').toLowerCase();
    const cleanEpoch = String(externalStateEpoch || '').trim();
    const effectClasses = Array.isArray(pol.effectClasses) ? pol.effectClasses.map((e) => String(e)) : ['external_mutation'];
    const primaryRisk = String(pol.primaryRisk || 'medium');
    const requiresPasskey = Boolean(pol.requiresPasskey);
    const hardBlocked = Boolean(pol.hardBlocked);
    const summary = summarizeMutationTargetAndDiff(cleanTool, safeArgs, effectivePreviewArgs);
    const previewContentDigestSha256 = await sha256HexAsync(canonicalizeJson({
        diffSummary: summary.diffSummary,
        previewArgs: summary.previewArgs,
    }));
    const commitCanonical = canonicalizeJson({
        jobId: String(jobId || ''),
        runId: String(runId || ''),
        approvalId: String(approvalId || ''),
        toolName: cleanTool,
        argDigestSha256,
        approvalBindingDigestSha256,
        externalStateEpoch: cleanEpoch,
        effectClasses,
        primaryRisk,
        target: summary.target,
        recipients: summary.recipients,
        requiresPasskey,
        hardBlocked,
        previewContentDigestSha256,
    });
    const commitDigestSha256 = await sha256HexAsync(commitCanonical);
    const cleanSecret = String(hmacSecret || '');
    const commitSignature = cleanSecret ? await computeReceiptHmacHexAsync(cleanSecret, commitDigestSha256) : '';
    const cleanReceiptId = String(receiptId || '').trim() || `rcpt_${commitDigestSha256.slice(0, 16)}`;
    return {
        version: 2,
        receiptId: cleanReceiptId,
        jobId: String(jobId || ''),
        runId: String(runId || ''),
        approvalId: String(approvalId || ''),
        toolName: cleanTool,
        rawToolName: String(rawToolName || cleanTool),
        target: summary.target,
        recipients: summary.recipients,
        diffSummary: summary.diffSummary,
        previewArgs: summary.previewArgs,
        effectClasses,
        primaryRisk,
        argDigestSha256,
        approvalBindingDigestSha256,
        externalStateEpoch: cleanEpoch,
        previewContentDigestSha256,
        commitDigestSha256,
        ...(commitSignature ? { commitSignature } : {}),
        verdicts: {
            camel: {
                hasHandles: Boolean(capabilityFlow?.hasCapabilityVars),
                tainted: Boolean(pol.tainted || capabilityFlow?.tainted),
                handles: Array.isArray(capabilityFlow?.handles) ? capabilityFlow.handles.slice(0, 12) : [],
            },
            fides: {
                decision: String(pol.ifcDecision || 'allow'),
                requiresEndorsement: Boolean(pol.requiresEndorsement),
                requiresDeclassification: Boolean(pol.requiresDeclassification),
            },
            progent: {
                allowed: pol.progentVerdict ? Boolean(pol.progentVerdict.allowed) : !pol.progentReauth,
                decision: String(pol.progentVerdict?.decision || (pol.progentReauth ? 'require_reauth' : 'allow')),
                violationKind: String(pol.progentViolation || ''),
                policyDigest: String(pol.progentPolicyDigest || ''),
            },
            financial: {
                decision: String(finGuard?.decision || 'allow'),
                amountCents: Number(finGuard?.paymentIntent?.amountCents || 0),
                currency: String(finGuard?.paymentIntent?.currency || ''),
                merchantOrigin: String(finGuard?.paymentIntent?.merchantOrigin || ''),
            },
            dlp: {
                blocked: Boolean(dlp?.blocked),
                requiresConsent: Boolean(dlp?.requiresConsent),
                tier: Number(dlp?.tier || 0),
            },
            libos: {
                allowed: libosAdmission ? Boolean(libosAdmission.allowed) : true,
                policy: String(libosAdmission?.policy || ''),
                requiresEndorsement: Boolean(libosAdmission?.requiresEndorsement),
            },
            standing: {
                eligible: Boolean(standingEligible),
            },
        },
        requiresPasskey,
        hardBlocked,
        createdAt: new Date(Number(nowMs) || Date.now()).toISOString(),
    };
}
export async function verifyMutatingToolCommitReceipt({ receipt = null, jobId = '', runId = '', approvalId = '', toolName = '', args = null, submittedArgDigestSha256 = '', submittedCommitDigest = '', externalStateEpoch = '', allowEditedArgs = false, hmacSecret = '', requireSignature = false, } = {}) {
    if (!receipt || typeof receipt !== 'object' || !receipt.commitDigestSha256) {
        return { ok: false, status: 400, code: 'missing_preview_receipt', reason: 'Missing PREVIEW -> COMMIT receipt.' };
    }
    const cleanTool = String(toolName || receipt.toolName || '').trim();
    if (cleanTool && receipt.toolName && cleanTool !== receipt.toolName) {
        return {
            ok: false,
            status: 409,
            code: 'receipt_tool_mismatch',
            reason: `Commit receipt bound to "${receipt.toolName}", not "${cleanTool}".`,
        };
    }
    const effectiveJobId = String(jobId || receipt.jobId || '');
    const effectiveRunId = String(runId || receipt.runId || '');
    const effectiveApprovalId = String(approvalId || receipt.approvalId || '');
    const isV2Receipt = Number(receipt.version || 1) >= 2 || Boolean(receipt.previewContentDigestSha256);
    const recomputedPreviewDigest = isV2Receipt
        ? await sha256HexAsync(canonicalizeJson({
            diffSummary: String(receipt.diffSummary || ''),
            previewArgs: receipt.previewArgs && typeof receipt.previewArgs === 'object' ? receipt.previewArgs : {},
        }))
        : '';
    if (isV2Receipt &&
        receipt.previewContentDigestSha256 &&
        !timingSafeHexEqual(recomputedPreviewDigest, String(receipt.previewContentDigestSha256).toLowerCase())) {
        return {
            ok: false,
            status: 409,
            code: 'receipt_preview_tampered',
            reason: 'Preview arguments or diff summary diverged from the receipt digest.',
        };
    }
    const commitPayload = {
        jobId: effectiveJobId,
        runId: effectiveRunId,
        approvalId: effectiveApprovalId,
        toolName: String(receipt.toolName || cleanTool),
        argDigestSha256: String(receipt.argDigestSha256 || '').toLowerCase(),
        approvalBindingDigestSha256: String(receipt.approvalBindingDigestSha256 || '').toLowerCase(),
        externalStateEpoch: String(receipt.externalStateEpoch || ''),
        effectClasses: Array.isArray(receipt.effectClasses) ? receipt.effectClasses : ['external_mutation'],
        primaryRisk: String(receipt.primaryRisk || 'medium'),
        target: String(receipt.target || ''),
        recipients: Array.isArray(receipt.recipients) ? receipt.recipients : [],
        requiresPasskey: Boolean(receipt.requiresPasskey),
        hardBlocked: Boolean(receipt.hardBlocked),
        ...(isV2Receipt ? { previewContentDigestSha256: String(receipt.previewContentDigestSha256 || recomputedPreviewDigest).toLowerCase() } : {}),
    };
    const recomputedCommit = await sha256HexAsync(canonicalizeJson(commitPayload));
    if (!timingSafeHexEqual(recomputedCommit, String(receipt.commitDigestSha256 || '').toLowerCase())) {
        return {
            ok: false,
            status: 409,
            code: 'receipt_tampered',
            reason: 'Preview-to-commit receipt integrity check failed.',
        };
    }
    const cleanSecret = String(hmacSecret || '');
    const actualSig = String(receipt.commitSignature || '').trim().toLowerCase();
    if (requireSignature && (!cleanSecret || !actualSig)) {
        return {
            ok: false,
            status: 409,
            code: 'missing_receipt_signature',
            reason: 'Preview-to-commit receipt requires a verified HMAC signature.',
        };
    }
    if (cleanSecret) {
        if (!actualSig) {
            return {
                ok: false,
                status: 409,
                code: 'missing_receipt_signature',
                reason: 'Preview-to-commit receipt is missing required HMAC signature.',
            };
        }
        const expectedSig = await computeReceiptHmacHexAsync(cleanSecret, recomputedCommit);
        if (!timingSafeHexEqual(expectedSig, actualSig)) {
            return {
                ok: false,
                status: 409,
                code: 'invalid_receipt_signature',
                reason: 'Preview-to-commit receipt HMAC signature verification failed.',
            };
        }
    }
    const cleanSubmittedCommit = String(submittedCommitDigest || '').trim().toLowerCase();
    if (cleanSubmittedCommit && !timingSafeHexEqual(cleanSubmittedCommit, String(receipt.commitDigestSha256).toLowerCase())) {
        return {
            ok: false,
            status: 409,
            code: 'commit_digest_mismatch',
            reason: 'Submitted commit digest does not match preview receipt.',
        };
    }
    const actualArgDigest = submittedArgDigestSha256
        ? String(submittedArgDigestSha256).trim().toLowerCase()
        : (args && typeof args === 'object' ? await computeArgDigestSha256Async(cleanTool, args) : '');
    if (!allowEditedArgs && actualArgDigest && receipt.argDigestSha256 && actualArgDigest !== String(receipt.argDigestSha256).toLowerCase()) {
        return {
            ok: false,
            status: 409,
            code: 'receipt_arg_mismatch',
            reason: 'Committed arguments diverge from the previewed receipt digest.',
        };
    }
    const cleanEpoch = String(externalStateEpoch || '').trim();
    if (cleanEpoch && receipt.externalStateEpoch && cleanEpoch !== String(receipt.externalStateEpoch).trim()) {
        return {
            ok: false,
            status: 409,
            code: 'stale_external_state',
            reason: 'External workspace state changed since this preview receipt was issued.',
        };
    }
    return {
        ok: true,
        receiptId: String(receipt.receiptId || ''),
        commitDigestSha256: String(receipt.commitDigestSha256),
        argDigestSha256: actualArgDigest || String(receipt.argDigestSha256 || ''),
    };
}
//# sourceMappingURL=structural-policy.js.map