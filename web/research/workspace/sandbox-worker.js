/**
 * Dedicated Browser WASM & Isolated Worker Runtime:
 * - Zero DOM, zero localStorage, zero network access inside user scripts
 * - Single-threaded JS Worker execution with shadowed network/storage globals
 * - Lazy-loaded single-threaded Pyodide (Python) cached in `aikb-wasm-runtime-v1`
 * - Ephemeral per-thread OPFS scratch directory (`/aikb-scratch/<threadId>/`)
 *   with automatic in-memory Map fallback when OPFS is unavailable
 */
import { SANDBOX_CACHE_NAME, SANDBOX_MAX_FILES, SANDBOX_MAX_SCRATCH_BYTES, SANDBOX_MAX_THREAD_DIRS, clampSandboxTimeout, parseSandboxTableData, planOpfsScratchEviction, sanitizeScratchFilename, sanitizeScratchThreadId, sanitizeSvgMarkup, } from './sandbox-core.js';
import { logSwallowed } from '../error-log.js';
const workerGlobal = self;
const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/';
const PYODIDE_MODULE_URL = `${PYODIDE_INDEX_URL}pyodide.mjs`;
const SCRATCH_ROOT_DIR = 'aikb-scratch';
const META_FILENAME = '.aikb-meta.json';
const MAX_SINGLE_SCRATCH_BYTES = 2_000_000;
const MAX_CAPTURED_OUTPUT_CHARS = 256_000;
function utf8ByteLength(str) {
    let bytes = 0;
    for (let i = 0; i < str.length; i += 1) {
        const c = str.charCodeAt(i);
        if (c < 0x80)
            bytes += 1;
        else if (c < 0x800)
            bytes += 2;
        else if (c >= 0xd800 && c <= 0xdbff) {
            bytes += 4;
            i += 1;
        }
        else
            bytes += 3;
    }
    return bytes;
}
function truncateUtf8Bytes(raw, maxBytes) {
    const s = String(raw ?? '');
    if (s.length * 3 <= maxBytes)
        return s;
    let bytes = 0;
    let i = 0;
    while (i < s.length) {
        const c = s.charCodeAt(i);
        const step = c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c <= 0xdbff ? 4 : 3);
        if (bytes + step > maxBytes)
            break;
        bytes += step;
        i += step === 4 ? 2 : 1;
    }
    return s.slice(0, i);
}
let pyodideInstance = null;
let pyodideLoadPromise = null;
const memoryScratchStore = new Map();
const threadLastUsedMap = new Map();
const threadQuotaCache = { byThread: new Map() };
function ensureMemoryQuotaCache(tid, mem) {
    const existing = threadQuotaCache.byThread.get(tid);
    if (existing && existing.storageMode === 'memory' && existing.fileBytes.size === mem.size) {
        return existing;
    }
    const fileBytes = new Map();
    let totalBytes = 0;
    for (const [k, v] of mem.entries()) {
        const b = utf8ByteLength(String(v));
        fileBytes.set(k, b);
        totalBytes += b;
    }
    const cache = { storageMode: 'memory', fileBytes, totalBytes };
    threadQuotaCache.byThread.set(tid, cache);
    return cache;
}
async function scanOpfsQuotaCache(tid, dir) {
    const fileBytes = new Map();
    let totalBytes = 0;
    for await (const [name, handle] of dir.entries()) {
        if (name === META_FILENAME || handle.kind !== 'file')
            continue;
        try {
            const f = await handle.getFile();
            const size = Number(f.size || 0);
            fileBytes.set(name, size);
            totalBytes += size;
        }
        catch (_err) {
            logSwallowed('sandbox-worker:writeScratch:stat', _err);
            fileBytes.set(name, 0);
        }
    }
    const cache = { storageMode: 'opfs', fileBytes, totalBytes };
    threadQuotaCache.byThread.set(tid, cache);
    return cache;
}
async function ensureOpfsQuotaCache(tid, dir) {
    const existing = threadQuotaCache.byThread.get(tid);
    if (existing && existing.storageMode === 'opfs') {
        return existing;
    }
    return scanOpfsQuotaCache(tid, dir);
}
function recordQuotaWrite(cache, name, nextBytes) {
    const prevBytes = cache.fileBytes.get(name) ?? 0;
    cache.fileBytes.set(name, nextBytes);
    cache.totalBytes = Math.max(0, cache.totalBytes - prevBytes + nextBytes);
}
function recordQuotaDelete(tid, storageMode, name) {
    const cache = threadQuotaCache.byThread.get(tid);
    if (!cache || cache.storageMode !== storageMode)
        return;
    const prevBytes = cache.fileBytes.get(name);
    if (prevBytes === undefined)
        return;
    cache.fileBytes.delete(name);
    cache.totalBytes = Math.max(0, cache.totalBytes - prevBytes);
}
const origPostMessage = typeof workerGlobal.postMessage === 'function'
    ? workerGlobal.postMessage.bind(workerGlobal)
    : () => { };
function postStatus(runId, stage, message) {
    try {
        origPostMessage({ type: 'status', runId, stage, message });
    }
    catch (_err) {
        logSwallowed('sandbox-worker:postStatus', _err);
    }
}
function peekMemoryThreadMap(threadId) {
    const tid = sanitizeScratchThreadId(threadId);
    return memoryScratchStore.get(tid) ?? null;
}
function getMemoryThreadMap(threadId) {
    const tid = sanitizeScratchThreadId(threadId);
    let created = false;
    if (!memoryScratchStore.has(tid)) {
        memoryScratchStore.set(tid, new Map());
        created = true;
    }
    threadLastUsedMap.set(tid, Date.now());
    return { map: memoryScratchStore.get(tid), created };
}
async function getOpfsRoot() {
    try {
        if (!workerGlobal.navigator?.storage?.getDirectory)
            return null;
        const root = await workerGlobal.navigator.storage.getDirectory();
        return await root.getDirectoryHandle(SCRATCH_ROOT_DIR, { create: true });
    }
    catch (_err) {
        logSwallowed('sandbox-worker:getOpfsRoot', _err);
        return null;
    }
}
async function getOpfsThreadDir(threadId, { create = true, touchMeta = false } = {}) {
    const tid = sanitizeScratchThreadId(threadId);
    const scratchRoot = await getOpfsRoot();
    if (!scratchRoot)
        return { scratchRoot: null, dir: null, threadId: tid };
    try {
        const dir = await scratchRoot.getDirectoryHandle(tid, { create });
        const now = Date.now();
        threadLastUsedMap.set(tid, now);
        if (touchMeta) {
            try {
                const fh = await dir.getFileHandle(META_FILENAME, { create: true });
                const w = await fh.createWritable();
                await w.write(JSON.stringify({ threadId: tid, lastUsedMs: now }));
                await w.close();
            }
            catch (_err) {
                logSwallowed('sandbox-worker:touchOpfsMeta', _err);
            }
        }
        return { scratchRoot, dir, threadId: tid };
    }
    catch {
        return { scratchRoot, dir: null, threadId: tid };
    }
}
async function listScratchFilesInternal(threadId) {
    const tid = sanitizeScratchThreadId(threadId);
    const { scratchRoot, dir } = await getOpfsThreadDir(tid, { create: false, touchMeta: false });
    if (!scratchRoot) {
        const mem = peekMemoryThreadMap(tid);
        if (!mem)
            return { storageMode: 'memory', files: [] };
        const cache = ensureMemoryQuotaCache(tid, mem);
        const out = [];
        for (const [name, bytes] of cache.fileBytes.entries()) {
            out.push({ name, bytes });
        }
        return { storageMode: 'memory', files: out.sort((a, b) => a.name.localeCompare(b.name)) };
    }
    if (!dir) {
        return { storageMode: 'opfs', files: [] };
    }
    const cache = await scanOpfsQuotaCache(tid, dir);
    const files = [];
    for (const [name, bytes] of cache.fileBytes.entries()) {
        files.push({ name, bytes });
    }
    return { storageMode: 'opfs', files: files.sort((a, b) => a.name.localeCompare(b.name)) };
}
async function writeScratchFileInternal(threadId, rawName, rawContent) {
    const tid = sanitizeScratchThreadId(threadId);
    const safeName = sanitizeScratchFilename(rawName);
    if (!safeName || safeName === META_FILENAME) {
        throw new Error(`Invalid scratch filename "${rawName}".`);
    }
    const text = truncateUtf8Bytes(String(rawContent ?? ''), MAX_SINGLE_SCRATCH_BYTES);
    const nextBytes = utf8ByteLength(text);
    const { dir } = await getOpfsThreadDir(tid, { create: true, touchMeta: true });
    if (!dir) {
        const { map: mem, created } = getMemoryThreadMap(tid);
        if (created)
            await enforceScratchLruEviction(tid);
        const cache = ensureMemoryQuotaCache(tid, mem);
        const prevBytes = cache.fileBytes.get(safeName);
        const fileExists = prevBytes !== undefined;
        if (!fileExists && cache.fileBytes.size >= SANDBOX_MAX_FILES) {
            throw new Error(`Scratch limit reached (${SANDBOX_MAX_FILES} files max).`);
        }
        const otherBytes = cache.totalBytes - (prevBytes ?? 0);
        if (otherBytes + nextBytes > SANDBOX_MAX_SCRATCH_BYTES) {
            throw new Error(`Scratch byte quota exceeded (${SANDBOX_MAX_SCRATCH_BYTES} bytes max).`);
        }
        mem.set(safeName, text);
        recordQuotaWrite(cache, safeName, nextBytes);
        return { name: safeName, bytes: nextBytes };
    }
    const cache = await ensureOpfsQuotaCache(tid, dir);
    const prevBytes = cache.fileBytes.get(safeName);
    const fileExists = prevBytes !== undefined;
    if (!fileExists && cache.fileBytes.size >= SANDBOX_MAX_FILES) {
        throw new Error(`Scratch limit reached (${SANDBOX_MAX_FILES} files max).`);
    }
    const otherBytes = cache.totalBytes - (prevBytes ?? 0);
    if (otherBytes + nextBytes > SANDBOX_MAX_SCRATCH_BYTES) {
        throw new Error(`Scratch byte quota exceeded (${SANDBOX_MAX_SCRATCH_BYTES} bytes max).`);
    }
    const fh = await dir.getFileHandle(safeName, { create: true });
    const writable = await fh.createWritable();
    await writable.write(text);
    await writable.close();
    recordQuotaWrite(cache, safeName, nextBytes);
    return { name: safeName, bytes: nextBytes };
}
async function readScratchFileInternal(threadId, rawName) {
    const tid = sanitizeScratchThreadId(threadId);
    const safeName = sanitizeScratchFilename(rawName);
    if (!safeName || safeName === META_FILENAME)
        return null;
    const { dir } = await getOpfsThreadDir(tid, { create: false, touchMeta: false });
    if (!dir) {
        const mem = peekMemoryThreadMap(tid);
        return mem && mem.has(safeName) ? (mem.get(safeName) ?? null) : null;
    }
    try {
        const fh = await dir.getFileHandle(safeName, { create: false });
        const file = await fh.getFile();
        return await file.text();
    }
    catch (_err) {
        logSwallowed('sandbox-worker:readScratchFileInternal', _err);
        return null;
    }
}
async function deleteScratchFileInternal(threadId, rawName) {
    const tid = sanitizeScratchThreadId(threadId);
    const safeName = sanitizeScratchFilename(rawName);
    if (!safeName || safeName === META_FILENAME)
        return false;
    const { dir } = await getOpfsThreadDir(tid, { create: false, touchMeta: false });
    if (!dir) {
        const mem = peekMemoryThreadMap(tid);
        if (!mem)
            return false;
        const deleted = mem.delete(safeName);
        if (deleted)
            recordQuotaDelete(tid, 'memory', safeName);
        return deleted;
    }
    try {
        await dir.removeEntry(safeName);
        recordQuotaDelete(tid, 'opfs', safeName);
        return true;
    }
    catch (_err) {
        logSwallowed('sandbox-worker:deleteScratchFileInternal', _err);
        return false;
    }
}
async function resetThreadScratchInternal(threadId) {
    const tid = sanitizeScratchThreadId(threadId);
    memoryScratchStore.delete(tid);
    threadLastUsedMap.delete(tid);
    threadQuotaCache.byThread.delete(tid);
    const scratchRoot = await getOpfsRoot();
    if (scratchRoot) {
        try {
            await scratchRoot.removeEntry(tid, { recursive: true });
        }
        catch (_err) {
            logSwallowed('sandbox-worker:resetThreadScratch:opfsRemove', _err);
        }
    }
    return true;
}
async function enforceScratchLruEviction(activeThreadId) {
    const tid = sanitizeScratchThreadId(activeThreadId);
    const scratchRoot = await getOpfsRoot();
    if (!scratchRoot) {
        const entries = [];
        for (const [k, mem] of memoryScratchStore.entries()) {
            const cache = ensureMemoryQuotaCache(k, mem);
            entries.push({ threadId: k, lastUsedMs: threadLastUsedMap.get(k) || 0, bytes: cache.totalBytes });
        }
        const victims = planOpfsScratchEviction(entries, {
            activeThreadId: tid,
            maxThreads: SANDBOX_MAX_THREAD_DIRS,
            maxTotalBytes: SANDBOX_MAX_SCRATCH_BYTES,
        });
        for (const v of victims) {
            memoryScratchStore.delete(v);
            threadLastUsedMap.delete(v);
            threadQuotaCache.byThread.delete(v);
        }
        return;
    }
    try {
        const entries = [];
        for await (const [dirName, dirHandle] of scratchRoot.entries()) {
            if (dirHandle.kind !== 'directory')
                continue;
            let bytes = 0;
            let lastUsedMs = threadLastUsedMap.get(dirName) || 0;
            try {
                for await (const [fName, fHandle] of dirHandle.entries()) {
                    if (fHandle.kind !== 'file')
                        continue;
                    const file = await fHandle.getFile();
                    if (fName === META_FILENAME) {
                        try {
                            const meta = JSON.parse(await file.text());
                            if (meta?.lastUsedMs)
                                lastUsedMs = Number(meta.lastUsedMs);
                        }
                        catch (_err) {
                            logSwallowed('sandbox-worker:evict:parseMeta', _err);
                        }
                    }
                    else {
                        bytes += Number(file.size || 0);
                    }
                }
            }
            catch (_err) {
                logSwallowed('sandbox-worker:evict:scanDir', _err);
            }
            entries.push({ threadId: dirName, lastUsedMs, bytes });
        }
        const victims = planOpfsScratchEviction(entries, {
            activeThreadId: tid,
            maxThreads: SANDBOX_MAX_THREAD_DIRS,
            maxTotalBytes: SANDBOX_MAX_SCRATCH_BYTES,
        });
        for (const v of victims) {
            try {
                await scratchRoot.removeEntry(v, { recursive: true });
            }
            catch (_err) {
                logSwallowed('sandbox-worker:evict:removeDir', _err);
            }
            memoryScratchStore.delete(v);
            threadLastUsedMap.delete(v);
            threadQuotaCache.byThread.delete(v);
        }
    }
    catch (_err) {
        logSwallowed('sandbox-worker:enforceScratchLruEviction', _err);
    }
}
function formatJsVal(v) {
    if (v === undefined)
        return 'undefined';
    if (v === null)
        return 'null';
    if (typeof v === 'string')
        return v;
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint')
        return String(v);
    try {
        return JSON.stringify(v, null, 2);
    }
    catch {
        return String(v);
    }
}
async function runIsolatedJavascript({ runId: _runId, code, threadId, inputFiles = {}, timeoutMs = 8000 }) {
    const tid = sanitizeScratchThreadId(threadId);
    await enforceScratchLruEviction(tid);
    // Seed any inputFiles into thread scratch before execution
    const scratchSnapshot = new Map();
    const existing = await listScratchFilesInternal(tid);
    for (const f of existing.files) {
        const txt = await readScratchFileInternal(tid, f.name);
        if (txt !== null)
            scratchSnapshot.set(f.name, txt);
    }
    const seededInputFiles = new Set();
    for (const [k, v] of Object.entries(inputFiles || {})) {
        const safeName = sanitizeScratchFilename(k);
        if (!safeName)
            continue;
        const val = truncateUtf8Bytes(String(v ?? ''), MAX_SINGLE_SCRATCH_BYTES);
        scratchSnapshot.set(safeName, val);
        await writeScratchFileInternal(tid, safeName, val);
        seededInputFiles.add(safeName);
    }
    const makeOutputBuffer = (maxChars, label) => {
        const lines = [];
        let chars = 0;
        let truncated = false;
        return {
            push(line) {
                if (chars >= maxChars) {
                    truncated = true;
                    return;
                }
                const rem = maxChars - chars;
                const chunk = line.length > rem ? line.slice(0, rem) : line;
                lines.push(chunk);
                chars += chunk.length + 1;
                if (line.length > rem)
                    truncated = true;
            },
            toText() {
                return lines.join('\n') + (truncated ? `\n[${label} truncated]` : '');
            },
        };
    };
    const stdoutBuf = makeOutputBuffer(MAX_CAPTURED_OUTPUT_CHARS, 'stdout');
    const stderrBuf = makeOutputBuffer(MAX_CAPTURED_OUTPUT_CHARS, 'stderr');
    const pushStdout = (line) => stdoutBuf.push(line);
    const pushStderr = (line) => stderrBuf.push(line);
    const dirtyWrites = new Map();
    const deletedFiles = new Set();
    let capturedTable = null;
    let capturedSvg = '';
    const scratchApi = Object.freeze({
        readFile: (name) => {
            const safe = sanitizeScratchFilename(name);
            if (!safe)
                throw new Error(`Invalid filename "${name}".`);
            return scratchSnapshot.has(safe) ? scratchSnapshot.get(safe) : null;
        },
        writeFile: (name, content) => {
            const safe = sanitizeScratchFilename(name);
            if (!safe)
                throw new Error(`Invalid filename "${name}".`);
            const text = truncateUtf8Bytes(String(content ?? ''), MAX_SINGLE_SCRATCH_BYTES);
            scratchSnapshot.set(safe, text);
            deletedFiles.delete(safe);
            dirtyWrites.set(safe, text);
            return utf8ByteLength(text);
        },
        listFiles: () => Array.from(scratchSnapshot.keys()).sort(),
        deleteFile: (name) => {
            const safe = sanitizeScratchFilename(name);
            if (!safe)
                return false;
            scratchSnapshot.delete(safe);
            dirtyWrites.delete(safe);
            deletedFiles.add(safe);
            return true;
        },
    });
    const sandboxConsole = Object.freeze({
        log: (...args) => pushStdout(args.map(formatJsVal).join(' ')),
        info: (...args) => pushStdout(args.map(formatJsVal).join(' ')),
        warn: (...args) => pushStderr(args.map(formatJsVal).join(' ')),
        error: (...args) => pushStderr(args.map(formatJsVal).join(' ')),
        table: (data) => {
            const parsed = parseSandboxTableData(data);
            if (parsed)
                capturedTable = parsed;
            else
                pushStdout(formatJsVal(data));
        },
    });
    const outputTable = (data) => {
        const parsed = parseSandboxTableData(data);
        if (parsed)
            capturedTable = parsed;
        return Boolean(parsed);
    };
    const outputSvg = (markup) => {
        const clean = sanitizeSvgMarkup(markup);
        if (clean)
            capturedSvg = clean;
        return Boolean(clean);
    };
    // Defense-in-depth shadowing of network & host Worker APIs inside user script closure.
    // True isolation and CPU-loop preemption rely on the dedicated Worker + main-thread
    // `worker.terminate()` watchdog in sandbox-client.ts, not parameter shadowing alone.
    const blockedGlobal = (name) => () => {
        throw new SecurityErrorLike(`${name} is disabled inside the browser WASM sandbox.`);
    };
    class SecurityErrorLike extends Error {
        constructor(msg) {
            super(msg);
            this.name = 'SandboxSecurityError';
        }
    }
    const blockedArgs = [
        'console',
        'scratch',
        'outputTable',
        'outputSvg',
        'fetch',
        'XMLHttpRequest',
        'WebSocket',
        'EventSource',
        'importScripts',
        'navigator',
        'indexedDB',
        'caches',
        'BroadcastChannel',
        'postMessage',
        'close',
        'self',
        'globalThis',
        'window',
        'document',
        'localStorage',
        'sessionStorage',
        'Function',
        'Worker',
        'SharedWorker',
        'MessageChannel',
        'Atomics',
        'SharedArrayBuffer',
    ];
    // Auto-return final expression cleanly when user omits explicit return
    const srcTrimmed = String(code || '').replace(/\r\n?/g, '\n').trim();
    const bodyLines = srcTrimmed.split('\n');
    let wrappedBody = `"use strict";\n${srcTrimmed}`;
    if (bodyLines.length > 0 &&
        !/\breturn\b/.test(bodyLines[bodyLines.length - 1])) {
        const lastLine = bodyLines[bodyLines.length - 1].trim().replace(/;+$/, '');
        if (lastLine &&
            !/^(?:const|let|var|if|for|while|switch|try|catch|finally|class|function|\/\/|\/\*|\})/.test(lastLine)) {
            const prefix = bodyLines.slice(0, -1).join('\n');
            wrappedBody = `"use strict";\n${prefix ? `${prefix}\n` : ''}return (${lastLine});`;
        }
    }
    const t0 = performance.now();
    let returnVal;
    let execErr = null;
    const AsyncFn = Object.getPrototypeOf(async function () { }).constructor;
    // Temporarily hide privileged host globals on workerGlobal while user JS executes
    // (safe because workerGlobal.onmessage is strictly serialized via messageQueue).
    // Note: full CPU preemption and hard process isolation rely on the host's worker.terminate() watchdog.
    const hostMaskKeys = [
        'fetch',
        'XMLHttpRequest',
        'WebSocket',
        'EventSource',
        'importScripts',
        'caches',
        'indexedDB',
        'BroadcastChannel',
        'postMessage',
        'close',
        'navigator',
        'eval',
        'Worker',
        'SharedWorker',
        'MessageChannel',
    ];
    const savedDescriptors = new Map();
    const maskHostGlobals = () => {
        for (const key of hostMaskKeys) {
            savedDescriptors.set(key, Object.getOwnPropertyDescriptor(workerGlobal, key));
            try {
                Object.defineProperty(workerGlobal, key, {
                    configurable: true,
                    enumerable: false,
                    writable: true,
                    value: blockedGlobal(key),
                });
            }
            catch (_err) {
                try {
                    workerGlobal[key] = blockedGlobal(key);
                }
                catch (_inner) {
                    logSwallowed('sandbox-worker:maskHostGlobal', _inner);
                }
            }
        }
    };
    const restoreHostGlobals = () => {
        for (const key of hostMaskKeys) {
            const desc = savedDescriptors.get(key);
            try {
                if (desc)
                    Object.defineProperty(workerGlobal, key, desc);
                else
                    delete workerGlobal[key];
            }
            catch (_err) {
                logSwallowed('sandbox-worker:restoreHostGlobal', _err);
            }
        }
    };
    try {
        let fn;
        try {
            fn = new AsyncFn(...blockedArgs, wrappedBody);
        }
        catch {
            fn = new AsyncFn(...blockedArgs, `"use strict";\n${srcTrimmed}`);
        }
        maskHostGlobals();
        const execPromise = fn(sandboxConsole, scratchApi, outputTable, outputSvg, blockedGlobal('fetch'), blockedGlobal('XMLHttpRequest'), blockedGlobal('WebSocket'), blockedGlobal('EventSource'), blockedGlobal('importScripts'), undefined, undefined, undefined, blockedGlobal('BroadcastChannel'), blockedGlobal('postMessage'), blockedGlobal('close'), Object.freeze({ console: sandboxConsole, scratch: scratchApi }), Object.freeze({ console: sandboxConsole, scratch: scratchApi }), undefined, undefined, undefined, undefined, blockedGlobal('Function'), blockedGlobal('Worker'), blockedGlobal('SharedWorker'), blockedGlobal('MessageChannel'), undefined, undefined);
        const guardMs = clampSandboxTimeout(timeoutMs);
        let raceTimerId;
        try {
            returnVal = await Promise.race([
                execPromise,
                new Promise((_, reject) => {
                    raceTimerId = setTimeout(() => reject(new Error(`Execution timed out after ${guardMs}ms`)), guardMs);
                }),
            ]);
        }
        finally {
            if (raceTimerId !== undefined)
                clearTimeout(raceTimerId);
            restoreHostGlobals();
        }
    }
    catch (err) {
        restoreHostGlobals();
        execErr = err;
    }
    // Persist scratch writes/deletes back to OPFS/memory
    for (const name of deletedFiles) {
        try {
            await deleteScratchFileInternal(tid, name);
        }
        catch (_err) {
            logSwallowed('sandbox-worker:deleteScratch', _err);
        }
    }
    const filesCreatedSet = new Set();
    for (const [name, text] of dirtyWrites.entries()) {
        try {
            await writeScratchFileInternal(tid, name, text);
            filesCreatedSet.add(name);
        }
        catch (err) {
            logSwallowed('sandbox-worker:writeScratch', err);
            pushStderr(`Failed to persist "${name}": ${err instanceof Error ? err.message : String(err || 'write error')}`);
        }
    }
    for (const safe of seededInputFiles) {
        if (!deletedFiles.has(safe))
            filesCreatedSet.add(safe);
    }
    const filesCreated = Array.from(filesCreatedSet);
    const durationMs = Math.max(1, Math.round(performance.now() - t0));
    if (!capturedTable && returnVal !== undefined) {
        const maybeTable = parseSandboxTableData(returnVal);
        if (maybeTable)
            capturedTable = maybeTable;
    }
    if (!capturedSvg && typeof returnVal === 'string' && /<svg[\s>]/i.test(returnVal)) {
        capturedSvg = sanitizeSvgMarkup(returnVal);
    }
    const returnStr = returnVal === undefined ? '' : formatJsVal(returnVal);
    const stdoutText = stdoutBuf.toText();
    const baseStderr = stderrBuf.toText();
    return {
        ok: !execErr,
        language: 'javascript',
        stdout: stdoutText,
        stderr: execErr ? `${baseStderr}${baseStderr ? '\n' : ''}${execErr.stack || execErr.message || String(execErr)}` : baseStderr,
        returnValue: returnStr,
        tableData: capturedTable,
        svgOutput: capturedSvg,
        filesCreated,
        durationMs,
        ...(execErr ? { error: String(execErr.message || 'JavaScript execution failed') } : {}),
    };
}
async function cachedPyodideFetch(input, init) {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = req.url || String(input);
    if (url.startsWith(PYODIDE_INDEX_URL) && workerGlobal.caches) {
        try {
            const cache = await workerGlobal.caches.open(SANDBOX_CACHE_NAME);
            const hit = await cache.match(req);
            if (hit)
                return hit;
            const net = await fetch(req);
            if (net && net.ok) {
                try {
                    await cache.put(req, net.clone());
                }
                catch (_err) {
                    logSwallowed('sandbox-worker:cachedPyodideFetch:cachePut', _err);
                }
            }
            return net;
        }
        catch (_err) {
            logSwallowed('sandbox-worker:cachedPyodideFetch:cacheOpen', _err);
        }
    }
    return fetch(input, init);
}
async function ensurePyodideLoaded(runId) {
    if (pyodideInstance)
        return pyodideInstance;
    if (pyodideLoadPromise)
        return pyodideLoadPromise;
    postStatus(runId, 'loading_python', 'Loading Python runtime (first run only)...');
    pyodideLoadPromise = (async () => {
        const origFetch = workerGlobal.fetch;
        workerGlobal.fetch = cachedPyodideFetch;
        try {
            const mod = await import(/* @vite-ignore */ PYODIDE_MODULE_URL);
            const py = await mod.loadPyodide({
                indexURL: PYODIDE_INDEX_URL,
                fullStdLib: false,
            });
            // Disable network/micropip/host-escape modules inside Python execution context
            await py.runPythonAsync(`
import sys, types
for _blocked_mod in (
    "micropip", "urllib.request", "http.client", "socket", "ftplib", "smtplib",
    "pyodide.http", "xmlrpc", "xmlrpc.client", "ssl", "webbrowser", "ctypes", "subprocess", "multiprocessing"
):
    _m = types.ModuleType(_blocked_mod)
    def _deny(*a, _name=_blocked_mod, **kw):
        raise PermissionError(f"Module '{_name}' is disabled in browser WASM sandbox")
    _m.__getattr__ = lambda attr, _name=_blocked_mod: _deny
    sys.modules[_blocked_mod] = _m
import os
os.makedirs("/scratch", exist_ok=True)
os.chdir("/scratch")
`);
            pyodideInstance = py;
            return py;
        }
        finally {
            workerGlobal.fetch = origFetch;
            pyodideLoadPromise = null;
        }
    })();
    return pyodideLoadPromise;
}
async function runIsolatedPython({ runId, code, threadId, inputFiles = {} }) {
    const tid = sanitizeScratchThreadId(threadId);
    await enforceScratchLruEviction(tid);
    let py;
    try {
        py = await ensurePyodideLoaded(runId);
    }
    catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err || '');
        return {
            ok: false,
            language: 'python',
            stdout: '',
            stderr: `Unable to load Python WASM runtime (${errMsg || 'offline or CDN unreachable'}). JavaScript sandbox runs offline immediately.`,
            returnValue: '',
            tableData: null,
            svgOutput: '',
            filesCreated: [],
            durationMs: 0,
            error: `Python runtime unavailable: ${errMsg || 'network unreachable'}`,
        };
    }
    // Mount thread scratch files into MEMFS /scratch
    try {
        py.FS.mkdirTree('/scratch');
    }
    catch (_err) {
        logSwallowed('sandbox-worker:pyInitScratch:mkdir', _err);
    }
    try {
        for (const entry of py.FS.readdir('/scratch')) {
            if (entry === '.' || entry === '..')
                continue;
            try {
                py.FS.unlink(`/scratch/${entry}`);
            }
            catch (_err) {
                logSwallowed('sandbox-worker:pyInitScratch:unlink', _err);
            }
        }
    }
    catch (_err) {
        logSwallowed('sandbox-worker:pyInitScratch:readdir', _err);
    }
    const filesCreatedSet = new Set();
    const preExecStats = new Map();
    const existing = await listScratchFilesInternal(tid);
    for (const f of existing.files) {
        const txt = await readScratchFileInternal(tid, f.name);
        if (txt !== null) {
            py.FS.writeFile(`/scratch/${f.name}`, txt, { encoding: 'utf8' });
            try {
                const st = py.FS.stat(`/scratch/${f.name}`);
                preExecStats.set(f.name, `${st.size}:${st.mtime}`);
            }
            catch (_err) {
                logSwallowed('sandbox-worker:pyPreStat', _err);
            }
        }
    }
    for (const [k, v] of Object.entries(inputFiles || {})) {
        const safeName = sanitizeScratchFilename(k);
        if (!safeName)
            continue;
        const text = truncateUtf8Bytes(String(v ?? ''), MAX_SINGLE_SCRATCH_BYTES);
        py.FS.writeFile(`/scratch/${safeName}`, text, { encoding: 'utf8' });
        await writeScratchFileInternal(tid, safeName, text);
        filesCreatedSet.add(safeName);
        try {
            const st = py.FS.stat(`/scratch/${safeName}`);
            preExecStats.set(safeName, `${st.size}:${st.mtime}`);
        }
        catch (_err) {
            logSwallowed('sandbox-worker:pyInputStat', _err);
        }
    }
    const t0 = performance.now();
    py.globals.set('__aikb_user_code__', String(code || ''));
    const runnerScript = `
import io, os, sys, ast, json, traceback
os.chdir("/scratch")
_buf_out = io.StringIO()
_buf_err = io.StringIO()
_orig_out, _orig_err = sys.stdout, sys.stderr
sys.stdout, sys.stderr = _buf_out, _buf_err
__aikb_table_out__ = None
__aikb_svg_out__ = ""
__aikb_ret_val__ = None
__aikb_err_msg__ = ""

def aikb_table(rows):
    global __aikb_table_out__
    try:
        __aikb_table_out__ = json.dumps(rows, default=str)
    except Exception:
        __aikb_table_out__ = None

def aikb_svg(svg_text):
    global __aikb_svg_out__
    __aikb_svg_out__ = str(svg_text or "")

import builtins as _builtins
_orig_import = _builtins.__import__
_blocked_prefixes = (
    "js", "pyodide", "pyodide_js", "micropip", "urllib.request", "http.client",
    "socket", "ftplib", "smtplib", "xmlrpc", "ssl", "webbrowser", "ctypes", "subprocess", "multiprocessing"
)

def _safe_import(name, globals=None, locals=None, fromlist=(), level=0):
    _mod = str(name or "")
    for _pfx in _blocked_prefixes:
        if _mod == _pfx or _mod.startswith(_pfx + "."):
            raise PermissionError(f"Module '{_mod}' is disabled in browser WASM sandbox")
    return _orig_import(name, globals, locals, fromlist, level)

_safe_builtins = dict(vars(_builtins))
_safe_builtins["__import__"] = _safe_import

_ns = {
    "__name__": "__main__",
    "__builtins__": _safe_builtins,
    "aikb_table": aikb_table,
    "aikb_svg": aikb_svg,
}

try:
    _builtins.__import__ = _safe_import
    _tree = ast.parse(__aikb_user_code__, mode="exec")
    if _tree.body and isinstance(_tree.body[-1], ast.Expr):
        _last_expr = ast.Expression(body=_tree.body.pop().value)
        if _tree.body:
            exec(compile(_tree, "<sandbox>", "exec"), _ns)
        __aikb_ret_val__ = eval(compile(_last_expr, "<sandbox>", "eval"), _ns)
    else:
        exec(compile(_tree, "<sandbox>", "exec"), _ns)
except Exception:
    __aikb_err_msg__ = traceback.format_exc()
finally:
    _builtins.__import__ = _orig_import
    sys.stdout, sys.stderr = _orig_out, _orig_err

json.dumps({
    "stdout": _buf_out.getvalue()[:256000] + ("\\n[stdout truncated]" if len(_buf_out.getvalue()) > 256000 else ""),
    "stderr": ((_buf_err.getvalue() + ("\\n" + __aikb_err_msg__ if __aikb_err_msg__ else "")).strip())[:256000],
    "returnValue": "" if __aikb_ret_val__ is None else repr(__aikb_ret_val__),
    "tableRaw": __aikb_table_out__,
    "svgRaw": __aikb_svg_out__,
    "hasError": bool(__aikb_err_msg__),
})
`;
    let payload = { stdout: '', stderr: '', returnValue: '', tableRaw: null, svgRaw: '', hasError: false };
    try {
        const rawJson = await py.runPythonAsync(runnerScript);
        payload = JSON.parse(rawJson);
    }
    catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err || 'Python execution error');
        payload = {
            stdout: '',
            stderr: errMsg,
            returnValue: '',
            tableRaw: null,
            svgRaw: '',
            hasError: true,
        };
    }
    finally {
        try {
            py.globals.delete('__aikb_user_code__');
        }
        catch (_err) {
            logSwallowed('sandbox-worker:deleteUserCode', _err);
        }
    }
    // Flush only newly created or modified files in /scratch back to OPFS
    const skippedBinaryNotes = [];
    try {
        const entries = py.FS.readdir('/scratch');
        for (const entry of entries) {
            if (entry === '.' || entry === '..')
                continue;
            const safeName = sanitizeScratchFilename(entry);
            if (!safeName)
                continue;
            try {
                const stat = py.FS.stat(`/scratch/${entry}`);
                if (!py.FS.isFile(stat.mode))
                    continue;
                const sig = `${stat.size}:${stat.mtime}`;
                if (preExecStats.get(safeName) === sig)
                    continue;
                const content = py.FS.readFile(`/scratch/${entry}`, { encoding: 'utf8' });
                await writeScratchFileInternal(tid, safeName, content);
                filesCreatedSet.add(safeName);
            }
            catch (_err) {
                logSwallowed('sandbox-worker:pyFlushScratch', _err);
                skippedBinaryNotes.push(`Skipped persisting "${safeName}" (binary or unreadable UTF-8 output).`);
            }
        }
    }
    catch (_err) {
        logSwallowed('sandbox-worker:pyReadScratchDir', _err);
    }
    const filesCreated = Array.from(filesCreatedSet);
    const durationMs = Math.max(1, Math.round(performance.now() - t0));
    const tableData = parseSandboxTableData(payload.tableRaw) ||
        parseSandboxTableData(payload.returnValue) ||
        parseSandboxTableData(payload.stdout);
    const svgOutput = sanitizeSvgMarkup(payload.svgRaw || (typeof payload.returnValue === 'string' && /<svg[\s>]/i.test(payload.returnValue) ? payload.returnValue : ''));
    const combinedStderr = [payload.stderr || '', ...skippedBinaryNotes].filter(Boolean).join('\n');
    return {
        ok: !payload.hasError,
        language: 'python',
        stdout: payload.stdout || '',
        stderr: combinedStderr,
        returnValue: payload.returnValue || '',
        tableData,
        svgOutput,
        filesCreated,
        durationMs,
        ...(payload.hasError ? { error: 'Python script raised an exception.' } : {}),
    };
}
let messageQueue = Promise.resolve();
async function handleWorkerMessage(event) {
    const msg = event?.data || {};
    const { type, runId = '' } = msg;
    try {
        if (type === 'exec') {
            const lang = msg.language === 'javascript' ? 'javascript' : 'python';
            postStatus(runId, 'running', lang === 'python' ? 'Running Python (WASM)...' : 'Running JavaScript (Worker)...');
            const result = lang === 'javascript'
                ? await runIsolatedJavascript(msg)
                : await runIsolatedPython(msg);
            const scratch = await listScratchFilesInternal(msg.threadId);
            origPostMessage({ type: 'result', runId, result, scratch });
            return;
        }
        if (type === 'list_scratch') {
            const scratch = await listScratchFilesInternal(msg.threadId);
            origPostMessage({ type: 'scratch_list', runId, scratch });
            return;
        }
        if (type === 'reset_scratch') {
            await resetThreadScratchInternal(msg.threadId);
            const scratch = await listScratchFilesInternal(msg.threadId);
            origPostMessage({ type: 'scratch_list', runId, scratch });
            return;
        }
        if (type === 'remove_threads') {
            const rawIds = Array.isArray(msg.threadIds) ? msg.threadIds : [];
            const ids = rawIds.slice(0, 100);
            const truncated = rawIds.length > 100;
            for (const id of ids) {
                await resetThreadScratchInternal(id);
            }
            origPostMessage({ type: 'threads_removed', runId, count: ids.length, truncated, remaining: Math.max(0, rawIds.length - ids.length) });
            return;
        }
        if (type === 'write_scratch_file') {
            await writeScratchFileInternal(msg.threadId, msg.filename, msg.content);
            const scratch = await listScratchFilesInternal(msg.threadId);
            origPostMessage({ type: 'scratch_list', runId, scratch });
            return;
        }
        if (type === 'read_scratch_file') {
            const content = await readScratchFileInternal(msg.threadId, msg.filename);
            origPostMessage({ type: 'scratch_file', runId, filename: msg.filename, content });
            return;
        }
    }
    catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err || 'Sandbox worker error');
        origPostMessage({
            type: 'result',
            runId,
            result: {
                ok: false,
                language: msg.language || 'python',
                stdout: '',
                stderr: errMsg,
                returnValue: '',
                durationMs: 0,
                error: errMsg,
            },
        });
    }
}
workerGlobal.onmessage = (event) => {
    messageQueue = messageQueue
        .then(() => handleWorkerMessage(event))
        .catch((err) => {
        logSwallowed('sandbox-worker:messageQueue', err);
    });
};
//# sourceMappingURL=sandbox-worker.js.map