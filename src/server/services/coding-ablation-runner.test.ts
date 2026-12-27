import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  ABLATION_SUBSYSTEM_KEYS,
  buildLeaveOneOutVariants,
  computeAblationVerdict,
  formatAblationReportMarkdown,
  parseAblationSpec,
  runCodingAblationStudy,
} from './coding-ablation-runner.js';
import { createCodingSessionManager } from '../../../server-coding.mjs';

function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('parseAblationSpec handles presets, CSV overrides, and rejects invalid keys', () => {
  const all = parseAblationSpec({ preset: 'all' });
  for (const key of ABLATION_SUBSYSTEM_KEYS) {
    assert.equal(all[key], true);
  }

  const min = parseAblationSpec({ preset: 'minimal', enable: ['assay,dra'] });
  assert.equal(min.assay, true);
  assert.equal(min.dra, true);
  assert.equal(min.stratum, false);
  assert.equal(min.ultracode, false);

  const noStratum = parseAblationSpec({ preset: 'no-stratum', disable: ['legoRl,elite'] });
  assert.equal(noStratum.stratum, false);
  assert.equal(noStratum.legoRl, false);
  assert.equal(noStratum.elite, false);
  assert.equal(noStratum.assay, true);

  assert.throws(() => parseAblationSpec({ preset: 'unknown' }), /Unknown ablation preset/);
  assert.throws(() => parseAblationSpec({ disable: ['bogusSubsystem'] }), /Unknown ablation subsystem/);
});

test('buildLeaveOneOutVariants produces baseline + each subsystem + minimal', () => {
  const full = buildLeaveOneOutVariants();
  assert.equal(full.length, 1 + ABLATION_SUBSYSTEM_KEYS.length + 1);
  assert.equal(full[0].id, 'baseline_all_on');
  assert.equal(full[full.length - 1].id, 'minimal_all_off');

  const subset = buildLeaveOneOutVariants({ only: ['stratum,dra'], includeMinimal: false });
  assert.deepEqual(
    subset.map(v => v.id),
    ['baseline_all_on', 'no_stratum', 'no_dra']
  );
});

test('computeAblationVerdict emits KEEP, PRUNE_CANDIDATE, and NEUTRAL accurately', () => {
  const base = {
    passAt1: 0.8,
    completionRate: 0.8,
    totalCostUsd: 1.0,
    meanWallClockMs: 1000,
    meanRetriesPerTask: 1.0,
  };

  const keepQuality = computeAblationVerdict(base, {
    ...base,
    ablatedSubsystem: 'stratum',
    passAt1: 0.6,
  });
  assert.equal(keepQuality.verdict, 'KEEP');

  const keepRetries = computeAblationVerdict(base, {
    ...base,
    ablatedSubsystem: 'assay',
    meanRetriesPerTask: 1.8,
  });
  assert.equal(keepRetries.verdict, 'KEEP');

  const prune = computeAblationVerdict(base, {
    ...base,
    ablatedSubsystem: 'dra',
    totalCostUsd: 0.85,
    meanWallClockMs: 800,
  });
  assert.equal(prune.verdict, 'PRUNE_CANDIDATE');

  const neutral = computeAblationVerdict(base, {
    ...base,
    ablatedSubsystem: 'elite',
    totalCostUsd: 0.99,
    meanWallClockMs: 990,
  });
  assert.equal(neutral.verdict, 'NEUTRAL');

  // Sub-2% quality noise should stay NEUTRAL under default 0.02 threshold
  const tinyNoise = computeAblationVerdict(base, {
    ...base,
    ablatedSubsystem: 'assay',
    passAt1: 0.79,
  });
  assert.equal(tinyNoise.verdict, 'NEUTRAL');

  // Larger than 2% drop should trigger KEEP
  const realDrop = computeAblationVerdict(base, {
    ...base,
    ablatedSubsystem: 'assay',
    passAt1: 0.75,
  });
  assert.equal(realDrop.verdict, 'KEEP');

  // Must fail closed instead of silently remapping 'all'/'none' to 'stratum'
  assert.throws(
    () => computeAblationVerdict(base, { ...base, ablatedSubsystem: 'all' }),
    /single ablated subsystem/
  );
  assert.throws(
    () => computeAblationVerdict(base, { ...base, ablatedSubsystem: 'none' }),
    /single ablated subsystem/
  );
});

test('createCodingSessionManager genuinely skips ablated subsystems at runtime', async () => {
  const tmp = makeTmpDir('aikb-ablation-mgr-');
  try {
    const baseDir = path.join(tmp, 'base');
    const wsId = 'ws_abl';
    const repoDir = path.join(baseDir, wsId);
    fs.mkdirSync(repoDir, { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'index.js'), 'export const x = 1;\n', 'utf8');
    execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'eval@aikb.local'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Eval'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });

    const mgr = createCodingSessionManager({
      dataDir: path.join(tmp, 'data'),
      defaultBaseDir: baseDir,
      ablation: {
        stratum: false,
        assay: false,
        dra: false,
        retrace: false,
        ultracode: false,
        elite: false,
        legoRl: false,
      },
    });
    try {
      const cfg = mgr.getAblationConfig();
      assert.equal(cfg.stratum, false);
      assert.equal(cfg.ultracode, false);

      const started = await mgr.startSession({ workspaceId: wsId, title: 'Ablated Session' });
      assert.equal(started.ok, true);
      assert.equal(started.stratumContext, undefined);

      const sid = started.session.sessionId;
      const stratumRes = mgr.refreshStratumMemory({ workspaceId: wsId, sessionId: sid });
      assert.equal(stratumRes.skipped, true);
      assert.equal(stratumRes.reason, 'ablated:stratum');

      const draRes = await mgr.pruneDeltaResidue({ workspaceId: wsId, sessionId: sid });
      assert.equal(draRes.skipped, true);
      assert.equal(draRes.reason, 'ablated:dra');

      const ucRes = await mgr.runUltracodeScaling({ workspaceId: wsId, sessionId: sid, originalRequest: 'test' });
      assert.equal(ucRes.ok, false);
      assert.equal(ucRes.skipped, true);
      assert.equal(ucRes.reason, 'ablated:ultracode');

      const verifyRes = await mgr.verifyPatch({
        workspaceId: wsId,
        sessionId: sid,
        originalRequest: 'test',
        runTests: false,
      });
      assert.equal(verifyRes.ok, true);
      assert.equal(verifyRes.assayEvidence, null);
      assert.equal(verifyRes.legoTrajectoryId, undefined);
      assert.match(String(verifyRes.blindSkippedReason || verifyRes.retrace?.skippedReason || 'RETRACE ablated'), /RETRACE ablated/);
    } finally {
      mgr.dispose();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runCodingAblationStudy executes end-to-end and renders Markdown', async () => {
  const study = await runCodingAblationStudy({
    mode: 'reference',
    suites: ['repo'],
    only: ['stratum,assay'],
    repoCases: [
      {
        id: 'abl_repo_1',
        title: 'Simple add fix',
        category: 'logic_bug',
        difficulty: 'easy',
        prompt: 'Fix add()',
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
  });
  assert.equal(study.variants.length, 4); // baseline + stratum + assay + minimal
  assert.equal(study.verdicts.length, 2);
  const md = formatAblationReportMarkdown(study);
  assert.match(md, /# ai-kb Coding Agent Ablation Report \(reference\)/);
  assert.match(md, /`stratum`/);
  assert.match(md, /`assay`/);
});

test('CLI bin/run-coding-ablation.mjs dry-run and fail-closed live check', () => {
  const cleanEnv = { ...process.env };
  delete cleanEnv.GEMINI_API_KEY;
  delete cleanEnv.OPENAI_API_KEY;

  const dry = spawnSync(
    process.execPath,
    ['bin/run-coding-ablation.mjs', '--dry-run', '--only', 'stratum,dra', '--json'],
    { env: cleanEnv, encoding: 'utf8' }
  );
  assert.equal(dry.status, 0, dry.stderr);
  const parsed = JSON.parse(dry.stdout) as { ok: boolean; variantIds: string[] };
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.variantIds, ['baseline_all_on', 'no_stratum', 'no_dra', 'minimal_all_off']);

  const liveNoKey = spawnSync(
    process.execPath,
    ['bin/run-coding-ablation.mjs', '--mode', 'live', '--provider', 'gemini'],
    { env: cleanEnv, encoding: 'utf8' }
  );
  assert.notEqual(liveNoKey.status, 0);
  assert.match(liveNoKey.stderr, /GEMINI_API_KEY.*is required/);
});

test('all 7 ablation toggles produce distinct measurable subsystem signals', async () => {
  const { executeLiveEvalTool } = await import('./coding-live-eval.js');
  const seenDiffOutputs = new Map<string, string>();
  const variantCandidateCounts = new Map<string, number>();

  const study = await runCodingAblationStudy({
    mode: 'custom',
    suites: ['repo'],
    includeMinimal: false,
    enableUltracode: true,
    ultracodeK: 2,
    repoCases: [
      {
        id: 'abl_all7_1',
        title: 'Two-file fix for all 7 toggles',
        category: 'logic_bug',
        difficulty: 'easy',
        prompt: 'Fix add() in a.mjs and mul() in b.mjs',
        targetFiles: ['a.mjs', 'b.mjs'],
        initialFiles: [
          { path: 'a.mjs', content: 'export const add = (a, b) => a - b;\n' },
          { path: 'b.mjs', content: 'export const mul = (a, b) => a + b;\n' },
          {
            path: 'check.test.mjs',
            content:
              'import assert from "node:assert/strict"; import { add } from "./a.mjs"; import { mul } from "./b.mjs"; assert.equal(add(2, 3), 5); assert.equal(mul(2, 3), 6);\n',
          },
        ],
        testCommand: 'node check.test.mjs',
        referenceFiles: [
          { path: 'a.mjs', content: 'export const add = (a, b) => a + b;\n' },
          { path: 'b.mjs', content: 'export const mul = (a, b) => a * b;\n' },
        ],
        optimalPatchLines: 4,
      },
    ],
    createAgentRunner: spec => async ctx => {
      const idx = variantCandidateCounts.get(spec.id) ?? 0;
      variantCandidateCounts.set(spec.id, idx + 1);
      if (ctx.ablation?.ultracode !== false) {
        // Edit distinct files across candidates so ELITE composite merge can attempt integration
        if (idx % 2 === 0) {
          fs.writeFileSync(path.join(ctx.worktreeDir, 'a.mjs'), 'export const add = (a, b) => a + b;\n', 'utf8');
        } else {
          fs.writeFileSync(path.join(ctx.worktreeDir, 'b.mjs'), 'export const mul = (a, b) => a * b;\n', 'utf8');
        }
      } else {
        fs.writeFileSync(path.join(ctx.worktreeDir, 'a.mjs'), 'export const add = (a, b) => a + b;\n', 'utf8');
        fs.writeFileSync(path.join(ctx.worktreeDir, 'b.mjs'), 'export const mul = (a, b) => a * b;\n', 'utf8');
      }

      const diffToolRes = await executeLiveEvalTool(
        ctx.codingManager,
        ctx.workspaceId,
        ctx.sessionId,
        { id: `diff_${spec.id}_${idx}`, name: 'diff', args: {} },
        { analyzeDra: ctx.analyzeDra }
      );
      if (!seenDiffOutputs.has(spec.id)) {
        seenDiffOutputs.set(spec.id, diffToolRes.output);
      }
      return {
        cost: { inputTokens: 100, outputTokens: 20, modelTier: 'flash_lite' },
      };
    },
    createBlindVerifier: (_spec, sink) => async ({ role }) => {
      sink.calls += 1;
      sink.inputTokens += 15;
      sink.outputTokens += 10;
      sink.costUsd += 0.0001;
      if (role === 'retrace_reconstruct') {
        return JSON.stringify({
          inferredGoal: 'Fix add and mul helpers',
          behavioralChanges: ['add now sums', 'mul now multiplies'],
          riskAreas: [],
        });
      }
      return JSON.stringify({
        aligned: true,
        score: 95,
        verdict: 'pass',
        missingRequirements: [],
        unrequestedChanges: [],
        summary: 'Matches request',
      });
    },
  });

  const byId = new Map(study.variants.map(v => [v.id, v]));
  const base = byId.get('baseline_all_on')!;
  const noStratum = byId.get('no_stratum')!;
  const noAssay = byId.get('no_assay')!;
  const noDra = byId.get('no_dra')!;
  const noRetrace = byId.get('no_retrace')!;
  const noUltracode = byId.get('no_ultracode')!;
  const noElite = byId.get('no_elite')!;
  const noLegoRl = byId.get('no_legoRl')!;

  // 1. Stratum
  assert.ok((base.subsystemSignals?.stratumPromptChars ?? 0) > 0, 'baseline should include stratum context');
  assert.equal(noStratum.subsystemSignals?.stratumPromptChars, 0, 'no_stratum should omit stratum context');

  // 2. Assay
  assert.equal(base.subsystemSignals?.assayEnabled, true, 'baseline should enable assay');
  assert.equal(noAssay.subsystemSignals?.assayEnabled, false, 'no_assay should disable assay');

  // 3. DRA
  assert.ok((base.subsystemSignals?.draFeedbackCalls ?? 0) > 0, 'baseline should invoke DRA feedback');
  assert.match(seenDiffOutputs.get('baseline_all_on') || '', /\[DRA Residue Analysis\]/);
  assert.equal(noDra.subsystemSignals?.draFeedbackCalls, 0, 'no_dra should skip DRA feedback');
  assert.doesNotMatch(seenDiffOutputs.get('no_dra') || '', /\[DRA Residue Analysis\]/);

  // 4. RETRACE
  assert.equal(base.subsystemSignals?.retraceExecuted, true, 'baseline should run RETRACE verifier');
  assert.ok((base.retraceCalls ?? 0) > 0, 'baseline should record RETRACE verifier calls');
  assert.equal(noRetrace.subsystemSignals?.retraceExecuted, false, 'no_retrace should skip RETRACE verifier');
  assert.equal(noRetrace.retraceCalls ?? 0, 0, 'no_retrace should make zero verifier calls');

  // 5. Ultracode
  assert.equal(base.subsystemSignals?.ultracodeAttempted, true, 'baseline should attempt Ultracode');
  assert.equal(noUltracode.subsystemSignals?.ultracodeAttempted, false, 'no_ultracode should skip Ultracode');
  assert.equal(noUltracode.passAt1, 1, 'no_ultracode should fall back cleanly to single-candidate runner');

  // 6. ELITE
  assert.equal(base.subsystemSignals?.eliteAttempted, true, 'baseline should attempt ELITE composite merge');
  assert.equal(noElite.subsystemSignals?.ultracodeAttempted, true, 'no_elite should still run Ultracode');
  assert.equal(noElite.subsystemSignals?.eliteAttempted, false, 'no_elite should skip ELITE merge');

  // 7. LEGO-RL
  assert.ok((base.subsystemSignals?.legoRlTrajectories ?? 0) > 0, 'baseline should emit LEGO-RL trajectory');
  assert.equal(noLegoRl.subsystemSignals?.legoRlTrajectories, 0, 'no_legoRl should omit LEGO-RL trajectories');

  const md = formatAblationReportMarkdown(study);
  assert.match(md, /## Subsystem Activation Signals/);
  assert.match(md, /Without elite/);
  assert.match(md, /Without legoRl/);
});

test('Ultracode eval forwards diverse strategies, runs tests, and aggregates candidate cost', async () => {
  const seenStrategies: string[] = [];
  const study = await runCodingAblationStudy({
    mode: 'custom',
    suites: ['repo'],
    only: ['ultracode'],
    includeMinimal: false,
    enableUltracode: true,
    ultracodeK: 2,
    repoCases: [
      {
        id: 'uc_fix_check',
        title: 'Ultracode strategy and test gating check',
        category: 'logic_bug',
        difficulty: 'easy',
        prompt: 'Make add(a, b) return a + b',
        targetFiles: ['add.mjs'],
        initialFiles: [
          { path: 'add.mjs', content: 'export const add = (a, b) => a - b;\n' },
          {
            path: 'add.test.mjs',
            content: 'import assert from "node:assert/strict"; import { add } from "./add.mjs"; assert.equal(add(2, 3), 5);\n',
          },
        ],
        testCommand: 'node add.test.mjs',
        referenceFiles: [{ path: 'add.mjs', content: 'export const add = (a, b) => a + b;\n' }],
        optimalPatchLines: 2,
      },
    ],
    createAgentRunner: spec => async ctx => {
      if (spec.id === 'baseline_all_on' && ctx.ultracodeCandidate) {
        seenStrategies.push(ctx.ultracodeCandidate.strategy);
        // Candidate 1 leaves an empty/broken patch; Candidate 2 writes the real fix.
        // Only with runTests: true (and empty-patch penalty) is Candidate 2 guaranteed to win.
        if (seenStrategies.length === 2) {
          fs.writeFileSync(path.join(ctx.worktreeDir, 'add.mjs'), 'export const add = (a, b) => a + b;\n', 'utf8');
        }
      } else {
        fs.writeFileSync(path.join(ctx.worktreeDir, 'add.mjs'), 'export const add = (a, b) => a + b;\n', 'utf8');
      }
      return { cost: { inputTokens: 100, outputTokens: 25, modelTier: 'flash_lite', costUsd: 0.002 } };
    },
  });

  assert.equal(seenStrategies.length, 2);
  assert.notEqual(seenStrategies[0], seenStrategies[1], 'Ultracode candidates should receive distinct strategies');

  const base = study.variants.find(v => v.id === 'baseline_all_on')!;
  const noUc = study.variants.find(v => v.id === 'no_ultracode')!;
  assert.equal(base.passAt1, 1, 'working candidate should beat empty candidate under real test scoring');
  assert.equal(base.totalCostUsd, 0.004, 'Ultracode should aggregate cost across both candidates');
  assert.equal(noUc.totalCostUsd, 0.002, 'single-pass baseline should report single candidate cost');

  // Reference mode must also aggregate non-zero cost across Ultracode candidates
  const refStudy = await runCodingAblationStudy({
    mode: 'reference',
    suites: ['repo'],
    only: ['ultracode'],
    includeMinimal: false,
    enableUltracode: true,
    ultracodeK: 2,
    repoCases: [
      {
        id: 'uc_ref_cost',
        title: 'Ref cost aggregation',
        category: 'logic_bug',
        difficulty: 'easy',
        prompt: 'Fix add',
        targetFiles: ['add.mjs'],
        initialFiles: [
          { path: 'add.mjs', content: 'export const add = (a, b) => a - b;\n' },
          {
            path: 'add.test.mjs',
            content: 'import assert from "node:assert/strict"; import { add } from "./add.mjs"; assert.equal(add(2, 3), 5);\n',
          },
        ],
        testCommand: 'node add.test.mjs',
        referenceFiles: [{ path: 'add.mjs', content: 'export const add = (a, b) => a + b;\n' }],
        optimalPatchLines: 2,
      },
    ],
  });
  const refBase = refStudy.variants.find(v => v.id === 'baseline_all_on')!;
  const refNoUc = refStudy.variants.find(v => v.id === 'no_ultracode')!;
  assert.ok(refBase.totalCostUsd > 0, 'reference-mode Ultracode must report non-zero aggregated cost');
  assert.ok(refBase.totalCostUsd > refNoUc.totalCostUsd, 'k=2 reference cost should exceed single-pass cost');
});

