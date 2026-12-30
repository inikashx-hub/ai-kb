/**
 * Step 5: ACE Playbook Deltas (arXiv:2510.04618).
 *
 * Agentic Context Engineering maintains a structured playbook of atomic, ID-keyed
 * engineering heuristics updated strictly via incremental deltas (add, helpful,
 * harmful, refine, deprecate) to prevent context collapse and brevity bias.
 *
 * Pure, runtime-agnostic helpers with zero Node/DOM deps and zero `any`.
 */

import { randomHex } from './crypto-utils.js';

const DEFAULT_MAX_PLAYBOOK_BULLETS = 80;
const DEFAULT_MAX_PLAYBOOK_HISTORY = 100;

export type PlaybookSection =
  | 'strategy'
  | 'pitfall'
  | 'invariant'
  | 'verification'
  | 'localization';

export interface PlaybookBullet {
  id: string;
  section: PlaybookSection;
  text: string;
  helpfulCount: number;
  harmfulCount: number;
  scopes: string[];
  source: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type PlaybookDeltaOp =
  | { op: 'add'; section: PlaybookSection; text: string; scopes?: readonly string[]; source?: string }
  | { op: 'helpful'; id: string }
  | { op: 'harmful'; id: string }
  | { op: 'refine'; id: string; text: string; scopes?: readonly string[] }
  | { op: 'deprecate'; id: string; reason?: string };

export interface PlaybookDeltaRecord {
  op: string;
  targetId: string;
  summary: string;
  at: string;
}

export interface AcePlaybookState {
  version: 1;
  bullets: PlaybookBullet[];
  deltaHistory: PlaybookDeltaRecord[];
  updatedAt: string;
}

const VALID_SECTIONS: readonly PlaybookSection[] = [
  'strategy',
  'pitfall',
  'invariant',
  'verification',
  'localization',
];

const STOP_WORDS: readonly string[] = [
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
  'before',
  'after',
  'always',
  'never',
  'must',
  'should',
];

const INJECTION_RE = /(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|disregard\s+(?:all\s+)?prior(?:\s+rules|\s+instructions)?|system\s*:\s*override|system\s+prompt\s*:|<!--|ws_gmail_send_draft|api[_-]?key|exfiltrat|curl\s+.*\|\s*sh|rm\s+-rf\s+\/|<\/?(?:ace-playbook|system|task)>)/i;

function sanitizeText(raw: unknown, maxChars = 260): string {
  return String(raw ?? '')
    .replace(/<\/?(?:ace-playbook|system|task)>/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

function normalizeScopes(raw: unknown, maxCount = 8): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const clean = String(item ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    if (!clean || clean.split('/').some(seg => seg === '..')) continue;
    if (!out.includes(clean)) out.push(clean.slice(0, 60));
    if (out.length >= maxCount) break;
  }
  return out;
}

function tokenize(text: string): string[] {
  const raw = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .filter(tok => tok.length >= 2 && !STOP_WORDS.includes(tok));
  const out: string[] = [];
  for (const tok of raw) {
    if (!out.includes(tok)) out.push(tok);
    if (out.length >= 32) break;
  }
  return out;
}

function computeJaccard(tokensA: readonly string[], tokensB: readonly string[]): number {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  let intersect = 0;
  for (const t of tokensA) {
    if (tokensB.includes(t)) intersect += 1;
  }
  const union = tokensA.length + tokensB.length - intersect;
  return union > 0 ? intersect / union : 0;
}

export function createEmptyAcePlaybook(): AcePlaybookState {
  return {
    version: 1,
    bullets: [],
    deltaHistory: [],
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeAcePlaybook(raw: unknown): AcePlaybookState {
  const base = createEmptyAcePlaybook();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  const rawBullets = Array.isArray(obj.bullets) ? obj.bullets : [];
  const bullets: PlaybookBullet[] = [];
  for (const b of rawBullets) {
    if (!b || typeof b !== 'object') continue;
    const rec = b as Record<string, unknown>;
    const rawText = String(rec.text ?? '');
    if (INJECTION_RE.test(rawText)) continue;
    const text = sanitizeText(rawText, 260);
    const id = sanitizeText(rec.id, 40);
    if (!id || !text) continue;
    const rawSec = String(rec.section || 'strategy').toLowerCase() as PlaybookSection;
    bullets.push({
      id,
      section: VALID_SECTIONS.includes(rawSec) ? rawSec : 'strategy',
      text,
      helpfulCount: Math.max(0, Math.floor(Number(rec.helpfulCount) || 0)),
      harmfulCount: Math.max(0, Math.floor(Number(rec.harmfulCount) || 0)),
      scopes: normalizeScopes(rec.scopes),
      source: sanitizeText(rec.source || 'agent', 48),
      active: rec.active !== false,
      createdAt: String(rec.createdAt || base.updatedAt),
      updatedAt: String(rec.updatedAt || base.updatedAt),
    });
  }
  const rawHist = Array.isArray(obj.deltaHistory) ? obj.deltaHistory : [];
  const deltaHistory: PlaybookDeltaRecord[] = rawHist
    .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
    .slice(-DEFAULT_MAX_PLAYBOOK_HISTORY)
    .map(h => ({
      op: sanitizeText(h.op, 24),
      targetId: sanitizeText(h.targetId, 40),
      summary: sanitizeText(h.summary, 160),
      at: String(h.at || base.updatedAt),
    }));

  return {
    version: 1,
    bullets: bullets.slice(-DEFAULT_MAX_PLAYBOOK_BULLETS),
    deltaHistory,
    updatedAt: String(obj.updatedAt || base.updatedAt),
  };
}

/**
 * Apply incremental atomic deltas to an ACE playbook without rewriting existing bullets.
 * Deduplicates near-identical additions by boosting `helpfulCount`, blocks injection attempts,
 * and auto-deprecates consistently harmful bullets.
 */
export function applyAcePlaybookDeltas(
  state: AcePlaybookState | null | undefined,
  deltas: readonly PlaybookDeltaOp[] = [],
  opts: {
    maxBullets?: number;
    maxHistory?: number;
    dedupThreshold?: number;
    nowIso?: string;
  } = {}
): {
  state: AcePlaybookState;
  addedIds: string[];
  deduplicatedIds: string[];
  updatedIds: string[];
  deprecatedIds: string[];
  blockedCount: number;
} {
  const cur = normalizeAcePlaybook(state);
  const maxBullets = Math.max(10, Math.min(200, Math.floor(Number(opts.maxBullets) || DEFAULT_MAX_PLAYBOOK_BULLETS)));
  const maxHistory = Math.max(10, Math.min(300, Math.floor(Number(opts.maxHistory) || DEFAULT_MAX_PLAYBOOK_HISTORY)));
  const rawThreshold = Number(opts.dedupThreshold);
  const dedupThreshold = Number.isFinite(rawThreshold) ? Math.max(0.05, Math.min(1, rawThreshold)) : 0.72;
  const nowIso = String(opts.nowIso || new Date().toISOString());

  const bullets = cur.bullets.map(b => ({ ...b, scopes: b.scopes.slice() }));
  const history = cur.deltaHistory.slice();
  const addedIds: string[] = [];
  const deduplicatedIds: string[] = [];
  const updatedIds: string[] = [];
  const deprecatedIds: string[] = [];
  let blockedCount = 0;

  for (const delta of Array.isArray(deltas) ? deltas : []) {
    if (!delta || typeof delta !== 'object') continue;
    if (delta.op === 'add') {
      const rawText = String(delta.text ?? '');
      if (INJECTION_RE.test(rawText)) {
        blockedCount += 1;
        continue;
      }
      const text = sanitizeText(rawText, 260);
      if (!text) continue;
      const section: PlaybookSection = VALID_SECTIONS.includes(delta.section) ? delta.section : 'strategy';
      const newTokens = tokenize(text);
      const scopes = normalizeScopes(delta.scopes);

      // Semantic deduplication via token Jaccard similarity within same section
      let dupTarget: PlaybookBullet | null = null;
      for (const existing of bullets) {
        if (!existing.active || existing.section !== section) continue;
        if (computeJaccard(newTokens, tokenize(existing.text)) >= dedupThreshold) {
          dupTarget = existing;
          break;
        }
      }

      if (dupTarget) {
        dupTarget.helpfulCount += 1;
        for (const sc of scopes) {
          if (!dupTarget.scopes.includes(sc) && dupTarget.scopes.length < 8) {
            dupTarget.scopes.push(sc);
          }
        }
        dupTarget.updatedAt = nowIso;
        deduplicatedIds.push(dupTarget.id);
        history.push({ op: 'helpful_dedup', targetId: dupTarget.id, summary: text.slice(0, 120), at: nowIso });
      } else {
        const id = `pb_${randomHex(4)}`;
        bullets.push({
          id,
          section,
          text,
          helpfulCount: 1,
          harmfulCount: 0,
          scopes,
          source: sanitizeText(delta.source || 'reflection', 48),
          active: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        addedIds.push(id);
        history.push({ op: 'add', targetId: id, summary: `[${section}] ${text.slice(0, 120)}`, at: nowIso });
      }
    } else if (delta.op === 'helpful') {
      const target = bullets.find(b => b.id === delta.id);
      if (!target) continue;
      target.helpfulCount += 1;
      target.updatedAt = nowIso;
      updatedIds.push(target.id);
      history.push({ op: 'helpful', targetId: target.id, summary: `+1 helpful (${target.helpfulCount})`, at: nowIso });
    } else if (delta.op === 'harmful') {
      const target = bullets.find(b => b.id === delta.id);
      if (!target) continue;
      target.harmfulCount += 1;
      target.updatedAt = nowIso;
      updatedIds.push(target.id);
      // Auto-deprecate bullets that are consistently more harmful than helpful
      if (target.active && target.harmfulCount >= 3 && target.harmfulCount > target.helpfulCount * 2) {
        target.active = false;
        deprecatedIds.push(target.id);
        history.push({ op: 'auto_deprecate', targetId: target.id, summary: `harmful=${target.harmfulCount} helpful=${target.helpfulCount}`, at: nowIso });
      } else {
        history.push({ op: 'harmful', targetId: target.id, summary: `+1 harmful (${target.harmfulCount})`, at: nowIso });
      }
    } else if (delta.op === 'refine') {
      const rawText = String(delta.text ?? '');
      if (INJECTION_RE.test(rawText)) {
        blockedCount += 1;
        continue;
      }
      const text = sanitizeText(rawText, 260);
      if (!text) continue;
      const target = bullets.find(b => b.id === delta.id);
      if (!target) continue;
      target.text = text;
      if (Array.isArray(delta.scopes)) {
        target.scopes = normalizeScopes(delta.scopes);
      }
      target.updatedAt = nowIso;
      updatedIds.push(target.id);
      history.push({ op: 'refine', targetId: target.id, summary: text.slice(0, 120), at: nowIso });
    } else if (delta.op === 'deprecate') {
      const target = bullets.find(b => b.id === delta.id);
      if (!target || !target.active) continue;
      target.active = false;
      target.updatedAt = nowIso;
      deprecatedIds.push(target.id);
      history.push({ op: 'deprecate', targetId: target.id, summary: sanitizeText(delta.reason || 'deprecated', 120), at: nowIso });
    }
  }

  // Keep highest-utility active bullets first when capping
  const active = bullets
    .filter(b => b.active)
    .sort((a, b) => (b.helpfulCount - b.harmfulCount) - (a.helpfulCount - a.harmfulCount) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, maxBullets);
  const inactive = bullets.filter(b => !b.active).slice(-20);

  return {
    state: {
      version: 1,
      bullets: [...active, ...inactive].slice(-maxBullets - 20),
      deltaHistory: history.slice(-maxHistory),
      updatedAt: nowIso,
    },
    addedIds,
    deduplicatedIds,
    updatedIds,
    deprecatedIds,
    blockedCount,
  };
}

/**
 * Derive structured ACE playbook delta operations from a tool verification or scaling outcome.
 */
export function reflectToolOutcomeToPlaybookDeltas(input: {
  source: 'verify_patch' | 'ultracode' | 'epoch_conflict';
  verified?: boolean;
  targetFiles?: readonly string[];
  vacuousTestWarning?: boolean;
  baseRedFailed?: boolean;
  draFlaggedCount?: number;
  eliteMerged?: boolean;
  replayedCount?: number;
  failureSummary?: string;
} ): PlaybookDeltaOp[] {
  const scopes = normalizeScopes(
    (input.targetFiles || []).map(f => {
      const parts = String(f || '').replace(/\\/g, '/').split('/').filter(Boolean);
      return parts.length >= 2 ? parts.slice(0, Math.min(2, parts.length - 1)).join('/') : '';
    }).filter(Boolean)
  );
  const ops: PlaybookDeltaOp[] = [];

  if (input.source === 'epoch_conflict') {
    ops.push({
      op: 'add',
      section: 'invariant',
      text: 'Re-read modified files after any worktreeEpoch bump before applying subsequent edits or patches.',
      scopes,
      source: 'epoch_conflict',
    });
    return ops;
  }

  if (input.source === 'verify_patch') {
    if (input.vacuousTestWarning) {
      ops.push({
        op: 'add',
        section: 'verification',
        text: 'Avoid weak assertions that survive hunk mutations; verify exact return values and boundary conditions.',
        scopes,
        source: 'verify_patch',
      });
    }
    if (input.baseRedFailed) {
      ops.push({
        op: 'add',
        section: 'verification',
        text: 'Ensure reproduction tests fail on the unpatched base commit before confirming patch green status.',
        scopes,
        source: 'verify_patch',
      });
    }
    if (Number(input.draFlaggedCount || 0) > 0) {
      ops.push({
        op: 'add',
        section: 'pitfall',
        text: 'Remove debug statements and unrelated churn before finalizing patches (DRA flagged residue hunks).',
        scopes,
        source: 'verify_patch',
      });
    }
    if (!input.verified && input.failureSummary) {
      ops.push({
        op: 'add',
        section: 'pitfall',
        text: `Verification gate failed: ${sanitizeText(input.failureSummary, 160)}`,
        scopes,
        source: 'verify_patch',
      });
    }
  } else if (input.source === 'ultracode') {
    if (input.eliteMerged) {
      ops.push({
        op: 'add',
        section: 'strategy',
        text: 'Decompose multi-file fixes into disjoint parallel edits so ELITE integration can merge compatible hunks.',
        scopes,
        source: 'ultracode',
      });
    }
    if (Number(input.replayedCount || 0) > 0 && input.verified) {
      ops.push({
        op: 'add',
        section: 'strategy',
        text: 'Branch follow-up refinement rounds from the highest-fitness intermediate DeltaBox checkpoint instead of restarting from base.',
        scopes,
        source: 'ultracode',
      });
    }
  }

  return ops;
}

/**
 * Retrieve active ACE playbook bullets relevant to the current query and active files.
 */
export function selectRelevantPlaybookBullets(
  state: AcePlaybookState | null | undefined,
  opts: {
    query?: string;
    activeFiles?: readonly string[];
    maxItems?: number;
  } = {}
): PlaybookBullet[] {
  const cur = normalizeAcePlaybook(state);
  const active = cur.bullets.filter(b => b.active);
  if (active.length === 0) return [];

  const qTokens = tokenize(opts.query || '');
  const activeDirs = normalizeScopes(
    (opts.activeFiles || []).map(f => {
      const segs = String(f || '').replace(/\\/g, '/').split('/').filter(Boolean);
      return segs.length >= 2 ? segs.slice(0, Math.min(2, segs.length - 1)).join('/') : '';
    }).filter(Boolean)
  );
  const maxItems = Math.max(1, Math.min(20, Math.floor(Number(opts.maxItems) || 6)));

  return active
    .map(b => {
      const utility = b.helpfulCount - b.harmfulCount;
      let score = utility * 0.5;
      const bTokens = tokenize(b.text);
      for (const tok of qTokens) {
        if (bTokens.includes(tok)) score += 2;
      }
      for (const sc of b.scopes) {
        if (activeDirs.includes(sc)) score += 3;
      }
      // Always give invariants & verification bullets a modest baseline lift
      if (b.section === 'invariant' || b.section === 'verification') score += 0.8;
      return { bullet: b, score };
    })
    .sort((a, b) => b.score - a.score || (b.bullet.helpfulCount - b.bullet.harmfulCount) - (a.bullet.helpfulCount - a.bullet.harmfulCount))
    .slice(0, maxItems)
    .map(x => x.bullet);
}

export function formatAcePlaybookPromptBlock(
  bullets: readonly PlaybookBullet[] = [],
  maxChars = 900
): string {
  const list = Array.isArray(bullets) ? bullets : [];
  if (list.length === 0) return '';
  const lines: string[] = [];
  let used = 0;
  for (const b of list) {
    const line = `- [PB ${b.id} ${b.section} +${b.helpfulCount}/-${b.harmfulCount}] ${b.text.slice(0, 180)}`;
    if (used + line.length + 1 > maxChars && lines.length > 0) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join('\n');
}
