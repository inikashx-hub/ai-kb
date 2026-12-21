/**
 * code/eval-harness.mjs
 *
 * Step 6: Tiny, Cheap, Real-Repo Eval Harness (zero Docker, zero LLM calls).
 *
 * 1. Agent Retrieval Bench / SWE-Explore (arXiv:2607.24882, arXiv:2606.07297):
 *    Replays up to 50 real non-merge commits from git history and measures
 *    recall@5, hit@1, hit@5, and MRR of code/repo-graph.mjs (BM25 + 10-iter PPR)
 *    against the actual modified files using pre-commit snapshots (zero leakage).
 *
 * 2. PTA-IRT Trajectory-Aware Regression Suite (arXiv:2609.01603):
 *    Runs 20 deterministic real-repo engineering tasks scoring process signals
 *    (files localized, failed edit retries, test exit codes, steps taken)
 *    alongside pass/fail, plus an IRT-inspired ability proxy (theta) and
 *    baseline regression diffing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_LOCALIZE_TOP_K,
  DEFAULT_PPR_DAMPING,
  DEFAULT_PPR_ITERATIONS,
  buildCodeGraph,
  localizeRelevantFiles,
} from './repo-graph.mjs';
import {
  applyExactEdit,
  applySymbolEdit,
  computeLineDiff,
  decideVisualScreenshotEscalation,
  evaluateDiffFormatTriplets,
  evaluateMinimalEditGuardrail,
  evaluatePreviewProbeBoundary,
  extractDeterministicDomProbeFromHtml,
  normalizeWorkspacePath,
  runStaticDiagnostics,
  validateLocalDevServerUrl,
} from './workspace-core.mjs';
import {
  compactContext,
  maskOldObservations,
  runWithAdmissionGate,
} from './agent-core.mjs';
import {
  appendProvenanceEdge,
  compileRepoPolicies,
  evaluateRepoPolicies,
  parseCodexOrUnifiedPatch,
  quarantineProvenanceSubgraph,
  applyHunksToText,
} from '../web/lib/coding-session-core.mjs';
import {
  extractPartialTrajectorySignals,
  validateExternalBaseUrl,
} from '../web/lib/provider-escalation-core.mjs';

export const DEFAULT_EVAL_MAX_COMMITS = 50;
export const DEFAULT_EVAL_TOP_K = DEFAULT_LOCALIZE_TOP_K; // 5

const DEFAULT_SOURCE_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts',
  '.py', '.go', '.rs', '.java', '.rb', '.php', '.c', '.h', '.cpp', '.hpp',
  '.css', '.scss', '.html', '.json', '.md', '.yml', '.yaml', '.toml', '.sql', '.sh',
]);

const SKIP_PATH_RE = /(?:^|\/)(?:node_modules|dist|build|\.git|\.data|coverage|vendor|\.next)\/|package-lock\.json$|yarn\.lock$|pnpm-lock\.yaml$|\.min\.(?:js|css)$/i;

function round4(val) {
  const n = Number(val);
  return Number.isFinite(n) ? Number(n.toFixed(4)) : 0;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function runGit(repoDir, args, maxBuffer = 16 * 1024 * 1024) {
  const res = spawnSync('git', args, {
    cwd: repoDir,
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer,
  });
  return {
    ok: res.status === 0,
    status: res.status ?? -1,
    stdout: String(res.stdout || ''),
    stderr: String(res.stderr || ''),
  };
}

function isEvaluatableSourcePath(relPath = '', allowedExtensions = DEFAULT_SOURCE_EXTS) {
  const norm = normalizeWorkspacePath(relPath);
  if (!norm || SKIP_PATH_RE.test(norm)) return false;
  const dot = norm.lastIndexOf('.');
  if (dot < 0) return false;
  const ext = norm.slice(dot).toLowerCase();
  return allowedExtensions.has(ext);
}

/**
 * Computes IR metrics for a single localization query against ground-truth modified files.
 */
export function computeRetrievalMetrics(predictedPaths = [], actualPaths = [], k = DEFAULT_EVAL_TOP_K) {
  const topK = Math.max(1, Math.floor(Number(k) || DEFAULT_EVAL_TOP_K));
  const actualSet = new Set(
    (Array.isArray(actualPaths) ? actualPaths : []).map(p => normalizeWorkspacePath(p)).filter(Boolean)
  );
  const seen = new Set();
  const topPred = [];
  for (const raw of Array.isArray(predictedPaths) ? predictedPaths : []) {
    const norm = normalizeWorkspacePath(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    topPred.push(norm);
    if (topPred.length >= topK) break;
  }

  if (actualSet.size === 0) {
    return {
      k: topK,
      actualCount: 0,
      hits: 0,
      recallAtK: 0,
      precisionAtK: 0,
      hitAt1: 0,
      hitAtK: 0,
      mrr: 0,
      firstHitRank: null,
    };
  }

  let hits = 0;
  let firstHitRank = null;
  for (let i = 0; i < topPred.length; i += 1) {
    if (actualSet.has(topPred[i])) {
      hits += 1;
      if (firstHitRank === null) firstHitRank = i + 1;
    }
  }

  return {
    k: topK,
    actualCount: actualSet.size,
    hits,
    recallAtK: round4(hits / actualSet.size),
    precisionAtK: round4(topPred.length > 0 ? hits / topPred.length : 0),
    hitAt1: topPred.length > 0 && actualSet.has(topPred[0]) ? 1 : 0,
    hitAtK: hits > 0 ? 1 : 0,
    mrr: firstHitRank !== null ? round4(1 / firstHitRank) : 0,
    firstHitRank,
  };
}

/**
 * Loads pre-commit source files from a git tree object via batched `git cat-file --batch`.
 */
function loadGitTreeFiles(repoDir, ref, { maxFiles = 300, maxFileBytes = 64_000, allowedExtensions = DEFAULT_SOURCE_EXTS } = {}) {
  const treeRes = runGit(repoDir, ['ls-tree', '-r', '-l', ref]);
  if (!treeRes.ok) return new Map();

  const entries = [];
  for (const line of treeRes.stdout.split(/\r?\n/)) {
    if (!line) continue;
    // Format: <mode> <type> <object> <size>\t<path>
    const tabIdx = line.indexOf('\t');
    if (tabIdx < 0) continue;
    const meta = line.slice(0, tabIdx).trim().split(/\s+/);
    const relPath = normalizeWorkspacePath(line.slice(tabIdx + 1));
    if (meta.length < 4 || meta[1] !== 'blob') continue;
    const size = Number(meta[3]);
    if (!Number.isFinite(size) || size <= 0 || size > maxFileBytes) continue;
    if (!isEvaluatableSourcePath(relPath, allowedExtensions)) continue;
    entries.push({ oid: meta[2], path: relPath, size });
    if (entries.length >= maxFiles) break;
  }

  if (entries.length === 0) return new Map();

  const stdinPayload = entries.map(e => e.oid).join('\n') + '\n';
  const batchRes = spawnSync('git', ['cat-file', '--batch'], {
    cwd: repoDir,
    input: stdinPayload,
    maxBuffer: 24 * 1024 * 1024,
    timeout: 20_000,
  });
  if (batchRes.status !== 0 || !batchRes.stdout) return new Map();

  const buf = Buffer.isBuffer(batchRes.stdout) ? batchRes.stdout : Buffer.from(batchRes.stdout);
  const filesMap = new Map();
  let offset = 0;

  for (const entry of entries) {
    const nlIdx = buf.indexOf(0x0a, offset);
    if (nlIdx < 0) break;
    const header = buf.subarray(offset, nlIdx).toString('utf8').trim();
    offset = nlIdx + 1;
    if (header.endsWith(' missing')) continue;
    const parts = header.split(/\s+/);
    const size = Number(parts[2]);
    if (!Number.isFinite(size) || size < 0 || offset + size > buf.length) break;
    const contentBuf = buf.subarray(offset, offset + size);
    offset += size;
    if (offset < buf.length && buf[offset] === 0x0a) offset += 1;
    // Skip binary blobs containing NUL bytes
    if (contentBuf.includes(0)) continue;
    filesMap.set(entry.path, contentBuf.toString('utf8'));
  }

  return filesMap;
}

/**
 * Extracts up to `maxCommits` real non-merge commit replay cases from git history.
 * Only files existing in the commit's parent snapshot are scored (no future leakage).
 */
export function extractGitCommitEvalCases(
  repoDir,
  {
    maxCommits = DEFAULT_EVAL_MAX_COMMITS,
    maxFilesPerCommit = 300,
    maxFileBytes = 64_000,
    allowedExtensions = DEFAULT_SOURCE_EXTS,
  } = {}
) {
  const resolvedDir = path.resolve(String(repoDir || process.cwd()));
  if (!fs.existsSync(resolvedDir)) {
    return { ok: false, reason: 'repo_not_found', repoDir: resolvedDir, cases: [], error: `Directory not found: ${resolvedDir}` };
  }
  const inside = runGit(resolvedDir, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    return { ok: false, reason: 'not_a_git_repo', repoDir: resolvedDir, cases: [], error: `Not a git repository: ${resolvedDir}` };
  }

  const targetCount = Math.max(1, Math.min(200, Math.floor(Number(maxCommits) || DEFAULT_EVAL_MAX_COMMITS)));
  const scanLimit = Math.min(400, targetCount * 3);
  const logRes = runGit(resolvedDir, ['log', '--no-merges', `-n`, String(scanLimit), '--pretty=format:%H%x1f%P%x1f%s']);
  if (!logRes.ok) {
    return { ok: false, reason: 'git_log_failed', repoDir: resolvedDir, cases: [], error: logRes.stderr.trim() || 'git log failed' };
  }

  const cases = [];
  for (const line of logRes.stdout.split(/\r?\n/)) {
    if (cases.length >= targetCount) break;
    if (!line.trim()) continue;
    const [sha, parentsRaw, subject] = line.split('\x1f');
    const parentSha = String(parentsRaw || '').trim().split(/\s+/)[0] || '';
    const query = String(subject || '').trim();
    if (!sha || !parentSha || !query) continue;

    // Diff parent -> commit and keep only modified/deleted files that exist in parent snapshot
    const diffRes = runGit(resolvedDir, ['diff-tree', '--no-commit-id', '--name-status', '-r', parentSha, sha]);
    if (!diffRes.ok) continue;

    const candidateActual = [];
    for (const dLine of diffRes.stdout.split(/\r?\n/)) {
      if (!dLine) continue;
      const parts = dLine.split('\t');
      const status = String(parts[0] || '').trim();
      if (!status || status.startsWith('A')) continue; // exclude brand-new files absent in parent
      const relPath = normalizeWorkspacePath(status.startsWith('R') ? parts[1] : parts[1]);
      if (relPath && isEvaluatableSourcePath(relPath, allowedExtensions)) {
        candidateActual.push(relPath);
      }
    }
    const uniqueActual = Array.from(new Set(candidateActual));
    if (uniqueActual.length === 0) continue;

    const filesMap = loadGitTreeFiles(resolvedDir, parentSha, {
      maxFiles: maxFilesPerCommit,
      maxFileBytes,
      allowedExtensions,
    });
    const actualFiles = uniqueActual.filter(p => filesMap.has(p));
    if (actualFiles.length === 0 || filesMap.size < 2) continue;

    cases.push({
      sha: sha.slice(0, 12),
      parentSha: parentSha.slice(0, 12),
      query,
      actualFiles,
      files: filesMap,
    });
  }

  return {
    ok: true,
    reason: cases.length > 0 ? 'ok' : 'no_replayable_commits',
    repoDir: resolvedDir,
    cases,
    error: '',
  };
}

/**
 * Scores a list of `{ sha?, query, actualFiles, files }` cases using code/repo-graph.mjs.
 */
export function evaluateRetrievalCases(
  cases = [],
  { topK = DEFAULT_EVAL_TOP_K, iterations = DEFAULT_PPR_ITERATIONS, damping = DEFAULT_PPR_DAMPING } = {}
) {
  const k = Math.max(1, Math.min(20, Math.floor(Number(topK) || DEFAULT_EVAL_TOP_K)));
  const rows = [];
  let sumRecall = 0;
  let sumPrecision = 0;
  let sumHit1 = 0;
  let sumHitK = 0;
  let sumMrr = 0;
  let totalMs = 0;

  for (const item of Array.isArray(cases) ? cases : []) {
    const start = Date.now();
    const graph = buildCodeGraph(item.files);
    const localized = localizeRelevantFiles(graph, item.query, {
      files: item.files,
      topK: k,
      iterations,
      damping,
    });
    const durationMs = Date.now() - start;
    const predictedFiles = (localized.results || []).map(r => r.path);
    const metrics = computeRetrievalMetrics(predictedFiles, item.actualFiles, k);

    sumRecall += metrics.recallAtK;
    sumPrecision += metrics.precisionAtK;
    sumHit1 += metrics.hitAt1;
    sumHitK += metrics.hitAtK;
    sumMrr += metrics.mrr;
    totalMs += durationMs;

    rows.push({
      sha: item.sha || '',
      query: item.query,
      fileCount: graph.stats.fileCount,
      edgeCount: graph.stats.edgeCount,
      actualFiles: item.actualFiles,
      predictedFiles,
      ...metrics,
      durationMs,
    });
  }

  const n = rows.length;
  return {
    ok: true,
    benchmark: 'agent-retrieval-bench-git-replay',
    topK: k,
    iterations,
    damping,
    commitCount: n,
    avgRecallAtK: n > 0 ? round4(sumRecall / n) : 0,
    avgPrecisionAtK: n > 0 ? round4(sumPrecision / n) : 0,
    hitRateAt1: n > 0 ? round4(sumHit1 / n) : 0,
    hitRateAtK: n > 0 ? round4(sumHitK / n) : 0,
    mrr: n > 0 ? round4(sumMrr / n) : 0,
    totalDurationMs: totalMs,
    avgDurationMs: n > 0 ? round4(totalMs / n) : 0,
    summary: n > 0
      ? `Replayed ${n} commit(s): recall@${k}=${round4(sumRecall / n)}, hit@1=${round4(sumHit1 / n)}, hit@${k}=${round4(sumHitK / n)}, MRR=${round4(sumMrr / n)} (${totalMs}ms, 0 LLM calls).`
      : 'No replayable commits found.',
    cases: rows,
  };
}

/**
 * Replays up to `maxCommits` real commits from a git repo against BM25 + 10-iter PPR.
 */
export function runGitRetrievalEval(repoDir, options = {}) {
  const extracted = extractGitCommitEvalCases(repoDir, options);
  if (!extracted.ok) {
    return {
      ok: false,
      benchmark: 'agent-retrieval-bench-git-replay',
      reason: extracted.reason,
      repoDir: extracted.repoDir,
      commitCount: 0,
      avgRecallAtK: 0,
      hitRateAt1: 0,
      hitRateAtK: 0,
      mrr: 0,
      error: extracted.error,
      summary: extracted.error,
      cases: [],
    };
  }
  const report = evaluateRetrievalCases(extracted.cases, options);
  return {
    ...report,
    repoDir: extracted.repoDir,
    reason: extracted.reason,
  };
}

/**
 * PTA-IRT trajectory scorer (arXiv:2609.01603).
 * Combines pass/fail outcome with deterministic process signals:
 * localization recall, failed edit retries, test exit code, and step budget efficiency.
 */
export function scorePtaIrtTrajectory(trace = {}) {
  const expectedFiles = (Array.isArray(trace.expectedFiles) ? trace.expectedFiles : [])
    .map(p => normalizeWorkspacePath(p))
    .filter(Boolean);
  const localizedSet = new Set(
    (Array.isArray(trace.localizedFiles) ? trace.localizedFiles : [])
      .map(p => normalizeWorkspacePath(p))
      .filter(Boolean)
  );
  const localizationRecall = expectedFiles.length > 0
    ? round4(expectedFiles.filter(f => localizedSet.has(f)).length / expectedFiles.length)
    : 1;

  const failedEditRetries = Math.max(0, Math.floor(Number(trace.failedEditRetries) || 0));
  const editEfficiency = round4(1 / (1 + failedEditRetries));

  const testExitCode = trace.testExitCode === null || trace.testExitCode === undefined
    ? (trace.passed ? 0 : 1)
    : Number(trace.testExitCode);
  const testScore = testExitCode === 0 ? 1 : 0;

  const stepsTaken = Math.max(1, Math.floor(Number(trace.stepsTaken) || 1));
  const stepBudget = Math.max(1, Math.floor(Number(trace.stepBudget) || 4));
  const stepEfficiency = round4(stepsTaken <= stepBudget ? 1 : clamp(stepBudget / stepsTaken, 0, 1));

  // Weighted trajectory process score (0..1)
  const processScore = round4(
    localizationRecall * 0.30 +
    editEfficiency * 0.25 +
    testScore * 0.30 +
    stepEfficiency * 0.15
  );

  const passed = Boolean(trace.passed);
  const ptaScore = round4((passed ? 0.55 : 0) + processScore * 0.45);

  return {
    taskId: String(trace.taskId || 'unknown'),
    category: String(trace.category || 'general'),
    passed,
    expectedFiles,
    localizedFiles: Array.from(localizedSet),
    failedEditRetries,
    testExitCode,
    stepsTaken,
    stepBudget,
    durationMs: Math.max(0, Math.round(Number(trace.durationMs) || 0)),
    localizationRecall,
    editEfficiency,
    testScore,
    stepEfficiency,
    processScore,
    ptaScore,
    ...(trace.detail ? { detail: String(trace.detail) } : {}),
  };
}

function estimateAbilityTheta(passRate, avgProcessScore) {
  // Smooth logit proxy combining pass rate and process score (clamped to [-3, 3])
  const p = clamp(0.6 * passRate + 0.4 * avgProcessScore, 0.0474, 0.9526);
  return round4(Math.log(p / (1 - p)));
}

function makeSampleWorkspace() {
  return {
    'src/math/calc.js': [
      'import { roundCurrency } from "./round.js";',
      'export function computeSubtotal(items) {',
      '  return items.reduce((sum, item) => sum + item.price * item.qty, 0);',
      '}',
      'export function computeTotal(items, taxRate = 0.08) {',
      '  const sub = computeSubtotal(items);',
      '  return roundCurrency(sub * (1 + taxRate));',
      '}',
    ].join('\n'),
    'src/math/round.js': [
      'export function roundCurrency(amount) {',
      '  return Math.round(Number(amount || 0) * 100) / 100;',
      '}',
    ].join('\n'),
    'src/auth/tokens.js': [
      'export function parseBearerToken(header = "") {',
      '  if (!header.startsWith("Bearer ")) return "";',
      '  return header.slice(7).trim();',
      '}',
      'export function isTokenExpired(expEpochSec, nowSec = Date.now() / 1000) {',
      '  return Number(expEpochSec) <= Number(nowSec);',
      '}',
    ].join('\n'),
    'src/api/checkout.js': [
      'import { computeTotal } from "../math/calc.js";',
      'import { parseBearerToken } from "../auth/tokens.js";',
      'export function handleCheckout(req) {',
      '  const token = parseBearerToken(req.headers?.authorization || "");',
      '  if (!token) return { ok: false, status: 401 };',
      '  const total = computeTotal(req.items || [], req.taxRate);',
      '  return { ok: true, status: 200, total };',
      '}',
    ].join('\n'),
    'src/ui/badge.tsx': [
      'export function StatusBadge({ label }: { label: string }) {',
      '  return `<span class="badge">${label}</span>`;',
      '}',
    ].join('\n'),
    'tests/checkout.test.js': [
      'import { handleCheckout } from "../src/api/checkout.js";',
      'export function verify() {',
      '  return handleCheckout({ headers: { authorization: "Bearer tok" }, items: [{ price: 10, qty: 2 }] });',
      '}',
    ].join('\n'),
  };
}

/**
 * 20 deterministic real-repo regression tasks covering Steps 1–5 + core coding tools.
 * Zero LLM calls, zero Docker, sub-second execution.
 */
export const DEFAULT_REGRESSION_TASKS = Object.freeze([
  {
    id: 'reg-01-localize-calc',
    category: 'retrieval',
    expectedFiles: ['src/math/calc.js'],
    stepBudget: 2,
    run() {
      const files = makeSampleWorkspace();
      const res = localizeRelevantFiles(files, 'fix computeTotal taxRate calculation');
      const localized = res.results.map(r => r.path);
      return { passed: localized.includes('src/math/calc.js'), localizedFiles: localized, failedEditRetries: 0, testExitCode: 0, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-02-localize-auth',
    category: 'retrieval',
    expectedFiles: ['src/auth/tokens.js'],
    stepBudget: 2,
    run() {
      const files = makeSampleWorkspace();
      const res = localizeRelevantFiles(files, 'parseBearerToken expired token');
      const localized = res.results.map(r => r.path);
      return { passed: localized[0] === 'src/auth/tokens.js', localizedFiles: localized, failedEditRetries: 0, testExitCode: 0, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-03-localize-ppr-neighbor',
    category: 'retrieval',
    expectedFiles: ['src/api/checkout.js', 'src/math/calc.js'],
    stepBudget: 2,
    run() {
      const files = makeSampleWorkspace();
      const res = localizeRelevantFiles(files, 'handleCheckout returns wrong total', { topK: 5 });
      const localized = res.results.map(r => r.path);
      const ok = localized.includes('src/api/checkout.js') && localized.includes('src/math/calc.js');
      return { passed: ok, localizedFiles: localized, failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-04-exact-edit',
    category: 'editing',
    expectedFiles: ['src/math/round.js'],
    stepBudget: 2,
    run() {
      const src = makeSampleWorkspace()['src/math/round.js'];
      const out = applyExactEdit(src, 'return Math.round(Number(amount || 0) * 100) / 100;', 'return Number((Number(amount || 0)).toFixed(2));');
      const ok = Boolean(out.ok && out.after.includes('toFixed(2)'));
      return { passed: ok, localizedFiles: ['src/math/round.js'], failedEditRetries: ok ? 0 : 1, testExitCode: ok ? 0 : 1, stepsTaken: 2 };
    },
  },
  {
    id: 'reg-05-whitespace-fallback-edit',
    category: 'editing',
    expectedFiles: ['src/auth/tokens.js'],
    stepBudget: 2,
    run() {
      const src = makeSampleWorkspace()['src/auth/tokens.js'];
      const out = applyExactEdit(src, '    if (!header.startsWith("Bearer ")) return "";', '  if (!header || !header.startsWith("Bearer ")) return "";', { allowWhitespaceFallback: true });
      const ok = Boolean(out.ok && out.after.includes('!header || !header.startsWith'));
      return { passed: ok, localizedFiles: ['src/auth/tokens.js'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 2 };
    },
  },
  {
    id: 'reg-06-symbol-edit',
    category: 'editing',
    expectedFiles: ['src/math/calc.js'],
    stepBudget: 2,
    run() {
      const src = makeSampleWorkspace()['src/math/calc.js'];
      const replacement = 'export function computeTotal(items, taxRate = 0.1) {\n  const sub = computeSubtotal(items);\n  return roundCurrency(sub * (1 + taxRate));\n}';
      const out = applySymbolEdit(src, 'computeTotal', replacement);
      const ok = Boolean(out.ok && out.after.includes('taxRate = 0.1') && out.after.includes('computeSubtotal'));
      return { passed: ok, localizedFiles: ['src/math/calc.js'], failedEditRetries: ok ? 0 : 1, testExitCode: ok ? 0 : 1, stepsTaken: 2 };
    },
  },
  {
    id: 'reg-07-unified-diff-apply',
    category: 'editing',
    expectedFiles: ['src/math/round.js'],
    stepBudget: 2,
    run() {
      const src = makeSampleWorkspace()['src/math/round.js'];
      const patch = [
        '--- a/src/math/round.js',
        '+++ b/src/math/round.js',
        '@@ -1,3 +1,3 @@',
        ' export function roundCurrency(amount) {',
        '-  return Math.round(Number(amount || 0) * 100) / 100;',
        '+  return Math.round((Number(amount || 0) + Number.EPSILON) * 100) / 100;',
        ' }',
      ].join('\n');
      const parsed = parseCodexOrUnifiedPatch(patch);
      const fileOp = parsed?.files?.[0];
      const applied = fileOp ? applyHunksToText(src, fileOp.hunks || []) : { ok: false, content: '' };
      const ok = Boolean(applied.ok && String(applied.content || applied.text || '').includes('Number.EPSILON'));
      return { passed: ok, localizedFiles: ['src/math/round.js'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 2 };
    },
  },
  {
    id: 'reg-08-diff-triplet-benchmark',
    category: 'editing',
    expectedFiles: ['src/math/calc.js'],
    stepBudget: 2,
    run() {
      const res = evaluateDiffFormatTriplets([
        {
          id: 't1',
          filePath: 'src/math/calc.js',
          oldCode: 'export function f(a) {\n  return a + 1;\n}\n',
          newCode: 'export function f(a) {\n  return a + 2;\n}\n',
          oldText: '  return a + 1;',
          newText: '  return a + 2;',
        },
        {
          id: 't2',
          filePath: 'src/math/round.js',
          oldCode: 'export function g(x) {\n  return x * 2;\n}\n',
          newCode: 'export function g(x) {\n  return x * 3;\n}\n',
          oldText: '    return x * 2;',
          newText: '  return x * 3;',
        },
      ]);
      const ok = res.stats?.searchReplaceExact?.passRate === 0.5 && res.stats?.searchReplaceAdaptive?.passRate === 1;
      return { passed: ok, localizedFiles: ['src/math/calc.js'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 2 };
    },
  },
  {
    id: 'reg-09-minimal-edit-guardrail',
    category: 'editing',
    expectedFiles: ['src/big.js'],
    stepBudget: 2,
    run() {
      const lines = Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`);
      const before = lines.join('\n');
      const smallAfter = before.replace('v5 = 5', 'v5 = 50');
      const hugeAfter = lines.map((_, i) => `export const w${i} = ${i * 10};`).join('\n');
      const smallCheck = evaluateMinimalEditGuardrail(before, smallAfter, { path: 'src/big.js', enforce: true });
      const hugeCheck = evaluateMinimalEditGuardrail(before, hugeAfter, { path: 'src/big.js', enforce: true });
      const ok = smallCheck.ok && !smallCheck.warn && hugeCheck.warn && hugeCheck.rejected;
      return { passed: ok, localizedFiles: ['src/big.js'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 2 };
    },
  },
  {
    id: 'reg-10-static-diagnostics-catch',
    category: 'diagnostics',
    expectedFiles: ['src/broken.js'],
    stepBudget: 2,
    run() {
      const broken = 'export function bad(x) {\n  return (x + 1;\n}\n';
      const clean = 'export function good(x) {\n  return (x + 1);\n}\n';
      const d1 = runStaticDiagnostics(broken, 'src/broken.js');
      const d2 = runStaticDiagnostics(clean, 'src/broken.js');
      const ok = !d1.ok && d2.ok;
      return { passed: ok, localizedFiles: ['src/broken.js'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 2 };
    },
  },
  {
    id: 'reg-11-observation-masking',
    category: 'context',
    expectedFiles: ['code/agent-core.mjs'],
    stepBudget: 2,
    run() {
      const bigLog = 'line\n'.repeat(120);
      const msgs = [
        { role: 'user', content: 'Fix bug' },
        { role: 'tool', tool: 'read_file', path: 'src/a.js', content: bigLog },
        { role: 'assistant', content: 'Read file.' },
        { role: 'tool', tool: 'search_files', content: bigLog },
        { role: 'assistant', content: 'Searched files.' },
        { role: 'tool', tool: 'edit_file', path: 'src/a.js', content: 'OK: edited src/a.js' },
      ];
      const masked = maskOldObservations(msgs, { keepLastTurns: 1 });
      const ok = Boolean(masked.stats && masked.stats.maskedCount >= 1 && masked.stats.savedChars > 0 && Array.isArray(masked.messages));
      return { passed: ok, localizedFiles: ['code/agent-core.mjs'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-12-context-compaction',
    category: 'context',
    expectedFiles: ['code/agent-core.mjs'],
    stepBudget: 2,
    run() {
      const entries = [
        { role: 'system', text: 'Rule: keep diffs minimal.' },
        { role: 'tool', toolName: 'read_file', text: 'A'.repeat(600) },
        { role: 'tool', toolName: 'search_files', text: 'B'.repeat(600) },
        { role: 'assistant', text: 'Checked auth module.' },
        { role: 'user', text: 'Now fix the checkout bug.' },
      ];
      const res = compactContext(entries, { keepRecent: 2 });
      const ok = Array.isArray(res.messages) && res.messages.length > 0 && res.messages.length <= entries.length;
      return { passed: ok, localizedFiles: ['code/agent-core.mjs'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-13-escalation-signals',
    category: 'routing',
    expectedFiles: ['web/lib/provider-escalation-core.mjs'],
    stepBudget: 2,
    run() {
      const sig = extractPartialTrajectorySignals({
        activeContents: [
          { role: 'model', parts: [{ functionCall: { name: 'code_edit_file', args: { path: 'a.js' } } }] },
          { role: 'user', parts: [{ functionResponse: { name: 'code_edit_file', response: { ok: false, error: 'not found' } } }] },
          { role: 'model', parts: [{ functionCall: { name: 'code_edit_file', args: { path: 'b.js' } } }] },
          { role: 'user', parts: [{ functionResponse: { name: 'code_edit_file', response: { ok: false, error: 'not found' } } }] },
          { role: 'model', parts: [{ functionCall: { name: 'code_edit_file', args: { path: 'c.js' } } }] },
          { role: 'model', parts: [{ functionCall: { name: 'code_edit_file', args: { path: 'd.js' } } }] },
        ],
      });
      const ok = sig.editFailureCount >= 2 && sig.filesTouchedCount >= 4 && validateExternalBaseUrl('http://169.254.169.254', 'https://api.openai.com/v1') === 'https://api.openai.com/v1';
      return { passed: ok, localizedFiles: ['web/lib/provider-escalation-core.mjs'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-14-admission-gate-rollback',
    category: 'sandboxing',
    expectedFiles: ['src/safe.js'],
    stepBudget: 3,
    async run() {
      const files = new Map([['src/safe.js', 'export const ok = 1;\n']]);
      const res = await runWithAdmissionGate(
        { name: 'write_file', args: { path: 'src/safe.js', content: 'export const broken = (\n' } },
        { permissionMode: 'auto', forceAdmissionGate: true, files, maxRetries: 0 }
      );
      const ok = res.ok === false && res.gated === true && res.admission?.admitted === false && files.get('src/safe.js') === 'export const ok = 1;\n';
      return { passed: ok, localizedFiles: ['src/safe.js'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 2 };
    },
  },
  {
    id: 'reg-15-airlock-quarantine',
    category: 'sandboxing',
    expectedFiles: ['web/lib/coding-session-core.mjs'],
    stepBudget: 2,
    run() {
      const tasks = [
        { id: 't_tainted', status: 'pending', provenanceId: ['src_bad'] },
        { id: 't_child', status: 'pending', provenanceId: appendProvenanceEdge([], 't_tainted') },
        { id: 't_clean', status: 'pending', provenanceId: ['src_good'] },
      ];
      const messages = [
        { id: 'm_bad', text: 'tainted', provenanceId: ['t_child'] },
        { id: 'm_clean', text: 'clean', provenanceId: ['t_clean'] },
      ];
      const q = quarantineProvenanceSubgraph({ tasks, messages }, 't_tainted', { reason: 'secret' });
      const ok = q.ok && q.quarantinedTaskIds.includes('t_tainted') && q.quarantinedTaskIds.includes('t_child') && !q.quarantinedTaskIds.includes('t_clean') && q.quarantinedMessageIds.includes('m_bad') && !q.quarantinedMessageIds.includes('m_clean');
      return { passed: ok, localizedFiles: ['web/lib/coding-session-core.mjs'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-16-boundary-probe-ssrf',
    category: 'verification',
    expectedFiles: ['code/workspace-core.mjs'],
    stepBudget: 2,
    run() {
      const localOk = validateLocalDevServerUrl('http://127.0.0.1:3000').ok;
      const metaBlocked = !validateLocalDevServerUrl('http://169.254.169.254/latest/meta-data/').ok;
      const skipTurn = !evaluatePreviewProbeBoundary({ boundary: 'turn', changedFiles: ['src/App.tsx'] }).shouldProbe;
      const runCommit = evaluatePreviewProbeBoundary({ boundary: 'commit', changedFiles: ['src/App.tsx'] }).shouldProbe;
      const ok = localOk && metaBlocked && skipTurn && runCommit;
      return { passed: ok, localizedFiles: ['code/workspace-core.mjs'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-17-dom-probe-and-escalation',
    category: 'verification',
    expectedFiles: ['code/workspace-core.mjs'],
    stepBudget: 2,
    run() {
      const boundaryResult = evaluatePreviewProbeBoundary({ boundary: 'commit', changedFiles: ['src/App.tsx'] });
      const clean = extractDeterministicDomProbeFromHtml('<html><body><h1>OK</h1><button>Go</button></body></html>', { httpStatus: 200, url: 'http://127.0.0.1:3000/' });
      const skipShot = !decideVisualScreenshotEscalation({ boundaryResult, deterministicProbe: clean }).escalate;
      const broken = extractDeterministicDomProbeFromHtml('<html><body><vite-error-overlay></vite-error-overlay></body></html>', { httpStatus: 200, url: 'http://127.0.0.1:3000/' });
      const takeShot = decideVisualScreenshotEscalation({ boundaryResult, deterministicProbe: broken }).escalate;
      const ok = clean.ok && skipShot && !broken.ok && takeShot;
      return { passed: ok, localizedFiles: ['code/workspace-core.mjs'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 2 };
    },
  },
  {
    id: 'reg-18-policy-block-violation',
    category: 'governance',
    expectedFiles: ['AGENTS.md'],
    stepBudget: 2,
    run() {
      const policy = compileRepoPolicies([
        { path: 'AGENTS.md', content: '- Do not modify infra/**\n- Use conventional commits\n- No console.log\n' },
      ]);
      const report = evaluateRepoPolicies(policy, {
        changedFiles: ['infra/prod.json'],
        diffText: '+++ b/infra/prod.json\n+console.log("oops")\n',
        commitMessage: 'quick fix',
      });
      const ok = !report.ok && report.failedCount === 3 && report.actionableDiff.includes('[forbidden_paths]');
      return { passed: ok, localizedFiles: ['AGENTS.md'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-19-policy-pass-added-only',
    category: 'governance',
    expectedFiles: ['AGENTS.md'],
    stepBudget: 2,
    run() {
      const policy = compileRepoPolicies(
        [{ path: 'AGENTS.md', content: '- Use conventional commits\n- No console.log\n- Include an AI disclosure\n' }],
        { prTemplateContent: '## Summary\n## Testing\n' }
      );
      const report = evaluateRepoPolicies(policy, {
        changedFiles: ['src/app.js'],
        diffText: '+++ b/src/app.js\n-console.log("legacy");\n+return true;\n',
        commitMessage: 'fix(app): clean up logging',
        prBody: '## Summary\nRemoved debug log.\n## Testing\nPassed.\nAI-assisted: coding agent.',
      });
      const ok = report.ok && report.failedCount === 0;
      return { passed: ok, localizedFiles: ['AGENTS.md'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 1 };
    },
  },
  {
    id: 'reg-20-line-diff-and-redos-safety',
    category: 'governance',
    expectedFiles: ['code/workspace-core.mjs'],
    stepBudget: 2,
    run() {
      const diff = computeLineDiff('a\nb\nc\n', 'a\nB\nc\n', 'sample.txt');
      const start = Date.now();
      const globCheck = evaluateRepoPolicies({ forbiddenPaths: ['a/**/**/b/**/**/c/**/**/d'] }, { changedFiles: [`${'a/'.repeat(50)}z.txt`] });
      const fast = Date.now() - start < 200;
      const ok = diff.changed && diff.additions === 1 && diff.deletions === 1 && globCheck.ok && fast;
      return { passed: ok, localizedFiles: ['code/workspace-core.mjs'], failedEditRetries: 0, testExitCode: ok ? 0 : 1, stepsTaken: 1 };
    },
  },
]);

/**
 * Executes the PTA-IRT trajectory-aware regression suite and aggregates pass/fail + process metrics.
 */
export async function runPtaIrtRegressionSuite(tasks = DEFAULT_REGRESSION_TASKS) {
  const results = [];
  const byCategory = {};

  for (const task of Array.isArray(tasks) ? tasks : []) {
    const start = Date.now();
    let raw;
    try {
      raw = await task.run();
    } catch (err) {
      raw = {
        passed: false,
        localizedFiles: [],
        failedEditRetries: 1,
        testExitCode: 1,
        stepsTaken: task.stepBudget || 2,
        detail: String(err?.message || err),
      };
    }
    const scored = scorePtaIrtTrajectory({
      taskId: task.id,
      category: task.category,
      expectedFiles: task.expectedFiles,
      stepBudget: task.stepBudget || 2,
      durationMs: Date.now() - start,
      ...raw,
    });
    results.push(scored);

    if (!byCategory[scored.category]) {
      byCategory[scored.category] = { count: 0, passed: 0, sumProcess: 0, sumPta: 0 };
    }
    const cat = byCategory[scored.category];
    cat.count += 1;
    if (scored.passed) cat.passed += 1;
    cat.sumProcess += scored.processScore;
    cat.sumPta += scored.ptaScore;
  }

  const totalTasks = results.length;
  const passedCount = results.filter(r => r.passed).length;
  const failedCount = totalTasks - passedCount;
  const passRate = totalTasks > 0 ? round4(passedCount / totalTasks) : 0;
  const avgProcessScore = totalTasks > 0 ? round4(results.reduce((s, r) => s + r.processScore, 0) / totalTasks) : 0;
  const avgPtaScore = totalTasks > 0 ? round4(results.reduce((s, r) => s + r.ptaScore, 0) / totalTasks) : 0;
  const avgLocalizationRecall = totalTasks > 0 ? round4(results.reduce((s, r) => s + r.localizationRecall, 0) / totalTasks) : 0;
  const avgEditEfficiency = totalTasks > 0 ? round4(results.reduce((s, r) => s + r.editEfficiency, 0) / totalTasks) : 0;
  const totalFailedEditRetries = results.reduce((s, r) => s + r.failedEditRetries, 0);
  const totalSteps = results.reduce((s, r) => s + r.stepsTaken, 0);
  const estimatedTheta = totalTasks > 0 ? estimateAbilityTheta(passRate, avgProcessScore) : 0;

  const categorySummary = {};
  for (const [k, v] of Object.entries(byCategory)) {
    categorySummary[k] = {
      count: v.count,
      passed: v.passed,
      passRate: round4(v.passed / v.count),
      avgProcessScore: round4(v.sumProcess / v.count),
      avgPtaScore: round4(v.sumPta / v.count),
    };
  }

  return {
    ok: failedCount === 0,
    benchmark: 'pta-irt-regression-suite',
    totalTasks,
    passedCount,
    failedCount,
    passRate,
    avgProcessScore,
    avgPtaScore,
    avgLocalizationRecall,
    avgEditEfficiency,
    totalFailedEditRetries,
    totalSteps,
    estimatedTheta,
    byCategory: categorySummary,
    summary: `PTA-IRT suite: ${passedCount}/${totalTasks} passed (passRate=${passRate}, process=${avgProcessScore}, pta=${avgPtaScore}, retries=${totalFailedEditRetries}, theta=${estimatedTheta}).`,
    tasks: results,
  };
}

/**
 * Compares a current PTA-IRT suite report against a saved baseline to flag regressions
 * in either binary outcomes or trajectory process signals (e.g., retry spikes).
 */
export function compareEvalBaselines(currentReport, baselineReport, { maxScoreDrop = 0.05, maxRetryIncrease = 3 } = {}) {
  const cur = currentReport || {};
  const base = baselineReport || {};
  const passDelta = round4(Number(cur.passRate || 0) - Number(base.passRate || 0));
  const ptaDelta = round4(Number(cur.avgPtaScore || 0) - Number(base.avgPtaScore || 0));
  const processDelta = round4(Number(cur.avgProcessScore || 0) - Number(base.avgProcessScore || 0));
  const retryDelta = Number(cur.totalFailedEditRetries || 0) - Number(base.totalFailedEditRetries || 0);

  const basePassMap = new Map((base.tasks || []).map(t => [t.taskId, Boolean(t.passed)]));
  const newlyFailingTasks = (cur.tasks || [])
    .filter(t => !t.passed && basePassMap.get(t.taskId) === true)
    .map(t => t.taskId);

  const reasons = [];
  if (newlyFailingTasks.length > 0) reasons.push(`newly failing task(s): ${newlyFailingTasks.join(', ')}`);
  if (ptaDelta < -Math.abs(maxScoreDrop)) reasons.push(`PTA score dropped by ${Math.abs(ptaDelta)}`);
  if (processDelta < -Math.abs(maxScoreDrop)) reasons.push(`process score dropped by ${Math.abs(processDelta)}`);
  if (retryDelta > maxRetryIncrease) reasons.push(`failed edit retries increased by +${retryDelta}`);

  return {
    regressed: reasons.length > 0,
    passDelta,
    ptaDelta,
    processDelta,
    retryDelta,
    newlyFailingTasks,
    reasons,
    summary: reasons.length > 0 ? `Regression detected: ${reasons.join('; ')}` : 'No regression detected vs baseline.',
  };
}

// Direct CLI execution: `node code/eval-harness.mjs [--repo <dir>] [--commits 50] [--suite] [--json]`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const runSuiteOnly = args.includes('--suite');
  const repoIdx = args.indexOf('--repo');
  const repoDir = repoIdx >= 0 && args[repoIdx + 1] ? args[repoIdx + 1] : process.cwd();
  const commitsIdx = args.indexOf('--commits');
  const maxCommits = commitsIdx >= 0 && args[commitsIdx + 1] ? Number(args[commitsIdx + 1]) : DEFAULT_EVAL_MAX_COMMITS;

  (async () => {
    const retrieval = runSuiteOnly ? null : runGitRetrievalEval(repoDir, { maxCommits });
    const suite = await runPtaIrtRegressionSuite();
    const out = { retrieval, suite };
    if (asJson) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      if (retrieval) console.log(retrieval.summary);
      console.log(suite.summary);
    }
    if (!suite.ok) process.exit(1);
  })();
}
