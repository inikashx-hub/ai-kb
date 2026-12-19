import {
  DEFAULT_READ_PAGE_LINES,
  applyExactEdit,
  computeLineDiff,
  normalizeWorkspacePath,
  readFileWindow,
  runStaticDiagnostics,
  searchWorkspaceFiles,
} from './workspace-core.mjs';

export const DEFAULT_AGENT_MAX_STEPS = 12;

export const SUPPORTED_AGENT_TOOLS = Object.freeze([
  'list_files',
  'read_file',
  'search_files',
  'write_file',
  'edit_file',
  'run_command',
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
      return `edit_file(${rel || '?'})`;
    case 'run_command':
      return `run_command("${String(args?.command || args?.cmd || '').trim().slice(0, 60)}")`;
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
    const patched = applyExactEdit(current, args.oldText, args.newText, { replaceAll: args.replaceAll });
    if (!patched.ok) {
      return {
        ok: false,
        tool: name,
        label,
        path: rel,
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
        diagnostics: diag,
        output: `REJECTED (pre-commit syntax gate): ${diag.summary} Edit was NOT saved; fix the syntax error and retry.`,
      };
    }
    const diff = computeLineDiff(patched.before, patched.after, rel);
    await commitFile(rel, patched.after, { op: 'edit', before: patched.before, diff, diagnostics: diag });
    return {
      ok: true,
      gated: false,
      tool: name,
      label,
      path: rel,
      diff,
      diagnostics: diag,
      output: ensureNonEmptyToolOutput(
        `OK: edited ${rel} (+${diff.additions}/-${diff.deletions} lines). ${diag.summary}`
      ),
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
