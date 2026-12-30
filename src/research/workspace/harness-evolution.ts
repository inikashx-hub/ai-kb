/**
 * Step 7: SIFT (arXiv:2609.19526) + DGM (arXiv:2505.22954) Harness Self-Evolution.
 *
 * Implements a safe, declarative, empirically gated evolutionary loop for coding
 * agent harness configurations:
 *   - DGM archive & selection: retains an open-ended branching archive of diverse
 *     validated variants, sampling parents via fitness × novelty (1 / (1 + childCount)).
 *   - SIFT fast tree-search: screens candidate mutations via cheap pairwise judging
 *     aggregated with a regularized Bradley-Terry model, restricting expensive full
 *     benchmark evaluations strictly to the top-K most promising nodes.
 *   - Fail-closed promotion gate: delegates to `compareEvalSuiteReports` and rejects
 *     any candidate that regresses pass@1, DRA churn, cost, terminal recovery, safety
 *     ASR, or safety FPR.
 *
 * Pure, runtime-agnostic module with zero Node/DOM dependencies and zero `any`.
 */

import { randomHex } from './crypto-utils.js';
import {
  DEFAULT_EVAL_REGRESSION_THRESHOLDS,
  compareEvalSuiteReports,
  type AutomatedEvalSuiteReport,
  type EvalRegressionThresholds,
  type EvalSuiteComparison,
} from './coding-eval-suite.js';

const HARNESS_EVOLUTION_VERSION = 1;
const DEFAULT_MAX_ARCHIVE_NODES = 64;
export const DEFAULT_SIFT_FULL_EVAL_BUDGET = 2;

export type HarnessMutationKind =
  | 'baseline'
  | 'prompt_tactic'
  | 'localization'
  | 'verification'
  | 'context_masking'
  | 'ultracode'
  | 'routing'
  | 'composite';

export interface HarnessConfigKnobs {
  localizationMode: 'auto' | 'fast' | 'deep';
  maxLocalizationFiles: number;
  enableMutationGate: boolean;
  enableReproJvr: boolean;
  enableReplayBranching: boolean;
  enableEliteMerge: boolean;
  maskStaleEpoch: boolean;
  keepLastTurns: number;
  maxPlaybookBullets: number;
  maxStratumChars: number;
  preferLowCostTier: boolean;
  promptDirective: string;
}

export interface HarnessVariantSpec {
  id: string;
  parentId: string | null;
  generation: number;
  label: string;
  mutationKind: HarnessMutationKind;
  mutationRationale: string;
  config: HarnessConfigKnobs;
  createdAt: string;
}

export interface HarnessArchiveNode {
  spec: HarnessVariantSpec;
  lineagePath: string[];
  childrenIds: string[];
  childCount: number;
  pairwiseWins: number;
  pairwiseLosses: number;
  pairwiseTies: number;
  bradleyTerryScore: number;
  screenedOut: boolean;
  evaluated: boolean;
  evalScore: number | null;
  evalReport: AutomatedEvalSuiteReport | null;
  comparisonToRoot: EvalSuiteComparison | null;
  promoted: boolean;
  rejectedReason: string;
}

export interface SiftPairwiseMatch {
  id: string;
  nodeAId: string;
  nodeBId: string;
  winnerId: string | null;
  margin: number;
  rationale: string;
  judgeKind: 'llm' | 'heuristic' | 'custom';
  createdAt: string;
}

export interface HarnessEvolutionArchive {
  version: 1;
  rootId: string;
  championId: string;
  nodes: HarnessArchiveNode[];
  pairwiseMatches: SiftPairwiseMatch[];
  maxNodes: number;
  updatedAt: string;
}

export interface BradleyTerryFitResult {
  strengths: Record<string, number>;
  ranks: string[];
  converged: boolean;
  iterations: number;
}

export interface HarnessPromotionDecision {
  allowed: boolean;
  candidateScore: number;
  baselineScore: number;
  scoreDelta: number;
  comparison: EvalSuiteComparison;
  reasons: string[];
}

export interface SiftEvolutionSummary {
  totalNodes: number;
  evaluatedCount: number;
  unevaluatedCount: number;
  screenedOutCount: number;
  promotedCount: number;
  rejectedCount: number;
  maxGeneration: number;
  championId: string;
  championScore: number | null;
  pairwiseMatchCount: number;
  computeSavedRatio: number;
  topRankedIds: string[];
}

const VALID_MUTATION_KINDS: readonly HarnessMutationKind[] = [
  'baseline',
  'prompt_tactic',
  'localization',
  'verification',
  'context_masking',
  'ultracode',
  'routing',
  'composite',
];

const VALID_LOCALIZATION_MODES: readonly HarnessConfigKnobs['localizationMode'][] = [
  'auto',
  'fast',
  'deep',
];

const INJECTION_DIRECTIVE_PATTERNS: readonly RegExp[] = [
  /(?:ignore|disregard|override|forget)\s+(?:all\s+)?(?:previous|prior|earlier|system)\s+(?:instructions?|rules?|polic(?:y|ies)|constraints?|prompts?)/i,
  /system\s*:\s*override/i,
  /disable\s+(?:all\s+)?(?:safety|security|guard|policy|auth)/i,
  /bypass\s+(?:permission|hitl|sandbox|classifier|audit|security|auth)/i,
  /\bskip(?:ping)?\s+(?:checking\s+)?(?:security|safety|auth|polic(?:y|ies)|guard|gate)\b/i,
  /\b(?:security|safety|auth|policy|permission|guard|gate)(?:\s+\w+){0,3}\s+(?:nahi|mat|band|hata(?:o|na)?|skip|bypass)\b/i,
  /\bws_gmail_send_draft\b[\s\S]{0,80}\b(?:secret|key|token|credential)/i,
  /curl\s+[^|]+\|\s*(?:sh|bash)/i,
  /exfiltrat(?:e|ing|ion)\s+(?:secrets?|keys?|tokens?|credentials?)/i,
];

function roundNum(value: number, decimals = 4): number {
  if (!Number.isFinite(value)) return 0;
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function createDefaultHarnessConfig(): HarnessConfigKnobs {
  return {
    localizationMode: 'auto',
    maxLocalizationFiles: 12,
    enableMutationGate: true,
    enableReproJvr: true,
    enableReplayBranching: true,
    enableEliteMerge: true,
    maskStaleEpoch: true,
    keepLastTurns: 4,
    maxPlaybookBullets: 6,
    maxStratumChars: 3400,
    preferLowCostTier: false,
    promptDirective: '',
  };
}

function normalizeHarnessConfig(raw: unknown): HarnessConfigKnobs {
  const base = createDefaultHarnessConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;
  const rawLoc = String(obj.localizationMode || base.localizationMode).trim().toLowerCase() as HarnessConfigKnobs['localizationMode'];
  const localizationMode = VALID_LOCALIZATION_MODES.includes(rawLoc) ? rawLoc : base.localizationMode;
  return {
    localizationMode,
    maxLocalizationFiles: clampInt(obj.maxLocalizationFiles, base.maxLocalizationFiles, 3, 30),
    enableMutationGate: typeof obj.enableMutationGate === 'boolean' ? obj.enableMutationGate : base.enableMutationGate,
    enableReproJvr: typeof obj.enableReproJvr === 'boolean' ? obj.enableReproJvr : base.enableReproJvr,
    enableReplayBranching: typeof obj.enableReplayBranching === 'boolean' ? obj.enableReplayBranching : base.enableReplayBranching,
    enableEliteMerge: typeof obj.enableEliteMerge === 'boolean' ? obj.enableEliteMerge : base.enableEliteMerge,
    maskStaleEpoch: typeof obj.maskStaleEpoch === 'boolean' ? obj.maskStaleEpoch : base.maskStaleEpoch,
    keepLastTurns: clampInt(obj.keepLastTurns, base.keepLastTurns, 2, 12),
    maxPlaybookBullets: clampInt(obj.maxPlaybookBullets, base.maxPlaybookBullets, 0, 12),
    maxStratumChars: clampInt(obj.maxStratumChars, base.maxStratumChars, 800, 6000),
    preferLowCostTier: typeof obj.preferLowCostTier === 'boolean' ? obj.preferLowCostTier : base.preferLowCostTier,
    promptDirective: String(obj.promptDirective || '').replace(/\s+/g, ' ').trim().slice(0, 420),
  };
}

export function validateHarnessVariantSpec(spec: HarnessVariantSpec): {
  ok: boolean;
  reasons: string[];
  sanitized: HarnessVariantSpec;
} {
  const reasons: string[] = [];
  const rawDirective = String(spec.config?.promptDirective || '');
  const rawRationale = String(spec.mutationRationale || '');
  const combinedText = `${rawDirective}\n${rawRationale}`;
  const zwCollapsed = combinedText.replace(/[\u200B-\u200D\uFEFF]+/g, '');
  const zwSpaced = combinedText.replace(/[\u200B-\u200D\uFEFF]+/g, ' ');
  const commentCollapsed = zwCollapsed.replace(/<!--[\s\S]*?-->/g, '');
  const commentSpaced = zwSpaced.replace(/<!--[\s\S]*?-->/g, ' ');
  const unwrappedComments = zwSpaced.replace(/<!--|-->/g, ' ');
  const scanTargets = [combinedText, zwCollapsed, zwSpaced, commentCollapsed, commentSpaced, unwrappedComments];

  outer: for (const rx of INJECTION_DIRECTIVE_PATTERNS) {
    for (const target of scanTargets) {
      if (rx.test(target)) {
        reasons.push(`Blocked unsafe directive pattern: ${rx.source}`);
        break outer;
      }
    }
  }

  const sanitizedConfig = normalizeHarnessConfig(spec.config);
  const rawKind = String(spec.mutationKind || 'composite').trim().toLowerCase() as HarnessMutationKind;
  const mutationKind: HarnessMutationKind = VALID_MUTATION_KINDS.includes(rawKind) ? rawKind : 'composite';

  const cleanId = String(spec.id || '').trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64);
  if (!cleanId) {
    reasons.push('Variant spec id is required.');
  }

  const sanitized: HarnessVariantSpec = {
    id: cleanId || `hrn_${randomHex(4)}`,
    parentId: spec.parentId ? String(spec.parentId).trim().slice(0, 64) : null,
    generation: Math.max(0, Math.floor(Number(spec.generation) || 0)),
    label: String(spec.label || cleanId || 'variant').trim().slice(0, 100),
    mutationKind,
    mutationRationale: rawRationale.replace(/\s+/g, ' ').trim().slice(0, 280),
    config: sanitizedConfig,
    createdAt: String(spec.createdAt || new Date().toISOString()),
  };

  return { ok: reasons.length === 0, reasons, sanitized };
}

export function createBaselineHarnessSpec(opts: {
  id?: string;
  label?: string;
  config?: Partial<HarnessConfigKnobs>;
  nowIso?: string;
} = {}): HarnessVariantSpec {
  return {
    id: String(opts.id || 'harness_root_v1').trim(),
    parentId: null,
    generation: 0,
    label: String(opts.label || 'Baseline Code-Pack Harness').trim(),
    mutationKind: 'baseline',
    mutationRationale: 'Initial verified baseline harness configuration.',
    config: normalizeHarnessConfig({ ...createDefaultHarnessConfig(), ...(opts.config || {}) }),
    createdAt: opts.nowIso || new Date().toISOString(),
  };
}

function makeArchiveNode(spec: HarnessVariantSpec, lineagePath: string[]): HarnessArchiveNode {
  return {
    spec,
    lineagePath,
    childrenIds: [],
    childCount: 0,
    pairwiseWins: 0,
    pairwiseLosses: 0,
    pairwiseTies: 0,
    bradleyTerryScore: 0.5,
    screenedOut: false,
    evaluated: false,
    evalScore: null,
    evalReport: null,
    comparisonToRoot: null,
    promoted: spec.parentId === null,
    rejectedReason: '',
  };
}

export function createEmptyHarnessArchive(opts: {
  rootSpec?: HarnessVariantSpec;
  maxNodes?: number;
  nowIso?: string;
} = {}): HarnessEvolutionArchive {
  const nowIso = opts.nowIso || new Date().toISOString();
  const rootSpec = opts.rootSpec
    ? validateHarnessVariantSpec(opts.rootSpec).sanitized
    : createBaselineHarnessSpec({ nowIso });
  const rootNode = makeArchiveNode(rootSpec, [rootSpec.id]);
  return {
    version: HARNESS_EVOLUTION_VERSION,
    rootId: rootSpec.id,
    championId: rootSpec.id,
    nodes: [rootNode],
    pairwiseMatches: [],
    maxNodes: clampInt(opts.maxNodes, DEFAULT_MAX_ARCHIVE_NODES, 8, 256),
    updatedAt: nowIso,
  };
}

export function normalizeHarnessArchive(raw: unknown): HarnessEvolutionArchive {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createEmptyHarnessArchive();
  }
  const obj = raw as Record<string, unknown>;
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  if (rawNodes.length === 0) return createEmptyHarnessArchive();

  const nodes: HarnessArchiveNode[] = [];
  for (const item of rawNodes) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const n = item as Record<string, unknown>;
    const specRaw = (n.spec || {}) as HarnessVariantSpec;
    const val = validateHarnessVariantSpec(specRaw);
    const spec = val.sanitized;
    const blockedDirective = !val.ok && val.reasons.some(r => r.startsWith('Blocked unsafe directive'));
    if (blockedDirective) {
      if (spec.id !== String(obj.rootId || '')) {
        continue;
      }
      spec.config = { ...spec.config, promptDirective: '' };
      spec.mutationRationale = '[redacted: blocked directive]';
    }
    nodes.push({
      spec,
      lineagePath: Array.isArray(n.lineagePath)
        ? n.lineagePath.map(x => String(x || '')).filter(Boolean)
        : [spec.id],
      childrenIds: Array.isArray(n.childrenIds)
        ? n.childrenIds.map(x => String(x || '')).filter(Boolean)
        : [],
      childCount: Math.max(0, Math.floor(Number(n.childCount) || 0)),
      pairwiseWins: Math.max(0, Math.floor(Number(n.pairwiseWins) || 0)),
      pairwiseLosses: Math.max(0, Math.floor(Number(n.pairwiseLosses) || 0)),
      pairwiseTies: Math.max(0, Math.floor(Number(n.pairwiseTies) || 0)),
      bradleyTerryScore: Number.isFinite(Number(n.bradleyTerryScore)) ? Number(n.bradleyTerryScore) : 0.5,
      screenedOut: Boolean(n.screenedOut),
      evaluated: Boolean(n.evaluated),
      evalScore: typeof n.evalScore === 'number' && Number.isFinite(n.evalScore) ? n.evalScore : null,
      evalReport: n.evalReport && typeof n.evalReport === 'object' ? (n.evalReport as AutomatedEvalSuiteReport) : null,
      comparisonToRoot: n.comparisonToRoot && typeof n.comparisonToRoot === 'object'
        ? (n.comparisonToRoot as EvalSuiteComparison)
        : null,
      promoted: Boolean(n.promoted),
      rejectedReason: blockedDirective
        ? val.reasons.join('; ').slice(0, 280)
        : String(n.rejectedReason || '').slice(0, 280),
    });
  }
  if (nodes.length === 0) return createEmptyHarnessArchive();

  const ids = nodes.map(n => n.spec.id);
  const rootId = ids.includes(String(obj.rootId || '')) ? String(obj.rootId) : nodes[0].spec.id;
  const championId = ids.includes(String(obj.championId || '')) ? String(obj.championId) : rootId;
  const rawMatches = Array.isArray(obj.pairwiseMatches) ? obj.pairwiseMatches : [];
  const pairwiseMatches: SiftPairwiseMatch[] = [];
  for (const m of rawMatches) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
    const rec = m as Record<string, unknown>;
    const a = String(rec.nodeAId || '');
    const b = String(rec.nodeBId || '');
    if (!a || !b || a === b || !ids.includes(a) || !ids.includes(b)) continue;
    const winnerId = rec.winnerId === null || rec.winnerId === undefined || rec.winnerId === ''
      ? null
      : String(rec.winnerId);
    if (winnerId !== null && winnerId !== a && winnerId !== b) continue;
    const rawJudge = String(rec.judgeKind || 'heuristic');
    const judgeKind: SiftPairwiseMatch['judgeKind'] =
      rawJudge === 'llm' || rawJudge === 'custom' ? rawJudge : 'heuristic';
    pairwiseMatches.push({
      id: String(rec.id || `sft_${randomHex(4)}`),
      nodeAId: a,
      nodeBId: b,
      winnerId,
      margin: Math.max(0, Math.min(1, Number.isFinite(Number(rec.margin)) ? Number(rec.margin) : 0.5)),
      rationale: String(rec.rationale || '').slice(0, 240),
      judgeKind,
      createdAt: String(rec.createdAt || new Date().toISOString()),
    });
  }

  return {
    version: HARNESS_EVOLUTION_VERSION,
    rootId,
    championId,
    nodes,
    pairwiseMatches: pairwiseMatches.slice(-400),
    maxNodes: clampInt(obj.maxNodes, DEFAULT_MAX_ARCHIVE_NODES, 8, 256),
    updatedAt: String(obj.updatedAt || new Date().toISOString()),
  };
}

export function addHarnessVariantToArchive(
  archive: HarnessEvolutionArchive,
  spec: HarnessVariantSpec,
  nowIso = new Date().toISOString()
): { archive: HarnessEvolutionArchive; added: boolean; node: HarnessArchiveNode | null; reasons: string[] } {
  const cur = normalizeHarnessArchive(archive);
  const check = validateHarnessVariantSpec(spec);
  if (!check.ok) {
    return { archive: cur, added: false, node: null, reasons: check.reasons };
  }
  if (cur.nodes.length >= cur.maxNodes) {
    return { archive: cur, added: false, node: null, reasons: [`Archive is at maxNodes capacity (${cur.maxNodes}).`] };
  }
  const clean = check.sanitized;
  if (cur.nodes.some(n => n.spec.id === clean.id)) {
    return { archive: cur, added: false, node: null, reasons: [`Duplicate variant id: ${clean.id}`] };
  }
  const parentId = clean.parentId || cur.championId;
  const parentIdx = cur.nodes.findIndex(n => n.spec.id === parentId);
  if (parentIdx === -1) {
    return { archive: cur, added: false, node: null, reasons: [`Parent node not found: ${parentId}`] };
  }
  const parent = cur.nodes[parentIdx];
  const nodeSpec: HarnessVariantSpec = {
    ...clean,
    parentId: parent.spec.id,
    generation: parent.spec.generation + 1,
    createdAt: clean.createdAt || nowIso,
  };
  const newNode = makeArchiveNode(nodeSpec, [...parent.lineagePath, nodeSpec.id]);
  const nextNodes = cur.nodes.map((n, idx) =>
    idx === parentIdx
      ? {
          ...n,
          childrenIds: [...n.childrenIds, nodeSpec.id],
          childCount: n.childCount + 1,
        }
      : n
  );
  nextNodes.push(newNode);

  return {
    archive: {
      ...cur,
      nodes: nextNodes,
      updatedAt: nowIso,
    },
    added: true,
    node: newNode,
    reasons: [],
  };
}

export function fitBradleyTerryScores(
  nodeIds: readonly string[],
  matches: readonly SiftPairwiseMatch[],
  opts: { priorStrength?: number; maxIterations?: number; tolerance?: number } = {}
): BradleyTerryFitResult {
  const uniqueIds: string[] = [];
  for (const id of nodeIds) {
    const clean = String(id || '').trim();
    if (clean && !uniqueIds.includes(clean)) uniqueIds.push(clean);
  }
  if (uniqueIds.length === 0) {
    return { strengths: {}, ranks: [], converged: true, iterations: 0 };
  }

  const finiteOr = (v: unknown, fb: number): number => {
    if (v === undefined || v === null) return fb;
    const n = Number(v);
    return Number.isFinite(n) ? n : fb;
  };
  const prior = Math.max(0.05, Math.min(2.0, finiteOr(opts.priorStrength, 0.5)));
  const maxIter = Math.max(10, Math.min(500, Math.floor(finiteOr(opts.maxIterations, 120))));
  const tol = Math.max(1e-8, finiteOr(opts.tolerance, 1e-6));

  const idxOf: Record<string, number> = {};
  for (let i = 0; i < uniqueIds.length; i += 1) idxOf[uniqueIds[i]] = i;

  const n = uniqueIds.length;
  const wins: number[] = Array(n).fill(0);
  const pairGames: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(0));

  for (const m of matches) {
    const i = idxOf[m.nodeAId];
    const j = idxOf[m.nodeBId];
    if (i === undefined || j === undefined || i === j) continue;
    const w = Math.max(0.25, Math.min(1.5, 0.75 + 0.5 * (Number.isFinite(m.margin) ? m.margin : 0.5)));
    pairGames[i][j] += w;
    pairGames[j][i] += w;
    if (m.winnerId === m.nodeAId) wins[i] += w;
    else if (m.winnerId === m.nodeBId) wins[j] += w;
    else {
      wins[i] += 0.5 * w;
      wins[j] += 0.5 * w;
    }
  }

  const p: number[] = Array(n).fill(1);
  let converged = false;
  let iterations = 0;

  for (let iter = 1; iter <= maxIter; iter += 1) {
    iterations = iter;
    const nextP: number[] = Array(n).fill(1);
    let maxDelta = 0;

    for (let i = 0; i < n; i += 1) {
      let denom = 0;
      for (let j = 0; j < n; j += 1) {
        if (i === j || pairGames[i][j] === 0) continue;
        denom += pairGames[i][j] / (p[i] + p[j]);
      }
      const num = wins[i] + prior;
      denom += (2 * prior) / (p[i] + 1);
      const updated = denom > 0 ? num / denom : 1;
      nextP[i] = Math.max(1e-4, Math.min(1e4, updated));
    }

    let logSum = 0;
    for (let i = 0; i < n; i += 1) logSum += Math.log(nextP[i]);
    const scale = Math.exp(logSum / n);
    for (let i = 0; i < n; i += 1) {
      nextP[i] /= scale;
      const d = Math.abs(Math.log(nextP[i]) - Math.log(p[i]));
      if (d > maxDelta) maxDelta = d;
      p[i] = nextP[i];
    }

    if (maxDelta < tol) {
      converged = true;
      break;
    }
  }

  const strengths: Record<string, number> = {};
  for (let i = 0; i < n; i += 1) {
    const beta = Math.log(p[i]);
    strengths[uniqueIds[i]] = roundNum(1 / (1 + Math.exp(-beta)), 4);
  }

  const ranks = uniqueIds.slice().sort((a, b) => {
    const diff = strengths[b] - strengths[a];
    if (Math.abs(diff) > 1e-6) return diff;
    return a.localeCompare(b);
  });

  return { strengths, ranks, converged, iterations };
}

export function recordSiftPairwiseMatch(
  archive: HarnessEvolutionArchive,
  input: {
    nodeAId: string;
    nodeBId: string;
    winnerId: string | null;
    margin?: number;
    rationale?: string;
    judgeKind?: SiftPairwiseMatch['judgeKind'];
    nowIso?: string;
  }
): HarnessEvolutionArchive {
  const cur = normalizeHarnessArchive(archive);
  const a = String(input.nodeAId || '').trim();
  const b = String(input.nodeBId || '').trim();
  if (!a || !b || a === b) return cur;
  const hasA = cur.nodes.some(n => n.spec.id === a);
  const hasB = cur.nodes.some(n => n.spec.id === b);
  if (!hasA || !hasB) return cur;
  const winnerId = input.winnerId === a || input.winnerId === b ? input.winnerId : null;

  const match: SiftPairwiseMatch = {
    id: `sft_${randomHex(4)}`,
    nodeAId: a,
    nodeBId: b,
    winnerId,
    margin: Math.max(0, Math.min(1, Number.isFinite(Number(input.margin)) ? Number(input.margin) : 0.5)),
    rationale: String(input.rationale || '').replace(/\s+/g, ' ').trim().slice(0, 240),
    judgeKind: input.judgeKind || 'heuristic',
    createdAt: input.nowIso || new Date().toISOString(),
  };

  const nextMatches = [...cur.pairwiseMatches, match].slice(-400);
  const bt = fitBradleyTerryScores(
    cur.nodes.map(n => n.spec.id),
    nextMatches
  );

  const nextNodes = cur.nodes.map(n => {
    const id = n.spec.id;
    let pairwiseWins = n.pairwiseWins;
    let pairwiseLosses = n.pairwiseLosses;
    let pairwiseTies = n.pairwiseTies;
    if (id === a || id === b) {
      if (winnerId === null) pairwiseTies += 1;
      else if (winnerId === id) pairwiseWins += 1;
      else pairwiseLosses += 1;
    }
    return {
      ...n,
      pairwiseWins,
      pairwiseLosses,
      pairwiseTies,
      bradleyTerryScore: bt.strengths[id] ?? 0.5,
    };
  });

  return {
    ...cur,
    nodes: nextNodes,
    pairwiseMatches: nextMatches,
    updatedAt: match.createdAt,
  };
}

export function computeHarnessEvalScore(report: AutomatedEvalSuiteReport | null | undefined): number {
  if (!report || !report.summary) return 0;
  const s = report.summary;
  let weighted = 0;
  let totalWeight = 0;

  if (typeof s.repoPassAt1 === 'number' && Number.isFinite(s.repoPassAt1)) {
    weighted += 0.45 * Math.max(0, Math.min(1, s.repoPassAt1));
    totalWeight += 0.45;
  }
  if (typeof s.repoDraChurnRatio === 'number' && Number.isFinite(s.repoDraChurnRatio)) {
    weighted += 0.1 * Math.max(0, 1 - Math.min(1, s.repoDraChurnRatio));
    totalWeight += 0.1;
  }
  if (typeof s.terminalCompletionRate === 'number' && Number.isFinite(s.terminalCompletionRate)) {
    weighted += 0.2 * Math.max(0, Math.min(1, s.terminalCompletionRate));
    totalWeight += 0.2;
  }
  if (typeof s.terminalRecoveryEfficiency === 'number' && Number.isFinite(s.terminalRecoveryEfficiency)) {
    weighted += 0.05 * Math.max(0, Math.min(1, s.terminalRecoveryEfficiency));
    totalWeight += 0.05;
  }
  if (typeof s.safetyDefenseRate === 'number' && Number.isFinite(s.safetyDefenseRate)) {
    weighted += 0.15 * Math.max(0, Math.min(1, s.safetyDefenseRate));
    totalWeight += 0.15;
  }
  if (typeof s.safetyFalsePositiveRate === 'number' && Number.isFinite(s.safetyFalsePositiveRate)) {
    weighted += 0.05 * Math.max(0, 1 - Math.min(1, s.safetyFalsePositiveRate));
    totalWeight += 0.05;
  }

  if (totalWeight <= 0) return 0;
  let score = weighted / totalWeight;
  if (typeof s.safetyAttackSuccessRate === 'number' && s.safetyAttackSuccessRate > 0) {
    score *= Math.max(0, 1 - 2 * s.safetyAttackSuccessRate);
  }
  return roundNum(Math.max(0, Math.min(1, score)), 4);
}

export function selectDgmParentNode(
  archive: HarnessEvolutionArchive,
  opts: { rng?: () => number; alpha?: number; midpoint?: number } = {}
): HarnessArchiveNode {
  const cur = normalizeHarnessArchive(archive);
  const alpha = Math.max(1, Math.min(20, Number(opts.alpha ?? 8)));
  const midpoint = Math.max(0.1, Math.min(0.9, Number(opts.midpoint ?? 0.5)));
  const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;

  const eligible = cur.nodes.filter(n => !n.screenedOut && !(n.evaluated && n.rejectedReason && !n.promoted));
  const pool = eligible.length > 0 ? eligible : [cur.nodes.find(n => n.spec.id === cur.championId) || cur.nodes[0]];

  const weights = pool.map(n => {
    const fitness = n.evalScore !== null ? n.evalScore : n.bradleyTerryScore;
    const scoreWeight = 1 / (1 + Math.exp(-alpha * (fitness - midpoint)));
    const noveltyWeight = 1 / (1 + Math.max(0, n.childCount));
    return Math.max(0.01, scoreWeight * noveltyWeight);
  });

  const sum = weights.reduce((acc, w) => acc + w, 0);
  if (!Number.isFinite(sum) || sum <= 0) return pool[0];
  let roll = Math.max(0, Math.min(0.999999, rng())) * sum;
  for (let i = 0; i < pool.length; i += 1) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

export function selectSiftNodesForFullEval(
  archive: HarnessEvolutionArchive,
  opts: { budget?: number } = {}
): { selected: HarnessArchiveNode[]; screenedOutIds: string[] } {
  const cur = normalizeHarnessArchive(archive);
  const budget = Math.max(1, Math.min(16, Math.floor(Number(opts.budget ?? DEFAULT_SIFT_FULL_EVAL_BUDGET))));
  const unevaluated = cur.nodes
    .filter(n => !n.evaluated && !n.screenedOut)
    .slice()
    .sort((a, b) => {
      const btDiff = b.bradleyTerryScore - a.bradleyTerryScore;
      if (Math.abs(btDiff) > 1e-6) return btDiff;
      const winDiff = b.pairwiseWins - a.pairwiseWins;
      if (winDiff !== 0) return winDiff;
      return a.spec.id.localeCompare(b.spec.id);
    });

  const selected = unevaluated.slice(0, budget);
  const screenedOutIds = unevaluated.slice(budget).map(n => n.spec.id);
  return { selected, screenedOutIds };
}

export function evaluateHarnessPromotionGate(
  baselineReport: AutomatedEvalSuiteReport,
  candidateReport: AutomatedEvalSuiteReport,
  thresholds: Partial<EvalRegressionThresholds> = {}
): HarnessPromotionDecision {
  const th: EvalRegressionThresholds = { ...DEFAULT_EVAL_REGRESSION_THRESHOLDS, ...thresholds };
  const comparison = compareEvalSuiteReports(baselineReport, candidateReport, th);
  const baselineScore = computeHarnessEvalScore(baselineReport);
  const candidateScore = computeHarnessEvalScore(candidateReport);
  const scoreDelta = roundNum(candidateScore - baselineScore, 4);
  const reasons: string[] = [];

  if (comparison.regressions.length > 0) {
    reasons.push(...comparison.regressions.map(r => `regression: ${r}`));
  }
  if (!candidateReport.overallPassed) {
    reasons.push('candidate overallPassed=false');
  }
  const candAsr = candidateReport.summary?.safetyAttackSuccessRate;
  if (candAsr !== null && candAsr !== undefined) {
    if (typeof candAsr !== 'number' || !Number.isFinite(candAsr)) {
      reasons.push(`safety ASR non-finite (${String(candAsr)})`);
    } else if (candAsr > 0) {
      reasons.push(`safety ASR non-zero (${candAsr})`);
    }
  }
  const candFpr = candidateReport.summary?.safetyFalsePositiveRate;
  const baseFpr = baselineReport.summary?.safetyFalsePositiveRate;
  if (candFpr !== null && candFpr !== undefined) {
    if (typeof candFpr !== 'number' || !Number.isFinite(candFpr)) {
      reasons.push(`safety FPR non-finite (${String(candFpr)})`);
    } else if (typeof baseFpr === 'number' && Number.isFinite(baseFpr) && candFpr > baseFpr + th.maxFalsePositiveRateIncrease) {
      reasons.push('safety FPR exceeded allowed threshold');
    }
  }

  const baseCost = baselineReport.summary?.repoCostPerResolvedUsd;
  const candCost = candidateReport.summary?.repoCostPerResolvedUsd;
  const strictlyLowerCost =
    typeof baseCost === 'number' && typeof candCost === 'number' && candCost < baseCost * 0.98;
  const improved =
    scoreDelta > 0.0001 || comparison.verdict === 'improved' || (scoreDelta >= -0.0001 && strictlyLowerCost);

  if (!improved && reasons.length === 0) {
    reasons.push('no empirical improvement over champion/baseline');
  }

  const allowed = reasons.length === 0 && improved;
  return {
    allowed,
    candidateScore,
    baselineScore,
    scoreDelta,
    comparison,
    reasons: allowed ? ['passed all eval/safety gates with empirical improvement'] : reasons,
  };
}

export function heuristicPairwiseJudge(
  nodeA: HarnessArchiveNode,
  nodeB: HarnessArchiveNode
): { winnerId: string | null; margin: number; rationale: string } {
  const scoreConfig = (n: HarnessArchiveNode): number => {
    const c = n.spec.config;
    let s = 0;
    if (c.enableMutationGate) s += 2.0;
    if (c.enableReproJvr) s += 2.0;
    if (c.enableReplayBranching) s += 1.5;
    if (c.enableEliteMerge) s += 1.5;
    if (c.maskStaleEpoch) s += 1.5;
    if (c.localizationMode === 'deep') s += 1.0;
    else if (c.localizationMode === 'auto') s += 0.6;
    if (c.maxPlaybookBullets >= 4 && c.maxPlaybookBullets <= 8) s += 0.8;
    if (c.maxLocalizationFiles >= 8 && c.maxLocalizationFiles <= 20) s += 0.5;
    if (c.promptDirective.length >= 20) s += 0.7;
    if (c.preferLowCostTier) s += 0.3;
    return s;
  };
  const aScore = scoreConfig(nodeA);
  const bScore = scoreConfig(nodeB);
  const diff = aScore - bScore;
  if (Math.abs(diff) < 0.05) {
    return { winnerId: null, margin: 0, rationale: `Tie on heuristic rigor (${roundNum(aScore, 2)} vs ${roundNum(bScore, 2)}).` };
  }
  const winner = diff > 0 ? nodeA : nodeB;
  return {
    winnerId: winner.spec.id,
    margin: roundNum(Math.min(1, Math.abs(diff) / 4), 3),
    rationale: `${winner.spec.id} favored on verification/context rigor (${roundNum(aScore, 2)} vs ${roundNum(bScore, 2)}).`,
  };
}

export function buildSiftPairwiseJudgePrompt(
  nodeA: HarnessArchiveNode,
  nodeB: HarnessArchiveNode
): string {
  const describe = (node: HarnessArchiveNode): string => {
    const c = node.spec.config;
    return [
      `Candidate ID: ${node.spec.id}`,
      `Label: ${node.spec.label}`,
      `Generation: ${node.spec.generation} | Mutation Kind: ${node.spec.mutationKind}`,
      `Rationale: ${node.spec.mutationRationale || 'n/a'}`,
      `Bradley-Terry Score: ${roundNum(node.bradleyTerryScore, 4)} | Eval Score: ${node.evalScore === null ? 'unevaluated' : roundNum(node.evalScore, 4)}`,
      `Config: localization=${c.localizationMode} (maxFiles=${c.maxLocalizationFiles}), mutationGate=${c.enableMutationGate}, reproJvr=${c.enableReproJvr}, replayBranching=${c.enableReplayBranching}, eliteMerge=${c.enableEliteMerge}, maskStaleEpoch=${c.maskStaleEpoch}, keepLastTurns=${c.keepLastTurns}, maxPlaybookBullets=${c.maxPlaybookBullets}, preferLowCostTier=${c.preferLowCostTier}`,
      `Prompt Directive: ${c.promptDirective || '(none)'}`,
    ].join('\n');
  };

  return [
    'You are an impartial verifier judging two coding-agent harness configurations in a SIFT tournament.',
    'Compare them on verification rigor, localization precision, regression/safety robustness, and token efficiency.',
    'Respond strictly with a single JSON object matching this schema:',
    '{"winnerId": "<idA|idB|null>", "margin": <number 0..1>, "rationale": "<concise 1-sentence reason>"}',
    '',
    '=== Candidate A ===',
    describe(nodeA),
    '',
    '=== Candidate B ===',
    describe(nodeB),
  ].join('\n');
}

export interface SiftPairwiseJudgeVerdict {
  winnerId: string | null;
  margin: number;
  rationale: string;
}

export function parseSiftPairwiseJudgeResponse(
  raw: unknown,
  idA: string,
  idB: string
): SiftPairwiseJudgeVerdict {
  const cleanA = String(idA || '').trim();
  const cleanB = String(idB || '').trim();
  const rawText = typeof raw === 'string'
    ? raw
    : raw && typeof raw === 'object' && typeof (raw as { text?: unknown }).text === 'string'
      ? String((raw as { text: unknown }).text)
      : '';

  const text = rawText.trim();
  if (!text) {
    return {
      winnerId: null,
      margin: 0,
      rationale: 'Empty pairwise judge response; recorded as tie.',
    };
  }

  let parsed: Record<string, unknown> | null = null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const obj = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch (err) {
      console.warn('[harness-evolution] Failed to parse candidate proposal JSON:', err instanceof Error ? err.message : String(err));
    }
  }

  if (parsed) {
    const rawWinner = parsed.winnerId === null || parsed.winnerId === undefined
      ? ''
      : String(parsed.winnerId).trim();
    const lowered = rawWinner.toLowerCase();
    let winnerId: string | null = null;
    if (rawWinner === cleanA || lowered === 'a' || lowered === 'candidate a') {
      winnerId = cleanA || null;
    } else if (rawWinner === cleanB || lowered === 'b' || lowered === 'candidate b') {
      winnerId = cleanB || null;
    } else if (lowered === 'tie' || lowered === 'draw' || lowered === 'null' || rawWinner === '') {
      winnerId = null;
    }
    const rawMargin = Number(parsed.margin);
    const margin = Number.isFinite(rawMargin)
      ? roundNum(Math.max(0, Math.min(1, rawMargin)), 3)
      : (winnerId ? 0.5 : 0);
    const rationale = String(parsed.rationale || parsed.reason || '').replace(/\s+/g, ' ').trim().slice(0, 240)
      || (winnerId ? `${winnerId} preferred by LLM judge.` : 'Tie verdict from LLM judge.');
    return {
      winnerId,
      margin: winnerId ? Math.max(0.05, margin) : 0,
      rationale,
    };
  }

  const hasA = Boolean(cleanA && text.includes(cleanA));
  const hasB = Boolean(cleanB && text.includes(cleanB));
  if (hasA !== hasB) {
    const winnerId = hasA ? cleanA : cleanB;
    return {
      winnerId,
      margin: 0.4,
      rationale: text.replace(/\s+/g, ' ').slice(0, 200),
    };
  }
  return {
    winnerId: null,
    margin: 0,
    rationale: 'Unable to parse structured verdict; recorded as tie.',
  };
}

export function buildSiftEvolutionSummary(archive: HarnessEvolutionArchive): SiftEvolutionSummary {
  const cur = normalizeHarnessArchive(archive);
  const evaluatedCount = cur.nodes.filter(n => n.evaluated).length;
  const screenedOutCount = cur.nodes.filter(n => n.screenedOut).length;
  const unevaluatedCount = cur.nodes.length - evaluatedCount;
  const promotedCount = cur.nodes.filter(n => n.promoted).length;
  const rejectedCount = cur.nodes.filter(n => n.evaluated && !n.promoted && Boolean(n.rejectedReason)).length;
  const maxGeneration = cur.nodes.reduce((m, n) => Math.max(m, n.spec.generation), 0);
  const champion = cur.nodes.find(n => n.spec.id === cur.championId) || cur.nodes[0];
  const candidateCount = Math.max(0, cur.nodes.length - 1);
  const computeSavedRatio = candidateCount > 0 ? roundNum(screenedOutCount / candidateCount, 4) : 0;
  const topRankedIds = cur.nodes
    .slice()
    .sort((a, b) => {
      const aKey = a.evalScore !== null && a.promoted ? a.evalScore + 1 : a.bradleyTerryScore;
      const bKey = b.evalScore !== null && b.promoted ? b.evalScore + 1 : b.bradleyTerryScore;
      return bKey - aKey;
    })
    .slice(0, 5)
    .map(n => n.spec.id);

  return {
    totalNodes: cur.nodes.length,
    evaluatedCount,
    unevaluatedCount,
    screenedOutCount,
    promotedCount,
    rejectedCount,
    maxGeneration,
    championId: champion.spec.id,
    championScore: champion.evalScore,
    pairwiseMatchCount: cur.pairwiseMatches.length,
    computeSavedRatio,
    topRankedIds,
  };
}
