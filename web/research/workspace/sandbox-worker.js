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
let pyodideInstance = null;
let pyodideLoadPromise = null;
const memoryScratchStore = new Map();
const threadLastUsedMap = new Map();
function postStatus(runId, stage, message) {
    try {
        workerGlobal.postMessage({ type: 'status', runId, stage, message });
    }
    catch (_err) {
        logSwallowed('sandbox-worker:L38', _err);
    }
}
function getMemoryThreadMap(threadId) {
    const tid = sanitizeScratchThreadId(threadId);
    if (!memoryScratchStore.has(tid)) {
        memoryScratchStore.set(tid, new Map());
    }
    threadLastUsedMap.set(tid, Date.now());
    return memoryScratchStore.get(tid);
}
async function getOpfsRoot() {
    try {
        if (!workerGlobal.navigator?.storage?.getDirectory)
            return null;
        const root = await workerGlobal.navigator.storage.getDirectory();
        return await root.getDirectoryHandle(SCRATCH_ROOT_DIR, { create: true });
    }
    catch (_err) {
        logSwallowed('sandbox-worker:L55', _err);
        return null;
    }
}
async function getOpfsThreadDir(threadId, { create = true } = {}) {
    const tid = sanitizeScratchThreadId(threadId);
    const scratchRoot = await getOpfsRoot();
    if (!scratchRoot)
        return { scratchRoot: null, dir: null, threadId: tid };
    try {
        const dir = await scratchRoot.getDirectoryHandle(tid, { create });
        threadLastUsedMap.set(tid, Date.now());
        try {
            const fh = await dir.getFileHandle(META_FILENAME, { create: true });
            const w = await fh.createWritable();
            await w.write(JSON.stringify({ threadId: tid, lastUsedMs: Date.now() }));
            await w.close();
        }
        catch (_err) {
            logSwallowed('sandbox-worker:L72', _err);
        }
        return { scratchRoot, dir, threadId: tid };
    }
    catch {
        return { scratchRoot, dir: null, threadId: tid };
    }
}
async function listScratchFilesInternal(threadId) {
    const tid = sanitizeScratchThreadId(threadId);
    const { scratchRoot, dir } = await getOpfsThreadDir(tid, { create: false });
    if (!scratchRoot) {
        const mem = getMemoryThreadMap(tid);
        const out = [];
        for (const [name, content] of mem.entries()) {
            out.push({ name, bytes: new TextEncoder().encode(String(content)).byteLength });
        }
        return { storageMode: 'memory', files: out.sort((a, b) => a.name.localeCompare(b.name)) };
    }
    if (!dir) {
        return { storageMode: 'opfs', files: [] };
    }
    const files = [];
    for await (const [name, handle] of dir.entries()) {
        if (name === META_FILENAME || handle.kind !== 'file')
            continue;
        try {
            const file = await handle.getFile();
            files.push({ name, bytes: Number(file.size || 0) });
        }
        catch {
            files.push({ name, bytes: 0 });
        }
    }
    return { storageMode: 'opfs', files: files.sort((a, b) => a.name.localeCompare(b.name)) };
}
async function writeScratchFileInternal(threadId, rawName, rawContent) {
    const tid = sanitizeScratchThreadId(threadId);
    const safeName = sanitizeScratchFilename(rawName);
    if (!safeName || safeName === META_FILENAME) {
        throw new Error(`Invalid scratch filename "${rawName}".`);
    }
    const text = String(rawContent ?? '').slice(0, 2_000_000);
    const { dir } = await getOpfsThreadDir(tid, { create: true });
    if (!dir) {
        const mem = getMemoryThreadMap(tid);
        if (!mem.has(safeName) && mem.size >= SANDBOX_MAX_FILES) {
            throw new Error(`Scratch limit reached (${SANDBOX_MAX_FILES} files max).`);
        }
        mem.set(safeName, text);
        return { name: safeName, bytes: new TextEncoder().encode(text).byteLength };
    }
    const fh = await dir.getFileHandle(safeName, { create: true });
    const writable = await fh.createWritable();
    await writable.write(text);
    await writable.close();
    return { name: safeName, bytes: new TextEncoder().encode(text).byteLength };
}
async function readScratchFileInternal(threadId, rawName) {
    const tid = sanitizeScratchThreadId(threadId);
    const safeName = sanitizeScratchFilename(rawName);
    if (!safeName || safeName === META_FILENAME)
        return null;
    const { dir } = await getOpfsThreadDir(tid, { create: false });
    if (!dir) {
        const mem = getMemoryThreadMap(tid);
        return mem.has(safeName) ? (mem.get(safeName) ?? null) : null;
    }
    try {
        const fh = await dir.getFileHandle(safeName, { create: false });
        const file = await fh.getFile();
        return await file.text();
    }
    catch (_err) {
        logSwallowed('sandbox-worker:L142', _err);
        return null;
    }
}
async function deleteScratchFileInternal(threadId, rawName) {
    const tid = sanitizeScratchThreadId(threadId);
    const safeName = sanitizeScratchFilename(rawName);
    if (!safeName || safeName === META_FILENAME)
        return false;
    const { dir } = await getOpfsThreadDir(tid, { create: false });
    if (!dir) {
        return getMemoryThreadMap(tid).delete(safeName);
    }
    try {
        await dir.removeEntry(safeName);
        return true;
    }
    catch (_err) {
        logSwallowed('sandbox-worker:L158', _err);
        return false;
    }
}
async function resetThreadScratchInternal(threadId) {
    const tid = sanitizeScratchThreadId(threadId);
    memoryScratchStore.delete(tid);
    threadLastUsedMap.delete(tid);
    const scratchRoot = await getOpfsRoot();
    if (scratchRoot) {
        try {
            await scratchRoot.removeEntry(tid, { recursive: true });
        }
        catch (_err) {
            logSwallowed('sandbox-worker:L171', _err);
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
            let bytes = 0;
            for (const v of mem.values())
                bytes += String(v || '').length;
            entries.push({ threadId: k, lastUsedMs: threadLastUsedMap.get(k) || 0, bytes });
        }
        const victims = planOpfsScratchEviction(entries, {
            activeThreadId: tid,
            maxThreads: SANDBOX_MAX_THREAD_DIRS,
            maxTotalBytes: SANDBOX_MAX_SCRATCH_BYTES,
        });
        for (const v of victims) {
            memoryScratchStore.delete(v);
            threadLastUsedMap.delete(v);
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
                            logSwallowed('sandbox-worker:L212', _err);
                        }
                    }
                    else {
                        bytes += Number(file.size || 0);
                    }
                }
            }
            catch (_err) {
                logSwallowed('sandbox-worker:L217', _err);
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
                logSwallowed('sandbox-worker:L228', _err);
            }
            memoryScratchStore.delete(v);
            threadLastUsedMap.delete(v);
        }
    }
    catch (_err) {
        logSwallowed('sandbox-worker:L232', _err);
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
    for (const [k, v] of Object.entries(inputFiles || {})) {
        const safeName = sanitizeScratchFilename(k);
        if (!safeName)
            continue;
        const val = String(v ?? '');
        scratchSnapshot.set(safeName, val);
        await writeScratchFileInternal(tid, safeName, val);
    }
    const stdoutLines = [];
    const stderrLines = [];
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
            const text = String(content ?? '').slice(0, 2_000_000);
            scratchSnapshot.set(safe, text);
            deletedFiles.delete(safe);
            dirtyWrites.set(safe, text);
            return text.length;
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
        log: (...args) => stdoutLines.push(args.map(formatJsVal).join(' ')),
        info: (...args) => stdoutLines.push(args.map(formatJsVal).join(' ')),
        warn: (...args) => stderrLines.push(args.map(formatJsVal).join(' ')),
        error: (...args) => stderrLines.push(args.map(formatJsVal).join(' ')),
        table: (data) => {
            const parsed = parseSandboxTableData(data);
            if (parsed)
                capturedTable = parsed;
            else
                stdoutLines.push(formatJsVal(data));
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
    // Shadow network & host Worker APIs inside user script closure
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
    ];
    // Auto-return final expression cleanly when user omits explicit return
    const srcTrimmed = String(code || '').trim();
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
    try {
        let fn;
        try {
            fn = new AsyncFn(...blockedArgs, wrappedBody);
        }
        catch {
            fn = new AsyncFn(...blockedArgs, `"use strict";\n${srcTrimmed}`);
        }
        const execPromise = fn(sandboxConsole, scratchApi, outputTable, outputSvg, blockedGlobal('fetch'), blockedGlobal('XMLHttpRequest'), blockedGlobal('WebSocket'), blockedGlobal('EventSource'), blockedGlobal('importScripts'), undefined, undefined, undefined, blockedGlobal('BroadcastChannel'), blockedGlobal('postMessage'), blockedGlobal('close'), Object.freeze({ console: sandboxConsole, scratch: scratchApi }), Object.freeze({ console: sandboxConsole, scratch: scratchApi }), undefined, undefined, undefined, undefined);
        const guardMs = clampSandboxTimeout(timeoutMs);
        returnVal = await Promise.race([
            execPromise,
            new Promise((_, reject) => setTimeout(() => reject(new Error(`Execution timed out after ${guardMs}ms`)), guardMs)),
        ]);
    }
    catch (err) {
        execErr = err;
    }
    // Persist scratch writes/deletes back to OPFS/memory
    for (const name of deletedFiles) {
        await deleteScratchFileInternal(tid, name);
    }
    const filesCreated = [];
    for (const [name, text] of dirtyWrites.entries()) {
        await writeScratchFileInternal(tid, name, text);
        filesCreated.push(name);
    }
    for (const name of Object.keys(inputFiles || {})) {
        const safe = sanitizeScratchFilename(name);
        if (safe && !filesCreated.includes(safe))
            filesCreated.push(safe);
    }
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
    return {
        ok: !execErr,
        language: 'javascript',
        stdout: stdoutLines.join('\n'),
        stderr: execErr ? `${stderrLines.join('\n')}${stderrLines.length ? '\n' : ''}${execErr.stack || execErr.message || String(execErr)}` : stderrLines.join('\n'),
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
                    logSwallowed('sandbox-worker:L471', _err);
                }
            }
            return net;
        }
        catch (_err) {
            logSwallowed('sandbox-worker:L474', _err);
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
            // Disable network/micropip modules inside Python execution context
            await py.runPythonAsync(`
import sys, types
for _blocked_mod in ("micropip", "urllib.request", "http.client", "socket", "ftplib", "smtplib", "pyodide.http"):
    _m = types.ModuleType(_blocked_mod)
    def _deny(*a, _name=_blocked_mod, **kw):
        raise PermissionError(f"Network module '{_name}' is disabled in browser WASM sandbox")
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
        logSwallowed('sandbox-worker:L542', _err);
    }
    try {
        for (const entry of py.FS.readdir('/scratch')) {
            if (entry === '.' || entry === '..')
                continue;
            try {
                py.FS.unlink(`/scratch/${entry}`);
            }
            catch (_err) {
                logSwallowed('sandbox-worker:L548', _err);
            }
        }
    }
    catch (_err) {
        logSwallowed('sandbox-worker:L550', _err);
    }
    const existing = await listScratchFilesInternal(tid);
    for (const f of existing.files) {
        const txt = await readScratchFileInternal(tid, f.name);
        if (txt !== null) {
            py.FS.writeFile(`/scratch/${f.name}`, txt, { encoding: 'utf8' });
        }
    }
    const filesCreated = [];
    for (const [k, v] of Object.entries(inputFiles || {})) {
        const safeName = sanitizeScratchFilename(k);
        if (!safeName)
            continue;
        const text = String(v ?? '');
        py.FS.writeFile(`/scratch/${safeName}`, text, { encoding: 'utf8' });
        await writeScratchFileInternal(tid, safeName, text);
        filesCreated.push(safeName);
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

_ns = {
    "__name__": "__main__",
    "aikb_table": aikb_table,
    "aikb_svg": aikb_svg,
}

try:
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
    sys.stdout, sys.stderr = _orig_out, _orig_err

json.dumps({
    "stdout": _buf_out.getvalue(),
    "stderr": (_buf_err.getvalue() + ("\\n" + __aikb_err_msg__ if __aikb_err_msg__ else "")).strip(),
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
    // Flush modified/created files in /scratch back to OPFS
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
                if (py.FS.isFile(stat.mode)) {
                    const content = py.FS.readFile(`/scratch/${entry}`, { encoding: 'utf8' });
                    await writeScratchFileInternal(tid, safeName, content);
                    if (!filesCreated.includes(safeName))
                        filesCreated.push(safeName);
                }
            }
            catch (_err) {
                logSwallowed('sandbox-worker:L654', _err);
            }
        }
    }
    catch (_err) {
        logSwallowed('sandbox-worker:L656', _err);
    }
    const durationMs = Math.max(1, Math.round(performance.now() - t0));
    const tableData = parseSandboxTableData(payload.tableRaw) ||
        parseSandboxTableData(payload.returnValue) ||
        parseSandboxTableData(payload.stdout);
    const svgOutput = sanitizeSvgMarkup(payload.svgRaw || (typeof payload.returnValue === 'string' && /<svg[\s>]/i.test(payload.returnValue) ? payload.returnValue : ''));
    return {
        ok: !payload.hasError,
        language: 'python',
        stdout: payload.stdout || '',
        stderr: payload.stderr || '',
        returnValue: payload.returnValue || '',
        tableData,
        svgOutput,
        filesCreated,
        durationMs,
        ...(payload.hasError ? { error: 'Python script raised an exception.' } : {}),
    };
}
workerGlobal.onmessage = async (event) => {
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
            workerGlobal.postMessage({ type: 'result', runId, result, scratch });
            return;
        }
        if (type === 'list_scratch') {
            const scratch = await listScratchFilesInternal(msg.threadId);
            workerGlobal.postMessage({ type: 'scratch_list', runId, scratch });
            return;
        }
        if (type === 'reset_scratch') {
            await resetThreadScratchInternal(msg.threadId);
            const scratch = await listScratchFilesInternal(msg.threadId);
            workerGlobal.postMessage({ type: 'scratch_list', runId, scratch });
            return;
        }
        if (type === 'remove_threads') {
            const ids = Array.isArray(msg.threadIds) ? msg.threadIds : [];
            for (const id of ids) {
                await resetThreadScratchInternal(id);
            }
            workerGlobal.postMessage({ type: 'threads_removed', runId, count: ids.length });
            return;
        }
        if (type === 'write_scratch_file') {
            await writeScratchFileInternal(msg.threadId, msg.filename, msg.content);
            const scratch = await listScratchFilesInternal(msg.threadId);
            workerGlobal.postMessage({ type: 'scratch_list', runId, scratch });
            return;
        }
        if (type === 'read_scratch_file') {
            const content = await readScratchFileInternal(msg.threadId, msg.filename);
            workerGlobal.postMessage({ type: 'scratch_file', runId, filename: msg.filename, content });
            return;
        }
    }
    catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err || 'Sandbox worker error');
        workerGlobal.postMessage({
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
};
//# sourceMappingURL=sandbox-worker.js.map