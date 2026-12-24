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
  pendingDeltaCount?: number;
  indexedCount?: number;
  pendingDeltas?: unknown[];
  threshold?: number;
} = {}): { shouldConsolidate: boolean; reason: string; pendingDeltaCount: number; threshold: number } {
  const pendingDeltaCount =
    typeof input.pendingDeltaCount === 'number'
      ? input.pendingDeltaCount
      : typeof input.deltaCount === 'number'
        ? input.deltaCount
        : Array.isArray(input.pendingDeltas)
          ? input.pendingDeltas.length
          : 0;
  const threshold = Math.max(1, Number(input.threshold) || 5);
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

  for (const hit of hits) {
    if (!hit || typeof hit !== 'object') continue;
    const url = String(hit.url || hit.sourceUrl || '').trim();
    const urlLow = url.toLowerCase();
    const citeKey = String(hit.citeKey || '').trim();
    const authorityTier = String(hit.authorityTier || hit.authority_tier || 'standard').toLowerCase();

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
    if (vStatus !== 'supported' && vStatus !== 'partially_supported') {
      rejected.push({ url, reason: 'semantic_cite_unverified' });
      continue;
    }
    if (vConf < minConf) {
      rejected.push({ url, reason: 'low_verification_confidence' });
      continue;
    }

    const title = String(hit.title || '').trim();
    const summary = String(hit.snippet || hit.summary || fullTextByUrl[url] || '').trim();
    const docId = makePromoDocId(url, title);
    const spans = Array.isArray(verdict?.evidenceSpans) ? (verdict!.evidenceSpans as Array<Record<string, unknown>>) : [];
    const spanForHit = spans.find(sp => String(sp?.url || '').trim().toLowerCase() === urlLow || (citeKey && String(sp?.citeKey || '') === citeKey));
    const evidenceFp = String(spanForHit?.quoteFingerprint || simplePromoFingerprint(`${url}|${title}|${summary}`));
    const prevEntry = nextEntriesByDocId[docId];
    if (prevEntry && String(prevEntry.evidence_fingerprint || prevEntry.fingerprint || '') === evidenceFp) {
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
    const baseTopicKey = matchBaseTopicKey(`${title} ${summary} ${syllabusNodes.join(' ')}`);
    const baseConceptKey = baseTopicKey ? `concept:${baseTopicKey}` : '';
    const vec = Array.isArray(vecsByUrl[url]) && vecsByUrl[url].length > 0 ? vecsByUrl[url] : undefined;
    if (vec) withEmbeddingsCount++;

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
      delta_layer: 'web_verified_delta',
      verification_status: vStatus,
      semantic_cite_class: String(verdict?.semanticCiteClass || (vStatus === 'supported' ? 'Supported' : 'Partially Supported')),
      verification_confidence: vConf,
      is_current: true,
      date: String(meta.effectiveDate || hit.publishedAt || nowIso).slice(0, 10),
      fingerprint: evidenceFp,
      evidence_fingerprint: evidenceFp,
      ...(baseTopicKey ? { base_topic_key: baseTopicKey, base_concept_key: baseConceptKey } : {}),
      ...(vec ? { vec, vec_dim: vec.length } : {}),
    };
    upserts.push(upsert);
    nextEntriesByDocId[docId] = {
      doc_id: docId,
      url,
      title,
      fingerprint: evidenceFp,
      evidence_fingerprint: evidenceFp,
      updated_at: nowIso,
      verification_status: vStatus,
    };
    if (baseTopicKey) {
      residualLinks.push({ docId, baseTopicKey, baseConceptKey });
    }
  }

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
    },
    withEmbeddingsCount,
    withMuveraFdeCount,
    withLshCount,
  };
}
