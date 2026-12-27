/**
 * Main-thread Sandbox Orchestrator:
 * - Lazily instantiates the dedicated WASM Web Worker
 * - Enforces hard execution watchdog (`worker.terminate()` on timeout or Stop)
 * - Routes per-thread OPFS scratch operations & thread deletion cleanup
 * - Sanitizes all Worker results before passing to Gemini or DOM
 */
import { SANDBOX_AUTO_RUN_STORAGE_KEY, clampSandboxTimeout, getSandboxLanguageForTool, normalizeSandboxLanguage, sanitizeSandboxResult, sanitizeScratchThreadId, validateSandboxArgs, } from './sandbox-core.js';
import { logSwallowed } from '../error-log.js';
let sandboxWorker = null;
let runSeq = 0;
let activeExec = null;
const pendingRequests = new Map();
const sandboxState = {
    status: 'uninitialized',
    statusText: 'Idle · Worker boots on first run',
    lastLanguage: 'python',
    lastResult: null,
    lastCode: '',
    lastThreadId: '',
    scratchFiles: [],
    storageMode: 'opfs',
};
const stateListeners = new Set();
function emitStateUpdate() {
    const snapshot = getSandboxClientState();
    for (const fn of stateListeners) {
        try {
            fn(snapshot);
        }
        catch (_err) {
            logSwallowed('sandbox-client:emitStateUpdate', _err);
        }
    }
}
export function getSandboxClientState() {
    return {
        ...sandboxState,
        scratchFiles: [...sandboxState.scratchFiles],
    };
}
export function subscribeSandboxState(listener) {
    if (typeof listener !== 'function')
        return () => { };
    stateListeners.add(listener);
    return () => stateListeners.delete(listener);
}
export function loadSandboxAutoRun() {
    try {
        const raw = globalThis.localStorage?.getItem(SANDBOX_AUTO_RUN_STORAGE_KEY);
        if (raw === '0' || raw === 'false')
            return false;
        return true;
    }
    catch (_err) {
        logSwallowed('sandbox-client:loadSandboxAutoRun', _err);
        return true;
    }
}
export function saveSandboxAutoRun(autoRun) {
    const enabled = Boolean(autoRun);
    try {
        globalThis.localStorage?.setItem(SANDBOX_AUTO_RUN_STORAGE_KEY, enabled ? '1' : '0');
    }
    catch (_err) {
        logSwallowed('sandbox-client:saveSandboxAutoRun', _err);
    }
    emitStateUpdate();
    return enabled;
}
function nextRunId(prefix = 'sbx') {
    runSeq += 1;
    return `${prefix}-${Date.now().toString(36)}-${runSeq}`;
}
function buildSanitizedFailure(lang, msg, durationMs = 0) {
    return sanitizeSandboxResult({
        ok: false,
        language: lang,
        stdout: '',
        stderr: msg,
        durationMs,
        error: msg,
    }, { language: lang });
}
function armWatchdogTimeout(lang, msg, durationMs, delayMs) {
    return setTimeout(() => {
        const sanitizedTimeout = buildSanitizedFailure(lang, msg, durationMs);
        terminateWorkerInternal(msg, 'error', { emit: false });
        sandboxState.lastResult = sanitizedTimeout;
        emitStateUpdate();
    }, delayMs);
}
function armExecTimeout(_runId, lang, timeout) {
    return armWatchdogTimeout(lang, `Execution timed out after ${timeout}ms (Worker terminated).`, timeout, timeout + 500);
}
function shouldUpdateGlobalScratch(threadId) {
    return !threadId || !sandboxState.lastThreadId || threadId === sandboxState.lastThreadId;
}
function isNotFoundError(err) {
    return Boolean(err && typeof err === 'object' && err.name === 'NotFoundError');
}
function terminateWorkerInternal(reason = 'Execution stopped.', finalStatus = 'uninitialized', { emit = true } = {}) {
    if (activeExec?.timerId)
        clearTimeout(activeExec.timerId);
    const toReject = Array.from(pendingRequests.values());
    pendingRequests.clear();
    activeExec = null;
    if (sandboxWorker) {
        try {
            sandboxWorker.terminate();
        }
        catch (_err) {
            logSwallowed('sandbox-client:terminateWorker', _err);
        }
        sandboxWorker = null;
    }
    for (const pending of toReject) {
        if (pending.timerId)
            clearTimeout(pending.timerId);
        pending.reject(new Error(reason));
    }
    sandboxState.status = finalStatus;
    sandboxState.statusText = reason;
    if (emit)
        emitStateUpdate();
}
function ensureWorker() {
    if (sandboxWorker)
        return sandboxWorker;
    if (typeof Worker !== 'function') {
        throw new Error('Web Workers are unavailable in this browser context.');
    }
    const workerUrl = new URL('./sandbox-worker.js', import.meta.url);
    sandboxWorker = new Worker(workerUrl, { type: 'module' });
    sandboxWorker.onmessage = (ev) => {
        const msg = (ev?.data || {});
        const pending = pendingRequests.get(msg.runId);
        if (msg.type === 'status') {
            sandboxState.status = msg.stage === 'loading_python' ? 'loading' : 'running';
            sandboxState.statusText = String(msg.message || 'Running...');
            pending?.onStatus?.(msg);
            // Extend watchdog briefly while cold-downloading Pyodide on first run
            if (msg.stage === 'loading_python' && pending && !pending.extendedForLoad) {
                pending.extendedForLoad = true;
                if (pending.timerId)
                    clearTimeout(pending.timerId);
                const loadTimer = armWatchdogTimeout(pending.language, 'Python WASM initialization timed out after 45s.', 45000, 45000);
                pending.timerId = loadTimer;
                if (activeExec && activeExec.runId === msg.runId)
                    activeExec.timerId = loadTimer;
            }
            else if (msg.stage === 'running' && pending?.isExec && pending.extendedForLoad && !pending.resetAfterLoad) {
                // Restore tight execution watchdog once WASM runtime initialization finishes
                pending.resetAfterLoad = true;
                if (pending.timerId)
                    clearTimeout(pending.timerId);
                const execTimeout = clampSandboxTimeout(pending.timeoutMs ?? 8000);
                const execTimer = armExecTimeout(String(msg.runId), pending.language, execTimeout);
                pending.timerId = execTimer;
                if (activeExec && activeExec.runId === msg.runId)
                    activeExec.timerId = execTimer;
            }
            emitStateUpdate();
            return;
        }
        if (!pending)
            return;
        if (pending.timerId)
            clearTimeout(pending.timerId);
        pendingRequests.delete(msg.runId);
        if (activeExec?.runId === msg.runId)
            activeExec = null;
        if (msg.type === 'result') {
            const sanitized = sanitizeSandboxResult(msg.result || {}, { language: pending.language });
            if (msg.scratch?.files && shouldUpdateGlobalScratch(pending.threadId)) {
                sandboxState.scratchFiles = Array.isArray(msg.scratch.files) ? msg.scratch.files : [];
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
        if (msg.type === 'scratch_list' && msg.scratch && shouldUpdateGlobalScratch(pending.threadId)) {
            sandboxState.scratchFiles = Array.isArray(msg.scratch.files) ? msg.scratch.files : [];
            sandboxState.storageMode = msg.scratch.storageMode || sandboxState.storageMode;
            emitStateUpdate();
        }
        pending.resolve(msg);
    };
    sandboxWorker.onerror = (err) => {
        const msg = String(err?.message || 'Sandbox Worker crashed');
        terminateWorkerInternal(msg, 'error');
    };
    return sandboxWorker;
}
function sendWorkerRequest(worker, prefix, payload, options) {
    const runId = nextRunId(prefix);
    return new Promise(resolve => {
        let settled = false;
        const finish = (val) => {
            if (settled)
                return;
            settled = true;
            resolve(val);
        };
        const timerId = setTimeout(() => {
            pendingRequests.delete(runId);
            finish(options.onTimeout());
        }, options.timeoutMs);
        pendingRequests.set(runId, {
            resolve: (msg) => finish(options.parseResponse((msg || {}))),
            reject: (err) => finish(options.onError(err)),
            timerId,
            language: sandboxState.lastLanguage,
            threadId: options.threadId,
        });
        try {
            worker.postMessage({ ...payload, runId });
        }
        catch (postErr) {
            logSwallowed(`sandbox-client:postMessage:${prefix}`, postErr);
            clearTimeout(timerId);
            pendingRequests.delete(runId);
            finish(options.onError(postErr));
        }
    });
}
export function stopSandboxExecution() {
    const wasRunning = Boolean(activeExec || sandboxState.status === 'running' || sandboxState.status === 'loading');
    terminateWorkerInternal('Execution stopped by user.');
    return wasRunning;
}
export async function executeSandboxCode({ language = 'python', code = '', threadId = '', inputFiles = {}, timeoutMs = 8000, onStatus = null, } = {}) {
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
        const timerId = armExecTimeout(runId, lang, timeout);
        pendingRequests.set(runId, {
            resolve,
            reject: (err) => {
                const msg = err instanceof Error ? err.message : String(err || 'Execution interrupted.');
                const sanitizedErr = buildSanitizedFailure(lang, msg, 0);
                sandboxState.lastResult = sanitizedErr;
                resolve(sanitizedErr);
            },
            timerId,
            onStatus,
            language: lang,
            threadId: tid,
            timeoutMs: timeout,
            extendedForLoad: false,
            resetAfterLoad: false,
            isExec: true,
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
        }
        catch (postErr) {
            logSwallowed('sandbox-client:postMessage', postErr);
            clearTimeout(timerId);
            pendingRequests.delete(runId);
            if (activeExec?.runId === runId)
                activeExec = null;
            const errMsg = postErr instanceof Error ? postErr.message : 'Failed to dispatch sandbox worker message.';
            const sanitizedErr = buildSanitizedFailure(lang, errMsg, 0);
            sandboxState.status = 'error';
            sandboxState.statusText = errMsg;
            sandboxState.lastResult = sanitizedErr;
            emitStateUpdate();
            resolve(sanitizedErr);
        }
    });
}
function sendScratchRequest(prefix, threadId, payload, timeoutError, failError) {
    if (typeof Worker !== 'function') {
        return Promise.resolve({ ok: false, error: 'Web Workers are unavailable.', storageMode: 'memory', files: [] });
    }
    const worker = ensureWorker();
    const tid = sanitizeScratchThreadId(threadId);
    return sendWorkerRequest(worker, prefix, { ...payload, threadId: tid }, {
        timeoutMs: 3000,
        threadId: tid,
        onTimeout: () => ({ ok: false, error: timeoutError, storageMode: sandboxState.storageMode, files: [] }),
        onError: (err) => ({ ok: false, error: err instanceof Error ? err.message : failError, storageMode: 'opfs', files: [] }),
        parseResponse: (msg) => msg?.scratch || { ok: true, storageMode: 'opfs', files: [] },
    });
}
export async function listThreadScratchFiles(threadId = '') {
    return sendScratchRequest('list', threadId, { type: 'list_scratch' }, 'Listing scratch files timed out.', 'Failed to list scratch files.');
}
export async function resetThreadScratch(threadId = '') {
    return sendScratchRequest('reset', threadId, { type: 'reset_scratch' }, 'Resetting scratch directory timed out.', 'Failed to reset scratch directory.');
}
export async function removeThreadScratchDirs(threadIds = []) {
    const ids = (Array.isArray(threadIds) ? threadIds : [threadIds]).filter(Boolean);
    if (!ids.length)
        return;
    const normalizedIds = new Set(ids.map(id => sanitizeScratchThreadId(id)));
    if (sandboxState.lastThreadId && normalizedIds.has(sandboxState.lastThreadId)) {
        sandboxState.scratchFiles = [];
        emitStateUpdate();
    }
    // Also attempt direct main-thread OPFS cleanup if worker hasn't booted yet
    if (!sandboxWorker) {
        try {
            if (globalThis.navigator?.storage?.getDirectory) {
                const root = await globalThis.navigator.storage.getDirectory();
                const scratchRoot = await root.getDirectoryHandle('aikb-scratch', { create: false }).catch((err) => {
                    if (!isNotFoundError(err))
                        logSwallowed('sandbox-client:removeThreadScratchDirs:root', err);
                    return null;
                });
                if (scratchRoot) {
                    for (const tid of normalizedIds) {
                        await scratchRoot.removeEntry(tid, { recursive: true }).catch((err) => {
                            if (!isNotFoundError(err))
                                logSwallowed('sandbox-client:removeThreadScratchDirs:entry', err);
                        });
                    }
                }
            }
        }
        catch (_err) {
            logSwallowed('sandbox-client:removeThreadScratchDirs', _err);
        }
        return;
    }
    await sendWorkerRequest(sandboxWorker, 'rm', { type: 'remove_threads', threadIds: Array.from(normalizedIds) }, {
        timeoutMs: 2500,
        onTimeout: () => undefined,
        onError: () => undefined,
        parseResponse: () => undefined,
    });
}
export async function writeThreadScratchFile(threadId = '', filename = '', content = '') {
    return sendScratchRequest('write', threadId, { type: 'write_scratch_file', filename, content }, 'Writing scratch file timed out.', 'Failed to write scratch file.');
}
export async function readThreadScratchFile(threadId = '', filename = '') {
    if (typeof Worker !== 'function')
        return null;
    const worker = ensureWorker();
    const tid = sanitizeScratchThreadId(threadId);
    return sendWorkerRequest(worker, 'read', { type: 'read_scratch_file', threadId: tid, filename }, {
        timeoutMs: 3000,
        threadId: tid,
        onTimeout: () => null,
        onError: () => null,
        parseResponse: (msg) => (typeof msg?.content === 'string' ? msg.content : null),
    });
}
export async function executeSandboxToolCall(toolName = '', rawArgs = {}, { threadId = '', onStatus = null } = {}) {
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
    const summaryBits = [];
    if (res.ok) {
        summaryBits.push(`${checked.language === 'python' ? 'Python' : 'JS'} ran in ${res.durationMs}ms`);
        if (res.tableData?.rows?.length)
            summaryBits.push(`${res.tableData.rows.length} rows`);
        else if (res.stdout) {
            const head = res.stdout.slice(0, 48);
            const nl = head.indexOf('\n');
            summaryBits.push(nl >= 0 ? head.slice(0, nl) : head);
        }
    }
    else {
        summaryBits.push(res.error || 'Sandbox error');
    }
    const toolResult = {
        ok: res.ok,
        language: res.language,
        stdout: typeof res.sanitizedStdout === 'string' ? res.sanitizedStdout : (res.flagged ? '' : String(res.stdout || '')),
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
//# sourceMappingURL=sandbox-client.js.map