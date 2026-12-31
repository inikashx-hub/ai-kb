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
  consolidatedAt: string;
  updatedAt: string;
  items: Record<string, unknown>[];
  supersessions: BiTemporalSupersessionEdge[];
  itemCount: number;
  docCount: number;
  verifiedDocCount: number;
  embeddedCount: number;
  muveraFdeCount: number;
  lshBucketCount: number;
  pcaSummary: {
    hasCentroid: boolean;
    sampleCount: number;
    residualVariance: number;
  };
  residualTree: Record<string, { baseConceptKey: string; docIds: string[]; updatedAt: string }>;
  shardDescriptor: Record<string, unknown>;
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
  const isValidYmd = (y: number, m: number, d: number) => {
    if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  };
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    return isValidYmd(y, m, d) ? `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}` : fallback;
  }
  const ymMatch = s.match(/^(\d{4})-(\d{2})$/);
  if (ymMatch) {
    const y = Number(ymMatch[1]);
    const m = Number(ymMatch[2]);
    return isValidYmd(y, m, 1) ? `${ymMatch[1]}-${ymMatch[2]}-01` : fallback;
  }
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
  textOrInput:
    | string
    | { text?: string; url?: string; title?: string; publishedDate?: string; ingestedAt?: string },
  metaArg: { url?: string; title?: string; publishedDate?: string; ingestedAt?: string } = {}
): BiTemporalFact[] {
  const isObj = textOrInput && typeof textOrInput === 'object';
  const raw = String(isObj ? textOrInput.text || '' : textOrInput || '');
  const clean = raw.replace(
    /<\s*(?:script|style|iframe|object|embed|noscript)\b[^>]*>(?:[\s\S]*?<\s*\/\s*(?:script|style|iframe|object|embed|noscript)\s*>|[\s\S]*$)|<!--(?:[\s\S]*?-->|[\s\S]*$)/gi,
    ' '
  );
  const meta = isObj ? textOrInput : metaArg;
  if (!clean.trim()) return [];
  const validFrom = normalizeTemporalDateIso(meta.publishedDate, new Date().toISOString().slice(0, 10));
  const recordedAt = String(meta.ingestedAt || new Date().toISOString());
  const facts: BiTemporalFact[] = [];
  const re =
    /\b(repo\s+rate|reverse\s+repo|crr|slr|msf|sdf|bank\s+rate|cpi\s+inflation|gdp\s+growth|fiscal\s+deficit)\s*(?:is|at|of|to|kept\s+(?:the\s+)?|revised\s+(?:the\s+)?|unchanged\s+at|:|=)?\s*(\d+(?:\.\d+)?)\s*(%|(?:bps|percent)\b)/gi;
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

function parseFactNumericValue(rawVal: unknown, fallbackNum?: unknown): number | null {
  if (typeof fallbackNum === 'number' && Number.isFinite(fallbackNum)) return fallbackNum;
  const s = String(rawVal ?? '').trim();
  if (!s) return null;
  const m = s.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export interface BiTemporalFactQueryResult {
  intent: 'current' | 'historical_comparison';
  supersededCount: number;
  facts: Array<Record<string, unknown>>;
  comparisonPairs: Array<{
    factKey: string;
    from: Record<string, unknown>;
    to: Record<string, unknown>;
    numericDelta: number | null;
  }>;
}

export function filterBiTemporalFactsForQuery(
  facts?: BiTemporalFact[],
  query?: string,
  opts?: { asOfDate?: string; includeSuperseded?: boolean }
): BiTemporalFact[];
export function filterBiTemporalFactsForQuery(input: {
  facts?: Array<Record<string, unknown>>;
  query?: string;
  asOfDate?: string;
  includeSuperseded?: boolean;
}): BiTemporalFactQueryResult;
export function filterBiTemporalFactsForQuery(
  factsOrInput:
    | BiTemporalFact[]
    | {
        facts?: Array<Record<string, unknown>>;
        query?: string;
        asOfDate?: string;
        includeSuperseded?: boolean;
      } = [],
  queryArg = '',
  optsArg: { asOfDate?: string; includeSuperseded?: boolean } = {}
): BiTemporalFact[] | BiTemporalFactQueryResult {
  const isObjInput = Boolean(
    factsOrInput && typeof factsOrInput === 'object' && !Array.isArray(factsOrInput)
  );
  const rawFacts: Array<Record<string, unknown>> = isObjInput
    ? Array.isArray((factsOrInput as { facts?: Array<Record<string, unknown>> }).facts)
      ? (factsOrInput as { facts: Array<Record<string, unknown>> }).facts
      : []
    : Array.isArray(factsOrInput)
      ? (factsOrInput as unknown as Array<Record<string, unknown>>)
      : [];
  const query = isObjInput
    ? String((factsOrInput as { query?: string }).query || '')
    : String(queryArg || '');
  const opts = isObjInput
    ? {
        asOfDate: (factsOrInput as { asOfDate?: string }).asOfDate,
        includeSuperseded: (factsOrInput as { includeSuperseded?: boolean }).includeSuperseded,
      }
    : optsArg;

  const isHistorical = detectHistoricalComparisonIntent(query);
  const includeOld = Boolean(opts.includeSuperseded || isHistorical);
  const asOf = opts.asOfDate ? normalizeTemporalDateIso(opts.asOfDate, '') : '';
  const qToks = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(t => t.length >= 2);

  const matchesQueryTokens = (f: Record<string, unknown>): boolean => {
    if (qToks.length === 0) return true;
    const hay = `${String(f.label || '')} ${String(f.factKey || f.key || '')} ${String(f.title || '')}`.toLowerCase();
    return qToks.some(t => hay.includes(t));
  };

  const getValidFrom = (f: Record<string, unknown>): string =>
    String(f.validFrom || f.valid_from || '');
  const getValidTo = (f: Record<string, unknown>): string =>
    String(f.validTo || f.valid_to || '');
  const isSupersededFact = (f: Record<string, unknown>): boolean =>
    f.isCurrent === false ||
    f.is_current === false ||
    f.temporal_status === 'superseded' ||
    Boolean(getValidTo(f) && (!asOf || getValidTo(f) < asOf));

  const filtered = rawFacts.filter(f => {
    if (!f || typeof f !== 'object') return false;
    if (!includeOld && isSupersededFact(f)) return false;
    const vf = getValidFrom(f);
    if (asOf && vf > asOf) return false;
    return matchesQueryTokens(f);
  });

  filtered.sort((a, b) => getValidFrom(b).localeCompare(getValidFrom(a)));

  if (!isObjInput) {
    return filtered as unknown as BiTemporalFact[];
  }

  const normalizedFacts = filtered.map(f => {
    const valueText = String(f.valueText ?? f.value ?? '').trim();
    const numericValue = parseFactNumericValue(valueText, f.numericValue);
    const superseded = isSupersededFact(f);
    return {
      ...f,
      valueText,
      value: String(f.value ?? valueText),
      ...(numericValue !== null ? { numericValue } : {}),
      temporal_status: String(f.temporal_status || (superseded ? 'superseded' : 'current')),
    };
  });

  const comparisonPairs: BiTemporalFactQueryResult['comparisonPairs'] = [];
  if (isHistorical) {
    const byKey = new Map<string, Array<Record<string, unknown>>>();
    for (const f of rawFacts) {
      if (!f || typeof f !== 'object' || !matchesQueryTokens(f)) continue;
      const key = String(f.factKey || f.key || '');
      if (!key) continue;
      const arr = byKey.get(key) || [];
      arr.push(f);
      byKey.set(key, arr);
    }
    for (const [factKey, list] of byKey.entries()) {
      if (list.length < 2) continue;
      const sorted = [...list]
        .map(f => {
          const vt = String(f.valueText ?? f.value ?? '').trim();
          return {
            ...f,
            valueText: vt,
            numericValue: parseFactNumericValue(vt, f.numericValue),
          };
        })
        .sort((a, b) => getValidFrom(a).localeCompare(getValidFrom(b)));
      const from = sorted[0];
      const to = sorted[sorted.length - 1];
      if (!from || !to) continue;
      const fromNum = parseFactNumericValue(from.valueText, from.numericValue);
      const toNum = parseFactNumericValue(to.valueText, to.numericValue);
      const numericDelta =
        fromNum !== null && toNum !== null ? Number((toNum - fromNum).toFixed(6)) : null;
      comparisonPairs.push({ factKey, from, to, numericDelta });
    }
  }

  return {
    intent: isHistorical ? 'historical_comparison' : 'current',
    supersededCount: normalizedFacts.filter(f => isSupersededFact(f)).length,
    facts: normalizedFacts,
    comparisonPairs,
  };
}

function toServerFactKey(rawKey: string, unit?: string): string {
  const k = String(rawKey || '').trim();
  if (!k) return 'fact:val';
  if (k.includes('::%')) return k.replace('::%', ':pct');
  if (k.includes('::')) return k.replace('::', ':');
  if (k.includes(':')) return k;
  const u = String(unit || '').toLowerCase();
  const suffix = u === '%' || u === 'percent' ? 'pct' : u || 'val';
  return `${k}:${suffix}`;
}

export function buildBiTemporalSupersessionPlan(input: {
  existingFacts?: BiTemporalFact[];
  incomingFacts?: BiTemporalFact[];
  edges?: BiTemporalSupersessionEdge[];
  facts?: Array<Record<string, unknown>>;
  existingFactsById?: Record<string, Record<string, unknown>>;
  conflictEdges?: Array<Record<string, unknown>>;
  nowMs?: number;
  nowIso?: string;
  reason?: string;
} = {}): {
  edges: BiTemporalSupersessionEdge[];
  supersededKeys: string[];
  invalidatedFacts: Array<Record<string, unknown>>;
  upsertedFacts: Array<Record<string, unknown>>;
  nextFactsById: Record<string, Record<string, unknown>>;
  invalidatedUrls: string[];
  invalidatedFactKeys: string[];
  invalidatedTopicTerms: string[];
} {
  // Server MVCC bi-temporal shape: { facts, existingFactsById, conflictEdges, nowMs, nowIso, reason }
  if (Array.isArray(input.facts) || input.existingFactsById || Array.isArray(input.conflictEdges)) {
    const nowIso = String(input.nowIso || new Date(input.nowMs || Date.now()).toISOString());
    const nextFactsById: Record<string, Record<string, unknown>> = {};
    if (input.existingFactsById && typeof input.existingFactsById === 'object') {
      for (const [id, rec] of Object.entries(input.existingFactsById)) {
        if (rec && typeof rec === 'object') nextFactsById[id] = { ...rec };
      }
    }

    const activeByKey = new Map<string, Record<string, unknown>>();
    for (const [id, rec] of Object.entries(nextFactsById)) {
      if (rec.is_current === false) continue;
      const key = toServerFactKey(String(rec.factKey || rec.key || ''), String(rec.unit || ''));
      const prev = activeByKey.get(key);
      const prevDate = String(prev?.valid_from || prev?.validFrom || '');
      const curDate = String(rec.valid_from || rec.validFrom || '');
      if (!prev || curDate >= prevDate) {
        activeByKey.set(key, { ...rec, factId: String(rec.factId || id), factKey: key });
      }
    }

    const edges: BiTemporalSupersessionEdge[] = [];
    const supersededKeys = new Set<string>();
    const invalidatedFacts: Array<Record<string, unknown>> = [];
    const upsertedFacts: Array<Record<string, unknown>> = [];
    const invalidatedUrls = new Set<string>();
    const invalidatedFactKeys = new Set<string>();
    const invalidatedTopicTerms = new Set<string>();

    const incomingFacts = Array.isArray(input.facts) ? input.facts : [];
    for (let i = 0; i < incomingFacts.length; i++) {
      const f = incomingFacts[i];
      if (!f || typeof f !== 'object') continue;
      const factKey = toServerFactKey(String(f.factKey || f.label || f.topic || ''), String(f.unit || ''));
      const val = String(f.value ?? f.valueText ?? f.new_value ?? '').trim();
      const numVal = parseFactNumericValue(val, f.numericValue);
      const validFrom = normalizeTemporalDateIso(f.validFrom || f.valid_from || f.publishedDate || nowIso.slice(0, 10), nowIso.slice(0, 10));
      const label = String(f.label || factKey.split(':')[0].replace(/_/g, ' '));
      const sourceUrl = String(f.sourceUrl || f.url || '');
      const factId = String(f.factId || `fact:${factKey}:${validFrom}:${simplePromoFingerprint(`${factKey}|${val}|${validFrom}`)}`);

      const prev = activeByKey.get(factKey);
      const prevVal = String(prev?.value ?? prev?.valueText ?? '').trim();
      const prevDate = normalizeTemporalDateIso(prev?.valid_from || prev?.validFrom || '', '');
      const prevId = String(prev?.factId || '');
      const prevUrl = String(prev?.sourceUrl || prev?.url || '');

      if (prev && prevId && prevId !== factId && prevVal !== val && validFrom >= prevDate) {
        const invalidatedRec: Record<string, unknown> = {
          ...prev,
          factId: prevId,
          factKey,
          value: prevVal,
          valueText: String(prev?.valueText ?? prevVal),
          is_current: false,
          temporal_status: 'superseded',
          valid_to: validFrom,
          superseded_by_id: factId,
          updated_at: nowIso,
        };
        nextFactsById[prevId] = invalidatedRec;
        invalidatedFacts.push(invalidatedRec);
        if (prevUrl) invalidatedUrls.add(prevUrl);
        invalidatedFactKeys.add(factKey);
        invalidatedTopicTerms.add(factKey.split(':')[0].replace(/_/g, ' '));
        invalidatedTopicTerms.add(label.toLowerCase());

        const newRec: Record<string, unknown> = {
          factId,
          factKey,
          label,
          value: val,
          valueText: val,
          ...(numVal !== null ? { numericValue: numVal } : {}),
          unit: String(f.unit || (val.endsWith('%') ? '%' : 'num')),
          valid_from: validFrom,
          validFrom,
          valid_to: null,
          is_current: true,
          temporal_status: 'current',
          supersedes_id: prevId,
          sourceUrl,
          recordedAt: nowIso,
        };
        nextFactsById[factId] = newRec;
        upsertedFacts.push(newRec);
        activeByKey.set(factKey, newRec);

        edges.push({
          id: `sup:${factKey}:${validFrom}`,
          edgeId: `sup:${factKey}:${validFrom}`,
          factKey,
          label,
          supersedes_id: prevId,
          new_fact_id: factId,
          old_value: prevVal,
          new_value: val,
          olderValue: prevVal,
          newerValue: val,
          unit: String(newRec.unit || ''),
          valid_from: validFrom,
          ingested_at: nowIso,
          older_url: prevUrl,
          newer_url: sourceUrl,
          older_date: prevDate,
          newer_date: validFrom,
          olderDateIso: prevDate,
          newerDateIso: validFrom,
          olderSourceUrl: prevUrl,
          newerSourceUrl: sourceUrl,
          isTemporalSupersession: true,
          reason: String(input.reason || 'newer_effective_date'),
        });
        supersededKeys.add(factKey);
      } else {
        const storedRec: Record<string, unknown> = {
          ...(nextFactsById[factId] || {}),
          factId,
          factKey,
          label,
          value: val,
          valueText: val,
          ...(numVal !== null ? { numericValue: numVal } : {}),
          unit: String(f.unit || (val.endsWith('%') ? '%' : 'num')),
          valid_from: validFrom,
          validFrom,
          valid_to: null,
          is_current: true,
          temporal_status: 'current',
          sourceUrl,
          recordedAt: nowIso,
        };
        if (prev && prevId && prevId !== factId && validFrom >= prevDate) {
          const rolledRec: Record<string, unknown> = {
            ...prev,
            factId: prevId,
            factKey,
            value: prevVal,
            valueText: String(prev?.valueText ?? prevVal),
            is_current: false,
            temporal_status: 'superseded',
            valid_to: validFrom,
            superseded_by_id: factId,
            updated_at: nowIso,
          };
          nextFactsById[prevId] = rolledRec;
          invalidatedFacts.push(rolledRec);
          invalidatedFactKeys.add(factKey);
        }
        nextFactsById[factId] = storedRec;
        if (!prev || validFrom >= prevDate) {
          activeByKey.set(factKey, storedRec);
        }
        upsertedFacts.push(storedRec);
      }
    }

    return {
      edges,
      supersededKeys: Array.from(supersededKeys),
      invalidatedFacts,
      upsertedFacts,
      nextFactsById,
      invalidatedUrls: Array.from(invalidatedUrls),
      invalidatedFactKeys: Array.from(invalidatedFactKeys),
      invalidatedTopicTerms: Array.from(invalidatedTopicTerms).filter(Boolean),
    };
  }

  // Legacy unit-test shape: { existingFacts, incomingFacts, edges }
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
  return {
    edges,
    supersededKeys: Array.from(supersededKeys),
    invalidatedFacts: [],
    upsertedFacts: [],
    nextFactsById: {},
    invalidatedUrls: [],
    invalidatedFactKeys: [],
    invalidatedTopicTerms: [],
  };
}

export function buildBiTemporalSupersessionShardItems(
  edgesOrInput:
    | BiTemporalSupersessionEdge[]
    | {
        plan?: {
          edges?: BiTemporalSupersessionEdge[];
          invalidatedFacts?: Array<Record<string, unknown>>;
          upsertedFacts?: Array<Record<string, unknown>>;
        };
        nowIso?: string;
      } = []
): Array<Record<string, unknown>> {
  if (Array.isArray(edgesOrInput)) {
    return edgesOrInput.map(edge => ({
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
  const plan = edgesOrInput?.plan || {};
  const nowIso = String(edgesOrInput?.nowIso || new Date().toISOString());
  const out: Array<Record<string, unknown>> = [];
  for (const inv of plan.invalidatedFacts || []) {
    const id = String(inv.factId || '');
    const vText = String(inv.valueText ?? inv.value ?? '');
    out.push({
      doc_id: id,
      id,
      kind: 'bi_temporal_fact',
      factKey: inv.factKey,
      label: inv.label,
      title: `${String(inv.label || inv.factKey || 'Fact')}: ${vText} (Superseded)`,
      summary: `${String(inv.label || inv.factKey || 'Fact')} ${vText} superseded effective ${String(inv.valid_to || '')}.`,
      value: inv.value,
      valueText: vText,
      is_current: false,
      temporal_status: 'superseded',
      valid_from: inv.valid_from,
      valid_to: inv.valid_to,
      superseded_by_id: inv.superseded_by_id,
      url: String(inv.sourceUrl || ''),
      sourceUrl: inv.sourceUrl || '',
      updated_at: nowIso,
    });
  }
  for (const up of plan.upsertedFacts || []) {
    const id = String(up.factId || '');
    const vText = String(up.valueText ?? up.value ?? '');
    out.push({
      doc_id: id,
      id,
      kind: 'bi_temporal_fact',
      factKey: up.factKey,
      label: up.label,
      title: `${String(up.label || up.factKey || 'Fact')}: ${vText} (Current)`,
      summary: `${String(up.label || up.factKey || 'Fact')} current value ${vText} effective ${String(up.valid_from || '')}.`,
      value: up.value,
      valueText: vText,
      is_current: true,
      temporal_status: 'current',
      valid_from: up.valid_from,
      ...(up.supersedes_id ? { supersedes_id: up.supersedes_id } : {}),
      url: String(up.sourceUrl || ''),
      sourceUrl: up.sourceUrl || '',
      updated_at: nowIso,
    });
  }
  for (const edge of plan.edges || []) {
    out.push({
      doc_id: String(edge.id || edge.edgeId || `sup:${edge.factKey}`),
      id: edge.id || edge.edgeId,
      kind: 'supersession',
      factKey: edge.factKey,
      newerDateIso: edge.newerDateIso || edge.valid_from,
      olderDateIso: edge.olderDateIso || edge.older_date,
      newerValue: edge.newerValue || edge.new_value || '',
      olderValue: edge.olderValue || edge.old_value || '',
      text: `Fact ${edge.factKey}: ${edge.old_value || edge.olderValue || 'prior'} (${edge.older_date || edge.olderDateIso}) superseded by ${edge.new_value || edge.newerValue || 'updated'} (${edge.valid_from || edge.newerDateIso}).`,
      sourceUrl: edge.newer_url || edge.newerSourceUrl || '',
      updated_at: nowIso,
    });
  }
  return out;
}

export function shouldConsolidateWebDeltas(input: {
  deltaCount?: number;
  pendingDeltaCount?: number;
  indexedCount?: number;
  pendingDeltas?: unknown[];
  threshold?: number;
  policy?: { consolidateDeltaThreshold?: number };
} = {}): { shouldConsolidate: boolean; reason: string; pendingDeltaCount: number; threshold: number } {
  const pendingDeltaCount =
    typeof input.pendingDeltaCount === 'number'
      ? input.pendingDeltaCount
      : typeof input.deltaCount === 'number'
        ? input.deltaCount
        : Array.isArray(input.pendingDeltas)
          ? input.pendingDeltas.length
          : 0;
  const policyThreshold = Number(input.policy?.consolidateDeltaThreshold);
  const threshold = Math.max(
    1,
    Number.isFinite(policyThreshold) && policyThreshold > 0
      ? policyThreshold
      : Number(input.threshold) || 5
  );
  const shouldConsolidate = pendingDeltaCount >= threshold;
  return {
    shouldConsolidate,
    reason: shouldConsolidate ? 'pending_delta_threshold_reached' : 'below_threshold',
    pendingDeltaCount,
    threshold,
  };
}

function computePcaSummary(items: Record<string, unknown>[]): {
  hasCentroid: boolean;
  sampleCount: number;
  residualVariance: number;
} {
  const vecs: number[][] = [];
  let dim = 0;
  for (const it of items) {
    const v = it?.vec;
    if (Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'number' && Number.isFinite(x))) {
      if (dim === 0) dim = v.length;
      if (v.length === dim) vecs.push(v as number[]);
    }
  }
  if (vecs.length === 0) {
    return { hasCentroid: false, sampleCount: 0, residualVariance: 0 };
  }
  const centroid = new Array<number>(dim).fill(0);
  for (const v of vecs) {
    for (let j = 0; j < dim; j++) centroid[j] += v[j];
  }
  for (let j = 0; j < dim; j++) centroid[j] /= vecs.length;
  let sumSq = 0;
  for (const v of vecs) {
    for (let j = 0; j < dim; j++) {
      const d = v[j] - centroid[j];
      sumSq += d * d;
    }
  }
  return {
    hasCentroid: true,
    sampleCount: vecs.length,
    residualVariance: Number((sumSq / vecs.length).toFixed(6)),
  };
}

export function buildConsolidatedDeltaSlab(input: {
  items?: Array<Record<string, unknown>>;
  existingEntriesByDocId?: Record<string, unknown>;
  prevSlabVersion?: number;
  nowMs?: number;
  baseSlab?: Partial<ConsolidatedDeltaSlab> | null;
  deltas?: Array<Record<string, unknown>>;
  supersessions?: BiTemporalSupersessionEdge[];
} = {}): ConsolidatedDeltaSlab {
  const nowIso = new Date(
    typeof input.nowMs === 'number' && Number.isFinite(input.nowMs) ? input.nowMs : Date.now()
  ).toISOString();

  const baseItems = Array.isArray(input.baseSlab?.items) ? input.baseSlab!.items : [];
  const rawItems = Array.isArray(input.items) ? input.items : [];
  const rawDeltas = Array.isArray(input.deltas) ? input.deltas : [];

  const nextItems: Record<string, unknown>[] = [];
  const seenIds = new Set<string>();
  for (const it of [...baseItems, ...rawItems, ...rawDeltas]) {
    if (!it || typeof it !== 'object') continue;
    const id = String((it as Record<string, unknown>).doc_id || (it as Record<string, unknown>).id || '');
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    nextItems.push(it);
  }

  const existingEntries =
    input.existingEntriesByDocId && typeof input.existingEntriesByDocId === 'object'
      ? input.existingEntriesByDocId
      : {};
  const existingKeys = Object.keys(existingEntries);

  let verifiedDocCount = 0;
  let embeddedCount = 0;
  let muveraFdeCount = 0;
  const lshBuckets = new Set<string>();
  const residualTree: Record<string, { baseConceptKey: string; docIds: string[]; updatedAt: string }> = {};

  for (const it of nextItems) {
    const docId = String(it.doc_id || it.id || '');
    const verStatus = String(it.verification_status || '').toLowerCase();
    if (
      verStatus === 'supported' ||
      verStatus === 'partially_supported' ||
      (!verStatus && it.is_current !== false)
    ) {
      verifiedDocCount++;
    }
    if (Array.isArray(it.vec) && it.vec.length > 0) embeddedCount++;
    if (it.muvera_fde && typeof it.muvera_fde === 'object') muveraFdeCount++;
    if (Array.isArray(it.lsh_buckets)) {
      for (const b of it.lsh_buckets) {
        if (b !== null && b !== undefined) lshBuckets.add(String(b));
      }
    } else if (typeof it.lsh_signature === 'string' && it.lsh_signature) {
      lshBuckets.add(it.lsh_signature);
    }

    const baseTopicKey = String(it.base_topic_key || it.topic_key || '').trim();
    if (baseTopicKey && docId) {
      if (!residualTree[baseTopicKey]) {
        residualTree[baseTopicKey] = {
          baseConceptKey: String(it.base_concept_key || `concept:${baseTopicKey}`),
          docIds: [],
          updatedAt: nowIso,
        };
      }
      if (!residualTree[baseTopicKey].docIds.includes(docId)) {
        residualTree[baseTopicKey].docIds.push(docId);
      }
    }
  }

  const supersessions = [
    ...(Array.isArray(input.baseSlab?.supersessions) ? input.baseSlab!.supersessions : []),
    ...(Array.isArray(input.supersessions) ? input.supersessions : []),
  ];
  const prevVer =
    typeof input.prevSlabVersion === 'number'
      ? input.prevSlabVersion
      : Number(input.baseSlab?.slabVersion) || 0;
  const slabVersion = prevVer + 1;
  const docCount = Math.max(nextItems.length, existingKeys.length);
  const pcaSummary = computePcaSummary(nextItems);

  const shardDescriptor: Record<string, unknown> = {
    shard_id: LIVE_BANKING_WEB_SHARD_ID,
    idx_path: LIVE_BANKING_WEB_SHARD_PATH,
    slab_version: slabVersion,
    doc_count: docCount,
    units_count: docCount,
    verified_doc_count: verifiedDocCount,
    embedded_count: embeddedCount,
    muvera_fde_count: muveraFdeCount,
    lsh_bucket_count: lshBuckets.size,
    residual_topics_count: Object.keys(residualTree).length,
    consolidated_at: nowIso,
  };

  return {
    slabVersion,
    consolidatedAt: nowIso,
    updatedAt: nowIso,
    items: nextItems,
    supersessions,
    itemCount: nextItems.length,
    docCount,
    verifiedDocCount,
    embeddedCount,
    muveraFdeCount,
    lshBucketCount: lshBuckets.size,
    pcaSummary,
    residualTree,
    shardDescriptor,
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

function makePromoDocId(url: string, title: string): string {
  const base = String(url || title || 'web-doc')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return `web:${base || 'doc'}`;
}

function simplePromoFingerprint(text: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `fp_${h.toString(16)}`;
}

export function planVerifiedWebPassagePromotion(input: {
  verdicts?: Array<Record<string, unknown>>;
  hits?: Array<Record<string, unknown>>;
  passages?: Array<Record<string, unknown>>;
  fullTextByUrl?: Record<string, string>;
  vecsByUrl?: Record<string, number[]>;
  conflictedUrls?: string[];
  fdeTables?: unknown;
  catalogTopics?: Array<Record<string, unknown>>;
  existingEntriesByDocId?: Record<string, Record<string, unknown>>;
  query?: string;
  backend?: string;
  reason?: string;
  nowIso?: string;
  nowMs?: number;
  minScore?: number;
  minConfidence?: number;
  policy?: Record<string, unknown>;
} = {}): {
  promoted: Array<Record<string, unknown>>;
  heldBack: Array<Record<string, unknown>>;
  upserts: Array<Record<string, unknown>>;
  skipped: Array<{ url: string; docId?: string; reason: string }>;
  rejected: Array<{ url: string; reason: string }>;
  nextEntriesByDocId: Record<string, Record<string, unknown>>;
  residualLinks: Array<{ docId: string; baseTopicKey: string; baseConceptKey: string }>;
  idxPath: string;
  shardId: string;
  reason: string;
  shardDescriptor: Record<string, unknown>;
  withEmbeddingsCount: number;
  withMuveraFdeCount: number;
  withLshCount: number;
} {
  const minConf =
    typeof input.minConfidence === 'number'
      ? input.minConfidence
      : typeof input.minScore === 'number'
        ? input.minScore
        : 0.55;
  const nowIso = String(input.nowIso || new Date(input.nowMs || Date.now()).toISOString().slice(0, 10));
  const nextEntriesByDocId: Record<string, Record<string, unknown>> = {
    ...(input.existingEntriesByDocId && typeof input.existingEntriesByDocId === 'object'
      ? input.existingEntriesByDocId
      : {}),
  };
  const upserts: Array<Record<string, unknown>> = [];
  const skipped: Array<{ url: string; docId?: string; reason: string }> = [];
  const rejected: Array<{ url: string; reason: string }> = [];
  const residualLinks: Array<{ docId: string; baseTopicKey: string; baseConceptKey: string }> = [];

  // Simplified passages fallback (keeps backward compatibility with minimal callers)
  if (Array.isArray(input.passages) && !Array.isArray(input.hits) && !Array.isArray(input.verdicts)) {
    const promoted: Array<Record<string, unknown>> = [];
    const heldBack: Array<Record<string, unknown>> = [];
    for (const p of input.passages) {
      const score = Number(p?.verificationScore ?? p?.score ?? 0);
      if (score >= minConf && p?.verified !== false) promoted.push(p);
      else heldBack.push(p);
    }
    return {
      promoted,
      heldBack,
      upserts: promoted,
      skipped,
      rejected: heldBack.map(h => ({ url: String(h?.url || ''), reason: 'low_verification_confidence' })),
      nextEntriesByDocId,
      residualLinks,
      idxPath: LIVE_BANKING_WEB_SHARD_PATH,
      shardId: LIVE_BANKING_WEB_SHARD_ID,
      reason: String(input.reason || 'verified_web_promotion'),
      shardDescriptor: { shard_id: LIVE_BANKING_WEB_SHARD_ID, idx_path: LIVE_BANKING_WEB_SHARD_PATH },
      withEmbeddingsCount: 0,
      withMuveraFdeCount: 0,
      withLshCount: 0,
    };
  }

  const hits = Array.isArray(input.hits) ? input.hits : [];
  const verdicts = Array.isArray(input.verdicts) ? input.verdicts : [];
  const conflicted = new Set((input.conflictedUrls || []).map(u => String(u || '').trim().toLowerCase()));
  const vecsByUrl = input.vecsByUrl && typeof input.vecsByUrl === 'object' ? input.vecsByUrl : {};
  const fullTextByUrl = input.fullTextByUrl && typeof input.fullTextByUrl === 'object' ? input.fullTextByUrl : {};

  // Map verdicts by citeKey and url
  const verdictByCiteKey = new Map<string, Record<string, unknown>>();
  const verdictByUrl = new Map<string, Record<string, unknown>>();
  for (const v of verdicts) {
    if (!v || typeof v !== 'object') continue;
    if (typeof v.url === 'string' && v.url) verdictByUrl.set(v.url.trim().toLowerCase(), v);
    if (Array.isArray(v.citeKeys)) {
      for (const ck of v.citeKeys) {
        const key = String(ck || '').trim();
        if (key && !verdictByCiteKey.has(key)) verdictByCiteKey.set(key, v);
      }
    }
  }

  const topics = Array.isArray(input.catalogTopics) ? input.catalogTopics : [];
  const matchBaseTopicKey = (hay: string): string => {
    const low = hay.toLowerCase();
    let bestKey = '';
    let bestScore = 0;
    for (const t of topics) {
      const key = String(t?.topic_key || t?.key || '').trim();
      if (!key) continue;
      const parts = key.split(/[/\-_\s]+/).filter(p => p.length >= 3);
      let s = 0;
      for (const p of parts) {
        if (low.includes(p.toLowerCase())) s += 1;
      }
      if (s > bestScore) {
        bestScore = s;
        bestKey = key;
      }
    }
    return bestScore >= 2 ? bestKey : '';
  };

  let withEmbeddingsCount = 0;
  let withMuveraFdeCount = 0;
  let withLshCount = 0;

  const policy = (input.policy && typeof input.policy === 'object' ? input.policy : {}) as Record<string, unknown>;
  const allowOfficialPrefetch = Boolean(policy.allowOfficialAuthorityPrefetch);
  const requireVerdict = policy.requireSemanticCiteVerdict !== false;

  for (const hit of hits) {
    if (!hit || typeof hit !== 'object') continue;
    const url = String(hit.url || hit.sourceUrl || '').trim();
    const urlLow = url.toLowerCase();
    const citeKey = String(hit.citeKey || '').trim();
    const authorityTier = String(hit.authorityTier || hit.authority_tier || 'standard').toLowerCase();
    const provider = String(hit.provider || '').toLowerCase();
    const isOfficialAuthority =
      authorityTier === 'primary_authority' ||
      authorityTier === 'official_reference' ||
      provider === 'rbi_rss' ||
      provider === 'sebi_rss' ||
      provider === 'pib_rss';

    if (authorityTier === 'low_trust_seo') {
      rejected.push({ url, reason: 'low_trust_seo_blocked' });
      continue;
    }
    if (urlLow && conflicted.has(urlLow)) {
      rejected.push({ url, reason: 'cross_source_conflict_gated' });
      continue;
    }

    const verdict = (urlLow ? verdictByUrl.get(urlLow) : undefined) || (citeKey ? verdictByCiteKey.get(citeKey) : undefined);
    const vStatus = String(verdict?.verdict || 'unverified').toLowerCase();
    const vConf = Number(verdict?.confidence ?? 0);
    if (vStatus === 'contradicted') {
      rejected.push({ url, reason: 'semantic_cite_contradicted' });
      continue;
    }
    const isPrefetchAllowed = !verdict && allowOfficialPrefetch && !requireVerdict && isOfficialAuthority;
    if (!isPrefetchAllowed) {
      if (vStatus !== 'supported' && vStatus !== 'partially_supported') {
        rejected.push({ url, reason: 'semantic_cite_unverified' });
        continue;
      }
      if (vConf < minConf) {
        rejected.push({ url, reason: 'low_verification_confidence' });
        continue;
      }
    }

    const effectiveVerStatus = isPrefetchAllowed ? 'prefetched_official' : vStatus;
    const effectiveConf = isPrefetchAllowed ? Number(hit.authorityScore ?? hit.authority_score ?? 0.85) : vConf;
    const deltaLayer = isPrefetchAllowed ? 'web_prefetch_delta' : 'web_verified_delta';

    const title = String(hit.title || '').trim();
    const summary = String(hit.snippet || hit.summary || fullTextByUrl[url] || '').trim();
    const docId = makePromoDocId(url, title);
    const spans = Array.isArray(verdict?.evidenceSpans) ? (verdict!.evidenceSpans as Array<Record<string, unknown>>) : [];
    const spanForHit = spans.find(sp => String(sp?.url || '').trim().toLowerCase() === urlLow || (citeKey && String(sp?.citeKey || '') === citeKey));
    const evidenceFp = String(spanForHit?.quoteFingerprint || simplePromoFingerprint(`${url}|${title}|${summary}`));
    const prevEntry = nextEntriesByDocId[docId];
    const prevStatus = String(prevEntry?.verification_status || '');
    const isUpgradeToVerified =
      !isPrefetchAllowed &&
      (prevStatus === '' || prevStatus === 'prefetched_official' || prevStatus === 'unverified');
    if (
      prevEntry &&
      !isUpgradeToVerified &&
      String(prevEntry.evidence_fingerprint || prevEntry.fingerprint || '') === evidenceFp
    ) {
      skipped.push({ url, docId, reason: 'unchanged_fingerprint' });
      continue;
    }

    const meta = (hit.syllabusMeta || hit.syllabusTags || hit.syllabus_meta || {}) as Record<string, unknown>;
    const exam = String(meta.exam || hit.exam || 'sbi-po');
    const stage = String(meta.stage || hit.stage || 'mains');
    const subject = String(meta.subject || hit.subject || 'general-awareness');
    const syllabusNodes = Array.isArray(meta.syllabusNodes)
      ? meta.syllabusNodes.map(String)
      : Array.isArray(meta.syllabus_nodes)
        ? meta.syllabus_nodes.map(String)
        : [];
    const fallbackTopicSlug = (syllabusNodes[0] || `${exam}/${subject}/${title}`)
      .toLowerCase()
      .replace(/[^a-z0-9/]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
    const baseTopicKey = matchBaseTopicKey(`${title} ${summary} ${syllabusNodes.join(' ')}`) || fallbackTopicSlug || `${exam}/${subject}`;
    const baseConceptKey = baseTopicKey ? `concept:${baseTopicKey}` : '';
    const vec = Array.isArray(vecsByUrl[url]) && vecsByUrl[url].length > 0 ? vecsByUrl[url] : undefined;
    let muveraFde: { sf: string; dim: number; buckets: number } | undefined;
    let lshSignature: string | undefined;
    let lshBuckets: string[] | undefined;
    if (vec) {
      withEmbeddingsCount++;
      // Deterministic lightweight sign-projection LSH & compact MUVERA FDE descriptor
      const numBands = 4;
      const bitsPerBand = 8;
      const buckets: string[] = [];
      let sigBits = '';
      for (let b = 0; b < numBands; b++) {
        let code = 0;
        for (let bit = 0; bit < bitsPerBand; bit++) {
          const idx1 = (b * 17 + bit * 7) % vec.length;
          const idx2 = (b * 31 + bit * 13 + 3) % vec.length;
          const val = (Number(vec[idx1]) || 0) - 0.5 * (Number(vec[idx2]) || 0);
          if (val >= 0) {
            code |= 1 << bit;
            sigBits += '1';
          } else {
            sigBits += '0';
          }
        }
        buckets.push(`b${b}:${code.toString(16).padStart(2, '0')}`);
      }
      const sfHex = parseInt(sigBits.slice(0, 16), 2).toString(16).padStart(4, '0');
      const fdeSeed = (input.fdeTables && typeof input.fdeTables === 'object' ? (input.fdeTables as Record<string, unknown>).fdeDim : undefined) || vec.length;
      muveraFde = {
        sf: `sf1:${fdeSeed}:${sfHex}`,
        dim: Number(fdeSeed) || vec.length,
        buckets: buckets.length,
      };
      lshSignature = `lsh:${buckets.join('|')}`;
      lshBuckets = buckets;
      withMuveraFdeCount++;
      withLshCount++;
    }

    const hadPriorEmbedding = Boolean(prevEntry?.hasEmbedding || prevEntry?.has_embedding);
    const hasEmbeddingNow = Boolean(vec || hadPriorEmbedding);

    const upsert: Record<string, unknown> = {
      doc_id: docId,
      url,
      title,
      summary,
      exam,
      stage,
      stages: [stage],
      subject,
      ...(syllabusNodes.length ? { syllabus_nodes: syllabusNodes } : {}),
      authority_tier: authorityTier,
      authority_score: Number(hit.authorityScore ?? hit.authority_score ?? 0.75),
      delta_layer: deltaLayer,
      verification_status: effectiveVerStatus,
      semantic_cite_class: isPrefetchAllowed
        ? 'Prefetched Official'
        : String(verdict?.semanticCiteClass || (vStatus === 'supported' ? 'Supported' : 'Partially Supported')),
      verification_confidence: effectiveConf,
      is_current: true,
      date: String(meta.effectiveDate || hit.publishedAt || nowIso).slice(0, 10),
      fingerprint: evidenceFp,
      evidence_fingerprint: evidenceFp,
      ...(baseTopicKey ? { base_topic_key: baseTopicKey, base_concept_key: baseConceptKey } : {}),
      ...(vec ? { vec, vec_dim: vec.length } : {}),
      ...(muveraFde ? { muvera_fde: muveraFde } : {}),
      ...(lshSignature ? { lsh_signature: lshSignature, lsh_buckets: lshBuckets } : {}),
    };
    upserts.push(upsert);
    nextEntriesByDocId[docId] = {
      doc_id: docId,
      url,
      title,
      fingerprint: evidenceFp,
      evidence_fingerprint: evidenceFp,
      updated_at: nowIso,
      verification_status: effectiveVerStatus,
      hasEmbedding: hasEmbeddingNow,
    };
    if (baseTopicKey) {
      residualLinks.push({ docId, baseTopicKey, baseConceptKey });
    }
  }

  const embeddedUnitsCount = Object.values(nextEntriesByDocId).filter(
    e => e && (e.hasEmbedding === true || e.has_embedding === true)
  ).length;

  return {
    promoted: upserts,
    heldBack: rejected,
    upserts,
    skipped,
    rejected,
    nextEntriesByDocId,
    residualLinks,
    idxPath: LIVE_BANKING_WEB_SHARD_PATH,
    shardId: LIVE_BANKING_WEB_SHARD_ID,
    reason: String(input.reason || 'verified_web_promotion'),
    shardDescriptor: {
      shard_id: LIVE_BANKING_WEB_SHARD_ID,
      idx_path: LIVE_BANKING_WEB_SHARD_PATH,
      doc_count: Object.keys(nextEntriesByDocId).length,
      units_count: Object.keys(nextEntriesByDocId).length,
      embedded_units_count: embeddedUnitsCount,
    },
    withEmbeddingsCount,
    withMuveraFdeCount,
    withLshCount,
  };
}
