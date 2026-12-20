/**
 * Isolated scratch-worktree runner for Red->Green reproduction validation
 * (SWEPatchTest, arXiv:2610.18004) and coverage-sliced hunk mutation testing
 * (SWE-ABS, arXiv:2603.00520; Probe to Generate, arXiv:2604.01518).
 *
 * Never mutates the active session worktree or bumps worktreeEpoch.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  DEFAULT_MAX_MUTANTS,
  DEFAULT_MIN_MUTATION_KILL_SCORE,
  applyHunkMutantToText,
  computeMutationKillReport,
  generateHunkMutants,
  parseChangedAddedLinesFromDiff,
  splitCodingShellCommand,
} from '../web/lib/coding-session-core.mjs';

const TEST_FILE_RE = /(?:^|\/)(?:__tests__|tests?\/spec|spec)\/|(?:\.|_)(?:test|spec)\.[^./]+$/i;
const SKIP_COPY_NAMES = ['.git', 'node_modules', '.data', 'dist', '.next', 'build', 'coverage'];
const ALLOWED_TEST_BINARIES = [
  'node', 'npm', 'npx', 'tsx', 'bun', 'python', 'python3', 'pytest', 'vitest', 'jest', 'go', 'cargo', 'make',
];

function copyDirClean(srcDir, destDir, rootSrc = srcDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_COPY_NAMES.includes(entry.name)) continue;
    const srcAbs = path.join(srcDir, entry.name);
    const destAbs = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(srcAbs, destAbs, rootSrc);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcAbs, destAbs);
    }
  }
  if (srcDir === rootSrc) {
    const nmSrc = path.join(rootSrc, 'node_modules');
    const nmDest = path.join(destDir, 'node_modules');
    if (fs.existsSync(nmSrc) && !fs.existsSync(nmDest)) {
      try {
        fs.symlinkSync(nmSrc, nmDest, 'dir');
      } catch (err) {
        if (err?.code !== 'EEXIST') {
          console.warn(`[coding-mutation-runner] Failed symlinking node_modules into ${destDir}:`, String(err?.message || err));
        }
      }
    }
  }
}

function materializeBaseCommit(worktreeDir, baseRef, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const safeRef = String(baseRef || 'HEAD').trim() || 'HEAD';
  const listed = spawnSync('git', ['ls-tree', '-r', '--name-only', safeRef], {
    cwd: worktreeDir,
    encoding: 'utf8',
    timeout: 10_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (listed.status !== 0 || !listed.stdout) {
    return { ok: false, error: 'Unable to enumerate base commit files via git ls-tree.' };
  }
  const relFiles = String(listed.stdout)
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
  for (const rel of relFiles) {
    if (rel.startsWith('/') || rel.split('/').includes('..')) continue;
    const show = spawnSync('git', ['show', `${safeRef}:${rel}`], {
      cwd: worktreeDir,
      encoding: 'buffer',
      timeout: 8_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (show.status !== 0) continue;
    const abs = path.join(destDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, show.stdout);
  }
  const nmSrc = path.join(worktreeDir, 'node_modules');
  const nmDest = path.join(destDir, 'node_modules');
  if (fs.existsSync(nmSrc) && !fs.existsSync(nmDest)) {
    try {
      fs.symlinkSync(nmSrc, nmDest, 'dir');
    } catch (err) {
      if (err?.code !== 'EEXIST') {
        console.warn(`[coding-mutation-runner] Failed symlinking node_modules into ${destDir}:`, String(err?.message || err));
      }
    }
  }
  return { ok: true, fileCount: relFiles.length };
}

function overlayTestFiles(fromWorktreeDir, toBaseDir, candidateRelPaths = []) {
  const seen = new Set();
  const copyIfTest = relRaw => {
    const rel = String(relRaw || '').replace(/\\/g, '/').trim();
    if (!rel || seen.has(rel) || rel.startsWith('/') || rel.split('/').includes('..')) return;
    if (!TEST_FILE_RE.test(rel)) return;
    const srcAbs = path.join(fromWorktreeDir, rel);
    if (!fs.existsSync(srcAbs) || !fs.statSync(srcAbs).isFile()) return;
    const destAbs = path.join(toBaseDir, rel);
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.copyFileSync(srcAbs, destAbs);
    seen.add(rel);
  };
  for (const p of Array.isArray(candidateRelPaths) ? candidateRelPaths : []) {
    copyIfTest(p);
  }
  // Also discover untracked/modified test files via git status so new repro tests run on base
  try {
    const st = execFileSync('git', ['status', '--porcelain'], {
      cwd: fromWorktreeDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 8_000,
    });
    for (const line of String(st || '').split(/\r?\n/)) {
      if (line.length < 4) continue;
      const rel = line.slice(3).trim().replace(/^"(.*)"$/, '$1');
      copyIfTest(rel);
    }
  } catch (err) {
    console.warn('[coding-mutation-runner] Failed collecting modified test files via git status:', String(err?.message || err));
  }
  return Array.from(seen);
}

function runShellTest(commandLine, cwd, timeoutMs = 20_000) {
  const parsed = splitCodingShellCommand(String(commandLine || '').trim());
  const bin = String(parsed?.command || '').trim();
  const baseBin = path.basename(bin);
  if (!bin || !ALLOWED_TEST_BINARIES.includes(baseBin)) {
    return {
      exitCode: 126,
      timedOut: false,
      durationMs: 0,
      stdout: '',
      stderr: `Disallowed test command binary "${bin || '(empty)'}".`,
      rejected: true,
    };
  }
  const execBin = baseBin === 'node' ? process.execPath : bin;
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  const t0 = Date.now();
  const res = spawnSync(execBin, Array.isArray(parsed.args) ? parsed.args : [], {
    cwd,
    env: cleanEnv,
    shell: false,
    encoding: 'utf8',
    timeout: Math.max(1000, Math.min(60_000, Number(timeoutMs) || 20_000)),
    maxBuffer: 2 * 1024 * 1024,
  });
  const timedOut = Boolean(res.error && res.error.code === 'ETIMEDOUT');
  return {
    exitCode: typeof res.status === 'number' ? res.status : timedOut ? 124 : 1,
    timedOut,
    durationMs: Date.now() - t0,
    stdout: String(res.stdout || '').slice(0, 1200),
    stderr: String(res.stderr || (res.error ? res.error.message : '')).slice(0, 1200),
  };
}

export function runReproTestRedGreen({
  worktreeDir,
  baseRef = 'HEAD',
  reproTestCommand = '',
  changedFiles = [],
  timeoutMs = 20_000,
} = {}) {
  const cmd = String(reproTestCommand || '').trim();
  if (!cmd) {
    return { ok: true, skipped: true, baseRedRan: false, patchGreenRan: false };
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-repro-base-'));
  try {
    const baseMat = materializeBaseCommit(worktreeDir, baseRef, tmpDir);
    if (!baseMat.ok) {
      return {
        ok: false,
        skipped: true,
        error: baseMat.error,
        baseRedRan: false,
        patchGreenRan: false,
      };
    }
    const overlaidTests = overlayTestFiles(worktreeDir, tmpDir, changedFiles);
    const baseRun = runShellTest(cmd, tmpDir, timeoutMs);
    const patchRun = runShellTest(cmd, worktreeDir, timeoutMs);
    if (baseRun.rejected || patchRun.rejected) {
      return {
        ok: false,
        skipped: true,
        error: baseRun.stderr || patchRun.stderr || 'Disallowed reproTestCommand binary.',
        baseRedRan: false,
        patchGreenRan: false,
      };
    }
    return {
      ok: true,
      skipped: false,
      reproTestCommand: cmd,
      overlaidTests,
      baseRedRan: true,
      baseExitCode: baseRun.exitCode,
      baseDurationMs: baseRun.durationMs,
      patchGreenRan: true,
      patchExitCode: patchRun.exitCode,
      patchDurationMs: patchRun.durationMs,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        console.warn(`[coding-mutation-runner] Failed cleaning mutation sandbox dir ${tmpDir}:`, String(err?.message || err));
      }
    }
  }
}

export function runHunkMutationSuite({
  worktreeDir,
  diffText = '',
  testCommand = '',
  maxMutants = DEFAULT_MAX_MUTANTS,
  minKillScore = DEFAULT_MIN_MUTATION_KILL_SCORE,
  timeoutMs = 15_000,
  testsPassed = true,
} = {}) {
  const cmd = String(testCommand || '').trim();
  if (!cmd) {
    return computeMutationKillReport([], {
      skipped: true,
      skippedReason: 'No testCommand provided for mutation check.',
      minKillScore,
    });
  }

  const changedLines = parseChangedAddedLinesFromDiff(diffText);
  const changedPaths = Object.keys(changedLines);
  if (changedPaths.length === 0) {
    return computeMutationKillReport([], {
      skipped: true,
      skippedReason: 'No non-test added/modified code lines found in diff.',
      minKillScore,
    });
  }

  const fileContents = new Map();
  for (const rel of changedPaths) {
    const abs = path.join(worktreeDir, rel);
    try {
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        fileContents.set(rel, fs.readFileSync(abs, 'utf8'));
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        console.warn(`[coding-mutation-runner] Failed reading target file ${rel}:`, String(err?.message || err));
      }
    }
  }

  const mutants = generateHunkMutants(fileContents, changedLines, { maxMutants });
  if (mutants.length === 0) {
    return computeMutationKillReport([], {
      skipped: true,
      skippedReason: 'No safe mutation operators matched changed hunk lines.',
      minKillScore,
    });
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-mut-'));
  try {
    copyDirClean(worktreeDir, tmpDir);
    const results = [];
    for (const mut of mutants) {
      const origContent = fileContents.get(mut.path);
      if (typeof origContent !== 'string') continue;
      const mutatedContent = applyHunkMutantToText(origContent, mut);
      if (mutatedContent === null) {
        results.push({
          mutantId: mut.id,
          path: mut.path,
          line: mut.line,
          operator: mut.operator,
          status: 'error',
          exitCode: 1,
          durationMs: 0,
          description: mut.description,
          originalLine: mut.originalLine,
          mutatedLine: mut.mutatedLine,
        });
        continue;
      }
      const targetAbs = path.join(tmpDir, mut.path);
      try {
        fs.writeFileSync(targetAbs, mutatedContent, 'utf8');
        const execRes = runShellTest(cmd, tmpDir, timeoutMs);
        const status = execRes.rejected
          ? 'error'
          : execRes.timedOut
            ? 'timeout'
            : execRes.exitCode === 0
              ? 'survived'
              : 'killed';
        results.push({
          mutantId: mut.id,
          path: mut.path,
          line: mut.line,
          operator: mut.operator,
          status,
          exitCode: execRes.exitCode,
          durationMs: execRes.durationMs,
          description: mut.description,
          originalLine: mut.originalLine,
          mutatedLine: mut.mutatedLine,
        });
      } finally {
        try {
          fs.writeFileSync(targetAbs, origContent, 'utf8');
        } catch (err) {
          console.warn(`[coding-mutation-runner] Failed restoring mutated file ${targetAbs}:`, String(err?.message || err));
        }
      }
    }
    return computeMutationKillReport(results, {
      totalGenerated: mutants.length,
      minKillScore,
      testsPassed,
    });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        console.warn(`[coding-mutation-runner] Failed cleaning mutation temp dir ${tmpDir}:`, String(err?.message || err));
      }
    }
  }
}
