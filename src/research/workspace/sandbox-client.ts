/**
 * Main-thread Sandbox Orchestrator:
 * - Lazily instantiates the dedicated WASM Web Worker
 * - Enforces hard execution watchdog (`worker.terminate()` on timeout or Stop)
 * - Routes per-thread OPFS scratch operations & thread deletion cleanup
 * - Sanitizes all Worker results before passing to Gemini or DOM
 */

import {
  SANDBOX_AUTO_RUN_STORAGE_KEY,
  clampSandboxTimeout,
  getSandboxLanguageForTool,
  normalizeSandboxLanguage,
  sanitizeSandboxResult,
  sanitizeScratchThreadId,
  validateSandboxArgs,
} from './sandbox-core.js';
import { logSwallowed } from '../error-log.js';

export interface SandboxClientState {
  status: 'uninitialized' | 'loading' | 'ready' | 'running' | 'error';
  statusText: string;
  lastLanguage: string;
  lastResult: any;
  lastCode: string;
  lastThreadId: string;
  scratchFiles: any[];
  storageMode: string;
}

let sandboxWorker: Worker | null = null;
let runSeq = 0;
let activeExec: { runId: string; timerId: any; language: string } | null = null;
const pendingRequests = new Map<string, any>();

const sandboxState: SandboxClientState = {
  status: 'uninitialized',
  statusText: 'Idle · Worker boots on first run',
  lastLanguage: 'python',
  lastResult: null,
  lastCode: '',
  lastThreadId: '',
  scratchFiles: [],
  storageMode: 'opfs',
};

const stateListeners = new Set<(state: SandboxClientState) => void>();

function emitStateUpdate(): void {
  for (const fn of stateListeners) {
    try {
      fn(getSandboxClientState());
    } catch (_err) {
      logSwallowed('sandbox-client:emitStateUpdate', _err);
    }
  }
}

export function getSandboxClientState(): SandboxClientState {
  return {
    ...sandboxState,
    scratchFiles: [...sandboxState.scratchFiles],
  };
}

export function subscribeSandboxState(listener: (state: SandboxClientState) => void): () => void {
  if (typeof listener !== 'function') return () => {};
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}

export function loadSandboxAutoRun(): boolean {
  try {
    const raw = globalThis.localStorage?.getItem(SANDBOX_AUTO_RUN_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveSandboxAutoRun(autoRun: boolean): boolean {
  const enabled = Boolean(autoRun);
  try {
    globalThis.localStorage?.setItem(SANDBOX_AUTO_RUN_STORAGE_KEY, enabled ? '1' : '0');
  } catch (_err) {
    logSwallowed('sandbox-client:saveSandboxAutoRun', _err);
  }
  emitStateUpdate();
  return enabled;
}

function nextRunId(prefix = 'sbx'): string {
  runSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${runSeq}`;
}

function terminateWorkerInternal(
  reason = 'Execution stopped.',
  finalStatus: SandboxClientState['status'] = 'uninitialized',
  { emit = true }: { emit?: boolean } = {}
): void {
  if (activeExec?.timerId) clearTimeout(activeExec.timerId);
  const toReject = Array.from(pendingRequests.values());
  pendingRequests.clear();
  activeExec = null;
  if (sandboxWorker) {
    try {
      sandboxWorker.terminate();
    } catch (_err) {
      logSwallowed('sandbox-client:terminateWorker', _err);
    }
    sandboxWorker = null;
  }
  for (const pending of toReject) {
    if (pending.timerId) clearTimeout(pending.timerId);
    pending.reject(new Error(reason));
  }
  sandboxState.status = finalStatus;
  sandboxState.statusText = reason;
  if (emit) emitStateUpdate();
}

function ensureWorker(): Worker {
  if (sandboxWorker) return sandboxWorker;
  if (typeof Worker !== 'function') {
    throw new Error('Web Workers are unavailable in this browser context.');
  }
  const workerUrl = new URL('./sandbox-worker.js', import.meta.url);
  sandboxWorker = new Worker(workerUrl, { type: 'module' });
  sandboxWorker.onmessage = (ev: MessageEvent) => {
    const msg = ev?.data || {};
    const pending = pendingRequests.get(msg.runId);
    if (msg.type === 'status') {
      sandboxState.status = msg.stage === 'loading_python' ? 'loading' : 'running';
      sandboxState.statusText = String(msg.message || 'Running...');
      pending?.onStatus?.(msg);
      // Extend watchdog briefly while cold-downloading Pyodide on first run
      if (msg.stage === 'loading_python' && pending && !pending.extendedForLoad) {
        pending.extendedForLoad = true;
        clearTimeout(pending.timerId);
        pending.timerId = setTimeout(() => {
          terminateWorkerInternal('Python WASM initialization timed out after 45s.');
        }, 45000);
      }
      emitStateUpdate();
      return;
    }

    if (!pending) return;
    if (pending.timerId) clearTimeout(pending.timerId);
    pendingRequests.delete(msg.runId);
    if (activeExec?.runId === msg.runId) activeExec = null;

    if (msg.type === 'result') {
      const sanitized = sanitizeSandboxResult(msg.result || {}, { language: pending.language });
      if (msg.scratch?.files) {
        sandboxState.scratchFiles = msg.scratch.files;
        sandboxState.storageMode = msg.scratch.storageMode || sandboxState.storageMode;
      }
      sandboxState.status = sanitized.ok ? 'ready' : 'error';
      sandboxState.statusText = sanitized.ok
        ? `Verified · ${sanitized.durationMs}ms`
        : sanitized.error || 'Runtime error';
      sandboxState.lastResult = sanitized;
      emitStateUpdate();
      pending.resolve(sanitized);
      return;
    }

    if (msg.type === 'scratch_list' && msg.scratch) {
      sandboxState.scratchFiles = Array.isArray(msg.scratch.files) ? msg.scratch.files : [];
      sandboxState.storageMode = msg.scratch.storageMode || sandboxState.storageMode;
      emitStateUpdate();
    }
    pending.resolve(msg);
  };

  sandboxWorker.onerror = (err: ErrorEvent) => {
    const msg = String(err?.message || 'Sandbox Worker crashed');
    terminateWorkerInternal(msg, 'error');
  };

  return sandboxWorker;
}

export function stopSandboxExecution(): boolean {
  const wasRunning = Boolean(activeExec || sandboxState.status === 'running' || sandboxState.status === 'loading');
  terminateWorkerInternal('Execution stopped by user.');
  return wasRunning;
}

export async function executeSandboxCode({
  language = 'python',
  code = '',
  threadId = '',
  inputFiles = {},
  timeoutMs = 8000,
  onStatus = null,
}: any = {}): Promise<any> {
  const lang = normalizeSandboxLanguage(language) || 'python';
  const tid = sanitizeScratchThreadId(threadId);
  const timeout = clampSandboxTimeout(timeoutMs);

  // Cancel any in-flight exec cleanly so rapid Run clicks never race
  if (activeExec) {
    stopSandboxExecution();
  }

  const worker = ensureWorker();
  const runId = nextRunId('exec');

  sandboxState.lastLanguage = lang;
  sandboxState.lastCode = String(code || '');
  sandboxState.lastThreadId = tid;
  sandboxState.status = 'running';
  sandboxState.statusText = lang === 'python' ? 'Running Python (WASM)...' : 'Running JavaScript (Worker)...';
  emitStateUpdate();

  return new Promise(resolve => {
    const timerId = setTimeout(() => {
      const msg = `Execution timed out after ${timeout}ms (Worker terminated).`;
      const sanitizedTimeout = sanitizeSandboxResult(
        {
          ok: false,
          language: lang,
          stdout: '',
          stderr: msg,
          durationMs: timeout,
          error: msg,
        },
        { language: lang }
      );
      terminateWorkerInternal(msg, 'error', { emit: false });
      sandboxState.lastResult = sanitizedTimeout;
      emitStateUpdate();
      resolve(sanitizedTimeout);
    }, timeout + 500);

    pendingRequests.set(runId, {
      resolve,
      reject: (err: any) => {
        const sanitizedErr = sanitizeSandboxResult(
          {
            ok: false,
            language: lang,
            stdout: '',
            stderr: String(err?.message || 'Execution interrupted.'),
            durationMs: 0,
            error: String(err?.message || 'Execution interrupted.'),
          },
          { language: lang }
        );
        sandboxState.lastResult = sanitizedErr;
        resolve(sanitizedErr);
      },
      timerId,
      onStatus,
      language: lang,
      extendedForLoad: false,
    });
    activeExec = { runId, timerId, language: lang };

    try {
      worker.postMessage({
        type: 'exec',
        runId,
        language: lang,
        code: String(code || ''),
        threadId: tid,
        inputFiles,
        timeoutMs: timeout,
      });
    } catch (postErr: unknown) {
      logSwallowed('sandbox-client:postMessage', postErr);
      clearTimeout(timerId);
      pendingRequests.delete(runId);
      if (activeExec?.runId === runId) activeExec = null;
      const errMsg = postErr instanceof Error ? postErr.message : 'Failed to dispatch sandbox worker message.';
      const sanitizedErr = sanitizeSandboxResult(
        { ok: false, language: lang, stdout: '', stderr: errMsg, durationMs: 0, error: errMsg },
        { language: lang }
      );
      sandboxState.status = 'error';
      sandboxState.statusText = errMsg;
      sandboxState.lastResult = sanitizedErr;
      emitStateUpdate();
      resolve(sanitizedErr);
    }
  });
}

export async function listThreadScratchFiles(threadId = ''): Promise<{ storageMode: string; files: any[] }> {
  if (typeof Worker !== 'function') return { storageMode: 'memory', files: [] };
  const worker = ensureWorker();
  const tid = sanitizeScratchThreadId(threadId);
  const runId = nextRunId('list');
  return new Promise(resolve => {
    const timerId = setTimeout(() => {
      pendingRequests.delete(runId);
      resolve({ storageMode: sandboxState.storageMode, files: sandboxState.scratchFiles });
    }, 3000);
    pendingRequests.set(runId, {
      resolve: (msg: any) => resolve(msg?.scratch || { storageMode: 'opfs', files: [] }),
      reject: () => resolve({ storageMode: 'opfs', files: [] }),
      timerId,
      language: sandboxState.lastLanguage,
    });
    worker.postMessage({ type: 'list_scratch', runId, threadId: tid });
  });
}

export async function resetThreadScratch(threadId = ''): Promise<{ storageMode: string; files: any[] }> {
  if (typeof Worker !== 'function') return { storageMode: 'memory', files: [] };
  const worker = ensureWorker();
  const tid = sanitizeScratchThreadId(threadId);
  const runId = nextRunId('reset');
  return new Promise(resolve => {
    const timerId = setTimeout(() => {
      pendingRequests.delete(runId);
      resolve({ storageMode: sandboxState.storageMode, files: [] });
    }, 3000);
    pendingRequests.set(runId, {
      resolve: (msg: any) => resolve(msg?.scratch || { storageMode: 'opfs', files: [] }),
      reject: () => resolve({ storageMode: 'opfs', files: [] }),
      timerId,
      language: sandboxState.lastLanguage,
    });
    worker.postMessage({ type: 'reset_scratch', runId, threadId: tid });
  });
}

export async function removeThreadScratchDirs(threadIds: string | string[] = []): Promise<void> {
  const ids = (Array.isArray(threadIds) ? threadIds : [threadIds]).filter(Boolean);
  if (!ids.length) return;
  // Also attempt direct main-thread OPFS cleanup if worker hasn't booted yet
  if (!sandboxWorker) {
    try {
      if (globalThis.navigator?.storage?.getDirectory) {
        const root = await globalThis.navigator.storage.getDirectory();
        const scratchRoot = await root.getDirectoryHandle('aikb-scratch', { create: false }).catch(() => null);
        if (scratchRoot) {
          for (const id of ids) {
            await scratchRoot.removeEntry(sanitizeScratchThreadId(id), { recursive: true }).catch(() => {});
          }
        }
      }
    } catch (_err) {
      logSwallowed('sandbox-client:removeThreadScratchDirs', _err);
    }
    return;
  }
  const runId = nextRunId('rm');
  await new Promise<void>(resolve => {
    const timerId = setTimeout(() => {
      pendingRequests.delete(runId);
      resolve();
    }, 2500);
    pendingRequests.set(runId, {
      resolve: () => resolve(),
      reject: () => resolve(),
      timerId,
      language: sandboxState.lastLanguage,
    });
    sandboxWorker!.postMessage({ type: 'remove_threads', runId, threadIds: ids });
  });
}

export async function writeThreadScratchFile(threadId = '', filename = '', content = ''): Promise<{ storageMode: string; files: any[] }> {
  if (typeof Worker !== 'function') return { storageMode: 'memory', files: [] };
  const worker = ensureWorker();
  const tid = sanitizeScratchThreadId(threadId);
  const runId = nextRunId('write');
  return new Promise(resolve => {
    const timerId = setTimeout(() => {
      pendingRequests.delete(runId);
      resolve({ storageMode: sandboxState.storageMode, files: sandboxState.scratchFiles });
    }, 3000);
    pendingRequests.set(runId, {
      resolve: (msg: any) => resolve(msg?.scratch || { storageMode: 'opfs', files: [] }),
      reject: () => resolve({ storageMode: 'opfs', files: [] }),
      timerId,
      language: sandboxState.lastLanguage,
    });
    worker.postMessage({ type: 'write_scratch_file', runId, threadId: tid, filename, content });
  });
}

export async function readThreadScratchFile(threadId = '', filename = ''): Promise<string | null> {
  if (typeof Worker !== 'function') return null;
  const worker = ensureWorker();
  const tid = sanitizeScratchThreadId(threadId);
  const runId = nextRunId('read');
  return new Promise(resolve => {
    const timerId = setTimeout(() => {
      pendingRequests.delete(runId);
      resolve(null);
    }, 3000);
    pendingRequests.set(runId, {
      resolve: (msg: any) => resolve(msg?.content ?? null),
      reject: () => resolve(null),
      timerId,
      language: sandboxState.lastLanguage,
    });
    worker.postMessage({ type: 'read_scratch_file', runId, threadId: tid, filename });
  });
}

export async function executeSandboxToolCall(
  toolName = '',
  rawArgs: any = {},
  { threadId = '', onStatus = null }: any = {}
): Promise<any> {
  const t0 = Date.now();
  const checked = validateSandboxArgs(toolName, rawArgs);
  const lang = checked.language || getSandboxLanguageForTool(toolName) || 'python';
  const layerLabel = lang === 'python' ? 'WASM · Python' : 'Worker · JavaScript';

  if (!checked.ok) {
    return {
      toolResult: { ok: false, error: checked.error },
      addedSources: [],
      summary: checked.error,
      layerLabel,
      durationMs: Date.now() - t0,
      sandboxRun: null,
    };
  }

  const res = await executeSandboxCode({
    language: checked.language,
    code: checked.code,
    threadId,
    inputFiles: checked.inputFiles,
    timeoutMs: checked.timeoutMs,
    onStatus,
  });

  const summaryBits: string[] = [];
  if (res.ok) {
    summaryBits.push(`${checked.language === 'python' ? 'Python' : 'JS'} ran in ${res.durationMs}ms`);
    if (res.tableData?.rows?.length) summaryBits.push(`${res.tableData.rows.length} rows`);
    else if (res.stdout) summaryBits.push(res.stdout.split('\n')[0].slice(0, 48));
  } else {
    summaryBits.push(res.error || 'Sandbox error');
  }

  const toolResult = {
    ok: res.ok,
    language: res.language,
    stdout: res.sanitizedStdout || res.stdout,
    stderr: res.stderr,
    returnValue: res.returnValue,
    ...(res.tableData ? { tableData: res.tableData } : {}),
    ...(res.svgOutput ? { hasSvgOutput: true } : {}),
    filesCreated: res.filesCreated,
    durationMs: res.durationMs,
    ...(res.error ? { error: res.error } : {}),
  };

  return {
    toolResult,
    addedSources: [],
    summary: summaryBits.join(' · ').slice(0, 120),
    layerLabel,
    durationMs: res.durationMs || Date.now() - t0,
    sandboxRun: {
      toolName,
      language: checked.language,
      code: checked.code,
      result: res,
      threadId: sanitizeScratchThreadId(threadId),
    },
  };
}
