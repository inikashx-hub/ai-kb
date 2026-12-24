#!/usr/bin/env node
/**
 * bin/aikb-code.mjs
 *
 * Step 8: Thin Headless CLI + Auto-Bootstrap (SetUpAgent, arXiv:2503.07701).
 * Exposes `detect`, `run`, `fix`, `diff`, `ship`, and `bench --json` over
 * server-coding.mjs and code/eval-harness.mjs for terminal & CI usage.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createCodingSessionManager, discoverRepoRulesFromDir } from '../server-coding.mjs';
import { localizeRelevantFiles } from '../code/repo-graph.mjs';
import { runGitRetrievalEval, runPtaIrtRegressionSuite } from '../code/eval-harness.mjs';
import { evaluateRepoPolicies, splitCodingShellCommand } from '../web/lib/coding-session-core.mjs';
import { SKIP_DIRS as BASE_SKIP_DIRS } from '../lib/coding-worktree-helpers.mjs';

const MAX_READ_BYTES = 64 * 1024;

function readSafeRepoFile(realRoot, relPath) {
  try {
    const full = path.join(realRoot, relPath);
    if (!fs.existsSync(full)) return null;
    const lst = fs.lstatSync(full);
    if (lst.isSymbolicLink() || !lst.isFile() || lst.size > MAX_READ_BYTES) return null;
    const realFile = fs.realpathSync(full);
    if (realFile !== realRoot && !realFile.startsWith(realRoot + path.sep)) return null;
    return fs.readFileSync(realFile, 'utf8');
  } catch {
    return null;
  }
}

function collectRepoTextFiles(realRoot, maxFiles = 200) {
  const files = new Map();
  const skipDirs = new Set([...BASE_SKIP_DIRS, '.data', 'target', 'vendor']);
  const walk = (dir, depth) => {
    if (depth > 5 || files.size >= maxFiles) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (files.size >= maxFiles) break;
      if (skipDirs.has(ent.name)) continue;
      if (ent.name.startsWith('.') && ent.name !== '.env.example') continue;
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && /\.(?:m?js|cjs|jsx|ts|tsx|py|go|rs|json|md|yml|yaml|toml)$/i.test(ent.name)) {
        try {
          const st = fs.statSync(full);
          if (st.size > MAX_READ_BYTES) continue;
          const rel = path.relative(realRoot, full).split(path.sep).join('/');
          files.set(rel, fs.readFileSync(full, 'utf8'));
        } catch (err) {
          if (err?.code !== 'ENOENT' && err?.code !== 'EACCES') {
            console.warn(`[aikb-code] Skipped unreadable file ${full}:`, String(err?.message || err));
          }
        }
      }
    }
  };
  walk(realRoot, 0);
  return files;
}

/**
 * SetUpAgent-style lightweight dependency & test-runner detector.
 * Inspects package.json, pyproject.toml, go.mod, and Cargo.toml with zero config.
 */
export function detectRepoBootstrapConfig(repoDir = process.cwd()) {
  const resolved = path.resolve(String(repoDir || process.cwd()));
  if (!fs.existsSync(resolved)) {
    return { ok: false, repoDir: resolved, error: `Directory not found: ${resolved}`, ecosystems: [] };
  }
  const realRoot = fs.realpathSync(resolved);
  const ecosystems = [];
  const detectedFiles = [];
  let packageManager = '';
  let testCommand = '';
  let lintCommand = '';
  let buildCommand = '';

  const pkgRaw = readSafeRepoFile(realRoot, 'package.json');
  if (pkgRaw !== null) {
    detectedFiles.push('package.json');
    ecosystems.push('node');
    packageManager = fs.existsSync(path.join(realRoot, 'pnpm-lock.yaml'))
      ? 'pnpm'
      : fs.existsSync(path.join(realRoot, 'yarn.lock'))
        ? 'yarn'
        : fs.existsSync(path.join(realRoot, 'bun.lockb')) || fs.existsSync(path.join(realRoot, 'bun.lock'))
          ? 'bun'
          : 'npm';
    const runPrefix = packageManager === 'npm' || packageManager === 'bun' ? `${packageManager} run` : packageManager;
    try {
      const pkg = JSON.parse(pkgRaw);
      const scripts = pkg?.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
      const testScript = String(scripts.test || '').trim();
      if (testScript && !/no test specified/i.test(testScript)) {
        testCommand = packageManager === 'npm' ? 'npm test' : `${packageManager} test`;
      }
      if (scripts.lint) lintCommand = `${runPrefix} lint`;
      else if (scripts.typecheck) lintCommand = `${runPrefix} typecheck`;
      if (scripts.build) buildCommand = `${runPrefix} build`;
    } catch (err) {
      console.warn(`[aikb-code] Failed parsing package.json in ${realRoot}:`, String(err?.message || err));
    }
  }

  const pyRaw = readSafeRepoFile(realRoot, 'pyproject.toml');
  if (pyRaw !== null) {
    detectedFiles.push('pyproject.toml');
    ecosystems.push('python');
    const usesPoetry = /\[tool\.poetry\]/i.test(pyRaw);
    const usesUv = fs.existsSync(path.join(realRoot, 'uv.lock'));
    const pyExec = usesUv ? 'uv run' : usesPoetry ? 'poetry run' : '';
    if (!packageManager) packageManager = usesUv ? 'uv' : usesPoetry ? 'poetry' : 'pip';
    if (!testCommand) {
      testCommand = /pytest/i.test(pyRaw)
        ? `${pyExec ? `${pyExec} ` : ''}pytest`
        : 'python3 -m unittest';
    }
    if (!lintCommand) {
      if (/ruff/i.test(pyRaw)) lintCommand = `${pyExec ? `${pyExec} ` : ''}ruff check .`;
      else if (/mypy/i.test(pyRaw)) lintCommand = `${pyExec ? `${pyExec} ` : ''}mypy .`;
    }
  }

  const goRaw = readSafeRepoFile(realRoot, 'go.mod');
  if (goRaw !== null) {
    detectedFiles.push('go.mod');
    ecosystems.push('go');
    if (!packageManager) packageManager = 'go';
    if (!testCommand) testCommand = 'go test ./...';
    if (!lintCommand) lintCommand = 'go vet ./...';
    if (!buildCommand) buildCommand = 'go build ./...';
  }

  const cargoRaw = readSafeRepoFile(realRoot, 'Cargo.toml');
  if (cargoRaw !== null) {
    detectedFiles.push('Cargo.toml');
    ecosystems.push('rust');
    if (!packageManager) packageManager = 'cargo';
    if (!testCommand) testCommand = 'cargo test';
    if (!lintCommand) lintCommand = 'cargo clippy --all-targets';
    if (!buildCommand) buildCommand = 'cargo check';
  }

  return {
    ok: true,
    repoDir: realRoot,
    ecosystems,
    primaryEcosystem: ecosystems[0] || 'unknown',
    packageManager: packageManager || 'unknown',
    detectedFiles,
    testCommand,
    lintCommand,
    buildCommand,
  };
}

export function parseCliArgs(argv = []) {
  const out = {
    command: 'help',
    positionals: [],
    repoDir: process.cwd(),
    json: false,
    commits: 50,
    suiteOnly: false,
    approved: false,
    runTests: false,
    topK: 5,
    cmdOverride: '',
    commitMessage: '',
    prTitle: '',
    prBody: '',
    devServerUrl: '',
  };
  const rest = Array.isArray(argv) ? argv.map(String) : [];
  let startIdx = 0;
  if (rest[0] && !rest[0].startsWith('-')) {
    out.command = rest[0].toLowerCase();
    startIdx = 1;
  }
  for (let i = startIdx; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--json') out.json = true;
    else if (a === '--suite') out.suiteOnly = true;
    else if (a === '--approved') out.approved = true;
    else if (a === '--run-tests') out.runTests = true;
    else if (a === '--repo' && rest[i + 1]) out.repoDir = rest[++i];
    else if (a === '--cmd' && rest[i + 1]) out.cmdOverride = rest[++i];
    else if (a === '--commit-message' && rest[i + 1]) out.commitMessage = rest[++i];
    else if (a === '--pr-title' && rest[i + 1]) out.prTitle = rest[++i];
    else if (a === '--pr-body' && rest[i + 1]) out.prBody = rest[++i];
    else if (a === '--dev-server' && rest[i + 1]) out.devServerUrl = rest[++i];
    else if (a === '--commits' && rest[i + 1]) out.commits = Math.max(1, Math.min(200, Number(rest[++i]) || 50));
    else if (a === '--top-k' && rest[i + 1]) out.topK = Math.max(1, Math.min(20, Number(rest[++i]) || 5));
    else if (a === '--help' || a === '-h') out.command = 'help';
    else if (!a.startsWith('-')) out.positionals.push(a);
  }
  return out;
}

function runGit(repoDir, args) {
  const res = spawnSync('git', args, { cwd: repoDir, encoding: 'utf8', timeout: 15_000, maxBuffer: 8 * 1024 * 1024 });
  return { ok: res.status === 0, stdout: String(res.stdout || ''), stderr: String(res.stderr || '') };
}

async function withTempSession(repoDir, fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-cli-'));
  const baseDir = path.join(tmpRoot, 'repos');
  const dataDir = path.join(tmpRoot, 'data');
  const wsId = 'cli';
  fs.mkdirSync(baseDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.symlinkSync(path.resolve(repoDir), path.join(baseDir, wsId));
  const manager = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir });
  let sessionId = '';
  try {
    const started = await manager.startSession({ workspaceId: wsId, title: 'aikb-code CLI' });
    if (!started.ok) return started;
    sessionId = started.session.sessionId;
    return await fn(manager, wsId, sessionId, started.session);
  } finally {
    if (sessionId) {
      await manager.closeSession({ workspaceId: wsId, sessionId, removeBranch: true }).catch(err => {
        console.warn(`[aikb-code] Cleanup closeSession failed for ${sessionId}:`, String(err?.message || err));
      });
    }
    manager.dispose?.();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

export async function runCli(argv = []) {
  const args = parseCliArgs(argv);
  const repoDir = path.resolve(args.repoDir || process.cwd());

  if (args.command === 'help') {
    return {
      exitCode: 0,
      payload: {
        ok: true,
        usage: 'aikb-code <detect|run|fix|diff|ship|bench> [--repo <dir>] [--json] [--commits 50] [--suite] [--run-tests] [--approved]',
      },
      text: [
        'aikb-code — Headless Coding Agent CLI',
        '  detect  [--repo <dir>] [--json]                   Auto-detect ecosystem & test/lint/build commands',
        '  run     [--repo <dir>] [--cmd <cmd>] [--approved] Run auto-detected (or custom) check command in session',
        '  fix     <task> [--repo <dir>] [--top-k 5]         Localize target files & repo policies for a task',
        '  diff    [--repo <dir>] [--json]                   Show git diff summary & evaluate repo policies',
        '  ship    [--repo <dir>] [--run-tests] [--json]     Run ship checklist (diagnostics, security, policy)',
        '  bench   [--repo <dir>] [--commits 50] [--suite]   Run git recall@5 eval + 20-task PTA-IRT suite',
      ].join('\n'),
    };
  }

  if (args.command === 'detect' || args.command === 'bootstrap') {
    const cfg = detectRepoBootstrapConfig(repoDir);
    return {
      exitCode: cfg.ok ? 0 : 1,
      payload: cfg,
      text: cfg.ok
        ? `ecosystem=${cfg.primaryEcosystem} pm=${cfg.packageManager} test="${cfg.testCommand || '-'}" lint="${cfg.lintCommand || '-'}" build="${cfg.buildCommand || '-'}"`
        : cfg.error,
    };
  }

  if (args.command === 'bench') {
    const isGit = runGit(repoDir, ['rev-parse', '--is-inside-work-tree']).stdout.trim() === 'true';
    const retrieval = !args.suiteOnly && isGit ? runGitRetrievalEval(repoDir, { maxCommits: args.commits, topK: args.topK }) : null;
    const suite = await runPtaIrtRegressionSuite();
    const ok = suite.ok && (retrieval === null || retrieval.ok);
    const payload = { ok, retrieval, suite };
    return {
      exitCode: ok ? 0 : 1,
      payload,
      text: [retrieval ? retrieval.summary : 'Git retrieval skipped (use a git repo without --suite).', suite.summary].join('\n'),
    };
  }

  if (args.command === 'fix') {
    const task = args.positionals.join(' ').trim();
    if (!task) {
      return { exitCode: 2, payload: { ok: false, error: 'Missing task description: aikb-code fix "<task>"' }, text: 'Error: missing task description.' };
    }
    const realRoot = fs.realpathSync(repoDir);
    const files = collectRepoTextFiles(realRoot);
    const localized = localizeRelevantFiles(files, task, { files, topK: args.topK });
    const rules = discoverRepoRulesFromDir(realRoot);
    const payload = {
      ok: true,
      task,
      bootstrap: detectRepoBootstrapConfig(realRoot),
      localized: localized.results,
      ruleFiles: (rules.files || []).map(f => f.path),
      policyRuleCount: rules.policies?.ruleCount || 0,
    };
    return { exitCode: 0, payload, text: `${localized.promptContext}\nRules loaded: ${payload.ruleFiles.length} (${payload.policyRuleCount} policy rule(s))` };
  }

  if (args.command === 'diff') {
    const realRoot = fs.realpathSync(repoDir);
    const isGit = runGit(realRoot, ['rev-parse', '--is-inside-work-tree']).stdout.trim() === 'true';
    if (!isGit) {
      return { exitCode: 1, payload: { ok: false, reason: 'not_a_git_repo', error: `Not a git repository: ${realRoot}` }, text: `Not a git repository: ${realRoot}` };
    }
    const namesRes = runGit(realRoot, ['diff', '--name-only', 'HEAD']);
    const untrackedRes = runGit(realRoot, ['ls-files', '--others', '--exclude-standard']);
    const diffRes = runGit(realRoot, ['diff', 'HEAD']);
    const changedFiles = Array.from(new Set(
      [...namesRes.stdout.split(/\r?\n/), ...untrackedRes.stdout.split(/\r?\n/)].map(s => s.trim()).filter(Boolean)
    )).sort();
    const rules = discoverRepoRulesFromDir(realRoot);
    const policyReport = evaluateRepoPolicies(rules.policies || {}, {
      changedFiles,
      diffText: diffRes.stdout,
      commitMessage: args.commitMessage,
      prTitle: args.prTitle,
      prBody: args.prBody,
    });
    const payload = { ok: policyReport.ok, changedFiles, diffBytes: diffRes.stdout.length, repoPolicies: policyReport };
    return {
      exitCode: policyReport.ok ? 0 : 1,
      payload,
      text: `${changedFiles.length} changed file(s). ${policyReport.summary}${policyReport.actionableDiff ? `\n${policyReport.actionableDiff}` : ''}`,
    };
  }

  if (args.command === 'run') {
    const bootstrap = detectRepoBootstrapConfig(repoDir);
    const cmdLine = (args.cmdOverride || bootstrap.testCommand || bootstrap.lintCommand || '').trim();
    if (!cmdLine) {
      return { exitCode: 1, payload: { ok: false, error: 'No check/test command detected; pass --cmd "<command>".', bootstrap }, text: 'No check/test command detected; pass --cmd.' };
    }
    const parsed = splitCodingShellCommand(cmdLine);
    if (!parsed.command) {
      return { exitCode: 2, payload: { ok: false, error: `Invalid command: ${cmdLine}` }, text: `Invalid command: ${cmdLine}` };
    }
    const res = await withTempSession(repoDir, (manager, wsId, sessionId) =>
      manager.execInSession({
        workspaceId: wsId,
        sessionId,
        command: parsed.command,
        args: parsed.args || [],
        approved: args.approved,
        timeoutMs: 45_000,
      })
    );
    return {
      exitCode: res.ok ? 0 : 1,
      payload: { ...res, command: cmdLine, bootstrap },
      text: res.ok ? `OK (${cmdLine})\n${String(res.stdout || '').trim()}` : `FAIL (${cmdLine}): ${res.error || res.stderr || 'non-zero exit'}`,
    };
  }

  if (args.command === 'ship') {
    const bootstrap = detectRepoBootstrapConfig(repoDir);
    const res = await withTempSession(repoDir, (manager, wsId, sessionId) =>
      manager.runShipChecks({
        workspaceId: wsId,
        sessionId,
        runTests: args.runTests,
        testCommand: args.cmdOverride || bootstrap.testCommand || 'npm test',
        devServerUrl: args.devServerUrl,
        commitMessage: args.commitMessage,
        prTitle: args.prTitle,
        prBody: args.prBody,
      })
    );
    const ready = Boolean(res.ok && res.checklist?.ready);
    return {
      exitCode: ready ? 0 : 1,
      payload: { ...res, bootstrap },
      text: res.ok ? `${res.checklist.summary} (${res.checklist.passedCount}/${res.checklist.totalCount} passed)` : `Ship check failed: ${res.error}`,
    };
  }

  return { exitCode: 2, payload: { ok: false, error: `Unknown command "${args.command}".` }, text: `Unknown command "${args.command}". Run with --help.` };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const wantJson = argv.includes('--json');
  runCli(argv).then(result => {
    if (wantJson) console.log(JSON.stringify(result.payload, null, 2));
    else console.log(result.text);
    process.exit(result.exitCode);
  }).catch(err => {
    const msg = String(err?.message || err);
    if (wantJson) console.log(JSON.stringify({ ok: false, error: msg }));
    else console.error(msg);
    process.exit(1);
  });
}
