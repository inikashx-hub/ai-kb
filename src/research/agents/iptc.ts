/**
 * Interactive Stateful Programmatic Tool Calling (I-PTC, arXiv:2611.01446).
 *
 * Allows an agent to compose read-only tool calls in compact JavaScript loops,
 * filter/aggregate intermediate payloads before returning to the model context,
 * self-correct from errors inline, and persist JSON state across turns in a run.
 *
 * Pure, runtime-agnostic definitions & admission policies (zero Node/DOM globals).
 */

import { scanAndSanitizeInboundContent } from '../security/security-core.js';
import { inspectOutboundPayloadDlp } from '../security/security-core.js';
import { evaluateCapabilityDataFlow } from '../security/capability-isolation.js';
import { evaluateProgentToolCall } from '../security/progent-policy.js';
import { evaluateRacStepAuthorization } from '../security/rac-lineage.js';
import { CODING_WRITE_TOOL_NAMES, isCodingReadTool, isCodingTool } from '../workspace/coding-session.js';
import { isToolAllowedByConnectors } from '../workspace/duet/duet-routines.js';
import { isSandboxTool, isVmWorkspaceTool } from '../workspace/sandbox-core.js';
import { isWebCredentialTool, isWebInteractiveTool } from '../workspace/web-runner.js';
import { isWorkspaceWriteTool } from '../workspace/workspace-core.js';

export const PTC_TOOL_NAME = 'ptc_exec';

export const PTC_DEFAULT_TIMEOUT_MS = 8000;
export const PTC_MIN_TIMEOUT_MS = 1000;
export const PTC_MAX_TIMEOUT_MS = 15000;
export const PTC_MAX_CODE_CHARS = 24_000;
export const PTC_DEFAULT_MAX_CALLS = 16;
export const PTC_MAX_CALLS_CAP = 24;
export const PTC_MAX_BATCH_SIZE = 6;
export const PTC_MAX_STATE_BYTES = 64 * 1024;
export const PTC_MAX_STDOUT_CHARS = 6000;
export const PTC_MAX_RESULT_CHARS = 12_000;
export const PTC_MAX_VAR_VALUE_CHARS = 16_000;

export const PTC_FORBIDDEN_NESTED_TOOLS = new Set([
  'ptc_exec',
  'read_run_artifact',
  'restore_tool_output',
  'scs_read',
  'declassify_run_artifact',
  'narrow_run_policy',
  'discover_mcp_tools',
  'start_focus',
  'complete_focus',
  'checkpoint_focus',
  'consolidate_phase',
  'wasm_run_python',
  'wasm_run_js',
  'vm_write_file',
  'vm_edit_file',
  'vm_exec',
  'code_session_start',
  'code_plan',
  'code_write_file',
  'code_edit_file',
  'code_apply_patch',
  'code_lsp_rename',
  'code_rollback',
  'code_exec',
  'code_git_pr',
  'code_inspect',
]);

export const PTC_BUILTIN_READ_TOOLS = new Set([
  'search_kb_hybrid',
  'grep_kb_corpus',
  'read_topic_mastery',
  'read_pack_section',
  'get_weak_radar_and_clusters',
  'query_episodic_timeline',
  'ws_calendar_list_events',
  'ws_gmail_search_messages',
  'ws_drive_search_files',
  'ws_drive_read_file',
  'ws_tasks_list',
  'ws_morning_brief_sync',
  'web_browse_extract',
  'vm_list_files',
  'vm_read_file',
  'code_localize',
  'code_glob',
  'code_grep',
  'code_read_file',
  'code_diagnostics',
  'code_diff',
  'code_lsp_hover',
  'code_lsp_definition',
  'code_lsp_references',
  'code_lsp_symbols',
]);

export interface PtcCodeHarnessBindingSpec {
  method: string;
  toolName: string;
  signature: string;
  description: string;
}

export const PTC_CODE_TOOL_BINDINGS: readonly PtcCodeHarnessBindingSpec[] = Object.freeze([
  {
    method: 'localize',
    toolName: 'code_localize',
    signature: 'code.localize(query, { topK?, maxFiles?, sessionId? })',
    description: 'Build/reuse the epoch-pinned repo graph and return ranked files + symbol neighborhood.',
  },
  {
    method: 'glob',
    toolName: 'code_glob',
    signature: 'code.glob(pattern?, { dirPath?, maxResults?, sessionId? })',
    description: 'List files matching a glob pattern inside the worktree.',
  },
  {
    method: 'grep',
    toolName: 'code_grep',
    signature: 'code.grep(pattern, { glob?, caseInsensitive?, includeSnippets?, contextLines?, maxResults?, sessionId? })',
    description: 'Search code inside the worktree.',
  },
  {
    method: 'readFile',
    toolName: 'code_read_file',
    signature: 'code.readFile(path, { startLine?, endLine?, sessionId? })',
    description: 'Read a line-numbered file slice.',
  },
  {
    method: 'readFiles',
    toolName: 'code_read_file',
    signature: 'code.readFiles(paths, { startLine?, endLine?, sessionId? })',
    description: 'Batch-read multiple worktree files in parallel chunks.',
  },
  {
    method: 'diagnostics',
    toolName: 'code_diagnostics',
    signature: 'code.diagnostics(path?, { sessionId? })',
    description: 'Run TypeScript, JS, Python, and JSON diagnostics.',
  },
  {
    method: 'diff',
    toolName: 'code_diff',
    signature: 'code.diff({ sessionId? })',
    description: 'Inspect git diff summary and patches.',
  },
  {
    method: 'lspSymbols',
    toolName: 'code_lsp_symbols',
    signature: 'code.lspSymbols(path, { sessionId? })',
    description: 'List document symbols via TypeScript LSP.',
  },
  {
    method: 'lspHover',
    toolName: 'code_lsp_hover',
    signature: 'code.lspHover(path, line, column, { sessionId? })',
    description: 'Inspect LSP hover signature and docs at 1-based line/column.',
  },
  {
    method: 'lspDefinition',
    toolName: 'code_lsp_definition',
    signature: 'code.lspDefinition(path, line, column, { sessionId? })',
    description: 'Jump to LSP definition location.',
  },
  {
    method: 'lspReferences',
    toolName: 'code_lsp_references',
    signature: 'code.lspReferences(path, line, column, { sessionId? })',
    description: 'Find all LSP symbol references.',
  },
  {
    method: 'traceSymbol',
    toolName: 'code_lsp_hover|code_lsp_definition|code_lsp_references',
    signature: 'code.traceSymbol(path, line, column, { sessionId? })',
    description: 'Run hover, definition, and references in one parallel batch.',
  },
]);

export interface PtcCodeCallOptions {
  sessionId?: string;
}

export interface PtcCodeHarnessApi {
  readonly sessionId: string;
  localize(query: string, opts?: PtcCodeCallOptions & { topK?: number; maxFiles?: number }): Promise<any>;
  glob(pattern?: string, opts?: PtcCodeCallOptions & { dirPath?: string; maxResults?: number }): Promise<any>;
  grep(
    pattern: string,
    opts?: PtcCodeCallOptions & {
      glob?: string;
      caseInsensitive?: boolean;
      includeSnippets?: boolean;
      contextLines?: number;
      maxResults?: number;
    }
  ): Promise<any>;
  readFile(path: string, opts?: PtcCodeCallOptions & { startLine?: number; endLine?: number }): Promise<any>;
  readFiles(paths: string[], opts?: PtcCodeCallOptions & { startLine?: number; endLine?: number }): Promise<any[]>;
  diagnostics(path?: string, opts?: PtcCodeCallOptions): Promise<any>;
  diff(opts?: PtcCodeCallOptions): Promise<any>;
  lspSymbols(path: string, opts?: PtcCodeCallOptions): Promise<any>;
  lspHover(path: string, line: number, column: number, opts?: PtcCodeCallOptions): Promise<any>;
  lspDefinition(path: string, line: number, column: number, opts?: PtcCodeCallOptions): Promise<any>;
  lspReferences(path: string, line: number, column: number, opts?: PtcCodeCallOptions): Promise<any>;
  traceSymbol(path: string, line: number, column: number, opts?: PtcCodeCallOptions): Promise<{
    ok: boolean;
    path: string;
    line: number;
    column: number;
    hover: any;
    definition: any;
    references: any;
  }>;
}

export const PTC_EXEC_DECLARATION = {
  name: PTC_TOOL_NAME,
  description:
    'Interactive Stateful Programmatic Tool Calling (I-PTC). Execute compact async JavaScript inside an isolated sandbox with `await callTool(name, args)`, `await callBatch([{ name, args }])`, typed read-only `code.*` worktree bindings (`code.localize`, `code.glob`, `code.grep`, `code.readFile`, `code.readFiles`, `code.diagnostics`, `code.diff`, `code.lspSymbols`, `code.lspHover`, `code.lspDefinition`, `code.lspReferences`, `code.traceSymbol` — auto-using the active `sessionId`), persistent JSON `state` across turns in this run, `vars` inputs, and `console.log`. Use this to batch multi-file searches, symbol traces, and read-only aggregations in one turn. Write/mutating tools (including `code_plan`, `code_edit_file`, `code_write_file`, `code_exec`) are blocked inside `ptc_exec` and must be called directly so policy/approval gates can run.',
  parameters: {
    type: 'OBJECT',
    properties: {
      code: {
        type: 'STRING',
        description:
          'Async JavaScript body (supports top-level `await` and `return`). Available bindings: `callTool(name, args)`, `callToolStrict(name, args)`, `callBatch(calls)`, frozen read-only `code` harness (`code.localize`, `code.glob`, `code.grep`, `code.readFile`, `code.readFiles`, `code.diagnostics`, `code.diff`, `code.lspSymbols`, `code.lspHover`, `code.lspDefinition`, `code.lspReferences`, `code.traceSymbol`), mutable persistent `state` object, `vars` object, and `console`.',
      },
      resetState: {
        type: 'BOOLEAN',
        description: 'If true, clears the persistent `state` object before executing `code` (default false).',
      },
      timeoutMs: {
        type: 'INTEGER',
        description: 'Execution timeout in milliseconds (default 8000, range 1000..15000).',
      },
      initialVars: {
        type: 'OBJECT',
        description: 'Optional read-only JSON variables exposed as `vars` inside the script.',
      },
    },
    required: ['code'],
  },
};

export interface PtcValidatedArgs {
  ok: boolean;
  error?: string;
  code: string;
  resetState: boolean;
  timeoutMs: number;
  initialVars: Record<string, any>;
}

export interface PtcNestedAdmissionResult {
  allowed: boolean;
  policyBlocked?: boolean;
  requiresApproval?: boolean;
  reason?: string;
  layerLabel?: string;
}

export interface PtcCallTraceEntry {
  seq: number;
  toolName: string;
  ok: boolean;
  policyBlocked?: boolean;
  durationMs: number;
  error?: string;
}

function isPlainObject(val: unknown): val is Record<string, any> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Normalize & size-bound a persistent JSON-serializable I-PTC state map.
 */
function stripForbiddenPrototypeKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripForbiddenPrototypeKeys);
  }
  if (isPlainObject(value)) {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      clean[k] = stripForbiddenPrototypeKeys(v);
    }
    return clean;
  }
  return value;
}

export function normalizePtcState(
  rawState: unknown,
  { maxBytes = PTC_MAX_STATE_BYTES }: { maxBytes?: number } = {}
): { state: Record<string, any>; bytes: number; truncated: boolean } {
  const cap = Math.max(1024, Math.min(256 * 1024, Number(maxBytes) || PTC_MAX_STATE_BYTES));
  if (!isPlainObject(rawState)) {
    return { state: {}, bytes: 2, truncated: false };
  }

  let parsed: Record<string, any>;
  try {
    const serialized = JSON.stringify(rawState);
    if (!serialized) return { state: {}, bytes: 2, truncated: false };
    const candidate = JSON.parse(serialized);
    if (!isPlainObject(candidate)) return { state: {}, bytes: 2, truncated: false };
    parsed = stripForbiddenPrototypeKeys(candidate) as Record<string, any>;
    const cleanSerialized = JSON.stringify(parsed);
    if (cleanSerialized.length <= cap) {
      return { state: parsed, bytes: cleanSerialized.length, truncated: false };
    }
  } catch (err: unknown) {
    console.warn('[iptc] normalizePtcState reset invalid state:', err instanceof Error ? err.message : String(err));
    return { state: {}, bytes: 2, truncated: true };
  }

  // Fit as many top-level keys (newest/last keys prioritized after oldest keys fit) as possible within byte budget
  const out: Record<string, any> = {};
  let truncated = true;
  const entries = Object.entries(parsed);
  for (let i = entries.length - 1; i >= 0; i--) {
    const [k, v] = entries[i];
    if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const trial = { ...out, [k]: v };
    try {
      const size = JSON.stringify(trial).length;
      if (size <= cap) {
        out[k] = v;
      }
    } catch (err: unknown) {
      console.warn('[iptc] skipped unserializable state key during truncation:', k, err instanceof Error ? err.message : String(err));
      truncated = true;
    }
  }
  const finalBytes = JSON.stringify(out).length;
  return { state: out, bytes: finalBytes, truncated };
}

export function validatePtcExecArgs(rawArgs: any = {}): PtcValidatedArgs {
  if (!isPlainObject(rawArgs)) {
    return {
      ok: false,
      error: 'ptc_exec arguments must be an object containing `code`.',
      code: '',
      resetState: false,
      timeoutMs: PTC_DEFAULT_TIMEOUT_MS,
      initialVars: {},
    };
  }
  const code = typeof rawArgs.code === 'string' ? rawArgs.code : '';
  if (!code.trim()) {
    return {
      ok: false,
      error: 'ptc_exec requires a non-empty JavaScript `code` string.',
      code: '',
      resetState: false,
      timeoutMs: PTC_DEFAULT_TIMEOUT_MS,
      initialVars: {},
    };
  }
  if (code.length > PTC_MAX_CODE_CHARS) {
    return {
      ok: false,
      error: `ptc_exec code exceeds maximum length of ${PTC_MAX_CODE_CHARS} characters.`,
      code: '',
      resetState: false,
      timeoutMs: PTC_DEFAULT_TIMEOUT_MS,
      initialVars: {},
    };
  }

  const resetState = Boolean(rawArgs.resetState);
  const rawTimeout = Number(rawArgs.timeoutMs);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.max(PTC_MIN_TIMEOUT_MS, Math.min(PTC_MAX_TIMEOUT_MS, Math.round(rawTimeout)))
    : PTC_DEFAULT_TIMEOUT_MS;

  let initialVars: Record<string, any> = {};
  if (isPlainObject(rawArgs.initialVars)) {
    try {
      const varsJson = JSON.stringify(rawArgs.initialVars);
      if (varsJson && varsJson.length <= PTC_MAX_VAR_VALUE_CHARS) {
        const parsed = JSON.parse(varsJson);
        if (isPlainObject(parsed)) {
          initialVars = stripForbiddenPrototypeKeys(parsed) as Record<string, any>;
        }
      } else {
        return {
          ok: false,
          error: `ptc_exec initialVars exceeds ${PTC_MAX_VAR_VALUE_CHARS} bytes.`,
          code: '',
          resetState,
          timeoutMs,
          initialVars: {},
        };
      }
    } catch {
      return {
        ok: false,
        error: 'ptc_exec initialVars must be JSON-serializable.',
        code: '',
        resetState,
        timeoutMs,
        initialVars: {},
      };
    }
  }

  return {
    ok: true,
    code,
    resetState,
    timeoutMs,
    initialVars,
  };
}

/**
 * Fail-closed gate for every nested `callTool(name, args)` inside `ptc_exec`.
 * Guarantees write/mutating, credential, VM-exec, recursive, and out-of-scope tools
 * cannot bypass human-in-the-loop approval or Progent/CaMeL/DLP policies.
 */
export function classifyPtcNestedToolAdmission(
  rawToolName = '',
  rawArgs: any = {},
  {
    mcpLookup = null as Map<string, any> | null,
    allowedConnectors = [] as any[],
    progentPolicy = null as any,
    ifcState = null as any,
    capabilityVars = {} as Record<string, any>,
    racState = null as any,
    sessionId = '',
    runId = '',
    workspaceId = '',
    round = 0,
  }: {
    mcpLookup?: Map<string, any> | null;
    allowedConnectors?: any[];
    progentPolicy?: any;
    ifcState?: any;
    capabilityVars?: Record<string, any>;
    racState?: any;
    sessionId?: string;
    runId?: string;
    workspaceId?: string;
    round?: number;
  } = {}
): PtcNestedAdmissionResult & { racViolationKind?: string; racRuleId?: string } {
  const toolName = String(rawToolName || '').trim();
  if (!toolName) {
    return {
      allowed: false,
      policyBlocked: true,
      reason: 'Nested tool name must be a non-empty string.',
      layerLabel: 'I-PTC Guard · Invalid Tool',
    };
  }
  if (!isPlainObject(rawArgs) && rawArgs !== undefined && rawArgs !== null) {
    return {
      allowed: false,
      policyBlocked: true,
      reason: `Nested call "${toolName}" arguments must be a JSON object.`,
      layerLabel: 'I-PTC Guard · Invalid Args',
    };
  }
  const args = isPlainObject(rawArgs) ? rawArgs : {};

  if (PTC_FORBIDDEN_NESTED_TOOLS.has(toolName)) {
    const isMutatingExec = toolName.startsWith('vm_') || toolName.startsWith('code_') || toolName.startsWith('wasm_');
    return {
      allowed: false,
      policyBlocked: true,
      requiresApproval: isMutatingExec,
      reason: `Tool "${toolName}" cannot run inside ptc_exec; invoke it directly outside ptc_exec.`,
      layerLabel: 'I-PTC Guard · Blocked Meta/Exec Tool',
    };
  }

  if (
    isWorkspaceWriteTool(toolName) ||
    isWebCredentialTool(toolName) ||
    isWebInteractiveTool(toolName) ||
    isSandboxTool(toolName) ||
    CODING_WRITE_TOOL_NAMES.has(toolName)
  ) {
    return {
      allowed: false,
      policyBlocked: true,
      requiresApproval: true,
      reason: `Write or interactive tool "${toolName}" requires direct execution with human approval outside ptc_exec.`,
      layerLabel: 'I-PTC Guard · HITL Write Required',
    };
  }

  if (isVmWorkspaceTool(toolName) && toolName !== 'vm_list_files' && toolName !== 'vm_read_file') {
    return {
      allowed: false,
      policyBlocked: true,
      requiresApproval: true,
      reason: `Mutating VM tool "${toolName}" must be called directly outside ptc_exec.`,
      layerLabel: 'I-PTC Guard · HITL VM Write Required',
    };
  }

  if (isCodingTool(toolName) && !isCodingReadTool(toolName)) {
    return {
      allowed: false,
      policyBlocked: true,
      requiresApproval: true,
      reason: `Mutating coding tool "${toolName}" must be called directly outside ptc_exec.`,
      layerLabel: 'I-PTC Guard · Coding Tool Restricted',
    };
  }

  const mcpEntry = mcpLookup instanceof Map ? mcpLookup.get(toolName) : null;
  if (toolName.startsWith('mcp__')) {
    if (!mcpEntry) {
      return {
        allowed: false,
        policyBlocked: true,
        reason: `MCP tool "${toolName}" is not active or registered in this workspace.`,
        layerLabel: 'I-PTC Guard · Unknown MCP Tool',
      };
    }
    if (mcpEntry.accessLevel !== 'read') {
      return {
        allowed: false,
        policyBlocked: true,
        requiresApproval: true,
        reason: `MCP write tool "${toolName}" requires direct human approval outside ptc_exec.`,
        layerLabel: 'I-PTC Guard · MCP Write Requires HITL',
      };
    }
  } else if (!PTC_BUILTIN_READ_TOOLS.has(toolName) && !mcpEntry) {
    return {
      allowed: false,
      policyBlocked: true,
      reason: `Tool "${toolName}" is not an allowed read-only tool inside ptc_exec.`,
      layerLabel: 'I-PTC Guard · Unknown Read Tool',
    };
  }

  const mcpBundle = mcpLookup instanceof Map ? { toolLookup: mcpLookup } : { toolLookup: new Map() };
  if (!isToolAllowedByConnectors(toolName, allowedConnectors, mcpBundle)) {
    return {
      allowed: false,
      policyBlocked: true,
      reason: `Tool "${toolName}" is outside this thread or routine's allowedConnectors scope.`,
      layerLabel: 'Scope Guard · Blocked',
    };
  }

  const dlp = inspectOutboundPayloadDlp(toolName, args);
  if (dlp.blocked) {
    return {
      allowed: false,
      policyBlocked: true,
      reason: dlp.blockReason || `Blocked "${toolName}" by outbound DLP guard.`,
      layerLabel: 'DLP Guard · Tier 1 Block',
    };
  }

  const capFlow = evaluateCapabilityDataFlow({
    toolName,
    args,
    capabilityVars: capabilityVars || {},
    accessLevel: 'read',
    ifcState: ifcState || null,
  });
  if (
    capFlow.decision === 'block' ||
    capFlow.requireHitl ||
    capFlow.requiresEndorsement ||
    capFlow.requiresDeclassification
  ) {
    return {
      allowed: false,
      policyBlocked: true,
      requiresApproval: Boolean(capFlow.requireHitl || capFlow.requiresEndorsement || capFlow.requiresDeclassification),
      reason: capFlow.reason || `Blocked "${toolName}" by CaMeL capability data-flow gate.`,
      layerLabel: 'CaMeL Guard · Data-Flow Block',
    };
  }

  if (progentPolicy) {
    const progentVerdict: any = evaluateProgentToolCall(progentPolicy, toolName, args, {
      connectorUrl: mcpEntry?.connector?.url || '',
    });
    if (!progentVerdict.allowed) {
      return {
        allowed: false,
        policyBlocked: true,
        requiresApproval: progentVerdict.decision === 'require_reauth',
        reason: progentVerdict.reason || `Blocked "${toolName}" by Progent policy.`,
        layerLabel: 'Progent Guard · Policy Block',
      };
    }
  }

  if (racState) {
    const racVerdict = evaluateRacStepAuthorization(racState, {
      toolName,
      rawToolName: mcpEntry?.tool?.name || toolName,
      args,
      connectorId: mcpEntry?.connector?.id || '',
      accessLevel: mcpEntry?.accessLevel || 'read',
      builtIn: Boolean(mcpEntry?.connector?.builtIn || mcpEntry?.connector?.transport === 'builtin'),
      transport: mcpEntry?.connector?.transport || '',
      sessionId,
      runId,
      workspaceId,
      round,
    });
    if (!racVerdict.allowed) {
      return {
        allowed: false,
        policyBlocked: true,
        requiresApproval: Boolean(racVerdict.requiresReanchor),
        reason: racVerdict.reason || `Blocked "${toolName}" by Workflow-Lineage Authorization Consistency (RAC).`,
        layerLabel: racVerdict.layerLabel || 'RAC Lineage · Drift Block',
        racViolationKind: racVerdict.violationKind,
        racRuleId: racVerdict.ruleId,
      };
    }
  }

  return { allowed: true };
}

/**
 * Self-contained ESM script executed inside an isolated `node --permission` subprocess
 * (zero fs, zero child_process, zero worker_threads, empty env).
 * Protocol: parent writes one init NDJSON message on stdin containing { nonce, code, state, vars, maxCalls, maxBatch },
 * and replies to { nonce, type: 'tool_call', id, name, args } frames emitted on stdout.
 */
export function buildPtcSandboxWorkerSource(): string {
  return `
let stdinBuf = '';
let nonce = '';
let started = false;
let callSeq = 0;
let callsUsed = 0;
let maxCallsLimit = ${PTC_DEFAULT_MAX_CALLS};
let maxBatchLimit = ${PTC_MAX_BATCH_SIZE};
const pending = new Map();
const logs = [];
let logChars = 0;
const stdoutWrite = process.stdout.write.bind(process.stdout);

function sendFrame(obj) {
  stdoutWrite('__IPTC_' + nonce + '__' + JSON.stringify(obj) + '\\n');
}

function formatLogArg(v) {
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

const sandboxConsole = Object.freeze({
  log: (...args) => {
    if (logChars >= ${PTC_MAX_STDOUT_CHARS}) return;
    const line = args.map(formatLogArg).join(' ');
    const room = ${PTC_MAX_STDOUT_CHARS} - logChars;
    const slice = line.slice(0, room);
    logs.push(slice);
    logChars += slice.length + 1;
  },
  info: (...args) => sandboxConsole.log(...args),
  warn: (...args) => sandboxConsole.log('[warn]', ...args),
  error: (...args) => sandboxConsole.log('[error]', ...args),
});

function serializeSafe(val, fallback) {
  if (val === undefined) return fallback;
  try {
    const s = JSON.stringify(val);
    if (s === undefined) return fallback;
    return JSON.parse(s);
  } catch {
    return String(val);
  }
}

async function runUserScript(initMsg) {
  nonce = String(initMsg.nonce || '');
  maxCallsLimit = Math.max(1, Math.min(${PTC_MAX_CALLS_CAP}, Number(initMsg.maxCalls) || ${PTC_DEFAULT_MAX_CALLS}));
  maxBatchLimit = Math.max(1, Math.min(${PTC_MAX_BATCH_SIZE}, Number(initMsg.maxBatch) || ${PTC_MAX_BATCH_SIZE}));
  const state = initMsg.state && typeof initMsg.state === 'object' && !Array.isArray(initMsg.state)
    ? initMsg.state
    : {};
  const vars = Object.freeze(
    initMsg.vars && typeof initMsg.vars === 'object' && !Array.isArray(initMsg.vars)
      ? initMsg.vars
      : {}
  );

  const invokeSingle = (name, args = {}, strict = false) => {
    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName) {
      const errObj = { ok: false, error: 'Tool name must be a non-empty string.' };
      if (strict) return Promise.reject(new Error(errObj.error));
      return Promise.resolve(errObj);
    }
    if (callsUsed >= maxCallsLimit) {
      const errObj = {
        ok: false,
        budgetExceeded: true,
        error: 'I-PTC nested tool call budget exceeded (' + maxCallsLimit + ' calls).',
      };
      if (strict) return Promise.reject(new Error(errObj.error));
      return Promise.resolve(errObj);
    }
    callsUsed += 1;
    const id = 'ptc_' + (++callSeq);
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, strict });
      sendFrame({
        type: 'tool_call',
        id,
        name: cleanName,
        args: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
      });
    });
  };

  const callTool = (name, args) => invokeSingle(name, args, false);
  const callToolStrict = (name, args) => invokeSingle(name, args, true);
  const callBatch = async (calls) => {
    if (!Array.isArray(calls)) throw new Error('callBatch expects an array of { name, args }.');
    const bounded = calls.slice(0, maxBatchLimit);
    return Promise.all(
      bounded.map((item) => {
        if (!item || typeof item !== 'object') {
          return Promise.resolve({ ok: false, error: 'Invalid batch call entry.' });
        }
        return invokeSingle(item.name, item.args || {}, false);
      })
    );
  };

  const defaultCodingSessionId = typeof initMsg.defaultCodingSessionId === 'string'
    ? initMsg.defaultCodingSessionId.trim()
    : '';
  const resolveSid = (opts) => {
    const explicit = opts && typeof opts === 'object' && typeof opts.sessionId === 'string'
      ? opts.sessionId.trim()
      : '';
    return explicit || defaultCodingSessionId;
  };
  const missingSidResult = (method) => Promise.resolve({
    ok: false,
    error: 'code.' + method + ' requires a sessionId (pass opts.sessionId or start a coding session).',
  });
  const code = Object.freeze({
    sessionId: defaultCodingSessionId,
    localize: (query, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('localize');
      const args = { sessionId, query: String(query ?? '') };
      if (opts && opts.topK !== undefined) args.topK = opts.topK;
      if (opts && opts.maxFiles !== undefined) args.maxFiles = opts.maxFiles;
      return invokeSingle('code_localize', args, false);
    },
    glob: (pattern = '**/*', opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('glob');
      const args = { sessionId, pattern: String(pattern ?? '**/*') };
      if (opts && opts.dirPath !== undefined) args.dirPath = opts.dirPath;
      if (opts && opts.maxResults !== undefined) args.maxResults = opts.maxResults;
      return invokeSingle('code_glob', args, false);
    },
    grep: (pattern, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('grep');
      const args = { sessionId, pattern: String(pattern ?? '') };
      if (opts && opts.glob !== undefined) args.glob = opts.glob;
      if (opts && opts.caseInsensitive !== undefined) args.caseInsensitive = Boolean(opts.caseInsensitive);
      if (opts && opts.includeSnippets !== undefined) args.includeSnippets = Boolean(opts.includeSnippets);
      if (opts && opts.contextLines !== undefined) args.contextLines = opts.contextLines;
      if (opts && opts.maxResults !== undefined) args.maxResults = opts.maxResults;
      return invokeSingle('code_grep', args, false);
    },
    readFile: (filePath, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('readFile');
      const args = { sessionId, path: String(filePath ?? '') };
      if (opts && opts.startLine !== undefined) args.startLine = opts.startLine;
      if (opts && opts.endLine !== undefined) args.endLine = opts.endLine;
      return invokeSingle('code_read_file', args, false);
    },
    readFiles: async (paths, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return [await missingSidResult('readFiles')];
      if (!Array.isArray(paths)) throw new Error('code.readFiles expects an array of relative file paths.');
      const out = [];
      for (let i = 0; i < paths.length; i += maxBatchLimit) {
        const chunk = paths.slice(i, i + maxBatchLimit).map((p) => {
          const args = { sessionId, path: String(p ?? '') };
          if (opts && opts.startLine !== undefined) args.startLine = opts.startLine;
          if (opts && opts.endLine !== undefined) args.endLine = opts.endLine;
          return { name: 'code_read_file', args };
        });
        const resChunk = await callBatch(chunk);
        for (const r of resChunk) out.push(r);
      }
      return out;
    },
    diagnostics: (filePath, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('diagnostics');
      const args = { sessionId };
      if (filePath) args.path = String(filePath);
      return invokeSingle('code_diagnostics', args, false);
    },
    diff: (opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('diff');
      return invokeSingle('code_diff', { sessionId }, false);
    },
    lspSymbols: (filePath, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('lspSymbols');
      return invokeSingle('code_lsp_symbols', { sessionId, path: String(filePath ?? '') }, false);
    },
    lspHover: (filePath, line, column, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('lspHover');
      return invokeSingle('code_lsp_hover', { sessionId, path: String(filePath ?? ''), line, column }, false);
    },
    lspDefinition: (filePath, line, column, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('lspDefinition');
      return invokeSingle('code_lsp_definition', { sessionId, path: String(filePath ?? ''), line, column }, false);
    },
    lspReferences: (filePath, line, column, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('lspReferences');
      return invokeSingle('code_lsp_references', { sessionId, path: String(filePath ?? ''), line, column }, false);
    },
    traceSymbol: async (filePath, line, column, opts = {}) => {
      const sessionId = resolveSid(opts);
      if (!sessionId) return missingSidResult('traceSymbol');
      const cleanPath = String(filePath ?? '');
      const baseArgs = { sessionId, path: cleanPath, line, column };
      const [hover, definition, references] = await callBatch([
        { name: 'code_lsp_hover', args: baseArgs },
        { name: 'code_lsp_definition', args: baseArgs },
        { name: 'code_lsp_references', args: baseArgs },
      ]);
      const ok = Boolean((hover && hover.ok !== false) || (definition && definition.ok !== false) || (references && references.ok !== false));
      return { ok, path: cleanPath, line, column, hover, definition, references };
    },
  });

  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction(
      'callTool',
      'callToolStrict',
      'callBatch',
      'code',
      'state',
      'vars',
      'console',
      'process',
      'require',
      'globalThis',
      '"use strict";\\n' + String(initMsg.code || '')
    );
    const rawRet = await fn(callTool, callToolStrict, callBatch, code, state, vars, sandboxConsole, undefined, undefined, undefined);
    sendFrame({
      type: 'done',
      ok: true,
      result: serializeSafe(rawRet, null),
      state: serializeSafe(state, {}),
      stdout: logs.join('\\n'),
      callsUsed,
    });
  } catch (err) {
    sendFrame({
      type: 'done',
      ok: false,
      error: String(err && err.message ? err.message : err || 'I-PTC execution error').slice(0, 1000),
      state: serializeSafe(state, {}),
      stdout: logs.join('\\n'),
      callsUsed,
    });
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  stdinBuf += chunk;
  let nl;
  while ((nl = stdinBuf.indexOf('\\n')) !== -1) {
    const line = stdinBuf.slice(0, nl).trim();
    stdinBuf = stdinBuf.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (!started && msg && msg.type === 'init') {
      started = true;
      void runUserScript(msg);
      continue;
    }
    if (msg && msg.type === 'tool_result' && msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      const resPayload = msg.result !== undefined ? msg.result : { ok: false, error: msg.error || 'Tool call failed' };
      if (entry.strict && (!resPayload || resPayload.ok === false || resPayload.error)) {
        entry.reject(new Error(String((resPayload && resPayload.error) || msg.error || 'Tool call failed')));
      } else {
        entry.resolve(resPayload);
      }
    }
  }
});
`.trim();
}

/**
 * Bound & sanitize all outputs returned from `ptc_exec` back to the LLM context.
 */
export function sanitizePtcExecutionResult({
  ok = false,
  result = null as any,
  stdout = '',
  error = '',
  nextState = {} as Record<string, any>,
  toolCallTrace = [] as PtcCallTraceEntry[],
  durationMs = 0,
  resetState = false,
}: {
  ok?: boolean;
  result?: any;
  stdout?: string;
  error?: string;
  nextState?: Record<string, any>;
  toolCallTrace?: PtcCallTraceEntry[];
  durationMs?: number;
  resetState?: boolean;
} = {}) {
  const normState = normalizePtcState(nextState);
  const cleanStdoutScan = scanAndSanitizeInboundContent(String(stdout || ''), {
    sourceKind: 'iptc_stdout',
    sourceName: 'ptc_exec',
    maxChars: PTC_MAX_STDOUT_CHARS,
  });

  let safeResult: any = null;
  let resultTruncated = false;
  let resultFlagged = false;
  if (result !== undefined && result !== null) {
    let serialized = '';
    try {
      serialized = typeof result === 'string' ? result : JSON.stringify(result);
    } catch {
      serialized = String(result);
    }
    if (serialized.length > PTC_MAX_RESULT_CHARS) {
      resultTruncated = true;
      const scannedSlice = scanAndSanitizeInboundContent(serialized, {
        sourceKind: 'iptc_result',
        sourceName: 'ptc_exec',
        maxChars: PTC_MAX_RESULT_CHARS,
      });
      if (scannedSlice.flagged) resultFlagged = true;
      safeResult = {
        truncated: true,
        totalChars: serialized.length,
        preview: scannedSlice.flagged ? scannedSlice.wrappedText : scannedSlice.text,
      };
    } else {
      const scanRes = scanAndSanitizeInboundContent(serialized, {
        sourceKind: 'iptc_result',
        sourceName: 'ptc_exec',
        maxChars: PTC_MAX_RESULT_CHARS,
      });
      if (scanRes.flagged) {
        resultFlagged = true;
        safeResult = { quarantinedText: scanRes.wrappedText, flagged: true, reasons: scanRes.reasons };
      } else if (typeof result === 'string') {
        safeResult = scanRes.text;
      } else {
        try {
          safeResult = JSON.parse(serialized);
        } catch (err: unknown) {
          console.warn('[iptc] sanitizePtcExecutionResult JSON parse fallback:', err instanceof Error ? err.message : String(err));
          safeResult = scanRes.text;
        }
      }
    }
  }

  const stateKeys = Object.keys(normState.state);
  const compactTrace = (Array.isArray(toolCallTrace) ? toolCallTrace : []).slice(0, PTC_MAX_CALLS_CAP).map(t => ({
    seq: Number(t.seq || 0),
    toolName: String(t.toolName || ''),
    ok: Boolean(t.ok),
    ...(t.policyBlocked ? { policyBlocked: true } : {}),
    durationMs: Math.max(0, Number(t.durationMs || 0)),
    ...(t.error ? { error: String(t.error).slice(0, 160) } : {}),
  }));

  return {
    normalizedState: normState.state,
    stateBytes: normState.bytes,
    stateTruncated: normState.truncated,
    flagged: Boolean(cleanStdoutScan.flagged || resultFlagged),
    plannerResult: {
      ok: Boolean(ok),
      result: safeResult,
      ...(resultTruncated ? { resultTruncated: true } : {}),
      stdout: cleanStdoutScan.flagged ? cleanStdoutScan.wrappedText : cleanStdoutScan.text,
      ...(error ? { error: String(error).slice(0, 600) } : {}),
      resetState: Boolean(resetState),
      stateKeys,
      stateBytes: normState.bytes,
      ...(normState.truncated ? { stateTruncated: true } : {}),
      toolCallsExecuted: compactTrace.length,
      toolCallTrace: compactTrace,
      durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    },
  };
}
