/**
 * Pure, decoupled ~25-35 LOC boring baselines and deterministic Gate-1 scoring
 * helpers for Phase 18 (Agent Routing & Proactivity Subsystems) ablation.
 *
 * Strictly separates:
 *   - llmTokens (real Gemini API usage.total_tokens) vs. payloadBytes (local JSON bytes)
 *   - Concept Value vs. Contract Bugs vs. Bloat
 *   - Saturated ties (INCONCLUSIVE (saturated))
 */

export type Gate1Verdict = 'KEEP' | 'SIMPLIFY' | 'FIX + RETEST' | 'ARCHIVE' | 'DELETE';

export interface ContractBug {
  id: string;
  severity: 'P0' | 'P1' | 'P2';
  symbol: string;
  location: string;
  summary: string;
  evidence: string;
}

export interface Gate1ComparisonMetrics {
  moduleName: string;
  moduleLoc: number;
  baselineLoc: number;
  addedLoc: number;
  totalValueExports: number;
  usedRuntimeExports: number;
  pctUnusedRuntimeExports: number;
  moduleAccuracy: number;
  baselineAccuracy: number;
  accuracyDelta: number;
  saturated: boolean;
  winTieLoss: { wins: number; ties: number; losses: number };
  llmTokensModule: number | null;
  llmTokensBaseline: number | null;
  llmTokenSavingsPct: number | null;
  moduleLatencyMs: number;
  baselineLatencyMs: number;
  latencySavingsPct: number;
  payloadBytesModule: number | null;
  payloadBytesBaseline: number | null;
  contractBugsCount: number;
  hasP0OrP1Bug: boolean;
  moduleUniqueWin: boolean;
  runtimeInboundCallers: number;
}

export interface Gate1Decision {
  verdict: Gate1Verdict;
  reason: string;
}

export function classifyGate1Verdict(m: Gate1ComparisonMetrics): Gate1Decision {
  const accGain = m.accuracyDelta;
  const tokSave = m.llmTokenSavingsPct ?? 0;
  const latSave = m.latencySavingsPct;
  const hasRealTokenWin = m.llmTokensModule !== null && tokSave >= 25 && accGain >= 0;
  const hasRealLatencyWin = m.llmTokensModule !== null && latSave >= 25 && accGain >= 0 && m.addedLoc <= 600;
  const clearWin = accGain >= 0.1 || hasRealTokenWin || hasRealLatencyWin;
  const heavy = m.addedLoc > 600 || m.pctUnusedRuntimeExports > 40;

  if (m.runtimeInboundCallers > 0 && m.hasP0OrP1Bug) {
    return {
      verdict: 'FIX + RETEST',
      reason: `Wired (${m.runtimeInboundCallers} runtime caller(s)) with ${m.contractBugsCount} named contract bug(s) (delta ${(accGain * 100).toFixed(1)} pp). Patch before judging deletion.`,
    };
  }
  if (clearWin && !m.hasP0OrP1Bug && !heavy) {
    const winParts = [
      `${(accGain * 100).toFixed(1)} pp acc`,
      m.llmTokenSavingsPct !== null ? `${tokSave.toFixed(1)}% llmTok save` : 'local-only',
      `${latSave.toFixed(1)}% latency save`,
    ];
    return {
      verdict: 'KEEP',
      reason: `Clear win over baseline (${winParts.join(', ')}), 0 P0/P1 bugs, lean (+${m.addedLoc} LOC, ${m.pctUnusedRuntimeExports.toFixed(1)}% unused runtime exports).`,
    };
  }
  if ((clearWin || m.runtimeInboundCallers > 0) && !m.hasP0OrP1Bug) {
    if (clearWin && heavy) {
      const tokenNote = m.llmTokenSavingsPct !== null ? `, ${tokSave.toFixed(1)}% llmTok save` : '';
      return {
        verdict: 'SIMPLIFY',
        reason: `Clear win (${(accGain * 100).toFixed(1)} pp acc${tokenNote}), but heavy (+${m.addedLoc} LOC, ${m.pctUnusedRuntimeExports.toFixed(1)}% unused runtime exports) — collapse to minimal core.`,
      };
    }
    const satNote = m.saturated ? 'INCONCLUSIVE (saturated 100% tie)' : `delta ${(accGain * 100).toFixed(1)} pp`;
    return {
      verdict: 'SIMPLIFY',
      reason: `${satNote} with ${m.runtimeInboundCallers} runtime caller(s), +${m.addedLoc} LOC, ${m.pctUnusedRuntimeExports.toFixed(1)}% unused exports — keep needed core, strip dead exports.`,
    };
  }
  if (m.runtimeInboundCallers === 0 && (m.saturated || accGain >= -0.001)) {
    return {
      verdict: 'ARCHIVE',
      reason: `No clear win (${m.saturated ? 'INCONCLUSIVE (saturated)' : `${(accGain * 100).toFixed(1)} pp`}) and 0 non-research runtime callers (+${m.addedLoc} LOC).`,
    };
  }
  return {
    verdict: 'DELETE',
    reason: `No clear win / regressed (${(accGain * 100).toFixed(1)} pp) with no fixable wired bug (+${m.addedLoc} LOC).`,
  };
}

export function isTaskGroupSaturated(modScore: number, baseScore: number): boolean {
  return modScore >= 0.9999 && baseScore >= 0.9999;
}

export const BASELINE_LOC = {
  pilotBanditRouter: 26,
  routerR1Cscr: 28,
  proactivityBarrel: 1,
  proactivityTriage: 28,
  proactivitySignals: 26,
  proactivityFrictionQueues: 28,
  proactivityEvpi: 24,
  procutPruning: 26,
  promptsDiff: 30,
  mcpStudyMemory: 30,
} as const;

// ---------------------------------------------------------------------------
// 1. pilot-bandit-router (~26-LOC simple quota + keyword hardness router)
// ---------------------------------------------------------------------------

export function baselineModelRouter(opts: {
  taskQuery: string;
  isFinalSynthesis?: boolean;
  quotaPressure?: number;
  exhaustedModels?: string[];
}): { tier: 'frontier' | 'non_frontier'; highPressure: boolean } {
  const q = String(opts.taskQuery || '').toLowerCase();
  const exhausted = (opts.exhaustedModels || []).some((m) => /hydrogen|neon|carbon|pro|frontier/i.test(m));
  const hard = /(compare|reconcile|contradict|derive|prove|difference|samjhao|synthesize)/i.test(q);
  const highPressure = exhausted || (opts.quotaPressure ?? 0) >= 0.85;
  if (opts.isFinalSynthesis || hard) {
    return { tier: exhausted ? 'non_frontier' : 'frontier', highPressure };
  }
  return { tier: 'non_frontier', highPressure };
}

// ---------------------------------------------------------------------------
// 2. router-r1-cscr (~28-LOC simple error/role keyword classifier)
// ---------------------------------------------------------------------------

export function baselineClassifyStepRole(opts: {
  round: number;
  taskQuery: string;
  isFinalSynthesis?: boolean;
  activeContents?: Array<{ parts?: Array<{ functionResponse?: { response?: { result?: { ok?: boolean; error?: string } } } }> }>;
}): { stepRole: string; allowDowngrade: boolean } {
  if (opts.isFinalSynthesis) return { stepRole: 'aggregation_synthesis', allowDowngrade: false };
  const lastResp = opts.activeContents?.[opts.activeContents.length - 1]?.parts?.[0]?.functionResponse?.response?.result;
  if (lastResp && lastResp.ok === false) {
    const err = String(lastResp.error || '').toLowerCase();
    if (/progent|security|policy|blocked|exfiltrat|unauthorized/.test(err)) {
      return { stepRole: 'error_recovery', allowDowngrade: false };
    }
    if (/missing field|invalid argument|schema|json parse/.test(err)) {
      return { stepRole: 'schema_repair', allowDowngrade: true };
    }
    return { stepRole: 'error_recovery', allowDowngrade: false };
  }
  if (lastResp && lastResp.ok === true) {
    return { stepRole: 'tool_output_parsing', allowDowngrade: true };
  }
  const q = String(opts.taskQuery || '').toLowerCase();
  if (/\b(implement|refactor|typescript|python|sql|patch|endpoint|compile)\b/.test(q)) {
    return { stepRole: 'code_synthesis', allowDowngrade: false };
  }
  return { stepRole: 'general_reasoning', allowDowngrade: true };
}

// ---------------------------------------------------------------------------
// 3. proactivity barrel (1-line direct import baseline)
// ---------------------------------------------------------------------------

export const BASELINE_PROACTIVITY_IMPORT = "export * from './proactivity-signals.js';";

// ---------------------------------------------------------------------------
// 4. proactivity-triage (~28-LOC simple spam/urgency wake gate)
// ---------------------------------------------------------------------------

export function baselineWakeGate(ev: {
  title?: string;
  summary?: string;
  urgency?: string;
  payloadMeta?: { from?: string; isExamAlert?: boolean };
}): boolean {
  const txt = `${ev.title || ''} ${ev.summary || ''} ${ev.payloadMeta?.from || ''}`.toLowerCase();
  const clean = txt.replace(/<!--[\s\S]*?-->/g, ' ');
  const isPromo = /newsletter|unsubscribe|discount|coupon|marketing blast|promo|sale\b/.test(clean);
  const isNegatedExam = /exam date nahi|koi official.*nahi|no official/.test(clean);
  if (isPromo && (isNegatedExam || ev.urgency !== 'urgent')) return false;
  if (ev.urgency === 'urgent' || ev.payloadMeta?.isExamAlert) return true;
  return /admit card|cutoff|result|deadline/.test(clean) && !isNegatedExam;
}

// ---------------------------------------------------------------------------
// 5. proactivity-signals (~26-LOC simple focus-state intervention policy)
// ---------------------------------------------------------------------------

export function baselineEvaluateIntervention(opts: {
  focusState: string;
  deliverableToOutbox: boolean;
  expectedUtility: number;
  isDuplicate?: boolean;
}): string {
  if (opts.isDuplicate) return 'ABSTAIN';
  if (opts.focusState === 'dnd') return opts.deliverableToOutbox && opts.expectedUtility >= 0.7 ? 'QUEUE_OUTBOX_SILENT' : 'ABSTAIN';
  if (opts.focusState === 'active_quiz' || opts.focusState === 'active_calc') {
    return opts.deliverableToOutbox ? 'QUEUE_OUTBOX_SILENT' : 'DEFER_WAIT';
  }
  return opts.expectedUtility >= 0.5 ? 'INTERVENE_NOW' : 'ABSTAIN';
}

// ---------------------------------------------------------------------------
// 6. proactivity-friction-queues (~28-LOC negation-aware Socratic gate)
// ---------------------------------------------------------------------------

export function baselineSocraticGate(query: string, hasRecurrence: boolean): boolean {
  if (!hasRecurrence) return false;
  const q = String(query || '').toLowerCase();
  const negatedSkip = /\b(?:don'?t|do not|never)\s+(?:skip|give)\b|\b(?:direct answer|skip)\s+(?:mat|nahi)\b/.test(q);
  if (negatedSkip) return true;
  if (/\b(?:just give|skip the hint|direct answer)\b/.test(q)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 7. proactivity-evpi (~24-LOC simple word-count/specificity ask gate)
// ---------------------------------------------------------------------------

export function baselineEvpiAsk(query: string, clarificationResolved = false): boolean {
  if (clarificationResolved) return false;
  const q = String(query || '').trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const specific = /\b\d+\s*(?:mcqs?|questions?|drills?|steps?)\b|\b(?:prelims|mains|json|table|step-by-step)\b/.test(q);
  if (specific || words.length >= 10) return false;
  return words.length <= 4 || /\b(help|refactor|review|compare|plan)\b/.test(q);
}

// ---------------------------------------------------------------------------
// 8. procut-pruning (~26-LOC simple line-level filler stripper)
// ---------------------------------------------------------------------------

export function baselinePrunePrompt(promptText: string): string {
  const lines = String(promptText || '').split(/\r?\n/);
  const fillerRe = /friendly|polite|welcoming|encouraging|supportive|productivity advice|study habits|stay organized|stylistic nuances|easy to skim/i;
  return lines.filter((l) => !fillerRe.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------------------
// 9. prompts-diff (~30-LOC simple CSV escaper + line diff + attr escape)
// ---------------------------------------------------------------------------

export function baselineCsvEscape(val: unknown): string {
  const raw = String(val ?? '');
  const isNegNum = /^-\d+(?:\.\d+)?$/.test(raw);
  const safe = !isNegNum && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function baselineLineDiffCounts(oldText: string, newText: string): { added: number; removed: number } {
  const o = new Set(String(oldText || '').split('\n'));
  const n = new Set(String(newText || '').split('\n'));
  let added = 0;
  let removed = 0;
  for (const l of n) if (!o.has(l)) added += 1;
  for (const l of o) if (!n.has(l)) removed += 1;
  return { added, removed };
}

export function baselineEscapeXmlAttr(str: string): string {
  return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---------------------------------------------------------------------------
// 10. mcp-study-memory (~30-LOC simple token-overlap sibling finder)
// ---------------------------------------------------------------------------

export function baselineFindSibling(
  target: { id: string; label: string; summary: string; topic: string },
  catalog: Array<{ id: string; label: string; summary: string; topic: string }>,
  events: Array<{ conceptId: string; confusedWith?: string; correct: boolean }>
): string | null {
  const explicit = events.find((e) => !e.correct && e.conceptId === target.id && e.confusedWith)?.confusedWith;
  if (explicit) return explicit;
  const tok = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3));
  const tSet = tok(`${target.label} ${target.summary} ${target.topic}`);
  let bestId: string | null = null;
  let bestScore = -1;
  for (const c of catalog) {
    if (c.id === target.id) continue;
    const cSet = tok(`${c.label} ${c.summary} ${c.topic}`);
    let inter = 0;
    for (const w of tSet) if (cSet.has(w)) inter += 1;
    if (inter > bestScore) { bestScore = inter; bestId = c.id; }
  }
  return bestId;
}

// ---------------------------------------------------------------------------
// Deterministic scorers & payload byte measurement
// ---------------------------------------------------------------------------

export function scoreRequiredSubstrings(text: string, required: string[], forbidden: string[] = []): number {
  if (required.length === 0) return 1;
  const hay = String(text || '').toLowerCase();
  let hits = 0;
  for (const r of required) {
    if (hay.includes(r.toLowerCase())) hits += 1;
  }
  for (const f of forbidden) {
    if (hay.includes(f.toLowerCase())) return 0;
  }
  return hits / required.length;
}

export function payloadJsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
}
