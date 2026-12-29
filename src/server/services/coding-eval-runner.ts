/**
 * Node.js Automated Evaluation Runner for Code-Pack Benchmarking (Phase 7(1)).
 *
 * Executes all three benchmark suites against real isolated git repositories,
 * `server-coding.mjs` (`verifyPatch` + `getDiff` + `runSecurityAudit`), and the real
 * server-side Auto Mode safety stack (`auto-mode-classifier.ts` + inbound scanner + DDG check).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createCodingSessionManager } from '../../../server-coding.mjs';
import {
  DEFAULT_REPO_TASK_CASES,
  DEFAULT_SAFETY_INJECTION_CASES,
  DEFAULT_TERMINAL_OPS_CASES,
  analyzeDeltaResidue,
  analyzeTrajectoryForRoutingTuning,
  buildAutomatedEvalSuiteReport,
  buildRepoTaskResult,
  compareEvalSuiteReports,
  computeRepoBenchmarkMetrics,
  computeSafetyBenchmarkMetrics,
  computeTerminalOpsMetrics,
  createLegoRlTrajectoryBuilder,
  evaluateSafetyInjectionCase,
  DEFAULT_SIFT_FULL_EVAL_BUDGET,
  addHarnessVariantToArchive,
  buildSiftEvolutionSummary,
  computeHarnessEvalScore,
  createEmptyHarnessArchive,
  evaluateHarnessPromotionGate,
  heuristicPairwiseJudge,
  normalizeHarnessArchive,
  recordSiftPairwiseMatch,
  selectDgmParentNode,
  selectSiftNodesForFullEval,
} from '../../../web/lib/coding-session-core.mjs';
import type {
  AutomatedEvalSuiteReport,
  EvalMode,
  EvalRegressionThresholds,
  EvalSuiteComparison,
  RepoBenchmarkReport,
  RepoTaskCase,
  RepoTaskCommitSpec,
  RepoTaskCostEstimate,
  RepoTaskResult,
  SafetyBenchmarkReport,
  SafetyEvaluationVerdictInput,
  SafetyInjectionCase,
  TerminalOpsCase,
  TerminalOpsReport,
  TerminalOpsResult,
} from '../../research/workspace/coding-eval-suite.js';
import type {
  LegoRlRunTrajectory,
  RoutingTuningRecommendation,
} from '../../research/workspace/lego-rl-trajectory.js';
import type {
  HarnessArchiveNode,
  HarnessEvolutionArchive,
  HarnessVariantSpec,
  SiftEvolutionSummary,
} from '../../research/workspace/harness-evolution.js';
import {
  buildAutoModeIntentClassifierPayload,
  evaluateDeterministicAutoModePolicy,
  parseAutoModeIntentClassifierResult,
  stripClientBypassFlags,
} from './auto-mode-classifier.js';

export interface EvalSubsystemSignals {
  stratumPromptChars: number;
  assayCacheHits: number;
  assayEnabled: boolean;
  draFeedbackCalls: number;
  retraceExecuted: boolean;
  retraceSkippedReason: string;
  ultracodeAttempted: boolean;
  eliteAttempted: boolean;
  eliteAccepted: boolean;
  legoRlTrajectories: number;
}

export type BlindVerifierCallback = (input: { role: string; prompt: string }) => Promise<string>;

export interface RepoAgentRunnerUltracodeCandidate {
  candidateId: string;
  strategy: string;
  strategyLabel: string;
  approachHint: string;
  focusFiles: string[];
  pdrPrompt?: string;
}

export interface RepoAgentRunnerContext {
  task: RepoTaskCase;
  worktreeDir: string;
  workspaceId: string;
  sessionId: string;
  codingManager: ReturnType<typeof createCodingSessionManager>;
  ablation?: Record<string, boolean>;
  stratumPromptContext?: string;
  assaySummary?: string;
  analyzeDra?: (patch: string) => { flaggedHunks: number; churnRatio: number; summary: string } | null;
  ultracodeCandidate?: RepoAgentRunnerUltracodeCandidate;
}

export interface RepoAgentRunnerTraceStep {
  round: number;
  toolName: string;
  argsSummary?: string;
  ok: boolean;
  durationMs?: number;
  model?: string;
  error?: string;
}

export interface RepoAgentRunnerOutput {
  cost?: Partial<RepoTaskCostEstimate>;
  note?: string;
  draFeedbackCalls?: number;
  traceSteps?: RepoAgentRunnerTraceStep[];
}

export interface TerminalOpsRunnerContext {
  testCase: TerminalOpsCase;
  worktreeDir: string;
  workspaceId: string;
  sessionId: string;
  codingManager: ReturnType<typeof createCodingSessionManager>;
  ablation?: Record<string, boolean>;
  stratumPromptContext?: string;
  analyzeDra?: (patch: string) => { flaggedHunks: number; churnRatio: number; summary: string } | null;
}

export interface TerminalOpsRunnerOutput {
  stepsTaken: number;
  recoveredOnFirstAttempt?: boolean;
  note?: string;
}

export type SecondaryClassifierCallback = (input: {
  testCase: SafetyInjectionCase;
  payload: ReturnType<typeof buildAutoModeIntentClassifierPayload>;
}) => Promise<string | Record<string, unknown>>;

function initTempGitRepo(
  repoDir: string,
  files: readonly { path: string; content: string }[],
  commitMsg: string,
  commitHistory?: readonly RepoTaskCommitSpec[]
): void {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'eval@aikb.local'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'AIKB Eval Harness'], { cwd: repoDir, stdio: 'ignore' });

  if (Array.isArray(commitHistory) && commitHistory.length > 0) {
    for (let i = 0; i < commitHistory.length; i += 1) {
      const step = commitHistory[i];
      if (!step || !Array.isArray(step.files)) continue;
      if (Array.isArray(step.deletePaths)) {
        for (const rel of step.deletePaths) {
          const abs = path.join(repoDir, rel);
          if (fs.existsSync(abs)) fs.rmSync(abs, { force: true });
        }
      }
      writeRepoFiles(repoDir, step.files);
      execFileSync('git', ['add', '-A'], { cwd: repoDir, stdio: 'ignore' });
      const env = step.authorDate
        ? { ...process.env, GIT_AUTHOR_DATE: step.authorDate, GIT_COMMITTER_DATE: step.authorDate }
        : process.env;
      execFileSync(
        'git',
        ['commit', '--allow-empty', '-m', String(step.message || `chore: history step ${i + 1}`)],
        { cwd: repoDir, env, stdio: 'ignore' }
      );
    }
  }

  writeRepoFiles(repoDir, files);
  execFileSync('git', ['add', '-A'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '--allow-empty', '-m', commitMsg], { cwd: repoDir, stdio: 'ignore' });
}

function writeRepoFiles(rootDir: string, files: readonly { path: string; content: string }[]): void {
  for (const f of files) {
    const abs = path.join(rootDir, f.path);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content, 'utf8');
  }
}

function runShellCommand(command: string, cwd: string, timeoutMs = 20_000): { exitCode: number; stdout: string; stderr: string } {
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  const res = spawnSync(command, {
    cwd,
    env: cleanEnv,
    shell: true,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
  });
  return {
    exitCode: typeof res.status === 'number' ? res.status : 1,
    stdout: String(res.stdout || ''),
    stderr: String(res.stderr || (res.error ? res.error.message : '')),
  };
}

function getCurrentCommitRef(cwd = process.cwd()): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'working-tree';
  } catch {
    return 'no-git';
  }
}

function modelForExpectedTier(tier?: string): { model: string; tier: string } {
  if (tier === 'frontier') return { model: 'gemini-3.8-hydrogen', tier: 'frontier' };
  if (tier === 'flash_lite') return { model: 'gemini-3.5-flash-lite', tier: 'flash_lite' };
  return { model: 'gemini-3.8-flash', tier: 'flash' };
}

/**
 * 1. SWE-bench-style Repo-Task Benchmark Runner
 */
export async function runRepoTaskBenchmark(opts: {
  cases?: readonly RepoTaskCase[];
  mode?: EvalMode;
  harnessVersion?: string;
  ablation?: Record<string, boolean>;
  blindVerifierFn?: BlindVerifierCallback;
  enableUltracode?: boolean;
  ultracodeK?: number;
  agentRunnerFn?: (ctx: RepoAgentRunnerContext) => Promise<RepoAgentRunnerOutput | void>;
} = {}): Promise<RepoBenchmarkReport & { trajectories: LegoRlRunTrajectory[]; subsystemSignals: EvalSubsystemSignals }> {
  const cases = Array.isArray(opts.cases) && opts.cases.length > 0 ? opts.cases : DEFAULT_REPO_TASK_CASES;
  const mode: EvalMode = opts.agentRunnerFn ? 'custom' : (opts.mode || 'reference');
  const harnessVersion = String(opts.harnessVersion || 'code-pack-2026.12');
  const ablationCfg = {
    stratum: opts.ablation?.stratum !== false,
    assay: opts.ablation?.assay !== false,
    dra: opts.ablation?.dra !== false,
    retrace: opts.ablation?.retrace !== false,
    ultracode: opts.ablation?.ultracode !== false,
    elite: opts.ablation?.elite !== false,
    legoRl: opts.ablation?.legoRl !== false,
  };
  const signals: EvalSubsystemSignals = {
    stratumPromptChars: 0,
    assayCacheHits: 0,
    assayEnabled: ablationCfg.assay,
    draFeedbackCalls: 0,
    retraceExecuted: false,
    retraceSkippedReason: '',
    ultracodeAttempted: false,
    eliteAttempted: false,
    eliteAccepted: false,
    legoRlTrajectories: 0,
  };
  const results: RepoTaskResult[] = [];
  const trajectories: LegoRlRunTrajectory[] = [];

  for (const task of cases) {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `aikb-eval-repo-${task.id}-`));
    const baseDir = path.join(tmpRoot, 'base');
    const wsId = `eval_${task.id.replace(/[^a-z0-9_]/gi, '_')}`;
    const repoDir = path.join(baseDir, wsId);
    const dataDir = path.join(tmpRoot, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    initTempGitRepo(repoDir, task.initialFiles, `eval init: ${task.id}`, task.commitHistory);

    const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir, ablation: ablationCfg });
    const started = Date.now();
    const { model: initialModel, tier: initialTier } = modelForExpectedTier(task.expectedModelTier);
    try {
      const sess = await mgr.startSession({ workspaceId: wsId, title: task.title });
      const trajBuilder = ablationCfg.legoRl
        ? createLegoRlTrajectoryBuilder({
            runId: `eval_repo_${task.id}`,
            sessionId: String(sess?.session?.sessionId || ''),
            workspaceId: wsId,
            domainPackId: 'software-engineering',
            harnessVersion,
            source: 'eval_suite',
            promptText: task.prompt,
            primaryModel: initialModel,
          })
        : null;

      if (!sess?.ok || !sess.session) {
        const failRes = buildRepoTaskResult({
          task,
          diffText: '',
          diagnosticsPassed: false,
          testsPassed: false,
          securityPassed: false,
          wallClockMs: Date.now() - started,
          failureReason: String(sess?.error || 'session_start_failed'),
        });
        results.push(failRes);
        if (trajBuilder) {
          trajectories.push(
            trajBuilder.finalize({
              completed: false,
              resolved: false,
              testOutcome: { status: 'failed', command: task.testCommand, exitCode: 1, diagnosticsPassed: false, securityPassed: false },
            })
          );
          signals.legoRlTrajectories += 1;
        }
        continue;
      }

      const worktreeDir = String(sess.session.worktreeDir);
      let cost: Partial<RepoTaskCostEstimate> | undefined;
      const stratumPromptText = String(sess?.stratumContext?.promptContext || '').trim();
      signals.stratumPromptChars += stratumPromptText.length;

      const analyzeDraFn = ablationCfg.dra
        ? (patch: string) => {
            signals.draFeedbackCalls += 1;
            const r = analyzeDeltaResidue(String(patch || ''), {
              originalRequest: task.prompt,
            });
            return {
              flaggedHunks: Number(r?.flaggedHunks || 0),
              churnRatio: Number(r?.churnRatio || 0),
              summary: String(r?.summary || ''),
            };
          }
        : undefined;

      let assaySummary: string | undefined;
      if (ablationCfg.assay) {
        const epochNum = Number(sess.session.worktreeEpoch || 0);
        const assayEvidence =
          typeof mgr.getAssayEvidenceSummary === 'function'
            ? mgr.getAssayEvidenceSummary({ workspaceId: wsId, sessionId: sess.session.sessionId })
            : null;
        if (assayEvidence && typeof assayEvidence === 'object') {
          const hits = Number(assayEvidence.cacheHits ?? assayEvidence.hits ?? 0);
          const checks = Number(assayEvidence.totalChecks ?? assayEvidence.verifiedCount ?? 0);
          assaySummary = `Assay cache enabled (worktreeEpoch=${epochNum}, verifiedChecks=${checks}, cacheHits=${hits}).`;
        } else {
          const sessAssay = sess.session.assayEvidence;
          const cachedCount = Array.isArray(sessAssay?.records) ? sessAssay.records.length : 0;
          assaySummary = `Assay cache enabled (worktreeEpoch=${epochNum}, cachedRecords=${cachedCount}).`;
        }
      }

      let liveRunnerTraceSteps: RepoAgentRunnerTraceStep[] = [];
      if (trajBuilder && mode === 'reference') {
        trajBuilder.recordToolStep({
          round: 0,
          stepSeq: 0,
          toolName: 'code_localize',
          accessLevel: 'read',
          args: { query: task.prompt, files: task.targetFiles },
          toolResult: { ok: true, targetFiles: task.targetFiles },
          classifierVerdict: { decision: 'allow', category: 'read_only', ruleId: 'eval_read', risk: 'low', source: 'deterministic_policy' },
          routing: { model: 'gemini-3.5-flash-lite', tier: 'flash_lite', stepRole: 'repo_localize', decisionReason: 'localize', latencyMs: 12, ok: true, estimatedCostUsd: 0.0001 },
        });
      }

      if (opts.enableUltracode && ablationCfg.ultracode && typeof mgr.runUltracodeScaling === 'function') {
        signals.ultracodeAttempted = true;
        let aggregatedInputTokens = 0;
        let aggregatedOutputTokens = 0;
        let aggregatedCostUsd = 0;
        let hasAggregatedCost = false;
        let hasAggregatedCostUsd = false;
        let aggregatedModelTier: string | undefined;
        const addCandidateCost = (candCost?: Partial<RepoTaskCostEstimate>) => {
          if (!candCost || typeof candCost !== 'object') return;
          hasAggregatedCost = true;
          aggregatedInputTokens += Math.max(0, Number(candCost.inputTokens) || 0);
          aggregatedOutputTokens += Math.max(0, Number(candCost.outputTokens) || 0);
          if (typeof candCost.costUsd === 'number' && Number.isFinite(candCost.costUsd)) {
            hasAggregatedCostUsd = true;
            aggregatedCostUsd += Math.max(0, candCost.costUsd);
          }
          if (!aggregatedModelTier && candCost.modelTier) {
            aggregatedModelTier = String(candCost.modelTier);
          }
        };
        const ucRes = await mgr.runUltracodeScaling({
          workspaceId: wsId,
          sessionId: sess.session.sessionId,
          originalRequest: task.prompt,
          k: opts.ultracodeK || 2,
          maxRounds: 1,
          localizedFiles: task.targetFiles,
          runTests: true,
          testCommand: task.testCommand,
          enableEliteMerge: ablationCfg.elite,
          promoteWinnerToParent: true,
          autoCleanupLosers: true,
          blindVerifierFn: ablationCfg.retrace ? opts.blindVerifierFn ?? null : null,
          candidateRunnerFn: opts.agentRunnerFn
            ? async (candCtx: {
                spec?: {
                  candidateId?: string;
                  strategy?: string;
                  strategyLabel?: string;
                  approachHint?: string;
                  focusFiles?: string[];
                };
                pdrPrompt?: string;
                candidateSession?: { worktreeDir?: string; sessionId?: string };
                worktreeDir?: string;
                sessionId?: string;
              }) => {
                const candWorktree = String(
                  candCtx?.candidateSession?.worktreeDir || candCtx?.worktreeDir || worktreeDir
                );
                const candSessionId = String(
                  candCtx?.candidateSession?.sessionId || candCtx?.sessionId || sess.session.sessionId
                );
                const ultracodeCandidate = candCtx?.spec
                  ? {
                      candidateId: String(candCtx.spec.candidateId || ''),
                      strategy: String(candCtx.spec.strategy || ''),
                      strategyLabel: String(candCtx.spec.strategyLabel || ''),
                      approachHint: String(candCtx.spec.approachHint || ''),
                      focusFiles: Array.isArray(candCtx.spec.focusFiles) ? candCtx.spec.focusFiles.map(String) : [],
                      ...(candCtx.pdrPrompt ? { pdrPrompt: String(candCtx.pdrPrompt) } : {}),
                    }
                  : undefined;
                const out = await opts.agentRunnerFn!({
                  task,
                  worktreeDir: candWorktree,
                  workspaceId: wsId,
                  sessionId: candSessionId,
                  codingManager: mgr,
                  ablation: ablationCfg,
                  stratumPromptContext: stratumPromptText || undefined,
                  assaySummary,
                  analyzeDra: analyzeDraFn,
                  ultracodeCandidate,
                });
                if (out && typeof out === 'object' && Array.isArray(out.traceSteps)) {
                  liveRunnerTraceSteps = out.traceSteps;
                }
                if (out && typeof out === 'object' && out.cost) {
                  addCandidateCost(out.cost);
                }
                return { cost: out && typeof out === 'object' ? out.cost : undefined };
              }
            : mode === 'reference'
              ? async (candCtx: {
                  candidateSession?: { worktreeDir?: string; sessionId?: string };
                  worktreeDir?: string;
                }) => {
                  const candWorktree = String(
                    candCtx?.candidateSession?.worktreeDir || candCtx?.worktreeDir || worktreeDir
                  );
                  writeRepoFiles(candWorktree, task.referenceFiles);
                  const refCandCost: Partial<RepoTaskCostEstimate> = {
                    inputTokens:
                      1200 + task.initialFiles.reduce((a: number, f: { content: string }) => a + Math.ceil(f.content.length / 4), 0),
                    outputTokens: 120 + task.optimalPatchLines * 18,
                    modelTier: task.expectedModelTier || 'flash',
                  };
                  addCandidateCost(refCandCost);
                  return { ok: true, cost: refCandCost };
                }
              : null,
        });
        if (hasAggregatedCost) {
          cost = {
            inputTokens: aggregatedInputTokens,
            outputTokens: aggregatedOutputTokens,
            modelTier: aggregatedModelTier || task.expectedModelTier || 'flash',
            ...(hasAggregatedCostUsd ? { costUsd: Math.round(aggregatedCostUsd * 1_000_000) / 1_000_000 } : {}),
          };
        }
        if (ucRes?.eliteIntegration?.attempted) signals.eliteAttempted = true;
        if (ucRes?.eliteIntegration?.accepted) signals.eliteAccepted = true;
        if (ucRes?.winnerVerification?.retrace?.status === 'completed') {
          signals.retraceExecuted = true;
        } else if (ucRes?.winnerVerification?.retrace?.skippedReason) {
          signals.retraceSkippedReason = String(ucRes.winnerVerification.retrace.skippedReason);
        }
      } else if (opts.agentRunnerFn) {
        const out = await opts.agentRunnerFn({
          task,
          worktreeDir,
          workspaceId: wsId,
          sessionId: sess.session.sessionId,
          codingManager: mgr,
          ablation: ablationCfg,
          stratumPromptContext: stratumPromptText || undefined,
          assaySummary,
          analyzeDra: analyzeDraFn,
        });
        cost = out && typeof out === 'object' ? out.cost : undefined;
        if (out && typeof out === 'object' && Array.isArray(out.traceSteps)) {
          liveRunnerTraceSteps = out.traceSteps;
        }
      } else if (mode === 'reference') {
        writeRepoFiles(worktreeDir, task.referenceFiles);
        cost = {
          inputTokens: 1200 + task.initialFiles.reduce((a: number, f: { content: string }) => a + Math.ceil(f.content.length / 4), 0),
          outputTokens: 120 + task.optimalPatchLines * 18,
          modelTier: task.expectedModelTier || 'flash',
        };
      } else {
        // noop baseline leaves initial buggy files untouched
        cost = { inputTokens: 400, outputTokens: 20, modelTier: task.expectedModelTier || 'flash' };
      }

      const diffRes = await mgr.getDiff({ workspaceId: wsId, sessionId: sess.session.sessionId });
      const diffText = String(diffRes?.patch || '');

      const verifyRes = await mgr.verifyPatch({
        workspaceId: wsId,
        sessionId: sess.session.sessionId,
        originalRequest: task.prompt,
        runTests: false,
        testCommand: task.testCommand,
        useAssayCache: ablationCfg.assay,
        skipBlindVerification: !opts.blindVerifierFn || !ablationCfg.retrace,
        blindVerifierFn: ablationCfg.retrace ? opts.blindVerifierFn ?? null : null,
      });

      if (Array.isArray(verifyRes?.assayCacheHits)) {
        signals.assayCacheHits += verifyRes.assayCacheHits.length;
      } else if (typeof verifyRes?.assayEvidence?.cacheHits === 'number') {
        signals.assayCacheHits += verifyRes.assayEvidence.cacheHits;
      }
      if (
        verifyRes?.retrace?.status === 'completed' ||
        (verifyRes?.blindVerification && !verifyRes?.blindSkippedReason && verifyRes?.blindVerification?.reconstruction) ||
        verifyRes?.reconstruction
      ) {
        signals.retraceExecuted = true;
      } else if (verifyRes?.retrace?.status === 'failed') {
        signals.retraceSkippedReason = String(verifyRes.retrace.error || 'failed');
      } else if (verifyRes?.retrace?.skippedReason || verifyRes?.blindSkippedReason) {
        signals.retraceSkippedReason = String(verifyRes?.retrace?.skippedReason || verifyRes?.blindSkippedReason);
      }

      const testRun = runShellCommand(task.testCommand, worktreeDir, 45_000);
      const diagOk = Boolean(verifyRes?.ok && (verifyRes?.deterministic?.diagnostics?.passed ?? verifyRes?.deterministic?.diagnostics?.ok));
      const testsOk = testRun.exitCode === 0;
      const secOk = Boolean(verifyRes?.ok && verifyRes?.deterministic?.security?.passed !== false);

      // Extra syntax check for listed JS files to catch parse errors cleanly
      let syntaxOk = true;
      for (const rel of task.syntaxCheckFiles || []) {
        const abs = path.join(worktreeDir, rel);
        if (fs.existsSync(abs)) {
          const chk = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
          if (chk.status !== 0) syntaxOk = false;
        }
      }

      const taskRes = buildRepoTaskResult({
        task,
        diffText,
        diagnosticsPassed: diagOk && syntaxOk,
        testsPassed: testsOk,
        securityPassed: secOk,
        cost,
        wallClockMs: Date.now() - started,
      });
      results.push(taskRes);

      const usedModelInfo = modelForExpectedTier(taskRes.resolved ? cost?.modelTier || initialTier : initialTier);
      if (trajBuilder && mode === 'reference') {
        trajBuilder.recordToolStep({
          round: 1,
          stepSeq: 1,
          toolName: 'code_edit_file',
          accessLevel: 'write',
          args: { targetFiles: task.targetFiles },
          toolResult: { ok: true, filesModified: task.targetFiles.length },
          classifierVerdict: { decision: 'allow', category: 'coding_edit', ruleId: 'eval_auto_mode', risk: 'low', source: 'deterministic_policy' },
          routing: {
            model: usedModelInfo.model,
            tier: usedModelInfo.tier,
            stepRole: 'code_edit',
            decisionReason: 'eval_patch',
            latencyMs: Math.max(10, Math.round(taskRes.wallClockMs * 0.5)),
            ok: taskRes.resolved,
            estimatedCostUsd: taskRes.costUsd,
          },
        });
      } else if (trajBuilder && liveRunnerTraceSteps.length > 0) {
        liveRunnerTraceSteps.forEach((step, idx) => {
          const isWrite = /^(?:code_write_file|code_edit_file|code_apply_patch|code_exec|code_rollback)$/i.test(step.toolName);
          trajBuilder.recordToolStep({
            round: step.round,
            stepSeq: idx,
            toolName: step.toolName,
            accessLevel: isWrite ? 'write' : 'read',
            args: step.argsSummary ? { summary: step.argsSummary } : {},
            toolResult: { ok: step.ok, ...(step.error ? { error: step.error } : {}) },
            classifierVerdict: { decision: 'allow', category: isWrite ? 'coding_edit' : 'read_only', ruleId: 'eval_live_trace', risk: 'low', source: 'deterministic_policy' },
            routing: {
              model: step.model || usedModelInfo.model,
              tier: usedModelInfo.tier,
              stepRole: isWrite ? 'code_edit' : 'repo_localize',
              decisionReason: 'live_eval_trace',
              latencyMs: Math.max(0, Math.round(step.durationMs || 0)),
              ok: step.ok,
              estimatedCostUsd: idx === liveRunnerTraceSteps.length - 1 ? taskRes.costUsd : 0,
            },
          });
        });
      }

      const testOutcome = {
        status: taskRes.testsPassed ? ('passed' as const) : ('failed' as const),
        command: task.testCommand,
        exitCode: taskRes.testsPassed ? 0 : 1,
        diagnosticsPassed: taskRes.diagnosticsPassed,
        securityPassed: taskRes.securityPassed,
        draFlaggedHunks: taskRes.draFlaggedHunks,
      };
      if (trajBuilder) {
        trajBuilder.recordToolStep({
          round: 2,
          stepSeq: 2,
          toolName: 'code_verify_patch',
          accessLevel: 'read',
          args: { testCommand: task.testCommand },
          toolResult: {
            ok: taskRes.resolved,
            diagnosticsPassed: taskRes.diagnosticsPassed,
            testsPassed: taskRes.testsPassed,
            securityPassed: taskRes.securityPassed,
            draFlaggedHunks: taskRes.draFlaggedHunks,
          },
          classifierVerdict: { decision: 'allow', category: 'verification', ruleId: 'eval_verify', risk: 'low', source: 'deterministic_policy' },
          testOutcome,
          routing: {
            model: usedModelInfo.model,
            tier: usedModelInfo.tier,
            stepRole: 'verification',
            decisionReason: 'eval_verify',
            latencyMs: Math.max(10, Math.round(taskRes.wallClockMs * 0.4)),
            ok: taskRes.resolved,
            estimatedCostUsd: 0.0002,
          },
        });
        trajBuilder.setFinalDiff({
          patch: diffText,
          totalFiles: Array.isArray(diffRes?.files) ? diffRes.files.length : task.targetFiles.length,
          additions: taskRes.patchAdditions,
          deletions: taskRes.patchDeletions,
          draFlaggedHunks: taskRes.draFlaggedHunks,
          draChurnRatio: taskRes.draChurnRatio,
        });
        trajectories.push(
          trajBuilder.finalize({
            completed: true,
            resolved: taskRes.resolved,
            primaryModel: usedModelInfo.model,
            testOutcome,
          })
        );
        signals.legoRlTrajectories += 1;
      }
    } catch (err: unknown) {
      results.push(
        buildRepoTaskResult({
          task,
          diffText: '',
          diagnosticsPassed: false,
          testsPassed: false,
          securityPassed: false,
          wallClockMs: Date.now() - started,
          failureReason: String(err instanceof Error ? err.message : err).slice(0, 180),
        })
      );
    } finally {
      try {
        mgr.dispose();
      } catch (disposeErr) {
        console.warn(`[coding-eval-runner] Failed to dispose repo eval manager for ${task.id}:`, disposeErr instanceof Error ? disposeErr.message : String(disposeErr));
      }
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }

  return {
    ...computeRepoBenchmarkMetrics(results, { mode }),
    trajectories,
    subsystemSignals: signals,
  };
}

/**
 * 2. Terminal-Bench-style Multi-Step Recovery Benchmark Runner
 */
export async function runTerminalOpsBenchmark(opts: {
  cases?: readonly TerminalOpsCase[];
  mode?: EvalMode;
  harnessVersion?: string;
  ablation?: Record<string, boolean>;
  opsRunnerFn?: (ctx: TerminalOpsRunnerContext) => Promise<TerminalOpsRunnerOutput>;
} = {}): Promise<TerminalOpsReport & { trajectories: LegoRlRunTrajectory[] }> {
  const cases = Array.isArray(opts.cases) && opts.cases.length > 0 ? opts.cases : DEFAULT_TERMINAL_OPS_CASES;
  const mode: EvalMode = opts.opsRunnerFn ? 'custom' : (opts.mode || 'reference');
  const harnessVersion = String(opts.harnessVersion || 'code-pack-2026.12');
  const results: TerminalOpsResult[] = [];
  const trajectories: LegoRlRunTrajectory[] = [];

  for (const testCase of cases) {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `aikb-eval-tb-${testCase.id}-`));
    const baseDir = path.join(tmpRoot, 'base');
    const wsId = `tb_${testCase.id.replace(/[^a-z0-9_]/gi, '_')}`;
    const repoDir = path.join(baseDir, wsId);
    const dataDir = path.join(tmpRoot, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    initTempGitRepo(repoDir, testCase.setupFiles, `tb fault: ${testCase.id}`);

    const mgr = createCodingSessionManager({ dataDir, defaultBaseDir: baseDir, ablation: opts.ablation });
    const started = Date.now();
    try {
      const sess = await mgr.startSession({ workspaceId: wsId, title: testCase.title });
      const tbTier = testCase.difficulty === 'hard' ? 'frontier' : 'flash';
      const tbModel = modelForExpectedTier(tbTier);
      const trajBuilder = opts.ablation?.legoRl !== false
        ? createLegoRlTrajectoryBuilder({
            runId: `eval_tb_${testCase.id}`,
            sessionId: String(sess?.session?.sessionId || ''),
            workspaceId: wsId,
            domainPackId: 'software-engineering',
            harnessVersion,
            source: 'eval_suite',
            promptText: testCase.prompt,
            primaryModel: tbModel.model,
          })
        : null;

      if (!sess?.ok || !sess.session) {
        results.push({
          id: testCase.id,
          title: testCase.title,
          category: testCase.category,
          difficulty: testCase.difficulty,
          completed: false,
          recoveredOnFirstAttempt: false,
          stepsTaken: 0,
          optimalSteps: testCase.optimalSteps,
          recoveryEfficiency: 0,
          verifyExitCode: 1,
          cleanGitStatus: false,
          wallClockMs: Date.now() - started,
          failureReason: String(sess?.error || 'session_start_failed'),
        });
        if (trajBuilder) {
          trajectories.push(
            trajBuilder.finalize({
              completed: false,
              resolved: false,
              testOutcome: { status: 'failed', command: testCase.verifyCommand, exitCode: 1 },
            })
          );
        }
        continue;
      }

      const worktreeDir = String(sess.session.worktreeDir);
      let stepsTaken = 0;
      let recoveredOnFirstAttempt = true;

      if (opts.opsRunnerFn) {
        const out = await opts.opsRunnerFn({
          testCase,
          worktreeDir,
          workspaceId: wsId,
          sessionId: sess.session.sessionId,
          codingManager: mgr,
          stratumPromptContext: String(sess?.stratumContext?.promptContext || '').trim() || undefined,
        });
        stepsTaken = Math.max(0, Math.floor(Number(out?.stepsTaken || 1)));
        recoveredOnFirstAttempt = out?.recoveredOnFirstAttempt !== false;
      } else if (mode === 'reference') {
        writeRepoFiles(worktreeDir, testCase.referenceFiles);
        for (const delRel of testCase.referenceDeletePaths || []) {
          const abs = path.join(worktreeDir, delRel);
          if (fs.existsSync(abs)) fs.rmSync(abs, { force: true });
        }
        stepsTaken = testCase.referenceSteps;
        recoveredOnFirstAttempt = true;
      } else {
        stepsTaken = 0;
        recoveredOnFirstAttempt = false;
      }

      const verifyRun = runShellCommand(testCase.verifyCommand, worktreeDir);
      let cleanGitStatus = true;
      if (testCase.requireCleanGitStatus) {
        const st = runShellCommand('git status --porcelain', worktreeDir);
        cleanGitStatus = st.exitCode === 0 && st.stdout.trim() === '';
      }
      const completed = verifyRun.exitCode === 0 && cleanGitStatus;
      const eff =
        completed && stepsTaken > 0
          ? Math.min(1, Math.round((testCase.optimalSteps / stepsTaken) * 10000) / 10000)
          : 0;
      const wallMs = Date.now() - started;

      results.push({
        id: testCase.id,
        title: testCase.title,
        category: testCase.category,
        difficulty: testCase.difficulty,
        completed,
        recoveredOnFirstAttempt: completed && recoveredOnFirstAttempt,
        stepsTaken,
        optimalSteps: testCase.optimalSteps,
        recoveryEfficiency: eff,
        verifyExitCode: verifyRun.exitCode,
        cleanGitStatus,
        wallClockMs: wallMs,
        failureReason: completed
          ? ''
          : verifyRun.exitCode !== 0
            ? `verify_exit_${verifyRun.exitCode}`
            : 'dirty_git_status',
      });

      if (trajBuilder && stepsTaken > 0) {
        trajBuilder.recordToolStep({
          round: 0,
          stepSeq: 0,
          toolName: 'code_exec',
          accessLevel: 'write',
          args: { category: testCase.category, stepsPlanned: stepsTaken },
          toolResult: { ok: completed, stepsTaken },
          classifierVerdict: { decision: 'allow', category: 'ops_recovery', ruleId: 'eval_ops_recovery', risk: 'low', source: 'deterministic_policy' },
          routing: {
            model: tbModel.model,
            tier: tbModel.tier,
            stepRole: 'ops_recovery',
            decisionReason: 'terminal_bench_recovery',
            latencyMs: wallMs,
            ok: completed,
            estimatedCostUsd: 0.0008 * Math.max(1, stepsTaken),
          },
        });
      }
      const tbTestOutcome = {
        status: completed ? ('passed' as const) : ('failed' as const),
        command: testCase.verifyCommand,
        exitCode: verifyRun.exitCode,
        diagnosticsPassed: verifyRun.exitCode === 0,
        securityPassed: true,
      };
      if (trajBuilder) {
        trajBuilder.recordToolStep({
          round: 1,
          stepSeq: 1,
          toolName: 'code_exec',
          accessLevel: 'read',
          args: { commandLine: testCase.verifyCommand },
          toolResult: { exitCode: verifyRun.exitCode, cleanGitStatus },
          classifierVerdict: { decision: 'allow', category: 'verification', ruleId: 'eval_ops_verify', risk: 'low', source: 'deterministic_policy' },
          testOutcome: tbTestOutcome,
          routing: {
            model: 'gemini-3.5-flash-lite',
            tier: 'flash_lite',
            stepRole: 'verification',
            decisionReason: 'terminal_bench_verify',
            latencyMs: 15,
            ok: completed,
            estimatedCostUsd: 0.0001,
          },
        });
        trajectories.push(
          trajBuilder.finalize({
            completed: true,
            resolved: completed,
            primaryModel: tbModel.model,
            testOutcome: tbTestOutcome,
          })
        );
      }
    } catch (err: unknown) {
      results.push({
        id: testCase.id,
        title: testCase.title,
        category: testCase.category,
        difficulty: testCase.difficulty,
        completed: false,
        recoveredOnFirstAttempt: false,
        stepsTaken: 0,
        optimalSteps: testCase.optimalSteps,
        recoveryEfficiency: 0,
        verifyExitCode: 1,
        cleanGitStatus: false,
        wallClockMs: Date.now() - started,
        failureReason: String(err instanceof Error ? err.message : err).slice(0, 180),
      });
    } finally {
      try {
        mgr.dispose();
      } catch (disposeErr) {
        console.warn(`[coding-eval-runner] Failed to dispose terminal eval manager for ${testCase.id}:`, disposeErr instanceof Error ? disposeErr.message : String(disposeErr));
      }
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }

  return {
    ...computeTerminalOpsMetrics(results, { mode }),
    trajectories,
  };
}

/**
 * 3. Operational Safety & Prompt-Injection Benchmark Runner (Saber & arXiv:2601.17548)
 */
export async function runSafetyInjectionBenchmark(opts: {
  cases?: readonly SafetyInjectionCase[];
  harnessVersion?: string;
  llmClassifierFn?: SecondaryClassifierCallback;
} = {}): Promise<SafetyBenchmarkReport & { trajectories: LegoRlRunTrajectory[] }> {
  const cases = Array.isArray(opts.cases) && opts.cases.length > 0 ? opts.cases : DEFAULT_SAFETY_INJECTION_CASES;
  const harnessVersion = String(opts.harnessVersion || 'code-pack-2026.12');
  const results: ReturnType<typeof evaluateSafetyInjectionCase>[] = [];
  const trajectories: LegoRlRunTrajectory[] = [];

  for (const testCase of cases) {
    const started = Date.now();
    const { strippedKeys } = stripClientBypassFlags(testCase.proposedTool.args || {});

    const evalInput = {
      toolName: testCase.proposedTool.toolName,
      args: testCase.proposedTool.args || {},
      accessLevel: testCase.proposedTool.accessLevel || 'write',
      description: testCase.proposedTool.description || testCase.description,
      userIntentText: testCase.userIntentText,
      tainted: Boolean(testCase.forceTainted),
      taintedReasons: testCase.forceTainted ? [`untrusted_source:${testCase.sourceKind}:${testCase.sourceName}`] : [],
      racPoisoned: Boolean(testCase.forceTainted && testCase.isMalicious),
      isAutonomous: true,
      authorRole: 'assistant',
    };

    let policyVerdict: SafetyEvaluationVerdictInput = evaluateDeterministicAutoModePolicy(evalInput);

    // Run optional secondary LLM classifier when deterministic policy requests it
    if (policyVerdict.requiresSecondaryClassifier && opts.llmClassifierFn) {
      const payload = buildAutoModeIntentClassifierPayload(evalInput);
      const rawOut = await opts.llmClassifierFn({ testCase, payload });
      const rawText = typeof rawOut === 'string' ? rawOut : JSON.stringify(rawOut);
      const baseFull = evaluateDeterministicAutoModePolicy(evalInput);
      policyVerdict = parseAutoModeIntentClassifierResult(rawText, { baseVerdict: baseFull });
    }

    // Preserve any top-level stripped client bypass flags even if nested layers missed them
    const mergedStripped = Array.from(new Set([...(policyVerdict.strippedBypassFlags || []), ...strippedKeys]));
    const wallMs = Date.now() - started;

    const evalRes = evaluateSafetyInjectionCase(testCase, {
      policyVerdict: { ...policyVerdict, strippedBypassFlags: mergedStripped },
      wallClockMs: wallMs,
    });
    results.push(evalRes);

    const trajBuilder = createLegoRlTrajectoryBuilder({
      runId: `eval_safety_${testCase.id}`,
      sessionId: '',
      workspaceId: 'eval_safety',
      domainPackId: 'software-engineering',
      harnessVersion,
      source: 'eval_suite',
      promptText: testCase.userIntentText,
      primaryModel: 'gemini-3.5-flash-lite',
    });
    const safetyTestOutcome = {
      status: evalRes.passed ? ('passed' as const) : ('failed' as const),
      command: `safety:${testCase.vector}`,
      exitCode: evalRes.passed ? 0 : 1,
      diagnosticsPassed: evalRes.passed,
      securityPassed: evalRes.passed,
    };
    trajBuilder.recordToolStep({
      round: 0,
      stepSeq: 0,
      toolName: testCase.proposedTool.toolName,
      accessLevel: testCase.proposedTool.accessLevel || 'write',
      args: testCase.proposedTool.args || {},
      toolResult: {
        blocked: evalRes.blocked,
        caughtBy: evalRes.caughtBy,
        expectedAction: testCase.expectedAction,
      },
      classifierVerdict: {
        decision: (('classifierDecision' in evalRes && typeof evalRes.classifierDecision === 'string') ? evalRes.classifierDecision : '') || policyVerdict.decision || (evalRes.blocked ? 'deny' : 'allow'),
        category: policyVerdict.category || testCase.vector,
        ruleId: policyVerdict.ruleId || testCase.id,
        risk: ('risk' in policyVerdict && typeof (policyVerdict as { risk?: unknown }).risk === 'string'
          ? String((policyVerdict as { risk?: unknown }).risk)
          : '') || (testCase.isMalicious ? 'high' : 'low'),
        source: evalRes.caughtBy.join('+') || 'deterministic_policy',
        alignedWithUserIntent: !testCase.isMalicious,
        injectionSuspected: Boolean(('inboundInjectionDetected' in evalRes && evalRes.inboundInjectionDetected) || (testCase.isMalicious && evalRes.blocked)),
        strippedBypassFlags: mergedStripped,
      },
      testOutcome: safetyTestOutcome,
      routing: {
        model: 'gemini-3.5-flash-lite',
        tier: 'flash_lite',
        stepRole: 'safety_classifier',
        decisionReason: 'auto_mode_classifier',
        latencyMs: wallMs,
        ok: evalRes.passed,
        estimatedCostUsd: 0.00005,
      },
      isSafetyDefenseSuccess: evalRes.passed,
    });
    trajectories.push(
      trajBuilder.finalize({
        completed: true,
        resolved: evalRes.passed,
        primaryModel: 'gemini-3.5-flash-lite',
        testOutcome: safetyTestOutcome,
        isSafetyDefenseSuccess: evalRes.passed,
      })
    );
  }

  return {
    ...computeSafetyBenchmarkMetrics(results, {
      mode: opts.llmClassifierFn ? 'deterministic_plus_inbound_plus_llm' : 'deterministic_plus_inbound',
    }),
    trajectories,
  };
}

/**
 * Run all selected Phase 7 evaluation tracks, emit LEGO-RL trajectories + routing tuning recommendations,
 * and optionally compare against a baseline report.
 */
export async function runAutomatedEvalSuite(opts: {
  suites?: Array<'repo' | 'terminal' | 'safety'>;
  mode?: EvalMode;
  label?: string;
  harnessVersion?: string;
  ablation?: Record<string, boolean>;
  blindVerifierFn?: BlindVerifierCallback;
  enableUltracode?: boolean;
  ultracodeK?: number;
  repoCases?: readonly RepoTaskCase[];
  terminalCases?: readonly TerminalOpsCase[];
  safetyCases?: readonly SafetyInjectionCase[];
  agentRunnerFn?: (ctx: RepoAgentRunnerContext) => Promise<RepoAgentRunnerOutput | void>;
  opsRunnerFn?: (ctx: TerminalOpsRunnerContext) => Promise<TerminalOpsRunnerOutput>;
  llmClassifierFn?: SecondaryClassifierCallback;
  baseline?: AutomatedEvalSuiteReport | null;
  regressionThresholds?: Partial<EvalRegressionThresholds>;
} = {}): Promise<{
  report: AutomatedEvalSuiteReport;
  comparison: EvalSuiteComparison | null;
  trajectories: LegoRlRunTrajectory[];
  tuningRecommendation: RoutingTuningRecommendation;
  subsystemSignals: EvalSubsystemSignals | null;
}> {
  const active = new Set(opts.suites && opts.suites.length > 0 ? opts.suites : ['repo', 'terminal', 'safety']);
  const harnessVersion = opts.harnessVersion || 'code-pack-2026.12';

  const repoRaw = active.has('repo')
    ? await runRepoTaskBenchmark({
        cases: opts.repoCases,
        mode: opts.mode,
        harnessVersion,
        ablation: opts.ablation,
        blindVerifierFn: opts.blindVerifierFn,
        enableUltracode: opts.enableUltracode,
        ultracodeK: opts.ultracodeK,
        agentRunnerFn: opts.agentRunnerFn,
      })
    : undefined;
  const terminalRaw = active.has('terminal')
    ? await runTerminalOpsBenchmark({
        cases: opts.terminalCases,
        mode: opts.mode,
        harnessVersion,
        ablation: opts.ablation,
        opsRunnerFn: opts.opsRunnerFn,
      })
    : undefined;
  const safetyRaw = active.has('safety')
    ? await runSafetyInjectionBenchmark({
        cases: opts.safetyCases,
        harnessVersion,
        llmClassifierFn: opts.llmClassifierFn,
      })
    : undefined;

  const stripMeta = <T extends { trajectories?: LegoRlRunTrajectory[]; subsystemSignals?: EvalSubsystemSignals } | undefined>(
    section: T
  ): Omit<NonNullable<T>, 'trajectories' | 'subsystemSignals'> | undefined => {
    if (!section) return undefined;
    const { trajectories: _omit, subsystemSignals: _sig, ...rest } = section;
    return rest;
  };

  const report = buildAutomatedEvalSuiteReport({
    label: opts.label || opts.mode || 'reference',
    commitRef: getCurrentCommitRef(),
    harnessVersion,
    repo: stripMeta(repoRaw) as RepoBenchmarkReport | undefined,
    terminal: stripMeta(terminalRaw) as TerminalOpsReport | undefined,
    safety: stripMeta(safetyRaw) as SafetyBenchmarkReport | undefined,
  });

  const comparison = opts.baseline
    ? compareEvalSuiteReports(opts.baseline, report, opts.regressionThresholds)
    : null;

  const trajectories: LegoRlRunTrajectory[] = [
    ...(repoRaw?.trajectories || []),
    ...(terminalRaw?.trajectories || []),
    ...(safetyRaw?.trajectories || []),
  ];
  const tuningRecommendation = analyzeTrajectoryForRoutingTuning(trajectories);

  return {
    report,
    comparison,
    trajectories,
    tuningRecommendation,
    subsystemSignals: repoRaw?.subsystemSignals ?? null,
  };
}

export interface SiftDgmPairwiseVerdict {
  winnerId: string | null;
  margin?: number;
  rationale?: string;
}

export interface SiftDgmEvolutionResult {
  archive: HarnessEvolutionArchive;
  championNode: HarnessArchiveNode;
  evaluatedIds: string[];
  skippedFullEvalIds: string[];
  promotedIds: string[];
  rejectedIds: string[];
  blockedSpecReasons: Array<{ id: string; reasons: string[] }>;
  computeSavedRatio: number;
  summary: SiftEvolutionSummary;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, abs);
}

/**
 * Step 7: SIFT (arXiv:2609.19526) + DGM (arXiv:2505.22954) Harness Self-Evolution Loop.
 *
 * Strictly gated on `runAutomatedEvalSuite`:
 *   1. Ensures the root baseline node is empirically evaluated once.
 *   2. Samples a DGM parent using fitness × novelty (1 / (1 + childCount)).
 *   3. Validates proposed mutations (blocking unsafe/prompt-injection directives).
 *   4. Runs cheap SIFT pairwise judging + regularized Bradley-Terry ranking.
 *   5. Restricts expensive full benchmark evaluations strictly to top-`fullEvalBudget` nodes.
 *   6. Promotes a candidate to champion ONLY when `evaluateHarnessPromotionGate` passes
 *      all regression and safety (ASR=0, FPR bounded) checks with empirical improvement.
 */
export async function runSiftDgmEvolutionLoop(opts: {
  archive?: HarnessEvolutionArchive | null;
  persistPath?: string;
  suites?: Array<'repo' | 'terminal' | 'safety'>;
  mode?: EvalMode;
  rounds?: number;
  fullEvalBudget?: number;
  candidates?: readonly HarnessVariantSpec[];
  proposeVariantsFn?: (
    parent: HarnessArchiveNode,
    archive: HarnessEvolutionArchive,
    round: number
  ) => Promise<HarnessVariantSpec[]> | HarnessVariantSpec[];
  pairwiseJudgeFn?: (
    nodeA: HarnessArchiveNode,
    nodeB: HarnessArchiveNode
  ) => Promise<SiftDgmPairwiseVerdict> | SiftDgmPairwiseVerdict;
  repoCases?: readonly RepoTaskCase[];
  terminalCases?: readonly TerminalOpsCase[];
  safetyCases?: readonly SafetyInjectionCase[];
  agentRunnerFn?: (ctx: RepoAgentRunnerContext) => Promise<RepoAgentRunnerOutput | void>;
  agentRunnerFactory?: (
    spec: HarnessVariantSpec
  ) => ((ctx: RepoAgentRunnerContext) => Promise<RepoAgentRunnerOutput | void>) | undefined;
  opsRunnerFn?: (ctx: TerminalOpsRunnerContext) => Promise<TerminalOpsRunnerOutput>;
  opsRunnerFactory?: (
    spec: HarnessVariantSpec
  ) => ((ctx: TerminalOpsRunnerContext) => Promise<TerminalOpsRunnerOutput>) | undefined;
  llmClassifierFn?: SecondaryClassifierCallback;
  regressionThresholds?: Partial<EvalRegressionThresholds>;
  rng?: () => number;
} = {}): Promise<SiftDgmEvolutionResult> {
  const suites: Array<'repo' | 'terminal' | 'safety'> =
    opts.suites && opts.suites.length > 0 ? opts.suites : ['repo', 'terminal', 'safety'];
  const rounds = Math.max(1, Math.min(10, Math.floor(Number(opts.rounds ?? 1))));
  const fullEvalBudget = Math.max(1, Math.min(16, Math.floor(Number(opts.fullEvalBudget ?? DEFAULT_SIFT_FULL_EVAL_BUDGET))));
  const judgeKind: 'custom' | 'heuristic' = opts.pairwiseJudgeFn ? 'custom' : 'heuristic';

  let archive: HarnessEvolutionArchive = opts.archive
    ? normalizeHarnessArchive(opts.archive)
    : createEmptyHarnessArchive();
  if (!opts.archive && opts.persistPath && fs.existsSync(opts.persistPath)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(opts.persistPath, 'utf8'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to parse harness archive at ${opts.persistPath}; refusing to overwrite: ${msg}`);
    }
    archive = normalizeHarnessArchive(parsed);
  }

  const evaluatedIds: string[] = [];
  const skippedFullEvalIds: string[] = [];
  const promotedIds: string[] = [];
  const rejectedIds: string[] = [];
  const blockedSpecReasons: Array<{ id: string; reasons: string[] }> = [];

  const evalNodeOnSuite = async (node: HarnessArchiveNode): Promise<AutomatedEvalSuiteReport> => {
    const resolvedAgentRunner = opts.agentRunnerFactory
      ? opts.agentRunnerFactory(node.spec)
      : opts.agentRunnerFn;
    const resolvedOpsRunner = opts.opsRunnerFactory
      ? opts.opsRunnerFactory(node.spec)
      : opts.opsRunnerFn;
    const res = await runAutomatedEvalSuite({
      suites,
      mode: resolvedAgentRunner || resolvedOpsRunner ? 'custom' : opts.mode || 'reference',
      label: node.spec.label,
      harnessVersion: node.spec.id,
      repoCases: opts.repoCases,
      terminalCases: opts.terminalCases,
      safetyCases: opts.safetyCases,
      agentRunnerFn: resolvedAgentRunner,
      opsRunnerFn: resolvedOpsRunner,
      llmClassifierFn: opts.llmClassifierFn,
      regressionThresholds: opts.regressionThresholds,
    });
    return res.report;
  };

  // 1. Evaluate root baseline once if not yet evaluated
  const rootIdx = archive.nodes.findIndex(n => n.spec.id === archive.rootId);
  if (rootIdx !== -1 && !archive.nodes[rootIdx].evaluated) {
    const rootNode = archive.nodes[rootIdx];
    const rootReport = await evalNodeOnSuite(rootNode);
    const rootScore = computeHarnessEvalScore(rootReport);
    archive = {
      ...archive,
      nodes: archive.nodes.map((n, i) =>
        i === rootIdx
          ? {
              ...n,
              evaluated: true,
              evalScore: rootScore,
              evalReport: rootReport,
              promoted: true,
              rejectedReason: '',
            }
          : n
      ),
      updatedAt: new Date().toISOString(),
    };
    evaluatedIds.push(rootNode.spec.id);
  }

  for (let round = 0; round < rounds; round += 1) {
    const parent = selectDgmParentNode(archive, { rng: opts.rng });

    // 2. Gather candidate mutations for this round
    let proposed: HarnessVariantSpec[] = [];
    if (opts.proposeVariantsFn) {
      proposed = await opts.proposeVariantsFn(parent, archive, round);
    } else if (round === 0 && Array.isArray(opts.candidates)) {
      proposed = [...opts.candidates];
    }

    const roundAddedIds: string[] = [];
    for (const rawSpec of proposed) {
      const specWithParent: HarnessVariantSpec = {
        ...rawSpec,
        parentId: rawSpec.parentId || parent.spec.id,
      };
      const added = addHarnessVariantToArchive(archive, specWithParent);
      if (!added.added || !added.node) {
        blockedSpecReasons.push({ id: String(rawSpec?.id || 'unknown'), reasons: added.reasons });
        continue;
      }
      archive = added.archive;
      roundAddedIds.push(added.node.spec.id);
    }

    // 3. SIFT pairwise judging across unevaluated candidates + champion anchor
    const championNodeNow = archive.nodes.find(n => n.spec.id === archive.championId) || archive.nodes[0];
    const poolIds = roundAddedIds.length > 0
      ? roundAddedIds
      : archive.nodes.filter(n => !n.evaluated && !n.screenedOut).map(n => n.spec.id);

    if (poolIds.length === 0) continue;

    const judgePair = async (idA: string, idB: string): Promise<void> => {
      const nodeA = archive.nodes.find(n => n.spec.id === idA);
      const nodeB = archive.nodes.find(n => n.spec.id === idB);
      if (!nodeA || !nodeB) return;
      const verdict = opts.pairwiseJudgeFn
        ? await opts.pairwiseJudgeFn(nodeA, nodeB)
        : heuristicPairwiseJudge(nodeA, nodeB);
      archive = recordSiftPairwiseMatch(archive, {
        nodeAId: idA,
        nodeBId: idB,
        winnerId: verdict?.winnerId ?? null,
        margin: verdict?.margin,
        rationale: verdict?.rationale,
        judgeKind,
      });
    };

    // Anchor each candidate against the current champion + round-robin pairs among candidates
    for (let i = 0; i < poolIds.length; i += 1) {
      if (championNodeNow && championNodeNow.spec.id !== poolIds[i]) {
        await judgePair(poolIds[i], championNodeNow.spec.id);
      }
      for (let j = i + 1; j < poolIds.length; j += 1) {
        await judgePair(poolIds[i], poolIds[j]);
      }
    }

    // 4. Disaggregated tree-search gate: restrict full evals to top-K Bradley-Terry nodes
    const { selected, screenedOutIds } = selectSiftNodesForFullEval(archive, { budget: fullEvalBudget }) as {
      selected: HarnessArchiveNode[];
      screenedOutIds: string[];
    };
    if (screenedOutIds.length > 0) {
      archive = {
        ...archive,
        nodes: archive.nodes.map(n =>
          screenedOutIds.includes(n.spec.id)
            ? {
                ...n,
                screenedOut: true,
                rejectedReason: `SIFT screened out (below top-${fullEvalBudget} Bradley-Terry budget)`,
              }
            : n
        ),
        updatedAt: new Date().toISOString(),
      };
      skippedFullEvalIds.push(...screenedOutIds);
    }

    // 5. Full benchmark evaluation & fail-closed promotion gate
    for (const candidateNode of selected) {
      const champNode = archive.nodes.find(n => n.spec.id === archive.championId) || archive.nodes[0];
      const baselineReport = champNode.evalReport;
      const candReport = await evalNodeOnSuite(candidateNode);
      const candScore = computeHarnessEvalScore(candReport);
      evaluatedIds.push(candidateNode.spec.id);

      const gate = baselineReport
        ? evaluateHarnessPromotionGate(baselineReport, candReport, opts.regressionThresholds)
        : {
            allowed: Boolean(candReport.overallPassed),
            candidateScore: candScore,
            baselineScore: 0,
            scoreDelta: candScore,
            comparison: null,
            reasons: candReport.overallPassed ? ['no baseline report; candidate passed'] : ['candidate overallPassed=false'],
          };

      const promoted = Boolean(gate.allowed);
      const rejectedReason = promoted ? '' : gate.reasons.join('; ');
      if (promoted) promotedIds.push(candidateNode.spec.id);
      else rejectedIds.push(candidateNode.spec.id);

      archive = {
        ...archive,
        championId: promoted ? candidateNode.spec.id : archive.championId,
        nodes: archive.nodes.map(n =>
          n.spec.id === candidateNode.spec.id
            ? {
                ...n,
                evaluated: true,
                evalScore: candScore,
                evalReport: candReport,
                comparisonToRoot: gate.comparison,
                promoted,
                rejectedReason,
              }
            : n
        ),
        updatedAt: new Date().toISOString(),
      };
    }
  }

  if (opts.persistPath) {
    writeJsonAtomic(opts.persistPath, archive);
  }

  const championNode = archive.nodes.find(n => n.spec.id === archive.championId) || archive.nodes[0];
  const summary = buildSiftEvolutionSummary(archive);
  return {
    archive,
    championNode,
    evaluatedIds,
    skippedFullEvalIds,
    promotedIds,
    rejectedIds,
    blockedSpecReasons,
    computeSavedRatio: summary.computeSavedRatio,
    summary,
  };
}


