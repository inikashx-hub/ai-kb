/**
 * server-coding.mjs
 *
 * Isolated Coding Session Manager (Git Worktrees + Sandbox Scratch Workspaces,
 * Worktree File Read/Write/Edit/Patch/Glob/Grep Tools, FeAVL Revision History & Rollback,
 * TypeScript/Syntax Diagnostics, GitHub PR Creation, and Live WebSocket Event Streaming).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createFeavlDocHistoryStore } from './web/lib/feavl-core.mjs';
import {
  applyHunksToText,
  buildInlineReviewComment,
  buildShipChecklistSummary,
  buildTurnCheckpointRecord,
  appendProvenanceEdge,
  canClaimTeamTask,
  compileRepoPolicies,
  computeRenamePreviewSummary,
  createTeamMessageRecord,
  createTeamPermissionRequest,
  createTeamTaskRecord,
  diagnoseSkillsHealth,
  evaluateExpectedWorktreeEpoch,
  evaluateHookRunOutcome,
  evaluatePluginBundle,
  evaluateRepoPolicies,
  formatLspSymbolKind,
  getHooksForEvent,
  getLspServerForPath,
  isRepoRuleFilename,
  layerRepoRuleFiles,
  lineColFromOffset,
  matchCodingGlob,
  normalizeEditPlan,
  normalizeHookEventName,
  normalizeProvenanceIds,
  offsetFromLineCol,
  parseCodexOrUnifiedPatch,
  parseHooksConfigJson,
  parseLspConfigJson,
  parsePluginManifestJson,
  parseSkillMarkdown,
  quarantineProvenanceSubgraph,
  runBuiltinPreToolHook,
  runStaticSecurityAudit,
  splitCodingShellCommand,
  summarizeTeamState,
  DEFAULT_EGRESS_NETWORK_POLICY,
  DEFAULT_PERMISSION_POLICY,
  SANDBOX_DENIED_CREDENTIAL_SUBPATHS,
  buildAllowlistedEgressEnv,
  buildIdeIntegrationConfig,
  buildSandboxedSpawnSpec,
  buildTeleportSessionBundle,
  detectHardBlockedCommand,
  evaluateExecutionPermission,
  normalizePermissionMode,
  normalizePermissionPolicy,
  normalizePortableSurface,
  redactBrokeredSecretsFromOutput,
  sanitizeSandboxEnv,
  validateTeleportSessionBundle,
  CODE_PACK_SLOT_IDS,
  buildCodePackBriefSummary,
  serializePublicConnectorBinding,
  validateRepoConnectorInput,
  appendStratumL2LedgerEntry,
  buildShipStratumPayload,
  computeGitCoChangeEdges,
  createEmptyStratumStore,
  evaluateStratumL1ProvenanceGate,
  markStaleL1Notes,
  normalizeStratumStore,
  recordStratumL1Hits,
  reverifyStaleStratumL1Notes,
  selectRelevantStratumContext,
  summarizeSymbolGraphForStratum,
  upsertStratumL1Note,
  checkSymbolSignatureCompatibility,
  computeTaskBoardReadiness,
  createLeaseRecord,
  detectTaskBoardDagCycle,
  evaluateWriteLeaseConflict,
  parseSubagentFrontmatter,
  pruneExpiredLeases,
  resolveSubagentToolAllowlist,
  DEFAULT_DELTABOX_MAX_CHECKPOINTS,
  buildDeltaBoxTimelineSummary,
  createDeltaBoxCheckpointRecord,
  isValidDeltaBoxTreeOid,
  pruneDeltaBoxStack,
  selectBacktrackTarget,
  shouldDedupDeltaBoxCheckpoint,
  HOOK_BLOCKING_EXIT_CODE,
  HOOK_EVENT_DESCRIPTIONS,
  isAutoFormatOrLintHook,
  isBlockingHookExitCode,
  summarizeBlockingHookFeedback,
  PATCH_VERIFICATION_ASPECTS,
  buildAspectVerifierPrompt,
  buildRetraceReconciliationPrompt,
  buildRetraceReconstructionPrompt,
  computePatchVerificationReport,
  detectUiFilesChanged,
  parseAspectVerifierResult,
  parseRetraceReconciliation,
  parseRetraceReconstruction,
  analyzeDeltaResidue,
  revertHunksFromFileContent,
  buildPdrRefinementPrompt,
  buildUltracodeCandidateSpecs,
  clampUltracodeK,
  compressCandidateTrajectory,
  distillFailureModesForPdr,
  runRecursiveTournamentVoting,
  shouldTriggerPdrRound,
  LEGO_RL_SCHEMA_VERSION,
  createLegoRlTrajectoryBuilder,
  serializeLegoRlTrajectoryJsonl,
  parseGitPluginSpec,
  parseServerSkillCommand,
  resolveServerSkillMatch,
} from './web/lib/coding-session-core.mjs';
import { normalizeWorkspaceId } from './server-sandbox.mjs';
import { buildCodeGraph, localizeRelevantFiles } from './code/repo-graph.mjs';
import {
  applyExactEdit,
  applySymbolEdit,
  computeLineDiff,
  decideVisualScreenshotEscalation,
  evaluateMinimalEditGuardrail,
  evaluatePreviewProbeBoundary,
  extractDeterministicDomProbeFromHtml,
  parseSymbolHeader,
  runStaticDiagnostics,
  validateLocalDevServerUrl,
} from './code/workspace-core.mjs';
import {
  compactContext,
  prepareAgentContext,
  runWithAdmissionGate,
} from './code/agent-core.mjs';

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

function runGitSync(cwd, args = [], timeoutMs = 15_000, envOverride = null) {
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
  } catch {}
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
    // 1. Delete any newly created tracked/untracked (non-ignored) files not in snapshot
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
          } catch {}
        }
      }
    }
    // 2. Restore exact file bytes/modes from snapshot tree via isolated temp index
    const env = { GIT_INDEX_FILE: tmpIdx };
    const readRes = runGitSync(worktreeDir, ['read-tree', snapshot.treeOid], 15_000, env);
    if (!readRes.ok) {
      return { ok: false, restored: false, removedPaths, durationMs: Date.now() - t0, error: readRes.stderr || 'git read-tree failed' };
    }
    const checkoutRes = runGitSync(worktreeDir, ['checkout-index', '-a', '-f'], 15_000, env);
    if (!checkoutRes.ok) {
      return { ok: false, restored: false, removedPaths, durationMs: Date.now() - t0, error: checkoutRes.stderr || 'git checkout-index failed' };
    }
    // 3. Best-effort cleanup of empty directories left behind by removed files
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
      } catch {}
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

function checkChangedFilesDiagnosticsDelta(worktreeDir, snapshot, changedPaths = []) {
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
    } catch {}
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
        } catch {}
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
        } catch {}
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
  microVmWorker = null,
  egressProxy = null,
  credentialBroker = null,
  ensureCredentialBroker = null,
  jobStore = null,
  getJobStore = null,
  onBroadcast = null,
  onTaskComplete = null,
  maxBgTasksPerWorkspace = 8,
} = {}) {
  let bgJobStoreRef = jobStore;
  let bgGetJobStoreFn = getJobStore;
  let bgOnBroadcastFn = onBroadcast;
  let bgOnTaskCompleteFn = onTaskComplete;
  const bgTasks = new Map();
  const BG_TASK_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
  const MAX_BG_LOG_CHARS = 240_000;
  const MAX_BG_TASKS_PER_WS = Math.max(1, Math.min(32, Number(maxBgTasksPerWorkspace) || 8));
  const resolveJobStore = () => {
    if (typeof bgGetJobStoreFn === 'function') {
      try {
        const s = bgGetJobStoreFn();
        if (s) return s;
      } catch {}
    }
    return bgJobStoreRef || null;
  };
  const attachBackgroundRuntime = ({
    jobStore: nextStore,
    getJobStore: nextGetStore,
    onBroadcast: nextBroadcast,
    onTaskComplete: nextOnComplete,
  } = {}) => {
    if (nextStore !== undefined) bgJobStoreRef = nextStore;
    if (nextGetStore !== undefined) bgGetJobStoreFn = nextGetStore;
    if (nextBroadcast !== undefined) bgOnBroadcastFn = nextBroadcast;
    if (nextOnComplete !== undefined) bgOnTaskCompleteFn = nextOnComplete;
    return { ok: true };
  };
  const resolveCredentialBroker = async () => {
    if (credentialBroker && typeof credentialBroker.rpc === 'function') return credentialBroker;
    if (typeof ensureCredentialBroker === 'function') {
      try {
        const b = await ensureCredentialBroker();
        if (b && typeof b.rpc === 'function') return b;
      } catch {}
    }
    return null;
  };
  const resolvedDataDir = path.resolve(dataDir || path.join(process.cwd(), '.data'));
  fs.mkdirSync(resolvedDataDir, { recursive: true });

  const writeJsonAtomicSync = (filePath, payload, mode = 0o600) => {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode });
    fs.renameSync(tmpPath, filePath);
    try { fs.chmodSync(filePath, mode); } catch {}
  };

  const localKeysFilePath = path.resolve(resolvedDataDir, '.local-keys.json');
  const readLocalKeysStore = () => {
    try {
      if (!fs.existsSync(localKeysFilePath)) return {};
      const parsed = JSON.parse(fs.readFileSync(localKeysFilePath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  const loadOrCreateLocalKey = (keyName, envSecret = '') => {
    const cleanEnv = String(envSecret || '').trim();
    if (cleanEnv) {
      return crypto.createHash('sha256').update(cleanEnv).digest();
    }
    const store = readLocalKeysStore();
    const existingHex = String(store[keyName] || '').trim();
    if (/^[0-9a-f]{64}$/i.test(existingHex)) {
      return Buffer.from(existingHex, 'hex');
    }
    const freshHex = crypto.randomBytes(32).toString('hex');
    store[keyName] = freshHex;
    try {
      writeJsonAtomicSync(localKeysFilePath, store, 0o600);
    } catch {}
    return Buffer.from(freshHex, 'hex');
  };

  const codingStateFilePath = path.resolve(resolvedDataDir, 'coding-state.json');
  const legoTrajectoriesDir = path.resolve(resolvedDataDir, 'lego-rl-trajectories');
  const legoTrajectoriesCache = new Map(); // workspaceId -> LegoRlRunTrajectory[]
  const MAX_TRAJECTORIES_PER_WS = 250;

  const getLegoTrajectoryRunsPath = (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    return path.resolve(legoTrajectoriesDir, `${cleanWs}.runs.jsonl`);
  };
  const getLegoTrajectoryStepsPath = (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    return path.resolve(legoTrajectoriesDir, `${cleanWs}.steps.jsonl`);
  };

  const loadWorkspaceLegoTrajectories = (workspaceId = 'default') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    if (legoTrajectoriesCache.has(cleanWs)) return legoTrajectoriesCache.get(cleanWs);
    const items = [];
    const runsPath = getLegoTrajectoryRunsPath(cleanWs);
    try {
      if (fs.existsSync(runsPath)) {
        const raw = fs.readFileSync(runsPath, 'utf8');
        for (const line of raw.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const obj = JSON.parse(trimmed);
            if (obj && obj.schemaVersion === LEGO_RL_SCHEMA_VERSION && obj.trajectoryId) {
              items.push(obj);
            }
          } catch {}
        }
      }
    } catch {}
    const capped = items.slice(-MAX_TRAJECTORIES_PER_WS);
    legoTrajectoriesCache.set(cleanWs, capped);
    return capped;
  };

  const recordLegoRlTrajectory = (trajectory, { workspaceId = '' } = {}) => {
    if (!trajectory || typeof trajectory !== 'object' || !trajectory.trajectoryId) {
      return { ok: false, error: 'Invalid LEGO-RL trajectory payload.' };
    }
    const cleanWs = normalizeWorkspaceId(workspaceId || trajectory.workspaceId || 'default');
    const normalized = {
      ...trajectory,
      schemaVersion: LEGO_RL_SCHEMA_VERSION,
      workspaceId: cleanWs,
    };
    const list = loadWorkspaceLegoTrajectories(cleanWs);
    const existingIdx = list.findIndex(item => item.trajectoryId === normalized.trajectoryId);
    if (existingIdx >= 0) list[existingIdx] = normalized;
    else list.push(normalized);
    if (list.length > MAX_TRAJECTORIES_PER_WS) {
      list.splice(0, list.length - MAX_TRAJECTORIES_PER_WS);
    }
    legoTrajectoriesCache.set(cleanWs, list);

    try {
      fs.mkdirSync(legoTrajectoriesDir, { recursive: true });
      const runsPath = getLegoTrajectoryRunsPath(cleanWs);
      const stepsPath = getLegoTrajectoryStepsPath(cleanWs);
      fs.appendFileSync(runsPath, `${JSON.stringify(normalized)}\n`, { encoding: 'utf8', mode: 0o600 });
      const stepLines = serializeLegoRlTrajectoryJsonl(normalized);
      if (stepLines) {
        fs.appendFileSync(stepsPath, stepLines, { encoding: 'utf8', mode: 0o600 });
      }
    } catch {}

    if (normalized.sessionId) {
      emitSessionEvent(normalized.sessionId, {
        type: 'lego_rl_trajectory_recorded',
        sessionId: normalized.sessionId,
        trajectoryId: normalized.trajectoryId,
        source: normalized.source || 'live_loop',
        resolved: Boolean(normalized.resolved),
        reward: Number(normalized.reward || 0),
        stepCount: Array.isArray(normalized.steps) ? normalized.steps.length : 0,
      });
    }
    return {
      ok: true,
      trajectoryId: normalized.trajectoryId,
      workspaceId: cleanWs,
      stepCount: Array.isArray(normalized.steps) ? normalized.steps.length : 0,
      reward: Number(normalized.reward || 0),
      resolved: Boolean(normalized.resolved),
    };
  };

  const listLegoRlTrajectories = ({
    workspaceId = 'default',
    sessionId = '',
    harnessVersion = '',
    source = '',
    limit = 50,
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    let list = [...loadWorkspaceLegoTrajectories(cleanWs)];
    if (sessionId) list = list.filter(t => String(t.sessionId || '') === String(sessionId));
    if (harnessVersion) list = list.filter(t => String(t.harnessVersion || '') === String(harnessVersion));
    if (source) list = list.filter(t => String(t.source || '') === String(source));
    const cap = Math.max(1, Math.min(250, Number(limit) || 50));
    const sliced = list.slice(-cap).reverse();
    return {
      ok: true,
      schemaVersion: LEGO_RL_SCHEMA_VERSION,
      workspaceId: cleanWs,
      total: list.length,
      trajectories: sliced,
    };
  };

  const getLegoRlTrajectory = ({ workspaceId = 'default', trajectoryId = '' } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const cleanId = String(trajectoryId || '').trim();
    const list = loadWorkspaceLegoTrajectories(cleanWs);
    const found = list.find(t => t.trajectoryId === cleanId) || null;
    if (!found) return { ok: false, status: 404, error: `Trajectory "${cleanId}" not found.` };
    return { ok: true, trajectory: found };
  };

  const exportLegoRlTrajectoriesJsonl = ({
    workspaceId = 'default',
    sessionId = '',
    harnessVersion = '',
    source = '',
    limit = 100,
  } = {}) => {
    const listed = listLegoRlTrajectories({ workspaceId, sessionId, harnessVersion, source, limit });
    const ordered = [...listed.trajectories].reverse();
    return {
      ok: true,
      schemaVersion: LEGO_RL_SCHEMA_VERSION,
      workspaceId: listed.workspaceId,
      trajectoryCount: ordered.length,
      jsonl: serializeLegoRlTrajectoryJsonl(ordered),
    };
  };

  const sessions = new Map(); // sessionId -> session
  const teamBoards = new Map(); // workspaceId -> { tasks, messages, permissions }
  const permissionPolicies = new Map(); // workspaceId -> policy
  const subscribers = new Map(); // sessionId -> Set<fn>
  const sessionCodeGraphs = new Map(); // sessionId -> { graph, files, epoch }
  const invalidateSessionCodeGraph = sessionId => {
    if (sessionId) sessionCodeGraphs.delete(String(sessionId));
  };
  const bumpWorktreeEpoch = (s, reason = 'mutation') => {
    if (!s || typeof s !== 'object') return 0;
    const nextEpoch = Math.max(0, Number(s.worktreeEpoch) || 0) + 1;
    s.worktreeEpoch = nextEpoch;
    s.lastEpochReason = String(reason || 'mutation').slice(0, 48);
    invalidateSessionCodeGraph(s.sessionId);
    return nextEpoch;
  };
  const recordDeltaBoxCheckpoint = (
    s,
    {
      operation = 'checkpoint',
      targetPath = '',
      label = '',
      hypothesis = '',
      pinned = false,
      snapshot = null,
    } = {}
  ) => {
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : captureWorktreeSnapshot(s.worktreeDir);
    if (!snap?.ok || !isValidDeltaBoxTreeOid(snap.treeOid)) {
      return { ok: false, checkpoint: null, snapshot: snap, deduplicated: false, captureMs: snap?.durationMs || 0 };
    }
    if (!Array.isArray(s.deltaboxCheckpoints)) s.deltaboxCheckpoints = [];
    const effectiveLabel = String(label || `pre:${operation}`).trim().slice(0, 140);
    if (shouldDedupDeltaBoxCheckpoint(s.deltaboxCheckpoints, snap.treeOid, effectiveLabel, Boolean(pinned))) {
      const existing = s.deltaboxCheckpoints[s.deltaboxCheckpoints.length - 1];
      return { ok: true, checkpoint: existing, snapshot: snap, deduplicated: true, captureMs: snap.durationMs || 0 };
    }
    const parent = s.deltaboxCheckpoints[s.deltaboxCheckpoints.length - 1];
    const id = `dbx_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const record = createDeltaBoxCheckpointRecord({
      id,
      sessionId: s.sessionId,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      treeOid: snap.treeOid,
      label: effectiveLabel,
      operation,
      targetPath,
      hypothesis,
      parentId: parent?.id || '',
      captureMs: snap.durationMs || 0,
      fileCount: snap.paths instanceof Set ? snap.paths.size : 0,
      pinned: Boolean(pinned),
    });
    s.deltaboxCheckpoints.push(record);
    s.deltaboxCheckpoints = pruneDeltaBoxStack(s.deltaboxCheckpoints, DEFAULT_DELTABOX_MAX_CHECKPOINTS);
    emitSessionEvent(s.sessionId, {
      type: 'deltabox_checkpoint',
      sessionId: s.sessionId,
      checkpointId: record.id,
      treeOid: record.treeOid,
      operation: record.operation,
      targetPath: record.targetPath,
      captureMs: record.captureMs,
      pinned: record.pinned,
    });
    return { ok: true, checkpoint: record, snapshot: snap, deduplicated: false, captureMs: record.captureMs };
  };
  const worktreesRoot = path.resolve(resolvedDataDir, 'coding-worktrees');
  fs.mkdirSync(worktreesRoot, { recursive: true });
  const stratumDir = path.resolve(resolvedDataDir, 'stratum-memory');
  fs.mkdirSync(stratumDir, { recursive: true });
  const stratumStores = new Map(); // repoKey -> StratumStoreState

  const resolveStratumRepoKey = (workspaceId = 'default', repoRoot = '') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    let realRoot = '';
    if (repoRoot) {
      try {
        realRoot = fs.realpathSync(repoRoot);
      } catch {
        realRoot = path.resolve(repoRoot);
      }
    }
    return `${cleanWs}::${realRoot || 'workspace'}`;
  };

  const getStratumFilePath = repoKey => {
    const hash = crypto.createHash('sha256').update(String(repoKey || 'default')).digest('hex').slice(0, 20);
    const abs = path.resolve(stratumDir, `${hash}.json`);
    if (!abs.startsWith(stratumDir + path.sep)) {
      throw new Error('Stratum store path escapes data directory.');
    }
    return abs;
  };

  const loadStratumStore = (workspaceId = 'default', repoRoot = '') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const repoKey = resolveStratumRepoKey(cleanWs, repoRoot);
    if (stratumStores.has(repoKey)) return stratumStores.get(repoKey);
    let store = createEmptyStratumStore({ repoKey, workspaceId: cleanWs });
    try {
      const fp = getStratumFilePath(repoKey);
      if (fs.existsSync(fp)) {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
        store = normalizeStratumStore(parsed, { repoKey, workspaceId: cleanWs });
      }
    } catch {}
    stratumStores.set(repoKey, store);
    return store;
  };

  const persistStratumStore = store => {
    if (!store || !store.repoKey) return;
    try {
      const fp = getStratumFilePath(store.repoKey);
      writeJsonAtomicSync(fp, store, 0o600);
    } catch {}
  };

  const getGitHeadCommit = dir => {
    if (!dir || !fs.existsSync(path.join(dir, '.git'))) return '';
    const r = runGitSync(dir, ['rev-parse', 'HEAD'], 8_000);
    return r.ok ? String(r.stdout || '').trim().slice(0, 64) : '';
  };

  const getGitChangedFilesBetween = (dir, fromCommit, toCommit = 'HEAD') => {
    if (!dir || !fromCommit || !fs.existsSync(path.join(dir, '.git'))) return [];
    const r = runGitSync(dir, ['diff', '--name-only', `${fromCommit}..${toCommit}`], 10_000);
    if (!r.ok) return [];
    return String(r.stdout || '')
      .split(/\r?\n/)
      .map(s => s.trim().replace(/\\/g, '/'))
      .filter(Boolean);
  };

  const readGitLogCoChangeRaw = (dir, maxCommits = 60) => {
    if (!dir || !fs.existsSync(path.join(dir, '.git'))) return '';
    const cap = Math.max(5, Math.min(200, Number(maxCommits) || 60));
    const r = runGitSync(dir, ['log', `-n`, String(cap), '--format=__STRATUM_COMMIT__%H|%aI', '--name-only'], 12_000);
    return r.ok ? String(r.stdout || '') : '';
  };

  const resolveStratumTargetDir = (workspaceId = 'default', sessionId = '') => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    if (sessionId) {
      const chk = requireSession(cleanWs, sessionId);
      if (!chk.ok) return chk;
      return {
        ok: true,
        workspaceId: cleanWs,
        session: chk.session,
        repoRoot: chk.session.repoRoot || chk.session.worktreeDir,
        worktreeDir: chk.session.worktreeDir,
      };
    }
    const baseRoot = defaultBaseDir && fs.existsSync(path.join(defaultBaseDir, cleanWs))
      ? path.join(defaultBaseDir, cleanWs)
      : process.cwd();
    return { ok: true, workspaceId: cleanWs, session: null, repoRoot: baseRoot, worktreeDir: baseRoot };
  };

  const serializePersistedSession = s => ({
    sessionId: s.sessionId,
    workspaceId: s.workspaceId,
    title: s.title,
    branch: s.branch,
    baseRef: s.baseRef,
    repoRoot: s.repoRoot,
    worktreeDir: s.worktreeDir,
    isGitWorktree: Boolean(s.isGitWorktree),
    status: s.status || 'active',
    checkpoints: Array.isArray(s.checkpoints) ? s.checkpoints.slice(-40) : [],
    deltaboxCheckpoints: Array.isArray(s.deltaboxCheckpoints)
      ? pruneDeltaBoxStack(s.deltaboxCheckpoints, DEFAULT_DELTABOX_MAX_CHECKPOINTS)
      : [],
    reviewComments: Array.isArray(s.reviewComments) ? s.reviewComments.slice(-120) : [],
    hookRuns: Array.isArray(s.hookRuns) ? s.hookRuns.slice(-80) : [],
    recentFailures: Array.isArray(s.recentFailures) ? s.recentFailures.slice(-20) : [],
    attemptedHypotheses: Array.isArray(s.attemptedHypotheses) ? s.attemptedHypotheses.slice(-20) : [],
    rejectedPatches: Array.isArray(s.rejectedPatches) ? s.rejectedPatches.slice(-20) : [],
    modifiedFiles: Array.from(s.modifiedFiles || []),
    worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
    editPlan: s.editPlan || null,
    lastDiagnostics: s.lastDiagnostics || null,
    pullRequestUrl: s.pullRequestUrl || '',
    pullRequestNumber: Number(s.pullRequestNumber || 0),
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  });

  const persistCodingState = () => {
    try {
      const payload = {
        version: 1,
        updatedAt: new Date().toISOString(),
        sessions: Array.from(sessions.values()).map(serializePersistedSession),
        teamBoards: Object.fromEntries(
          Array.from(teamBoards.entries()).map(([ws, board]) => [
            ws,
            {
              tasks: Array.isArray(board?.tasks) ? board.tasks.slice(-120) : [],
              messages: Array.isArray(board?.messages) ? board.messages.slice(-200) : [],
              permissions: Array.isArray(board?.permissions) ? board.permissions.slice(-80) : [],
              leases: pruneExpiredLeases(Array.isArray(board?.leases) ? board.leases : []).slice(-120),
            },
          ])
        ),
        permissionPolicies: Object.fromEntries(permissionPolicies.entries()),
      };
      writeJsonAtomicSync(codingStateFilePath, payload, 0o600);
    } catch {}
  };

  try {
    if (fs.existsSync(codingStateFilePath)) {
      const raw = JSON.parse(fs.readFileSync(codingStateFilePath, 'utf8'));
      if (Array.isArray(raw?.sessions)) {
        for (const item of raw.sessions) {
          if (!item?.sessionId || !item?.worktreeDir) continue;
          if (!fs.existsSync(item.worktreeDir)) continue;
          sessions.set(item.sessionId, {
            sessionId: String(item.sessionId),
            workspaceId: normalizeWorkspaceId(item.workspaceId || 'default'),
            title: String(item.title || 'Coding Session').slice(0, 140),
            branch: String(item.branch || 'main'),
            baseRef: String(item.baseRef || 'HEAD'),
            repoRoot: String(item.repoRoot || item.worktreeDir),
            worktreeDir: String(item.worktreeDir),
            isGitWorktree: Boolean(item.isGitWorktree),
            status: String(item.status || 'active'),
            history: createFeavlDocHistoryStore({ maxVersionsPerDoc: 40 }),
            checkpoints: Array.isArray(item.checkpoints) ? item.checkpoints : [],
            deltaboxCheckpoints: Array.isArray(item.deltaboxCheckpoints)
              ? pruneDeltaBoxStack(item.deltaboxCheckpoints, DEFAULT_DELTABOX_MAX_CHECKPOINTS)
              : [],
            reviewComments: Array.isArray(item.reviewComments) ? item.reviewComments : [],
            hookRuns: Array.isArray(item.hookRuns) ? item.hookRuns : [],
            recentFailures: Array.isArray(item.recentFailures) ? item.recentFailures : [],
            attemptedHypotheses: Array.isArray(item.attemptedHypotheses) ? item.attemptedHypotheses.slice(-20) : [],
            rejectedPatches: Array.isArray(item.rejectedPatches) ? item.rejectedPatches.slice(-20) : [],
            modifiedFiles: new Set(Array.isArray(item.modifiedFiles) ? item.modifiedFiles : []),
            worktreeEpoch: Math.max(0, Number(item.worktreeEpoch) || 0),
            editPlan: item.editPlan && typeof item.editPlan === 'object' ? item.editPlan : null,
            lastDiagnostics: item.lastDiagnostics || null,
            pullRequestUrl: String(item.pullRequestUrl || ''),
            pullRequestNumber: Number(item.pullRequestNumber || 0),
            createdAt: item.createdAt || new Date().toISOString(),
            updatedAt: item.updatedAt || new Date().toISOString(),
          });
        }
      }
      if (raw?.teamBoards && typeof raw.teamBoards === 'object' && !Array.isArray(raw.teamBoards)) {
        for (const [ws, board] of Object.entries(raw.teamBoards)) {
          if (!board || typeof board !== 'object') continue;
          teamBoards.set(normalizeWorkspaceId(ws), {
            tasks: Array.isArray(board.tasks) ? board.tasks.slice(-120) : [],
            messages: Array.isArray(board.messages) ? board.messages.slice(-200) : [],
            permissions: Array.isArray(board.permissions) ? board.permissions.slice(-80) : [],
            leases: pruneExpiredLeases(Array.isArray(board.leases) ? board.leases : []).slice(-120),
          });
        }
      }
      if (raw?.permissionPolicies && typeof raw.permissionPolicies === 'object' && !Array.isArray(raw.permissionPolicies)) {
        for (const [ws, pol] of Object.entries(raw.permissionPolicies)) {
          if (!pol || typeof pol !== 'object') continue;
          permissionPolicies.set(normalizeWorkspaceId(ws), normalizePermissionPolicy(pol));
        }
      }
    }
  } catch {}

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
    worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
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
    persistCodingState();
  };

  const clearSessionFailures = (s, kind = '', target = '') => {
    if (!s || !Array.isArray(s.recentFailures) || !s.recentFailures.length) return;
    const prevLen = s.recentFailures.length;
    s.recentFailures = s.recentFailures.filter(f => {
      if (kind && f.kind !== kind) return true;
      if (target && f.target !== target) return true;
      return false;
    });
    if (s.recentFailures.length !== prevLen) {
      persistCodingState();
    }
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
      checkpoints: [],
      deltaboxCheckpoints: [],
      reviewComments: [],
      hookRuns: [],
      recentFailures: [],
      attemptedHypotheses: [],
      rejectedPatches: [],
      modifiedFiles: new Set(),
      worktreeEpoch: 0,
      lastDiagnostics: null,
      pullRequestUrl: '',
      pullRequestNumber: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    snapshotWorkspaceFiles(session, 'base');
    sessions.set(sessionId, session);
    persistCodingState();
    runLifecycleHooks({
      workspaceId: cleanWs,
      sessionId,
      event: 'WorktreeCreate',
      toolName: 'code_start_session',
      args: { branch: safeBranch, title: session.title },
    }).catch(() => {});
    runLifecycleHooks({
      workspaceId: cleanWs,
      sessionId,
      event: 'SessionStart',
      toolName: 'code_session_start',
      args: { branch: safeBranch, title: session.title },
      context: { stage: 'start' },
    }).catch(() => {});

    // Phase 2: Auto-refresh & auto-inject Stratum L0/L1 memory + layered AGENTS.md/CLAUDE.md rules
    let stratumContext = null;
    let repoRules = null;
    try {
      const ref = refreshStratumMemory({
        workspaceId: cleanWs,
        sessionId,
        maxCommits: 40,
        buildSymbols: true,
      });
      if (ref?.ok) {
        const selected = selectRelevantStratumContext(ref.store, {
          query: session.title,
          maxL0Hubs: 5,
          maxL0Edges: 6,
          maxL1Notes: 8,
          maxL2Entries: 3,
          maxChars: 2800,
        });
        if (selected.l1Notes.length > 0) {
          const bumped = recordStratumL1Hits(ref.store, selected.l1Notes.map(n => n.id));
          if (bumped > 0) persistStratumStore(ref.store);
        }
        stratumContext = {
          repoKey: ref.repoKey,
          headCommit: ref.headCommit,
          l0Stats: {
            files: ref.l0?.symbolSummary?.files || 0,
            symbols: ref.l0?.symbolSummary?.symbols || 0,
            edges: ref.l0?.symbolSummary?.edges || 0,
            coChangeEdges: (ref.l0?.coChangeEdges || []).length,
          },
          l1Count: (ref.l1Notes || []).length,
          staleL1Count: selected.staleL1Count,
          l2Count: (ref.l2Ledger || []).length,
          l1Notes: selected.l1Notes,
          l0HubFiles: selected.l0HubFiles,
          l0CoChangeEdges: selected.l0CoChangeEdges,
          l2Entries: selected.l2Entries,
          promptContext: selected.promptContext,
        };
      }
    } catch {}
    try {
      const resolvedUserDir = path.join(resolvedDataDir, 'user-rules', cleanWs);
      const discovered = discoverRepoRulesFromDir(session.worktreeDir, { userRulesDir: resolvedUserDir });
      if (discovered?.ok) {
        repoRules = {
          fileCount: Array.isArray(discovered.files) ? discovered.files.length : 0,
          files: (discovered.files || []).map(f => ({ path: f.path, scope: f.scope })),
          totalChars: discovered.totalChars || 0,
          promptBlock: discovered.combinedPrompt || '',
        };
      }
    } catch {}

    const pub = serializePublicSession(session);
    emitSessionEvent(sessionId, { type: 'coding_ready', session: pub, stratumContext: stratumContext ? { l1Count: stratumContext.l1Count, staleL1Count: stratumContext.staleL1Count, l0CoChangeEdges: stratumContext.l0Stats.coChangeEdges } : null });
    return {
      ok: true,
      session: pub,
      ...(stratumContext ? { stratumContext } : {}),
      ...(repoRules ? { repoRules } : {}),
    };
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
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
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
      const policy = getWorkspacePermissionPolicy(workspaceId);
      const perm = evaluateExecutionPermission(policy, {
        toolName: 'code_read_file',
        subject: cleanRel,
        isRead: true,
      });
      if (perm.decision === 'deny') {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: perm.matchedRule,
          error: perm.reason,
        };
      }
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
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        path: cleanRel,
        size: st.size,
        totalLines: sliced.totalLines,
        startLine: sliced.startLine,
        endLine: sliced.endLine,
        hasMoreBefore: Boolean(sliced.hasMoreBefore),
        hasMoreAfter: Boolean(sliced.hasMoreAfter),
        nextStartLine: sliced.nextStartLine ?? null,
        content: sliced.rawSlice.slice(0, maxChars),
        numberedContent: (sliced.numberedContent || sliced.emptyNote || '').slice(0, maxChars),
        truncated: sliced.rawSlice.length > maxChars || Boolean(sliced.hasMoreAfter),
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
    expectedEpoch = undefined,
    agentName = '',
    leaseOwner = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      const actorOwner = String(leaseOwner || agentName || '').trim();
      const { board: leaseBoard } = getOrCreateTeamBoard(workspaceId);
      const leaseChk = evaluateWriteLeaseConflict(leaseBoard.leases || [], {
        owner: actorOwner,
        path: cleanRel,
      });
      if (!leaseChk.allowed) {
        return {
          ok: false,
          status: 409,
          leaseConflict: true,
          lease: leaseChk.conflict,
          error: leaseChk.reason,
        };
      }
      const policy = getWorkspacePermissionPolicy(workspaceId);
      const perm = evaluateExecutionPermission(policy, {
        toolName: 'code_write_file',
        subject: cleanRel,
        isEdit: true,
      });
      if (perm.decision === 'deny') {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: perm.matchedRule,
          error: perm.reason,
        };
      }
      const text = String(content ?? '');
      if (text.length > 512 * 1024) {
        return { ok: false, status: 400, error: 'File content exceeds 512 KB worktree limit.' };
      }
      const dbx = recordDeltaBoxCheckpoint(s, {
        operation: 'code_write_file',
        targetPath: cleanRel,
        label: `pre:code_write_file`,
      });
      const existed = fs.existsSync(absPath);
      if (!existed) {
        s.history.commitVersion(cleanRel, '', { source: 'base_missing' });
      }
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, text, 'utf8');
      if (!s.modifiedFiles) s.modifiedFiles = new Set();
      s.modifiedFiles.add(cleanRel);
      const rev = s.history.commitVersion(cleanRel, text, { source: 'code_write_file' });
      s.updatedAt = new Date().toISOString();
      const worktreeEpoch = bumpWorktreeEpoch(s, 'code_write_file');
      persistCodingState();
      const lines = text === '' ? 0 : text.split(/\r?\n/).length;
      emitSessionEvent(s.sessionId, {
        type: 'file_changed',
        sessionId: s.sessionId,
        path: cleanRel,
        op: existed ? 'write' : 'create',
        lines,
        worktreeEpoch,
      });
      return {
        ok: true,
        sessionId: s.sessionId,
        path: cleanRel,
        created: !existed,
        bytes: Buffer.byteLength(text, 'utf8'),
        lines,
        revision: rev,
        worktreeEpoch,
        ...(dbx.ok && dbx.checkpoint ? { checkpointId: dbx.checkpoint.id, checkpointMs: dbx.captureMs } : {}),
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to write file') };
    }
  };

  const editFile = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    symbol = '',
    oldText = '',
    newText = '',
    replaceAll = false,
    allowWhitespaceFallback = true,
    syntaxGate = true,
    enforceMinimalEdit = false,
    expectedEpoch = undefined,
    agentName = '',
    leaseOwner = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      const actorOwner = String(leaseOwner || agentName || '').trim();
      const { board: leaseBoard } = getOrCreateTeamBoard(workspaceId);
      const leaseChk = evaluateWriteLeaseConflict(leaseBoard.leases || [], {
        owner: actorOwner,
        path: cleanRel,
        symbol: String(symbol || '').trim(),
      });
      if (!leaseChk.allowed) {
        return {
          ok: false,
          status: 409,
          leaseConflict: true,
          lease: leaseChk.conflict,
          error: leaseChk.reason,
        };
      }
      const policy = getWorkspacePermissionPolicy(workspaceId);
      const perm = evaluateExecutionPermission(policy, {
        toolName: 'code_edit_file',
        subject: cleanRel,
        isEdit: true,
      });
      if (perm.decision === 'deny') {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: perm.matchedRule,
          error: perm.reason,
        };
      }
      if (!fs.existsSync(absPath)) {
        return { ok: false, status: 404, error: `File "${cleanRel}" not found in worktree.` };
      }
      const explicitSymbol = String(symbol || '').trim();
      const search = String(oldText ?? '');
      const replace = String(newText ?? '');
      const headerFallback = !explicitSymbol && /^\s*replace\s+(?:async\s+function|function|class|const|let|var|method)\s+[A-Za-z_$]/i.test(search)
        ? parseSymbolHeader(search)
        : null;
      if (!explicitSymbol && !headerFallback && !search) {
        return { ok: false, status: 400, error: 'oldText (or symbol) must be non-empty for code_edit_file.' };
      }
      const current = fs.readFileSync(absPath, 'utf8');
      // Snapshot current version first if not tracked yet
      if (s.history.listVersions(cleanRel).length === 0) {
        s.history.commitVersion(cleanRel, current, { source: 'pre_edit' });
      }

      const patched = explicitSymbol
        ? applySymbolEdit(current, explicitSymbol, replace)
        : headerFallback
          ? applySymbolEdit(current, headerFallback, replace)
          : applyExactEdit(current, search, replace, {
              replaceAll: Boolean(replaceAll),
              allowWhitespaceFallback: allowWhitespaceFallback !== false,
            });

      if (!patched.ok) {
        return {
          ok: false,
          status: 400,
          matchMode: patched.matchMode || 'none',
          error: patched.count > 1 && !replaceAll
            ? `oldText matched ${patched.count} occurrences in "${cleanRel}". Provide more surrounding context or pass replaceAll: true.`
            : `${patched.error || 'oldText not found'} (in "${cleanRel}").`,
        };
      }

      const nextContent = patched.after;
      const count = patched.count || 1;
      const matchMode = patched.matchMode || 'exact';

      const diagnostics = syntaxGate !== false
        ? runStaticDiagnostics(nextContent, cleanRel)
        : null;
      if (diagnostics && !diagnostics.ok) {
        return {
          ok: false,
          status: 400,
          gated: true,
          matchMode,
          diagnostics,
          error: `Pre-commit syntax gate rejected edit to "${cleanRel}": ${diagnostics.summary}`,
        };
      }

      const minimalEdit = evaluateMinimalEditGuardrail(current, nextContent, {
        path: cleanRel,
        enforce: Boolean(enforceMinimalEdit),
      });
      if (minimalEdit.rejected) {
        return {
          ok: false,
          status: 400,
          minimalEditRejected: true,
          matchMode,
          minimalEdit,
          error: minimalEdit.message,
        };
      }

      const preSnap = captureWorktreeSnapshot(s.worktreeDir);
      const dbx = preSnap.ok
        ? recordDeltaBoxCheckpoint(s, {
            operation: 'code_edit_file',
            targetPath: cleanRel,
            label: 'pre:code_edit_file',
            snapshot: preSnap,
          })
        : { ok: false, checkpoint: null, captureMs: 0 };
      let rolledBack = false;
      try {
        fs.writeFileSync(absPath, nextContent, 'utf8');
        if (syntaxGate !== false) {
          const postDiag = runStaticDiagnostics(nextContent, cleanRel);
          if (postDiag && !postDiag.ok) {
            if (preSnap.ok) {
              restoreWorktreeSnapshot(s.worktreeDir, preSnap);
              rolledBack = true;
            } else {
              fs.writeFileSync(absPath, current, 'utf8');
              rolledBack = true;
            }
            return {
              ok: false,
              status: 400,
              gated: true,
              rolledBack,
              matchMode,
              diagnostics: postDiag,
              transaction: {
                snapshotted: preSnap.ok,
                backend: preSnap.mode,
                treeOid: preSnap.treeOid,
                rolledBack,
                reason: 'post_edit_syntax_regression',
                snapshotMs: preSnap.durationMs,
              },
              error: `Admission gate rolled back edit to "${cleanRel}": ${postDiag.summary}`,
            };
          }
        }
      } catch (writeErr) {
        if (preSnap.ok) {
          restoreWorktreeSnapshot(s.worktreeDir, preSnap);
          rolledBack = true;
        } else {
          try { fs.writeFileSync(absPath, current, 'utf8'); rolledBack = true; } catch {}
        }
        return {
          ok: false,
          status: 500,
          rolledBack,
          transaction: {
            snapshotted: preSnap.ok,
            backend: preSnap.mode,
            treeOid: preSnap.treeOid,
            rolledBack,
            reason: 'write_exception',
            snapshotMs: preSnap.durationMs,
          },
          error: `Edit failed and rolled back "${cleanRel}": ${String(writeErr?.message || writeErr)}`,
        };
      }
      if (!s.modifiedFiles) s.modifiedFiles = new Set();
      s.modifiedFiles.add(cleanRel);
      const rev = s.history.commitVersion(cleanRel, nextContent, { source: 'code_edit_file' });
      s.updatedAt = new Date().toISOString();
      const worktreeEpoch = bumpWorktreeEpoch(s, 'code_edit_file');
      persistCodingState();

      const diffRes = runGitSync(s.worktreeDir, ['diff', '--', cleanRel]);
      let diffText = String(diffRes.stdout || '').trim();
      if (!diffText && current !== nextContent) {
        const computed = computeLineDiff(current, nextContent, cleanRel);
        diffText = computed.diff || '';
      }
      emitSessionEvent(s.sessionId, {
        type: 'file_changed',
        sessionId: s.sessionId,
        path: cleanRel,
        op: 'edit',
        replacements: count,
        matchMode,
        worktreeEpoch,
      });
      return {
        ok: true,
        sessionId: s.sessionId,
        path: cleanRel,
        replacements: count,
        matchMode,
        worktreeEpoch,
        ...(patched.symbol ? { symbol: patched.symbol } : {}),
        ...(diagnostics ? { diagnostics } : {}),
        minimalEdit,
        transaction: {
          snapshotted: preSnap.ok,
          backend: preSnap.mode,
          treeOid: preSnap.treeOid,
          rolledBack: false,
          snapshotMs: preSnap.durationMs,
        },
        revision: rev,
        diff: diffText.slice(0, 16_000),
        ...(dbx.ok && dbx.checkpoint ? { checkpointId: dbx.checkpoint.id, checkpointMs: dbx.captureMs } : {}),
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
    syntaxGate = true,
    enforceMinimalEdit = false,
    expectedEpoch = undefined,
    agentName = '',
    leaseOwner = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    if (!dryRun) {
      const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    const parsed = parseCodexOrUnifiedPatch(patch);
    if (!parsed.ok) {
      return { ok: false, status: 400, error: parsed.error || 'Invalid patch payload.' };
    }

    // Phase 1: Validate all paths & dry-run every update before writing any file (atomic apply)
    const stagedWrites = [];
    const skippedDeletes = [];
    const minimalEditWarnings = [];
    const policy = getWorkspacePermissionPolicy(workspaceId);
    const actorOwner = String(leaseOwner || agentName || '').trim();
    const { board: leaseBoard } = getOrCreateTeamBoard(workspaceId);
    for (const op of parsed.files) {
      let target;
      try {
        target = resolveInsideDir(s.worktreeDir, op.path);
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid patch path') };
      }
      if (!dryRun) {
        const leaseChk = evaluateWriteLeaseConflict(leaseBoard.leases || [], {
          owner: actorOwner,
          path: target.relPath,
        });
        if (!leaseChk.allowed) {
          return {
            ok: false,
            status: 409,
            leaseConflict: true,
            lease: leaseChk.conflict,
            error: leaseChk.reason,
          };
        }
      }
      const perm = evaluateExecutionPermission(policy, {
        toolName: 'code_apply_patch',
        subject: target.relPath,
        isEdit: true,
      });
      if (perm.decision === 'deny') {
        return {
          ok: false,
          status: 403,
          permissionDecision: 'deny',
          matchedRule: perm.matchedRule,
          error: perm.reason,
        };
      }

      if (op.op === 'add') {
        const nextContent = String(op.content ?? '');
        if (syntaxGate !== false) {
          const diag = runStaticDiagnostics(nextContent, target.relPath);
          if (!diag.ok) {
            return {
              ok: false,
              status: 400,
              gated: true,
              diagnostics: diag,
              error: `Pre-commit syntax gate rejected added file "${target.relPath}": ${diag.summary}`,
            };
          }
        }
        stagedWrites.push({
          op: 'add',
          relPath: target.relPath,
          absPath: target.absPath,
          nextContent,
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
        if (syntaxGate !== false) {
          const diagPath = op.moveTo ? (moveTarget?.relPath || target.relPath) : target.relPath;
          const diag = runStaticDiagnostics(applied.text, diagPath);
          if (!diag.ok) {
            return {
              ok: false,
              status: 400,
              gated: true,
              diagnostics: diag,
              error: `Pre-commit syntax gate rejected patch for "${diagPath}": ${diag.summary}`,
            };
          }
        }
        const guard = evaluateMinimalEditGuardrail(curText, applied.text, {
          path: target.relPath,
          enforce: Boolean(enforceMinimalEdit),
        });
        if (guard.rejected) {
          return {
            ok: false,
            status: 400,
            minimalEditRejected: true,
            minimalEdit: guard,
            error: guard.message,
          };
        }
        if (guard.warn) {
          minimalEditWarnings.push({
            path: target.relPath,
            lineChurnRatio: guard.lineChurnRatio,
            tokenChurnRatio: guard.tokenChurnRatio,
            message: guard.message,
          });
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
        ...(minimalEditWarnings.length ? { minimalEditWarnings } : {}),
      };
    }

    // Phase 2: Atomic temp-index pre-patch snapshot + commit staged writes + rollback on fault/regression
    const preSnap = captureWorktreeSnapshot(s.worktreeDir);
    const dbx = preSnap.ok
      ? recordDeltaBoxCheckpoint(s, {
          operation: 'code_apply_patch',
          targetPath: stagedWrites[0]?.relPath || '',
          label: 'pre:code_apply_patch',
          snapshot: preSnap,
        })
      : { ok: false, checkpoint: null, captureMs: 0 };
    const changedFiles = [];
    const touchedPaths = [];
    try {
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
          touchedPaths.push(st.relPath);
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
          touchedPaths.push(destRel);
        }
      }
      if (syntaxGate !== false && preSnap.ok && touchedPaths.length > 0) {
        const deltaCheck = checkChangedFilesDiagnosticsDelta(s.worktreeDir, preSnap, touchedPaths);
        if (deltaCheck.regressed) {
          const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
          return {
            ok: false,
            status: 400,
            gated: true,
            rolledBack: Boolean(rb.restored),
            admission: deltaCheck,
            transaction: {
              snapshotted: preSnap.ok,
              backend: preSnap.mode,
              treeOid: preSnap.treeOid,
              rolledBack: Boolean(rb.restored),
              reason: 'post_patch_diagnostics_regression',
              snapshotMs: preSnap.durationMs,
              restoreMs: rb.durationMs,
            },
            error: `Admission gate rolled back patch (${deltaCheck.baselineErrors} -> ${deltaCheck.afterErrors} errors): ${deltaCheck.regressions.map(r => `${r.path}: ${r.summary}`).join('; ')}`,
          };
        }
      }
    } catch (patchErr) {
      const rb = preSnap.ok ? restoreWorktreeSnapshot(s.worktreeDir, preSnap) : { restored: false, durationMs: 0 };
      return {
        ok: false,
        status: 500,
        rolledBack: Boolean(rb.restored),
        transaction: {
          snapshotted: preSnap.ok,
          backend: preSnap.mode,
          treeOid: preSnap.treeOid,
          rolledBack: Boolean(rb.restored),
          reason: 'patch_commit_exception',
          snapshotMs: preSnap.durationMs,
          restoreMs: rb.durationMs,
        },
        error: `Patch failed and rolled back atomically: ${String(patchErr?.message || patchErr)}`,
      };
    }

    if (!s.modifiedFiles) s.modifiedFiles = new Set();
    for (const cf of changedFiles) {
      s.modifiedFiles.add(cf.path);
    }
    s.updatedAt = new Date().toISOString();
    const worktreeEpoch = bumpWorktreeEpoch(s, 'code_apply_patch');
    persistCodingState();
    for (const cf of changedFiles) {
      emitSessionEvent(s.sessionId, { type: 'file_changed', sessionId: s.sessionId, worktreeEpoch, ...cf });
    }
    return {
      ok: true,
      sessionId: s.sessionId,
      format: parsed.format,
      appliedFiles: changedFiles,
      worktreeEpoch,
      transaction: {
        snapshotted: preSnap.ok,
        backend: preSnap.mode,
        treeOid: preSnap.treeOid,
        rolledBack: false,
        snapshotMs: preSnap.durationMs,
      },
      ...(skippedDeletes.length ? { skippedDeletes } : {}),
      ...(minimalEditWarnings.length ? { minimalEditWarnings } : {}),
      ...(dbx.ok && dbx.checkpoint ? { checkpointId: dbx.checkpoint.id, checkpointMs: dbx.captureMs } : {}),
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
    includeSnippets = false,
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

    const fileCounts = new Map();
    for (const hit of matches) {
      let bucket = fileCounts.get(hit.path);
      if (!bucket) {
        bucket = { path: hit.path, hitCount: 0, lines: [] };
        fileCounts.set(hit.path, bucket);
      }
      bucket.hitCount += 1;
      if (bucket.lines.length < 12) bucket.lines.push(hit.line);
    }
    const filesSummary = Array.from(fileCounts.values()).sort(
      (a, b) => b.hitCount - a.hitCount || a.path.localeCompare(b.path)
    );
    const summaryText = matches.length === 0
      ? `OK: search found 0 matches for "${cleanPattern}".`
      : [
          `${matches.length} match(es) across ${filesSummary.length} file(s) for "${cleanPattern}":`,
          ...filesSummary.map(f => `- ${f.path}: ${f.hitCount} hit(s)`),
        ].join('\n');

    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      pattern: cleanPattern,
      glob: String(glob || '**/*'),
      totalMatches: matches.length,
      fileCount: filesSummary.length,
      truncated,
      files: filesSummary,
      includeSnippets: Boolean(includeSnippets),
      output: summaryText,
      matches: includeSnippets ? matches : [],
    };
  };

  const execInSession = async ({
    workspaceId = 'default',
    sessionId = '',
    command = '',
    args = [],
    cwd = '',
    timeoutMs = 20_000,
    approved = false,
    commandLine = '',
    transactional = true,
    rollbackOnFailure = true,
    admissionGate = true,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    const cleanCmd = path.basename(String(command || '').trim());
    const cleanArgs = (Array.isArray(args) ? args : []).map(a => String(a ?? '')).slice(0, 40);
    const effectiveCmdLine = String(commandLine || [cleanCmd, ...cleanArgs].filter(Boolean).join(' ')).trim();

    const policy = getWorkspacePermissionPolicy(workspaceId);
    const sandboxCaps = getDetectedSandboxCaps();
    const canUseOsShell =
      Boolean(policy.sandboxEnabled) &&
      Boolean(policy.allowCompoundShellInSandbox) &&
      (sandboxCaps.backend === 'bwrap' || sandboxCaps.backend === 'sandbox-exec');
    const isShellCmd = cleanCmd === 'bash' || cleanCmd === 'sh' || cleanCmd === 'zsh';

    const hardBlock = detectHardBlockedCommand(effectiveCmdLine);
    if (hardBlock.blocked) {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: 'HARD_BLOCK',
        hardBlocked: true,
        sandboxBackend: sandboxCaps.backend,
        error: hardBlock.reason,
      };
    }

    if (!cleanCmd || (!ALLOWED_CODING_COMMANDS.has(cleanCmd) && !(isShellCmd && canUseOsShell))) {
      return {
        ok: false,
        status: 400,
        sandboxBackend: sandboxCaps.backend,
        error: `Command "${cleanCmd || '(empty)'}" is not allowlisted for coding sessions. Allowed: ${Array.from(ALLOWED_CODING_COMMANDS).join(', ')}`,
      };
    }

    const permEval = evaluateExecutionPermission(policy, {
      toolName: 'code_exec',
      subject: effectiveCmdLine,
      commandLine: effectiveCmdLine,
      sandboxed: Boolean(policy.sandboxEnabled && sandboxCaps.osIsolated),
    });

    if (permEval.decision === 'deny') {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: permEval.matchedRule,
        hardBlocked: permEval.hardBlocked,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        error: permEval.reason,
      };
    }

    if (permEval.decision === 'ask' && !approved) {
      return {
        ok: false,
        status: 409,
        requiresApproval: true,
        permissionDecision: 'ask',
        matchedRule: permEval.matchedRule,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        commandLine: effectiveCmdLine,
        error: permEval.reason,
      };
    }

    let execCwd = s.worktreeDir;
    if (cwd) {
      try {
        execCwd = resolveInsideDir(s.worktreeDir, cwd, { allowRoot: true }).absPath;
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid cwd') };
      }
    }

    const homeDir = os.homedir();
    const existingCredPaths = SANDBOX_DENIED_CREDENTIAL_SUBPATHS
      .map(rel => path.join(homeDir, rel))
      .filter(p => {
        try {
          return fs.existsSync(p);
        } catch {
          return false;
        }
      });

    const egressInfo = buildAllowlistedEgressEnv({
      networkIsolated: Boolean(policy.networkIsolated),
      allowlistedDomains: Array.isArray(policy.egressAllowlist) ? policy.egressAllowlist : [],
      egressProxyUrl: typeof egressProxy?.getProxyEnv === 'function'
        ? (egressProxy.getProxyEnv()?.HTTPS_PROXY || egressProxy.getProxyEnv()?.HTTP_PROXY || '')
        : '',
      caCertPath: typeof egressProxy?.getCaCertPath === 'function' ? String(egressProxy.getCaCertPath() || '') : '',
    });

    const spawnSpec = buildSandboxedSpawnSpec({
      backend: policy.sandboxEnabled ? sandboxCaps.backend : 'constrained_exec',
      worktreeDir: s.worktreeDir,
      execCwd,
      command: cleanCmd,
      args: cleanArgs,
      homeDir,
      existingCredPaths,
      networkIsolated: Boolean(policy.networkIsolated),
      allowLocalPorts: Array.isArray(policy.allowLocalPorts) ? policy.allowLocalPorts : [],
      allowCompoundShell: canUseOsShell,
      compoundCommandLine: effectiveCmdLine,
      egressProxyUrl: egressInfo.proxyActive ? (egressInfo.env.HTTPS_PROXY || '') : '',
      egressCaCertPath: egressInfo.proxyActive ? (egressInfo.env.SSL_CERT_FILE || '') : '',
      allowlistedDomains: egressInfo.allowlistedDomains,
    });

    const clampedTimeout = Math.max(1000, Math.min(60_000, Number(timeoutMs) || 20_000));
    const startedAt = Date.now();
    const safeEnv = sanitizeSandboxEnv(process.env, {
      egressEnv: egressInfo.env,
      networkPolicy: egressInfo.networkPolicy,
    });
    const redactionSecrets = collectKnownConnectorSecrets(workspaceId);
    const scrubOut = text => redactBrokeredSecretsFromOutput(text, redactionSecrets);
    const shouldSnapshot = transactional !== false && !isReadOnlyExecCommand(cleanCmd, cleanArgs);
    const preSnap = shouldSnapshot ? captureWorktreeSnapshot(s.worktreeDir) : { ok: false, mode: 'skipped', treeOid: '', paths: new Set(), durationMs: 0 };
    const dbx = shouldSnapshot && preSnap.ok
      ? recordDeltaBoxCheckpoint(s, {
          operation: `code_exec:${cleanCmd}`,
          targetPath: String(cleanArgs[0] || '').slice(0, 120),
          label: `pre:code_exec:${cleanCmd}`,
          snapshot: preSnap,
        })
      : { ok: false, checkpoint: null, captureMs: 0 };

    // Prefer configured remote MicroVM worker when sandbox + preferMicroVm are enabled.
    if (
      policy.sandboxEnabled &&
      policy.preferMicroVm !== false &&
      microVmWorker?.isAvailable?.() &&
      typeof microVmWorker.executeVmTool === 'function'
    ) {
      try {
        const relCwd = path.relative(s.worktreeDir, execCwd) || '.';
        const mvmRes = await microVmWorker.executeVmTool(
          'vm_exec',
          {
            command: cleanCmd,
            args: cleanArgs,
            cwd: relCwd,
            timeoutMs: clampedTimeout,
            networkPolicy: egressInfo.networkPolicy,
            allowlistedDomains: egressInfo.allowlistedDomains,
          },
          { workspaceId }
        );
        const unsupported =
          mvmRes &&
          mvmRes.ok === false &&
          (mvmRes.status === 404 || mvmRes.status === 405 || mvmRes.status === 501);
        if (!unsupported && mvmRes && typeof mvmRes === 'object') {
          const durationMs = Date.now() - startedAt;
          const exitCode = Number(mvmRes.exitCode ?? (mvmRes.ok ? 0 : 1));
          const mvmOk = Boolean(mvmRes.ok !== false && exitCode === 0);
          if (shouldSnapshot && mvmOk) {
            bumpWorktreeEpoch(s, 'code_exec_microvm');
          }
          emitSessionEvent(s.sessionId, {
            type: mvmOk ? 'terminal_done' : 'terminal_error',
            exitCode,
            durationMs,
            sandboxBackend: 'microvm_worker',
          });
          return {
            ok: mvmOk,
            stdout: scrubOut(String(mvmRes.stdout || mvmRes.output || '')),
            stderr: scrubOut(String(mvmRes.stderr || '')),
            exitCode,
            durationMs,
            rolledBack: false,
            transaction: {
              snapshotted: preSnap.ok,
              backend: 'microvm_worker',
              treeOid: preSnap.treeOid,
              changed: false,
              rolledBack: false,
              snapshotMs: preSnap.durationMs,
            },
            sandboxBackend: 'microvm_worker',
            osIsolated: true,
            networkPolicy: egressInfo.networkPolicy,
            egressProxyActive: egressInfo.proxyActive,
            sandlockProfile: spawnSpec.sandlockProfile,
            ...(mvmOk ? {} : { error: scrubOut(String(mvmRes.error || `MicroVM exited ${exitCode}`)) }),
          };
        }
      } catch (err) {
        emitSessionEvent(s.sessionId, {
          type: 'terminal_chunk',
          stream: 'stderr',
          text: scrubOut(`[microvm_worker fallback] ${String(err?.message || err)}\n`),
        });
      }
    }

    return await new Promise(resolve => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const child = spawn(spawnSpec.spawnCommand, spawnSpec.spawnArgs, {
        cwd: execCwd,
        shell: false,
        env: safeEnv,
      });
      const execTarget = `${cleanCmd}${cleanArgs[0] ? ` ${cleanArgs[0]}` : ''}`.slice(0, 96);
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        if (!settled) {
          settled = true;
          const durationMs = Date.now() - startedAt;
          let rolledBack = false;
          let tx = { snapshotted: preSnap.ok, backend: preSnap.mode, treeOid: preSnap.treeOid, changed: false, rolledBack: false, snapshotMs: preSnap.durationMs };
          if (preSnap.ok && rollbackOnFailure !== false) {
            const delta = listSnapshotChangedPaths(s.worktreeDir, preSnap);
            if (delta.changed) {
              const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
              rolledBack = Boolean(rb.restored);
              tx = { ...tx, changed: true, changedPaths: delta.paths.slice(0, 40), rolledBack, reason: 'exec_timeout', restoreMs: rb.durationMs, removedPaths: rb.removedPaths };
            }
          }
          recordSessionFailure(s, {
            kind: 'exec_failure',
            target: execTarget,
            signature: `${cleanCmd}:${cleanArgs[0] || ''}:timeout`,
            message: `Timed out after ${clampedTimeout}ms`,
            atMs: Date.now(),
          });
          emitSessionEvent(s.sessionId, { type: 'terminal_error', error: `Timed out after ${clampedTimeout}ms`, rolledBack });
          resolve({
            ok: false,
            stdout: scrubOut(stdout),
            stderr: scrubOut(stderr),
            exitCode: 124,
            durationMs,
            rolledBack,
            transaction: tx,
            sandboxBackend: spawnSpec.backend,
            osIsolated: spawnSpec.osIsolated,
            networkPolicy: spawnSpec.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY,
            egressProxyActive: egressInfo.proxyActive,
            sandlockProfile: spawnSpec.sandlockProfile,
            error: `Command timed out after ${clampedTimeout}ms${rolledBack ? ' (worktree rolled back to pre-exec snapshot)' : ''}`,
          });
        }
      }, clampedTimeout);

      child.stdout?.on('data', chunk => {
        const str = scrubOut(chunk.toString('utf8'));
        if (stdout.length < 160_000) stdout += str;
        emitSessionEvent(s.sessionId, { type: 'terminal_chunk', stream: 'stdout', text: str });
      });
      child.stderr?.on('data', chunk => {
        const str = scrubOut(chunk.toString('utf8'));
        if (stderr.length < 160_000) stderr += str;
        emitSessionEvent(s.sessionId, { type: 'terminal_chunk', stream: 'stderr', text: str });
      });
      child.on('error', err => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        const durationMs = Date.now() - startedAt;
        let rolledBack = false;
        if (preSnap.ok && rollbackOnFailure !== false) {
          const delta = listSnapshotChangedPaths(s.worktreeDir, preSnap);
          if (delta.changed) {
            const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
            rolledBack = Boolean(rb.restored);
          }
        }
        const msg = String(err?.message || 'Failed to spawn command');
        recordSessionFailure(s, {
          kind: 'exec_failure',
          target: execTarget,
          signature: `${cleanCmd}:${cleanArgs[0] || ''}:spawn_err`,
          message: msg,
          atMs: Date.now(),
        });
        emitSessionEvent(s.sessionId, { type: 'terminal_error', error: msg, rolledBack });
        resolve({ ok: false, stdout, stderr: stderr || msg, exitCode: 1, durationMs, rolledBack, error: msg });
      });
      child.on('close', code => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        const durationMs = Date.now() - startedAt;
        s.updatedAt = new Date().toISOString();
        const exitCode = Number(code ?? 0);
        let rolledBack = false;
        let admissionRejected = false;
        let admission = null;
        let tx = {
          snapshotted: preSnap.ok,
          backend: preSnap.mode,
          treeOid: preSnap.treeOid,
          changed: false,
          rolledBack: false,
          snapshotMs: preSnap.durationMs,
        };
        if (preSnap.ok) {
          const delta = listSnapshotChangedPaths(s.worktreeDir, preSnap);
          if (delta.changed) {
            tx.changed = true;
            tx.changedPaths = delta.paths.slice(0, 40);
            if (exitCode !== 0 && rollbackOnFailure !== false) {
              const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
              rolledBack = Boolean(rb.restored);
              tx.rolledBack = rolledBack;
              tx.reason = 'exec_nonzero_exit';
              tx.restoreMs = rb.durationMs;
              tx.removedPaths = rb.removedPaths;
            } else if (exitCode === 0 && admissionGate !== false) {
              const deltaCheck = checkChangedFilesDiagnosticsDelta(s.worktreeDir, preSnap, delta.paths);
              admission = deltaCheck;
              if (deltaCheck.regressed) {
                const rb = restoreWorktreeSnapshot(s.worktreeDir, preSnap);
                rolledBack = Boolean(rb.restored);
                admissionRejected = true;
                tx.rolledBack = rolledBack;
                tx.reason = 'exec_diagnostics_regression';
                tx.restoreMs = rb.durationMs;
                tx.removedPaths = rb.removedPaths;
              }
            }
          }
        }
        if (!rolledBack) {
          snapshotWorkspaceFiles(s, `exec:${cleanCmd}`);
          if (tx.changed || !isReadOnlyExecCommand(cleanCmd, cleanArgs)) {
            bumpWorktreeEpoch(s, `code_exec:${cleanCmd}`);
          } else {
            invalidateSessionCodeGraph(s.sessionId);
          }
        }
        const worktreeEpoch = Math.max(0, Number(s.worktreeEpoch) || 0);
        persistCodingState();
        const ok = exitCode === 0 && !admissionRejected;
        if (!ok) {
          recordSessionFailure(s, {
            kind: 'exec_failure',
            target: execTarget,
            signature: `${cleanCmd}:${cleanArgs[0] || ''}:${admissionRejected ? 'admission_rollback' : `exit_${exitCode}`}`,
            message: admissionRejected
              ? `Admission gate rolled back syntax regression: ${(admission?.regressions || []).map(r => `${r.path}: ${r.summary}`).join('; ')}`
              : String(stderr || stdout || `Exited with status ${exitCode}`),
            atMs: Date.now(),
          });
        } else {
          clearSessionFailures(s, 'exec_failure', execTarget);
        }
        emitSessionEvent(s.sessionId, {
          type: 'terminal_done',
          exitCode,
          durationMs,
          rolledBack,
          admissionRejected,
          worktreeEpoch,
          sandboxBackend: spawnSpec.backend,
          osIsolated: spawnSpec.osIsolated,
        });
        resolve({
          ok,
          stdout,
          stderr,
          exitCode,
          durationMs,
          rolledBack,
          admissionRejected,
          worktreeEpoch,
          ...(admission ? { admission } : {}),
          transaction: tx,
          sandboxBackend: spawnSpec.backend,
          osIsolated: spawnSpec.osIsolated,
          usedCompoundShell: spawnSpec.usedCompoundShell,
          permissionDecision: permEval.decision,
          matchedRule: permEval.matchedRule,
          mode: permEval.mode,
          ...(dbx.ok && dbx.checkpoint ? { checkpointId: dbx.checkpoint.id, checkpointMs: dbx.captureMs } : {}),
          ...(admissionRejected
            ? {
                error: `Admission gate rolled back exec "${cleanCmd}" (${admission.baselineErrors} -> ${admission.afterErrors} errors): ${admission.regressions.map(r => `${r.path}: ${r.summary}`).join('; ')}`,
              }
            : {}),
        });
      });
    });
  };

  // ========================================================================
  // Phase 6(1): Non-Blocking Background Tasks & Async MCP Tracking
  // Backed by server-jobs.mjs + WebSocket streaming + coordinator auto-wake
  // ========================================================================

  const emitBgEvent = (task, evt) => {
    if (!task || !evt) return;
    const payload = {
      ...evt,
      taskId: task.taskId,
      jobId: task.taskId,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId || '',
      kind: task.kind,
      ts: new Date().toISOString(),
    };
    if (task.sessionId) {
      emitSessionEvent(task.sessionId, payload);
    }
    if (typeof bgOnBroadcastFn === 'function') {
      try {
        bgOnBroadcastFn(payload);
      } catch {}
    }
  };

  const killChildProcessTree = (child, signal = 'SIGTERM') => {
    if (!child) return;
    try {
      if (process.platform !== 'win32' && Number.isInteger(child.pid) && child.pid > 0) {
        process.kill(-child.pid, signal);
        return;
      }
    } catch {}
    try {
      child.kill(signal);
    } catch {}
  };

  const appendBgLog = (task, stream, scrubbedText) => {
    const chunk = String(scrubbedText || '');
    if (!chunk) return;
    const appendBounded = (prev, next) => {
      const combined = prev + next;
      if (combined.length <= MAX_BG_LOG_CHARS) return combined;
      task.truncated = true;
      return combined.slice(combined.length - MAX_BG_LOG_CHARS);
    };
    task.combinedLog = appendBounded(task.combinedLog || '', chunk);
    if (stream === 'stderr') {
      task.stderr = appendBounded(task.stderr || '', chunk);
    } else {
      task.stdout = appendBounded(task.stdout || '', chunk);
    }
    task.totalLogChars = Number(task.totalLogChars || 0) + chunk.length;
    task.updatedAt = new Date().toISOString();
    const store = resolveJobStore();
    if (store && typeof store.appendChunk === 'function') {
      try { store.appendChunk(task.taskId, chunk); } catch {}
    }
    emitBgEvent(task, {
      type: 'bg_task_log',
      stream: stream === 'stderr' ? 'stderr' : 'stdout',
      chunk,
      totalChars: task.totalLogChars,
    });
  };

  const pruneStaleBgTasks = () => {
    if (bgTasks.size <= 128) return;
    const entries = Array.from(bgTasks.entries())
      .filter(([, t]) => t.status !== 'running')
      .sort((a, b) => (a[1].updatedAt < b[1].updatedAt ? -1 : 1));
    while (bgTasks.size > 128 && entries.length > 0) {
      const [oldId] = entries.shift();
      bgTasks.delete(oldId);
    }
  };

  const serializeBgTask = (task) => {
    if (!task) return null;
    return {
      taskId: task.taskId,
      jobId: task.taskId,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId || '',
      kind: task.kind,
      status: task.status,
      label: task.label || '',
      command: task.command || '',
      args: Array.isArray(task.args) ? [...task.args] : [],
      serverId: task.serverId || '',
      toolName: task.toolName || '',
      exitCode: task.exitCode === undefined ? null : task.exitCode,
      durationMs: Number(task.durationMs || (task.status === 'running' ? Math.max(0, Date.now() - task.startedAtMs) : 0)),
      error: String(task.error || ''),
      logBytes: Number(task.totalLogChars || 0),
      truncated: Boolean(task.truncated),
      wakeOnComplete: Boolean(task.wakeOnComplete),
      wakeThreadId: String(task.wakeThreadId || ''),
      sandboxBackend: String(task.sandboxBackend || ''),
      osIsolated: Boolean(task.osIsolated),
      networkPolicy: String(task.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY),
      worktreeEpoch: task.worktreeEpoch === undefined ? null : Number(task.worktreeEpoch),
      startedAt: task.startedAt,
      updatedAt: task.updatedAt,
      finishedAt: task.finishedAt || '',
    };
  };

  const fireBgTaskCompleteWake = (task) => {
    if (!task || !task.wakeOnComplete || task.status === 'cancelled') return;
    if (typeof bgOnTaskCompleteFn !== 'function') return;
    const tail = String(task.combinedLog || '').slice(-1800);
    const payload = {
      taskId: task.taskId,
      jobId: task.taskId,
      workspaceId: task.workspaceId,
      sessionId: task.sessionId || '',
      kind: task.kind,
      status: task.status,
      label: task.label || task.command || task.toolName || task.taskId,
      command: task.command || '',
      args: Array.isArray(task.args) ? [...task.args] : [],
      exitCode: task.exitCode === undefined ? null : task.exitCode,
      durationMs: Number(task.durationMs || 0),
      error: String(task.error || ''),
      logTail: tail,
      wakeThreadId: String(task.wakeThreadId || ''),
      actorUserId: String(task.actorUserId || ''),
      worktreeEpoch: task.worktreeEpoch === undefined ? null : Number(task.worktreeEpoch),
    };
    Promise.resolve()
      .then(() => bgOnTaskCompleteFn(payload))
      .catch(() => {});
  };

  const settleBgTask = (task, { status, exitCode = null, error = '' }) => {
    if (!task || task.settled) return;
    task.settled = true;
    if (task.timer) {
      clearTimeout(task.timer);
      task.timer = null;
    }
    if (task.killTimer) {
      clearTimeout(task.killTimer);
      task.killTimer = null;
    }
    const nowMs = Date.now();
    task.status = status;
    task.exitCode = exitCode;
    task.error = String(error || '').slice(0, 1200);
    task.durationMs = Math.max(0, nowMs - task.startedAtMs);
    task.finishedAt = new Date(nowMs).toISOString();
    task.updatedAt = task.finishedAt;
    task.child = null;
    task.abortController = null;

    const store = resolveJobStore();
    if (store) {
      try {
        if (typeof store.upsertTraceStep === 'function') {
          store.upsertTraceStep(task.taskId, {
            id: `bg_${task.taskId}_end`,
            type: task.kind,
            label: task.label || task.command || task.toolName || task.taskId,
            status: status === 'done' ? 'done' : 'error',
            summary: status === 'done'
              ? `Exited ${exitCode ?? 0} in ${task.durationMs}ms`
              : (task.error || `Exited ${exitCode ?? 1}`),
            durationMs: task.durationMs,
          });
        }
        if (status === 'done' && typeof store.finishJob === 'function') {
          store.finishJob(task.taskId, { model: task.label || task.command || task.toolName });
        } else if (status === 'cancelled' && typeof store.cancelJob === 'function') {
          store.cancelJob(task.taskId);
        } else if (typeof store.failJob === 'function') {
          store.failJob(task.taskId, task.error || `Task exited with status ${exitCode ?? 1}`);
        }
      } catch {}
    }

    const evtType = status === 'done'
      ? 'bg_task_completed'
      : status === 'cancelled'
        ? 'bg_task_stopped'
        : 'bg_task_failed';
    emitBgEvent(task, {
      type: evtType,
      status: task.status,
      exitCode: task.exitCode,
      durationMs: task.durationMs,
      error: task.error,
      label: task.label || '',
      worktreeEpoch: task.worktreeEpoch,
    });

    fireBgTaskCompleteWake(task);
  };

  const countRunningBgTasksForWorkspace = (workspaceId) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    let count = 0;
    for (const t of bgTasks.values()) {
      if (t.workspaceId === cleanWs && t.status === 'running') count += 1;
    }
    return count;
  };

  const createBgTaskId = ({ kind, workspaceId, actorUserId, primaryModel }) => {
    const store = resolveJobStore();
    if (store && typeof store.createJob === 'function') {
      try {
        const created = store.createJob({
          kind,
          workspaceId,
          actorUserId,
          primaryModel: String(primaryModel || kind).slice(0, 80),
          status: 'running',
        });
        if (created?.jobId) return String(created.jobId);
      } catch {}
    }
    return `bg_${crypto.randomBytes(6).toString('hex')}`;
  };

  const execBgInSession = async ({
    workspaceId = 'default',
    sessionId = '',
    command = '',
    args = [],
    cwd = '',
    timeoutMs = 120_000,
    approved = false,
    commandLine = '',
    label = '',
    wakeOnComplete = true,
    wakeThreadId = '',
    actorUserId = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cleanWs = normalizeWorkspaceId(workspaceId);

    if (countRunningBgTasksForWorkspace(cleanWs) >= MAX_BG_TASKS_PER_WS) {
      return {
        ok: false,
        status: 429,
        error: `Background task limit reached (${MAX_BG_TASKS_PER_WS} active tasks for workspace). Wait for a task to finish or stop one with code_task_stop.`,
      };
    }

    const cleanCmd = path.basename(String(command || '').trim());
    const cleanArgs = (Array.isArray(args) ? args : []).map(a => String(a ?? '')).slice(0, 40);
    const effectiveCmdLine = String(commandLine || [cleanCmd, ...cleanArgs].filter(Boolean).join(' ')).trim();

    const policy = getWorkspacePermissionPolicy(cleanWs);
    const sandboxCaps = getDetectedSandboxCaps();
    const canUseOsShell =
      Boolean(policy.sandboxEnabled) &&
      Boolean(policy.allowCompoundShellInSandbox) &&
      (sandboxCaps.backend === 'bwrap' || sandboxCaps.backend === 'sandbox-exec');
    const isShellCmd = cleanCmd === 'bash' || cleanCmd === 'sh' || cleanCmd === 'zsh';

    const hardBlock = detectHardBlockedCommand(effectiveCmdLine);
    if (hardBlock.blocked) {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: 'HARD_BLOCK',
        hardBlocked: true,
        sandboxBackend: sandboxCaps.backend,
        error: hardBlock.reason,
      };
    }

    if (!cleanCmd || (!ALLOWED_CODING_COMMANDS.has(cleanCmd) && !(isShellCmd && canUseOsShell))) {
      return {
        ok: false,
        status: 400,
        sandboxBackend: sandboxCaps.backend,
        error: `Command "${cleanCmd || '(empty)'}" is not allowlisted for coding sessions. Allowed: ${Array.from(ALLOWED_CODING_COMMANDS).join(', ')}`,
      };
    }

    const permEval = evaluateExecutionPermission(policy, {
      toolName: 'code_exec',
      subject: effectiveCmdLine,
      commandLine: effectiveCmdLine,
      sandboxed: Boolean(policy.sandboxEnabled && sandboxCaps.osIsolated),
    });

    if (permEval.decision === 'deny') {
      return {
        ok: false,
        status: 403,
        permissionDecision: 'deny',
        matchedRule: permEval.matchedRule,
        hardBlocked: permEval.hardBlocked,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        error: permEval.reason,
      };
    }

    if (permEval.decision === 'ask' && !approved) {
      return {
        ok: false,
        status: 409,
        requiresApproval: true,
        permissionDecision: 'ask',
        matchedRule: permEval.matchedRule,
        mode: permEval.mode,
        sandboxBackend: sandboxCaps.backend,
        commandLine: effectiveCmdLine,
        error: permEval.reason,
      };
    }

    let execCwd = s.worktreeDir;
    if (cwd) {
      try {
        execCwd = resolveInsideDir(s.worktreeDir, cwd, { allowRoot: true }).absPath;
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Invalid cwd') };
      }
    }

    const homeDir = os.homedir();
    const existingCredPaths = SANDBOX_DENIED_CREDENTIAL_SUBPATHS
      .map(rel => path.join(homeDir, rel))
      .filter(p => {
        try { return fs.existsSync(p); } catch { return false; }
      });

    const egressInfo = buildAllowlistedEgressEnv({
      networkIsolated: Boolean(policy.networkIsolated),
      allowlistedDomains: Array.isArray(policy.egressAllowlist) ? policy.egressAllowlist : [],
      egressProxyUrl: typeof egressProxy?.getProxyEnv === 'function'
        ? (egressProxy.getProxyEnv()?.HTTPS_PROXY || egressProxy.getProxyEnv()?.HTTP_PROXY || '')
        : '',
      caCertPath: typeof egressProxy?.getCaCertPath === 'function' ? String(egressProxy.getCaCertPath() || '') : '',
    });

    const spawnSpec = buildSandboxedSpawnSpec({
      backend: policy.sandboxEnabled ? sandboxCaps.backend : 'constrained_exec',
      worktreeDir: s.worktreeDir,
      execCwd,
      command: cleanCmd,
      args: cleanArgs,
      homeDir,
      existingCredPaths,
      networkIsolated: Boolean(policy.networkIsolated),
      allowLocalPorts: Array.isArray(policy.allowLocalPorts) ? policy.allowLocalPorts : [],
      allowCompoundShell: canUseOsShell,
      compoundCommandLine: effectiveCmdLine,
      egressProxyUrl: egressInfo.proxyActive ? (egressInfo.env.HTTPS_PROXY || '') : '',
      egressCaCertPath: egressInfo.proxyActive ? (egressInfo.env.SSL_CERT_FILE || '') : '',
      allowlistedDomains: egressInfo.allowlistedDomains,
    });

    const clampedTimeout = Math.max(1000, Math.min(1_800_000, Number(timeoutMs) || 120_000));
    const safeEnv = sanitizeSandboxEnv(process.env, {
      egressEnv: egressInfo.env,
      networkPolicy: egressInfo.networkPolicy,
    });
    const redactionSecrets = collectKnownConnectorSecrets(cleanWs);
    const scrubOut = text => redactBrokeredSecretsFromOutput(text, redactionSecrets);

    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const taskLabel = String(label || effectiveCmdLine).trim().slice(0, 120);
    const taskId = createBgTaskId({
      kind: 'code_exec_bg',
      workspaceId: cleanWs,
      actorUserId: String(actorUserId || ''),
      primaryModel: taskLabel,
    });

    const task = {
      taskId,
      workspaceId: cleanWs,
      sessionId: s.sessionId,
      kind: 'code_exec_bg',
      status: 'running',
      label: taskLabel,
      command: cleanCmd,
      args: cleanArgs,
      serverId: '',
      toolName: '',
      exitCode: null,
      error: '',
      stdout: '',
      stderr: '',
      combinedLog: '',
      totalLogChars: 0,
      truncated: false,
      wakeOnComplete: wakeOnComplete !== false,
      wakeThreadId: String(wakeThreadId || '').trim().slice(0, 120),
      actorUserId: String(actorUserId || '').trim().slice(0, 80),
      sandboxBackend: spawnSpec.backend,
      osIsolated: Boolean(spawnSpec.osIsolated),
      networkPolicy: spawnSpec.networkPolicy || DEFAULT_EGRESS_NETWORK_POLICY,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      startedAtMs,
      startedAt,
      updatedAt: startedAt,
      finishedAt: '',
      durationMs: 0,
      settled: false,
      child: null,
      abortController: null,
      timer: null,
      killTimer: null,
    };

    pruneStaleBgTasks();
    bgTasks.set(taskId, task);

    const store = resolveJobStore();
    if (store && typeof store.upsertTraceStep === 'function') {
      try {
        store.upsertTraceStep(taskId, {
          id: `bg_${taskId}_start`,
          type: 'code_exec_bg',
          label: taskLabel,
          status: 'running',
          summary: `Started "${effectiveCmdLine}"`,
        });
      } catch {}
    }

    emitBgEvent(task, {
      type: 'bg_task_started',
      status: 'running',
      label: taskLabel,
      command: cleanCmd,
      args: cleanArgs,
      sandboxBackend: spawnSpec.backend,
      networkPolicy: task.networkPolicy,
    });

    let child;
    try {
      child = spawn(spawnSpec.spawnCommand, spawnSpec.spawnArgs, {
        cwd: execCwd,
        shell: false,
        detached: process.platform !== 'win32',
        env: safeEnv,
      });
    } catch (err) {
      const msg = scrubOut(String(err?.message || 'Failed to spawn background command'));
      settleBgTask(task, { status: 'error', exitCode: 1, error: msg });
      return {
        ok: false,
        status: 500,
        taskId,
        jobId: taskId,
        sessionId: s.sessionId,
        error: msg,
      };
    }

    task.child = child;
    task.timer = setTimeout(() => {
      if (task.settled) return;
      killChildProcessTree(child, 'SIGTERM');
      task.killTimer = setTimeout(() => killChildProcessTree(child, 'SIGKILL'), 2000);
      task.killTimer.unref?.();
      settleBgTask(task, {
        status: 'error',
        exitCode: 124,
        error: `Background command timed out after ${clampedTimeout}ms.`,
      });
    }, clampedTimeout);
    task.timer.unref?.();

    child.stdout?.on('data', chunk => {
      if (task.settled) return;
      appendBgLog(task, 'stdout', scrubOut(chunk.toString('utf8')));
    });
    child.stderr?.on('data', chunk => {
      if (task.settled) return;
      appendBgLog(task, 'stderr', scrubOut(chunk.toString('utf8')));
    });
    child.on('error', err => {
      if (task.settled) return;
      const msg = scrubOut(String(err?.message || 'Background process error'));
      appendBgLog(task, 'stderr', `${msg}\n`);
      settleBgTask(task, { status: 'error', exitCode: 1, error: msg });
    });
    child.on('close', code => {
      if (task.settled) return;
      const exitCode = Number(code ?? 0);
      try {
        if (!isReadOnlyExecCommand(cleanCmd, cleanArgs)) {
          bumpWorktreeEpoch(s, `code_exec_bg:${cleanCmd}`);
          task.worktreeEpoch = Math.max(0, Number(s.worktreeEpoch) || 0);
          persistCodingState();
        } else {
          invalidateSessionCodeGraph(s.sessionId);
        }
      } catch {}
      settleBgTask(task, {
        status: exitCode === 0 ? 'done' : 'error',
        exitCode,
        error: exitCode === 0 ? '' : `Command exited with status ${exitCode}.`,
      });
    });

    return {
      ok: true,
      status: 202,
      taskId,
      jobId: taskId,
      sessionId: s.sessionId,
      taskStatus: 'running',
      label: taskLabel,
      command: cleanCmd,
      args: cleanArgs,
      sandboxBackend: spawnSpec.backend,
      osIsolated: Boolean(spawnSpec.osIsolated),
      networkPolicy: task.networkPolicy,
      wakeOnComplete: task.wakeOnComplete,
      startedAt,
      timeoutMs: clampedTimeout,
    };
  };

  const trackAsyncMcpTask = ({
    workspaceId = 'default',
    sessionId = '',
    serverId = '',
    toolName = '',
    label = '',
    promise = null,
    abortController = null,
    wakeOnComplete = true,
    wakeThreadId = '',
    actorUserId = '',
    timeoutMs = 300_000,
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const taskLabel = String(label || `${serverId}:${toolName}` || 'async_mcp').trim().slice(0, 120);
    const taskId = createBgTaskId({
      kind: 'async_mcp',
      workspaceId: cleanWs,
      actorUserId: String(actorUserId || ''),
      primaryModel: taskLabel,
    });
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const redactionSecrets = collectKnownConnectorSecrets(cleanWs);
    const scrubOut = text => redactBrokeredSecretsFromOutput(text, redactionSecrets);

    const task = {
      taskId,
      workspaceId: cleanWs,
      sessionId: String(sessionId || '').trim(),
      kind: 'async_mcp',
      status: 'running',
      label: taskLabel,
      command: '',
      args: [],
      serverId: String(serverId || '').slice(0, 80),
      toolName: String(toolName || '').slice(0, 120),
      exitCode: null,
      error: '',
      stdout: '',
      stderr: '',
      combinedLog: '',
      totalLogChars: 0,
      truncated: false,
      wakeOnComplete: wakeOnComplete !== false,
      wakeThreadId: String(wakeThreadId || '').trim().slice(0, 120),
      actorUserId: String(actorUserId || '').trim().slice(0, 80),
      sandboxBackend: 'mcp_async',
      osIsolated: false,
      networkPolicy: 'brokered_mcp',
      worktreeEpoch: null,
      startedAtMs,
      startedAt,
      updatedAt: startedAt,
      finishedAt: '',
      durationMs: 0,
      settled: false,
      child: null,
      abortController: abortController || null,
      timer: null,
      killTimer: null,
    };

    pruneStaleBgTasks();
    bgTasks.set(taskId, task);
    emitBgEvent(task, {
      type: 'bg_task_started',
      status: 'running',
      label: taskLabel,
      serverId: task.serverId,
      toolName: task.toolName,
    });

    const clampedTimeout = Math.max(1000, Math.min(1_800_000, Number(timeoutMs) || 300_000));
    task.timer = setTimeout(() => {
      if (task.settled) return;
      try { task.abortController?.abort(new Error('Async MCP task timed out')); } catch {}
      settleBgTask(task, { status: 'error', exitCode: 124, error: `Async MCP task timed out after ${clampedTimeout}ms.` });
    }, clampedTimeout);
    task.timer.unref?.();

    if (promise && typeof promise.then === 'function') {
      Promise.resolve(promise)
        .then(result => {
          if (task.settled) return;
          const summaryText = typeof result === 'string'
            ? result
            : JSON.stringify(result ?? { ok: true }, null, 2);
          appendBgLog(task, 'stdout', scrubOut(summaryText));
          settleBgTask(task, { status: 'done', exitCode: 0, error: '' });
        })
        .catch(err => {
          if (task.settled) return;
          const msg = scrubOut(String(err?.message || err || 'Async MCP task failed.'));
          appendBgLog(task, 'stderr', `${msg}\n`);
          settleBgTask(task, { status: 'error', exitCode: 1, error: msg });
        });
    }

    return {
      ok: true,
      status: 202,
      taskId,
      jobId: taskId,
      task: serializeBgTask(task),
    };
  };

  const getBackgroundTaskStatus = ({
    workspaceId = 'default',
    taskId = '',
    sessionId = '',
    status = '',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const cleanTid = String(taskId || '').trim();
    if (cleanTid) {
      if (!BG_TASK_ID_RE.test(cleanTid)) {
        return { ok: false, status: 400, error: 'Invalid taskId format.' };
      }
      const live = bgTasks.get(cleanTid);
      if (live) {
        if (live.workspaceId !== cleanWs) {
          return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
        }
        return { ok: true, task: serializeBgTask(live) };
      }
      const store = resolveJobStore();
      const persisted = store && typeof store.getJob === 'function' ? store.getJob(cleanTid) : null;
      if (persisted && (persisted.kind === 'code_exec_bg' || persisted.kind === 'async_mcp')) {
        if (normalizeWorkspaceId(persisted.workspaceId) !== cleanWs) {
          return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
        }
        return {
          ok: true,
          task: {
            taskId: persisted.jobId,
            jobId: persisted.jobId,
            workspaceId: persisted.workspaceId,
            sessionId: '',
            kind: persisted.kind,
            status: persisted.status,
            label: persisted.modelUsed || persisted.kind,
            command: persisted.modelUsed || '',
            args: [],
            exitCode: persisted.status === 'done' ? 0 : (persisted.status === 'error' ? 1 : null),
            durationMs: 0,
            error: String(persisted.error || ''),
            logBytes: String(persisted.text || '').length,
            truncated: false,
            wakeOnComplete: false,
            wakeThreadId: '',
            sandboxBackend: '',
            osIsolated: false,
            networkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
            worktreeEpoch: null,
            startedAt: persisted.createdAt,
            updatedAt: persisted.updatedAt,
            finishedAt: persisted.status === 'running' ? '' : persisted.updatedAt,
          },
        };
      }
      return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
    }

    const cleanSid = String(sessionId || '').trim();
    const cleanStatus = String(status || '').trim().toLowerCase();
    const seen = new Set();
    const tasks = [];
    for (const t of bgTasks.values()) {
      if (t.workspaceId !== cleanWs) continue;
      if (cleanSid && t.sessionId !== cleanSid) continue;
      if (cleanStatus && t.status !== cleanStatus) continue;
      seen.add(t.taskId);
      tasks.push(serializeBgTask(t));
    }
    const store = resolveJobStore();
    if (store && typeof store.listJobs === 'function' && !cleanSid) {
      try {
        const persisted = store.listJobs([], { workspaceId: cleanWs });
        for (const j of persisted) {
          if (seen.has(j.jobId)) continue;
          if (j.kind !== 'code_exec_bg' && j.kind !== 'async_mcp') continue;
          if (cleanStatus && j.status !== cleanStatus) continue;
          tasks.push({
            taskId: j.jobId,
            jobId: j.jobId,
            workspaceId: j.workspaceId,
            sessionId: '',
            kind: j.kind,
            status: j.status,
            label: j.modelUsed || j.kind,
            command: j.modelUsed || '',
            args: [],
            exitCode: j.status === 'done' ? 0 : (j.status === 'error' ? 1 : null),
            durationMs: 0,
            error: String(j.error || ''),
            logBytes: Number(j.textLength || 0),
            truncated: false,
            wakeOnComplete: false,
            wakeThreadId: '',
            sandboxBackend: '',
            osIsolated: false,
            networkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
            worktreeEpoch: null,
            startedAt: j.createdAt,
            updatedAt: j.updatedAt,
            finishedAt: j.status === 'running' ? '' : j.updatedAt,
          });
        }
      } catch {}
    }
    tasks.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return {
      ok: true,
      tasks,
      runningCount: tasks.filter(t => t.status === 'running').length,
      totalCount: tasks.length,
    };
  };

  const getBackgroundTaskLogs = ({
    workspaceId = 'default',
    taskId = '',
    offset = 0,
    tailLines = 0,
    maxChars = 8000,
    stream = 'all',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const cleanTid = String(taskId || '').trim();
    if (!cleanTid || !BG_TASK_ID_RE.test(cleanTid)) {
      return { ok: false, status: 400, error: 'Valid taskId is required.' };
    }
    const clampedMax = Math.max(1, Math.min(64_000, Number(maxChars) || 8000));
    const cleanStream = ['stdout', 'stderr', 'all'].includes(String(stream || '').toLowerCase())
      ? String(stream).toLowerCase()
      : 'all';

    let rawLog = '';
    let taskStatus = '';
    let exitCode = null;
    let truncatedBuffer = false;
    const live = bgTasks.get(cleanTid);
    if (live) {
      if (live.workspaceId !== cleanWs) {
        return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
      }
      rawLog = cleanStream === 'stdout' ? live.stdout : cleanStream === 'stderr' ? live.stderr : live.combinedLog;
      taskStatus = live.status;
      exitCode = live.exitCode;
      truncatedBuffer = Boolean(live.truncated);
    } else {
      const store = resolveJobStore();
      const persisted = store && typeof store.getJob === 'function' ? store.getJob(cleanTid) : null;
      if (!persisted || (persisted.kind !== 'code_exec_bg' && persisted.kind !== 'async_mcp')) {
        return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
      }
      if (normalizeWorkspaceId(persisted.workspaceId) !== cleanWs) {
        return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
      }
      rawLog = String(persisted.text || '');
      taskStatus = persisted.status;
      exitCode = persisted.status === 'done' ? 0 : (persisted.status === 'error' ? 1 : null);
    }

    let sliced = '';
    let nextOffset = rawLog.length;
    const tail = Math.max(0, Math.floor(Number(tailLines) || 0));
    if (tail > 0) {
      const lines = rawLog.split('\n');
      sliced = lines.slice(-tail).join('\n');
      if (sliced.length > clampedMax) sliced = sliced.slice(sliced.length - clampedMax);
    } else {
      const start = Math.max(0, Math.min(rawLog.length, Math.floor(Number(offset) || 0)));
      sliced = rawLog.slice(start, start + clampedMax);
      nextOffset = start + sliced.length;
    }

    return {
      ok: true,
      taskId: cleanTid,
      status: taskStatus,
      exitCode,
      stream: cleanStream,
      logs: sliced,
      nextOffset,
      totalChars: rawLog.length,
      hasMore: nextOffset < rawLog.length,
      truncatedBuffer,
    };
  };

  const stopBackgroundTask = ({
    workspaceId = 'default',
    taskId = '',
    reason = 'Stopped by user.',
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId);
    const cleanTid = String(taskId || '').trim();
    if (!cleanTid || !BG_TASK_ID_RE.test(cleanTid)) {
      return { ok: false, status: 400, error: 'Valid taskId is required.' };
    }
    const task = bgTasks.get(cleanTid);
    if (!task) {
      const store = resolveJobStore();
      const persisted = store && typeof store.getJob === 'function' ? store.getJob(cleanTid) : null;
      if (persisted && (persisted.kind === 'code_exec_bg' || persisted.kind === 'async_mcp') && normalizeWorkspaceId(persisted.workspaceId) === cleanWs) {
        if (persisted.status === 'running' && typeof store.cancelJob === 'function') {
          store.cancelJob(cleanTid);
        }
        return { ok: true, taskId: cleanTid, status: 'cancelled', alreadyStopped: persisted.status !== 'running' };
      }
      return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
    }
    if (task.workspaceId !== cleanWs) {
      return { ok: false, status: 404, error: `Background task "${cleanTid}" not found.` };
    }
    if (task.settled || task.status !== 'running') {
      return { ok: true, taskId: cleanTid, status: task.status, alreadyStopped: true, task: serializeBgTask(task) };
    }
    const child = task.child;
    const ac = task.abortController;
    settleBgTask(task, {
      status: 'cancelled',
      exitCode: null,
      error: String(reason || 'Stopped by user.').slice(0, 240),
    });
    if (ac) {
      try { ac.abort(new Error('Cancelled by user')); } catch {}
    }
    if (child) {
      killChildProcessTree(child, 'SIGTERM');
      const forceTimer = setTimeout(() => killChildProcessTree(child, 'SIGKILL'), 1500);
      forceTimer.unref?.();
    }
    return {
      ok: true,
      taskId: cleanTid,
      status: 'cancelled',
      alreadyStopped: false,
      task: serializeBgTask(task),
    };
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

    if (!s.modifiedFiles) s.modifiedFiles = new Set();
    const prevModSize = s.modifiedFiles.size;
    for (const f of parsed.files) {
      if (f?.path) s.modifiedFiles.add(f.path);
    }
    if (s.modifiedFiles.size !== prevModSize) {
      persistCodingState();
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
    expectedEpoch = undefined,
    agentName = '',
    leaseOwner = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    try {
      const { relPath: cleanRel, absPath } = resolveInsideDir(s.worktreeDir, relPath);
      const actorOwner = String(leaseOwner || agentName || '').trim();
      const { board: leaseBoard } = getOrCreateTeamBoard(workspaceId);
      const leaseChk = evaluateWriteLeaseConflict(leaseBoard.leases || [], {
        owner: actorOwner,
        path: cleanRel,
      });
      if (!leaseChk.allowed) {
        return {
          ok: false,
          status: 409,
          leaseConflict: true,
          lease: leaseChk.conflict,
          error: leaseChk.reason,
        };
      }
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
      if (!Array.isArray(s.rejectedPatches)) s.rejectedPatches = [];
      s.rejectedPatches.push(`Rolled back ${cleanRel} to version ${resolvedVersion}`);
      if (s.rejectedPatches.length > 20) s.rejectedPatches = s.rejectedPatches.slice(-20);
      const worktreeEpoch = bumpWorktreeEpoch(s, 'code_rollback');
      persistCodingState();
      emitSessionEvent(s.sessionId, {
        type: 'file_changed',
        sessionId: s.sessionId,
        path: cleanRel,
        op: 'rollback',
        worktreeEpoch,
      });
      return { ok: true, sessionId: s.sessionId, path: cleanRel, restoredVersion: resolvedVersion, revision: rev, worktreeEpoch };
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
    s.lastDiagnostics = {
      errorCount,
      warningCount,
      checkedFiles: targets.length,
      checkedAt: new Date().toISOString(),
    };
    persistCodingState();
    emitSessionEvent(s.sessionId, { type: 'diagnostics', ...out });
    return out;
  };

  const collectSessionDiffContext = (s) => {
    const changedSet = new Set();
    let hasHead = false;
    try {
      const headRes = runGitSync(s.worktreeDir, ['rev-parse', '--verify', 'HEAD']);
      hasHead = Boolean(headRes.ok);
    } catch {}
    if (!hasHead) {
      for (const rel of s.modifiedFiles || []) {
        if (rel) changedSet.add(rel);
      }
    }
    const diffNamesRes = runGitSync(s.worktreeDir, hasHead ? ['diff', '--name-only', 'HEAD'] : ['diff', '--name-only']);
    if (diffNamesRes.ok && diffNamesRes.stdout) {
      for (const line of diffNamesRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) changedSet.add(trimmed);
      }
    }
    const untrackedRes = runGitSync(s.worktreeDir, ['ls-files', '--others', '--exclude-standard']);
    const untrackedFiles = [];
    if (untrackedRes.ok && untrackedRes.stdout) {
      for (const line of untrackedRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) {
          changedSet.add(trimmed);
          untrackedFiles.push(trimmed);
        }
      }
    }
    const diffRes = runGitSync(s.worktreeDir, hasHead ? ['diff', 'HEAD'] : ['diff']);
    const parts = [];
    if (diffRes.ok && diffRes.stdout) {
      parts.push(diffRes.stdout.slice(0, 128 * 1024));
    }
    let realRoot = '';
    try {
      realRoot = fs.realpathSync(s.worktreeDir);
    } catch {}
    let extraBytes = 0;
    const maxExtraBytes = 64 * 1024;
    if (realRoot && untrackedFiles.length > 0) {
      for (const rel of untrackedFiles.slice(0, 25)) {
        if (extraBytes >= maxExtraBytes) break;
        try {
          const full = path.join(realRoot, rel);
          if (!fs.existsSync(full)) continue;
          const lst = fs.lstatSync(full);
          if (lst.isSymbolicLink() || !lst.isFile() || lst.size > 32 * 1024) continue;
          const realFile = fs.realpathSync(full);
          if (realFile !== realRoot && !realFile.startsWith(realRoot + path.sep)) continue;
          const raw = fs.readFileSync(realFile, 'utf8');
          if (raw.includes('\0')) continue;
          const added = raw.split(/\r?\n/).map(l => `+${l}`).join('\n');
          const chunk = `diff --git a/${rel} b/${rel}\n--- /dev/null\n+++ b/${rel}\n${added}`;
          extraBytes += chunk.length;
          parts.push(chunk.slice(0, maxExtraBytes));
        } catch {}
      }
    }
    return {
      changedFiles: Array.from(changedSet).sort(),
      diffText: parts.join('\n'),
    };
  };

  const evaluateSessionRepoPolicies = (
    s,
    {
      commitMessage = '',
      prTitle = '',
      prBody = '',
      diagnostics = undefined,
      testRun = undefined,
      lintPassed = undefined,
      changedFiles = undefined,
      diffText = undefined,
      userRulesDir = '',
    } = {}
  ) => {
    const cleanWs = normalizeWorkspaceId(s.workspaceId || 'default');
    const resolvedUserDir = userRulesDir || path.join(dataDir || path.join(process.cwd(), '.data'), 'user-rules', cleanWs);
    const rules = discoverRepoRulesFromDir(s.worktreeDir, { userRulesDir: resolvedUserDir });
    const ctx = (Array.isArray(changedFiles) && typeof diffText === 'string')
      ? { changedFiles, diffText }
      : collectSessionDiffContext(s);
    const report = evaluateRepoPolicies(rules.policies || {}, {
      changedFiles: Array.isArray(changedFiles) ? changedFiles : ctx.changedFiles,
      diffText: typeof diffText === 'string' ? diffText : ctx.diffText,
      commitMessage,
      prTitle,
      prBody,
      diagnostics,
      testRun,
      lintPassed,
    });
    return {
      ...report,
      ruleSources: (rules.files || []).map(f => f.path),
      ...(rules.prTemplatePath ? { prTemplatePath: rules.prTemplatePath } : {}),
      policies: rules.policies,
    };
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
    skipPolicyGate = false,
    lintPassed = undefined,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    const cleanTitle = String(title || s.title || `AI KB: ${s.branch}`).trim().slice(0, 140);
    const cleanBase = String(baseBranch || 'main').trim() || 'main';
    const cleanRemote = String(remoteName || 'origin').trim().replace(/[^a-zA-Z0-9._-]/g, '') || 'origin';
    const msg = String(commitMessage || cleanTitle).trim().slice(0, 240);

    // Pre-PR repo policy gate (SWE-CC): evaluate before staging, committing, or pushing.
    let policyReport = null;
    if (!skipPolicyGate) {
      const prelim = evaluateSessionRepoPolicies(s, {
        commitMessage: msg,
        prTitle: cleanTitle,
        prBody: String(body || ''),
        lintPassed,
      });
      if (prelim.policies?.requireLintCheck && lintPassed === undefined) {
        const diag = await runDiagnostics({ workspaceId, sessionId });
        policyReport = evaluateSessionRepoPolicies(s, {
          commitMessage: msg,
          prTitle: cleanTitle,
          prBody: String(body || ''),
          diagnostics: diag,
          lintPassed,
        });
      } else {
        policyReport = prelim;
      }
      if (!policyReport.ok) {
        return {
          ok: false,
          status: 422,
          policyBlocked: true,
          repoPolicies: policyReport,
          actionableDiff: policyReport.actionableDiff,
          error: `Pre-PR policy check failed: ${policyReport.summary}`,
        };
      }
    }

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
        ...(policyReport ? { repoPolicies: policyReport } : {}),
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

    // Pass GitHub token safely via ephemeral 0o700 GIT_ASKPASS script (never embedded in URLs or argv)
    const tokenVal = String(githubToken || '').trim();
    const askPassDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-askpass-'));
    const askPassPath = path.join(askPassDir, 'askpass.sh');
    let pushRes;
    try {
      fs.writeFileSync(
        askPassPath,
        '#!/bin/sh\ncase "$1" in\n  *Username*) printf "%s\\n" "x-access-token" ;;\n  *) printf "%s\\n" "$AIKB_GIT_TOKEN" ;;\nesac\n',
        { encoding: 'utf8', mode: 0o700 }
      );
      pushRes = runGitSync(s.worktreeDir, ['push', '-u', cleanRemote, s.branch], 30_000, {
        GIT_ASKPASS: askPassPath,
        GIT_TERMINAL_PROMPT: '0',
        AIKB_GIT_TOKEN: tokenVal,
      });
    } finally {
      try {
        fs.rmSync(askPassDir, { recursive: true, force: true });
      } catch {}
    }
    if (!pushRes.ok) {
      const safeErr = redactBrokeredSecretsFromOutput(pushRes.stderr || 'git push failed', [tokenVal]);
      return { ok: false, status: 400, error: safeErr };
    }

    // Prefer out-of-process credential broker for GitHub PR API call so raw token stays isolated.
    let prData = {};
    let prOk = false;
    let prStatus = 500;
    let prViaBroker = false;
    const broker = await resolveCredentialBroker();
    if (broker) {
      try {
        const synced = await broker.rpc('coding.syncConnectorToken', {
          workspaceId,
          slotId: 'github',
          provider: 'github',
          token: tokenVal,
        });
        if (synced?.ok && synced.handle) {
          const brokerRes = await broker.rpc('coding.githubCreatePr', {
            handle: synced.handle,
            owner: slug.owner,
            repo: slug.repo,
            title: cleanTitle,
            body: String(body || ''),
            head: s.branch,
            base: cleanBase,
            draft: Boolean(draft),
          });
          prViaBroker = true;
          prOk = Boolean(brokerRes?.ok);
          prStatus = Number(brokerRes?.status || (prOk ? 201 : 400));
          prData = prOk
            ? { number: brokerRes.prNumber, html_url: brokerRes.url, draft: brokerRes.draft }
            : { message: brokerRes?.error || `GitHub PR creation failed (${prStatus})` };
        }
      } catch {}
    }
    if (!prViaBroker) {
      const resp = await fetch(`https://api.github.com/repos/${slug.owner}/${slug.repo}/pulls`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${tokenVal}`,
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
      prStatus = resp.status;
      prOk = resp.ok;
      prData = await resp.json().catch(() => ({}));
    }
    if (!prOk) {
      return {
        ok: false,
        status: prStatus,
        brokered: prViaBroker,
        error: redactBrokeredSecretsFromOutput(
          prData?.message || `GitHub PR creation failed (${prStatus})`,
          [tokenVal]
        ),
      };
    }
    const prUrl = prData.html_url || prData.url || '';
    s.pullRequestUrl = prUrl;
    s.pullRequestNumber = Number(prData.number || 0);
    persistCodingState();
    return {
      ok: true,
      draft: Boolean(draft || prData?.draft),
      brokered: prViaBroker,
      sessionId: s.sessionId,
      prNumber: prData.number,
      url: prUrl,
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
    invalidateSessionCodeGraph(s.sessionId);
    persistCodingState();
    emitSessionEvent(s.sessionId, { type: 'session_closed', sessionId: s.sessionId });
    subscribers.delete(s.sessionId);
    return { ok: true, sessionId: s.sessionId };
  };

  const discoverRepoRules = ({
    workspaceId = 'default',
    sessionId = '',
    activePath = '',
    userRulesDir = '',
    maxFileChars = 4000,
    maxTotalChars = 14_000,
  } = {}) => {
    const cleanWs = normalizeWorkspaceId(workspaceId || 'default');
    const resolvedUserDir = userRulesDir || path.join(dataDir || path.join(process.cwd(), '.data'), 'user-rules', cleanWs);
    if (sessionId) {
      const chk = requireSession(workspaceId, sessionId);
      if (!chk.ok) return chk;
      const out = discoverRepoRulesFromDir(chk.session.worktreeDir, {
        activePath,
        userRulesDir: resolvedUserDir,
        maxFileChars,
        maxTotalChars,
      });
      return { ...out, sessionId: chk.session.sessionId, branch: chk.session.branch };
    }
    const baseRoot = defaultBaseDir && fs.existsSync(path.join(defaultBaseDir, cleanWs))
      ? path.join(defaultBaseDir, cleanWs)
      : process.cwd();
    return discoverRepoRulesFromDir(baseRoot, {
      activePath,
      userRulesDir: resolvedUserDir,
      maxFileChars,
      maxTotalChars,
    });
  };

  const captureTurnCheckpoint = ({
    workspaceId = 'default',
    sessionId = '',
    threadId = '',
    turnIndex = 0,
    nodeCount = 0,
    lastNodeId = '',
    label = '',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    if (!Array.isArray(s.checkpoints)) s.checkpoints = [];

    const checkpointId = `cp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const tmpIndexPath = path.join(os.tmpdir(), `aikb-idx-${checkpointId}`);
    let commitHash = '';
    let worktreeDirty = false;
    try {
      const statusOut = runGitSync(s.worktreeDir, ['status', '--porcelain']);
      worktreeDirty = Boolean(statusOut.stdout.trim());

      const headOut = runGitSync(s.worktreeDir, ['rev-parse', 'HEAD']);
      const parentSha = headOut.ok ? headOut.stdout.trim() : '';

      const indexEnv = { GIT_INDEX_FILE: tmpIndexPath };
      if (parentSha) {
        runGitSync(s.worktreeDir, ['read-tree', parentSha], 15_000, indexEnv);
      } else {
        runGitSync(s.worktreeDir, ['read-tree', '--empty'], 15_000, indexEnv);
      }
      runGitSync(s.worktreeDir, ['add', '-A'], 15_000, indexEnv);
      const treeRes = runGitSync(s.worktreeDir, ['write-tree'], 15_000, indexEnv);
      if (treeRes.ok && treeRes.stdout.trim()) {
        const treeSha = treeRes.stdout.trim();
        const commitArgs = ['commit-tree', treeSha];
        if (parentSha) commitArgs.push('-p', parentSha);
        commitArgs.push('-m', `aikb checkpoint ${checkpointId}: ${String(label || `turn ${turnIndex}`).slice(0, 80)}`);
        const commitRes = runGitSync(s.worktreeDir, commitArgs, 15_000, {
          GIT_AUTHOR_NAME: 'AI KB Checkpoint',
          GIT_AUTHOR_EMAIL: 'checkpoint@ai-kb.local',
          GIT_COMMITTER_NAME: 'AI KB Checkpoint',
          GIT_COMMITTER_EMAIL: 'checkpoint@ai-kb.local',
        });
        if (commitRes.ok && commitRes.stdout.trim()) {
          commitHash = commitRes.stdout.trim();
          const refName = `refs/aikb-checkpoints/${s.sessionId}/${checkpointId}`;
          runGitSync(s.worktreeDir, ['update-ref', refName, commitHash]);
        }
      }
    } catch {
      // Non-fatal: still record metadata checkpoint
    } finally {
      try {
        if (fs.existsSync(tmpIndexPath)) fs.unlinkSync(tmpIndexPath);
      } catch {}
    }

    const record = buildTurnCheckpointRecord({
      checkpointId,
      sessionId: s.sessionId,
      threadId,
      turnIndex,
      nodeCount,
      lastNodeId,
      label,
      gitCommit: commitHash,
      gitBranch: s.branch,
      worktreeDirty,
    });
    s.checkpoints.push(record);
    if (s.checkpoints.length > 40) {
      s.checkpoints = s.checkpoints.slice(-40);
    }
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    return { ok: true, checkpoint: record, totalCheckpoints: s.checkpoints.length };
  };

  const listCheckpoints = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cps = Array.isArray(s.checkpoints) ? s.checkpoints.slice().reverse() : [];
    return { ok: true, sessionId: s.sessionId, branch: s.branch, checkpoints: cps };
  };

  const rewindToCheckpoint = ({
    workspaceId = 'default',
    sessionId = '',
    checkpointId = '',
    expectedEpoch = undefined,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    const cleanCpId = String(checkpointId || '').trim();
    const cps = Array.isArray(s.checkpoints) ? s.checkpoints : [];
    const target = cps.find(c => c.checkpointId === cleanCpId);
    if (!target) {
      return { ok: false, status: 404, error: `Checkpoint "${cleanCpId}" not found.` };
    }
    if (!target.gitCommit) {
      return { ok: false, status: 400, error: `Checkpoint "${cleanCpId}" has no git snapshot commit.` };
    }

    // Snapshot current worktree files into FeAVL history so individual file versions remain recoverable
    snapshotWorkspaceFiles(s, 'pre_rewind');

    // Compute which files differ from target commit
    const diffStatRes = runGitSync(s.worktreeDir, ['diff', '--name-only', target.gitCommit]);
    const changedFiles = String(diffStatRes.stdout || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    // Restore tracked + snapshot files from target checkpoint commit tree into working directory without moving branch history
    const restoreRes = runGitSync(s.worktreeDir, ['read-tree', '--reset', '-u', target.gitCommit]);
    if (!restoreRes.ok) {
      return { ok: false, status: 500, error: restoreRes.stderr || 'Failed to restore worktree tree.' };
    }
    // Remove untracked files that did not exist at checkpoint time (respecting .gitignore & .git)
    runGitSync(s.worktreeDir, ['clean', '-fd']);
    // Re-sync git index to HEAD so `git diff` stays clean against baseRef/HEAD for the restored working tree
    const headCheck = runGitSync(s.worktreeDir, ['rev-parse', 'HEAD']);
    if (headCheck.ok && headCheck.stdout.trim()) {
      runGitSync(s.worktreeDir, ['reset', '--mixed', headCheck.stdout.trim()]);
    }

    snapshotWorkspaceFiles(s, 'post_rewind');
    s.updatedAt = new Date().toISOString();
    const worktreeEpoch = bumpWorktreeEpoch(s, 'checkpoint_rewind');
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'session_rewound',
      sessionId: s.sessionId,
      checkpointId: target.checkpointId,
      restoredCommit: target.gitCommit,
      changedFiles,
      worktreeEpoch,
    });
    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch,
      checkpoint: target,
      restoredCommit: target.gitCommit,
      changedFiles,
    };
  };

  const createDeltaBoxCheckpoint = ({
    workspaceId = 'default',
    sessionId = '',
    label = '',
    hypothesis = '',
    pinned = false,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    if (!Array.isArray(s.deltaboxCheckpoints)) s.deltaboxCheckpoints = [];
    const dbx = recordDeltaBoxCheckpoint(s, {
      operation: 'manual_checkpoint',
      label: String(label || 'Manual checkpoint').trim(),
      hypothesis: String(hypothesis || '').trim(),
      pinned: Boolean(pinned),
    });
    if (!dbx.ok || !dbx.checkpoint) {
      return {
        ok: false,
        status: 400,
        error: dbx.snapshot?.error || 'Failed to capture DeltaBox checkpoint.',
      };
    }
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    return {
      ok: true,
      sessionId: s.sessionId,
      checkpoint: dbx.checkpoint,
      deduplicated: dbx.deduplicated,
      captureMs: dbx.captureMs,
      summary: buildDeltaBoxTimelineSummary(s.deltaboxCheckpoints),
    };
  };

  const listDeltaBoxCheckpoints = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cps = Array.isArray(s.deltaboxCheckpoints) ? s.deltaboxCheckpoints.slice() : [];
    return {
      ok: true,
      sessionId: s.sessionId,
      checkpoints: cps.slice().reverse(),
      summary: buildDeltaBoxTimelineSummary(cps),
    };
  };

  const revertToDeltaBoxCheckpoint = ({
    workspaceId = 'default',
    sessionId = '',
    checkpointId = '',
    stepsBack = undefined,
    hypothesis = '',
    expectedEpoch = undefined,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    const cps = Array.isArray(s.deltaboxCheckpoints) ? s.deltaboxCheckpoints : [];
    const pick = selectBacktrackTarget(cps, { checkpointId, stepsBack, hypothesis });
    if (!pick.ok || !pick.target) {
      return { ok: false, status: 404, error: pick.error || 'DeltaBox checkpoint not found.' };
    }
    const target = pick.target;
    const snap = hydrateSnapshotFromTreeOid(s.worktreeDir, target.treeOid);
    if (!snap.ok) {
      return { ok: false, status: 400, error: snap.error || 'DeltaBox tree object unavailable.' };
    }
    const rb = restoreWorktreeSnapshot(s.worktreeDir, snap);
    if (!rb.ok || !rb.restored) {
      return { ok: false, status: 500, error: rb.error || 'Failed to restore DeltaBox checkpoint.' };
    }
    target.restoreMs = rb.durationMs;
    target.revertCount = Math.max(0, Number(target.revertCount) || 0) + 1;
    target.lastRevertedAt = new Date().toISOString();
    s.updatedAt = new Date().toISOString();
    const worktreeEpoch = bumpWorktreeEpoch(s, 'deltabox_revert');
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'deltabox_reverted',
      sessionId: s.sessionId,
      checkpointId: target.id,
      treeOid: target.treeOid,
      restoreMs: rb.durationMs,
      removedPaths: rb.removedPaths,
      worktreeEpoch,
    });
    return {
      ok: true,
      sessionId: s.sessionId,
      checkpointId: target.id,
      treeOid: target.treeOid,
      reason: pick.reason,
      restoreMs: rb.durationMs,
      removedPaths: rb.removedPaths,
      worktreeEpoch,
      summary: buildDeltaBoxTimelineSummary(cps),
    };
  };

  const LSP_IDLE_TTL_MS = 5 * 60 * 1000;
  const LSP_PRELOAD_MAX_FILES = 160;
  const lspDaemonPool = new Map(); // realRoot -> warm tsc --lsp --stdio daemon

  const closeLspDaemon = daemon => {
    if (!daemon || daemon.disposing) return;
    daemon.disposing = true;
    if (daemon.idleTimer) {
      clearTimeout(daemon.idleTimer);
      daemon.idleTimer = null;
    }
    if (lspDaemonPool.get(daemon.realRoot) === daemon) {
      lspDaemonPool.delete(daemon.realRoot);
    }
    try {
      if (!daemon.closed) {
        daemon.request('shutdown', null, 1000).catch(() => {});
        daemon.notify('exit', null);
      }
    } catch {}
    setTimeout(() => {
      try {
        if (daemon.proc && !daemon.proc.killed) daemon.proc.kill('SIGKILL');
      } catch {}
    }, 200).unref();
  };

  const touchLspDaemonIdleTimer = daemon => {
    if (!daemon || daemon.closed || daemon.disposing) return;
    if (daemon.idleTimer) clearTimeout(daemon.idleTimer);
    daemon.idleTimer = setTimeout(() => {
      closeLspDaemon(daemon);
    }, LSP_IDLE_TTL_MS);
    if (typeof daemon.idleTimer.unref === 'function') {
      daemon.idleTimer.unref();
    }
  };

  const getLspPoolStats = () => ({
    activeDaemons: lspDaemonPool.size,
    idleTtlMs: LSP_IDLE_TTL_MS,
    daemons: Array.from(lspDaemonPool.values()).map(d => ({
      rootDir: d.realRoot,
      pid: d.pid || null,
      openDocsCount: d.openDocs.size,
      reuseCount: d.reuseCount,
      didOpenCount: d.didOpenCount,
      didChangeCount: d.didChangeCount,
      requestCount: d.requestCount,
      createdAt: d.createdAt,
      lastUsedAt: d.lastUsedAt,
    })),
  });

  const dispose = () => {
    for (const task of bgTasks.values()) {
      if (task.timer) { clearTimeout(task.timer); task.timer = null; }
      if (task.killTimer) { clearTimeout(task.killTimer); task.killTimer = null; }
      if (task.child && !task.settled) {
        killChildProcessTree(task.child, 'SIGKILL');
      }
      if (task.abortController && !task.settled) {
        try { task.abortController.abort(new Error('Session manager disposed')); } catch {}
      }
    }
    bgTasks.clear();
    subscribers.clear();
    for (const daemon of Array.from(lspDaemonPool.values())) {
      closeLspDaemon(daemon);
    }
    lspDaemonPool.clear();
  };

  // ========================================================================
  // Category 2: LSP (.lsp.json + TS Language Service), Security Review,
  // Stacked Branch Review, Inline Comments & Ship Pipeline
  // ========================================================================

  const resolveIntelRoot = (workspaceId = 'default', sessionId = '') => {
    const sid = String(sessionId || '').trim();
    if (sid) {
      const chk = requireSession(workspaceId, sid);
      if (!chk.ok) return chk;
      return { ok: true, rootDir: chk.session.worktreeDir, session: chk.session, mode: 'worktree' };
    }
    const base = path.resolve(process.cwd());
    if (!fs.existsSync(base)) {
      return { ok: false, status: 404, error: 'Repository root not found.' };
    }
    return { ok: true, rootDir: base, session: null, mode: 'repo' };
  };

  const loadLspConfig = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, mode } = rootRes;
    let parsed = parseLspConfigJson('', '.lsp.json');
    let configExists = false;
    try {
      const cfg = resolveInsideDir(rootDir, '.lsp.json');
      if (fs.existsSync(cfg.absPath) && fs.statSync(cfg.absPath).isFile()) {
        const stat = fs.statSync(cfg.absPath);
        if (stat.size <= 64 * 1024) {
          configExists = true;
          parsed = parseLspConfigJson(fs.readFileSync(cfg.absPath, 'utf8'), '.lsp.json');
        }
      }
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Invalid .lsp.json path') };
    }
    const builtinServer = {
      id: 'builtin-typescript',
      command: 'typescript-language-service',
      args: ['in-process'],
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'],
      languages: ['typescript', 'javascript'],
      builtin: true,
    };
    return {
      ok: parsed.ok,
      mode,
      configExists,
      sourcePath: '.lsp.json',
      builtinAvailable: true,
      servers: [builtinServer, ...(parsed.servers || [])],
      customServers: parsed.servers || [],
      rejected: parsed.rejected || [],
      ...(parsed.error ? { error: parsed.error } : {}),
    };
  };

  const collectCodeFilesForTs = (rootDir, ensureRelPath = '', maxFiles = 160) => {
    const realRoot = fs.realpathSync(rootDir);
    const out = new Set();
    const walk = (dir, depth = 0) => {
      if (depth > 6 || out.size >= maxFiles) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (out.size >= maxFiles) break;
        if (ent.name.startsWith('.') && ent.name !== '.') continue;
        if (ent.isSymbolicLink()) continue;
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          walk(abs, depth + 1);
        } else if (ent.isFile() && /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(ent.name)) {
          try {
            const rel = path.relative(realRoot, abs).replace(/\\/g, '/');
            const st = fs.statSync(abs);
            if (st.size <= 250_000) out.add(rel);
          } catch {}
        }
      }
    };
    if (ensureRelPath) {
      try {
        const safe = resolveInsideDir(realRoot, ensureRelPath);
        if (fs.existsSync(safe.absPath) && fs.statSync(safe.absPath).isFile()) {
          out.add(safe.relPath);
        }
      } catch {}
    }
    walk(realRoot, 0);
    return { realRoot, files: Array.from(out) };
  };

  const resolveLocalTscBin = () => {
    const candidates = [
      path.join(process.cwd(), 'node_modules', '.bin', 'tsc'),
      path.join(process.cwd(), 'node_modules', 'typescript', 'bin', 'tsc'),
    ];
    return candidates.find(p => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile();
      } catch {
        return false;
      }
    }) || '';
  };

  const langIdForTsPath = relPath => {
    const low = String(relPath || '').toLowerCase();
    if (low.endsWith('.tsx')) return 'typescriptreact';
    if (low.endsWith('.jsx')) return 'javascriptreact';
    if (low.endsWith('.js') || low.endsWith('.mjs') || low.endsWith('.cjs')) return 'javascript';
    return 'typescript';
  };

  const lspSymbolKindName = num => {
    const map = {
      1: 'file', 2: 'module', 3: 'namespace', 4: 'package', 5: 'class',
      6: 'method', 7: 'property', 8: 'field', 9: 'constructor', 10: 'enum',
      11: 'interface', 12: 'function', 13: 'variable', 14: 'constant',
      15: 'string', 16: 'number', 17: 'boolean', 18: 'array', 19: 'object',
      20: 'key', 21: 'null', 22: 'enumMember', 23: 'struct', 24: 'event',
      25: 'operator', 26: 'typeParameter',
    };
    return map[Number(num)] || 'symbol';
  };

  const readLspConfigSafe = realRoot => {
    try {
      const cfg = resolveInsideDir(realRoot, '.lsp.json');
      if (fs.existsSync(cfg.absPath) && fs.statSync(cfg.absPath).isFile()) {
        const stat = fs.statSync(cfg.absPath);
        if (stat.size <= 64 * 1024) {
          return parseLspConfigJson(fs.readFileSync(cfg.absPath, 'utf8'), '.lsp.json');
        }
      }
    } catch {}
    return parseLspConfigJson('', '.lsp.json');
  };

  const getOrCreateLspDaemon = (realRoot, tscBin) => {
    const existing = lspDaemonPool.get(realRoot);
    if (existing && !existing.closed && !existing.disposing) {
      existing.reuseCount += 1;
      return existing;
    }
    if (existing) {
      closeLspDaemon(existing);
    }

    const proc = spawn(tscBin, ['--lsp', '--stdio'], {
      cwd: realRoot,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: sanitizeSandboxEnv(process.env),
    });

    let nextId = 1;
    let recvBuf = Buffer.alloc(0);
    const pending = new Map();
    const nowIso = new Date().toISOString();

    const daemon = {
      realRoot,
      proc,
      pid: proc.pid || null,
      closed: false,
      disposing: false,
      idleTimer: null,
      openDocs: new Map(), // absPath -> { uri, languageId, version, text }
      queue: Promise.resolve(),
      reuseCount: 0,
      didOpenCount: 0,
      didChangeCount: 0,
      requestCount: 0,
      createdAt: nowIso,
      lastUsedAt: nowIso,
      notify: () => {},
      request: () => Promise.reject(new Error('LSP daemon not ready.')),
      initPromise: null,
    };

    const rejectAll = err => {
      for (const p of pending.values()) p.reject(err);
      pending.clear();
    };

    const writeMsg = obj => {
      if (daemon.closed || proc.stdin.destroyed) return;
      const bodyBuf = Buffer.from(JSON.stringify(obj), 'utf8');
      const hdrBuf = Buffer.from(`Content-Length: ${bodyBuf.length}\r\n\r\n`, 'ascii');
      proc.stdin.write(Buffer.concat([hdrBuf, bodyBuf]));
    };

    const notify = (method, params) => writeMsg({ jsonrpc: '2.0', method, params });

    const request = (method, params, timeoutMs = 10_000) =>
      new Promise((resolve, reject) => {
        if (daemon.closed) return reject(new Error('LSP process is not running.'));
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`LSP request "${method}" timed out.`));
        }, timeoutMs);
        pending.set(id, {
          resolve: val => {
            clearTimeout(timer);
            resolve(val);
          },
          reject: err => {
            clearTimeout(timer);
            reject(err);
          },
        });
        writeMsg({ jsonrpc: '2.0', id, method, params });
      });

    daemon.notify = notify;
    daemon.request = request;

    const handleExit = err => {
      if (daemon.closed) return;
      daemon.closed = true;
      if (daemon.idleTimer) {
        clearTimeout(daemon.idleTimer);
        daemon.idleTimer = null;
      }
      if (lspDaemonPool.get(realRoot) === daemon) {
        lspDaemonPool.delete(realRoot);
      }
      rejectAll(err || new Error('TypeScript LSP process closed unexpectedly.'));
    };

    proc.on('error', err => handleExit(err));
    proc.on('close', () => handleExit(new Error('TypeScript LSP process closed unexpectedly.')));

    proc.stdout.on('data', chunk => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      while (true) {
        const headerEnd = recvBuf.indexOf('\r\n\r\n');
        if (headerEnd < 0) break;
        const headerStr = recvBuf.subarray(0, headerEnd).toString('ascii');
        const m = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!m) {
          recvBuf = recvBuf.subarray(headerEnd + 4);
          continue;
        }
        const len = Number(m[1]);
        if (recvBuf.length < headerEnd + 4 + len) break;
        const body = recvBuf.subarray(headerEnd + 4, headerEnd + 4 + len).toString('utf8');
        recvBuf = recvBuf.subarray(headerEnd + 4 + len);
        try {
          const msg = JSON.parse(body);
          if (msg && msg.id !== undefined && msg.method) {
            writeMsg({
              jsonrpc: '2.0',
              id: msg.id,
              result: msg.method === 'workspace/configuration' ? [] : null,
            });
          } else if (msg && msg.id !== undefined && pending.has(msg.id)) {
            const p = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message || 'LSP request failed'));
            else p.resolve(msg.result);
          }
        } catch {}
      }
    });

    daemon.initPromise = request('initialize', {
      processId: process.pid,
      rootUri: pathToFileURL(realRoot).href,
      workspaceFolders: [{ uri: pathToFileURL(realRoot).href, name: path.basename(realRoot) || 'workspace' }],
      capabilities: {
        textDocument: {
          hover: { contentFormat: ['markdown', 'plaintext'] },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          definition: {},
          references: {},
          rename: { prepareSupport: true },
        },
      },
    }).then(() => {
      notify('initialized', {});
    }).catch(err => {
      closeLspDaemon(daemon);
      throw err;
    });

    lspDaemonPool.set(realRoot, daemon);
    touchLspDaemonIdleTimer(daemon);
    return daemon;
  };

  const syncLspDocument = (daemon, abs, rel, text) => {
    const uri = pathToFileURL(abs).href;
    const prev = daemon.openDocs.get(abs);
    if (!prev) {
      const languageId = langIdForTsPath(rel);
      daemon.openDocs.set(abs, { uri, languageId, version: 1, text });
      daemon.didOpenCount += 1;
      daemon.notify('textDocument/didOpen', {
        textDocument: { uri, languageId, version: 1, text },
      });
      return;
    }
    if (prev.text !== text) {
      prev.version += 1;
      prev.text = text;
      daemon.didChangeCount += 1;
      daemon.notify('textDocument/didChange', {
        textDocument: { uri: prev.uri, version: prev.version },
        contentChanges: [{ text }],
      });
    }
  };

  const runTsLspSession = async (rootDir, ensureRelPath, actionFn, opts = {}) => {
    const session = opts?.session || null;
    const expectedEpoch = opts?.expectedEpoch;
    const tscBin = resolveLocalTscBin();
    if (!tscBin) {
      throw new Error('Local TypeScript compiler binary (node_modules/.bin/tsc) not found.');
    }
    const { realRoot, files } = collectCodeFilesForTs(rootDir, ensureRelPath, LSP_PRELOAD_MAX_FILES);
    const absByRel = new Map();
    const relByAbs = new Map();
    const contentByAbs = new Map();
    for (const rel of files) {
      const abs = path.resolve(realRoot, rel);
      try {
        const txt = fs.readFileSync(abs, 'utf8');
        absByRel.set(rel, abs);
        relByAbs.set(abs, rel);
        contentByAbs.set(abs, txt);
      } catch {}
    }

    const resolveTarget = relPath => {
      const clean = sanitizeRelPath(relPath);
      if (!clean) return { ok: false, status: 400, error: 'File path is required.' };
      const safe = resolveInsideDir(realRoot, clean);
      if (!contentByAbs.has(safe.absPath)) {
        if (!fs.existsSync(safe.absPath) || !fs.statSync(safe.absPath).isFile()) {
          return { ok: false, status: 404, error: `File not found: ${clean}` };
        }
        if (!/\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(safe.relPath)) {
          const cfg = readLspConfigSafe(realRoot);
          const matched = getLspServerForPath(cfg, safe.relPath);
          return {
            ok: false,
            status: 400,
            error: matched
              ? `External LSP server "${matched.id}" configured for ${safe.relPath}.`
              : `Built-in LSP supports TS/JS/JSX/TSX/MJS/CJS files. Configure .lsp.json for ${safe.relPath}.`,
          };
        }
        const txt = fs.readFileSync(safe.absPath, 'utf8');
        contentByAbs.set(safe.absPath, txt);
        absByRel.set(safe.relPath, safe.absPath);
        relByAbs.set(safe.absPath, safe.relPath);
      }
      return {
        ok: true,
        relPath: safe.relPath,
        absPath: safe.absPath,
        uri: pathToFileURL(safe.absPath).href,
        text: contentByAbs.get(safe.absPath) || '',
      };
    };

    const getPreviewLine = (abs, line) => {
      let txt = contentByAbs.get(abs);
      if (txt === undefined) {
        try {
          if (abs.startsWith(realRoot + path.sep) && !fs.lstatSync(abs).isSymbolicLink()) {
            txt = fs.readFileSync(abs, 'utf8');
            contentByAbs.set(abs, txt);
          }
        } catch {}
      }
      const lines = String(txt || '').split(/\r?\n/);
      return String(lines[Math.max(0, line - 1)] || '').trim().slice(0, 180);
    };

    const confinedAbsFromUri = uri => {
      if (!uri || !String(uri).startsWith('file://')) return null;
      try {
        const abs = path.resolve(fileURLToPath(uri));
        if (!abs.startsWith(realRoot + path.sep)) return null;
        return abs;
      } catch {
        return null;
      }
    };

    const tgtCheck = resolveTarget(ensureRelPath);
    if (!tgtCheck.ok) return tgtCheck;

    const daemon = getOrCreateLspDaemon(realRoot, tscBin);
    const runTask = async () => {
      if (daemon.closed || daemon.disposing) {
        throw new Error('TypeScript LSP daemon is shutting down.');
      }
      if (daemon.idleTimer) {
        clearTimeout(daemon.idleTimer);
        daemon.idleTimer = null;
      }
      try {
        await daemon.initPromise;
        // Re-validate worktreeEpoch after waiting in the daemon queue so mutations
        // committed while queued cannot mix revisions with this query.
        if (session) {
          const epAfterWait = evaluateExpectedWorktreeEpoch(session.worktreeEpoch, expectedEpoch);
          if (!epAfterWait.ok) return epAfterWait;
          daemon.worktreeEpoch = Math.max(0, Number(session.worktreeEpoch) || 0);
        }
        // Always sync the requested target file first, then workspace peers
        syncLspDocument(daemon, tgtCheck.absPath, tgtCheck.relPath, contentByAbs.get(tgtCheck.absPath) || '');
        let synced = 1;
        for (const [abs, txt] of contentByAbs.entries()) {
          if (abs === tgtCheck.absPath) continue;
          if (synced >= LSP_PRELOAD_MAX_FILES) break;
          const rel = relByAbs.get(abs) || path.relative(realRoot, abs).replace(/\\/g, '/');
          syncLspDocument(daemon, abs, rel, txt || '');
          synced += 1;
        }
        daemon.requestCount += 1;
        daemon.lastUsedAt = new Date().toISOString();
        const worktreeEpoch = session ? Math.max(0, Number(session.worktreeEpoch) || 0) : undefined;
        return await actionFn({
          realRoot,
          tgt: tgtCheck,
          request: daemon.request,
          confinedAbsFromUri,
          relByAbs,
          contentByAbs,
          getPreviewLine,
          worktreeEpoch,
        });
      } finally {
        touchLspDaemonIdleTimer(daemon);
      }
    };

    const nextPromise = daemon.queue.then(runTask, runTask);
    daemon.queue = nextPromise.catch(() => {});
    return nextPromise;
  };

  const formatLspHoverContents = contents => {
    if (!contents) return { signature: '', documentation: '' };
    const raw =
      typeof contents === 'string'
        ? contents
        : Array.isArray(contents)
          ? contents.map(c => (typeof c === 'string' ? c : c?.value || '')).join('\n\n')
          : contents.value || '';
    const cleaned = String(raw || '').trim();
    const fence = cleaned.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
    if (fence) {
      const signature = fence[1].trim();
      const rest = cleaned.replace(fence[0], '').trim();
      return { signature, documentation: rest };
    }
    return { signature: cleaned, documentation: '' };
  };

  const lspHover = async ({ workspaceId = 'default', sessionId = '', path: relPath = '', line = 1, column = 1, expectedEpoch = undefined } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (rootRes.session) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ tgt, request, getPreviewLine, worktreeEpoch }) => {
        const l0 = Math.max(0, (Number(line) || 1) - 1);
        const c0 = Math.max(0, (Number(column) || 1) - 1);
        const res = await request('textDocument/hover', {
          textDocument: { uri: tgt.uri },
          position: { line: l0, character: c0 },
        });
        const epochField = worktreeEpoch !== undefined ? { worktreeEpoch } : {};
        if (!res || !res.contents) {
          return { ok: true, found: false, path: tgt.relPath, line: Number(line) || 1, column: Number(column) || 1, ...epochField };
        }
        const { signature, documentation } = formatLspHoverContents(res.contents);
        const hoverLine = (res.range?.start?.line ?? l0) + 1;
        const hoverCol = (res.range?.start?.character ?? c0) + 1;
        return {
          ok: true,
          found: true,
          path: tgt.relPath,
          line: hoverLine,
          column: hoverCol,
          kind: 'type',
          signature,
          documentation,
          preview: getPreviewLine(tgt.absPath, hoverLine),
          ...epochField,
        };
      }, { session: rootRes.session, expectedEpoch });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP hover failed') };
    }
  };

  const lspDefinition = async ({ workspaceId = 'default', sessionId = '', path: relPath = '', line = 1, column = 1, expectedEpoch = undefined } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (rootRes.session) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ realRoot, tgt, request, confinedAbsFromUri, relByAbs, getPreviewLine, worktreeEpoch }) => {
        const l0 = Math.max(0, (Number(line) || 1) - 1);
        const c0 = Math.max(0, (Number(column) || 1) - 1);
        const res = await request('textDocument/definition', {
          textDocument: { uri: tgt.uri },
          position: { line: l0, character: c0 },
        });
        const rawList = Array.isArray(res) ? res : res ? [res] : [];
        const locations = [];
        for (const d of rawList.slice(0, 20)) {
          const uri = d.targetUri || d.uri;
          const range = d.targetSelectionRange || d.targetRange || d.range;
          const abs = confinedAbsFromUri(uri);
          if (!abs || !range) continue;
          const rel = relByAbs.get(abs) || path.relative(realRoot, abs).replace(/\\/g, '/');
          const ln = (range.start?.line ?? 0) + 1;
          const col = (range.start?.character ?? 0) + 1;
          locations.push({
            path: rel,
            line: ln,
            column: col,
            name: '',
            kind: 'def',
            preview: getPreviewLine(abs, ln),
          });
        }
        return { ok: true, path: tgt.relPath, locations, ...(worktreeEpoch !== undefined ? { worktreeEpoch } : {}) };
      }, { session: rootRes.session, expectedEpoch });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP definition lookup failed') };
    }
  };

  const lspReferences = async ({ workspaceId = 'default', sessionId = '', path: relPath = '', line = 1, column = 1, expectedEpoch = undefined } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (rootRes.session) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ realRoot, tgt, request, confinedAbsFromUri, relByAbs, getPreviewLine, worktreeEpoch }) => {
        const l0 = Math.max(0, (Number(line) || 1) - 1);
        const c0 = Math.max(0, (Number(column) || 1) - 1);
        const res = await request('textDocument/references', {
          textDocument: { uri: tgt.uri },
          position: { line: l0, character: c0 },
          context: { includeDeclaration: true },
        });
        const rawList = Array.isArray(res) ? res : [];
        const locations = [];
        for (const ref of rawList.slice(0, 100)) {
          const abs = confinedAbsFromUri(ref.uri);
          if (!abs || !ref.range) continue;
          const rel = relByAbs.get(abs) || path.relative(realRoot, abs).replace(/\\/g, '/');
          const ln = (ref.range.start?.line ?? 0) + 1;
          const col = (ref.range.start?.character ?? 0) + 1;
          locations.push({
            path: rel,
            line: ln,
            column: col,
            isDefinition: false,
            isWriteAccess: false,
            preview: getPreviewLine(abs, ln),
          });
        }
        return { ok: true, path: tgt.relPath, count: locations.length, locations, ...(worktreeEpoch !== undefined ? { worktreeEpoch } : {}) };
      }, { session: rootRes.session, expectedEpoch });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP references lookup failed') };
    }
  };

  const lspSymbols = async ({ workspaceId = 'default', sessionId = '', path: relPath = '', expectedEpoch = undefined } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (rootRes.session) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ tgt, request, worktreeEpoch }) => {
        const res = await request('textDocument/documentSymbol', {
          textDocument: { uri: tgt.uri },
        });
        const symbols = [];
        const visit = (item, container = '') => {
          if (!item || symbols.length >= 160) return;
          const name = String(item.name || '').trim();
          const range = item.selectionRange || item.range || item.location?.range;
          const rawKind = lspSymbolKindName(item.kind);
          if (name && range) {
            symbols.push({
              name,
              kind: formatLspSymbolKind(rawKind),
              rawKind,
              line: (range.start?.line ?? 0) + 1,
              column: (range.start?.character ?? 0) + 1,
              containerName: item.containerName || container,
            });
          }
          if (Array.isArray(item.children)) {
            for (const ch of item.children) visit(ch, name || container);
          }
        };
        if (Array.isArray(res)) {
          for (const item of res) visit(item, '');
        }
        return { ok: true, path: tgt.relPath, count: symbols.length, symbols, ...(worktreeEpoch !== undefined ? { worktreeEpoch } : {}) };
      }, { session: rootRes.session, expectedEpoch });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP symbols lookup failed') };
    }
  };

  const lspRename = async ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    line = 1,
    column = 1,
    newName = '',
    dryRun = true,
    expectedEpoch = undefined,
  } = {}) => {
    const cleanNew = String(newName || '').trim();
    if (!/^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/.test(cleanNew)) {
      return { ok: false, status: 400, error: `Invalid identifier name "${cleanNew}".` };
    }
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (!dryRun && !rootRes.session) {
      return { ok: false, status: 400, error: 'Applying cross-file rename requires an active coding worktree session.' };
    }
    if (rootRes.session && (!dryRun || expectedEpoch !== undefined)) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ realRoot, tgt, request, confinedAbsFromUri, relByAbs, contentByAbs, getPreviewLine }) => {
        const l0 = Math.max(0, (Number(line) || 1) - 1);
        const c0 = Math.max(0, (Number(column) || 1) - 1);
        let oldName = '';
        try {
          const prep = await request('textDocument/prepareRename', {
            textDocument: { uri: tgt.uri },
            position: { line: l0, character: c0 },
          });
          if (prep && typeof prep.placeholder === 'string') oldName = prep.placeholder;
        } catch {}

        const edit = await request('textDocument/rename', {
          textDocument: { uri: tgt.uri },
          position: { line: l0, character: c0 },
          newName: cleanNew,
        });
        if (!edit || (!edit.changes && !Array.isArray(edit.documentChanges))) {
          return { ok: false, status: 400, error: 'Symbol cannot be renamed at this position.' };
        }

        const editsByAbs = new Map();
        const addEditList = (uri, textEdits) => {
          const abs = confinedAbsFromUri(uri);
          if (!abs || !Array.isArray(textEdits)) return;
          const rel = relByAbs.get(abs) || path.relative(realRoot, abs).replace(/\\/g, '/');
          const arr = editsByAbs.get(abs) || [];
          for (const te of textEdits) {
            if (!te?.range) continue;
            arr.push({
              rel,
              range: te.range,
              newText: String(te.newText ?? cleanNew),
            });
          }
          if (arr.length) editsByAbs.set(abs, arr);
        };

        if (edit.changes && typeof edit.changes === 'object') {
          for (const [uri, list] of Object.entries(edit.changes)) addEditList(uri, list);
        }
        if (Array.isArray(edit.documentChanges)) {
          for (const dc of edit.documentChanges) {
            if (dc?.textDocument?.uri && Array.isArray(dc.edits)) {
              addEditList(dc.textDocument.uri, dc.edits);
            }
          }
        }

        const previewLocs = [];
        for (const [abs, list] of editsByAbs.entries()) {
          for (const item of list) {
            const ln = (item.range.start?.line ?? 0) + 1;
            const col = (item.range.start?.character ?? 0) + 1;
            previewLocs.push({ path: item.rel, line: ln, column: col, preview: getPreviewLine(abs, ln) });
          }
        }
        const preview = computeRenamePreviewSummary(previewLocs, oldName || 'symbol', cleanNew);
        if (dryRun) {
          return {
            ok: true,
            dryRun: true,
            applied: false,
            oldName: oldName || 'symbol',
            newName: cleanNew,
            fileCount: preview.fileCount,
            preview,
            locations: previewLocs,
          };
        }

        // Apply atomically with FeAVL snapshots
        snapshotWorkspaceFiles(rootRes.session, 'pre_rename');
        const modifiedFiles = [];
        for (const [abs, list] of editsByAbs.entries()) {
          const rel = list[0].rel;
          const safe = resolveInsideDir(realRoot, rel);
          let text = contentByAbs.get(abs) ?? fs.readFileSync(safe.absPath, 'utf8');
          const spans = list
            .map(item => ({
              start: offsetFromLineCol(text, (item.range.start?.line ?? 0) + 1, (item.range.start?.character ?? 0) + 1),
              end: offsetFromLineCol(text, (item.range.end?.line ?? 0) + 1, (item.range.end?.character ?? 0) + 1),
              newText: item.newText,
            }))
            .sort((a, b) => b.start - a.start);
          for (const sp of spans) {
            text = text.slice(0, sp.start) + sp.newText + text.slice(sp.end);
          }
          fs.writeFileSync(safe.absPath, text, 'utf8');
          modifiedFiles.push(rel);
        }
        snapshotWorkspaceFiles(rootRes.session, 'post_rename');
        const worktreeEpoch = bumpWorktreeEpoch(rootRes.session, 'code_lsp_rename');
        persistCodingState();
        emitSessionEvent(rootRes.session.sessionId, {
          type: 'lsp_rename',
          sessionId: rootRes.session.sessionId,
          oldName: oldName || 'symbol',
          newName: cleanNew,
          modifiedFiles,
          worktreeEpoch,
        });
        return {
          ok: true,
          dryRun: false,
          applied: true,
          oldName: oldName || 'symbol',
          newName: cleanNew,
          fileCount: modifiedFiles.length,
          modifiedFiles,
          worktreeEpoch,
          preview,
        };
      });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP rename failed') };
    }
  };

  const runSecurityAudit = async ({ workspaceId = 'default', sessionId = '', scope = 'worktree' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, session, mode } = rootRes;
    const effectiveScope = mode === 'repo' ? 'repo' : (scope === 'diff' ? 'diff' : 'worktree');
    const filesToScan = [];
    const seenPaths = new Set();
    const realRoot = fs.realpathSync(rootDir);

    const addFileSafe = abs => {
      if (filesToScan.length >= 160) return;
      try {
        if (fs.lstatSync(abs).isSymbolicLink()) return;
        const st = fs.statSync(abs);
        if (!st.isFile() || st.size <= 0 || st.size > 160_000) return;
        const rel = path.relative(realRoot, abs).replace(/\\/g, '/');
        if (!rel || rel.startsWith('..') || seenPaths.has(rel)) return;
        seenPaths.add(rel);
        filesToScan.push({ path: rel, content: fs.readFileSync(abs, 'utf8') });
      } catch {}
    };

    const walk = (dir, depth = 0) => {
      if (depth > 6 || filesToScan.length >= 160) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (filesToScan.length >= 160) break;
        if (ent.isSymbolicLink()) continue;
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          walk(path.join(dir, ent.name), depth + 1);
        } else if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (!TEXT_SNAPSHOT_EXTS.has(ext) && ent.name !== '.env.example') continue;
          addFileSafe(path.join(dir, ent.name));
        }
      }
    };

    if (effectiveScope === 'diff' && session) {
      const diffRes = await getDiff({ workspaceId, sessionId });
      const changed = Array.isArray(diffRes?.files) ? diffRes.files : [];
      for (const f of changed.slice(0, 120)) {
        if (filesToScan.length >= 160) break;
        try {
          const safe = resolveInsideDir(realRoot, f.path);
          if (!fs.existsSync(safe.absPath)) continue;
          const st = fs.statSync(safe.absPath);
          if (st.isDirectory()) {
            walk(safe.absPath, 0);
          } else if (st.isFile()) {
            addFileSafe(safe.absPath);
          }
        } catch {}
      }
    } else {
      walk(realRoot, 0);
    }

    const report = runStaticSecurityAudit(filesToScan, { scope: effectiveScope });
    return { ...report, mode, sessionId: session?.sessionId || '' };
  };

  const getBranchStack = async ({ workspaceId = 'default', sessionId = '', baseRef = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const ref = String(baseRef || s.baseRef || 'HEAD~5').trim();
    const layers = [];
    if (s.isGitWorktree) {
      let range = `${ref}..HEAD`;
      let logRes = runGitSync(s.worktreeDir, ['log', '--format=%x1e%H%x1f%s%x1f%an%x1f%aI', '--numstat', '-n', '20', range]);
      if (!logRes.ok) {
        logRes = runGitSync(s.worktreeDir, ['log', '--format=%x1e%H%x1f%s%x1f%an%x1f%aI', '--numstat', '-n', '8']);
      }
      if (logRes.ok && logRes.stdout.trim()) {
        const blocks = logRes.stdout.split('\x1e').map(b => b.trim()).filter(Boolean);
        blocks.forEach((blk, idx) => {
          const lines = blk.split(/\r?\n/);
          const [sha = '', subject = '', author = '', date = ''] = (lines[0] || '').split('\x1f');
          let filesChanged = 0;
          let insertions = 0;
          let deletions = 0;
          for (const statLine of lines.slice(1)) {
            const parts = statLine.trim().split('\t');
            if (parts.length < 3) continue;
            filesChanged += 1;
            insertions += Number(parts[0]) || 0;
            deletions += Number(parts[1]) || 0;
          }
          if (sha) {
            layers.push({
              index: idx + 1,
              sha: sha.trim(),
              shortSha: sha.trim().slice(0, 7),
              subject: subject.trim().slice(0, 160),
              author: author.trim().slice(0, 80),
              date: date.trim().slice(0, 48),
              filesChanged,
              insertions,
              deletions,
              isWorkingTree: false,
            });
          }
        });
      }
    }
    const diffRes = await getDiff({ workspaceId, sessionId });
    const dirtyFiles = Array.isArray(diffRes?.files) ? diffRes.files : [];
    if (dirtyFiles.length > 0) {
      layers.unshift({
        index: 0,
        sha: 'WORKING_TREE',
        shortSha: 'WORK',
        subject: `Uncommitted changes (${dirtyFiles.length} file(s))`,
        author: 'local',
        date: new Date().toISOString(),
        filesChanged: dirtyFiles.length,
        insertions: dirtyFiles.reduce((s0, f) => s0 + (Number(f.additions) || 0), 0),
        deletions: dirtyFiles.reduce((s0, f) => s0 + (Number(f.deletions) || 0), 0),
        isWorkingTree: true,
      });
    }
    const comments = Array.isArray(s.reviewComments) ? s.reviewComments : [];
    return {
      ok: true,
      sessionId: s.sessionId,
      branch: s.branch,
      baseRef: ref,
      layers,
      dirtyFilesCount: dirtyFiles.length,
      reviewComments: comments,
    };
  };

  const listInlineReviewComments = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    return {
      ok: true,
      sessionId: chk.session.sessionId,
      comments: Array.isArray(chk.session.reviewComments) ? chk.session.reviewComments : [],
    };
  };

  const addInlineReviewComment = ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    line = 1,
    severity = 'suggestion',
    body = '',
    layerSha = '',
    author = 'reviewer',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const built = buildInlineReviewComment({ path: relPath, line, severity, body, layerSha, author });
    if (!built.ok) return { ok: false, status: 400, error: built.error };
    if (!Array.isArray(chk.session.reviewComments)) chk.session.reviewComments = [];
    chk.session.reviewComments.push(built.comment);
    if (chk.session.reviewComments.length > 100) {
      chk.session.reviewComments = chk.session.reviewComments.slice(-100);
    }
    persistCodingState();
    return { ok: true, comment: built.comment, total: chk.session.reviewComments.length };
  };

  const clearInlineReviewComments = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    chk.session.reviewComments = [];
    persistCodingState();
    return { ok: true, total: 0 };
  };

  const probeDevServerBoundary = async ({
    workspaceId = 'default',
    sessionId = '',
    devServerUrl = '',
    boundary = 'ship',
    changedFiles = null,
    consoleErrors = [],
    needsVisualConfirmation = false,
    force = false,
    timeoutMs = 6_000,
    fetchFn = globalThis.fetch,
    visualPreviewFn = null,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    let effectiveChanged = Array.isArray(changedFiles) ? changedFiles : null;
    if (!effectiveChanged) {
      const fromSet = s.modifiedFiles ? Array.from(s.modifiedFiles) : [];
      const diffRes = runGitSync(s.worktreeDir, ['diff', '--name-only', s.baseRef || 'HEAD']);
      const fromGit = diffRes.ok
        ? String(diffRes.stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
        : [];
      effectiveChanged = Array.from(new Set([...fromSet, ...fromGit]));
    }

    const boundaryResult = evaluatePreviewProbeBoundary({
      boundary,
      changedFiles: effectiveChanged,
      force: Boolean(force),
    });
    if (!boundaryResult.shouldProbe) {
      return {
        ok: true,
        skipped: true,
        sessionId: s.sessionId,
        boundary: boundaryResult,
        deterministic: null,
        escalation: { escalate: false, reason: boundaryResult.reason },
        visualPreview: null,
        screenshotEscalated: false,
        summary: `[DEV-PROBE SKIPPED] ${boundaryResult.reason} (boundary=${boundaryResult.boundary}, uiFiles=${boundaryResult.uiFiles.length})`,
      };
    }

    const urlCheck = validateLocalDevServerUrl(devServerUrl);
    if (!urlCheck.ok) {
      return {
        ok: false,
        status: 400,
        skipped: false,
        sessionId: s.sessionId,
        boundary: boundaryResult,
        error: urlCheck.error,
        screenshotEscalated: false,
      };
    }

    const t0 = Date.now();
    const clampedTimeout = Math.max(500, Math.min(20_000, Number(timeoutMs) || 6_000));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), clampedTimeout);
    let httpStatus = 0;
    let htmlBody = '';
    let fetchError = '';
    try {
      const res = await fetchFn(urlCheck.url, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' },
      });
      httpStatus = Number(res?.status || 0);
      const rawText = await res.text();
      htmlBody = rawText.length > 512 * 1024 ? rawText.slice(0, 512 * 1024) : rawText;
    } catch (err) {
      fetchError = String(err?.message || 'Failed to reach local dev server');
    } finally {
      clearTimeout(timer);
    }

    const extraErrors = (Array.isArray(consoleErrors) ? consoleErrors : [])
      .map(e => String(e || '').trim())
      .filter(Boolean);
    if (fetchError) extraErrors.unshift(`Dev-server probe fetch failed: ${fetchError}`);

    const deterministic = extractDeterministicDomProbeFromHtml(htmlBody, {
      httpStatus,
      url: urlCheck.url,
      consoleErrors: extraErrors,
    });
    deterministic.durationMs = Date.now() - t0;

    const escalation = decideVisualScreenshotEscalation({
      boundaryResult,
      deterministicProbe: deterministic,
      needsVisualConfirmation: Boolean(needsVisualConfirmation),
    });

    let visualPreview = null;
    if (escalation.escalate) {
      try {
        const previewRunner = typeof visualPreviewFn === 'function'
          ? visualPreviewFn
          : async ({ url, timeoutMs: pTimeout }) => {
              const mod = await import('./server-browser.mjs');
              return mod.runWebVisualPreview(
                { url, timeoutMs: pTimeout, allowHttpFallback: false },
                { allowLoopbackForTest: true }
              );
            };
        const shotRes = await previewRunner({
          url: urlCheck.url,
          timeoutMs: Math.min(clampedTimeout * 2, 15_000),
        });
        visualPreview = {
          ok: Boolean(shotRes?.ok),
          runner: String(shotRes?.runner || 'playwright'),
          chromiumUnavailable: Boolean(shotRes?.chromiumUnavailable),
          hasScreenshot: Boolean(shotRes?.screenshotDataUrl),
          screenshotDataUrl: String(shotRes?.screenshotDataUrl || ''),
          interactiveCount: Array.isArray(shotRes?.interactiveElements) ? shotRes.interactiveElements.length : 0,
          ...(shotRes?.error ? { error: String(shotRes.error) } : {}),
        };
      } catch (err) {
        visualPreview = {
          ok: false,
          runner: 'error',
          chromiumUnavailable: false,
          hasScreenshot: false,
          screenshotDataUrl: '',
          interactiveCount: 0,
          error: String(err?.message || 'Playwright screenshot escalation failed'),
        };
      }
    }

    const screenshotEscalated = Boolean(escalation.escalate);
    return {
      ok: Boolean(deterministic.ok),
      skipped: false,
      sessionId: s.sessionId,
      boundary: boundaryResult,
      deterministic,
      escalation,
      visualPreview,
      screenshotEscalated,
      summary: screenshotEscalated
        ? `${deterministic.summary} · escalated to Playwright screenshot (${escalation.reason})`
        : `${deterministic.summary} · screenshot skipped (${escalation.reason})`,
    };
  };

  const runShipChecks = async ({
    workspaceId = 'default',
    sessionId = '',
    baseRef = '',
    runTests = false,
    testCommand = 'npm test',
    devServerUrl = '',
    needsVisualConfirmation = false,
    commitMessage = '',
    prTitle = '',
    prBody = '',
    lintPassed = undefined,
    racState = null,
    tainted = false,
    taintedReasons = [],
    source = 'internal_ship',
    findings = [],
    hypotheses = [],
    rejectedPatches = [],
    buildCommands = [],
    flakyTests = [],
    gotchas = [],
    rootCause = '',
    skipStratumWriteback = false,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const diag = await runDiagnostics({ workspaceId, sessionId });
    const security = await runSecurityAudit({ workspaceId, sessionId, scope: 'diff' });
    const stack = await getBranchStack({ workspaceId, sessionId, baseRef });
    let testRun = { ok: false, exitCode: 0, command: '', skipped: true };
    if (runTests) {
      const parsed = splitCodingShellCommand(String(testCommand || 'npm test').trim());
      if (parsed.command) {
        const res = await execInSession({
          workspaceId,
          sessionId,
          command: parsed.command,
          args: parsed.args || [],
          timeoutMs: 45_000,
        });
        testRun = {
          ok: Boolean(res.ok && res.exitCode === 0),
          exitCode: Number(res.exitCode ?? (res.ok ? 0 : 1)),
          command: String(testCommand || 'npm test').trim(),
          skipped: false,
          stdoutTail: String(res.stdout || '').slice(-1200),
          stderrTail: String(res.stderr || '').slice(-1200),
        };
      }
    }
    const repoPolicies = evaluateSessionRepoPolicies(s, {
      commitMessage,
      prTitle,
      prBody,
      diagnostics: diag,
      testRun,
      lintPassed,
    });
    const previewProbe = devServerUrl
      ? await probeDevServerBoundary({
          workspaceId,
          sessionId,
          devServerUrl,
          boundary: 'ship',
          needsVisualConfirmation,
        })
      : null;
    let dra = null;
    try {
      const shipDiff = await getDiff({ workspaceId, sessionId });
      dra = analyzeDeltaResidue(String(shipDiff?.patch || '').slice(0, 120_000), {
        originalRequest: String(prTitle || prBody || s.title || '').trim(),
        targetFiles: Array.isArray(s.activePlan?.targetFiles) ? s.activePlan.targetFiles : [],
      });
    } catch {}
    const checklist = buildShipChecklistSummary({
      diagnostics: diag,
      security,
      stackLayers: stack.layers || [],
      dirtyFilesCount: stack.dirtyFilesCount || 0,
      testRun,
      policyReport: repoPolicies,
      ...(dra ? { draFlaggedHunks: dra.flaggedHunks, draSummary: dra.summary } : {}),
    });

    // Phase 2: Write verified findings back to Stratum ONLY after passing /ship checks
    // and passing RAC-lineage provenance gating (never writing tainted web/MCP text to L1).
    let stratumUpdate = null;
    if (!skipStratumWriteback && checklist?.readyToShip) {
      try {
        const ref = refreshStratumMemory({
          workspaceId,
          sessionId: s.sessionId,
          maxCommits: 40,
          buildSymbols: false,
        });
        const store = ref?.ok ? ref.store : loadStratumStore(workspaceId, s.repoRoot || s.worktreeDir);
        const headCommit = ref?.headCommit || getGitHeadCommit(s.worktreeDir) || getGitHeadCommit(s.repoRoot);
        const changedFilesSet = new Set(Array.from(s.modifiedFiles || []));
        const statusMap = parseGitStatusMap(s.worktreeDir);
        for (const p of statusMap.keys()) changedFilesSet.add(p);
        const changedFiles = Array.from(changedFilesSet);

        const derived = buildShipStratumPayload({
          sessionId: s.sessionId,
          branch: s.branch,
          title: prTitle || s.title,
          commitHash: headCommit,
          changedFiles,
          editPlan: s.editPlan || null,
          recentFailures: s.recentFailures || [],
          diagnostics: diag,
          security,
          testRun,
          checklist,
          findings,
          hypotheses: [...(Array.isArray(s.attemptedHypotheses) ? s.attemptedHypotheses : []), ...(Array.isArray(hypotheses) ? hypotheses : [])],
          rejectedPatches: [...(Array.isArray(s.rejectedPatches) ? s.rejectedPatches : []), ...(Array.isArray(rejectedPatches) ? rejectedPatches : [])],
          buildCommands,
          flakyTests,
          gotchas,
          rootCause,
        });

        let l1Added = 0;
        let l1Updated = 0;
        let l1Blocked = 0;
        const blockedReasons = [];
        let anyTaintedBlock = Boolean(tainted || (Array.isArray(taintedReasons) && taintedReasons.length > 0));

        for (const cand of derived.l1Candidates) {
          const gate = evaluateStratumL1ProvenanceGate({
            title: cand.title,
            content: cand.content,
            command: cand.command,
            source,
            verifiedBy: 'ship_check',
            tainted: Boolean(tainted),
            taintedReasons,
            racState,
            sessionId: s.sessionId,
            workspaceId,
          });
          if (!gate.allowed) {
            anyTaintedBlock = true;
            l1Blocked += 1;
            blockedReasons.push(gate.reason);
          }
          const res = upsertStratumL1Note(
            store,
            {
              ...cand,
              pinnedCommit: headCommit,
              verifiedBy: 'ship_check',
              source,
            },
            gate
          );
          if (res.action === 'added') l1Added += 1;
          else if (res.action === 'updated') l1Updated += 1;
        }

        // Re-verify stale L1 notes touching changed files ONLY under a clean passing RAC provenance gate
        const reverifyGate = evaluateStratumL1ProvenanceGate({
          title: prTitle || s.title,
          content: 'Passing /ship check re-verification',
          source,
          verifiedBy: 'ship_reverify',
          tainted: Boolean(tainted),
          taintedReasons,
          racState,
          sessionId: s.sessionId,
          workspaceId,
        });
        const reverifyRes = reverifyStaleStratumL1Notes(
          store,
          changedFiles,
          headCommit,
          reverifyGate
        );
        if (reverifyRes.skippedUntrusted && store.l1Notes.some(n => n.stale && n.files.some(f => changedFiles.includes(f)))) {
          anyTaintedBlock = true;
        }

        const l2Entry = appendStratumL2LedgerEntry(store, {
          ...derived.l2Entry,
          tainted: anyTaintedBlock,
        });
        persistStratumStore(store);

        stratumUpdate = {
          updated: l1Added > 0 || l1Updated > 0 || reverifyRes.reverifiedIds.length > 0 || Boolean(l2Entry),
          headCommit,
          l1Added,
          l1Updated,
          l1Reverified: reverifyRes.reverifiedIds.length,
          l1Blocked,
          blockedReasons: blockedReasons.slice(0, 6),
          l2Recorded: true,
          l2EntryId: l2Entry.id,
          taintedBlocked: anyTaintedBlock,
        };
        emitSessionEvent(s.sessionId, {
          type: 'stratum_updated',
          sessionId: s.sessionId,
          ...stratumUpdate,
        });
      } catch {}
    }

    let legoTrajectoryId = '';
    try {
      const shipDiffForTraj = await getDiff({ workspaceId, sessionId });
      const builder = createLegoRlTrajectoryBuilder({
        sessionId: s.sessionId,
        workspaceId,
        domainPackId: 'software-engineering',
        source: 'ship_check',
        promptText: prTitle || s.title || '',
      });
      builder.setFinalDiff({
        patch: String(shipDiffForTraj?.patch || ''),
        totalFiles: Number(shipDiffForTraj?.totalFiles || 0),
        additions: Number(shipDiffForTraj?.totalAdditions || 0),
        deletions: Number(shipDiffForTraj?.totalDeletions || 0),
        draFlaggedHunks: Number(dra?.flaggedHunks || 0),
        draChurnRatio: Number(dra?.churnRatio || 0),
      });
      const shipTestOutcome = {
        status: testRun.skipped ? 'skipped' : testRun.ok ? 'passed' : 'failed',
        command: String(testRun.command || ''),
        exitCode: testRun.skipped ? null : Number(testRun.exitCode ?? (testRun.ok ? 0 : 1)),
        diagnosticsPassed: Number(diag?.errorCount || 0) === 0,
        securityPassed: security?.passed !== false,
        draFlaggedHunks: dra ? Number(dra.flaggedHunks || 0) : null,
      };
      builder.recordToolStep({
        round: 0,
        stepSeq: 0,
        toolName: 'code_ship_check',
        accessLevel: 'read',
        args: { prTitle, runTests, testCommand },
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        toolResult: { readyToShip: Boolean(checklist?.readyToShip), testRun, diagErrorCount: Number(diag?.errorCount || 0) },
        testOutcome: shipTestOutcome,
      });
      const finalized = builder.finalize({
        completed: true,
        resolved: Boolean(checklist?.readyToShip),
        testOutcome: shipTestOutcome,
      });
      const rec = recordLegoRlTrajectory(finalized, { workspaceId });
      if (rec?.ok) legoTrajectoryId = rec.trajectoryId;
    } catch {}

    return {
      ok: true,
      sessionId: s.sessionId,
      branch: s.branch,
      checklist,
      diagnostics: diag,
      security,
      stack,
      testRun,
      repoPolicies,
      ...(dra ? { dra } : {}),
      ...(s.lastVerification ? { lastVerification: s.lastVerification } : {}),
      ...(previewProbe ? { previewProbe } : {}),
      ...(stratumUpdate ? { stratumUpdate } : {}),
      ...(legoTrajectoryId ? { legoTrajectoryId } : {}),
    };
  };

  const verifyPatch = async ({
    workspaceId = 'default',
    sessionId = '',
    originalRequest = '',
    runTests = false,
    testCommand = 'npm test',
    devServerUrl = '',
    needsVisualConfirmation = false,
    skipBlindVerification = false,
    autoPruneResidue = false,
    blindVerifierFn = null,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    let draPruneResult = null;
    if (autoPruneResidue) {
      draPruneResult = await pruneDeltaResidue({
        workspaceId,
        sessionId,
        originalRequest,
        targetFiles: Array.isArray(s.activePlan?.targetFiles) ? s.activePlan.targetFiles : [],
        autoRevert: true,
        runTests: false,
      });
    }

    const diffRes = await getDiff({ workspaceId, sessionId });
    const changedFiles = diffRes?.ok && Array.isArray(diffRes.files)
      ? diffRes.files.map(f => String(f?.path || '')).filter(Boolean)
      : Array.from(s.modifiedFiles || []);
    const diffText = String(diffRes?.patch || '').slice(0, 28_000);
    const dra = analyzeDeltaResidue(String(diffRes?.patch || '').slice(0, 120_000), {
      originalRequest: String(originalRequest || '').trim(),
      targetFiles: Array.isArray(s.activePlan?.targetFiles) ? s.activePlan.targetFiles : [],
    });
    const uiFilesChanged = detectUiFilesChanged(changedFiles);

    // 1. Deterministic gates first
    const diag = await runDiagnostics({ workspaceId, sessionId });
    const security = await runSecurityAudit({ workspaceId, sessionId, scope: 'diff' });

    let testRun = { ok: true, exitCode: 0, command: '', skipped: true };
    if (runTests) {
      const parsed = splitCodingShellCommand(String(testCommand || 'npm test').trim());
      if (parsed.command) {
        const res = await execInSession({
          workspaceId,
          sessionId,
          command: parsed.command,
          args: parsed.args || [],
          timeoutMs: 45_000,
        });
        testRun = {
          ok: Boolean(res.ok && res.exitCode === 0),
          exitCode: Number(res.exitCode ?? (res.ok ? 0 : 1)),
          command: String(testCommand || 'npm test').trim(),
          skipped: false,
        };
      }
    }

    let uiProbe = null;
    if (uiFilesChanged.length > 0 && devServerUrl) {
      const probe = await probeDevServerBoundary({
        workspaceId,
        sessionId,
        devServerUrl,
        boundary: 'ship',
        needsVisualConfirmation,
      });
      uiProbe = {
        ok: Boolean(probe?.ok),
        skipped: false,
        needed: true,
        url: devServerUrl,
        summary: String(probe?.summary || probe?.error || (probe?.ok ? 'UI boundary probe passed' : 'UI boundary probe failed')),
      };
    } else if (uiFilesChanged.length > 0) {
      uiProbe = { ok: true, skipped: true, needed: true, summary: 'No devServerUrl provided for UI probe.' };
    }

    const deterministicSummary = [
      `diagnostics: ${Number(diag?.errorCount || 0)} error(s), ${Number(diag?.warningCount || 0)} warning(s)`,
      `tests: ${testRun.skipped ? 'skipped' : testRun.ok ? 'passed' : `failed (exit ${testRun.exitCode})`}`,
      `security: ${security?.passed !== false ? 'passed' : 'failed'} (${security?.summary || ''})`,
      uiFilesChanged.length
        ? `uiProbe: ${uiProbe?.skipped ? 'skipped (no URL)' : uiProbe?.ok ? 'passed' : 'failed'} (${uiFilesChanged.length} UI file(s))`
        : 'uiProbe: not required',
    ].join('; ');

    // 2. Independent blind RETRACE + parallel Aspect Verifiers
    let reconstruction = null;
    let reconciliation = null;
    let aspects = [];
    let blindSkippedReason = '';

    if (skipBlindVerification) {
      blindSkippedReason = 'Explicitly skipped via skipBlindVerification=true.';
    } else if (typeof blindVerifierFn !== 'function') {
      blindSkippedReason = 'No blind LLM verifier runner configured.';
    } else if (!diffText.trim()) {
      blindSkippedReason = 'Worktree diff is empty.';
    } else {
      try {
        // (a) Blind backward reconstruction — NEVER passes originalRequest
        const reconPrompt = buildRetraceReconstructionPrompt({ diff: diffText, changedFiles });
        const rawRecon = await blindVerifierFn({ role: 'retrace_reconstruct', prompt: reconPrompt });
        reconstruction = parseRetraceReconstruction(rawRecon);

        // (b) Reconciliation + (c) Parallel Aspect Verifiers run concurrently
        const reconcilePromise = (async () => {
          const recPrompt = buildRetraceReconciliationPrompt({
            originalRequest,
            reconstructed: reconstruction,
            changedFiles,
          });
          const rawRec = await blindVerifierFn({ role: 'retrace_reconcile', prompt: recPrompt });
          return parseRetraceReconciliation(rawRec);
        })();

        const aspectPromises = PATCH_VERIFICATION_ASPECTS.map(async aspect => {
          const aspPrompt = buildAspectVerifierPrompt({
            aspect,
            diff: diffText,
            changedFiles,
            originalRequest,
            deterministicSummary,
          });
          const rawAsp = await blindVerifierFn({ role: `aspect_${aspect}`, prompt: aspPrompt });
          return parseAspectVerifierResult(rawAsp, aspect);
        });

        const [recOut, ...aspOuts] = await Promise.all([reconcilePromise, ...aspectPromises]);
        reconciliation = recOut;
        aspects = aspOuts;
      } catch (err) {
        blindSkippedReason = `Blind verifier execution error: ${String(err?.message || err).slice(0, 180)}`;
      }
    }

    const report = computePatchVerificationReport({
      changedFiles,
      uiFilesChanged,
      deterministic: {
        diagnostics: {
          ok: Boolean(diag?.ok),
          errorCount: Number(diag?.errorCount || 0),
          warningCount: Number(diag?.warningCount || 0),
        },
        tests: testRun,
        security: {
          ok: Boolean(security?.ok),
          passed: security?.passed !== false,
          findingCount: Array.isArray(security?.findings) ? security.findings.length : Number(security?.findingCount || 0),
          summary: String(security?.summary || ''),
        },
        uiProbe,
      },
      reconstruction,
      reconciliation,
      aspects,
      dra,
      blindSkippedReason,
    });

    s.lastVerification = report;
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'patch_verified',
      sessionId: s.sessionId,
      verified: report.verified,
      verdict: report.verdict,
      score: report.score,
      draFlaggedHunks: dra.flaggedHunks,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
    });

    let legoTrajectoryId = '';
    try {
      const builder = createLegoRlTrajectoryBuilder({
        sessionId: s.sessionId,
        workspaceId,
        domainPackId: 'software-engineering',
        source: 'verify_patch',
        promptText: String(originalRequest || s.title || ''),
      });
      builder.setFinalDiff({
        patch: String(diffRes?.patch || ''),
        totalFiles: Number(diffRes?.totalFiles || changedFiles.length || 0),
        additions: Number(diffRes?.totalAdditions || 0),
        deletions: Number(diffRes?.totalDeletions || 0),
        draFlaggedHunks: Number(dra?.flaggedHunks || 0),
        draChurnRatio: Number(dra?.churnRatio || 0),
      });
      const vpTestOutcome = {
        status: testRun.skipped ? 'skipped' : testRun.ok ? 'passed' : 'failed',
        command: String(testRun.command || ''),
        exitCode: testRun.skipped ? null : Number(testRun.exitCode ?? (testRun.ok ? 0 : 1)),
        diagnosticsPassed: Boolean(diag?.ok && Number(diag?.errorCount || 0) === 0),
        securityPassed: security?.passed !== false,
        draFlaggedHunks: Number(dra?.flaggedHunks || 0),
      };
      builder.recordToolStep({
        round: 0,
        stepSeq: 0,
        toolName: 'code_verify_patch',
        accessLevel: 'read',
        args: { runTests, testCommand, skipBlindVerification, autoPruneResidue },
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        toolResult: { verified: Boolean(report.verified), verdict: report.verdict, score: report.score },
        testOutcome: vpTestOutcome,
      });
      const finalized = builder.finalize({
        completed: true,
        resolved: Boolean(report.verified),
        testOutcome: vpTestOutcome,
      });
      const rec = recordLegoRlTrajectory(finalized, { workspaceId });
      if (rec?.ok) legoTrajectoryId = rec.trajectoryId;
    } catch {}

    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      ...(draPruneResult ? { draPrune: { revertedCount: draPruneResult.revertedCount, checkpointId: draPruneResult.checkpointId } } : {}),
      ...(legoTrajectoryId ? { legoTrajectoryId } : {}),
      ...report,
    };
  };

  // ==========================================================================
  // Phase 5(2): Delta Residue Attribution (DRA) Pruning & Ultracode Scaling
  // ==========================================================================

  const pruneDeltaResidue = async ({
    workspaceId = 'default',
    sessionId = '',
    originalRequest = '',
    targetFiles = [],
    allowedSymbols = [],
    autoRevert = false,
    revertHunkIds = [],
    runTests = false,
    testCommand = 'npm test',
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;

    const diffBefore = await getDiff({ workspaceId, sessionId });
    const diffText = String(diffBefore?.patch || '').slice(0, 120_000);
    const planTargetFiles = Array.isArray(targetFiles) && targetFiles.length > 0
      ? targetFiles
      : (Array.isArray(s.activePlan?.targetFiles) ? s.activePlan.targetFiles : []);

    const draBefore = analyzeDeltaResidue(diffText, {
      originalRequest: String(originalRequest || '').trim(),
      targetFiles: planTargetFiles,
      allowedSymbols: Array.isArray(allowedSymbols) ? allowedSymbols : [],
    });

    const explicitIds = Array.isArray(revertHunkIds)
      ? revertHunkIds.map(id => String(id || '').trim()).filter(Boolean)
      : [];
    const targetHunkIds = explicitIds.length > 0
      ? new Set(explicitIds)
      : (autoRevert ? new Set(draBefore.autoRevertCandidateIds) : new Set());

    let reverted = [];
    let revertErrors = [];
    let checkpoint = null;
    let draAfter = draBefore;
    let diagnosticsAfter = null;
    let testRun = { ok: true, exitCode: 0, command: '', skipped: true };

    if (targetHunkIds.size > 0) {
      const selected = draBefore.hunks.filter(h => targetHunkIds.has(h.hunkId));
      const missingIds = Array.from(targetHunkIds).filter(id => !selected.some(h => h.hunkId === id));
      for (const mid of missingIds) {
        revertErrors.push(`Hunk "${mid}" not found in current diff.`);
      }

      // Group selected hunks by file and prepare all-or-nothing in-memory patches first
      const byFile = new Map();
      for (const h of selected) {
        if (h.isNewFile || h.isDeletedFile) {
          revertErrors.push(`Hunk "${h.hunkId}" (${h.filePath}) belongs to a new/deleted file; skip auto-revert.`);
          continue;
        }
        if (!byFile.has(h.filePath)) byFile.set(h.filePath, []);
        byFile.get(h.filePath).push(h);
      }

      const pendingWrites = [];
      for (const [relPath, fileHunks] of byFile.entries()) {
        try {
          const { absPath } = resolveInsideDir(s.worktreeDir, relPath);
          if (!fs.existsSync(absPath)) {
            revertErrors.push(`File "${relPath}" does not exist in worktree.`);
            continue;
          }
          const currentContent = fs.readFileSync(absPath, 'utf8');
          const revRes = revertHunksFromFileContent(currentContent, fileHunks);
          if (!revRes.ok) {
            revertErrors.push(revRes.error);
            continue;
          }
          pendingWrites.push({ relPath, absPath, content: revRes.content, hunkIds: revRes.revertedHunkIds });
        } catch (err) {
          revertErrors.push(`Failed preparing revert for "${relPath}": ${String(err?.message || err)}`);
        }
      }

      if (pendingWrites.length > 0 && revertErrors.length === 0) {
        // Capture a DeltaBox checkpoint so any DRA revert can be undone immediately
        try {
          const dbx = recordDeltaBoxCheckpoint(s, {
            operation: 'dra_prune_before_revert',
            label: `Pre-DRA prune (${pendingWrites.reduce((n, w) => n + w.hunkIds.length, 0)} hunk(s))`,
            pinned: true,
          });
          if (dbx?.ok && dbx.checkpoint) checkpoint = dbx.checkpoint;
        } catch {}

        for (const w of pendingWrites) {
          fs.writeFileSync(w.absPath, w.content, 'utf8');
          reverted.push(...w.hunkIds);
          if (!s.modifiedFiles) s.modifiedFiles = new Set();
          s.modifiedFiles.add(w.relPath);
        }
        bumpWorktreeEpoch(s, 'dra_prune_revert');
        snapshotWorkspaceFiles(s, 'dra_prune');

        const diffAfter = await getDiff({ workspaceId, sessionId });
        draAfter = analyzeDeltaResidue(String(diffAfter?.patch || '').slice(0, 120_000), {
          originalRequest: String(originalRequest || '').trim(),
          targetFiles: planTargetFiles,
          allowedSymbols: Array.isArray(allowedSymbols) ? allowedSymbols : [],
        });

        diagnosticsAfter = await runDiagnostics({ workspaceId, sessionId });
        if (runTests) {
          const parsed = splitCodingShellCommand(String(testCommand || 'npm test').trim());
          if (parsed.command) {
            const res = await execInSession({
              workspaceId,
              sessionId,
              command: parsed.command,
              args: parsed.args || [],
              timeoutMs: 45_000,
            });
            testRun = {
              ok: Boolean(res.ok && res.exitCode === 0),
              exitCode: Number(res.exitCode ?? (res.ok ? 0 : 1)),
              command: String(testCommand || 'npm test').trim(),
              skipped: false,
            };
          }
        }
      }
    }

    const out = {
      ok: revertErrors.length === 0,
      ...(revertErrors.length > 0 ? { status: 409 } : {}),
      sessionId: s.sessionId,
      worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
      autoRevertRequested: Boolean(autoRevert || explicitIds.length > 0),
      revertedCount: reverted.length,
      revertedHunkIds: reverted,
      revertErrors,
      checkpointId: checkpoint?.checkpointId || checkpoint?.id || '',
      before: draBefore,
      after: draAfter,
      diagnostics: diagnosticsAfter,
      tests: testRun,
      summary: reverted.length > 0
        ? `Reverted ${reverted.length} residue hunk(s). ${draAfter.summary}`
        : revertErrors.length > 0
          ? `DRA revert aborted (fail-closed): ${revertErrors[0]}`
          : draBefore.summary,
    };

    s.lastDraReport = {
      flaggedHunks: draAfter.flaggedHunks,
      totalHunks: draAfter.totalHunks,
      revertedCount: reverted.length,
      churnRatio: draAfter.churnRatio,
      summary: out.summary,
      at: new Date().toISOString(),
    };
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'dra_pruned',
      sessionId: s.sessionId,
      revertedCount: reverted.length,
      flaggedHunks: draAfter.flaggedHunks,
      worktreeEpoch: out.worktreeEpoch,
    });
    return out;
  };

  const runUltracodeScaling = async ({
    workspaceId = 'default',
    sessionId = '',
    originalRequest = '',
    k = 3,
    maxRounds = 2,
    localizedFiles = null,
    runTests = false,
    testCommand = 'npm test',
    candidateRunnerFn = null,
    judgeFn = null,
    blindVerifierFn = null,
    autoCleanupLosers = true,
    promoteWinnerToParent = false,
  } = {}) => {
    const parentChk = requireSession(workspaceId, sessionId);
    if (!parentChk.ok) return parentChk;
    const parent = parentChk.session;

    const clampedK = clampUltracodeK(k);
    const clampedRounds = Math.max(1, Math.min(3, Math.floor(Number(maxRounds) || 2)));

    // Pin all candidates to the exact same base commit SHA
    const headRes = runGitSync(parent.worktreeDir, ['rev-parse', 'HEAD'], 10_000);
    const baseCommit = headRes.ok && /^[a-f0-9]{7,40}$/i.test(String(headRes.stdout || '').trim())
      ? String(headRes.stdout || '').trim()
      : String(parent.baseRef || 'HEAD');

    let rankedFiles = Array.isArray(localizedFiles)
      ? localizedFiles.map(f => String(f || '').trim()).filter(Boolean)
      : [];
    if (rankedFiles.length === 0 && originalRequest && typeof localizeSessionFiles === 'function') {
      try {
        const loc = localizeSessionFiles({
          workspaceId,
          sessionId,
          query: String(originalRequest),
          topK: 8,
        });
        const locItems = Array.isArray(loc?.results) ? loc.results : (Array.isArray(loc?.files) ? loc.files : []);
        if (loc?.ok && locItems.length > 0) {
          rankedFiles = locItems.map(f => String(f?.path || f || '')).filter(Boolean);
        }
      } catch {}
    }

    const rounds = [];
    const allCreatedSessionIds = [];
    const allTrajectories = [];
    let failureNotes = [];
    let prevWinningStrategy = '';
    let finalWinner = null;
    let finalRtv = null;

    for (let round = 1; round <= clampedRounds; round += 1) {
      const specs = buildUltracodeCandidateSpecs({
        k: clampedK,
        originalRequest,
        localizedFiles: rankedFiles,
        failureNotes,
        round,
      });

      const pdrPrompt = round > 1
        ? buildPdrRefinementPrompt({
            originalRequest,
            distilledFailures: failureNotes,
            winningStrategy: prevWinningStrategy,
            round,
          })
        : '';

      // Spawn K parallel candidate worktrees from the exact same baseCommit
      const spawnResults = await Promise.all(
        specs.map(async spec => {
          const branchName = `${String(parent.branch || 'aikb/uc').slice(0, 32)}-${spec.branchSuffix}-${Date.now().toString(36).slice(-3)}`.slice(0, 62);
          const created = await startSession({
            workspaceId,
            title: `[ultracode r${round}] ${spec.strategyLabel}`,
            branchName,
            baseRef: baseCommit,
          });
          return { spec, created };
        })
      );

      // Run candidates in parallel and collect deterministic verification + DRA metrics
      const evaluated = await Promise.all(
        spawnResults.map(async ({ spec, created }) => {
          if (!created?.ok || !created.session?.sessionId) {
            return compressCandidateTrajectory({
              candidateId: spec.candidateId,
              round,
              strategy: spec.strategy,
              strategyLabel: spec.strategyLabel,
              runnerError: String(created?.error || 'Failed to spawn candidate worktree.'),
            });
          }
          const candSession = created.session;
          allCreatedSessionIds.push(candSession.sessionId);

          let runnerError = '';
          if (typeof candidateRunnerFn === 'function') {
            try {
              await candidateRunnerFn({
                spec,
                candidateSession: candSession,
                workspaceId,
                parentSessionId: parent.sessionId,
                baseCommit,
                pdrPrompt,
              });
            } catch (err) {
              runnerError = String(err?.message || err).slice(0, 200);
            }
          }

          const diffRes = await getDiff({ workspaceId, sessionId: candSession.sessionId });
          const changedFiles = diffRes?.ok && Array.isArray(diffRes.files)
            ? diffRes.files.map(f => String(f?.path || '')).filter(Boolean)
            : [];
          const dra = analyzeDeltaResidue(String(diffRes?.patch || '').slice(0, 120_000), {
            originalRequest,
            targetFiles: spec.focusFiles.length ? spec.focusFiles : rankedFiles,
          });
          const diag = await runDiagnostics({ workspaceId, sessionId: candSession.sessionId });
          const security = await runSecurityAudit({ workspaceId, sessionId: candSession.sessionId, scope: 'diff' });

          let testRes = { ok: true, exitCode: 0, skipped: true };
          if (runTests && !runnerError) {
            const parsed = splitCodingShellCommand(String(testCommand || 'npm test').trim());
            if (parsed.command) {
              const ex = await execInSession({
                workspaceId,
                sessionId: candSession.sessionId,
                command: parsed.command,
                args: parsed.args || [],
                timeoutMs: 45_000,
              });
              testRes = {
                ok: Boolean(ex.ok && ex.exitCode === 0),
                exitCode: Number(ex.exitCode ?? (ex.ok ? 0 : 1)),
                skipped: false,
              };
            }
          }

          return compressCandidateTrajectory({
            candidateId: spec.candidateId,
            sessionId: candSession.sessionId,
            branch: candSession.branch,
            round,
            strategy: spec.strategy,
            strategyLabel: spec.strategyLabel,
            changedFiles,
            additions: Number(diffRes?.totalAdditions || 0),
            deletions: Number(diffRes?.totalDeletions || 0),
            diagnostics: {
              ok: Boolean(diag?.ok),
              errorCount: Number(diag?.errorCount || 0),
              warningCount: Number(diag?.warningCount || 0),
            },
            tests: testRes,
            security: {
              ok: Boolean(security?.ok),
              passed: security?.passed !== false,
              findingCount: Array.isArray(security?.findings) ? security.findings.length : Number(security?.findingCount || 0),
            },
            dra: {
              flaggedHunks: dra.flaggedHunks,
              churnRatio: dra.churnRatio,
              summary: dra.summary,
            },
            runnerError,
          });
        })
      );

      allTrajectories.push(...evaluated);
      const rtv = await runRecursiveTournamentVoting({
        candidates: evaluated,
        task: originalRequest,
        judgeFn,
      });

      const distilled = distillFailureModesForPdr(evaluated, 8);
      const triggerPdr = shouldTriggerPdrRound(evaluated, clampedRounds, round);

      rounds.push({
        round,
        pdrTriggered: round > 1,
        pdrPromptUsed: Boolean(pdrPrompt),
        candidates: evaluated,
        rtv,
        distilledFailures: distilled,
      });

      finalWinner = rtv.winner;
      finalRtv = rtv;
      prevWinningStrategy = rtv.winner?.strategy || '';

      if (!triggerPdr) break;
      failureNotes = distilled;
    }

    // If multiple rounds ran, run final RTV across round winners
    if (rounds.length > 1) {
      const roundWinners = rounds.map(r => r.rtv?.winner).filter(Boolean);
      if (roundWinners.length > 1) {
        finalRtv = await runRecursiveTournamentVoting({
          candidates: roundWinners,
          task: originalRequest,
          judgeFn,
        });
        finalWinner = finalRtv.winner;
      }
    }

    // Optional independent blind verification on the RTV winner
    let winnerVerification = null;
    if (typeof blindVerifierFn === 'function' && finalWinner?.sessionId && finalWinner.diffLines > 0) {
      try {
        winnerVerification = await verifyPatch({
          workspaceId,
          sessionId: finalWinner.sessionId,
          originalRequest,
          runTests: false,
          skipBlindVerification: false,
          blindVerifierFn,
        });
      } catch {}
    }

    // Optional promotion of the winning candidate branch back into parent session worktree
    let promotion = null;
    if (promoteWinnerToParent && finalWinner?.sessionId && finalWinner.diffLines > 0) {
      try {
        if (parent.isGitWorktree && finalWinner.branch) {
          // Commit winner worktree changes cleanly on its branch before merging into parent
          const winChk = requireSession(workspaceId, finalWinner.sessionId);
          if (winChk.ok) {
            runGitSync(winChk.session.worktreeDir, ['add', '-A'], 10_000);
            runGitSync(
              winChk.session.worktreeDir,
              ['commit', '--allow-empty', '-m', `ultracode winner (${finalWinner.candidateId}: ${finalWinner.strategy})`],
              10_000
            );
          }
          const merged = await mergeSubagentWorktree({
            workspaceId,
            sessionId: parent.sessionId,
            childSessionId: finalWinner.sessionId,
            childBranch: finalWinner.branch,
            dryRun: false,
          });
          promotion = {
            promoted: Boolean(merged?.ok && merged?.merged),
            method: 'git_merge',
            conflict: Boolean(merged?.conflict),
            error: merged?.ok ? '' : String(merged?.error || 'Merge failed'),
            worktreeEpoch: Math.max(0, Number(parent.worktreeEpoch) || 0),
          };
        } else {
          const winDiff = await getDiff({ workspaceId, sessionId: finalWinner.sessionId });
          if (winDiff?.ok && Array.isArray(winDiff.files)) {
            const winChk = requireSession(workspaceId, finalWinner.sessionId);
            if (winChk.ok) {
              for (const wf of winDiff.files) {
                const rel = String(wf?.path || '').trim();
                if (!rel) continue;
                const srcAbs = resolveInsideDir(winChk.session.worktreeDir, rel).absPath;
                const dstAbs = resolveInsideDir(parent.worktreeDir, rel).absPath;
                if (fs.existsSync(srcAbs)) {
                  fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
                  fs.copyFileSync(srcAbs, dstAbs);
                  if (!parent.modifiedFiles) parent.modifiedFiles = new Set();
                  parent.modifiedFiles.add(rel);
                }
              }
              bumpWorktreeEpoch(parent, 'ultracode_promote');
              snapshotWorkspaceFiles(parent, 'ultracode_promote');
              promotion = {
                promoted: true,
                method: 'worktree_copy',
                worktreeEpoch: Math.max(0, Number(parent.worktreeEpoch) || 0),
              };
            }
          }
        }
      } catch (err) {
        promotion = { promoted: false, error: String(err?.message || err).slice(0, 200) };
      }
    }

    // Record candidate hypotheses & rejected outcomes onto parent session for Stratum L2 writeback
    if (!Array.isArray(parent.attemptedHypotheses)) parent.attemptedHypotheses = [];
    if (!Array.isArray(parent.rejectedPatches)) parent.rejectedPatches = [];
    for (const traj of allTrajectories) {
      parent.attemptedHypotheses.push(`[${traj.candidateId}/${traj.strategy}] ${traj.digest}`.slice(0, 240));
      if (traj.candidateId !== finalWinner?.candidateId && !traj.deterministicPassed) {
        parent.rejectedPatches.push(`${traj.candidateId} (${traj.strategy}): ${traj.errorSummary || 'lower RTV rank'}`.slice(0, 240));
      }
    }
    if (parent.attemptedHypotheses.length > 20) parent.attemptedHypotheses = parent.attemptedHypotheses.slice(-20);
    if (parent.rejectedPatches.length > 20) parent.rejectedPatches = parent.rejectedPatches.slice(-20);

    const cleanedSessionIds = [];
    if (autoCleanupLosers) {
      const winnerSid = finalWinner?.sessionId || '';
      for (const sid of allCreatedSessionIds) {
        if (!sid || sid === winnerSid) continue;
        try {
          const rm = await closeSession({ workspaceId, sessionId: sid, removeBranch: true });
          if (rm?.ok) cleanedSessionIds.push(sid);
        } catch {}
      }
    }

    const result = {
      ok: true,
      parentSessionId: parent.sessionId,
      baseCommit,
      k: clampedK,
      maxRounds: clampedRounds,
      roundsCompleted: rounds.length,
      pdrUsed: rounds.length > 1,
      runnerConfigured: typeof candidateRunnerFn === 'function',
      winner: finalWinner,
      winnerVerification,
      promotion,
      rtv: finalRtv,
      rounds,
      totalCandidatesEvaluated: allTrajectories.length,
      cleanedLoserSessionIds: cleanedSessionIds,
    };

    parent.lastUltracode = {
      baseCommit,
      k: clampedK,
      roundsCompleted: rounds.length,
      winnerId: finalWinner?.candidateId || '',
      winnerSessionId: finalWinner?.sessionId || '',
      winnerBranch: finalWinner?.branch || '',
      winnerScore: finalWinner?.fitnessScore || 0,
      pdrUsed: rounds.length > 1,
      promoted: Boolean(promotion?.promoted),
      at: new Date().toISOString(),
    };
    parent.updatedAt = new Date().toISOString();
    persistCodingState();
    emitSessionEvent(parent.sessionId, {
      type: 'ultracode_completed',
      sessionId: parent.sessionId,
      winnerId: finalWinner?.candidateId || '',
      winnerBranch: finalWinner?.branch || '',
      roundsCompleted: rounds.length,
      pdrUsed: rounds.length > 1,
      promoted: Boolean(promotion?.promoted),
    });
    try {
      const ucBuilder = createLegoRlTrajectoryBuilder({
        sessionId: parent.sessionId,
        workspaceId,
        domainPackId: 'software-engineering',
        source: 'ultracode',
        promptText: originalRequest || parent.title || '',
      });
      ucBuilder.setFinalDiff({
        totalFiles: Array.isArray(finalWinner?.changedFiles) ? finalWinner.changedFiles.length : 0,
        additions: Number(finalWinner?.additions || 0),
        deletions: Number(finalWinner?.deletions || 0),
        draFlaggedHunks: Number(finalWinner?.draFlaggedCount || 0),
        draChurnRatio: Number(finalWinner?.draChurnRatio || 0),
      });
      const ucOutcome = {
        status: finalWinner?.testsPassed ? 'passed' : runTests ? 'failed' : 'skipped',
        command: String(testCommand || ''),
        exitCode: finalWinner?.testsPassed ? 0 : runTests ? 1 : null,
        diagnosticsPassed: finalWinner ? Boolean(finalWinner.diagnosticsPassed) : null,
        securityPassed: finalWinner ? Boolean(finalWinner.securityPassed) : null,
        draFlaggedHunks: finalWinner ? Number(finalWinner.draFlaggedCount || 0) : null,
      };
      ucBuilder.recordToolStep({
        round: rounds.length,
        stepSeq: 0,
        toolName: 'code_ultracode_scale',
        accessLevel: 'write',
        args: { k: clampedK, maxRounds: clampedRounds, runTests, testCommand },
        worktreeEpoch: Math.max(0, Number(parent.worktreeEpoch) || 0),
        toolResult: {
          winnerId: finalWinner?.candidateId || '',
          fitnessScore: finalWinner?.fitnessScore || 0,
          totalCandidatesEvaluated: allTrajectories.length,
        },
        testOutcome: ucOutcome,
      });
      const finalizedUc = ucBuilder.finalize({
        completed: true,
        resolved: Boolean(finalWinner?.deterministicPassed),
        testOutcome: ucOutcome,
      });
      const rec = recordLegoRlTrajectory(finalizedUc, { workspaceId });
      if (rec?.ok) result.legoTrajectoryId = rec.trajectoryId;
    } catch {}
    return result;
  };

  // ==========================================================================
  // Category 3: Deterministic Lifecycle Hooks (.hooks.json)
  // ==========================================================================

  const loadHooksConfig = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, session, mode } = rootRes;
    let configExists = false;
    let parsed = parseHooksConfigJson('', '.hooks.json');
    try {
      const cfg = resolveInsideDir(rootDir, '.hooks.json');
      if (fs.existsSync(cfg.absPath) && !fs.lstatSync(cfg.absPath).isSymbolicLink() && fs.statSync(cfg.absPath).isFile()) {
        const st = fs.statSync(cfg.absPath);
        if (st.size <= 64 * 1024) {
          configExists = true;
          parsed = parseHooksConfigJson(fs.readFileSync(cfg.absPath, 'utf8'), '.hooks.json');
        }
      }
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Invalid .hooks.json path') };
    }
    const builtinDefaults = [
      { id: 'builtin-block-secrets', event: 'PreToolUse', matcher: 'code_write_file|code_edit_file|code_apply_patch', type: 'builtin', builtinId: 'block-secrets', timeoutMs: 1000, blocking: true, enabled: true, description: 'Block hardcoded secrets or private keys in file edits' },
      { id: 'builtin-block-traversal', event: 'PreToolUse', matcher: 'code_*', type: 'builtin', builtinId: 'block-traversal', timeoutMs: 1000, blocking: true, enabled: true, description: 'Enforce relative path confinement on tool arguments' },
    ];
    return {
      ok: parsed.ok,
      mode,
      sessionId: session?.sessionId || '',
      configExists,
      sourcePath: '.hooks.json',
      hooks: [...builtinDefaults, ...(parsed.hooks || [])],
      customHooks: parsed.hooks || [],
      builtinHooks: builtinDefaults,
      supportedEvents: Object.keys(HOOK_EVENT_DESCRIPTIONS),
      eventDescriptions: HOOK_EVENT_DESCRIPTIONS,
      blockingExitCode: HOOK_BLOCKING_EXIT_CODE,
      rejected: parsed.rejected || [],
      recentRuns: session && Array.isArray(session.hookRuns) ? session.hookRuns.slice(-20) : [],
      ...(parsed.error ? { error: parsed.error } : {}),
    };
  };

  const runHookCommandSafe = (realRoot, command, args = [], timeoutMs = 12_000, envExtra = {}) =>
    new Promise(resolve => {
      const started = Date.now();
      let stdout = '';
      let stderr = '';
      let finished = false;
      const done = payload => {
        if (finished) return;
        finished = true;
        resolve({ ...payload, durationMs: Date.now() - started });
      };
      try {
        const child = spawn(command, args, {
          cwd: realRoot,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            PATH: process.env.PATH || '',
            NODE_ENV: process.env.NODE_ENV || 'development',
            ...envExtra,
          },
        });
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
          done({ ok: false, exitCode: 124, stdout, stderr: `${stderr}\nHook timed out after ${timeoutMs}ms`.trim() });
        }, Math.max(1000, Math.min(30_000, Number(timeoutMs) || 12_000)));
        child.stdout.on('data', d => { if (stdout.length < 4000) stdout += d.toString(); });
        child.stderr.on('data', d => { if (stderr.length < 4000) stderr += d.toString(); });
        child.on('error', err => {
          clearTimeout(timer);
          done({ ok: false, exitCode: 127, stdout, stderr: String(err?.message || 'spawn error') });
        });
        child.on('close', code => {
          clearTimeout(timer);
          const exitCode = Number(code ?? 1);
          done({ ok: exitCode === 0, exitCode, stdout, stderr });
        });
      } catch (err) {
        done({ ok: false, exitCode: 127, stdout: '', stderr: String(err?.message || 'hook error') });
      }
    });

  const runLifecycleHooks = async ({
    workspaceId = 'default',
    sessionId = '',
    event = 'PreToolUse',
    toolName = '',
    args = {},
    context = {},
  } = {}) => {
    const normEvent = normalizeHookEventName(event);
    if (!normEvent) return { ok: false, status: 400, error: `Unknown lifecycle hook event "${event}".` };
    const cfgRes = loadHooksConfig({ workspaceId, sessionId });
    if (!cfgRes.ok) return cfgRes;
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const realRoot = fs.realpathSync(rootRes.rootDir);
    const ctxObj = context && typeof context === 'object' ? context : {};

    const matching = getHooksForEvent({ ok: true, sourcePath: '.hooks.json', hooks: cfgRes.hooks, rejected: [] }, normEvent, toolName);
    const results = [];
    let anyFormattedFiles = false;
    for (const hook of matching) {
      const t0 = Date.now();
      if (hook.type === 'builtin') {
        if (hook.builtinId === 'diagnostics' && rootRes.session) {
          const d = await runDiagnostics({ workspaceId, sessionId: rootRes.session.sessionId });
          const errCount = Number(d?.errorCount || 0);
          results.push({
            hookId: hook.id,
            event: normEvent,
            type: 'builtin',
            ok: errCount === 0,
            blocked: Boolean(hook.blocking && errCount > 0),
            blockingExitCode: false,
            exitCode: errCount === 0 ? 0 : 1,
            durationMs: Date.now() - t0,
            summary: `Diagnostics: ${errCount} error(s), ${Number(d?.warningCount || 0)} warning(s).`,
          });
        } else if (hook.builtinId === 'security-audit') {
          const sec = await runSecurityAudit({ workspaceId, sessionId: rootRes.session?.sessionId || '', scope: rootRes.session ? 'diff' : 'repo' });
          results.push({
            hookId: hook.id,
            event: normEvent,
            type: 'builtin',
            ok: Boolean(sec?.passed),
            blocked: Boolean(hook.blocking && !sec?.passed),
            blockingExitCode: false,
            exitCode: sec?.passed ? 0 : 1,
            durationMs: Date.now() - t0,
            summary: sec?.summary || 'Security audit completed.',
          });
        } else {
          const bRes = runBuiltinPreToolHook(hook.builtinId || 'block-secrets', { toolName, args });
          results.push({
            hookId: hook.id,
            event: normEvent,
            type: 'builtin',
            ok: bRes.ok,
            blocked: Boolean(hook.blocking && bRes.blocked),
            blockingExitCode: false,
            exitCode: bRes.ok ? 0 : 1,
            durationMs: Date.now() - t0,
            summary: bRes.summary,
          });
        }
      } else if (hook.type === 'command' && hook.command) {
        const trackFormatDelta = Boolean(
          rootRes.session &&
          normEvent === 'PostToolUse' &&
          isAutoFormatOrLintHook(hook)
        );
        const preSnap = trackFormatDelta ? captureWorktreeSnapshot(rootRes.session.worktreeDir) : null;
        const execRes = await runHookCommandSafe(realRoot, hook.command, hook.args || [], hook.timeoutMs, {
          HOOK_EVENT: normEvent,
          HOOK_TOOL_NAME: String(toolName || ''),
          HOOK_SESSION_ID: String(rootRes.session?.sessionId || ''),
          HOOK_BLOCKING_EXIT_CODE: String(HOOK_BLOCKING_EXIT_CODE),
          ...(ctxObj.subagentName ? { HOOK_SUBAGENT_NAME: String(ctxObj.subagentName).slice(0, 80) } : {}),
          ...(ctxObj.taskId ? { HOOK_TASK_ID: String(ctxObj.taskId).slice(0, 80) } : {}),
          ...(ctxObj.targetPath ? { HOOK_TARGET_PATH: String(ctxObj.targetPath).slice(0, 240) } : {}),
          ...(ctxObj.stage ? { HOOK_STAGE: String(ctxObj.stage).slice(0, 64) } : {}),
        });
        let formattedPaths = [];
        if (trackFormatDelta && preSnap?.ok) {
          const delta = listSnapshotChangedPaths(rootRes.session.worktreeDir, preSnap);
          if (delta.ok && delta.changed && Array.isArray(delta.paths) && delta.paths.length > 0) {
            formattedPaths = delta.paths.slice(0, 40);
            anyFormattedFiles = true;
            if (!rootRes.session.modifiedFiles) rootRes.session.modifiedFiles = new Set();
            for (const fp of formattedPaths) rootRes.session.modifiedFiles.add(fp);
          }
        }
        const exitCodeBlocked = isBlockingHookExitCode(execRes.exitCode);
        const blocked = Boolean(exitCodeBlocked || (hook.blocking && !execRes.ok));
        const snippet = String(execRes.stderr || execRes.stdout || '').trim().slice(0, 400);
        const summary = execRes.ok
          ? formattedPaths.length
            ? `Auto-formatted ${formattedPaths.length} file(s) (${execRes.durationMs}ms)`
            : `Exited 0 (${execRes.durationMs}ms)`
          : exitCodeBlocked
            ? `Blocked (exit ${HOOK_BLOCKING_EXIT_CODE}, ${execRes.durationMs}ms)${snippet ? `: ${snippet.slice(0, 140)}` : ''}`
            : `Exited ${execRes.exitCode} (${execRes.durationMs}ms)`;
        results.push({
          hookId: hook.id,
          event: normEvent,
          type: 'command',
          category: hook.category || (trackFormatDelta ? 'format' : 'lifecycle'),
          ok: execRes.ok,
          blocked,
          blockingExitCode: exitCodeBlocked,
          exitCode: execRes.exitCode,
          durationMs: execRes.durationMs,
          summary,
          ...(formattedPaths.length ? { formattedPaths } : {}),
          ...(snippet ? { output: snippet } : {}),
        });
      }
    }

    const outcome = evaluateHookRunOutcome(normEvent, results);
    const blockingFeedback = summarizeBlockingHookFeedback(outcome);
    let worktreeEpoch = rootRes.session ? Math.max(0, Number(rootRes.session.worktreeEpoch) || 0) : 0;
    if (rootRes.session) {
      if (anyFormattedFiles) {
        worktreeEpoch = bumpWorktreeEpoch(rootRes.session, 'post_tool_format_hook');
        for (const fp of outcome.formattedPaths) {
          emitSessionEvent(rootRes.session.sessionId, {
            type: 'file_changed',
            sessionId: rootRes.session.sessionId,
            path: fp,
            op: 'format',
            worktreeEpoch,
          });
        }
      }
      if (!Array.isArray(rootRes.session.hookRuns)) rootRes.session.hookRuns = [];
      rootRes.session.hookRuns.push({
        event: normEvent,
        toolName: String(toolName || ''),
        blocked: outcome.blocked,
        blockingExitCodeCount: outcome.blockingExitCodeCount,
        passedCount: outcome.passedCount,
        totalCount: outcome.totalCount,
        ...(outcome.formattedPaths.length ? { formattedPaths: outcome.formattedPaths } : {}),
        at: new Date().toISOString(),
        results,
      });
      if (rootRes.session.hookRuns.length > 40) {
        rootRes.session.hookRuns = rootRes.session.hookRuns.slice(-40);
      }
      persistCodingState();
      if (outcome.blocked || outcome.formattedPaths.length) {
        emitSessionEvent(rootRes.session.sessionId, {
          type: 'lifecycle_hook',
          sessionId: rootRes.session.sessionId,
          event: normEvent,
          toolName: String(toolName || ''),
          blocked: outcome.blocked,
          blockingExitCodeCount: outcome.blockingExitCodeCount,
          formattedPaths: outcome.formattedPaths,
          worktreeEpoch,
        });
      }
    }
    return {
      ok: true,
      event: normEvent,
      toolName: String(toolName || ''),
      ...outcome,
      blockingFeedback,
      worktreeEpoch,
      results,
    };
  };

  // ==========================================================================
  // Category 3: Modular Skills & Plugins (SKILL.md, plugin.json, Doctor, Eval)
  // ==========================================================================

  const discoverSkillsAndPlugins = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, mode } = rootRes;
    const realRoot = fs.realpathSync(rootDir);
    const skills = [];
    const plugins = [];
    const seenPaths = new Set();

    const scanDir = (dir, depth = 0, scope = 'repo') => {
      if (depth > 4 || skills.length >= 80) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (ent.isSymbolicLink()) continue;
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          scanDir(abs, depth + 1, scope);
        } else if (ent.isFile()) {
          const rel = path.relative(realRoot, abs).replace(/\\/g, '/');
          if (!rel || rel.startsWith('..') || seenPaths.has(rel)) continue;
          try {
            const st = fs.statSync(abs);
            if (st.size > 64 * 1024) continue;
            if (ent.name === 'SKILL.md') {
              seenPaths.add(rel);
              skills.push(parseSkillMarkdown(fs.readFileSync(abs, 'utf8'), rel, scope));
            } else if (ent.name === 'plugin.json') {
              seenPaths.add(rel);
              plugins.push(parsePluginManifestJson(fs.readFileSync(abs, 'utf8'), rel));
            }
          } catch {}
        }
      }
    };

    const candidateDirs = [
      { dir: '.claude/skills', scope: 'repo' },
      { dir: '.skills', scope: 'repo' },
      { dir: 'skills', scope: 'repo' },
      { dir: '.claude/plugins', scope: 'plugin' },
      { dir: '.plugins', scope: 'plugin' },
      { dir: 'plugins', scope: 'plugin' },
    ];
    for (const c of candidateDirs) {
      try {
        const safe = resolveInsideDir(realRoot, c.dir);
        if (fs.existsSync(safe.absPath) && !fs.lstatSync(safe.absPath).isSymbolicLink() && fs.statSync(safe.absPath).isDirectory()) {
          scanDir(safe.absPath, 0, c.scope);
        }
      } catch {}
    }

    return { ok: true, mode, skills, plugins };
  };

  const loadSkillContent = ({ workspaceId = 'default', sessionId = '', path: relPath = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const clean = sanitizeRelPath(relPath);
    if (!clean || !clean.endsWith('SKILL.md')) {
      return { ok: false, status: 400, error: 'Only valid relative SKILL.md paths can be loaded.' };
    }
    try {
      const realRoot = fs.realpathSync(rootRes.rootDir);
      const safe = resolveInsideDir(realRoot, clean);
      if (!fs.existsSync(safe.absPath) || fs.lstatSync(safe.absPath).isSymbolicLink() || !fs.statSync(safe.absPath).isFile()) {
        return { ok: false, status: 404, error: `Skill file not found: ${clean}` };
      }
      const st = fs.statSync(safe.absPath);
      if (st.size > 64 * 1024) {
        return { ok: false, status: 400, error: 'Skill file exceeds 64 KB safety cap.' };
      }
      const content = fs.readFileSync(safe.absPath, 'utf8');
      const parsed = parseSkillMarkdown(content, safe.relPath, 'repo');
      return { ok: true, skill: parsed, content };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Failed to read SKILL.md') };
    }
  };

  const runSkillDoctor = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const disc = discoverSkillsAndPlugins({ workspaceId, sessionId });
    if (!disc.ok) return disc;
    const report = diagnoseSkillsHealth(disc.skills || []);
    return { ...report, mode: disc.mode, pluginsCount: (disc.plugins || []).length };
  };

  const evalPlugin = ({ workspaceId = 'default', sessionId = '', pluginPath = '' } = {}) => {
    const disc = discoverSkillsAndPlugins({ workspaceId, sessionId });
    if (!disc.ok) return disc;
    const plugins = disc.plugins || [];
    const target = pluginPath
      ? plugins.find(p => p.sourcePath === sanitizeRelPath(pluginPath))
      : plugins[0];
    if (!target) {
      return {
        ok: false,
        status: 404,
        error: plugins.length === 0
          ? 'No plugin.json manifests discovered in .claude/plugins/, .plugins/, or plugins/.'
          : `Plugin manifest not found: ${pluginPath}`,
      };
    }
    let hooksValid = true;
    if (target.hooksPath) {
      const rootRes = resolveIntelRoot(workspaceId, sessionId);
      if (rootRes.ok) {
        try {
          const safe = resolveInsideDir(rootRes.rootDir, target.hooksPath);
          if (!fs.existsSync(safe.absPath)) hooksValid = false;
          else hooksValid = parseHooksConfigJson(fs.readFileSync(safe.absPath, 'utf8'), target.hooksPath).ok;
        } catch {
          hooksValid = false;
        }
      }
    }
    const report = evaluatePluginBundle(target, disc.skills || [], hooksValid);
    return { ...report, pluginPath: target.sourcePath };
  };

  const PLUGIN_INSTALL_MAX_FILES = 250;
  const PLUGIN_INSTALL_MAX_BYTES = 5 * 1024 * 1024;

  const installGitPlugin = async ({
    workspaceId = 'default',
    sessionId = '',
    spec = '',
    ref = '',
    allowNetwork = true,
    cloneFn = null,
  } = {}) => {
    const parsed = parseGitPluginSpec(spec, ref);
    if (!parsed.ok) {
      return { ok: false, status: 400, error: parsed.error };
    }
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const realRoot = fs.realpathSync(rootRes.rootDir);

    let pluginsParent;
    let targetDir;
    try {
      const safePlugins = resolveInsideDir(realRoot, '.claude/plugins');
      pluginsParent = safePlugins.absPath;
      const safeTarget = resolveInsideDir(realRoot, `.claude/plugins/${parsed.pluginDirName}`);
      targetDir = safeTarget.absPath;
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Invalid plugin install destination.') };
    }

    // Refuse symlinked ancestor dirs (.claude or .claude/plugins)
    const claudeDir = path.join(realRoot, '.claude');
    if (fs.existsSync(claudeDir) && fs.lstatSync(claudeDir).isSymbolicLink()) {
      return { ok: false, status: 400, error: 'Refusing to install plugin through symlinked .claude directory.' };
    }
    if (fs.existsSync(pluginsParent) && fs.lstatSync(pluginsParent).isSymbolicLink()) {
      return { ok: false, status: 400, error: 'Refusing to install plugin through symlinked .claude/plugins directory.' };
    }
    fs.mkdirSync(pluginsParent, { recursive: true });
    const realPluginsParent = fs.realpathSync(pluginsParent);
    if (!realPluginsParent.startsWith(realRoot + path.sep)) {
      return { ok: false, status: 400, error: 'Plugin directory escapes workspace root.' };
    }

    const stagingDir = path.join(realPluginsParent, `.staging-${crypto.randomBytes(6).toString('hex')}`);
    try {
      if (typeof cloneFn === 'function') {
        fs.mkdirSync(stagingDir, { recursive: true });
        await cloneFn({
          cloneUrl: parsed.cloneUrl,
          ref: parsed.ref,
          targetDir: stagingDir,
          spec: parsed,
        });
      } else {
        if (!allowNetwork) {
          return { ok: false, status: 403, error: 'Network access is disabled for git plugin install.' };
        }
        const args = ['clone', '--depth', '1'];
        if (parsed.ref) args.push('--branch', parsed.ref);
        args.push('--', parsed.cloneUrl, stagingDir);
        const res = spawnSync('git', args, {
          shell: false,
          timeout: 45_000,
          maxBuffer: 2 * 1024 * 1024,
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH || '/usr/bin:/bin',
            HOME: os.tmpdir(),
            GIT_TERMINAL_PROMPT: '0',
            GIT_ASKPASS: 'echo',
            LANG: 'C.UTF-8',
          },
        });
        if (res.error) {
          return { ok: false, status: 500, error: `Git clone failed: ${String(res.error.message || res.error)}` };
        }
        if (res.status !== 0) {
          const detail = String(res.stderr || res.stdout || '').trim().slice(0, 240);
          return { ok: false, status: 400, error: detail ? `Git clone failed: ${detail}` : `Git clone exited with status ${res.status}.` };
        }
      }

      // Strip .git metadata before scanning/moving
      fs.rmSync(path.join(stagingDir, '.git'), { recursive: true, force: true });
      const realStaging = fs.realpathSync(stagingDir);
      if (!realStaging.startsWith(realPluginsParent + path.sep)) {
        return { ok: false, status: 400, error: 'Staged plugin directory escapes plugin root.' };
      }

      let fileCount = 0;
      let totalBytes = 0;
      let manifestRaw = null;
      let manifestRel = 'plugin.json';
      const skillEntries = [];

      const validateTree = (dir) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const ent of entries) {
          const abs = path.join(dir, ent.name);
          const lst = fs.lstatSync(abs);
          if (lst.isSymbolicLink()) {
            throw new Error(`Rejected symlink inside plugin package: ${ent.name}`);
          }
          const resolved = fs.realpathSync(abs);
          if (!resolved.startsWith(realStaging + path.sep)) {
            throw new Error(`Rejected path escaping plugin directory: ${ent.name}`);
          }
          if (lst.isDirectory()) {
            validateTree(abs);
          } else if (lst.isFile()) {
            fileCount += 1;
            totalBytes += lst.size;
            if (fileCount > PLUGIN_INSTALL_MAX_FILES) {
              throw new Error(`Plugin exceeds maximum file count (${PLUGIN_INSTALL_MAX_FILES}).`);
            }
            if (totalBytes > PLUGIN_INSTALL_MAX_BYTES) {
              throw new Error(`Plugin exceeds maximum size cap (${PLUGIN_INSTALL_MAX_BYTES} bytes).`);
            }
            const relInside = path.relative(realStaging, abs).replace(/\\/g, '/');
            if (ent.name === 'plugin.json' && manifestRaw === null && relInside === 'plugin.json') {
              if (lst.size > 64 * 1024) throw new Error('plugin.json exceeds 64 KB cap.');
              manifestRaw = fs.readFileSync(abs, 'utf8');
              manifestRel = `.claude/plugins/${parsed.pluginDirName}/${relInside}`;
            } else if (ent.name === 'SKILL.md') {
              if (lst.size > 64 * 1024) throw new Error(`SKILL.md exceeds 64 KB cap: ${relInside}`);
              const raw = fs.readFileSync(abs, 'utf8');
              const relSkill = `.claude/plugins/${parsed.pluginDirName}/${relInside}`;
              skillEntries.push(parseSkillMarkdown(raw, relSkill, 'plugin'));
            }
          }
        }
      };

      try {
        validateTree(realStaging);
      } catch (err) {
        return { ok: false, status: 400, error: String(err?.message || 'Plugin safety validation failed.') };
      }

      if (manifestRaw === null && skillEntries.length === 0) {
        return { ok: false, status: 400, error: 'Repository does not contain a plugin.json manifest or any SKILL.md file.' };
      }

      let manifest = null;
      if (manifestRaw !== null) {
        manifest = parsePluginManifestJson(manifestRaw, manifestRel);
        if (!manifest.ok) {
          return { ok: false, status: 400, error: `Invalid plugin.json: ${manifest.error}` };
        }
        if (Array.isArray(manifest.rejected) && manifest.rejected.length > 0) {
          return { ok: false, status: 400, error: `plugin.json contains disallowed skill path: ${manifest.rejected[0].path}` };
        }
      }

      if (fs.existsSync(targetDir) && fs.lstatSync(targetDir).isSymbolicLink()) {
        return { ok: false, status: 400, error: 'Existing plugin path is a symlink; refusing to overwrite.' };
      }
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, targetDir);

      let worktreeEpoch;
      if (rootRes.session) {
        worktreeEpoch = bumpWorktreeEpoch(rootRes.session, 'plugin_install');
      }

      return {
        ok: true,
        mode: rootRes.mode,
        spec: parsed.spec,
        owner: parsed.owner,
        repo: parsed.repo,
        ref: parsed.ref,
        cloneUrl: parsed.cloneUrl,
        pluginDir: `.claude/plugins/${parsed.pluginDirName}`,
        manifest,
        skills: skillEntries,
        fileCount,
        totalBytes,
        ...(worktreeEpoch !== undefined ? { worktreeEpoch } : {}),
      };
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Plugin install failed.') };
    } finally {
      try {
        if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {}
    }
  };

  const resolveServerSkill = ({ workspaceId = 'default', sessionId = '', command = '', mcpServers = [] } = {}) => {
    const parsedCmd = parseServerSkillCommand(command);
    if (!parsedCmd.ok) {
      return { ok: false, status: 400, error: parsedCmd.error };
    }
    const disc = discoverSkillsAndPlugins({ workspaceId, sessionId });
    if (!disc.ok) return disc;
    const match = resolveServerSkillMatch(parsedCmd, disc.skills || [], disc.plugins || [], mcpServers);
    if (!match.ok) return match;
    const loaded = loadSkillContent({ workspaceId, sessionId, path: match.skill.path });
    if (!loaded.ok) return loaded;
    return {
      ok: true,
      mode: disc.mode,
      command: match.command,
      server: match.server,
      skillName: match.skillName,
      args: match.args,
      skill: loaded.skill,
      content: loaded.content,
      plugin: match.plugin,
      mcpServer: match.mcpServer,
    };
  };

  // ==========================================================================
  // Category 3: Peer-to-Peer Agent Teams (Task Board, Mailbox, Permissions)
  // ==========================================================================

  const discoverSubagents = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, mode } = rootRes;
    const realRoot = fs.realpathSync(rootDir);
    const subagents = [];
    const seenPaths = new Set();
    const seenNames = new Set();

    const scanAgentsDir = (dir, depth = 0, scope = 'repo') => {
      if (depth > 3 || subagents.length >= 60) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (ent.isSymbolicLink()) continue;
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          scanAgentsDir(abs, depth + 1, scope);
        } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
          try {
            const realAbs = fs.realpathSync(abs);
            if (!realAbs.startsWith(realRoot + path.sep)) continue;
            const rel = path.relative(realRoot, realAbs).replace(/\\/g, '/');
            if (!rel || rel.startsWith('..') || seenPaths.has(rel)) continue;
            const st = fs.statSync(realAbs);
            if (st.size > 64 * 1024) continue;
            const parsed = parseSubagentFrontmatter(fs.readFileSync(realAbs, 'utf8'), rel, scope);
            if (seenNames.has(parsed.name)) {
              parsed.issues.push(`Duplicate subagent name "${parsed.name}" (first definition wins).`);
              continue;
            }
            seenPaths.add(rel);
            seenNames.add(parsed.name);
            subagents.push(parsed);
          } catch {}
        }
      }
    };

    const candidateDirs = [
      { dir: '.claude/agents', scope: 'claude' },
      { dir: '.agents', scope: 'repo' },
    ];
    for (const c of candidateDirs) {
      try {
        const safe = resolveInsideDir(realRoot, c.dir);
        if (fs.existsSync(safe.absPath) && !fs.lstatSync(safe.absPath).isSymbolicLink() && fs.statSync(safe.absPath).isDirectory()) {
          scanAgentsDir(safe.absPath, 0, c.scope);
        }
      } catch {}
    }

    return { ok: true, mode, subagents };
  };

  const resolveSubagentDefinition = ({ workspaceId = 'default', sessionId = '', name = '', availableTools = [] } = {}) => {
    const disc = discoverSubagents({ workspaceId, sessionId });
    if (!disc.ok) return disc;
    const key = String(name || '').trim().toLowerCase();
    const def = disc.subagents.find(a => a.name.toLowerCase() === key);
    if (!def) {
      return { ok: false, status: 404, error: `Subagent "${name}" not found in .agents/ or .claude/agents/.` };
    }
    const effectiveTools = availableTools.length
      ? resolveSubagentToolAllowlist(def, availableTools)
      : def.tools;
    return { ok: true, subagent: def, effectiveTools };
  };

  const getOrCreateTeamBoard = workspaceId => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    let board = teamBoards.get(ws);
    if (!board) {
      board = { tasks: [], messages: [], permissions: [], leases: [] };
      teamBoards.set(ws, board);
    } else if (!Array.isArray(board.leases)) {
      board.leases = [];
    }
    return { ws, board };
  };

  const getTeamState = ({ workspaceId = 'default', viewerName = 'coordinator' } = {}) => {
    const { ws, board } = getOrCreateTeamBoard(workspaceId);
    board.leases = pruneExpiredLeases(board.leases || []);
    return {
      ok: true,
      workspaceId: ws,
      tasks: board.tasks,
      messages: board.messages.slice(-80),
      permissions: board.permissions.slice(-40),
      leases: board.leases,
      readiness: computeTaskBoardReadiness(board.tasks),
      summary: summarizeTeamState({ ...board, viewerName }),
    };
  };

  const listTeamLeases = ({ workspaceId = 'default' } = {}) => {
    const { ws, board } = getOrCreateTeamBoard(workspaceId);
    board.leases = pruneExpiredLeases(board.leases || []);
    return { ok: true, workspaceId: ws, leases: board.leases };
  };

  const acquireTeamLease = ({
    workspaceId = 'default',
    owner = '',
    sessionId = '',
    branch = '',
    path: relPath = '',
    symbol = '',
    reason = '',
    ttlMs = undefined,
  } = {}) => {
    const { ws, board } = getOrCreateTeamBoard(workspaceId);
    board.leases = pruneExpiredLeases(board.leases || []);
    const conflictChk = evaluateWriteLeaseConflict(board.leases, { owner, path: relPath, symbol });
    if (!conflictChk.allowed) {
      return {
        ok: false,
        status: 409,
        leaseConflict: true,
        conflict: conflictChk.conflict,
        error: conflictChk.reason,
      };
    }
    const created = createLeaseRecord({ owner, sessionId, branch, path: relPath, symbol, reason, ttlMs });
    if (!created.ok) return { ok: false, status: 400, error: created.error };
    // Renew existing identical lease for same owner instead of duplicating
    const idx = board.leases.findIndex(
      l => l.owner === created.lease.owner && l.path === created.lease.path && l.symbol === created.lease.symbol
    );
    if (idx >= 0) board.leases[idx] = created.lease;
    else board.leases.push(created.lease);
    if (board.leases.length > 120) board.leases = board.leases.slice(-120);
    persistCodingState();
    return { ok: true, workspaceId: ws, lease: created.lease, leases: board.leases };
  };

  const releaseTeamLease = ({ workspaceId = 'default', leaseId = '', owner = '', path: relPath = '', symbol = '' } = {}) => {
    const { ws, board } = getOrCreateTeamBoard(workspaceId);
    board.leases = pruneExpiredLeases(board.leases || []);
    const before = board.leases.length;
    if (leaseId) {
      board.leases = board.leases.filter(l => !(l.id === String(leaseId) && (!owner || l.owner === String(owner))));
    } else if (owner && relPath) {
      const cleanOwner = String(owner).trim();
      const cleanPath = sanitizeRelPath(relPath);
      const cleanSym = String(symbol || '').trim();
      board.leases = board.leases.filter(
        l => !(l.owner === cleanOwner && l.path === cleanPath && (!cleanSym || l.symbol === cleanSym))
      );
    } else if (owner) {
      const cleanOwner = String(owner).trim();
      board.leases = board.leases.filter(l => l.owner !== cleanOwner);
    }
    const released = before - board.leases.length;
    if (released > 0) persistCodingState();
    return { ok: true, workspaceId: ws, released, leases: board.leases };
  };

  const createTeamTask = ({ workspaceId = 'default', title = '', description = '', priority = 'normal', blockedBy = [], provenanceId = [], tags = [], createdBy = 'coordinator' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const parentTasks = (Array.isArray(blockedBy) ? blockedBy : [])
      .map(id => board.tasks.find(t => t.id === String(id)))
      .filter(Boolean);
    const inheritedProvenance = normalizeProvenanceIds(
      provenanceId,
      blockedBy,
      ...parentTasks.map(t => t.provenanceId || [])
    );
    const built = createTeamTaskRecord({ title, description, priority, blockedBy, provenanceId: inheritedProvenance, tags, createdBy });
    if (!built.ok) return { ok: false, status: 400, error: built.error };
    if (detectTaskBoardDagCycle(board.tasks, built.task.id, built.task.blockedBy || [])) {
      return { ok: false, status: 400, error: 'Task dependency cycle detected in Team Task Board DAG.' };
    }
    const taintedParent = parentTasks.find(t => t.quarantined || t.status === 'quarantined')
      || board.tasks.find(t => t.quarantined && inheritedProvenance.includes(t.id))
      || board.messages.find(m => m.quarantined && inheritedProvenance.includes(m.id));
    if (taintedParent) {
      built.task.previousStatus = built.task.status;
      built.task.quarantined = true;
      built.task.status = 'quarantined';
      built.task.taintOriginId = taintedParent.taintOriginId || taintedParent.id;
      built.task.quarantineReason = taintedParent.quarantineReason || `Inherited quarantine from ${taintedParent.id}`;
      built.task.quarantinedBy = taintedParent.quarantinedBy || 'airlock';
      built.task.quarantinedAt = new Date().toISOString();
    }
    board.tasks.push(built.task);
    if (board.tasks.length > 120) board.tasks = board.tasks.slice(-120);
    persistCodingState();
    return { ok: true, task: built.task, quarantined: Boolean(built.task.quarantined), summary: summarizeTeamState(board) };
  };

  const quarantineTeamOutput = ({ workspaceId = 'default', originId = '', reason = '', flaggedBy = 'airlock' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const report = quarantineProvenanceSubgraph(board, originId, { reason, flaggedBy });
    if (!report.ok) return { ok: false, status: 400, error: report.reason, report };
    persistCodingState();
    return { ok: true, report, summary: summarizeTeamState(board) };
  };

  const updateTeamTask = ({ workspaceId = 'default', taskId = '', action = 'claim', agentName = 'worker-1', reason = '', flaggedBy = 'airlock' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const task = board.tasks.find(t => t.id === String(taskId || '').trim());
    if (!task) return { ok: false, status: 404, error: 'Team task not found.' };
    const actor = String(agentName || 'worker-1').trim().slice(0, 64);
    const act = String(action || 'claim').trim().toLowerCase();
    const nowIso = new Date().toISOString();

    if (act === 'quarantine') {
      const report = quarantineProvenanceSubgraph(board, task.id, {
        reason: reason || `Task ${task.id} flagged by ${flaggedBy}`,
        flaggedBy: flaggedBy || actor,
        nowIso,
      });
      persistCodingState();
      return { ok: true, task, report, quarantined: true, summary: summarizeTeamState(board) };
    } else if (act === 'claim' || act === 'start') {
      const check = canClaimTeamTask(task, board.tasks, actor);
      if (!check.ok) return { ok: false, status: 409, quarantined: Boolean(check.quarantined), error: check.reason };
      task.assignee = actor;
      task.status = act === 'start' ? 'in_progress' : 'claimed';
      task.updatedAt = nowIso;
    } else if (act === 'release') {
      if (task.quarantined || task.status === 'quarantined') {
        return { ok: false, status: 409, quarantined: true, error: `Airlock quarantine: ${task.quarantineReason || 'cannot release quarantined task'}.` };
      }
      task.assignee = '';
      task.status = task.blockedBy.some(id => board.tasks.find(x => x.id === id && x.status !== 'done')) ? 'blocked' : 'todo';
      task.updatedAt = nowIso;
    } else if (act === 'complete' || act === 'done') {
      if (task.quarantined || task.status === 'quarantined') {
        return { ok: false, status: 409, quarantined: true, error: `Airlock quarantine: ${task.quarantineReason || 'cannot complete quarantined task'}.` };
      }
      task.status = 'done';
      if (!task.assignee) task.assignee = actor;
      task.updatedAt = nowIso;
      // Unblock clean dependents automatically once all blockers are done (never unblock quarantined tasks)
      for (const other of board.tasks) {
        if (!other.quarantined && other.status === 'blocked' && other.blockedBy.includes(task.id)) {
          const remaining = other.blockedBy.some(id => board.tasks.find(x => x.id === id && x.status !== 'done'));
          if (!remaining) {
            other.status = 'todo';
            other.updatedAt = nowIso;
          }
        }
      }
    } else if (act === 'reopen') {
      if (task.quarantined || task.status === 'quarantined') {
        return { ok: false, status: 409, quarantined: true, error: `Airlock quarantine: ${task.quarantineReason || 'cannot reopen quarantined task'}.` };
      }
      task.status = 'todo';
      task.updatedAt = nowIso;
    } else {
      return { ok: false, status: 400, error: `Unknown task action "${action}".` };
    }
    persistCodingState();
    return { ok: true, task, summary: summarizeTeamState(board) };
  };

  const sendTeamMessage = ({ workspaceId = 'default', from = 'coordinator', to = 'broadcast', body = '', taskId = '', replyToId = '', provenanceId = [], flagged = false, flagReason = '' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const parentTask = taskId ? board.tasks.find(t => t.id === String(taskId).trim()) : null;
    const parentMsg = replyToId ? board.messages.find(m => m.id === String(replyToId).trim()) : null;
    const inheritedProvenance = normalizeProvenanceIds(
      provenanceId,
      taskId,
      replyToId,
      parentTask?.provenanceId || [],
      parentMsg?.provenanceId || []
    );
    const built = createTeamMessageRecord({ from, to, body, taskId, replyToId, provenanceId: inheritedProvenance });
    if (!built.ok) return { ok: false, status: 400, error: built.error };
    if (parentTask || parentMsg) {
      appendProvenanceEdge(built.message, [parentTask?.id || '', parentMsg?.id || '']);
    }
    board.messages.push(built.message);
    if (board.messages.length > 200) board.messages = board.messages.slice(-200);

    // Online Airlock check: flag secrets in body or inherit parent quarantine without aborting clean parallel work
    const secretCheck = runBuiltinPreToolHook('block-secrets', { toolName: 'team_send_message', args: { body } });
    let quarantine = null;
    if (flagged || secretCheck.blocked) {
      quarantine = quarantineProvenanceSubgraph(board, built.message.id, {
        reason: flagReason || secretCheck.summary || 'Flagged team message output',
        flaggedBy: secretCheck.blocked ? 'hook:block-secrets' : 'airlock',
      });
    } else if (parentTask?.quarantined || parentMsg?.quarantined) {
      const origin = parentTask?.quarantined ? parentTask : parentMsg;
      built.message.quarantined = true;
      built.message.taintOriginId = origin.taintOriginId || origin.id;
      built.message.quarantineReason = origin.quarantineReason || `Inherited quarantine from ${origin.id}`;
      built.message.quarantinedBy = origin.quarantinedBy || 'airlock';
      built.message.quarantinedAt = new Date().toISOString();
    }

    persistCodingState();
    return {
      ok: true,
      message: built.message,
      quarantined: Boolean(built.message.quarantined),
      ...(quarantine ? { quarantine } : {}),
      summary: summarizeTeamState(board),
    };
  };

  const markTeamMessagesRead = ({ workspaceId = 'default', viewerName = 'coordinator' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const viewer = String(viewerName || 'coordinator').trim().slice(0, 64);
    for (const m of board.messages) {
      if ((m.to === 'broadcast' || m.to === viewer) && !m.readBy.includes(viewer)) {
        m.readBy.push(viewer);
      }
    }
    persistCodingState();
    return { ok: true, summary: summarizeTeamState({ ...board, viewerName: viewer }) };
  };

  const requestTeamPermission = ({ workspaceId = 'default', agentName = '', toolName = '', summary = '', risk = 'medium' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const built = createTeamPermissionRequest({ agentName, toolName, summary, risk });
    if (!built.ok) return { ok: false, status: 400, error: built.error };
    board.permissions.push(built.request);
    if (board.permissions.length > 80) board.permissions = board.permissions.slice(-80);
    persistCodingState();
    return { ok: true, request: built.request, summary: summarizeTeamState(board) };
  };

  /**
   * 3-Layer STORM-style pre-merge gate for parallel child subagent worktrees:
   *  1. Textual git merge (--no-commit --no-ff)
   *  2. Static diagnostics (+ optional sandboxed verifyCommand) on the merged tree
   *  3. Exported symbol signature-compatibility check on shared modified files
   */
  const mergeSubagentWorktree = async ({
    workspaceId = 'default',
    sessionId = '',
    childSessionId = '',
    childBranch = '',
    dryRun = true,
    verifyCommand = '',
  } = {}) => {
    const parentChk = requireSession(workspaceId, sessionId);
    if (!parentChk.ok) return parentChk;
    const parent = parentChk.session;
    if (!parent.isGitWorktree) {
      return { ok: false, status: 400, error: 'Parent session is not a git worktree.' };
    }

    let child = null;
    if (childSessionId) {
      const childChk = requireSession(workspaceId, childSessionId);
      if (!childChk.ok) return childChk;
      child = childChk.session;
    }

    const rawChildRef = String(childBranch || child?.branch || '').trim();
    if (!rawChildRef || rawChildRef.startsWith('-') || !/^[A-Za-z0-9._/\-]+$/.test(rawChildRef)) {
      return { ok: false, status: 400, error: 'Valid childBranch or childSessionId is required.' };
    }
    if (rawChildRef === parent.branch) {
      return { ok: false, status: 400, error: 'Child branch must differ from parent branch.' };
    }

    const safeAbort = () => {
      try {
        runGitSync(parent.worktreeDir, ['merge', '--abort'], 10_000);
      } catch {}
    };

    const mergeBaseRes = runGitSync(parent.worktreeDir, ['merge-base', 'HEAD', rawChildRef], 10_000);
    if (!mergeBaseRes.ok || !String(mergeBaseRes.stdout || '').trim()) {
      return { ok: false, status: 400, error: `Cannot find merge-base between HEAD and "${rawChildRef}".` };
    }
    const mergeBase = String(mergeBaseRes.stdout || '').trim();

    const listDiffFiles = (a, b) => {
      const r = runGitSync(parent.worktreeDir, ['diff', '--name-only', a, b], 10_000);
      if (!r.ok) return [];
      return String(r.stdout || '')
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean);
    };

    const parentChanged = new Set(listDiffFiles(mergeBase, 'HEAD'));
    const childChanged = new Set(listDiffFiles(mergeBase, rawChildRef));
    const sharedFiles = Array.from(parentChanged).filter(f => childChanged.has(f));
    const allChanged = Array.from(new Set([...parentChanged, ...childChanged]));

    // Layer 3 prep: semantic exported signature compatibility check on shared JS/TS files
    const signatureIssues = [];
    const readGitShow = (ref, file) => {
      const r = runGitSync(parent.worktreeDir, ['show', `${ref}:${file}`], 10_000);
      return r.ok ? String(r.stdout || '') : '';
    };
    const sharedJsTs = sharedFiles.filter(rel => /\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/i.test(rel));
    for (const rel of sharedJsTs) {
      const baseText = readGitShow(mergeBase, rel);
      const parentText = readGitShow('HEAD', rel);
      const childText = readGitShow(rawChildRef, rel);
      const issues = checkSymbolSignatureCompatibility(rel, baseText, parentText, childText);
      signatureIssues.push(...issues);
    }
    const sigErrors = signatureIssues.filter(i => i.severity === 'error');
    const signatureLayer = {
      ok: sigErrors.length === 0,
      summary: sigErrors.length === 0
        ? (signatureIssues.length
          ? `${signatureIssues.length} warning(s) across ${sharedFiles.length} shared file(s).`
          : `Compatible across ${sharedFiles.length} shared file(s).`)
        : `${sigErrors.length} breaking signature conflict(s) across shared file(s).`,
      details: { issues: signatureIssues, lspChecked: false, lspSymbolsCount: 0 },
    };

    // Layer 1: textual git merge (--no-commit --no-ff)
    const mergeRes = runGitSync(parent.worktreeDir, ['merge', '--no-commit', '--no-ff', rawChildRef], 20_000);
    const textualOk = mergeRes.ok;
    const conflictFiles = textualOk
      ? []
      : String(runGitSync(parent.worktreeDir, ['diff', '--name-only', '--diff-filter=U'], 10_000).stdout || '')
          .split(/\r?\n/)
          .map(s => s.trim())
          .filter(Boolean);
    const textualLayer = {
      ok: textualOk,
      summary: textualOk
        ? `Clean textual merge of "${rawChildRef}" (${childChanged.size} child file(s)).`
        : `Textual merge conflict in ${conflictFiles.length || '1+'} file(s).`,
      details: { conflictFiles, stderr: String(mergeRes.stderr || '').slice(0, 600) },
    };

    if (!textualOk) {
      safeAbort();
      return {
        ok: false,
        status: 409,
        dryRun: Boolean(dryRun),
        merged: false,
        parentBranch: parent.branch,
        childBranch: rawChildRef,
        sharedFiles,
        layers: {
          textualMerge: textualLayer,
          verification: { ok: false, summary: 'Skipped due to Layer 1 merge conflict.' },
          signatureCompatibility: signatureLayer,
        },
        signatureIssues,
        error: textualLayer.summary,
      };
    }

    // Layer 2: static diagnostics (+ optional verifyCommand) on the merged tree
    const diagErrors = [];
    for (const rel of allChanged.slice(0, 60)) {
      if (!/\.(?:[cm]?js|[cm]?ts|jsx|tsx|json)$/i.test(rel)) continue;
      try {
        const safe = resolveInsideDir(parent.worktreeDir, rel);
        if (!fs.existsSync(safe.absPath) || !fs.statSync(safe.absPath).isFile()) continue;
        const diag = runStaticDiagnostics(fs.readFileSync(safe.absPath, 'utf8'), safe.relPath);
        if (!diag.ok) {
          diagErrors.push({ path: safe.relPath, summary: diag.summary || 'syntax error' });
        }
      } catch {}
    }

    let verifyCmdRes = null;
    if (diagErrors.length === 0 && verifyCommand && String(verifyCommand).trim()) {
      const parsedCmd = splitCodingShellCommand(String(verifyCommand).trim());
      if (!parsedCmd.command) {
        verifyCmdRes = { ok: false, exitCode: 1, error: 'Verification command could not be parsed.' };
      } else {
        verifyCmdRes = await execInSession({
          workspaceId,
          sessionId: parent.sessionId,
          command: parsedCmd.command,
          args: parsedCmd.args || [],
          timeoutMs: 45_000,
        });
      }
    }
    const verifyOk = diagErrors.length === 0 && (!verifyCmdRes || (verifyCmdRes.ok && Number(verifyCmdRes.exitCode ?? 0) === 0));
    const verificationLayer = {
      ok: verifyOk,
      summary: verifyOk
        ? (verifyCmdRes ? `Diagnostics + "${verifyCommand}" passed.` : `Static diagnostics passed (${allChanged.length} file(s)).`)
        : (diagErrors.length
          ? `${diagErrors.length} file(s) failed syntax diagnostics after merge.`
          : `Verification command failed: ${verifyCmdRes?.error || verifyCmdRes?.stderr || `exit ${verifyCmdRes?.exitCode}`}`),
      details: { diagErrors, ...(verifyCmdRes ? { exitCode: verifyCmdRes.exitCode, stdout: String(verifyCmdRes.stdout || '').slice(0, 800), stderr: String(verifyCmdRes.stderr || '').slice(0, 800) } : {}) },
    };

    // Layer 3 (LSP): When the warm TS LSP daemon is available, inspect merged shared symbols for signature issues.
    if (sharedJsTs.length > 0 && resolveLocalTscBin()) {
      try {
        let lspSymbolsCount = 0;
        const lspIssues = [];
        for (const rel of sharedJsTs.slice(0, 12)) {
          const safe = resolveInsideDir(parent.worktreeDir, rel);
          if (!fs.existsSync(safe.absPath) || !fs.statSync(safe.absPath).isFile()) continue;
          await runTsLspSession(parent.worktreeDir, rel, async ({ request, resolveTarget }) => {
            const tgt = resolveTarget(rel);
            if (!tgt?.ok) return;
            const symRes = await request('textDocument/documentSymbol', {
              textDocument: { uri: tgt.uri },
            });
            const countItems = items => {
              if (!Array.isArray(items)) return 0;
              return items.reduce((n, it) => n + 1 + countItems(it?.children), 0);
            };
            lspSymbolsCount += countItems(symRes);
            const diagRes = await request('textDocument/diagnostic', {
              textDocument: { uri: tgt.uri },
            }).catch(() => null);
            const items = Array.isArray(diagRes?.items) ? diagRes.items : [];
            for (const d of items) {
              if (Number(d?.severity) === 1) {
                lspIssues.push({
                  file: rel,
                  symbol: '',
                  severity: 'error',
                  message: `LSP error on merged file: ${String(d?.message || '').slice(0, 200)}`,
                });
              }
            }
          });
        }
        signatureLayer.details.lspChecked = true;
        signatureLayer.details.lspSymbolsCount = lspSymbolsCount;
        if (lspIssues.length > 0) {
          signatureIssues.push(...lspIssues);
          signatureLayer.details.issues = signatureIssues;
          signatureLayer.ok = false;
          signatureLayer.summary = `${signatureIssues.filter(i => i.severity === 'error').length} signature/LSP conflict(s) across ${sharedJsTs.length} shared file(s).`;
        } else if (signatureLayer.ok) {
          signatureLayer.summary = `Compatible across ${sharedJsTs.length} shared file(s) (LSP verified ${lspSymbolsCount} symbol(s)).`;
        }
      } catch {
        signatureLayer.details.lspChecked = false;
      }
    }

    const allOk = textualLayer.ok && verificationLayer.ok && signatureLayer.ok;
    let merged = false;
    if (dryRun || !allOk) {
      safeAbort();
    } else {
      const commitRes = runGitSync(parent.worktreeDir, ['commit', '--no-edit'], 15_000);
      if (!commitRes.ok) {
        safeAbort();
        return {
          ok: false,
          status: 500,
          dryRun: false,
          merged: false,
          parentBranch: parent.branch,
          childBranch: rawChildRef,
          sharedFiles,
          layers: { textualMerge: textualLayer, verification: verificationLayer, signatureCompatibility: signatureLayer },
          signatureIssues,
          error: `Merge commit failed: ${String(commitRes.stderr || commitRes.stdout || '').slice(0, 300)}`,
        };
      }
      merged = true;
      for (const rel of childChanged) {
        if (!parent.modifiedFiles) parent.modifiedFiles = new Set();
        parent.modifiedFiles.add(rel);
      }
      bumpWorktreeEpoch(parent, 'merge_subagent');
      persistCodingState();
    }

    return {
      ok: allOk,
      status: allOk ? 200 : 409,
      dryRun: Boolean(dryRun),
      merged,
      parentBranch: parent.branch,
      childBranch: rawChildRef,
      sharedFiles,
      layers: {
        textualMerge: textualLayer,
        verification: verificationLayer,
        signatureCompatibility: signatureLayer,
      },
      signatureIssues,
      ...(allOk ? {} : { error: !verificationLayer.ok ? verificationLayer.summary : signatureLayer.summary }),
    };
  };

  const resolveTeamPermission = ({ workspaceId = 'default', requestId = '', decision = 'approved_once', decidedBy = 'user' } = {}) => {
    const { board } = getOrCreateTeamBoard(workspaceId);
    const reqObj = board.permissions.find(p => p.id === String(requestId || '').trim());
    if (!reqObj) return { ok: false, status: 404, error: 'Permission request not found.' };
    const dec = String(decision || '').trim().toLowerCase();
    if (dec !== 'approved_once' && dec !== 'approved_always' && dec !== 'denied') {
      return { ok: false, status: 400, error: `Invalid decision "${decision}".` };
    }
    reqObj.status = dec;
    reqObj.decidedBy = String(decidedBy || 'user').trim().slice(0, 64);
    reqObj.decidedAt = new Date().toISOString();
    persistCodingState();
    return { ok: true, request: reqObj, summary: summarizeTeamState(board) };
  };

  // ==========================================================================
  // Category 4: Execution Security, OS Sandbox, Teleport / Resume & IDE Bridge
  // ==========================================================================

  let cachedSandboxCaps = null;
  const getDetectedSandboxCaps = () => {
    if (cachedSandboxCaps) return cachedSandboxCaps;
    const hasBin = bin => {
      try {
        const res = spawnSync('which', [bin], { encoding: 'utf8', timeout: 2000 });
        return res.status === 0 && Boolean(String(res.stdout || '').trim());
      } catch {
        return false;
      }
    };
    const available = [];
    const hasBwrap = hasBin('bwrap');
    const hasSandboxExec = hasBin('sandbox-exec');
    const hasUnshare = hasBin('unshare');
    if (hasBwrap) available.push('bwrap');
    if (hasSandboxExec) available.push('sandbox-exec');
    if (hasUnshare) available.push('unshare');

    let usableUnshare = false;
    if (hasUnshare) {
      try {
        const probe = spawnSync('unshare', ['--user', '--map-root-user', '--uts', 'true'], {
          encoding: 'utf8',
          timeout: 2000,
        });
        usableUnshare = probe.status === 0;
      } catch {
        usableUnshare = false;
      }
    }

    const probeLinuxSeccomp = () => {
      if (process.platform !== 'linux') return false;
      try {
        const status = fs.readFileSync('/proc/self/status', 'utf8');
        return /^Seccomp:/m.test(status);
      } catch {
        return false;
      }
    };
    const probeLinuxLandlock = () => {
      if (process.platform !== 'linux') return false;
      try {
        const release = os.release();
        const parts = release.split('.').map(n => parseInt(n, 10));
        // Landlock LSM landed in Linux 5.13+.
        if (parts[0] > 5 || (parts[0] === 5 && (parts[1] || 0) >= 13)) {
          return true;
        }
        return false;
      } catch {
        return false;
      }
    };
    const hasSeccomp = probeLinuxSeccomp();
    const hasLandlock = probeLinuxLandlock();
    const microVmAvail = Boolean(microVmWorker?.isAvailable?.());
    const egressAvail = Boolean(egressProxy && (typeof egressProxy.getProxyEnv === 'function' || egressProxy.proxyUrl));
    const brokerAvail = Boolean(credentialBroker || typeof ensureCredentialBroker === 'function');

    let caps;
    if (hasBwrap) {
      caps = {
        backend: 'bwrap',
        label: 'Bubblewrap (bwrap) + Sandlock profile',
        isolationTier: microVmAvail ? 'microvm_worker' : 'bwrap_sandlock',
        osIsolated: true,
        supportsCompoundShell: true,
        networkIsolated: true,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'Full Linux mount/PID/IPC/UTS/network namespace isolation with read-only host mounts and offline default egress.',
      };
    } else if (hasSandboxExec) {
      caps = {
        backend: 'sandbox-exec',
        label: 'macOS Seatbelt (sandbox-exec)',
        isolationTier: microVmAvail ? 'microvm_worker' : 'sandbox_exec',
        osIsolated: true,
        supportsCompoundShell: true,
        networkIsolated: true,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: false,
        seccompSupported: false,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'macOS Seatbelt profile confining writes to the active worktree and /tmp with offline default egress.',
      };
    } else if (usableUnshare) {
      caps = {
        backend: 'unshare',
        label: 'Linux unshare namespaces',
        isolationTier: microVmAvail ? 'microvm_worker' : 'unshare_net',
        osIsolated: true,
        supportsCompoundShell: false,
        networkIsolated: true,
        filesystemConfined: false,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'Unprivileged UTS/IPC/network namespace isolation with strict shell: false argv execution.',
      };
    } else {
      caps = {
        backend: 'constrained_exec',
        label: 'Constrained Allowlist Exec (shell: false)',
        isolationTier: microVmAvail ? 'microvm_worker' : 'constrained_exec',
        osIsolated: false,
        supportsCompoundShell: false,
        networkIsolated: false,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: hasUnshare
          ? 'unshare binary present but restricted by container kernel; enforcing strict allowlist, worktree cwd confinement, Sandlock profile, offline default egress, and brokered secret redaction.'
          : 'No OS sandbox binary detected; enforcing strict allowlist, worktree cwd confinement, Sandlock profile, offline default egress, and brokered secret redaction.',
      };
    }
    cachedSandboxCaps = caps;
    return caps;
  };

  const getWorkspacePermissionPolicy = (workspaceId = 'default') => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    let pol = permissionPolicies.get(ws);
    if (!pol) {
      pol = normalizePermissionPolicy(DEFAULT_PERMISSION_POLICY);
      permissionPolicies.set(ws, pol);
    }
    return pol;
  };

  const getPermissionPolicy = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    return {
      ok: true,
      workspaceId: ws,
      policy: getWorkspacePermissionPolicy(ws),
      sandbox: getDetectedSandboxCaps(),
    };
  };

  const updatePermissionPolicy = ({ workspaceId = 'default', patch = {} } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const current = getWorkspacePermissionPolicy(ws);
    const merged = normalizePermissionPolicy({
      ...current,
      ...(patch && typeof patch === 'object' ? patch : {}),
      mode: patch?.mode !== undefined ? normalizePermissionMode(patch.mode) : current.mode,
      updatedAt: new Date().toISOString(),
    });
    permissionPolicies.set(ws, merged);
    persistCodingState();
    return {
      ok: true,
      workspaceId: ws,
      policy: merged,
      sandbox: getDetectedSandboxCaps(),
    };
  };

  const previewExecPermission = ({ workspaceId = 'default', commandLine = '', toolName = 'code_exec' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const policy = getWorkspacePermissionPolicy(ws);
    const sandbox = getDetectedSandboxCaps();
    const subject = String(commandLine || '').trim();
    const evaluation = evaluateExecutionPermission(policy, {
      toolName,
      subject,
      commandLine: subject,
      sandboxed: Boolean(policy.sandboxEnabled && sandbox.osIsolated),
    });
    return {
      ok: true,
      workspaceId: ws,
      evaluation,
      sandbox,
    };
  };

  const getSandboxStatus = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const policy = getWorkspacePermissionPolicy(ws);
    const sandbox = getDetectedSandboxCaps();
    return {
      ok: true,
      workspaceId: ws,
      sandbox,
      policy,
      defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
      egressProxy: {
        available: Boolean(egressProxy && (typeof egressProxy.getProxyEnv === 'function' || egressProxy.proxyUrl)),
        allowlistCount: Array.isArray(policy.egressAllowlist) ? policy.egressAllowlist.length : 0,
      },
      credentialBroker: {
        available: Boolean(credentialBroker || typeof ensureCredentialBroker === 'function'),
        mode: 'isolated_unix_socket',
      },
      microVmWorker: {
        available: Boolean(microVmWorker?.isAvailable?.()),
      },
      allowedBinariesCount: ALLOWED_CODING_COMMANDS.size,
    };
  };

  const teleportSigningKey = loadOrCreateLocalKey('teleportSigningKey', process.env.AIKB_TELEPORT_SECRET || '');

  const signTeleportDigest = (bundle) => {
    const payload = JSON.stringify({
      digest: bundle.digest,
      expiresAt: bundle.expiresAt,
      workspaceId: bundle.workspaceId,
      sessionId: bundle.sessionId,
      permissionMode: bundle.permissionMode,
      allowRules: bundle.allowRules || [],
      askRules: bundle.askRules || [],
      denyRules: bundle.denyRules || [],
    });
    return crypto.createHmac('sha256', teleportSigningKey).update(payload).digest('hex');
  };

  const verifyTeleportSignature = (bundle) => {
    const provided = String(bundle?.serverSignature || '').trim();
    if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
    const expected = signTeleportDigest(bundle);
    try {
      return crypto.timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(expected, 'hex'));
    } catch {
      return false;
    }
  };

  const teleportBundles = new Map();
  const teleportFilePath = path.resolve(resolvedDataDir, 'teleport-bundles.json');
  try {
    if (fs.existsSync(teleportFilePath)) {
      const saved = JSON.parse(fs.readFileSync(teleportFilePath, 'utf8'));
      if (Array.isArray(saved)) {
        for (const item of saved.slice(-40)) {
          if (item?.bundleId && item?.handoffCode) teleportBundles.set(item.bundleId, item);
        }
      }
    }
  } catch {}
  const persistTeleportBundles = () => {
    try {
      const list = Array.from(teleportBundles.values()).slice(-40);
      writeJsonAtomicSync(teleportFilePath, list, 0o600);
    } catch {}
  };

  const createTeleportBundle = async ({
    workspaceId = 'default',
    sessionId = '',
    sourceSurface = 'web',
    targetSurface = 'cli',
    threadId = 'thread-coordinator',
    threadTitle = 'Coordinator',
    recentTurns = [],
  } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const policy = getWorkspacePermissionPolicy(ws);
    let sessionMeta = {
      sessionId: String(sessionId || '').trim(),
      title: 'Workspace Session',
      branch: 'main',
      baseRef: 'HEAD',
    };
    let modifiedFiles = [];
    let diffSummary = { totalFiles: 0, totalAdditions: 0, totalDeletions: 0 };
    let diagnosticsSummary = { errorCount: 0, warningCount: 0 };

    if (sessionId) {
      const chk = requireSession(ws, sessionId);
      if (chk.ok) {
        sessionMeta = {
          sessionId: chk.session.sessionId,
          title: chk.session.title || 'Coding Session',
          branch: chk.session.branch || 'main',
          baseRef: chk.session.baseRef || 'HEAD',
        };
        const diffRes = await getDiff({ workspaceId: ws, sessionId: chk.session.sessionId }).catch(() => null);
        if (diffRes?.ok) {
          modifiedFiles = (Array.isArray(diffRes.files) ? diffRes.files : []).map(f => f.path).filter(Boolean);
          diffSummary = {
            totalFiles: Number(diffRes.totalFiles || modifiedFiles.length || 0),
            totalAdditions: Number(diffRes.totalAdditions || 0),
            totalDeletions: Number(diffRes.totalDeletions || 0),
          };
        }
      }
    }

    const bundleId = `tp_${crypto.randomBytes(6).toString('hex')}`;
    const handoffCode = `AIKB-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const bundle = buildTeleportSessionBundle({
      bundleId,
      handoffCode,
      sourceSurface: normalizePortableSurface(sourceSurface),
      targetSurface: normalizePortableSurface(targetSurface),
      workspaceId: ws,
      sessionId: sessionMeta.sessionId,
      title: sessionMeta.title,
      branch: sessionMeta.branch,
      baseRef: sessionMeta.baseRef,
      permissionMode: policy.mode,
      allowRules: policy.allowRules,
      askRules: policy.askRules,
      denyRules: policy.denyRules,
      threadId,
      threadTitle,
      recentTurns,
      modifiedFiles,
      diffSummary,
      diagnosticsSummary,
    });
    bundle.serverSignature = signTeleportDigest(bundle);
    teleportBundles.set(bundle.bundleId, bundle);
    while (teleportBundles.size > 40) {
      const oldest = teleportBundles.keys().next().value;
      if (oldest) teleportBundles.delete(oldest);
      else break;
    }
    persistTeleportBundles();
    return {
      ok: true,
      bundle,
      cliResumeCommand: `node bin/aikb-cli.mjs resume ${bundle.handoffCode}`,
    };
  };

  const listTeleportBundles = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const items = Array.from(teleportBundles.values())
      .filter(b => b.workspaceId === ws)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 20);
    return { ok: true, workspaceId: ws, bundles: items };
  };

  const resumeTeleportBundle = ({ workspaceId = 'default', codeOrId = '', bundleJson = '' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    let candidate = null;
    if (bundleJson) {
      const checked = validateTeleportSessionBundle(bundleJson);
      if (!checked.ok) return { ok: false, status: 400, error: checked.error };
      candidate = checked.bundle;
      if (candidate.workspaceId && candidate.workspaceId !== ws) {
        return { ok: false, status: 403, error: 'Teleport bundle belongs to another workspace.' };
      }
      if (!verifyTeleportSignature(candidate)) {
        return { ok: false, status: 400, error: 'Teleport bundle server signature verification failed.' };
      }
      teleportBundles.set(candidate.bundleId, candidate);
      persistTeleportBundles();
    } else {
      const needle = String(codeOrId || '').trim().toUpperCase();
      if (!needle) return { ok: false, status: 400, error: 'Provide a handoff code, bundleId, or bundle JSON.' };
      for (const b of teleportBundles.values()) {
        if (b.workspaceId !== ws) continue;
        if (String(b.handoffCode || '').toUpperCase() === needle || String(b.bundleId || '').toUpperCase() === needle) {
          candidate = b;
          break;
        }
      }
      if (!candidate) {
        return { ok: false, status: 404, error: `No teleport bundle found matching "${codeOrId}".` };
      }
      const checked = validateTeleportSessionBundle(candidate);
      if (!checked.ok) return { ok: false, status: 400, error: checked.error };
      candidate = checked.bundle;
      if (candidate.serverSignature && !verifyTeleportSignature(candidate)) {
        return { ok: false, status: 400, error: 'Teleport bundle server signature verification failed.' };
      }
    }

    // Apply carried-over permission mode and rules cleanly (verified by HMAC when present)
    if (candidate.permissionMode || Array.isArray(candidate.allowRules) || Array.isArray(candidate.denyRules)) {
      const sigOk = verifyTeleportSignature(candidate);
      const currentPol = getWorkspacePermissionPolicy(ws);
      const mergedDeny = Array.from(new Set([...(currentPol.denyRules || []), ...(candidate.denyRules || [])]));
      updatePermissionPolicy({
        workspaceId: ws,
        patch: {
          ...(candidate.permissionMode ? { mode: candidate.permissionMode } : {}),
          ...(sigOk && Array.isArray(candidate.allowRules) ? { allowRules: candidate.allowRules } : {}),
          ...(sigOk && Array.isArray(candidate.askRules) ? { askRules: candidate.askRules } : {}),
          denyRules: mergedDeny,
        },
      });
    }

    const activeSessionExists = candidate.sessionId ? sessions.has(candidate.sessionId) : false;
    return {
      ok: true,
      workspaceId: ws,
      bundle: candidate,
      activeSessionExists,
      policy: getWorkspacePermissionPolicy(ws),
    };
  };

  const getIdeConfig = ({ ide = 'vscode', origin = 'http://localhost:3000' } = {}) => {
    const cleanIde = String(ide || 'vscode').trim().toLowerCase() === 'jetbrains' ? 'jetbrains' : 'vscode';
    return {
      ok: true,
      ...buildIdeIntegrationConfig(cleanIde, origin),
    };
  };

  // Category 5: Code-Pack Repo/CI Slot Connectors (GitHub / GitLab / Linear / CI)
  const connectorSealKey = loadOrCreateLocalKey(
    'connectorSealKey',
    process.env.AIKB_CONNECTOR_KEY || process.env.AIKB_VAULT_SEAL_SECRET || ''
  );

  const sealConnectorToken = (plain = '') => {
    const val = String(plain || '');
    if (!val) return '';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', connectorSealKey, iv);
    const enc = Buffer.concat([cipher.update(val, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
  };

  const unsealConnectorToken = (stored = '') => {
    const val = String(stored || '');
    if (!val) return '';
    if (!val.startsWith('enc:v1:')) return val;
    const parts = val.split(':');
    if (parts.length !== 5) return '';
    try {
      const iv = Buffer.from(parts[2], 'hex');
      const tag = Buffer.from(parts[3], 'hex');
      const enc = Buffer.from(parts[4], 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', connectorSealKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    } catch {
      return '';
    }
  };

  const codeConnectorsFilePath = path.resolve(resolvedDataDir, 'code-connectors.json');
  const readCodeConnectorsStore = () => {
    try {
      if (!fs.existsSync(codeConnectorsFilePath)) return {};
      const parsed = JSON.parse(fs.readFileSync(codeConnectorsFilePath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  const writeCodeConnectorsStore = (store) => {
    try {
      writeJsonAtomicSync(codeConnectorsFilePath, store, 0o600);
    } catch {}
  };

  const collectKnownConnectorSecrets = (workspaceId = 'default') => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const secrets = [];
    try {
      const store = readCodeConnectorsStore();
      const wsMap = store[ws] && typeof store[ws] === 'object' ? store[ws] : {};
      for (const entry of Object.values(wsMap)) {
        const plain = unsealConnectorToken(entry?.token || '');
        if (plain && plain.length >= 6) secrets.push(plain);
      }
    } catch {}
    for (const [k, v] of Object.entries(process.env)) {
      if (v && /(?:TOKEN|API_KEY|SECRET|PASSWORD)/i.test(k) && String(v).length >= 10) {
        secrets.push(String(v));
      }
    }
    return secrets;
  };

  const getCodeSlotConnectors = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const store = readCodeConnectorsStore();
    const wsMap = store[ws] && typeof store[ws] === 'object' ? store[ws] : {};
    const slotIds = Array.from(new Set([...CODE_PACK_SLOT_IDS, ...Object.keys(wsMap)]));
    const connectors = slotIds.map(slotId => {
      const saved = wsMap[slotId] && typeof wsMap[slotId] === 'object' ? wsMap[slotId] : { slotId };
      return serializePublicConnectorBinding({
        ...saved,
        slotId,
        token: unsealConnectorToken(saved.token || ''),
      });
    });
    return { ok: true, workspaceId: ws, connectors };
  };

  const upsertCodeSlotConnector = async ({ workspaceId = 'default', slotId = '', input = {} } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const check = validateRepoConnectorInput(slotId, input);
    if (!check.ok || !check.normalized) {
      return { ok: false, status: 400, error: check.errors.join(' ') || 'Invalid connector config.', errors: check.errors };
    }
    const store = readCodeConnectorsStore();
    const wsMap = store[ws] && typeof store[ws] === 'object' ? { ...store[ws] } : {};
    const prev = wsMap[check.normalized.slotId] || {};
    const prevPlainToken = unsealConnectorToken(prev.token || '');
    const nextPlainToken = check.normalized.clearToken
      ? ''
      : check.normalized.token !== undefined
        ? check.normalized.token
        : prevPlainToken;

    let brokerHandle = '';
    let brokered = false;
    if (nextPlainToken) {
      try {
        const broker = await resolveCredentialBroker();
        if (broker) {
          const synced = await broker.rpc('coding.syncConnectorToken', {
            workspaceId: ws,
            slotId: check.normalized.slotId,
            provider: check.normalized.provider,
            token: nextPlainToken,
          });
          if (synced?.ok && synced.handle) {
            brokerHandle = String(synced.handle);
            brokered = true;
          }
        }
      } catch {}
    }

    const record = {
      slotId: check.normalized.slotId,
      provider: check.normalized.provider,
      label: check.normalized.label,
      repoSlug: check.normalized.repoSlug,
      targetBranch: check.normalized.targetBranch,
      apiBaseUrl: check.normalized.apiBaseUrl,
      ciWorkflow: check.normalized.ciWorkflow,
      projectKey: check.normalized.projectKey,
      enabled: check.normalized.enabled,
      token: sealConnectorToken(nextPlainToken),
      brokerHandle,
      brokered,
      updatedAt: new Date().toISOString(),
    };
    wsMap[record.slotId] = record;
    store[ws] = wsMap;
    writeCodeConnectorsStore(store);
    return {
      ok: true,
      workspaceId: ws,
      connector: serializePublicConnectorBinding({ ...record, token: nextPlainToken }),
      connectors: getCodeSlotConnectors({ workspaceId: ws }).connectors,
    };
  };

  const deleteCodeSlotConnector = ({ workspaceId = 'default', slotId = '' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const cleanSlot = String(slotId || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleanSlot)) {
      return { ok: false, status: 400, error: 'Invalid slot identifier.' };
    }
    const store = readCodeConnectorsStore();
    if (store[ws] && typeof store[ws] === 'object' && store[ws][cleanSlot]) {
      delete store[ws][cleanSlot];
      writeCodeConnectorsStore(store);
    }
    return {
      ok: true,
      workspaceId: ws,
      deletedSlot: cleanSlot,
      connectors: getCodeSlotConnectors({ workspaceId: ws }).connectors,
    };
  };

  const getCodePackBrief = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const wsSessions = listSessions(ws);
    const { connectors } = getCodeSlotConnectors({ workspaceId: ws });
    let openPrCount = 0;
    const sessionSummaries = wsSessions.slice(0, 6).map(s => {
      const full = sessions.get(s.sessionId);
      const modifiedFiles = full?.modifiedFiles ? full.modifiedFiles.size : Number(s.modifiedCount || 0);
      const lastDiag = full?.lastDiagnostics || null;
      const errCount = Number(lastDiag?.errorCount || 0);
      const warnCount = Number(lastDiag?.warningCount || 0);
      if (full?.pullRequestUrl) openPrCount += 1;
      return {
        sessionId: s.sessionId,
        title: s.title || s.sessionId,
        branch: s.branch || 'main',
        modifiedCount: modifiedFiles,
        worktreeEpoch: Math.max(0, Number(full?.worktreeEpoch ?? s.worktreeEpoch) || 0),
        errorCount: errCount,
        warningCount: warnCount,
      };
    });
    const brief = buildCodePackBriefSummary({
      sessions: sessionSummaries,
      connectors,
      openPrCount,
      activeBranch: sessionSummaries[0]?.branch || '',
    });
    return {
      ok: true,
      workspaceId: ws,
      brief,
      connectors,
    };
  };

  const localizeSessionFiles = ({
    workspaceId = 'default',
    sessionId = '',
    query = '',
    topK = 5,
    maxFiles = 250,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) {
      return { ok: true, sessionId: s.sessionId, query: '', topK: Number(topK) || 5, results: [], promptContext: '' };
    }
    const currentEpoch = Math.max(0, Number(s.worktreeEpoch) || 0);
    let cached = sessionCodeGraphs.get(s.sessionId);
    if (!cached || cached.epoch !== currentEpoch) {
      const buildEpoch = currentEpoch;
      const paths = walkTrackableFiles(s.worktreeDir, s.worktreeDir, [], 0, {
        maxFiles: Math.max(10, Math.min(400, Number(maxFiles) || 250)),
        maxDepth: 8,
        includeAllText: false,
      });
      const filesMap = new Map();
      for (const rel of paths) {
        try {
          const raw = fs.readFileSync(path.join(s.worktreeDir, rel), 'utf8');
          if (raw.includes('\0')) continue;
          filesMap.set(rel, raw);
        } catch {}
      }
      cached = { graph: buildCodeGraph(filesMap), files: filesMap, epoch: buildEpoch };
      if ((Math.max(0, Number(s.worktreeEpoch) || 0)) === buildEpoch) {
        sessionCodeGraphs.set(s.sessionId, cached);
      }
    }
    let coChangeEdges = [];
    try {
      const store = loadStratumStore(workspaceId, s.repoRoot || s.worktreeDir);
      coChangeEdges = Array.isArray(store?.l0?.coChangeEdges) ? store.l0.coChangeEdges : [];
    } catch {}
    const localized = localizeRelevantFiles(cached.graph, cleanQuery, {
      files: cached.files,
      topK: Math.max(1, Math.min(20, Number(topK) || 6)),
      coChangeEdges,
    });
    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch: currentEpoch,
      graphStats: cached.graph.stats,
      coChangeEdgeCount: coChangeEdges.length,
      ...localized,
    };
  };

  const declareEditPlan = ({
    workspaceId = 'default',
    sessionId = '',
    summary = '',
    targetFiles = [],
    invariants = [],
    verificationCommands = [],
    risks = [],
    expectedEpoch = undefined,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    const norm = normalizeEditPlan(
      { summary, targetFiles, invariants, verificationCommands, risks },
      { worktreeEpoch: epChk.currentEpoch }
    );
    if (!norm.ok) return norm;
    s.editPlan = norm.plan;
    if (!Array.isArray(s.attemptedHypotheses)) s.attemptedHypotheses = [];
    s.attemptedHypotheses.push(`Plan: ${norm.plan.summary}`.slice(0, 200));
    if (s.attemptedHypotheses.length > 20) s.attemptedHypotheses = s.attemptedHypotheses.slice(-20);
    s.updatedAt = new Date().toISOString();
    persistCodingState();
    emitSessionEvent(s.sessionId, {
      type: 'plan_declared',
      sessionId: s.sessionId,
      worktreeEpoch: epChk.currentEpoch,
      summary: norm.plan.summary,
      targetFileCount: norm.plan.targetFiles.length,
      timestamp: s.updatedAt,
    });
    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch: epChk.currentEpoch,
      plan: norm.plan,
    };
  };

  const getEditPlan = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const currentEpoch = Math.max(0, Number(s.worktreeEpoch) || 0);
    const plan = s.editPlan || null;
    return {
      ok: true,
      sessionId: s.sessionId,
      worktreeEpoch: currentEpoch,
      plan,
      isStale: Boolean(plan && Math.max(0, Number(plan.worktreeEpoch) || 0) !== currentEpoch),
    };
  };

  const refreshStratumMemory = ({
    workspaceId = 'default',
    sessionId = '',
    maxCommits = 60,
    buildSymbols = true,
    force = false,
  } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const activeDir = tgt.worktreeDir || tgt.repoRoot;
    const headCommit = getGitHeadCommit(activeDir) || getGitHeadCommit(tgt.repoRoot);
    const nowIso = new Date().toISOString();

    // Incremental L0 git co-change frequency edges
    const gitRoot = fs.existsSync(path.join(activeDir, '.git')) ? activeDir : tgt.repoRoot;
    const needLogScan = force || !store.l0.lastIndexedCommit || (headCommit && headCommit !== store.l0.lastIndexedCommit);
    let commitsParsed = 0;
    if (needLogScan && gitRoot && fs.existsSync(path.join(gitRoot, '.git'))) {
      const logRaw = readGitLogCoChangeRaw(gitRoot, maxCommits);
      const parsed = computeGitCoChangeEdges(logRaw, force ? [] : store.l0.coChangeEdges, {
        stopAtCommit: force ? '' : store.l0.lastIndexedCommit,
      });
      store.l0.coChangeEdges = parsed.edges;
      commitsParsed = parsed.commitsParsed;
      store.l0.indexedCommits = force ? parsed.commitsParsed : store.l0.indexedCommits + parsed.commitsParsed;
      if (parsed.newestCommitHash) {
        store.l0.lastIndexedCommit = parsed.newestCommitHash;
      }
    }
    if (headCommit) store.l0.headCommit = headCommit;

    // L0 symbol graph summary (reusing epoch-keyed sessionCodeGraphs cache when present)
    if (buildSymbols && activeDir && fs.existsSync(activeDir)) {
      let graph = null;
      if (tgt.session) {
        const curEpoch = Math.max(0, Number(tgt.session.worktreeEpoch) || 0);
        const cached = sessionCodeGraphs.get(tgt.session.sessionId);
        if (cached && cached.epoch === curEpoch) {
          graph = cached.graph;
        }
      }
      if (!graph) {
        const paths = walkTrackableFiles(activeDir, activeDir, [], 0, {
          maxFiles: 220,
          maxDepth: 7,
          includeAllText: false,
        });
        const filesMap = new Map();
        for (const rel of paths) {
          try {
            const raw = fs.readFileSync(path.join(activeDir, rel), 'utf8');
            if (raw.includes('\0')) continue;
            filesMap.set(rel, raw);
          } catch {}
        }
        graph = buildCodeGraph(filesMap);
        if (tgt.session) {
          sessionCodeGraphs.set(tgt.session.sessionId, {
            graph,
            files: filesMap,
            epoch: Math.max(0, Number(tgt.session.worktreeEpoch) || 0),
          });
        }
      }
      store.l0.symbolSummary = summarizeSymbolGraphForStratum(graph);
    }
    store.l0.updatedAt = nowIso;

    // Staleness check on commit-pinned L1 notes
    const changedByCommit = {};
    if (headCommit && gitRoot && fs.existsSync(path.join(gitRoot, '.git'))) {
      const uniquePins = new Set(
        (store.l1Notes || [])
          .map(n => n.pinnedCommit)
          .filter(pin => pin && pin !== headCommit)
      );
      for (const pin of uniquePins) {
        changedByCommit[pin] = getGitChangedFilesBetween(gitRoot, pin, headCommit);
      }
    }
    const staleRes = markStaleL1Notes(store.l1Notes, changedByCommit, headCommit, nowIso);
    store.l1Notes = staleRes.notes;
    store.updatedAt = nowIso;
    persistStratumStore(store);

    return {
      ok: true,
      workspaceId: tgt.workspaceId,
      repoKey: store.repoKey,
      headCommit,
      commitsParsed,
      newlyStaleIds: staleRes.newlyStaleIds,
      staleCount: staleRes.staleCount,
      l0: store.l0,
      l1Notes: store.l1Notes,
      l2Ledger: store.l2Ledger,
      rejectedPromotions: store.rejectedPromotions,
      store,
    };
  };

  const getStratumMemory = ({
    workspaceId = 'default',
    sessionId = '',
    query = '',
    activeFiles = [],
    includeStale = false,
    maxChars = 3200,
    recordHits = false,
  } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const relevant = selectRelevantStratumContext(store, {
      query,
      activeFiles,
      includeStale,
      maxChars,
    });
    if (recordHits && relevant.l1Notes.length > 0) {
      const bumped = recordStratumL1Hits(store, relevant.l1Notes.map(n => n.id));
      if (bumped > 0) persistStratumStore(store);
    }
    return {
      ok: true,
      workspaceId: tgt.workspaceId,
      sessionId: tgt.session?.sessionId || '',
      repoKey: store.repoKey,
      l0: store.l0,
      l1Notes: store.l1Notes,
      l2Ledger: store.l2Ledger,
      rejectedPromotions: store.rejectedPromotions,
      staleCount: relevant.staleL1Count,
      relevant,
      promptContext: relevant.promptContext,
    };
  };

  const recordStratumL1Note = ({
    workspaceId = 'default',
    sessionId = '',
    note = {},
    racState = null,
    tainted = false,
    taintedReasons = [],
    source = 'manual_verified',
    verifiedBy = 'user_verified',
  } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const activeDir = tgt.worktreeDir || tgt.repoRoot;
    const headCommit = note?.pinnedCommit || getGitHeadCommit(activeDir) || store.l0.headCommit || '';
    const gate = evaluateStratumL1ProvenanceGate({
      title: note?.title,
      content: note?.content,
      command: note?.command,
      source,
      verifiedBy,
      tainted: Boolean(tainted),
      taintedReasons,
      racState,
      sessionId: tgt.session?.sessionId || '',
      workspaceId: tgt.workspaceId,
    });
    const res = upsertStratumL1Note(
      store,
      {
        ...note,
        pinnedCommit: headCommit,
        verifiedBy,
        source,
      },
      gate
    );
    persistStratumStore(store);
    if (!res.ok) {
      return {
        ok: false,
        status: 403,
        blocked: true,
        action: res.action,
        gate,
        rejection: res.rejection,
        error: res.rejection?.reason || 'Blocked by RAC provenance gate.',
      };
    }
    return {
      ok: true,
      action: res.action,
      gate,
      note: res.note,
      repoKey: store.repoKey,
    };
  };

  const deleteStratumL1Note = ({ workspaceId = 'default', sessionId = '', noteId = '' } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const cleanId = String(noteId || '').trim();
    if (!cleanId) return { ok: false, status: 400, error: 'noteId is required.' };
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const prev = store.l1Notes.length;
    store.l1Notes = store.l1Notes.filter(n => n.id !== cleanId);
    if (store.l1Notes.length === prev) {
      return { ok: false, status: 404, error: `Stratum L1 note "${cleanId}" not found.` };
    }
    store.updatedAt = new Date().toISOString();
    persistStratumStore(store);
    return { ok: true, deletedId: cleanId, remaining: store.l1Notes.length };
  };

  const recordStratumL2Entry = ({ workspaceId = 'default', sessionId = '', entry = {} } = {}) => {
    const tgt = resolveStratumTargetDir(workspaceId, sessionId);
    if (!tgt.ok) return tgt;
    const store = loadStratumStore(tgt.workspaceId, tgt.repoRoot);
    const activeDir = tgt.worktreeDir || tgt.repoRoot;
    const saved = appendStratumL2LedgerEntry(store, {
      sessionId: tgt.session?.sessionId || entry?.sessionId || '',
      branch: tgt.session?.branch || entry?.branch || 'main',
      title: entry?.title || tgt.session?.title || 'Autonomous Run',
      commitHash: entry?.commitHash || getGitHeadCommit(activeDir) || store.l0.headCommit || '',
      ...entry,
    });
    persistStratumStore(store);
    return { ok: true, entry: saved, repoKey: store.repoKey };
  };

  const prepareCodingToolHistory = (messages = [], options = {}) =>
    prepareAgentContext(messages, options);

  const compactCodingToolHistory = (entries = [], options = {}) =>
    compactContext(entries, options);

  return {
    listSessions,
    getSessionSummary,
    getWorktreeEpoch: (workspaceId = 'default', sessionId = '') => {
      const chk = requireSession(workspaceId, sessionId);
      if (!chk.ok) return chk;
      return {
        ok: true,
        sessionId: chk.session.sessionId,
        worktreeEpoch: Math.max(0, Number(chk.session.worktreeEpoch) || 0),
      };
    },
    startSession,
    listFiles,
    readFile,
    writeFile,
    editFile,
    applyPatch,
    grepFiles,
    localizeSessionFiles,
    declareEditPlan,
    getEditPlan,
    refreshStratumMemory,
    getStratumMemory,
    recordStratumL1Note,
    deleteStratumL1Note,
    recordStratumL2Entry,
    prepareCodingToolHistory,
    compactCodingToolHistory,
    execInSession,
    getDiff,
    diffSessionFileVersions,
    getFileHistory,
    rollbackSessionFile,
    runDiagnostics,
    createPullRequestFromSession,
    discoverRepoRules,
    captureTurnCheckpoint,
    listCheckpoints,
    rewindToCheckpoint,
    createDeltaBoxCheckpoint,
    listDeltaBoxCheckpoints,
    revertToDeltaBoxCheckpoint,
    loadLspConfig,
    lspHover,
    lspDefinition,
    lspReferences,
    lspSymbols,
    lspRename,
    runSecurityAudit,
    getBranchStack,
    listInlineReviewComments,
    addInlineReviewComment,
    clearInlineReviewComments,
    runShipChecks,
    verifyPatch,
    pruneDeltaResidue,
    runUltracodeScaling,
    probeDevServerBoundary,
    evaluateRepoPolicies: ({ workspaceId = 'default', sessionId = '', ...opts } = {}) => {
      const chk = requireSession(workspaceId, sessionId);
      if (!chk.ok) return chk;
      return { ok: true, sessionId: chk.session.sessionId, ...evaluateSessionRepoPolicies(chk.session, opts) };
    },
    loadHooksConfig,
    runLifecycleHooks,
    discoverSkillsAndPlugins,
    loadSkillContent,
    runSkillDoctor,
    evalPlugin,
    installGitPlugin,
    resolveServerSkill,
    discoverSubagents,
    resolveSubagentDefinition,
    getTeamState,
    createTeamTask,
    updateTeamTask,
    quarantineTeamOutput,
    listTeamLeases,
    acquireTeamLease,
    releaseTeamLease,
    mergeSubagentWorktree,
    sendTeamMessage,
    markTeamMessagesRead,
    requestTeamPermission,
    resolveTeamPermission,
    runAdmittedFileMutation: async ({ workspaceId = 'default', sessionId = '', toolCall = {}, maxRetries = 1, onRetry = null } = {}) => {
      const chk = requireSession(workspaceId, sessionId);
      if (!chk.ok) return chk;
      const s = chk.session;
      const preSnap = captureWorktreeSnapshot(s.worktreeDir);
      const filesMap = new Map();
      for (const rel of walkTrackableFiles(s.worktreeDir, s.worktreeDir, [], 0, { maxFiles: 250 })) {
        try {
          filesMap.set(rel, fs.readFileSync(path.join(s.worktreeDir, rel), 'utf8'));
        } catch {}
      }
      const res = await runWithAdmissionGate(toolCall, {
        permissionMode: 'auto',
        forceAdmissionGate: true,
        files: filesMap,
        maxRetries,
        onRetry,
        onCommitFile: (rel, content) => {
          const { absPath } = resolveInsideDir(s.worktreeDir, rel);
          fs.mkdirSync(path.dirname(absPath), { recursive: true });
          fs.writeFileSync(absPath, content, 'utf8');
        },
        onRollbackFile: (rel, content) => {
          const { absPath } = resolveInsideDir(s.worktreeDir, rel);
          fs.mkdirSync(path.dirname(absPath), { recursive: true });
          fs.writeFileSync(absPath, content, 'utf8');
        },
        onDeleteFile: rel => {
          const { absPath } = resolveInsideDir(s.worktreeDir, rel);
          if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
        },
      });
      if (res?.rolledBack && preSnap.ok) {
        restoreWorktreeSnapshot(s.worktreeDir, preSnap);
      } else if (res?.ok && res.path) {
        if (!s.modifiedFiles) s.modifiedFiles = new Set();
        s.modifiedFiles.add(res.path);
        bumpWorktreeEpoch(s, 'admitted_mutation');
        persistCodingState();
      }
      return {
        ...res,
        worktreeEpoch: Math.max(0, Number(s.worktreeEpoch) || 0),
        transaction: {
          snapshotted: preSnap.ok,
          backend: preSnap.mode,
          treeOid: preSnap.treeOid,
          rolledBack: Boolean(res?.rolledBack),
          snapshotMs: preSnap.durationMs,
        },
      };
    },
    getPermissionPolicy,
    updatePermissionPolicy,
    previewExecPermission,
    getSandboxStatus,
    createTeleportBundle,
    listTeleportBundles,
    resumeTeleportBundle,
    getIdeConfig,
    getCodeSlotConnectors,
    upsertCodeSlotConnector,
    deleteCodeSlotConnector,
    getCodePackBrief,
    attachBackgroundRuntime,
    execBgInSession,
    trackAsyncMcpTask,
    getBackgroundTaskStatus,
    getBackgroundTaskLogs,
    stopBackgroundTask,
    recordLegoRlTrajectory,
    listLegoRlTrajectories,
    getLegoRlTrajectory,
    exportLegoRlTrajectoriesJsonl,
    closeSession,
    subscribeSession,
    getLspPoolStats,
    dispose,
  };
}
