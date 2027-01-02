// HippoRAG-inspired bipartite entity-passage graph and Personalized PageRank (PPR) retrieval scorer.

export type HippoQueryMode = 'exact_lookup' | 'multi_hop';

export interface BipartiteEntityPassageGraph {
  entity_to_passages: Record<string, string[]>;
  passage_to_entities: Record<string, string[]>;
  entity_to_entities: Record<string, string[]>;
}

export interface HippoSeedEntity {
  term: string;
  weight: number;
  source?: string;
}

export interface HippoPprPassageScore {
  id: string;
  rawId: string;
  score: number;
  pprScore: number;
  normScore: number;
  isTopic: boolean;
  isGeneral: boolean;
  hopDepth: number;
  viaEntities: string[];
  matchedEntities: string[];
}

export interface HippoPprMeta {
  active: boolean;
  mode: HippoQueryMode;
  alpha: number;
  iterations: number;
  converged?: boolean;
  l1Delta?: number;
  iterationsRun?: number;
  seedEntities?: string[];
  seedPassages?: string[];
  multiHopCount?: number;
  seedEntityCount?: number;
  seedPassageCount?: number;
  graphEntityCount: number;
  graphPassageCount: number;
  graphEdgeCount?: number;
  topEntitiesByTarget?: Record<string, string[]>;
  topPassages?: number;
}

export interface HippoPprResult {
  meta: HippoPprMeta;
  entityScores: Record<string, number>;
  passageScores: Record<string, number>;
  rankedPassages: HippoPprPassageScore[];
}

function normTerm(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isUnsafeKey(k: string): boolean {
  return k === '__proto__';
}

function addEdge(map: Record<string, string[]>, from: string, to: string): void {
  if (!from || !to || isUnsafeKey(from) || isUnsafeKey(to)) return;
  const list = Object.prototype.hasOwnProperty.call(map, from) && Array.isArray(map[from])
    ? map[from]
    : (map[from] = []);
  if (!list.includes(to)) list.push(to);
}

export function extractSeedEntitiesFromInputs(opts: {
  seedEntities?: unknown[];
  promptPrfEntities?: unknown[];
  queryTokens?: string[];
  rawQ?: string;
}): HippoSeedEntity[] {
  const weights = new Map<string, HippoSeedEntity>();
  const upsert = (raw: unknown, weight: number, source: string) => {
    const term = normTerm(raw);
    if (!term || term.length < 2) return;
    const prev = weights.get(term);
    if (!prev || weight > prev.weight) {
      weights.set(term, { term, weight, source });
    } else {
      prev.weight = Math.min(2.5, prev.weight + weight * 0.15);
    }
  };

  for (const e of opts.seedEntities || []) {
    if (typeof e === 'string') upsert(e, 1.0, 'seed');
    else if (e && typeof e === 'object') {
      const rec = e as Record<string, unknown>;
      const w = Number(rec.weight);
      upsert(rec.term || rec.name || rec.entity, Number.isFinite(w) && w > 0 ? w : 1.0, 'seed');
    }
  }
  for (const e of opts.promptPrfEntities || []) {
    if (typeof e === 'string') upsert(e, 0.72, 'prf');
    else if (e && typeof e === 'object') {
      const rec = e as Record<string, unknown>;
      const w = Number(rec.weight);
      upsert(rec.term || rec.name || rec.entity, Number.isFinite(w) && w > 0 ? w : 0.72, 'prf');
    }
  }
  for (const tok of opts.queryTokens || []) {
    if (tok && tok.length >= 3) upsert(tok, 0.45, 'token');
  }
  if (opts.rawQ && weights.size === 0) {
    for (const part of String(opts.rawQ).split(/[^A-Za-z0-9-]+/)) {
      if (part.length >= 3) upsert(part, 0.35, 'raw');
    }
  }
  return Array.from(weights.values()).sort((a, b) => b.weight - a.weight).slice(0, 32);
}

export function classifyHippoQueryMode(opts: {
  query?: string;
  rawQ?: string;
  intent?: string;
  seedEntities?: string[];
}): HippoQueryMode {
  const q = `${opts.query || ''} ${opts.rawQ || ''}`.toLowerCase();
  const multiHopCue =
    /\b(compare|contrast|difference|between|relationship|impact|cause|effect|how\s+does|why\s+did|affect|connect|link|chain|both|versus|vs\.?)\b/.test(
      q
    );
  const seedCount = Array.isArray(opts.seedEntities) ? opts.seedEntities.length : 0;
  if (multiHopCue || seedCount >= 4 || /multi[_-]?hop|synthesis|compare/.test(String(opts.intent || ''))) {
    return 'multi_hop';
  }
  return 'exact_lookup';
}

export function buildBipartiteEntityPassageGraph(opts: {
  existingGraph?: Partial<BipartiteEntityPassageGraph> | null;
  entityBridge?: Record<string, unknown> | null;
  topicGraph?: Record<string, unknown> | null;
  loadedShards?: unknown[];
  allTopics?: unknown[];
  generalShards?: unknown[];
  includeDefaultChains?: boolean;
}): BipartiteEntityPassageGraph {
  const entity_to_passages: Record<string, string[]> = Object.create(null);
  const passage_to_entities: Record<string, string[]> = Object.create(null);
  const entity_to_entities: Record<string, string[]> = Object.create(null);

  if (opts.existingGraph) {
    for (const [e, ps] of Object.entries(opts.existingGraph.entity_to_passages || {})) {
      const ne = normTerm(e);
      for (const p of ps || []) {
        const pid = typeof p === 'string' ? p : String((p as { id?: unknown })?.id || '').trim();
        if (!pid) continue;
        addEdge(entity_to_passages, ne, pid);
        addEdge(passage_to_entities, pid, ne);
      }
    }
    for (const [p, es] of Object.entries(opts.existingGraph.passage_to_entities || {})) {
      for (const e of es || []) {
        const entRaw = typeof e === 'string' ? e : String((e as { entity?: unknown; id?: unknown })?.entity || (e as { id?: unknown })?.id || '').trim();
        const ne = normTerm(entRaw);
        if (!ne) continue;
        addEdge(passage_to_entities, String(p), ne);
        addEdge(entity_to_passages, ne, String(p));
      }
    }
    for (const [a, bs] of Object.entries(opts.existingGraph.entity_to_entities || {})) {
      const na = normTerm(a);
      for (const b of bs || []) {
        const bRaw = typeof b === 'string' ? b : String((b as { entity?: unknown; id?: unknown })?.entity || (b as { id?: unknown })?.id || '').trim();
        const nb = normTerm(bRaw);
        if (!nb) continue;
        addEdge(entity_to_entities, na, nb);
        addEdge(entity_to_entities, nb, na);
      }
    }
  }

  if (opts.entityBridge && typeof opts.entityBridge === 'object') {
    const rawMap =
      ((opts.entityBridge as Record<string, unknown>).entities as Record<string, unknown>) ||
      (opts.entityBridge as Record<string, unknown>);
    for (const [rawEnt, rawVal] of Object.entries(rawMap)) {
      const ne = normTerm(rawEnt);
      if (!ne || ne === 'version' || ne === 'meta') continue;
      if (Array.isArray(rawVal)) {
        for (const p of rawVal) {
          const pid = typeof p === 'string' ? p : String((p as Record<string, unknown>)?.shard || '');
          if (!pid) continue;
          addEdge(entity_to_passages, ne, pid);
          addEdge(passage_to_entities, pid, ne);
        }
      } else if (rawVal && typeof rawVal === 'object') {
        const shards = (rawVal as Record<string, unknown>).shards;
        if (Array.isArray(shards)) {
          for (const s of shards) {
            const pid = typeof s === 'string' ? s : String((s as Record<string, unknown>)?.key || '');
            if (!pid) continue;
            addEdge(entity_to_passages, ne, pid);
            addEdge(passage_to_entities, pid, ne);
          }
        }
      }
    }
  }

  const indexCatalogItem = (prefix: string, item: unknown) => {
    if (!item || typeof item !== 'object') return;
    const rec = item as Record<string, unknown>;
    const rawKey = String(rec.topic_key || rec.shard_id || rec.id || '').trim();
    if (!rawKey) return;
    const pid = `${prefix}${rawKey}`;
    const kws = Array.isArray(rec.keywords) ? rec.keywords : [];
    const tokens: string[] = [];
    for (const kw of kws.slice(0, 20)) {
      const ne = normTerm(kw);
      if (ne.length >= 2) {
        addEdge(entity_to_passages, ne, pid);
        addEdge(passage_to_entities, pid, ne);
        tokens.push(ne);
      }
    }
    const title = normTerm(rec.title || rec.name || '');
    if (title.length >= 3) {
      addEdge(entity_to_passages, title, pid);
      addEdge(passage_to_entities, pid, title);
    }
    for (let i = 0; i < Math.min(tokens.length, 6); i++) {
      for (let j = i + 1; j < Math.min(tokens.length, 6); j++) {
        addEdge(entity_to_entities, tokens[i], tokens[j]);
        addEdge(entity_to_entities, tokens[j], tokens[i]);
      }
    }
  };

  for (const t of opts.allTopics || []) indexCatalogItem('t:', t);
  for (const g of opts.generalShards || []) indexCatalogItem('g:', g);

  const extractShardEntities = (item: Record<string, unknown>): string[] => {
    const out = new Set<string>();
    const addRaw = (raw: unknown) => {
      const s = String(raw || '').trim();
      if (!s) return;
      const ne = normTerm(s);
      if (ne.length >= 2 && ne.length <= 64) out.add(ne);
    };
    const pushList = (arr: unknown) => {
      if (!Array.isArray(arr)) return;
      for (const v of arr.slice(0, 24)) addRaw(v);
    };
    pushList(item.keywords);
    pushList(item.syllabus_nodes);
    pushList(item.prompt_prf_entities);
    pushList(item.entities);
    if (item.syllabus_meta && typeof item.syllabus_meta === 'object') {
      const sm = item.syllabus_meta as Record<string, unknown>;
      pushList(sm.entities);
      pushList(sm.syllabusNodes);
    }
    const textBlob = [item.title, item.summary, item.snippet, item.base_topic_key]
      .filter(Boolean)
      .join(' ');
    for (const tok of textBlob.toLowerCase().match(/[a-z][a-z0-9-]{2,24}/g) || []) {
      if (
        tok === 'the' ||
        tok === 'and' ||
        tok === 'for' ||
        tok === 'with' ||
        tok === 'from' ||
        tok === 'into' ||
        tok === 'that' ||
        tok === 'this' ||
        tok === 'under' ||
        tok === 'over' ||
        tok === 'will' ||
        tok === 'has' ||
        tok === 'have' ||
        tok === 'are'
      ) {
        continue;
      }
      out.add(tok);
      if (out.size >= 36) break;
    }
    // Bridge known banking/economic synonyms for multi-hop recall
    const lowBlob = textBlob.toLowerCase();
    if (/\b(?:credit|lending|eblr|loan|floating)\b/.test(lowBlob)) {
      out.add('credit');
      out.add('repo rate');
      out.add('repo-rate');
    }
    if (/\b(?:msme|micro\s+enterprise|priority\s+sector|psl)\b/.test(lowBlob)) {
      out.add('msme');
      out.add('psl');
    }
    if (/\b(?:rbi|monetary\s+policy|mpc|repo)\b/.test(lowBlob)) {
      out.add('rbi');
      out.add('repo-rate');
    }
    return Array.from(out);
  };

  for (const rawShard of opts.loadedShards || []) {
    if (!rawShard || typeof rawShard !== 'object') continue;
    const shardRec = rawShard as Record<string, unknown>;
    const items = Array.isArray(shardRec.items) ? shardRec.items : [];
    const shardId = String(shardRec.shard_id || '').trim();
    for (const rawItem of items) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      if (item.is_current === false) continue;
      const docKey = String(item.doc_id || item.id || item.url || '').trim();
      const pid = shardId ? `g:${shardId}` : docKey ? `w:${docKey}` : '';
      const baseTopic = String(item.base_topic_key || '').trim();
      const entities = extractShardEntities(item);
      for (const ne of entities) {
        if (pid) {
          addEdge(entity_to_passages, ne, pid);
          addEdge(passage_to_entities, pid, ne);
        }
        if (docKey && docKey !== pid) {
          addEdge(entity_to_passages, ne, `w:${docKey}`);
          addEdge(passage_to_entities, `w:${docKey}`, ne);
        }
        if (baseTopic) {
          const tPid = baseTopic.startsWith('t:') ? baseTopic : `t:${baseTopic}`;
          addEdge(entity_to_passages, ne, tPid);
          addEdge(passage_to_entities, tPid, ne);
        }
      }
      for (let i = 0; i < Math.min(entities.length, 8); i++) {
        for (let j = i + 1; j < Math.min(entities.length, 8); j++) {
          addEdge(entity_to_entities, entities[i], entities[j]);
          addEdge(entity_to_entities, entities[j], entities[i]);
        }
      }
    }
  }

  if (opts.includeDefaultChains) {
    const chains: ReadonlyArray<ReadonlyArray<string>> = [
      ['repo-rate', 'repo rate', 'monetary policy', 'inflation', 'cpi', 'msf', 'sdf', 'crr', 'slr'],
      ['monetary policy', 'basel', 'basel-iii', 'crar', 'capital adequacy', 'prompt corrective action'],
      ['npa', 'provisioning', 'basel', 'basel-iii', 'crar', 'psl'],
      ['priority sector', 'psl', 'msme', 'agriculture', 'nabard', 'export credit'],
      ['upi', 'npci', 'neft', 'rtgs', 'imps', 'cbdc'],
    ];
    for (const chain of chains) {
      for (let i = 0; i < chain.length - 1; i++) {
        addEdge(entity_to_entities, chain[i], chain[i + 1]);
        addEdge(entity_to_entities, chain[i + 1], chain[i]);
      }
    }
  }

  return { entity_to_passages, passage_to_entities, entity_to_entities };
}

export function runHippoRagPpr(opts: {
  graph: BipartiteEntityPassageGraph;
  seedEntities?: HippoSeedEntity[];
  seedPassages?: string[];
  mode?: HippoQueryMode;
  alpha?: number;
  maxIterations?: number;
  topK?: number;
  chainTransitionShare?: number;
}): HippoPprResult {
  const mode: HippoQueryMode = opts.mode || 'exact_lookup';
  const alpha =
    typeof opts.alpha === 'number' && opts.alpha > 0 && opts.alpha < 1
      ? opts.alpha
      : mode === 'multi_hop'
        ? 0.25
        : 0.4;
  const iterations = Math.max(2, Math.min(64, Number(opts.maxIterations) || 20));
  const chainShare =
    typeof opts.chainTransitionShare === 'number'
      ? Math.max(0, Math.min(0.8, opts.chainTransitionShare))
      : 0.25;
  const topK = Math.max(1, Number(opts.topK) || 24);

  const entityKeys = Object.keys(opts.graph.entity_to_passages || {});
  const passageKeys = Object.keys(opts.graph.passage_to_entities || {});
  const seedEnts = opts.seedEntities || [];
  const seedPassages = opts.seedPassages || [];

  const metaBase: HippoPprMeta = {
    active: false,
    mode,
    alpha,
    iterations,
    seedEntityCount: seedEnts.length,
    seedPassageCount: seedPassages.length,
    graphEntityCount: entityKeys.length,
    graphPassageCount: passageKeys.length,
    topPassages: 0,
  };

  if (seedEnts.length === 0 && seedPassages.length === 0) {
    return { meta: metaBase, entityScores: {}, passageScores: {}, rankedPassages: [] };
  }

  const entPersonal = new Map<string, number>();
  const pasPersonal = new Map<string, number>();
  let totalWeight = 0;

  const activeSeedEnts = seedEnts.filter(se => {
    const t = normTerm(se.term);
    if (!t) return false;
    const hasPassages = (opts.graph.entity_to_passages[t]?.length || 0) > 0;
    const hasNeighbors = (opts.graph.entity_to_entities[t]?.length || 0) > 0;
    return hasPassages || hasNeighbors;
  });
  const chosenSeedEnts = activeSeedEnts.length > 0 ? activeSeedEnts : seedEnts;

  for (const se of chosenSeedEnts) {
    const t = normTerm(se.term);
    if (!t) continue;
    const rawW = Number(se.weight);
    const w = Math.max(0.05, Number.isFinite(rawW) && rawW > 0 ? rawW : 1);
    entPersonal.set(t, (entPersonal.get(t) || 0) + w);
    totalWeight += w;
  }
  for (const sp of seedPassages) {
    if (!sp) continue;
    pasPersonal.set(sp, (pasPersonal.get(sp) || 0) + 0.6);
    totalWeight += 0.6;
  }
  if (totalWeight <= 0) {
    return { meta: metaBase, entityScores: {}, passageScores: {}, rankedPassages: [] };
  }

  const entScores = new Map<string, number>();
  const pasScores = new Map<string, number>();
  for (const [e, w] of entPersonal) entScores.set(e, w / totalWeight);
  for (const [p, w] of pasPersonal) pasScores.set(p, w / totalWeight);

  let l1Delta = Infinity;
  let iterationsRun = 0;
  for (let iter = 0; iter < iterations; iter++) {
    const nextEnt = new Map<string, number>();
    const nextPas = new Map<string, number>();

    for (const [e, w] of entPersonal) nextEnt.set(e, (alpha * w) / totalWeight);
    for (const [p, w] of pasPersonal) nextPas.set(p, (alpha * w) / totalWeight);

    const spreadFactor = 1 - alpha;
    for (const [e, val] of entScores) {
      if (val <= 1e-8) continue;
      const pNbrs = opts.graph.entity_to_passages[e] || [];
      const eNbrs = opts.graph.entity_to_entities[e] || [];
      if (pNbrs.length === 0 && eNbrs.length === 0) continue;
      const eShare = eNbrs.length > 0 ? (pNbrs.length > 0 ? chainShare : 1) : 0;
      const pShare = 1 - eShare;
      if (pNbrs.length > 0 && pShare > 0) {
        const push = (spreadFactor * val * pShare) / pNbrs.length;
        for (const pn of pNbrs) nextPas.set(pn, (nextPas.get(pn) || 0) + push);
      }
      if (eNbrs.length > 0 && eShare > 0) {
        const push = (spreadFactor * val * eShare) / eNbrs.length;
        for (const en of eNbrs) nextEnt.set(en, (nextEnt.get(en) || 0) + push);
      }
    }

    for (const [p, val] of pasScores) {
      if (val <= 1e-8) continue;
      const eNbrs = opts.graph.passage_to_entities[p] || [];
      if (eNbrs.length === 0) continue;
      const basePush = (spreadFactor * val) / eNbrs.length;
      for (const en of eNbrs) {
        const isSeed = entPersonal.has(en);
        const isLeafDeadEnd =
          !isSeed &&
          (opts.graph.entity_to_passages[en]?.length || 0) <= 1 &&
          (opts.graph.entity_to_entities[en]?.length || 0) === 0;
        const push = isLeafDeadEnd ? basePush * 0.15 : basePush;
        nextEnt.set(en, (nextEnt.get(en) || 0) + push);
      }
    }

    let delta = 0;
    const allEntKeys = new Set<string>([...entScores.keys(), ...nextEnt.keys()]);
    for (const k of allEntKeys) {
      delta += Math.abs((nextEnt.get(k) || 0) - (entScores.get(k) || 0));
    }
    const allPasKeys = new Set<string>([...pasScores.keys(), ...nextPas.keys()]);
    for (const k of allPasKeys) {
      delta += Math.abs((nextPas.get(k) || 0) - (pasScores.get(k) || 0));
    }
    l1Delta = delta;
    iterationsRun = iter + 1;

    entScores.clear();
    for (const [k, v] of nextEnt) entScores.set(k, v);
    pasScores.clear();
    for (const [k, v] of nextPas) pasScores.set(k, v);

    if (l1Delta < 1e-6) break;
  }

  const entityScores: Record<string, number> = Object.create(null);
  for (const [k, v] of entScores) entityScores[k] = Number.isFinite(v) ? Number(v.toFixed(6)) : 0;

  const passageScores: Record<string, number> = Object.create(null);
  const entries: Array<[string, number]> = [];
  let maxP = 0;
  for (const [k, v] of pasScores) {
    const clean = Number.isFinite(v) ? Number(v.toFixed(6)) : 0;
    passageScores[k] = clean;
    if (clean > maxP) maxP = clean;
    entries.push([k, clean]);
  }
  entries.sort((a, b) => b[1] - a[1]);

  const rankedPassages: HippoPprPassageScore[] = entries.slice(0, topK).map(([id, score]) => {
    const isTopic = id.startsWith('t:');
    const isGeneral = id.startsWith('g:');
    const rawId = id.replace(/^[tg]:/, '');
    const matchedEntities = (opts.graph.passage_to_entities[id] || [])
      .filter(e => (entityScores[e] || 0) > 0)
      .slice(0, 6);
    const seedHit = seedEnts.some(se => matchedEntities.includes(normTerm(se.term)));
    return {
      id,
      rawId,
      score,
      pprScore: score,
      normScore: maxP > 0 ? Number((score / maxP).toFixed(4)) : 0,
      isTopic,
      isGeneral,
      hopDepth: seedHit ? 1 : 2,
      viaEntities: matchedEntities,
      matchedEntities,
    };
  });

  const graphEdgeCount = Object.values(opts.graph.entity_to_passages || {}).reduce((acc, a) => acc + a.length, 0);
  const topEntitiesByTarget: Record<string, string[]> = {};
  for (const hp of rankedPassages.slice(0, 16)) {
    topEntitiesByTarget[hp.rawId] = hp.viaEntities;
  }

  return {
    meta: {
      ...metaBase,
      active: rankedPassages.length > 0 || Object.keys(entityScores).length > 0,
      converged: Number.isFinite(l1Delta) && l1Delta < 1e-4,
      l1Delta: Number.isFinite(l1Delta) ? Number(l1Delta.toFixed(8)) : undefined,
      iterationsRun,
      graphEdgeCount,
      topEntitiesByTarget,
      topPassages: rankedPassages.length,
    },
    entityScores,
    passageScores,
    rankedPassages,
  };
}

export function scoreItemAgainstPprEntities(
  item: unknown,
  entityScores: Record<string, number>,
  maxEntityScore: number
): { score: number; matchedEntities: string[] } {
  if (!item || typeof item !== 'object' || !Number.isFinite(maxEntityScore) || maxEntityScore <= 0) {
    return { score: 0, matchedEntities: [] };
  }
  const rec = item as Record<string, unknown>;
  const hay = [rec.title, rec.subject, rec.topic, rec.text, rec.body, rec.summary, ...(Array.isArray(rec.keywords) ? rec.keywords : [])]
    .filter(Boolean)
    .map(String)
    .join(' ')
    .toLowerCase();
  if (!hay) return { score: 0, matchedEntities: [] };

  let sum = 0;
  const matchedEntities: string[] = [];
  for (const [ent, val] of Object.entries(entityScores)) {
    if (val <= 0 || ent.length < 2) continue;
    const esc = ent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`);
    if (re.test(hay)) {
      sum += val / maxEntityScore;
      matchedEntities.push(ent);
      if (matchedEntities.length >= 6) break;
    }
  }
  return {
    score: Number(Math.min(1, sum / 2.2).toFixed(4)),
    matchedEntities,
  };
}
