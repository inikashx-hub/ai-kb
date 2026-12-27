/**
 * Step 5: ACE Playbook Deltas (arXiv:2510.04618).
 *
 * Agentic Context Engineering maintains a structured playbook of atomic, ID-keyed
 * engineering heuristics updated strictly via incremental deltas (add, helpful,
 * harmful, refine, deprecate) to prevent context collapse and brevity bias.
 *
 * Pure, runtime-agnostic helpers with zero Node/DOM deps and zero `any`.
 */
export declare const DEFAULT_MAX_PLAYBOOK_BULLETS = 80;
export declare const DEFAULT_MAX_PLAYBOOK_HISTORY = 100;
export type PlaybookSection = 'strategy' | 'pitfall' | 'invariant' | 'verification' | 'localization';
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
export type PlaybookDeltaOp = {
    op: 'add';
    section: PlaybookSection;
    text: string;
    scopes?: readonly string[];
    source?: string;
} | {
    op: 'helpful';
    id: string;
} | {
    op: 'harmful';
    id: string;
} | {
    op: 'refine';
    id: string;
    text: string;
    scopes?: readonly string[];
} | {
    op: 'deprecate';
    id: string;
    reason?: string;
};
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
export declare function createEmptyAcePlaybook(): AcePlaybookState;
export declare function normalizeAcePlaybook(raw: unknown): AcePlaybookState;
/**
 * Apply incremental atomic deltas to an ACE playbook without rewriting existing bullets.
 * Deduplicates near-identical additions by boosting `helpfulCount`, blocks injection attempts,
 * and auto-deprecates consistently harmful bullets.
 */
export declare function applyAcePlaybookDeltas(state: AcePlaybookState | null | undefined, deltas?: readonly PlaybookDeltaOp[], opts?: {
    maxBullets?: number;
    maxHistory?: number;
    dedupThreshold?: number;
    nowIso?: string;
}): {
    state: AcePlaybookState;
    addedIds: string[];
    deduplicatedIds: string[];
    updatedIds: string[];
    deprecatedIds: string[];
    blockedCount: number;
};
/**
 * Derive structured ACE playbook delta operations from a tool verification or scaling outcome.
 */
export declare function reflectToolOutcomeToPlaybookDeltas(input: {
    source: 'verify_patch' | 'ultracode' | 'epoch_conflict';
    verified?: boolean;
    targetFiles?: readonly string[];
    vacuousTestWarning?: boolean;
    baseRedFailed?: boolean;
    draFlaggedCount?: number;
    eliteMerged?: boolean;
    replayedCount?: number;
    failureSummary?: string;
}): PlaybookDeltaOp[];
/**
 * Retrieve active ACE playbook bullets relevant to the current query and active files.
 */
export declare function selectRelevantPlaybookBullets(state: AcePlaybookState | null | undefined, opts?: {
    query?: string;
    activeFiles?: readonly string[];
    maxItems?: number;
}): PlaybookBullet[];
export declare function formatAcePlaybookPromptBlock(bullets?: readonly PlaybookBullet[], maxChars?: number): string;
//# sourceMappingURL=ace-playbook.d.ts.map