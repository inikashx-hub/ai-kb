#!/usr/bin/env node
/**
 * scripts/evolve-harness.mjs
 *
 * Step 7 CLI: SIFT + Darwin Godel Machine (DGM) bounded harness self-evolution
 * runner with optional Gemini pairwise LLM-as-a-judge scoring and isolated
 * temporary git-worktree execution.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';
import {
  buildSiftPairwiseJudgePrompt,
  createDefaultHarnessConfig,
  heuristicPairwiseJudge,
  parseSiftPairwiseJudgeResponse,
} from '../web/lib/coding-session-core.mjs';

const VALID_SUITES = ['repo', 'terminal', 'safety'];

export function parseEvolveHarnessArgs(argv = []) {
  const out = {
    archivePath: path.resolve(process.cwd(), '.data/harness-evolution-archive.json'),
    suites: ['repo', 'terminal', 'safety'],
    mode: 'reference',
    rounds: 1,
    budget: 2,
    model: 'gemini-2.5-flash',
    useLlmJudge: false,
    isolatedWorktree: false,
    help: false,
  };

  const args = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < args.length; i += 1) {
    const a = String(args[i] || '');
    if (a === '--help' || a === '-h') {
      out.help = true;
    } else if (a === '--archive' && args[i + 1]) {
      out.archivePath = path.resolve(process.cwd(), String(args[++i]));
    } else if (a === '--suites' && args[i + 1]) {
      const parsed = String(args[++i])
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(s => VALID_SUITES.includes(s));
      if (parsed.length > 0) out.suites = Array.from(new Set(parsed));
    } else if (a === '--mode' && args[i + 1]) {
      const m = String(args[++i]).trim().toLowerCase();
      if (m === 'reference' || m === 'baseline') out.mode = m;
    } else if (a === '--rounds' && args[i + 1]) {
      const n = Number(args[++i]);
      if (Number.isFinite(n)) out.rounds = Math.max(1, Math.min(10, Math.floor(n)));
    } else if (a === '--budget' && args[i + 1]) {
      const n = Number(args[++i]);
      if (Number.isFinite(n)) out.budget = Math.max(1, Math.min(16, Math.floor(n)));
    } else if (a === '--model' && args[i + 1]) {
      out.model = String(args[++i]).trim() || out.model;
    } else if (a === '--use-llm-judge') {
      out.useLlmJudge = true;
    } else if (a === '--isolated-worktree') {
      out.isolatedWorktree = true;
    }
  }
  return out;
}

export function createGeminiPairwiseJudge({
  apiKey = process.env.GEMINI_API_KEY || '',
  model = 'gemini-2.5-flash',
  timeoutMs = 25_000,
  callModelFn = null,
} = {}) {
  const cleanKey = String(apiKey || '').trim();
  const cleanModel = String(model || 'gemini-2.5-flash').trim();
  const clampedTimeoutMs = Math.max(100, Math.min(120_000, Number(timeoutMs) || 25_000));

  const withTimeout = (promise, ms) => {
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Pairwise judge timed out after ${ms}ms`)), ms);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  };

  return async (nodeA, nodeB) => {
    const prompt = buildSiftPairwiseJudgePrompt(nodeA, nodeB);
    try {
      let rawResponse = null;
      if (typeof callModelFn === 'function') {
        rawResponse = await withTimeout(
          Promise.resolve().then(() => callModelFn({ prompt, model: cleanModel, nodeA, nodeB })),
          clampedTimeoutMs
        );
      } else if (cleanKey) {
        const ai = new GoogleGenAI({ apiKey: cleanKey });
        const resp = await withTimeout(
          ai.models.generateContent({
            model: cleanModel,
            contents: prompt,
          }),
          clampedTimeoutMs
        );
        rawResponse = resp?.text || resp?.candidates?.[0]?.content?.parts?.map(p => p?.text || '').join('') || '';
      } else {
        const fallback = heuristicPairwiseJudge(nodeA, nodeB);
        return { ...fallback, fallbackUsed: true, fallbackError: 'GEMINI_API_KEY not configured' };
      }
      const parsed = parseSiftPairwiseJudgeResponse(rawResponse, nodeA.spec.id, nodeB.spec.id);
      return { ...parsed, fallbackUsed: false, fallbackError: '' };
    } catch (err) {
      const msg = String(err?.message || err).slice(0, 160);
      console.warn(`[evolve-harness] LLM pairwise judge failed; falling back to heuristic: ${msg}`);
      const fallback = heuristicPairwiseJudge(nodeA, nodeB);
      return {
        ...fallback,
        fallbackUsed: true,
        fallbackError: msg,
        rationale: `${fallback.rationale} (LLM judge fallback: ${msg.slice(0, 80)})`,
      };
    }
  };
}

export function defaultProposeMutations(parent, _archive, round) {
  const baseCfg = parent?.spec?.config || createDefaultHarnessConfig();
  const ts = Date.now().toString(36).slice(-4);
  const nowIso = new Date().toISOString();
  return [
    {
      id: `mut_r${round}_strict_${ts}`,
      parentId: parent?.spec?.id || 'root',
      generation: (parent?.spec?.generation || 0) + 1,
      label: `Strict Mutation & Repro r${round}`,
      mutationKind: 'verification',
      mutationRationale: 'Enable Red->Green JVR and bounded hunk mutation gating.',
      config: {
        ...baseCfg,
        enableMutationGate: true,
        enableReproJvr: true,
        localizationMode: 'deep',
      },
      createdAt: nowIso,
    },
    {
      id: `mut_r${round}_compact_${ts}`,
      parentId: parent?.spec?.id || 'root',
      generation: (parent?.spec?.generation || 0) + 1,
      label: `Tight Context & Replay r${round}`,
      mutationKind: 'masking',
      mutationRationale: 'Tighten stale-epoch masking and enable ELITE/Replay recovery.',
      config: {
        ...baseCfg,
        maskStaleEpoch: true,
        enableReplayBranching: true,
        enableEliteMerge: true,
        keepLastTurns: Math.max(2, Math.min(4, baseCfg.keepLastTurns)),
        preferLowCostTier: true,
      },
      createdAt: nowIso,
    },
  ];
}

async function runCli() {
  const opts = parseEvolveHarnessArgs(process.argv.slice(2));
  if (opts.help) {
    console.log([
      'Usage: node scripts/evolve-harness.mjs [options]',
      '  --archive <path>        Path to harness archive JSON (default: .data/harness-evolution-archive.json)',
      '  --suites <list>         Comma-separated: repo,terminal,safety',
      '  --mode <mode>           Eval mode: reference | baseline (default: reference)',
      '  --rounds <n>            Evolution rounds 1..10 (default: 1)',
      '  --budget <n>            SIFT full-eval budget per round (default: 2)',
      '  --use-llm-judge         Use Gemini pairwise LLM judge (falls back to heuristic without GEMINI_API_KEY)',
      '  --model <name>          Gemini judge model (default: gemini-2.5-flash)',
      '  --isolated-worktree     Create & clean up a temporary detached git worktree while running',
    ].join('\n'));
    return;
  }

  const evalRunnerPath = path.resolve(process.cwd(), 'dist/server/services/coding-eval-runner.js');
  if (!fs.existsSync(evalRunnerPath)) {
    throw new Error('Missing dist/server/services/coding-eval-runner.js. Run "npm run build" first.');
  }
  const { runSiftDgmEvolutionLoop } = await import(evalRunnerPath);

  let tempWorktreeDir = '';
  const prevCwd = process.cwd();
  if (opts.isolatedWorktree && fs.existsSync(path.join(prevCwd, '.git'))) {
    tempWorktreeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-evolve-wt-'));
    execFileSync('git', ['worktree', 'add', '--detach', tempWorktreeDir, 'HEAD'], { cwd: prevCwd, stdio: 'pipe' });
  }

  try {
    const pairwiseJudgeFn = opts.useLlmJudge
      ? createGeminiPairwiseJudge({ model: opts.model })
      : undefined;

    const result = await runSiftDgmEvolutionLoop({
      persistPath: opts.archivePath,
      suites: opts.suites,
      mode: opts.mode,
      rounds: opts.rounds,
      fullEvalBudget: opts.budget,
      proposeVariantsFn: defaultProposeMutations,
      pairwiseJudgeFn,
    });

    console.log(JSON.stringify({
      ok: true,
      archivePath: opts.archivePath,
      championId: result.championNode?.spec?.id || '',
      championScore: result.championNode?.evalScore ?? null,
      evaluatedIds: result.evaluatedIds,
      skippedFullEvalIds: result.skippedFullEvalIds,
      promotedIds: result.promotedIds,
      rejectedIds: result.rejectedIds,
      computeSavedRatio: result.computeSavedRatio,
      summary: result.summary,
    }, null, 2));
  } finally {
    if (tempWorktreeDir) {
      try {
        execFileSync('git', ['worktree', 'remove', '--force', tempWorktreeDir], { cwd: prevCwd, stdio: 'pipe' });
      } catch (err) {
        void err;
        fs.rmSync(tempWorktreeDir, { recursive: true, force: true });
      }
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli().catch(err => {
    console.error(err?.stack || err?.message || String(err));
    process.exit(1);
  });
}
