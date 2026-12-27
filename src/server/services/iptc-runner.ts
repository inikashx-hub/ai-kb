import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import {
  PTC_DEFAULT_MAX_CALLS,
  PTC_MAX_BATCH_SIZE,
  PTC_MAX_CALLS_CAP,
  buildPtcSandboxWorkerSource,
  classifyPtcNestedToolAdmission,
  normalizePtcState,
  sanitizePtcExecutionResult,
  validatePtcExecArgs,
} from '../../../web/lib/iptc-core.mjs';
import {
  classifyRacToolNode,
  commitRacStepOutcome,
} from '../../../web/lib/rac-lineage-core.mjs';

interface PtcCallTraceEntry {
  seq: number;
  toolName: string;
  ok: boolean;
  policyBlocked?: boolean;
  durationMs: number;
  error?: string;
}

const MAX_STDOUT_BUFFER_BYTES = 256 * 1024;
const MAX_IPC_LINE_BYTES = 128 * 1024;
const MAX_INFLIGHT_NESTED_CALLS = 4;

export interface ExecuteIptcOptions {
  code: string;
  state?: Record<string, any>;
  resetState?: boolean;
  initialVars?: Record<string, any>;
  timeoutMs?: number;
  maxCalls?: number;
  mcpLookup?: Map<string, any> | null;
  allowedConnectors?: any[];
  progentPolicy?: any;
  ifcState?: any;
  racState?: any;
  sessionId?: string;
  runId?: string;
  workspaceId?: string;
  round?: number;
  defaultCodingSessionId?: string;
  capabilityVars?: Record<string, any>;
  signal?: AbortSignal | null;
  invokeNestedTool: (req: {
    id: string;
    seq: number;
    toolName: string;
    args: Record<string, any>;
  }) => Promise<{
    result: any;
    ok?: boolean;
    requiresApproval?: boolean;
    policyBlocked?: boolean;
    error?: string;
  }>;
}

/**
 * Execute an I-PTC JavaScript snippet inside an isolated `node --permission` subprocess
 * (no filesystem access, no child_process, no worker_threads, scrubbed env).
 * Every nested `callTool` / `callBatch` passes through `classifyPtcNestedToolAdmission`
 * and `invokeNestedTool` inside the Express host process.
 */
export async function executeIptcProgram(opts: ExecuteIptcOptions) {
  const t0 = Date.now();
  const validation = validatePtcExecArgs({
    code: opts.code,
    resetState: opts.resetState,
    timeoutMs: opts.timeoutMs,
    initialVars: opts.initialVars,
  });

  const baseState = validation.resetState ? {} : normalizePtcState(opts.state || {}).state;

  if (!validation.ok) {
    return sanitizePtcExecutionResult({
      ok: false,
      error: validation.error || 'Invalid ptc_exec arguments',
      nextState: baseState,
      toolCallTrace: [],
      durationMs: Date.now() - t0,
      resetState: Boolean(opts.resetState),
    });
  }

  if (opts.signal?.aborted) {
    return sanitizePtcExecutionResult({
      ok: false,
      error: 'I-PTC execution aborted before start.',
      nextState: baseState,
      toolCallTrace: [],
      durationMs: Date.now() - t0,
      resetState: validation.resetState,
    });
  }

  const maxCalls = Math.max(1, Math.min(PTC_MAX_CALLS_CAP, Number(opts.maxCalls) || PTC_DEFAULT_MAX_CALLS));
  const nonce = crypto.randomBytes(16).toString('hex');
  const framePrefix = `__IPTC_${nonce}__`;
  const workerSource = buildPtcSandboxWorkerSource();

  return new Promise<ReturnType<typeof sanitizePtcExecutionResult>>(resolve => {
    let settled = false;
    let stdoutBuf = '';
    let stderrBuf = '';
    let callsAttempted = 0;
    let inFlight = 0;
    const waitQueue: Array<() => void> = [];
    const toolCallTrace: PtcCallTraceEntry[] = [];
    let latestState = baseState;
    let activeRacState = opts.racState || null;
    let racSerializeTail = Promise.resolve();

    const child = spawn(
      process.execPath,
      ['--permission', '--input-type=module', '-e', workerSource],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { LANG: 'C.UTF-8', NODE_NO_WARNINGS: '1' },
        cwd: os.tmpdir(),
        windowsHide: true,
      }
    );

    const finish = (payload: {
      ok: boolean;
      result?: any;
      stdout?: string;
      error?: string;
      state?: Record<string, any>;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (opts.signal && onAbort) {
        opts.signal.removeEventListener('abort', onAbort);
      }
      try {
        if (!child.killed) child.kill('SIGKILL');
      } catch {}
      resolve(
        Object.assign(
          sanitizePtcExecutionResult({
            ok: payload.ok,
            result: payload.result ?? null,
            stdout: payload.stdout ?? '',
            error: payload.error ?? '',
            nextState: payload.state ?? latestState,
            toolCallTrace,
            durationMs: Date.now() - t0,
            resetState: validation.resetState,
          }),
          activeRacState ? { racState: activeRacState } : {}
        )
      );
    };

    const onAbort = () => {
      finish({
        ok: false,
        error: 'I-PTC execution aborted by caller.',
        state: latestState,
      });
    };
    if (opts.signal) {
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      finish({
        ok: false,
        error: `I-PTC execution timed out after ${validation.timeoutMs}ms.`,
        state: latestState,
      });
    }, validation.timeoutMs);

    const acquireSlot = async () => {
      if (inFlight < MAX_INFLIGHT_NESTED_CALLS) {
        inFlight += 1;
        return;
      }
      await new Promise<void>(r => waitQueue.push(r));
      inFlight += 1;
    };

    const releaseSlot = () => {
      inFlight = Math.max(0, inFlight - 1);
      const next = waitQueue.shift();
      if (next) next();
    };

    const sendToWorker = (msg: Record<string, any>) => {
      if (settled || !child.stdin || child.stdin.destroyed || !child.stdin.writable) return;
      try {
        child.stdin.write(`${JSON.stringify(msg)}\n`);
      } catch {}
    };

    const executeToolCallFrame = async (msg: any) => {
      const id = String(msg?.id || '');
      const toolName = String(msg?.name || '').trim();
      const args = msg?.args && typeof msg.args === 'object' && !Array.isArray(msg.args) ? msg.args : {};
      if (!id) return;

      callsAttempted += 1;
      const seq = callsAttempted;
      const callT0 = Date.now();

      if (callsAttempted > maxCalls) {
        const err = `I-PTC nested tool call budget exceeded (${maxCalls} calls).`;
        toolCallTrace.push({ seq, toolName, ok: false, policyBlocked: true, durationMs: 0, error: err });
        sendToWorker({ type: 'tool_result', id, result: { ok: false, budgetExceeded: true, error: err } });
        return;
      }

      const admission: any = classifyPtcNestedToolAdmission(toolName, args, {
        mcpLookup: opts.mcpLookup || null,
        allowedConnectors: opts.allowedConnectors || [],
        progentPolicy: opts.progentPolicy || null,
        ifcState: opts.ifcState || null,
        capabilityVars: opts.capabilityVars || {},
        racState: activeRacState,
        sessionId: opts.sessionId || '',
        runId: opts.runId || '',
        workspaceId: opts.workspaceId || '',
        round: Number(opts.round || 0),
      });

      if (!admission.allowed) {
        if (activeRacState && admission.racViolationKind) {
          const mcpEntry = opts.mcpLookup instanceof Map ? opts.mcpLookup.get(toolName) : null;
          activeRacState = commitRacStepOutcome(activeRacState, {
            toolName,
            rawToolName: mcpEntry?.tool?.name || toolName,
            args,
            connectorId: mcpEntry?.connector?.id || '',
            accessLevel: mcpEntry?.accessLevel || 'read',
            builtIn: Boolean(mcpEntry?.connector?.builtIn || mcpEntry?.connector?.transport === 'builtin'),
            transport: mcpEntry?.connector?.transport || '',
            round: Number(opts.round || 0),
            ok: false,
            blocked: true,
            violationKind: admission.racViolationKind,
            reason: admission.reason || 'Blocked by RAC policy',
          });
        }
        toolCallTrace.push({
          seq,
          toolName,
          ok: false,
          policyBlocked: true,
          durationMs: Date.now() - callT0,
          error: admission.reason || 'Blocked by I-PTC policy',
        });
        sendToWorker({
          type: 'tool_result',
          id,
          result: {
            ok: false,
            policyBlocked: true,
            requiresApproval: Boolean(admission.requiresApproval),
            error: admission.reason || `Tool "${toolName}" is blocked inside ptc_exec.`,
            layerLabel: admission.layerLabel || 'I-PTC Guard',
          },
        });
        return;
      }

      await acquireSlot();
      try {
        if (settled || opts.signal?.aborted) {
          sendToWorker({ type: 'tool_result', id, result: { ok: false, error: 'I-PTC run aborted.' } });
          return;
        }
        const out = await opts.invokeNestedTool({ id, seq, toolName, args });
        const dur = Date.now() - callT0;
        const resultObj = out?.result && typeof out.result === 'object' ? out.result : { ok: Boolean(out?.ok), value: out?.result };
        const isOk = out?.ok !== undefined ? Boolean(out.ok) : !resultObj?.error && !resultObj?.denied && resultObj?.ok !== false;
        if (activeRacState && isOk) {
          const mcpEntry = opts.mcpLookup instanceof Map ? opts.mcpLookup.get(toolName) : null;
          activeRacState = commitRacStepOutcome(activeRacState, {
            toolName,
            rawToolName: mcpEntry?.tool?.name || toolName,
            args,
            connectorId: mcpEntry?.connector?.id || '',
            accessLevel: mcpEntry?.accessLevel || 'read',
            builtIn: Boolean(mcpEntry?.connector?.builtIn || mcpEntry?.connector?.transport === 'builtin'),
            transport: mcpEntry?.connector?.transport || '',
            round: Number(opts.round || 0),
            ok: true,
            tainted: Boolean(resultObj?.varHandle),
          });
        }
        toolCallTrace.push({
          seq,
          toolName,
          ok: isOk,
          ...(out?.policyBlocked || resultObj?.policyBlocked ? { policyBlocked: true } : {}),
          durationMs: dur,
          ...(isOk ? {} : { error: String(out?.error || resultObj?.error || 'Tool returned error').slice(0, 160) }),
        });
        sendToWorker({ type: 'tool_result', id, result: resultObj });
      } catch (err: any) {
        const msgText = String(err?.message || 'Nested tool invocation failed').slice(0, 240);
        toolCallTrace.push({
          seq,
          toolName,
          ok: false,
          durationMs: Date.now() - callT0,
          error: msgText,
        });
        sendToWorker({
          type: 'tool_result',
          id,
          result: { ok: false, error: msgText },
        });
      } finally {
        releaseSlot();
      }
    };

    const handleToolCallFrame = async (msg: any) => {
      if (!activeRacState) {
        return executeToolCallFrame(msg);
      }
      const toolName = String(msg?.name || '').trim();
      const mcpEntry = opts.mcpLookup instanceof Map ? opts.mcpLookup.get(toolName) : null;
      const cls = classifyRacToolNode(toolName, {
        rawToolName: mcpEntry?.tool?.name || toolName,
        connectorId: mcpEntry?.connector?.id || '',
        accessLevel: mcpEntry?.accessLevel || 'read',
        builtIn: Boolean(mcpEntry?.connector?.builtIn || mcpEntry?.connector?.transport === 'builtin'),
        transport: mcpEntry?.connector?.transport || '',
      });
      const needsRacOrder =
        activeRacState.trustZone === 'external_untrusted' ||
        activeRacState.nonInheritableActive ||
        Boolean(activeRacState.lockedToConnectorId) ||
        cls.trustZone === 'external_untrusted' ||
        cls.connectorRealm !== 'builtin';
      if (!needsRacOrder) {
        return executeToolCallFrame(msg);
      }
      const runSerialized = racSerializeTail.then(() => executeToolCallFrame(msg));
      racSerializeTail = runSerialized.catch(() => {});
      return runSerialized;
    };

    if (child.stdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        if (settled) return;
        stdoutBuf += chunk;
        if (stdoutBuf.length > MAX_STDOUT_BUFFER_BYTES) {
          finish({
            ok: false,
            error: 'I-PTC worker exceeded stdout IPC buffer limit.',
            state: latestState,
          });
          return;
        }
        let nl: number;
        while ((nl = stdoutBuf.indexOf('\n')) !== -1) {
          const line = stdoutBuf.slice(0, nl);
          stdoutBuf = stdoutBuf.slice(nl + 1);
          if (!line.startsWith(framePrefix)) continue;
          const jsonPart = line.slice(framePrefix.length);
          if (jsonPart.length > MAX_IPC_LINE_BYTES) {
            finish({
              ok: false,
              error: 'I-PTC IPC response frame exceeded maximum payload size.',
              state: latestState,
            });
            return;
          }
          let msg: any;
          try {
            msg = JSON.parse(jsonPart);
          } catch {
            continue;
          }
          if (msg?.type === 'tool_call') {
            void handleToolCallFrame(msg);
          } else if (msg?.type === 'done') {
            if (msg.state && typeof msg.state === 'object' && !Array.isArray(msg.state)) {
              latestState = normalizePtcState(msg.state).state;
            }
            finish({
              ok: Boolean(msg.ok),
              result: msg.result ?? null,
              stdout: typeof msg.stdout === 'string' ? msg.stdout : '',
              error: typeof msg.error === 'string' ? msg.error : '',
              state: latestState,
            });
            return;
          }
        }
      });
    }

    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        if (stderrBuf.length < 4096) {
          stderrBuf += chunk.slice(0, 4096 - stderrBuf.length);
        }
      });
    }

    child.on('error', (err: any) => {
      finish({
        ok: false,
        error: `I-PTC worker process error: ${String(err?.message || err)}`,
        state: latestState,
      });
    });

    child.on('close', (code: number | null) => {
      if (!settled) {
        finish({
          ok: false,
          error: stderrBuf.trim() || `I-PTC worker exited unexpectedly (code ${code ?? 'unknown'}).`,
          state: latestState,
        });
      }
    });

    sendToWorker({
      type: 'init',
      nonce,
      code: validation.code,
      state: baseState,
      vars: validation.initialVars,
      defaultCodingSessionId: String(opts.defaultCodingSessionId || '').trim().slice(0, 64),
      maxCalls,
      maxBatch: PTC_MAX_BATCH_SIZE,
    });
  });
}
