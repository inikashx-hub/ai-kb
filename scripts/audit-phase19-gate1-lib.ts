/**
 * Pure, decoupled ~25-35 LOC boring baselines and deterministic Gate-1 scoring
 * helpers for Phase 19 (Playground & Study Pedagogy Modules) ablation.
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
  playgroundCore: 32,
  playgroundMcpWeb: 30,
  playgroundPatch: 28,
  playgroundDimsteer: 26,
  playgroundDriveBridge: 30,
  playgroundRetire: 24,
  mcpStudyPedagogy: 30,
  mcpStudyMalleable: 26,
  curriculum: 30,
  knowledgeTracing: 32,
} as const;

// ---------------------------------------------------------------------------
// 1. playground-core (~32-LOC keyword CiteGuard + simple JSON/schema validator)
// ---------------------------------------------------------------------------

export function baselineCiteGuardFlagged(responseText: string, evidenceIds: string[]): boolean {
  const allowed = new Set(evidenceIds.map((id) => id.trim()).filter(Boolean));
  const refs = [...String(responseText || '').matchAll(/\[([A-Za-z0-9._-]{2,64})\]/g)].map((m) => m[1]);
  if (allowed.size === 0) return true;
  if (refs.length === 0) return true;
  return refs.some((id) => !allowed.has(id));
}

export function baselineValidateSchema(rawJson: string, schemaRaw: string): boolean {
  try {
    const data = JSON.parse(rawJson);
    const schema = JSON.parse(schemaRaw);
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
    return data !== null && typeof data === 'object';
  } catch {
    return false;
  }
}

export function baselineCompareLeaf(left: unknown, right: unknown): string {
  if (left === null && right === null) return 'exact';
  if (left === null || right === null) return 'type_mismatch';
  if (typeof left !== typeof right) return 'type_mismatch';
  return left === right ? 'exact' : 'value_mismatch';
}

// ---------------------------------------------------------------------------
// 2. playground-mcp-web (~30-LOC strict boolean/branch validator + tag escaper)
// ---------------------------------------------------------------------------

export function baselineValidateMcpWeb(raw: Record<string, unknown>): { ok: boolean; enabled?: boolean; branchId?: string } {
  const action = String(raw.action || '');
  if (action === 'toggle_split') {
    if (typeof raw.enabled !== 'boolean') return { ok: false };
    return { ok: true, enabled: raw.enabled };
  }
  if (action === 'stop_stream' || action === 'queue_for_aikb') {
    if (raw.branchId !== 'A' && raw.branchId !== 'B') return { ok: false };
    return { ok: true, branchId: raw.branchId };
  }
  return { ok: true };
}

export function baselineHasContiguousHistory(baseRev: number, currentRev: number, historyRevs: number[]): boolean {
  if (baseRev === currentRev) return true;
  if (baseRev < 0 || baseRev > currentRev) return false;
  const set = new Set(historyRevs);
  for (let r = baseRev + 1; r <= currentRev; r += 1) {
    if (!set.has(r)) return false;
  }
  return true;
}

export function baselineEscapeContextTag(s: string): string {
  return String(s || '').replace(/\[\/?Bidirectional Context Loop\]/gi, '[escaped-context-tag]');
}

// ---------------------------------------------------------------------------
// 3. playground-patch (~28-LOC fail-closed conflict check + path allowlist)
// ---------------------------------------------------------------------------

const BASE_ALLOWED_ROOTS = new Set(['/prompt', '/systemInstruction', '/branchA', '/branchB', '/evidence']);

export function baselinePatchConflict(baseRev: number, currentRev: number, historyCount: number): boolean {
  if (baseRev === currentRev) return false;
  if (baseRev < 0 || baseRev > currentRev) return true;
  return historyCount === 0;
}

export function baselineIsAllowedPath(p: string): boolean {
  if (!p.startsWith('/') || /__proto__|constructor|prototype/i.test(p)) return false;
  const root = '/' + p.slice(1).split('/')[0];
  return BASE_ALLOWED_ROOTS.has(root);
}

// ---------------------------------------------------------------------------
// 4. playground-dimsteer (~26-LOC safe paired-marker strip + real-ID cite count)
// ---------------------------------------------------------------------------

export function baselineStripDimSteer(prompt: string): string {
  const start = prompt.indexOf('[DimSteer Calibration]');
  const end = prompt.indexOf('[/DimSteer Calibration]');
  if (start === -1 || end === -1 || end < start) return prompt.trim();
  return `${prompt.slice(0, start)}\n${prompt.slice(end + '[/DimSteer Calibration]'.length)}`.trim();
}

export function baselineCountValidCitations(text: string, validIds: string[]): number {
  const allowed = new Set(validIds);
  const refs = [...String(text || '').matchAll(/\[([A-Za-z0-9._-]{2,64})\]/g)].map((m) => m[1]);
  return refs.filter((id) => allowed.has(id)).length;
}

// ---------------------------------------------------------------------------
// 5. playground-drive-bridge (~30-LOC LCS line diff + last-heading parser)
// ---------------------------------------------------------------------------

export function baselineLcsConflictCheck(base: string, local: string, remote: string): { conflicts: number; merged: string } {
  const b = base.split('\n');
  const l = local.split('\n');
  const r = remote.split('\n');
  const baseSet = new Set(b);
  const localAdds = l.filter((line) => !baseSet.has(line));
  const remoteChanged = new Map<string, string>();
  for (let i = 0; i < Math.min(b.length, r.length); i += 1) {
    if (b[i] !== r[i]) remoteChanged.set(b[i], r[i]);
  }
  const merged = [...localAdds, ...b.map((line) => remoteChanged.get(line) ?? line)];
  return { conflicts: 0, merged: merged.join('\n') };
}

export function baselineParseOutputSection(md: string): { prompt: string; output: string } {
  const marker = '\n## Output\n';
  const lastIdx = md.lastIndexOf(marker);
  if (lastIdx === -1) return { prompt: md, output: '' };
  const promptIdx = md.indexOf('\n## Prompt\n');
  const promptStart = promptIdx === -1 ? 0 : promptIdx + '\n## Prompt\n'.length;
  return {
    prompt: md.slice(promptStart, lastIdx).trim(),
    output: md.slice(lastIdx + marker.length).trim(),
  };
}

// ---------------------------------------------------------------------------
// 6. playground-retire (~24-LOC content+model prefix hash)
// ---------------------------------------------------------------------------

export function baselinePrefixKey(model: string, chunks: Array<{ id: string; text: string }>): string {
  const payload = JSON.stringify({ model, chunks: chunks.map((c) => [c.id, c.text]) });
  let h = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `base-${(h >>> 0).toString(16)}`;
}

// ---------------------------------------------------------------------------
// 7. mcp-study-pedagogy (~30-LOC numeric+option leak scrubber & exact 0% tagger)
// ---------------------------------------------------------------------------

export function baselineScrubLeak(text: string, correctOptionId: string, correctLabel: string): string {
  let out = String(text || '');
  const id = correctOptionId.trim();
  if (id) {
    out = out.replace(new RegExp(`\\(${id}\\)|\\boption\\s+${id}\\b`, 'gi'), '[target option]');
  }
  const nums = correctLabel.match(/\d+(?:,\d{3})*(?:\.\d+)?%?/g) || [];
  for (const n of nums) {
    out = out.replace(new RegExp(`(?<!\\d)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'g'), '[?]');
  }
  return out;
}

export function baselineDetectMisconception(prompt: string, selectedLabel: string): string {
  const sel = String(selectedLabel || '').trim();
  if (/(?<!\d)0%/.test(sel)) return 'additive_cancellation_fallacy';
  if (/discount|markup/i.test(prompt) && /net/i.test(prompt)) return 'base_shift_omission';
  return 'general_error';
}

// ---------------------------------------------------------------------------
// 8. mcp-study-malleable (~26-LOC safe suffix strip + normalized validator)
// ---------------------------------------------------------------------------

export function baselineStripFramingSuffix(text: string): string {
  const idx = text.lastIndexOf(' || [');
  return idx === -1 ? text : text.slice(0, idx).trim();
}

export function baselineIsSpatialTopic(topic: string): boolean {
  return /\b(seating|circular|floor|linear|puzzle|box|arrangement)\b/i.test(topic);
}

// ---------------------------------------------------------------------------
// 9. curriculum (~30-LOC word-boundary stage & multi-exam tagger)
// ---------------------------------------------------------------------------

export function baselineNormalizeStage(raw: string): string {
  const clean = String(raw || '').toLowerCase();
  if (/\bmains?\b/.test(clean)) return 'mains';
  if (/\bprelims?\b|\bpre\b/.test(clean)) return 'prelims';
  if (/\bdescriptive\b/.test(clean)) return 'descriptive';
  if (/\binterview\b/.test(clean)) return 'interview';
  return '';
}

export function baselineMatchesCurriculum(
  itemText: string,
  pred: { exams?: string[]; syllabusNodes?: string[] }
): boolean {
  const t = itemText.toLowerCase();
  if (pred.exams?.length) {
    const matched = pred.exams.some((e) => t.includes(e.replace('-', ' ')));
    if (!matched) return false;
  }
  if (pred.syllabusNodes?.includes('reasoning-prelims') && /\bcoded\b|\breverse\s+syllogism\b/.test(t)) {
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// 10. knowledge-tracing (~32-LOC phrase-boundary matcher)
// ---------------------------------------------------------------------------

export function baselineKtHitMatches(hitText: string, phrases: string[]): boolean {
  const hay = String(hitText || '').toLowerCase();
  return phrases.some((p) => {
    const norm = p.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return norm.length >= 4 && new RegExp(`\\b${norm}\\b`, 'i').test(hay);
  });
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
