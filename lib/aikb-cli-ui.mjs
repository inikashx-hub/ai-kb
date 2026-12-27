const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

export function supportsColor({ color = true, stream = process.stdout } = {}) {
  if (!color) return false;
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(stream && stream.isTTY);
}

function paint(text, code, enabled) {
  if (!enabled || !code) return text;
  return `${code}${text}${ANSI.reset}`;
}

export function formatUnifiedDiff(patch = '', { color = false, maxLines = 160 } = {}) {
  const raw = String(patch || '').trimEnd();
  if (!raw) return '';
  const lines = raw.split(/\r?\n/);
  const truncated = lines.length > maxLines;
  const shown = truncated ? lines.slice(0, maxLines) : lines;
  const formatted = shown.map(line => {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git')) {
      return paint(line, ANSI.bold, color);
    }
    if (line.startsWith('@@')) {
      return paint(line, ANSI.cyan, color);
    }
    if (line.startsWith('+')) {
      return paint(line, ANSI.green, color);
    }
    if (line.startsWith('-')) {
      return paint(line, ANSI.red, color);
    }
    return line;
  });
  if (truncated) {
    formatted.push(paint(`... (${lines.length - maxLines} more diff lines truncated; run /diff to inspect full patch)`, ANSI.dim, color));
  }
  return `${formatted.join('\n')}\n`;
}

export function renderToolCallBanner(name = '', args = {}, { color = false } = {}) {
  let detail = '';
  if (name === 'code_read_file' || name === 'code_edit_file' || name === 'code_write_file') {
    detail = String(args?.path || '');
  } else if (name === 'code_exec') {
    detail = String(args?.commandLine || [args?.command, ...(Array.isArray(args?.args) ? args.args : [])].filter(Boolean).join(' ')).slice(0, 120);
  } else if (name === 'code_glob') {
    detail = String(args?.pattern || '**/*');
  } else if (name === 'code_grep') {
    detail = `/${String(args?.query || args?.pattern || '')}/`;
  } else if (name === 'code_apply_patch') {
    const lineCount = String(args?.patch || '').split(/\r?\n/).length;
    detail = `${lineCount} patch lines`;
  } else if (name === 'code_inspect') {
    detail = String(args?.action || '');
  } else if (name === 'code_diff') {
    detail = String(args?.path || 'worktree');
  }
  const tag = paint(`[tool] ${name}`, ANSI.cyan, color);
  return detail ? `${tag} ${paint(detail, ANSI.dim, color)}\n` : `${tag}\n`;
}

export function renderToolResultSummary(name = '', result = {}, { color = false } = {}) {
  if (!result || result.ok === false) {
    const errText = String(result?.error || 'failed');
    return `${paint(`  ! error: ${errText}`, ANSI.red, color)}\n`;
  }
  if ((name === 'code_edit_file' || name === 'code_write_file' || name === 'code_apply_patch') && result.diff) {
    return formatUnifiedDiff(result.diff, { color, maxLines: 80 });
  }
  if (name === 'code_apply_patch' && Array.isArray(result.results)) {
    const files = result.results.map(r => r?.path).filter(Boolean);
    const out = `${paint(`  ok: patched ${files.length} file(s): ${files.join(', ')}`, ANSI.green, color)}\n`;
    return result.patch ? `${out}${formatUnifiedDiff(result.patch, { color, maxLines: 80 })}` : out;
  }
  if (name === 'code_edit_file' || name === 'code_write_file') {
    return `${paint(`  ok: updated ${result.path || 'file'}`, ANSI.green, color)}\n`;
  }
  if (name === 'code_exec') {
    const exitCode = Number(result.exitCode ?? 0);
    const tone = exitCode === 0 ? ANSI.green : ANSI.yellow;
    const summary = paint(`  exit ${exitCode}`, tone, color);
    const stdout = String(result.stdout || '').trim();
    const stderr = String(result.stderr || '').trim();
    const preview = [stdout, stderr].filter(Boolean).join('\n').split(/\r?\n/).slice(0, 12).join('\n');
    return preview ? `${summary}\n${paint(preview, ANSI.dim, color)}\n` : `${summary}\n`;
  }
  if (name === 'code_glob' && Array.isArray(result.files)) {
    return `${paint(`  ${result.files.length} file(s) matched`, ANSI.dim, color)}\n`;
  }
  if (name === 'code_grep' && Array.isArray(result.matches)) {
    return `${paint(`  ${result.matches.length} match(es)`, ANSI.dim, color)}\n`;
  }
  if (name === 'code_read_file') {
    const lines = Number(result.lineCount || String(result.content || '').split(/\r?\n/).length);
    return `${paint(`  read ${lines} lines`, ANSI.dim, color)}\n`;
  }
  if (name === 'code_diff') {
    return result.patch
      ? formatUnifiedDiff(result.patch, { color, maxLines: 80 })
      : `${paint('  clean worktree', ANSI.dim, color)}\n`;
  }
  return '';
}

export function createApprovalController({
  mode = 'manual',
  yes = false,
  isInteractive = false,
  askLine = null,
  output = process.stderr,
  color = false,
} = {}) {
  let activeMode = yes ? 'auto_bypass' : ['manual', 'accept_edits', 'auto_bypass'].includes(mode) ? mode : 'manual';
  const sessionApprovedTools = [];

  const isEditTool = toolName =>
    toolName === 'code_write_file' ||
    toolName === 'code_edit_file' ||
    toolName === 'code_apply_patch';

  const requestApproval = async ({ toolName = '', summary = '', diffPreview = '' } = {}) => {
    if (activeMode === 'auto_bypass') return { approved: true, reason: 'auto_bypass' };
    if (activeMode === 'accept_edits' && isEditTool(toolName)) {
      return { approved: true, reason: 'accept_edits' };
    }
    if (sessionApprovedTools.includes(toolName)) {
      return { approved: true, reason: 'session_always' };
    }
    if (!isInteractive || typeof askLine !== 'function') {
      return { approved: false, blockedNonInteractive: true, reason: 'requires_approval' };
    }

    output.write(`\n${paint(`[approve?] ${toolName}`, ANSI.yellow, color)} ${summary}\n`);
    if (diffPreview) {
      output.write(formatUnifiedDiff(diffPreview, { color, maxLines: 40 }));
    }
    while (true) {
      const answer = String(await askLine('  Allow? [y]es / [n]o / [a]lways / [d]iff: '))
        .trim()
        .toLowerCase();
      if (answer === 'd' || answer === 'diff') {
        output.write(diffPreview ? formatUnifiedDiff(diffPreview, { color, maxLines: 200 }) : '  (no diff preview)\n');
        continue;
      }
      if (answer === 'y' || answer === 'yes') {
        return { approved: true, reason: 'user_yes' };
      }
      if (answer === 'a' || answer === 'always') {
        if (isEditTool(toolName)) {
          activeMode = 'accept_edits';
        } else if (!sessionApprovedTools.includes(toolName)) {
          sessionApprovedTools.push(toolName);
        }
        return { approved: true, reason: 'user_always' };
      }
      return { approved: false, reason: 'user_denied' };
    }
  };

  return {
    getMode: () => activeMode,
    setMode: nextMode => {
      if (['manual', 'accept_edits', 'auto_bypass'].includes(nextMode)) {
        activeMode = nextMode;
      }
      return activeMode;
    },
    requestApproval,
  };
}
