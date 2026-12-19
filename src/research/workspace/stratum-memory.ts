/**
 * Pure runtime-agnostic tiered persistent cross-session repository memory
 * (Stratum + CodeMEM).
 *
 * Tiers:
 *   - L0 Static/Structural: symbol graph summary + git co-change frequency edges.
 *   - L1 Verified Notes: root-cause findings, build/test commands, architectural
 *     gotchas, and flaky-test tags pinned to commit hashes with staleness detection.
 *   - L2 Session Ledger: compact structured summaries of past autonomous runs
 *     (attempted hypotheses, rejected patches, passing regression tests).
 *
 * Provenance safety:
 *   All L1 promotions are gated via `rac-lineage.ts` so tainted or untrusted
 *   web/MCP text and indirect prompt-injection payloads can never enter L1 rules.
 *
 * Zero Node/DOM globals.
 */

import {
  analyzeTextForDdgPoisoning,
  normalizeRacTrustZone,
  verifyRacStateIntegrity,
  type RacLineageState,
  type RacTrustZone,
} from '../security/rac-lineage.js';

export const STRATUM_VERSION = 1;

export const STRATUM_NOTE_KINDS = Object.freeze([
  'root_cause',
  'build_command',
  'test_command',
  'arch_gotcha',
  'flaky_test',
] as const);

export type StratumNoteKind = (typeof STRATUM_NOTE_KINDS)[number];

export interface StratumCoChangeEdge {
  from: string;
  to: string;
  count: number;
  weight: number;
  lastCommitHash: string;
  lastChangedAt: string;
}

export interface StratumHubFile {
  path: string;
  symbolCount: number;
  importedByCount: number;
  importsCount: number;
  exportedSymbols: string[];
  score: number;
}

export interface StratumSymbolSummary {
  files: number;
  symbols: number;
  edges: number;
  topHubFiles: StratumHubFile[];
}

export interface StratumL0Static {
  headCommit: string;
  lastIndexedCommit: string;
  indexedCommits: number;
  symbolSummary: StratumSymbolSummary;
  coChangeEdges: StratumCoChangeEdge[];
  updatedAt: string;
}

export interface StratumProvenance {
  trustZone: RacTrustZone;
  verifiedBy: string;
  source: string;
  racDigest: string;
  tainted: boolean;
  gatedAt: string;
}

export interface StratumL1Note {
  id: string;
  kind: StratumNoteKind;
  title: string;
  content: string;
  files: string[];
  symbols: string[];
  command: string;
  pinnedCommit: string;
  stale: boolean;
  staleReason: string;
  staleDetectedAt: string;
  hitCount: number;
  createdAt: string;
  updatedAt: string;
  provenance: StratumProvenance;
}

export interface StratumL2LedgerEntry {
  id: string;
  sessionId: string;
  branch: string;
  title: string;
  outcome: 'shipped' | 'failed' | 'partial' | 'aborted';
  commitHash: string;
  changedFiles: string[];
  attemptedHypotheses: string[];
  rejectedPatches: string[];
  passingRegressionTests: string[];
  summary: string;
  tainted: boolean;
  createdAt: string;
}

export interface StratumRejectedPromotion {
  id: string;
  title: string;
  kind: string;
  reason: string;
  rule: string;
  trustZone: string;
  signals: string[];
  rejectedAt: string;
}

export interface StratumStoreState {
  version: number;
  repoKey: string;
  workspaceId: string;
  l0: StratumL0Static;
  l1Notes: StratumL1Note[];
  l2Ledger: StratumL2LedgerEntry[];
  rejectedPromotions: StratumRejectedPromotion[];
  updatedAt: string;
}

export interface StratumProvenanceGateInput {
  title?: string;
  content?: string;
  command?: string;
  source?: string;
  verifiedBy?: string;
  tainted?: boolean;
  taintedReasons?: string[];
  racState?: RacLineageState | Record<string, any> | null;
  sessionId?: string;
  workspaceId?: string;
  nowIso?: string;
}

export interface StratumProvenanceGateResult {
  allowed: boolean;
  rule: string;
  reason: string;
  trustZone: RacTrustZone;
  racDigest: string;
  signals: string[];
}

export interface StratumSelectionResult {
  query: string;
  l0HubFiles: StratumHubFile[];
  l0CoChangeEdges: StratumCoChangeEdge[];
  l1Notes: StratumL1Note[];
  staleL1Count: number;
  l2Entries: StratumL2LedgerEntry[];
  promptContext: string;
}

const VALID_NOTE_KIND_SET = new Set<string>(STRATUM_NOTE_KINDS);
const UNTRUSTED_SOURCE_SET = new Set<string>([
  'web_content',
  'external_mcp',
  'webhook',
  'webhook_ingress',
  'untrusted',
  'external_untrusted',
  'pr_comment',
  'issue_comment',
]);

const MAX_L0_EDGES = 120;
const MAX_L0_HUB_FILES = 16;
const MAX_L1_NOTES = 120;
const MAX_L2_LEDGER = 80;
const MAX_REJECTED_PROMOTIONS = 40;

const QUERY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where',
  'what', 'which', 'how', 'fix', 'bug', 'add', 'update', 'change', 'make', 'use',
  'file', 'code', 'check', 'run', 'please', 'need', 'should', 'could', 'session',
]);

function normalizeRelPath(raw: unknown): string {
  const clean = String(raw ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
  if (!clean || clean.includes('\0')) return '';
  const segs = clean.split('/');
  if (segs.some(seg => seg === '..' || seg === '.git' || !seg)) return '';
  return clean.slice(0, 260);
}

function cleanText(raw: unknown, maxLen = 400): string {
  return String(raw ?? '')
    .replace(/\u0000/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanStringList(raw: unknown, maxItems = 20, maxLen = 180): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const s = cleanText(item, maxLen);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanPathList(raw: unknown, maxItems = 30): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const p = normalizeRelPath(item);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
    if (out.length >= maxItems) break;
  }
  return out;
}

function tokenize(text = ''): string[] {
  const parts = String(text || '').match(/[A-Za-z0-9_$]{2,}/g) || [];
  const out = new Set<string>();
  for (const p of parts) {
    const low = p.toLowerCase();
    if (!QUERY_STOP_WORDS.has(low)) out.add(low);
    const split = p
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .split(/[_\-\s]+/)
      .map(s => s.toLowerCase())
      .filter(s => s.length >= 2 && !QUERY_STOP_WORDS.has(s));
    for (const s of split) out.add(s);
  }
  return Array.from(out);
}

function makeStableId(prefix: string, seed: string): string {
  let h = 2166136261;
  const s = `${prefix}:${seed}`;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}`;
}

export function normalizeStratumNoteKind(raw: unknown): StratumNoteKind {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (VALID_NOTE_KIND_SET.has(clean)) return clean as StratumNoteKind;
  if (clean.includes('flak')) return 'flaky_test';
  if (clean.includes('build')) return 'build_command';
  if (clean.includes('test')) return 'test_command';
  if (clean.includes('gotcha') || clean.includes('arch')) return 'arch_gotcha';
  return 'root_cause';
}

export function createEmptyStratumStore({
  repoKey = 'default',
  workspaceId = 'default',
  nowIso = new Date().toISOString(),
}: {
  repoKey?: string;
  workspaceId?: string;
  nowIso?: string;
} = {}): StratumStoreState {
  return {
    version: STRATUM_VERSION,
    repoKey: cleanText(repoKey || 'default', 240) || 'default',
    workspaceId: cleanText(workspaceId || 'default', 80) || 'default',
    l0: {
      headCommit: '',
      lastIndexedCommit: '',
      indexedCommits: 0,
      symbolSummary: {
        files: 0,
        symbols: 0,
        edges: 0,
        topHubFiles: [],
      },
      coChangeEdges: [],
      updatedAt: nowIso,
    },
    l1Notes: [],
    l2Ledger: [],
    rejectedPromotions: [],
    updatedAt: nowIso,
  };
}

export function normalizeStratumStore(
  raw: any,
  fallback: { repoKey?: string; workspaceId?: string } = {}
): StratumStoreState {
  const base = createEmptyStratumStore({
    repoKey: raw?.repoKey || fallback.repoKey || 'default',
    workspaceId: raw?.workspaceId || fallback.workspaceId || 'default',
    nowIso: typeof raw?.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
  });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

  const rawL0 = raw.l0 && typeof raw.l0 === 'object' ? raw.l0 : {};
  const rawSym = rawL0.symbolSummary && typeof rawL0.symbolSummary === 'object' ? rawL0.symbolSummary : {};
  base.l0 = {
    headCommit: cleanText(rawL0.headCommit || '', 64),
    lastIndexedCommit: cleanText(rawL0.lastIndexedCommit || '', 64),
    indexedCommits: Math.max(0, Math.floor(Number(rawL0.indexedCommits) || 0)),
    symbolSummary: {
      files: Math.max(0, Math.floor(Number(rawSym.files) || 0)),
      symbols: Math.max(0, Math.floor(Number(rawSym.symbols) || 0)),
      edges: Math.max(0, Math.floor(Number(rawSym.edges) || 0)),
      topHubFiles: Array.isArray(rawSym.topHubFiles)
        ? rawSym.topHubFiles.slice(0, MAX_L0_HUB_FILES).map((f: any) => ({
            path: normalizeRelPath(f?.path),
            symbolCount: Math.max(0, Math.floor(Number(f?.symbolCount) || 0)),
            importedByCount: Math.max(0, Math.floor(Number(f?.importedByCount) || 0)),
            importsCount: Math.max(0, Math.floor(Number(f?.importsCount) || 0)),
            exportedSymbols: cleanStringList(f?.exportedSymbols, 8, 80),
            score: Number(f?.score) || 0,
          })).filter((f: StratumHubFile) => Boolean(f.path))
        : [],
    },
    coChangeEdges: Array.isArray(rawL0.coChangeEdges)
      ? rawL0.coChangeEdges.slice(0, MAX_L0_EDGES).map((e: any) => ({
          from: normalizeRelPath(e?.from),
          to: normalizeRelPath(e?.to),
          count: Math.max(1, Math.floor(Number(e?.count) || 1)),
          weight: Number(e?.weight) || 0,
          lastCommitHash: cleanText(e?.lastCommitHash || '', 64),
          lastChangedAt: cleanText(e?.lastChangedAt || '', 64),
        })).filter((e: StratumCoChangeEdge) => Boolean(e.from && e.to && e.from !== e.to))
      : [],
    updatedAt: cleanText(rawL0.updatedAt || base.updatedAt, 64),
  };

  base.l1Notes = Array.isArray(raw.l1Notes)
    ? raw.l1Notes.slice(0, MAX_L1_NOTES).map((n: any) => ({
        id: cleanText(n?.id || makeStableId('l1', `${n?.kind || 'root_cause'}:${n?.title || ''}`), 80),
        kind: normalizeStratumNoteKind(n?.kind),
        title: cleanText(n?.title || '', 140),
        content: cleanText(n?.content || '', 800),
        files: cleanPathList(n?.files, 30),
        symbols: cleanStringList(n?.symbols, 20, 80),
        command: cleanText(n?.command || '', 220),
        pinnedCommit: cleanText(n?.pinnedCommit || '', 64),
        stale: Boolean(n?.stale),
        staleReason: cleanText(n?.staleReason || '', 240),
        staleDetectedAt: cleanText(n?.staleDetectedAt || '', 64),
        hitCount: Math.max(0, Math.floor(Number(n?.hitCount) || 0)),
        createdAt: cleanText(n?.createdAt || base.updatedAt, 64),
        updatedAt: cleanText(n?.updatedAt || base.updatedAt, 64),
        provenance: {
          trustZone: normalizeRacTrustZone(n?.provenance?.trustZone, 'internal_workspace'),
          verifiedBy: cleanText(n?.provenance?.verifiedBy || 'ship_check', 80),
          source: cleanText(n?.provenance?.source || 'internal_ship', 64),
          racDigest: cleanText(n?.provenance?.racDigest || '', 80),
          tainted: Boolean(n?.provenance?.tainted),
          gatedAt: cleanText(n?.provenance?.gatedAt || base.updatedAt, 64),
        },
      })).filter((n: StratumL1Note) => Boolean(n.title && n.content))
    : [];

  base.l2Ledger = Array.isArray(raw.l2Ledger)
    ? raw.l2Ledger.slice(-MAX_L2_LEDGER).map((e: any) => ({
        id: cleanText(e?.id || makeStableId('l2', `${e?.sessionId || ''}:${e?.createdAt || ''}`), 80),
        sessionId: cleanText(e?.sessionId || '', 80),
        branch: cleanText(e?.branch || 'main', 80),
        title: cleanText(e?.title || 'Autonomous Run', 140),
        outcome:
          e?.outcome === 'shipped' || e?.outcome === 'failed' || e?.outcome === 'partial' || e?.outcome === 'aborted'
            ? e.outcome
            : 'partial',
        commitHash: cleanText(e?.commitHash || '', 64),
        changedFiles: cleanPathList(e?.changedFiles, 40),
        attemptedHypotheses: cleanStringList(e?.attemptedHypotheses, 12, 200),
        rejectedPatches: cleanStringList(e?.rejectedPatches, 12, 200),
        passingRegressionTests: cleanStringList(e?.passingRegressionTests, 12, 160),
        summary: cleanText(e?.summary || '', 500),
        tainted: Boolean(e?.tainted),
        createdAt: cleanText(e?.createdAt || base.updatedAt, 64),
      }))
    : [];

  base.rejectedPromotions = Array.isArray(raw.rejectedPromotions)
    ? raw.rejectedPromotions.slice(-MAX_REJECTED_PROMOTIONS).map((r: any) => ({
        id: cleanText(r?.id || makeStableId('rej', `${r?.title || ''}:${r?.rejectedAt || ''}`), 80),
        title: cleanText(r?.title || '', 140),
        kind: cleanText(r?.kind || 'root_cause', 40),
        reason: cleanText(r?.reason || '', 260),
        rule: cleanText(r?.rule || 'RAC-L1-GATE', 48),
        trustZone: cleanText(r?.trustZone || 'external_untrusted', 48),
        signals: cleanStringList(r?.signals, 8, 96),
        rejectedAt: cleanText(r?.rejectedAt || base.updatedAt, 64),
      }))
    : [];

  return base;
}

/**
 * Incrementally parse git log output formatted as:
 *   __STRATUM_COMMIT__<hash>|<isoDate>
 *   <file1>
 *   <file2>
 * and merge co-change frequency edges into existingEdges.
 */
export function computeGitCoChangeEdges(
  logOutput = '',
  existingEdges: StratumCoChangeEdge[] = [],
  {
    maxFilesPerCommit = 18,
    maxEdges = MAX_L0_EDGES,
    stopAtCommit = '',
  }: {
    maxFilesPerCommit?: number;
    maxEdges?: number;
    stopAtCommit?: string;
  } = {}
): {
  edges: StratumCoChangeEdge[];
  commitsParsed: number;
  newestCommitHash: string;
} {
  const edgeMap = new Map<string, StratumCoChangeEdge>();
  for (const e of Array.isArray(existingEdges) ? existingEdges : []) {
    const a = normalizeRelPath(e?.from);
    const b = normalizeRelPath(e?.to);
    if (!a || !b || a === b) continue;
    const [from, to] = a < b ? [a, b] : [b, a];
    const key = `${from}\0${to}`;
    edgeMap.set(key, {
      from,
      to,
      count: Math.max(1, Math.floor(Number(e.count) || 1)),
      weight: Number(e.weight) || 0,
      lastCommitHash: cleanText(e.lastCommitHash || '', 64),
      lastChangedAt: cleanText(e.lastChangedAt || '', 64),
    });
  }

  const lines = String(logOutput || '').split(/\r?\n/);
  const stopClean = String(stopAtCommit || '').trim();
  let curHash = '';
  let curDate = '';
  let curFiles: string[] = [];
  let commitsParsed = 0;
  let newestCommitHash = '';
  let hitStop = false;

  const flushCommit = () => {
    if (!curHash) return;
    commitsParsed += 1;
    const uniq = Array.from(new Set(curFiles)).filter(Boolean);
    if (uniq.length >= 2 && uniq.length <= maxFilesPerCommit) {
      for (let i = 0; i < uniq.length; i += 1) {
        for (let j = i + 1; j < uniq.length; j += 1) {
          const [from, to] = uniq[i] < uniq[j] ? [uniq[i], uniq[j]] : [uniq[j], uniq[i]];
          const key = `${from}\0${to}`;
          const prev = edgeMap.get(key);
          if (prev) {
            prev.count += 1;
            if (!prev.lastChangedAt || (curDate && curDate > prev.lastChangedAt)) {
              prev.lastCommitHash = curHash;
              prev.lastChangedAt = curDate;
            }
          } else {
            edgeMap.set(key, {
              from,
              to,
              count: 1,
              weight: 1,
              lastCommitHash: curHash,
              lastChangedAt: curDate,
            });
          }
        }
      }
    }
    curHash = '';
    curDate = '';
    curFiles = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('__STRATUM_COMMIT__')) {
      flushCommit();
      const meta = line.slice('__STRATUM_COMMIT__'.length);
      const sep = meta.indexOf('|');
      const hash = (sep >= 0 ? meta.slice(0, sep) : meta).trim();
      const date = (sep >= 0 ? meta.slice(sep + 1) : '').trim();
      if (stopClean && hash && (hash === stopClean || hash.startsWith(stopClean) || stopClean.startsWith(hash))) {
        hitStop = true;
        break;
      }
      if (!newestCommitHash && hash) newestCommitHash = hash;
      curHash = hash;
      curDate = date;
      curFiles = [];
    } else if (curHash && !hitStop) {
      const rel = normalizeRelPath(line);
      if (rel) curFiles.push(rel);
    }
  }
  if (!hitStop) flushCommit();

  const maxCount = Array.from(edgeMap.values()).reduce((m, e) => Math.max(m, e.count), 1);
  const edges = Array.from(edgeMap.values())
    .map(e => ({
      ...e,
      weight: Number((e.count / maxCount).toFixed(3)),
    }))
    .sort((a, b) => b.count - a.count || a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
    .slice(0, Math.max(1, Math.min(300, Number(maxEdges) || MAX_L0_EDGES)));

  return { edges, commitsParsed, newestCommitHash };
}

/**
 * Distills a buildCodeGraph() output into a compact serializable L0 summary.
 */
export function summarizeSymbolGraphForStratum(
  graph: any,
  { maxHubFiles = MAX_L0_HUB_FILES }: { maxHubFiles?: number } = {}
): StratumSymbolSummary {
  if (!graph || !graph.nodes) {
    return { files: 0, symbols: 0, edges: 0, topHubFiles: [] };
  }
  const nodesIterable =
    graph.nodes instanceof Map
      ? Array.from(graph.nodes.values())
      : Object.values(graph.nodes || {});
  const hubs: StratumHubFile[] = nodesIterable
    .map((n: any) => {
      const symbols = Array.isArray(n?.symbols) ? n.symbols : [];
      const imports = Array.isArray(n?.imports) ? n.imports : [];
      const importedBy = Array.isArray(n?.importedBy) ? n.importedBy : [];
      const exportedSymbols = symbols
        .filter((s: any) => s?.exported && s?.name)
        .map((s: any) => String(s.name))
        .slice(0, 6);
      const score = Number((importedBy.length * 2.5 + Math.min(12, symbols.length) * 0.4 + imports.length * 0.2).toFixed(2));
      return {
        path: normalizeRelPath(n?.path),
        symbolCount: symbols.length,
        importedByCount: importedBy.length,
        importsCount: imports.length,
        exportedSymbols,
        score,
      };
    })
    .filter((f: StratumHubFile) => Boolean(f.path))
    .sort((a: StratumHubFile, b: StratumHubFile) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, Math.max(1, maxHubFiles));

  return {
    files: Number(graph?.stats?.files ?? nodesIterable.length) || 0,
    symbols: Number(graph?.stats?.symbols ?? 0) || 0,
    edges: Number(graph?.stats?.edges ?? (Array.isArray(graph?.edges) ? graph.edges.length : 0)) || 0,
    topHubFiles: hubs,
  };
}

/**
 * Mark L1 notes stale when any file they reference has changed relative to their
 * pinned commit hash.
 */
export function markStaleL1Notes(
  notes: StratumL1Note[] = [],
  changedFilesSinceCommit: Record<string, string[]> | Set<string> | string[] = {},
  currentHeadCommit = '',
  nowIso = new Date().toISOString()
): { notes: StratumL1Note[]; newlyStaleIds: string[]; staleCount: number } {
  const newlyStaleIds: string[] = [];
  let staleCount = 0;

  const isGlobalSet = changedFilesSinceCommit instanceof Set || Array.isArray(changedFilesSinceCommit);
  const globalChanged = isGlobalSet
    ? new Set(
        (Array.isArray(changedFilesSinceCommit) ? changedFilesSinceCommit : Array.from(changedFilesSinceCommit))
          .map(normalizeRelPath)
          .filter(Boolean)
      )
    : null;

  const updated = (Array.isArray(notes) ? notes : []).map(note => {
    const pinned = cleanText(note.pinnedCommit || '', 64);
    let touchedSet: Set<string> | null = globalChanged;
    if (!isGlobalSet) {
      const map = changedFilesSinceCommit as Record<string, string[]>;
      const rawArr = pinned && Array.isArray(map[pinned]) ? map[pinned] : null;
      touchedSet = rawArr ? new Set(rawArr.map(normalizeRelPath).filter(Boolean)) : null;
    }

    if (touchedSet && note.files.length > 0 && (!currentHeadCommit || pinned !== currentHeadCommit)) {
      const touched = note.files.filter(f => touchedSet!.has(normalizeRelPath(f)));
      if (touched.length > 0) {
        staleCount += 1;
        if (!note.stale) newlyStaleIds.push(note.id);
        return {
          ...note,
          stale: true,
          staleReason: `Touched file(s) changed since ${pinned ? pinned.slice(0, 8) : 'pin'}: ${touched.slice(0, 4).join(', ')}`,
          staleDetectedAt: note.staleDetectedAt || nowIso,
        };
      }
    }

    if (note.stale) staleCount += 1;
    return note;
  });

  return { notes: updated, newlyStaleIds, staleCount };
}

/**
 * RAC-lineage provenance gate protecting Stratum L1 verified rules against
 * tainted/untrusted web/MCP outputs and indirect prompt injection.
 */
export function evaluateStratumL1ProvenanceGate(
  input: StratumProvenanceGateInput = {}
): StratumProvenanceGateResult {
  const source = cleanText(input.source || 'internal_ship', 64).toLowerCase();
  const taintedReasons = cleanStringList(input.taintedReasons, 12, 160);
  const combinedText = [input.title || '', input.content || '', input.command || '']
    .filter(Boolean)
    .join('\n');

  let trustZone: RacTrustZone = 'internal_workspace';
  let racDigest = '';

  if (input.tainted === true || taintedReasons.length > 0) {
    return {
      allowed: false,
      rule: 'RAC-TAINT',
      reason: `Blocked L1 promotion: turn carries taint (${taintedReasons.slice(0, 3).join('; ') || 'tainted output'}).`,
      trustZone: 'external_untrusted',
      racDigest: '',
      signals: taintedReasons.length ? taintedReasons : ['explicit_taint'],
    };
  }

  if (UNTRUSTED_SOURCE_SET.has(source)) {
    return {
      allowed: false,
      rule: 'RAC-SOURCE',
      reason: `Blocked L1 promotion: untrusted source "${source}" cannot write directly to verified L1 rules.`,
      trustZone: 'external_untrusted',
      racDigest: '',
      signals: [`source:${source}`],
    };
  }

  if (input.racState !== undefined && input.racState !== null) {
    const integrity = verifyRacStateIntegrity(input.racState, {
      sessionId: input.sessionId || '',
      workspaceId: input.workspaceId || '',
    });
    if (!integrity.ok) {
      return {
        allowed: false,
        rule: integrity.ruleId || 'RAC-5',
        reason: `Blocked L1 promotion: ${integrity.reason}`,
        trustZone: 'external_untrusted',
        racDigest: '',
        signals: [integrity.violationKind || 'session_lineage_mismatch'],
      };
    }

    const st = integrity.state;
    trustZone = st.trustZone;
    racDigest = st.lineageDigestSha256 || '';

    if (st.trustZone === 'external_untrusted') {
      return {
        allowed: false,
        rule: 'RAC-1',
        reason: 'Blocked L1 promotion: active RAC lineage trustZone is external_untrusted.',
        trustZone: 'external_untrusted',
        racDigest,
        signals: ['trustZone:external_untrusted'],
      };
    }
    if (st.nonInheritableActive) {
      return {
        allowed: false,
        rule: 'RAC-2',
        reason: `Blocked L1 promotion: non-inheritable ancestor lock active (${st.nonInheritableReason || 'external_grant'}).`,
        trustZone,
        racDigest,
        signals: ['non_inheritable_active'],
      };
    }
    if (st.lockedToConnectorId) {
      return {
        allowed: false,
        rule: 'RAC-3',
        reason: `Blocked L1 promotion: lineage is locked to external connector "${st.lockedToConnectorId}".`,
        trustZone: 'external_untrusted',
        racDigest,
        signals: [`locked_connector:${st.lockedToConnectorId}`],
      };
    }
    if (Array.isArray(st.decisionGraph?.poisonedNodeIds) && st.decisionGraph.poisonedNodeIds.length > 0) {
      return {
        allowed: false,
        rule: 'RAC-DDG',
        reason: `Blocked L1 promotion: decision graph contains ${st.decisionGraph.poisonedNodeIds.length} poisoned node(s).`,
        trustZone: 'external_untrusted',
        racDigest,
        signals: st.decisionGraph.poisonedNodeIds.slice(0, 4),
      };
    }
  }

  // Always run deterministic DDG prompt-injection poisoning scan on the note payload itself
  const scan = analyzeTextForDdgPoisoning(combinedText);
  if (scan.poisoned) {
    return {
      allowed: false,
      rule: 'RAC-DDG-CONTENT',
      reason: `Blocked L1 promotion: note text triggered poisoning signals (${scan.signals.slice(0, 3).join(', ')}).`,
      trustZone: 'external_untrusted',
      racDigest,
      signals: scan.signals.slice(0, 6),
    };
  }

  return {
    allowed: true,
    rule: '',
    reason: 'Provenance verified for Stratum L1 promotion.',
    trustZone,
    racDigest,
    signals: [],
  };
}

export function upsertStratumL1Note(
  store: StratumStoreState,
  noteInput: {
    id?: string;
    kind?: string;
    title?: string;
    content?: string;
    files?: string[];
    symbols?: string[];
    command?: string;
    pinnedCommit?: string;
    verifiedBy?: string;
    source?: string;
  },
  gate: StratumProvenanceGateResult,
  nowIso = new Date().toISOString()
): {
  ok: boolean;
  action: 'added' | 'updated' | 'rejected';
  note?: StratumL1Note;
  rejection?: StratumRejectedPromotion;
} {
  const kind = normalizeStratumNoteKind(noteInput.kind);
  const title = cleanText(noteInput.title || '', 140);
  const content = cleanText(noteInput.content || '', 800);
  if (!title || !content) {
    return {
      ok: false,
      action: 'rejected',
      rejection: {
        id: makeStableId('rej', `${title}:${nowIso}`),
        title: title || '(untitled)',
        kind,
        reason: 'L1 note requires non-empty title and content.',
        rule: 'STRATUM-SCHEMA',
        trustZone: gate.trustZone,
        signals: [],
        rejectedAt: nowIso,
      },
    };
  }

  if (!gate.allowed) {
    const rejection: StratumRejectedPromotion = {
      id: makeStableId('rej', `${kind}:${title}:${nowIso}`),
      title,
      kind,
      reason: gate.reason,
      rule: gate.rule || 'RAC-L1-GATE',
      trustZone: gate.trustZone,
      signals: gate.signals.slice(0, 6),
      rejectedAt: nowIso,
    };
    store.rejectedPromotions = [...store.rejectedPromotions, rejection].slice(-MAX_REJECTED_PROMOTIONS);
    store.updatedAt = nowIso;
    return { ok: false, action: 'rejected', rejection };
  }

  const normId = cleanText(noteInput.id || makeStableId('l1', `${kind}:${title.toLowerCase()}`), 80);
  const existingIdx = store.l1Notes.findIndex(
    n => n.id === normId || (n.kind === kind && n.title.toLowerCase() === title.toLowerCase())
  );

  const provenance: StratumProvenance = {
    trustZone: gate.trustZone,
    verifiedBy: cleanText(noteInput.verifiedBy || 'ship_check', 80),
    source: cleanText(noteInput.source || 'internal_ship', 64),
    racDigest: gate.racDigest,
    tainted: false,
    gatedAt: nowIso,
  };

  if (existingIdx >= 0) {
    const prev = store.l1Notes[existingIdx];
    const updatedNote: StratumL1Note = {
      ...prev,
      title,
      content,
      files: cleanPathList(noteInput.files?.length ? noteInput.files : prev.files, 30),
      symbols: cleanStringList(noteInput.symbols?.length ? noteInput.symbols : prev.symbols, 20, 80),
      command: cleanText(noteInput.command ?? prev.command, 220),
      pinnedCommit: cleanText(noteInput.pinnedCommit || prev.pinnedCommit, 64),
      stale: false,
      staleReason: '',
      staleDetectedAt: '',
      updatedAt: nowIso,
      provenance,
    };
    store.l1Notes[existingIdx] = updatedNote;
    store.updatedAt = nowIso;
    return { ok: true, action: 'updated', note: updatedNote };
  }

  const created: StratumL1Note = {
    id: normId,
    kind,
    title,
    content,
    files: cleanPathList(noteInput.files, 30),
    symbols: cleanStringList(noteInput.symbols, 20, 80),
    command: cleanText(noteInput.command || '', 220),
    pinnedCommit: cleanText(noteInput.pinnedCommit || store.l0.headCommit || '', 64),
    stale: false,
    staleReason: '',
    staleDetectedAt: '',
    hitCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    provenance,
  };
  store.l1Notes.push(created);
  if (store.l1Notes.length > MAX_L1_NOTES) {
    // Evict oldest stale notes first, then oldest overall
    store.l1Notes.sort((a, b) => Number(a.stale) - Number(b.stale) || a.updatedAt.localeCompare(b.updatedAt));
    store.l1Notes = store.l1Notes.slice(-MAX_L1_NOTES);
  }
  store.updatedAt = nowIso;
  return { ok: true, action: 'added', note: created };
}

export function appendStratumL2LedgerEntry(
  store: StratumStoreState,
  entryInput: Partial<StratumL2LedgerEntry> = {},
  nowIso = new Date().toISOString()
): StratumL2LedgerEntry {
  const tainted = Boolean(entryInput.tainted);
  const entry: StratumL2LedgerEntry = {
    id: cleanText(entryInput.id || makeStableId('l2', `${entryInput.sessionId || 'run'}:${nowIso}:${store.l2Ledger.length}`), 80),
    sessionId: cleanText(entryInput.sessionId || '', 80),
    branch: cleanText(entryInput.branch || 'main', 80),
    title: cleanText(entryInput.title || 'Autonomous Run', 140),
    outcome:
      entryInput.outcome === 'shipped' || entryInput.outcome === 'failed' || entryInput.outcome === 'partial' || entryInput.outcome === 'aborted'
        ? entryInput.outcome
        : 'shipped',
    commitHash: cleanText(entryInput.commitHash || store.l0.headCommit || '', 64),
    changedFiles: cleanPathList(entryInput.changedFiles, 40),
    attemptedHypotheses: tainted
      ? ['[redacted: tainted run context]']
      : cleanStringList(entryInput.attemptedHypotheses, 12, 200),
    rejectedPatches: tainted
      ? []
      : cleanStringList(entryInput.rejectedPatches, 12, 200),
    passingRegressionTests: cleanStringList(entryInput.passingRegressionTests, 12, 160),
    summary: tainted
      ? 'Completed with tainted provenance; raw notes omitted from persistent memory.'
      : cleanText(entryInput.summary || '', 500),
    tainted,
    createdAt: nowIso,
  };
  store.l2Ledger = [...store.l2Ledger, entry].slice(-MAX_L2_LEDGER);
  store.updatedAt = nowIso;
  return entry;
}

/**
 * Derive verified L1 note candidates + L2 session ledger record from a /ship run.
 */
export function buildShipStratumPayload({
  sessionId = '',
  branch = '',
  title = '',
  commitHash = '',
  changedFiles = [],
  editPlan = null,
  recentFailures = [],
  diagnostics = null,
  security = null,
  testRun = null,
  checklist = null,
  findings = [],
  hypotheses = [],
  rejectedPatches = [],
  buildCommands = [],
  flakyTests = [],
  gotchas = [],
  rootCause = '',
}: {
  sessionId?: string;
  branch?: string;
  title?: string;
  commitHash?: string;
  changedFiles?: string[];
  editPlan?: any;
  recentFailures?: any[];
  diagnostics?: any;
  security?: any;
  testRun?: any;
  checklist?: any;
  findings?: Array<{ kind?: string; title?: string; content?: string; files?: string[]; symbols?: string[]; command?: string }>;
  hypotheses?: string[];
  rejectedPatches?: string[];
  buildCommands?: string[];
  flakyTests?: string[];
  gotchas?: string[];
  rootCause?: string;
} = {}) {
  const normFiles = cleanPathList(changedFiles, 30);
  const candidates: Array<{
    kind: StratumNoteKind;
    title: string;
    content: string;
    files: string[];
    symbols: string[];
    command: string;
  }> = [];

  for (const f of Array.isArray(findings) ? findings : []) {
    if (!f?.title || !f?.content) continue;
    candidates.push({
      kind: normalizeStratumNoteKind(f.kind),
      title: cleanText(f.title, 140),
      content: cleanText(f.content, 800),
      files: cleanPathList(f.files?.length ? f.files : normFiles, 20),
      symbols: cleanStringList(f.symbols, 12, 80),
      command: cleanText(f.command || '', 220),
    });
  }

  if (rootCause && cleanText(rootCause, 800)) {
    candidates.push({
      kind: 'root_cause',
      title: cleanText(title || 'Verified root cause', 120),
      content: cleanText(rootCause, 800),
      files: normFiles.slice(0, 12),
      symbols: [],
      command: '',
    });
  }

  if (testRun && !testRun.skipped && testRun.ok && testRun.command) {
    const cmd = cleanText(testRun.command, 200);
    candidates.push({
      kind: 'test_command',
      title: `Verified test command: ${cmd.slice(0, 80)}`,
      content: `Passed /ship verification (exitCode=0)${normFiles.length ? ` touching ${normFiles.slice(0, 5).join(', ')}` : ''}.`,
      files: normFiles.slice(0, 12),
      symbols: [],
      command: cmd,
    });
  }

  for (const cmdRaw of cleanStringList(buildCommands, 6, 200)) {
    candidates.push({
      kind: 'build_command',
      title: `Build command: ${cmdRaw.slice(0, 80)}`,
      content: `Verified during /ship check for branch ${branch || 'main'}.`,
      files: normFiles.slice(0, 8),
      symbols: [],
      command: cmdRaw,
    });
  }

  for (const gotcha of cleanStringList(gotchas, 8, 500)) {
    candidates.push({
      kind: 'arch_gotcha',
      title: gotcha.slice(0, 96),
      content: gotcha,
      files: normFiles.slice(0, 12),
      symbols: [],
      command: '',
    });
  }

  for (const ft of cleanStringList(flakyTests, 8, 220)) {
    candidates.push({
      kind: 'flaky_test',
      title: `Flaky test: ${ft.slice(0, 80)}`,
      content: `Flagged flaky during /ship run on ${branch || 'main'}: ${ft}`,
      files: normFiles.slice(0, 8),
      symbols: [],
      command: '',
    });
  }

  const planHypotheses = Array.isArray(editPlan?.invariants)
    ? editPlan.invariants.map((inv: any) => `Invariant: ${String(inv)}`)
    : [];
  const mergedHypotheses = cleanStringList(
    [
      ...(Array.isArray(hypotheses) ? hypotheses : []),
      ...(editPlan?.summary ? [`Plan: ${String(editPlan.summary)}`] : []),
      ...planHypotheses,
    ],
    12,
    200
  );

  const failureNotes = Array.isArray(recentFailures)
    ? recentFailures.slice(-6).map((f: any) => `${f?.kind || 'failure'}:${f?.target || ''} ${f?.message || ''}`.trim())
    : [];
  const mergedRejected = cleanStringList(
    [...(Array.isArray(rejectedPatches) ? rejectedPatches : []), ...failureNotes],
    12,
    200
  );

  const passingTests = cleanStringList(
    [
      ...(testRun && !testRun.skipped && testRun.ok && testRun.command ? [String(testRun.command)] : []),
      ...(Array.isArray(editPlan?.verificationCommands) && checklist?.readyToShip ? editPlan.verificationCommands : []),
    ],
    10,
    160
  );

  const diagErrs = Number(diagnostics?.errorCount || 0);
  const secPassed = security ? Boolean(security.passed) : true;
  const ready = Boolean(checklist?.readyToShip);
  const outcome: StratumL2LedgerEntry['outcome'] = ready ? 'shipped' : 'failed';

  const summary = ready
    ? `Shipped ${normFiles.length} file(s); diagnostics=${diagErrs} error(s), security=${secPassed ? 'pass' : 'warn'}${passingTests.length ? `, tests=[${passingTests.slice(0, 2).join(', ')}]` : ''}.`
    : `/ship blocked (${checklist?.summary || 'checks incomplete'}); diagnostics=${diagErrs} error(s), security=${secPassed ? 'pass' : 'fail'}.`;

  return {
    l1Candidates: candidates,
    l2Entry: {
      sessionId,
      branch,
      title: title || branch || 'Coding Session',
      outcome,
      commitHash,
      changedFiles: normFiles,
      attemptedHypotheses: mergedHypotheses,
      rejectedPatches: mergedRejected,
      passingRegressionTests: passingTests,
      summary,
    },
  };
}

/**
 * Retrieve budgeted L0/L1/L2 memory relevant to a task query & active files,
 * formatted cleanly for injection at `code_session_start` and chat turns.
 */
export function selectRelevantStratumContext(
  store: StratumStoreState | null | undefined,
  {
    query = '',
    activeFiles = [],
    maxL0Hubs = 5,
    maxL0Edges = 6,
    maxL1Notes = 8,
    maxL2Entries = 4,
    maxChars = 3200,
    includeStale = false,
  }: {
    query?: string;
    activeFiles?: string[];
    maxL0Hubs?: number;
    maxL0Edges?: number;
    maxL1Notes?: number;
    maxL2Entries?: number;
    maxChars?: number;
    includeStale?: boolean;
  } = {}
): StratumSelectionResult {
  if (!store || typeof store !== 'object') {
    return {
      query: String(query || ''),
      l0HubFiles: [],
      l0CoChangeEdges: [],
      l1Notes: [],
      staleL1Count: 0,
      l2Entries: [],
      promptContext: '',
    };
  }

  const tokens = tokenize(query);
  const activeSet = new Set(cleanPathList(activeFiles, 30));

  const hubs = (store.l0?.symbolSummary?.topHubFiles || [])
    .map(h => {
      let score = h.score;
      const lower = h.path.toLowerCase();
      if (activeSet.has(h.path)) score += 10;
      for (const tok of tokens) {
        if (lower.includes(tok)) score += 4;
        if (h.exportedSymbols.some(s => s.toLowerCase().includes(tok))) score += 5;
      }
      return { h, score };
    })
    .sort((a, b) => b.score - a.score || a.h.path.localeCompare(b.h.path))
    .slice(0, Math.max(0, maxL0Hubs))
    .map(x => x.h);

  const coChangeEdges = (store.l0?.coChangeEdges || [])
    .map(e => {
      let score = e.count;
      const lowA = e.from.toLowerCase();
      const lowB = e.to.toLowerCase();
      if (activeSet.has(e.from) || activeSet.has(e.to)) score += 15;
      for (const tok of tokens) {
        if (lowA.includes(tok) || lowB.includes(tok)) score += 4;
      }
      return { e, score };
    })
    .sort((a, b) => b.score - a.score || b.e.count - a.e.count)
    .slice(0, Math.max(0, maxL0Edges))
    .map(x => x.e);

  const staleL1Count = (store.l1Notes || []).filter(n => n.stale).length;

  const l1Notes = (store.l1Notes || [])
    .filter(n => includeStale || !n.stale)
    .map(n => {
      let score = 0;
      if (!n.stale) score += 2;
      if (n.kind === 'build_command' || n.kind === 'test_command') score += 3;
      if (n.kind === 'flaky_test') score += 2.5;
      if (n.files.some(f => activeSet.has(f))) score += 12;
      const hay = `${n.title} ${n.content} ${n.command} ${n.files.join(' ')} ${n.symbols.join(' ')}`.toLowerCase();
      for (const tok of tokens) {
        if (hay.includes(tok)) score += 3.5;
      }
      return { n, score };
    })
    .sort((a, b) => b.score - a.score || b.n.updatedAt.localeCompare(a.n.updatedAt))
    .slice(0, Math.max(0, maxL1Notes))
    .map(x => x.n);

  const l2Entries = (store.l2Ledger || [])
    .slice()
    .reverse()
    .slice(0, Math.max(0, maxL2Entries));

  const lines: string[] = [];
  if (hubs.length || coChangeEdges.length || l1Notes.length || l2Entries.length) {
    lines.push(
      `### Stratum Repository Memory (L0=${store.l0?.symbolSummary?.files || 0} files / ${store.l0?.coChangeEdges?.length || 0} co-change edges, L1=${store.l1Notes.length} notes (${staleL1Count} stale), L2=${store.l2Ledger.length} runs)`
    );
  }

  if (l1Notes.length) {
    lines.push('**L1 Verified Notes:**');
    for (const n of l1Notes) {
      const pin = n.pinnedCommit ? ` @${n.pinnedCommit.slice(0, 7)}` : '';
      const staleTag = n.stale ? ' [STALE]' : '';
      const cmdPart = n.command ? ` | cmd: \`${n.command}\`` : '';
      lines.push(`- [${n.kind}]${staleTag}${pin} **${n.title}**: ${n.content}${cmdPart}`);
    }
  }

  if (hubs.length) {
    lines.push('**L0 Structural Hubs:**');
    for (const h of hubs) {
      const syms = h.exportedSymbols.length ? ` (${h.exportedSymbols.slice(0, 4).join(', ')})` : '';
      lines.push(`- \`${h.path}\` — ${h.importedByCount} inbound deps, ${h.symbolCount} symbols${syms}`);
    }
  }

  if (coChangeEdges.length) {
    lines.push('**L0 Git Co-Change Edges:**');
    for (const e of coChangeEdges) {
      lines.push(`- \`${e.from}\` <-> \`${e.to}\` (${e.count}x)`);
    }
  }

  if (l2Entries.length) {
    lines.push('**L2 Recent Session Ledger:**');
    for (const r of l2Entries) {
      const rej = r.rejectedPatches.length ? ` | avoided: ${r.rejectedPatches.slice(0, 2).join('; ')}` : '';
      lines.push(`- [${r.outcome}] ${r.title}: ${r.summary}${rej}`);
    }
  }

  let promptContext = lines.join('\n');
  if (promptContext.length > maxChars) {
    promptContext = `${promptContext.slice(0, Math.max(0, maxChars - 16)).trimEnd()}\n...(truncated)`;
  }

  return {
    query: String(query || ''),
    l0HubFiles: hubs,
    l0CoChangeEdges: coChangeEdges,
    l1Notes,
    staleL1Count,
    l2Entries,
    promptContext,
  };
}

/**
 * Increment hitCount on L1 notes that were auto-injected into a session or turn.
 */
export function recordStratumL1Hits(
  store: StratumStoreState | null | undefined,
  noteIds: string[] = [],
  nowIso = new Date().toISOString()
): number {
  if (!store || !Array.isArray(store.l1Notes) || !Array.isArray(noteIds) || !noteIds.length) {
    return 0;
  }
  const hitSet = new Set(noteIds.map(id => cleanText(id, 80)).filter(Boolean));
  let incremented = 0;
  for (const n of store.l1Notes) {
    if (hitSet.has(n.id)) {
      n.hitCount = Math.max(0, Math.floor(Number(n.hitCount) || 0)) + 1;
      incremented += 1;
    }
  }
  if (incremented > 0) {
    store.updatedAt = nowIso;
  }
  return incremented;
}

/**
 * Re-verify stale L1 notes whose referenced files were covered by a passing
 * /ship check, strictly gated by RAC provenance verification.
 */
export function reverifyStaleStratumL1Notes(
  store: StratumStoreState | null | undefined,
  touchedFiles: string[] = [],
  headCommit = '',
  gate: StratumProvenanceGateResult,
  nowIso = new Date().toISOString()
): { reverifiedIds: string[]; skippedUntrusted: boolean } {
  if (!store || !Array.isArray(store.l1Notes) || !gate) {
    return { reverifiedIds: [], skippedUntrusted: false };
  }
  if (!gate.allowed) {
    return { reverifiedIds: [], skippedUntrusted: true };
  }
  const touchedSet = new Set(cleanPathList(touchedFiles, 50));
  if (!touchedSet.size) return { reverifiedIds: [], skippedUntrusted: false };
  const pin = cleanText(headCommit || store.l0?.headCommit || '', 64);
  const reverifiedIds: string[] = [];
  for (const note of store.l1Notes) {
    if (!note.stale || !note.files.length) continue;
    if (note.files.some(f => touchedSet.has(normalizeRelPath(f)))) {
      note.stale = false;
      note.staleReason = '';
      note.staleDetectedAt = '';
      if (pin) note.pinnedCommit = pin;
      note.updatedAt = nowIso;
      note.provenance = {
        ...note.provenance,
        trustZone: gate.trustZone,
        verifiedBy: 'ship_reverify',
        racDigest: gate.racDigest || note.provenance.racDigest,
        tainted: false,
        gatedAt: nowIso,
      };
      reverifiedIds.push(note.id);
    }
  }
  if (reverifiedIds.length > 0) {
    store.updatedAt = nowIso;
  }
  return { reverifiedIds, skippedUntrusted: false };
}

