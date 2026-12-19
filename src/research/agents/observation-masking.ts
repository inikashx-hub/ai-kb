export const DEFAULT_OBSERVATION_KEEP_LAST_TURNS = 3;
export const DEFAULT_OBSERVATION_MASK_MIN_CHARS = 480;

export interface ObservationMaskStats {
  maskedCount: number;
  totalToolResponses: number;
  charsBefore: number;
  charsAfter: number;
  charsSaved: number;
}

export function createObservationMaskAccumulator(): ObservationMaskStats {
  return {
    maskedCount: 0,
    totalToolResponses: 0,
    charsBefore: 0,
    charsAfter: 0,
    charsSaved: 0,
  };
}

export function recordObservationMaskStats(acc: ObservationMaskStats, stats: Partial<ObservationMaskStats> = {}): ObservationMaskStats {
  acc.maskedCount += Number(stats.maskedCount || 0);
  acc.totalToolResponses += Number(stats.totalToolResponses || 0);
  acc.charsBefore += Number(stats.charsBefore || 0);
  acc.charsAfter += Number(stats.charsAfter || 0);
  acc.charsSaved += Number(stats.charsSaved || 0);
  return acc;
}

export function maskOldToolResponsesForPrompt(
  contents: any[] = [],
  opts: { enabled?: boolean; keepLastTurns?: number; minChars?: number } = {}
): { contents: any[]; stats: ObservationMaskStats } {
  const arr = Array.isArray(contents) ? contents : [];
  const stats = createObservationMaskAccumulator();
  if (opts.enabled === false || arr.length === 0) {
    return { contents: arr, stats };
  }

  const keepLast = Math.max(0, Number(opts.keepLastTurns ?? DEFAULT_OBSERVATION_KEEP_LAST_TURNS));
  const minChars = Math.max(120, Number(opts.minChars ?? DEFAULT_OBSERVATION_MASK_MIN_CHARS));
  const cutoffIdx = Math.max(0, arr.length - keepLast * 2);

  const out = arr.map((turn, idx) => {
    if (!turn || !Array.isArray(turn.parts)) return turn;
    let mutated = false;
    const nextParts = turn.parts.map((part: any) => {
      if (!part?.functionResponse?.response) return part;
      stats.totalToolResponses += 1;
      const serialized = typeof part.functionResponse.response === 'string'
        ? part.functionResponse.response
        : JSON.stringify(part.functionResponse.response);
      stats.charsBefore += serialized.length;

      if (idx >= cutoffIdx || serialized.length < minChars) {
        stats.charsAfter += serialized.length;
        return part;
      }

      const preview = serialized.slice(0, 160).replace(/\s+/g, ' ').trim();
      const maskedPayload = {
        _masked: true,
        toolName: part.functionResponse.name || 'tool',
        originalChars: serialized.length,
        preview: `${preview}... [masked older observation]`,
      };
      const maskedLen = JSON.stringify(maskedPayload).length;
      stats.maskedCount += 1;
      stats.charsAfter += maskedLen;
      stats.charsSaved += Math.max(0, serialized.length - maskedLen);
      mutated = true;
      return {
        ...part,
        functionResponse: {
          ...part.functionResponse,
          response: maskedPayload,
        },
      };
    });
    return mutated ? { ...turn, parts: nextParts } : turn;
  });

  return { contents: out, stats };
}
