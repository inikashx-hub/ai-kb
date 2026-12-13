import test from 'node:test';
import assert from 'node:assert/strict';

import {
  stableJsonArgs,
  buildToolCallSignature,
  evaluateRepeatToolCalls,
  createRepeatCallDetector,
  compactLoopContents,
  buildLoopCheckpoint,
  planWorkerSliceExecution,
} from '../web/lib/agent-loop-core.mjs';
import {
  canTransitionRunState,
  isTerminalRunState,
  formatRunStatusBadge,
} from '../web/lib/run-state-core.mjs';
import {
  shouldEscalateSandboxTool,
  buildSandboxClientToolRequest,
} from '../web/lib/sandbox-core.mjs';
import {
  summarizeTaskCounts,
  normalizeOutboxItem,
} from '../web/lib/duet-core.mjs';
import { applyBackgroundJobToThread } from '../web/lib/project-core.mjs';

test('stableJsonArgs & repeat-hash detector flag 3 consecutive identical tool calls regardless of key order', () => {
  const sigA = buildToolCallSignature('vm_exec', { b: 2, a: 1, nested: { z: true, x: 'hi' } });
  const sigB = buildToolCallSignature('vm_exec', { nested: { x: 'hi', z: true }, a: 1, b: 2 });
  assert.equal(sigA, sigB);
  assert.equal(stableJsonArgs({ b: 2, a: undefined, c: 1 }), '{"b":2,"c":1}');

  const detector = createRepeatCallDetector({ windowRounds: 3, threshold: 3 });

  const r1 = detector.checkAndRecord([{ name: 'web_browse_extract', args: { url: 'https://sbi.co.in', selector: 'main' } }]);
  assert.equal(r1.repeated, false);

  const r2 = detector.checkAndRecord([{ name: 'web_browse_extract', args: { selector: 'main', url: 'https://sbi.co.in' } }]);
  assert.equal(r2.repeated, false);

  const r3 = detector.checkAndRecord([{ name: 'web_browse_extract', args: { url: 'https://sbi.co.in', selector: 'main' } }]);
  assert.equal(r3.repeated, true);
  assert.equal(r3.toolName, 'web_browse_extract');
  assert.equal(r3.count, 3);
  assert.match(r3.promptMessage, /identical arguments across 3 consecutive rounds/i);

  // Non-identical args do not trip threshold
  const resDiff = evaluateRepeatToolCalls({
    history: r2.nextHistory,
    calls: [{ name: 'web_browse_extract', args: { url: 'https://rbi.org.in', selector: 'main' } }],
  });
  assert.equal(resDiff.repeated, false);
});

test('buildLoopCheckpoint & compactLoopContents preserve per-round state cleanly', () => {
  const manyTurns = Array.from({ length: 45 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [{ text: `turn-${i}` }],
  }));
  const compacted = compactLoopContents(manyTurns, 12);
  assert.equal(compacted.length, 12);
  assert.equal(compacted[0].parts[0].text, 'turn-33');

  const cp = buildLoopCheckpoint({
    jobId: 'job-ckpt-1',
    runId: 'run-ckpt-1',
    round: 4,
    model: 'gemini-3-flash-preview',
    loopContents: manyTurns,
    citedSources: [{ citeKey: 'S1', title: 'Quant Notes' }],
    taintedReasons: ['web_browse_extract', 'web_browse_extract'],
    recentCallSignatures: [['vm_exec:{"a":1}']],
    isAutonomous: true,
  });

  assert.equal(cp.version, 2);
  assert.equal(cp.round, 4);
  assert.deepEqual(cp.taintedReasons, ['web_browse_extract']);
  assert.equal(cp.citedSources.length, 1);
  assert.equal(cp.loopContents.length, 36);
  assert.equal(cp.isAutonomous, true);
});

test('planWorkerSliceExecution yields every 1-2 rounds with a 50ms alarm and stops at budget', () => {
  const within = planWorkerSliceExecution({
    round: 1,
    maxRounds: 16,
    roundsExecutedInSlice: 1,
    sliceRounds: 2,
    nowMs: 1_000_000,
  });
  assert.equal(within.shouldContinue, true);
  assert.equal(within.pauseForSlice, false);
  assert.equal(within.nextAlarmAtMs, 0);

  const yieldPlan = planWorkerSliceExecution({
    round: 2,
    maxRounds: 16,
    roundsExecutedInSlice: 2,
    sliceRounds: 4, // must clamp to max 2 rounds per Worker slice
    nowMs: 1_000_000,
  });
  assert.equal(yieldPlan.sliceRounds, 2);
  assert.equal(yieldPlan.shouldContinue, true);
  assert.equal(yieldPlan.pauseForSlice, true);
  assert.equal(yieldPlan.nextAlarmAtMs, 1_000_050);

  const doneBudget = planWorkerSliceExecution({
    round: 16,
    maxRounds: 16,
    roundsExecutedInSlice: 2,
  });
  assert.equal(doneBudget.shouldContinue, false);
  assert.equal(doneBudget.reason, 'budget_exceeded');
});

test('shouldEscalateSandboxTool keeps fast Tier-0 WASM inline when safe and escalates heavy/autonomous/workspace tasks', () => {
  const inlinePy = shouldEscalateSandboxTool({
    toolName: 'wasm_run_python',
    code: 'import math\nprint(math.comb(12, 3))',
    sandboxMode: 'browser_tier0',
    autoRun: true,
    hasOpenTab: true,
  });
  assert.equal(inlinePy.escalate, false);
  assert.equal(inlinePy.tier, 'tier0_wasm');

  const autoEscalate = shouldEscalateSandboxTool({
    toolName: 'wasm_run_python',
    code: 'print(2 + 2)',
    isAutonomous: true,
    sandboxMode: 'browser_tier0',
    hasOpenTab: true,
  });
  assert.equal(autoEscalate.escalate, true);
  assert.equal(autoEscalate.reason, 'autonomous_execution');

  const wsEscalate = shouldEscalateSandboxTool({
    toolName: 'wasm_run_python',
    code: 'open("/workspace/data.csv").read()',
    sandboxMode: 'browser_tier0',
    hasOpenTab: true,
  });
  assert.equal(wsEscalate.escalate, true);
  assert.equal(wsEscalate.reason, 'workspace_files_targeted');

  const heavyEscalate = shouldEscalateSandboxTool({
    toolName: 'wasm_run_python',
    code: 'import pandas as pd\nimport matplotlib.pyplot as plt\nimport pypdf',
    sandboxMode: 'browser_tier0',
    hasOpenTab: true,
  });
  assert.equal(heavyEscalate.escalate, true);
  assert.equal(heavyEscalate.reason, 'native_or_network_package');
  assert.ok(heavyEscalate.detectedPackages.length >= 2);

  const shellEscalate = shouldEscalateSandboxTool({
    toolName: 'bash',
    code: 'ls -la',
    sandboxMode: 'browser_tier0',
  });
  assert.equal(shellEscalate.escalate, true);
  assert.equal(shellEscalate.reason, 'server_or_shell_tool');

  const sbxReq = buildSandboxClientToolRequest({ toolName: 'wasm_run_python', args: { code: 'print(1)' } });
  assert.equal(sbxReq.kind, 'client_tool_request');
  assert.equal(sbxReq.approvalCategory, 'sandbox');
  assert.equal(sbxReq.pendingToolAction.category, 'sandbox');
  assert.equal(sbxReq.pendingToolAction.isClientSandbox, true);
});

test('run-state-core, duet-core, and project-core handle paused_browser_takeover and paused_resumable', () => {
  assert.equal(canTransitionRunState('running', 'paused_browser_takeover'), true);
  assert.equal(canTransitionRunState('paused_browser_takeover', 'running'), true);
  assert.equal(isTerminalRunState('paused_browser_takeover'), false);
  assert.equal(formatRunStatusBadge('paused_browser_takeover').label, 'BROWSER CONTROL');

  const counts = summarizeTaskCounts([
    { status: 'paused_browser_takeover' },
    { status: 'paused_resumable' },
    { status: 'running' },
    { status: 'done' },
  ]);
  assert.deepEqual(counts, { needsApproval: 2, running: 1, scheduled: 0, completed: 1 });

  const outboxCard = normalizeOutboxItem({
    kind: 'browser_takeover',
    title: 'Sign in needed',
    priority: 'urgent',
    artifacts: [{ id: 'bsess-1', title: 'Portal Login', sessionId: 'bsess-1', runId: 'run-9', url: 'https://portal.example.com/login' }],
  });
  assert.equal(outboxCard.kind, 'browser_takeover');
  assert.equal(outboxCard.sessionId, 'bsess-1');
  assert.equal(outboxCard.runId, 'run-9');
  assert.equal(outboxCard.url, 'https://portal.example.com/login');

  const baseThread = {
    id: 'th-1',
    role: 'worker',
    status: 'running',
    bgJobId: 'job-1',
    bgJobStatus: 'running',
    nodes: [
      { id: 'u1', parentId: null, role: 'user', text: 'Check mock score', activeChildId: 'm1' },
      { id: 'm1', parentId: 'u1', role: 'model', text: '', isStreaming: true, bgJobId: 'job-1', activeChildId: '' },
    ],
  };

  const pausedTakeover = applyBackgroundJobToThread(baseThread, 'm1', {
    jobId: 'job-1',
    status: 'paused_browser_takeover',
    pendingToolAction: { sessionId: 'bsess-42', runId: 'run-42', url: 'https://portal.example.com/login' },
  });
  assert.equal(pausedTakeover.thread.status, 'waiting');
  assert.equal(pausedTakeover.thread.bgJobStatus, 'paused_browser_takeover');
  assert.equal(pausedTakeover.thread.clarification.kind, 'browser_takeover');
  assert.equal(pausedTakeover.thread.clarification.sessionId, 'bsess-42');

  const pausedResume = applyBackgroundJobToThread(baseThread, 'm1', {
    jobId: 'job-1',
    status: 'paused_resumable',
  });
  assert.equal(pausedResume.thread.status, 'waiting');
  assert.equal(pausedResume.thread.bgJobStatus, 'paused_resumable');
  assert.equal(pausedResume.thread.clarification.kind, 'paused_resumable');
});
