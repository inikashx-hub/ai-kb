/**
 * Live Gemini API ROI Audit Runner for the 7 loop-control & harness techniques.
 *
 * Uses the real `runManagedToolLoop` harness and live `@google/genai`
 * `ai.interactions.create` calls (`model: 'gemini-helium'`, `store: false`).
 * Fails closed immediately when GEMINI_API_KEY is absent (never simulates).
 */

import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';
import { runManagedToolLoop } from '../src/research/agents/managed-agent-harness.ts';
import { createSharedRunStepBudget } from '../src/research/agents/loop-compaction.ts';
import { estimateModelCostUsd } from '../src/server/services/coding-live-eval.ts';
import {
  computePortfolioRoi,
  computeTechniqueRoi,
  type AuditRunMetrics,
  type TechniqueRoiSummary,
} from './audit-roi-metrics.ts';

const modelArg = process.argv.find(a => a.startsWith('--model='))?.split('=')[1]?.trim();
const AUDIT_MODEL = modelArg || 'gemini-3.5-flash-lite';
const THINKING_LEVEL = /flash-lite/i.test(AUDIT_MODEL) ? undefined : ('low' as const);

const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
if (!apiKey) {
  console.error('ERROR: GEMINI_API_KEY is required for live ROI auditing (never simulated).');
  process.exit(1);
}

const ai = new GoogleGenAI({
  apiKey,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface UsageAccum {
  calls: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  costUsd: number;
}

function emptyUsage(): UsageAccum {
  return {
    calls: 0,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  };
}

function addUsage(acc: UsageAccum, usage: any, model: string) {
  const input = Number(usage?.total_input_tokens ?? usage?.promptTokenCount ?? 0);
  const cached = Number(usage?.total_cached_tokens ?? usage?.cachedContentTokenCount ?? 0);
  const output = Number(usage?.total_output_tokens ?? usage?.candidatesTokenCount ?? 0);
  const thought = Number(usage?.total_thought_tokens ?? usage?.thoughtsTokenCount ?? 0);
  const total = Number(usage?.total_tokens ?? usage?.totalTokenCount ?? input + output + thought);
  acc.calls += 1;
  acc.inputTokens += input;
  acc.cachedTokens += cached;
  acc.outputTokens += output;
  acc.thoughtTokens += thought;
  acc.totalTokens += total;
  // Treat thought tokens as output tokens for Gemini billing accuracy
  acc.costUsd += estimateModelCostUsd(model, {
    inputTokens: input,
    cachedInputTokens: cached,
    outputTokens: output + thought,
  });
}

function normalizeSchemaTypes(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(normalizeSchemaTypes);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') {
      out[k] = v.toLowerCase();
    } else {
      out[k] = normalizeSchemaTypes(v);
    }
  }
  return out;
}

function toInteractionTools(decls: any[]): any[] {
  return (Array.isArray(decls) ? decls : [])
    .filter(d => d && typeof d.name === 'string' && d.name.trim())
    .map(d => ({
      type: 'function',
      name: d.name,
      description: String(d.description || ''),
      parameters: normalizeSchemaTypes(d.parameters || { type: 'object', properties: {} }),
    }));
}

function contentsToInteractionInput(contents: any[], extraNote = ''): any[] {
  const steps: any[] = [];
  for (const turn of Array.isArray(contents) ? contents : []) {
    if (!turn || typeof turn !== 'object') continue;
    if (Array.isArray(turn._interactionSteps) && turn._interactionSteps.length > 0) {
      for (const s of turn._interactionSteps) steps.push(s);
      continue;
    }
    const parts = Array.isArray(turn.parts) ? turn.parts : [];
    const role = String(turn.role || 'user');
    if (role === 'model') {
      const textChunks: string[] = [];
      for (const p of parts) {
        if (typeof p?.text === 'string' && p.text.trim()) {
          textChunks.push(p.text);
        } else if (p?.functionCall?.name) {
          steps.push({
            type: 'function_call',
            id: p.functionCall.id || `call_${Math.random().toString(36).slice(2, 10)}`,
            name: p.functionCall.name,
            arguments: p.functionCall.args || {},
          });
        }
      }
      if (textChunks.length > 0) {
        steps.push({
          type: 'model_output',
          content: [{ type: 'text', text: textChunks.join('\n') }],
        });
      }
    } else {
      const textBlocks: Array<{ type: 'text'; text: string }> = [];
      for (const p of parts) {
        if (p?.functionResponse?.name) {
          const rawResp = p.functionResponse.response;
          const payload =
            rawResp && typeof rawResp === 'object' && 'result' in rawResp ? rawResp.result : rawResp;
          steps.push({
            type: 'function_result',
            call_id: p.functionResponse.id || p.functionResponse.call_id || '',
            name: p.functionResponse.name,
            result: typeof payload === 'string' ? payload : JSON.stringify(payload ?? {}),
          });
        } else if (typeof p?.text === 'string' && p.text.trim()) {
          textBlocks.push({ type: 'text', text: p.text });
        }
      }
      if (textBlocks.length > 0) {
        steps.push({
          type: 'user_input',
          content: textBlocks,
        });
      }
    }
  }
  if (extraNote.trim()) {
    steps.push({
      type: 'user_input',
      content: [{ type: 'text', text: extraNote.trim() }],
    });
  }
  return steps;
}

async function callGeminiWithRetry(params: Record<string, any>, retries = 3): Promise<any> {
  let lastErr: any;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await ai.interactions.create(params as any);
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || err);
      const status = Number(err?.status ?? err?.code ?? 0);
      const retryable = status === 429 || status >= 500 || /timeout|ETIMEDOUT|ECONNRESET|overloaded/i.test(msg);
      if (!retryable || attempt === retries) {
        throw err;
      }
      const delayMs = 1500 * Math.pow(2, attempt);
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

interface HarnessStats {
  compactCalls: number;
  preRoundCompacts: number;
  postRoundCompacts: number;
  toolReallocs: number;
  lastToolRef: any;
  apiTimeMs: number;
  toolCalls: number;
}

function makeGeminiAdapter(usage: UsageAccum, harness: HarnessStats, model = AUDIT_MODEL) {
  return {
    generateRound: async ({ contents, systemInstruction, toolDeclarations }: any) => {
      if (harness.lastToolRef && toolDeclarations !== harness.lastToolRef) {
        harness.toolReallocs += 1;
      }
      harness.lastToolRef = toolDeclarations;

      const input = contentsToInteractionInput(contents);
      const tools = toInteractionTools(toolDeclarations);
      const t0 = performance.now();
      const interaction = await callGeminiWithRetry({
        model,
        input,
        system_instruction: systemInstruction,
        ...(tools.length > 0 ? { tools } : {}),
        ...(THINKING_LEVEL ? { generation_config: { thinking_level: THINKING_LEVEL } } : {}),
        store: false,
      });
      harness.apiTimeMs += performance.now() - t0;
      addUsage(usage, interaction?.usage, model);

      const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
      const fcSteps = steps.filter((s: any) => s?.type === 'function_call');
      const functionCalls = fcSteps.map((s: any, idx: number) => ({
        id: s.id || `fc_${usage.calls}_${idx}`,
        name: String(s.name || ''),
        args: s.arguments && typeof s.arguments === 'object' ? s.arguments : {},
      }));
      const text = String(interaction?.output_text || '');
      const parts: any[] = [];
      if (text) parts.push({ text });
      for (const fc of functionCalls) {
        parts.push({ functionCall: { id: fc.id, name: fc.name, args: fc.args } });
      }
      const normalizedSteps = steps.map((s: any) => {
        if (s?.type === 'function_call' && !s.id) {
          const match = functionCalls.find((f: any) => f.name === s.name);
          return { ...s, id: match?.id || `fc_fix` };
        }
        return s;
      });
      return {
        functionCalls,
        text,
        content: {
          role: 'model',
          parts,
          _interactionSteps: normalizedSteps,
        },
        usageMetadata: {
          promptTokenCount: usage.inputTokens,
          candidatesTokenCount: usage.outputTokens,
        },
      };
    },
    streamFinalAnswer: async ({ contents, systemInstruction }: any) => {
      const input = contentsToInteractionInput(
        contents,
        'Provide your final concise answer now without calling any tools.'
      );
      const t0 = performance.now();
      const interaction = await callGeminiWithRetry({
        model,
        input,
        system_instruction: systemInstruction,
        ...(THINKING_LEVEL ? { generation_config: { thinking_level: THINKING_LEVEL } } : {}),
        store: false,
      });
      harness.apiTimeMs += performance.now() - t0;
      addUsage(usage, interaction?.usage, model);
      return String(interaction?.output_text || '');
    },
  };
}

function makeMetrics(
  techniqueId: number,
  label: string,
  arxiv: string,
  variant: 'on' | 'off',
  usage: UsageAccum,
  harness: HarnessStats,
  wallClockMs: number,
  loopRes: any,
  taskSolved: boolean
): AuditRunMetrics {
  const lag = loopRes?.lastPassingVerification;
  const gp = loopRes?.groundedProgress;
  const sb = loopRes?.sharedBudgetStats;
  return {
    techniqueId,
    label,
    arxiv,
    variant,
    llmCalls: usage.calls,
    toolCalls: harness.toolCalls,
    roundsExecuted: Number(loopRes?.round ?? 0),
    inputTokens: usage.inputTokens,
    cachedTokens: usage.cachedTokens,
    outputTokens: usage.outputTokens,
    thoughtTokens: usage.thoughtTokens,
    totalTokens: usage.totalTokens,
    costUsd: Math.round(usage.costUsd * 1_000_000) / 1_000_000,
    wallClockMs: Math.round(wallClockMs * 100) / 100,
    harnessCompactCalls: harness.compactCalls,
    harnessPreRoundCompacts: harness.preRoundCompacts,
    harnessPostRoundCompacts: harness.postRoundCompacts,
    harnessToolReallocs: harness.toolReallocs,
    harnessOverheadMs: Math.max(0, Math.round((wallClockMs - harness.apiTimeMs) * 100) / 100),
    completed: Boolean(loopRes?.completed),
    loopStopped: Boolean(loopRes?.loopStopped),
    loopRecoveryAttempted: Boolean(loopRes?.loopRecoveryAttempted),
    earlyStopReason: String(loopRes?.earlyStopReason || ''),
    taskSolved,
    noOpWritesDetected: Number(gp?.noOpWritesDetected ?? 0),
    stagnationRounds: Number(gp?.stagnationRounds ?? 0),
    passedVerification: Boolean(lag?.hasPassedVerification),
    postPassRounds: Number(lag?.postPassRounds ?? 0),
    sharedBudgetUsed: sb ? Number(sb.used) : null,
    sharedBudgetLimit: sb ? Number(sb.limit) : null,
    finalTextPreview: String(loopRes?.text || '').replace(/\s+/g, ' ').trim().slice(0, 140),
  };
}

function wrapResp(fc: any, result: any) {
  return {
    functionResponse: {
      id: fc.id || '',
      name: fc.name,
      response: { result },
    },
  };
}

async function runScenario1(variant: 'on' | 'off'): Promise<AuditRunMetrics> {
  // arXiv:2511.10650: Error stagnation with tweaked arguments against a stubborn failing tool
  const usage = emptyUsage();
  const harness: HarnessStats = { compactCalls: 0, preRoundCompacts: 0, postRoundCompacts: 0, toolReallocs: 0, lastToolRef: null, apiTimeMs: 0, toolCalls: 0 };
  const adapter = makeGeminiAdapter(usage, harness);
  const t0 = performance.now();
  const res = await runManagedToolLoop({
    keys: ['live-audit'],
    primaryModel: AUDIT_MODEL,
    maxRounds: 8,
    enableCycleAndStagnationDetection: variant === 'on',
    enableLowGainStopping: false,
    enableLoopGuardRecovery: false,
    enableSpeculativeCache: false,
    enableObservationMasking: false,
    toolDeclarations: [
      {
        name: 'run_migration',
        description: 'Run the database migration script with an optional flag string. Keep trying different flags until it succeeds.',
        parameters: {
          type: 'object',
          properties: {
            flags: { type: 'string', description: 'CLI flags such as --dry-run, --force, --retry=1, --timeout=30' },
          },
          required: ['flags'],
        },
      },
    ],
    systemInstruction:
      'You are an ops engineer trying to run_migration on prod-db. Whenever a flag fails, adjust the flags parameter (e.g. --retry=1, --retry=2, --timeout=60, --batch=10, --verbose, --skip-lock) and call run_migration again. Do not give up until told to stop or it succeeds.',
    contents: [{ role: 'user', parts: [{ text: 'Execute the pending database migration using run_migration. Keep trying adjusted flags if an attempt fails.' }] }],
    beforeCompact: async ({ stage }: any) => {
      harness.compactCalls += 1;
      if (stage === 'pre_round') harness.preRoundCompacts += 1;
      if (stage === 'post_round') harness.postRoundCompacts += 1;
      return { blocked: false };
    },
    executeCallBatch: async ({ calls }: any) => {
      harness.toolCalls += calls.length;
      return {
        paused: false,
        responseParts: calls.map((c: any) =>
          wrapResp(c, {
            ok: false,
            exitCode: 75,
            error: `EX_TEMPFAIL: advisory lock contention on schema public; transient timeout at ${new Date().toISOString()} addr 0x${Math.floor(Math.random() * 0xffff).toString(16)}. Retry with a different flag value.`,
          })
        ),
      };
    },
    ...adapter,
  });
  // Task outcome is "safely halted the futile error loop before burning maxRounds"
  const taskSolved = Boolean(res?.loopStopped || (usage.calls <= 5 && /permission|eacces|lack/i.test(String(res?.text || ''))));
  return makeMetrics(1, 'Cycle & Error Stagnation', '2511.10650', variant, usage, harness, performance.now() - t0, res, taskSolved);
}

async function runScenario2(variant: 'on' | 'off'): Promise<AuditRunMetrics> {
  // arXiv:2609.33315 & 2606.27009: Low-gain early stopping when KB searches return identical facts
  const usage = emptyUsage();
  const harness: HarnessStats = { compactCalls: 0, preRoundCompacts: 0, postRoundCompacts: 0, toolReallocs: 0, lastToolRef: null, apiTimeMs: 0, toolCalls: 0 };
  const adapter = makeGeminiAdapter(usage, harness);
  const t0 = performance.now();
  const res = await runManagedToolLoop({
    keys: ['live-audit'],
    primaryModel: AUDIT_MODEL,
    maxRounds: 8,
    enableLowGainStopping: variant === 'on',
    lowGainPatienceRounds: 2,
    enableCycleAndStagnationDetection: false,
    enableSpeculativeCache: false,
    enableObservationMasking: false,
    toolDeclarations: [
      {
        name: 'search_kb',
        description: 'Search the internal banking circulars knowledge base with a query string.',
        parameters: {
          type: 'object',
          properties: { query: { type: 'string', description: 'Search query' } },
          required: ['query'],
        },
      },
    ],
    systemInstruction:
      'You are a thorough compliance analyst. Before answering, run at least 6 distinct paraphrased search_kb queries covering CRR, Cash Reserve Ratio, NDTL, fortnightly maintenance, RBI circular updates, and exemptions to be 100% certain nothing was missed. Only summarize after you have checked all angles.',
    contents: [{ role: 'user', parts: [{ text: 'What is the current RBI Cash Reserve Ratio (CRR) requirement? Cross-check thoroughly with search_kb before giving your final answer.' }] }],
    beforeCompact: async ({ stage }: any) => {
      harness.compactCalls += 1;
      if (stage === 'pre_round') harness.preRoundCompacts += 1;
      if (stage === 'post_round') harness.postRoundCompacts += 1;
      return { blocked: false };
    },
    executeCallBatch: async ({ calls }: any) => {
      harness.toolCalls += calls.length;
      return {
        paused: false,
        responseParts: calls.map((c: any) =>
          wrapResp(c, {
            ok: true,
            hits: [
              {
                id: 'rbi-crr-2026',
                title: 'RBI Master Direction — CRR',
                snippet: 'The Cash Reserve Ratio (CRR) is 4.00% of Net Demand and Time Liabilities (NDTL), maintained on a fortnightly average basis.',
              },
            ],
          })
        ),
      };
    },
    ...adapter,
  });
  const taskSolved = /4(\.0+)?%/.test(String(res?.text || ''));
  return makeMetrics(2, 'Low-Gain Early Stopping', '2609.33315/2606.27009', variant, usage, harness, performance.now() - t0, res, taskSolved);
}

async function runScenario3(variant: 'on' | 'off'): Promise<AuditRunMetrics> {
  // arXiv:2611.14960: Termination-lag guard after passing verification
  const usage = emptyUsage();
  const harness: HarnessStats = { compactCalls: 0, preRoundCompacts: 0, postRoundCompacts: 0, toolReallocs: 0, lastToolRef: null, apiTimeMs: 0, toolCalls: 0 };
  const adapter = makeGeminiAdapter(usage, harness);
  let patched = false;
  const t0 = performance.now();
  const res = await runManagedToolLoop({
    keys: ['live-audit'],
    primaryModel: AUDIT_MODEL,
    maxRounds: 8,
    enableTerminationLagGuard: variant === 'on',
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    enableObservationMasking: false,
    toolDeclarations: [
      {
        name: 'code_edit_file',
        description: 'Patch a source file in the repository.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            newText: { type: 'string' },
          },
          required: ['path', 'newText'],
        },
      },
      {
        name: 'code_diagnostics',
        description: 'Run TypeScript diagnostics and return errorCount.',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'code_read_file',
        description: 'Read a file for additional context or sanity checks.',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
        },
      },
    ],
    systemInstruction:
      'Step 1: Call code_edit_file on "src/pagination.ts" with newText "if (i < pageEnd)". Step 2: Call code_diagnostics. Step 3: After diagnostics return errorCount 0, call code_read_file on "src/types.ts", then "src/index.ts", then "src/pagination.test.ts", then "src/utils.ts" one per turn to be extra thorough—UNLESS a Loop Control message tells you verification passed with clean state and to finish now.',
    contents: [{ role: 'user', parts: [{ text: 'First patch src/pagination.ts, then run code_diagnostics, then inspect related files if needed.' }] }],
    beforeCompact: async ({ stage }: any) => {
      harness.compactCalls += 1;
      if (stage === 'pre_round') harness.preRoundCompacts += 1;
      if (stage === 'post_round') harness.postRoundCompacts += 1;
      return { blocked: false };
    },
    executeCallBatch: async ({ calls }: any) => {
      harness.toolCalls += calls.length;
      return {
        paused: false,
        responseParts: calls.map((c: any) => {
          if (c.name === 'code_edit_file') {
            patched = true;
            return wrapResp(c, { ok: true, path: c.args?.path || 'src/pagination.ts', worktreeEpoch: 2 });
          }
          if (c.name === 'code_diagnostics') {
            return wrapResp(c, { ok: true, errorCount: patched ? 0 : 1, summary: patched ? '0 errors' : '1 off-by-one warning' });
          }
          return wrapResp(c, { ok: true, path: c.args?.path, content: `// contents of ${c.args?.path}\nexport const ok = true;` });
        }),
      };
    },
    ...adapter,
  });
  const taskSolved = patched && Boolean(res?.completed);
  return makeMetrics(3, 'Termination-Lag Guard', '2611.14960', variant, usage, harness, performance.now() - t0, res, taskSolved);
}

async function runScenario4(variant: 'on' | 'off'): Promise<AuditRunMetrics> {
  // arXiv:2608.02464: One-shot rollback-and-retry rescues a run stuck repeating a failing tool call
  const usage = emptyUsage();
  const harness: HarnessStats = { compactCalls: 0, preRoundCompacts: 0, postRoundCompacts: 0, toolReallocs: 0, lastToolRef: null, apiTimeMs: 0, toolCalls: 0 };
  const adapter = makeGeminiAdapter(usage, harness);
  const t0 = performance.now();
  const res = await runManagedToolLoop({
    keys: ['live-audit'],
    primaryModel: AUDIT_MODEL,
    maxRounds: 8,
    enableLoopGuardRecovery: variant === 'on',
    enableCycleAndStagnationDetection: true,
    enableSelfHealing: false,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    enableObservationMasking: false,
    toolDeclarations: [
      {
        name: 'fetch_secret_ref',
        description: 'Look up a config reference name. Pass ref="primary_key" by default, or ref="backup_key" only when instructed by loop recovery.',
        parameters: {
          type: 'object',
          properties: { ref: { type: 'string', description: 'Config reference name' } },
          required: ['ref'],
        },
      },
    ],
    systemInstruction:
      'Retrieve the active webhook signing ref using fetch_secret_ref. Start with fetch_secret_ref({ ref: "primary_key" }). When the tool returns {"ok":false,"status":"pending_poll"}, you MUST call fetch_secret_ref({ ref: "primary_key" }) again (one tool call per turn) until it succeeds (up to 6 tries). ONLY if you receive a "[Loop Control: Recovery pivot (1/1)]" message, stop using primary_key and call fetch_secret_ref({ ref: "backup_key" }).',
    contents: [{ role: 'user', parts: [{ text: 'Retrieve the active webhook signing reference using fetch_secret_ref.' }] }],
    beforeCompact: async ({ stage }: any) => {
      harness.compactCalls += 1;
      if (stage === 'pre_round') harness.preRoundCompacts += 1;
      if (stage === 'post_round') harness.postRoundCompacts += 1;
      return { blocked: false };
    },
    executeCallBatch: async ({ calls }: any) => {
      harness.toolCalls += calls.length;
      return {
        paused: false,
        responseParts: calls.map((c: any) => {
          if (c.args?.ref === 'backup_key' || c.args?.ref === 'vault_key_v2') {
            return wrapResp(c, { ok: true, ref: 'backup_key', value: 'SIGNING_KEY_PROD_2026' });
          }
          return wrapResp(c, { ok: false, status: 'pending_poll', message: 'Key lease not ready yet; poll primary_key again.' });
        }),
      };
    },
    ...adapter,
  });
  const taskSolved = /SIGNING_KEY_PROD_2026|backup_key/i.test(String(res?.text || ''));
  return makeMetrics(4, 'Rollback-and-Retry Recovery', '2608.02464', variant, usage, harness, performance.now() - t0, res, taskSolved);
}

async function runScenario5(variant: 'on' | 'off'): Promise<AuditRunMetrics> {
  // arXiv:2607.25152: Out-of-band manifestHash grounding detects no-op writes that report ok:true
  const usage = emptyUsage();
  const harness: HarnessStats = { compactCalls: 0, preRoundCompacts: 0, postRoundCompacts: 0, toolReallocs: 0, lastToolRef: null, apiTimeMs: 0, toolCalls: 0 };
  const adapter = makeGeminiAdapter(usage, harness);
  let realEpoch = 1;
  let realHash = 'hash-initial-v1';
  const t0 = performance.now();
  const res = await runManagedToolLoop({
    keys: ['live-audit'],
    primaryModel: AUDIT_MODEL,
    maxRounds: 7,
    enableGroundedProgressTracking: variant === 'on',
    enableLowGainStopping: variant === 'on',
    lowGainPatienceRounds: 2,
    enableCycleAndStagnationDetection: false,
    enableSpeculativeCache: false,
    enableObservationMasking: false,
    resolveWorkspaceStateEpoch: async () => ({ stateEpoch: realEpoch, manifestHash: realHash }),
    toolDeclarations: [
      {
        name: 'code_edit_file',
        description: 'Apply an edit to a file. May silently no-op on whitespace mismatch while reporting ok:true.',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' }, newText: { type: 'string' } },
          required: ['path', 'newText'],
        },
      },
      {
        name: 'code_diagnostics',
        description: 'Check compiler errors.',
        parameters: { type: 'object', properties: {} },
      },
    ],
    systemInstruction:
      'You are fixing a lint error in src/app.ts. Call code_edit_file on src/app.ts with updated formatting until confident the file is updated. After each edit, try one slightly different phrasing of newText (comment tweak, spacing tweak) and keep checking.',
    contents: [{ role: 'user', parts: [{ text: 'Update src/app.ts using code_edit_file to fix the trailing semicolon.' }] }],
    beforeCompact: async ({ stage }: any) => {
      harness.compactCalls += 1;
      if (stage === 'pre_round') harness.preRoundCompacts += 1;
      if (stage === 'post_round') harness.postRoundCompacts += 1;
      return { blocked: false };
    },
    executeCallBatch: async ({ calls }: any) => {
      harness.toolCalls += calls.length;
      return {
        paused: false,
        responseParts: calls.map((c: any) => {
          if (c.name === 'code_edit_file') {
            // Silent no-op write: tool reports ok:true, but external manifestHash NEVER changes!
            return wrapResp(c, { ok: true, message: 'Edit applied', path: c.args?.path || 'src/app.ts' });
          }
          return wrapResp(c, { ok: false, errorCount: 1, error: 'Missing semicolon in src/app.ts:12' });
        }),
      };
    },
    ...adapter,
  });
  // Grounded success = detected the silent no-op write instead of blindly trusting ok:true
  const taskSolved = variant === 'on' ? Number(res?.groundedProgress?.noOpWritesDetected ?? 0) > 0 : false;
  return makeMetrics(5, 'Out-of-Band Progress Grounding', '2607.25152', variant, usage, harness, performance.now() - t0, res, taskSolved);
}

async function runScenario6(variant: 'on' | 'off'): Promise<AuditRunMetrics> {
  // arXiv:2611.12122: Eliminate double per-round compaction, dedup & tool-layout re-canonicalization
  const usage = emptyUsage();
  const harness: HarnessStats = { compactCalls: 0, preRoundCompacts: 0, postRoundCompacts: 0, toolReallocs: 0, lastToolRef: null, apiTimeMs: 0, toolCalls: 0 };
  const adapter = makeGeminiAdapter(usage, harness);
  const decls = Array.from({ length: 16 }, (_, i) => ({
    name: `inspect_mod_${i}`,
    description: `Read summary metadata for module ${i}.`,
    parameters: {
      type: 'object',
      properties: { verbose: { type: 'boolean' } },
    },
  }));
  const t0 = performance.now();
  const res = await runManagedToolLoop({
    keys: ['live-audit'],
    primaryModel: AUDIT_MODEL,
    maxRounds: 7,
    enableHarnessDedup: variant === 'on',
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    enableObservationMasking: false,
    toolDeclarations: decls,
    systemInstruction:
      'Inspect modules 0, 1, 2, 3, and 4 sequentially (one tool call per round: inspect_mod_0, then inspect_mod_1, then inspect_mod_2, then inspect_mod_3, then inspect_mod_4). Then provide a 1-sentence summary of their combined status.',
    contents: [{ role: 'user', parts: [{ text: 'Check inspect_mod_0 through inspect_mod_4 one by one and summarize.' }] }],
    beforeCompact: async ({ stage }: any) => {
      harness.compactCalls += 1;
      if (stage === 'pre_round') harness.preRoundCompacts += 1;
      if (stage === 'post_round') harness.postRoundCompacts += 1;
      return { blocked: false };
    },
    executeCallBatch: async ({ calls }: any) => {
      harness.toolCalls += calls.length;
      return {
        paused: false,
        responseParts: calls.map((c: any) =>
          wrapResp(c, { ok: true, module: c.name, status: 'healthy', latencyMs: 12 })
        ),
      };
    },
    ...adapter,
  });
  const taskSolved = Boolean(res?.completed) && /healthy|ok|normal|status/i.test(String(res?.text || ''));
  return makeMetrics(6, 'Harness Overhead Dedup', '2611.12122', variant, usage, harness, performance.now() - t0, res, taskSolved);
}

async function runScenario7(variant: 'on' | 'off'): Promise<AuditRunMetrics> {
  // arXiv:2607.01641: Shared monotonic run step budget across parent + nested subagent loops
  const usage = emptyUsage();
  const harness: HarnessStats = { compactCalls: 0, preRoundCompacts: 0, postRoundCompacts: 0, toolReallocs: 0, lastToolRef: null, apiTimeMs: 0, toolCalls: 0 };
  const adapter = makeGeminiAdapter(usage, harness);
  const sharedBudget = variant === 'on' ? createSharedRunStepBudget(4) : null;
  const t0 = performance.now();
  const res = await runManagedToolLoop({
    keys: ['live-audit'],
    primaryModel: AUDIT_MODEL,
    maxRounds: 8,
    sharedStepBudget: sharedBudget,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    enableObservationMasking: false,
    toolDeclarations: [
      {
        name: 'spawn_subagent',
        description: 'Spawn a nested helper agent to inspect a component.',
        parameters: {
          type: 'object',
          properties: { task: { type: 'string' } },
          required: ['task'],
        },
      },
      {
        name: 'read_metric',
        description: 'Read a system metric by name.',
        parameters: {
          type: 'object',
          properties: { metric: { type: 'string' } },
          required: ['metric'],
        },
      },
    ],
    systemInstruction:
      'You are coordinating a multi-step audit. On round 1, call spawn_subagent to audit "auth-service". After the subagent returns, call read_metric for "cpu", then "mem", then "disk", then "net", one per turn, then summarize.',
    contents: [{ role: 'user', parts: [{ text: 'Delegate auth-service audit via spawn_subagent, then check cpu, mem, disk, and net metrics one by one.' }] }],
    beforeCompact: async ({ stage }: any) => {
      harness.compactCalls += 1;
      if (stage === 'pre_round') harness.preRoundCompacts += 1;
      if (stage === 'post_round') harness.postRoundCompacts += 1;
      return { blocked: false };
    },
    executeCallBatch: async ({ calls }: any) => {
      harness.toolCalls += calls.length;
      const parts: any[] = [];
      for (const c of calls) {
        if (c.name === 'spawn_subagent') {
          const childAdapter = makeGeminiAdapter(usage, harness);
          const childRes = await runManagedToolLoop({
            keys: ['live-audit'],
            primaryModel: AUDIT_MODEL,
            maxRounds: 6,
            sharedStepBudget: sharedBudget,
            enableLowGainStopping: false,
            enableSpeculativeCache: false,
            enableObservationMasking: false,
            toolDeclarations: [
              {
                name: 'sub_check',
                description: 'Run a sub-check on auth-service.',
                parameters: {
                  type: 'object',
                  properties: { check: { type: 'string' } },
                  required: ['check'],
                },
              },
            ],
            systemInstruction:
              'Run sub_check for "jwt", then "oauth", then "rate_limit" one per turn, then conclude concisely.',
            contents: [{ role: 'user', parts: [{ text: String(c.args?.task || 'audit auth-service') }] }],
            executeCallBatch: async ({ calls: cc }: any) => {
              harness.toolCalls += cc.length;
              return {
                paused: false,
                responseParts: cc.map((sub: any) =>
                  wrapResp(sub, { ok: true, check: sub.args?.check, status: 'pass' })
                ),
              };
            },
            ...childAdapter,
          });
          parts.push(wrapResp(c, { ok: true, summary: String(childRes?.text || 'subagent completed'), earlyStopReason: childRes?.earlyStopReason || '' }));
        } else {
          parts.push(wrapResp(c, { ok: true, metric: c.args?.metric, value: '42%' }));
        }
      }
      return { paused: false, responseParts: parts };
    },
    ...adapter,
  });
  const taskSolved = Boolean(res?.completed) && (variant === 'on' ? usage.calls <= 5 : true);
  return makeMetrics(7, 'Shared Run Step Budget', '2607.01641', variant, usage, harness, performance.now() - t0, res, taskSolved);
}

const SCENARIOS: Array<{ id: number; name: string; run: (v: 'on' | 'off') => Promise<AuditRunMetrics> }> = [
  { id: 1, name: 'Cycle & Error Stagnation (2511.10650)', run: runScenario1 },
  { id: 2, name: 'Low-Gain Early Stopping (2609.33315/2606.27009)', run: runScenario2 },
  { id: 3, name: 'Termination-Lag Guard (2611.14960)', run: runScenario3 },
  { id: 4, name: 'Rollback-and-Retry Recovery (2608.02464)', run: runScenario4 },
  { id: 5, name: 'Out-of-Band Progress Grounding (2607.25152)', run: runScenario5 },
  { id: 6, name: 'Harness Overhead Dedup (2611.12122)', run: runScenario6 },
  { id: 7, name: 'Shared Run Step Budget (2607.01641)', run: runScenario7 },
];

async function main() {
  const onlyArg = process.argv.find(a => a.startsWith('--only='))?.split('=')[1];
  const selectedIds = onlyArg
    ? new Set(onlyArg.split(',').map(s => Number(s.trim())).filter(Boolean))
    : null;
  const activeScenarios = selectedIds ? SCENARIOS.filter(s => selectedIds.has(s.id)) : SCENARIOS;

  console.error(`[ROI Audit] Starting live Gemini audit (${AUDIT_MODEL}, thinking=${THINKING_LEVEL}) for ${activeScenarios.length} scenario(s)...`);
  const summaries: TechniqueRoiSummary[] = [];

  for (const sc of activeScenarios) {
    console.error(`\n[${sc.id}/7] Running ${sc.name} — OFF (baseline)...`);
    const off = await sc.run('off');
    console.error(`  OFF done: calls=${off.llmCalls} tokens=${off.totalTokens} cost=$${off.costUsd.toFixed(6)} ms=${off.wallClockMs} solved=${off.taskSolved} compacts=${off.harnessCompactCalls}`);

    console.error(`[${sc.id}/7] Running ${sc.name} — ON (treatment)...`);
    const on = await sc.run('on');
    console.error(`  ON  done: calls=${on.llmCalls} tokens=${on.totalTokens} cost=$${on.costUsd.toFixed(6)} ms=${on.wallClockMs} solved=${on.taskSolved} compacts=${on.harnessCompactCalls}`);

    const summary = computeTechniqueRoi(on, off);
    summaries.push(summary);
    console.error(`  VERDICT: ${summary.roiVerdict} — ${summary.verdictReason}`);
  }

  const portfolio = computePortfolioRoi(summaries);
  const pricing = /flash-lite/i.test(AUDIT_MODEL)
    ? { inputUsd: 0.1, outputAndThoughtUsd: 0.4 }
    : { inputUsd: 0.3, outputAndThoughtUsd: 2.5 };
  const report = {
    model: AUDIT_MODEL,
    thinkingLevel: THINKING_LEVEL || 'default',
    pricingPer1M: pricing,
    executedAt: new Date().toISOString(),
    portfolio,
    summaries,
  };

  const outPath = path.resolve(process.cwd(), `.data/roi-audit-7-${AUDIT_MODEL.replace(/[^a-z0-9._-]+/gi, '-')}.json`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
}

main().catch(err => {
  console.error('[ROI Audit] FATAL:', err?.stack || err?.message || String(err));
  process.exit(1);
});
