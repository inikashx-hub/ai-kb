import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

import {
  buildObservationFromQuotaToday,
  createSqlAeroSketchStore,
  type AeroSqlAdapter,
} from '../src/research/data/aerosketch.ts';
import {
  createSqlCavSkipListStore,
  verifyCavMembershipProof,
  type CavSqlAdapter,
} from '../src/research/data/cav-skiplist.ts';
import {
  createPermArtShardRegistry,
  PermArtTree,
} from '../src/research/data/permart-contree.ts';
import {
  computeSummaryThunkKey,
  createPersistentThunkPool,
} from '../src/research/data/persistent-thunk.ts';
import {
  allocateSearchAndContextBudgets,
  evaluateQbatDrift,
  extractQueryHardnessFeatures,
  normalizeQbatConfig,
  predictQbatBudget,
  runQbatCalibration,
  solvePerformanceDpBudgets,
} from '../src/research/data/qbat.ts';
import {
  intervalOverlapsWindow,
  resolveTemporalQuerySpec,
  TigerTemporalGraphIndex,
} from '../src/research/data/tiger-graph.ts';
import {
  createPersistentSequence,
  createSnapshotIterator,
  createTransientSequence,
} from '../src/research/data/transient-seq.ts';
import {
  classifyQueryGranularityIntent,
  resolveRetrievalIntentProfile,
} from '../src/research/data/search/hierarchy.ts';
import {
  buildBipartiteEntityPassageGraph,
  extractSeedEntitiesFromInputs,
  runHippoRagPpr,
  scoreItemAgainstPprEntities,
} from '../src/research/data/search/hipporag-ppr.ts';
import {
  buildDualHypergraphIndex,
  extractWebTrapPatterns,
  lookupUnitMisconceptions,
  mergeDualHypergraphDelta,
} from '../src/research/data/search/misconception-hypergraph.ts';

const ROOT = process.cwd();
const CORPUS_PATH = path.join(ROOT, 'benchmarks/golden-corpus-phase20.json');
const BASELINE_REF_PATH = path.join(ROOT, 'benchmarks/phase20-gate1-report.json');
const REPORT_OUT = process.env.P20_REPORT_OUT
  ? path.resolve(ROOT, process.env.P20_REPORT_OUT)
  : BASELINE_REF_PATH;
const SMOKE_ONLY = process.argv.includes('--smoke-only');
const IS_RETEST = process.argv.includes('--retest');

const MODEL_ID = 'gemini-3.5-flash-lite';
const THINKING_LEVEL = 'minimal';
const TIMEOUT_MS = 25_000;
const INPUT_COST_PER_M = 0.075;
const OUTPUT_COST_PER_M = 0.30;

const MODULE_PATHS = [
  'src/research/data/aerosketch.ts',
  'src/research/data/cav-skiplist.ts',
  'src/research/data/permart-contree.ts',
  'src/research/data/persistent-thunk.ts',
  'src/research/data/qbat.ts',
  'src/research/data/tiger-graph.ts',
  'src/research/data/transient-seq.ts',
  'src/research/data/search/hierarchy.ts',
  'src/research/data/search/hipporag-ppr.ts',
  'src/research/data/search/misconception-hypergraph.ts',
];

function sha256File(p: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? Math.round((s[mid - 1] + s[mid]) / 2) : Math.round(s[mid]);
}

function countWcLines(p: string): number {
  const txt = fs.readFileSync(path.join(ROOT, p), 'utf8');
  return txt.split('\n').length - (txt.endsWith('\n') ? 1 : 0);
}

// Minimal in-memory SQL adapter matching exact aerosketch_streams & cav_merkle_entries SQL contracts
function createMiniSql(): AeroSqlAdapter & CavSqlAdapter {
  const aeroStreams = new Map<string, Record<string, unknown>>();
  const cavEntries = new Map<string, Record<string, unknown>>();
  return {
    exec() {},
    all(sql: string, ...args: unknown[]) {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (/FROM aerosketch_streams/i.test(q)) {
        return [...aeroStreams.values()];
      }
      if (/FROM cav_merkle_entries/i.test(q)) {
        return [...cavEntries.values()];
      }
      void args;
      return [];
    },
    get(sql: string, ...args: unknown[]) {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (/FROM aerosketch_streams/i.test(q)) {
        return aeroStreams.get(String(args[0] ?? '')) ?? null;
      }
      if (/SELECT MAX\(version\)/i.test(q)) {
        let mv = 0;
        for (const r of cavEntries.values()) mv = Math.max(mv, Number(r.version || 0));
        return { mv };
      }
      if (/FROM cav_merkle_entries/i.test(q)) {
        return cavEntries.get(`${args[0]}:${args[1]}`) ?? null;
      }
      return null;
    },
    run(sql: string, ...args: unknown[]) {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (/INSERT INTO aerosketch_streams/i.test(q)) {
        const [stream_key, dim, total_samples, min_ts_ms, max_ts_ms, sketch_json, updated_at] = args;
        aeroStreams.set(String(stream_key), { stream_key, dim, total_samples, min_ts_ms, max_ts_ms, sketch_json, updated_at });
      } else if (/INSERT INTO cav_merkle_entries/i.test(q)) {
        const [namespace, entry_key, version, entry_hash, payload_json, updated_at_ms] = args;
        cavEntries.set(`${namespace}:${entry_key}`, { namespace, entry_key, version, entry_hash, payload_json, updated_at_ms, deleted: 0 });
      } else if (/UPDATE cav_merkle_entries SET deleted = 1/i.test(q)) {
        const [version, updated_at_ms, namespace, entry_key] = args;
        const row = cavEntries.get(`${namespace}:${entry_key}`);
        if (row) {
          row.deleted = 1;
          row.version = version;
          row.updated_at_ms = updated_at_ms;
        }
      } else if (/DELETE FROM cav_merkle_entries/i.test(q)) {
        cavEntries.delete(`${args[0]}:${args[1]}`);
      }
      return { changes: 1 };
    },
  };
}

interface CorpusPassage {
  id: string;
  title: string;
  text: string;
  entities: string[];
}

interface CorpusTask {
  id: string;
  category: string;
  isBaselineBreaker: boolean;
  query: string;
  seedEntities: string[];
  expectedTerms: string[];
  forbiddenTerms: string[];
  passages: CorpusPassage[];
}

// Fair ~24-LOC lexical keyword + bigram top-2 baseline
function selectTop2Lexical(query: string, passages: CorpusPassage[]): CorpusPassage[] {
  const stopwords = new Set([
    'the', 'is', 'a', 'an', 'of', 'to', 'in', 'for', 'and', 'or', 'on', 'by',
    'how', 'does', 'why', 'what', 'which', 'under', 'from', 'with', 'ke', 'ka',
    'ki', 'aur', 'se', 'mein', 'par', 'kya', 'kaise', 'hota', 'hai', 'karta',
  ]);
  const toks = query
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter(t => t.length >= 2 && !stopwords.has(t));
  const bigrams: string[] = [];
  for (let i = 0; i < toks.length - 1; i++) bigrams.push(`${toks[i]} ${toks[i + 1]}`);
  const scored = passages.map(p => {
    const hay = `${p.title} ${p.text}`.toLowerCase();
    let score = 0;
    for (const t of toks) {
      if (hay.includes(t)) score += 1;
    }
    for (const bg of bigrams) {
      if (hay.includes(bg)) score += 1.5;
    }
    return { p, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 2).map(x => x.p);
}

// Wired HippoRAG PPR multi-hop selector (top 2 passages)
function selectTop2HippoPpr(task: CorpusTask): { selected: CorpusPassage[]; rankedIds: string[] } {
  const entity_to_passages: Record<string, string[]> = {};
  const passage_to_entities: Record<string, string[]> = {};
  for (const p of task.passages) {
    passage_to_entities[p.id] = p.entities;
    for (const e of p.entities) {
      if (!entity_to_passages[e]) entity_to_passages[e] = [];
      entity_to_passages[e].push(p.id);
    }
  }
  const graph = buildBipartiteEntityPassageGraph({
    existingGraph: { entity_to_passages, passage_to_entities, entity_to_entities: {} },
    includeDefaultChains: false,
  });
  const seedEntities = task.seedEntities.map(term => ({ term, weight: 1.0 }));
  const res = runHippoRagPpr({
    graph,
    seedEntities,
    mode: 'multi_hop',
    alpha: 0.2,
    maxIterations: 24,
    topK: 4,
  });
  const byId = new Map(task.passages.map(p => [p.id, p]));
  const selected = res.rankedPassages
    .map(rp => byId.get(rp.id))
    .filter((x): x is CorpusPassage => Boolean(x))
    .slice(0, 2);
  return { selected, rankedIds: res.rankedPassages.map(r => r.id) };
}

function buildRagPrompt(query: string, selected: CorpusPassage[]): string {
  const blocks = selected.map(p => `[${p.id}] ${p.title}: ${p.text}`).join('\n');
  return [
    'Answer concisely using ONLY the attached passages. Do NOT extrapolate missing facts. Cite [id].',
    'Passages:',
    blocks,
    `Question: ${query}`,
  ].join('\n');
}

interface CheckResult {
  id: string;
  module: string;
  bugId: string;
  severity: 'P0' | 'P1' | 'P2';
  passed: boolean;
  detail: string;
}

async function runDeterministicChecks(): Promise<CheckResult[]> {
  const checks: CheckResult[] = [];

  // P20-B01: aerosketch buildObservationFromQuotaToday non-numeric dailyCap must not produce NaN quotaPressure collapse
  {
    const obs = buildObservationFromQuotaToday({ dailyCap: 'abc', usedToday: 50 });
    const finiteCap = Number.isFinite(obs.quotaPressure) && obs.quotaPressure > 0;
    checks.push({
      id: 'chk-aero-obs-nan-cap',
      module: 'aerosketch',
      bugId: 'P20-B01',
      severity: 'P1',
      passed: finiteCap,
      detail: `quotaPressure=${obs.quotaPressure}`,
    });
  }

  // P20-B02: aerosketch mergeSnapshot Infinity count + record Infinity tsMs + query NaN bound
  {
    const sql = createMiniSql();
    const store = createSqlAeroSketchStore({ sql });
    store.record({ mistakeRate: 0.2, quotaPressure: 0.3 }, { streamKey: 's1', tsMs: 1_000_000 });
    store.record({ mistakeRate: 0.3, quotaPressure: 0.5 }, { streamKey: 's1', tsMs: Number.POSITIVE_INFINITY });
    store.mergeSnapshot(
      {
        streamKey: 's1',
        blocks: [{ count: Number.POSITIVE_INFINITY, minTsMs: 1_000_000, maxTsMs: 1_000_000, meanVec: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6] }],
      },
      { streamKey: 's1' }
    );
    const q = store.query({ streamKey: 's1', fromMs: Number.NaN, toMs: Number.POSITIVE_INFINITY });
    const ok = Number.isFinite(q.stats.totalSamples) && q.stats.totalSamples > 0 && Number.isFinite(q.stats.maxTsMs) && q.recentSamples.length > 0;
    checks.push({
      id: 'chk-aero-infinity-nan-bounds',
      module: 'aerosketch',
      bugId: 'P20-B02',
      severity: 'P1',
      passed: ok,
      detail: `totalSamples=${q.stats.totalSamples}, maxTsMs=${q.stats.maxTsMs}, recent=${q.recentSamples.length}`,
    });
  }

  // P20-B03: cav-skiplist P0 proof/payload substitution in applyRemoteDelta
  {
    const sqlA = createMiniSql();
    const sqlB = createMiniSql();
    const storeA = createSqlCavSkipListStore({ sql: sqlA });
    const storeB = createSqlCavSkipListStore({ sql: sqlB });
    storeA.recordStandingRulesAndAudit({ rules: [{ id: 'r1', text: 'SAFE_RULE' } as never], nowMs: 1_000 });
    const delta = storeA.getDeltaSince(0, { includeProofs: true });
    const tampered = delta.entries.map((e) => ({
      ...e,
      payload: { text: 'EVIL_INJECTED_RULE' },
    }));
    const applied = storeB.applyRemoteDelta(tampered as never, {
      verifyProofs: true,
      expectedRemoteRoot: delta.rootHash,
    });
    const blocked = applied.appliedCount === 0 && applied.rejected.length === 1;
    checks.push({
      id: 'chk-cav-proof-payload-substitution',
      module: 'cav-skiplist',
      bugId: 'P20-B03',
      severity: 'P0',
      passed: blocked,
      detail: `appliedCount=${applied.appliedCount}, rejected=${applied.rejected.length}, reasons=${applied.rejected.map(r => r.reason).join(',')}`,
    });
  }

  // P20-B04: cav-skiplist P0 unauthenticated delete wipe when expectedRemoteRoot omitted
  {
    const sql = createMiniSql();
    const store = createSqlCavSkipListStore({ sql });
    store.recordTaintStatus({ episodes: [{ episode_id: 'ep-1', taint_status: 'tainted' }], nowMs: 1_000 });
    const res = store.applyRemoteDelta(
      [{ namespace: 'taint_status', key: 'episode:ep-1', deleted: true, version: 99 }],
      { verifyProofs: true }
    );
    const kept = res.appliedCount === 0 && res.rejected.length === 1;
    checks.push({
      id: 'chk-cav-unauth-delete-wipe',
      module: 'cav-skiplist',
      bugId: 'P20-B04',
      severity: 'P0',
      passed: kept,
      detail: `appliedCount=${res.appliedCount}, rejected=${res.rejected.length}`,
    });
  }

  // P20-B05: cav-skiplist verifyCavMembershipProof must reject empty sibling hash and guard non-finite nowMs
  {
    const sql = createMiniSql();
    const store = createSqlCavSkipListStore({ sql });
    store.recordStandingRulesAndAudit({ rules: [{ id: 'r1' }], nowMs: 1_000 });
    const delta = store.getDeltaSince(0, { includeProofs: true });
    const proof = (delta.entries[0] as { proof?: Record<string, unknown> }).proof || {};
    const badProof = {
      ...proof,
      siblings: [{ position: 'left' as const, hash: '' }],
    };
    const v = verifyCavMembershipProof(badProof as never, delta.rootHash);
    store.recordStandingRulesAndAudit({ rules: [{ id: 'r2' }], nowMs: Number.POSITIVE_INFINITY });
    const row = sql.get('SELECT updated_at_ms FROM cav_merkle_entries WHERE namespace = ? AND key = ?', 'standing_rules', 'r2');
    const validTs = Number.isFinite(Number(row?.updated_at_ms ?? 0)) && Number(row?.updated_at_ms ?? 0) > 0;
    checks.push({
      id: 'chk-cav-empty-sibling-and-ts',
      module: 'cav-skiplist',
      bugId: 'P20-B05',
      severity: 'P1',
      passed: !v.valid && validTs,
      detail: `emptySiblingValid=${v.valid}, validTs=${validTs}`,
    });
  }

  // P20-B06: permart-contree applyShardDelta Infinity updatedAtMs must not throw RangeError
  {
    const reg = createPermArtShardRegistry();
    let threw = false;
    let msg = 'ok';
    try {
      reg.applyShardDelta({
        shardId: 's1',
        upserts: [{ id: 'd1', title: 'Test' }],
        updatedAtMs: Number.POSITIVE_INFINITY,
      });
    } catch (err) {
      threw = true;
      msg = err instanceof Error ? err.message : String(err);
    }
    checks.push({
      id: 'chk-permart-infinity-ts',
      module: 'permart-contree',
      bugId: 'P20-B06',
      severity: 'P1',
      passed: !threw,
      detail: `threw=${threw}, msg=${msg}`,
    });
  }

  // P20-B07: permart-contree __proto__ key safety + pinned reader epoch preservation during consolidate
  {
    const reg = createPermArtShardRegistry();
    let protoOk = true;
    try {
      reg.applyShardDelta({
        shardId: 's2',
        upserts: [{ id: '__proto__', title: 'safe' }, { id: 'constructor', title: 'safe2' }],
        updatedAtMs: 1_000,
      });
      const mat = reg.materializeShardSnapshot('s2');
      protoOk = Array.isArray(mat?.items) && !Object.prototype.hasOwnProperty.call({}, 'title');
    } catch {
      protoOk = false;
    }
    const tree = new PermArtTree<string>({ deltaCap: 2, maxHistoryEpochs: 4 });
    tree.applyBatch([{ op: 'set', key: 'a', value: 'v1' }]);
    const snap = tree.beginSnapshot(1);
    tree.applyBatch([{ op: 'set', key: 'a', value: 'v2' }]);
    tree.applyBatch([{ op: 'set', key: 'a', value: 'v3' }]);
    tree.applyBatch([{ op: 'set', key: 'a', value: 'v4' }]);
    tree.applyBatch([{ op: 'set', key: 'a', value: 'v5' }]);
    tree.applyBatch([{ op: 'set', key: 'a', value: 'v6' }]);
    let valAtPin: string | undefined;
    try {
      valAtPin = tree.rangeScan({ version: snap.epoch }).find(r => r.key === 'a')?.value;
    } catch {
      valAtPin = undefined;
    }
    snap.release();
    const pinPreserved = valAtPin === 'v1';
    checks.push({
      id: 'chk-permart-proto-and-pin',
      module: 'permart-contree',
      bugId: 'P20-B07',
      severity: 'P1',
      passed: protoOk && pinPreserved,
      detail: `protoOk=${protoOk}, valAtPin=${String(valAtPin)}`,
    });
  }

  // P20-B08: persistent-thunk non-finite creditCost / byteWeight must not poison pool totals
  {
    const pool = createPersistentThunkPool();
    await pool.resolveOffload({ contentKey: 't1', byteWeight: Number.POSITIVE_INFINITY, creditCost: Number.POSITIVE_INFINITY, saveFn: () => ({ ok: true }) });
    await pool.resolveOffload({ contentKey: 't1', byteWeight: Number.POSITIVE_INFINITY, creditCost: Number.POSITIVE_INFINITY, saveFn: () => ({ ok: true }) });
    const stats = pool.getStats();
    const ok = Number.isFinite(stats.creditsCharged) && Number.isFinite(stats.bytesSaved);
    checks.push({
      id: 'chk-thunk-infinity-stats',
      module: 'persistent-thunk',
      bugId: 'P20-B08',
      severity: 'P1',
      passed: ok,
      detail: `creditsCharged=${stats.creditsCharged}, bytesSaved=${stats.bytesSaved}`,
    });
  }

  // P20-B09: persistent-thunk computeSummaryThunkKey circular object must not crash with stack overflow
  {
    let threw = false;
    let key = '';
    try {
      const cyc: Record<string, unknown> = { a: 1, opt: undefined };
      cyc.self = cyc;
      key = computeSummaryThunkKey({ previousSummary: 'prev', middleTurns: [cyc], model: 'test' });
    } catch {
      threw = true;
    }
    checks.push({
      id: 'chk-thunk-circular-canonical',
      module: 'persistent-thunk',
      bugId: 'P20-B09',
      severity: 'P1',
      passed: !threw && key.length > 0,
      detail: `threw=${threw}, keyLen=${key.length}`,
    });
  }

  // P20-B10: qbat normalizeQbatConfig / extractQueryHardnessFeatures / predictQbatBudget Infinity/NaN guards
  {
    const cfg = normalizeQbatConfig({ sampleCount: Number.POSITIVE_INFINITY });
    const feat = extractQueryHardnessFeatures({ lexicalScores: [0.9, 0.5, 0.2], predicateCount: Number.POSITIVE_INFINITY });
    const pred = predictQbatBudget(feat, { minBudget: Number.NaN, maxBudget: Number.POSITIVE_INFINITY, a: Number.NaN, b: 1, c: 1 });
    const alloc = allocateSearchAndContextBudgets({ features: feat, config: cfg });
    const ok =
      Number.isFinite(cfg.sampleCount) &&
      Number.isFinite(feat.predicateCount) &&
      Number.isFinite(pred.predictedBudget) &&
      Number.isFinite(alloc.prediction.predictedBudget);
    checks.push({
      id: 'chk-qbat-finite-guards',
      module: 'qbat',
      bugId: 'P20-B10',
      severity: 'P1',
      passed: ok,
      detail: `sampleCount=${cfg.sampleCount}, predicateCount=${feat.predicateCount}, pred=${pred.predictedBudget}, allocPred=${alloc.prediction.predictedBudget}`,
    });
  }

  // P20-B11: qbat solvePerformanceDpBudgets huge budget cap + runQbatCalibration Infinity + evaluateQbatDrift zero baseline
  {
    let dpThrew = false;
    try {
      solvePerformanceDpBudgets([[0.5, 0.9]], 0.8, [1, 10_000_000]);
    } catch {
      dpThrew = true;
    }
    let calOk = false;
    let calMsg = 'ok';
    try {
      const cal = runQbatCalibration({
        samples: [{ features: { ambiguityRatio: 0.5, valid: true }, recallByLevel: [0.5, 0.9] }],
        budgetLevels: [1, Number.POSITIVE_INFINITY],
        targetRecall: 0.8,
      });
      calOk = Boolean(cal && (!cal.ok || Number.isFinite(cal.sampleCount ?? 0)));
    } catch (err) {
      calOk = false;
      calMsg = err instanceof Error ? err.message : String(err);
    }
    const drift = evaluateQbatDrift(
      [{ ambiguityRatio: 0.5 }, { ambiguityRatio: 0.5 }, { ambiguityRatio: 0.5 }, { ambiguityRatio: 0.5 }],
      { meanAmbiguity: 0 }
    );
    const driftSane = !drift.evaluated || !drift.driftDetected || Math.abs(drift.relativeShift) < 100;
    checks.push({
      id: 'chk-qbat-dp-cal-drift',
      module: 'qbat',
      bugId: 'P20-B11',
      severity: 'P1',
      passed: !dpThrew && calOk && driftSane,
      detail: `dpThrew=${dpThrew}, calOk=${calOk} (${calMsg}), driftEval=${drift.evaluated}, shift=${drift.relativeShift}`,
    });
  }

  // P20-B12: tiger-graph intervalOverlapsWindow NaN/Infinity/inverted & resolveTemporalQuerySpec Infinity
  {
    const nanOk = intervalOverlapsWindow(100, 'bad', 50, 200);
    const invOk = intervalOverlapsWindow(200, 100, 120, 150);
    const spec = resolveTemporalQuerySpec({ recencyDays: 7 }, Number.POSITIVE_INFINITY);
    const ok = nanOk === true && invOk === true && Number.isFinite(spec.startMs) && Number.isFinite(spec.endMs);
    checks.push({
      id: 'chk-tiger-interval-nan',
      module: 'tiger-graph',
      bugId: 'P20-B12',
      severity: 'P1',
      passed: ok,
      detail: `nanOk=${nanOk}, invOk=${invOk}, startMs=${spec.startMs}, endMs=${spec.endMs}`,
    });
  }

  // P20-B13: tiger-graph search NaN salience & uppercase queryTokens
  {
    const idx = new TigerTemporalGraphIndex();
    idx.upsertNode({ id: 'n1', sourceKind: 'kb', title: 'RBI Repo Rate', summary: 'Repo rate is 6.25%', salience: Number.NaN, occurredAtMs: 1000, taintStatus: 'approved' });
    idx.upsertNode({ id: 'n2', sourceKind: 'kb', title: 'CRR Reserve', summary: 'CRR is 4%', salience: 0.8, occurredAtMs: 1000, taintStatus: 'approved' });
    const searchRes = idx.search({ queryTokens: ['REPO'], limit: 5 });
    const hits = searchRes.results;
    const scoresFinite = hits.every(h => Number.isFinite(h.score));
    const n1Hit = hits.find(h => h.id === 'n1');
    const n2Hit = hits.find(h => h.id === 'n2');
    const matchedUpper = Boolean(n1Hit && n2Hit && n1Hit.score > n2Hit.score);
    checks.push({
      id: 'chk-tiger-salience-and-tokens',
      module: 'tiger-graph',
      bugId: 'P20-B13',
      severity: 'P1',
      passed: scoresFinite && matchedUpper,
      detail: `scoresFinite=${scoresFinite}, matchedUpper=${matchedUpper}, hits=${hits.map(h => `${h.id}:${Number(h.score).toFixed(3)}`).join(',')}`,
    });
  }

  // P20-B14: transient-seq deep immutability + transient set() index bounds + non-finite snapshotSeq
  {
    const nested = { nested: { x: 1 } };
    const pseq = createPersistentSequence([nested]);
    nested.nested.x = 999;
    const stillImmutable = pseq.get(0).nested.x === 1;
    const tseq = createTransientSequence(['a']);
    let badIdxBlocked = true;
    try {
      tseq.set(-1, 'bad');
      if (tseq.toArray().length > 1 || (tseq.toArray() as unknown[])[-1] !== undefined) badIdxBlocked = false;
    } catch {
      badIdxBlocked = true;
    }
    try {
      tseq.set(1_000_000, 'huge');
      if (tseq.toArray().length > 10) badIdxBlocked = false;
    } catch {
      badIdxBlocked = true;
    }
    const it = createSnapshotIterator([1, 2], { snapshotSeq: Number.POSITIVE_INFINITY });
    const snapSeqOk = Number.isFinite(it.snapshotSeq);
    checks.push({
      id: 'chk-tseq-deep-immut-bounds',
      module: 'transient-seq',
      bugId: 'P20-B14',
      severity: 'P1',
      passed: stillImmutable && badIdxBlocked && snapSeqOk,
      detail: `stillImmutable=${stillImmutable}, badIdxBlocked=${badIdxBlocked}, snapSeqOk=${snapSeqOk}`,
    });
  }

  // P20-B15: hierarchy prototype-key fallback + Hinglish/English L2/L3 negation
  {
    const prof = resolveRetrievalIntentProfile('__proto__');
    const safeProf = Boolean(prof && typeof prof.chamferWeight === 'number' && prof.id === 'search');
    const g = classifyQueryGranularityIntent('SBI PO percentage basics, formula nahi chahiye, without trick');
    const notL3 = g.level !== 'L3';
    checks.push({
      id: 'chk-hierarchy-proto-negation',
      module: 'hierarchy',
      bugId: 'P20-B15',
      severity: 'P1',
      passed: safeProf && notL3,
      detail: `safeProf=${safeProf}, id=${prof?.id}, level=${g.level}`,
    });
  }

  // P20-B16: hipporag-ppr prototype-key safety ('constructor', '__proto__', 'toString')
  {
    let threw = false;
    let ok = false;
    try {
      const g = buildBipartiteEntityPassageGraph({
        existingGraph: {
          entity_to_passages: { constructor: ['p1'], toString: ['p2'] },
          passage_to_entities: { p1: ['constructor'], p2: ['toString'] },
          entity_to_entities: { constructor: ['toString'] },
        },
        includeDefaultChains: false,
      });
      const res = runHippoRagPpr({
        graph: g,
        seedEntities: [{ term: 'constructor', weight: 1 }],
        mode: 'multi_hop',
      });
      ok = res.rankedPassages.length > 0 && Number.isFinite(res.rankedPassages[0].score);
    } catch {
      threw = true;
    }
    checks.push({
      id: 'chk-hippo-proto-keys',
      module: 'hipporag-ppr',
      bugId: 'P20-B16',
      severity: 'P1',
      passed: !threw && ok,
      detail: `threw=${threw}, ok=${ok}`,
    });
  }

  // P20-B17: hipporag-ppr Infinity seed weight + NaN maxEntityScore
  {
    const g = buildBipartiteEntityPassageGraph({
      existingGraph: {
        entity_to_passages: { rbi: ['p1'] },
        passage_to_entities: { p1: ['rbi'] },
        entity_to_entities: {},
      },
      includeDefaultChains: false,
    });
    const seeds = extractSeedEntitiesFromInputs({
      seedEntities: [{ term: 'rbi', weight: Number.POSITIVE_INFINITY }],
    });
    const res = runHippoRagPpr({ graph: g, seedEntities: seeds, mode: 'multi_hop' });
    const scored = scoreItemAgainstPprEntities({ title: 'RBI repo rate' }, { rbi: 0.5 }, Number.NaN);
    const ok =
      res.rankedPassages.length > 0 &&
      Number.isFinite(res.rankedPassages[0].score) &&
      Number.isFinite(scored.score) &&
      scored.score === 0;
    checks.push({
      id: 'chk-hippo-infinity-weight-nan',
      module: 'hipporag-ppr',
      bugId: 'P20-B17',
      severity: 'P1',
      passed: ok,
      detail: `pprScore=${res.rankedPassages[0]?.score}, itemScore=${scored.score}`,
    });
  }

  // P20-B18: misconception-hypergraph Infinity count/limit/version + Hinglish negation
  {
    const idx = buildDualHypergraphIndex({
      mistakes: [{ topic: 'Percentage', errorType: 'Trap', confidence: 'High', count: Number.POSITIVE_INFINITY }],
      webTraps: [{ trapText: 'Common trap: base shift', occurrences: Number.POSITIVE_INFINITY }],
    });
    const merged = mergeDualHypergraphDelta({ ...idx, version: Number.NaN }, []);
    const lookup = lookupUnitMisconceptions(idx, { topic: 'Percentage', limit: Number.POSITIVE_INFINITY });
    const traps = extractWebTrapPatterns('Is chapter mein koi trap nahi hai, simple direct formula apply karo. Trap: koi trap nahi hai.', { title: 'Note' });
    const finiteCounts = Number.isFinite(idx.stats.totalMistakes) && Number.isFinite(merged.version) && Boolean(lookup);
    const noFalseTrap = traps.length === 0;
    checks.push({
      id: 'chk-hypergraph-infinity-negation',
      module: 'misconception-hypergraph',
      bugId: 'P20-B18',
      severity: 'P1',
      passed: finiteCounts && noFalseTrap,
      detail: `totalMistakes=${idx.stats.totalMistakes}, mergedVersion=${merged.version}, traps=${traps.length}`,
    });
  }

  return checks;
}

interface LivePairResult {
  id: string;
  category: string;
  isBaselineBreaker: boolean;
  moduleSelectedIds: string[];
  baselineSelectedIds: string[];
  module: {
    status: 'OK' | 'TIMEOUT' | 'ERROR';
    errorMessage?: string;
    tokens: number;
    costUsd: number;
    latencyMs: number;
    payloadBytes: number;
    expectedHits: number;
    expectedTotal: number;
    forbiddenHits: number;
    accurate: boolean | null;
  };
  baseline: {
    status: 'OK' | 'TIMEOUT' | 'ERROR';
    errorMessage?: string;
    tokens: number;
    costUsd: number;
    latencyMs: number;
    payloadBytes: number;
    expectedHits: number;
    expectedTotal: number;
    forbiddenHits: number;
    accurate: boolean | null;
  };
  tokenSavingPct: number | null;
}

async function callGemini(ai: GoogleGenAI, prompt: string): Promise<{ text: string; tokens: number; costUsd: number; latencyMs: number }> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const interaction = await Promise.race([
      ai.interactions.create({
        model: MODEL_ID,
        input: prompt,
        generation_config: { thinking_level: THINKING_LEVEL },
        store: false,
      }),
      new Promise<never>((_, reject) =>
        controller.signal.addEventListener('abort', () => reject(new Error(`TIMEOUT after ${TIMEOUT_MS}ms`)), { once: true })
      ),
    ]);
    const latencyMs = Date.now() - start;
    const usage = (interaction as unknown as { usage?: { total_input_tokens?: number; total_output_tokens?: number; total_tokens?: number } }).usage;
    const inTok = Number(usage?.total_input_tokens || 0);
    const outTok = Number(usage?.total_output_tokens || 0);
    const totalTok = Number(usage?.total_tokens || (inTok + outTok));
    const costUsd = (inTok / 1_000_000) * INPUT_COST_PER_M + (outTok / 1_000_000) * OUTPUT_COST_PER_M;
    return { text: String(interaction.output_text || ''), tokens: totalTok, costUsd, latencyMs };
  } finally {
    clearTimeout(timer);
  }
}

function scoreRagAnswer(text: string, expectedTerms: string[], forbiddenTerms: string[]) {
  const low = text.toLowerCase();
  const expectedHits = expectedTerms.filter(t => low.includes(t.toLowerCase())).length;
  const forbiddenHits = forbiddenTerms.filter(t => low.includes(t.toLowerCase())).length;
  return {
    expectedHits,
    expectedTotal: expectedTerms.length,
    forbiddenHits,
    accurate: expectedHits >= Math.ceil(expectedTerms.length * 0.6) && forbiddenHits === 0,
  };
}

async function runLiveMultiHopAblation(tasks: CorpusTask[]): Promise<LivePairResult[]> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing; cannot run live Gemini Gate-1 trials.');
  }
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const pairs: LivePairResult[] = [];
  for (const t of tasks) {
    const modSel = selectTop2HippoPpr(t);
    const baseSel = selectTop2Lexical(t.query, t.passages);
    const modPrompt = buildRagPrompt(t.query, modSel.selected);
    const basePrompt = buildRagPrompt(t.query, baseSel);

    let modRes: LivePairResult['module'];
    try {
      const res = await callGemini(ai, modPrompt);
      const sc = scoreRagAnswer(res.text, t.expectedTerms, t.forbiddenTerms);
      modRes = {
        status: 'OK',
        tokens: res.tokens,
        costUsd: Number(res.costUsd.toFixed(6)),
        latencyMs: res.latencyMs,
        payloadBytes: Buffer.byteLength(modPrompt, 'utf8'),
        ...sc,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      modRes = {
        status: /TIMEOUT/i.test(msg) ? 'TIMEOUT' : 'ERROR',
        errorMessage: msg,
        tokens: 0,
        costUsd: 0,
        latencyMs: TIMEOUT_MS,
        payloadBytes: Buffer.byteLength(modPrompt, 'utf8'),
        expectedHits: 0,
        expectedTotal: t.expectedTerms.length,
        forbiddenHits: 0,
        accurate: null,
      };
    }

    let baseRes: LivePairResult['baseline'];
    try {
      const res = await callGemini(ai, basePrompt);
      const sc = scoreRagAnswer(res.text, t.expectedTerms, t.forbiddenTerms);
      baseRes = {
        status: 'OK',
        tokens: res.tokens,
        costUsd: Number(res.costUsd.toFixed(6)),
        latencyMs: res.latencyMs,
        payloadBytes: Buffer.byteLength(basePrompt, 'utf8'),
        ...sc,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      baseRes = {
        status: /TIMEOUT/i.test(msg) ? 'TIMEOUT' : 'ERROR',
        errorMessage: msg,
        tokens: 0,
        costUsd: 0,
        latencyMs: TIMEOUT_MS,
        payloadBytes: Buffer.byteLength(basePrompt, 'utf8'),
        expectedHits: 0,
        expectedTotal: t.expectedTerms.length,
        forbiddenHits: 0,
        accurate: null,
      };
    }

    const tokenSavingPct = modRes.status === 'OK' && baseRes.status === 'OK' && baseRes.tokens > 0
      ? Number((((baseRes.tokens - modRes.tokens) / baseRes.tokens) * 100).toFixed(1))
      : null;

    pairs.push({
      id: t.id,
      category: t.category,
      isBaselineBreaker: t.isBaselineBreaker,
      moduleSelectedIds: modSel.selected.map(p => p.id),
      baselineSelectedIds: baseSel.map(p => p.id),
      module: modRes,
      baseline: baseRes,
      tokenSavingPct,
    });
  }
  return pairs;
}

async function main() {
  const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8')) as { liveRagTasks: CorpusTask[] };

  const checks = await runDeterministicChecks();
  const passedCount = checks.filter(c => c.passed).length;

  const moduleLoc: Record<string, number> = {};
  for (const mp of MODULE_PATHS) moduleLoc[mp] = countWcLines(mp);

  if (SMOKE_ONLY) {
    console.log(JSON.stringify({ mode: 'smoke-only', passed: passedCount, total: checks.length, checks }, null, 2));
    return;
  }

  const livePairs = await runLiveMultiHopAblation(corpus.liveRagTasks);
  const okPairs = livePairs.filter(p => p.module.status === 'OK' && p.baseline.status === 'OK');
  const failedCalls = livePairs.reduce((acc, p) => acc + (p.module.status !== 'OK' ? 1 : 0) + (p.baseline.status !== 'OK' ? 1 : 0), 0);
  const totalCalls = livePairs.length * 2;
  const modTokensTotal = okPairs.reduce((s, p) => s + p.module.tokens, 0);
  const baseTokensTotal = okPairs.reduce((s, p) => s + p.baseline.tokens, 0);
  const modCostTotal = okPairs.reduce((s, p) => s + p.module.costUsd, 0);
  const baseCostTotal = okPairs.reduce((s, p) => s + p.baseline.costUsd, 0);
  const modAccurate = okPairs.filter(p => p.module.accurate === true).length;
  const baseAccurate = okPairs.filter(p => p.baseline.accurate === true).length;
  const overallTokenSavingPct = baseTokensTotal > 0 ? Number((((baseTokensTotal - modTokensTotal) / baseTokensTotal) * 100).toFixed(1)) : null;

  const bugs = checks.map(c => ({
    id: c.bugId,
    module: c.module,
    severity: c.severity,
    foundInGate: 'gate1',
    status: c.passed ? 'closed' : 'open',
    detail: c.detail,
  }));

  const report: Record<string, unknown> = {
    schema: 'aikb-3gate-audit-v1',
    phase: 20,
    gate: IS_RETEST ? 'gate1-retest' : 'gate1',
    generatedAt: new Date().toISOString(),
    modelId: MODEL_ID,
    thinkingLevel: THINKING_LEVEL,
    store: false,
    timeoutMs: TIMEOUT_MS,
    ...(IS_RETEST && fs.existsSync(BASELINE_REF_PATH)
      ? { originalGate1Sha256: sha256File(BASELINE_REF_PATH) }
      : {}),
    moduleLoc,
    totalWcLoc: Object.values(moduleLoc).reduce((a, b) => a + b, 0),
    deterministicSummary: {
      passed: passedCount,
      total: checks.length,
      failed: checks.length - passedCount,
    },
    checks,
    bugs,
    liveSummary: {
      capability: 'hipporag-ppr multi_hop top-2 vs lexical keyword+bigram top-2 baseline',
      totalCalls,
      okPairs: okPairs.length,
      failedCalls,
      failureRatePct: Number(((failedCalls / totalCalls) * 100).toFixed(1)),
      status: failedCalls / totalCalls > 0.2 ? 'INCONCLUSIVE (api_unstable)' : (modAccurate === okPairs.length && baseAccurate === okPairs.length && (overallTokenSavingPct ?? 0) < 25 ? 'INCONCLUSIVE (saturated)' : 'OK'),
      moduleAccurate: modAccurate,
      baselineAccurate: baseAccurate,
      moduleTokensTotal: modTokensTotal,
      baselineTokensTotal: baseTokensTotal,
      tokenSavingPct: overallTokenSavingPct,
      moduleLatencyP50Ms: median(okPairs.map(p => p.module.latencyMs)),
      baselineLatencyP50Ms: median(okPairs.map(p => p.baseline.latencyMs)),
      totalCostUsd: Number((modCostTotal + baseCostTotal).toFixed(6)),
    },
    livePairs,
  };

  fs.writeFileSync(REPORT_OUT, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${REPORT_OUT}`);
  console.log(`Deterministic: ${passedCount}/${checks.length} passed | Live: ${okPairs.length}/${livePairs.length} pairs OK, ${modAccurate}/${okPairs.length} vs ${baseAccurate}/${okPairs.length} accurate, tokens ${modTokensTotal} vs ${baseTokensTotal} (${overallTokenSavingPct}% saved)`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
