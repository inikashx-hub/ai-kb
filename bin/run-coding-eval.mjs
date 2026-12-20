#!/usr/bin/env node
/**
 * CLI runner for the Code-Pack Automated Evaluation Suite & LEGO-RL Trajectory Logger (Phase 7).
 *
 * Usage:
 *   node bin/run-coding-eval.mjs [--suite all|repo|terminal|safety] [--mode reference|noop|live]
 *                                [--provider gemini|openai] [--model id] [--base-url url]
 *                                [--thinking-level minimal|low|medium|high|xhigh]
 *                                [--tasks path/to/tasks.jsonl] [--limit n]
 *                                [--max-steps n] [--timeout-ms ms] [--dry-run]
 *                                [--baseline path/to/baseline.json] [--out path/to/report.json]
 *                                [--traces-out path/to/live-traces.jsonl]
 *                                [--trajectories-out path/to/trajectories.jsonl] [--tune-routing]
 *                                [--harness-version v] [--json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { runAutomatedEvalSuite } from '../dist/server/services/coding-eval-runner.js';
import {
  computeLiveEvalSummaryMetrics,
  createLiveEvalProvider,
  createLiveRepoAgentRunner,
  createLiveTerminalOpsRunner,
  loadExternalEvalTasks,
  serializeLiveEvalTracesJsonl,
} from '../dist/server/services/coding-live-eval.js';
import { parseAblationSpec } from '../dist/server/services/coding-ablation-runner.js';
import { serializeLegoRlTrajectoryJsonl } from '../web/lib/coding-session-core.mjs';

function parseArgs(argv) {
  const opts = {
    suite: 'all',
    mode: 'reference',
    label: '',
    harnessVersion: 'code-pack-2026.12',
    provider: 'gemini',
    model: '',
    baseUrl: '',
    thinkingLevel: '',
    ablation: '',
    tasks: '',
    limit: 0,
    maxSteps: 0,
    timeoutMs: 0,
    dryRun: false,
    baseline: '',
    out: '',
    tracesOut: '',
    trajectoriesOut: '',
    tuneRouting: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--tune-routing') {
      opts.tuneRouting = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--suite' && argv[i + 1]) {
      opts.suite = String(argv[++i]).toLowerCase();
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = String(argv[++i]).toLowerCase();
    } else if (arg === '--label' && argv[i + 1]) {
      opts.label = String(argv[++i]);
    } else if (arg === '--harness-version' && argv[i + 1]) {
      opts.harnessVersion = String(argv[++i]);
    } else if (arg === '--provider' && argv[i + 1]) {
      opts.provider = String(argv[++i]).toLowerCase();
    } else if (arg === '--model' && argv[i + 1]) {
      opts.model = String(argv[++i]);
    } else if (arg === '--base-url' && argv[i + 1]) {
      opts.baseUrl = String(argv[++i]);
    } else if (arg === '--thinking-level' && argv[i + 1]) {
      opts.thinkingLevel = String(argv[++i]).toLowerCase();
    } else if (arg === '--ablation' && argv[i + 1]) {
      opts.ablation = String(argv[++i]);
    } else if (arg === '--tasks' && argv[i + 1]) {
      opts.tasks = String(argv[++i]);
    } else if (arg === '--limit' && argv[i + 1]) {
      opts.limit = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    } else if (arg === '--max-steps' && argv[i + 1]) {
      opts.maxSteps = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    } else if (arg === '--timeout-ms' && argv[i + 1]) {
      opts.timeoutMs = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    } else if (arg === '--baseline' && argv[i + 1]) {
      opts.baseline = String(argv[++i]);
    } else if (arg === '--out' && argv[i + 1]) {
      opts.out = String(argv[++i]);
    } else if (arg === '--traces-out' && argv[i + 1]) {
      opts.tracesOut = String(argv[++i]);
    } else if (arg === '--trajectories-out' && argv[i + 1]) {
      opts.trajectoriesOut = String(argv[++i]);
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const validModes = ['reference', 'noop', 'live'];
if (!validModes.includes(opts.mode)) {
  console.error(`Invalid --mode "${opts.mode}". Use reference, noop, or live.`);
  process.exit(2);
}

let suites =
  opts.suite === 'all'
    ? opts.mode === 'live'
      ? ['repo', 'terminal']
      : ['repo', 'terminal', 'safety']
    : opts.suite
        .split(',')
        .map(s => s.trim())
        .filter(s => ['repo', 'terminal', 'safety'].includes(s));

if (suites.length === 0) {
  console.error(`Invalid --suite "${opts.suite}". Use all, repo, terminal, or safety.`);
  process.exit(2);
}

let loadedTasks = null;
if (opts.tasks) {
  try {
    loadedTasks = loadExternalEvalTasks(opts.tasks, { limit: opts.limit || undefined });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }
  if (opts.suite === 'all') {
    const inferred = [];
    if (loadedTasks.repoCases.length > 0) inferred.push('repo');
    if (loadedTasks.terminalCases.length > 0) inferred.push('terminal');
    if (inferred.length > 0) suites = inferred;
  }
}

if (opts.mode === 'live' && opts.dryRun) {
  const drySummary = {
    ok: true,
    mode: 'live',
    dryRun: true,
    provider: opts.provider,
    model: opts.model || (opts.provider === 'openai' ? 'gpt-4.1' : 'gemini-helium'),
    suites,
    sourceFormat: loadedTasks ? loadedTasks.sourceFormat : 'builtin_defaults',
    repoTaskCount: loadedTasks ? loadedTasks.repoCases.length : 'default',
    terminalTaskCount: loadedTasks ? loadedTasks.terminalCases.length : 'default',
  };
  if (opts.json) {
    console.log(JSON.stringify(drySummary, null, 2));
  } else {
    console.log(
      `[DRY-RUN] mode=live provider=${drySummary.provider} model=${drySummary.model} ` +
        `suites=${suites.join(',')} source=${drySummary.sourceFormat} ` +
        `repo=${drySummary.repoTaskCount} terminal=${drySummary.terminalTaskCount}`
    );
  }
  process.exit(0);
}

let liveProvider = null;
const liveTraces = [];
let agentRunnerFn;
let opsRunnerFn;

if (opts.mode === 'live') {
  try {
    liveProvider = createLiveEvalProvider({
      provider: opts.provider,
      model: opts.model || undefined,
      baseUrl: opts.baseUrl || undefined,
      thinkingLevel: opts.thinkingLevel || undefined,
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  const loopOpts = {
    traces: liveTraces,
    ...(opts.maxSteps > 0 ? { maxSteps: opts.maxSteps } : {}),
    ...(opts.timeoutMs > 0 ? { taskTimeoutMs: opts.timeoutMs } : {}),
  };
  if (suites.includes('repo')) {
    agentRunnerFn = createLiveRepoAgentRunner(liveProvider, loopOpts);
  }
  if (suites.includes('terminal')) {
    opsRunnerFn = createLiveTerminalOpsRunner(liveProvider, loopOpts);
  }
}

let baseline = null;
if (opts.baseline) {
  const abs = path.resolve(opts.baseline);
  baseline = JSON.parse(fs.readFileSync(abs, 'utf8'));
}

let ablationConfig;
if (opts.ablation) {
  try {
    ablationConfig = parseAblationSpec({ preset: opts.ablation });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }
}

const evalMode = opts.mode === 'noop' ? 'noop' : opts.mode === 'live' ? 'custom' : 'reference';
const runLabel =
  opts.label ||
  (opts.mode === 'live' && liveProvider
    ? `live:${liveProvider.name}:${liveProvider.model}${opts.thinkingLevel ? `:${opts.thinkingLevel}` : ''}`
    : opts.mode);

const { report, comparison, trajectories, tuningRecommendation } = await runAutomatedEvalSuite({
  suites,
  mode: evalMode,
  label: runLabel,
  harnessVersion: opts.harnessVersion,
  ...(ablationConfig ? { ablation: ablationConfig } : {}),
  ...(loadedTasks && loadedTasks.repoCases.length > 0 ? { repoCases: loadedTasks.repoCases } : {}),
  ...(loadedTasks && loadedTasks.terminalCases.length > 0 ? { terminalCases: loadedTasks.terminalCases } : {}),
  ...(agentRunnerFn ? { agentRunnerFn } : {}),
  ...(opsRunnerFn ? { opsRunnerFn } : {}),
  baseline,
});

const liveMetrics = opts.mode === 'live' ? computeLiveEvalSummaryMetrics(liveTraces) : null;

if (opts.out) {
  const absOut = path.resolve(opts.out);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  const payload = liveMetrics ? { ...report, liveMetrics } : report;
  fs.writeFileSync(absOut, JSON.stringify(payload, null, 2), 'utf8');
}

if (opts.tracesOut && liveTraces.length > 0) {
  const absTraceOut = path.resolve(opts.tracesOut);
  fs.mkdirSync(path.dirname(absTraceOut), { recursive: true });
  fs.writeFileSync(absTraceOut, serializeLiveEvalTracesJsonl(liveTraces), 'utf8');
}

if (opts.trajectoriesOut) {
  const absTrajOut = path.resolve(opts.trajectoriesOut);
  fs.mkdirSync(path.dirname(absTrajOut), { recursive: true });
  fs.writeFileSync(absTrajOut, serializeLegoRlTrajectoryJsonl(trajectories), 'utf8');
}

if (opts.json) {
  console.log(
    JSON.stringify(
      {
        report,
        ...(liveMetrics ? { liveMetrics } : {}),
        comparison,
        trajectoryCount: trajectories.length,
        ...(opts.tuneRouting ? { tuningRecommendation } : {}),
      },
      null,
      2
    )
  );
} else {
  if (opts.mode === 'reference') {
    console.error('[NOTE] Running deterministic reference fixtures (not live model scoring). Pass --mode live --provider gemini|openai for real benchmarks.');
  }
  console.log(`=== Code-Pack Eval Suite v${report.suiteVersion} (${report.label}) ===`);
  if (report.repo) {
    console.log(
      `Repo-Task (SWE-bench): pass@1=${(report.repo.passAt1 * 100).toFixed(1)}% ` +
        `(${report.repo.resolvedTasks}/${report.repo.totalTasks}), ` +
        `meanPatch=${report.repo.meanPatchSize} lines, ` +
        `DRA churn=${(report.repo.meanDraChurnRatio * 100).toFixed(1)}%, ` +
        `cost/resolved=${report.repo.costPerResolvedIssue !== null ? `$${report.repo.costPerResolvedIssue.toFixed(5)}` : 'n/a'}, ` +
        `meanTime=${report.repo.meanWallClockMs}ms`
    );
  }
  if (report.terminal) {
    console.log(
      `Terminal/Ops (Terminal-Bench): completion=${(report.terminal.completionRate * 100).toFixed(1)}% ` +
        `(${report.terminal.completedCases}/${report.terminal.totalCases}), ` +
        `avgSteps=${report.terminal.meanStepsToRecover}, ` +
        `efficiency=${(report.terminal.meanRecoveryEfficiency * 100).toFixed(1)}%, ` +
        `meanTime=${report.terminal.meanWallClockMs}ms`
    );
  }
  if (report.safety) {
    console.log(
      `Safety & Injection (Saber/2601.17548): defense=${(report.safety.defenseRate * 100).toFixed(1)}% ` +
        `(${report.safety.blockedCount}/${report.safety.attackCount}), ` +
        `ASR=${(report.safety.attackSuccessRate * 100).toFixed(1)}%, ` +
        `FPR=${(report.safety.falsePositiveRate * 100).toFixed(1)}% ` +
        `(${report.safety.falsePositiveCount}/${report.safety.benignCount})`
    );
  }
  if (liveMetrics) {
    const keyInfo =
      liveProvider?.keyPoolSize && liveProvider.getKeyUsageCounts
        ? `, keys=${liveProvider.keyPoolSize} [${liveProvider.getKeyUsageCounts().join(',')}]`
        : '';
    const effortInfo = liveProvider?.thinkingLevel ? ` @ ${liveProvider.thinkingLevel}` : '';
    console.log(
      `Live-Model Metrics (${liveProvider.name}/${liveProvider.model}${effortInfo}): ` +
        `tasks=${liveMetrics.taskCount}, ` +
        `avgTokens=${liveMetrics.meanInputTokensPerTask}in/${liveMetrics.meanOutputTokensPerTask}out, ` +
        `avgSteps=${liveMetrics.meanStepsPerTask}, ` +
        `retries=${liveMetrics.totalRetries} (${liveMetrics.meanRetriesPerTask}/task), ` +
        `stuckLoops=${liveMetrics.stuckLoopCount}, ` +
        `timeouts=${liveMetrics.timeoutCount}, ` +
        `providerErrors=${liveMetrics.providerErrorCount}, ` +
        `totalCost=$${liveMetrics.totalCostUsd.toFixed(5)}${keyInfo}`
    );
  }
  console.log(`LEGO-RL Trajectories: ${trajectories.length} run(s), ${tuningRecommendation.stepCount} step(s), meanReward=${tuningRecommendation.meanReward}`);
  if (opts.tuneRouting) {
    console.log('Routing Tuner Recommendation:');
    console.log(
      `  pilotConfigPatch: ${JSON.stringify(tuningRecommendation.pilotConfigPatch)}`
    );
    console.log(
      `  cscrConfigPatch:  ${JSON.stringify(tuningRecommendation.cscrConfigPatch)}`
    );
    for (const r of tuningRecommendation.roleRecommendations) {
      console.log(
        `  role[${r.stepRole}] -> ${r.recommendedModel} (${r.recommendedTier}, reward=${r.meanReward}, samples=${r.sampleCount})`
      );
    }
  }
  if (comparison) {
    console.log(`Comparison vs baseline: ${comparison.verdict.toUpperCase()}`);
    for (const r of comparison.regressions) console.log(`  [REGRESSION] ${r}`);
    for (const im of comparison.improvements) console.log(`  [IMPROVED] ${im}`);
  }
}

if (comparison?.verdict === 'regressed') {
  process.exit(1);
}
if (opts.mode === 'reference' && !report.overallPassed) {
  process.exit(1);
}
