import { compactContext } from '../../../code/agent-core.mjs';

export interface GeminiContentPart {
  text?: string;
  functionCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name?: string;
    response?: Record<string, unknown>;
  };
  [key: string]: unknown;
}

export interface GeminiContentItem {
  role?: string;
  parts?: GeminiContentPart[];
  [key: string]: unknown;
}

export interface AppendOnlyCompactionEntry {
  id: string;
  role: string;
  toolName?: string;
  tier?: string;
  kind?: string;
  text: string;
  rawContent?: GeminiContentItem;
}

export interface AppendOnlyCacheMetrics {
  matchedEntries: number;
  matchedChars: number;
  totalPrevChars: number;
  totalNextChars: number;
  prefixHitRatio: number;
  exactPrefixMatch: boolean;
  rootPrefixHitRatio: number;
  rootPrefixExactMatch: boolean;
}

export interface AppendOnlyCompactionState {
  version: number;
  strategy: string;
  rootPrefix: AppendOnlyCompactionEntry[];
  tail: AppendOnlyCompactionEntry[];
  watermarks: Array<Record<string, unknown>>;
  processedCount: number;
  watermarkIndex: number;
  prefixDigest: string;
  epoch: number;
  compactionPasses: number;
  summarizedCount: number;
  decomposedCount: number;
  offloadedCount: number;
  dtocStore: Record<string, unknown>;
  lastEmittedEntries: AppendOnlyCompactionEntry[];
}

export interface AppendOnlyCompactionOptions {
  state?: AppendOnlyCompactionState | Record<string, unknown> | null;
  maxEntries?: number;
  keepTailEntries?: number;
  watermarkStride?: number;
  maxChars?: number;
  evidenceDecomposeMinBytes?: number;
  ephemeralOffloadMinBytes?: number;
  forceWatermark?: boolean;
}

export interface AppendOnlyCompactionResult {
  contents: GeminiContentItem[];
  compactionState: AppendOnlyCompactionState | null;
  cacheMetrics: AppendOnlyCacheMetrics | null;
  compactionPasses: number;
  rolledThisCall: number;
  summarizedCount: number;
  compacted: boolean;
  foldedTurnCount: number;
  compactionSummary: string;
  historyResetReason: string | null;
}

function extractToolName(msg: GeminiContentItem): string {
  const parts = Array.isArray(msg.parts) ? msg.parts : [];
  for (const part of parts) {
    if (part?.functionCall?.name) return String(part.functionCall.name);
    if (part?.functionResponse?.name) return String(part.functionResponse.name);
  }
  return '';
}

function serializeGeminiContent(msg: GeminiContentItem): string {
  try {
    return JSON.stringify(msg);
  } catch (err) {
    console.warn(
      '[append-only-compaction] failed serializing content entry:',
      err instanceof Error ? err.message : String(err)
    );
    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    return parts.map(p => (typeof p?.text === 'string' ? p.text : '')).join('\n');
  }
}

function geminiContentToEntry(msg: GeminiContentItem, idx: number): AppendOnlyCompactionEntry {
  const role = msg.role === 'model' ? 'assistant' : 'user';
  const toolName = extractToolName(msg);
  return {
    id: `msg_${idx}`,
    role,
    ...(toolName ? { toolName } : {}),
    text: serializeGeminiContent(msg),
    rawContent: msg,
  };
}

function entryToGeminiContent(entry: AppendOnlyCompactionEntry): GeminiContentItem {
  if (entry.rawContent && typeof entry.rawContent === 'object') {
    return entry.rawContent;
  }
  const text = String(entry.text || '');
  if (entry.kind === 'watermark_summary' || entry.tier === 'WATERMARK_SUMMARY') {
    return {
      role: 'user',
      parts: [{ text }],
    };
  }
  return {
    role: entry.role === 'assistant' ? 'model' : 'user',
    parts: [{ text }],
  };
}

/**
 * Prompt-cache-friendly append-only compaction adapter for Gemini conversation contents.
 * Delegates directly to `compactContext` in `code/agent-core.mjs` while keeping
 * WATERMARK_SUMMARY entries under `role: 'user'` and leaving caller history unmutated.
 */
export function compactGeminiContentsAppendOnly(
  contents: GeminiContentItem[] = [],
  opts: AppendOnlyCompactionOptions = {}
): AppendOnlyCompactionResult {
  const rawList = Array.isArray(contents) ? contents : [];
  const entries = rawList.map(geminiContentToEntry);
  const prevSummarized = Number(
    opts.state && typeof opts.state === 'object' ? (opts.state as Record<string, unknown>).summarizedCount : 0
  ) || 0;

  const compactedRaw = compactContext(entries, {
    maxEntries: opts.maxEntries ?? 64,
    keepTailEntries: opts.keepTailEntries ?? 24,
    watermarkStride: opts.watermarkStride ?? 16,
    maxChars: opts.maxChars ?? 160_000,
    evidenceDecomposeMinBytes: opts.evidenceDecomposeMinBytes ?? 64_000,
    ephemeralOffloadMinBytes: opts.ephemeralOffloadMinBytes ?? 64_000,
    forceWatermark: Boolean(opts.forceWatermark),
    state: opts.state && typeof opts.state === 'object' ? opts.state : undefined,
  }) as {
    entries?: AppendOnlyCompactionEntry[];
    state?: AppendOnlyCompactionState | null;
    cacheMetrics?: AppendOnlyCacheMetrics | null;
    compactionPasses?: number;
    rolledThisCall?: number;
    summarizedCount?: number;
    historyResetReason?: string | null;
  };

  const nextEntries = Array.isArray(compactedRaw?.entries) ? compactedRaw.entries : [];
  const nextContents = nextEntries.map(entryToGeminiContent);
  const rolledThisCall = Number(compactedRaw?.rolledThisCall || 0);
  const summarizedCount = Number(compactedRaw?.summarizedCount || 0);
  const summaryTexts = nextEntries
    .filter(e => e.kind === 'watermark_summary' || e.tier === 'WATERMARK_SUMMARY')
    .map(e => String(e.text || '').trim())
    .filter(Boolean);

  return {
    contents: nextContents,
    compactionState: compactedRaw?.state || null,
    cacheMetrics: compactedRaw?.cacheMetrics || null,
    compactionPasses: Number(compactedRaw?.compactionPasses || 0),
    rolledThisCall,
    summarizedCount,
    compacted: rolledThisCall > 0,
    foldedTurnCount: Math.max(0, summarizedCount - prevSummarized),
    compactionSummary: summaryTexts.join('\n\n').slice(0, 8000),
    historyResetReason: compactedRaw?.historyResetReason || null,
  };
}
