/**
 * server-coding.mjs
 *
 * Isolated Coding Session Manager (Git Worktrees + Sandbox Scratch Workspaces,
 * FeAVL Document Revision History & Rollback, Diagnostics, GitHub PR Creation,
 * and Live WebSocket Event Streaming).
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createFeavlDocHistoryStore } from './web/lib/feavl-core.mjs';
import { normalizeWorkspaceId } from './server-sandbox.mjs';

const VALID_SESSION_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const ALLOWED_CODING_COMMANDS = new Set([
  'git',
  'node',
  'npm',
  'npx',
  'python',
  'python3',
  'pytest',
  'tsc',
  'eslint',
  'vitest',
  'ruff',
  'ls',
  'cat',
  'head',
  'tail',
  'grep',
  'rg',
  'find',
  'wc',
]);

const TEXT_SNAPSHOT_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt',
  '.py', '.html', '.css', '.scss', '.yml', '.yaml', '.toml', '.sh',
]);

function sanitizeRelPath(relPath = '') {
  const clean = String(relPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) return '';
  if (clean.includes('\0') || clean.split('/').some(seg => seg === '..' || seg === '.git')) {
    throw new Error(`Invalid relative path: "${relPath}"`);
  }
  return clean;
}

function resolveInsideDir(rootDir, relPath = '', { allowRoot = false } = {}) {
  const realRoot = fs.realpathSync(rootDir);
  const clean = sanitizeRelPath(relPath);
  if (!clean) {
    if (!allowRoot) throw new Error('Relative path is required');
    return { relPath: '', absPath: realRoot, realRoot };
  }
  const abs = path.resolve(realRoot, clean);
  if (abs !== realRoot && !abs.startsWith(realRoot + path.sep)) {
    throw new Error('Resolved path escapes coding worktree root.');
  }
  if (fs.existsSync(abs)) {
    const lstat = fs.lstatSync(abs);
    if (lstat.isSymbolicLink()) {
      throw new Error('Symbolic links inside coding worktree are not allowed.');
    }
    const realTarget = fs.realpathSync(abs);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      throw new Error('Realpath escapes coding worktree root.');
    }
  }
  return { relPath: clean, absPath: abs, realRoot };
}

function runGitSync(cwd, args = [], timeoutMs = 15_000) {
  const out = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
  });
  return {
    ok: out.status === 0 && !out.error,
    exitCode: typeof out.status === 'number' ? out.status : 1,
    stdout: String(out.stdout || ''),
    stderr: String(out.stderr || (out.error ? out.error.message : '') || ''),
  };
}

function walkTrackableFiles(dir, rootDir, out = [], depth = 0) {
  if (depth > 6 || out.length >= 400) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) {
      walkTrackableFiles(full, rootDir, out, depth + 1);
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      if (!TEXT_SNAPSHOT_EXTS.has(ext)) continue;
      try {
        const st = fs.statSync(full);
        if (st.size <= 256 * 1024) {
          out.push(path.relative(rootDir, full).replace(/\\/g, '/'));
        }
      } catch {}
    }
    if (out.length >= 400) break;
  }
  return out;
}

function parseNumstatDiff(stdout = '') {
  const files = [];
  let totalAdditions = 0;
  let totalDeletions = 0;
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('\t');
    if (parts.length < 3) continue;
    const adds = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0;
    const dels = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0;
    const filePath = parts.slice(2).join('\t');
    totalAdditions += adds;
    totalDeletions += dels;
    files.push({ path: filePath, additions: adds, deletions: dels });
  }
  return { totalFiles: files.length, totalAdditions, totalDeletions, files };
}

function parseGithubSlug(remoteUrl = '') {
  const s = String(remoteUrl || '').trim();
  const m =
    s.match(/^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/i) ||
    s.match(/^https?:\/\/(?:[^@]+@)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2] };
}

export function createCodingSessionManager({
  sandboxRuntime = null,
  defaultBaseDir = '',
  dataDir = path.join(process.cwd(), '.data'),
} = {}) {
  const sessions = new Map(); // sessionId -> session
  const subscribers = new Map(); // sessionId -> Set<fn>
  const worktreesRoot = path.resolve(dataDir || path.join(process.cwd(), '.data'), 'coding-worktrees');
  fs.mkdirSync(worktreesRoot, { recursive: true });

  const emitSessionEvent = (sessionId, evt) => {
    const subs = subscribers.get(sessionId);
    if (!subs || !subs.size) return;
    for (const fn of subs) {
      try {
        fn(evt);
      } catch {}
    }
  };

  const subscribeSession = (sessionId, listener) => {
    const sid = String(sessionId || '').trim();
    if (!sid || typeof listener !== 'function') return () => {};
    if (!subscribers.has(sid)) subscribers.set(sid, new Set());
    subscribers.get(sid).add(listener);
    return () => {
      const set = subscribers.get(sid);
      if (set) {
        set.delete(listener);
        if (set.size === 0) subscribers.delete(sid);
      }
    };
  };

  const serializePublicSession = s => ({
    sessionId: s.sessionId,
    workspaceId: s.workspaceId,
    title: s.title,
    branch: s.branch,
    baseRef: s.baseRef,
    worktreeDir: s.worktreeDir,
    isGitWorktree: Boolean(s.isGitWorktree),
    status: s.status,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  });

  const requireSession = (workspaceId, sessionId) => {
    const sid = String(sessionId || '').trim();
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    if (!VALID_SESSION_ID_RE.test(sid)) {
      return { ok: false, status: 400, error: 'Invalid coding sessionId format.' };
    }
    const s = sessions.get(sid);
    if (!s) {
      return { ok: false, status: 404, error: `Coding session "${sid}" not found.` };
    }
    if (s.workspaceId !== cleanWs) {
      return { ok: false, status: 403, error: 'Coding session belongs to another workspace.' };
    }
    return { ok: true, session: s };
  };

  const snapshotWorkspaceFiles = (session, sourceLabel = 'sync') => {
    const files = walkTrackableFiles(session.worktreeDir, session.worktreeDir);
    for (const rel of files) {
      try {
        const abs = path.join(session.worktreeDir, rel);
        const content = fs.readFileSync(abs, 'utf8');
        session.history.commitVersion(rel, content, { source: sourceLabel });
      } catch {}
    }
    return files;
  };

  const listSessions = (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const out = [];
    for (const s of sessions.values()) {
      if (s.workspaceId === cleanWs) {
        out.push(serializePublicSession(s));
      }
    }
    out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return out;
  };

  const startSession = async ({
    workspaceId = 'default',
    title = 'Coding Session',
    branchName = '',
    baseRef = 'HEAD',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const sessionId = `cs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const safeBranch = String(branchName || `aikb/${sessionId}`)
      .trim()
      .replace(/[^a-zA-Z0-9._/-]/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || `aikb/${sessionId}`;
    const safeBase = String(baseRef || 'HEAD').trim().replace(/[^a-zA-Z0-9._/-]/g, '') || 'HEAD';

    const wsWorktreesDir = path.join(worktreesRoot, cleanWs);
    fs.mkdirSync(wsWorktreesDir, { recursive: true });
    const worktreeDir = path.join(wsWorktreesDir, sessionId);

    const repoCandidate = defaultBaseDir
      ? path.resolve(defaultBaseDir, cleanWs)
      : process.cwd();
    const hasGitRepo =
      fs.existsSync(path.join(repoCandidate, '.git')) ||
      fs.existsSync(path.join(process.cwd(), '.git'));
    const gitOriginDir = fs.existsSync(path.join(repoCandidate, '.git'))
      ? repoCandidate
      : (fs.existsSync(path.join(process.cwd(), '.git')) ? process.cwd() : '');

    let isGitWorktree = false;
    if (hasGitRepo && gitOriginDir) {
      const wtRes = runGitSync(gitOriginDir, ['worktree', 'add', '-b', safeBranch, worktreeDir, safeBase]);
      if (wtRes.ok && fs.existsSync(worktreeDir)) {
        isGitWorktree = true;
      }
    }

    if (!isGitWorktree) {
      fs.mkdirSync(worktreeDir, { recursive: true });
      if (sandboxRuntime?.listFiles && sandboxRuntime?.readFile) {
        try {
          const listing = sandboxRuntime.listFiles(cleanWs, '');
          const entries = Array.isArray(listing?.entries) ? listing.entries : [];
          for (const ent of entries.slice(0, 60)) {
            if (ent?.type !== 'file' || !ent.path) continue;
            const rf = sandboxRuntime.readFile(cleanWs, ent.path, 200_000);
            if (rf?.ok && typeof rf.content === 'string') {
              const target = resolveInsideDir(worktreeDir, ent.path);
              fs.mkdirSync(path.dirname(target.absPath), { recursive: true });
              fs.writeFileSync(target.absPath, rf.content, 'utf8');
            }
          }
        } catch {}
      }
      runGitSync(worktreeDir, ['init', '-b', safeBranch]);
      runGitSync(worktreeDir, ['config', 'user.email', 'agent@ai-kb.local']);
      runGitSync(worktreeDir, ['config', 'user.name', 'AI KB Agent']);
      runGitSync(worktreeDir, ['add', '-A']);
      runGitSync(worktreeDir, ['commit', '--allow-empty', '-m', 'Initial coding session base']);
    }

    const nowIso = new Date().toISOString();
    const session = {
      sessionId,
      workspaceId: cleanWs,
      title: String(title || 'Coding Session').slice(0, 140),
      branch: safeBranch,
      baseRef: safeBase,
      repoRoot: gitOriginDir || worktreeDir,
      worktreeDir,
      isGitWorktree,
      status: 'active',
      history: createFeavlDocHistoryStore({ maxVersionsPerDoc: 40 }),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    snapshotWorkspaceFiles(session, 'base');
    sessions.set(sessionId, session);
    const pub = serializePublicSession(session);
    emitSessionEvent(sessionId, { type: 'coding_ready', session: pub });
    return { ok: true, session: pub };
  };

  const execInSession = async ({
    workspaceId = 'default',
    sessionId = '',
    command = '',
    args = [],
    cwd = '',
    timeoutMs = 20_000,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    const cleanCmd = path.basename(String(command || '').trim());
    if (!cleanCmd || !ALLOWED_CODING_COMMANDS.has(cleanCmd)) {
      return {
        ok: false,
        status: 400,
        error: `Command "${cleanCmd || '(empty)'}" is not allowlisted for coding sessions. Allowed: ${Array.from(ALLOWED_CODING_COMMANDS).join(', ')}`,
      };
    }

    const cleanArgs = (Array.isArray(args) ? args : []).map(a => String(a ?? '')).slice(0, 40);
    let execCwd = s.worktreeDir;
    if (cwd) {
      try {
        execCwd = resolveInsideDir(s.worktreeDir, cwd, { allowRoot: true }).absPath;
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid cwd') };
      }
    }

    const clampedTimeout = Math.max(1000, Math.min(60_000, Number(timeoutMs) || 20_000));
    const startedAt = Date.now();

    return await new Promise(resolve => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const child = spawn(cleanCmd, cleanArgs, {
        cwd: execCwd,
        shell: false,
        env: {
          ...process.env,
          CI: '1',
          GIT_TERMINAL_PROMPT: '0',
        },
      });
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        if (!settled) {
          settled = true;
          const durationMs = Date.now() - startedAt;
          emitSessionEvent(s.sessionId, { type: 'terminal_error', error: `Timed out after ${clampedTimeout}ms` });
          resolve({ ok: false, stdout, stderr, exitCode: 124, durationMs, error: `Command timed out after ${clampedTimeout}ms` });
        }
      }, clampedTimeout);

      child.stdout?.on('data', chunk => {
        const str = chunk.toString('utf8');
        if (stdout.length < 160_000) stdout += str;
        emitSessionEvent(s.sessionId, { type: 'terminal_chunk', stream: 'stdout', text: str });
      });
      child.stderr?.on('data', chunk => {
        const str = chunk.toString('utf8');
        if (stderr.length < 160_000) stderr += str;
        emitSessionEvent(s.sessionId, { type: 'terminal_chunk', stream: 'stderr', text: str });
      });
      child.on('error', err => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        const durationMs = Date.now() - startedAt;
        const msg = String(err?.message || 'Failed to spawn command');
        emitSessionEvent(s.sessionId, { type: 'terminal_error', error: msg });
        resolve({ ok: false, stdout, stderr: stderr || msg, exitCode: 1, durationMs, error: msg });
      });
      child.on('close', code => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        const durationMs = Date.now() - startedAt;
        s.updatedAt = new Date().toISOString();
        snapshotWorkspaceFiles(s, `exec:${cleanCmd}`);
        emitSessionEvent(s.sessionId, { type: 'terminal_done', exitCode: Number(code ?? 0), durationMs });
        resolve({
          ok: Number(code) === 0,
          stdout,
          stderr,
          exitCode: Number(code ?? 0),
          durationMs,
        });
      });
    });
  };

  const getDiff = async ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    snapshotWorkspaceFiles(s, 'diff_check');

    const numRes = runGitSync(s.worktreeDir, ['diff', '--numstat', s.baseRef || 'HEAD']);
    const patchRes = runGitSync(s.worktreeDir, ['diff', s.baseRef || 'HEAD']);
    const parsed = parseNumstatDiff(numRes.stdout);

    // Also include modified files from FeAVL if untracked by git
    const statusRes = runGitSync(s.worktreeDir, ['status', '--short']);
    const untracked = String(statusRes.stdout || '')
      .split(/\r?\n/)
      .filter(l => l.startsWith('?? '))
      .map(l => l.slice(3).trim())
      .filter(Boolean);
    for (const uPath of untracked) {
      if (!parsed.files.some(f => f.path === uPath)) {
        let lines = 0;
        try {
          lines = fs.readFileSync(path.join(s.worktreeDir, uPath), 'utf8').split(/\r?\n/).length;
        } catch {}
        parsed.files.push({ path: uPath, additions: lines, deletions: 0, untracked: true });
        parsed.totalFiles += 1;
        parsed.totalAdditions += lines;
      }
    }

    const out = {
      ok: true,
      sessionId: s.sessionId,
      branch: s.branch,
      totalFiles: parsed.totalFiles,
      totalAdditions: parsed.totalAdditions,
      totalDeletions: parsed.totalDeletions,
      files: parsed.files,
      patch: patchRes.stdout.slice(0, 120_000),
    };
    emitSessionEvent(s.sessionId, { type: 'diff', ...out });
    return out;
  };

  const diffSessionFileVersions = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    fromVersion = 'base',
    toVersion = 'latest',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    try {
      const { relPath: cleanRel } = resolveInsideDir(s.worktreeDir, relPath);
      snapshotWorkspaceFiles(s, 'history_check');
      const diff = s.history.diffVersions(cleanRel, fromVersion, toVersion);
      if (!diff.ok) return { ...diff, status: 404 };
      return { ...diff, sessionId: s.sessionId };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Diff failed') };
    }
  };

  const getFileHistory = ({ workspaceId = 'default', sessionId = '', path: relPath = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    snapshotWorkspaceFiles(s, 'history_check');
    if (relPath) {
      try {
        const { relPath: cleanRel } = resolveInsideDir(s.worktreeDir, relPath);
        const versions = s.history.listVersions(cleanRel);
        return { ok: true, sessionId: s.sessionId, path: cleanRel, versions };
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'History lookup failed') };
      }
    }
    const keys = s.history.listDocKeys();
    return {
      ok: true,
      sessionId: s.sessionId,
      files: keys.map(k => ({ path: k, versions: s.history.listVersions(k) })),
      stats: s.history.getStats(),
    };
  };

  const rollbackSessionFile = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    version = 'base',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      const targetContent = s.history.getVersionContent(cleanRel, version);
      if (targetContent === null) {
        return { ok: false, status: 404, error: `No version "${version}" found for "${cleanRel}".` };
      }
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, targetContent, 'utf8');
      const rev = s.history.commitVersion(cleanRel, targetContent, {
        source: 'rollback',
        reason: `Rolled back to version ${version}`,
      });
      s.updatedAt = new Date().toISOString();
      return { ok: true, sessionId: s.sessionId, path: cleanRel, restoredVersion: version, revision: rev };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Rollback failed') };
    }
  };

  const runDiagnostics = async ({ workspaceId = 'default', sessionId = '', relPath = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const diagnostics = [];

    let targets = [];
    if (relPath) {
      try {
        const res = resolveInsideDir(s.worktreeDir, relPath);
        if (fs.existsSync(res.absPath)) targets = [res.relPath];
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid diagnostics path') };
      }
    } else {
      const statusOut = runGitSync(s.worktreeDir, ['status', '--short']);
      targets = String(statusOut.stdout || '')
        .split(/\r?\n/)
        .map(l => l.slice(3).trim())
        .filter(Boolean)
        .slice(0, 25);
    }

    for (const fileRel of targets) {
      const abs = path.join(s.worktreeDir, fileRel);
      if (!fs.existsSync(abs)) continue;
      if (/\.(js|mjs|cjs)$/i.test(fileRel)) {
        const check = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8', timeout: 8000 });
        if (check.status !== 0) {
          diagnostics.push({
            path: fileRel,
            severity: 'error',
            engine: 'node --check',
            message: String(check.stderr || check.stdout || 'Syntax check failed').trim().slice(0, 600),
          });
        }
      } else if (/\.py$/i.test(fileRel)) {
        const pyCheck = spawnSync('python3', ['-m', 'py_compile', abs], { encoding: 'utf8', timeout: 8000 });
        if (pyCheck.status !== 0) {
          diagnostics.push({
            path: fileRel,
            severity: 'error',
            engine: 'py_compile',
            message: String(pyCheck.stderr || pyCheck.stdout || 'Python syntax check failed').trim().slice(0, 600),
          });
        }
      } else if (/\.json$/i.test(fileRel)) {
        try {
          JSON.parse(fs.readFileSync(abs, 'utf8'));
        } catch (jsonErr) {
          diagnostics.push({
            path: fileRel,
            severity: 'error',
            engine: 'json',
            message: String(jsonErr?.message || 'Invalid JSON').slice(0, 300),
          });
        }
      }
    }

    const errorCount = diagnostics.filter(d => d.severity === 'error').length;
    const warningCount = diagnostics.filter(d => d.severity === 'warning').length;
    const out = {
      ok: true,
      sessionId: s.sessionId,
      engine: 'node/python/json-syntax',
      checkedFiles: targets.length,
      errorCount,
      warningCount,
      diagnostics,
    };
    emitSessionEvent(s.sessionId, { type: 'diagnostics', ...out });
    return out;
  };

  const createPullRequestFromSession = async ({
    workspaceId = 'default',
    sessionId = '',
    title = '',
    body = '',
    baseBranch = 'main',
    remoteName = 'origin',
    githubToken = '',
    commitMessage = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    const cleanTitle = String(title || s.title || `AI KB: ${s.branch}`).trim().slice(0, 140);
    const cleanBase = String(baseBranch || 'main').trim() || 'main';
    const cleanRemote = String(remoteName || 'origin').trim().replace(/[^a-zA-Z0-9._-]/g, '') || 'origin';
    const msg = String(commitMessage || cleanTitle).trim().slice(0, 240);

    runGitSync(s.worktreeDir, ['add', '-A']);
    const statusRes = runGitSync(s.worktreeDir, ['status', '--porcelain']);
    if (statusRes.stdout.trim()) {
      const commitRes = runGitSync(s.worktreeDir, ['commit', '-m', msg]);
      if (!commitRes.ok) {
        return { ok: false, status: 400, error: commitRes.stderr || 'git commit failed' };
      }
    }

    const remoteUrlRes = runGitSync(s.worktreeDir, ['remote', 'get-url', cleanRemote]);
    const slug = parseGithubSlug(remoteUrlRes.stdout);
    if (!remoteUrlRes.ok || !slug) {
      return {
        ok: false,
        status: 400,
        error: `No GitHub remote "${cleanRemote}" configured on this coding worktree.`,
      };
    }
    if (!String(githubToken || '').trim()) {
      return {
        ok: false,
        status: 401,
        error: 'GitHub OAuth token is required to push branch and open a Pull Request. Connect GitHub in MCP Connectors.',
      };
    }

    const pushRes = runGitSync(s.worktreeDir, ['push', '-u', cleanRemote, s.branch], 30_000);
    if (!pushRes.ok) {
      return { ok: false, status: 400, error: pushRes.stderr || 'git push failed' };
    }

    const resp = await fetch(`https://api.github.com/repos/${slug.owner}/${slug.repo}/pulls`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(githubToken).trim()}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'ai-kb-coding-agent',
      },
      body: JSON.stringify({
        title: cleanTitle,
        body: String(body || ''),
        head: s.branch,
        base: cleanBase,
      }),
    });
    const prData = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error: prData?.message || `GitHub PR creation failed (${resp.status})`,
      };
    }
    return {
      ok: true,
      sessionId: s.sessionId,
      prNumber: prData.number,
      url: prData.html_url || prData.url || '',
      branch: s.branch,
      baseBranch: cleanBase,
    };
  };

  const closeSession = async ({ workspaceId = 'default', sessionId = '', removeBranch = false } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    if (s.isGitWorktree && s.repoRoot) {
      runGitSync(s.repoRoot, ['worktree', 'remove', '--force', s.worktreeDir]);
      if (removeBranch && s.branch) {
        runGitSync(s.repoRoot, ['branch', '-D', s.branch]);
      }
    }
    try {
      if (fs.existsSync(s.worktreeDir)) {
        fs.rmSync(s.worktreeDir, { recursive: true, force: true });
      }
    } catch {}
    sessions.delete(s.sessionId);
    emitSessionEvent(s.sessionId, { type: 'session_closed', sessionId: s.sessionId });
    subscribers.delete(s.sessionId);
    return { ok: true, sessionId: s.sessionId };
  };

  const dispose = () => {
    subscribers.clear();
  };

  return {
    listSessions,
    startSession,
    execInSession,
    getDiff,
    diffSessionFileVersions,
    getFileHistory,
    rollbackSessionFile,
    runDiagnostics,
    createPullRequestFromSession,
    closeSession,
    subscribeSession,
    dispose,
  };
}
