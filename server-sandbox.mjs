/**
 * Server-side Persistent Cloud Workspace SandboxRuntime (Express backend).
 * Implements isolated subprocess execution (Python 3 & Node.js + allowlisted CLI utils),
 * strict workspace confinement (path + symlink guards), stripped subprocess env,
 * warm-lease tracking, and portable JSON snapshots for hibernation & R2/Vault sync.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  VM_EXEC_ALLOWED_COMMANDS,
  clampSandboxTimeout,
  normalizeSandboxLanguage,
  normalizeWorkspaceRelPath,
  sanitizeScratchFilename,
  sanitizeScratchThreadId,
  sanitizeSandboxResult,
  validateSandboxArgs,
  validateVmToolArgs,
} from './web/lib/sandbox-core.mjs';

const TABLE_SENTINEL = '__AIKB_TABLE_JSON__:';
const DEFAULT_WORKSPACE_ID = 'default';
const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const MAX_FILE_READ_BYTES = 400_000;
const DEFAULT_IDLE_TTL_MS = 10 * 60 * 1000;

export function normalizeWorkspaceId(raw = '') {
  const clean = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return clean || DEFAULT_WORKSPACE_ID;
}

function buildSanitizedEnv(wsRootReal, proxyEnv = null) {
  const tmpDir = path.join(wsRootReal, '.tmp');
  try {
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
  } catch {}
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: wsRootReal,
    TMPDIR: tmpDir,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    PYTHONNOUSERSITE: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    NODE_NO_WARNINGS: '1',
    ...(proxyEnv && typeof proxyEnv === 'object' ? proxyEnv : {}),
  };
}

const RESTRICTED_BROWSER_PROFILE_PATTERNS = [
  /\/var\/lib\/browser-profiles/i,
  /aikb-browser-profiles/i,
  /browser-profiles/i,
  /user-data-dir/i,
];

export function isRestrictedBrowserProfileArg(rawArg = '') {
  const str = String(rawArg || '').trim();
  if (!str) return false;
  const envProfiles = String(process.env.AIKB_BROWSER_PROFILES_DIR || '').trim();
  if (envProfiles && str.includes(envProfiles)) return true;
  return RESTRICTED_BROWSER_PROFILE_PATTERNS.some(re => re.test(str));
}

function listFilesRecursive(baseReal, currentDir = baseReal, relPrefix = '', out = [], limit = 200) {
  if (out.length >= limit) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (out.length >= limit) break;
    if (ent.name.startsWith('.')) continue;
    const full = path.join(currentDir, ent.name);
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) {
      listFilesRecursive(baseReal, full, rel, out, limit);
    } else if (ent.isFile()) {
      try {
        const st = fs.statSync(full);
        out.push({
          path: rel,
          bytes: st.size,
          updatedAt: new Date(st.mtimeMs).toISOString(),
          mtimeMs: Math.round(st.mtimeMs),
        });
      } catch {}
    }
  }
  return out;
}

function runSubprocess({ command, args, cwd, env, timeoutMs }) {
  return new Promise(resolve => {
    const t0 = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const killTimer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {}
    }, timeoutMs);

    child.stdout?.on('data', chunk => {
      if (stdout.length < 24_000) {
        stdout += chunk.toString('utf8').slice(0, 24_000 - stdout.length);
      }
    });

    child.stderr?.on('data', chunk => {
      if (stderr.length < 12_000) {
        stderr += chunk.toString('utf8').slice(0, 12_000 - stderr.length);
      }
    });

    child.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve({
        ok: false,
        exitCode: -1,
        stdout,
        stderr: stderr || String(err?.message || 'Failed to launch process'),
        durationMs: Date.now() - t0,
        timedOut,
      });
    });

    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve({
        ok: !timedOut && code === 0,
        exitCode: typeof code === 'number' ? code : -1,
        stdout,
        stderr: timedOut ? `${stderr}\nProcess timed out after ${timeoutMs}ms`.trim() : stderr,
        durationMs: Date.now() - t0,
        timedOut,
      });
    });
  });
}

function extractTableMarkers(rawStdout = '') {
  const lines = String(rawStdout || '').split(/\r?\n/);
  const kept = [];
  let tableData = null;
  for (const line of lines) {
    if (line.startsWith(TABLE_SENTINEL)) {
      try {
        tableData = JSON.parse(line.slice(TABLE_SENTINEL.length));
      } catch {}
    } else {
      kept.push(line);
    }
  }
  return { cleanStdout: kept.join('\n').trimEnd(), tableData };
}

export function createExpressSandboxRuntime({
  baseDir = path.join(process.cwd(), '.data', 'workspaces'),
  snapshotsDir = path.join(process.cwd(), '.data', 'workspace-snapshots'),
  idleTtlMs = DEFAULT_IDLE_TTL_MS,
  pythonBin = process.env.AIKB_PYTHON_BIN || 'python3',
  nodeBin = process.execPath || 'node',
  getProxyEnv = null,
} = {}) {
  const leases = new Map();

  fs.mkdirSync(baseDir, { recursive: true });
  fs.mkdirSync(snapshotsDir, { recursive: true });

  const resolveWorkspaceRoot = workspaceId => {
    const id = normalizeWorkspaceId(workspaceId);
    const target = path.resolve(baseDir, id);
    const baseReal = fs.realpathSync(baseDir);
    if (target !== baseReal && !target.startsWith(baseReal + path.sep)) {
      throw new Error('Workspace path escapes base directory.');
    }
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true });
    }
    const targetReal = fs.realpathSync(target);
    if (!targetReal.startsWith(baseReal + path.sep)) {
      throw new Error('Workspace realpath escapes base directory.');
    }
    for (const sub of ['artifacts', path.join('handoff', 'downloads'), path.join('handoff', 'uploads')]) {
      const subDir = path.join(targetReal, sub);
      if (!fs.existsSync(subDir)) {
        fs.mkdirSync(subDir, { recursive: true });
      }
    }
    return { id, rootReal: targetReal };
  };

  const getHandoffDirs = (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    return {
      workspaceId: id,
      downloadsDir: path.join(rootReal, 'handoff', 'downloads'),
      uploadsDir: path.join(rootReal, 'handoff', 'uploads'),
    };
  };

  const resolveSafeTarget = (rootReal, relPath, { allowEmpty = false, mustExistParent = false } = {}) => {
    const norm = normalizeWorkspaceRelPath(relPath, { allowEmpty });
    if (norm === null || (!allowEmpty && !norm)) {
      throw new Error(`Invalid workspace path: "${String(relPath || '')}"`);
    }
    if (!norm) return { relPath: '', absPath: rootReal };
    const absPath = path.resolve(rootReal, norm);
    if (absPath !== rootReal && !absPath.startsWith(rootReal + path.sep)) {
      throw new Error('Resolved path escapes workspace root.');
    }
    if (fs.existsSync(absPath)) {
      const lstat = fs.lstatSync(absPath);
      if (lstat.isSymbolicLink()) {
        throw new Error('Symbolic links inside workspace are not permitted.');
      }
      const real = fs.realpathSync(absPath);
      if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
        throw new Error('Target realpath escapes workspace root.');
      }
    } else if (mustExistParent) {
      const parent = path.dirname(absPath);
      if (fs.existsSync(parent)) {
        const parentReal = fs.realpathSync(parent);
        if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) {
          throw new Error('Parent realpath escapes workspace root.');
        }
      }
    }
    return { relPath: norm, absPath };
  };

  const touchLease = (id, state = 'warm') => {
    const now = Date.now();
    const prev = leases.get(id) || {};
    const entry = {
      workspaceId: id,
      status: state,
      createdAt: prev.createdAt || new Date(now).toISOString(),
      lastActivityAt: new Date(now).toISOString(),
      lastActivityMs: now,
      lastSnapshotAt: prev.lastSnapshotAt || '',
    };
    leases.set(id, entry);
    return entry;
  };

  const ensureWorkspace = async (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const existingFiles = listFilesRecursive(rootReal);
    if (existingFiles.length === 0) {
      await hydrate(id).catch(() => {});
    }
    const lease = touchLease(id, 'warm');
    return { workspaceId: id, rootDir: rootReal, lease };
  };

  const listFiles = async (workspaceId = DEFAULT_WORKSPACE_ID, dirPath = '') => {
    const { workspaceId: id, rootDir: rootReal } = await ensureWorkspace(workspaceId);
    const { absPath, relPath } = resolveSafeTarget(rootReal, dirPath === '.' ? '' : dirPath, { allowEmpty: true });
    touchLease(id, 'warm');
    if (!fs.existsSync(absPath)) {
      return { ok: true, workspaceId: id, dirPath: relPath, files: [] };
    }
    const st = fs.statSync(absPath);
    if (!st.isDirectory()) {
      return { ok: false, error: 'Target path is not a directory.' };
    }
    const files = listFilesRecursive(rootReal, absPath, relPath, [], 200);
    return { ok: true, workspaceId: id, dirPath: relPath, files };
  };

  const readFile = async (workspaceId = DEFAULT_WORKSPACE_ID, relPath, maxChars = 16_000) => {
    const { workspaceId: id, rootDir: rootReal } = await ensureWorkspace(workspaceId);
    let safeTarget;
    try {
      safeTarget = resolveSafeTarget(rootReal, relPath);
    } catch (err) {
      return { ok: false, error: String(err?.message || 'Invalid workspace file path') };
    }
    const { relPath: norm, absPath } = safeTarget;
    touchLease(id, 'warm');
    if (!fs.existsSync(absPath)) {
      return { ok: false, error: `File not found: ${norm}` };
    }
    const st = fs.statSync(absPath);
    if (!st.isFile()) {
      return { ok: false, error: `Path is not a file: ${norm}` };
    }
    if (st.size > MAX_FILE_READ_BYTES) {
      return { ok: false, error: `File exceeds ${MAX_FILE_READ_BYTES} bytes read limit.` };
    }
    const raw = fs.readFileSync(absPath, 'utf8');
    const cap = Math.max(256, Math.min(80_000, Number(maxChars) || 16_000));
    const truncated = raw.length > cap;
    return {
      ok: true,
      workspaceId: id,
      path: norm,
      bytes: st.size,
      truncated,
      content: truncated ? raw.slice(0, cap) : raw,
      updatedAt: new Date(st.mtimeMs).toISOString(),
    };
  };

  const writeFile = async (workspaceId = DEFAULT_WORKSPACE_ID, relPath, content = '') => {
    const { workspaceId: id, rootDir: rootReal } = await ensureWorkspace(workspaceId);
    let safeTarget;
    try {
      safeTarget = resolveSafeTarget(rootReal, relPath, { mustExistParent: true });
    } catch (err) {
      return { ok: false, error: String(err?.message || 'Invalid workspace file path') };
    }
    const { relPath: norm, absPath } = safeTarget;
    const dataStr = typeof content === 'string' ? content : String(content ?? '');
    if (Buffer.byteLength(dataStr, 'utf8') > 512_000) {
      return { ok: false, error: 'File write exceeds 512KB workspace file limit.' };
    }
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    // Verify created parent doesn't traverse outside
    const parentReal = fs.realpathSync(path.dirname(absPath));
    if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) {
      return { ok: false, error: 'Target parent escapes workspace root.' };
    }
    fs.writeFileSync(absPath, dataStr, 'utf8');
    const st = fs.statSync(absPath);
    touchLease(id, 'warm');
    return {
      ok: true,
      workspaceId: id,
      path: norm,
      bytes: st.size,
      updatedAt: new Date(st.mtimeMs).toISOString(),
    };
  };

  const editFile = async (workspaceId = DEFAULT_WORKSPACE_ID, relPath, oldText, newText) => {
    const existing = await readFile(workspaceId, relPath, MAX_FILE_READ_BYTES);
    if (!existing.ok) return existing;
    if (!existing.content.includes(oldText)) {
      return { ok: false, error: `Could not find target text in ${existing.path}.` };
    }
    const updated = existing.content.replace(oldText, newText);
    return writeFile(workspaceId, existing.path, updated);
  };

  const exec = async (workspaceId = DEFAULT_WORKSPACE_ID, cmdOrOpts = {}, maybeArgs = undefined, maybeOpts = undefined) => {
    const normalizedOpts =
      typeof cmdOrOpts === 'string'
        ? {
            command: cmdOrOpts,
            args: Array.isArray(maybeArgs) ? maybeArgs : [],
            ...(maybeOpts && typeof maybeOpts === 'object' ? maybeOpts : {}),
          }
        : {
            ...(cmdOrOpts && typeof cmdOrOpts === 'object' ? cmdOrOpts : {}),
            command: cmdOrOpts?.command || cmdOrOpts?.cmd || '',
          };
    const checked = validateVmToolArgs('vm_exec', normalizedOpts);
    if (!checked.ok) return { ok: false, error: checked.error };
    const { workspaceId: id, rootDir: rootReal } = await ensureWorkspace(workspaceId);
    const cwdInfo = resolveSafeTarget(rootReal, checked.cwd || '', { allowEmpty: true });
    const cmdCwd = fs.existsSync(cwdInfo.absPath) && fs.statSync(cwdInfo.absPath).isDirectory()
      ? cwdInfo.absPath
      : rootReal;

    // Validate path-like args stay strictly within workspace & isolated from browser profiles
    for (const arg of checked.args) {
      if (isRestrictedBrowserProfileArg(arg)) {
        return { ok: false, error: `Browser profile path access blocked: "${arg.slice(0, 60)}"` };
      }
      if (arg.startsWith('-')) continue;
      if (arg.includes('/') && !arg.startsWith('http')) {
        const cleanArg = normalizeWorkspaceRelPath(arg, { allowEmpty: true });
        if (cleanArg === null) {
          return { ok: false, error: `Unsafe path argument rejected: "${arg.slice(0, 60)}"` };
        }
      }
    }

    const commandBin = checked.command === 'python3'
      ? pythonBin
      : checked.command === 'node'
        ? nodeBin
        : checked.command;

    const proxyEnv = typeof getProxyEnv === 'function' ? getProxyEnv() : null;
    const env = buildSanitizedEnv(rootReal, proxyEnv);
    touchLease(id, 'warm');
    const out = await runSubprocess({
      command: commandBin,
      args: checked.args,
      cwd: cmdCwd,
      env,
      timeoutMs: checked.timeoutMs,
    });
    return {
      ok: out.ok,
      workspaceId: id,
      command: checked.command,
      args: checked.args,
      exitCode: out.exitCode,
      stdout: out.stdout.slice(0, 16_000),
      stderr: out.stderr.slice(0, 6_000),
      durationMs: out.durationMs,
      timedOut: out.timedOut,
      ...(out.ok ? {} : { error: out.stderr || `Command exited with code ${out.exitCode}` }),
    };
  };

  const runCode = async (workspaceId = DEFAULT_WORKSPACE_ID, lang = 'python', rawArgs = {}) => {
    const normalizedLang = normalizeSandboxLanguage(lang) || 'python';
    const toolName = normalizedLang === 'python' ? 'wasm_run_python' : 'wasm_run_js';
    const checked = validateSandboxArgs(toolName, { ...rawArgs, language: normalizedLang });
    if (!checked.ok) {
      return sanitizeSandboxResult({ ok: false, error: checked.error, durationMs: 0 }, { toolName, language: normalizedLang });
    }

    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    await ensureWorkspace(id);

    // Mount inputFiles safely inside workspace root
    for (const [fname, content] of Object.entries(checked.inputFiles || {})) {
      const safeName = sanitizeScratchFilename(fname);
      if (!safeName) continue;
      await writeFile(id, safeName, content);
    }

    const beforeFiles = new Map(
      listFilesRecursive(rootReal).map(f => [f.path, f.mtimeMs])
    );

    const tmpRunnerPath = path.join(
      os.tmpdir(),
      `aikb-sbx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${normalizedLang === 'python' ? 'py' : 'cjs'}`
    );

    try {
      if (normalizedLang === 'python') {
        const pyWrapper = [
          'import json, sys',
          `def aikb_table(rows):`,
          `    print("${TABLE_SENTINEL}" + json.dumps(rows, default=str))`,
          `def outputTable(rows):`,
          `    aikb_table(rows)`,
          checked.code,
        ].join('\n');
        fs.writeFileSync(tmpRunnerPath, pyWrapper, 'utf8');
      } else {
        const jsWrapper = [
          `const _vm = require('node:vm');`,
          `function outputTable(rows) { process.stdout.write(${JSON.stringify(TABLE_SENTINEL)} + JSON.stringify(rows) + "\\n"); }`,
          `function aikb_table(rows) { outputTable(rows); }`,
          `const _ctx = _vm.createContext({`,
          `  require, module, exports, console, process, Buffer,`,
          `  URL, URLSearchParams, TextEncoder, TextDecoder,`,
          `  setTimeout, clearTimeout, setInterval, clearInterval,`,
          `  outputTable, aikb_table,`,
          `});`,
          `const _userCode = ${JSON.stringify(checked.code)};`,
          `const _ret = _vm.runInNewContext(_userCode, _ctx);`,
          `if (_ret !== undefined && _ret !== null && typeof _ret !== 'function') {`,
          `  try { process.stdout.write("\\n__AIKB_RET__:" + (typeof _ret === 'object' ? JSON.stringify(_ret) : String(_ret))); } catch {}`,
          `}`,
        ].join('\n');
        fs.writeFileSync(tmpRunnerPath, jsWrapper, 'utf8');
      }

      const proxyEnv = typeof getProxyEnv === 'function' ? getProxyEnv() : null;
      const env = buildSanitizedEnv(rootReal, proxyEnv);
      const args = normalizedLang === 'python' ? ['-I', tmpRunnerPath] : [tmpRunnerPath];
      const bin = normalizedLang === 'python' ? pythonBin : nodeBin;
      const runOut = await runSubprocess({
        command: bin,
        args,
        cwd: rootReal,
        env,
        timeoutMs: checked.timeoutMs,
      });

      let rawStdout = runOut.stdout || '';
      let returnValue = '';
      if (normalizedLang === 'javascript') {
        const markerIdx = rawStdout.lastIndexOf('__AIKB_RET__:');
        if (markerIdx >= 0) {
          returnValue = rawStdout.slice(markerIdx + '__AIKB_RET__:'.length).trim();
          rawStdout = rawStdout.slice(0, markerIdx).trimEnd();
        }
      }
      const { cleanStdout, tableData } = extractTableMarkers(rawStdout);

      const afterFiles = listFilesRecursive(rootReal);
      const workspaceFilesCreated = afterFiles
        .filter(f => !beforeFiles.has(f.path) || beforeFiles.get(f.path) !== f.mtimeMs)
        .map(f => normalizeWorkspaceRelPath(f.path))
        .filter(Boolean);

      touchLease(id, 'warm');
      const sanitized = sanitizeSandboxResult(
        {
          ok: runOut.ok,
          language: normalizedLang,
          stdout: cleanStdout,
          stderr: runOut.stderr,
          returnValue,
          tableData,
          filesCreated: workspaceFilesCreated,
          durationMs: runOut.durationMs,
          ...(runOut.ok ? {} : { error: runOut.stderr || `Exited with status ${runOut.exitCode}` }),
        },
        { toolName, language: normalizedLang }
      );
      return {
        ...sanitized,
        filesCreated: workspaceFilesCreated,
        runtime: 'cloud_vm',
        workspaceId: id,
      };
    } finally {
      try {
        if (fs.existsSync(tmpRunnerPath)) fs.unlinkSync(tmpRunnerPath);
      } catch {}
    }
  };

  const snapshot = async (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const files = listFilesRecursive(rootReal);
    const entries = [];
    let totalBytes = 0;
    for (const f of files) {
      if (totalBytes >= MAX_SNAPSHOT_BYTES) break;
      const abs = path.join(rootReal, f.path);
      try {
        const st = fs.statSync(abs);
        if (st.size > 250_000) continue;
        const content = fs.readFileSync(abs, 'utf8');
        totalBytes += Buffer.byteLength(content, 'utf8');
        entries.push({ path: f.path, bytes: st.size, updatedAt: f.updatedAt, content });
      } catch {}
    }
    const snap = {
      version: 1,
      workspaceId: id,
      snapshotAt: new Date().toISOString(),
      fileCount: entries.length,
      totalBytes,
      files: entries,
    };
    const snapPath = path.join(snapshotsDir, `${sanitizeScratchThreadId(id)}.json`);
    fs.writeFileSync(snapPath, JSON.stringify(snap, null, 2), 'utf8');
    const prev = leases.get(id) || touchLease(id, 'warm');
    prev.lastSnapshotAt = snap.snapshotAt;
    leases.set(id, prev);
    return {
      ok: true,
      workspaceId: id,
      snapshotPath: snapPath,
      snapshotAt: snap.snapshotAt,
      fileCount: entries.length,
      totalBytes,
    };
  };

  const hydrate = async (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const snapPath = path.join(snapshotsDir, `${sanitizeScratchThreadId(id)}.json`);
    if (!fs.existsSync(snapPath)) return { ok: true, hydrated: false, workspaceId: id, fileCount: 0 };
    const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    let restored = 0;
    for (const f of Array.isArray(snap?.files) ? snap.files : []) {
      const clean = normalizeWorkspaceRelPath(f?.path || '');
      if (!clean || typeof f.content !== 'string') continue;
      const { absPath } = resolveSafeTarget(rootReal, clean, { mustExistParent: true });
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, f.content, 'utf8');
      restored += 1;
    }
    touchLease(id, 'warm');
    return { ok: true, hydrated: true, workspaceId: id, fileCount: restored };
  };

  const hibernate = async (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const snapRes = await snapshot(workspaceId);
    const id = snapRes.workspaceId;
    const { rootReal } = resolveWorkspaceRoot(id);
    try {
      fs.rmSync(rootReal, { recursive: true, force: true });
    } catch {}
    const prev = leases.get(id) || touchLease(id, 'hibernated');
    prev.status = 'hibernated';
    prev.lastSnapshotAt = snapRes.snapshotAt;
    leases.set(id, prev);
    return { ok: true, status: 'hibernated', ...snapRes };
  };

  const getLeaseStatus = (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const id = normalizeWorkspaceId(workspaceId);
    return leases.get(id) || {
      workspaceId: id,
      status: 'cold',
      lastActivityAt: '',
      lastSnapshotAt: '',
    };
  };

  const reapIdleWorkspaces = async () => {
    const now = Date.now();
    const hibernated = [];
    for (const [id, lease] of leases.entries()) {
      if (lease.status === 'warm' && lease.lastActivityMs && now - lease.lastActivityMs >= idleTtlMs) {
        const res = await hibernate(id).catch(() => null);
        if (res?.ok) hibernated.push(id);
      }
    }
    return hibernated;
  };

  const executeVmTool = async (toolName, args = {}, { workspaceId = DEFAULT_WORKSPACE_ID } = {}) => {
    const name = String(toolName || '').trim();
    const checked = validateVmToolArgs(name, args);
    if (!checked.ok) return { ok: false, error: checked.error };
    if (name === 'vm_list_files') return listFiles(workspaceId, checked.dirPath);
    if (name === 'vm_read_file') return readFile(workspaceId, checked.path, checked.maxChars);
    if (name === 'vm_write_file') return writeFile(workspaceId, checked.path, checked.content);
    if (name === 'vm_edit_file') return editFile(workspaceId, checked.path, checked.oldText, checked.newText);
    if (name === 'vm_exec') return exec(workspaceId, checked);
    return { ok: false, error: `Unsupported VM tool: ${name}` };
  };

  const reaperTimer = setInterval(() => {
    void reapIdleWorkspaces();
  }, Math.max(30_000, Math.min(300_000, idleTtlMs / 2)));
  reaperTimer.unref?.();

  const dispose = () => {
    clearInterval(reaperTimer);
  };

  return {
    ensureWorkspace,
    getHandoffDirs,
    exec,
    runCode,
    listFiles,
    readFile,
    writeFile,
    editFile,
    snapshot,
    hydrate,
    hibernate,
    getLeaseStatus,
    reapIdleWorkspaces,
    executeVmTool,
    dispose,
  };
}
