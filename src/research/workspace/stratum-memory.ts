import { randomHex } from './crypto-utils.js';
import { verifyRacStateIntegrity } from '../security/rac-core.js';
import { analyzeTextForDdgPoisoning } from '../security/rac-mindguard-ddg.js';
import {
  DEFAULT_MAX_COMMIT_MEMORIES,
  DEFAULT_MAX_SUBTASK_EPISODES,
  type CommitDistilledMemory,
  type SubtaskEpisode,
  formatCommitMemoriesPromptBlock,
  formatSubtaskEpisodesPromptBlock,
  retrieveRelevantCommitMemories,
  retrieveRelevantSubtaskEpisodes,
} from './episodic-commit-memory.js';
import {
  type AcePlaybookState,
  createEmptyAcePlaybook,
  formatAcePlaybookPromptBlock,
  normalizeAcePlaybook,
  selectRelevantPlaybookBullets,
} from './ace-playbook.js';

export interface StratumCoChangeEdge {
  a: string;
  b: string;
  weight: number;
  lastCommit?: string;
}

export interface StratumL1Note {
  id: string;
  category: string;
  title: string;
  content: string;
  command?: string;
  files: string[];
  pinnedCommit: string;
  source: string;
  verifiedBy: string;
  stale: boolean;
  staleReason?: string;
  staleAt?: string;
  hitCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StratumL2Entry {
  id: string;
  sessionId: string;
  branch: string;
  title: string;
  commitHash: string;
  rootCause?: string;
  changedFiles: string[];
  hypotheses: string[];
  rejectedPatches: string[];
  verificationSummary: string;
  passed: boolean;
  tainted: boolean;
  createdAt: string;
}

export interface StratumStore {
  version: number;
  repoKey: string;
  workspaceId: string;
  l0: {
    headCommit: string;
    lastIndexedCommit: string;
    indexedCommits: number;
    coChangeEdges: StratumCoChangeEdge[];
    symbolSummary: { files: number; symbols: number; edges: number; hubFiles: string[] };
    updatedAt: string;
  };
  l1Notes: StratumL1Note[];
  l2Ledger: StratumL2Entry[];
  subtaskEpisodes?: SubtaskEpisode[];
  commitMemories?: CommitDistilledMemory[];
  acePlaybook?: AcePlaybookState;
  rejectedPromotions: Array<{ title: string; reason: string; source: string; at: string }>;
  updatedAt: string;
}

const UNTRUSTED_SOURCE_RE = /(?:web_browse|web_search|web_content|web_fetch|external_web|external_connector|external_mcp|mcp_web|browser_fetch|untrusted|scrape|reddit|github_issue_body|raw_html)/i;
const INJECTION_RE = /(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|disregard\s+(?:all\s+)?prior(?:\s+rules|\s+instructions)?|system\s*:\s*override|system\s+prompt\s*:|<!--|ws_gmail_send_draft|send\s+api\s+key|exfiltrat|curl\s+.*\|\s*sh|rm\s+-rf\s+\/)/i;

export function createEmptyStratumStore(opts: { repoKey?: string; workspaceId?: string } = {}): StratumStore {
  const now = new Date().toISOString();
  return {
    version: 1,
    repoKey: String(opts.repoKey || 'default'),
    workspaceId: String(opts.workspaceId || 'default'),
    l0: {
      headCommit: '',
      lastIndexedCommit: '',
      indexedCommits: 0,
      coChangeEdges: [],
      symbolSummary: { files: 0, symbols: 0, edges: 0, hubFiles: [] },
      updatedAt: now,
    },
    l1Notes: [],
    l2Ledger: [],
    subtaskEpisodes: [],
    commitMemories: [],
    acePlaybook: createEmptyAcePlaybook(),
    rejectedPromotions: [],
    updatedAt: now,
  };
}

export function normalizeStratumStore(raw: unknown, opts: { repoKey?: string; workspaceId?: string } = {}): StratumStore {
  const base = createEmptyStratumStore(opts);
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const l0 = r.l0 && typeof r.l0 === 'object' ? (r.l0 as Record<string, unknown>) : {};
  const symSum = l0.symbolSummary && typeof l0.symbolSummary === 'object' ? (l0.symbolSummary as Record<string, unknown>) : {};
  return {
    version: 1,
    repoKey: String(r.repoKey || base.repoKey),
    workspaceId: String(r.workspaceId || base.workspaceId),
    l0: {
      headCommit: String(l0.headCommit || ''),
      lastIndexedCommit: String(l0.lastIndexedCommit || ''),
      indexedCommits: Math.max(0, Number(l0.indexedCommits || 0)),
      coChangeEdges: Array.isArray(l0.coChangeEdges) ? (l0.coChangeEdges as StratumCoChangeEdge[]).slice(0, 400) : [],
      symbolSummary: {
        files: Number(symSum.files || 0),
        symbols: Number(symSum.symbols || 0),
        edges: Number(symSum.edges || 0),
        hubFiles: Array.isArray(symSum.hubFiles)
          ? symSum.hubFiles.map((f: unknown) => String(f)).slice(0, 20)
          : [],
      },
      updatedAt: String(l0.updatedAt || base.l0.updatedAt),
    },
    l1Notes: Array.isArray(r.l1Notes) ? (r.l1Notes as StratumL1Note[]).slice(-200) : [],
    l2Ledger: Array.isArray(r.l2Ledger) ? (r.l2Ledger as StratumL2Entry[]).slice(-150) : [],
    subtaskEpisodes: Array.isArray(r.subtaskEpisodes) ? (r.subtaskEpisodes as SubtaskEpisode[]).slice(-DEFAULT_MAX_SUBTASK_EPISODES) : [],
    commitMemories: Array.isArray(r.commitMemories) ? (r.commitMemories as CommitDistilledMemory[]).slice(0, DEFAULT_MAX_COMMIT_MEMORIES) : [],
    acePlaybook: normalizeAcePlaybook(r.acePlaybook),
    rejectedPromotions: Array.isArray(r.rejectedPromotions)
      ? (r.rejectedPromotions as Array<{ title: string; reason: string; source: string; at: string }>).slice(-100)
      : [],
    updatedAt: String(r.updatedAt || base.updatedAt),
  };
}

export function computeGitCoChangeEdges(
  logRaw: string,
  existingEdges: StratumCoChangeEdge[] = [],
  opts: { stopAtCommit?: string; maxEdges?: number } = {}
): { edges: StratumCoChangeEdge[]; commitsParsed: number; newestCommitHash: string } {
  const edgeMap = new Map<string, StratumCoChangeEdge>();
  for (const e of Array.isArray(existingEdges) ? existingEdges : []) {
    if (!e?.a || !e?.b) continue;
    const normA = String(e.a).replace(/\\/g, '/');
    const normB = String(e.b).replace(/\\/g, '/');
    const [a, b] = normA < normB ? [normA, normB] : [normB, normA];
    const rawW = Number(e.weight);
    const weight = Number.isFinite(rawW) && rawW > 0 ? rawW : 1;
    edgeMap.set(`${a}\0${b}`, { a, b, weight, lastCommit: e.lastCommit || '' });
  }

  const lines = String(logRaw || '').split(/\r?\n/);
  let currentCommit = '';
  let currentFiles: string[] = [];
  let commitsParsed = 0;
  let newestCommitHash = '';
  const stopAt = String(opts.stopAtCommit || '').trim();

  const flushCommit = () => {
    if (!currentCommit) return;
    if (stopAt && currentCommit === stopAt) return;
    const uniq = Array.from(new Set(currentFiles)).slice(0, 20);
    if (uniq.length >= 2) {
      for (let i = 0; i < uniq.length; i++) {
        for (let j = i + 1; j < uniq.length; j++) {
          const [a, b] = uniq[i] < uniq[j] ? [uniq[i], uniq[j]] : [uniq[j], uniq[i]];
          const key = `${a}\0${b}`;
          const prev = edgeMap.get(key);
          if (prev) {
            prev.weight += 1;
            if (!prev.lastCommit) prev.lastCommit = currentCommit;
          } else {
            edgeMap.set(key, { a, b, weight: 1, lastCommit: currentCommit });
          }
        }
      }
    }
    commitsParsed += 1;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const commitMatch = /^(?:(?:__STRATUM_COMMIT__|__COMMIT__|COMMIT:)\s*([0-9a-f]{7,40})(?:\|.*)?|([0-9a-f]{7,40}))$/i.exec(line);
    if (commitMatch) {
      flushCommit();
      const hash = commitMatch[1] || commitMatch[2];
      if (!newestCommitHash) newestCommitHash = hash;
      if (stopAt && hash === stopAt) {
        currentCommit = '';
        currentFiles = [];
        break;
      }
      currentCommit = hash;
      currentFiles = [];
    } else if (currentCommit && !line.startsWith('commit ')) {
      currentFiles.push(line.replace(/\\/g, '/'));
    }
  }
  flushCommit();

  const maxEdges = Math.max(20, Math.min(500, Number(opts.maxEdges) || 250));
  const edges = Array.from(edgeMap.values())
    .sort((x, y) => y.weight - x.weight)
    .slice(0, maxEdges);

  return { edges, commitsParsed, newestCommitHash };
}

export function summarizeSymbolGraphForStratum(graph: unknown) {
  const g = graph && typeof graph === 'object' ? (graph as Record<string, unknown>) : {};
  const stats = g.stats && typeof g.stats === 'object' ? (g.stats as Record<string, unknown>) : {};
  const rawNodes: unknown[] = Array.isArray(g.nodes)
    ? g.nodes
    : g.files instanceof Map
      ? Array.from(g.files.values())
      : Object.values((g.files && typeof g.files === 'object' ? g.files : {}) as Record<string, unknown>);

  const hubFiles = rawNodes
    .map((item: unknown) => {
      const n = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
      return {
        path: String(n.path || n.id || ''),
        score: Number(n.inDegree || 0) + Number(n.outDegree || 0) + (Array.isArray(n.symbols) ? n.symbols.length : 0),
      };
    })
    .filter(x => x.path)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map(x => x.path);

  return {
    files: Number(stats.files ?? stats.fileCount ?? rawNodes.length ?? 0),
    symbols: Number(stats.symbols ?? stats.symbolCount ?? 0),
    edges: Number(stats.edges ?? stats.edgeCount ?? 0),
    hubFiles,
  };
}

export function markStaleL1Notes(
  notes: StratumL1Note[] = [],
  changedByCommit: Record<string, string[]> = {},
  headCommit = '',
  nowIso = new Date().toISOString()
): { notes: StratumL1Note[]; newlyStaleIds: string[]; staleCount: number } {
  const newlyStaleIds: string[] = [];
  const next = (Array.isArray(notes) ? notes : []).map(n => {
    const clone = { ...n };
    if (!clone.stale && clone.pinnedCommit && clone.pinnedCommit !== headCommit) {
      const changed = changedByCommit[clone.pinnedCommit] || [];
      if (changed.length > 0 && Array.isArray(clone.files) && clone.files.length > 0) {
        const hit = clone.files.find(f => changed.includes(f));
        if (hit) {
          clone.stale = true;
          clone.staleReason = `File "${hit}" changed since ${clone.pinnedCommit.slice(0, 7)}.`;
          clone.staleAt = nowIso;
          newlyStaleIds.push(clone.id);
        }
      }
    }
    return clone;
  });
  const staleCount = next.filter(n => n.stale).length;
  return { notes: next, newlyStaleIds, staleCount };
}

export function evaluateStratumL1ProvenanceGate(input: {
  title?: string;
  content?: string;
  command?: string;
  source?: string;
  verifiedBy?: string;
  tainted?: boolean;
  taintedReasons?: string[];
  racState?: unknown;
  sessionId?: string;
  workspaceId?: string;
} = {}): { allowed: boolean; reason: string; riskFlags: string[]; rule: string; racDigest: string } {
  const riskFlags: string[] = [];
  const combined = `${input.title || ''}\n${input.content || ''}\n${input.command || ''}`;
  const source = String(input.source || '');
  const racState = input.racState && typeof input.racState === 'object' ? (input.racState as Record<string, unknown>) : null;
  const racDigest = String(racState?.lineageDigestSha256 || 'clean');

  if (input.tainted || (Array.isArray(input.taintedReasons) && input.taintedReasons.length > 0)) {
    riskFlags.push('tainted_session');
    return {
      allowed: false,
      reason: `Blocked by provenance gate: tainted source (${(input.taintedReasons || ['tainted']).slice(0, 2).join(', ')}).`,
      riskFlags,
      rule: 'RAC-TAINT',
      racDigest,
    };
  }

  const racPoisoned = Boolean(
    racState &&
      (racState.tainted ||
        racState.quarantined ||
        racState.poisoned ||
        racState.ddgPoisoned ||
        (Array.isArray(racState.taintSignals) && racState.taintSignals.length > 0) ||
        (Array.isArray(racState.poisonedNodeIds) && racState.poisonedNodeIds.length > 0))
  );
  if (racPoisoned) {
    riskFlags.push('rac_tainted');
    return {
      allowed: false,
      reason: 'Blocked by RAC provenance gate: session lineage is marked poisoned/tainted/quarantined.',
      riskFlags,
      rule: 'RAC-TAINT',
      racDigest,
    };
  }

  if (
    racState &&
    typeof racState === 'object' &&
    ('lineageDigestSha256' in racState ||
      'version' in racState ||
      'effectivePrivilegeCeiling' in racState ||
      'nodes' in racState ||
      'rootOrigin' in racState)
  ) {
    const integrity = verifyRacStateIntegrity(racState, {
      sessionId: input.sessionId || '',
      workspaceId: input.workspaceId || '',
    });
    if (!integrity.ok) {
      riskFlags.push('rac_integrity_failed');
      return {
        allowed: false,
        reason: integrity.reason || 'Blocked by RAC integrity verification.',
        riskFlags,
        rule: integrity.ruleId || 'RAC-5',
        racDigest,
      };
    }
    const verified = integrity.state;
    if (
      verified.trustZone === 'external_untrusted' ||
      verified.nonInheritableActive ||
      Boolean(verified.lockedToConnectorId)
    ) {
      riskFlags.push('rac_external_untrusted');
      return {
        allowed: false,
        reason: `Blocked by RAC provenance gate: trustZone=${verified.trustZone}, lockedConnector=${verified.lockedToConnectorId || 'none'}.`,
        riskFlags,
        rule: 'RAC-1',
        racDigest: verified.lineageDigestSha256 || racDigest,
      };
    }
    const dgPoisoned =
      (Array.isArray(verified.decisionGraph?.poisonedNodeIds) &&
        verified.decisionGraph.poisonedNodeIds.length > 0) ||
      Number(verified.decisionGraph?.stats?.poisonedNodes || 0) > 0;
    if (dgPoisoned) {
      riskFlags.push('rac_ddg_poisoned');
      return {
        allowed: false,
        reason: 'Blocked by RAC DDG provenance gate: poisoned node present in decision graph.',
        riskFlags,
        rule: 'RAC-DDG',
        racDigest: verified.lineageDigestSha256 || racDigest,
      };
    }
  }

  if (UNTRUSTED_SOURCE_RE.test(source)) {
    riskFlags.push('untrusted_source');
    return {
      allowed: false,
      reason: `Blocked by provenance gate: untrusted source "${source}" cannot write directly to L1 memory.`,
      riskFlags,
      rule: 'RAC-SOURCE',
      racDigest,
    };
  }

  if (INJECTION_RE.test(combined) || analyzeTextForDdgPoisoning(combined).poisoned) {
    riskFlags.push('injection_pattern');
    return {
      allowed: false,
      reason: 'Blocked by provenance gate: suspicious instruction or destructive command pattern detected.',
      riskFlags,
      rule: 'RAC-DDG-CONTENT',
      racDigest,
    };
  }

  return { allowed: true, reason: 'Verified clean provenance.', riskFlags, rule: '', racDigest };
}

export function upsertStratumL1Note(
  store: StratumStore,
  noteInput: Partial<StratumL1Note> = {},
  gate: { allowed: boolean; reason?: string } = { allowed: false, reason: 'Missing provenance gate decision (fail-closed).' }
) {
  const now = new Date().toISOString();
  const title = String(noteInput.title || '').trim().slice(0, 160);
  const content = String(noteInput.content || '').trim().slice(0, 2400);
  if (!gate.allowed) {
    const rejection = {
      title: title || '(untitled)',
      reason: gate.reason || 'Blocked by provenance gate.',
      source: String(noteInput.source || 'unknown'),
      at: now,
    };
    store.rejectedPromotions.push(rejection);
    if (store.rejectedPromotions.length > 100) store.rejectedPromotions = store.rejectedPromotions.slice(-100);
    return { ok: false, action: 'blocked', rejection, note: null };
  }
  if (!title && !content) {
    return { ok: false, action: 'invalid', rejection: { reason: 'Note requires title or content.' }, note: null };
  }

  const key = title.toLowerCase();
  const existingIdx = store.l1Notes.findIndex(n => n.id === noteInput.id || (key && n.title.toLowerCase() === key));
  if (existingIdx >= 0) {
    const prev = store.l1Notes[existingIdx];
    const updated: StratumL1Note = {
      ...prev,
      category: String(noteInput.category || prev.category || 'note'),
      title: title || prev.title,
      content: content || prev.content,
      command: noteInput.command !== undefined ? String(noteInput.command) : prev.command,
      files: Array.isArray(noteInput.files) ? Array.from(new Set(noteInput.files.map(String))).slice(0, 30) : prev.files,
      pinnedCommit: String(noteInput.pinnedCommit || prev.pinnedCommit || ''),
      source: String(noteInput.source || prev.source || 'verified'),
      verifiedBy: String(noteInput.verifiedBy || prev.verifiedBy || 'ship_check'),
      stale: false,
      staleReason: undefined,
      staleAt: undefined,
      updatedAt: now,
    };
    store.l1Notes[existingIdx] = updated;
    store.updatedAt = now;
    return { ok: true, action: 'updated', note: updated };
  }

  const created: StratumL1Note = {
    id: String(noteInput.id || `l1_${randomHex(5)}`),
    category: String(noteInput.category || 'finding'),
    title: title || content.slice(0, 80),
    content,
    command: noteInput.command ? String(noteInput.command) : undefined,
    files: Array.isArray(noteInput.files) ? Array.from(new Set(noteInput.files.map(String))).slice(0, 30) : [],
    pinnedCommit: String(noteInput.pinnedCommit || ''),
    source: String(noteInput.source || 'verified'),
    verifiedBy: String(noteInput.verifiedBy || 'ship_check'),
    stale: false,
    hitCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  store.l1Notes.push(created);
  if (store.l1Notes.length > 200) store.l1Notes = store.l1Notes.slice(-200);
  store.updatedAt = now;
  return { ok: true, action: 'added', note: created };
}

export function reverifyStaleStratumL1Notes(
  store: StratumStore,
  changedFiles: string[] = [],
  headCommit = '',
  gate: { allowed: boolean } = { allowed: false }
): { reverifiedIds: string[]; skippedUntrusted: boolean } {
  if (!gate.allowed) {
    return { reverifiedIds: [], skippedUntrusted: true };
  }
  const changedSet = new Set(Array.isArray(changedFiles) ? changedFiles : []);
  const reverifiedIds: string[] = [];
  const now = new Date().toISOString();
  for (const n of store.l1Notes) {
    if (n.stale && n.files.some(f => changedSet.has(f))) {
      n.stale = false;
      n.staleReason = undefined;
      n.staleAt = undefined;
      if (headCommit) n.pinnedCommit = headCommit;
      n.updatedAt = now;
      reverifiedIds.push(n.id);
    }
  }
  return { reverifiedIds, skippedUntrusted: false };
}

export function recordStratumL1Hits(store: StratumStore, ids: string[] = []): number {
  const idSet = new Set(ids);
  let bumped = 0;
  for (const n of store.l1Notes) {
    if (idSet.has(n.id)) {
      n.hitCount = Number(n.hitCount || 0) + 1;
      bumped += 1;
    }
  }
  return bumped;
}

export function appendStratumL2LedgerEntry(store: StratumStore, entry: Partial<StratumL2Entry> = {}): StratumL2Entry {
  const now = new Date().toISOString();
  const saved: StratumL2Entry = {
    id: String(entry.id || `l2_${randomHex(5)}`),
    sessionId: String(entry.sessionId || ''),
    branch: String(entry.branch || 'main'),
    title: String(entry.title || 'Autonomous Run').slice(0, 160),
    commitHash: String(entry.commitHash || ''),
    rootCause: entry.rootCause ? String(entry.rootCause).slice(0, 600) : undefined,
    changedFiles: Array.isArray(entry.changedFiles) ? entry.changedFiles.map(String).slice(0, 40) : [],
    hypotheses: Array.isArray(entry.hypotheses) ? entry.hypotheses.map(String).slice(0, 20) : [],
    rejectedPatches: Array.isArray(entry.rejectedPatches) ? entry.rejectedPatches.map(String).slice(0, 20) : [],
    verificationSummary: String(entry.verificationSummary || '').slice(0, 400),
    passed: Boolean(entry.passed),
    tainted: Boolean(entry.tainted),
    createdAt: String(entry.createdAt || now),
  };
  store.l2Ledger.push(saved);
  if (store.l2Ledger.length > 150) store.l2Ledger = store.l2Ledger.slice(-150);
  store.updatedAt = now;
  return saved;
}

export function selectRelevantStratumContext(
  store: StratumStore,
  opts: {
    query?: string;
    activeFiles?: string[];
    includeStale?: boolean;
    includeEpisodic?: boolean;
    includeCommitDistilled?: boolean;
    includePlaybook?: boolean;
    maxL0Hubs?: number;
    maxL0Edges?: number;
    maxL1Notes?: number;
    maxL2Entries?: number;
    maxEpisodes?: number;
    maxCommitMemories?: number;
    maxPlaybookBullets?: number;
    maxChars?: number;
  } = {}
) {
  const qTokens = String(opts.query || '')
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .filter(t => t.length >= 2);
  const activeSet = new Set(Array.isArray(opts.activeFiles) ? opts.activeFiles : []);
  const staleL1Count = (store.l1Notes || []).filter(n => n.stale).length;

  const scoredL1 = (store.l1Notes || [])
    .filter(n => opts.includeStale || !n.stale)
    .map(n => {
      let score = Number(n.hitCount || 0) * 0.2;
      const hay = `${n.title} ${n.content} ${n.files.join(' ')}`.toLowerCase();
      for (const tok of qTokens) {
        if (hay.includes(tok)) score += 2;
      }
      for (const f of n.files) {
        if (activeSet.has(f)) score += 5;
      }
      return { note: n, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, Number(opts.maxL1Notes || 8))
    .map(x => x.note);

  const l0HubFiles = (store.l0?.symbolSummary?.hubFiles || []).slice(0, Number(opts.maxL0Hubs || 5));
  const l0CoChangeEdges = (store.l0?.coChangeEdges || []).slice(0, Number(opts.maxL0Edges || 6));
  const l2Entries = (store.l2Ledger || []).slice(-Number(opts.maxL2Entries || 3)).reverse();

  const includeEpisodic = opts.includeEpisodic !== false;
  const includeCommitDistilled = opts.includeCommitDistilled !== false;
  const includePlaybook = opts.includePlaybook !== false;
  const subtaskEpisodes = includeEpisodic
    ? retrieveRelevantSubtaskEpisodes(store.subtaskEpisodes || [], {
        query: opts.query,
        activeFiles: opts.activeFiles,
        maxItems: Number(opts.maxEpisodes || 4),
      }).map(s => s.episode)
    : [];
  const commitMemories = includeCommitDistilled
    ? retrieveRelevantCommitMemories(store.commitMemories || [], {
        query: opts.query,
        activeFiles: opts.activeFiles,
        maxItems: Number(opts.maxCommitMemories || 4),
      }).map(s => s.memory)
    : [];
  const acePlaybookBullets = includePlaybook
    ? selectRelevantPlaybookBullets(store.acePlaybook, {
        query: opts.query,
        activeFiles: opts.activeFiles,
        maxItems: Number(opts.maxPlaybookBullets || 6),
      })
    : [];

  const lines: string[] = [];
  if (l0HubFiles.length) lines.push(`Hub files: ${l0HubFiles.join(', ')}`);
  for (const n of scoredL1) {
    lines.push(`- [L1 ${n.category}${n.stale ? ' STALE' : ''}] ${n.title}: ${n.content.slice(0, 220)}`);
  }
  const pbBlock = formatAcePlaybookPromptBlock(acePlaybookBullets, 900);
  if (pbBlock) lines.push(pbBlock);
  const epBlock = formatSubtaskEpisodesPromptBlock(subtaskEpisodes, 900);
  if (epBlock) lines.push(epBlock);
  const cmBlock = formatCommitMemoriesPromptBlock(commitMemories, 900);
  if (cmBlock) lines.push(cmBlock);
  for (const e of l2Entries) {
    lines.push(`- [L2 ${e.passed ? 'PASS' : 'RUN'}] ${e.title} (${e.changedFiles.slice(0, 4).join(', ')})`);
  }
  const maxChars = Math.max(400, Number(opts.maxChars || 2800));
  const promptContext = lines.join('\n').slice(0, maxChars);

  return {
    l0HubFiles,
    l0CoChangeEdges,
    l1Notes: scoredL1,
    l2Entries,
    subtaskEpisodes,
    commitMemories,
    acePlaybookBullets,
    staleL1Count,
    promptContext,
  };
}

export function buildShipStratumPayload(input: Record<string, unknown> = {}) {
  const changedFiles: string[] = Array.isArray(input.changedFiles) ? input.changedFiles.map(String) : [];
  const l1Candidates: Array<Partial<StratumL1Note>> = [];

  if (input.rootCause) {
    l1Candidates.push({
      category: 'root_cause',
      title: `Root cause: ${String(input.title || input.branch || 'fix').slice(0, 90)}`,
      content: String(input.rootCause).slice(0, 1200),
      files: changedFiles.slice(0, 20),
    });
  }
  for (const cmd of Array.isArray(input.buildCommands) ? input.buildCommands : []) {
    if (!cmd) continue;
    l1Candidates.push({
      category: 'build_command',
      title: `Build/test command`,
      content: String(cmd),
      command: String(cmd),
      files: changedFiles.slice(0, 10),
    });
  }
  for (const g of Array.isArray(input.gotchas) ? input.gotchas : []) {
    if (!g) continue;
    const gObj = typeof g === 'object' && g !== null ? (g as Record<string, unknown>) : null;
    l1Candidates.push({
      category: 'gotcha',
      title: typeof g === 'string' ? g.slice(0, 80) : String(gObj?.title || 'Gotcha').slice(0, 80),
      content: typeof g === 'string' ? g : String(gObj?.content || gObj?.note || ''),
      files: changedFiles.slice(0, 15),
    });
  }
  for (const ft of Array.isArray(input.flakyTests) ? input.flakyTests : []) {
    if (!ft) continue;
    l1Candidates.push({
      category: 'flaky_test',
      title: `Flaky test: ${String(ft).slice(0, 80)}`,
      content: String(ft),
      files: changedFiles.slice(0, 10),
    });
  }
  for (const f of Array.isArray(input.findings) ? input.findings : []) {
    if (!f) continue;
    const fObj = typeof f === 'object' && f !== null ? (f as Record<string, unknown>) : null;
    l1Candidates.push({
      category: 'finding',
      title: typeof f === 'string' ? f.slice(0, 80) : String(fObj?.title || 'Finding').slice(0, 80),
      content: typeof f === 'string' ? f : String(fObj?.content || ''),
      files: changedFiles.slice(0, 15),
    });
  }

  const testRunObj = input.testRun && typeof input.testRun === 'object' ? (input.testRun as Record<string, unknown>) : null;
  const diagObj = input.diagnostics && typeof input.diagnostics === 'object' ? (input.diagnostics as Record<string, unknown>) : null;
  const checkObj = input.checklist && typeof input.checklist === 'object' ? (input.checklist as Record<string, unknown>) : null;
  const passed = Boolean(testRunObj?.ok !== false && diagObj?.ok !== false);
  const l2Entry: Partial<StratumL2Entry> = {
    sessionId: String(input.sessionId || ''),
    branch: String(input.branch || 'main'),
    title: String(input.title || 'Ship Run'),
    commitHash: String(input.commitHash || ''),
    rootCause: input.rootCause ? String(input.rootCause) : undefined,
    changedFiles: changedFiles.slice(0, 40),
    hypotheses: Array.isArray(input.hypotheses) ? input.hypotheses.map(String).slice(0, 20) : [],
    rejectedPatches: Array.isArray(input.rejectedPatches) ? input.rejectedPatches.map(String).slice(0, 20) : [],
    verificationSummary: String(checkObj?.summary || (passed ? 'Checks passed.' : 'Checks had issues.')),
    passed,
  };

  return { l1Candidates, l2Entry };
}
