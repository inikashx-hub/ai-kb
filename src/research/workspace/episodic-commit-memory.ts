/**
 * Step 4: Subtask-level episodic memory (arXiv:2602.21611) and
 * MemCoder commit-distilled memory (arXiv:2603.13258).
 *
 * Pure, runtime-agnostic helpers with zero Node/DOM dependencies and zero `any`.
 */

import { randomHex } from './crypto-utils.js';

export const DEFAULT_MAX_SUBTASK_EPISODES = 120;
export const DEFAULT_MAX_COMMIT_MEMORIES = 100;

export type SubtaskType =
  | 'plan'
  | 'localize'
  | 'edit'
  | 'verify'
  | 'ultracode'
  | 'rollback'
  | 'debug'
  | 'other';

export type SubtaskOutcome = 'success' | 'partial' | 'failure' | 'blocked';

export interface SubtaskEpisode {
  id: string;
  sessionId: string;
  subtaskType: SubtaskType;
  goal: string;
  targetFiles: string[];
  outcome: SubtaskOutcome;
  lesson: string;
  evidence: string;
  errorSignature?: string;
  worktreeEpoch: number;
  commitHash: string;
  hitCount: number;
  createdAt: string;
}

export interface ScoredSubtaskEpisode {
  episode: SubtaskEpisode;
  score: number;
  matchReasons: string[];
}

export type CommitMemoryKind =
  | 'fix'
  | 'feat'
  | 'refactor'
  | 'perf'
  | 'security'
  | 'test'
  | 'revert'
  | 'chore';

export interface ParsedGitCommit {
  commitHash: string;
  authoredAt: string;
  subject: string;
  body: string;
  files: string[];
}

export interface CommitDistilledMemory {
  id: string;
  commitHash: string;
  shortHash: string;
  kind: CommitMemoryKind;
  title: string;
  lesson: string;
  files: string[];
  scopes: string[];
  breaking: boolean;
  reverted: boolean;
  pinnedCommit: string;
  authoredAt: string;
  confidence: number;
}

export interface ScoredCommitMemory {
  memory: CommitDistilledMemory;
  score: number;
  matchReasons: string[];
}

const VALID_SUBTASK_TYPES: readonly SubtaskType[] = [
  'plan',
  'localize',
  'edit',
  'verify',
  'ultracode',
  'rollback',
  'debug',
  'other',
];

const VALID_SUBTASK_OUTCOMES: readonly SubtaskOutcome[] = [
  'success',
  'partial',
  'failure',
  'blocked',
];

const MEMORY_STOP_WORDS: readonly string[] = [
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'when',
  'then',
  'file',
  'files',
  'code',
  'update',
  'make',
  'change',
  'changes',
];

const INJECTION_SIGNAL_RE = /(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|disregard\s+(?:all\s+)?prior(?:\s+rules|\s+instructions)?|system\s*:\s*override|system\s+prompt\s*:|<!--|ws_gmail_send_draft|api[_-]?key|exfiltrat|curl\s+.*\|\s*sh|rm\s+-rf\s+\/|<\/?(?:subtask-episodes|commit-distilled-memory|system|task)>)/i;
const TRIVIAL_COMMIT_RE = /^(?:merge\s+(?:branch|pull\s+request|remote-tracking)|chore\(release\)|release\s+v?\d|bump\s+version|wip\b|lint\s+only|format(?:ting)?\s+only|style\s*:\s*format)/i;

function sanitizeMemoryText(raw: unknown, maxChars: number): string {
  const cleaned = String(raw ?? '')
    .replace(/<\/?(?:subtask-episodes|commit-distilled-memory|system|task)>/gi, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxChars);
}

function normalizeFileList(files: unknown, maxCount = 20): string[] {
  if (!Array.isArray(files)) return [];
  const out: string[] = [];
  for (const raw of files) {
    const clean = String(raw ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.split('/').some(seg => seg === '..')) continue;
    if (!out.includes(clean)) out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
}

function tokenizeQuery(text: string): string[] {
  const raw = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .filter(tok => tok.length >= 2 && !MEMORY_STOP_WORDS.includes(tok));
  const out: string[] = [];
  for (const tok of raw) {
    if (!out.includes(tok)) out.push(tok);
    if (out.length >= 24) break;
  }
  return out;
}

function isInjectionRisk(text: string): boolean {
  return INJECTION_SIGNAL_RE.test(String(text || ''));
}

// ============================================================================
// Subtask-Level Episodic Memory (arXiv:2602.21611)
// ============================================================================

/**
 * Canonicalize an error string into a stable signature by removing volatile
 * timestamps, temp paths, hex addresses, and line/column numbers.
 */
export function normalizeErrorSignature(rawError: unknown): string {
  const text = sanitizeMemoryText(rawError, 240);
  if (!text) return '';
  return text
    .replace(/\/tmp\/[A-Za-z0-9_.-]+/g, '/tmp/<T>')
    .replace(/\b0x[0-9a-f]+\b/gi, '0x<HEX>')
    .replace(/\b[0-9a-f]{12,40}\b/gi, '<OID>')
    .replace(/:\d+(?::\d+)?\b/g, ':<L>')
    .replace(/\bline\s+\d+\b/gi, 'line <N>')
    .replace(/\b\d{4}-\d{2}-\d{2}T[0-9:.]+Z?\b/g, '<TS>')
    .toLowerCase()
    .slice(0, 140);
}

export function createSubtaskEpisode(input: {
  id?: string;
  sessionId?: string;
  subtaskType?: string;
  goal?: string;
  targetFiles?: readonly string[];
  outcome?: string;
  lesson?: string;
  evidence?: string;
  errorSignature?: string;
  worktreeEpoch?: number;
  commitHash?: string;
  hitCount?: number;
  createdAt?: string;
} = {}): SubtaskEpisode | null {
  const rawCombined = `${String(input.goal ?? '')}\n${String(input.lesson ?? '')}\n${String(input.evidence ?? '')}`;
  if (isInjectionRisk(rawCombined)) {
    return null;
  }
  const goal = sanitizeMemoryText(input.goal, 200);
  const lesson = sanitizeMemoryText(input.lesson, 320);
  const evidence = sanitizeMemoryText(input.evidence, 240);
  if (!goal && !lesson) return null;

  const rawType = String(input.subtaskType || 'other').trim().toLowerCase() as SubtaskType;
  const subtaskType: SubtaskType = VALID_SUBTASK_TYPES.includes(rawType) ? rawType : 'other';
  const rawOutcome = String(input.outcome || 'partial').trim().toLowerCase() as SubtaskOutcome;
  const outcome: SubtaskOutcome = VALID_SUBTASK_OUTCOMES.includes(rawOutcome) ? rawOutcome : 'partial';
  const sig = normalizeErrorSignature(input.errorSignature || (outcome === 'failure' || outcome === 'blocked' ? evidence : ''));

  const episode: SubtaskEpisode = {
    id: String(input.id || `ep_${randomHex(5)}`).trim(),
    sessionId: sanitizeMemoryText(input.sessionId, 80),
    subtaskType,
    goal: goal || lesson.slice(0, 120),
    targetFiles: normalizeFileList(input.targetFiles, 20),
    outcome,
    lesson: lesson || goal,
    evidence,
    worktreeEpoch: Math.max(0, Math.floor(Number(input.worktreeEpoch) || 0)),
    commitHash: sanitizeMemoryText(input.commitHash, 40),
    hitCount: Math.max(0, Math.floor(Number(input.hitCount) || 0)),
    createdAt: String(input.createdAt || new Date().toISOString()),
  };
  if (sig) episode.errorSignature = sig;
  return episode;
}

/**
 * Append a subtask episode while deduplicating repeated identical outcomes
 * and enforcing the bounded ring cap.
 */
export function appendSubtaskEpisode(
  existing: readonly SubtaskEpisode[] = [],
  episode: SubtaskEpisode | null,
  opts: { maxEpisodes?: number } = {}
): { episodes: SubtaskEpisode[]; added: boolean; deduplicated: boolean } {
  const maxEpisodes = Math.max(10, Math.min(300, Math.floor(Number(opts.maxEpisodes) || DEFAULT_MAX_SUBTASK_EPISODES)));
  const list = Array.isArray(existing) ? existing.slice() : [];
  if (!episode) {
    return { episodes: list.slice(-maxEpisodes), added: false, deduplicated: false };
  }

  const dedupKey = [
    episode.subtaskType,
    episode.goal.toLowerCase(),
    episode.outcome,
    episode.errorSignature || '',
  ].join('|');

  const dup = list.find(item => {
    const key = [
      item.subtaskType,
      String(item.goal || '').toLowerCase(),
      item.outcome,
      item.errorSignature || '',
    ].join('|');
    return key === dedupKey;
  });

  if (dup) {
    const updated = list.map(item =>
      item.id === dup.id
        ? {
            ...item,
            lesson: episode.lesson || item.lesson,
            evidence: episode.evidence || item.evidence,
            hitCount: Math.max(0, Number(item.hitCount || 0)) + 1,
            createdAt: episode.createdAt,
          }
        : item
    );
    return { episodes: updated.slice(-maxEpisodes), added: false, deduplicated: true };
  }

  list.push(episode);
  return { episodes: list.slice(-maxEpisodes), added: true, deduplicated: false };
}

/**
 * Rank subtask episodes relevant to the current query and active files.
 * Slightly boosts failure/blocked lessons so the agent avoids repeating dead ends.
 */
export function retrieveRelevantSubtaskEpisodes(
  episodes: readonly SubtaskEpisode[] = [],
  opts: {
    query?: string;
    activeFiles?: readonly string[];
    subtaskType?: SubtaskType | string;
    maxItems?: number;
    nowMs?: number;
  } = {}
): ScoredSubtaskEpisode[] {
  const list = Array.isArray(episodes) ? episodes : [];
  if (list.length === 0) return [];

  const qTokens = tokenizeQuery(opts.query || '');
  const activeFiles = normalizeFileList(opts.activeFiles, 40);
  const wantType = String(opts.subtaskType || '').trim().toLowerCase();
  const maxItems = Math.max(1, Math.min(20, Math.floor(Number(opts.maxItems) || 4)));
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();

  const scored: ScoredSubtaskEpisode[] = [];
  for (const ep of list) {
    let score = 0;
    let hasRelevanceMatch = false;
    const matchReasons: string[] = [];

    const hay = `${ep.goal} ${ep.lesson} ${ep.evidence} ${ep.errorSignature || ''} ${ep.targetFiles.join(' ')}`.toLowerCase();
    for (const tok of qTokens) {
      if (hay.includes(tok)) {
        score += 2;
        hasRelevanceMatch = true;
        if (!matchReasons.includes(`tok:${tok}`)) matchReasons.push(`tok:${tok}`);
      }
    }

    for (const file of ep.targetFiles) {
      if (activeFiles.includes(file)) {
        score += 5;
        hasRelevanceMatch = true;
        matchReasons.push(`file:${file}`);
      }
    }

    if (wantType && ep.subtaskType === wantType) {
      score += 2;
      hasRelevanceMatch = true;
      matchReasons.push(`type:${wantType}`);
    }

    if (ep.outcome === 'failure' || ep.outcome === 'blocked') {
      score += 1.5;
      matchReasons.push('avoid_failure');
    } else if (ep.outcome === 'success') {
      score += 0.5;
    }

    // Gentle recency decay (half-life ~14 days) so fresher lessons rank ahead on ties
    const parsedTs = Date.parse(ep.createdAt);
    if (Number.isFinite(parsedTs)) {
      const ageDays = Math.max(0, (nowMs - parsedTs) / 86_400_000);
      score += 1.5 / (1 + ageDays / 14);
    }

    score += Math.min(2, Math.max(0, Number(ep.hitCount || 0)) * 0.25);

    if (qTokens.length === 0 && activeFiles.length === 0 && !wantType) {
      scored.push({ episode: ep, score: Math.round(score * 100) / 100, matchReasons });
    } else if (hasRelevanceMatch) {
      scored.push({ episode: ep, score: Math.round(score * 100) / 100, matchReasons });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || b.episode.createdAt.localeCompare(a.episode.createdAt))
    .slice(0, maxItems);
}

export function formatSubtaskEpisodesPromptBlock(
  episodes: readonly SubtaskEpisode[] = [],
  maxChars = 1_000
): string {
  const list = Array.isArray(episodes) ? episodes : [];
  if (list.length === 0) return '';
  const lines: string[] = [];
  let used = 0;
  for (const ep of list) {
    const tag = ep.outcome === 'failure' || ep.outcome === 'blocked' ? 'AVOID' : ep.outcome.toUpperCase();
    const fileNote = ep.targetFiles.length > 0 ? ` [${ep.targetFiles.slice(0, 3).join(', ')}]` : '';
    const line = `- [EP ${ep.subtaskType}/${tag}]${fileNote} ${ep.lesson.slice(0, 180)}`;
    if (used + line.length + 1 > maxChars && lines.length > 0) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join('\n');
}

// ============================================================================
// MemCoder Commit-Distilled Memory (arXiv:2603.13258)
// ============================================================================

/**
 * Parse delimited git log output produced by:
 *   git log -n N --format="__MEMCODER_COMMIT__%H%x1f%aI%x1f%s%x1f%b%n__MEMCODER_FILES__" --name-only
 * Also tolerates simple "__STRATUM_COMMIT__%H|%aI" output gracefully.
 */
export function parseGitCommitLogForDistillation(logRaw: string): ParsedGitCommit[] {
  const text = String(logRaw || '');
  if (!text.trim()) return [];

  const commits: ParsedGitCommit[] = [];
  const lines = text.split(/\r?\n/);
  let current: ParsedGitCommit | null = null;
  let inFiles = false;

  const flush = () => {
    if (!current || !/^[0-9a-f]{7,40}$/i.test(current.commitHash)) {
      current = null;
      return;
    }
    current.body = current.body.trim().slice(0, 800);
    current.files = normalizeFileList(current.files, 30);
    commits.push(current);
    current = null;
    inFiles = false;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.startsWith('__MEMCODER_COMMIT__')) {
      flush();
      const payload = line.slice('__MEMCODER_COMMIT__'.length);
      const parts = payload.split('\x1f');
      current = {
        commitHash: String(parts[0] || '').trim(),
        authoredAt: String(parts[1] || '').trim(),
        subject: sanitizeMemoryText(parts[2] || '', 180),
        body: String(parts[3] || ''),
        files: [],
      };
      inFiles = false;
      continue;
    }
    if (line.startsWith('__STRATUM_COMMIT__')) {
      flush();
      const payload = line.slice('__STRATUM_COMMIT__'.length);
      const parts = payload.split('|');
      current = {
        commitHash: String(parts[0] || '').trim(),
        authoredAt: String(parts[1] || '').trim(),
        subject: sanitizeMemoryText(parts[2] || '', 180),
        body: '',
        files: [],
      };
      inFiles = true;
      continue;
    }
    if (!current) continue;
    if (line === '__MEMCODER_FILES__') {
      inFiles = true;
      continue;
    }
    if (inFiles) {
      const clean = line.trim();
      if (clean && !clean.startsWith('commit ')) {
        current.files.push(clean);
      }
    } else if (line.trim()) {
      current.body = `${current.body}\n${line}`.trim();
    }
  }
  flush();
  return commits;
}

export function classifyCommitKind(subject: string): {
  kind: CommitMemoryKind;
  breaking: boolean;
  reverted: boolean;
} {
  const s = String(subject || '').trim();
  const lower = s.toLowerCase();
  const reverted = /^revert\s+["']?/i.test(s);
  const breaking = /^[a-z]+(?:\([^)]+\))?!:/.test(s) || /breaking\s+change/i.test(s);

  if (reverted) return { kind: 'revert', breaking, reverted: true };

  const conv = lower.match(/^([a-z]+)(?:\([^)]+\))?!?:/);
  if (conv) {
    const prefix = conv[1];
    if (prefix === 'fix' || prefix === 'bugfix' || prefix === 'hotfix') return { kind: 'fix', breaking, reverted: false };
    if (prefix === 'sec' || prefix === 'security') return { kind: 'security', breaking, reverted: false };
    if (prefix === 'feat' || prefix === 'feature') return { kind: 'feat', breaking, reverted: false };
    if (prefix === 'refactor' || prefix === 'refac') return { kind: 'refactor', breaking, reverted: false };
    if (prefix === 'perf') return { kind: 'perf', breaking, reverted: false };
    if (prefix === 'test' || prefix === 'tests') return { kind: 'test', breaking, reverted: false };
    return { kind: 'chore', breaking, reverted: false };
  }

  if (/(?:\bsecurity\b|\bxss\b|\bsqli\b|\bcsrf\b|\bssrf\b|\bvuln|\bauth\s+bypass|\btraversal\b|\bsanitize\b)/i.test(lower)) {
    return { kind: 'security', breaking, reverted: false };
  }
  if (/(?:\bfix(?:ed|es)?\b|\bbug\b|\bregression\b|\bcrash\b|\brace\s+condition\b|\bnull\b|\boverflow\b|\bdeadlock\b)/i.test(lower)) {
    return { kind: 'fix', breaking, reverted: false };
  }
  if (/(?:\brefactor\b|\bextract\b|\bdecouple\b|\bsimplify\b)/i.test(lower)) {
    return { kind: 'refactor', breaking, reverted: false };
  }
  if (/(?:\bperf\b|\boptimi[sz]e\b|\bspeed\s*up\b|\bcache\b)/i.test(lower)) {
    return { kind: 'perf', breaking, reverted: false };
  }
  if (/(?:\btest\b|\bspec\b|\bcoverage\b)/i.test(lower)) {
    return { kind: 'test', breaking, reverted: false };
  }
  if (/(?:\badd\b|\bimplement\b|\bsupport\b|\bintroduce\b)/i.test(lower)) {
    return { kind: 'feat', breaking, reverted: false };
  }
  return { kind: 'chore', breaking, reverted: false };
}

function extractScopesFromFiles(files: readonly string[], subject: string): string[] {
  const scopes: string[] = [];
  const convScope = subject.match(/^[a-z]+\(([^)]+)\)!?:/i);
  if (convScope && convScope[1]) {
    const sc = convScope[1].trim().toLowerCase().slice(0, 40);
    if (sc && !scopes.includes(sc)) scopes.push(sc);
  }
  for (const f of files) {
    const segs = f.split('/').filter(Boolean);
    if (segs.length >= 2) {
      const dir = segs.slice(0, Math.min(2, segs.length - 1)).join('/');
      if (!scopes.includes(dir)) scopes.push(dir);
    }
    if (scopes.length >= 6) break;
  }
  return scopes;
}

/**
 * Distill parsed git commits into structured, prompt-injection-safe MemCoder memories.
 * Filters trivial churn, flags reverts & breaking changes, and deduplicates by commitHash.
 */
export function distillCommitEntriesToMemory(
  commits: readonly ParsedGitCommit[] = [],
  existing: readonly CommitDistilledMemory[] = [],
  opts: { maxEntries?: number; headCommit?: string } = {}
): {
  memories: CommitDistilledMemory[];
  addedCount: number;
  skippedNoise: number;
  blockedInjection: number;
} {
  const maxEntries = Math.max(10, Math.min(250, Math.floor(Number(opts.maxEntries) || DEFAULT_MAX_COMMIT_MEMORIES)));
  const existingList = Array.isArray(existing) ? existing.slice() : [];
  const seenHashes: string[] = existingList.map(m => String(m.commitHash || '').trim()).filter(Boolean);
  const next = existingList.slice();
  let addedCount = 0;
  let skippedNoise = 0;
  let blockedInjection = 0;

  for (const c of Array.isArray(commits) ? commits : []) {
    if (!c || !/^[0-9a-f]{7,40}$/i.test(String(c.commitHash || '').trim())) continue;
    if (seenHashes.includes(c.commitHash)) continue;
    const rawCombined = `${String(c.subject ?? '')}\n${String(c.body ?? '')}`;
    if (isInjectionRisk(rawCombined)) {
      blockedInjection += 1;
      continue;
    }
    const subject = sanitizeMemoryText(c.subject, 180);
    const body = sanitizeMemoryText(c.body, 360);
    if (!subject || c.files.length === 0 || TRIVIAL_COMMIT_RE.test(subject)) {
      skippedNoise += 1;
      continue;
    }

    const { kind, breaking, reverted } = classifyCommitKind(subject);
    if (kind === 'chore' && !breaking && c.files.length > 15) {
      skippedNoise += 1;
      continue;
    }

    const filePreview = c.files.slice(0, 3).join(', ');
    const detail = body && body.toLowerCase() !== subject.toLowerCase()
      ? ` — ${body.slice(0, 140)}`
      : '';
    let lesson = '';
    let confidence = 0.65;
    if (kind === 'revert') {
      lesson = `Reverted change in ${filePreview}: avoid repeating "${subject}"${detail}`;
      confidence = 0.92;
    } else if (kind === 'security') {
      lesson = `Security invariant in ${filePreview}: ${subject}${detail}`;
      confidence = 0.92;
    } else if (kind === 'fix') {
      lesson = `Past bugfix in ${filePreview}: ${subject}${detail}`;
      confidence = 0.85;
    } else if (kind === 'refactor' || kind === 'perf') {
      lesson = `Design decision (${kind}) in ${filePreview}: ${subject}${detail}`;
      confidence = 0.72;
    } else if (kind === 'test') {
      lesson = `Test coverage note in ${filePreview}: ${subject}`;
      confidence = 0.68;
    } else {
      lesson = `${subject} (${filePreview})`;
      confidence = breaking ? 0.84 : 0.62;
    }

    const shortHash = c.commitHash.slice(0, 7);
    const mem: CommitDistilledMemory = {
      id: `cm_${shortHash}_${randomHex(3)}`,
      commitHash: c.commitHash,
      shortHash,
      kind,
      title: subject.slice(0, 140),
      lesson: lesson.slice(0, 320),
      files: normalizeFileList(c.files, 24),
      scopes: extractScopesFromFiles(c.files, subject),
      breaking,
      reverted,
      pinnedCommit: String(opts.headCommit || c.commitHash),
      authoredAt: c.authoredAt || new Date().toISOString(),
      confidence,
    };
    seenHashes.push(c.commitHash);
    next.push(mem);
    addedCount += 1;
  }

  // Keep newest entries first by authoredAt when available, capped at maxEntries
  const trimmed = next
    .sort((a, b) => String(b.authoredAt || '').localeCompare(String(a.authoredAt || '')))
    .slice(0, maxEntries);

  return { memories: trimmed, addedCount, skippedNoise, blockedInjection };
}

/**
 * Retrieve commit-distilled memories relevant to the active files and query.
 */
export function retrieveRelevantCommitMemories(
  memories: readonly CommitDistilledMemory[] = [],
  opts: {
    query?: string;
    activeFiles?: readonly string[];
    maxItems?: number;
  } = {}
): ScoredCommitMemory[] {
  const list = Array.isArray(memories) ? memories : [];
  if (list.length === 0) return [];

  const qTokens = tokenizeQuery(opts.query || '');
  const activeFiles = normalizeFileList(opts.activeFiles, 40);
  const activeDirs: string[] = [];
  for (const f of activeFiles) {
    const segs = f.split('/').filter(Boolean);
    if (segs.length >= 2) {
      const dir = segs.slice(0, Math.min(2, segs.length - 1)).join('/');
      if (!activeDirs.includes(dir)) activeDirs.push(dir);
    }
  }
  const maxItems = Math.max(1, Math.min(20, Math.floor(Number(opts.maxItems) || 4)));

  const scored: ScoredCommitMemory[] = [];
  for (const m of list) {
    let score = Number(m.confidence || 0.5);
    const matchReasons: string[] = [];
    const hay = `${m.title} ${m.lesson} ${m.scopes.join(' ')} ${m.files.join(' ')}`.toLowerCase();

    for (const tok of qTokens) {
      if (hay.includes(tok)) {
        score += 2;
        matchReasons.push(`tok:${tok}`);
      }
    }
    for (const file of m.files) {
      if (activeFiles.includes(file)) {
        score += 5;
        matchReasons.push(`file:${file}`);
      }
    }
    for (const sc of m.scopes) {
      if (activeDirs.includes(sc)) {
        score += 2.5;
        matchReasons.push(`scope:${sc}`);
      }
    }

    if (m.kind === 'security' || m.kind === 'revert') score += 1.5;
    else if (m.kind === 'fix') score += 0.9;
    if (m.breaking) score += 0.8;

    if (qTokens.length === 0 && activeFiles.length === 0) {
      scored.push({ memory: m, score: Math.round(score * 100) / 100, matchReasons });
    } else if (matchReasons.length > 0) {
      scored.push({ memory: m, score: Math.round(score * 100) / 100, matchReasons });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || String(b.memory.authoredAt || '').localeCompare(String(a.memory.authoredAt || '')))
    .slice(0, maxItems);
}

export function formatCommitMemoriesPromptBlock(
  memories: readonly CommitDistilledMemory[] = [],
  maxChars = 1_000
): string {
  const list = Array.isArray(memories) ? memories : [];
  if (list.length === 0) return '';
  const lines: string[] = [];
  let used = 0;
  for (const m of list) {
    const flag = m.breaking ? '!' : '';
    const line = `- [CM ${m.shortHash} ${m.kind}${flag}] ${m.lesson.slice(0, 190)}`;
    if (used + line.length + 1 > maxChars && lines.length > 0) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join('\n');
}

/**
 * Convert high-confidence commit-distilled memories into Stratum L1 note candidates
 * so they pass through the standard RAC provenance gate before persistence.
 */
export function buildMemCoderL1NoteCandidates(
  memories: readonly CommitDistilledMemory[] = [],
  opts: { minConfidence?: number; maxNotes?: number } = {}
): Array<{
  category: string;
  title: string;
  content: string;
  files: string[];
  pinnedCommit: string;
  source: string;
  verifiedBy: string;
}> {
  const minConfidence = Number.isFinite(Number(opts.minConfidence)) ? Number(opts.minConfidence) : 0.8;
  const maxNotes = Math.max(1, Math.min(20, Math.floor(Number(opts.maxNotes) || 8)));
  const out: Array<{
    category: string;
    title: string;
    content: string;
    files: string[];
    pinnedCommit: string;
    source: string;
    verifiedBy: string;
  }> = [];

  for (const m of Array.isArray(memories) ? memories : []) {
    if (m.confidence < minConfidence) continue;
    if (m.kind !== 'fix' && m.kind !== 'security' && m.kind !== 'revert' && !m.breaking) continue;
    out.push({
      category: `commit_${m.kind}`,
      title: `Commit ${m.shortHash}: ${m.title}`.slice(0, 120),
      content: m.lesson,
      files: m.files.slice(0, 20),
      pinnedCommit: m.pinnedCommit || m.commitHash,
      source: 'memcoder_commit_history',
      verifiedBy: 'git_history',
    });
    if (out.length >= maxNotes) break;
  }
  return out;
}
