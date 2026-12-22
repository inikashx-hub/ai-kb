// Bi-temporal web fact ingestion, supersession edges, delta consolidation, and shard delta planning.

export const LIVE_BANKING_WEB_SHARD_ID = 'live-banking-web';
export const LIVE_BANKING_WEB_SHARD_PATH = '_ai_bundles/idx/general/live-banking-web.json';

export interface BiTemporalFact {
  factKey: string;
  label: string;
  value: string;
  unit: string;
  validFrom: string;
  validTo?: string;
  recordedAt: string;
  sourceUrl?: string;
  sourceTitle?: string;
  confidence: number;
}

export interface BiTemporalSupersessionEdge {
  id?: string;
  edgeId?: string;
  factKey: string;
  label?: string;
  supersedes_id?: string;
  new_fact_id?: string;
  old_value?: string;
  new_value?: string;
  unit?: string;
  numeric_delta?: number;
  valid_from?: string;
  valid_to?: string;
  ingested_at?: string;
  older_url?: string;
  newer_url?: string;
  older_date?: string;
  newer_date?: string;
  isTemporalSupersession?: boolean;
  newerDateIso?: string;
  olderDateIso?: string;
  newerValue?: string;
  olderValue?: string;
  newerSourceUrl?: string;
  olderSourceUrl?: string;
  reason?: string;
}

export interface ConsolidatedDeltaSlab {
  slabVersion: number;
  updatedAt: string;
  items: Record<string, unknown>[];
  supersessions: BiTemporalSupersessionEdge[];
  itemCount: number;
}

export function normalizeFactKey(topic: string, unit = 'num'): string {
  const cleanTopic = String(topic || 'fact')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  const cleanUnit = String(unit || 'num')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, '')
    .slice(0, 12);
  return `${cleanTopic || 'fact'}::${cleanUnit || 'num'}`;
}

export function normalizeTemporalDateIso(raw: unknown, fallback = ''): string {
  if (raw === null || raw === undefined) return fallback;
  const s = String(raw).trim();
  if (!s) return fallback;
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const ymMatch = s.match(/^(\d{4})-(\d{2})$/);
  if (ymMatch) return `${ymMatch[1]}-${ymMatch[2]}-01`;
  const yearMatch = s.match(/\b(19\d{2}|20\d{2})\b/);
  if (yearMatch) {
    const parsed = Date.parse(s);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString().slice(0, 10);
    }
    return `${yearMatch[1]}-01-01`;
  }
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return fallback;
}

export function detectHistoricalComparisonIntent(query: string): boolean {
  return /\b(histor|previous|prior|before|after|changed|change\s+from|compare|vs\.?|versus|evolution|trend|timeline|earlier|old\s+rate|since\s+20\d{2}|20\d{2}\s+and\s+20\d{2})\b/i.test(
    String(query || '')
  );
}

export function extractBiTemporalFactsFromText(
  text: string,
  meta: { url?: string; title?: string; publishedDate?: string } = {}
): BiTemporalFact[] {
  const clean = String(text || '');
  if (!clean.trim()) return [];
  const validFrom = normalizeTemporalDateIso(meta.publishedDate, new Date().toISOString().slice(0, 10));
  const recordedAt = new Date().toISOString();
  const facts: BiTemporalFact[] = [];
  const re =
    /\b(repo\s+rate|reverse\s+repo|crr|slr|msf|sdf|bank\s+rate|cpi\s+inflation|gdp\s+growth|fiscal\s+deficit)\s*(?:is|at|of|to|unchanged\s+at|:|=)?\s*(\d+(?:\.\d+)?)\s*(%|bps|percent)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const label = m[1].trim();
    const val = m[2].trim();
    const unit = (m[3] || '%').toLowerCase();
    facts.push({
      factKey: normalizeFactKey(label, unit),
      label,
      value: `${val}${unit === 'percent' ? '%' : unit}`,
      unit,
      validFrom,
      recordedAt,
      sourceUrl: meta.url,
      sourceTitle: meta.title,
      confidence: 0.78,
    });
    if (facts.length >= 20) break;
  }
  return facts;
}

export function filterBiTemporalFactsForQuery(
  facts: BiTemporalFact[] = [],
  query = '',
  opts: { asOfDate?: string; includeSuperseded?: boolean } = {}
): BiTemporalFact[] {
  const includeOld = Boolean(opts.includeSuperseded || detectHistoricalComparisonIntent(query));
  const asOf = opts.asOfDate ? normalizeTemporalDateIso(opts.asOfDate, '') : '';
  const qToks = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(t => t.length >= 2);
  const filtered = facts.filter(f => {
    if (!includeOld && f.validTo && asOf && f.validTo < asOf) return false;
    if (asOf && f.validFrom > asOf) return false;
    if (qToks.length === 0) return true;
    const hay = `${f.label} ${f.factKey}`.toLowerCase();
    return qToks.some(t => hay.includes(t));
  });
  return filtered.sort((a, b) => (b.validFrom || '').localeCompare(a.validFrom || ''));
}

export function buildBiTemporalSupersessionPlan(input: {
  existingFacts?: BiTemporalFact[];
  incomingFacts?: BiTemporalFact[];
  edges?: BiTemporalSupersessionEdge[];
} = {}): { edges: BiTemporalSupersessionEdge[]; supersededKeys: string[] } {
  const existing = Array.isArray(input.existingFacts) ? input.existingFacts : [];
  const incoming = Array.isArray(input.incomingFacts) ? input.incomingFacts : [];
  const edges: BiTemporalSupersessionEdge[] = Array.isArray(input.edges) ? [...input.edges] : [];
  const supersededKeys = new Set<string>();

  const latestByKey = new Map<string, BiTemporalFact>();
  for (const f of existing) {
    const prev = latestByKey.get(f.factKey);
    if (!prev || f.validFrom >= prev.validFrom) latestByKey.set(f.factKey, f);
  }
  for (const inc of incoming) {
    const prev = latestByKey.get(inc.factKey);
    if (prev && prev.value !== inc.value && inc.validFrom >= prev.validFrom) {
      edges.push({
        id: `sup:${inc.factKey}:${inc.validFrom}`,
        factKey: inc.factKey,
        newerDateIso: inc.validFrom,
        olderDateIso: prev.validFrom,
        newerValue: inc.value,
        olderValue: prev.value,
        newerSourceUrl: inc.sourceUrl,
        olderSourceUrl: prev.sourceUrl,
        reason: 'newer_effective_date',
      });
      supersededKeys.add(inc.factKey);
      latestByKey.set(inc.factKey, inc);
    }
  }
  return { edges, supersededKeys: Array.from(supersededKeys) };
}

export function buildBiTemporalSupersessionShardItems(
  edges: BiTemporalSupersessionEdge[] = []
): Array<Record<string, unknown>> {
  return edges.map(edge => ({
    id: edge.id,
    kind: 'supersession',
    factKey: edge.factKey,
    newerDateIso: edge.newerDateIso,
    olderDateIso: edge.olderDateIso,
    newerValue: edge.newerValue || '',
    olderValue: edge.olderValue || '',
    text: `Fact ${edge.factKey}: ${edge.olderValue || 'prior'} (${edge.olderDateIso}) superseded by ${edge.newerValue || 'updated'} (${edge.newerDateIso}).`,
    sourceUrl: edge.newerSourceUrl || '',
  }));
}

export function shouldConsolidateWebDeltas(input: {
  deltaCount?: number;
  pendingDeltas?: unknown[];
  threshold?: number;
}): boolean {
  const count =
    typeof input.deltaCount === 'number'
      ? input.deltaCount
      : Array.isArray(input.pendingDeltas)
        ? input.pendingDeltas.length
        : 0;
  const threshold = Math.max(1, Number(input.threshold) || 8);
  return count >= threshold;
}

export function buildConsolidatedDeltaSlab(input: {
  baseSlab?: Partial<ConsolidatedDeltaSlab> | null;
  deltas?: Array<Record<string, unknown>>;
  supersessions?: BiTemporalSupersessionEdge[];
} = {}): ConsolidatedDeltaSlab {
  const baseItems = Array.isArray(input.baseSlab?.items) ? input.baseSlab!.items : [];
  const nextItems = [...baseItems];
  const seenIds = new Set(baseItems.map(it => String(it?.id || '')).filter(Boolean));
  for (const d of input.deltas || []) {
    const id = String(d?.id || '');
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    nextItems.push(d);
  }
  const supersessions = [
    ...(Array.isArray(input.baseSlab?.supersessions) ? input.baseSlab!.supersessions : []),
    ...(Array.isArray(input.supersessions) ? input.supersessions : []),
  ];
  return {
    slabVersion: (Number(input.baseSlab?.slabVersion) || 0) + 1,
    updatedAt: new Date().toISOString(),
    items: nextItems,
    supersessions,
    itemCount: nextItems.length,
  };
}

export function planBankingIndexDelta(input: {
  hits?: Array<Record<string, unknown>>;
  existingUrls?: string[];
} = {}): { addItems: Array<Record<string, unknown>>; skippedDuplicates: number } {
  const existing = new Set((input.existingUrls || []).map(u => String(u).trim().toLowerCase()));
  const addItems: Array<Record<string, unknown>> = [];
  let skippedDuplicates = 0;
  for (const hit of input.hits || []) {
    const url = String(hit?.url || hit?.sourceUrl || '').trim().toLowerCase();
    if (url && existing.has(url)) {
      skippedDuplicates++;
      continue;
    }
    if (url) existing.add(url);
    addItems.push(hit);
  }
  return { addItems, skippedDuplicates };
}

export function planVerifiedWebPassagePromotion(input: {
  passages?: Array<Record<string, unknown>>;
  minScore?: number;
} = {}): { promoted: Array<Record<string, unknown>>; heldBack: Array<Record<string, unknown>> } {
  const minScore = typeof input.minScore === 'number' ? input.minScore : 0.6;
  const promoted: Array<Record<string, unknown>> = [];
  const heldBack: Array<Record<string, unknown>> = [];
  for (const p of input.passages || []) {
    const score = Number(p?.verificationScore ?? p?.score ?? 0);
    if (score >= minScore && p?.verified !== false) promoted.push(p);
    else heldBack.push(p);
  }
  return { promoted, heldBack };
}
