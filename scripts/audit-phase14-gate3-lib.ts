/**
 * Pure decoupled helpers for Phase 14, Gate 3 (Dogfooding & Subtraction).
 * Zero `any`, zero silent catches.
 */

export interface SessionFriction {
  sessionId: string;
  wrongResults: number;
  retries: number;
  confusionEvents: number;
  manualFallbacks: number;
}

export function computeFrictionScore(sessions: SessionFriction[]): {
  totalFriction: number;
  wrongResults: number;
  retries: number;
  confusionEvents: number;
  manualFallbacks: number;
  dependable: boolean;
} {
  let wrongResults = 0;
  let retries = 0;
  let confusionEvents = 0;
  let manualFallbacks = 0;
  for (const s of sessions) {
    wrongResults += s.wrongResults;
    retries += s.retries;
    confusionEvents += s.confusionEvents;
    manualFallbacks += s.manualFallbacks;
  }
  const totalFriction = wrongResults + retries + confusionEvents + manualFallbacks;
  return {
    totalFriction,
    wrongResults,
    retries,
    confusionEvents,
    manualFallbacks,
    dependable: wrongResults === 0 && manualFallbacks === 0,
  };
}

export interface UnusedExportEntry {
  module: string;
  symbol: string;
  usedInTestsOnly: boolean;
}

export function findUnusedExportsInFiles(
  modules: Array<{ module: string; exports: string[] }>,
  prodCorpus: Map<string, string>,
  testCorpus: Map<string, string>
): { totalExports: number; unusedCount: number; unusedInProd: UnusedExportEntry[] } {
  const prodBlob = [...prodCorpus.values()].join('\n');
  const testBlob = [...testCorpus.values()].join('\n');
  const unusedInProd: UnusedExportEntry[] = [];
  let totalExports = 0;
  for (const m of modules) {
    for (const sym of m.exports) {
      totalExports += 1;
      const re = new RegExp(`\\b${sym}\\b`);
      if (!re.test(prodBlob)) {
        unusedInProd.push({
          module: m.module,
          symbol: sym,
          usedInTestsOnly: re.test(testBlob),
        });
      }
    }
  }
  return { totalExports, unusedCount: unusedInProd.length, unusedInProd };
}

export interface BlindRubricScore {
  clarity: number;
  pedagogy: number;
  socraticTone: number;
}

export interface BlindJudgeVerdict {
  winner: 'X' | 'Y' | 'TIE';
  scores: {
    X: BlindRubricScore;
    Y: BlindRubricScore;
  };
  rationale: string;
}

export function parseBlindJudgeVerdict(
  raw: string
): { ok: true; value: BlindJudgeVerdict } | { ok: false; error: string } {
  try {
    const trimmed = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const winner = String(parsed.winner || '');
    if (winner !== 'X' && winner !== 'Y' && winner !== 'TIE') {
      return { ok: false, error: `Invalid winner value: "${winner}"` };
    }
    const scores = parsed.scores && typeof parsed.scores === 'object' ? (parsed.scores as Record<string, unknown>) : null;
    const sx = scores?.X && typeof scores.X === 'object' ? (scores.X as Record<string, unknown>) : null;
    const sy = scores?.Y && typeof scores.Y === 'object' ? (scores.Y as Record<string, unknown>) : null;
    if (!sx || !sy) {
      return { ok: false, error: 'Missing X/Y rubric score objects.' };
    }
    const normScore = (v: unknown): number => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 1 && n <= 5 ? n : 0;
    };
    const rx: BlindRubricScore = {
      clarity: normScore(sx.clarity),
      pedagogy: normScore(sx.pedagogy),
      socraticTone: normScore(sx.socraticTone),
    };
    const ry: BlindRubricScore = {
      clarity: normScore(sy.clarity),
      pedagogy: normScore(sy.pedagogy),
      socraticTone: normScore(sy.socraticTone),
    };
    if (
      rx.clarity === 0 || rx.pedagogy === 0 || rx.socraticTone === 0 ||
      ry.clarity === 0 || ry.pedagogy === 0 || ry.socraticTone === 0
    ) {
      return { ok: false, error: 'Rubric scores must all be integers 1..5.' };
    }
    return {
      ok: true,
      value: {
        winner,
        scores: { X: rx, Y: ry },
        rationale: String(parsed.rationale || '').slice(0, 320),
      },
    };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function evaluateBlindAbPair(
  a: { arm: 'module_on' | 'baseline'; text: string },
  b: { arm: 'module_on' | 'baseline'; text: string },
  swapOrder: boolean
): {
  xArm: 'module_on' | 'baseline';
  yArm: 'module_on' | 'baseline';
  xText: string;
  yText: string;
  promptContainsModuleName: boolean;
} {
  const x = swapOrder ? b : a;
  const y = swapOrder ? a : b;
  const combined = `${x.text}\n${y.text}`;
  const promptContainsModuleName = /mcp-study-|formatProvenanceMcpContext|module_on|baseline/i.test(combined);
  return {
    xArm: x.arm,
    yArm: y.arm,
    xText: x.text,
    yText: y.text,
    promptContainsModuleName,
  };
}
