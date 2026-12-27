import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  compileRepoPolicies,
  isRepoRuleFilename,
  layerRepoRuleFiles,
} from '../web/lib/coding-session-core.mjs';
import { runStaticDiagnostics } from '../code/workspace-core.mjs';

export const TEXT_SNAPSHOT_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt',
  '.py', '.html', '.css', '.scss', '.yml', '.yaml', '.toml', '.sh',
]);

export const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.playwright-cli', '.next', 'build', 'coverage']);

export function sanitizeRelPath(relPath = '') {
  const clean = String(relPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) return '';
  if (clean.includes('\0') || clean.split('/').some(seg => seg === '..' || seg === '.git')) {
    throw new Error(`Invalid relative path: "${relPath}"`);
  }
  return clean;
}

export function resolveInsideDir(rootDir, relPath = '', { allowRoot = false } = {}) {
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

export function runGitSync(cwd, args = [], timeoutMs = 15_000, envOverride = null) {
  const out = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
    ...(envOverride ? { env: { ...process.env, ...envOverride } } : {}),
  });
  return {
    ok: out.status === 0 && !out.error,
    exitCode: typeof out.status === 'number' ? out.status : 1,
    stdout: String(out.stdout || ''),
    stderr: String(out.stderr || (out.error ? out.error.message : '') || ''),
  };
}

const VALID_TREE_OID_RE = /^[a-f0-9]{40,64}$/i;
const READ_ONLY_GIT_SUBCOMMANDS = new Set([
  'status',
  'diff',
  'log',
  'show',
  'rev-parse',
  'ls-files',
  'ls-tree',
  'cat-file',
  'describe',
  'blame',
  'grep',
]);
const READ_ONLY_BASIC_COMMANDS = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'pwd',
  'echo',
  'which',
  'stat',
]);

/**
 * Classifies commands that cannot mutate worktree files so read-only checks
 * skip snapshot overhead while every potentially mutating exec is wrapped in
 * an atomic temp-index snapshot (arXiv:2512.12806).
 */
export function isReadOnlyExecCommand(cmd = '', args = []) {
  const base = path.basename(String(cmd || '').trim());
  const list = (Array.isArray(args) ? args : []).map(a => String(a ?? ''));
  if (READ_ONLY_BASIC_COMMANDS.has(base)) return true;
  if (base === 'git') {
    const sub = list[0] || '';
    if (READ_ONLY_GIT_SUBCOMMANDS.has(sub)) return true;
    if (sub === 'branch' && (list.length === 1 || ['--show-current', '-l', '--list', '-a', '--all', '-v', '-vv'].includes(list[1]))) {
      return true;
    }
    return false;
  }
  if (list.length === 1 && (list[0] === '--version' || list[0] === '-v' || list[0] === '-V')) {
    return true;
  }
  return false;
}

function makeTempGitIndexPath() {
  return path.join(os.tmpdir(), `aikb-tx-idx-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
}

function cleanupTempFile(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.warn(`[coding-worktree-helpers] cleanupTempFile failed for ${filePath}:`, String(err?.message || err));
    }
  }
}

/**
 * Captures the full tracked + untracked (non-ignored) worktree state into a
 * content-addressed Git tree object using a temporary GIT_INDEX_FILE so the
 * real .git/index, HEAD, and refs/stash remain completely untouched.
 */
export function captureWorktreeSnapshot(worktreeDir) {
  const t0 = Date.now();
  if (!worktreeDir || !fs.existsSync(path.join(worktreeDir, '.git'))) {
    return { ok: false, mode: 'none', treeOid: '', paths: new Set(), durationMs: Date.now() - t0, error: 'Not a git worktree.' };
  }
  const tmpIdx = makeTempGitIndexPath();
  try {
    const env = { GIT_INDEX_FILE: tmpIdx };
    const addRes = runGitSync(worktreeDir, ['add', '-A'], 15_000, env);
    if (!addRes.ok) {
      return { ok: false, mode: 'git_temp_index', treeOid: '', paths: new Set(), durationMs: Date.now() - t0, error: addRes.stderr || 'git add -A failed' };
    }
    const treeRes = runGitSync(worktreeDir, ['write-tree'], 15_000, env);
    const treeOid = String(treeRes.stdout || '').trim();
    if (!treeRes.ok || !VALID_TREE_OID_RE.test(treeOid)) {
      return { ok: false, mode: 'git_temp_index', treeOid: '', paths: new Set(), durationMs: Date.now() - t0, error: treeRes.stderr || 'git write-tree failed' };
    }
    const lsRes = runGitSync(worktreeDir, ['ls-tree', '-r', '-z', '--name-only', treeOid], 15_000);
    const paths = new Set(
      lsRes.ok
        ? String(lsRes.stdout || '').split('\0').filter(Boolean)
        : []
    );
    return { ok: true, mode: 'git_temp_index', treeOid, paths, durationMs: Date.now() - t0 };
  } catch (err) {
    return { ok: false, mode: 'git_temp_index', treeOid: '', paths: new Set(), durationMs: Date.now() - t0, error: String(err?.message || err) };
  } finally {
    cleanupTempFile(tmpIdx);
  }
}

export function listSnapshotChangedPaths(worktreeDir, snapshot) {
  if (!snapshot?.ok || !VALID_TREE_OID_RE.test(snapshot.treeOid || '')) {
    return { ok: false, changed: false, afterTreeOid: '', paths: [] };
  }
  const tmpIdx = makeTempGitIndexPath();
  try {
    const env = { GIT_INDEX_FILE: tmpIdx };
    const addRes = runGitSync(worktreeDir, ['add', '-A'], 15_000, env);
    if (!addRes.ok) return { ok: false, changed: false, afterTreeOid: '', paths: [] };
    const treeRes = runGitSync(worktreeDir, ['write-tree'], 15_000, env);
    const afterTreeOid = String(treeRes.stdout || '').trim();
    if (!treeRes.ok || !VALID_TREE_OID_RE.test(afterTreeOid)) {
      return { ok: false, changed: false, afterTreeOid: '', paths: [] };
    }
    if (afterTreeOid === snapshot.treeOid) {
      return { ok: true, changed: false, afterTreeOid, paths: [] };
    }
    const diffRes = runGitSync(worktreeDir, ['diff', '-z', '--name-only', snapshot.treeOid, afterTreeOid], 15_000);
    const paths = diffRes.ok
      ? String(diffRes.stdout || '').split('\0').filter(Boolean)
      : [];
    return { ok: true, changed: paths.length > 0, afterTreeOid, paths };
  } finally {
    cleanupTempFile(tmpIdx);
  }
}

export function restoreWorktreeSnapshot(worktreeDir, snapshot) {
  const t0 = Date.now();
  if (!snapshot?.ok || !VALID_TREE_OID_RE.test(snapshot.treeOid || '')) {
    return { ok: false, restored: false, removedPaths: [], durationMs: Date.now() - t0, error: 'Invalid snapshot.' };
  }
  const tmpIdx = makeTempGitIndexPath();
  const removedPaths = [];
  try {
    const curLs = runGitSync(worktreeDir, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], 15_000);
    const candidateDirs = new Set();
    if (curLs.ok) {
      const currentFiles = String(curLs.stdout || '').split('\0').filter(Boolean);
      for (const rel of currentFiles) {
        if (!snapshot.paths.has(rel)) {
          try {
            const { absPath } = resolveInsideDir(worktreeDir, rel);
            if (fs.existsSync(absPath)) {
              const st = fs.lstatSync(absPath);
              if (st.isFile() || st.isSymbolicLink()) {
                fs.unlinkSync(absPath);
                removedPaths.push(rel);
                const parentRel = path.posix.dirname(rel);
                if (parentRel && parentRel !== '.') candidateDirs.add(parentRel);
              }
            }
          } catch (err) {
            console.warn('[coding-worktree-helpers] inspect directory entry failed:', String(err?.message || err));
          }
        }
      }
    }
    const env = { GIT_INDEX_FILE: tmpIdx };
    const readRes = runGitSync(worktreeDir, ['read-tree', snapshot.treeOid], 15_000, env);
    if (!readRes.ok) {
      return { ok: false, restored: false, removedPaths, durationMs: Date.now() - t0, error: readRes.stderr || 'git read-tree failed' };
    }
    const checkoutRes = runGitSync(worktreeDir, ['checkout-index', '-a', '-f'], 15_000, env);
    if (!checkoutRes.ok) {
      return { ok: false, restored: false, removedPaths, durationMs: Date.now() - t0, error: checkoutRes.stderr || 'git checkout-index failed' };
    }
    const sortedDirs = Array.from(candidateDirs).sort((a, b) => b.length - a.length);
    for (const relDir of sortedDirs) {
      try {
        const { absPath } = resolveInsideDir(worktreeDir, relDir);
        let cur = absPath;
        const realRoot = fs.realpathSync(worktreeDir);
        for (let depth = 0; depth < 6; depth += 1) {
          if (!cur || cur === realRoot || !cur.startsWith(realRoot + path.sep)) break;
          const entries = fs.readdirSync(cur);
          if (entries.length > 0) break;
          fs.rmdirSync(cur);
          cur = path.dirname(cur);
        }
      } catch (err) {
        if (err?.code !== 'ENOENT' && err?.code !== 'ENOTEMPTY') {
          console.warn('[coding-worktree-helpers] remove empty directory failed:', String(err?.message || err));
        }
      }
    }
    return { ok: true, restored: true, treeOid: snapshot.treeOid, removedPaths, durationMs: Date.now() - t0 };
  } catch (err) {
    return { ok: false, restored: false, removedPaths, durationMs: Date.now() - t0, error: String(err?.message || err) };
  } finally {
    cleanupTempFile(tmpIdx);
  }
}

export function hydrateSnapshotFromTreeOid(worktreeDir, treeOid) {
  const cleanOid = String(treeOid || '').trim();
  if (!worktreeDir || !VALID_TREE_OID_RE.test(cleanOid)) {
    return { ok: false, mode: 'git_tree_oid', treeOid: '', paths: new Set(), error: 'Invalid tree OID.' };
  }
  if (!fs.existsSync(path.join(worktreeDir, '.git'))) {
    return { ok: false, mode: 'none', treeOid: '', paths: new Set(), error: 'Not a git worktree.' };
  }
  const typeRes = runGitSync(worktreeDir, ['cat-file', '-t', cleanOid], 10_000);
  if (!typeRes.ok || String(typeRes.stdout || '').trim() !== 'tree') {
    return { ok: false, mode: 'git_tree_oid', treeOid: cleanOid, paths: new Set(), error: `Tree object "${cleanOid}" not found in worktree.` };
  }
  const lsRes = runGitSync(worktreeDir, ['ls-tree', '-r', '-z', '--name-only', cleanOid], 15_000);
  if (!lsRes.ok) {
    return { ok: false, mode: 'git_tree_oid', treeOid: cleanOid, paths: new Set(), error: lsRes.stderr || 'git ls-tree failed' };
  }
  const paths = new Set(String(lsRes.stdout || '').split('\0').filter(Boolean));
  return { ok: true, mode: 'git_tree_oid', treeOid: cleanOid, paths, durationMs: 0 };
}

export function checkChangedFilesDiagnosticsDelta(worktreeDir, snapshot, changedPaths = []) {
  let baselineErrors = 0;
  let afterErrors = 0;
  const regressions = [];
  const cap = changedPaths.slice(0, 40);
  for (const rel of cap) {
    const ext = path.extname(rel).toLowerCase();
    if (!TEXT_SNAPSHOT_EXTS.has(ext)) continue;
    let preErr = 0;
    if (snapshot?.ok && snapshot.paths?.has(rel)) {
      const showRes = runGitSync(worktreeDir, ['show', `${snapshot.treeOid}:${rel}`], 10_000);
      if (showRes.ok && showRes.stdout.length <= 256 * 1024) {
        const dPre = runStaticDiagnostics(showRes.stdout, rel);
        preErr = dPre && !dPre.ok ? Math.max(1, Number(dPre.errorCount || (dPre.diagnostics || []).length || 1)) : 0;
      }
    }
    let postErr = 0;
    let postSummary = '';
    try {
      const { absPath } = resolveInsideDir(worktreeDir, rel);
      if (fs.existsSync(absPath)) {
        const st = fs.statSync(absPath);
        if (st.isFile() && st.size <= 256 * 1024) {
          const content = fs.readFileSync(absPath, 'utf8');
          const dPost = runStaticDiagnostics(content, rel);
          if (dPost && !dPost.ok) {
            postErr = Math.max(1, Number(dPost.errorCount || (dPost.diagnostics || []).length || 1));
            postSummary = String(dPost.summary || 'syntax error');
          }
        }
      }
    } catch (err) {
      console.warn('[coding-worktree-helpers] baseline/post diagnostic check failed:', String(err?.message || err));
    }
    baselineErrors += preErr;
    afterErrors += postErr;
    if (postErr > preErr) {
      regressions.push({ path: rel, preErrors: preErr, postErrors: postErr, summary: postSummary });
    }
  }
  return { baselineErrors, afterErrors, regressed: afterErrors > baselineErrors, regressions };
}

function collectRuleFilesInRoot(rootDir, scopeDefault = 'root', maxDepth = 5, maxFiles = 24) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;
  let realRoot = '';
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    return results;
  }
  const walk = (dir, depth) => {
    if (depth > maxDepth || results.length >= maxFiles) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (results.length >= maxFiles) break;
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.')) continue;
        walk(path.join(dir, ent.name), depth + 1);
      } else if (ent.isFile() && isRepoRuleFilename(ent.name)) {
        const full = path.join(dir, ent.name);
        try {
          const realTarget = fs.realpathSync(full);
          if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) continue;
          const st = fs.statSync(full);
          if (st.size > 256 * 1024) continue;
          const rel = path.relative(realRoot, full).replace(/\\/g, '/');
          const content = fs.readFileSync(full, 'utf8');
          if (!content.trim()) continue;
          results.push({
            path: rel,
            name: ent.name,
            scope: scopeDefault === 'user' ? 'user' : depth === 0 ? 'root' : 'subdir',
            content,
            modifiedAt: st.mtime.toISOString(),
          });
        } catch (err) {
          console.warn('[coding-worktree-helpers] rule file discovery read failed:', String(err?.message || err));
        }
      }
    }
  };
  walk(realRoot, 0);
  return results;
}

export function discoverRepoRulesFromDir(
  repoRoot = '',
  { activePath = '', userRulesDir = '', maxFileChars = 4000, maxTotalChars = 14_000, maxFiles = 16 } = {}
) {
  const entries = [];
  if (userRulesDir && fs.existsSync(userRulesDir)) {
    const userEntries = collectRuleFilesInRoot(userRulesDir, 'user', 1, 6);
    for (const ue of userEntries) {
      entries.push({ ...ue, path: `~/.aikb/${ue.name}`, scope: 'user' });
    }
  }
  if (repoRoot && fs.existsSync(repoRoot)) {
    const repoEntries = collectRuleFilesInRoot(repoRoot, 'root', 5, 24);
    entries.push(...repoEntries);
  }
  const layered = layerRepoRuleFiles(entries, {
    activePath: String(activePath || '').trim(),
    maxFileChars,
    maxTotalChars,
    maxFiles,
  });
  let prTemplateContent = '';
  let prTemplatePath = '';
  if (repoRoot && fs.existsSync(repoRoot)) {
    let realRoot = '';
    try {
      realRoot = fs.realpathSync(repoRoot);
    } catch {
      realRoot = '';
    }
    if (realRoot) {
      const candidates = [
        '.github/PULL_REQUEST_TEMPLATE.md',
        '.github/pull_request_template.md',
        'PULL_REQUEST_TEMPLATE.md',
      ];
      for (const rel of candidates) {
        try {
          const full = path.join(realRoot, rel);
          if (!fs.existsSync(full)) continue;
          const lst = fs.lstatSync(full);
          if (lst.isSymbolicLink() || !lst.isFile() || lst.size > 64 * 1024) continue;
          const realFile = fs.realpathSync(full);
          if (realFile !== realRoot && !realFile.startsWith(realRoot + path.sep)) continue;
          prTemplateContent = fs.readFileSync(realFile, 'utf8');
          prTemplatePath = rel;
          break;
        } catch (err) {
          if (err?.code !== 'ENOENT') {
            console.warn('[coding-worktree-helpers] PR template discovery read failed:', String(err?.message || err));
          }
        }
      }
    }
  }
  const policies = compileRepoPolicies(layered.files || [], { prTemplateContent });
  return {
    ok: true,
    rootDir: repoRoot ? path.basename(repoRoot) : '',
    ...layered,
    ...(prTemplatePath ? { prTemplatePath } : {}),
    policies,
  };
}

export function walkTrackableFiles(dir, rootDir, out = [], depth = 0, opts = {}) {
  const maxFiles = opts.maxFiles || 5_000;
  const maxDepth = opts.maxDepth || 16;
  const maxFileSizeBytes = opts.maxFileSizeBytes || 4 * 1024 * 1024;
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
        if (st.size <= maxFileSizeBytes) {
          out.push(path.relative(rootDir, full).replace(/\\/g, '/'));
        }
      } catch (err) {
        console.warn(`[coding-worktree-helpers] stat failed for ${full}:`, String(err?.message || err));
      }
    }
    if (out.length >= maxFiles) break;
  }
  return out;
}

export function formatLineNumbered(content = '', startLine = 1, endLine = Infinity) {
  const normalized = String(content || '').replace(/\r\n/g, '\n');
  if (normalized.length === 0) {
    return {
      totalLines: 0,
      startLine: 0,
      endLine: 0,
      hasMoreBefore: false,
      hasMoreAfter: false,
      nextStartLine: null,
      rawSlice: '',
      numberedContent: '',
      emptyNote: '(empty file — 0 lines)',
    };
  }
  const allLines = normalized.split('\n');
  const totalLines = allLines.length;
  const s = Math.max(1, Math.min(totalLines, Number(startLine) || 1));
  const e = Number.isFinite(Number(endLine)) && Number(endLine) > 0
    ? Math.min(totalLines, Number(endLine))
    : Math.min(totalLines, s + 119);
  const slice = allLines.slice(s - 1, e);
  const width = Math.max(3, String(e).length);
  const numberedContent = slice
    .map((ln, idx) => `${String(s + idx).padStart(width, ' ')}| ${ln}`)
    .join('\n');
  const clampedEnd = Math.max(s - 1, Math.min(totalLines, e));
  return {
    totalLines,
    startLine: s,
    endLine: clampedEnd,
    hasMoreBefore: s > 1,
    hasMoreAfter: clampedEnd < totalLines,
    nextStartLine: clampedEnd < totalLines ? clampedEnd + 1 : null,
    rawSlice: slice.join('\n'),
    numberedContent,
    emptyNote: '',
  };
}

export function parseGitStatusMap(worktreeDir) {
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

export function parseNumstatDiff(stdout = '') {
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

export function parseGithubSlug(remoteUrl = '') {
  const s = String(remoteUrl || '').trim();
  const m =
    s.match(/^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/i) ||
    s.match(/^https?:\/\/(?:[^@]+@)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2] };
}

export function resolveTscBinary(worktreeDir) {
  const candidates = [
    path.join(worktreeDir, 'node_modules', '.bin', 'tsc'),
    path.join(process.cwd(), 'node_modules', '.bin', 'tsc'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return '';
}

export function parseTscOutputLines(stdout = '', worktreeDir = '') {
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
