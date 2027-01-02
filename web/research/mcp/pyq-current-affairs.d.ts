export interface PyqCompendiumChapter {
    id: string;
    number: number;
    title: string;
    patternFile: string;
    questionCount: number;
    keywords: string[];
    archetypes: string[];
    examinerTraps: string[];
    preferredDomains: string[];
    recommendedFeeds: Array<'rbi_rss' | 'sebi_rss' | 'pib_rss' | 'un_news_rss' | 'wto_news_rss' | 'budget_releases' | 'sbi_careers' | 'ibps_notices'>;
}
export declare const PYQ_COMPENDIUM_CHAPTERS: ReadonlyArray<PyqCompendiumChapter>;
export declare const PYQ_DAILY_CA_EXCLUDED_DOMAINS: ReadonlyArray<string>;
export interface PyqTargetDateInfo {
    isoDate: string;
    humanDate: string;
    monthYear: string;
    dayMonthShort: string;
    year: string;
}
export declare function extractPyqTargetDateInfo(query?: string, fallbackIsoDate?: string): PyqTargetDateInfo;
export interface PyqChapterMatch {
    chapter: PyqCompendiumChapter;
    score: number;
    matchedTerms: string[];
}
export interface PyqHeadlineItem {
    index: number;
    headline: string;
    chapterId: string;
    chapterTitle: string;
    weight: number;
    tier: PyqWeightTier;
    templateId?: string;
    preferredDomains: string[];
    recommendedFeeds: string[];
    subQuery: string;
}
export interface PyqHeadlineMatch {
    index: number;
    headline: string;
    chapterId: string;
    chapterTitle: string;
    weight: number;
    tier: PyqWeightTier;
    matched: boolean;
    overlapScore: number;
    citeKey?: string;
    title?: string;
    url?: string;
    pyqFactSubWeight?: number;
    pyqEffectiveWeight?: number;
    pyqFactSignals?: string[];
    examFigures?: string[];
}
export interface PyqCurrentAffairsPlan {
    isDailyCurrentAffairs: boolean;
    isPyqGrounded: boolean;
    recommendedRecencyDays: number;
    recommendedScope: 'hybrid' | 'web' | 'local';
    matchedChapters: PyqChapterMatch[];
    expandedSubQueries: string[];
    preferredDomains: string[];
    recommendedFeeds: string[];
    trapChecklist: string[];
    patternFiles: string[];
    targetDateIso?: string;
    targetDateHuman?: string;
    providedHeadlines?: string[];
    headlineItems?: PyqHeadlineItem[];
    reason: string;
}
export declare function extractProvidedHeadlines(query?: string, maxHeadlines?: number): string[];
export declare function matchHitsToProvidedHeadlines(headlines?: string[], hits?: Array<Record<string, any>>): PyqHeadlineMatch[];
export declare function detectDailyCurrentAffairsIntent(query?: string, opts?: {
    pyqFocus?: boolean;
    dailyCurrentAffairs?: boolean;
}): {
    isDaily: boolean;
    isPyqExplicit: boolean;
    recencyHintDays: number;
};
export declare function matchPyqCompendiumChapters(query?: string, maxChapters?: number): PyqChapterMatch[];
export declare function buildPyqCurrentAffairsPlan(query?: string, opts?: {
    recencyDays?: number;
    requestedScope?: string;
    enableKbHybrid?: boolean;
    pyqFocus?: boolean;
    dailyCurrentAffairs?: boolean;
    domains?: string[];
    nowIsoDate?: string;
}): PyqCurrentAffairsPlan;
export type PyqDailyCaSourceKind = 'official_primary' | 'reputed_press' | 'atomic_secondary' | 'aggregator_wrapper';
export interface PyqAcronymCollisionWarning {
    acronym: string;
    warning: string;
}
export interface PyqExamFacts {
    numbers?: string[];
    staticAnchors?: string[];
    entities?: string[];
    idDigits?: string[];
    revisionDeltas?: string[];
    sdgLinks?: string[];
    exclusions?: string[];
    acronymCollisions?: PyqAcronymCollisionWarning[];
}
export type PyqWeightTier = 'tier1_core' | 'tier2_high' | 'tier3_medium' | 'tier4_low';
export interface PyqFactSubWeightDetail {
    multiplier: number;
    scoreDelta: number;
    signals: string[];
    templateId?: string;
}
export interface PyqChapterSubWeightRule {
    id: string;
    label: string;
    delta: number;
    fieldHint: string;
    test: (hay: string, examFacts: PyqExamFacts) => boolean;
}
export interface PyqChapterSubWeightTemplate {
    chapterId: string;
    templateId: string;
    title: string;
    corpusCount: number;
    minMultiplier: number;
    maxMultiplier: number;
    checklistLabel: string;
    checklistFields: ReadonlyArray<string>;
    rules: ReadonlyArray<PyqChapterSubWeightRule>;
}
export interface PyqChapterWeightEntry {
    chapterId: string;
    title: string;
    questionCount: number;
    sharePct: number;
    weight: number;
    tier: PyqWeightTier;
    maxDailySlots: number;
    isObituaryDemoted?: boolean;
    rationale: string;
}
export interface PyqDailyCaCoverageReport {
    totalHits: number;
    atomicStoryPct: number;
    withNumbersPct: number;
    withStaticAnchorsPct: number;
    sourceMix: Record<PyqDailyCaSourceKind, number>;
    sectionCounts: Record<string, number>;
    coveredChapterIds: string[];
    missingHighYieldChapterIds: string[];
    weightedIndex: {
        totalWeightScore: number;
        avgWeight: number;
        tierCounts: Record<PyqWeightTier, number>;
        topWeightedChapters: Array<{
            chapterId: string;
            count: number;
            weight: number;
        }>;
    };
}
export declare function getPyqChapterWeightEntry(chapterId?: string, text?: string): PyqChapterWeightEntry;
export declare function buildPyqWeightedSearchIndex(): PyqChapterWeightEntry[];
export declare const PYQ_CHAPTER_SUB_WEIGHT_TEMPLATES: Record<string, PyqChapterSubWeightTemplate>;
export declare function computePyqFactSubWeight(text?: string, examFacts?: PyqExamFacts, chapterId?: string): PyqFactSubWeightDetail;
export declare function getPyqChapterSectionLabel(chapterId?: string): string;
export declare function classifyPyqDailyCaSourceKind(hit: Record<string, any>): PyqDailyCaSourceKind;
export declare function extractPyqExamFacts(text?: string): PyqExamFacts;
export declare function buildPyqDailyCaCoverageReport(hits?: Array<Record<string, any>>): PyqDailyCaCoverageReport;
export declare function annotateHitsWithPyqBlueprint<T extends Record<string, any>>(hits: T[] | undefined, plan: PyqCurrentAffairsPlan, prefetchedPassagesByUrl?: Map<string, {
    title?: string;
    passageText?: string;
}> | null): Array<T & {
    pyqChapters?: string[];
    pyqSection?: string;
    pyqSourceKind?: PyqDailyCaSourceKind;
    pyqWeight?: number;
    pyqWeightTier?: PyqWeightTier;
    pyqFactSubWeight?: number;
    pyqFactSignals?: string[];
    pyqEffectiveWeight?: number;
    pyqArchetypes?: string[];
    pyqExamFacts?: PyqExamFacts;
    pyqPriorityScore?: number;
    pyqTrapCues?: string[];
}>;
export declare function isHitRelevantToPyqQuery(hit: Record<string, any>, query?: string): boolean;
export declare function isPyqDailyCaNoisyHit(hit: Record<string, any>, opts?: {
    domains?: string[];
    targetIsoDate?: string;
    isDailyCurrentAffairs?: boolean;
}): boolean;
export declare function arePyqTitlesSameEvent(titleA?: string, titleB?: string): boolean;
export declare function scorePyqTargetDateFreshness(hit: Record<string, any>, targetIsoDate?: string, targetHumanDate?: string): number;
export declare function filterAndDiversifyPyqDailyCaHits<T extends Record<string, any>>(hits: T[] | undefined, plan: PyqCurrentAffairsPlan, opts?: {
    domains?: string[];
    maxHits?: number;
    targetIsoDate?: string;
    maxPerEventCluster?: number;
    maxPerDomain?: number;
    prefetchedPassagesByUrl?: Map<string, {
        title?: string;
        passageText?: string;
    }> | null;
}): T[];
export declare function formatPyqCurrentAffairsSection(plan: PyqCurrentAffairsPlan | null, annotatedHits?: Array<Record<string, any>>, coverage?: PyqDailyCaCoverageReport | null): string;
export declare function shouldAutoDeliverDailyCaDocument(userText?: string): boolean;
export interface PyqDailyCaDocumentResult {
    title: string;
    key: string;
    introText: string;
    markdown: string;
    wrappedArtifact: string;
}
export declare function formatPyqCurrentAffairsDocument(plan: PyqCurrentAffairsPlan | null, annotatedHits?: Array<Record<string, any>>, coverage?: PyqDailyCaCoverageReport | null, costMeter?: {
    exaCalls?: number;
    tavilyCalls?: number;
    tavilyCredits?: number;
    rssCalls?: number;
    estimatedExaUsd?: number;
} | null): PyqDailyCaDocumentResult;
//# sourceMappingURL=pyq-current-affairs.d.ts.map