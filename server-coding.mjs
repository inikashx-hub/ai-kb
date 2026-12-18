/**
 * server-coding.mjs
 *
 * Isolated Coding Session Manager (Git Worktrees + Sandbox Scratch Workspaces,
 * Worktree File Read/Write/Edit/Patch/Glob/Grep Tools, FeAVL Revision History & Rollback,
 * TypeScript/Syntax Diagnostics, GitHub PR Creation, and Live WebSocket Event Streaming).
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createFeavlDocHistoryStore } from './web/lib/feavl-core.mjs';
import {
  applyHunksToText,
  matchCodingGlob,
  parseCodexOrUnifiedPatch,
} from './web/lib/coding-session-core.mjs';
import { normalizeWorkspaceId } from './server-sandbox.mjs';

const VALID_SESSION_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const ALLOWED_CODING_COMMANDS = new Set([
  'git',
  'node',
  'npm',
  'npx',
  'tsx',
  'bun',
  'python',
  'python3',
  'pytest',
  'tsc',
  'eslint',
  'vitest',
  'jest',
  'ruff',
  'cargo',
  'go',
  'make',
  'ls',
  'cat',
  'head',
  'tail',
  'grep',
  'rg',
  'find',
  'wc',
  'sed',
  'awk',
  'sort',
  'uniq',
  'diff',
  'mkdir',
  'cp',
  'mv',
  'touch',
  'rm',
  'echo',
  'pwd',
  'which',
]);

const TEXT_SNAPSHOT_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt',
  '.py', '.html', '.css', '.scss', '.yml', '.yaml', '.toml', '.sh',
]);

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.playwright-cli', '.next', 'build', 'coverage']);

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

function walkTrackableFiles(dir, rootDir, out = [], depth = 0, opts = {}) {
  const maxFiles = opts.maxFiles || 500;
  const maxDepth = opts.maxDepth || 8;
  const includeAllText = Boolean(opts.includeAllText);
  if (depth > maxDepth || out.length >= maxFiles) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (ent.name.startsWith('.') && ent.name !== '.env.example' && ent.name !== '.gitignore') continue;
    if (SKIP_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) {
      walkTrackableFiles(full, rootDir, out, depth + 1, opts);
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      if (!includeAllText && !TEXT_SNAPSHOT_EXTS.has(ext)) continue;
      try {
        const st = fs.statSync(full);
        if (st.size <= 512 * 1024) {
          out.push(path.relative(rootDir, full).replace(/\\/g, '/'));
        }
      } catch {}
    }
    if (out.length >= maxFiles) break;
  }
  return out;
}

function formatLineNumbered(content = '', startLine = 1, endLine = Infinity) {
  const allLines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const totalLines = allLines.length;
  const s = Math.max(1, Number(startLine) || 1);
  const e = Number.isFinite(Number(endLine)) && Number(endLine) > 0
    ? Math.min(totalLines, Number(endLine))
    : Math.min(totalLines, s + 299);
  const slice = allLines.slice(s - 1, e);
  const width = Math.max(3, String(e).length);
  const numberedContent = slice
    .map((ln, idx) => `${String(s + idx).padStart(width, ' ')}| ${ln}`)
    .join('\n');
  return {
    totalLines,
    startLine: s,
    endLine: Math.max(s - 1, Math.min(totalLines, e)),
    rawSlice: slice.join('\n'),
    numberedContent,
  };
}

function parseGitStatusMap(worktreeDir) {
  const map = new Map();
  const res = runGitSync(worktreeDir, ['status', '--short']);
  for (const line of String(res.stdout || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const code = line.slice(0, 2).trim() || 'M';
    let filePath = line.slice(3).trim();
    if (filePath.includes(' -> ')) filePath = filePath.split(' -> ').pop().trim();
    filePath = filePath.replace(/^"|"$/g, '');
    if (filePath) map.set(filePath, code);
  }
  return map;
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

function resolveTscBinary(worktreeDir) {
  const candidates = [
    path.join(worktreeDir, 'node_modules', '.bin', 'tsc'),
    path.join(process.cwd(), 'node_modules', '.bin', 'tsc'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return '';
}

function parseTscOutputLines(stdout = '', worktreeDir = '') {
  const out = [];
  const normRoot = path.resolve(worktreeDir).replace(/\\/g, '/').replace(/\/+$/, '') + '/';
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(/^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)$/);
    if (!m) continue;
    let fileRel = m[1].replace(/\\/g, '/');
    if (fileRel.startsWith(normRoot)) {
      fileRel = fileRel.slice(normRoot.length);
    } else if (path.isAbsolute(fileRel)) {
      fileRel = path.relative(worktreeDir, fileRel).replace(/\\/g, '/');
    }
    out.push({
      path: fileRel,
      line: Number.parseInt(m[2], 10),
      column: Number.parseInt(m[3], 10),
      severity: m[4] === 'warning' ? 'warning' : 'error',
      code: m[5],
      engine: 'tsc --noEmit',
      message: `${m[5]}: ${m[6].trim()}`.slice(0, 600),
    });
  }
  return out;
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
    recentFailures: Array.isArray(s.recentFailures) ? s.recentFailures.slice(-10) : [],
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  });

  const recordSessionFailure = (s, entry = {}) => {
    if (!s || typeof s !== 'object') return;
    if (!Array.isArray(s.recentFailures)) s.recentFailures = [];
    s.recentFailures.push({
      kind: String(entry.kind || 'exec_failure').slice(0, 32),
      target: String(entry.target || 'workspace').slice(0, 96),
      signature: String(entry.signature || '').slice(0, 120),
      message: String(entry.message || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      atMs: Number(entry.atMs) || Date.now(),
    });
    if (s.recentFailures.length > 20) {
      s.recentFailures = s.recentFailures.slice(-20);
    }
  };

  const clearSessionFailures = (s, kind = '', target = '') => {
    if (!s || !Array.isArray(s.recentFailures) || !s.recentFailures.length) return;
    s.recentFailures = s.recentFailures.filter(f => {
      if (kind && f.kind !== kind) return true;
      if (target && f.target !== target) return true;
      return false;
    });
  };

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

  const getSessionSummary = (workspaceId = 'default', sessionId = '') => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    return { ok: true, session: serializePublicSession(chk.session) };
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
          const listing = await sandboxRuntime.listFiles(cleanWs, '');
          const items = Array.isArray(listing?.files)
            ? listing.files
            : (Array.isArray(listing?.entries) ? listing.entries : []);
          let copied = 0;
          for (const item of items) {
            if (copied >= 150) break;
            const rawRel = typeof item === 'string' ? item : String(item?.path || item?.name || '');
            const relPath = rawRel.replace(/^\/+/, '');
            if (!relPath) continue;
            if (typeof item === 'object' && item?.type && item.type !== 'file') continue;
            const segs = relPath.split('/');
            if (segs.some(seg => seg.startsWith('.') || seg === 'node_modules')) continue;
            const rf = await sandboxRuntime.readFile(cleanWs, relPath, 200_000);
            if (rf?.ok && typeof rf.content === 'string') {
              const target = resolveInsideDir(worktreeDir, relPath);
              fs.mkdirSync(path.dirname(target.absPath), { recursive: true });
              fs.writeFileSync(target.absPath, rf.content, 'utf8');
              copied += 1;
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
      recentFailures: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    snapshotWorkspaceFiles(session, 'base');
    sessions.set(sessionId, session);
    const pub = serializePublicSession(session);
    emitSessionEvent(sessionId, { type: 'coding_ready', session: pub });
    return { ok: true, session: pub };
  };

  const listFiles = ({
    workspaceId = 'default',
    sessionId = '',
    dirPath = '',
    pattern = '**/*',
    maxResults = 150,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    try {
      const target = dirPath
        ? resolveInsideDir(s.worktreeDir, dirPath, { allowRoot: true })
        : { relPath: '', absPath: s.worktreeDir };
      if (!fs.existsSync(target.absPath)) {
        return { ok: false, status: 404, error: `Directory "${dirPath}" not found.` };
      }
      const rawFiles = walkTrackableFiles(target.absPath, s.worktreeDir, [], 0, {
        maxFiles: 800,
        maxDepth: 10,
        includeAllText: true,
      });
      const statusMap = parseGitStatusMap(s.worktreeDir);
      const cap = Math.max(1, Math.min(400, Number(maxResults) || 150));
      const matched = [];
      for (const rel of rawFiles) {
        if (pattern && pattern !== '**/*' && !matchCodingGlob(rel, pattern)) continue;
        let size = 0;
        try {
          size = fs.statSync(path.join(s.worktreeDir, rel)).size;
        } catch {}
        matched.push({
          path: rel,
          size,
          gitStatus: statusMap.get(rel) || '',
        });
        if (matched.length >= cap) break;
      }
      return {
        ok: true,
        sessionId: s.sessionId,
        pattern: String(pattern || '**/*'),
        totalMatched: matched.length,
        files: matched,
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to list files') };
    }
  };

  const readFile = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    startLine = 1,
    endLine = Infinity,
    maxChars = 48_000,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      if (!fs.existsSync(absPath)) {
        return { ok: false, status: 404, error: `File "${cleanRel}" not found in worktree.` };
      }
      const st = fs.statSync(absPath);
      if (st.isDirectory()) {
        return { ok: false, status: 400, error: `"${cleanRel}" is a directory; use code_glob to list files.` };
      }
      const raw = fs.readFileSync(absPath, 'utf8');
      const sliced = formatLineNumbered(raw, startLine, endLine);
      const versions = s.history.listVersions(cleanRel);
      return {
        ok: true,
        sessionId: s.sessionId,
        path: cleanRel,
        size: st.size,
        totalLines: sliced.totalLines,
        startLine: sliced.startLine,
        endLine: sliced.endLine,
        content: sliced.rawSlice.slice(0, maxChars),
        numberedContent: sliced.numberedContent.slice(0, maxChars),
        truncated: sliced.rawSlice.length > maxChars,
        versions,
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to read file') };
    }
  };

  const writeFile = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    content = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      const text = String(content ?? '');
      if (text.length > 512 * 1024) {
        return { ok: false, status: 400, error: 'File content exceeds 512 KB worktree limit.' };
      }
      const existed = fs.existsSync(absPath);
      if (!existed) {
        s.history.commitVersion(cleanRel, '', { source: 'base_missing' });
      }
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, text, 'utf8');
      const rev = s.history.commitVersion(cleanRel, text, { source: 'code_write_file' });
      s.updatedAt = new Date().toISOString();
      const lines = text === '' ? 0 : text.split(/\r?\n/).length;
      emitSessionEvent(s.sessionId, {
        type: 'file_changed',
        sessionId: s.sessionId,
        path: cleanRel,
        op: existed ? 'write' : 'create',
        lines,
      });
      return {
        ok: true,
        sessionId: s.sessionId,
        path: cleanRel,
        created: !existed,
        bytes: Buffer.byteLength(text, 'utf8'),
        lines,
        revision: rev,
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to write file') };
    }
  };

  const editFile = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    oldText = '',
    newText = '',
    replaceAll = false,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      if (!fs.existsSync(absPath)) {
        return { ok: false, status: 404, error: `File "${cleanRel}" not found in worktree.` };
      }
      const search = String(oldText ?? '');
      const replace = String(newText ?? '');
      if (!search) {
        return { ok: false, status: 400, error: 'oldText must be non-empty for code_edit_file.' };
      }
      const current = fs.readFileSync(absPath, 'utf8');
      // Snapshot current version first if not tracked yet
      if (s.history.listVersions(cleanRel).length === 0) {
        s.history.commitVersion(cleanRel, current, { source: 'pre_edit' });
      }

      let count = 0;
      let idx = current.indexOf(search);
      while (idx !== -1) {
        count += 1;
        idx = current.indexOf(search, idx + search.length);
      }
      if (count === 0) {
        return {
          ok: false,
          status: 400,
          error: `oldText not found in "${cleanRel}". Read the file with code_read_file first to verify exact whitespace and lines.`,
        };
      }
      if (count > 1 && !replaceAll) {
        return {
          ok: false,
          status: 400,
          error: `oldText matched ${count} occurrences in "${cleanRel}". Provide more surrounding context or pass replaceAll: true.`,
        };
      }

      const nextContent = replaceAll
        ? current.split(search).join(replace)
        : current.replace(search, () => replace);
      fs.writeFileSync(absPath, nextContent, 'utf8');
      const rev = s.history.commitVersion(cleanRel, nextContent, { source: 'code_edit_file' });
      s.updatedAt = new Date().toISOString();

      const diffRes = runGitSync(s.worktreeDir, ['diff', '--', cleanRel]);
      let diffText = String(diffRes.stdout || '').trim();
      if (!diffText && current !== nextContent) {
        const oldLines = current.replace(/\r\n/g, '\n').split('\n');
        const newLines = nextContent.replace(/\r\n/g, '\n').split('\n');
        diffText = [
          `--- a/${cleanRel}`,
          `+++ b/${cleanRel}`,
          `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
          ...oldLines.map(l => `-${l}`),
          ...newLines.map(l => `+${l}`),
        ].join('\n');
      }
      emitSessionEvent(s.sessionId, {
        type: 'file_changed',
        sessionId: s.sessionId,
        path: cleanRel,
        op: 'edit',
        replacements: count,
      });
      return {
        ok: true,
        sessionId: s.sessionId,
        path: cleanRel,
        replacements: count,
        revision: rev,
        diff: diffText.slice(0, 16_000),
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to edit file') };
    }
  };

  const applyPatch = ({
    workspaceId = 'default',
    sessionId = '',
    patch = '',
    skipDeletes = false,
    dryRun = false,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const parsed = parseCodexOrUnifiedPatch(patch);
    if (!parsed.ok) {
      return { ok: false, status: 400, error: parsed.error || 'Invalid patch payload.' };
    }

    // Phase 1: Validate all paths & dry-run every update before writing any file (atomic apply)
    const stagedWrites = [];
    const skippedDeletes = [];
    for (const op of parsed.files) {
      let target;
      try {
        target = resolveInsideDir(s.worktreeDir, op.path);
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid patch path') };
      }

      if (op.op === 'add') {
        stagedWrites.push({
          op: 'add',
          relPath: target.relPath,
          absPath: target.absPath,
          nextContent: String(op.content ?? ''),
          existed: fs.existsSync(target.absPath),
        });
      } else if (op.op === 'delete') {
        if (skipDeletes) {
          skippedDeletes.push(target.relPath);
          continue;
        }
        if (!fs.existsSync(target.absPath)) {
          return { ok: false, status: 404, error: `Cannot delete missing file "${target.relPath}".` };
        }
        stagedWrites.push({
          op: 'delete',
          relPath: target.relPath,
          absPath: target.absPath,
        });
      } else {
        if (!fs.existsSync(target.absPath)) {
          return { ok: false, status: 404, error: `Cannot patch missing file "${target.relPath}".` };
        }
        const curText = fs.readFileSync(target.absPath, 'utf8');
        if (!dryRun && s.history.listVersions(target.relPath).length === 0) {
          s.history.commitVersion(target.relPath, curText, { source: 'pre_patch' });
        }
        const applied = applyHunksToText(curText, op.hunks || []);
        if (!applied.ok) {
          return { ok: false, status: 409, error: `${target.relPath}: ${applied.error}` };
        }
        let moveTarget = null;
        if (op.moveTo) {
          try {
            moveTarget = resolveInsideDir(s.worktreeDir, op.moveTo);
          } catch (err) {
            return { ok: false, status: 400, error: String(err?.message || 'Invalid moveTo path') };
          }
        }
        stagedWrites.push({
          op: 'update',
          relPath: target.relPath,
          absPath: target.absPath,
          nextContent: applied.text,
          moveTarget,
        });
      }
    }

    if (dryRun) {
      return {
        ok: true,
        dryRunOnly: true,
        sessionId: s.sessionId,
        format: parsed.format,
        appliedFiles: stagedWrites.map(st => ({ path: st.moveTarget ? st.moveTarget.relPath : st.relPath, op: st.op, dryRun: true })),
        ...(skippedDeletes.length ? { skippedDeletes } : {}),
      };
    }

    // Phase 2: Commit staged writes to disk + FeAVL history
    const changedFiles = [];
    for (const st of stagedWrites) {
      if (st.op === 'delete') {
        try {
          const prev = fs.readFileSync(st.absPath, 'utf8');
          s.history.commitVersion(st.relPath, prev, { source: 'pre_delete' });
        } catch {}
        fs.unlinkSync(st.absPath);
        changedFiles.push({ path: st.relPath, op: 'delete' });
      } else if (st.op === 'add') {
        if (!st.existed) s.history.commitVersion(st.relPath, '', { source: 'base_missing' });
        fs.mkdirSync(path.dirname(st.absPath), { recursive: true });
        fs.writeFileSync(st.absPath, st.nextContent, 'utf8');
        s.history.commitVersion(st.relPath, st.nextContent, { source: 'code_apply_patch' });
        changedFiles.push({ path: st.relPath, op: st.existed ? 'overwrite' : 'add' });
      } else if (st.op === 'update') {
        const destAbs = st.moveTarget ? st.moveTarget.absPath : st.absPath;
        const destRel = st.moveTarget ? st.moveTarget.relPath : st.relPath;
        fs.mkdirSync(path.dirname(destAbs), { recursive: true });
        fs.writeFileSync(destAbs, st.nextContent, 'utf8');
        if (st.moveTarget && destAbs !== st.absPath && fs.existsSync(st.absPath)) {
          fs.unlinkSync(st.absPath);
        }
        s.history.commitVersion(destRel, st.nextContent, { source: 'code_apply_patch' });
        changedFiles.push({ path: destRel, op: st.moveTarget ? 'rename' : 'update' });
      }
    }

    s.updatedAt = new Date().toISOString();
    for (const cf of changedFiles) {
      emitSessionEvent(s.sessionId, { type: 'file_changed', sessionId: s.sessionId, ...cf });
    }
    return {
      ok: true,
      sessionId: s.sessionId,
      format: parsed.format,
      appliedFiles: changedFiles,
      ...(skippedDeletes.length ? { skippedDeletes } : {}),
    };
  };

  const grepFiles = ({
    workspaceId = 'default',
    sessionId = '',
    pattern = '',
    glob = '**/*',
    caseInsensitive = false,
    contextLines = 0,
    maxResults = 60,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cleanPattern = String(pattern || '');
    if (!cleanPattern.trim()) {
      return { ok: false, status: 400, error: 'Search pattern is required.' };
    }
    let rx;
    const flags = caseInsensitive ? 'i' : '';
    try {
      rx = new RegExp(cleanPattern, flags);
    } catch {
      const escaped = cleanPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      rx = new RegExp(escaped, flags);
    }

    const ctxN = Math.max(0, Math.min(3, Number(contextLines) || 0));
    const cap = Math.max(1, Math.min(150, Number(maxResults) || 60));
    const files = walkTrackableFiles(s.worktreeDir, s.worktreeDir, [], 0, {
      maxFiles: 600,
      maxDepth: 10,
      includeAllText: true,
    });

    const matches = [];
    let truncated = false;
    for (const rel of files) {
      if (glob && glob !== '**/*' && !matchCodingGlob(rel, glob)) continue;
      let raw = '';
      try {
        raw = fs.readFileSync(path.join(s.worktreeDir, rel), 'utf8');
      } catch {
        continue;
      }
      if (raw.includes('\0')) continue;
      const lines = raw.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const m = rx.exec(lines[i]);
        if (!m) continue;
        matches.push({
          path: rel,
          line: i + 1,
          column: (m.index ?? 0) + 1,
          text: lines[i].slice(0, 320),
          ...(ctxN > 0
            ? {
                before: lines.slice(Math.max(0, i - ctxN), i).map(l => l.slice(0, 220)),
                after: lines.slice(i + 1, i + 1 + ctxN).map(l => l.slice(0, 220)),
              }
            : {}),
        });
        if (matches.length >= cap) {
          truncated = true;
          break;
        }
      }
      if (truncated) break;
    }

    return {
      ok: true,
      sessionId: s.sessionId,
      pattern: cleanPattern,
      glob: String(glob || '**/*'),
      totalMatches: matches.length,
      truncated,
      matches,
    };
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
      const execTarget = `${cleanCmd}${cleanArgs[0] ? ` ${cleanArgs[0]}` : ''}`.slice(0, 96);
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        if (!settled) {
          settled = true;
          const durationMs = Date.now() - startedAt;
          recordSessionFailure(s, {
            kind: 'exec_failure',
            target: execTarget,
            signature: `${cleanCmd}:${cleanArgs[0] || ''}:timeout`,
            message: `Timed out after ${clampedTimeout}ms`,
            atMs: Date.now(),
          });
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
        recordSessionFailure(s, {
          kind: 'exec_failure',
          target: execTarget,
          signature: `${cleanCmd}:${cleanArgs[0] || ''}:spawn_err`,
          message: msg,
          atMs: Date.now(),
        });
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
        const exitCode = Number(code ?? 0);
        if (exitCode !== 0) {
          recordSessionFailure(s, {
            kind: 'exec_failure',
            target: execTarget,
            signature: `${cleanCmd}:${cleanArgs[0] || ''}:exit_${exitCode}`,
            message: String(stderr || stdout || `Exited with status ${exitCode}`),
            atMs: Date.now(),
          });
        } else {
          clearSessionFailures(s, 'exec_failure', execTarget);
        }
        emitSessionEvent(s.sessionId, { type: 'terminal_done', exitCode, durationMs });
        resolve({
          ok: Number(code) === 0,
          stdout,
          stderr,
          exitCode,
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
    const untrackedPatches = [];
    for (const uPath of untracked) {
      if (!parsed.files.some(f => f.path === uPath)) {
        let content = '';
        let lines = 0;
        try {
          content = fs.readFileSync(path.join(s.worktreeDir, uPath), 'utf8');
          lines = content ? content.split(/\r?\n/).length : 0;
        } catch {}
        parsed.files.push({ path: uPath, additions: lines, deletions: 0, untracked: true });
        parsed.totalFiles += 1;
        parsed.totalAdditions += lines;
        if (content && untrackedPatches.length < 10) {
          const addedLines = content.split(/\r?\n/).slice(0, 80).map(l => `+${l}`).join('\n');
          untrackedPatches.push(`diff --git a/${uPath} b/${uPath}\nnew file\n--- /dev/null\n+++ b/${uPath}\n@@ -0,0 +1,${Math.min(lines, 80)} @@\n${addedLines}`);
        }
      }
    }

    const fullPatch = [patchRes.stdout, ...untrackedPatches].filter(Boolean).join('\n').slice(0, 120_000);
    const out = {
      ok: true,
      sessionId: s.sessionId,
      branch: s.branch,
      totalFiles: parsed.totalFiles,
      totalAdditions: parsed.totalAdditions,
      totalDeletions: parsed.totalDeletions,
      files: parsed.files,
      patch: fullPatch,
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
      let resolvedVersion = version;
      if (String(version || '').trim().toLowerCase() === 'previous') {
        const versions = s.history.listVersions(cleanRel);
        resolvedVersion = versions.length >= 2 ? String(versions[versions.length - 2].version) : 'base';
      }
      const targetContent = s.history.getVersionContent(cleanRel, resolvedVersion);
      if (targetContent === null) {
        return { ok: false, status: 404, error: `No version "${resolvedVersion}" found for "${cleanRel}".` };
      }
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, targetContent, 'utf8');
      const rev = s.history.commitVersion(cleanRel, targetContent, {
        source: 'rollback',
        reason: `Rolled back to version ${resolvedVersion}`,
      });
      s.updatedAt = new Date().toISOString();
      emitSessionEvent(s.sessionId, {
        type: 'file_changed',
        sessionId: s.sessionId,
        path: cleanRel,
        op: 'rollback',
      });
      return { ok: true, sessionId: s.sessionId, path: cleanRel, restoredVersion: resolvedVersion, revision: rev };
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
        .slice(0, 30);
    }

    let usedTsc = false;
    const tsTargets = targets.filter(t => /\.(ts|tsx)$/i.test(t));
    const tscBin = resolveTscBinary(s.worktreeDir);
    if (tscBin && (tsTargets.length > 0 || (!relPath && fs.existsSync(path.join(s.worktreeDir, 'tsconfig.json'))))) {
      usedTsc = true;
      const hasTsconfig = fs.existsSync(path.join(s.worktreeDir, 'tsconfig.json'));
      const tscArgs = hasTsconfig
        ? ['--noEmit', '--pretty', 'false']
        : ['--noEmit', '--pretty', 'false', '--target', 'ES2022', '--moduleResolution', 'bundler', ...tsTargets.slice(0, 10)];
      const tscRun = spawnSync(tscBin, tscArgs, {
        cwd: s.worktreeDir,
        encoding: 'utf8',
        timeout: 25_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const parsedTsc = parseTscOutputLines(`${tscRun.stdout || ''}\n${tscRun.stderr || ''}`, s.worktreeDir);
      for (const item of parsedTsc) {
        if (relPath && item.path !== relPath && !item.path.endsWith(`/${relPath}`)) continue;
        diagnostics.push(item);
        if (diagnostics.length >= 40) break;
      }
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
    if (errorCount > 0) {
      for (const d of diagnostics.filter(x => x.severity === 'error').slice(0, 3)) {
        recordSessionFailure(s, {
          kind: 'diagnostics',
          target: d.path || relPath || 'workspace',
          signature: `${d.engine || 'diag'}:${d.path || ''}:${String(d.message || '').slice(0, 48)}`,
          message: d.message || 'Diagnostic check failed',
          atMs: Date.now(),
        });
      }
    } else {
      clearSessionFailures(s, 'diagnostics', relPath || '');
    }
    const out = {
      ok: true,
      sessionId: s.sessionId,
      engine: usedTsc ? 'tsc+node/python/json' : 'node/python/json-syntax',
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
    draft = false,
    localCommitOnly = false,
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
    let commitCreated = false;
    if (statusRes.stdout.trim()) {
      const commitRes = runGitSync(s.worktreeDir, ['commit', '-m', msg]);
      if (!commitRes.ok) {
        return { ok: false, status: 400, error: commitRes.stderr || 'git commit failed' };
      }
      commitCreated = true;
    }

    if (localCommitOnly) {
      return {
        ok: true,
        localCommitOnly: true,
        commitCreated,
        sessionId: s.sessionId,
        branch: s.branch,
        baseBranch: cleanBase,
      };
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
        ...(draft ? { draft: true } : {}),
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
      draft: Boolean(draft || prData?.draft),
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
    getSessionSummary,
    startSession,
    listFiles,
    readFile,
    writeFile,
    editFile,
    applyPatch,
    grepFiles,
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
