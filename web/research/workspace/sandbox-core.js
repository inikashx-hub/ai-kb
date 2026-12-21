/**
 * Pure browser WASM Sandbox core utilities:
 * - Gemini function declarations (`wasm_run_python`, `wasm_run_js`)
 * - Input validation & timeout clamping
 * - OPFS scratch path sanitization & LRU eviction planner
 * - Output sanitization (via `scanAndSanitizeInboundContent`) & SVG/table normalization
 * - Client-tool pause/resume request builders & starter study snippets
 */
import { scanAndSanitizeInboundContent } from '../security/security-core.js';
export const SANDBOX_TOOL_NAMES = new Set(['wasm_run_python', 'wasm_run_js']);
export const VM_WORKSPACE_TOOL_NAMES = new Set([
    'vm_exec',
    'vm_list_files',
    'vm_read_file',
    'vm_write_file',
    'vm_edit_file',
]);
export const ALL_SANDBOX_TOOL_NAMES = new Set([
    ...SANDBOX_TOOL_NAMES,
    ...VM_WORKSPACE_TOOL_NAMES,
]);
export const VM_EXEC_ALLOWED_COMMANDS = new Set([
    'python3',
    'node',
    'ls',
    'cat',
    'head',
    'tail',
    'wc',
    'grep',
    'mkdir',
    'cp',
    'mv',
    'touch',
    'pwd',
    'echo',
    'stat',
    'find',
]);
export const VM_DEV_EXEC_ALLOWED_COMMANDS = new Set([
    ...VM_EXEC_ALLOWED_COMMANDS,
    'git',
    'npm',
    'pnpm',
    'bun',
    'npx',
    'uv',
    'pytest',
    'tsc',
    'eslint',
    'rg',
    'cargo',
    'go',
    'make',
    'gh',
]);
export const DEV_EXEC_BLOCKED_PATTERNS = [
    /[;&|`$<>]/,
    /\$\(/,
    /\bext::/i,
    /core\.sshCommand/i,
    /core\.fsmonitor/i,
    /upload-pack/i,
    /receive-pack/i,
];
export const SANDBOX_LANGUAGES = new Set(['python', 'javascript']);
export const SANDBOX_CACHE_NAME = 'aikb-wasm-runtime-v1';
export const SANDBOX_AUTO_RUN_STORAGE_KEY = 'aikb_sandbox_auto_run_v1';
export const SANDBOX_MIN_TIMEOUT_MS = 1000;
export const SANDBOX_MAX_TIMEOUT_MS = 15000;
export const SANDBOX_DEFAULT_TIMEOUT_MS = 8000;
export const SANDBOX_MAX_CODE_CHARS = 32000;
export const SANDBOX_MAX_STDOUT_CHARS = 16000;
export const SANDBOX_MAX_FILES = 16;
export const SANDBOX_MAX_THREAD_DIRS = 5;
export const SANDBOX_MAX_SCRATCH_BYTES = 25 * 1024 * 1024;
export const SANDBOX_STARTER_SNIPPETS = [
    {
        id: 'di-ratio-check',
        label: 'DI Ratio Check',
        language: 'python',
        title: 'SBI PO DI Ratio & Growth Verification',
        code: [
            '# Verify SBI PO Mains Data Interpretation growth & ratios',
            'branches = [',
            '    {"branch": "North", "q1": 420, "q2": 504},',
            '    {"branch": "South", "q1": 360, "q2": 414},',
            '    {"branch": "East",  "q1": 280, "q2": 350},',
            '    {"branch": "West",  "q1": 440, "q2": 484},',
            ']',
            'rows = []',
            'total_q1 = sum(b["q1"] for b in branches)',
            'total_q2 = sum(b["q2"] for b in branches)',
            'for b in branches:',
            '    pct = round((b["q2"] - b["q1"]) * 100 / b["q1"], 2)',
            '    rows.append({"Branch": b["branch"], "Q1": b["q1"], "Q2": b["q2"], "YoY %": pct})',
            'print(f"Total Q1: {total_q1}, Total Q2: {total_q2}, Overall Growth: {round((total_q2 - total_q1) * 100 / total_q1, 2)}%")',
            'aikb_table(rows)',
        ].join('\n'),
    },
    {
        id: 'probability-sim',
        label: 'Probability Sim',
        language: 'python',
        title: 'Exact Combinatorics + Monte Carlo Probability Check',
        code: [
            'import math, random',
            '# Bag has 5 Red, 4 Blue, 3 Green balls. Draw 3 without replacement.',
            '# P(at least 2 Red)',
            'total_ways = math.comb(12, 3)',
            'fav_ways = math.comb(5, 2) * math.comb(7, 1) + math.comb(5, 3)',
            'exact = fav_ways / total_ways',
            '',
            'random.seed(42)',
            'trials = 20000',
            'bag = ["R"] * 5 + ["B"] * 4 + ["G"] * 3',
            'hits = sum(1 for _ in range(trials) if random.sample(bag, 3).count("R") >= 2)',
            'sim = hits / trials',
            'print(f"Exact: {fav_ways}/{total_ways} = {exact:.4f}")',
            'print(f"Monte Carlo ({trials} trials): {sim:.4f}")',
            'aikb_table([',
            '    {"Metric": "Favorable C(5,2)*C(7,1) + C(5,3)", "Value": fav_ways},',
            '    {"Metric": "Total C(12,3)", "Value": total_ways},',
            '    {"Metric": "Exact Probability", "Value": round(exact, 4)},',
            '    {"Metric": "Simulated Probability", "Value": round(sim, 4)},',
            '])',
        ].join('\n'),
    },
    {
        id: 'js-quick-test',
        label: 'JS Quick Test',
        language: 'javascript',
        title: 'Compound Interest vs Simple Interest Check',
        code: [
            '// Verify CI - SI difference over 2 & 3 years (SBI PO Quant)',
            'const principal = 24000;',
            'const ratePct = 12.5;',
            'const r = ratePct / 100;',
            'const rows = [1, 2, 3].map(years => {',
            '  const si = Math.round(principal * r * years * 100) / 100;',
            '  const ci = Math.round((principal * (Math.pow(1 + r, years) - 1)) * 100) / 100;',
            '  return {',
            '    Years: years,',
            '    Principal: principal,',
            '    SI: si,',
            '    CI: ci,',
            '    "CI - SI": Math.round((ci - si) * 100) / 100,',
            '  };',
            '});',
            'console.log(`Principal INR ${principal} at ${ratePct}% p.a.`);',
            'outputTable(rows);',
            'rows[2];',
        ].join('\n'),
    },
];
export function getPackSandboxSnippets(pack = null) {
    const custom = pack?.workflows?.sandboxSnippets;
    if (Array.isArray(custom) && custom.length)
        return custom;
    return SANDBOX_STARTER_SNIPPETS;
}
export function isSandboxTool(name = '') {
    return SANDBOX_TOOL_NAMES.has(String(name || '').trim());
}
export function isVmWorkspaceTool(name = '') {
    return VM_WORKSPACE_TOOL_NAMES.has(String(name || '').trim());
}
export function isAnySandboxTool(name = '') {
    return ALL_SANDBOX_TOOL_NAMES.has(String(name || '').trim());
}
export const SERVER_ESCALATION_TOOL_NAMES = new Set([
    'bash',
    'sandbox_run_python',
    ...VM_WORKSPACE_TOOL_NAMES,
]);
const NATIVE_OR_NETWORK_PYTHON_RE = /(?:^|[^\w.])(?:import|from)\s+(?:pandas|matplotlib|pypdf|pypdf2|fitz|seaborn|scipy|sklearn|requests|httpx|urllib|aiohttp|subprocess|socket|shutil|pip|playwright|cv2|PIL)\b|os\.system\s*\(|popen\s*\(/im;
const NATIVE_OR_NETWORK_JS_RE = /\b(?:require|import)\s*\(?\s*['"](?:node:)?(?:child_process|fs|net|http|https|dgram|tls|playwright|puppeteer)['"]|\bfetch\s*\(|\bXMLHttpRequest\b/i;
const WORKSPACE_PATH_TARGET_RE = /(?:^|[\s"'`(])\/?workspace\/[a-zA-Z0-9._/-]+/i;
export function shouldEscalateSandboxTool({ toolName = '', code = '', args = {}, isAutonomous = false, isBackground = false, sandboxMode = 'cloud_vm', autoRun = false, hasOpenTab = true, } = {}) {
    const name = String(toolName || '').trim();
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const srcCode = String(code || safeArgs.code || '');
    if (isAutonomous || isBackground) {
        return { escalate: true, tier: 'server_sandbox', reason: 'autonomous_execution', detectedPackages: [] };
    }
    if (SERVER_ESCALATION_TOOL_NAMES.has(name)) {
        return { escalate: true, tier: 'server_sandbox', reason: 'server_or_shell_tool', detectedPackages: [] };
    }
    const inputKeys = safeArgs.inputFiles && typeof safeArgs.inputFiles === 'object' ? Object.keys(safeArgs.inputFiles) : [];
    const targetsWorkspace = WORKSPACE_PATH_TARGET_RE.test(srcCode) ||
        WORKSPACE_PATH_TARGET_RE.test(String(safeArgs.path || '')) ||
        WORKSPACE_PATH_TARGET_RE.test(String(safeArgs.cwd || '')) ||
        inputKeys.some(k => /(?:^|\/)workspace\//i.test(String(k || '')));
    if (targetsWorkspace) {
        return { escalate: true, tier: 'server_sandbox', reason: 'workspace_files_targeted', detectedPackages: [] };
    }
    const detectedPackages = [];
    const pyMatches = srcCode.match(new RegExp(NATIVE_OR_NETWORK_PYTHON_RE.source, 'gim'));
    if (pyMatches)
        detectedPackages.push(...pyMatches.map(m => m.trim()));
    const jsMatches = srcCode.match(new RegExp(NATIVE_OR_NETWORK_JS_RE.source, 'gi'));
    if (jsMatches)
        detectedPackages.push(...jsMatches.map(m => m.trim()));
    if (detectedPackages.length > 0) {
        return {
            escalate: true,
            tier: 'server_sandbox',
            reason: 'native_or_network_package',
            detectedPackages: Array.from(new Set(detectedPackages)).slice(0, 8),
        };
    }
    if (!hasOpenTab) {
        return { escalate: true, tier: 'server_sandbox', reason: 'no_open_browser_tab', detectedPackages: [] };
    }
    const normalizedMode = String(sandboxMode || '').trim().toLowerCase();
    if (normalizedMode === 'browser_tier0' || (autoRun && normalizedMode === 'tier0_auto')) {
        return { escalate: false, tier: 'tier0_wasm', reason: 'tier0_browser_eligible', detectedPackages: [] };
    }
    if (normalizedMode === 'cloud_vm') {
        return { escalate: true, tier: 'server_sandbox', reason: 'cloud_vm_mode', detectedPackages: [] };
    }
    return { escalate: false, tier: 'tier0_wasm', reason: 'tier0_browser_eligible', detectedPackages: [] };
}
export function normalizeSandboxLanguage(raw = '') {
    const clean = String(raw || '').trim().toLowerCase();
    if (clean === 'py' || clean === 'python')
        return 'python';
    if (clean === 'js' || clean === 'javascript')
        return 'javascript';
    return '';
}
export function getSandboxLanguageForTool(toolName = '') {
    const clean = String(toolName || '').trim();
    if (clean === 'wasm_run_python')
        return 'python';
    if (clean === 'wasm_run_js')
        return 'javascript';
    return '';
}
export function clampSandboxTimeout(rawMs) {
    const num = Number(rawMs);
    if (!Number.isFinite(num))
        return SANDBOX_DEFAULT_TIMEOUT_MS;
    return Math.min(SANDBOX_MAX_TIMEOUT_MS, Math.max(SANDBOX_MIN_TIMEOUT_MS, Math.round(num)));
}
export function sanitizeScratchThreadId(rawId = '') {
    const clean = String(rawId || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 64);
    return clean || 'default-scratch';
}
export function sanitizeScratchFilename(rawName = '') {
    const name = String(rawName || '').trim().replace(/\\/g, '/');
    if (!name || name.includes('..') || name.startsWith('/') || /[\x00-\x1f\x7f]/.test(name)) {
        return '';
    }
    const base = name.split('/').pop() || '';
    if (!base || base.startsWith('.'))
        return '';
    const safe = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96);
    return safe;
}
export function normalizeWorkspaceRelPath(rawPath = '', { allowEmpty = false } = {}) {
    const raw = String(rawPath ?? '').trim();
    if (!raw)
        return allowEmpty ? '' : '';
    if (raw.length > 200 || raw.includes('\\') || /[\x00-\x1f\x7f]/.test(raw))
        return null;
    if (raw.startsWith('/'))
        return null;
    const parts = raw.split('/').filter(Boolean);
    if (!parts.length)
        return allowEmpty ? '' : null;
    const cleanParts = [];
    for (const part of parts) {
        if (part === '.' || part === '..' || part.startsWith('.'))
            return null;
        if (!/^[a-zA-Z0-9._-]{1,80}$/.test(part))
            return null;
        cleanParts.push(part);
    }
    return cleanParts.join('/');
}
const SANDBOX_TOOL_DEFS = [
    {
        name: 'wasm_run_python',
        description: 'Execute Python 3 safely in the isolated workspace VM (or local browser WASM in Tier-0 offline mode). Workspace files saved here persist across steps and scheduled background routines.',
        parameters: {
            type: 'OBJECT',
            properties: {
                code: {
                    type: 'STRING',
                    description: 'Self-contained Python 3 script to run in the isolated sandbox.',
                },
                inputFiles: {
                    type: 'OBJECT',
                    description: 'Optional map of filename -> UTF-8 text content mounted into /workspace.',
                },
                timeoutMs: {
                    type: 'INTEGER',
                    description: 'Execution timeout in milliseconds (1000-15000, default 8000).',
                },
            },
            required: ['code'],
        },
    },
    {
        name: 'wasm_run_js',
        description: 'Execute JavaScript (ES2022) safely in the isolated workspace VM (or local Web Worker in Tier-0 offline mode). Ideal for numeric verification, financial formulas, and generating tables/JSON artifacts.',
        parameters: {
            type: 'OBJECT',
            properties: {
                code: {
                    type: 'STRING',
                    description: 'Self-contained ES2022 JavaScript snippet to run in the isolated sandbox.',
                },
                inputFiles: {
                    type: 'OBJECT',
                    description: 'Optional map of filename -> UTF-8 text content mounted into /workspace.',
                },
                timeoutMs: {
                    type: 'INTEGER',
                    description: 'Execution timeout in milliseconds (1000-15000, default 8000).',
                },
            },
            required: ['code'],
        },
    },
    {
        name: 'vm_list_files',
        description: 'List persistent files inside the Cloud VM /workspace directory (or a subdirectory). Files persist across turns, server restarts, and scheduled routines.',
        parameters: {
            type: 'OBJECT',
            properties: {
                dirPath: {
                    type: 'STRING',
                    description: 'Optional relative subdirectory path inside /workspace (empty for root).',
                },
            },
        },
    },
    {
        name: 'vm_read_file',
        description: 'Read a UTF-8 file stored inside the persistent Cloud VM /workspace directory.',
        parameters: {
            type: 'OBJECT',
            properties: {
                path: {
                    type: 'STRING',
                    description: 'Relative file path inside /workspace (e.g. "notes/di-formulas.md").',
                },
                maxChars: {
                    type: 'INTEGER',
                    description: 'Maximum characters to return (default 16000).',
                },
            },
            required: ['path'],
        },
    },
    {
        name: 'vm_write_file',
        description: 'Create or overwrite a UTF-8 file inside the persistent Cloud VM /workspace directory (scripts, CSV datasets, Markdown deliverables).',
        parameters: {
            type: 'OBJECT',
            properties: {
                path: {
                    type: 'STRING',
                    description: 'Relative file path inside /workspace (e.g. "artifacts/mock-report.md").',
                },
                content: {
                    type: 'STRING',
                    description: 'UTF-8 text content to write to the file.',
                },
            },
            required: ['path', 'content'],
        },
    },
    {
        name: 'vm_edit_file',
        description: 'Replace an exact text snippet inside an existing file in the persistent Cloud VM /workspace directory.',
        parameters: {
            type: 'OBJECT',
            properties: {
                path: {
                    type: 'STRING',
                    description: 'Relative file path inside /workspace.',
                },
                oldText: {
                    type: 'STRING',
                    description: 'Exact substring currently in the file to replace.',
                },
                newText: {
                    type: 'STRING',
                    description: 'Replacement UTF-8 text.',
                },
            },
            required: ['path', 'oldText', 'newText'],
        },
    },
    {
        name: 'vm_exec',
        description: 'Execute a safe allowlisted workspace utility or script command inside /workspace without a shell (supports python3, node, ls, cat, head, tail, wc, grep, mkdir, cp, mv, touch, pwd, stat, find).',
        parameters: {
            type: 'OBJECT',
            properties: {
                command: {
                    type: 'STRING',
                    description: 'Allowlisted binary name (e.g. "python3", "node", "ls", "grep", "wc").',
                },
                args: {
                    type: 'ARRAY',
                    items: { type: 'STRING' },
                    description: 'Argument array passed directly without shell expansion.',
                },
                cwd: {
                    type: 'STRING',
                    description: 'Optional relative working directory inside /workspace.',
                },
                timeoutMs: {
                    type: 'INTEGER',
                    description: 'Execution timeout in milliseconds (1000-15000, default 8000).',
                },
            },
            required: ['command'],
        },
    },
];
export function getSandboxToolDeclarations({ includeVmTools = true } = {}) {
    return SANDBOX_TOOL_DEFS
        .filter(d => includeVmTools || !VM_WORKSPACE_TOOL_NAMES.has(d.name))
        .map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
    }));
}
export function getSandboxToolSchema(toolName = '') {
    const def = SANDBOX_TOOL_DEFS.find(d => d.name === String(toolName || '').trim());
    if (!def)
        return { type: 'object', properties: {} };
    const props = {};
    for (const [k, v] of Object.entries(def.parameters.properties || {})) {
        const val = v;
        props[k] = {
            type: String(val.type || 'STRING').toLowerCase(),
            ...(val.items && typeof val.items === 'object'
                ? { items: { ...val.items, type: String(val.items.type || 'STRING').toLowerCase() } }
                : {}),
            ...(val.description ? { description: val.description } : {}),
        };
    }
    return {
        type: 'object',
        properties: props,
        required: Array.isArray(def.parameters.required) ? [...def.parameters.required] : [],
    };
}
export function validateSandboxArgs(toolName = '', rawArgs = {}) {
    const lang = getSandboxLanguageForTool(toolName) || normalizeSandboxLanguage(rawArgs?.language);
    if (!lang) {
        return { ok: false, error: `Unsupported sandbox tool or language "${toolName}".` };
    }
    const code = typeof rawArgs?.code === 'string' ? rawArgs.code : '';
    if (!code.trim()) {
        return { ok: false, error: 'Sandbox code string is required.' };
    }
    if (code.length > SANDBOX_MAX_CODE_CHARS) {
        return {
            ok: false,
            error: `Sandbox code exceeds ${SANDBOX_MAX_CODE_CHARS} characters.`,
        };
    }
    const cleanFiles = {};
    if (rawArgs?.inputFiles && typeof rawArgs.inputFiles === 'object' && !Array.isArray(rawArgs.inputFiles)) {
        let count = 0;
        for (const [rawKey, rawVal] of Object.entries(rawArgs.inputFiles)) {
            if (count >= SANDBOX_MAX_FILES)
                break;
            const safeName = sanitizeScratchFilename(rawKey);
            if (!safeName)
                continue;
            cleanFiles[safeName] = String(rawVal ?? '').slice(0, 200_000);
            count += 1;
        }
    }
    return {
        ok: true,
        language: lang,
        code,
        inputFiles: cleanFiles,
        timeoutMs: clampSandboxTimeout(rawArgs?.timeoutMs),
    };
}
export function validateVmToolArgs(toolName = '', rawArgs = {}) {
    const name = String(toolName || '').trim();
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    if (name === 'vm_list_files') {
        const dir = normalizeWorkspaceRelPath(args.dirPath || '', { allowEmpty: true });
        if (dir === null)
            return { ok: false, error: 'Invalid workspace directory path.' };
        return { ok: true, dirPath: dir };
    }
    if (name === 'vm_read_file') {
        const filePath = normalizeWorkspaceRelPath(args.path || '');
        if (!filePath)
            return { ok: false, error: 'Valid workspace file path is required.' };
        const maxChars = Math.max(256, Math.min(80_000, Math.round(Number(args.maxChars || 16_000) || 16_000)));
        return { ok: true, path: filePath, maxChars };
    }
    if (name === 'vm_write_file') {
        const filePath = normalizeWorkspaceRelPath(args.path || '');
        if (!filePath)
            return { ok: false, error: 'Valid workspace file path is required.' };
        if (typeof args.content !== 'string')
            return { ok: false, error: 'String content is required.' };
        if (args.content.length > 400_000)
            return { ok: false, error: 'File content exceeds 400KB limit.' };
        return { ok: true, path: filePath, content: args.content };
    }
    if (name === 'vm_edit_file') {
        const filePath = normalizeWorkspaceRelPath(args.path || '');
        if (!filePath)
            return { ok: false, error: 'Valid workspace file path is required.' };
        const oldText = typeof args.oldText === 'string' ? args.oldText : '';
        const newText = typeof args.newText === 'string' ? args.newText : '';
        if (!oldText)
            return { ok: false, error: 'oldText string is required.' };
        if (newText.length > 400_000)
            return { ok: false, error: 'Edited file content exceeds 400KB limit.' };
        return { ok: true, path: filePath, oldText, newText };
    }
    if (name === 'vm_exec') {
        const command = String(args.command || '').trim();
        if (!VM_EXEC_ALLOWED_COMMANDS.has(command)) {
            return { ok: false, error: `Command "${command || '(empty)'}" is not in the allowed workspace binary list.` };
        }
        const rawArgList = Array.isArray(args.args) ? args.args.slice(0, 24) : [];
        const cleanArgs = [];
        for (const a of rawArgList) {
            const s = String(a ?? '');
            if (s.length > 2000 || /\0/.test(s))
                return { ok: false, error: 'Invalid argument in vm_exec.' };
            if ((s.includes('..') && (s.includes('/') || s.includes('\\'))) || /^\/(etc|proc|sys|dev|var|usr|root|home)\b/i.test(s)) {
                return { ok: false, error: 'Path argument outside workspace is not allowed.' };
            }
            cleanArgs.push(s);
        }
        const cwd = normalizeWorkspaceRelPath(args.cwd || '', { allowEmpty: true });
        if (cwd === null)
            return { ok: false, error: 'Invalid cwd path.' };
        return {
            ok: true,
            command,
            args: cleanArgs,
            cwd,
            timeoutMs: clampSandboxTimeout(args.timeoutMs),
        };
    }
    return { ok: false, error: `Unknown VM workspace tool "${name}".` };
}
export function buildSandboxClientToolRequest({ approvalId = '', callId = '', toolName = 'wasm_run_python', args = {}, modelNodeId = '', jobId = '', runtime = 'express', } = {}) {
    const language = getSandboxLanguageForTool(toolName) || 'python';
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? { ...args } : {};
    const previewCode = String(safeArgs.code || '').trim().slice(0, 180).replace(/\s+/g, ' ');
    return {
        kind: 'client_tool_request',
        approvalCategory: 'sandbox',
        question: `Run ${language === 'python' ? 'Python (WASM)' : 'JavaScript (Worker)'} verification script in your browser sandbox?`,
        detail: previewCode || `${toolName}()`,
        options: ['Run in Sandbox', 'Deny'],
        modelNodeId: String(modelNodeId || ''),
        resolvedAnswer: '',
        pendingToolAction: {
            approvalId: String(approvalId || `appr-sbx-${Date.now().toString(36)}`).slice(0, 80),
            callId: String(callId || `tc-sbx-${Date.now().toString(36)}`).slice(0, 80),
            category: 'sandbox',
            isClientSandbox: true,
            language,
            serverId: 'browser-wasm-sandbox',
            serverName: 'Browser WASM Sandbox',
            toolName: String(toolName || 'wasm_run_python'),
            rawToolName: String(toolName || 'wasm_run_python'),
            args: safeArgs,
            inputSchema: getSandboxToolSchema(toolName),
            summary: `Sandbox (${language}) → ${previewCode.slice(0, 120)}`.slice(0, 320),
            jobId: String(jobId || '').slice(0, 64),
            runtime: String(runtime || 'express').slice(0, 24),
        },
    };
}
export function sanitizeSvgMarkup(rawSvg = '') {
    const src = String(rawSvg || '').trim();
    if (!src || !/<svg[\s>]/i.test(src))
        return '';
    if (src.length > 120_000)
        return '';
    const cleaned = src
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
        .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
        .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript|data:text\/html)[^"]*"|'\s*(?:javascript|data:text\/html)[^']*')/gi, '');
    const match = cleaned.match(/<svg[\s\S]*?<\/svg>/i);
    return match ? match[0] : '';
}
function formatCellValue(v) {
    if (v === null || v === undefined)
        return '';
    if (typeof v === 'object') {
        try {
            return JSON.stringify(v).slice(0, 120);
        }
        catch {
            return String(v).slice(0, 120);
        }
    }
    return String(v).slice(0, 120);
}
export function parseSandboxTableData(raw) {
    if (!raw)
        return null;
    let data = raw;
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed.startsWith('[') && !trimmed.startsWith('{'))
            return null;
        try {
            data = JSON.parse(trimmed);
        }
        catch {
            return null;
        }
    }
    if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.columns) && Array.isArray(data.rows)) {
        const cols = data.columns.slice(0, 12).map((c) => String(c ?? '').slice(0, 64));
        const rows = data.rows.slice(0, 50).map((r) => Array.isArray(r)
            ? cols.map((_, idx) => formatCellValue(r[idx]))
            : cols.map((c) => formatCellValue(r?.[c])));
        return cols.length && rows.length ? { columns: cols, rows } : null;
    }
    if (Array.isArray(data) && data.length > 0) {
        if (Array.isArray(data[0])) {
            const header = data[0].slice(0, 12).map((c, idx) => String(c ?? `Col ${idx + 1}`).slice(0, 64));
            const rows = data.slice(1, 51).map((r) => header.map((_, idx) => formatCellValue(Array.isArray(r) ? r[idx] : '')));
            return header.length ? { columns: header, rows } : null;
        }
        if (data[0] && typeof data[0] === 'object') {
            const colSet = new Set();
            for (const item of data.slice(0, 50)) {
                if (!item || typeof item !== 'object')
                    continue;
                for (const k of Object.keys(item)) {
                    if (colSet.size < 12)
                        colSet.add(String(k).slice(0, 64));
                }
            }
            const cols = Array.from(colSet);
            if (!cols.length)
                return null;
            const rows = data.slice(0, 50).map((item) => cols.map(c => formatCellValue(item?.[c])));
            return { columns: cols, rows };
        }
    }
    return null;
}
export function sanitizeSandboxResult(rawResult = {}, { toolName = 'wasm_run_python', language = '' } = {}) {
    const res = rawResult && typeof rawResult === 'object' ? rawResult : {};
    const resolvedLang = normalizeSandboxLanguage(language || res.language || getSandboxLanguageForTool(toolName)) || 'python';
    const rawStdout = String(res.stdout ?? '').slice(0, SANDBOX_MAX_STDOUT_CHARS);
    const rawStderr = String(res.stderr ?? '').slice(0, 6000);
    const rawReturn = res.returnValue !== undefined && res.returnValue !== null ? String(res.returnValue).slice(0, 6000) : '';
    const stdoutScan = scanAndSanitizeInboundContent(rawStdout, {
        sourceKind: 'sandbox',
        sourceName: `${resolvedLang}:stdout`,
        maxChars: SANDBOX_MAX_STDOUT_CHARS,
    });
    const stderrScan = scanAndSanitizeInboundContent(rawStderr, {
        sourceKind: 'sandbox',
        sourceName: `${resolvedLang}:stderr`,
        maxChars: 6000,
    });
    const retScan = rawReturn
        ? scanAndSanitizeInboundContent(rawReturn, {
            sourceKind: 'sandbox',
            sourceName: `${resolvedLang}:return`,
            maxChars: 6000,
        })
        : { text: '', wrappedText: '', flagged: false, reasons: [] };
    const tableData = parseSandboxTableData(res.tableData) ||
        parseSandboxTableData(rawReturn) ||
        parseSandboxTableData(rawStdout);
    const svgOutput = sanitizeSvgMarkup(res.svgOutput || '');
    const filesCreated = Array.isArray(res.filesCreated)
        ? res.filesCreated
            .map((f) => sanitizeScratchFilename(typeof f === 'string' ? f : f?.name))
            .filter(Boolean)
            .slice(0, SANDBOX_MAX_FILES)
        : [];
    const durationMs = Number.isFinite(Number(res.durationMs))
        ? Math.max(0, Math.round(Number(res.durationMs)))
        : 0;
    const ok = Boolean(res.ok) && !res.error;
    const error = res.error ? String(res.error).slice(0, 1000) : '';
    const flagged = Boolean(stdoutScan.flagged || stderrScan.flagged || retScan.flagged);
    return {
        ok,
        language: resolvedLang,
        stdout: stdoutScan.text || '',
        stderr: stderrScan.text || '',
        returnValue: retScan.text || '',
        sanitizedStdout: stdoutScan.wrappedText || '',
        tableData: tableData || null,
        svgOutput,
        filesCreated,
        durationMs,
        flagged,
        ...(error ? { error } : {}),
    };
}
export function planOpfsScratchEviction(entries = [], { activeThreadId = '', maxThreads = SANDBOX_MAX_THREAD_DIRS, maxTotalBytes = SANDBOX_MAX_SCRATCH_BYTES, } = {}) {
    const cleanActive = activeThreadId ? sanitizeScratchThreadId(activeThreadId) : '';
    const normalized = (Array.isArray(entries) ? entries : [])
        .filter(e => e && typeof e.threadId === 'string' && e.threadId.trim())
        .map(e => ({
        threadId: e.threadId.trim(),
        lastUsedMs: Number(e.lastUsedMs || 0),
        bytes: Math.max(0, Number(e.bytes || 0)),
    }))
        .sort((a, b) => {
        if (a.threadId === cleanActive && b.threadId !== cleanActive)
            return 1;
        if (b.threadId === cleanActive && a.threadId !== cleanActive)
            return -1;
        return a.lastUsedMs - b.lastUsedMs;
    });
    const evict = [];
    let totalBytes = normalized.reduce((acc, item) => acc + item.bytes, 0);
    const remaining = [...normalized];
    while (remaining.length > maxThreads || (totalBytes > maxTotalBytes && remaining.length > 1)) {
        const victimIdx = remaining.findIndex(item => item.threadId !== cleanActive);
        const idx = victimIdx >= 0 ? victimIdx : 0;
        const [victim] = remaining.splice(idx, 1);
        if (!victim)
            break;
        evict.push(victim.threadId);
        totalBytes = Math.max(0, totalBytes - victim.bytes);
    }
    return evict;
}
export function buildSavedSandboxArtifact({ title = '', language = 'python', code = '', result = null, threadTitle = 'Sandbox Runner', } = {}) {
    const lang = normalizeSandboxLanguage(language) || 'python';
    const cleanTitle = String(title || `${lang === 'python' ? 'Python' : 'JS'} Verification Snapshot`)
        .trim()
        .slice(0, 96);
    const fence = lang === 'python' ? 'python' : 'javascript';
    const sections = [`### ${cleanTitle}`, '', `\`\`\`${fence}\n${String(code || '').trim()}\n\`\`\``];
    if (result && typeof result === 'object') {
        sections.push('', `**Execution:** ${result.ok ? 'Verified' : 'Error'} · ${Number(result.durationMs || 0)}ms`);
        if (result.stdout) {
            sections.push('', '**Stdout:**', `\`\`\`text\n${String(result.stdout).trim()}\n\`\`\``);
        }
        if (result.returnValue) {
            sections.push('', '**Return Value:**', `\`\`\`text\n${String(result.returnValue).trim()}\n\`\`\``);
        }
        if (result.tableData?.columns?.length && result.tableData?.rows?.length) {
            const cols = result.tableData.columns;
            const head = `| ${cols.join(' | ')} |`;
            const sep = `| ${cols.map(() => '---').join(' | ')} |`;
            const body = result.tableData.rows.map((r) => `| ${r.map(c => String(c ?? '').replace(/\|/g, '\\|')).join(' | ')} |`);
            sections.push('', '**Table Output:**', head, sep, ...body);
        }
        if (result.stderr) {
            sections.push('', '**Stderr:**', `\`\`\`text\n${String(result.stderr).trim()}\n\`\`\``);
        }
    }
    const slug = cleanTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'sandbox-run';
    return {
        id: `art-sbx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: cleanTitle,
        type: 'markdown',
        artifactKey: `sandbox-${slug}`,
        content: sections.join('\n'),
        sourceLabel: threadTitle || 'Browser WASM Sandbox',
        sandboxSnapshot: {
            language: lang,
            code: String(code || ''),
        },
    };
}
//# sourceMappingURL=sandbox-core.js.map