#!/usr/bin/env node
/**
 * CLI runner for the Code-Pack Automated Evaluation Suite & LEGO-RL Trajectory Logger (Phase 7).
 *
 * Usage:
 *   node bin/run-coding-eval.mjs [--suite all|repo|terminal|safety] [--mode reference|noop]
 *                                [--baseline path/to/baseline.json] [--out path/to/report.json]
 *                                [--trajectories-out path/to/trajectories.jsonl] [--tune-routing]
 *                                [--harness-version v] [--json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { runAutomatedEvalSuite } from '../dist/server/services/coding-eval-runner.js';
import { serializeLegoRlTrajectoryJsonl } from '../web/lib/coding-session-core.mjs';

function parseArgs(argv) {
  const opts = {
    suite: 'all',
    mode: 'reference',
    label: '',
    harnessVersion: 'code-pack-2026.12',
    baseline: '',
    out: '',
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
    } else if (arg === '--suite' && argv[i + 1]) {
      opts.suite = String(argv[++i]).toLowerCase();
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = String(argv[++i]).toLowerCase();
    } else if (arg === '--label' && argv[i + 1]) {
      opts.label = String(argv[++i]);
    } else if (arg === '--harness-version' && argv[i + 1]) {
      opts.harnessVersion = String(argv[++i]);
    } else if (arg === '--baseline' && argv[i + 1]) {
      opts.baseline = String(argv[++i]);
    } else if (arg === '--out' && argv[i + 1]) {
      opts.out = String(argv[++i]);
    } else if (arg === '--trajectories-out' && argv[i + 1]) {
      opts.trajectoriesOut = String(argv[++i]);
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const suites =
  opts.suite === 'all'
    ? ['repo', 'terminal', 'safety']
    : opts.suite
        .split(',')
        .map(s => s.trim())
        .filter(s => ['repo', 'terminal', 'safety'].includes(s));

if (suites.length === 0) {
  console.error(`Invalid --suite "${opts.suite}". Use all, repo, terminal, or safety.`);
  process.exit(2);
}

const mode = opts.mode === 'noop' ? 'noop' : 'reference';
let baseline = null;
if (opts.baseline) {
  const abs = path.resolve(opts.baseline);
  baseline = JSON.parse(fs.readFileSync(abs, 'utf8'));
}

const { report, comparison, trajectories, tuningRecommendation } = await runAutomatedEvalSuite({
  suites,
  mode,
  label: opts.label || mode,
  harnessVersion: opts.harnessVersion,
  baseline,
});

if (opts.out) {
  const absOut = path.resolve(opts.out);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, JSON.stringify(report, null, 2), 'utf8');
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
        comparison,
        trajectoryCount: trajectories.length,
        ...(opts.tuneRouting ? { tuningRecommendation } : {}),
      },
      null,
      2
    )
  );
} else {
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
if (mode === 'reference' && !report.overallPassed) {
  process.exit(1);
}
