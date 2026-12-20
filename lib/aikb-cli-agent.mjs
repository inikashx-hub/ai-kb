import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';
import { createCodingSessionManager } from '../server-coding.mjs';
import {
  getCodingToolDeclarations,
  resolveCodeInspectDispatch,
} from '../web/lib/coding-session-core.mjs';
import {
  buildCodingSystemPrompt,
  loadCodingRepoInstructions,
  resolveCodingMaxRounds,
} from '../dist/server/services/coding-agent-loop.js';
import { compactContext } from '../code/agent-core.mjs';
import {
  renderToolCallBanner,
  renderToolResultSummary,
  supportsColor,
} from './aikb-cli-ui.mjs';

export const DEFAULT_CLI_MODEL = 'gemini-helium';

const WRITE_TOOLS = ['code_write_file', 'code_edit_file', 'code_apply_patch'];

function lowercaseSchemaTypes(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(lowercaseSchemaTypes);
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'type' && typeof v === 'string') {
      out[k] = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const props = {};
      for (const [pk, pv] of Object.entries(v)) {
        props[pk] = lowercaseSchemaTypes(pv);
      }
      out[k] = props;
    } else {
      out[k] = lowercaseSchemaTypes(v);
    }
  }
  return out;
}

export function buildCliInteractionTools() {
  const decls = getCodingToolDeclarations({ surface: 'core' }).filter(
    d => d.name !== 'code_session_start'
  );
  return decls.map(d => ({
    type: 'function',
    name: d.name,
    description: String(d.description || ''),
    parameters: lowercaseSchemaTypes(d.parameters || { type: 'object', properties: {} }),
  }));
}

export function extractStepText(steps = []) {
  const parts = [];
  for (const step of Array.isArray(steps) ? steps : []) {
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (block?.type === 'text' && block.text) parts.push(block.text);
      }
    }
  }
  return parts.join('');
}

export function createGeminiInteractionTurnGenerator({
  apiKey = '',
  model = DEFAULT_CLI_MODEL,
  thinkingLevel = '',
  onTextDelta = null,
} = {}) {
  const resolvedKey = String(apiKey || process.env.GEMINI_API_KEY || '').trim();
  if (!resolvedKey) {
    throw new Error(
      'GEMINI_API_KEY is not set. Export GEMINI_API_KEY in your environment to run the standalone agent.'
    );
  }
  const ai = new GoogleGenAI({
    apiKey: resolvedKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  return async ({ inputSteps, systemInstruction, tools, model: turnModel }) => {
    const req = {
      model: turnModel || model || DEFAULT_CLI_MODEL,
      input: inputSteps,
      system_instruction: systemInstruction,
      tools,
      stream: true,
      store: false,
    };
    if (thinkingLevel) {
      req.generation_config = { thinking_level: thinkingLevel };
    }

    const stream = await ai.interactions.create(req);
    const collectedSteps = [];
    let streamedText = '';
    let totalTokens = 0;

    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
        streamedText += event.delta.text;
        if (typeof onTextDelta === 'function') onTextDelta(event.delta.text);
      } else if (event.event_type === 'step.stop' && event.step) {
        collectedSteps.push(event.step);
      } else if (event.event_type === 'interaction.completed' && event.interaction) {
        if (Array.isArray(event.interaction.steps) && event.interaction.steps.length > 0) {
          collectedSteps.length = 0;
          collectedSteps.push(...event.interaction.steps);
        }
        const usage = event.interaction.usage;
        if (usage && typeof usage.total_tokens === 'number') {
          totalTokens = usage.total_tokens;
        }
      }
    }

    if (collectedSteps.length === 0 && streamedText) {
      collectedSteps.push({
        type: 'model_output',
        content: [{ type: 'text', text: streamedText }],
      });
    }

    const functionCalls = collectedSteps.filter(s => s?.type === 'function_call');
    const outputText = extractStepText(collectedSteps) || streamedText;
    return {
      steps: collectedSteps,
      functionCalls,
      outputText,
      totalTokens,
    };
  };
}

export function createStandaloneCodingRuntime({
  repoDir = process.cwd(),
  stateDir = '',
  workspaceId = 'local-cli',
} = {}) {
  const rootDir = path.resolve(repoDir);
  const resolvedState = stateDir ? path.resolve(stateDir) : path.join(rootDir, '.aikb');
  const dataDir = path.join(resolvedState, 'worktrees');
  fs.mkdirSync(dataDir, { recursive: true });
  const manager = createCodingSessionManager({
    defaultBaseDir: rootDir,
    dataDir,
  });

  const ensureWorktreeSession = async session => {
    if (session.worktreeSessionId) {
      const existing = manager.getSessionSummary(workspaceId, session.worktreeSessionId);
      if (existing && existing.ok) return existing.session;
    }
    const started = await manager.startSession({
      workspaceId,
      title: session.title || 'CLI Coding Session',
      repoDir: rootDir,
    });
    if (!started.ok) {
      throw new Error(started.error || 'Failed to start local worktree session.');
    }
    session.worktreeSessionId = started.session.sessionId;
    return started.session;
  };

  const applySessionDiffToRepo = async session => {
    if (!session?.worktreeSessionId) {
      return { ok: false, error: 'No active worktree session to apply.' };
    }
    const diffRes = await manager.getDiff({ workspaceId, sessionId: session.worktreeSessionId });
    if (!diffRes.ok) return diffRes;
    const patch = String(diffRes.patch || '');
    if (!patch.trim()) {
      return { ok: true, applied: false, files: [], message: 'No changes to apply.' };
    }
    try {
      execFileSync('git', ['apply', '--whitespace=nowarn', '-'], {
        cwd: rootDir,
        input: patch,
        encoding: 'utf8',
      });
      return {
        ok: true,
        applied: true,
        files: Array.isArray(diffRes.files) ? diffRes.files.map(f => f.path || f) : [],
        patch,
      };
    } catch (err) {
      return {
        ok: false,
        error: `git apply failed: ${err?.stderr || err?.message || String(err)}`,
      };
    }
  };

  return {
    rootDir,
    dataDir,
    manager,
    ensureWorktreeSession,
    applySessionDiffToRepo,
    dispose: () => manager.dispose(),
  };
}

export async function dispatchStandaloneCodingTool({
  manager,
  workspaceId,
  worktreeSessionId,
  name,
  args = {},
  approved = false,
}) {
  const safeArgs = args && typeof args === 'object' ? args : {};
  let effectiveName = name;
  let effectiveArgs = safeArgs;

  if (name === 'code_inspect') {
    const dispatched = resolveCodeInspectDispatch(safeArgs);
    if (!dispatched.ok) {
      return { ok: false, error: dispatched.error || 'Invalid code_inspect action.' };
    }
    effectiveName = dispatched.toolName;
    effectiveArgs = dispatched.args || {};
  }

  switch (effectiveName) {
    case 'code_glob':
      return manager.listFiles({
        workspaceId,
        sessionId: worktreeSessionId,
        pattern: String(effectiveArgs.pattern || '**/*'),
      });
    case 'code_grep':
      return manager.grepFiles({
        workspaceId,
        sessionId: worktreeSessionId,
        query: String(effectiveArgs.query || effectiveArgs.pattern || ''),
        isRegex: Boolean(effectiveArgs.isRegex),
        fileGlob: String(effectiveArgs.glob || effectiveArgs.fileGlob || ''),
        maxMatches: Number(effectiveArgs.maxMatches || 60),
      });
    case 'code_read_file':
      return manager.readFile({
        workspaceId,
        sessionId: worktreeSessionId,
        path: String(effectiveArgs.path || ''),
        startLine: Number(effectiveArgs.startLine || 1),
        endLine: Number(effectiveArgs.endLine || 0),
      });
    case 'code_write_file':
      return manager.writeFile({
        workspaceId,
        sessionId: worktreeSessionId,
        path: String(effectiveArgs.path || ''),
        content: String(effectiveArgs.content ?? ''),
      });
    case 'code_edit_file':
      return manager.editFile({
        workspaceId,
        sessionId: worktreeSessionId,
        path: String(effectiveArgs.path || ''),
        oldText: String(effectiveArgs.oldText ?? ''),
        newText: String(effectiveArgs.newText ?? ''),
        replaceAll: Boolean(effectiveArgs.replaceAll),
      });
    case 'code_apply_patch':
      return manager.applyPatch({
        workspaceId,
        sessionId: worktreeSessionId,
        patch: String(effectiveArgs.patch || ''),
        dryRun: Boolean(effectiveArgs.dryRun),
        skipDeletes: Boolean(effectiveArgs.skipDeletes),
      });
    case 'code_exec':
      return await manager.execInSession({
        workspaceId,
        sessionId: worktreeSessionId,
        command: String(effectiveArgs.command || ''),
        args: Array.isArray(effectiveArgs.args) ? effectiveArgs.args.map(String) : [],
        commandLine: String(effectiveArgs.commandLine || ''),
        approved: Boolean(approved),
      });
    case 'code_diff':
      return await manager.getDiff({
        workspaceId,
        sessionId: worktreeSessionId,
        path: String(effectiveArgs.path || ''),
      });
    case 'code_diagnostics':
      return await manager.runDiagnostics({
        workspaceId,
        sessionId: worktreeSessionId,
      });
    case 'code_localize':
      return await manager.localizeSessionFiles({
        workspaceId,
        sessionId: worktreeSessionId,
        query: String(effectiveArgs.query || ''),
        seedEntities: Array.isArray(effectiveArgs.seedEntities) ? effectiveArgs.seedEntities : [],
        topK: Number(effectiveArgs.topK || 12),
      });
    case 'code_verify_patch':
      return await manager.verifyPatch({
        workspaceId,
        sessionId: worktreeSessionId,
        testCommand: String(effectiveArgs.testCommand || ''),
      });
    case 'code_rollback':
      return manager.rollbackSessionFile({
        workspaceId,
        sessionId: worktreeSessionId,
        path: String(effectiveArgs.path || ''),
        versionId: String(effectiveArgs.versionId || ''),
      });
    default:
      return { ok: false, error: `Unsupported standalone CLI tool: ${effectiveName}` };
  }
}

function summarizeApprovalDetail(name, args = {}) {
  if (name === 'code_exec') {
    return String(args?.commandLine || [args?.command, ...(Array.isArray(args?.args) ? args.args : [])].filter(Boolean).join(' '));
  }
  if (name === 'code_write_file') {
    const lineCount = String(args?.content ?? '').split(/\r?\n/).length;
    return `write ${args?.path || ''} (${lineCount} lines)`;
  }
  if (name === 'code_edit_file') {
    return `edit ${args?.path || ''}`;
  }
  if (name === 'code_apply_patch') {
    return `apply patch (${String(args?.patch || '').split(/\r?\n/).length} lines)`;
  }
  return name;
}

function compactHistoryForPrefixCache(historySteps = []) {
  if (historySteps.length <= 80) return historySteps;
  const entries = historySteps.map((step, idx) => ({
    id: `step_${idx}`,
    role: step.type === 'user_input' ? 'user' : 'model',
    text: JSON.stringify(step),
    rawStep: step,
  }));
  const compacted = compactContext(entries, {
    maxEntries: 64,
    keepRecent: 24,
  });
  return Array.isArray(compacted?.entries)
    ? compacted.entries.map(e => e.rawStep || { type: 'model_output', content: [{ type: 'text', text: String(e.text || '') }] })
    : historySteps;
}

export async function runStandaloneAgentTurn({
  prompt,
  session,
  store,
  runtime,
  approvalController,
  generateTurn = null,
  model = '',
  thinkingLevel = '',
  maxTurns = 0,
  output = process.stdout,
  stderr = process.stderr,
  color = supportsColor({ stream: process.stdout }),
  json = false,
} = {}) {
  const worktree = await runtime.ensureWorktreeSession(session);
  const workspaceId = session.workspaceId || 'local-cli';
  const activeModel = String(model || session.model || DEFAULT_CLI_MODEL);
  const turnBudget =
    maxTurns > 0
      ? Math.max(1, Math.min(120, Math.floor(maxTurns)))
      : resolveCodingMaxRounds({ autonomous: false });

  const repoRules = loadCodingRepoInstructions({
    codingManager: runtime.manager,
    workspaceId,
    sessionId: worktree.sessionId,
    repoRootDir: worktree.worktreeDir,
  });
  const systemInstruction = buildCodingSystemPrompt({
    repoRulesContext: repoRules.promptBlock,
    repoRuleFiles: repoRules.files,
    instructions: `Active worktree directory: ${worktree.worktreeDir} (branch: ${worktree.branch || 'HEAD'}).`,
  });
  const tools = buildCliInteractionTools();

  const turnFn =
    typeof generateTurn === 'function'
      ? generateTurn
      : createGeminiInteractionTurnGenerator({
          model: activeModel,
          thinkingLevel,
          onTextDelta: json ? null : delta => output.write(delta),
        });

  const userStep = { type: 'user_input', content: [{ type: 'text', text: String(prompt || '') }] };
  const history = compactHistoryForPrefixCache([...session.historySteps, userStep]);

  const recordedToolCalls = [];
  const turnFilesChanged = [];
  let finalText = '';
  let totalTokens = 0;
  let blockedForApproval = false;
  let round = 0;

  for (round = 1; round <= turnBudget; round += 1) {
    const turnResult = await turnFn({
      inputSteps: history,
      systemInstruction,
      tools,
      model: activeModel,
      round,
    });

    totalTokens += Number(turnResult.totalTokens || 0);
    if (Array.isArray(turnResult.steps) && turnResult.steps.length > 0) {
      history.push(...turnResult.steps);
    }
    if (turnResult.outputText) {
      finalText = turnResult.outputText;
      if (!json && !generateTurn) {
        output.write('\n');
      } else if (!json && generateTurn) {
        output.write(`${turnResult.outputText}\n`);
      }
    }

    const calls = Array.isArray(turnResult.functionCalls) ? turnResult.functionCalls : [];
    if (calls.length === 0) break;

    const resultSteps = [];
    for (const call of calls) {
      const toolName = String(call.name || '');
      const toolArgs = call.arguments && typeof call.arguments === 'object' ? call.arguments : {};
      if (!json) {
        stderr.write(renderToolCallBanner(toolName, toolArgs, { color }));
      }

      const needsApproval = WRITE_TOOLS.includes(toolName) || toolName === 'code_exec';
      let approved = false;
      if (needsApproval && approvalController) {
        const decision = await approvalController.requestApproval({
          toolName,
          summary: summarizeApprovalDetail(toolName, toolArgs),
          diffPreview: toolName === 'code_apply_patch' ? String(toolArgs.patch || '') : '',
        });
        if (!decision.approved) {
          if (decision.blockedNonInteractive) {
            blockedForApproval = true;
          }
          const deniedPayload = {
            ok: false,
            error: decision.blockedNonInteractive
              ? 'Blocked in non-interactive CI mode (re-run with --yes or --mode auto_bypass).'
              : 'User denied tool execution.',
            requiresApproval: true,
          };
          recordedToolCalls.push({ name: toolName, args: toolArgs, ok: false, denied: true });
          resultSteps.push({
            type: 'function_result',
            call_id: call.id,
            name: toolName,
            result: JSON.stringify(deniedPayload),
          });
          if (!json) {
            stderr.write(renderToolResultSummary(toolName, deniedPayload, { color }));
          }
          continue;
        }
        approved = true;
      }

      const toolResult = await dispatchStandaloneCodingTool({
        manager: runtime.manager,
        workspaceId,
        worktreeSessionId: worktree.sessionId,
        name: toolName,
        args: toolArgs,
        approved,
      });

      recordedToolCalls.push({
        name: toolName,
        args: toolArgs,
        ok: Boolean(toolResult?.ok !== false),
      });

      if (toolResult?.ok !== false && WRITE_TOOLS.includes(toolName)) {
        const changed = toolResult?.path
          ? [String(toolResult.path)]
          : Array.isArray(toolResult?.results)
            ? toolResult.results.map(r => String(r?.path || '')).filter(Boolean)
            : [];
        for (const rel of changed) {
          if (!turnFilesChanged.includes(rel)) turnFilesChanged.push(rel);
          if (!session.filesChanged.includes(rel)) session.filesChanged.push(rel);
        }
      }

      if (!json) {
        stderr.write(renderToolResultSummary(toolName, toolResult, { color }));
      }

      const serialized = JSON.stringify(toolResult);
      const bounded = serialized.length > 48000 ? `${serialized.slice(0, 48000)}\n...(truncated)` : serialized;
      resultSteps.push({
        type: 'function_result',
        call_id: call.id,
        name: toolName,
        result: bounded,
      });
    }

    history.push(...resultSteps);
    if (blockedForApproval) break;
  }

  const diffRes = await runtime.manager.getDiff({
    workspaceId,
    sessionId: worktree.sessionId,
  });
  session.historySteps = history;
  session.model = activeModel;
  session.lastPatch = String(diffRes?.patch || '');
  if (Array.isArray(diffRes?.files)) {
    for (const f of diffRes.files) {
      const rel = String(f?.path || f || '');
      if (rel && !session.filesChanged.includes(rel)) session.filesChanged.push(rel);
    }
  }
  if (store) {
    store.appendTurn(session, {
      prompt,
      response: finalText,
      toolCalls: recordedToolCalls,
      filesChanged: turnFilesChanged,
      tokens: totalTokens,
      model: activeModel,
    });
  }

  return {
    ok: !blockedForApproval,
    exitCode: blockedForApproval ? 2 : 0,
    blockedForApproval,
    sessionId: session.sessionId,
    worktreeSessionId: worktree.sessionId,
    model: activeModel,
    rounds: Math.min(round, turnBudget),
    summary: finalText,
    toolCalls: recordedToolCalls,
    filesChanged: turnFilesChanged,
    patch: session.lastPatch,
    totalTokens,
  };
}
