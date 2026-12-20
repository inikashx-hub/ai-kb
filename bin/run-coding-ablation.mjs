#!/usr/bin/env node
/**
 * CLI runner for leave-one-out subsystem ablation of ai-kb's coding agent (P0(2)).
 *
 * Subsystems ablated:
 *   stratum, assay, dra, retrace, ultracode, elite, legoRl
 *
 * Usage:
 *   node bin/run-coding-ablation.mjs [--mode reference|live] [--only stratum,assay,...]
 *                                    [--suite repo,terminal] [--tasks path/to/tasks.jsonl]
 *                                    [--limit n] [--provider gemini|openai] [--model id]
 *                                    [--base-url url] [--thinking-level lvl]
 *                                    [--max-steps n] [--timeout-ms ms]
 *                                    [--with-retrace] [--with-ultracode] [--ultracode-k n]
 *                                    [--no-minimal] [--out report.json] [--md-out report.md]
 *                                    [--dry-run] [--json]
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  buildLeaveOneOutVariants,
  formatAblationReportMarkdown,
  runCodingAblationStudy,
} from '../dist/server/services/coding-ablation-runner.js';
import {
  createLiveBlindVerifier,
  createLiveEvalProvider,
  createLiveRepoAgentRunner,
  createLiveTerminalOpsRunner,
  loadExternalEvalTasks,
} from '../dist/server/services/coding-live-eval.js';

function parseArgs(argv) {
  const opts = {
    mode: 'reference',
    suites: ['repo', 'terminal'],
    suiteExplicit: false,
    only: [],
    includeMinimal: true,
    tasks: '',
    limit: 0,
    provider: 'gemini',
    model: '',
    baseUrl: '',
    thinkingLevel: '',
    maxSteps: 0,
    timeoutMs: 0,
    withRetrace: false,
    withUltracode: false,
    ultracodeK: 2,
    out: '',
    mdOut: '',
    dryRun: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--no-minimal') opts.includeMinimal = false;
    else if (arg === '--with-retrace') opts.withRetrace = true;
    else if (arg === '--with-ultracode') opts.withUltracode = true;
    else if (arg === '--ultracode-k' && argv[i + 1]) opts.ultracodeK = Math.max(2, Math.floor(Number(argv[++i]) || 2));
    else if (arg === '--mode' && argv[i + 1]) opts.mode = String(argv[++i]).toLowerCase();
    else if (arg === '--suite' && argv[i + 1]) {
      opts.suiteExplicit = true;
      opts.suites = String(argv[++i])
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(s => s === 'repo' || s === 'terminal');
    } else if (arg === '--only' && argv[i + 1]) opts.only.push(String(argv[++i]));
    else if (arg === '--tasks' && argv[i + 1]) opts.tasks = String(argv[++i]);
    else if (arg === '--limit' && argv[i + 1]) opts.limit = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    else if (arg === '--provider' && argv[i + 1]) opts.provider = String(argv[++i]).toLowerCase();
    else if (arg === '--model' && argv[i + 1]) opts.model = String(argv[++i]);
    else if (arg === '--base-url' && argv[i + 1]) opts.baseUrl = String(argv[++i]);
    else if (arg === '--thinking-level' && argv[i + 1]) opts.thinkingLevel = String(argv[++i]).toLowerCase();
    else if (arg === '--max-steps' && argv[i + 1]) opts.maxSteps = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    else if (arg === '--timeout-ms' && argv[i + 1]) opts.timeoutMs = Math.max(0, Math.floor(Number(argv[++i]) || 0));
    else if (arg === '--out' && argv[i + 1]) opts.out = String(argv[++i]);
    else if (arg === '--md-out' && argv[i + 1]) opts.mdOut = String(argv[++i]);
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.mode !== 'reference' && opts.mode !== 'live') {
  console.error(`Invalid --mode "${opts.mode}". Use "reference" or "live".`);
  process.exit(2);
}

let variants;
try {
  variants = buildLeaveOneOutVariants({
    only: opts.only,
    includeMinimal: opts.includeMinimal,
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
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
  if (!opts.suiteExplicit) {
    const inferred = [];
    if (loadedTasks.repoCases.length > 0) inferred.push('repo');
    if (loadedTasks.terminalCases.length > 0) inferred.push('terminal');
    if (inferred.length > 0) opts.suites = inferred;
  }
}

if (opts.dryRun) {
  const summary = {
    ok: true,
    mode: opts.mode,
    dryRun: true,
    suites: opts.suites,
    variantIds: variants.map(v => v.id),
    variantCount: variants.length,
    sourceFormat: loadedTasks ? loadedTasks.sourceFormat : 'builtin_defaults',
  };
  if (opts.json) console.log(JSON.stringify(summary, null, 2));
  else console.log(`[DRY-RUN] mode=${opts.mode} variants=${summary.variantIds.join(',')} suites=${opts.suites.join(',')}`);
  process.exit(0);
}

let liveProvider = null;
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
}

const loopBase = {
  ...(opts.maxSteps > 0 ? { maxSteps: opts.maxSteps } : {}),
  ...(opts.timeoutMs > 0 ? { taskTimeoutMs: opts.timeoutMs } : {}),
};

const targetedKeys = variants.map(v => v.ablatedSubsystem);
const enableRetrace = opts.withRetrace || targetedKeys.includes('retrace');
const enableUltracode = opts.withUltracode || targetedKeys.includes('ultracode') || targetedKeys.includes('elite');

const study = await runCodingAblationStudy({
  mode: opts.mode,
  suites: opts.suites.length > 0 ? opts.suites : ['repo', 'terminal'],
  only: opts.only,
  includeMinimal: opts.includeMinimal,
  enableUltracode,
  ultracodeK: opts.ultracodeK,
  ...(loadedTasks && loadedTasks.repoCases.length > 0 ? { repoCases: loadedTasks.repoCases } : {}),
  ...(loadedTasks && loadedTasks.terminalCases.length > 0 ? { terminalCases: loadedTasks.terminalCases } : {}),
  ...(liveProvider
    ? {
        createAgentRunner: (_spec, traces) => createLiveRepoAgentRunner(liveProvider, { ...loopBase, traces }),
        createOpsRunner: (_spec, traces) => createLiveTerminalOpsRunner(liveProvider, { ...loopBase, traces }),
        ...(enableRetrace
          ? { createBlindVerifier: (_spec, sink) => createLiveBlindVerifier(liveProvider, sink) }
          : {}),
      }
    : {}),
});

const markdown = formatAblationReportMarkdown(study);

if (opts.out) {
  const absOut = path.resolve(opts.out);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, JSON.stringify(study, null, 2), 'utf8');
}
if (opts.mdOut) {
  const absMd = path.resolve(opts.mdOut);
  fs.mkdirSync(path.dirname(absMd), { recursive: true });
  fs.writeFileSync(absMd, markdown, 'utf8');
}

if (opts.json) {
  console.log(JSON.stringify(study, null, 2));
} else {
  process.stdout.write(markdown);
}
