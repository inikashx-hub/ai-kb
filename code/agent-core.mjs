import crypto from 'node:crypto';
import {
  applyExactEdit,
  applySymbolEdit,
  buildPreviewSrcdoc,
  computeLineDiff,
  diffPreviewSnapshots,
  formatPreviewSnapshot,
  normalizeWorkspacePath,
  parseSymbolHeader,
  readFileWindow,
  runStaticDiagnostics,
  searchWorkspaceFiles,
} from './workspace-core.mjs';
import { buildCodeGraph, localizeRelevantFiles } from './repo-graph.mjs';

export const DEFAULT_AGENT_MAX_STEPS = 24;
export const DEFAULT_OBSERVATION_MASK_WINDOW = 3;
export const DEFAULT_ADMISSION_MAX_RETRIES = 1;
export const CONTEXT_BUCKETS = ['rule', 'state', 'log'];
export const CONTEXT_SOURCES = ['user', 'system', 'assistant', 'tool'];
export const SUPPORTED_AGENT_TOOLS = [
  'read_file',
  'write_file',
  'edit_file',
  'search_files',
  'run_command',
  'inspect_preview',
];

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
const RULE_TEXT_RE = /^(?:\/rule\b|rule:|always\b|never\b|do\s+not\b|permission\s+mode:)/i;
const DEFAULT_MAX_SUMMARY_CHARS = 3200;
const DEFAULT_MAX_PINNED_IN_SUMMARY_CHARS = 1800;
const MASKED_PLACEHOLDER_RE = /^\[(?:read_file|search_files|run_command|tool)\b.+—\s+\d+\s+(?:lines|chars)\s+omitted;\s+re-(?:read|run)\s+if\s+needed\]$/;
const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__)\/|(?:\.|_)(?:test|spec)\.[cm]?[jt]sx?$/i;

function serializeEntry(entry) {
  if (typeof entry === 'string') return entry;
  if (typeof entry?.content === 'string') return entry.content;
  if (typeof entry?.text === 'string') return entry.text;
  if (typeof entry?.output === 'string') return entry.output;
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

export function ensureNonEmptyToolOutput(raw, commandLabel = '') {
  const str = raw === null || raw === undefined ? '' : String(raw);
  if (str.trim().length > 0) return str;
  if (commandLabel) return `OK: command "${commandLabel}" succeeded with no output`;
  return 'OK: command succeeded with no output';
}

export function estimateTokens(text = '') {
  const len = String(text ?? '').length;
  return len === 0 ? 0 : Math.ceil(len / 4);
}

export function isToolObservationMessage(msg) {
  if (!msg || typeof msg !== 'object') return false;
  return msg.role === 'tool' || msg.role === 'function' || Boolean(msg.toolCallId);
}

export function isMaskedObservationText(text = '') {
  return MASKED_PLACEHOLDER_RE.test(String(text ?? '').trim());
}

export function buildObservationPlaceholder(msg = {}) {
  const raw = String(msg.content ?? msg.output ?? '');
  const lineCount = raw ? raw.replace(/\r\n/g, '\n').split('\n').length : 0;
  const metric = lineCount > 1 ? `${lineCount} lines` : `${raw.length} chars`;
  const tool = String(msg.tool || msg.name || '').trim();
  const label = String(msg.label || '').trim();

  if (tool === 'read_file' || (!tool && label.startsWith('read_file('))) {
    const target = msg.path || msg.args?.path || (label.match(/read_file\(([^,)]+)/)?.[1] || 'file');
    return `[read_file ${target} — ${metric} omitted; re-read if needed]`;
  }
  if (tool === 'search_files' || (!tool && label.startsWith('search_files('))) {
    const qMatch = label.match(/search_files\((["']?)([^"')]+)\1\)/);
    const query = msg.args?.pattern || (qMatch ? qMatch[2] : 'query');
    return `[search_files "${query}" — ${metric} omitted; re-run if needed]`;
  }
  if (tool === 'run_command' || (!tool && label.startsWith('run_command('))) {
    const cmdMatch = label.match(/run_command\((["']?)([^"')]+)\1\)/);
    const cmd = msg.args?.command || (cmdMatch ? cmdMatch[2] : 'command');
    return `[run_command "${cmd}" — ${metric} omitted; re-run if needed]`;
  }
  const fallbackName = tool || 'tool';
  return `[${fallbackName} — ${metric} omitted; re-run if needed]`;
}

export function maskOldObservations(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const enabled = opts.enabled !== false;
  const keepLastTurns = Math.max(0, Math.floor(Number(opts.keepLastTurns ?? DEFAULT_OBSERVATION_MASK_WINDOW)));

  const toolEntries = [];
  let syntheticTurn = 0;
  let lastRoleWasTool = false;
  for (let i = 0; i < list.length; i += 1) {
    const msg = list[i];
    if (isToolObservationMessage(msg)) {
      let turnKey;
      if (msg.turn !== undefined && msg.turn !== null) {
        turnKey = `explicit:${msg.turn}`;
      } else {
        if (!lastRoleWasTool) syntheticTurn += 1;
        turnKey = `seq:${syntheticTurn}`;
      }
      toolEntries.push({ idx: i, msg, turnKey });
      lastRoleWasTool = true;
    } else if (msg?.role === 'assistant') {
      lastRoleWasTool = false;
    }
  }

  const orderedTurns = [];
  const seenTurnKeys = new Set();
  for (const te of toolEntries) {
    if (!seenTurnKeys.has(te.turnKey)) {
      seenTurnKeys.add(te.turnKey);
      orderedTurns.push(te.turnKey);
    }
  }
  const totalTurns = orderedTurns.length;
  const keptTurnSet = new Set(keepLastTurns > 0 ? orderedTurns.slice(-keepLastTurns) : []);

  let originalChars = 0;
  let maskedChars = 0;
  let maskedCount = 0;
  let keptCount = 0;
  let skippedShortCount = 0;

  const out = list.map((msg, idx) => {
    const rawText = isToolObservationMessage(msg) ? String(msg.content ?? msg.output ?? '') : serializeEntry(msg);
    originalChars += rawText.length;

    if (!isToolObservationMessage(msg)) {
      maskedChars += rawText.length;
      return msg;
    }

    const entry = toolEntries.find(te => te.idx === idx);
    const inKeepWindow = entry ? keptTurnSet.has(entry.turnKey) : false;

    if (!enabled || inKeepWindow) {
      keptCount += 1;
      maskedChars += rawText.length;
      return msg;
    }
    if (isMaskedObservationText(rawText) || msg.masked === true) {
      maskedChars += rawText.length;
      return msg;
    }

    const placeholder = buildObservationPlaceholder(msg);
    if (rawText.length <= placeholder.length || rawText.length < 80) {
      skippedShortCount += 1;
      keptCount += 1;
      maskedChars += rawText.length;
      return msg;
    }

    maskedCount += 1;
    maskedChars += placeholder.length;
    return {
      ...msg,
      content: placeholder,
      masked: true,
      ...(msg.output !== undefined ? { output: placeholder } : {}),
    };
  });

  const savedChars = Math.max(0, originalChars - maskedChars);
  const savedPct = originalChars > 0 ? Math.round((savedChars / originalChars) * 1000) / 10 : 0;
  return {
    messages: out,
    stats: {
      totalTurns,
      maskedCount,
      keptCount,
      skippedShortCount,
      originalChars,
      maskedChars,
      savedChars,
      savedPct,
      estimatedOriginalTokens: estimateTokens('x'.repeat(originalChars)),
      estimatedMaskedTokens: estimateTokens('x'.repeat(maskedChars)),
    },
  };
}

export function resolveSourceTag(entry = {}) {
  const role = String(entry?.role || '').toLowerCase();
  if (role === 'tool' || role === 'function') return 'tool';
  if (role === 'system') return 'system';
  if (role === 'assistant' || role === 'model') return 'assistant';
  if (role === 'user') return 'user';
  return 'tool';
}

export function classifyContextEntry(entry = {}) {
  const source = resolveSourceTag(entry);
  const trusted = source !== 'tool';
  if (!trusted) {
    return { bucket: 'log', source: 'tool', trusted: false };
  }
  const text = String(entry?.content ?? entry?.text ?? '').trim();
  const explicitType = String(entry?.type || '').toLowerCase();
  const explicitBucket = String(entry?.bucket || '').toLowerCase();

  if (
    explicitType === 'state' ||
    explicitType === 'workspace_state' ||
    explicitBucket === 'state'
  ) {
    return { bucket: 'state', source, trusted: true };
  }
  if (
    explicitType === 'rule' ||
    explicitBucket === 'rule' ||
    RULE_TEXT_RE.test(text) ||
    INVARIANT_TEXT_RE.test(text)
  ) {
    return { bucket: 'rule', source, trusted: true };
  }
  return { bucket: 'log', source, trusted: true };
}

export function formatSourceTag(entry = {}) {
  const cls = classifyContextEntry(entry);
  return `[${cls.source}] [${cls.bucket}]`;
}

export function isCompactionSpan(entry = {}) {
  return Boolean(entry && typeof entry === 'object' && (entry.type === 'compaction_span' || entry.isCompactionSpan === true));
}

export function parseContextCommand(input = '') {
  const raw = String(input || '').trim();
  const match = /^\/(compact|rule|fix)(?:\s+([\s\S]+))?$/i.exec(raw);
  if (!match) return { matched: false, command: '', arg: '' };
  return {
    matched: true,
    command: match[1].toLowerCase(),
    arg: String(match[2] || '').trim(),
  };
}

export function deriveWorkspaceState(messages = [], overrides = {}) {
  const modifiedSet = new Set();
  let latestCheckStatus = 'unknown';
  let latestTestStatus = 'unknown';
  let permissionMode = 'standard';

  for (const msg of Array.isArray(messages) ? messages : []) {
    if (!msg || typeof msg !== 'object') continue;
    if (msg.bucket === 'state' && msg.data && typeof msg.data === 'object') {
      for (const f of Array.isArray(msg.data.modifiedFiles) ? msg.data.modifiedFiles : []) {
        if (f) modifiedSet.add(String(f));
      }
      if (msg.data.latestCheckStatus && msg.data.latestCheckStatus !== 'unknown') {
        latestCheckStatus = String(msg.data.latestCheckStatus);
      }
      if (msg.data.latestTestStatus && msg.data.latestTestStatus !== 'unknown') {
        latestTestStatus = String(msg.data.latestTestStatus);
      }
      if (msg.data.permissionMode) {
        permissionMode = String(msg.data.permissionMode);
      }
      continue;
    }
    const source = resolveSourceTag(msg);
    if (source === 'tool') {
      const tool = String(msg.tool || msg.name || '');
      if ((tool === 'edit_file' || tool === 'write_file') && msg.ok === true && msg.path) {
        modifiedSet.add(String(msg.path));
      } else if (tool === 'run_command') {
        const action = String(msg.action || msg.args?.command || '').toLowerCase();
        if (action === 'check') latestCheckStatus = msg.ok ? 'passed' : 'failed';
        else if (action === 'test') latestTestStatus = msg.ok ? 'passed' : 'failed';
      }
    }
  }

  if (overrides && typeof overrides === 'object') {
    if (overrides.permissionMode) permissionMode = String(overrides.permissionMode);
    if (overrides.latestCheckStatus) latestCheckStatus = String(overrides.latestCheckStatus);
    if (overrides.latestTestStatus) latestTestStatus = String(overrides.latestTestStatus);
    if (Array.isArray(overrides.modifiedFiles)) {
      for (const f of overrides.modifiedFiles) modifiedSet.add(String(f));
    }
  }

  const modifiedFiles = Array.from(modifiedSet).sort();
  const data = {
    modifiedFiles,
    latestCheckStatus,
    latestTestStatus,
    permissionMode,
  };
  const content = [
    `modifiedFiles: ${modifiedFiles.length ? modifiedFiles.join(', ') : '(none)'}`,
    `latestCheckStatus: ${latestCheckStatus}`,
    `latestTestStatus: ${latestTestStatus}`,
    `permissionMode: ${permissionMode}`,
  ].join(' | ');
  return {
    role: 'system',
    type: 'workspace_state',
    bucket: 'state',
    source: 'system',
    data,
    content,
  };
}

export function formatCompactedContext(messages = []) {
  const out = [];
  for (const msg of Array.isArray(messages) ? messages : []) {
    if (!msg || typeof msg !== 'object') continue;
    if (isCompactionSpan(msg)) {
      out.push(`[system] [compaction #${msg.spanIndex || 1}]\n${msg.content}`);
    } else if (msg.bucket === 'state' || msg.type === 'workspace_state') {
      const rev = Number(msg.revision || 1);
      out.push(`[system] [state #${rev}] ${msg.content}`);
    } else {
      out.push(`${formatSourceTag(msg)} ${msg.content || msg.text || ''}`);
    }
  }
  return out.join('\n');
}

function compactContextTypeAware(entries = [], opts = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const rules = [];
  const priorSpans = [];
  const newLogs = [];
  let maxRevision = 0;

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    if (isCompactionSpan(entry)) {
      priorSpans.push(entry);
      continue;
    }
    const cls = classifyContextEntry(entry);
    if (cls.bucket === 'state') {
      const rev = Number(entry.revision || 0);
      if (rev > maxRevision) maxRevision = rev;
      continue;
    }
    if (cls.bucket === 'rule') {
      rules.push({ ...entry, bucket: 'rule', source: cls.source });
    } else {
      newLogs.push({ ...entry, bucket: 'log', source: cls.source });
    }
  }

  let appendedSpan = null;
  if (newLogs.length > 0) {
    const spanIndex = priorSpans.length + 1;
    const summaryLines = newLogs.map(m => {
      const src = resolveSourceTag(m);
      const raw = String(m.content ?? m.text ?? '');
      const lineText = isToolObservationMessage(m) && (raw.includes('\n') || raw.length > 80)
        ? buildObservationPlaceholder(m)
        : raw.replace(/\s+/g, ' ').trim();
      return `[${src}] ${lineText}`;
    });
    appendedSpan = {
      role: 'system',
      type: 'compaction_span',
      isCompactionSpan: true,
      bucket: 'log',
      source: 'system',
      spanIndex,
      entryCount: newLogs.length,
      content: `[compaction #${spanIndex} (${newLogs.length} entries)]\n${summaryLines.join('\n')}`,
    };
  }

  const allSpans = appendedSpan ? [...priorSpans, appendedSpan] : priorSpans;
  const includeState = opts.includeDerivedState !== false;
  const derivedState = includeState
    ? { ...deriveWorkspaceState(list, opts.stateOverrides), revision: Math.max(maxRevision, list.length - rules.length - priorSpans.length) }
    : null;

  const messages = [
    ...rules,
    ...(derivedState ? [derivedState] : []),
    ...allSpans,
  ];

  return {
    strategy: 'type_aware',
    messages,
    appendedSpan,
    buckets: {
      ruleCount: rules.length,
      stateCount: derivedState ? 1 : (list.some(e => classifyContextEntry(e).bucket === 'state') ? 1 : 0),
      priorSpanCount: priorSpans.length,
      totalSpanCount: allSpans.length,
    },
  };
}

export function classifyContextTier(entry) {
  const isUntrusted = Boolean(entry?.untrusted || entry?.tainted || entry?.source === 'untrusted');
  const explicitTier = String(entry?.tier || '').toUpperCase();
  const toolName = String(entry?.toolName || entry?.name || '').toLowerCase();
  const text = serializeEntry(entry);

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
  return {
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

function isWatermarkCompactionOpts(opts = {}) {
  if (!opts || typeof opts !== 'object') return false;
  if (opts.includeDerivedState !== undefined || opts.stateOverrides !== undefined) return false;
  return (
    opts.strategy === 'append_only_watermark' ||
    opts.maxEntries !== undefined ||
    opts.maxChars !== undefined ||
    opts.keepTailEntries !== undefined ||
    opts.watermarkStride !== undefined ||
    opts.forceWatermark !== undefined ||
    opts.state !== undefined
  );
}

export function compactContext(entries = [], opts = {}) {
  if (!isWatermarkCompactionOpts(opts)) {
    return compactContextTypeAware(entries, opts);
  }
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

  for (let i = processedCount; i < list.length; i += 1) {
    const normalized = normalizeIngestedEntry(list[i], dtocStore, evidenceThreshold, ephemeralThreshold);
    if (normalized.decomposed) decomposedCount += 1;
    if (normalized.offloaded) offloadedCount += 1;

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

    if (activeChars <= hardCharsCeiling && rolledThisCall >= 1) break;
  }

  const finalEntries = [...rootPrefix, ...tail];
  const prefixDigest = computePrefixDigest(rootPrefix);
  const fullCacheStats = prevEmitted.length > 0
    ? computePrefixCacheStats(prevEmitted, finalEntries)
    : { matchedEntries: 0, matchedChars: 0, totalPrevChars: 0, totalNextChars: activeChars, prefixHitRatio: 1, exactPrefixMatch: true };
  const rootCacheStats = prevRootPrefix.length > 0
    ? computePrefixCacheStats(prevRootPrefix, rootPrefix)
    : { matchedEntries: 0, matchedChars: 0, totalPrevChars: 0, totalNextChars: computeEntriesChars(rootPrefix), prefixHitRatio: 1, exactPrefixMatch: true };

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
  const wantsWatermark = Boolean(
    opts &&
    (opts.maxTurns !== undefined ||
      opts.maxChars !== undefined ||
      opts.keepTailEntries !== undefined ||
      opts.watermarkStride !== undefined ||
      opts.forceWatermark !== undefined ||
      opts.state !== undefined)
  );
  if (!wantsWatermark) {
    return maskOldObservations(list, opts);
  }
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

export function formatToolCallLabel(name = '', args = {}) {
  const tool = String(name || '');
  const a = args && typeof args === 'object' ? args : {};
  if (tool === 'run_command') return `run_command(${JSON.stringify(String(a.command || ''))})`;
  if (tool === 'edit_file' && a.symbol) {
    return `edit_file(${a.path || ''}, symbol: ${JSON.stringify(String(a.symbol))})`;
  }
  if (tool === 'inspect_preview') {
    return `inspect_preview(${a.path ? String(a.path) : ''})`;
  }
  if (tool === 'read_file' || tool === 'write_file' || tool === 'edit_file') {
    return `${tool}(${a.path || ''})`;
  }
  if (tool === 'search_files') return `search_files(${JSON.stringify(String(a.pattern || ''))})`;
  return `${tool}()`;
}

export function parseRunCommandShim(command = '') {
  const raw = String(command || '').trim();
  const lower = raw.toLowerCase();
  if (!raw) return { ok: false, action: '', error: 'Empty command.' };
  if (/(?:\brm\s+-[a-z]*r[a-z]*f?\s+\/(?:\s|$)|:\(\)\{\s*:\|:&\s*\};:|\bmkfs\b)/i.test(raw)) {
    return { ok: false, action: '', error: 'Command rejected by safety policy.' };
  }
  if (lower === 'test' || lower.includes('npm test') || lower.includes('node --test')) {
    return { ok: true, action: 'test', command: raw };
  }
  if (lower === 'check' || lower === 'lint' || lower.includes('npm run lint') || lower.includes('tsc --noemit')) {
    return { ok: true, action: 'check', command: raw };
  }
  if (lower === 'diff' || lower.startsWith('git diff')) {
    return { ok: true, action: 'diff', command: raw };
  }
  if (lower === 'run' || lower.startsWith('node ')) {
    return { ok: true, action: 'run', command: raw };
  }
  return { ok: false, action: '', error: `Unsupported command shim: ${raw}` };
}

export function hasTestFiles(filesInput = new Map()) {
  const keys = filesInput instanceof Map ? Array.from(filesInput.keys()) : Object.keys(filesInput || {});
  return keys.some(k => TEST_FILE_RE.test(String(k)));
}

export async function measureWorkspaceAdmissionBaseline(filesInput = new Map(), opts = {}) {
  const files = filesInput instanceof Map ? filesInput : new Map(Object.entries(filesInput || {}));
  let diagErrorCount = 0;
  const failingFiles = [];
  for (const [rel, content] of files.entries()) {
    const diag = runStaticDiagnostics(content, rel);
    if (!diag.ok) {
      diagErrorCount += diag.errorCount;
      failingFiles.push({ path: rel, summary: diag.summary });
    }
  }
  let testRan = false;
  let testErrorCount = 0;
  let testOutput = '';
  if (typeof opts.onTest === 'function') {
    testRan = true;
    const tRes = await opts.onTest({ files });
    testOutput = ensureNonEmptyToolOutput(tRes?.output, 'test');
    if (tRes?.ok === false) {
      testErrorCount = Math.max(1, Number(tRes.errorCount) || 1);
    } else {
      testErrorCount = Math.max(0, Number(tRes?.errorCount) || 0);
    }
  }
  const errorCount = diagErrorCount + testErrorCount;
  return {
    ok: errorCount === 0,
    errorCount,
    diagErrorCount,
    testErrorCount,
    testRan,
    testOutput,
    failingFiles,
  };
}

export function formatAdmissionDiff(before = {}, after = {}) {
  const b = Number(before?.errorCount || 0);
  const a = Number(after?.errorCount || 0);
  const delta = a - b;
  const sign = delta >= 0 ? `+${delta}` : `${delta}`;
  const lines = [`Admission check: ${b} -> ${a} error(s) (${sign})`];
  for (const ff of Array.isArray(after?.failingFiles) ? after.failingFiles : []) {
    lines.push(`- ${ff.path}: ${ff.summary}`);
  }
  if (after?.testOutput && Number(after?.testErrorCount || 0) > 0) {
    lines.push(String(after.testOutput));
  }
  return lines.join('\n');
}

export async function executeAgentToolCall(toolCall = {}, ctx = {}) {
  const name = String(toolCall?.name || '').trim();
  const args = toolCall?.args && typeof toolCall.args === 'object' ? toolCall.args : {};
  const files = ctx.files instanceof Map ? ctx.files : new Map();
  const baseFiles = ctx.baseFiles instanceof Map ? ctx.baseFiles : files;

  if (name === 'read_file') {
    const rel = normalizeWorkspacePath(args.path);
    if (!rel || !files.has(rel)) return { ok: false, output: `File not found: ${args.path || ''}` };
    const win = readFileWindow(files.get(rel), { path: rel, startLine: args.startLine, endLine: args.endLine });
    return { ok: true, path: rel, ...win };
  }

  if (name === 'search_files') {
    return searchWorkspaceFiles(files, {
      pattern: args.pattern,
      includeSnippets: Boolean(args.includeSnippets),
      regex: Boolean(args.regex),
    });
  }

  if (name === 'write_file') {
    const rel = normalizeWorkspacePath(args.path);
    if (!rel) return { ok: false, output: 'Invalid relative path.' };
    const content = String(args.content ?? '');
    const diag = runStaticDiagnostics(content, rel);
    if (!diag.ok) {
      return { ok: false, gated: true, path: rel, diagnostics: diag, output: `Syntax gate rejected write_file(${rel}): ${diag.summary}` };
    }
    files.set(rel, content);
    if (typeof ctx.onCommitFile === 'function') ctx.onCommitFile(rel, content);
    return { ok: true, path: rel, output: `OK: wrote ${rel}` };
  }

  if (name === 'edit_file') {
    const rel = normalizeWorkspacePath(args.path);
    if (!rel || !files.has(rel)) return { ok: false, output: `File not found: ${args.path || ''}` };
    const before = String(files.get(rel));
    const symbolTarget = args.symbol || (parseSymbolHeader(args.oldText || '') ? args.oldText : '');
    const res = symbolTarget
      ? applySymbolEdit(before, symbolTarget, args.newText)
      : applyExactEdit(before, args.oldText, args.newText, { allowWhitespaceFallback: args.allowWhitespaceFallback !== false });
    if (!res.ok) {
      return { ok: false, path: rel, matchMode: res.matchMode, output: res.error || 'Edit failed.' };
    }
    const diag = runStaticDiagnostics(res.after, rel);
    if (!diag.ok) {
      return {
        ok: false,
        gated: true,
        path: rel,
        matchMode: res.matchMode,
        diagnostics: diag,
        output: `Syntax gate rejected edit_file(${rel}): ${diag.summary}`,
      };
    }
    files.set(rel, res.after);
    if (typeof ctx.onCommitFile === 'function') ctx.onCommitFile(rel, res.after);
    return {
      ok: true,
      path: rel,
      matchMode: res.matchMode,
      output: `OK: edited ${rel} via ${res.matchMode}`,
    };
  }

  if (name === 'run_command') {
    const parsed = parseRunCommandShim(args.command);
    if (!parsed.ok) return { ok: false, output: parsed.error };
    if (parsed.action === 'run' && typeof ctx.onRun === 'function') {
      const out = await ctx.onRun(parsed.command);
      return { ok: true, output: ensureNonEmptyToolOutput(out, String(args.command || 'run')) };
    }
    if (parsed.action === 'test' && typeof ctx.onTest === 'function') {
      const tRes = await ctx.onTest({ files });
      const text = typeof tRes === 'string' ? tRes : tRes?.output;
      const ok = typeof tRes === 'object' && tRes !== null ? tRes.ok !== false : true;
      return { ok, output: ensureNonEmptyToolOutput(text, String(args.command || 'test')) };
    }
    if (parsed.action === 'check') {
      let errors = 0;
      const msgs = [];
      for (const [rel, content] of files.entries()) {
        const d = runStaticDiagnostics(content, rel);
        if (!d.ok) {
          errors += d.errorCount;
          msgs.push(`${rel}: ${d.summary}`);
        }
      }
      return {
        ok: errors === 0,
        errorCount: errors,
        output: errors === 0 ? 'OK: 0 syntax errors' : `FAIL: ${errors} syntax error(s)\n${msgs.join('\n')}`,
      };
    }
    if (parsed.action === 'diff') {
      const chunks = [];
      const keys = new Set([...baseFiles.keys(), ...files.keys()]);
      for (const k of keys) {
        const a = String(baseFiles.get(k) ?? '');
        const b = String(files.get(k) ?? '');
        if (a !== b) chunks.push(computeLineDiff(a, b, k).diff);
      }
      return { ok: true, output: ensureNonEmptyToolOutput(chunks.join('\n'), 'diff') };
    }
    return { ok: true, output: ensureNonEmptyToolOutput('', String(args.command || '')) };
  }

  if (name === 'inspect_preview') {
    const built = buildPreviewSrcdoc(files, { entryPath: args.path, nonce: ctx.previewNonce || 'probe-nonce' });
    let snapshot;
    if (typeof ctx.onInspectPreview === 'function') {
      snapshot = await ctx.onInspectPreview(built);
    } else {
      const html = built.srcdoc;
      const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
      const nodes = [];
      for (const m of html.matchAll(/<(h[1-6]|button|a|input)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
        const tag = m[1].toLowerCase();
        const attrs = m[2] || '';
        const text = m[3].replace(/<[^>]+>/g, '').trim();
        const tid = /data-testid=["']([^"']+)["']/i.exec(attrs)?.[1] || '';
        const aria = /aria-label=["']([^"']+)["']/i.exec(attrs)?.[1] || '';
        const role = tag.startsWith('h') ? 'heading' : tag;
        nodes.push({ role, tag, ariaLabel: aria, testId: tid, text, rect: { x: 0, y: 0, w: 100, h: 24 } });
      }
      snapshot = {
        title: titleMatch ? titleMatch[1].trim() : '',
        nodeCount: nodes.length,
        interactiveCount: nodes.filter(n => n.role === 'button' || n.role === 'a' || n.role === 'input').length,
        blankRender: nodes.length === 0,
        nodes,
        layoutIssues: { zeroSizeInteractive: [], overlappingInteractive: [] },
        consoleErrors: [],
        uncaughtErrors: [],
        staticFallback: true,
      };
    }
    const diff = ctx.previousPreviewSnapshot ? diffPreviewSnapshots(ctx.previousPreviewSnapshot, snapshot) : null;
    const hasIssues = Boolean(
      snapshot?.blankRender ||
      snapshot?.layoutIssues?.zeroSizeInteractive?.length ||
      snapshot?.layoutIssues?.overlappingInteractive?.length ||
      snapshot?.consoleErrors?.length ||
      snapshot?.uncaughtErrors?.length
    );
    return {
      ok: !hasIssues,
      hasIssues,
      snapshot,
      diff,
      output: formatPreviewSnapshot(snapshot, diff),
    };
  }

  return { ok: false, output: `Unsupported tool: ${name}` };
}

export async function runWithAdmissionGate(toolCall = {}, opts = {}) {
  const args = toolCall?.args && typeof toolCall.args === 'object' ? toolCall.args : {};
  const isToolCallShape = Boolean(toolCall?.name && (toolCall.name === 'edit_file' || toolCall.name === 'write_file'));
  const relPath = normalizeWorkspacePath(toolCall?.path || args.path || '');
  if (!relPath) {
    return { ok: false, error: 'Admission gate rejected invalid relative file path.' };
  }
  const filesMap = opts.files instanceof Map ? opts.files : new Map();
  const prevExisted = filesMap.has(relPath);
  const prevContent = prevExisted ? String(filesMap.get(relPath)) : null;

  const isAuto = opts.permissionMode === 'auto' || Boolean(opts.forceAdmissionGate);

  // Full tool-call admission mode (edit_file / write_file)
  if (isToolCallShape) {
    if (!isAuto) {
      return executeAgentToolCall(toolCall, opts);
    }
    const maxRetries = Math.max(0, Math.floor(Number(opts.maxRetries ?? DEFAULT_ADMISSION_MAX_RETRIES)));
    const baseline = await measureWorkspaceAdmissionBaseline(filesMap, opts);

    let activeCall = toolCall;
    let attempts = 0;
    while (attempts <= maxRetries) {
      attempts += 1;
      const callArgs = activeCall?.args && typeof activeCall.args === 'object' ? activeCall.args : {};
      const callPath = normalizeWorkspacePath(callArgs.path || relPath);
      const existedBefore = filesMap.has(callPath);
      const contentBefore = existedBefore ? String(filesMap.get(callPath)) : null;

      const execRes = await executeAgentToolCall(activeCall, { ...opts, files: filesMap });
      if (!execRes.ok) {
        return {
          ...execRes,
          rolledBack: false,
          admission: { admitted: false, rolledBack: false, attempts, baselineErrors: baseline.errorCount, afterErrors: baseline.errorCount },
        };
      }
      const after = await measureWorkspaceAdmissionBaseline(filesMap, opts);
      const diff = formatAdmissionDiff(baseline, after);
      if (after.errorCount <= baseline.errorCount) {
        const suffix = attempts > 1 ? ` (recovered on retry ${attempts - 1})` : '';
        return {
          ...execRes,
          path: callPath,
          rolledBack: false,
          admission: {
            admitted: true,
            rolledBack: false,
            attempts,
            baselineErrors: baseline.errorCount,
            afterErrors: after.errorCount,
          },
          output: `ADMITTED${suffix}: ${execRes.output}\n${diff}`,
        };
      }

      // Roll back or delete newly created regressing file
      if (existedBefore) {
        filesMap.set(callPath, contentBefore);
        if (typeof opts.onRollbackFile === 'function') opts.onRollbackFile(callPath, contentBefore);
      } else {
        filesMap.delete(callPath);
        if (typeof opts.onDeleteFile === 'function') opts.onDeleteFile(callPath);
      }

      if (attempts <= maxRetries && typeof opts.onRetry === 'function') {
        const retryCall = await opts.onRetry({
          attempt: attempts,
          rolledBack: true,
          baseline,
          after,
          diff,
          toolCall: activeCall,
        });
        if (retryCall) {
          activeCall = retryCall;
          continue;
        }
      }

      return {
        ok: false,
        path: callPath,
        rolledBack: true,
        admission: {
          admitted: false,
          rolledBack: true,
          attempts,
          baselineErrors: baseline.errorCount,
          afterErrors: after.errorCount,
        },
        output: `ROLLED BACK: ${callPath}\n${diff}`,
      };
    }
  }

  // Flat { path, content, op } contract (used by code-modules.test.mjs & server-coding.mjs)
  const rawContent = toolCall?.content !== undefined ? toolCall.content : args.content;
  const content = rawContent !== undefined ? String(rawContent) : null;
  const op = toolCall?.op || (toolCall?.name === 'delete_file' || args.op === 'delete' ? 'delete' : '');

  try {
    if (op === 'delete') {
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

export async function runAgentlessFixPipeline(opts = {}) {
  const files = opts.files instanceof Map ? opts.files : new Map(Object.entries(opts.files || {}));
  const baseFiles = opts.baseFiles instanceof Map ? opts.baseFiles : new Map(files);
  const task = String(opts.task || '');

  const graph = buildCodeGraph(files);
  const localized = localizeRelevantFiles(graph, task, { files, topK: Number(opts.topK) || 5 });

  const patches = [];
  let repairOk = true;
  if (typeof opts.proposePatch === 'function') {
    const proposed = await opts.proposePatch({ task, localized, files, baseFiles });
    const calls = Array.isArray(proposed) ? proposed : (proposed ? [proposed] : []);
    for (const call of calls) {
      const res = opts.permissionMode === 'auto'
        ? await runWithAdmissionGate(call, {
            files,
            baseFiles,
            permissionMode: 'auto',
            onTest: opts.onTest,
            maxRetries: 0,
          })
        : await executeAgentToolCall(call, { files, baseFiles });
      patches.push(res);
      if (!res.ok) repairOk = false;
    }
  }

  let validateOk = repairOk;
  let validateOutput = '';
  if (repairOk && typeof opts.onTest === 'function') {
    const tRes = await opts.onTest({ files });
    validateOk = tRes?.ok !== false;
    validateOutput = ensureNonEmptyToolOutput(tRes?.output, 'test');
  }

  const output = [
    `[1. LOCALIZE] ${localized.results.map(r => r.path).join(', ')}`,
    `[2. REPAIR] ${patches.map(p => p.output).join('\n') || 'no patches'}`,
    `[3. VALIDATE] ${validateOutput || (validateOk ? 'OK' : 'FAILED')}`,
  ].join('\n');

  return {
    ok: repairOk && validateOk,
    phases: {
      localize: localized,
      repair: { ok: repairOk, patches },
      validate: { ok: validateOk, output: validateOutput },
    },
    output,
  };
}
