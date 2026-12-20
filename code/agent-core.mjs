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
const DEFAULT_MAX_SUMMARY_CHARS = 3200;
const DEFAULT_MAX_PINNED_IN_SUMMARY_CHARS = 1800;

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

function stableEntryString(entry) {
  try {
    return JSON.stringify(entry);
  } catch {
    return serializeEntry(entry);
  }
}

function sha256Short(text, length = 12) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex').slice(0, length);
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
  if (explicitTier === 'WATERMARK_SUMMARY' || entry?.kind === 'watermark_summary') return 'WATERMARK_SUMMARY';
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
  const digest = sha256Short(raw, 12);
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
  const hash = sha256Short(raw, 12);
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

function normalizeIngestedEntry(entry, dtocStore, evidenceThreshold, ephemeralThreshold) {
  const tier = classifyContextTier(entry);
  if (tier === 'INVARIANT' || tier === 'WATERMARK_SUMMARY') {
    const normalized = entry && typeof entry === 'object'
      ? { ...entry, tier }
      : { tier, text: String(entry ?? '') };
    return { entry: normalized, tier, decomposed: false, offloaded: false };
  }
  const rawLen = Buffer.byteLength(serializeEntry(entry), 'utf8');
  if (tier === 'EVIDENCE') {
    if (rawLen >= evidenceThreshold) {
      return { entry: decomposeEvidenceEntry(entry), tier, decomposed: true, offloaded: false };
    }
    const normalized = entry && typeof entry === 'object'
      ? { ...entry, tier: 'EVIDENCE' }
      : { tier: 'EVIDENCE', text: String(entry ?? '') };
    return { entry: normalized, tier, decomposed: false, offloaded: false };
  }
  if (rawLen >= ephemeralThreshold) {
    return { entry: offloadEphemeralEntry(entry, dtocStore), tier, decomposed: false, offloaded: true };
  }
  const normalized = entry && typeof entry === 'object'
    ? { ...entry, tier: 'EPHEMERAL' }
    : { tier: 'EPHEMERAL', text: String(entry ?? '') };
  return { entry: normalized, tier, decomposed: false, offloaded: false };
}

/**
 * Measures byte-for-byte prefix cache overlap between two prompt history arrays.
 * Entries before the first divergent index stay KV/prefix-cache hot.
 */
export function computePrefixCacheStats(prevEntries = [], nextEntries = []) {
  const prev = Array.isArray(prevEntries) ? prevEntries : [];
  const next = Array.isArray(nextEntries) ? nextEntries : [];
  const prevSerialized = prev.map(stableEntryString);
  const nextSerialized = next.map(stableEntryString);
  const totalPrevChars = prevSerialized.reduce((sum, s) => sum + s.length, 0);
  const totalNextChars = nextSerialized.reduce((sum, s) => sum + s.length, 0);

  let matchedEntries = 0;
  let matchedChars = 0;
  const minLen = Math.min(prevSerialized.length, nextSerialized.length);
  for (let i = 0; i < minLen; i += 1) {
    if (prevSerialized[i] !== nextSerialized[i]) break;
    matchedEntries += 1;
    matchedChars += prevSerialized[i].length;
  }

  const exactPrefixMatch = matchedEntries === prevSerialized.length;
  const prefixHitRatio = totalPrevChars > 0 ? matchedChars / totalPrevChars : 1;

  return {
    matchedEntries,
    matchedChars,
    totalPrevChars,
    totalNextChars,
    prefixHitRatio,
    exactPrefixMatch,
  };
}

/**
 * Builds an immutable watermarked summary entry for a rolled-over span of history.
 * Untrusted entries can never be promoted into the Pinned Invariants section.
 */
export function buildWatermarkSummaryEntry(spanEntries = [], opts = {}) {
  const span = Array.isArray(spanEntries) ? spanEntries : [];
  const startIndex = Math.max(0, Math.floor(Number(opts.startIndex) || 0));
  const endIndex = startIndex + span.length;
  const maxSummaryChars = Math.max(400, Math.floor(Number(opts.maxSummaryChars) || DEFAULT_MAX_SUMMARY_CHARS));
  const maxPinnedChars = Math.max(200, Math.floor(Number(opts.maxPinnedChars) || DEFAULT_MAX_PINNED_IN_SUMMARY_CHARS));

  const pinnedInvariants = [];
  const evidenceHighlights = [];
  const ephemeralRefs = [];
  const digestInput = [];
  let pinnedUsedChars = 0;
  let decomposedCount = 0;
  let offloadedCount = 0;
  let omittedCount = 0;

  for (const item of span) {
    const serialized = stableEntryString(item);
    digestInput.push(serialized);
    const isUntrusted = Boolean(item?.untrusted || item?.tainted || item?.source === 'untrusted');
    const tier = String(item?.tier || classifyContextTier(item)).toUpperCase();
    const label = String(item?.toolName || item?.name || item?.role || 'entry');

    if (item?.decomposed) decomposedCount += 1;
    if (item?.offloaded) offloadedCount += 1;

    if (!isUntrusted && tier === 'INVARIANT') {
      const text = serializeEntry(item).replace(/\s+/g, ' ').trim().slice(0, 420);
      if (text && pinnedUsedChars + text.length <= maxPinnedChars) {
        pinnedInvariants.push(`- [${label}] ${text}`);
        pinnedUsedChars += text.length;
      } else {
        omittedCount += 1;
      }
      continue;
    }

    if (tier === 'EVIDENCE') {
      const raw = typeof item?.summary === 'string' && item.summary.trim()
        ? item.summary
        : serializeEntry(item);
      const compactLine = raw.replace(/\s+/g, ' ').trim().slice(0, 220);
      if (compactLine && evidenceHighlights.length < 8) {
        evidenceHighlights.push(`- [${label}] ${compactLine}`);
      } else {
        omittedCount += 1;
      }
      continue;
    }

    if (item?.dtocRef) {
      if (ephemeralRefs.length < 10) {
        ephemeralRefs.push(`${item.dtocRef}(${Number(item.originalBytes) || 0}B)`);
      } else {
        omittedCount += 1;
      }
      continue;
    }

    const preview = serializeEntry(item).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (preview && evidenceHighlights.length < 6 && !isUntrusted && (item?.role === 'user' || item?.role === 'assistant')) {
      evidenceHighlights.push(`- [${label}] ${preview}`);
    } else {
      omittedCount += 1;
    }
  }

  const digest = sha256Short(digestInput.join('\n'), 12);
  const watermarkId = String(opts.watermarkId || `wm_${startIndex}_${endIndex}_${digest.slice(0, 6)}`);

  const lines = [
    `[WATERMARK_SUMMARY id=${watermarkId} range=${startIndex}..${Math.max(startIndex, endIndex - 1)} entries=${span.length} digest=${digest}]`,
  ];
  if (pinnedInvariants.length > 0) {
    lines.push('Pinned Invariants:');
    lines.push(...pinnedInvariants);
  }
  if (evidenceHighlights.length > 0) {
    lines.push('Key Evidence & Actions:');
    lines.push(...evidenceHighlights);
  }
  if (ephemeralRefs.length > 0) {
    lines.push(`DTOC Offloaded Refs: ${ephemeralRefs.join(', ')}`);
  }
  if (omittedCount > 0) {
    lines.push(`Additional summarized entries: ${omittedCount}`);
  }

  const text = lines.join('\n').slice(0, maxSummaryChars);
  const entry = {
    role: 'system',
    tier: 'WATERMARK_SUMMARY',
    kind: 'watermark_summary',
    watermarkId,
    startIndex,
    endIndex,
    entryCount: span.length,
    digest,
    decomposedCount,
    offloadedCount,
    dtocRefs: span.map(e => e?.dtocRef).filter(Boolean),
    text,
  };

  return entry;
}

export function createCompactionState(opts = {}) {
  const dtocStore = opts.dtocStore && typeof opts.dtocStore === 'object' ? opts.dtocStore : {};
  return {
    version: 1,
    strategy: 'append_only_watermark',
    rootPrefix: [],
    tail: [],
    watermarks: [],
    processedCount: 0,
    watermarkIndex: 0,
    prefixDigest: sha256Short('', 16),
    epoch: 1,
    compactionPasses: 0,
    summarizedCount: 0,
    decomposedCount: 0,
    offloadedCount: 0,
    dtocStore,
    lastEmittedEntries: [],
  };
}

function computePrefixDigest(entries) {
  return sha256Short(entries.map(stableEntryString).join('\n'), 16);
}

function computeEntriesChars(entries) {
  let total = 0;
  for (const e of entries) total += stableEntryString(e).length;
  return total;
}

/**
 * Append-only, prompt-cache-friendly context compaction with periodic watermarked summaries.
 *
 * - Normal turns append strictly to the tail without mutating or dropping prior entries (100% prefix cache hit).
 * - When budget + hysteresis stride are exceeded, the oldest tail span is folded into an immutable
 *   WATERMARK_SUMMARY entry appended to `rootPrefix` — leaving all prior root invariants and earlier
 *   watermark summaries byte-for-byte unchanged (~90-98% root cache hit over long sessions).
 */
export function compactContext(entries = [], opts = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const maxEntries = Math.max(4, Math.floor(Number(opts.maxEntries) || 24));
  const maxChars = Math.max(1000, Math.floor(Number(opts.maxChars) || 48_000));
  const keepTailEntries = Math.max(
    2,
    Math.min(maxEntries - 1, Math.floor(Number(opts.keepTailEntries) || Math.max(4, Math.min(12, Math.floor(maxEntries / 2)))))
  );
  const watermarkStride = Math.max(
    1,
    Math.floor(Number(opts.watermarkStride) || Math.max(4, Math.floor(maxEntries / 2)))
  );
  const evidenceThreshold = Math.max(200, Number(opts.evidenceDecomposeMinBytes) || 1200);
  const ephemeralThreshold = Math.max(200, Number(opts.ephemeralOffloadMinBytes) || 1000);
  const forceWatermark = Boolean(opts.forceWatermark);

  const prevState = opts.state && typeof opts.state === 'object' ? opts.state : null;
  const dtocStore = opts.dtocStore && typeof opts.dtocStore === 'object'
    ? opts.dtocStore
    : (prevState?.dtocStore && typeof prevState.dtocStore === 'object' ? prevState.dtocStore : {});

  let rootPrefix = [];
  let tail = [];
  let watermarks = [];
  let processedCount = 0;
  let watermarkIndex = 0;
  let epoch = 1;
  let compactionPasses = 0;
  let summarizedCount = 0;
  let decomposedCount = 0;
  let offloadedCount = 0;
  const prevRootPrefix = prevState && Array.isArray(prevState.rootPrefix) ? prevState.rootPrefix : [];
  const prevEmitted = prevState && Array.isArray(prevState.lastEmittedEntries) ? prevState.lastEmittedEntries : [];

  let historyResetReason = null;
  if (prevState && Array.isArray(prevState.rootPrefix) && Array.isArray(prevState.tail)) {
    if (list.length < Number(prevState.processedCount || 0)) {
      // History shrunk (e.g. caller branched or rewound): bump epoch cleanly.
      epoch = (Number(prevState.epoch) || 1) + 1;
      historyResetReason = 'history_shrunk';
    } else {
      rootPrefix = [...prevState.rootPrefix];
      tail = [...prevState.tail];
      watermarks = Array.isArray(prevState.watermarks) ? [...prevState.watermarks] : [];
      processedCount = Number(prevState.processedCount) || 0;
      watermarkIndex = Number(prevState.watermarkIndex) || 0;
      epoch = Number(prevState.epoch) || 1;
      compactionPasses = Number(prevState.compactionPasses) || 0;
      summarizedCount = Number(prevState.summarizedCount) || 0;
      decomposedCount = Number(prevState.decomposedCount) || 0;
      offloadedCount = Number(prevState.offloadedCount) || 0;
    }
  }

  // Ingest only newly appended entries so previously emitted entries are NEVER retroactively mutated.
  for (let i = processedCount; i < list.length; i += 1) {
    const normalized = normalizeIngestedEntry(list[i], dtocStore, evidenceThreshold, ephemeralThreshold);
    if (normalized.decomposed) decomposedCount += 1;
    if (normalized.offloaded) offloadedCount += 1;

    // Place INVARIANT entries in the frozen root prefix ONLY before any non-invariant tail entries exist;
    // once conversation turns are underway, append to tail to preserve 100% prefix cache stability.
    if (normalized.tier === 'INVARIANT' && tail.length === 0 && watermarks.length === 0) {
      rootPrefix.push(normalized.entry);
      watermarkIndex += 1;
    } else {
      tail.push(normalized.entry);
    }
  }
  processedCount = list.length;

  let activeChars = computeEntriesChars(rootPrefix) + computeEntriesChars(tail);
  const hardCharsCeiling = Math.floor(maxChars * 1.5);

  const shouldRollWatermark = () => {
    if (tail.length <= 2) return false;
    if (forceWatermark && tail.length > keepTailEntries) return true;
    const overBudget = rootPrefix.length + tail.length > maxEntries || activeChars > maxChars;
    if (overBudget && tail.length >= keepTailEntries + watermarkStride) return true;
    if (activeChars > hardCharsCeiling && tail.length > Math.max(2, Math.floor(keepTailEntries / 2))) return true;
    return false;
  };

  let rolledThisCall = 0;
  while (shouldRollWatermark()) {
    const targetKeep = activeChars > hardCharsCeiling
      ? Math.max(2, Math.min(keepTailEntries, Math.floor(tail.length / 2)))
      : Math.max(2, Math.min(keepTailEntries, tail.length - 1));
    const spanLen = tail.length - targetKeep;
    if (spanLen <= 0) break;

    const spanToSummarize = tail.slice(0, spanLen);
    const remainingTail = tail.slice(spanLen);
    const watermarkId = `wm_${epoch}_${watermarks.length + 1}`;
    const summaryEntry = buildWatermarkSummaryEntry(spanToSummarize, {
      startIndex: watermarkIndex,
      watermarkId,
      maxSummaryChars: Math.min(DEFAULT_MAX_SUMMARY_CHARS, Math.max(600, Math.floor(maxChars * 0.2))),
    });

    // Append strictly to the END of rootPrefix — existing invariants & earlier summaries remain immutable!
    rootPrefix.push(summaryEntry);
    watermarks.push({
      watermarkId,
      startIndex: summaryEntry.startIndex,
      endIndex: summaryEntry.endIndex,
      entryCount: summaryEntry.entryCount,
      digest: summaryEntry.digest,
      chars: summaryEntry.text.length,
      decomposedCount: summaryEntry.decomposedCount,
      offloadedCount: summaryEntry.offloadedCount,
      dtocRefs: summaryEntry.dtocRefs,
    });
    tail = remainingTail;
    watermarkIndex += spanLen;
    summarizedCount += spanLen;
    compactionPasses += 1;
    rolledThisCall += 1;
    activeChars = computeEntriesChars(rootPrefix) + computeEntriesChars(tail);

    // Prevent more than 1 watermark per normal turn unless hard ceiling is still breached.
    if (activeChars <= hardCharsCeiling && rolledThisCall >= 1) break;
  }

  const finalEntries = [...rootPrefix, ...tail];
  const prefixDigest = computePrefixDigest(rootPrefix);
  const fullCacheStats = prevEmitted.length > 0
    ? computePrefixCacheStats(prevEmitted, finalEntries)
    : {
        matchedEntries: 0,
        matchedChars: 0,
        totalPrevChars: 0,
        totalNextChars: activeChars,
        prefixHitRatio: 1,
        exactPrefixMatch: true,
      };
  const rootCacheStats = prevRootPrefix.length > 0
    ? computePrefixCacheStats(prevRootPrefix, rootPrefix)
    : {
        matchedEntries: 0,
        matchedChars: 0,
        totalPrevChars: 0,
        totalNextChars: computeEntriesChars(rootPrefix),
        prefixHitRatio: 1,
        exactPrefixMatch: true,
      };

  const nextState = {
    version: 1,
    strategy: 'append_only_watermark',
    rootPrefix: [...rootPrefix],
    tail: [...tail],
    watermarks: [...watermarks],
    processedCount,
    watermarkIndex,
    prefixDigest,
    epoch,
    compactionPasses,
    summarizedCount,
    decomposedCount,
    offloadedCount,
    dtocStore,
    lastEmittedEntries: finalEntries,
  };

  return {
    strategy: 'append_only_watermark',
    entries: finalEntries,
    rootPrefix: [...rootPrefix],
    tail: [...tail],
    watermarks: [...watermarks],
    watermarkIndex,
    compactionPasses,
    rolledThisCall,
    summarizedCount,
    droppedCount: summarizedCount,
    decomposedCount,
    offloadedCount,
    dtocStore,
    charsAfter: activeChars,
    prefixDigest,
    historyResetReason,
    cacheMetrics: {
      ...fullCacheStats,
      rootPrefixHitRatio: rootCacheStats.prefixHitRatio,
      rootPrefixExactMatch: rootCacheStats.exactPrefixMatch,
    },
    state: nextState,
  };
}

export function prepareAgentContext(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const maxTurns = Math.max(4, Number(opts.maxTurns) || 32);
  const compacted = compactContext(list, {
    maxEntries: maxTurns,
    maxChars: Number(opts.maxChars) || 64_000,
    keepTailEntries: opts.keepTailEntries,
    watermarkStride: opts.watermarkStride,
    evidenceDecomposeMinBytes: opts.evidenceDecomposeMinBytes,
    ephemeralOffloadMinBytes: opts.ephemeralOffloadMinBytes,
    dtocStore: opts.dtocStore,
    state: opts.state,
    forceWatermark: opts.forceWatermark,
  });
  return {
    strategy: compacted.strategy,
    messages: compacted.entries,
    rootPrefix: compacted.rootPrefix,
    tail: compacted.tail,
    watermarks: compacted.watermarks,
    watermarkIndex: compacted.watermarkIndex,
    compactionPasses: compacted.compactionPasses,
    summarizedCount: compacted.summarizedCount,
    droppedCount: compacted.droppedCount,
    decomposedCount: compacted.decomposedCount,
    offloadedCount: compacted.offloadedCount,
    dtocStore: compacted.dtocStore,
    charsAfter: compacted.charsAfter,
    prefixDigest: compacted.prefixDigest,
    cacheMetrics: compacted.cacheMetrics,
    state: compacted.state,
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
      try {
        opts.onRollbackFile(relPath, prevContent);
      } catch (rollbackErr) {
        console.warn('[agent-core] Admission gate rollback failed:', String(rollbackErr?.message || rollbackErr));
      }
    } else if (prevContent === null && typeof opts.onDeleteFile === 'function') {
      try {
        opts.onDeleteFile(relPath);
      } catch (deleteErr) {
        console.warn('[agent-core] Admission gate cleanup delete failed:', String(deleteErr?.message || deleteErr));
      }
    }
    return {
      ok: false,
      path: relPath,
      rolledBack: true,
      error: String(err?.message || 'Admission gate mutation failed.'),
    };
  }
}
