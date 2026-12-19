export function compactContext(entries = [], opts = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const maxEntries = Math.max(4, Number(opts.maxEntries) || 24);
  const maxChars = Math.max(1000, Number(opts.maxChars) || 48_000);
  const pinned = [];
  const rest = [];

  for (const e of list) {
    if (e?.tier === 'INVARIANT' || e?.pinned) pinned.push(e);
    else rest.push(e);
  }
  const keptRest = rest.slice(-Math.max(1, maxEntries - pinned.length));
  const combined = [...pinned, ...keptRest];
  let totalChars = 0;
  const trimmed = [];
  for (const e of combined) {
    const len = JSON.stringify(e).length;
    if (totalChars + len > maxChars && trimmed.length >= pinned.length) break;
    totalChars += len;
    trimmed.push(e);
  }
  return {
    entries: trimmed,
    droppedCount: Math.max(0, list.length - trimmed.length),
    charsAfter: totalChars,
  };
}

export function prepareAgentContext(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const maxTurns = Math.max(2, Number(opts.maxTurns) || 32);
  const compacted = compactContext(list, {
    maxEntries: maxTurns,
    maxChars: Number(opts.maxChars) || 64_000,
  });
  return {
    messages: compacted.entries,
    droppedCount: compacted.droppedCount,
    charsAfter: compacted.charsAfter,
  };
}

export async function runWithAdmissionGate(toolCall = {}, opts = {}) {
  const relPath = String(toolCall?.path || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  const content = toolCall?.content !== undefined ? String(toolCall.content) : null;
  if (!relPath || relPath.includes('..')) {
    return { ok: false, error: 'Admission gate rejected invalid relative file path.' };
  }
  const filesMap = opts.files instanceof Map ? opts.files : new Map();
  const prevContent = filesMap.has(relPath) ? String(filesMap.get(relPath)) : null;

  try {
    if (toolCall?.op === 'delete') {
      if (typeof opts.onDeleteFile === 'function') opts.onDeleteFile(relPath);
      return { ok: true, path: relPath, op: 'delete', rolledBack: false };
    }
    if (content !== null && typeof opts.onCommitFile === 'function') {
      opts.onCommitFile(relPath, content);
    }
    return { ok: true, path: relPath, op: prevContent === null ? 'create' : 'write', rolledBack: false };
  } catch (err) {
    if (prevContent !== null && typeof opts.onRollbackFile === 'function') {
      try { opts.onRollbackFile(relPath, prevContent); } catch {}
    } else if (prevContent === null && typeof opts.onDeleteFile === 'function') {
      try { opts.onDeleteFile(relPath); } catch {}
    }
    return {
      ok: false,
      path: relPath,
      rolledBack: true,
      error: String(err?.message || 'Admission gate mutation failed.'),
    };
  }
}
