import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { detectRepoBootstrapConfig, parseCliArgs, runCli } from '../bin/aikb-code.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initGitRepo(dir, files = {}) {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'cli@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'CLI Test'], { cwd: dir, stdio: 'ignore' });
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'chore: init'], { cwd: dir, stdio: 'ignore' });
}

test('detectRepoBootstrapConfig auto-detects Node, Python, Go, and Rust toolchains', () => {
  const nodeDir = makeTempDir('aikb-boot-node-');
  const pyDir = makeTempDir('aikb-boot-py-');
  const goDir = makeTempDir('aikb-boot-go-');
  const rustDir = makeTempDir('aikb-boot-rust-');
  try {
    fs.writeFileSync(
      path.join(nodeDir, 'package.json'),
      JSON.stringify({ scripts: { test: 'node --test', lint: 'tsc --noEmit', build: 'vite build' } }),
      'utf8'
    );
    fs.writeFileSync(path.join(nodeDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n', 'utf8');
    const nCfg = detectRepoBootstrapConfig(nodeDir);
    assert.equal(nCfg.primaryEcosystem, 'node');
    assert.equal(nCfg.packageManager, 'pnpm');
    assert.equal(nCfg.testCommand, 'pnpm test');
    assert.equal(nCfg.lintCommand, 'pnpm lint');
    assert.equal(nCfg.buildCommand, 'pnpm build');

    fs.writeFileSync(path.join(pyDir, 'pyproject.toml'), '[tool.poetry]\nname = "app"\n[tool.pytest.ini_options]\n[tool.ruff]\n', 'utf8');
    const pCfg = detectRepoBootstrapConfig(pyDir);
    assert.equal(pCfg.primaryEcosystem, 'python');
    assert.equal(pCfg.packageManager, 'poetry');
    assert.equal(pCfg.testCommand, 'poetry run pytest');
    assert.equal(pCfg.lintCommand, 'poetry run ruff check .');

    fs.writeFileSync(path.join(goDir, 'go.mod'), 'module example.com/app\ngo 1.22\n', 'utf8');
    const gCfg = detectRepoBootstrapConfig(goDir);
    assert.equal(gCfg.primaryEcosystem, 'go');
    assert.equal(gCfg.testCommand, 'go test ./...');
    assert.equal(gCfg.lintCommand, 'go vet ./...');
    assert.equal(gCfg.buildCommand, 'go build ./...');

    fs.writeFileSync(path.join(rustDir, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n', 'utf8');
    const rCfg = detectRepoBootstrapConfig(rustDir);
    assert.equal(rCfg.primaryEcosystem, 'rust');
    assert.equal(rCfg.testCommand, 'cargo test');
    assert.equal(rCfg.lintCommand, 'cargo clippy --all-targets');
    assert.equal(rCfg.buildCommand, 'cargo check');
  } finally {
    fs.rmSync(nodeDir, { recursive: true, force: true });
    fs.rmSync(pyDir, { recursive: true, force: true });
    fs.rmSync(goDir, { recursive: true, force: true });
    fs.rmSync(rustDir, { recursive: true, force: true });
  }
});

test('parseCliArgs parses commands, positionals, and CI flags cleanly', () => {
  const parsed = parseCliArgs(['bench', '--repo', '/tmp/r', '--commits', '25', '--suite', '--json']);
  assert.equal(parsed.command, 'bench');
  assert.equal(parsed.repoDir, '/tmp/r');
  assert.equal(parsed.commits, 25);
  assert.equal(parsed.suiteOnly, true);
  assert.equal(parsed.json, true);

  const fixArgs = parseCliArgs(['fix', 'broken', 'tax', 'rounding', '--top-k', '3']);
  assert.equal(fixArgs.command, 'fix');
  assert.deepEqual(fixArgs.positionals, ['broken', 'tax', 'rounding']);
  assert.equal(fixArgs.topK, 3);
});

test('aikb-code CLI executes detect, fix, diff, ship, run, and bench --json end-to-end', async () => {
  const repoDir = makeTempDir('aikb-cli-repo-');
  try {
    initGitRepo(repoDir, {
      'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }),
      'AGENTS.md': '- Do not modify infra/**\n- Use conventional commits\n',
      'src/tax.js': 'export function computeTax(amount) { return amount * 0.08; }\n',
      'infra/prod.json': '{"replicas":1}\n',
    });

    // 1. detect
    const det = await runCli(['detect', '--repo', repoDir, '--json']);
    assert.equal(det.exitCode, 0);
    assert.equal(det.payload.testCommand, 'npm test');

    // 2. fix (zero-LLM localization + rules)
    const fx = await runCli(['fix', 'computeTax rounding', '--repo', repoDir, '--json']);
    assert.equal(fx.exitCode, 0);
    assert.equal(fx.payload.localized[0].path, 'src/tax.js');
    assert.ok(fx.payload.ruleFiles.includes('AGENTS.md'));

    // 3. diff catches policy violation on forbidden path
    fs.writeFileSync(path.join(repoDir, 'infra/prod.json'), '{"replicas":9}\n', 'utf8');
    const dfFail = await runCli(['diff', '--repo', repoDir, '--commit-message', 'bad msg', '--json']);
    assert.equal(dfFail.exitCode, 1);
    assert.equal(dfFail.payload.repoPolicies.ok, false);
    assert.match(dfFail.payload.repoPolicies.actionableDiff, /forbidden_paths/);

    // Revert forbidden path and verify clean diff exits 0
    execFileSync('git', ['checkout', '--', 'infra/prod.json'], { cwd: repoDir, stdio: 'ignore' });
    const dfOk = await runCli(['diff', '--repo', repoDir, '--commit-message', 'fix(tax): clean up', '--json']);
    assert.equal(dfOk.exitCode, 0);
    assert.equal(dfOk.payload.repoPolicies.ok, true);

    // 4. ship
    const shipRes = await runCli(['ship', '--repo', repoDir, '--commit-message', 'fix(tax): verify', '--json']);
    assert.equal(shipRes.exitCode, 0);
    assert.equal(shipRes.payload.checklist.ready, true);

    // 5. run (requires --approved for execInSession)
    const runBlocked = await runCli(['run', '--repo', repoDir, '--cmd', 'node -e "console.log(42)"', '--json']);
    assert.equal(runBlocked.exitCode, 1);
    const runOk = await runCli(['run', '--repo', repoDir, '--cmd', 'node -e "console.log(42)"', '--approved', '--json']);
    assert.equal(runOk.exitCode, 0);
    assert.equal(runOk.payload.stdout.trim(), '42');

    // 6. bench --suite --json spawned as real CLI subprocess
    const rawOut = execFileSync(process.execPath, ['bin/aikb-code.mjs', 'bench', '--suite', '--json'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const benchJson = JSON.parse(rawOut);
    assert.equal(benchJson.ok, true);
    assert.equal(benchJson.suite.totalTasks, 20);
    assert.equal(benchJson.suite.passedCount, 20);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});
