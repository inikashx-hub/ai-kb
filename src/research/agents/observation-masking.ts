/**
 * Pure runtime-agnostic observation masking for older verbose tool responses
 * inside multi-turn agent loops, preserving recent turns verbatim.
 */

export const DEFAULT_OBSERVATION_KEEP_LAST_TURNS = 3;
export const DEFAULT_OBSERVATION_MASK_MIN_CHARS = 480;

export interface ObservationMaskStats {
  maskedCount: number;
  keptCount: number;
  originalChars: number;
  maskedChars: number;
  savedChars: number;
}

export interface ObservationMaskAccumulator {
  totalMasked: number;
  totalSavedChars: number;
  roundsApplied: number;
}

export function createObservationMaskAccumulator(): ObservationMaskAccumulator {
  return {
    totalMasked: 0,
    totalSavedChars: 0,
    roundsApplied: 0,
  };
}

export function recordObservationMaskStats(
  acc: ObservationMaskAccumulator | null | undefined,
  stats: Partial<ObservationMaskStats> | null | undefined
): ObservationMaskAccumulator {
  const target = acc || createObservationMaskAccumulator();
  if (!stats) return target;
  target.roundsApplied += 1;
  target.totalMasked += Math.max(0, Number(stats.maskedCount) || 0);
  target.totalSavedChars += Math.max(0, Number(stats.savedChars) || 0);
  return target;
}

function safeJsonLength(val: any): number {
  if (typeof val === 'string') return val.length;
  try {
    return JSON.stringify(val ?? '').length;
  } catch {
    return String(val ?? '').length;
  }
}

function buildMaskedPlaceholder(toolName: string, rawResult: any, originalChars: number) {
  const status = rawResult?.error
    ? `error: ${String(rawResult.error).slice(0, 120)}`
    : rawResult?.ok === false
      ? 'failed'
      : 'ok';
  return {
    _observationMasked: true,
    toolName: toolName || 'tool',
    status,
    originalChars,
    note: `[Earlier ${toolName || 'tool'} output (${originalChars} chars) masked to preserve context budget; re-read if exact lines are needed.]`,
  };
}

export function maskOldToolResponsesForPrompt(
  contents: any[] = [],
  {
    enabled = true,
    keepLastTurns = DEFAULT_OBSERVATION_KEEP_LAST_TURNS,
    minChars = DEFAULT_OBSERVATION_MASK_MIN_CHARS,
  }: { enabled?: boolean; keepLastTurns?: number; minChars?: number } = {}
): { contents: any[]; stats: ObservationMaskStats } {
  const list = Array.isArray(contents) ? contents : [];
  const stats: ObservationMaskStats = {
    maskedCount: 0,
    keptCount: 0,
    originalChars: 0,
    maskedChars: 0,
    savedChars: 0,
  };
  if (!enabled || list.length === 0) {
    return { contents: list, stats };
  }

  const keep = Math.max(1, Math.round(Number(keepLastTurns) || DEFAULT_OBSERVATION_KEEP_LAST_TURNS));
  const threshold = Math.max(120, Math.round(Number(minChars) || DEFAULT_OBSERVATION_MASK_MIN_CHARS));
  const cutoff = Math.max(0, list.length - keep);

  const nextContents = list.map((turn, idx) => {
    if (!turn || !Array.isArray(turn.parts)) return turn;
    let turnChanged = false;
    const nextParts = turn.parts.map((part: any) => {
      const fr = part?.functionResponse;
      if (!fr) return part;
      const resultObj = fr?.response?.result;
      const origLen = safeJsonLength(resultObj);
      stats.originalChars += origLen;
      if (idx >= cutoff || origLen < threshold || resultObj?._observationMasked) {
        stats.keptCount += 1;
        stats.maskedChars += origLen;
        return part;
      }
      const masked = buildMaskedPlaceholder(String(fr.name || ''), resultObj, origLen);
      const maskedLen = safeJsonLength(masked);
      stats.maskedCount += 1;
      stats.maskedChars += maskedLen;
      stats.savedChars += Math.max(0, origLen - maskedLen);
      turnChanged = true;
      return {
        ...part,
        functionResponse: {
          ...fr,
          response: {
            ...fr.response,
            result: masked,
          },
        },
      };
    });
    return turnChanged ? { ...turn, parts: nextParts } : turn;
  });

  return { contents: nextContents, stats };
}
