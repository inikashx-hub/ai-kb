export declare function escapeHtml(str: any): string;
export declare function formatStudyRichText(raw: any): string;
export declare function stripHtmlComments(text?: string): string;
export declare function inferSubjectFromText(text?: string): string;
export declare function subjectLabel(slug?: string): string;
export interface DailyBriefItem {
    id: string;
    kind: 'drill' | 'ga';
    num: number;
    label: string;
    title: string;
    subject: string;
    subjectLabel: string;
    promptMarkdown: string;
    options: Array<{
        key: string;
        text: string;
    }>;
    correctKey: string;
    headingAnswer: string;
    thoughtProcess: string;
    trigger: string;
    distractorBugs?: Record<string, string>;
}
export declare function parseDailyBriefMarkdown(mdText?: string): {
    date: string;
    items: DailyBriefItem[];
};
export declare function extractMasteryCardsFromMarkdown(mdText?: string, meta?: any): any[];
export declare function buildFlashcardDeck({ journalRecords, masteryDocs }?: {
    journalRecords?: any[];
    masteryDocs?: any[];
}): any[];
export declare function addDaysIso(dateStr?: string, days?: number): string;
export type Sm2Rating = 'again' | 'hard' | 'good' | 'easy';
export interface Sm2State {
    reps: number;
    intervalDays: number;
    easeFactor: number;
    lapses: number;
    dueDate: string;
    lastReviewed: string;
    lastRating: string;
    requeue: boolean;
}
export declare function scheduleCardSM2(prevState: Partial<Sm2State> | null | undefined, rating: Sm2Rating | string, todayStr?: string): Sm2State;
export declare function previewSM2Intervals(prevState: Partial<Sm2State> | null | undefined, todayStr?: string): {
    again: string;
    hard: string;
    good: string;
    easy: string;
};
export declare function isCardDue(state: Partial<Sm2State> | null | undefined, todayStr: string): boolean;
export declare function sortStudyQueue(cards: any[], progressMap?: Record<string, Sm2State>, todayStr?: string): any[];
export declare function computeDeckStats(cards: any[], progressMap?: Record<string, Sm2State>, todayStr?: string): {
    total: number;
    due: number;
    mastered: number;
    reviewedToday: number;
};
export declare function normalizeConfidence(raw?: any): 'High' | 'Med' | 'Low' | '';
export declare function confidenceRank(raw?: any): number;
export declare function formatTrackLog({ subject, topic, platform, error, action, conf, }: {
    subject?: string;
    topic?: string;
    platform?: string;
    error?: string;
    action?: string;
    conf?: string;
}): string;
export declare function stableShortHash(str?: string): string;
export declare function buildQuizMistakeFlashcards(items?: any[], answersMap?: Record<string, string>, timingsMap?: Record<string, number>, slowThresholdSec?: number, confidenceMap?: Record<string, string>): any[];
export declare function evaluateQuizAttempt(items: any[], answersMap?: Record<string, string>, timingsMap?: Record<string, number>, slowThresholdSec?: number, confidenceMap?: Record<string, string>): {
    total: number;
    attempted: number;
    correct: number;
    accuracyPct: number;
    totalSec: number;
    avgSec: number;
    details: any[];
    trackLogs: string[];
    flashcards: any[];
};
export declare function normalizeStudioSearchSubject(raw?: string): string;
export declare function resolveStudioRetrievalConfig(input?: any): {
    kind: string;
    subject: string;
    intent: string;
    intentLabel: string;
    outcomeFilter: string;
    query: string;
};
export declare function buildStudioSectionReadArgs(hit?: any, cfg?: any): {
    urlOrDocId: string;
    query: string;
    includeSiblings: boolean;
    maxChars: number;
};
export declare function formatStudioSectionPreview(sectionData?: any, maxChars?: number): {
    ok: boolean;
    headerMeta: string;
    bodyText: string;
    truncated: boolean;
    error: string;
};
export declare function buildMistakeRadarFlashcard(mistake?: any): {
    id: string;
    type: string;
    typeLabel: string;
    subject: string;
    subjectLabel: string;
    topic: string;
    topicKey: string;
    front: string;
    hint: string;
    back: string;
    trigger: string;
    provenance: string;
    url: string;
};
export declare function splitMatchedQuestionForCard(rawQ?: string): {
    stem: string;
    inlineAnswer: string;
    front: string;
    back: string;
};
export declare function buildKbRemediationFlashcards({ results, sectionExcerpts, masteryDocs, radarTopic, subject, maxCards, }?: {
    results?: any[];
    sectionExcerpts?: Record<string, any>;
    masteryDocs?: any[];
    radarTopic?: string;
    subject?: string;
    maxCards?: number;
}): any[];
export interface TwinDrillEntry {
    key: string;
    status: 'pending' | 'cleared';
    subject: string;
    topic: string;
    updatedAt: string;
    clearedAt?: string;
    attempts?: number;
    verifiedExpr?: string;
    verifiedValue?: number;
    trackTag?: string;
}
export declare function isTwinDrillSubject(rawSubject?: string): boolean;
export declare function buildTwinDrillKey({ subject, topic, }: {
    subject?: string;
    topic?: string;
}): string;
export declare function safeEvalArithmeticExpression(rawExpr: string): {
    ok: boolean;
    value?: number;
    error?: string;
};
export declare function verifyTwinDrillAnswer({ expression, claimedAnswer, tolerance, }: {
    expression: string;
    claimedAnswer: string | number;
    tolerance?: number;
}): {
    verified: boolean;
    computed?: number;
    claimed?: number;
    delta?: number;
    reason?: string;
};
export declare function buildTwinDrillPrompt(input?: any): string;
export declare function applyTwinDrillEvent(store: Record<string, TwinDrillEntry> | undefined, { subject, topic, status, trackTag, verifiedExpr, verifiedValue, nowIso, }: {
    subject?: string;
    topic?: string;
    status: 'pending' | 'cleared';
    trackTag?: string;
    verifiedExpr?: string;
    verifiedValue?: number;
    nowIso?: string;
}): {
    store: Record<string, TwinDrillEntry>;
    key: string;
    entry: TwinDrillEntry;
};
//# sourceMappingURL=studio-core.d.ts.map