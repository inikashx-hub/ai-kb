/**
 * server-coding.mjs
 *
 * Per-workspace isolated Git worktree coding sessions, sanitized dev toolchain
 * execution, stdio LSP JSON-RPC diagnostics with deterministic native fallbacks,
 * unified diff inspection, and HITL-gated GitHub PR creation.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { sanitizeTenantId, DEFAULT_PERSONAL_WORKSPACE_ID } from './web/lib/tenancy-core.mjs';
import {
  buildLspJsonRpcFrame,
  createLspStreamParser,
  normalizeCodingRelPath,
  normalizeLspDiagnostics,
  parseFallbackCheckDiagnostics,
  parseGitDiffSummary,
  parseGithubRepoSlug,
  sanitizeWorktreeBranchName,
  sanitizeWorktreeSlug,
  validateCodingCommand,
} from './web/lib/coding-session-core.mjs';
import { createFeavlDocHistoryStore } from './web/lib/feavl-core.mjs';

const MAX_STDOUT_CHARS = 32_000;
const MAX_STDERR_CHARS = 16_000;
const DEFAULT_EXEC_TIMEOUT_MS = 20_000;
const MAX_EXEC_TIMEOUT_MS = 60_000;

function makeId(prefix = 'cs') {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function isBinaryOnPath(binName) {
  try {
    const res = spawnSync('which', [binName], { encoding: 'utf8', timeout: 2500 });
    return res.status === 0 && Boolean(String(res.stdout || '').trim());
  } catch {
    return false;
  }
}

function buildSanitizedDevEnv({ homeDir, tmpDir, extraEnv = null } = {}) {
  const safe = {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: String(homeDir || tmpDir || '/tmp'),
    TMPDIR: String(tmpDir || '/tmp'),
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    GIT_TERMINAL_PROMPT: '0',
    NO_COLOR: '1',
    CI: '1',
  };
  if (extraEnv && typeof extraEnv === 'object') {
    for (const [k, v] of Object.entries(extraEnv)) {
      if (v !== undefined && v !== null) safe[k] = String(v);
    }
  }
  return safe;
}

function runGitSync(args = [], cwd, env) {
  return spawnSync('git', args, {
    cwd,
    env: env || buildSanitizedDevEnv({ homeDir: cwd, tmpDir: cwd }),
    shell: false,
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
  });
}

function resolveContainedRealPath(rootReal, relPath = '', { allowEmpty = false, mustExist = false } = {}) {
  const cleanRel = normalizeCodingRelPath(relPath, { allowEmpty });
  if (cleanRel === null) {
    throw new Error(`Invalid relative coding path: "${String(relPath).slice(0, 80)}"`);
  }
  const abs = cleanRel ? path.join(rootReal, cleanRel) : rootReal;
  const checkTarget = mustExist ? abs : path.dirname(abs);
  if (fs.existsSync(checkTarget)) {
    const resolved = fs.realpathSync(checkTarget);
    if (resolved !== rootReal && !resolved.startsWith(rootReal + path.sep)) {
      throw new Error('Path traversal outside worktree boundary rejected.');
    }
  }
  if (fs.existsSync(abs)) {
    const resolvedAbs = fs.realpathSync(abs);
    if (resolvedAbs !== rootReal && !resolvedAbs.startsWith(rootReal + path.sep)) {
      throw new Error('Symlink escape outside worktree boundary rejected.');
    }
  }
  return { cleanRel, absPath: abs };
}

/**
 * Crash-safe write-temp-fsync-rename file persistence (KDB/FlintKV durability invariant).
 * Writes to a unique staging file in the same directory, flushes to disk via fsync,
 * atomically renames over the target path, and cleans up staging files on failure.
 */
export function atomicWriteFileSync(
  filePath,
  data,
  { encoding = 'utf8', mode = undefined, fsImpl = fs } = {}
) {
  const target = path.resolve(String(filePath));
  const dir = path.dirname(target);
  fsImpl.mkdirSync(dir, { recursive: true });

  const suffix = `.tmp.${process.pid}.${Date.now().toString(36)}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = `${target}${suffix}`;
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? ''), encoding);

  let fd = null;
  try {
    if (typeof fsImpl.openSync === 'function' && typeof fsImpl.closeSync === 'function') {
      fd = fsImpl.openSync(tmpPath, 'wx', mode ?? 0o666);
      if (typeof fsImpl.writeSync === 'function') {
        let offset = 0;
        while (offset < buf.length) {
          const written = fsImpl.writeSync(fd, buf, offset, buf.length - offset);
          if (written <= 0) break;
          offset += written;
        }
      } else {
        fsImpl.writeFileSync(fd, buf);
      }
      if (typeof fsImpl.fsyncSync === 'function') {
        fsImpl.fsyncSync(fd);
      }
      fsImpl.closeSync(fd);
      fd = null;
    } else {
      fsImpl.writeFileSync(tmpPath, buf);
    }

    fsImpl.renameSync(tmpPath, target);

    if (typeof fsImpl.openSync === 'function' && typeof fsImpl.fsyncSync === 'function' && typeof fsImpl.closeSync === 'function') {
      let dirFd = null;
      try {
        dirFd = fsImpl.openSync(dir, 'r');
        fsImpl.fsyncSync(dirFd);
      } catch {
        // Directory fsync is unsupported on some filesystems; best-effort only.
      } finally {
        if (dirFd !== null) {
          try { fsImpl.closeSync(dirFd); } catch {}
        }
      }
    }
  } catch (err) {
    if (fd !== null && typeof fsImpl.closeSync === 'function') {
      try { fsImpl.closeSync(fd); } catch {}
      fd = null;
    }
    try {
      if (typeof fsImpl.unlinkSync === 'function' && (!fsImpl.existsSync || fsImpl.existsSync(tmpPath))) {
        fsImpl.unlinkSync(tmpPath);
      }
    } catch {}
    throw err;
  }
}

export function createCodingSessionManager({
  sandboxRuntime = null,
  defaultBaseDir = path.join(process.cwd(), '.data', 'workspaces'),
  dataDir = path.join(process.cwd(), '.data'),
  spawnImpl = spawn,
  fetchImpl = fetch,
  fsImpl = fs,
} = {}) {
  const sessionsById = new Map();
  const lspClients = new Map(); // `${worktreePath}:${lang}` -> { proc, nextId, pending, diagnosticsByUri, ready }
  const wsSubscribers = new Map(); // sessionId -> Set<ws>
  const feavlHistoryBySession = new Map(); // sessionId -> FeavlDocHistoryStore

  function getSessionHistoryStore(sessionId) {
    let hist = feavlHistoryBySession.get(sessionId);
    if (!hist) {
      hist = createFeavlDocHistoryStore({ maxVersionsPerDoc: 60 });
      feavlHistoryBySession.set(sessionId, hist);
    }
    return hist;
  }

  const sessionsStateDir = path.join(dataDir, 'coding-sessions');
  try {
    fs.mkdirSync(sessionsStateDir, { recursive: true });
  } catch {}

  function persistWorkspaceSessions(workspaceId) {
    const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    const list = Array.from(sessionsById.values())
      .filter(s => s.workspaceId === cleanWs)
      .slice(-40);
    const filePath = path.join(sessionsStateDir, `${cleanWs}.json`);
    try {
      atomicWriteFileSync(filePath, JSON.stringify(list, null, 2), { encoding: 'utf8', fsImpl });
    } catch {}
  }

  function hydrateWorkspaceSessions(workspaceId) {
    const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    const filePath = path.join(sessionsStateDir, `${cleanWs}.json`);
    if (!fs.existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!Array.isArray(parsed)) return;
      for (const s of parsed) {
        if (!s?.sessionId || sessionsById.has(s.sessionId)) continue;
        if (s.worktreePath && fs.existsSync(s.worktreePath)) {
          sessionsById.set(s.sessionId, {
            ...s,
            workspaceId: cleanWs,
          });
        }
      }
    } catch {}
  }

  async function resolveWorkspaceRepoRoot(workspaceId) {
    const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    let rootDir = '';
    if (sandboxRuntime && typeof sandboxRuntime.ensureWorkspace === 'function') {
      const wsInfo = await sandboxRuntime.ensureWorkspace(cleanWs);
      rootDir = wsInfo.rootDir;
    } else {
      rootDir = path.join(defaultBaseDir, cleanWs);
      fs.mkdirSync(rootDir, { recursive: true });
    }
    const rootReal = fs.realpathSync(rootDir);
    const tmpDir = path.join(rootReal, '.tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const env = buildSanitizedDevEnv({ homeDir: rootReal, tmpDir });

    const dotGitPath = path.join(rootReal, '.git');
    if (!fs.existsSync(dotGitPath)) {
      let initRes = runGitSync(['init', '-b', 'main'], rootReal, env);
      if (initRes.status !== 0) {
        initRes = runGitSync(['init'], rootReal, env);
      }
      runGitSync(['config', 'user.name', 'Workspace Coding Agent'], rootReal, env);
      runGitSync(['config', 'user.email', 'agent@workspace.local'], rootReal, env);
      const readmePath = path.join(rootReal, 'README.md');
      if (!fs.existsSync(readmePath)) {
        fs.writeFileSync(readmePath, `# Workspace ${cleanWs}\n`, 'utf8');
      }
      runGitSync(['add', '-A'], rootReal, env);
      runGitSync(['commit', '-m', 'chore: initialize workspace repository', '--allow-empty'], rootReal, env);
    } else {
      const headRes = runGitSync(['rev-parse', '--verify', 'HEAD'], rootReal, env);
      if (headRes.status !== 0) {
        runGitSync(['config', 'user.name', 'Workspace Coding Agent'], rootReal, env);
        runGitSync(['config', 'user.email', 'agent@workspace.local'], rootReal, env);
        runGitSync(['commit', '-m', 'chore: baseline commit', '--allow-empty'], rootReal, env);
      }
    }
    return { workspaceId: cleanWs, rootReal, env };
  }

  function emitSessionEvent(sessionId, payload) {
    const subs = wsSubscribers.get(sessionId);
    if (!subs || !subs.size) return;
    const serialized = JSON.stringify({ ...payload, sessionId, ts: Date.now() });
    for (const ws of subs) {
      if (ws && ws.readyState === 1) {
        try {
          ws.send(serialized);
        } catch {}
      }
    }
  }

  function subscribeSession(sessionId, ws) {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId || !ws) return false;
    if (!wsSubscribers.has(cleanId)) wsSubscribers.set(cleanId, new Set());
    wsSubscribers.get(cleanId).add(ws);
    return true;
  }

  function unsubscribeSocket(ws) {
    if (!ws) return;
    for (const [sid, subs] of wsSubscribers.entries()) {
      subs.delete(ws);
      if (subs.size === 0) wsSubscribers.delete(sid);
    }
  }

  async function startSession({ workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID, title = 'Coding Task', branchName = '', baseRef = 'HEAD' } = {}) {
    const { workspaceId: cleanWs, rootReal, env } = await resolveWorkspaceRepoRoot(workspaceId);
    hydrateWorkspaceSessions(cleanWs);
    const sessionId = makeId('worktree');
    const slug = sanitizeWorktreeSlug(title || sessionId);
    const shortSuffix = sessionId.slice(-6);
    const targetBranch = sanitizeWorktreeBranchName(branchName || `agent/${slug}-${shortSuffix}`);
    const worktreeBaseDir = path.join(rootReal, '.aikb-worktrees');
    fs.mkdirSync(worktreeBaseDir, { recursive: true });
    const worktreePath = path.join(worktreeBaseDir, sessionId);

    const safeBase = /^[a-zA-Z0-9._/-]{1,80}$/.test(String(baseRef || 'HEAD').trim())
      ? String(baseRef || 'HEAD').trim()
      : 'HEAD';

    let wtRes = runGitSync(['worktree', 'add', '-b', targetBranch, worktreePath, safeBase], rootReal, env);
    if (wtRes.status !== 0) {
      const fallbackBranch = sanitizeWorktreeBranchName(`agent/${slug}-${Date.now().toString(36)}`);
      wtRes = runGitSync(['worktree', 'add', '-b', fallbackBranch, worktreePath, 'HEAD'], rootReal, env);
      if (wtRes.status !== 0) {
        return {
          ok: false,
          error: `Failed to provision git worktree: ${String(wtRes.stderr || wtRes.stdout || 'git error').trim()}`,
        };
      }
    }

    const realWorktree = fs.realpathSync(worktreePath);
    const session = {
      sessionId,
      workspaceId: cleanWs,
      title: String(title || 'Coding Task').trim().slice(0, 100),
      branch: targetBranch,
      baseRef: safeBase,
      repoRoot: rootReal,
      worktreePath: realWorktree,
      status: 'active',
      createdAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    };
    sessionsById.set(sessionId, session);
    persistWorkspaceSessions(cleanWs);
    emitSessionEvent(sessionId, { type: 'session_started', session });
    return { ok: true, session };
  }

  function listSessions(workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID) {
    const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    hydrateWorkspaceSessions(cleanWs);
    return Array.from(sessionsById.values())
      .filter(s => s.workspaceId === cleanWs)
      .sort((a, b) => String(b.lastActivityAt || b.createdAt).localeCompare(String(a.lastActivityAt || a.createdAt)));
  }

  function getSession({ workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID, sessionId = '' } = {}) {
    const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
    hydrateWorkspaceSessions(cleanWs);
    const s = sessionsById.get(String(sessionId || '').trim());
    if (!s || s.workspaceId !== cleanWs) return null;
    if (!s.worktreePath || !fs.existsSync(s.worktreePath)) return null;
    return s;
  }

  async function execInSession({
    workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
    sessionId = '',
    command = '',
    args = [],
    cwd = '',
    timeoutMs = DEFAULT_EXEC_TIMEOUT_MS,
    onStdout = null,
    onStderr = null,
  } = {}) {
    const session = getSession({ workspaceId, sessionId });
    if (!session) {
      return { ok: false, status: 404, error: `Coding worktree session "${sessionId}" not found.` };
    }
    const checked = validateCodingCommand(command, args, { cwd });
    if (!checked.ok) {
      return { ok: false, status: 400, error: checked.error };
    }
    let resolvedCwd;
    try {
      resolvedCwd = resolveContainedRealPath(session.worktreePath, checked.cwd, { allowEmpty: true, mustExist: true });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Invalid worktree cwd') };
    }

    const boundedTimeout = Math.max(1000, Math.min(MAX_EXEC_TIMEOUT_MS, Number(timeoutMs) || DEFAULT_EXEC_TIMEOUT_MS));
    const tmpDir = path.join(session.repoRoot, '.tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const env = buildSanitizedDevEnv({ homeDir: session.worktreePath, tmpDir });
    const startedAt = Date.now();
    session.lastActivityAt = new Date().toISOString();

    return await new Promise(resolve => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const child = spawnImpl(checked.command, checked.args, {
        cwd: resolvedCwd.absPath,
        env,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGKILL');
        } catch {}
      }, boundedTimeout);

      const finish = exitCode => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const durationMs = Date.now() - startedAt;
        const ok = !timedOut && exitCode === 0;
        const payload = {
          ok,
          sessionId: session.sessionId,
          command: checked.command,
          args: checked.args,
          cwd: checked.cwd || '.',
          exitCode: exitCode ?? (timedOut ? 137 : 1),
          timedOut,
          durationMs,
          stdout: stdout.slice(0, MAX_STDOUT_CHARS),
          stderr: stderr.slice(0, MAX_STDERR_CHARS),
          ...(ok ? {} : { error: timedOut ? `Timed out after ${boundedTimeout}ms` : (stderr.trim() || `Exited with code ${exitCode}`) }),
        };
        emitSessionEvent(session.sessionId, {
          type: 'terminal_done',
          exitCode: payload.exitCode,
          durationMs,
          timedOut,
          ok,
        });
        resolve(payload);
      };

      child.stdout?.on('data', chunk => {
        const text = chunk.toString('utf8');
        if (stdout.length < MAX_STDOUT_CHARS) stdout += text.slice(0, MAX_STDOUT_CHARS - stdout.length);
        onStdout?.(text);
        emitSessionEvent(session.sessionId, { type: 'terminal_chunk', stream: 'stdout', text });
      });

      child.stderr?.on('data', chunk => {
        const text = chunk.toString('utf8');
        if (stderr.length < MAX_STDERR_CHARS) stderr += text.slice(0, MAX_STDERR_CHARS - stderr.length);
        onStderr?.(text);
        emitSessionEvent(session.sessionId, { type: 'terminal_chunk', stream: 'stderr', text });
      });

      child.on('error', err => {
        const msg = String(err?.message || 'Spawn error');
        stderr += (stderr ? '\n' : '') + msg;
        finish(127);
      });

      child.on('close', code => {
        finish(code);
      });
    });
  }

  async function ensureLspClient(worktreePath, lang) {
    const key = `${worktreePath}:${lang}`;
    const existing = lspClients.get(key);
    if (existing && !existing.proc.killed && existing.proc.exitCode === null) {
      return existing;
    }

    const bin = lang === 'py' ? 'pyright-langserver' : 'typescript-language-server';
    if (!isBinaryOnPath(bin)) return null;

    const proc = spawnImpl(bin, ['--stdio'], {
      cwd: worktreePath,
      env: buildSanitizedDevEnv({ homeDir: worktreePath, tmpDir: worktreePath }),
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const client = {
      key,
      proc,
      nextId: 1,
      pending: new Map(),
      diagnosticsByUri: new Map(),
      waiters: new Map(),
      ready: false,
    };

    const parser = createLspStreamParser(msg => {
      if (msg.id !== undefined && client.pending.has(msg.id)) {
        const p = client.pending.get(msg.id);
        client.pending.delete(msg.id);
        p.resolve(msg);
        return;
      }
      if (msg.method === 'textDocument/publishDiagnostics' && msg.params?.uri) {
        const uri = String(msg.params.uri);
        client.diagnosticsByUri.set(uri, msg.params.diagnostics || []);
        const waiters = client.waiters.get(uri) || [];
        for (const w of waiters) w(msg.params.diagnostics || []);
      }
    });

    proc.stdout?.on('data', chunk => parser.push(chunk));
    proc.on('exit', () => {
      lspClients.delete(key);
      for (const p of client.pending.values()) {
        p.reject(new Error('LSP process exited'));
      }
      client.pending.clear();
    });

    const request = (method, params, timeoutMs = 4000) =>
      new Promise((resolve, reject) => {
        const id = client.nextId++;
        const timer = setTimeout(() => {
          client.pending.delete(id);
          reject(new Error(`LSP ${method} timeout`));
        }, timeoutMs);
        client.pending.set(id, {
          resolve: res => {
            clearTimeout(timer);
            resolve(res);
          },
          reject: err => {
            clearTimeout(timer);
            reject(err);
          },
        });
        proc.stdin.write(buildLspJsonRpcFrame({ jsonrpc: '2.0', id, method, params }));
      });

    const notify = (method, params) => {
      proc.stdin.write(buildLspJsonRpcFrame({ jsonrpc: '2.0', method, params }));
    };

    try {
      await request('initialize', {
        processId: process.pid,
        rootUri: `file://${worktreePath}`,
        capabilities: {
          textDocument: {
            publishDiagnostics: { relatedInformation: true },
          },
        },
      });
      notify('initialized', {});
      client.ready = true;
      client.request = request;
      client.notify = notify;
      lspClients.set(key, client);
      return client;
    } catch {
      try {
        proc.kill();
      } catch {}
      return null;
    }
  }

  async function runDiagnostics({ workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID, sessionId = '', relPath = '' } = {}) {
    const session = getSession({ workspaceId, sessionId });
    if (!session) {
      return { ok: false, status: 404, error: `Coding worktree session "${sessionId}" not found.` };
    }
    session.lastActivityAt = new Date().toISOString();

    let targetFiles = [];
    if (relPath) {
      try {
        const resolved = resolveContainedRealPath(session.worktreePath, relPath, { mustExist: true });
        if (fs.existsSync(resolved.absPath) && fs.statSync(resolved.absPath).isFile()) {
          targetFiles.push(resolved.cleanRel);
        } else {
          return { ok: false, status: 404, error: `File "${relPath}" not found in worktree.` };
        }
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid file path') };
      }
    } else {
      const env = buildSanitizedDevEnv({ homeDir: session.worktreePath, tmpDir: session.worktreePath });
      const statusOut = runGitSync(['status', '--porcelain'], session.worktreePath, env);
      const changed = String(statusOut.stdout || '')
        .split(/\r?\n/)
        .map(l => l.slice(3).trim().replace(/^"(.*)"$/, '$1'))
        .filter(f => /\.(mjs|cjs|js|ts|tsx|jsx|py)$/i.test(f));
      targetFiles = changed.slice(0, 12);
    }

    const diagnostics = [];
    const enginesUsed = new Set();

    for (const fileRel of targetFiles) {
      const absFile = path.join(session.worktreePath, fileRel);
      if (!fs.existsSync(absFile)) continue;
      const ext = path.extname(fileRel).toLowerCase();
      const isPython = ext === '.py';
      const isJsLike = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(ext);

      if (isPython || isJsLike) {
        const lsp = await ensureLspClient(session.worktreePath, isPython ? 'py' : 'ts');
        if (lsp) {
          enginesUsed.add(isPython ? 'lsp:pyright' : 'lsp:typescript-language-server');
          const uri = `file://${absFile}`;
          const text = fs.readFileSync(absFile, 'utf8');
          const diagPromise = new Promise(resolve => {
            const timer = setTimeout(() => resolve(lsp.diagnosticsByUri.get(uri) || []), 1500);
            const list = lsp.waiters.get(uri) || [];
            list.push(diags => {
              clearTimeout(timer);
              resolve(diags);
            });
            lsp.waiters.set(uri, list);
          });
          lsp.notify('textDocument/didOpen', {
            textDocument: {
              uri,
              languageId: isPython ? 'python' : ext.includes('ts') ? 'typescript' : 'javascript',
              version: Date.now(),
              text,
            },
          });
          const rawDiags = await diagPromise;
          diagnostics.push(...normalizeLspDiagnostics(fileRel, rawDiags, isPython ? 'pyright' : 'ts-lsp'));
          continue;
        }
      }

      // Deterministic native checks when language-server binaries are absent
      const env = buildSanitizedDevEnv({ homeDir: session.worktreePath, tmpDir: session.worktreePath });
      if (['.js', '.mjs', '.cjs'].includes(ext)) {
        enginesUsed.add('node --check');
        const check = spawnSync(process.execPath, ['--check', absFile], {
          cwd: session.worktreePath,
          env,
          shell: false,
          encoding: 'utf8',
          timeout: 8000,
        });
        if (check.status !== 0) {
          diagnostics.push(...parseFallbackCheckDiagnostics(fileRel, check.stderr || check.stdout, 'node --check'));
        }
      } else if (ext === '.py') {
        enginesUsed.add('python3 -m py_compile');
        const check = spawnSync('python3', ['-m', 'py_compile', absFile], {
          cwd: session.worktreePath,
          env,
          shell: false,
          encoding: 'utf8',
          timeout: 8000,
        });
        if (check.status !== 0) {
          diagnostics.push(...parseFallbackCheckDiagnostics(fileRel, check.stderr || check.stdout, 'python3 -m py_compile'));
        }
      } else if ((ext === '.ts' || ext === '.tsx') && isBinaryOnPath('tsc')) {
        enginesUsed.add('tsc --noEmit');
        const check = spawnSync('tsc', ['--noEmit', absFile], {
          cwd: session.worktreePath,
          env,
          shell: false,
          encoding: 'utf8',
          timeout: 12000,
        });
        if (check.status !== 0) {
          diagnostics.push(...parseFallbackCheckDiagnostics(fileRel, check.stdout || check.stderr, 'tsc --noEmit'));
        }
      }
    }

    const result = {
      ok: true,
      sessionId: session.sessionId,
      engine: Array.from(enginesUsed).join(', ') || 'native-syntax-check',
      scannedFiles: targetFiles,
      errorCount: diagnostics.filter(d => d.severity === 'error').length,
      warningCount: diagnostics.filter(d => d.severity === 'warning').length,
      diagnostics,
    };
    emitSessionEvent(session.sessionId, { type: 'diagnostics', ...result });
    return result;
  }

  async function getDiff({ workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID, sessionId = '' } = {}) {
    const session = getSession({ workspaceId, sessionId });
    if (!session) {
      return { ok: false, status: 404, error: `Coding worktree session "${sessionId}" not found.` };
    }
    session.lastActivityAt = new Date().toISOString();
    const env = buildSanitizedDevEnv({ homeDir: session.worktreePath, tmpDir: session.worktreePath });
    const statusOut = runGitSync(['status', '--porcelain'], session.worktreePath, env);
    const diffOut = runGitSync(['diff', 'HEAD'], session.worktreePath, env);
    const summary = parseGitDiffSummary(diffOut.stdout || '', statusOut.stdout || '');
    const hist = feavlHistoryBySession.get(session.sessionId) || null;
    const feavlFiles = hist
      ? hist.listDocKeys().map(docKey => {
          const versions = hist.listVersions(docKey);
          const baseToLatest = versions.length >= 2 ? hist.diffVersions(docKey, 'base', 'latest') : null;
          return {
            path: docKey,
            versionCount: versions.length,
            latestVersion: versions[versions.length - 1]?.version || 0,
            hash61: versions[versions.length - 1]?.hash61 || '',
            additions: baseToLatest?.additions || 0,
            deletions: baseToLatest?.deletions || 0,
            lcpChars: baseToLatest?.lcpChars || 0,
            lcsChars: baseToLatest?.lcsChars || 0,
          };
        })
      : [];
    const payload = {
      ok: true,
      sessionId: session.sessionId,
      branch: session.branch,
      baseRef: session.baseRef,
      ...summary,
      feavl: {
        ...(hist ? hist.getStats() : { engine: 'feavl-avl-grammar-v1', trackedDocs: 0, totalVersions: 0, dedupedCommits: 0, logicalBytes: 0, compressedBytes: 0, compressionRatio: 1 }),
        files: feavlFiles,
      },
    };
    emitSessionEvent(session.sessionId, { type: 'diff', ...payload });
    return payload;
  }

  async function writeFileInSession({ workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID, sessionId = '', path: relPath = '', content = '' } = {}) {
    const session = getSession({ workspaceId, sessionId });
    if (!session) {
      return { ok: false, status: 404, error: `Coding worktree session "${sessionId}" not found.` };
    }
    const resolved = resolveContainedRealPath(session.worktreePath, relPath, { allowEmpty: false, mustExist: false });
    const hist = getSessionHistoryStore(session.sessionId);
    if (!hist.hasDoc(resolved.cleanRel)) {
      let baseText = '';
      if (fs.existsSync(resolved.absPath)) {
        try {
          baseText = fs.readFileSync(resolved.absPath, 'utf8');
        } catch {}
      }
      hist.commitVersion(resolved.cleanRel, baseText, {
        source: 'worktree_base',
        reason: fs.existsSync(resolved.absPath) ? 'Pre-edit baseline' : 'New file baseline',
      });
    }
    const nextText = String(content ?? '');
    atomicWriteFileSync(resolved.absPath, nextText, { encoding: 'utf8', fsImpl });
    const feavlRev = hist.commitVersion(resolved.cleanRel, nextText, {
      source: 'agent_edit',
      reason: 'writeFileInSession',
    });
    session.lastActivityAt = new Date().toISOString();
    return {
      ok: true,
      sessionId: session.sessionId,
      path: resolved.cleanRel,
      bytes: Buffer.byteLength(nextText, 'utf8'),
      feavl: {
        version: feavlRev.version,
        rootId: feavlRev.rootId,
        hash61: feavlRev.hash61,
        deduplicated: feavlRev.deduplicated,
        lcpChars: feavlRev.lcpChars,
        lcsChars: feavlRev.lcsChars,
      },
    };
  }

  function getFileHistory({ workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID, sessionId = '', path: relPath = '' } = {}) {
    const session = getSession({ workspaceId, sessionId });
    if (!session) {
      return { ok: false, status: 404, error: `Coding worktree session "${sessionId}" not found.` };
    }
    const hist = getSessionHistoryStore(session.sessionId);
    const cleanRel = relPath ? normalizeCodingRelPath(relPath, { allowEmpty: false }) : '';
    if (relPath && cleanRel === null) {
      return { ok: false, status: 400, error: `Invalid relative coding path: "${String(relPath).slice(0, 80)}"` };
    }
    if (cleanRel) {
      const versions = hist.listVersions(cleanRel);
      const diff = versions.length >= 2 ? hist.diffVersions(cleanRel, 'base', 'latest') : null;
      return {
        ok: true,
        sessionId: session.sessionId,
        path: cleanRel,
        versions,
        diff,
        stats: hist.getStats(cleanRel),
      };
    }
    const files = hist.listDocKeys().map(docKey => {
      const versions = hist.listVersions(docKey);
      return {
        path: docKey,
        versions,
        latestDiff: versions.length >= 2 ? hist.diffVersions(docKey, 'base', 'latest') : null,
      };
    });
    return {
      ok: true,
      sessionId: session.sessionId,
      files,
      stats: hist.getStats(),
    };
  }

  function diffSessionFileVersions({
    workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
    sessionId = '',
    path: relPath = '',
    fromVersion = 'base',
    toVersion = 'latest',
  } = {}) {
    const session = getSession({ workspaceId, sessionId });
    if (!session) {
      return { ok: false, status: 404, error: `Coding worktree session "${sessionId}" not found.` };
    }
    const cleanRel = normalizeCodingRelPath(relPath, { allowEmpty: false });
    if (!cleanRel) {
      return { ok: false, status: 400, error: 'Valid relative path is required.' };
    }
    const hist = getSessionHistoryStore(session.sessionId);
    const out = hist.diffVersions(cleanRel, fromVersion, toVersion);
    return out.ok ? { sessionId: session.sessionId, ...out } : { ...out, status: 404 };
  }

  function rollbackSessionFile({
    workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
    sessionId = '',
    path: relPath = '',
    version = 'base',
  } = {}) {
    const session = getSession({ workspaceId, sessionId });
    if (!session) {
      return { ok: false, status: 404, error: `Coding worktree session "${sessionId}" not found.` };
    }
    const resolved = resolveContainedRealPath(session.worktreePath, relPath, { allowEmpty: false, mustExist: false });
    const hist = getSessionHistoryStore(session.sessionId);
    const snap = hist.getVersionText(resolved.cleanRel, version);
    if (!snap) {
      return { ok: false, status: 404, error: `FeAVL version "${version}" not found for "${resolved.cleanRel}".` };
    }
    atomicWriteFileSync(resolved.absPath, snap.content, { encoding: 'utf8', fsImpl });
    const committed = hist.commitVersion(resolved.cleanRel, snap.content, {
      source: 'rollback',
      reason: `Rollback to v${snap.version}`,
    });
    session.lastActivityAt = new Date().toISOString();
    return {
      ok: true,
      sessionId: session.sessionId,
      path: resolved.cleanRel,
      restoredFromVersion: snap.version,
      bytes: Buffer.byteLength(snap.content, 'utf8'),
      feavl: committed,
    };
  }

  async function createPullRequestFromSession({
    workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
    sessionId = '',
    title = '',
    body = '',
    baseBranch = 'main',
    remoteName = 'origin',
    githubToken = '',
    commitMessage = '',
  } = {}) {
    const session = getSession({ workspaceId, sessionId });
    if (!session) {
      return { ok: false, status: 404, error: `Coding worktree session "${sessionId}" not found.` };
    }
    const cleanTitle = String(title || '').trim().slice(0, 180);
    if (!cleanTitle) {
      return { ok: false, status: 400, error: 'Pull Request title is required.' };
    }
    const tmpDir = path.join(session.repoRoot, '.tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const env = buildSanitizedDevEnv({ homeDir: session.worktreePath, tmpDir });

    const st = runGitSync(['status', '--porcelain'], session.worktreePath, env);
    if (String(st.stdout || '').trim()) {
      runGitSync(['add', '-A'], session.worktreePath, env);
      const cRes = runGitSync(['commit', '-m', String(commitMessage || cleanTitle).slice(0, 200)], session.worktreePath, env);
      if (cRes.status !== 0) {
        return {
          ok: false,
          status: 400,
          error: `Failed to commit worktree changes: ${String(cRes.stderr || cRes.stdout || '').trim()}`,
        };
      }
    }

    const remoteUrlRes = runGitSync(['remote', 'get-url', String(remoteName || 'origin')], session.worktreePath, env);
    const remoteUrl = String(remoteUrlRes.stdout || '').trim();
    const repoSlug = parseGithubRepoSlug(remoteUrl);
    if (!remoteUrl || !repoSlug) {
      return {
        ok: false,
        status: 400,
        error: 'Worktree committed locally, but no GitHub `origin` remote is configured to push or open a Pull Request.',
        branch: session.branch,
        committed: true,
      };
    }

    let askpassScript = '';
    try {
      const pushEnv = { ...env };
      if (githubToken) {
        askpassScript = path.join(tmpDir, `askpass-${crypto.randomBytes(6).toString('hex')}.sh`);
        fs.writeFileSync(askpassScript, '#!/bin/sh\necho "$AIKB_GIT_ASKPASS_TOKEN"\n', { mode: 0o700 });
        pushEnv.GIT_ASKPASS = askpassScript;
        pushEnv.AIKB_GIT_ASKPASS_TOKEN = String(githubToken).trim();
      }
      const pushRes = runGitSync(['push', '-u', String(remoteName || 'origin'), session.branch], session.worktreePath, pushEnv);
      if (pushRes.status !== 0) {
        return {
          ok: false,
          status: 502,
          error: `git push failed: ${String(pushRes.stderr || pushRes.stdout || '').trim().slice(0, 300)}`,
        };
      }
    } finally {
      if (askpassScript && fs.existsSync(askpassScript)) {
        try { fs.unlinkSync(askpassScript); } catch {}
      }
    }

    if (!githubToken) {
      return {
        ok: false,
        status: 401,
        error: 'Branch pushed, but a GitHub OAuth/API token (connect GitHub MCP connector) is required to open the Pull Request.',
        branch: session.branch,
      };
    }

    const prRes = await fetchImpl(`https://api.github.com/repos/${repoSlug.owner}/${repoSlug.repo}/pulls`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(githubToken).trim()}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'AI-KB-Coding-Agent/1.0',
      },
      body: JSON.stringify({
        title: cleanTitle,
        body: String(body || '').slice(0, 12_000),
        head: session.branch,
        base: String(baseBranch || 'main').trim(),
      }),
    });
    const prData = await prRes.json().catch(() => ({}));
    if (!prRes.ok) {
      return {
        ok: false,
        status: prRes.status,
        error: String(prData?.message || `GitHub PR creation failed (${prRes.status})`),
      };
    }
    return {
      ok: true,
      sessionId: session.sessionId,
      branch: session.branch,
      baseBranch: String(baseBranch || 'main').trim(),
      prNumber: prData.number,
      prUrl: prData.html_url,
      state: prData.state || 'open',
    };
  }

  async function closeSession({ workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID, sessionId = '', removeBranch = false } = {}) {
    const session = getSession({ workspaceId, sessionId });
    if (!session) {
      return { ok: false, status: 404, error: `Coding worktree session "${sessionId}" not found.` };
    }
    for (const [key, client] of Array.from(lspClients.entries())) {
      if (key.startsWith(`${session.worktreePath}:`)) {
        try { client.proc.kill(); } catch {}
        lspClients.delete(key);
      }
    }
    const env = buildSanitizedDevEnv({ homeDir: session.repoRoot, tmpDir: session.repoRoot });
    runGitSync(['worktree', 'remove', '--force', session.worktreePath], session.repoRoot, env);
    if (removeBranch && session.branch) {
      runGitSync(['branch', '-D', session.branch], session.repoRoot, env);
    }
    sessionsById.delete(session.sessionId);
    wsSubscribers.delete(session.sessionId);
    feavlHistoryBySession.delete(session.sessionId);
    persistWorkspaceSessions(session.workspaceId);
    return { ok: true, sessionId: session.sessionId, closed: true };
  }

  function dispose() {
    for (const client of lspClients.values()) {
      try { client.proc.kill(); } catch {}
    }
    lspClients.clear();
    feavlHistoryBySession.clear();
  }

  return {
    startSession,
    listSessions,
    getSession,
    execInSession,
    writeFileInSession,
    getFileHistory,
    diffSessionFileVersions,
    rollbackSessionFile,
    runDiagnostics,
    getDiff,
    createPullRequestFromSession,
    closeSession,
    subscribeSession,
    unsubscribeSocket,
    dispose,
  };
}
