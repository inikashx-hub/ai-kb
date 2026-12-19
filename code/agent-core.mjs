import crypto from 'node:crypto';

const EVIDENCE_TEXT_RE = /(?:error|exception|failed|failure|stack|traceback|typeerror|syntaxerror|referenceerror|assert(?:ion)?error|ts\d{4}|enoent|eacces|exit\s+code\s+[1-9])/i;
const EVIDENCE_TOOLS = new Set([
  'code_diagnostics',
  'code_diff',
  'code_verify_patch',
  'code_exec',
  'code_prune_residue',
]);
const INVARIANT_TOOLS = new Set(['code_plan', 'code_session_start']);
const INVARIANT_TEXT_RE = /(?:AGENTS\.md|CLAUDE\.md|REVIEW\.md|active\s+edit\s+plan|invariant)/i;

function serializeEntry(entry) {
  if (typeof entry === 'string') return entry;
  if (typeof entry?.content === 'string') return entry.content;
  if (typeof entry?.text === 'string') return entry.text;
  try {
    return JSON.stringify(entry);
  } catch {
    return String(entry ?? '');
  }
}

export function classifyContextTier(entry) {
  const isUntrusted = Boolean(entry?.untrusted || entry?.tainted || entry?.source === 'untrusted');
  const explicitTier = String(entry?.tier || '').toUpperCase();
  const toolName = String(entry?.toolName || entry?.name || '').toLowerCase();
  const text = serializeEntry(entry);

  // Untrusted external payloads can never elevate to INVARIANT.
  if (isUntrusted) {
    if (explicitTier === 'EVIDENCE' || entry?.failed || EVIDENCE_TEXT_RE.test(text)) return 'EVIDENCE';
    return 'EPHEMERAL';
  }
  if (explicitTier === 'INVARIANT' || entry?.pinned || INVARIANT_TOOLS.has(toolName)) return 'INVARIANT';
  if (INVARIANT_TEXT_RE.test(text) && text.length <= 12_000) return 'INVARIANT';
  if (explicitTier === 'EVIDENCE' || entry?.failed || EVIDENCE_TOOLS.has(toolName) || EVIDENCE_TEXT_RE.test(text)) {
    return 'EVIDENCE';
  }
  return 'EPHEMERAL';
}

export function decomposeEvidenceEntry(entry) {
  const raw = serializeEntry(entry);
  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const keyLines = lines.filter(l => EVIDENCE_TEXT_RE.test(l) || /^(?:at\s+|file\s+|[+\-]{1,3}\s|@@)/.test(l));
  const summaryLines = (keyLines.length ? keyLines : lines).slice(0, 8);
  const digest = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
  return {
    ...(entry && typeof entry === 'object' ? { role: entry.role, toolName: entry.toolName || entry.name } : {}),
    tier: 'EVIDENCE',
    decomposed: true,
    digest,
    originalBytes: Buffer.byteLength(raw, 'utf8'),
    lineCount: lines.length,
    summary: summaryLines.join('\n').slice(0, 900),
  };
}

export function offloadEphemeralEntry(entry, dtocStore = {}) {
  const raw = serializeEntry(entry);
  const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
  const refId = `dtoc_${hash}`;
  const bytes = Buffer.byteLength(raw, 'utf8');
  if (dtocStore && typeof dtocStore === 'object') {
    dtocStore[refId] = raw;
  }
  const preview = raw.replace(/\s+/g, ' ').trim().slice(0, 140);
  return {
    ...(entry && typeof entry === 'object' ? { role: entry.role, toolName: entry.toolName || entry.name } : {}),
    tier: 'EPHEMERAL',
    offloaded: true,
    dtocRef: refId,
    originalBytes: bytes,
    text: `[DTOC_REF:${refId} bytes=${bytes} preview="${preview}"]`,
  };
}

export function compactContext(entries = [], opts = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const maxEntries = Math.max(4, Number(opts.maxEntries) || 24);
  const maxChars = Math.max(1000, Number(opts.maxChars) || 48_000);
  const evidenceThreshold = Math.max(200, Number(opts.evidenceDecomposeMinBytes) || 1200);
  const ephemeralThreshold = Math.max(200, Number(opts.ephemeralOffloadMinBytes) || 1000);
  const dtocStore = opts.dtocStore && typeof opts.dtocStore === 'object' ? opts.dtocStore : {};

  const pinned = [];
  const triageRest = [];
  let decomposedCount = 0;
  let offloadedCount = 0;

  for (const e of list) {
    const tier = classifyContextTier(e);
    if (tier === 'INVARIANT') {
      pinned.push(e && typeof e === 'object' ? { ...e, tier: 'INVARIANT' } : { tier: 'INVARIANT', text: String(e ?? '') });
      continue;
    }
    const rawLen = Buffer.byteLength(serializeEntry(e), 'utf8');
    if (tier === 'EVIDENCE') {
      if (rawLen >= evidenceThreshold) {
        triageRest.push(decomposeEvidenceEntry(e));
        decomposedCount += 1;
      } else {
        triageRest.push(e && typeof e === 'object' ? { ...e, tier: 'EVIDENCE' } : { tier: 'EVIDENCE', text: String(e ?? '') });
      }
      continue;
    }
    // EPHEMERAL: offload large dumps to DTOC placeholders
    if (rawLen >= ephemeralThreshold) {
      triageRest.push(offloadEphemeralEntry(e, dtocStore));
      offloadedCount += 1;
    } else {
      triageRest.push(e && typeof e === 'object' ? { ...e, tier: 'EPHEMERAL' } : { tier: 'EPHEMERAL', text: String(e ?? '') });
    }
  }

  const keptRest = triageRest.slice(-Math.max(1, maxEntries - pinned.length));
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
    decomposedCount,
    offloadedCount,
    dtocStore,
    charsAfter: totalChars,
  };
}

export function prepareAgentContext(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const maxTurns = Math.max(2, Number(opts.maxTurns) || 32);
  const compacted = compactContext(list, {
    maxEntries: maxTurns,
    maxChars: Number(opts.maxChars) || 64_000,
    evidenceDecomposeMinBytes: opts.evidenceDecomposeMinBytes,
    ephemeralOffloadMinBytes: opts.ephemeralOffloadMinBytes,
    dtocStore: opts.dtocStore,
  });
  return {
    messages: compacted.entries,
    droppedCount: compacted.droppedCount,
    decomposedCount: compacted.decomposedCount,
    offloadedCount: compacted.offloadedCount,
    dtocStore: compacted.dtocStore,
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
