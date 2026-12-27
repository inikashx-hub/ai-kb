import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildConsoleTaskDagView,
  buildConsoleSubagentView,
  buildConsoleDecisionsView,
  buildConsoleDraOverlay,
  buildConsoleStratumView,
  computeConsoleActionState,
} from '../web/lib/coding-session-core.mjs';

test('buildConsoleTaskDagView computes topological layers, readiness, quarantine, and handles cycles', () => {
  const dag = buildConsoleTaskDagView({
    tasks: [
      { id: 't1', title: 'Setup schema', status: 'completed', priority: 'high' },
      { id: 't2', title: 'Add API route', status: 'open', blockedBy: ['t1'] },
      { id: 't3', title: 'Write UI view', status: 'open', blockedBy: ['t2'] },
      { id: 't4', title: 'Run audit', status: 'in_progress', assignedTo: 'auditor' },
      { id: 't5', title: 'External fetch', status: 'quarantined', quarantineReason: 'untrusted source' },
      { id: 'c1', title: 'Cycle A', status: 'open', blockedBy: ['c2'] },
      { id: 'c2', title: 'Cycle B', status: 'open', blockedBy: ['c1'] },
    ],
  });

  assert.equal(dag.counts.total, 7);
  assert.equal(dag.counts.completed, 1);
  assert.equal(dag.counts.ready, 1); // t2 (t1 is completed)
  assert.equal(dag.counts.blocked, 3); // t3, c1, c2
  assert.equal(dag.counts.inProgress, 1); // t4
  assert.equal(dag.counts.quarantined, 1); // t5

  const byId = new Map(dag.nodes.map((n) => [n.id, n]));
  assert.equal(byId.get('t1').layer, 0);
  assert.equal(byId.get('t2').layer, 1);
  assert.equal(byId.get('t2').isReady, true);
  assert.deepEqual(byId.get('t2').unresolvedBlockers, []);
  assert.equal(byId.get('t3').layer, 2);
  assert.equal(byId.get('t3').status, 'blocked');
  assert.deepEqual(byId.get('t3').unresolvedBlockers, ['t2']);
  assert.equal(byId.get('t5').isQuarantined, true);
  assert.equal(byId.get('t5').quarantineReason, 'untrusted source');
  assert.ok(dag.layers.length >= 3);
});

test('buildConsoleTaskDagView handles empty input gracefully', () => {
  const empty = buildConsoleTaskDagView(null);
  assert.deepEqual(empty.nodes, []);
  assert.deepEqual(empty.layers, []);
  assert.equal(empty.counts.total, 0);
});

test('buildConsoleSubagentView separates active vs child worktrees, attaches leases, and lists definitions', () => {
  const view = buildConsoleSubagentView({
    activeSessionId: 'main-1',
    sessions: [
      { sessionId: 'main-1', title: 'Primary', branch: 'feat/main', baseRef: 'origin/main', worktreeEpoch: 4 },
      { sessionId: 'sub-1', title: 'Fix tests', branch: 'subagent/tests', parentSessionId: 'main-1', worktreeEpoch: 2 },
      { sessionId: 'sub-2', title: 'Alt patch', branch: 'ultracode/alt-1', worktreeEpoch: 1 },
    ],
    leases: [
      { leaseId: 'l-1', sessionId: 'sub-1', owner: 'tester', path: 'src/a.ts', symbol: 'runA' },
      { leaseId: 'l-2', branch: 'ultracode/alt-1', owner: 'alt', path: 'src/b.ts', symbol: 'runB' },
    ],
    subagents: {
      subagents: [
        { name: 'reviewer', description: 'Checks PRs', model: 'fast', isolation: 'worktree', sourcePath: '.agents/reviewer.md' },
      ],
    },
  });

  assert.equal(view.worktrees.length, 3);
  assert.equal(view.childWorktrees.length, 2);
  assert.equal(view.activeLeaseCount, 2);
  assert.equal(view.worktrees[0].isActive, true);
  assert.equal(view.worktrees[0].canMerge, false);
  assert.equal(view.worktrees[1].isChild, true);
  assert.equal(view.worktrees[1].canMerge, true);
  assert.equal(view.worktrees[1].leases.length, 1);
  assert.equal(view.worktrees[2].leases[0].symbol, 'runB');
  assert.equal(view.definitions.length, 1);
  assert.equal(view.definitions[0].name, 'reviewer');
  assert.equal(view.definitions[0].isolation, 'worktree');
});

test('buildConsoleDecisionsView prioritizes pending exec, marks exitCode 2 hooks blocked, and summarizes policy', () => {
  const view = buildConsoleDecisionsView({
    pendingExec: { commandLine: 'rm -rf dist', matchedRule: 'Exec(rm*)', mode: 'auto' },
    teamPermissions: [
      { requestId: 'p-1', agentName: 'worker', toolName: 'code_exec', status: 'pending', summary: 'Run build', risk: 'medium' },
      { requestId: 'p-2', agentName: 'worker', toolName: 'code_write', status: 'approved', summary: 'Write test', risk: 'low' },
    ],
    securityPolicy: {
      policy: { mode: 'auto', allowRules: ['Read(*)'], denyRules: ['Exec(curl*)', 'Write(.env)'] },
    },
    hooksConfig: {
      hooks: [{ event: 'PreToolUse' }, { event: 'PostToolUse' }],
      recentRuns: [
        { id: 'h-1', event: 'PostToolUse', toolName: 'code_write', exitCode: 0, ok: true, summary: 'Formatted' },
        { id: 'h-2', event: 'PreToolUse', toolName: 'code_exec', exitCode: 2, ok: false, blocked: true, stderr: 'Blocked by policy' },
      ],
    },
  });

  assert.equal(view.mode, 'auto');
  assert.equal(view.allowRuleCount, 1);
  assert.equal(view.denyRuleCount, 2);
  assert.equal(view.hookCount, 2);
  assert.equal(view.pendingCount, 2);
  assert.equal(view.blockedCount, 1);
  assert.equal(view.allowedCount, 2);
  assert.equal(view.items[0].kind, 'exec_approval');
  assert.equal(view.items[0].status, 'pending');
  const blockedHook = view.items.find((i) => i.id === 'hook:h-2');
  assert.ok(blockedHook);
  assert.equal(blockedHook.status, 'blocked');
  assert.equal(blockedHook.exitCode, 2);
});

test('buildConsoleDraOverlay indexes only flagged residue hunks by filePath', () => {
  const overlay = buildConsoleDraOverlay({
    diffData: { totalFiles: 2, totalAdditions: 18, totalDeletions: 5 },
    draReport: {
      summary: '1 flagged hunk',
      after: {
        totalHunks: 3,
        flaggedHunks: 1,
        churnRatio: 0.25,
        hunks: [
          { hunkId: 'h1', filePath: 'src/a.ts', classification: 'aligned', flagged: false },
          { hunkId: 'h2', filePath: 'src/b.ts', classification: 'debug_residue', flagged: true, reason: 'Leftover console.log', autoRevertible: true },
          { hunkId: 'h3', filePath: 'src/b.ts', classification: 'clean', flagged: false },
        ],
      },
    },
  });

  assert.equal(overlay.totalFiles, 2);
  assert.equal(overlay.totalHunks, 3);
  assert.equal(overlay.flaggedCount, 1);
  assert.equal(overlay.flaggedHunks.length, 1);
  assert.equal(overlay.byFile['src/a.ts'], undefined);
  assert.equal(overlay.byFile['src/b.ts'].length, 1);
  assert.equal(overlay.byFile['src/b.ts'][0].revertable, true);
  assert.equal(overlay.byFile['src/b.ts'][0].flag, 'debug_residue');
});

test('buildConsoleStratumView splits L1 fresh/stale notes and reverses L2/rejected lists', () => {
  const notReady = buildConsoleStratumView(null);
  assert.equal(notReady.ready, false);

  const view = buildConsoleStratumView({
    ok: true,
    repoKey: 'repo-alpha',
    l0: { headCommit: 'abcdef1234567890', fileCount: 12, symbolCount: 84, coChangeEdgeCount: 19 },
    l1Notes: [
      { id: 'n1', text: 'Use npm test', stale: false },
      { id: 'n2', text: 'Old flag removed', stale: true },
    ],
    l2Ledger: [
      { id: 'r1', summary: 'Run 1' },
      { id: 'r2', summary: 'Run 2' },
    ],
    rejectedPromotions: [
      { id: 'rej1', reason: 'tainted web text' },
      { id: 'rej2', reason: 'unverified claim' },
    ],
  });

  assert.equal(view.ready, true);
  assert.equal(view.repoKey, 'repo-alpha');
  assert.equal(view.headCommit, 'abcdef123456');
  assert.equal(view.l0FileCount, 12);
  assert.equal(view.l0SymbolCount, 84);
  assert.equal(view.l0CoChangeEdges, 19);
  assert.equal(view.l1FreshNotes.length, 1);
  assert.equal(view.l1StaleNotes.length, 1);
  assert.equal(view.l2Runs[0].id, 'r2');
  assert.equal(view.rejectedPromotions[0].id, 'rej2');
});

test('computeConsoleActionState calculates enablement and counts accurately', () => {
  const disabled = computeConsoleActionState({});
  assert.equal(disabled.canApprove, false);
  assert.equal(disabled.canRewind, false);
  assert.equal(disabled.canMerge, false);
  assert.equal(disabled.canOpenDraftPr, false);

  const enabled = computeConsoleActionState({
    activeSession: { sessionId: 's-1' },
    pendingExec: { commandLine: 'npm test' },
    teamPermissions: [
      { status: 'pending' },
      { status: 'approved' },
    ],
    checkpoints: [{ id: 'cp-1' }, { id: 'cp-2' }],
    subagentWorktrees: [{ sessionId: 'sub-1' }],
    diffData: { totalFiles: 3 },
  });

  assert.equal(enabled.canApprove, true);
  assert.equal(enabled.pendingApprovals, 2);
  assert.equal(enabled.canRewind, true);
  assert.equal(enabled.checkpointCount, 2);
  assert.equal(enabled.canMerge, true);
  assert.equal(enabled.mergeCandidateCount, 1);
  assert.equal(enabled.canOpenDraftPr, true);
  assert.equal(enabled.hasChanges, true);
});

test('index.html exposes all autonomous console anchors and draft PR toggle checked by default', () => {
  const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  const requiredIds = [
    'codingSubTabConsole',
    'codingConsolePanel',
    'codingConsoleActionBar',
    'codingActionApproveBtn',
    'codingActionRewindBtn',
    'codingActionMergeBtn',
    'codingActionDraftPrBtn',
    'codingConsoleTaskDag',
    'codingConsoleSubagents',
    'codingConsoleDecisions',
    'codingConsoleDra',
    'codingConsoleStratum',
    'codingConsoleCheckpoints',
    'codingPrDraftCheckbox',
  ];
  for (const id of requiredIds) {
    assert.ok(html.includes(`id="${id}"`), `Missing DOM anchor #${id}`);
  }
  assert.match(html, /id="codingPrDraftCheckbox"[^>]*checked/);
});

test('sandbox-coding PR route forwards draft flag to session PR creator', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/server/routes/sandbox-coding.ts'), 'utf8');
  assert.match(src, /draft:\s*Boolean\(req\.body\?\.draft\)/);
});

test('buildConsoleSubagentView deduplicates leases matched by both sessionId and branch', () => {
  const view = buildConsoleSubagentView({
    activeSessionId: 'main-1',
    sessions: [
      { sessionId: 'main-1', title: 'Primary', branch: 'feat/main' },
    ],
    leases: [
      { leaseId: 'l-dup', sessionId: 'main-1', branch: 'feat/main', owner: 'agent-1', path: 'src/x.ts' },
    ],
  });
  assert.equal(view.worktrees[0].leases.length, 1);
  assert.equal(view.worktrees[0].leases[0].id, 'l-dup');
});

