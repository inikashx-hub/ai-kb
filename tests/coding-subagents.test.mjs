import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  CODING_READ_TOOL_NAMES,
  CODING_WRITE_TOOL_NAMES,
  checkSymbolSignatureCompatibility,
  computeTaskBoardReadiness,
  createLeaseRecord,
  detectTaskBoardDagCycle,
  evaluateWriteLeaseConflict,
  extractExportedSignatures,
  getCodingToolDeclarations,
  isToolAllowedInPlanMode,
  normalizeSubagentSummary,
  parseSubagentFrontmatter,
  pruneExpiredLeases,
  resolveSubagentModelTier,
  resolveSubagentToolAllowlist,
} from '../web/lib/coding-session-core.mjs';
import { createCodingSessionManager } from '../server-coding.mjs';

function runGit(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  }
  return String(r.stdout || '').trim();
}

function makeTempGitRepo(prefix = 'aikb-subagent-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  runGit(dir, ['init', '-b', 'main']);
  runGit(dir, ['config', 'user.email', 'test@example.com']);
  runGit(dir, ['config', 'user.name', 'Test User']);
  return dir;
}

test('parseSubagentFrontmatter parses inline & bullet lists, tiers, isolation, and clamps maxRounds', () => {
  const md = [
    '---',
    'name: Security_Auditor',
    'description: Audits diffs for security issues',
    'tools: [code_read_file, code_grep, code_git_pr]',
    'disallowedTools:',
    '  - code_exec',
    '  - code_write_file',
    'model: gemini-flash-lite',
    'isolation: worktree',
    'maxRounds: 999',
    '---',
    'Inspect changed files carefully and report only concrete findings.',
  ].join('\n');

  const def = parseSubagentFrontmatter(md, '.claude/agents/sec.md', 'claude');
  assert.equal(def.name, 'Security_Auditor');
  assert.equal(def.isolation, 'worktree');
  assert.equal(def.maxRounds, 48);
  assert.deepEqual(def.tools, ['code_read_file', 'code_grep', 'code_git_pr']);
  assert.deepEqual(def.disallowedTools, ['code_exec', 'code_write_file']);
  assert.match(def.instructions, /concrete findings/);
  assert.equal(resolveSubagentModelTier('gemini-flash-lite'), 'fast');
  assert.equal(resolveSubagentModelTier('opus-4'), 'frontier');
  assert.equal(resolveSubagentModelTier('sonnet'), 'frontier');
  assert.equal(resolveSubagentModelTier('inherit'), 'balanced');

  const missingDesc = parseSubagentFrontmatter('---\nname: broken\n---\nbody', '.agents/broken.md', 'repo');
  assert.ok(missingDesc.issues.some(i => /description/i.test(i)));
});

test('resolveSubagentToolAllowlist enforces parent ceiling, disallowedTools, and HITL default strip', () => {
  const eff = resolveSubagentToolAllowlist(
    { tools: ['code_read_file', 'code_edit_file', 'code_git_pr', 'secret_admin_tool'], disallowedTools: ['code_edit_file'] },
    ['code_read_file', 'code_edit_file', 'code_git_pr', 'code_grep']
  );
  assert.deepEqual(eff, ['code_read_file']);

  const withHitl = resolveSubagentToolAllowlist(
    { tools: ['code_read_file', 'code_git_pr'], disallowedTools: [] },
    ['code_read_file', 'code_git_pr'],
    { allowHitlTools: true }
  );
  assert.deepEqual(withHitl, ['code_read_file', 'code_git_pr']);
});

test('normalizeSubagentSummary bounds payload and clamps confidence', () => {
  const sum = normalizeSubagentSummary({
    status: 'completed',
    findings: ['Found null check bug', ''],
    changedFiles: ['src/a.ts', '../etc/passwd', 'src/a.ts'],
    branch: 'sub/fix-a',
    verification: { passed: true, summary: 'All tests pass', checksRun: ['node --test'] },
    confidence: 1.7,
  });
  assert.equal(sum.status, 'completed');
  assert.deepEqual(sum.findings, ['Found null check bug']);
  assert.deepEqual(sum.changedFiles, ['src/a.ts']);
  assert.equal(sum.confidence, 1);

  const badStatus = normalizeSubagentSummary({ status: 'bogus' });
  assert.equal(badStatus.status, 'completed');
});

test('STORM advisory write-time leases detect file/symbol conflicts, allow re-entry, and prune expired', () => {
  const now = Date.now();
  const badPath = createLeaseRecord({ owner: 'agent-a', path: '../secret' });
  assert.equal(badPath.ok, false);

  const symLease = createLeaseRecord({ owner: 'agent-a', path: 'src/math.ts', symbol: 'add', ttlMs: 10_000 });
  assert.equal(symLease.ok, true);
  const leases = [symLease.lease];

  // Different symbol on same file allowed
  assert.equal(evaluateWriteLeaseConflict(leases, { owner: 'agent-b', path: 'src/math.ts', symbol: 'sub' }).allowed, true);
  // Same symbol by different owner blocked
  assert.equal(evaluateWriteLeaseConflict(leases, { owner: 'agent-b', path: 'src/math.ts', symbol: 'add' }).allowed, false);
  // Whole-file write by different owner conflicts with symbol lease
  assert.equal(evaluateWriteLeaseConflict(leases, { owner: 'agent-b', path: 'src/math.ts' }).allowed, false);
  // Re-entrant write by same owner allowed
  assert.equal(evaluateWriteLeaseConflict(leases, { owner: 'agent-a', path: 'src/math.ts' }).allowed, true);
  // After TTL expires, lease is pruned cleanly
  assert.equal(pruneExpiredLeases(leases, now + 20_000).length, 0);
  const pruned = pruneExpiredLeases(leases, now + 20_000);
  assert.equal(evaluateWriteLeaseConflict(pruned, { owner: 'agent-b', path: 'src/math.ts', symbol: 'add' }).allowed, true);
});

test('extractExportedSignatures & checkSymbolSignatureCompatibility flag breaking drift', () => {
  const base = 'export function calc(a, b) { return a + b; }\nexport const scale = (x) => x * 2;\nexport class Engine {}\n';
  const parent = 'export function calc(a, b, mode = "add") { return a + b; }\nexport const scale = (x) => x * 2;\nexport class Engine {}\n';
  const child = 'export function calc(a, b, opts) { return a + b; }\nexport class Engine {}\n';

  const sigs = extractExportedSignatures(base);
  assert.equal(sigs.size, 3);
  const issues = checkSymbolSignatureCompatibility('src/calc.js', base, parent, child);
  assert.ok(issues.some(i => i.symbol === 'scale' && i.severity === 'error' && /removed/i.test(i.message)));
  assert.ok(issues.some(i => i.symbol === 'calc' && i.severity === 'error' && /diverged/i.test(i.message)));
});

test('detectTaskBoardDagCycle and computeTaskBoardReadiness validate DAG structure & quarantine', () => {
  const tasks = [
    { id: 't1', status: 'done', blockedBy: [] },
    { id: 't2', status: 'todo', blockedBy: ['t1'] },
    { id: 't3', status: 'blocked', blockedBy: ['t2'] },
    { id: 't4', status: 'quarantined', blockedBy: [], quarantined: true },
  ];
  assert.equal(detectTaskBoardDagCycle(tasks, 't1', ['t3']), true);
  assert.equal(detectTaskBoardDagCycle(tasks, 't2', ['t2']), true);
  assert.equal(detectTaskBoardDagCycle(tasks, 't5', ['t2']), false);

  const ready = computeTaskBoardReadiness(tasks);
  assert.equal(ready.doneCount, 1);
  assert.equal(ready.totalCount, 4);
  assert.deepEqual(ready.readyIds, ['t2']);
  assert.deepEqual(ready.blockedIds, ['t3']);
  assert.deepEqual(ready.quarantinedIds, ['t4']);
});

test('server-coding.mjs end-to-end: subagent discovery (symlink-confined), persisted leases, and 3-layer pre-merge gate', async () => {
  const repoDir = makeTempGitRepo('aikb-p3-repo-');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-p3-data-'));
  const outsideMd = path.join(dataDir, 'outside-agent.md');
  fs.writeFileSync(outsideMd, '---\nname: leak\ndescription: escaped symlink\n---\nLeak.\n');

  try {
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, '.claude', 'agents'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'src', 'math.js'), 'export function add(a, b) { return a + b; }\nexport function sub(a, b) { return a - b; }\n');
    fs.writeFileSync(path.join(repoDir, 'src', 'util.js'), 'export function greet(name) { return `hi ${name}`; }\n');
    fs.writeFileSync(
      path.join(repoDir, '.claude', 'agents', 'reviewer.md'),
      '---\nname: reviewer\ndescription: Reviews code diffs\ntools: code_read_file, code_grep, code_git_pr\nmodel: flash\nisolation: worktree\nmaxRounds: 8\n---\nAudit patches read-only.\n'
    );
    fs.writeFileSync(
      path.join(repoDir, '.agents', 'fixer.md'),
      '---\nname: fixer\ndescription: Fixes failing tests\nmodel: pro\nisolation: worktree\n---\nApply minimal fixes.\n'
    );
    try {
      fs.symlinkSync(outsideMd, path.join(repoDir, '.agents', 'leak.md'));
    } catch {}
    runGit(repoDir, ['add', '-A']);
    runGit(repoDir, ['commit', '-m', 'init p3 repo']);

    const wsBase = path.join(dataDir, 'bases');
    fs.mkdirSync(wsBase, { recursive: true });
    fs.symlinkSync(repoDir, path.join(wsBase, 'ws_p3'));

    const mgr = createCodingSessionManager({ defaultBaseDir: wsBase, dataDir });
    const parent = await mgr.startSession({ workspaceId: 'ws_p3', title: 'Parent coordinator' });
    assert.equal(parent.ok, true);

    // 1. Subagent discovery ignores symlink escapes and resolves allowlist without HITL code_git_pr
    const disc = mgr.discoverSubagents({ workspaceId: 'ws_p3', sessionId: parent.session.sessionId });
    assert.equal(disc.ok, true);
    assert.ok(disc.subagents.some(a => a.name === 'reviewer' && a.model === 'flash'));
    assert.ok(disc.subagents.some(a => a.name === 'fixer' && a.model === 'pro'));
    assert.equal(disc.subagents.some(a => a.name === 'leak'), false);

    const resolved = mgr.resolveSubagentDefinition({
      workspaceId: 'ws_p3',
      sessionId: parent.session.sessionId,
      name: 'reviewer',
      availableTools: ['code_read_file', 'code_grep', 'code_git_pr'],
    });
    assert.equal(resolved.ok, true);
    assert.deepEqual(resolved.effectiveTools, ['code_read_file', 'code_grep']);

    // 2. Advisory write-time leases persist and block competing writes with 409
    const acq = mgr.acquireTeamLease({
      workspaceId: 'ws_p3',
      owner: 'worker-a',
      sessionId: parent.session.sessionId,
      path: 'src/math.js',
      symbol: 'add',
      reason: 'refactoring add',
    });
    assert.equal(acq.ok, true);

    const conflictAcq = mgr.acquireTeamLease({
      workspaceId: 'ws_p3',
      owner: 'worker-b',
      path: 'src/math.js',
      symbol: 'add',
    });
    assert.equal(conflictAcq.ok, false);
    assert.equal(conflictAcq.status, 409);

    const blockedWrite = mgr.writeFile({
      workspaceId: 'ws_p3',
      sessionId: parent.session.sessionId,
      path: 'src/math.js',
      content: 'export function add(a, b) { return a + b + 1; }\n',
      agentName: 'worker-b',
    });
    assert.equal(blockedWrite.ok, false);
    assert.equal(blockedWrite.status, 409);
    assert.equal(blockedWrite.leaseConflict, true);

    // Lease persists across manager restart
    const mgr2 = createCodingSessionManager({ defaultBaseDir: wsBase, dataDir });
    const leasesAfterRestart = mgr2.listTeamLeases({ workspaceId: 'ws_p3' });
    assert.equal(leasesAfterRestart.leases.length, 1);

    // Release clears conflict
    const rel = mgr2.releaseTeamLease({ workspaceId: 'ws_p3', owner: 'worker-a', path: 'src/math.js' });
    assert.equal(rel.ok, true);
    assert.equal(rel.released, 1);

    // 3. Task board readiness + DAG integrity
    const t1 = mgr2.createTeamTask({ workspaceId: 'ws_p3', title: 'Base task' });
    const t2 = mgr2.createTeamTask({ workspaceId: 'ws_p3', title: 'Dependent task', blockedBy: [t1.task.id] });
    const state = mgr2.getTeamState({ workspaceId: 'ws_p3' });
    assert.ok(state.readiness.readyIds.includes(t1.task.id));
    assert.ok(state.readiness.blockedIds.includes(t2.task.id));

    // 4. 3-Layer Pre-Merge Gate — Clean disjoint child branch (dryRun then real merge)
    runGit(parent.session.worktreeDir, ['branch', 'child-clean']);
    const childCleanDir = path.join(dataDir, 'wt-clean');
    runGit(repoDir, ['worktree', 'add', childCleanDir, 'child-clean']);
    fs.writeFileSync(path.join(childCleanDir, 'src', 'feature.js'), 'export function feat() { return 42; }\n');
    runGit(childCleanDir, ['add', 'src/feature.js']);
    runGit(childCleanDir, ['commit', '-m', 'add feature.js']);

    const dry = await mgr2.mergeSubagentWorktree({
      workspaceId: 'ws_p3',
      sessionId: parent.session.sessionId,
      childBranch: 'child-clean',
      dryRun: true,
    });
    assert.equal(dry.ok, true);
    assert.equal(dry.merged, false);
    assert.equal(dry.layers.textualMerge.ok, true);
    assert.equal(dry.layers.verification.ok, true);
    assert.equal(dry.layers.signatureCompatibility.ok, true);
    assert.equal(fs.existsSync(path.join(parent.session.worktreeDir, 'src', 'feature.js')), false);

    const real = await mgr2.mergeSubagentWorktree({
      workspaceId: 'ws_p3',
      sessionId: parent.session.sessionId,
      childBranch: 'child-clean',
      dryRun: false,
      verifyCommand: 'node --version',
    });
    assert.equal(real.ok, true);
    assert.equal(real.merged, true);
    assert.equal(fs.existsSync(path.join(parent.session.worktreeDir, 'src', 'feature.js')), true);

    // 5. Layer 3 Semantic Signature Conflict: parent edits add(), child removes sub() on different lines
    runGit(parent.session.worktreeDir, ['branch', 'child-sig-break']);
    const childSigDir = path.join(dataDir, 'wt-sig');
    runGit(repoDir, ['worktree', 'add', childSigDir, 'child-sig-break']);
    fs.writeFileSync(path.join(parent.session.worktreeDir, 'src', 'math.js'), 'export function add(a, b) { return Number(a) + Number(b); }\nexport function sub(a, b) { return a - b; }\n');
    runGit(parent.session.worktreeDir, ['add', 'src/math.js']);
    runGit(parent.session.worktreeDir, ['commit', '-m', 'parent hardens add']);

    fs.writeFileSync(path.join(childSigDir, 'src', 'math.js'), 'export function add(a, b) { return a + b; }\n');
    runGit(childSigDir, ['add', 'src/math.js']);
    runGit(childSigDir, ['commit', '-m', 'child removes sub export']);

    const sigFail = await mgr2.mergeSubagentWorktree({
      workspaceId: 'ws_p3',
      sessionId: parent.session.sessionId,
      childBranch: 'child-sig-break',
      dryRun: false,
    });
    assert.equal(sigFail.ok, false);
    assert.equal(sigFail.merged, false);
    assert.equal(sigFail.layers.signatureCompatibility.ok, false);
    assert.ok(sigFail.signatureIssues.some(i => i.symbol === 'sub' && i.severity === 'error' && /removed/i.test(i.message)));

    // 6. Layer 2 Syntax Verification Failure: clean textual merge of broken JS aborts safely
    runGit(parent.session.worktreeDir, ['branch', 'child-syntax-fail']);
    const childBadDir = path.join(dataDir, 'wt-bad');
    runGit(repoDir, ['worktree', 'add', childBadDir, 'child-syntax-fail']);
    fs.writeFileSync(path.join(childBadDir, 'src', 'broken.js'), 'export function oops( { return 1;\n');
    runGit(childBadDir, ['add', 'src/broken.js']);
    runGit(childBadDir, ['commit', '-m', 'add broken js']);

    const verFail = await mgr2.mergeSubagentWorktree({
      workspaceId: 'ws_p3',
      sessionId: parent.session.sessionId,
      childBranch: 'child-syntax-fail',
      dryRun: false,
    });
    assert.equal(verFail.ok, false);
    assert.equal(verFail.merged, false);
    assert.equal(verFail.layers.textualMerge.ok, true);
    assert.equal(verFail.layers.verification.ok, false);
    assert.equal(fs.existsSync(path.join(parent.session.worktreeDir, 'src', 'broken.js')), false);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Phase-3(2): spawn_subagent & task_board actions live on code_inspect and remain gated out of Plan Mode', () => {
  const decls = getCodingToolDeclarations();
  const inspectDecl = decls.find(d => d.name === 'code_inspect');
  assert.ok(inspectDecl, 'code_inspect should be declared');
  assert.match(String(inspectDecl.description || ''), /\bspawn_subagent\b/, 'code_inspect should expose spawn_subagent');
  assert.match(String(inspectDecl.description || ''), /\btask_board\b/, 'code_inspect should expose task_board');

  assert.equal(CODING_READ_TOOL_NAMES.has('code_spawn_subagent'), false);
  assert.equal(CODING_READ_TOOL_NAMES.has('code_task_board'), false);
  assert.equal(CODING_WRITE_TOOL_NAMES.has('code_spawn_subagent'), false);
  assert.equal(CODING_WRITE_TOOL_NAMES.has('code_task_board'), false);

  assert.equal(isToolAllowedInPlanMode('code_spawn_subagent'), false);
  assert.equal(isToolAllowedInPlanMode('code_task_board'), false);
});

test('Phase-3(2): isolated child worktree spawn + cross-session STORM lease + Task Board DAG/Airlock lifecycle', async () => {
  const repoDir = makeTempGitRepo('aikb-p32-repo-');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-p32-data-'));
  try {
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'src', 'app.js'), 'export function run() { return "base"; }\n');
    runGit(repoDir, ['add', '-A']);
    runGit(repoDir, ['commit', '-m', 'init p32 repo']);

    const wsBase = path.join(dataDir, 'bases');
    fs.mkdirSync(wsBase, { recursive: true });
    fs.symlinkSync(repoDir, path.join(wsBase, 'ws_p32'));

    const mgr = createCodingSessionManager({ defaultBaseDir: wsBase, dataDir });
    const parent = await mgr.startSession({ workspaceId: 'ws_p32', title: 'Parent session' });
    assert.equal(parent.ok, true);

    // Spawn child worktree branched directly from parent branch
    const child = await mgr.startSession({
      workspaceId: 'ws_p32',
      title: 'Subagent [worker]',
      branchName: 'sub/worker-iso',
      baseRef: parent.session.branch,
    });
    assert.equal(child.ok, true);
    assert.notEqual(child.session.sessionId, parent.session.sessionId);

    // Child acquires STORM write lease on src/app.js
    const acq = mgr.acquireTeamLease({
      workspaceId: 'ws_p32',
      owner: 'subagent:worker:abc123',
      sessionId: child.session.sessionId,
      branch: child.session.branch,
      path: 'src/app.js',
      reason: 'implementing fix',
    });
    assert.equal(acq.ok, true);

    // Parent anonymous write or competing subagent write is blocked with 409
    const blockedParent = mgr.writeFile({
      workspaceId: 'ws_p32',
      sessionId: parent.session.sessionId,
      path: 'src/app.js',
      content: 'export function run() { return "clobber"; }\n',
      agentName: '',
    });
    assert.equal(blockedParent.ok, false);
    assert.equal(blockedParent.status, 409);
    assert.equal(blockedParent.leaseConflict, true);

    // Lease owner writes cleanly inside child worktree without touching parent
    const okChild = mgr.writeFile({
      workspaceId: 'ws_p32',
      sessionId: child.session.sessionId,
      path: 'src/app.js',
      content: 'export function run() { return "child"; }\n',
      agentName: 'subagent:worker:abc123',
    });
    assert.equal(okChild.ok, true);
    assert.match(fs.readFileSync(path.join(parent.session.worktreeDir, 'src', 'app.js'), 'utf8'), /"base"/);
    assert.match(fs.readFileSync(path.join(child.session.worktreeDir, 'src', 'app.js'), 'utf8'), /"child"/);

    // Task board DAG completion unblocks dependent; Airlock quarantine taints downstream
    const tA = mgr.createTeamTask({ workspaceId: 'ws_p32', title: 'Step A', createdBy: 'coordinator' });
    const tB = mgr.createTeamTask({ workspaceId: 'ws_p32', title: 'Step B', blockedBy: [tA.task.id], createdBy: 'coordinator' });
    assert.equal(tB.task.status, 'blocked');
    const claimB = mgr.updateTeamTask({ workspaceId: 'ws_p32', taskId: tB.task.id, action: 'claim', agentName: 'worker-b' });
    assert.equal(claimB.ok, false);
    assert.equal(claimB.status, 409);

    assert.equal(mgr.updateTeamTask({ workspaceId: 'ws_p32', taskId: tA.task.id, action: 'complete', agentName: 'worker-a' }).ok, true);
    assert.equal(mgr.getTeamState({ workspaceId: 'ws_p32' }).tasks.find(t => t.id === tB.task.id).status, 'todo');

    const flaggedMsg = mgr.sendTeamMessage({
      workspaceId: 'ws_p32',
      from: 'worker-c',
      to: 'coordinator',
      body: 'untrusted output',
      taskId: tB.task.id,
      flagged: true,
      flagReason: 'suspected prompt injection',
    });
    assert.equal(flaggedMsg.ok, true);
    assert.equal(flaggedMsg.quarantined, true);

    const tC = mgr.createTeamTask({ workspaceId: 'ws_p32', title: 'Follow-up', provenanceId: [flaggedMsg.message.id] });
    assert.equal(tC.ok, true);
    assert.equal(tC.quarantined, true);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Phase-3(3): applyPatch is atomic under STORM lease conflict and rollbackSessionFile enforces leases', async () => {
  const repoDir = makeTempGitRepo('aikb-p33-repo-');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-p33-data-'));
  try {
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'src', 'a.js'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(repoDir, 'src', 'b.js'), 'export const b = 2;\n');
    runGit(repoDir, ['add', '-A']);
    runGit(repoDir, ['commit', '-m', 'init p33 repo']);

    const wsBase = path.join(dataDir, 'bases');
    fs.mkdirSync(wsBase, { recursive: true });
    fs.symlinkSync(repoDir, path.join(wsBase, 'ws_p33'));

    const mgr = createCodingSessionManager({ defaultBaseDir: wsBase, dataDir });
    const s = await mgr.startSession({ workspaceId: 'ws_p33', title: 'Lease patch test' });
    assert.equal(s.ok, true);

    // Owner writes b.js once so rollback has a revision target, then locks b.js
    assert.equal(
      mgr.writeFile({ workspaceId: 'ws_p33', sessionId: s.session.sessionId, path: 'src/b.js', content: 'export const b = 20;\n', agentName: 'owner-agent' }).ok,
      true
    );
    assert.equal(
      mgr.acquireTeamLease({ workspaceId: 'ws_p33', owner: 'owner-agent', sessionId: s.session.sessionId, path: 'src/b.js' }).ok,
      true
    );

    const multiPatch = [
      '*** Begin Patch',
      '*** Update File: src/a.js',
      '@@',
      '-export const a = 1;',
      '+export const a = 99;',
      '*** Update File: src/b.js',
      '@@',
      '-export const b = 20;',
      '+export const b = 99;',
      '*** End Patch',
    ].join('\n');

    // Dry-run validates without being blocked by write lease
    const dryPatch = mgr.applyPatch({ workspaceId: 'ws_p33', sessionId: s.session.sessionId, patch: multiPatch, dryRun: true, agentName: 'other-agent' });
    assert.equal(dryPatch.ok, true);

    // Competing applyPatch fails atomically: neither a.js nor b.js is modified
    const blockedPatch = mgr.applyPatch({ workspaceId: 'ws_p33', sessionId: s.session.sessionId, patch: multiPatch, agentName: 'other-agent' });
    assert.equal(blockedPatch.ok, false);
    assert.equal(blockedPatch.status, 409);
    assert.equal(blockedPatch.leaseConflict, true);
    assert.match(fs.readFileSync(path.join(s.session.worktreeDir, 'src', 'a.js'), 'utf8'), /a = 1/);
    assert.match(fs.readFileSync(path.join(s.session.worktreeDir, 'src', 'b.js'), 'utf8'), /b = 20/);

    // Competing rollbackSessionFile fails with 409 and preserves disk state
    const blockedRb = mgr.rollbackSessionFile({ workspaceId: 'ws_p33', sessionId: s.session.sessionId, path: 'src/b.js', version: 'base', agentName: 'other-agent' });
    assert.equal(blockedRb.ok, false);
    assert.equal(blockedRb.status, 409);
    assert.equal(blockedRb.leaseConflict, true);
    assert.match(fs.readFileSync(path.join(s.session.worktreeDir, 'src', 'b.js'), 'utf8'), /b = 20/);

    // Lease owner can apply patch and roll back cleanly
    assert.equal(mgr.applyPatch({ workspaceId: 'ws_p33', sessionId: s.session.sessionId, patch: multiPatch, agentName: 'owner-agent' }).ok, true);
    assert.match(fs.readFileSync(path.join(s.session.worktreeDir, 'src', 'a.js'), 'utf8'), /a = 99/);
    assert.match(fs.readFileSync(path.join(s.session.worktreeDir, 'src', 'b.js'), 'utf8'), /b = 99/);
    assert.equal(mgr.rollbackSessionFile({ workspaceId: 'ws_p33', sessionId: s.session.sessionId, path: 'src/b.js', version: 'base', agentName: 'owner-agent' }).ok, true);
    assert.match(fs.readFileSync(path.join(s.session.worktreeDir, 'src', 'b.js'), 'utf8'), /b = 2;/);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('coding-subagents P2: fail-closed empty availableTools and bounded paren scan', () => {
  const closed = resolveSubagentToolAllowlist({ tools: ['code_read_file'] }, []);
  assert.deepEqual(closed, []);

  const manyUnclosed = 'export function f(' + 'a,'.repeat(5000);
  const start = Date.now();
  const sigs = extractExportedSignatures(manyUnclosed);
  assert.equal(sigs instanceof Map, true);
  assert.ok(Date.now() - start < 500, 'extractExportedSignatures should finish quickly on malformed unclosed parens');

  const frac = parseSubagentFrontmatter('---\nname: frac\ndescription: d\nmaxRounds: 7.9\n---\nbody');
  assert.equal(frac.maxRounds, 7);
  const inf = parseSubagentFrontmatter('---\nname: inf\ndescription: d\nmaxRounds: Infinity\n---\nbody');
  assert.equal(inf.maxRounds, 12);
});


