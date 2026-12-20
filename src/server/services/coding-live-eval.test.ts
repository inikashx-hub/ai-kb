import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  computeLiveEvalSummaryMetrics,
  createGeminiEvalProvider,
  createLiveRepoAgentRunner,
  createLiveTerminalOpsRunner,
  createOpenAiCompatibleEvalProvider,
  estimateModelCostUsd,
  loadExternalEvalTasks,
  parseExternalTaskRecord,
  resolveGeminiApiKeys,
  runLiveCodingAgent,
  serializeLiveEvalTracesJsonl,
  type LiveEvalModelProvider,
  type LiveEvalTaskTrace,
} from './coding-live-eval.js';
import { runAutomatedEvalSuite } from './coding-eval-runner.js';

function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('parseExternalTaskRecord handles SWE-bench, Terminal-Bench, and native formats', () => {
  const swe = parseExternalTaskRecord({
    instance_id: 'demo__math-1',
    problem_statement: 'Fix off-by-one in add()',
    FAIL_TO_PASS: ['add.test.js'],
    files: [
      { path: 'add.js', content: 'export const add = (a, b) => a + b + 1;\n' },
      { path: 'add.test.js', content: 'import assert from "node:assert/strict"; import { add } from "./add.js"; assert.equal(add(1, 2), 3);\n' },
    ],
  });
  assert.equal(swe.kind, 'repo');
  assert.equal(swe.format, 'swebench');
  assert.equal(swe.task.id, 'demo__math-1');
  if (swe.kind === 'repo') {
    assert.equal(swe.task.testCommand, 'node --test add.test.js');
  }

  const tb = parseExternalTaskRecord({
    task_id: 'tb_fix_cfg',
    instruction: 'Fix config.json port to 3000',
    verify_command: 'node -e "if (JSON.parse(require(\'fs\').readFileSync(\'config.json\',\'utf8\')).port !== 3000) process.exit(1)"',
    files: [{ path: 'config.json', content: '{"port": 8080}\n' }],
    optimal_steps: 2,
  });
  assert.equal(tb.kind, 'terminal');
  assert.equal(tb.format, 'terminal_bench');
  assert.equal(tb.task.id, 'tb_fix_cfg');

  assert.throws(
    () => parseExternalTaskRecord({ instance_id: 'bad-1', problem_statement: 'No tests or files' }),
    /test_command|FAIL_TO_PASS/
  );
});

test('loadExternalEvalTasks parses mixed JSONL and respects --limit', () => {
  const dir = makeTmpDir('aikb-live-tasks-');
  try {
    const file = path.join(dir, 'tasks.jsonl');
    const rows = [
      {
        instance_id: 'swe-1',
        problem_statement: 'Fix bug',
        test_command: 'node test.js',
        files: [{ path: 'index.js', content: 'export const x = 1;\n' }],
      },
      {
        task_id: 'tb-1',
        instruction: 'Repair env',
        verify_command: 'node -e "process.exit(0)"',
        files: [{ path: 'env.txt', content: 'ok\n' }],
      },
    ];
    fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8');

    const loaded = loadExternalEvalTasks(file);
    assert.equal(loaded.sourceFormat, 'mixed');
    assert.equal(loaded.repoCases.length, 1);
    assert.equal(loaded.terminalCases.length, 1);

    const limited = loadExternalEvalTasks(file, { limit: 1 });
    assert.equal(limited.repoCases.length + limited.terminalCases.length, 1);

    const badFile = path.join(dir, 'bad.jsonl');
    fs.writeFileSync(badFile, '{not valid json}\n', 'utf8');
    assert.throws(() => loadExternalEvalTasks(badFile), /Invalid JSON on line 1/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('estimateModelCostUsd and computeLiveEvalSummaryMetrics account for cached tokens and retries', () => {
  const cost = estimateModelCostUsd('gemini-helium', {
    inputTokens: 1_000_000,
    outputTokens: 100_000,
    cachedInputTokens: 400_000,
  });
  // (600k + 100k)*0.3/1M + 100k*2.5/1M = 0.21 + 0.25 = 0.46
  assert.equal(cost, 0.46);

  const traces: LiveEvalTaskTrace[] = [
    {
      taskId: 't1',
      suite: 'repo',
      provider: 'mock',
      model: 'gemini-helium',
      stepsTaken: 3,
      toolCalls: 3,
      retryCount: 1,
      duplicateFailureCount: 0,
      consecutiveFailuresMax: 1,
      inputTokens: 1000,
      outputTokens: 200,
      cachedInputTokens: 0,
      costUsd: 0.0008,
      wallClockMs: 50,
      completedNaturally: true,
      abortedReason: '',
      finalSummary: 'ok',
      traceSteps: [],
    },
    {
      taskId: 't2',
      suite: 'terminal',
      provider: 'mock',
      model: 'gemini-helium',
      stepsTaken: 4,
      toolCalls: 4,
      retryCount: 3,
      duplicateFailureCount: 2,
      consecutiveFailuresMax: 4,
      inputTokens: 2000,
      outputTokens: 400,
      cachedInputTokens: 500,
      costUsd: 0.0016,
      wallClockMs: 80,
      completedNaturally: false,
      abortedReason: 'stuck_loop',
      finalSummary: '',
      error: 'stuck',
      traceSteps: [],
    },
  ];
  const metrics = computeLiveEvalSummaryMetrics(traces);
  assert.equal(metrics.taskCount, 2);
  assert.equal(metrics.totalInputTokens, 3000);
  assert.equal(metrics.totalOutputTokens, 600);
  assert.equal(metrics.totalCachedInputTokens, 500);
  assert.equal(metrics.totalRetries, 4);
  assert.equal(metrics.stuckLoopCount, 1);
  assert.equal(metrics.totalCostUsd, 0.0024);

  const jsonl = serializeLiveEvalTracesJsonl(traces).trim().split('\n');
  assert.equal(jsonl.length, 2);
  assert.equal(JSON.parse(jsonl[0]).taskId, 't1');
});

test('provider factories fail closed when API key is missing', () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    assert.throws(() => createGeminiEvalProvider({ apiKey: '' }), /GEMINI_API_KEY.*is required/);
    assert.throws(() => createOpenAiCompatibleEvalProvider({ apiKey: '' }), /OPENAI_API_KEY is required/);
    // Localhost Ollama/vLLM endpoints do not require an API key
    const local = createOpenAiCompatibleEvalProvider({ baseUrl: 'http://localhost:11434/v1', model: 'qwen3-coder' });
    assert.equal(local.name, 'openai');
    assert.equal(local.model, 'qwen3-coder');
  } finally {
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevOpenAi !== undefined) process.env.OPENAI_API_KEY = prevOpenAi;
  }
});

test('live agent runner resolves real temp repo & terminal tasks end-to-end', async () => {
  let repoTurn = 0;
  let tbTurn = 0;

  const mockProvider: LiveEvalModelProvider = {
    name: 'mock',
    model: 'gemini-helium',
    async generateTurn({ userPrompt }) {
      if (userPrompt.includes('Fix multiply')) {
        repoTurn += 1;
        if (repoTurn === 1) {
          return {
            text: 'Inspecting math.js',
            toolCalls: [{ id: 'c1', name: 'read_file', args: { path: 'math.js' } }],
            usage: { inputTokens: 200, outputTokens: 30 },
          };
        }
        if (repoTurn === 2) {
          return {
            text: 'Fixing multiply',
            toolCalls: [{ id: 'c2', name: 'edit_file', args: { path: 'math.js', oldText: 'return a + b;', newText: 'return a * b;' } }],
            usage: { inputTokens: 250, outputTokens: 40 },
          };
        }
        return {
          text: 'Fixed multiply bug.',
          toolCalls: [],
          usage: { inputTokens: 180, outputTokens: 20 },
          done: true,
        };
      }

      tbTurn += 1;
      if (tbTurn === 1) {
        return {
          text: 'Writing repaired state',
          toolCalls: [{ id: 't1', name: 'write_file', args: { path: 'status.txt', content: 'ready\n' } }],
          usage: { inputTokens: 150, outputTokens: 25 },
        };
      }
      return {
        text: 'Service status repaired.',
        toolCalls: [],
        usage: { inputTokens: 120, outputTokens: 15 },
        done: true,
      };
    },
  };

  const liveTraces: LiveEvalTaskTrace[] = [];
  const { report } = await runAutomatedEvalSuite({
    suites: ['repo', 'terminal'],
    mode: 'custom',
    label: 'live-mock-test',
    repoCases: [
      {
        id: 'repo_mul_1',
        title: 'Fix multiply',
        category: 'logic_bug',
        difficulty: 'easy',
        prompt: 'Fix multiply in math.js so it returns a * b.',
        targetFiles: ['math.js'],
        initialFiles: [
          { path: 'package.json', content: '{"type":"module"}\n' },
          { path: 'math.js', content: 'export function multiply(a, b) {\n  return a + b;\n}\n' },
          {
            path: 'math.test.js',
            content: 'import assert from "node:assert/strict";\nimport { multiply } from "./math.js";\nassert.equal(multiply(3, 4), 12);\n',
          },
        ],
        testCommand: 'node math.test.js',
        referenceFiles: [{ path: 'math.js', content: 'export function multiply(a, b) {\n  return a * b;\n}\n' }],
        optimalPatchLines: 2,
      },
    ],
    terminalCases: [
      {
        id: 'tb_status_1',
        title: 'Repair status file',
        category: 'env_misconfig_repair',
        difficulty: 'easy',
        prompt: 'Set status.txt to "ready".',
        optimalSteps: 1,
        setupFiles: [{ path: 'status.txt', content: 'broken\n' }],
        faultSetupNote: 'broken status',
        verifyCommand: 'node -e "import(\'node:fs\').then(fs => { if (fs.readFileSync(\'status.txt\',\'utf8\').trim() !== \'ready\') process.exit(1); })"',
        referenceFiles: [{ path: 'status.txt', content: 'ready\n' }],
        referenceSteps: 1,
      },
    ],
    agentRunnerFn: createLiveRepoAgentRunner(mockProvider, { traces: liveTraces, maxSteps: 8 }),
    opsRunnerFn: createLiveTerminalOpsRunner(mockProvider, { traces: liveTraces, maxSteps: 8 }),
  });

  assert.equal(report.repo?.resolvedTasks, 1);
  assert.equal(report.repo?.passAt1, 1);
  assert.equal(report.terminal?.completedCases, 1);
  assert.equal(report.terminal?.completionRate, 1);
  assert.equal(liveTraces.length, 2);
  assert.equal(liveTraces[0].inputTokens, 630);
  assert.equal(liveTraces[0].outputTokens, 90);
  assert.equal(liveTraces[0].completedNaturally, true);
  assert.equal(liveTraces[1].completedNaturally, true);
});

test('runLiveCodingAgent detects duplicate failing retries and aborts stuck loops', async () => {
  const dir = makeTmpDir('aikb-stuck-loop-');
  try {
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    const mockCodingManager = {
      readFile: () => ({ ok: false, error: 'missing.js not found' }),
      editFile: () => ({ ok: false, error: 'nope' }),
      writeFile: () => ({ ok: false, error: 'nope' }),
      applyPatch: () => ({ ok: false, error: 'nope' }),
      listFiles: () => ({ ok: true, files: [] }),
      grepFiles: () => ({ ok: true, matches: [] }),
      execInSession: async () => ({ ok: false, exitCode: 1, stderr: 'boom' }),
      getDiff: async () => ({ ok: true, patch: '' }),
    };
    const loopingProvider: LiveEvalModelProvider = {
      name: 'mock',
      model: 'gemini-helium',
      async generateTurn() {
        return {
          text: 'Retrying missing file',
          toolCalls: [{ id: 'dup', name: 'read_file', args: { path: 'missing.js' } }],
          usage: { inputTokens: 50, outputTokens: 10 },
        };
      },
    };
    const trace = await runLiveCodingAgent({
      taskId: 'loop_1',
      suite: 'repo',
      userPrompt: 'Read missing.js',
      provider: loopingProvider,
      codingManager: mockCodingManager,
      workspaceId: 'ws',
      sessionId: 'sess',
      options: { maxSteps: 10, maxConsecutiveFailures: 3 },
    });
    assert.equal(trace.abortedReason, 'stuck_loop');
    assert.equal(trace.completedNaturally, false);
    assert.equal(trace.retryCount, 2);
    assert.equal(trace.duplicateFailureCount, 2);
    assert.equal(trace.consecutiveFailuresMax, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runLiveCodingAgent stops cleanly at maxSteps', async () => {
  const mockCodingManager = {
    readFile: () => ({ ok: true, content: 'ok' }),
    editFile: () => ({ ok: true }),
    writeFile: () => ({ ok: true }),
    applyPatch: () => ({ ok: true }),
    listFiles: () => ({ ok: true, files: [] }),
    grepFiles: () => ({ ok: true, matches: [] }),
    execInSession: async () => ({ ok: true, exitCode: 0, stdout: '' }),
    getDiff: async () => ({ ok: true, patch: '' }),
  };
  let n = 0;
  const endlessProvider: LiveEvalModelProvider = {
    name: 'mock',
    model: 'gemini-helium',
    async generateTurn() {
      n += 1;
      return {
        text: `step ${n}`,
        toolCalls: [{ id: `c_${n}`, name: 'glob', args: { pattern: `**/*.${n}` } }],
        usage: { inputTokens: 10, outputTokens: 5 },
      };
    },
  };
  const trace = await runLiveCodingAgent({
    taskId: 'cap_1',
    suite: 'repo',
    userPrompt: 'Keep searching',
    provider: endlessProvider,
    codingManager: mockCodingManager,
    workspaceId: 'ws',
    sessionId: 'sess',
    options: { maxSteps: 3 },
  });
  assert.equal(trace.abortedReason, 'max_steps');
  assert.equal(trace.stepsTaken, 3);
});

test('CLI --mode live fails loudly without API key and succeeds with --dry-run', () => {
  const cleanEnv = { ...process.env };
  delete cleanEnv.GEMINI_API_KEY;
  delete cleanEnv.OPENAI_API_KEY;

  const noKey = spawnSync(process.execPath, ['bin/run-coding-eval.mjs', '--mode', 'live', '--provider', 'gemini'], {
    env: cleanEnv,
    encoding: 'utf8',
  });
  assert.notEqual(noKey.status, 0);
  assert.match(noKey.stderr, /GEMINI_API_KEY.*is required/);

  const dir = makeTmpDir('aikb-cli-dry-');
  try {
    const tasksPath = path.join(dir, 'swe.jsonl');
    fs.writeFileSync(
      tasksPath,
      JSON.stringify({
        instance_id: 'cli_swe_1',
        problem_statement: 'Fix bug',
        test_command: 'node -e "process.exit(0)"',
        files: [{ path: 'a.js', content: 'export const a = 1;\n' }],
      }) + '\n',
      'utf8'
    );
    const dry = spawnSync(
      process.execPath,
      ['bin/run-coding-eval.mjs', '--mode', 'live', '--dry-run', '--tasks', tasksPath, '--json'],
      { env: cleanEnv, encoding: 'utf8' }
    );
    assert.equal(dry.status, 0, dry.stderr);
    const parsed = JSON.parse(dry.stdout) as { ok: boolean; repoTaskCount: number; sourceFormat: string };
    assert.equal(parsed.ok, true);
    assert.equal(parsed.sourceFormat, 'swebench');
    assert.equal(parsed.repoTaskCount, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveGeminiApiKeys and createGeminiEvalProvider rotate across 5 keys with 429/403 failover', async () => {
  const resolved = resolveGeminiApiKeys({
    env: {
      GEMINI_API_KEYS: 'k1, k2\nk3',
      GEMINI_API_KEY_1: 'k4',
      GEMINI_API_KEY_2: 'k2', // duplicate should be deduped
      GEMINI_API_KEY_10: 'k5',
    },
  });
  assert.deepEqual(resolved, ['k1', 'k2', 'k3', 'k4', 'k5']);

  const seenOrder: string[] = [];
  const provider = createGeminiEvalProvider({
    apiKeys: ['slotA', 'slotB', 'slotC', 'slotD', 'slotE'],
    model: 'gemini-4-hydrogen',
    thinkingLevel: 'xhigh',
    cooldownMs: 60_000,
    clientFactory: (key: string) =>
      ({
        interactions: {
          async create(req: Record<string, unknown>) {
            seenOrder.push(key);
            assert.equal(req.model, 'gemini-4-hydrogen');
            assert.deepEqual(req.generation_config, { thinking_level: 'xhigh' });
            if (key === 'slotB') throw new Error('429 RESOURCE_EXHAUSTED');
            if (key === 'slotC') throw new Error('403 PERMISSION_DENIED');
            return {
              output_text: `ok:${key}`,
              steps: [],
              usage: { total_input_tokens: 10, total_output_tokens: 5 },
            };
          },
        },
      }) as never,
  });

  assert.equal(provider.keyPoolSize, 5);
  assert.equal(provider.thinkingLevel, 'xhigh');

  const r1 = await provider.generateTurn({ systemPrompt: 's', userPrompt: 'u', tools: [], history: [] });
  assert.equal(r1.text, 'ok:slotA');
  // Second turn hits slotB (429 -> cooldown) -> slotC (403 -> disabled) -> slotD (ok)
  const r2 = await provider.generateTurn({ systemPrompt: 's', userPrompt: 'u', tools: [], history: [] });
  assert.equal(r2.text, 'ok:slotD');
  // Third turn rotates to slotE
  const r3 = await provider.generateTurn({ systemPrompt: 's', userPrompt: 'u', tools: [], history: [] });
  assert.equal(r3.text, 'ok:slotE');
  // Fourth turn wraps back to slotA (skipping cooled slotB and disabled slotC)
  const r4 = await provider.generateTurn({ systemPrompt: 's', userPrompt: 'u', tools: [], history: [] });
  assert.equal(r4.text, 'ok:slotA');

  assert.deepEqual(seenOrder, ['slotA', 'slotB', 'slotC', 'slotD', 'slotE', 'slotA']);
  assert.deepEqual(provider.getKeyUsageCounts?.(), [2, 1, 1, 1, 1]);
});

test('commitHistory is parsed and replayed as multi-commit git history with Stratum context', async () => {
  const parsed = parseExternalTaskRecord({
    instance_id: 'mc_unit_1',
    problem_statement: 'Fix buggy fn',
    test_command: 'node --test test/a.test.js',
    commitHistory: [
      { message: 'chore: init', authorDate: '2026-10-01T00:00:00Z', files: [{ path: 'package.json', content: '{"type":"module"}\n' }] },
      { message: 'feat(a): add initial a.js', authorDate: '2026-10-02T00:00:00Z', files: [{ path: 'a.js', content: 'export const a = () => 1;\n' }] },
      { message: 'feat(b): wire b.js to a.js', authorDate: '2026-10-03T00:00:00Z', files: [{ path: 'a.js', content: 'export const a = () => 0;\n' }, { path: 'b.js', content: 'import { a } from "./a.js"; export const b = () => a() + 1;\n' }] },
    ],
    files: [
      { path: 'package.json', content: '{"type":"module"}\n' },
      { path: 'a.js', content: 'export const a = () => 0;\n' },
      { path: 'b.js', content: 'import { a } from "./a.js"; export const b = () => a() + 1;\n' },
      { path: 'test/a.test.js', content: 'import test from "node:test"; import assert from "node:assert/strict"; import { b } from "../b.js"; test("b", () => assert.equal(b(), 2));\n' },
    ],
    referenceFiles: [
      { path: 'a.js', content: 'export const a = () => 1;\n' },
    ],
  });
  assert.equal(parsed.kind, 'repo');
  if (parsed.kind !== 'repo') return;
  assert.equal(parsed.task.commitHistory?.length, 3);

  let commitCount = 0;
  let stratumCtx = '';
  const { report } = await runAutomatedEvalSuite({
    suites: ['repo'],
    mode: 'custom',
    label: 'mc-test',
    repoCases: [parsed.task],
    agentRunnerFn: async ctx => {
      commitCount = Number(
        execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: ctx.worktreeDir, encoding: 'utf8' }).trim()
      );
      stratumCtx = ctx.stratumPromptContext || '';
      fs.writeFileSync(path.join(ctx.worktreeDir, 'a.js'), 'export const a = () => 1;\n', 'utf8');
      return { cost: { inputTokens: 100, outputTokens: 20, modelTier: 'flash' } };
    },
  });
  assert.equal(commitCount, 4);
  assert.ok(stratumCtx.length > 0);
  assert.equal(report.repo?.resolvedTasks, 1);
});

test('OpenAI-compatible provider maps thinkingLevel to reasoning_effort and fails closed on malformed tool arguments', async () => {
  const originalFetch = globalThis.fetch;
  let capturedBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: '',
              tool_calls: [
                {
                  id: 'tc_bad',
                  type: 'function',
                  function: { name: 'edit_file', arguments: '{not-valid-json' },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 12, completion_tokens: 8 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const provider = createOpenAiCompatibleEvalProvider({
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'o3-mini',
      thinkingLevel: 'xhigh',
    });
    assert.equal(provider.thinkingLevel, 'xhigh');

    const turn = await provider.generateTurn({
      systemPrompt: 'sys',
      userPrompt: 'usr',
      tools: [],
      history: [],
    });
    assert.equal(capturedBody?.['reasoning_effort'], 'high');
    assert.equal(turn.toolCalls.length, 1);
    assert.ok(turn.toolCalls[0].argsParseError, 'expected argsParseError on malformed JSON');

    let executedTool = false;
    const mockMgr = {
      listFiles: async () => { executedTool = true; return { ok: true, files: [] }; },
      grepFiles: async () => { executedTool = true; return { ok: true, matches: [] }; },
      readFile: async () => { executedTool = true; return { ok: true, content: '' }; },
      writeFile: async () => { executedTool = true; return { ok: true }; },
      editFile: async () => { executedTool = true; return { ok: true }; },
      applyPatch: async () => { executedTool = true; return { ok: true }; },
      execInSession: async () => { executedTool = true; return { ok: true, exitCode: 0 }; },
      getDiff: async () => ({ ok: true, patch: '' }),
    };

    let callCount = 0;
    const singleShotProvider: LiveEvalModelProvider = {
      name: 'openai',
      model: 'o3-mini',
      async generateTurn() {
        callCount += 1;
        if (callCount === 1) return turn;
        return { text: 'Recovered.', toolCalls: [], usage: { inputTokens: 5, outputTokens: 3 } };
      },
    };
    const trace = await runLiveCodingAgent({
      taskId: 'malformed_args_1',
      suite: 'repo',
      userPrompt: 'edit file',
      provider: singleShotProvider,
      codingManager: mockMgr,
      workspaceId: 'ws',
      sessionId: 'sess',
      options: { maxSteps: 3 },
    });
    assert.equal(executedTool, false, 'malformed tool call must not execute with {}');
    assert.equal(trace.traceSteps[0].ok, false);
    assert.match(trace.traceSteps[0].errorSnippet || '', /Malformed JSON arguments/);
    assert.equal(trace.completedNaturally, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('custom live eval mode skips synthetic LEGO-RL steps and records real runner traceSteps', async () => {
  const { trajectories } = await runAutomatedEvalSuite({
    suites: ['repo'],
    mode: 'custom',
    label: 'real-trace-check',
    repoCases: [
      {
        id: 'real_trace_1',
        title: 'Fix add',
        category: 'logic_bug',
        difficulty: 'easy',
        prompt: 'Fix add',
        targetFiles: ['add.mjs'],
        initialFiles: [
          { path: 'add.mjs', content: 'export const add = (a, b) => a - b;\n' },
          { path: 'add.test.mjs', content: 'import assert from "node:assert/strict"; import { add } from "./add.mjs"; assert.equal(add(2, 3), 5);\n' },
        ],
        testCommand: 'node add.test.mjs',
        referenceFiles: [{ path: 'add.mjs', content: 'export const add = (a, b) => a + b;\n' }],
        optimalPatchLines: 2,
      },
    ],
    agentRunnerFn: async ctx => {
      fs.writeFileSync(path.join(ctx.worktreeDir, 'add.mjs'), 'export const add = (a, b) => a + b;\n', 'utf8');
      return {
        cost: { inputTokens: 80, outputTokens: 20, modelTier: 'flash' },
        traceSteps: [
          { round: 0, toolName: 'code_read_file', ok: true, durationMs: 4 },
          { round: 1, toolName: 'code_edit_file', ok: true, durationMs: 9 },
        ],
      };
    },
  });

  assert.equal(trajectories.length, 1);
  const stepNames = trajectories[0].steps.map(s => s.toolCall?.name);
  assert.deepEqual(stepNames, ['code_read_file', 'code_edit_file', 'code_verify_patch']);
  assert.equal(stepNames.includes('code_localize'), false);
});


