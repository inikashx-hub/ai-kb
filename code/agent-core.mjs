import {
  ADAPTIVE_EDIT_SYSTEM_RULE,
  DEFAULT_READ_PAGE_LINES,
  PREVIEW_BRIDGE_SOURCE,
  applyExactEdit,
  applySymbolEdit,
  buildPreviewSrcdoc,
  computeLineDiff,
  diffPreviewSnapshots,
  formatPreviewSnapshot,
  normalizeWorkspacePath,
  parseSymbolHeader,
  readFileWindow,
  recommendEditFormat,
  runStaticDiagnostics,
  searchWorkspaceFiles,
  shouldAutoProbePreview,
} from './workspace-core.mjs';
import {
  buildCodeGraph,
  localizeRelevantFiles,
  parseFixCommand,
} from './repo-graph.mjs';

export {
  ADAPTIVE_EDIT_SYSTEM_RULE,
  PREVIEW_BRIDGE_SOURCE,
  buildCodeGraph,
  buildPreviewSrcdoc,
  diffPreviewSnapshots,
  formatPreviewSnapshot,
  localizeRelevantFiles,
  parseFixCommand,
  recommendEditFormat,
  shouldAutoProbePreview,
};

export const DEFAULT_AGENT_MAX_STEPS = 12;
export const DEFAULT_OBSERVATION_MASK_WINDOW = 3;

export const SUPPORTED_AGENT_TOOLS = Object.freeze([
  'list_files',
  'read_file',
  'search_files',
  'write_file',
  'edit_file',
  'run_command',
  'inspect_preview',
]);

export const SUPPORTED_RUN_VERBS = Object.freeze(['run', 'test', 'check', 'diff']);

export function formatAgentEvent(event = {}) {
  const kind = String(event?.kind || event?.type || 'info');
  const msg = String(event?.message || event?.summary || '');
  return `[${kind}] ${msg}`.trim();
}

/**
 * Guarantees every tool response returns an explicit non-empty string so the model
 * never interprets silent command success as a crash or empty failure.
 */
export function ensureNonEmptyToolOutput(value, fallback = 'OK: command succeeded with no output') {
  if (value === null || value === undefined) return fallback;
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return text.trim().length > 0 ? text : fallback;
}

/**
 * Human-readable label for tool calls (matches executeAgentToolCall exactly).
 */
export function formatToolCallLabel(toolName = '', args = {}) {
  const name = String(toolName || '').trim();
  const rel = normalizeWorkspacePath(args?.path || '');
  switch (name) {
    case 'list_files':
      return `list_files(${args?.glob || '**/*'})`;
    case 'read_file': {
      const s = Number(args?.startLine) || 1;
      const e = Number(args?.endLine) || s + DEFAULT_READ_PAGE_LINES - 1;
      return `read_file(${rel || '?'}, ${s}-${e})`;
    }
    case 'search_files':
      return `search_files("${String(args?.pattern || '').slice(0, 48)}"${args?.includeSnippets ? ', snippets' : ''})`;
    case 'write_file':
      return `write_file(${rel || '?'})`;
    case 'edit_file':
      return args?.symbol
        ? `edit_file(${rel || '?'}, symbol: "${String(args.symbol).trim().slice(0, 40)}")`
        : `edit_file(${rel || '?'})`;
    case 'run_command':
      return `run_command("${String(args?.command || args?.cmd || '').trim().slice(0, 60)}")`;
    case 'inspect_preview':
      return rel ? `inspect_preview(${rel})` : 'inspect_preview()';
    default:
      return `${name || 'unknown_tool'}()`;
  }
}

/**
 * Browser-safe run_command shim mapping common commands to: run, test, check, diff.
 */
export function parseRunCommandShim(rawCommand = '') {
  const raw = String(rawCommand || '').trim();
  if (!raw) {
    return {
      ok: false,
      action: '',
      raw: '',
      error: `Empty command. Supported browser-safe actions: ${SUPPORTED_RUN_VERBS.join(', ')}.`,
    };
  }

  const lower = raw.toLowerCase();
  const tokens = raw.split(/\s+/);
  const first = tokens[0].toLowerCase();
  const target = tokens.slice(1).join(' ').trim();

  if (first === 'run' || first === 'preview' || first === 'start' || /^(?:node|npm\s+start|npm\s+run\s+dev)\b/.test(lower)) {
    return { ok: true, action: 'run', raw, target };
  }
  if (first === 'test' || first === 'tests' || /^(?:npm\s+test|npm\s+run\s+test|node\s+--test|npx\s+tsx\s+--test|pytest)\b/.test(lower)) {
    return { ok: true, action: 'test', raw, target };
  }
  if (first === 'check' || first === 'lint' || first === 'diag' || first === 'diagnostics' || first === 'tsc' || /^(?:npm\s+run\s+(?:lint|check|build)|npx\s+tsc)\b/.test(lower)) {
    return { ok: true, action: 'check', raw, target };
  }
  if (first === 'diff' || first === 'status' || /^git\s+(?:diff|status)\b/.test(lower)) {
    return { ok: true, action: 'diff', raw, target };
  }

  return {
    ok: false,
    action: '',
    raw,
    error: `Unsupported browser command "${raw}". Use one of: ${SUPPORTED_RUN_VERBS.join(', ')}.`,
  };
}

function normalizeFilesMap(filesInput) {
  if (filesInput instanceof Map) return filesInput;
  const map = new Map();
  if (filesInput && typeof filesInput === 'object') {
    for (const [k, v] of Object.entries(filesInput)) {
      const rel = normalizeWorkspacePath(k);
      if (rel) map.set(rel, String(v ?? ''));
    }
  }
  return map;
}

function buildWorkspaceDiagnosticsOutput(filesMap, targetPath = '') {
  const cleanTarget = normalizeWorkspacePath(targetPath);
  const targets = cleanTarget
    ? (filesMap.has(cleanTarget) ? [[cleanTarget, filesMap.get(cleanTarget)]] : [])
    : Array.from(filesMap.entries());

  if (cleanTarget && targets.length === 0) {
    return { ok: false, errorCount: 1, output: `ERROR: file "${cleanTarget}" not found for check.` };
  }
  if (targets.length === 0) {
    return { ok: true, errorCount: 0, output: 'OK: check passed (0 files in workspace).' };
  }

  const failing = [];
  for (const [rel, content] of targets) {
    const diag = runStaticDiagnostics(content, rel);
    if (!diag.ok) failing.push(diag.summary);
  }
  if (failing.length === 0) {
    return {
      ok: true,
      errorCount: 0,
      output: `OK: check passed across ${targets.length} file(s) (0 syntax errors).`,
    };
  }
  return {
    ok: false,
    errorCount: failing.length,
    output: `CHECK FAILED (${failing.length} file(s)):\n${failing.join('\n')}`,
  };
}

function buildWorkspaceDiffOutput(filesMap, baseFilesMap, targetPath = '') {
  const cleanTarget = normalizeWorkspacePath(targetPath);
  const keys = cleanTarget
    ? [cleanTarget]
    : Array.from(new Set([...baseFilesMap.keys(), ...filesMap.keys()])).sort();

  const chunks = [];
  for (const rel of keys) {
    const before = baseFilesMap.get(rel) ?? '';
    const after = filesMap.get(rel) ?? '';
    if (before === after) continue;
    const d = computeLineDiff(before, after, rel);
    if (d.changed) chunks.push(d.diff);
  }
  if (chunks.length === 0) {
    return { ok: true, changedFiles: 0, output: 'OK: diff found no changes.' };
  }
  return { ok: true, changedFiles: chunks.length, output: chunks.join('\n\n') };
}

/**
 * Browser-safe Step 1 agent tool executor:
 * - Windowed read_file (default 120 lines, line-numbered)
 * - Path + hit-count search_files by default (expand snippets only on request)
 * - Pre-commit runStaticDiagnostics lint gate on write_file and edit_file
 * - Non-empty explicit outputs for every silent tool success
 * - Clean run_command shim (run, test, check, diff)
 */
export async function executeAgentToolCall(toolCall = {}, context = {}) {
  const name = String(toolCall?.name || '').trim();
  const args = toolCall?.args && typeof toolCall.args === 'object' ? toolCall.args : {};
  const label = formatToolCallLabel(name, args);
  const filesMap = normalizeFilesMap(context?.files);
  const baseFilesMap = normalizeFilesMap(context?.baseFiles);
  const commitFile = typeof context?.onCommitFile === 'function'
    ? context.onCommitFile
    : (rel, content) => { filesMap.set(rel, content); };

  if (!SUPPORTED_AGENT_TOOLS.includes(name)) {
    return {
      ok: false,
      tool: name,
      label,
      output: `ERROR: Unsupported tool "${name}". Supported tools: ${SUPPORTED_AGENT_TOOLS.join(', ')}.`,
    };
  }

  if (name === 'list_files') {
    const allPaths = Array.from(filesMap.keys()).sort();
    const output = allPaths.length
      ? `${allPaths.length} file(s):\n${allPaths.map(p => `- ${p}`).join('\n')}`
      : 'OK: workspace contains 0 files.';
    return { ok: true, tool: name, label, files: allPaths, output: ensureNonEmptyToolOutput(output) };
  }

  if (name === 'read_file') {
    const rel = normalizeWorkspacePath(args.path || '');
    if (!rel) {
      return { ok: false, tool: name, label, output: 'ERROR: read_file requires a non-empty path.' };
    }
    if (!filesMap.has(rel)) {
      return { ok: false, tool: name, label, output: `ERROR: file "${rel}" not found.` };
    }
    const page = readFileWindow(filesMap.get(rel), {
      path: rel,
      startLine: args.startLine,
      endLine: args.endLine,
      pageLines: args.pageLines || DEFAULT_READ_PAGE_LINES,
    });
    return { ok: true, tool: name, label, ...page, output: ensureNonEmptyToolOutput(page.output) };
  }

  if (name === 'search_files') {
    const res = searchWorkspaceFiles(filesMap, {
      pattern: args.pattern,
      includeSnippets: Boolean(args.includeSnippets),
      caseInsensitive: Boolean(args.caseInsensitive),
      maxFiles: args.maxFiles,
      maxSnippetsPerFile: args.maxSnippetsPerFile,
    });
    return {
      ...res,
      tool: name,
      label,
      output: ensureNonEmptyToolOutput(res.output, 'OK: search_files completed with no matches.'),
    };
  }

  if (name === 'write_file') {
    const rel = normalizeWorkspacePath(args.path || '');
    if (!rel) {
      return { ok: false, tool: name, label, output: 'ERROR: write_file requires a non-empty path.' };
    }
    const proposed = String(args.content ?? '');
    const diag = runStaticDiagnostics(proposed, rel);
    if (!diag.ok) {
      return {
        ok: false,
        gated: true,
        tool: name,
        label,
        path: rel,
        diagnostics: diag,
        output: `REJECTED (pre-commit syntax gate): ${diag.summary} Fix the syntax error and retry write_file.`,
      };
    }
    const before = filesMap.get(rel) ?? '';
    await commitFile(rel, proposed, { op: filesMap.has(rel) ? 'write' : 'create', before, diagnostics: diag });
    const lineCount = proposed === '' ? 0 : proposed.replace(/\r\n/g, '\n').split('\n').length;
    return {
      ok: true,
      gated: false,
      tool: name,
      label,
      path: rel,
      diagnostics: diag,
      output: ensureNonEmptyToolOutput(`OK: wrote ${rel} (${lineCount} lines). ${diag.summary}`),
    };
  }

  if (name === 'edit_file') {
    const rel = normalizeWorkspacePath(args.path || '');
    if (!rel) {
      return { ok: false, tool: name, label, output: 'ERROR: edit_file requires a non-empty path.' };
    }
    if (!filesMap.has(rel)) {
      return { ok: false, tool: name, label, output: `ERROR: file "${rel}" not found.` };
    }
    const current = filesMap.get(rel);
    const explicitSymbol = String(args.symbol || '').trim();
    const headerFallback = !explicitSymbol && /^\s*replace\s+(?:async\s+function|function|class|const|let|var|method)\s+[A-Za-z_$]/i.test(String(args.oldText || ''))
      ? parseSymbolHeader(args.oldText)
      : null;

    const patched = explicitSymbol
      ? applySymbolEdit(current, explicitSymbol, args.newText)
      : headerFallback
        ? applySymbolEdit(current, headerFallback, args.newText)
        : applyExactEdit(current, args.oldText, args.newText, {
            replaceAll: args.replaceAll,
            allowWhitespaceFallback: args.allowWhitespaceFallback,
          });

    if (!patched.ok) {
      return {
        ok: false,
        tool: name,
        label,
        path: rel,
        matchMode: patched.matchMode || 'none',
        output: `ERROR: edit_file failed on ${rel}: ${patched.error}`,
      };
    }
    const diag = runStaticDiagnostics(patched.after, rel);
    if (!diag.ok) {
      return {
        ok: false,
        gated: true,
        tool: name,
        label,
        path: rel,
        matchMode: patched.matchMode || 'exact',
        diagnostics: diag,
        output: `REJECTED (pre-commit syntax gate): ${diag.summary} Edit was NOT saved; fix the syntax error and retry.`,
      };
    }
    const diff = computeLineDiff(patched.before, patched.after, rel);
    await commitFile(rel, patched.after, {
      op: 'edit',
      before: patched.before,
      diff,
      matchMode: patched.matchMode || 'exact',
      symbol: patched.symbol || null,
      diagnostics: diag,
    });
    const modeTag = patched.matchMode && patched.matchMode !== 'exact'
      ? ` via ${patched.matchMode}`
      : '';
    return {
      ok: true,
      gated: false,
      tool: name,
      label,
      path: rel,
      matchMode: patched.matchMode || 'exact',
      symbol: patched.symbol || null,
      diff,
      diagnostics: diag,
      output: ensureNonEmptyToolOutput(
        `OK: edited ${rel}${modeTag} (+${diff.additions}/-${diff.deletions} lines). ${diag.summary}`
      ),
    };
  }

  if (name === 'inspect_preview') {
    const entryPath = normalizeWorkspacePath(args.entryPath || args.path || '');
    const includeDiff = args.includeDiff !== false;
    const prevSnapshot = context?.previousPreviewSnapshot || null;
    const built = buildPreviewSrcdoc(filesMap, { entryPath });

    let snapshot = null;
    if (typeof context?.onInspectPreview === 'function') {
      snapshot = await context.onInspectPreview({
        entryPath: built.entryPath,
        srcdoc: built.srcdoc,
        nonce: built.nonce,
        inlinedFiles: built.inlinedFiles,
        hasHtml: built.hasHtml,
        files: filesMap,
        previousSnapshot: prevSnapshot,
      });
    }

    if (!snapshot || typeof snapshot !== 'object') {
      // Headless fallback: summarize static preview diagnostics and HTML landmark/control tags.
      const diagErrors = [];
      for (const [rel, txt] of filesMap.entries()) {
        if (!shouldAutoProbePreview(rel)) continue;
        const d = runStaticDiagnostics(txt, rel);
        if (!d.ok) diagErrors.push(d.summary);
      }
      const htmlSrc = built.hasHtml ? String(filesMap.get(built.entryPath) || '') : '';
      const titleMatch = htmlSrc.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const staticNodes = [];
      const tagRe = /<(button|a|h[1-6]|input|select|textarea)\b([^>]*)>([\s\S]*?)<\/\1>|<(input)\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(htmlSrc)) !== null && staticNodes.length < 40) {
        const tag = (m[1] || m[4] || '').toLowerCase();
        const attrs = m[2] || m[5] || '';
        const inner = String(m[3] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
        const aria = (attrs.match(/aria-label=["']([^"']+)["']/i) || [])[1] || '';
        const testId = (attrs.match(/data-testid=["']([^"']+)["']/i) || [])[1] || '';
        const role = tag === 'button' ? 'button'
          : tag === 'a' ? 'link'
            : /^h[1-6]$/.test(tag) ? 'heading'
              : tag === 'select' ? 'combobox'
                : 'textbox';
        staticNodes.push({ role, tag, ariaLabel: aria, testId, text: inner, disabled: /\bdisabled\b/i.test(attrs), rect: null });
      }
      snapshot = {
        title: titleMatch ? titleMatch[1].trim() : '',
        nodeCount: staticNodes.length,
        interactiveCount: staticNodes.filter(n => ['button', 'link', 'textbox', 'combobox'].includes(n.role)).length,
        blankRender: !built.hasHtml || (staticNodes.length === 0 && !htmlSrc.replace(/<[^>]+>/g, '').trim()),
        bodyTextPreview: '',
        nodes: staticNodes,
        layoutIssues: { zeroSizeInteractive: [], overlappingInteractive: [] },
        consoleErrors: [],
        uncaughtErrors: diagErrors,
        staticFallback: true,
        capturedAt: new Date().toISOString(),
      };
    }

    const diff = prevSnapshot && includeDiff ? diffPreviewSnapshots(prevSnapshot, snapshot) : null;
    const errorCount = (snapshot.consoleErrors?.length || 0) + (snapshot.uncaughtErrors?.length || 0);
    const layoutIssueCount =
      (snapshot.layoutIssues?.zeroSizeInteractive?.length || 0) +
      (snapshot.layoutIssues?.overlappingInteractive?.length || 0) +
      (snapshot.blankRender ? 1 : 0);
    const hasIssues = errorCount > 0 || layoutIssueCount > 0;

    return {
      ok: !hasIssues,
      hasIssues,
      tool: name,
      label,
      entryPath: built.entryPath,
      inlinedFiles: built.inlinedFiles,
      snapshot,
      diff,
      output: ensureNonEmptyToolOutput(formatPreviewSnapshot(snapshot, diff)),
    };
  }

  // run_command shim
  const parsedCmd = parseRunCommandShim(args.command ?? args.cmd ?? '');
  if (!parsedCmd.ok) {
    return { ok: false, tool: name, label, output: `ERROR: ${parsedCmd.error}` };
  }

  const handlers = {
    run: context?.onRun,
    test: context?.onTest,
    check: context?.onCheck,
    diff: context?.onDiff,
  };
  const customHandler = handlers[parsedCmd.action];
  if (typeof customHandler === 'function') {
    try {
      const result = await customHandler(parsedCmd, { files: filesMap, baseFiles: baseFilesMap });
      if (result && typeof result === 'object' && 'output' in result) {
        return {
          ok: result.ok !== false,
          tool: name,
          action: parsedCmd.action,
          label,
          ...result,
          output: ensureNonEmptyToolOutput(
            result.output,
            `OK: command "${parsedCmd.action}" succeeded with no output`
          ),
        };
      }
      return {
        ok: true,
        tool: name,
        action: parsedCmd.action,
        label,
        output: ensureNonEmptyToolOutput(
          result,
          `OK: command "${parsedCmd.action}" succeeded with no output`
        ),
      };
    } catch (err) {
      return {
        ok: false,
        tool: name,
        action: parsedCmd.action,
        label,
        output: `ERROR: command "${parsedCmd.action}" threw: ${err?.message || String(err)}`,
      };
    }
  }

  if (parsedCmd.action === 'check') {
    const check = buildWorkspaceDiagnosticsOutput(filesMap, parsedCmd.target);
    return { ok: check.ok, tool: name, action: 'check', label, output: ensureNonEmptyToolOutput(check.output) };
  }
  if (parsedCmd.action === 'diff') {
    const diff = buildWorkspaceDiffOutput(filesMap, baseFilesMap, parsedCmd.target);
    return { ok: diff.ok, tool: name, action: 'diff', label, output: ensureNonEmptyToolOutput(diff.output) };
  }

  return {
    ok: true,
    tool: name,
    action: parsedCmd.action,
    label,
    output: ensureNonEmptyToolOutput(
      `OK: command "${parsedCmd.action}" succeeded with no output`
    ),
  };
}

const OBSERVATION_PLACEHOLDER_RE = /^\[[^\]]+\s—\s\d+\s(?:line|lines|char|chars)\somitted;\s[^\]]+\]$/;

/**
 * Cheap deterministic token estimate (~4 chars/token) with zero API round-trips.
 */
export function estimateTokens(value = '') {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  if (!text.length) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Identifies tool output messages across common agent message shapes.
 */
export function isToolObservationMessage(msg) {
  if (!msg || typeof msg !== 'object') return false;
  const role = String(msg.role || '').toLowerCase();
  if (role === 'tool' || role === 'function') return true;
  if (msg.type === 'tool_result' || msg.kind === 'tool_result') return true;
  if (msg.isToolOutput === true) return true;
  return false;
}

export function isMaskedObservationText(text = '') {
  return typeof text === 'string' && OBSERVATION_PLACEHOLDER_RE.test(text.trim());
}

function getObservationText(msg) {
  if (!msg || typeof msg !== 'object') return '';
  if (typeof msg.content === 'string') return msg.content;
  if (typeof msg.output === 'string') return msg.output;
  if (msg.content === null || msg.content === undefined) {
    return msg.output === null || msg.output === undefined ? '' : JSON.stringify(msg.output);
  }
  return JSON.stringify(msg.content);
}

function extractToolAndTarget(msg = {}) {
  const explicitTool = String(msg.tool || msg.toolName || msg.name || '').trim();
  const explicitPath = normalizeWorkspacePath(msg.path || msg.args?.path || '');
  const label = String(msg.label || msg.toolLabel || '').trim();

  let tool = explicitTool;
  let target = explicitPath;

  if (!tool && label) {
    const match = label.match(/^([a-zA-Z0-9_]+)\((.*)\)$/);
    if (match) {
      tool = match[1];
      if (!target) {
        const inner = match[2].trim();
        if (tool === 'read_file' || tool === 'write_file' || tool === 'edit_file') {
          target = normalizeWorkspacePath(inner.split(',')[0].replace(/^["']|["']$/g, ''));
        } else if (tool === 'search_files') {
          const pat = inner.match(/^"([^"]*)"/);
          target = pat ? `"${pat[1]}"` : '';
        } else if (tool === 'run_command') {
          const cmd = inner.match(/^"([^"]*)"/);
          target = cmd ? `"${cmd[1]}"` : '';
        }
      }
    }
  }

  if (!target) {
    if (tool === 'search_files' && msg.args?.pattern) {
      target = `"${String(msg.args.pattern).slice(0, 48)}"`;
    } else if (tool === 'run_command' && (msg.args?.command || msg.args?.cmd)) {
      target = `"${String(msg.args.command || msg.args.cmd).trim().slice(0, 48)}"`;
    } else if (tool === 'list_files' && msg.args?.glob) {
      target = String(msg.args.glob);
    }
  }

  return { tool: tool || 'tool', target };
}

function getObservationHint(toolName = '') {
  switch (toolName) {
    case 'read_file':
      return 're-read if needed';
    case 'search_files':
    case 'run_command':
    case 'list_files':
    case 'inspect_preview':
      return 're-run if needed';
    case 'write_file':
    case 'edit_file':
      return 're-read if needed';
    default:
      return 're-read if needed';
  }
}

/**
 * Deterministic compact placeholder for masked tool observations.
 * Example: "[read_file src/a.js — 142 lines omitted; re-read if needed]"
 */
export function buildObservationPlaceholder(input = {}) {
  const rawText = typeof input.content === 'string'
    ? input.content
    : typeof input.output === 'string'
      ? input.output
      : getObservationText(input);
  const { tool, target } = extractToolAndTarget(input);
  const normalized = String(rawText ?? '').replace(/\r\n/g, '\n');
  const lineCount = normalized.length === 0 ? 0 : normalized.split('\n').length;
  const charCount = normalized.length;
  const countLabel = lineCount <= 1 && charCount > 120
    ? `${charCount} chars`
    : `${lineCount} line${lineCount === 1 ? '' : 's'}`;
  const hint = input.hint || getObservationHint(tool);
  const head = target ? `${tool} ${target}` : tool;
  return `[${head} — ${countLabel} omitted; ${hint}]`;
}

function groupObservationBatches(messages) {
  const toolIndices = [];
  for (let i = 0; i < messages.length; i += 1) {
    if (isToolObservationMessage(messages[i])) toolIndices.push(i);
  }
  if (toolIndices.length === 0) {
    return { indexToTurn: new Map(), totalTurns: 0 };
  }

  const allHaveNumericTurn = toolIndices.every(
    i => typeof messages[i]?.turn === 'number' && Number.isFinite(messages[i].turn)
  );
  const indexToTurn = new Map();

  if (allHaveNumericTurn) {
    const distinctTurns = Array.from(new Set(toolIndices.map(i => messages[i].turn))).sort((a, b) => a - b);
    const turnRank = new Map(distinctTurns.map((t, idx) => [t, idx]));
    for (const i of toolIndices) {
      indexToTurn.set(i, turnRank.get(messages[i].turn));
    }
    return { indexToTurn, totalTurns: distinctTurns.length };
  }

  // Group contiguous tool outputs (allowing parallel calls in the same assistant step to share a turn).
  let batchIdx = -1;
  let prevWasTool = false;
  for (let i = 0; i < messages.length; i += 1) {
    if (isToolObservationMessage(messages[i])) {
      if (!prevWasTool) batchIdx += 1;
      indexToTurn.set(i, batchIdx);
      prevWasTool = true;
    } else {
      prevWasTool = false;
    }
  }
  return { indexToTurn, totalTurns: batchIdx + 1 };
}

/**
 * Replaces naive `agentMessages.slice(-12)` with deterministic Observation Masking
 * ("The Complexity Trap", arXiv:2508.21433):
 * - Keeps the full skeleton of user prompts, assistant actions, and tool call labels intact.
 * - Masks only tool observation payloads older than `keepLastTurns` (default K = 3).
 * - Never mutates input messages and is idempotent on already-masked placeholders.
 */
export function maskOldObservations(messages = [], options = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const rawK = Number(options?.keepLastTurns);
  const keepLastTurns = Number.isFinite(rawK) && rawK >= 0
    ? Math.floor(rawK)
    : DEFAULT_OBSERVATION_MASK_WINDOW;
  const enabled = options?.enabled !== false;
  const forceMask = Boolean(options?.forceMask);

  const { indexToTurn, totalTurns } = groupObservationBatches(list);
  const cutoffTurn = totalTurns - keepLastTurns;

  let originalChars = 0;
  let maskedChars = 0;
  let maskedCount = 0;
  let keptCount = 0;
  let skippedShortCount = 0;

  const maskedMessages = list.map((msg, idx) => {
    if (!msg || typeof msg !== 'object') return msg;

    const isTool = isToolObservationMessage(msg);
    if (!isTool) {
      const text = getObservationText(msg);
      originalChars += text.length;
      maskedChars += text.length;
      return { ...msg };
    }

    const rawText = getObservationText(msg);
    originalChars += rawText.length;

    const alreadyMasked = Boolean(msg.masked) || isMaskedObservationText(rawText);
    const turnIdx = indexToTurn.get(idx) ?? 0;
    const isOld = turnIdx < cutoffTurn;

    if (!enabled || !isOld || alreadyMasked) {
      maskedChars += rawText.length;
      if (alreadyMasked) {
        maskedCount += 1;
      } else {
        keptCount += 1;
      }
      return { ...msg };
    }

    const placeholder = buildObservationPlaceholder(msg);
    if (!forceMask && placeholder.length >= rawText.length) {
      maskedChars += rawText.length;
      keptCount += 1;
      skippedShortCount += 1;
      return { ...msg };
    }

    maskedChars += placeholder.length;
    maskedCount += 1;

    const field = typeof msg.content === 'string' || !('output' in msg) ? 'content' : 'output';
    return {
      ...msg,
      [field]: placeholder,
      masked: true,
      originalChars: rawText.length,
      originalLines: rawText.length === 0 ? 0 : rawText.replace(/\r\n/g, '\n').split('\n').length,
    };
  });

  const savedChars = Math.max(0, originalChars - maskedChars);
  const savedPct = originalChars > 0 ? Math.round((savedChars / originalChars) * 100) : 0;

  return {
    messages: maskedMessages,
    stats: {
      enabled,
      keepLastTurns,
      totalMessages: list.length,
      totalTurns,
      maskedCount,
      keptCount,
      skippedShortCount,
      originalChars,
      maskedChars,
      savedChars,
      savedPct,
      estimatedOriginalTokens: originalChars > 0 ? Math.ceil(originalChars / 4) : 0,
      estimatedMaskedTokens: maskedChars > 0 ? Math.ceil(maskedChars / 4) : 0,
    },
  };
}

/**
 * Drop-in replacement for `state.agentMessages.slice(-12)` in agent prompt submission loops.
 * Preserves all user prompts, assistant actions, and tool call labels while masking old tool outputs.
 */
export function prepareAgentContext(agentMessages = [], options = {}) {
  return maskOldObservations(agentMessages, options);
}

// ---------------------------------------------------------------------------
// Step 3: Type-Aware Compaction Rules
// (arXiv:2608.22752, arXiv:2609.26779, arXiv:2610.18835)
// ---------------------------------------------------------------------------

export const CONTEXT_BUCKETS = Object.freeze(['rule', 'state', 'log']);
export const CONTEXT_SOURCES = Object.freeze(['user', 'system', 'assistant', 'tool']);

const RULE_PREFIX_RE = /^(?:\/rule\b|(?:rule|constraint|policy|permission(?:\s+mode)?|requirement|standing\s+rule)\s*:|(?:always|never|must|do\s+not)\b)/i;
const STATE_TYPE_SET = new Set(['state', 'workspace_state', 'status_snapshot']);

/**
 * Identifies an existing compaction span so we never recursively re-compact prior compactions.
 */
export function isCompactionSpan(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.type === 'compaction_span' || entry.isCompactionSpan === true) return true;
  if (typeof entry.spanId === 'string' && entry.spanId.startsWith('compact-')) return true;
  return false;
}

/**
 * Resolves immutable provenance source tag ([user], [system], [assistant], or [tool]).
 * Tool outputs can never be promoted to [user] or [system], preventing compaction laundering.
 */
export function resolveSourceTag(entry = {}) {
  if (!entry || typeof entry !== 'object') return 'user';
  if (isToolObservationMessage(entry)) return 'tool';
  const rawRole = String(entry.role || '').toLowerCase();
  if (rawRole === 'tool' || rawRole === 'function') return 'tool';
  const rawSource = String(entry.source || '').toLowerCase().replace(/^\[|\]$/g, '').trim();
  if (rawSource === 'tool' || rawSource === 'function') return 'tool';
  if (rawRole === 'system' || rawSource === 'system') return 'system';
  if (rawRole === 'assistant' || rawSource === 'assistant') return 'assistant';
  return 'user';
}

/**
 * Assigns each entry to one of 3 buckets:
 * - 'rule': repo rules, permission mode, user constraints (never dropped or paraphrased)
 * - 'state': modified files, latest test/diag status (kept verbatim/structured)
 * - 'log': tool outputs & transient chatter (eligible for masking/dropping on /compact)
 *
 * Security invariant: source === 'tool' is ALWAYS bucketed as 'log' and trusted: false.
 */
export function classifyContextEntry(entry = {}) {
  const source = resolveSourceTag(entry);
  if (source === 'tool') {
    return { bucket: 'log', source: 'tool', trusted: false };
  }
  if (isCompactionSpan(entry)) {
    return { bucket: 'log', source: 'system', trusted: true, isCompaction: true };
  }

  const explicitBucket = String(entry.bucket || '').toLowerCase();
  const entryType = String(entry.type || entry.kind || '').toLowerCase();
  const text = getObservationText(entry).trim();

  if (STATE_TYPE_SET.has(entryType) || explicitBucket === 'state') {
    return { bucket: 'state', source, trusted: true };
  }
  if (
    explicitBucket === 'rule' ||
    entryType === 'rule' ||
    entryType === 'permission' ||
    entry.pinned === true ||
    source === 'system'
  ) {
    return { bucket: 'rule', source, trusted: true };
  }
  if (source === 'user' && RULE_PREFIX_RE.test(text)) {
    return { bucket: 'rule', source: 'user', trusted: true };
  }
  return { bucket: 'log', source, trusted: source === 'user' || source === 'system' };
}

export function formatSourceTag(entry = {}) {
  const cls = classifyContextEntry(entry);
  return `[${cls.source}] [${cls.bucket}]`;
}

/**
 * Deterministically derives a verbatim structured `state` snapshot from tool history
 * and optional workspace overrides (without promoting untrusted tool text into `rule`).
 */
export function deriveWorkspaceState(entries = [], overrides = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const modifiedSet = new Set(
    Array.isArray(overrides?.modifiedFiles)
      ? overrides.modifiedFiles.map(p => normalizeWorkspacePath(p)).filter(Boolean)
      : []
  );

  let latestCheckStatus = overrides?.latestCheckStatus ?? null;
  let latestTestStatus = overrides?.latestTestStatus ?? null;
  let permissionMode = overrides?.permissionMode ?? null;
  let lastTurn = 0;

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const t = Number(entry.turn);
    if (Number.isFinite(t) && t > lastTurn) lastTurn = t;

    const src = resolveSourceTag(entry);
    if (src !== 'tool' && STATE_TYPE_SET.has(String(entry.type || '').toLowerCase()) && entry.data && typeof entry.data === 'object') {
      if (Array.isArray(entry.data.modifiedFiles)) {
        for (const f of entry.data.modifiedFiles) {
          const clean = normalizeWorkspacePath(f);
          if (clean) modifiedSet.add(clean);
        }
      }
      if (!latestCheckStatus && entry.data.latestCheckStatus && entry.data.latestCheckStatus !== 'none') {
        latestCheckStatus = String(entry.data.latestCheckStatus);
      }
      if (!latestTestStatus && entry.data.latestTestStatus && entry.data.latestTestStatus !== 'none') {
        latestTestStatus = String(entry.data.latestTestStatus);
      }
      if (!permissionMode && entry.data.permissionMode) {
        permissionMode = String(entry.data.permissionMode);
      }
      if (Number.isFinite(Number(entry.data.lastTurn)) && Number(entry.data.lastTurn) > lastTurn) {
        lastTurn = Number(entry.data.lastTurn);
      }
      continue;
    }

    if (src !== 'tool') continue;

    const tool = String(entry.tool || entry.toolName || '').trim();
    const rel = normalizeWorkspacePath(entry.path || entry.args?.path || '');
    const ok = entry.ok !== false;
    if ((tool === 'write_file' || tool === 'edit_file') && rel && ok) {
      modifiedSet.add(rel);
    }
    if (tool === 'run_command') {
      const cmdRaw = String(entry.args?.command || entry.args?.cmd || entry.action || '');
      const parsed = cmdRaw ? parseRunCommandShim(cmdRaw) : { ok: false, action: '' };
      const action = parsed.ok ? parsed.action : String(entry.action || '').toLowerCase();
      if (action === 'check') {
        latestCheckStatus = ok ? 'passed' : 'failed';
      } else if (action === 'test') {
        latestTestStatus = ok ? 'passed' : 'failed';
      }
    }
  }

  const modifiedFiles = Array.from(modifiedSet).sort();
  const structured = {
    modifiedFiles,
    latestCheckStatus: latestCheckStatus || 'none',
    latestTestStatus: latestTestStatus || 'none',
    permissionMode: String(permissionMode || 'standard'),
    lastTurn,
  };

  const parts = [
    `modifiedFiles: ${modifiedFiles.length ? modifiedFiles.join(', ') : '(none)'}`,
    `check: ${structured.latestCheckStatus}`,
    `tests: ${structured.latestTestStatus}`,
    `permissionMode: ${structured.permissionMode}`,
  ];

  return {
    role: 'system',
    source: 'system',
    type: 'workspace_state',
    bucket: 'state',
    turn: lastTurn || undefined,
    data: structured,
    content: parts.join(' | '),
  };
}

/**
 * Type-aware `/compact`:
 * - Keeps all `rule` entries 100% verbatim (never dropped or paraphrased).
 * - Keeps `state` verbatim and structured.
 * - Preserves all prior `compaction_span` entries untouched (never recursively re-compacts).
 * - Appends a single new compact masked span covering only newly compacted `log` entries.
 * - Preserves `[user]` / `[system]` / `[assistant]` / `[tool]` provenance tags.
 */
export function compactContext(entries = [], options = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const rawKeep = Number(options?.keepLastLogTurns);
  const keepLastLogTurns = Number.isFinite(rawKeep) && rawKeep >= 0 ? Math.floor(rawKeep) : 0;
  const includeDerivedState = options?.includeDerivedState !== false;

  const rules = [];
  const states = [];
  const priorSpans = [];
  const uncompactedLogs = [];

  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object') continue;
    const cls = classifyContextEntry(raw);
    const tagged = {
      ...raw,
      source: cls.source,
      bucket: cls.bucket,
      trusted: cls.trusted,
    };

    if (isCompactionSpan(raw)) {
      priorSpans.push(tagged);
    } else if (cls.bucket === 'rule') {
      rules.push(tagged);
    } else if (cls.bucket === 'state') {
      states.push(tagged);
    } else {
      uncompactedLogs.push(tagged);
    }
  }

  // Separate uncompacted logs into compactable vs kept recent turns (if keepLastLogTurns > 0).
  let toCompact = uncompactedLogs;
  let keptRecentLogs = [];
  if (keepLastLogTurns > 0 && uncompactedLogs.length > 0) {
    const distinctTurns = Array.from(
      new Set(uncompactedLogs.map((e, idx) => (typeof e.turn === 'number' ? e.turn : idx)))
    ).sort((a, b) => a - b);
    const keepThreshold = distinctTurns.length > keepLastLogTurns
      ? distinctTurns[distinctTurns.length - keepLastLogTurns]
      : -Infinity;
    toCompact = [];
    keptRecentLogs = [];
    uncompactedLogs.forEach((e, idx) => {
      const t = typeof e.turn === 'number' ? e.turn : idx;
      if (t >= keepThreshold) keptRecentLogs.push(e);
      else toCompact.push(e);
    });
  }

  const nextSpanIndex = priorSpans.reduce((max, s) => {
    const idx = Number(s.spanIndex);
    return Number.isFinite(idx) && idx > max ? idx : max;
  }, 0) + 1;

  let appendedSpan = null;
  if (toCompact.length > 0) {
    const turnNums = toCompact
      .map(e => Number(e.turn))
      .filter(n => Number.isFinite(n));
    const minTurn = turnNums.length ? Math.min(...turnNums) : null;
    const maxTurn = turnNums.length ? Math.max(...turnNums) : null;
    const rangeLabel = minTurn !== null
      ? (minTurn === maxTurn ? `turn ${minTurn}` : `turns ${minTurn}-${maxTurn}`)
      : `${toCompact.length} entries`;

    const maskedRefs = toCompact.map(e => {
      if (e.source === 'tool') {
        const placeholder = isMaskedObservationText(getObservationText(e))
          ? getObservationText(e).trim()
          : buildObservationPlaceholder(e);
        return `[tool] ${placeholder}`;
      }
      const snippet = getObservationText(e).replace(/\s+/g, ' ').trim().slice(0, 72);
      const label = e.label ? ` (${e.label})` : '';
      return `[${e.source}]${label} ${snippet}`.trim();
    });

    const summaryLines = [
      `[compaction #${nextSpanIndex} — ${rangeLabel}, ${toCompact.length} log item(s) masked; rules & state untouched]`,
      ...maskedRefs.map(r => `  - ${r}`),
    ];

    appendedSpan = {
      role: 'system',
      source: 'system',
      type: 'compaction_span',
      bucket: 'log',
      trusted: true,
      isCompactionSpan: true,
      spanId: `compact-${nextSpanIndex}`,
      spanIndex: nextSpanIndex,
      turnRange: minTurn !== null ? [minTurn, maxTurn] : null,
      entriesCount: toCompact.length,
      maskedRefs,
      content: summaryLines.join('\n'),
    };
  }

  const finalStates = includeDerivedState
    ? [deriveWorkspaceState(list, options?.stateOverrides)]
    : states;

  const compactedMessages = [
    ...rules,
    ...finalStates,
    ...priorSpans,
    ...(appendedSpan ? [appendedSpan] : []),
    ...keptRecentLogs,
  ];

  const originalChars = list.reduce((sum, m) => sum + getObservationText(m).length, 0);
  const compactedChars = compactedMessages.reduce((sum, m) => sum + getObservationText(m).length, 0);
  const savedChars = Math.max(0, originalChars - compactedChars);
  const savedPct = originalChars > 0 ? Math.round((savedChars / originalChars) * 100) : 0;

  return {
    messages: compactedMessages,
    appendedSpan,
    buckets: {
      ruleCount: rules.length,
      stateCount: finalStates.length,
      priorSpanCount: priorSpans.length,
      totalSpanCount: priorSpans.length + (appendedSpan ? 1 : 0),
      compactedLogCount: toCompact.length,
      keptLogCount: keptRecentLogs.length,
    },
    stats: {
      originalMessages: list.length,
      compactedMessages: compactedMessages.length,
      originalChars,
      compactedChars,
      savedChars,
      savedPct,
      estimatedOriginalTokens: originalChars > 0 ? Math.ceil(originalChars / 4) : 0,
      estimatedCompactedTokens: compactedChars > 0 ? Math.ceil(compactedChars / 4) : 0,
    },
  };
}

/**
 * Formats messages with explicit, tamper-evident `[source] [bucket]` provenance headers.
 */
export function formatCompactedContext(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) return '';
  return list
    .map(entry => {
      const turnTag = typeof entry?.turn === 'number' ? ` #${entry.turn}` : '';
      if (isCompactionSpan(entry)) {
        return `[system] [compaction${entry.spanIndex ? ` #${entry.spanIndex}` : ''}]\n${getObservationText(entry)}`;
      }
      const cls = classifyContextEntry(entry);
      const label = entry?.label ? ` ${entry.label}` : '';
      const body = getObservationText(entry);
      return `[${cls.source}] [${cls.bucket}${turnTag}]${label}\n${body}`.trim();
    })
    .join('\n\n');
}

/**
 * Lightweight slash-command parser for `/compact`, `/rule <text>`, and `/fix <task>`.
 */
export function parseContextCommand(raw = '') {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { matched: false, command: '', arg: '' };
  if (/^\/compact\b/i.test(trimmed)) {
    return { matched: true, command: 'compact', arg: trimmed.slice(8).trim() };
  }
  if (/^\/rule\b/i.test(trimmed)) {
    const arg = trimmed.slice(5).trim();
    return { matched: true, command: 'rule', arg };
  }
  const fix = parseFixCommand(trimmed);
  if (fix.matched) {
    return { matched: true, command: 'fix', arg: fix.task };
  }
  return { matched: false, command: '', arg: '' };
}

/**
 * Step 5: Lightweight 3-phase Agentless pipeline (arXiv:2407.01489, arXiv:2410.14684, arXiv:2503.09089):
 * 1) Localize: BM25 + 10-iteration Personalized PageRank over the in-memory import/symbol graph.
 * 2) Repair: execute proposed minimal patch(es) through the syntax-gated tool executor.
 * 3) Validate: run static diagnostics (`check`) and optional tests (`test`).
 */
export async function runAgentlessFixPipeline(options = {}) {
  const task = String(options?.task || '').trim();
  const filesMap = normalizeFilesMap(options?.files);
  const baseFilesMap = normalizeFilesMap(options?.baseFiles || filesMap);
  const graph = options?.graph?.nodes instanceof Map ? options.graph : buildCodeGraph(filesMap);
  const topK = Number(options?.topK) || 5;

  // Phase 1: Localize top 3-5 structurally relevant files/symbols deterministically.
  const localized = localizeRelevantFiles(graph, task, {
    files: filesMap,
    topK,
    iterations: options?.iterations,
  });

  // Phase 2: Repair (apply proposed minimal patch(es), or return localized plan if none provided).
  const patchResults = [];
  let repairOk = true;
  if (typeof options?.proposePatch === 'function') {
    const rawProposal = await options.proposePatch({ task, localized, graph, files: filesMap });
    const patches = Array.isArray(rawProposal) ? rawProposal : (rawProposal ? [rawProposal] : []);
    const useAdmissionGate = options?.permissionMode === 'auto' || options?.admissionGate === true;
    for (const patch of patches) {
      if (!patch || typeof patch !== 'object') continue;
      const toolCtx = {
        files: filesMap,
        baseFiles: baseFilesMap,
        permissionMode: options?.permissionMode || 'standard',
        forceAdmissionGate: Boolean(options?.admissionGate),
        maxRetries: options?.maxRetries,
        onCommitFile: options?.onCommitFile,
        onRollbackFile: options?.onRollbackFile,
        onDeleteFile: options?.onDeleteFile,
        onTest: options?.onTest,
        onRetry: options?.onRetry,
      };
      const res = useAdmissionGate
        ? await runWithAdmissionGate(patch, toolCtx)
        : await executeAgentToolCall(patch, toolCtx);
      patchResults.push(res);
      if (!res.ok) {
        repairOk = false;
        break;
      }
    }
  }

  // Phase 3: Validate via static diagnostics check + optional test runner.
  const checkRes = await executeAgentToolCall(
    { name: 'run_command', args: { command: 'check' } },
    { files: filesMap, baseFiles: baseFilesMap, onCheck: options?.onCheck }
  );
  const shouldRunTests = Boolean(options?.onTest) || Array.from(filesMap.keys()).some(p => /\.test\./i.test(p));
  const testRes = shouldRunTests
    ? await executeAgentToolCall(
        { name: 'run_command', args: { command: 'test' } },
        { files: filesMap, baseFiles: baseFilesMap, onTest: options?.onTest }
      )
    : null;

  const validateOk = checkRes.ok && (!testRes || testRes.ok);
  const ok = repairOk && validateOk;

  const lines = [
    `[1. LOCALIZE] ${localized.promptContext}`,
    '',
    patchResults.length
      ? `[2. REPAIR] ${patchResults.map(r => `${r.ok ? 'OK' : 'FAIL'} ${r.label}: ${r.output}`).join('\n')}`
      : `[2. REPAIR] Plan ready (${localized.results.length} target file(s) attached; no patch applied).`,
    '',
    `[3. VALIDATE] ${checkRes.output}${testRes ? `\n${testRes.output}` : ''}`,
  ];

  return {
    ok,
    task,
    graphStats: graph.stats,
    phases: {
      localize: localized,
      repair: { ok: repairOk, patches: patchResults },
      validate: { ok: validateOk, check: checkRes, test: testRes },
    },
    output: lines.join('\n'),
  };
}

// ---------------------------------------------------------------------------
// Step 7: External Admission Check (Detect -> Heal -> Validate)
// Paper: Self-Healing Harness for Runtime Oversight of Agent Self-Modification
// (arXiv:2609.24130)
// ---------------------------------------------------------------------------

export const DEFAULT_ADMISSION_MAX_RETRIES = 1;

const MUTATING_TOOLS = new Set(['write_file', 'edit_file']);
const TEST_FILE_RE = /(?:^tests?\/|\.(?:test|spec)\.(?:js|mjs|cjs|ts|tsx|jsx)$)/i;

export function hasTestFiles(filesInput) {
  const map = normalizeFilesMap(filesInput);
  for (const rel of map.keys()) {
    if (TEST_FILE_RE.test(rel)) return true;
  }
  return false;
}

/**
 * Measures the workspace diagnostic + test error baseline for admission checks.
 */
export async function measureWorkspaceAdmissionBaseline(filesInput, options = {}) {
  const filesMap = normalizeFilesMap(filesInput);
  const failingFiles = [];
  for (const [rel, content] of filesMap.entries()) {
    const diag = runStaticDiagnostics(content, rel);
    if (!diag.ok) {
      failingFiles.push({ path: rel, summary: diag.summary });
    }
  }
  const diagErrorCount = failingFiles.length;
  const diagOutput = diagErrorCount === 0
    ? `OK: check passed across ${filesMap.size} file(s) (0 syntax errors).`
    : `CHECK FAILED (${diagErrorCount} file(s)):\n${failingFiles.map(f => f.summary).join('\n')}`;

  let testErrorCount = 0;
  let testOutput = '';
  let testRan = false;
  const shouldRunTests = typeof options?.onTest === 'function' && (options?.alwaysRunTests !== false || hasTestFiles(filesMap));
  if (shouldRunTests) {
    testRan = true;
    try {
      const raw = await options.onTest({ files: filesMap });
      if (raw && typeof raw === 'object') {
        const ok = raw.ok !== false;
        const explicitCount = Number(raw.errorCount);
        testErrorCount = ok ? 0 : (Number.isFinite(explicitCount) && explicitCount > 0 ? Math.floor(explicitCount) : 1);
        testOutput = ensureNonEmptyToolOutput(raw.output, ok ? 'OK: tests passed.' : 'TEST FAILED');
      } else {
        testOutput = ensureNonEmptyToolOutput(raw, 'OK: tests passed.');
      }
    } catch (err) {
      testErrorCount = 1;
      testOutput = `TEST ERROR: ${err?.message || String(err)}`;
    }
  }

  const errorCount = diagErrorCount + testErrorCount;
  return {
    ok: errorCount === 0,
    errorCount,
    diagErrorCount,
    testErrorCount,
    failingFiles,
    diagOutput,
    testRan,
    testOutput,
  };
}

/**
 * Formats a compact regression diff between pre-edit baseline and post-edit validation.
 */
export function formatAdmissionDiff(baseline = {}, after = {}) {
  const bErr = Number(baseline?.errorCount) || 0;
  const aErr = Number(after?.errorCount) || 0;
  const delta = aErr - bErr;
  const deltaLabel = delta >= 0 ? `+${delta}` : String(delta);
  const lines = [`Admission delta: ${bErr} -> ${aErr} error(s) (${deltaLabel})`];

  const prevByPath = new Map(
    (Array.isArray(baseline?.failingFiles) ? baseline.failingFiles : []).map(f => [f.path, f.summary])
  );
  const newDiags = (Array.isArray(after?.failingFiles) ? after.failingFiles : []).filter(
    f => !prevByPath.has(f.path) || prevByPath.get(f.path) !== f.summary
  );
  if (newDiags.length > 0) {
    lines.push('New diagnostic failure(s):');
    for (const d of newDiags) {
      lines.push(`  - ${d.summary}`);
    }
  }

  const bTest = Number(baseline?.testErrorCount) || 0;
  const aTest = Number(after?.testErrorCount) || 0;
  if (aTest > bTest && after?.testOutput) {
    lines.push('Test regression:');
    for (const row of String(after.testOutput).split(/\r?\n/).slice(0, 12)) {
      lines.push(`  ${row}`);
    }
  }

  return lines.join('\n');
}

/**
 * Wraps auto-mode file mutations (`write_file`, `edit_file`) in an external
 * Detect -> Heal -> Validate admission gate:
 * 1) Snapshot touched file(s) and measure pre-edit diagnostic/test baseline.
 * 2) Apply mutation through the syntax-gated tool executor.
 * 3) Re-run diagnostics and tests; if error count increases, automatically
 *    roll back to the snapshot and optionally perform one bounded retry.
 */
export async function runWithAdmissionGate(toolCall = {}, context = {}) {
  const name = String(toolCall?.name || '').trim();
  const isAuto = context?.permissionMode === 'auto' || context?.forceAdmissionGate === true;
  if (!isAuto || !MUTATING_TOOLS.has(name)) {
    return executeAgentToolCall(toolCall, context);
  }

  const filesMap = normalizeFilesMap(context?.files);
  const rawMax = Number(context?.maxRetries);
  const maxRetries = Number.isFinite(rawMax) && rawMax >= 0
    ? Math.floor(rawMax)
    : DEFAULT_ADMISSION_MAX_RETRIES;

  const baseline = await measureWorkspaceAdmissionBaseline(filesMap, {
    onTest: context?.onTest,
    alwaysRunTests: context?.alwaysRunTests,
  });

  const commitFn = typeof context?.onCommitFile === 'function'
    ? context.onCommitFile
    : (rel, content) => { filesMap.set(rel, content); };
  const rollbackFn = typeof context?.onRollbackFile === 'function'
    ? context.onRollbackFile
    : (rel, content) => commitFn(rel, content, { op: 'rollback', reason: 'admission_gate' });
  const deleteFn = typeof context?.onDeleteFile === 'function'
    ? context.onDeleteFile
    : rel => { filesMap.delete(rel); };

  let currentCall = toolCall;
  let lastResult = null;
  let lastDiff = '';
  let totalAttempts = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    totalAttempts = attempt + 1;
    const targetRel = normalizeWorkspacePath(currentCall?.args?.path || '');
    const snapshot = new Map();
    if (targetRel) {
      snapshot.set(targetRel, {
        existed: filesMap.has(targetRel),
        content: filesMap.has(targetRel) ? filesMap.get(targetRel) : '',
      });
    }

    const trackedCommit = async (rel, content, meta) => {
      const clean = normalizeWorkspacePath(rel);
      if (clean && !snapshot.has(clean)) {
        snapshot.set(clean, {
          existed: filesMap.has(clean),
          content: filesMap.has(clean) ? filesMap.get(clean) : '',
        });
      }
      filesMap.set(clean || rel, content);
      if (typeof context?.onCommitFile === 'function') {
        await context.onCommitFile(clean || rel, content, meta);
      }
    };

    const res = await executeAgentToolCall(currentCall, {
      ...context,
      files: filesMap,
      onCommitFile: trackedCommit,
    });
    lastResult = res;

    // Pre-commit syntax gate rejected before mutating disk; allow bounded retry if provided.
    if (!res.ok) {
      if (res.gated && attempt < maxRetries && typeof context?.onRetry === 'function') {
        lastDiff = `Syntax gate rejected before save:\n${res.output}`;
        const retryCall = await context.onRetry({
          previousCall: currentCall,
          result: res,
          baseline,
          after: null,
          diff: lastDiff,
          attempt: attempt + 1,
          rolledBack: false,
        });
        if (retryCall && typeof retryCall === 'object') {
          currentCall = retryCall;
          continue;
        }
      }
      return {
        ...res,
        rolledBack: false,
        admission: {
          checked: true,
          admitted: false,
          rolledBack: false,
          gated: Boolean(res.gated),
          attempts: totalAttempts,
          maxRetries,
          baselineErrors: baseline.errorCount,
          afterErrors: baseline.errorCount,
          testRan: baseline.testRan,
          diff: lastDiff,
        },
      };
    }

    // Validate post-edit workspace state against pre-edit baseline.
    const after = await measureWorkspaceAdmissionBaseline(filesMap, {
      onTest: context?.onTest,
      alwaysRunTests: context?.alwaysRunTests,
    });

    if (after.errorCount <= baseline.errorCount) {
      const note = `[admission] ADMITTED (errors: ${baseline.errorCount} -> ${after.errorCount}${after.testRan ? '; tests checked' : ''}${totalAttempts > 1 ? `; recovered on retry ${totalAttempts - 1}` : ''})`;
      return {
        ...res,
        rolledBack: false,
        admission: {
          checked: true,
          admitted: true,
          rolledBack: false,
          attempts: totalAttempts,
          maxRetries,
          baselineErrors: baseline.errorCount,
          afterErrors: after.errorCount,
          testRan: after.testRan,
          diff: '',
        },
        output: ensureNonEmptyToolOutput(`${res.output}\n${note}`),
      };
    }

    // Detect regression -> Heal via automatic rollback of all touched files.
    const rolledBackPaths = [];
    for (const [rel, prev] of snapshot.entries()) {
      if (prev.existed) {
        filesMap.set(rel, prev.content);
        await rollbackFn(rel, prev.content, { op: 'rollback', reason: 'admission_regression' });
      } else {
        filesMap.delete(rel);
        await deleteFn(rel, { op: 'delete', reason: 'admission_regression' });
      }
      rolledBackPaths.push(rel);
    }

    lastDiff = formatAdmissionDiff(baseline, after);

    if (attempt < maxRetries && typeof context?.onRetry === 'function') {
      const retryCall = await context.onRetry({
        previousCall: currentCall,
        result: res,
        baseline,
        after,
        diff: lastDiff,
        rolledBackPaths,
        attempt: attempt + 1,
        rolledBack: true,
      });
      if (retryCall && typeof retryCall === 'object') {
        currentCall = retryCall;
        continue;
      }
    }

    const rollbackSummary = [
      `ROLLED BACK (admission gate): restored ${rolledBackPaths.join(', ') || res.path || 'workspace'} because error count increased.`,
      lastDiff,
      attempt < maxRetries
        ? 'Fix the failing diagnostic/test diff above and retry.'
        : `Bounded retry limit (${maxRetries}) reached; workspace restored to pre-edit snapshot.`,
    ].join('\n');

    return {
      ok: false,
      gated: false,
      rolledBack: true,
      tool: res.tool,
      label: res.label,
      path: res.path,
      admission: {
        checked: true,
        admitted: false,
        rolledBack: true,
        rolledBackPaths,
        attempts: totalAttempts,
        maxRetries,
        baselineErrors: baseline.errorCount,
        afterErrors: after.errorCount,
        testRan: after.testRan,
        diff: lastDiff,
      },
      output: ensureNonEmptyToolOutput(rollbackSummary),
    };
  }

  return lastResult;
}

