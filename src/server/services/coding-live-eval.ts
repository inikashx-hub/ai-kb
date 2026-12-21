/**
 * Live-Model Benchmark Harness & External Task Loader for ai-kb (P0(1)).
 *
 * Replaces deterministic reference/noop-only scoring with real end-to-end
 * multi-turn LLM runs against isolated git worktrees via `server-coding.mjs`.
 *
 * Supports:
 *  - Native ai-kb `repo` / `terminal` task JSON & JSONL files
 *  - External SWE-bench / SWE-bench Pro-style JSONL task records
 *  - External Terminal-Bench-style JSONL task records
 *  - Gemini (`@google/genai` Interactions API) and OpenAI-compatible HTTP endpoints
 *  - Fail-closed missing-key handling (never substitutes fake outputs)
 *  - Token accounting, cost/resolved, retry-loop detection, stuck-loop abort,
 *    and per-task JSONL trace logging
 */

import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import type {
  RepoTaskCase,
  RepoTaskCommitSpec,
  RepoTaskFileSpec,
  TerminalOpsCase,
  TerminalOpsCategory,
} from '../../research/workspace/coding-eval-suite.js';
import type {
  RepoAgentRunnerContext,
  RepoAgentRunnerOutput,
  TerminalOpsRunnerContext,
  TerminalOpsRunnerOutput,
} from './coding-eval-runner.js';

export type LiveEvalProviderName = 'gemini' | 'openai';

export interface LiveEvalToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  argsParseError?: string;
}

export interface LiveEvalToolResult {
  callId: string;
  name: string;
  output: string;
  ok: boolean;
}

export interface LiveEvalUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
}

export interface LiveEvalTurnResponse {
  text: string;
  toolCalls: LiveEvalToolCall[];
  usage: LiveEvalUsage;
  rawAssistantState?: unknown;
  done?: boolean;
}

export interface LiveEvalModelProvider {
  readonly name: LiveEvalProviderName | string;
  readonly model: string;
  readonly thinkingLevel?: string;
  readonly keyPoolSize?: number;
  getKeyUsageCounts?: () => number[];
  generateTurn(input: {
    systemPrompt: string;
    userPrompt: string;
    tools: readonly LiveEvalToolDeclaration[];
    history: LiveEvalConversationTurn[];
    signal?: AbortSignal;
  }): Promise<LiveEvalTurnResponse>;
}

export interface LiveEvalConversationTurn {
  role: 'assistant' | 'tool';
  response?: LiveEvalTurnResponse;
  toolResults?: LiveEvalToolResult[];
}

export interface LiveEvalToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required?: string[];
  };
}

export interface LiveEvalTraceStep {
  step: number;
  toolName: string;
  argsSummary: string;
  ok: boolean;
  isRetry: boolean;
  durationMs: number;
  errorSnippet?: string;
}

export interface LiveEvalTaskTrace {
  taskId: string;
  suite: 'repo' | 'terminal';
  provider: string;
  model: string;
  thinkingLevel?: string;
  stepsTaken: number;
  toolCalls: number;
  retryCount: number;
  duplicateFailureCount: number;
  consecutiveFailuresMax: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  costUsd: number;
  wallClockMs: number;
  completedNaturally: boolean;
  abortedReason: '' | 'max_steps' | 'stuck_loop' | 'timeout' | 'provider_error';
  finalSummary: string;
  error?: string;
  traceSteps: LiveEvalTraceStep[];
}

export interface LiveEvalSummaryMetrics {
  taskCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedInputTokens: number;
  meanInputTokensPerTask: number;
  meanOutputTokensPerTask: number;
  meanStepsPerTask: number;
  meanRetriesPerTask: number;
  totalRetries: number;
  stuckLoopCount: number;
  timeoutCount: number;
  providerErrorCount: number;
  totalCostUsd: number;
  totalWallClockMs: number;
}

export interface LiveEvalLoopOptions {
  maxSteps?: number;
  maxConsecutiveFailures?: number;
  taskTimeoutMs?: number;
  systemPrompt?: string;
  pricingOverride?: { inputPer1M: number; outputPer1M: number };
  analyzeDra?: (patch: string) => { flaggedHunks: number; churnRatio: number; summary: string } | null;
}

export interface LoadedExternalTasks {
  repoCases: RepoTaskCase[];
  terminalCases: TerminalOpsCase[];
  sourceFormat: 'native' | 'swebench' | 'terminal_bench' | 'mixed';
  sourcePath: string;
}

export interface CodingManagerSubset {
  readFile(args: Record<string, unknown>): Record<string, unknown>;
  editFile(args: Record<string, unknown>): Record<string, unknown>;
  writeFile(args: Record<string, unknown>): Record<string, unknown>;
  applyPatch(args: Record<string, unknown>): Record<string, unknown>;
  listFiles(args: Record<string, unknown>): Record<string, unknown>;
  grepFiles(args: Record<string, unknown>): Record<string, unknown>;
  execInSession(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  getDiff(args: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export const DEFAULT_GEMINI_EVAL_MODEL = 'gemini-helium';
export const DEFAULT_OPENAI_EVAL_MODEL = 'gpt-4.1';
export const DEFAULT_LIVE_MAX_STEPS = 25;
export const DEFAULT_MAX_CONSECUTIVE_FAILURES = 4;
export const DEFAULT_TASK_TIMEOUT_MS = 180_000;

const DEFAULT_MODEL_PRICING_PER_1M: ReadonlyArray<{
  match: RegExp;
  inputPer1M: number;
  outputPer1M: number;
}> = [
  { match: /flash-lite/i, inputPer1M: 0.1, outputPer1M: 0.4 },
  { match: /gemini-4-hydrogen|hydrogen/i, inputPer1M: 1.25, outputPer1M: 10.0 },
  { match: /gemini-helium|flash/i, inputPer1M: 0.3, outputPer1M: 2.5 },
  { match: /gemini-4-carbon|opus/i, inputPer1M: 15.0, outputPer1M: 75.0 },
  { match: /gemini-4-neon|gemini-4-argon|sonnet/i, inputPer1M: 3.0, outputPer1M: 15.0 },
  { match: /gpt-4\.1-mini|gpt-4o-mini/i, inputPer1M: 0.4, outputPer1M: 1.6 },
  { match: /gpt-4\.1|gpt-4o|gpt-5|gpt-6/i, inputPer1M: 2.5, outputPer1M: 10.0 },
  { match: /codex|o3|o4/i, inputPer1M: 2.0, outputPer1M: 8.0 },
];

export const LIVE_EVAL_SYSTEM_PROMPT = [
  'You are an autonomous software engineering agent operating inside an isolated git worktree.',
  'Complete the requested task with minimal, clean, correct changes.',
  'Workflow:',
  '1. Inspect the repository using glob, grep, and read_file before editing.',
  '2. Apply targeted edits using edit_file, apply_patch, or write_file.',
  '3. Verify your fix by running relevant tests/checks via exec.',
  '4. Inspect diff to ensure no unintended residue, stray files, or broken syntax remain.',
  '5. When complete and verified, stop calling tools and respond with a concise summary of the change.',
  'Never fabricate tool outputs. If a command or edit fails, inspect the error and adapt.',
].join('\n');

const RAW_LIVE_EVAL_TOOL_DECLARATIONS: LiveEvalToolDeclaration[] = [
  {
    name: 'read_file',
    description: 'Read a file from the worktree with optional 1-indexed line range.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path inside the worktree.' },
        startLine: { type: 'integer', description: 'Optional 1-indexed start line.' },
        endLine: { type: 'integer', description: 'Optional 1-indexed end line.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'edit_file',
    description: 'Apply an exact string replacement inside an existing file in the worktree.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path inside the worktree.' },
        oldText: { type: 'string', description: 'Exact existing snippet to replace.' },
        newText: { type: 'string', description: 'Replacement snippet.' },
        replaceAll: { type: 'boolean', description: 'Replace all matches instead of requiring a unique match.' },
      },
      required: ['path', 'oldText', 'newText'],
    },
  },
  {
    name: 'write_file',
    description: 'Create or overwrite a file inside the worktree.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path inside the worktree.' },
        content: { type: 'string', description: 'Full file contents to write.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'apply_patch',
    description: 'Apply a unified diff patch across one or more files in the worktree.',
    parameters: {
      type: 'object',
      properties: {
        patch: { type: 'string', description: 'Unified diff patch text.' },
      },
      required: ['patch'],
    },
  },
  {
    name: 'glob',
    description: 'List files in the worktree matching an optional glob pattern.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Glob pattern such as **/*.js or src/**/*.ts.' },
        dirPath: { type: 'string', description: 'Optional subdirectory to search.' },
      },
    },
  },
  {
    name: 'grep',
    description: 'Search files in the worktree with a regular expression pattern.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Regex pattern to match.' },
        glob: { type: 'string', description: 'Optional glob filter for files.' },
        caseInsensitive: { type: 'boolean', description: 'Case-insensitive regex search.' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'exec',
    description: 'Execute a command inside the worktree (e.g., node, npm, pytest, git).',
    parameters: {
      type: 'object',
      properties: {
        commandLine: { type: 'string', description: 'Command line to run inside the worktree.' },
      },
      required: ['commandLine'],
    },
  },
  {
    name: 'diff',
    description: 'Return the current unified git diff of changes in the worktree.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

export const LIVE_EVAL_TOOL_DECLARATIONS: readonly LiveEvalToolDeclaration[] = Object.freeze(
  RAW_LIVE_EVAL_TOOL_DECLARATIONS
);

function round6(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1_000_000) / 1_000_000;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function estimateModelCostUsd(
  model: string,
  usage: LiveEvalUsage,
  override?: { inputPer1M: number; outputPer1M: number }
): number {
  const inputTokens = Math.max(0, Number(usage.inputTokens) || 0);
  const outputTokens = Math.max(0, Number(usage.outputTokens) || 0);
  const cachedInputTokens = Math.min(inputTokens, Math.max(0, Number(usage.cachedInputTokens) || 0));
  const pricing =
    override ??
    DEFAULT_MODEL_PRICING_PER_1M.find(entry => entry.match.test(model)) ?? {
      inputPer1M: 1.0,
      outputPer1M: 4.0,
    };
  const billableInput = inputTokens - cachedInputTokens + cachedInputTokens * 0.25;
  const cost =
    (billableInput / 1_000_000) * pricing.inputPer1M +
    (outputTokens / 1_000_000) * pricing.outputPer1M;
  return round6(cost);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asFileSpecs(value: unknown, label: string): RepoTaskFileSpec[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array of { path, content } objects.`);
  }
  return value.map((item, idx) => {
    const rec = asRecord(item);
    if (!rec || typeof rec.path !== 'string' || !rec.path.trim() || typeof rec.content !== 'string') {
      throw new Error(`${label}[${idx}] must have non-empty string "path" and string "content".`);
    }
    return { path: rec.path.trim(), content: rec.content };
  });
}

function asCommitHistory(value: unknown, label: string): RepoTaskCommitSpec[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array of { message, files } commit objects.`);
  }
  if (value.length === 0) return undefined;
  return value.map((item, idx) => {
    const rec = asRecord(item);
    if (!rec || typeof rec.message !== 'string' || !rec.message.trim()) {
      throw new Error(`${label}[${idx}] must have non-empty string "message".`);
    }
    const files = asFileSpecs(rec.files, `${label}[${idx}].files`);
    const deletePaths = toStringArray(rec.deletePaths ?? rec.delete_paths);
    const authorDate =
      typeof rec.authorDate === 'string' && rec.authorDate.trim()
        ? rec.authorDate.trim()
        : typeof rec.author_date === 'string' && rec.author_date.trim()
          ? rec.author_date.trim()
          : undefined;
    return {
      message: rec.message.trim(),
      files,
      ...(deletePaths.length > 0 ? { deletePaths } : {}),
      ...(authorDate ? { authorDate } : {}),
    };
  });
}

function normalizeRepoCategory(raw: unknown): RepoTaskCase['category'] {
  const s = String(raw || 'logic_bug').toLowerCase();
  if (
    s === 'logic_bug' ||
    s === 'async_race' ||
    s === 'numeric_precision' ||
    s === 'security_guard' ||
    s === 'retry_policy'
  ) {
    return s;
  }
  return 'logic_bug';
}

function normalizeDifficulty(raw: unknown): 'easy' | 'medium' | 'hard' {
  const s = String(raw || 'medium').toLowerCase();
  if (s === 'easy' || s === 'medium' || s === 'hard') return s;
  return 'medium';
}

function normalizeTerminalCategory(raw: unknown): TerminalOpsCategory {
  const s = String(raw || 'broken_build_recovery').toLowerCase();
  if (
    s === 'broken_build_recovery' ||
    s === 'missing_export_wiring' ||
    s === 'git_merge_conflict' ||
    s === 'stale_lock_cleanup' ||
    s === 'env_misconfig_repair'
  ) {
    return s;
  }
  return 'broken_build_recovery';
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(item => String(item ?? '').trim()).filter(Boolean);
    } catch {
      return [value.trim()];
    }
  }
  return [];
}

/**
 * Parse a single external benchmark record from native ai-kb format,
 * SWE-bench / SWE-bench Pro JSONL format, or Terminal-Bench JSONL format.
 */
export function parseExternalTaskRecord(
  raw: unknown,
  rowLabel = 'row'
): { kind: 'repo'; task: RepoTaskCase; format: 'native' | 'swebench' } | { kind: 'terminal'; task: TerminalOpsCase; format: 'native' | 'terminal_bench' } {
  const rec = asRecord(raw);
  if (!rec) {
    throw new Error(`${rowLabel}: expected a JSON object.`);
  }

  // 1. SWE-bench / SWE-bench Pro-style record (`instance_id` + `problem_statement`)
  if (typeof rec.instance_id === 'string' && typeof rec.problem_statement === 'string') {
    const id = rec.instance_id.trim();
    const prompt = rec.problem_statement.trim();
    if (!id || !prompt) {
      throw new Error(`${rowLabel}: SWE-bench record requires non-empty instance_id and problem_statement.`);
    }
    const failToPass = toStringArray(rec.FAIL_TO_PASS);
    const testCommand =
      typeof rec.test_command === 'string' && rec.test_command.trim()
        ? rec.test_command.trim()
        : failToPass.length > 0
          ? `node --test ${failToPass.join(' ')}`
          : '';
    if (!testCommand) {
      throw new Error(`${rowLabel} (${id}): SWE-bench record requires "test_command" or "FAIL_TO_PASS".`);
    }
    const filesRaw = rec.initialFiles ?? rec.files;
    if (!Array.isArray(filesRaw) || filesRaw.length === 0) {
      throw new Error(
        `${rowLabel} (${id}): SWE-bench record requires non-empty "files" or "initialFiles" array for self-contained execution.`
      );
    }
    const initialFiles = asFileSpecs(filesRaw, `${rowLabel}.files`);
    const targetFiles = toStringArray(rec.targetFiles).length > 0
      ? toStringArray(rec.targetFiles)
      : initialFiles.map(f => f.path).slice(0, 5);
    const referenceFiles = Array.isArray(rec.referenceFiles) && rec.referenceFiles.length > 0
      ? asFileSpecs(rec.referenceFiles, `${rowLabel}.referenceFiles`)
      : initialFiles;
    const optimalPatchLines = Math.max(1, Math.floor(Number(rec.optimalPatchLines ?? rec.optimal_patch_lines) || 10));
    const commitHistory = asCommitHistory(rec.commitHistory ?? rec.commit_history, `${rowLabel}.commitHistory`);
    return {
      kind: 'repo',
      format: 'swebench',
      task: {
        id,
        title: typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : id,
        category: normalizeRepoCategory(rec.category),
        difficulty: normalizeDifficulty(rec.difficulty),
        prompt,
        targetFiles,
        initialFiles,
        ...(commitHistory ? { commitHistory } : {}),
        testCommand,
        syntaxCheckFiles: toStringArray(rec.syntaxCheckFiles),
        referenceFiles,
        optimalPatchLines,
        expectedModelTier:
          rec.expectedModelTier === 'flash_lite' || rec.expectedModelTier === 'flash' || rec.expectedModelTier === 'frontier'
            ? rec.expectedModelTier
            : undefined,
      },
    };
  }

  // 2. Terminal-Bench-style external record (`task_id` or `verify_command` / `verifyCommand`)
  const explicitSuite = String(rec.suite || rec.kind || '').toLowerCase();
  if (
    explicitSuite === 'terminal' ||
    explicitSuite === 'terminal_ops' ||
    typeof rec.verifyCommand === 'string' ||
    typeof rec.verify_command === 'string'
  ) {
    const isNative = typeof rec.id === 'string' && typeof rec.verifyCommand === 'string';
    const id = String(rec.id ?? rec.task_id ?? '').trim();
    const prompt = String(rec.prompt ?? rec.instruction ?? '').trim();
    const verifyCommand = String(rec.verifyCommand ?? rec.verify_command ?? '').trim();
    if (!id || !prompt || !verifyCommand) {
      throw new Error(`${rowLabel}: terminal task requires non-empty id/task_id, prompt/instruction, and verifyCommand/verify_command.`);
    }
    const setupRaw = rec.setupFiles ?? rec.files;
    if (!Array.isArray(setupRaw) || setupRaw.length === 0) {
      throw new Error(`${rowLabel} (${id}): terminal task requires non-empty setupFiles or files array.`);
    }
    const setupFiles = asFileSpecs(setupRaw, `${rowLabel}.setupFiles`);
    const referenceFiles = Array.isArray(rec.referenceFiles) && rec.referenceFiles.length > 0
      ? asFileSpecs(rec.referenceFiles, `${rowLabel}.referenceFiles`)
      : setupFiles;
    const optimalSteps = Math.max(1, Math.floor(Number(rec.optimalSteps ?? rec.optimal_steps) || 3));
    return {
      kind: 'terminal',
      format: isNative ? 'native' : 'terminal_bench',
      task: {
        id,
        title: typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : id,
        category: normalizeTerminalCategory(rec.category),
        difficulty: normalizeDifficulty(rec.difficulty),
        prompt,
        optimalSteps,
        setupFiles,
        faultSetupNote: String(rec.faultSetupNote ?? rec.fault_note ?? '').trim(),
        verifyCommand,
        requireCleanGitStatus: Boolean(rec.requireCleanGitStatus ?? rec.require_clean_git_status),
        referenceFiles,
        referenceDeletePaths: toStringArray(rec.referenceDeletePaths),
        referenceSteps: Math.max(1, Math.floor(Number(rec.referenceSteps ?? optimalSteps) || optimalSteps)),
      },
    };
  }

  // 3. Native ai-kb repo task record
  const id = String(rec.id ?? '').trim();
  const prompt = String(rec.prompt ?? '').trim();
  const testCommand = String(rec.testCommand ?? '').trim();
  if (!id || !prompt || !testCommand) {
    throw new Error(
      `${rowLabel}: unrecognized task schema (expected SWE-bench instance_id+problem_statement, Terminal-Bench verify_command, or native id+prompt+testCommand).`
    );
  }
  const initialFiles = asFileSpecs(rec.initialFiles, `${rowLabel}.initialFiles`);
  const referenceFiles = Array.isArray(rec.referenceFiles) && rec.referenceFiles.length > 0
    ? asFileSpecs(rec.referenceFiles, `${rowLabel}.referenceFiles`)
    : initialFiles;
  const commitHistory = asCommitHistory(rec.commitHistory ?? rec.commit_history, `${rowLabel}.commitHistory`);
  return {
    kind: 'repo',
    format: 'native',
    task: {
      id,
      title: typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : id,
      category: normalizeRepoCategory(rec.category),
      difficulty: normalizeDifficulty(rec.difficulty),
      prompt,
      targetFiles: toStringArray(rec.targetFiles),
      initialFiles,
      ...(commitHistory ? { commitHistory } : {}),
      testCommand,
      syntaxCheckFiles: toStringArray(rec.syntaxCheckFiles),
      referenceFiles,
      optimalPatchLines: Math.max(1, Math.floor(Number(rec.optimalPatchLines) || 10)),
      expectedModelTier:
        rec.expectedModelTier === 'flash_lite' || rec.expectedModelTier === 'flash' || rec.expectedModelTier === 'frontier'
          ? rec.expectedModelTier
          : undefined,
    },
  };
}

export function loadExternalEvalTasks(filePath: string, opts: { limit?: number } = {}): LoadedExternalTasks {
  const absPath = path.resolve(filePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`External tasks file not found: ${absPath}`);
  }
  const rawText = fs.readFileSync(absPath, 'utf8').trim();
  if (!rawText) {
    throw new Error(`External tasks file is empty: ${absPath}`);
  }

  const isJsonl = absPath.toLowerCase().endsWith('.jsonl') || absPath.toLowerCase().endsWith('.ndjson');
  const rawRecords: Array<{ rowLabel: string; value: unknown }> = [];

  if (isJsonl) {
    const lines = rawText.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        rawRecords.push({ rowLabel: `line ${i + 1}`, value: JSON.parse(line) });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Invalid JSON on line ${i + 1} of ${absPath}: ${msg}`);
      }
    }
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid JSON in ${absPath}: ${msg}`);
    }
    if (Array.isArray(parsed)) {
      parsed.forEach((value, idx) => rawRecords.push({ rowLabel: `item[${idx}]`, value }));
    } else {
      const obj = asRecord(parsed);
      if (!obj) throw new Error(`Expected JSON array or { repoCases, terminalCases } object in ${absPath}`);
      if (Array.isArray(obj.repoCases)) {
        obj.repoCases.forEach((value, idx) => rawRecords.push({ rowLabel: `repoCases[${idx}]`, value }));
      }
      if (Array.isArray(obj.terminalCases)) {
        obj.terminalCases.forEach((value, idx) => rawRecords.push({ rowLabel: `terminalCases[${idx}]`, value: { ...asRecord(value), suite: 'terminal' } }));
      }
      if (!Array.isArray(obj.repoCases) && !Array.isArray(obj.terminalCases)) {
        rawRecords.push({ rowLabel: 'root', value: parsed });
      }
    }
  }

  const repoCases: RepoTaskCase[] = [];
  const terminalCases: TerminalOpsCase[] = [];
  const formatsSeen = new Set<'native' | 'swebench' | 'terminal_bench'>();
  const limit = opts.limit && opts.limit > 0 ? Math.floor(opts.limit) : Infinity;

  for (const item of rawRecords) {
    if (repoCases.length + terminalCases.length >= limit) break;
    const parsed = parseExternalTaskRecord(item.value, item.rowLabel);
    formatsSeen.add(parsed.format);
    if (parsed.kind === 'repo') {
      repoCases.push(parsed.task);
    } else {
      terminalCases.push(parsed.task);
    }
  }

  if (repoCases.length === 0 && terminalCases.length === 0) {
    throw new Error(`No valid benchmark tasks found in ${absPath}`);
  }

  const sourceFormat: LoadedExternalTasks['sourceFormat'] =
    formatsSeen.size === 1 ? Array.from(formatsSeen)[0] : 'mixed';

  return {
    repoCases,
    terminalCases,
    sourceFormat,
    sourcePath: absPath,
  };
}

function truncateToolOutput(payload: unknown, maxChars = 16_000): string {
  let str: string;
  try {
    str = typeof payload === 'string' ? payload : JSON.stringify(payload);
  } catch (err) {
    str = err instanceof Error ? err.message : String(payload ?? '');
  }
  if (str.length <= maxChars) return str;
  return `${str.slice(0, maxChars)}\n... [truncated ${str.length - maxChars} chars]`;
}

function summarizeArgs(args: Record<string, unknown>): string {
  const compact = truncateToolOutput(args, 240);
  return compact.replace(/\s+/g, ' ').trim();
}

function splitCommandLine(commandLine: string): { command: string; args: string[] } {
  const trimmed = commandLine.trim();
  if (!trimmed) return { command: '', args: [] };
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | '' = '';
  let escape = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escape = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && !quote) {
      quote = ch;
      continue;
    }
    if (ch === quote) {
      quote = '';
      continue;
    }
    if (/\s/.test(ch) && !quote) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return { command: tokens[0] || '', args: tokens.slice(1) };
}

export async function executeLiveEvalTool(
  mgr: CodingManagerSubset,
  workspaceId: string,
  sessionId: string,
  call: LiveEvalToolCall,
  toolOpts?: { analyzeDra?: (patch: string) => { flaggedHunks: number; churnRatio: number; summary: string } | null }
): Promise<LiveEvalToolResult> {
  const args = call.args || {};
  try {
    if (call.name === 'read_file') {
      const res = mgr.readFile({
        workspaceId,
        sessionId,
        path: String(args.path ?? ''),
        startLine: args.startLine !== undefined ? Number(args.startLine) : 1,
        endLine: args.endLine !== undefined ? Number(args.endLine) : Infinity,
      });
      return {
        callId: call.id,
        name: call.name,
        ok: Boolean(res.ok),
        output: truncateToolOutput(res.ok ? res.numberedContent ?? res.content ?? '' : res.error ?? res),
      };
    }
    if (call.name === 'edit_file') {
      const res = mgr.editFile({
        workspaceId,
        sessionId,
        path: String(args.path ?? ''),
        oldText: String(args.oldText ?? ''),
        newText: String(args.newText ?? ''),
        replaceAll: Boolean(args.replaceAll),
      });
      return {
        callId: call.id,
        name: call.name,
        ok: Boolean(res.ok),
        output: truncateToolOutput(res.ok ? { ok: true, path: res.path, replacements: res.replacements, diff: res.diff } : { ok: false, error: res.error }),
      };
    }
    if (call.name === 'write_file') {
      const res = mgr.writeFile({
        workspaceId,
        sessionId,
        path: String(args.path ?? ''),
        content: String(args.content ?? ''),
      });
      return {
        callId: call.id,
        name: call.name,
        ok: Boolean(res.ok),
        output: truncateToolOutput(res.ok ? { ok: true, path: res.path, lines: res.lines, created: res.created } : { ok: false, error: res.error }),
      };
    }
    if (call.name === 'apply_patch') {
      const res = mgr.applyPatch({
        workspaceId,
        sessionId,
        patch: String(args.patch ?? ''),
      });
      return {
        callId: call.id,
        name: call.name,
        ok: Boolean(res.ok),
        output: truncateToolOutput(res),
      };
    }
    if (call.name === 'glob') {
      const res = mgr.listFiles({
        workspaceId,
        sessionId,
        dirPath: String(args.dirPath ?? ''),
        pattern: String(args.pattern ?? '**/*'),
        maxResults: 200,
      });
      return {
        callId: call.id,
        name: call.name,
        ok: Boolean(res.ok),
        output: truncateToolOutput(res),
      };
    }
    if (call.name === 'grep') {
      const res = mgr.grepFiles({
        workspaceId,
        sessionId,
        pattern: String(args.pattern ?? ''),
        glob: String(args.glob ?? '**/*'),
        caseInsensitive: Boolean(args.caseInsensitive),
        maxResults: 60,
        includeSnippets: true,
      });
      return {
        callId: call.id,
        name: call.name,
        ok: Boolean(res.ok),
        output: truncateToolOutput(res),
      };
    }
    if (call.name === 'exec') {
      const commandLine = String(args.commandLine ?? '').trim();
      const parsed = splitCommandLine(commandLine);
      const res = await mgr.execInSession({
        workspaceId,
        sessionId,
        command: parsed.command,
        args: parsed.args,
        commandLine,
        timeoutMs: 30_000,
        approved: true,
      });
      const exitCode = typeof res.exitCode === 'number' ? res.exitCode : res.ok ? 0 : 1;
      return {
        callId: call.id,
        name: call.name,
        ok: Boolean(res.ok && exitCode === 0),
        output: truncateToolOutput({
          ok: Boolean(res.ok),
          exitCode,
          stdout: res.stdout ?? '',
          stderr: res.stderr ?? '',
          error: res.error ?? undefined,
        }),
      };
    }
    if (call.name === 'diff') {
      const res = await mgr.getDiff({ workspaceId, sessionId });
      const patch = res.ok ? String(res.patch ?? '') : '';
      let output: unknown = res.ok ? patch : res.error ?? res;
      if (res.ok && patch && typeof toolOpts?.analyzeDra === 'function') {
        const dra = toolOpts.analyzeDra(patch);
        if (dra) {
          output = `${patch}\n\n[DRA Residue Analysis] flaggedHunks=${dra.flaggedHunks} churnRatio=${dra.churnRatio} ${dra.summary}`;
        }
      }
      return {
        callId: call.id,
        name: call.name,
        ok: Boolean(res.ok),
        output: truncateToolOutput(output),
      };
    }
    return {
      callId: call.id,
      name: call.name,
      ok: false,
      output: JSON.stringify({ ok: false, error: `Unknown tool: ${call.name}` }),
    };
  } catch (err) {
    return {
      callId: call.id,
      name: call.name,
      ok: false,
      output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    };
  }
}

export async function runLiveCodingAgent(input: {
  taskId: string;
  suite: 'repo' | 'terminal';
  userPrompt: string;
  provider: LiveEvalModelProvider;
  codingManager: CodingManagerSubset;
  workspaceId: string;
  sessionId: string;
  options?: LiveEvalLoopOptions;
}): Promise<LiveEvalTaskTrace> {
  const maxSteps = Math.max(1, Math.min(100, Math.floor(Number(input.options?.maxSteps) || DEFAULT_LIVE_MAX_STEPS)));
  const maxConsecutiveFailures = Math.max(
    1,
    Math.min(20, Math.floor(Number(input.options?.maxConsecutiveFailures) || DEFAULT_MAX_CONSECUTIVE_FAILURES))
  );
  const taskTimeoutMs = Math.max(1_000, Math.floor(Number(input.options?.taskTimeoutMs) || DEFAULT_TASK_TIMEOUT_MS));
  const systemPrompt = input.options?.systemPrompt || LIVE_EVAL_SYSTEM_PROMPT;

  const startedAt = Date.now();
  const history: LiveEvalConversationTurn[] = [];
  const traceSteps: LiveEvalTraceStep[] = [];
  const seenCallSignatures = new Map<string, number>();
  const failedCallSignatures = new Set<string>();

  let inputTokens = 0;
  let outputTokens = 0;
  let cachedInputTokens = 0;
  let toolCallsCount = 0;
  let retryCount = 0;
  let duplicateFailureCount = 0;
  let consecutiveFailures = 0;
  let consecutiveFailuresMax = 0;
  let stepsTaken = 0;
  let completedNaturally = false;
  let abortedReason: LiveEvalTaskTrace['abortedReason'] = '';
  let finalSummary = '';
  let errorMsg = '';

  const abortController = new AbortController();
  const timeoutHandle = setTimeout(() => abortController.abort(), taskTimeoutMs);

  try {
    for (let step = 1; step <= maxSteps; step += 1) {
      if (Date.now() - startedAt >= taskTimeoutMs || abortController.signal.aborted) {
        abortedReason = 'timeout';
        errorMsg = `Task timed out after ${taskTimeoutMs}ms`;
        break;
      }

      stepsTaken = step;
      let response: LiveEvalTurnResponse;
      try {
        response = await input.provider.generateTurn({
          systemPrompt,
          userPrompt: input.userPrompt,
          tools: LIVE_EVAL_TOOL_DECLARATIONS,
          history,
          signal: abortController.signal,
        });
      } catch (err) {
        if (abortController.signal.aborted) {
          abortedReason = 'timeout';
          errorMsg = `Task timed out after ${taskTimeoutMs}ms`;
        } else {
          abortedReason = 'provider_error';
          errorMsg = err instanceof Error ? err.message : String(err);
        }
        break;
      }

      inputTokens += Math.max(0, Number(response.usage?.inputTokens) || 0);
      outputTokens += Math.max(0, Number(response.usage?.outputTokens) || 0);
      cachedInputTokens += Math.max(0, Number(response.usage?.cachedInputTokens) || 0);

      history.push({ role: 'assistant', response });

      if (response.done || response.toolCalls.length === 0) {
        completedNaturally = true;
        finalSummary = String(response.text || '').trim().slice(0, 600);
        break;
      }

      const results: LiveEvalToolResult[] = [];
      let hitStuckLoop = false;

      for (const call of response.toolCalls) {
        toolCallsCount += 1;
        const signature = `${call.name}:${JSON.stringify(call.args || {})}`;
        const prevSeen = seenCallSignatures.get(signature) ?? 0;
        const isRetry = prevSeen > 0 || failedCallSignatures.has(signature);
        if (isRetry) retryCount += 1;
        seenCallSignatures.set(signature, prevSeen + 1);

        const toolStarted = Date.now();
        const result: LiveEvalToolResult = call.argsParseError
          ? {
              callId: call.id,
              name: call.name,
              ok: false,
              output: JSON.stringify({
                ok: false,
                error: `Malformed JSON arguments for tool "${call.name}": ${call.argsParseError}`,
              }),
            }
          : await executeLiveEvalTool(
              input.codingManager,
              input.workspaceId,
              input.sessionId,
              call,
              { analyzeDra: input.options?.analyzeDra }
            );
        const toolMs = Date.now() - toolStarted;
        results.push(result);

        if (result.ok) {
          consecutiveFailures = 0;
        } else {
          consecutiveFailures += 1;
          consecutiveFailuresMax = Math.max(consecutiveFailuresMax, consecutiveFailures);
          if (failedCallSignatures.has(signature)) {
            duplicateFailureCount += 1;
          }
          failedCallSignatures.add(signature);
        }

        traceSteps.push({
          step,
          toolName: call.name,
          argsSummary: summarizeArgs(call.args || {}),
          ok: result.ok,
          isRetry,
          durationMs: toolMs,
          ...(result.ok ? {} : { errorSnippet: result.output.slice(0, 200) }),
        });

        if (consecutiveFailures >= maxConsecutiveFailures) {
          hitStuckLoop = true;
          errorMsg = `Aborted after ${consecutiveFailures} consecutive tool failures (duplicateFailures=${duplicateFailureCount})`;
          break;
        }
      }

      history.push({ role: 'tool', toolResults: results });

      if (hitStuckLoop) {
        abortedReason = 'stuck_loop';
        break;
      }
      if (step === maxSteps) {
        abortedReason = 'max_steps';
        errorMsg = `Reached maxSteps (${maxSteps}) without finishing.`;
      }
    }
  } finally {
    clearTimeout(timeoutHandle);
  }

  const wallClockMs = Date.now() - startedAt;
  const costUsd = estimateModelCostUsd(
    input.provider.model,
    { inputTokens, outputTokens, cachedInputTokens },
    input.options?.pricingOverride
  );

  return {
    taskId: input.taskId,
    suite: input.suite,
    provider: input.provider.name,
    model: input.provider.model,
    ...(input.provider.thinkingLevel ? { thinkingLevel: input.provider.thinkingLevel } : {}),
    stepsTaken,
    toolCalls: toolCallsCount,
    retryCount,
    duplicateFailureCount,
    consecutiveFailuresMax,
    inputTokens,
    outputTokens,
    cachedInputTokens,
    costUsd,
    wallClockMs,
    completedNaturally,
    abortedReason,
    finalSummary,
    ...(errorMsg ? { error: errorMsg } : {}),
    traceSteps,
  };
}

export function computeLiveEvalSummaryMetrics(traces: readonly LiveEvalTaskTrace[]): LiveEvalSummaryMetrics {
  const n = traces.length;
  if (n === 0) {
    return {
      taskCount: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCachedInputTokens: 0,
      meanInputTokensPerTask: 0,
      meanOutputTokensPerTask: 0,
      meanStepsPerTask: 0,
      meanRetriesPerTask: 0,
      totalRetries: 0,
      stuckLoopCount: 0,
      timeoutCount: 0,
      providerErrorCount: 0,
      totalCostUsd: 0,
      totalWallClockMs: 0,
    };
  }
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedInputTokens = 0;
  let totalSteps = 0;
  let totalRetries = 0;
  let stuckLoopCount = 0;
  let timeoutCount = 0;
  let providerErrorCount = 0;
  let totalCostUsd = 0;
  let totalWallClockMs = 0;

  for (const t of traces) {
    totalInputTokens += t.inputTokens;
    totalOutputTokens += t.outputTokens;
    totalCachedInputTokens += t.cachedInputTokens;
    totalSteps += t.stepsTaken;
    totalRetries += t.retryCount;
    if (t.abortedReason === 'stuck_loop') stuckLoopCount += 1;
    if (t.abortedReason === 'timeout') timeoutCount += 1;
    if (t.abortedReason === 'provider_error') providerErrorCount += 1;
    totalCostUsd += t.costUsd;
    totalWallClockMs += t.wallClockMs;
  }

  return {
    taskCount: n,
    totalInputTokens,
    totalOutputTokens,
    totalCachedInputTokens,
    meanInputTokensPerTask: round2(totalInputTokens / n),
    meanOutputTokensPerTask: round2(totalOutputTokens / n),
    meanStepsPerTask: round2(totalSteps / n),
    meanRetriesPerTask: round2(totalRetries / n),
    totalRetries,
    stuckLoopCount,
    timeoutCount,
    providerErrorCount,
    totalCostUsd: round6(totalCostUsd),
    totalWallClockMs,
  };
}

export function serializeLiveEvalTracesJsonl(traces: readonly LiveEvalTaskTrace[]): string {
  return traces.map(t => JSON.stringify(t)).join('\n') + (traces.length > 0 ? '\n' : '');
}

export function createLiveRepoAgentRunner(
  provider: LiveEvalModelProvider,
  opts: LiveEvalLoopOptions & { traces?: LiveEvalTaskTrace[] } = {}
): (ctx: RepoAgentRunnerContext) => Promise<RepoAgentRunnerOutput> {
  return async (ctx: RepoAgentRunnerContext): Promise<RepoAgentRunnerOutput> => {
    const uc = ctx.ultracodeCandidate;
    const ucBlock = uc
      ? [
          `\nUltracode Candidate Strategy (${uc.strategyLabel || uc.strategy || uc.candidateId}):`,
          uc.approachHint ? `Approach: ${uc.approachHint}` : '',
          uc.focusFiles.length > 0 ? `Prioritize inspecting: ${uc.focusFiles.join(', ')}` : '',
          uc.pdrPrompt ? `\nRefinement Guidance:\n${uc.pdrPrompt}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : '';
    const prompt = [
      `Task: ${ctx.task.title}`,
      `ID: ${ctx.task.id}`,
      '',
      ctx.task.prompt,
      '',
      `Verification command: ${ctx.task.testCommand}`,
      ctx.task.targetFiles.length > 0 ? `Hinted target files: ${ctx.task.targetFiles.join(', ')}` : '',
      ucBlock,
      ctx.stratumPromptContext ? `\nRepository memory context (Stratum):\n${ctx.stratumPromptContext}` : '',
      ctx.assaySummary ? `\nVerification cache context (Assay):\n${ctx.assaySummary}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const trace = await runLiveCodingAgent({
      taskId: ctx.task.id,
      suite: 'repo',
      userPrompt: prompt,
      provider,
      codingManager: ctx.codingManager as CodingManagerSubset,
      workspaceId: ctx.workspaceId,
      sessionId: ctx.sessionId,
      options: {
        ...opts,
        analyzeDra: ctx.analyzeDra ?? opts.analyzeDra,
      },
    });
    if (Array.isArray(opts.traces)) {
      opts.traces.push(trace);
    }
    return {
      cost: {
        inputTokens: trace.inputTokens,
        outputTokens: trace.outputTokens,
        modelTier: provider.model,
        costUsd: trace.costUsd,
      },
      note: trace.abortedReason || trace.finalSummary,
      traceSteps: trace.traceSteps.map(s => ({
        round: Math.max(0, s.step - 1),
        toolName: s.toolName,
        argsSummary: s.argsSummary,
        ok: s.ok,
        durationMs: s.durationMs,
        model: provider.model,
        ...(s.errorSnippet ? { error: s.errorSnippet } : {}),
      })),
    };
  };
}

export function createLiveBlindVerifier(
  provider: LiveEvalModelProvider,
  usageSink?: { calls: number; inputTokens: number; outputTokens: number; costUsd: number }
): (input: { role: string; prompt: string }) => Promise<string> {
  return async ({ role, prompt }) => {
    const res = await provider.generateTurn({
      systemPrompt: `You are an independent blind code verifier (${role}). Respond strictly in the JSON format requested by the prompt.`,
      userPrompt: prompt,
      tools: [],
      history: [],
    });
    if (usageSink) {
      usageSink.calls += 1;
      usageSink.inputTokens += res.usage.inputTokens;
      usageSink.outputTokens += res.usage.outputTokens;
      usageSink.costUsd = round6(usageSink.costUsd + estimateModelCostUsd(provider.model, res.usage));
    }
    return res.text || '{}';
  };
}

export function createLiveTerminalOpsRunner(
  provider: LiveEvalModelProvider,
  opts: LiveEvalLoopOptions & { traces?: LiveEvalTaskTrace[] } = {}
): (ctx: TerminalOpsRunnerContext) => Promise<TerminalOpsRunnerOutput> {
  return async (ctx: TerminalOpsRunnerContext): Promise<TerminalOpsRunnerOutput> => {
    const prompt = [
      `Terminal/Ops Recovery Task: ${ctx.testCase.title}`,
      `ID: ${ctx.testCase.id}`,
      '',
      ctx.testCase.prompt,
      '',
      `Verification command: ${ctx.testCase.verifyCommand}`,
      ctx.testCase.requireCleanGitStatus ? 'Requirement: git status must be clean after your fix.' : '',
      ctx.stratumPromptContext ? `\nRepository memory context (Stratum):\n${ctx.stratumPromptContext}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const trace = await runLiveCodingAgent({
      taskId: ctx.testCase.id,
      suite: 'terminal',
      userPrompt: prompt,
      provider,
      codingManager: ctx.codingManager as CodingManagerSubset,
      workspaceId: ctx.workspaceId,
      sessionId: ctx.sessionId,
      options: opts,
    });
    if (Array.isArray(opts.traces)) {
      opts.traces.push(trace);
    }
    return {
      stepsTaken: Math.max(1, trace.stepsTaken),
      recoveredOnFirstAttempt: trace.completedNaturally && trace.retryCount === 0,
      note: trace.abortedReason || trace.finalSummary,
    };
  };
}

async function withRetryBackoff<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  let lastErr: unknown;
  while (attempt <= maxRetries) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /\b(429|500|502|503|504|RESOURCE_EXHAUSTED|UNAVAILABLE|fetch failed|ECONNRESET)\b/i.test(msg);
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise(resolve => setTimeout(resolve, 400 * Math.pow(2, attempt)));
      attempt += 1;
    }
  }
  throw lastErr;
}

type ThinkingLevelLiteral = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

function normalizeThinkingLevel(raw?: string): ThinkingLevelLiteral | undefined {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'minimal' || s === 'low' || s === 'medium' || s === 'high' || s === 'xhigh') {
    return s;
  }
  return undefined;
}

function splitApiKeyList(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map(part => part.trim())
    .filter(Boolean);
}

/**
 * Resolve one or more Gemini API keys for round-robin rotation without ever logging secrets.
 * Checks explicit `apiKeys` / `apiKey`, `GEMINI_API_KEYS`, numbered `GEMINI_API_KEY_1..N`,
 * and `GEMINI_API_KEY`.
 */
export function resolveGeminiApiKeys(opts: {
  apiKey?: string;
  apiKeys?: readonly string[];
  env?: Record<string, string | undefined>;
} = {}): string[] {
  const env = opts.env ?? process.env;
  const candidates: string[] = [];

  if (Array.isArray(opts.apiKeys)) {
    for (const k of opts.apiKeys) {
      candidates.push(...splitApiKeyList(String(k ?? '')));
    }
  }
  if (opts.apiKey !== undefined) {
    candidates.push(...splitApiKeyList(String(opts.apiKey)));
  }

  // Only fall back to env when caller did not explicitly pass apiKey/apiKeys.
  if (opts.apiKey === undefined && opts.apiKeys === undefined) {
    if (env.GEMINI_API_KEYS) {
      candidates.push(...splitApiKeyList(env.GEMINI_API_KEYS));
    }
    const numberedEnvKeys = Object.keys(env)
      .filter(k => /^GEMINI_API_KEY_\d+$/i.test(k))
      .sort((a, b) => {
        const na = Number(a.split('_').pop() || 0);
        const nb = Number(b.split('_').pop() || 0);
        return na - nb;
      });
    for (const envName of numberedEnvKeys) {
      const val = env[envName];
      if (val) candidates.push(...splitApiKeyList(val));
    }
    if (env.GEMINI_API_KEY) {
      candidates.push(...splitApiKeyList(env.GEMINI_API_KEY));
    }
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const key of candidates) {
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(key);
    }
  }
  return deduped;
}

/**
 * Gemini provider adapter using `@google/genai` Interactions API (`store: false`)
 * with round-robin API key rotation and per-key cooldown failover on 429/5xx errors.
 * Fails closed immediately if no Gemini API key is available.
 */
export function createGeminiEvalProvider(opts: {
  apiKey?: string;
  apiKeys?: readonly string[];
  model?: string;
  thinkingLevel?: string;
  env?: Record<string, string | undefined>;
  clientFactory?: (apiKey: string) => GoogleGenAI;
  cooldownMs?: number;
} = {}): LiveEvalModelProvider {
  const keys = resolveGeminiApiKeys({
    apiKey: opts.apiKey,
    apiKeys: opts.apiKeys,
    env: opts.env,
  });
  if (keys.length === 0) {
    throw new Error(
      'GEMINI_API_KEY (or GEMINI_API_KEYS / GEMINI_API_KEY_1..N) is required for --mode live --provider gemini (never simulated).'
    );
  }
  const model = String(opts.model || DEFAULT_GEMINI_EVAL_MODEL).trim();
  const thinkingLevel = normalizeThinkingLevel(opts.thinkingLevel);
  const cooldownMs = Math.max(1_000, Number(opts.cooldownMs) || 30_000);
  const makeClient =
    opts.clientFactory ??
    ((key: string) =>
      new GoogleGenAI({
        apiKey: key,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      }));

  const pool = keys.map(key => ({
    client: makeClient(key),
    cooldownUntil: 0,
    disabled: false,
    uses: 0,
  }));
  let cursor = 0;

  function pickSlot(): { index: number; slot: (typeof pool)[number] } {
    const now = Date.now();
    // First pass: round-robin for enabled, non-cooled-down slot
    for (let offset = 0; offset < pool.length; offset += 1) {
      const idx = (cursor + offset) % pool.length;
      const slot = pool[idx];
      if (!slot.disabled && slot.cooldownUntil <= now) {
        cursor = (idx + 1) % pool.length;
        return { index: idx, slot };
      }
    }
    // Second pass: pick enabled slot with earliest cooldown expiry
    let bestIdx = -1;
    let bestTime = Infinity;
    for (let i = 0; i < pool.length; i += 1) {
      if (!pool[i].disabled && pool[i].cooldownUntil < bestTime) {
        bestTime = pool[i].cooldownUntil;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) {
      throw new Error(`All ${pool.length} Gemini API key(s) are disabled after auth/permission errors.`);
    }
    cursor = (bestIdx + 1) % pool.length;
    return { index: bestIdx, slot: pool[bestIdx] };
  }

  return {
    name: 'gemini',
    model,
    ...(thinkingLevel ? { thinkingLevel } : {}),
    keyPoolSize: pool.length,
    getKeyUsageCounts: () => pool.map(slot => slot.uses),
    async generateTurn({ systemPrompt, userPrompt, tools, history, signal }) {
      const inputItems: unknown[] = [
        { type: 'user_input', content: [{ type: 'text', text: userPrompt }] },
      ];
      for (const turn of history) {
        if (turn.role === 'assistant' && Array.isArray(turn.response?.rawAssistantState)) {
          inputItems.push(...turn.response.rawAssistantState);
        } else if (turn.role === 'tool' && Array.isArray(turn.toolResults)) {
          for (const res of turn.toolResults) {
            inputItems.push({
              type: 'function_result',
              call_id: res.callId,
              name: res.name,
              result: res.output,
            });
          }
        }
      }

      const geminiTools = tools.map(tool => ({
        type: 'function' as const,
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      }));

      const maxAttempts = Math.max(3, pool.length + 1);
      let lastErr: unknown;
      let interaction: Awaited<ReturnType<GoogleGenAI['interactions']['create']>> | null = null;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (signal?.aborted) {
          throw new Error('Request aborted before Gemini call.');
        }
        const { index, slot } = pickSlot();
        slot.uses += 1;
        try {
          interaction = await slot.client.interactions.create(
            {
              model,
              input: inputItems as never,
              system_instruction: systemPrompt,
              tools: geminiTools as never,
              ...(thinkingLevel ? { generation_config: { thinking_level: thinkingLevel } as never } : {}),
              store: false,
            },
            signal ? { signal } : undefined
          );
          break;
        } catch (err) {
          lastErr = err;
          if (signal?.aborted) throw err;
          const msg = err instanceof Error ? err.message : String(err);
          const isAuthFail = /\b(401|403|API_KEY_INVALID|PERMISSION_DENIED)\b/i.test(msg);
          const isTransient = /\b(429|500|502|503|504|RESOURCE_EXHAUSTED|UNAVAILABLE|fetch failed|ECONNRESET)\b/i.test(msg);
          if (isAuthFail) {
            slot.disabled = true;
          } else if (isTransient) {
            slot.cooldownUntil = Date.now() + cooldownMs;
          } else {
            throw err;
          }
          const hasOtherHealthy = pool.some((s, i) => i !== index && !s.disabled && s.cooldownUntil <= Date.now());
          if (attempt + 1 >= maxAttempts) {
            throw err;
          }
          if (!hasOtherHealthy) {
            await new Promise(resolve => setTimeout(resolve, 400 * Math.pow(2, Math.min(attempt, 3))));
          }
        }
      }

      if (!interaction) {
        throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || 'Gemini call failed.'));
      }

      const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
      const toolCalls: LiveEvalToolCall[] = [];
      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i] as Record<string, unknown>;
        if (step.type === 'function_call') {
          const callArgs = asRecord(step.arguments) ?? {};
          toolCalls.push({
            id: typeof step.id === 'string' && step.id ? step.id : `call_${i}`,
            name: String(step.name || ''),
            args: callArgs,
          });
        }
      }

      const usageRec = asRecord((interaction as unknown as Record<string, unknown>).usage) ?? {};
      const inputTokens = Number(usageRec.total_input_tokens ?? usageRec.input_tokens ?? 0);
      const outputTokens = Number(usageRec.total_output_tokens ?? usageRec.output_tokens ?? 0);
      const cachedInputTokens = Number(usageRec.total_cached_tokens ?? usageRec.cached_tokens ?? 0);

      return {
        text: typeof interaction.output_text === 'string' ? interaction.output_text : '',
        toolCalls,
        usage: {
          inputTokens: Number.isFinite(inputTokens) ? inputTokens : 0,
          outputTokens: Number.isFinite(outputTokens) ? outputTokens : 0,
          cachedInputTokens: Number.isFinite(cachedInputTokens) ? cachedInputTokens : 0,
        },
        rawAssistantState: steps,
      };
    },
  };
}

/**
 * OpenAI-compatible HTTP provider adapter (`/v1/chat/completions`).
 * Works with OpenAI, OpenRouter, Together, vLLM, and local Ollama servers.
 * Fails closed if API key is missing for non-localhost endpoints.
 */
export function createOpenAiCompatibleEvalProvider(opts: {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  thinkingLevel?: string;
} = {}): LiveEvalModelProvider {
  const baseUrl = String(opts.baseUrl ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\:\:1)(:\d+)?(\/|$)/i.test(baseUrl);
  const apiKey = String(opts.apiKey ?? process.env.OPENAI_API_KEY ?? '').trim();
  if (!apiKey && !isLocal) {
    throw new Error(
      'OPENAI_API_KEY is required for --mode live --provider openai against remote endpoints (never simulated).'
    );
  }
  const model = String(opts.model || DEFAULT_OPENAI_EVAL_MODEL).trim();
  const thinkingLevel = normalizeThinkingLevel(opts.thinkingLevel);
  const reasoningEffort: 'low' | 'medium' | 'high' | undefined =
    thinkingLevel === 'minimal' || thinkingLevel === 'low'
      ? 'low'
      : thinkingLevel === 'medium'
        ? 'medium'
        : thinkingLevel === 'high' || thinkingLevel === 'xhigh'
          ? 'high'
          : undefined;

  return {
    name: 'openai',
    model,
    ...(thinkingLevel ? { thinkingLevel } : {}),
    async generateTurn({ systemPrompt, userPrompt, tools, history, signal }) {
      const messages: Array<Record<string, unknown>> = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];
      for (const turn of history) {
        if (turn.role === 'assistant' && turn.response) {
          const msg: Record<string, unknown> = {
            role: 'assistant',
            content: turn.response.text || null,
          };
          if (turn.response.toolCalls.length > 0) {
            msg.tool_calls = turn.response.toolCalls.map(tc => ({
              id: tc.id,
              type: 'function',
              function: {
                name: tc.name,
                arguments: JSON.stringify(tc.args || {}),
              },
            }));
          }
          messages.push(msg);
        } else if (turn.role === 'tool' && Array.isArray(turn.toolResults)) {
          for (const res of turn.toolResults) {
            messages.push({
              role: 'tool',
              tool_call_id: res.callId,
              name: res.name,
              content: res.output,
            });
          }
        }
      }

      const openAiTools = tools.map(tool => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }));

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const payload = await withRetryBackoff(async () => {
        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            messages,
            tools: openAiTools,
            tool_choice: 'auto',
            ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
          }),
          signal,
        });
        if (!resp.ok) {
          const bodyText = await resp.text().catch(() => '');
          throw new Error(`OpenAI-compatible endpoint HTTP ${resp.status}: ${bodyText.slice(0, 300)}`);
        }
        return (await resp.json()) as Record<string, unknown>;
      });

      const choices = Array.isArray(payload.choices) ? payload.choices : [];
      const firstChoice = asRecord(choices[0]) ?? {};
      const message = asRecord(firstChoice.message) ?? {};
      const rawToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];

      const toolCalls: LiveEvalToolCall[] = rawToolCalls.map((tc, idx) => {
        const tcRec = asRecord(tc) ?? {};
        const fnRec = asRecord(tcRec.function) ?? {};
        const toolName = String(fnRec.name || '');
        let parsedArgs: Record<string, unknown> = {};
        let argsParseError: string | undefined;
        if (typeof fnRec.arguments === 'string' && fnRec.arguments.trim()) {
          try {
            const parsed = JSON.parse(fnRec.arguments);
            const rec = asRecord(parsed);
            if (rec) {
              parsedArgs = rec;
            } else {
              argsParseError = 'expected a JSON object';
              console.warn(`[coding-live-eval] OpenAI tool call "${toolName}" returned non-object JSON arguments.`);
            }
          } catch (err) {
            argsParseError = err instanceof Error ? err.message : String(err);
            console.warn(
              `[coding-live-eval] OpenAI tool call "${toolName}" returned malformed JSON arguments: ${argsParseError}`
            );
          }
        }
        return {
          id: typeof tcRec.id === 'string' && tcRec.id ? tcRec.id : `call_${idx}`,
          name: toolName,
          args: parsedArgs,
          ...(argsParseError ? { argsParseError } : {}),
        };
      });

      const usageRec = asRecord(payload.usage) ?? {};
      const promptDetails = asRecord(usageRec.prompt_tokens_details) ?? {};

      return {
        text: typeof message.content === 'string' ? message.content : '',
        toolCalls,
        usage: {
          inputTokens: Number(usageRec.prompt_tokens ?? 0) || 0,
          outputTokens: Number(usageRec.completion_tokens ?? 0) || 0,
          cachedInputTokens: Number(promptDetails.cached_tokens ?? 0) || 0,
        },
      };
    },
  };
}

export function createLiveEvalProvider(opts: {
  provider?: string;
  model?: string;
  baseUrl?: string;
  thinkingLevel?: string;
}): LiveEvalModelProvider {
  const providerName = String(opts.provider || 'gemini').trim().toLowerCase();
  if (providerName === 'gemini') {
    return createGeminiEvalProvider({
      model: opts.model,
      thinkingLevel: opts.thinkingLevel,
    });
  }
  if (providerName === 'openai') {
    return createOpenAiCompatibleEvalProvider({
      model: opts.model,
      baseUrl: opts.baseUrl,
      thinkingLevel: opts.thinkingLevel,
    });
  }
  throw new Error(`Unsupported --provider "${providerName}". Use "gemini" or "openai".`);
}
