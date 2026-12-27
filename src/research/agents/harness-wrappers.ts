/**
 * Batch Execution Wrappers (Self-Healing Micro-Loops + Asteria Speculative Cache)
 * and shared helper utilities for Managed Agent Harness.
 */
import {
  DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES,
  RESTORE_TOOL_OUTPUT_DECLARATION,
} from "./agent-loop.js";
import {
  CHECKPOINT_FOCUS_DECLARATION,
  COMPLETE_FOCUS_DECLARATION,
  START_FOCUS_DECLARATION,
} from "./focus-compression.js";
import {
  annotateCachedToolResult,
  classifyToolCachePolicy,
  planSpeculativePrefetchFollowups,
  resolveMutationInvalidationNamespaces,
  type SpeculativeToolCacheEntry,
} from "./speculative-tool-cache.js";
import {
  SELF_HEALING_VERSION,
  buildSchemaFirstDiagnosticEnvelope,
  classifyToolFailureDiagnostic,
  createSelfHealingController,
  estimateDiagnosticTokens,
  isToolFailureResult,
  repairToolArgumentsFromSchema,
  type JsonSchemaLike,
  type ToolFailureDiagnostic,
  type ToolRepairResult,
} from "./self-healing.js";
import { isPersistentSequence, isTransientSequence } from "../data/transient-seq.js";
import { resolveThinkingLevelForModel } from "./gemini-cascade.js";
import { classifyMcpToolAccess } from "../mcp/mcp-streamable-proxy.js";
import { logSwallowed } from '../error-log.js';

type UnknownRecord = Record<string, unknown>;

interface ToolFunctionCall {
  id?: string;
  name?: string;
  args?: unknown;
  [key: string]: unknown;
}

interface ToolCallEntry {
  fc?: ToolFunctionCall;
  id?: string;
  name?: string;
  args?: unknown;
  [key: string]: unknown;
}

interface FunctionResponsePart {
  functionResponse?: {
    id?: string;
    name?: string;
    response?: {
      result?: unknown;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface ToolDeclarationLike extends JsonSchemaLike {
  name?: string;
  accessLevel?: unknown;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
  };
}

interface BatchExecutionParams {
  calls?: ToolCallEntry[];
  round?: number;
  isFirstResumed?: boolean;
  forceDecision?: unknown;
  completedResponseParts?: FunctionResponsePart[];
  speculativeCache?: SpeculativeCacheLike | null;
  [key: string]: unknown;
}

interface BatchExecutionResult {
  paused?: boolean;
  responseParts?: FunctionResponsePart[];
  traceSteps?: unknown[];
  selfHealingStats?: unknown;
  selfHealingState?: unknown;
  [key: string]: unknown;
}

type ExecuteCallBatchFn = (params: BatchExecutionParams) => Promise<BatchExecutionResult>;

type SelfHealingControllerLike = ReturnType<typeof createSelfHealingController>;

interface SpeculativeCacheLike {
  registerPrefetchPromise: (
    ws: string,
    toolName: string,
    args: UnknownRecord,
    loader: () => Promise<UnknownRecord | null>
  ) => unknown;
  awaitOrGet: (
    ws: string,
    toolName: string,
    args: UnknownRecord
  ) => Promise<{ hit?: boolean; entry?: SpeculativeToolCacheEntry | null } | null>;
  set: (ws: string, toolName: string, args: UnknownRecord, value: UnknownRecord) => unknown;
  invalidateWorkspaceNamespace: (ws: string, toolName: string) => unknown;
}

function asUnknownRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function replacePartResult(part: FunctionResponsePart | null | undefined, result: unknown): FunctionResponsePart {
  const base = part || {};
  const fr = base.functionResponse || {};
  const resp = fr.response || {};
  return {
    ...base,
    functionResponse: {
      ...fr,
      response: {
        ...resp,
        result,
      },
    },
  };
}

function hasCapabilityVarHandleInArgs(args: unknown): boolean {
  if (!args || typeof args !== 'object') return false;
  try {
    return JSON.stringify(args).includes('$cap_var_');
  } catch (err) {
    logSwallowed('harness-wrappers:hasCapabilityVarHandleInArgs', err);
    return true;
  }
}

function isCacheableToolResultObject(resultObj: unknown): boolean {
  const rec = asUnknownRecord(resultObj);
  if (!rec) return false;
  const resultObjTyped = rec;
  if (
    resultObjTyped.ok === false ||
    resultObjTyped.error ||
    resultObjTyped.denied ||
    resultObjTyped.blocked ||
    resultObjTyped.authExpired ||
    resultObjTyped.dlpBlocked ||
    resultObjTyped.progentBlocked ||
    resultObjTyped.racBlocked ||
    resultObjTyped.camelBlocked ||
    resultObjTyped.ifcBlocked ||
    resultObjTyped.hardBlocked ||
    resultObjTyped.policyBlocked ||
    resultObjTyped.takeoverRequired
  ) {
    return false;
  }
  const httpStatus = Number(resultObjTyped.httpStatus);
  if (Number.isFinite(httpStatus) && httpStatus >= 400) {
    return false;
  }
  const status = Number(resultObjTyped.status);
  if (Number.isFinite(status) && status >= 400) {
    return false;
  }
  return true;
}

const KNOWN_SAFE_READ_TOOLS = new Set([
  'web_browse_extract',
  'web_search_realtime',
  'web_read_passage',
  'web_verify_claims',
  'web_watch_delta',
  'query_episodic_timeline',
  'start_focus',
  'checkpoint_focus',
  'complete_focus',
  'restore_tool_output',
  'vm_list_files',
  'vm_read_file',
  'code_list_files',
  'code_read_file',
  'grep_kb',
  'grep_kb_corpus',
  'search_kb',
  'search_kb_hybrid',
  'read_pack',
  'read_pack_section',
  'get_source',
  'read_run_artifact',
  'get_project_memory',
  'get_tracker_summary',
]);

const KNOWN_WRITE_BUILTIN_TOOLS = new Set([
  'vm_write_file',
  'vm_edit_file',
  'vm_exec',
  'web_interactive_step',
  'code_exec',
  'code_session_start',
  'code_apply_patch',
  'code_rollback',
  'code_git_pr',
  'declassify_run_artifact',
]);

const READ_PREFIX_RE = /^(?:list|read|get|fetch|search|find|query|inspect|check|view|show)(?:_|$)/i;

export function inferDefaultToolAccessLevel(
  toolName = '',
  toolMeta: { accessLevel?: unknown; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } } | null = null
): 'read' | 'write' {
  const n = String(toolName || '').trim();
  if (!n) return 'write';
  const ann = toolMeta?.annotations;
  if (ann?.destructiveHint === true || ann?.readOnlyHint === false) {
    return 'write';
  }
  const explicitAccess = String(toolMeta?.accessLevel || '').trim().toLowerCase();
  if (explicitAccess === 'write') return 'write';
  if (explicitAccess === 'read') return 'read';
  const lowerN = n.toLowerCase();
  if (KNOWN_WRITE_BUILTIN_TOOLS.has(lowerN)) return 'write';
  if (KNOWN_SAFE_READ_TOOLS.has(lowerN)) return 'read';

  const bareName = lowerN
    .replace(/^mcp__[a-z0-9_-]+__/i, '')
    .replace(/^(?:ws_[a-z0-9]+_|vm_|code_|browser_|web_)/i, '');

  if (
    classifyMcpToolAccess({ name: bareName, annotations: ann }) === 'write' ||
    classifyMcpToolAccess({ name: n, annotations: ann }) === 'write'
  ) {
    return 'write';
  }
  if (ann?.readOnlyHint === true || READ_PREFIX_RE.test(bareName) || READ_PREFIX_RE.test(n)) {
    return 'read';
  }
  return 'write';
}

function inferConnectorIdFromToolName(toolName = ''): string {
  const n = String(toolName || '').trim();
  const mcpMatch = n.match(/^mcp__([a-z0-9_-]{1,28})__/i);
  if (mcpMatch) return `mcp:${mcpMatch[1]}`;
  if (n.startsWith('ws_')) return 'workspace';
  if (n.startsWith('web_')) return 'web';
  if (n.startsWith('vm_') || n.startsWith('code_') || n.startsWith('run_')) return 'sandbox';
  return 'builtin';
}

function stableJsonEqual(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch (_err) { logSwallowed('harness-wrappers:L91', _err); return false; }
}

export function wrapExecuteCallBatchWithSelfHealing({
  executeCallBatch,
  controller = null,
  toolDeclarations = [],
  resolveToolDeclarations = null,
  resolveToolAccessLevel = null,
  refreshDriftedSchemaFn = null,
  repairArgsWithModelFn = null,
  isAborted = undefined,
  abortSignal = null,
  sleepFn = null,
  onSelfHealingEvent = null,
  onSchemaDriftDetected = null,
}: {
  executeCallBatch: ExecuteCallBatchFn;
  controller?: SelfHealingControllerLike | null;
  toolDeclarations?: ToolDeclarationLike[];
  resolveToolDeclarations?: ((ctx: { round: number }) => Promise<ToolDeclarationLike[] | null | undefined> | ToolDeclarationLike[] | null | undefined) | null;
  resolveToolAccessLevel?: ((toolName: string, fc: ToolFunctionCall, rawEntry: ToolCallEntry) => string) | null;
  refreshDriftedSchemaFn?: ((ctx: { toolName: string; connectorId: string; diagnostic: ToolFailureDiagnostic; currentSchema: JsonSchemaLike | null }) => Promise<{ schema?: JsonSchemaLike | null } | null | undefined> | { schema?: JsonSchemaLike | null } | null | undefined) | null;
  repairArgsWithModelFn?: ((ctx: { toolName: string; args: unknown; schema: JsonSchemaLike | null; diagnostic: ToolFailureDiagnostic; remainingTokens: number }) => Promise<{ args?: unknown; tokensUsed?: number } | null | undefined> | { args?: unknown; tokensUsed?: number } | null | undefined) | null;
  isAborted?: () => boolean;
  abortSignal?: AbortSignal | null;
  sleepFn?: ((ms: number) => Promise<void>) | null;
  onSelfHealingEvent?: ((event: UnknownRecord) => Promise<unknown> | unknown) | null;
  onSchemaDriftDetected?: ((event: UnknownRecord) => Promise<unknown> | unknown) | null;
}) {
  if (typeof executeCallBatch !== 'function') {
    return executeCallBatch;
  }
  const hasCustomIsAborted = typeof isAborted === 'function';
  const checkAborted = () => Boolean(abortSignal?.aborted || (hasCustomIsAborted && isAborted()));
  const activeController = controller || createSelfHealingController();
  const waitMs = async (ms: number) => {
    const bounded = Math.max(0, Math.min(2000, Math.round(Number(ms) || 0)));
    if (bounded <= 0 || checkAborted()) return;
    if (typeof sleepFn === 'function') {
      await sleepFn(bounded);
      return;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let poll: ReturnType<typeof setInterval> | null = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (poll) clearInterval(poll);
        if (abortSignal) abortSignal.removeEventListener('abort', finish);
        resolve();
      };
      if (checkAborted()) {
        finish();
        return;
      }
      if (abortSignal) {
        abortSignal.addEventListener('abort', finish, { once: true });
      }
      timer = setTimeout(finish, bounded);
      if (hasCustomIsAborted && !abortSignal) {
        poll = setInterval(() => {
          if (checkAborted()) finish();
        }, 25);
      }
    });
  };

  const resolveDeclMap = async (round = 0) => {
    let rawList = toolDeclarations;
    if (typeof resolveToolDeclarations === 'function') {
      try {
        const dyn = await resolveToolDeclarations({ round });
        if (Array.isArray(dyn) && dyn.length > 0) {
          rawList = dyn;
        }
      } catch (_err) {
  // Fall back to static declarations
  logSwallowed('harness-wrappers:L143', _err);
}
    }
    const map = new Map<string, ToolDeclarationLike>();
    if (Array.isArray(rawList)) {
      for (const d of rawList) {
        if (d?.name) map.set(String(d.name), d);
      }
    }
    return map;
  };

  const cloneWithEnvelope = (resultObj: unknown, envelope: unknown, compactErrOverride = '') => {
    const rec = asUnknownRecord(resultObj);
    if (!rec) {
      return resultObj;
    }
    return {
      ...rec,
      ...(compactErrOverride && typeof rec.error === 'string' && rec.error.length > 320
        ? { error: compactErrOverride }
        : {}),
      _selfHealing: envelope,
    };
  };

  return async function wrappedExecuteCallBatchWithSelfHealing(batchParams: BatchExecutionParams = {}): Promise<BatchExecutionResult> {
    const initialRes = await executeCallBatch(batchParams);
    if (!initialRes || initialRes.paused) {
      return initialRes;
    }
    const calls = Array.isArray(batchParams?.calls) ? batchParams.calls : [];
    const responseParts = Array.isArray(initialRes.responseParts) ? [...initialRes.responseParts] : [];
    if (!calls.length || !responseParts.length) {
      return {
        ...initialRes,
        selfHealingStats: activeController.getStats(),
        selfHealingState: activeController.exportState(),
      };
    }

    const rawRound = Number(batchParams?.round ?? 0);
    const round = Number.isFinite(rawRound) ? Math.max(0, Math.round(rawRound)) : 0;
    const isFirstResumed = Boolean(batchParams?.isFirstResumed);
    const forceDecision = batchParams?.forceDecision || null;
    const initialCompleted = Array.isArray(batchParams?.completedResponseParts)
      ? batchParams.completedResponseParts
      : [];
    const tailOffset =
      responseParts.length >= initialCompleted.length + calls.length
        ? initialCompleted.length
        : 0;

    let declMap: Map<string, ToolDeclarationLike> | null = null;
    const extraTraces: UnknownRecord[] = [];

    for (let i = 0; i < calls.length; i++) {
      if (checkAborted()) break;
      // Never auto-mutate or retry a human-approved/denied single-call resume action
      if (isFirstResumed && forceDecision && i === 0) continue;

      const partIdx = tailOffset + i;
      const part = responseParts[partIdx];
      if (!part?.functionResponse?.response) continue;
      let resultObj = part.functionResponse.response.result;
      if (!isToolFailureResult(resultObj)) continue;

      if (!declMap) {
        declMap = await resolveDeclMap(round);
      }

      const rawEntry = calls[i];
      const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
      const toolName = String(fc?.name || part.functionResponse.name || '').trim();
      if (!toolName) continue;

      let currentArgs: unknown = fc?.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
        ? { ...(fc.args as UnknownRecord) }
        : fc?.args !== undefined
          ? fc.args
          : {};
      const toolDecl = declMap.get(toolName) || null;
      let activeSchema = toolDecl?.parameters || toolDecl || null;
      const accessLevel: 'read' | 'write' =
        typeof resolveToolAccessLevel === 'function'
          ? (resolveToolAccessLevel(toolName, fc, rawEntry) === 'write' ? 'write' : 'read')
          : inferDefaultToolAccessLevel(toolName, toolDecl);
      const connectorId = inferConnectorIdFromToolName(toolName);
      const callKey = String(fc?.id || `${round}:${i}:${toolName}`);

      let diagnostic = classifyToolFailureDiagnostic({
        toolName,
        args: currentArgs,
        result: resultObj,
        schema: activeSchema,
        accessLevel,
      });

      activeController.recordDetected({
        toolName,
        callKey,
        connectorId,
        category: diagnostic.category,
        round,
        compactError: diagnostic.compactError,
      });

      const detectEvent = {
        state: diagnostic.category === 'security_blocked' ? 'blocked' : 'detect',
        toolName,
        connectorId,
        category: diagnostic.category,
        round,
        callKey,
        compactError: diagnostic.compactError,
      };
      extraTraces.push({ kind: 'self_healing', ...detectEvent });
      try {
        await onSelfHealingEvent?.(detectEvent);
      } catch (_err) { logSwallowed('harness-wrappers:L260', _err); }

      if (diagnostic.category === 'security_blocked' || !diagnostic.healable || accessLevel === 'write') {
        activeController.recordExhausted({
          toolName,
          callKey,
          connectorId,
          category: diagnostic.category,
          round,
          reason: diagnostic.reason,
        });
        const terminalState = diagnostic.category === 'security_blocked' ? 'blocked' : 'exhausted';
        const env = buildSchemaFirstDiagnosticEnvelope({
          toolName,
          args: currentArgs,
          schema: activeSchema,
          diagnostic,
          attempts: 0,
          state: terminalState,
          budgetRemainingTokens: activeController.getStats().budgetRemainingTokens,
          connectorId,
        });
        responseParts[partIdx] = {
          ...part,
          functionResponse: {
            ...part.functionResponse,
            response: {
              ...part.functionResponse.response,
              result: cloneWithEnvelope(resultObj, env),
            },
          },
        };
        const termEvt = {
          state: terminalState,
          toolName,
          connectorId,
          category: diagnostic.category,
          round,
          callKey,
          reason: diagnostic.reason,
          diagnostic: env,
        };
        extraTraces.push({ kind: 'self_healing', ...termEvt });
        try {
          await onSelfHealingEvent?.(termEvt);
        } catch (_err) { logSwallowed('harness-wrappers:L305', _err); }
        continue;
      }

      let attemptsUsed = 0;
      let lastRepairResult: ToolRepairResult | null = null;
      let healedSuccessfully = false;

      while (!checkAborted()) {
        const estToks = estimateDiagnosticTokens({
          toolName,
          args: currentArgs,
          err: diagnostic.compactError,
          schema: activeSchema,
        });
        const gate = activeController.canAttemptHeal({
          callKey,
          connectorId,
          category: diagnostic.category,
          estimatedTokens: estToks,
        });

        if (!gate.allowed) {
          activeController.recordExhausted({
            toolName,
            callKey,
            connectorId,
            category: diagnostic.category,
            round,
            reason: gate.reason,
          });
          const env = buildSchemaFirstDiagnosticEnvelope({
            toolName,
            args: currentArgs,
            schema: activeSchema,
            diagnostic,
            repairResult: lastRepairResult,
            attempts: attemptsUsed,
            state: gate.state,
            budgetRemainingTokens: gate.budgetRemainingTokens,
            connectorId,
          });
          responseParts[partIdx] = replacePartResult(
            responseParts[partIdx],
            cloneWithEnvelope(resultObj, env, diagnostic.compactError)
          );
          const exhaustEvt = {
            state: gate.state,
            toolName,
            connectorId,
            category: diagnostic.category,
            round,
            callKey,
            attempts: attemptsUsed,
            reason: gate.reason,
            diagnostic: env,
          };
          extraTraces.push({ kind: 'self_healing', ...exhaustEvt });
          try {
            await onSelfHealingEvent?.(exhaustEvt);
          } catch (_err) { logSwallowed('harness-wrappers:L371', _err); }
          break;
        }

        let nextArgs: unknown =
          currentArgs && typeof currentArgs === 'object' && !Array.isArray(currentArgs)
            ? { ...(currentArgs as UnknownRecord) }
            : currentArgs;
        let repairChanges: string[] = [];
        let schemaRefreshed = false;
        let modelTokensUsed = 0;

        if (diagnostic.category === 'schema_drift') {
          try {
            await onSchemaDriftDetected?.({
              toolName,
              connectorId,
              diagnostic,
              round,
              callKey,
            });
          } catch (_err) { logSwallowed('harness-wrappers:L392', _err); }

          if (typeof refreshDriftedSchemaFn === 'function') {
            try {
              const refreshed = await refreshDriftedSchemaFn({
                toolName,
                connectorId,
                diagnostic,
                currentSchema: activeSchema,
              });
              if (refreshed?.schema) {
                activeSchema = refreshed.schema;
                schemaRefreshed = true;
                repairChanges.push('refreshed_connector_schema');
              }
            } catch (_err) { logSwallowed('harness-wrappers:L407', _err); }
          }

          lastRepairResult = repairToolArgumentsFromSchema({
            toolName,
            args: currentArgs,
            schema: activeSchema,
            diagnostic,
            allowStripUnknown: true,
          });
          if (lastRepairResult.argsChanged) {
            nextArgs = lastRepairResult.args;
            repairChanges.push(...lastRepairResult.changes);
          } else if (typeof repairArgsWithModelFn === 'function') {
            try {
              const modRep = await repairArgsWithModelFn({
                toolName,
                args: currentArgs,
                schema: activeSchema,
                diagnostic,
                remainingTokens: Math.max(0, gate.budgetRemainingTokens - estToks),
              });
              if (modRep?.args && typeof modRep.args === 'object' && !stableJsonEqual(modRep.args, currentArgs)) {
                nextArgs = modRep.args;
                modelTokensUsed = Math.max(0, Math.round(Number(modRep.tokensUsed) || 0));
                repairChanges.push('model_schema_drift_repair');
              }
            } catch (_err) { logSwallowed('harness-wrappers:L434', _err); }
          }

          if (!schemaRefreshed && stableJsonEqual(nextArgs, currentArgs)) {
            activeController.recordExhausted({
              toolName,
              callKey,
              connectorId,
              category: diagnostic.category,
              round,
              reason: 'no_repairable_drift_changes',
            });
            const env = buildSchemaFirstDiagnosticEnvelope({
              toolName,
              args: currentArgs,
              schema: activeSchema,
              diagnostic,
              repairResult: lastRepairResult,
              attempts: attemptsUsed,
              state: 'exhausted',
              budgetRemainingTokens: gate.budgetRemainingTokens,
              connectorId,
            });
            responseParts[partIdx] = replacePartResult(
              responseParts[partIdx],
              cloneWithEnvelope(resultObj, env, diagnostic.compactError)
            );
            const driftExhaustEvt = {
              state: 'exhausted',
              toolName,
              connectorId,
              category: diagnostic.category,
              round,
              callKey,
              reason: 'no_repairable_drift_changes',
              diagnostic: env,
            };
            extraTraces.push({ kind: 'self_healing', ...driftExhaustEvt });
            try {
              await onSelfHealingEvent?.(driftExhaustEvt);
            } catch (_err) { logSwallowed('harness-wrappers:L480', _err); }
            break;
          }
        } else if (diagnostic.category === 'malformed_args') {
          lastRepairResult = repairToolArgumentsFromSchema({
            toolName,
            args: currentArgs,
            schema: activeSchema,
            diagnostic,
            allowStripUnknown: Boolean(activeSchema?.additionalProperties === false),
          });
          if (lastRepairResult.argsChanged) {
            nextArgs = lastRepairResult.args;
            repairChanges.push(...lastRepairResult.changes);
          } else if (typeof repairArgsWithModelFn === 'function') {
            try {
              const modRep = await repairArgsWithModelFn({
                toolName,
                args: currentArgs,
                schema: activeSchema,
                diagnostic,
                remainingTokens: Math.max(0, gate.budgetRemainingTokens - estToks),
              });
              if (modRep?.args && typeof modRep.args === 'object' && !stableJsonEqual(modRep.args, currentArgs)) {
                nextArgs = modRep.args;
                modelTokensUsed = Math.max(0, Math.round(Number(modRep.tokensUsed) || 0));
                repairChanges.push('model_arg_repair');
              }
            } catch (_err) { logSwallowed('harness-wrappers:L508', _err); }
          }

          if (stableJsonEqual(nextArgs, currentArgs)) {
            activeController.recordExhausted({
              toolName,
              callKey,
              connectorId,
              category: diagnostic.category,
              round,
              reason: 'unrepairable_missing_or_invalid_args',
            });
            const env = buildSchemaFirstDiagnosticEnvelope({
              toolName,
              args: currentArgs,
              schema: activeSchema,
              diagnostic,
              repairResult: lastRepairResult,
              attempts: attemptsUsed,
              state: 'exhausted',
              budgetRemainingTokens: gate.budgetRemainingTokens,
              connectorId,
            });
            responseParts[partIdx] = replacePartResult(
              responseParts[partIdx],
              cloneWithEnvelope(resultObj, env, diagnostic.compactError)
            );
            const unrepEvt = {
              state: 'exhausted',
              toolName,
              connectorId,
              category: diagnostic.category,
              round,
              callKey,
              reason: 'unrepairable_missing_or_invalid_args',
              diagnostic: env,
            };
            extraTraces.push({ kind: 'self_healing', ...unrepEvt });
            try {
              await onSelfHealingEvent?.(unrepEvt);
            } catch (_err) { logSwallowed('harness-wrappers:L554', _err); }
            break;
          }
        } else {
          // transient_timeout or rate_limit (already guarded for read-only)
          repairChanges.push(`bounded_backoff_retry:${gate.delayMs}ms`);
          await waitMs(gate.delayMs);
          if (checkAborted()) break;
        }

        const repairEvt = {
          state: 'repair',
          toolName,
          connectorId,
          category: diagnostic.category,
          round,
          callKey,
          attempt: gate.attemptIndex,
          repairChanges: repairChanges.slice(0, 6),
          schemaRefreshed,
        };
        extraTraces.push({ kind: 'self_healing', ...repairEvt });
        try {
          await onSelfHealingEvent?.(repairEvt);
        } catch (_err) { logSwallowed('harness-wrappers:L578', _err); }

        const repairedCall = rawEntry?.fc
          ? { ...rawEntry, fc: { ...fc, args: nextArgs } }
          : { ...fc, args: nextArgs };

        let verifyOut: BatchExecutionResult | null = null;
        try {
          verifyOut = await executeCallBatch({
            ...batchParams,
            calls: [repairedCall],
            completedResponseParts: [],
            isFirstResumed: false,
            forceDecision: null,
          });
        } catch (verifyErr: unknown) {
          const msg = verifyErr instanceof Error ? verifyErr.message : String((verifyErr as { message?: unknown } | null)?.message || 'Retry failed');
          verifyOut = {
            paused: false,
            responseParts: [
              {
                functionResponse: {
                  ...(fc?.id ? { id: fc.id } : {}),
                  name: toolName,
                  response: { result: { error: msg } },
                },
              },
            ],
          };
        }

        if (verifyOut?.paused) {
          const preservedParts = responseParts.slice(0, partIdx);
          const verifyParts = Array.isArray(verifyOut.responseParts) ? verifyOut.responseParts : [];
          const combinedParts = [...preservedParts, ...verifyParts];
          const initTraces = Array.isArray(initialRes.traceSteps) ? initialRes.traceSteps : [];
          const verifyTraces = Array.isArray(verifyOut.traceSteps) ? verifyOut.traceSteps : [];
          return {
            ...verifyOut,
            ...(combinedParts.length > 0 ? { responseParts: combinedParts } : {}),
            traceSteps: [...initTraces, ...extraTraces, ...verifyTraces],
            selfHealingStats: activeController.getStats(),
            selfHealingState: activeController.exportState(),
          };
        }

        attemptsUsed += 1;
        const verifyPart = Array.isArray(verifyOut?.responseParts) ? verifyOut.responseParts[0] : null;
        const verifyResult = verifyPart?.functionResponse?.response?.result;
        const verifiedOk = Boolean(verifyPart) && !isToolFailureResult(verifyResult);
        const burnedTokens = estToks + modelTokensUsed;

        activeController.recordHealAttempt({
          toolName,
          callKey,
          connectorId,
          category: diagnostic.category,
          round,
          repairChanges,
          tokensUsed: burnedTokens,
          schemaRefreshed,
          verifiedOk,
        });

        if (verifiedOk) {
          healedSuccessfully = true;
          const healedEnvelope = {
            version: SELF_HEALING_VERSION,
            state: 'healed' as const,
            category: diagnostic.category,
            attempts: attemptsUsed,
            repairChanges: repairChanges.slice(0, 6),
            replanningAvoided: true,
          };
          const annotatedVerifyResult =
            verifyResult && typeof verifyResult === 'object' && !Array.isArray(verifyResult)
              ? { ...verifyResult, _selfHealing: healedEnvelope }
              : verifyResult;
          responseParts[partIdx] = replacePartResult(verifyPart, annotatedVerifyResult);
          const healedEvt = {
            state: 'healed',
            toolName,
            connectorId,
            category: diagnostic.category,
            round,
            callKey,
            attempts: attemptsUsed,
            repairChanges: repairChanges.slice(0, 6),
            replanningAvoided: true,
          };
          extraTraces.push({ kind: 'self_healing', ...healedEvt });
          try {
            await onSelfHealingEvent?.(healedEvt);
          } catch (_err) { logSwallowed('harness-wrappers:L668', _err); }
          break;
        }

        currentArgs = nextArgs;
        resultObj = verifyResult ?? { error: 'Verification failed without tool result.' };
        responseParts[partIdx] = verifyPart || responseParts[partIdx];
        diagnostic = classifyToolFailureDiagnostic({
          toolName,
          args: currentArgs,
          result: resultObj,
          schema: activeSchema,
          accessLevel,
        });
        if (diagnostic.category === 'security_blocked' || !diagnostic.healable) {
          activeController.recordExhausted({
            toolName,
            callKey,
            connectorId,
            category: diagnostic.category,
            round,
            reason: diagnostic.reason,
          });
          const terminalState = diagnostic.category === 'security_blocked' ? 'blocked' : 'exhausted';
          const env = buildSchemaFirstDiagnosticEnvelope({
            toolName,
            args: currentArgs,
            schema: activeSchema,
            diagnostic,
            repairResult: lastRepairResult,
            attempts: attemptsUsed,
            state: terminalState,
            budgetRemainingTokens: activeController.getStats().budgetRemainingTokens,
            connectorId,
          });
          responseParts[partIdx] = replacePartResult(
            responseParts[partIdx],
            cloneWithEnvelope(resultObj, env, diagnostic.compactError)
          );
          const postTermEvt = {
            state: terminalState,
            toolName,
            connectorId,
            category: diagnostic.category,
            round,
            callKey,
            attempts: attemptsUsed,
            reason: diagnostic.reason,
            diagnostic: env,
          };
          extraTraces.push({ kind: 'self_healing', ...postTermEvt });
          try {
            await onSelfHealingEvent?.(postTermEvt);
          } catch (_err) { logSwallowed('harness-wrappers:L727', _err); }
          break;
        }
      }

      if (!healedSuccessfully && !checkAborted()) {
        // Ensure diagnostic state stays consistent
        void lastRepairResult;
      }
    }

    const baseTraces = Array.isArray(initialRes.traceSteps) ? initialRes.traceSteps : [];
    return {
      ...initialRes,
      responseParts,
      traceSteps: extraTraces.length > 0 ? [...baseTraces, ...extraTraces] : baseTraces,
      selfHealingStats: activeController.getStats(),
      selfHealingState: activeController.exportState(),
    };
  };
}

export function wrapExecuteCallBatchWithSpeculativeCache({
  executeCallBatch,
  speculativeCache = null,
  workspaceId = 'default',
  executePrefetchRead = null,
  isAborted = () => false,
  onSpeculativeCacheHit = null,
  onSpeculativePrefetch = null,
  getSelfHealingSnapshot = null,
}: {
  executeCallBatch: ExecuteCallBatchFn;
  speculativeCache?: SpeculativeCacheLike | null;
  workspaceId?: string;
  executePrefetchRead?: ((ctx: { toolName: string; args: UnknownRecord; workspaceId: string; parentToolName: string; reason: string; round: number }) => Promise<UnknownRecord | null | undefined>) | null;
  isAborted?: () => boolean;
  onSpeculativeCacheHit?: ((event: UnknownRecord) => Promise<unknown> | unknown) | null;
  onSpeculativePrefetch?: ((event: UnknownRecord) => unknown) | null;
  getSelfHealingSnapshot?: (() => { selfHealingStats?: unknown; selfHealingState?: unknown }) | null;
}) {
  if (typeof executeCallBatch !== 'function' || !speculativeCache) {
    return executeCallBatch;
  }
  const cleanWs = String(workspaceId || 'default').trim() || 'default';

  const schedulePrefetches = (toolName: string, args: unknown, resultObj: unknown, round: number) => {
    if (typeof executePrefetchRead !== 'function' || isAborted()) return;
    const argsRec = asUnknownRecord(args) || {};
    const followups = planSpeculativePrefetchFollowups(toolName, argsRec, resultObj);
    if (!followups.length) return;
    for (const step of followups) {
      if (isAborted()) break;
      const p = speculativeCache.registerPrefetchPromise(cleanWs, step.toolName, step.args, async () => {
        const fetched = await executePrefetchRead({
          toolName: step.toolName,
          args: step.args,
          workspaceId: cleanWs,
          parentToolName: toolName,
          reason: step.reason,
          round,
        });
        if (!fetched || typeof fetched !== 'object') return null;
        return fetched.toolResult && typeof fetched.toolResult === 'object' ? fetched : { toolResult: fetched };
      });
      if (p) {
        try {
          onSpeculativePrefetch?.({ ...step, workspaceId: cleanWs, round, parentToolName: toolName });
        } catch (_err) { logSwallowed('harness-wrappers:L792', _err); }
      }
    }
  };

  return async function wrappedExecuteCallBatch(batchParams: BatchExecutionParams = {}): Promise<BatchExecutionResult> {
    const calls = Array.isArray(batchParams?.calls) ? batchParams.calls : [];
    const rawRound = Number(batchParams?.round ?? 0);
    const round = Number.isFinite(rawRound) ? Math.max(0, Math.round(rawRound)) : 0;
    const isFirstResumed = Boolean(batchParams?.isFirstResumed);
    const forceDecision = batchParams?.forceDecision || null;
    const initialCompleted = Array.isArray(batchParams?.completedResponseParts)
      ? [...batchParams.completedResponseParts]
      : [];

    if (!calls.length) {
      return await executeCallBatch({ ...batchParams, speculativeCache });
    }

    const hitByIdx = new Map<number, { part: FunctionResponsePart; entry: SpeculativeToolCacheEntry; result: unknown; fc: ToolFunctionCall }>();
    for (let i = 0; i < calls.length; i++) {
      const rawEntry = calls[i];
      const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
      const toolName = String(fc?.name || '').trim();
      const args = asUnknownRecord(fc?.args) || {};
      if (!toolName) continue;
      if (isFirstResumed && forceDecision && i === 0) continue;
      const policy = classifyToolCachePolicy(toolName, args);
      if (!policy.cacheable || hasCapabilityVarHandleInArgs(args)) continue;
      const hit = await speculativeCache.awaitOrGet(cleanWs, toolName, args);
      if (!hit?.hit || !hit.entry?.value) continue;
      const cachedVal = asUnknownRecord(hit.entry.value);
      const nestedFr = asUnknownRecord(cachedVal?.functionResponse);
      const nestedResp = asUnknownRecord(nestedFr?.response);
      const rawResult =
        cachedVal?.toolResult !== undefined
          ? cachedVal.toolResult
          : nestedResp?.result !== undefined
            ? nestedResp.result
            : hit.entry.value;
      const annotatedResult = annotateCachedToolResult(rawResult, hit.entry);
      const part = {
        functionResponse: {
          ...(fc?.id ? { id: fc.id } : {}),
          name: toolName,
          response: { result: annotatedResult },
        },
      };
      hitByIdx.set(i, { part, entry: hit.entry, result: annotatedResult, fc });
    }

    if (hitByIdx.size === calls.length) {
      const responseParts = [...initialCompleted];
      for (let i = 0; i < calls.length; i++) {
        const h = hitByIdx.get(i)!;
        responseParts.push(h.part);
        await onSpeculativeCacheHit?.({
          call: h.fc,
          round,
          entry: h.entry,
          result: h.result,
          cachedValue: h.entry.value,
        });
        schedulePrefetches(String(h.fc?.name || ''), h.fc?.args || {}, h.result, round);
      }
      const shSnapshot = typeof getSelfHealingSnapshot === 'function' ? getSelfHealingSnapshot() : null;
      return {
        paused: false,
        responseParts,
        traceSteps: [],
        ...(shSnapshot?.selfHealingStats !== undefined ? { selfHealingStats: shSnapshot.selfHealingStats } : {}),
        ...(shSnapshot?.selfHealingState !== undefined ? { selfHealingState: shSnapshot.selfHealingState } : {}),
      };
    }

    let leadingIdx = 0;
    const leadingParts: FunctionResponsePart[] = [];
    while (leadingIdx < calls.length && hitByIdx.has(leadingIdx)) {
      const h = hitByIdx.get(leadingIdx)!;
      leadingParts.push(h.part);
      await onSpeculativeCacheHit?.({
        call: h.fc,
        round,
        entry: h.entry,
        result: h.result,
        cachedValue: h.entry.value,
      });
      schedulePrefetches(String(h.fc?.name || ''), h.fc?.args || {}, h.result, round);
      leadingIdx += 1;
    }

    const tailCalls = calls.slice(leadingIdx);
    const tailAllCacheable = tailCalls.every((raw: ToolCallEntry, offset: number) => {
      const absIdx = leadingIdx + offset;
      if (isFirstResumed && forceDecision && absIdx === 0) return false;
      const fc = raw?.fc ? raw.fc : raw;
      const fcArgs = asUnknownRecord(fc?.args) || {};
      return classifyToolCachePolicy(String(fc?.name || '').trim(), fcArgs).cacheable;
    });

    const missingCalls: ToolCallEntry[] = [];
    const missingOrigIndices: number[] = [];
    for (let offset = 0; offset < tailCalls.length; offset++) {
      const absIdx = leadingIdx + offset;
      if (tailAllCacheable && hitByIdx.has(absIdx)) continue;
      missingCalls.push(tailCalls[offset]);
      missingOrigIndices.push(absIdx);
    }

    const innerRes = await executeCallBatch({
      ...batchParams,
      calls: missingCalls,
      completedResponseParts: [...initialCompleted, ...leadingParts],
      isFirstResumed: leadingIdx === 0 ? isFirstResumed : false,
      forceDecision: leadingIdx === 0 ? forceDecision : null,
      speculativeCache,
    });

    if (innerRes?.paused) {
      return innerRes;
    }

    const innerParts = Array.isArray(innerRes?.responseParts) ? innerRes.responseParts : [];
    const prefixLen = initialCompleted.length + leadingParts.length;
    const tailOffset =
      innerParts.length >= prefixLen + missingCalls.length
        ? prefixLen
        : innerParts.length === missingCalls.length
          ? 0
          : prefixLen;
    const executedTailParts = innerParts.slice(tailOffset);

    const finalTailPartsByIdx = new Map<number, FunctionResponsePart>();
    for (let m = 0; m < missingCalls.length; m++) {
      const absIdx = missingOrigIndices[m];
      const part = executedTailParts[m];
      if (part) finalTailPartsByIdx.set(absIdx, part);

      const rawEntry = missingCalls[m];
      const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
      const toolName = String(fc?.name || '').trim();
      const args = asUnknownRecord(fc?.args) || {};
      const resultObj = part?.functionResponse?.response?.result;
      const policy = classifyToolCachePolicy(toolName, args);

      if (policy.cacheable) {
        if (!hasCapabilityVarHandleInArgs(args) && isCacheableToolResultObject(resultObj)) {
          speculativeCache.set(cleanWs, toolName, args, { toolResult: resultObj });
          schedulePrefetches(toolName, args, resultObj, round);
        }
      } else if (isCacheableToolResultObject(resultObj)) {
        speculativeCache.invalidateWorkspaceNamespace(cleanWs, toolName);
      }
    }

    if (tailAllCacheable) {
      for (let offset = 0; offset < tailCalls.length; offset++) {
        const absIdx = leadingIdx + offset;
        if (hitByIdx.has(absIdx) && !finalTailPartsByIdx.has(absIdx)) {
          const h = hitByIdx.get(absIdx)!;
          finalTailPartsByIdx.set(absIdx, h.part);
          await onSpeculativeCacheHit?.({
            call: h.fc,
            round,
            entry: h.entry,
            result: h.result,
            cachedValue: h.entry.value,
          });
          schedulePrefetches(String(h.fc?.name || ''), h.fc?.args || {}, h.result, round);
        }
      }
    }

    const assembledParts = [...initialCompleted, ...leadingParts];
    for (let absIdx = leadingIdx; absIdx < calls.length; absIdx++) {
      const p = finalTailPartsByIdx.get(absIdx);
      if (p) assembledParts.push(p);
    }
    if (executedTailParts.length > missingCalls.length) {
      assembledParts.push(...executedTailParts.slice(missingCalls.length));
    }

    return {
      ...innerRes,
      paused: false,
      responseParts: assembledParts,
    };
  };
}


export const FOCUS_TRIGGER_TOOL_RE = /^(?:vm_|code_|wasm_|search_kb|grep_kb|read_pack|read_topic_mastery|get_weak|ws_|mcp__)/i;

export function normalizeHarnessInputTurns(contents: unknown = []) {
  if (isPersistentSequence(contents) || isTransientSequence(contents)) {
    return contents;
  }
  if (!Array.isArray(contents)) return [];
  return contents.map(c => {
    const turn = c && typeof c === "object" ? (c as { role?: unknown; parts?: unknown }) : {};
    return {
      role: String(turn.role || "user"),
      parts: Array.isArray(turn.parts) ? turn.parts : [],
    };
  });
}

export function mergeHarnessToolDeclarations({
  decls = [],
  enableFocusTools = true,
  enableDtocTools = true,
  hasFocusState = false,
  hasDtocEntries = false,
  hasFetchArtifact = false,
}: {
  decls?: Array<{ name?: string; [key: string]: unknown }>;
  enableFocusTools?: boolean | "always" | "auto";
  enableDtocTools?: boolean | "always" | "auto";
  hasFocusState?: boolean;
  hasDtocEntries?: boolean;
  hasFetchArtifact?: boolean;
}) {
  const base = Array.isArray(decls) ? decls : [];
  const seen = new Set(base.map(d => (typeof d?.name === 'string' ? d.name.trim() : '')).filter(Boolean));
  const additions: Array<{ name: string; [key: string]: unknown }> = [];
  if (enableFocusTools !== false && (base.length > 0 || enableFocusTools === "always")) {
    const explicitFocusOn = enableFocusTools === true || enableFocusTools === "always";
    const hasCodingOrResearchTool = base.some(d => FOCUS_TRIGGER_TOOL_RE.test(String(d?.name || "")));
    if (explicitFocusOn || hasFocusState || hasCodingOrResearchTool) {
      for (const fd of [START_FOCUS_DECLARATION, COMPLETE_FOCUS_DECLARATION, CHECKPOINT_FOCUS_DECLARATION]) {
        if (!seen.has(fd.name)) {
          seen.add(fd.name);
          additions.push(fd);
        }
      }
    }
  }
  if (enableDtocTools !== false) {
    const explicitDtocOn = enableDtocTools === true || enableDtocTools === "always";
    const hasArtifactReader = seen.has("read_run_artifact");
    if (explicitDtocOn || hasDtocEntries || hasArtifactReader || hasFetchArtifact) {
      if (!seen.has(RESTORE_TOOL_OUTPUT_DECLARATION.name)) {
        seen.add(RESTORE_TOOL_OUTPUT_DECLARATION.name);
        additions.push(RESTORE_TOOL_OUTPUT_DECLARATION);
      }
    }
  }
  return additions.length ? [...base, ...additions] : base;
}

function estimateBoundedJsonChars(value: unknown, maxChars = 65_536, depth = 0): number {
  if (value === null || value === undefined) return 4;
  if (typeof value === 'string') return Math.min(maxChars, value.length + 2);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).length;
  if (depth >= 8) return 64;
  let total = 2;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && total < maxChars; i++) {
      total += estimateBoundedJsonChars(value[i], maxChars - total, depth + 1) + (i > 0 ? 1 : 0);
    }
    return Math.min(maxChars, total);
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    for (let i = 0; i < entries.length && total < maxChars; i++) {
      const [k, v] = entries[i];
      total += k.length + 3 + estimateBoundedJsonChars(v, maxChars - total, depth + 1) + (i > 0 ? 1 : 0);
    }
    return Math.min(maxChars, total);
  }
  return 16;
}

export function estimateHarnessPromptChars(systemInstruction = "", arr: unknown[] = []): number {
  let total = String(systemInstruction || "").length;
  if (Array.isArray(arr)) {
    for (const turn of arr) {
      const parts = (turn as { parts?: Array<{ text?: unknown; functionResponse?: unknown }> })?.parts;
      for (const p of parts || []) {
        if (typeof p?.text === "string") total += p.text.length;
        else if (p?.functionResponse) total += Math.max(40, estimateBoundedJsonChars(p.functionResponse, 128_000));
      }
    }
  }
  return total;
}

export function buildManagedLoopStepMeta({
  targetStep,
  primaryModel,
  requestedLevel,
  decision = null,
  extraPlan = null,
}: {
  targetStep: { model: string };
  primaryModel: string;
  requestedLevel: string;
  decision?: {
    switchedFromPrimary?: boolean;
    decisionReason?: string;
    hardnessScore?: number;
    quotaPressure?: number;
    effectiveDual?: number;
  } | null;
  extraPlan?: {
    stepRole?: string | null;
    stepRoleInfo?: { reason?: string } | null;
    cscrDecision?: { margin?: number | null } | null;
  } | null;
}) {
  const levelForModel = resolveThinkingLevelForModel(requestedLevel, targetStep.model);
  return {
    model: targetStep.model,
    fallbackFrom: targetStep.model !== primaryModel ? primaryModel : "",
    thinkingLevel: levelForModel,
    requestedThinkingLevel: requestedLevel,
    ...(decision
      ? {
          proactiveRouted: Boolean(decision.switchedFromPrimary),
          routingReason: decision.decisionReason || "",
          routingHardness: decision.hardnessScore,
          routingQuotaPressure: decision.quotaPressure,
          routingDualLambda: decision.effectiveDual,
        }
      : {}),
    ...(extraPlan?.stepRole
      ? {
          stepRole: extraPlan.stepRole,
          stepRoleReason: extraPlan.stepRoleInfo?.reason || "",
          cscrMargin: extraPlan.cscrDecision?.margin ?? null,
        }
      : {}),
  };
}
