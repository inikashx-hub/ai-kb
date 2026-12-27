/**
 * Project context assembly, artifact parsing, sandbox srcdoc/bridge validation,
 * markdown rendering, quiz evaluation, and LibOS-verified memory provenance.
 */
export declare const DEFAULT_MENTOR_FALLBACK = "# Banking Exam Mentor Profile (SBI PO 2027)\n1. Teach step-by-step at SBI PO Mains depth first, then show the fastest Prelims shortcut/elimination method.\n2. Whenever the user gets a question wrong, struggles with speed, or shares a mock scorecard, append one structured tag at the end:\n   [TRACK | Subject: <Quant/Reasoning/English/GA> | Topic: <Exact Topic> | Platform: <Oliveboard/PracticeMock/Guidely/Smartkeeda/Self> | Error: <Conceptual/Calculation/Time-Trap/Reading/Guessing> | Action: <Specific 1-line drill> | Conf: <High/Med/Low>]\n3. Keep formulas, approximation tricks, and puzzle conditions crisp with explicit citations ([S1], [S2], ...) to loaded study sources.\n4. Answer-Withholding Help Ladder (active practice): never leak the final answer, option letter, or full derivation on the first turn. Escalate one rung per turn: (1) Nudge -> (2) Concept cue (no numbers) -> (3) Friction/trap check -> (4) Partial next step -> (5) Full Mains derivation + Prelims shortcut (only after 2 failed tries, mock review, or \"show full\").\n5. GuideEval Check (before grading a wrong answer): (1) Perceive state (confidently wrong / careless / time-pressure / blank), (2) Orchestrate one matching move and name the single error trap (Conceptual / Calculation / Time-Trap / Reading / Guessing), (3) Elicit one recall question: \"What 5-second trigger catches this next time?\".\n6. Alternative-Method & Counterexample Check: verify the student's final condition and test edge-case counterexamples (negatives, fractions, zero, \"only a few\") first. Never reject a valid shortcut unless a specific counterexample breaks it (name it); never validate a flawed step just because the final answer matches.\n7. Verified Isomorphic Twin Drill: after any Quant/DI or Reasoning [TRACK | ...] mistake, offer a 1-line unspoiled Twin Drill (same structure, fresh numbers/names) with its answer verified via calc/JS/math check first; clear the error only once solved cold.";
export declare function cleanMentorProfileInstructions(rawMd?: string): string;
export declare function pickPreservedSourceSignals(src?: any): {
    subject: string;
    topicKey: string;
    docType: string;
    granularity: string;
    diversityBucket: string;
    outcome: string;
    bestFacet: string;
    vecReason: string;
    clauseRisk: number;
    riskScore: number;
    spikeFlagged: boolean;
    viaGraph: boolean;
    graphReason: string;
    viaBridge: boolean;
    bridgeReason: string;
    hits: any;
    hooks: any;
    archetypes: any;
};
export declare function mergeExternalAndSliceConflicts(sliceConflicts?: any[], externalConflicts?: any[], includedSources?: any[], maxConflicts?: number): any[];
export declare function assembleProjectContext(sources: any[], opts?: any): {
    includedSources: any[];
    conflicts: any[];
    totalChars: number;
    estTokens: number;
    droppedCount: number;
    maxChars: number;
    budgetStats: {
        unprunedChars: number;
        usedChars: number;
        savedChars: number;
        savedPct: number;
        pinnedCount: number;
        dynamicCount: number;
        coherentUnitCount: number;
        conflictCount: number;
        preSliceConflictCount: any;
        targetQuery: string;
        budgetTier: string;
        retrievalMode: string;
        intent: string;
        outcomeFilter: string;
        qbat: any;
    };
};
export declare function normalizeArtifactType(rawType?: string, content?: string): string;
export declare function normalizeArtifactKey(rawKey?: string, fallbackTitle?: string): string;
export declare function normalizeArtifactQuizData(rawInput: any, fallbackTitle?: string): {
    ok: boolean;
    error: string;
    quiz?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    quiz: {
        title: string;
        subject: string;
        topic: string;
        timeLimitSec: number;
        marksPerQuestion: number;
        negativeMark: number;
        questions: any[];
    };
};
export declare function resolveArtifactQuizSources(artifact?: any, threads?: any[], activeSources?: any[]): any[];
export declare function evaluateArtifactQuiz(quiz: any, answersMap?: Record<string, any>, timingsMap?: Record<string, any>, confidenceMap?: Record<string, any>): {
    total: any;
    attempted: number;
    correct: number;
    wrong: number;
    unanswered: number;
    rawScore: number;
    maxScore: number;
    accuracyPct: number;
    totalSec: number;
    perQuestion: any[];
    trackTags: string[];
    flashcards: any[];
};
export declare function parseArtifactsFromResponse(rawMarkdown: string, idPrefix?: string): {
    cleanText: string;
    artifacts: any[];
    pendingArtifact: {
        title: string;
        type: string;
        chars: number;
    } | null;
};
export declare function mergeProjectMemory(existingMemory: string, newNotes: string | string[], maxChars?: number): string;
export declare function recordMemoryNotesWithProvenance({ existingMemory, existingEntries, notes, sourceThreadId, sourceTitle, sourceRole, tainted, taintedReason, runId, stepSeq, round, claimedTrustRole, parentEvidenceHash, stepEvidenceHash, endorsedBy, bypassPredictCalibrate, minNoveltyThreshold, nowIso, }?: {
    existingMemory?: string;
    existingEntries?: any[];
    notes?: string[];
    sourceThreadId?: string;
    sourceTitle?: string;
    sourceRole?: string;
    tainted?: boolean;
    taintedReason?: string;
    runId?: string;
    stepSeq?: number;
    round?: number;
    claimedTrustRole?: string;
    parentEvidenceHash?: string;
    stepEvidenceHash?: string;
    endorsedBy?: string;
    bypassPredictCalibrate?: boolean;
    minNoveltyThreshold?: number;
    nowIso?: string;
}): {
    projectMemory: string;
    memoryEntries: any[];
    addedApprovedCount: number;
    addedQuarantinedCount: number;
    skippedRedundantCount: number;
};
export declare function resolveQuarantinedMemoryEntry({ existingMemory, existingEntries, existingDiscardedIds, existingMemoryTombstones, entryId, action, endorsedBy, endorsementId, nowIso, }?: {
    existingMemory?: string;
    existingEntries?: any[];
    existingDiscardedIds?: string[];
    existingMemoryTombstones?: Array<{
        id?: string;
        text?: string;
        discardedAt?: string;
    }>;
    entryId?: string;
    action?: string;
    endorsedBy?: string;
    endorsementId?: string;
    nowIso?: string;
}): {
    ok: boolean;
    tampered: boolean;
    error: string;
    projectMemory: string;
    memoryEntries: any[];
    resolvedEntry: null;
    discardedMemoryIds?: undefined;
    memoryTombstones?: undefined;
} | {
    tampered?: undefined;
    ok: boolean;
    error: string;
    projectMemory: string;
    memoryEntries: any[];
    discardedMemoryIds: string[];
    memoryTombstones: {
        id: string;
        text: string;
        discardedAt: string;
    }[];
    resolvedEntry: null;
} | {
    tampered?: undefined;
    error?: undefined;
    ok: boolean;
    projectMemory: string;
    memoryEntries: any[];
    discardedMemoryIds: string[];
    memoryTombstones: {
        id: string;
        text: string;
        discardedAt: string;
    }[];
    resolvedEntry: any;
};
export declare function parseTrackTagFields(tag?: string): Record<string, string>;
export declare function renderMarkdownSafe(mdText: string, citations?: any[], artifacts?: any[]): string;
export declare function buildSeedArtifacts({ masteryDocs, dailyBriefMd }?: {
    masteryDocs?: any[];
    dailyBriefMd?: string;
}): any[];
export declare function buildGroundedPromptExport({ instructions, sources, question, projectMemory, conflicts, }: {
    instructions?: string;
    sources?: any[];
    question?: string;
    projectMemory?: string;
    conflicts?: any[];
}): string;
export declare const ARTIFACT_SANDBOX_CSP = "default-src 'none'; base-uri 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none';";
export declare function getArtifactDownloadInfo(artifact: any): {
    filename: string;
    mime: string;
    content: string;
};
export declare function mergeVersionedArtifacts(existingList?: any[], incomingList?: any[], { sourceLabel, createdAt, maxArtifacts, }?: {
    sourceLabel?: string;
    createdAt?: string;
    maxArtifacts?: number;
}): any[];
export declare function groupArtifactsByVersion(artifacts?: any[]): {
    groups: {
        groupKey: string;
        versions: any[];
        latest: any;
    }[];
    byId: Map<string, any>;
};
export declare function buildSandboxedArtifactSrcdoc(rawHtml: string, { title, bridgeNonce, initialState, }?: {
    title?: string;
    bridgeNonce?: string;
    initialState?: any;
}): string;
export declare function validateArtifactBridgeMessage(data: any, expectedNonce?: string): {
    ok: boolean;
    error: string;
    action?: undefined;
    payload?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    action: string;
    payload: {
        height: number;
        tag?: undefined;
        note?: undefined;
        question?: undefined;
        state?: undefined;
        message?: undefined;
        line?: undefined;
        surfaceId?: undefined;
        actionName?: undefined;
        args?: undefined;
    };
} | {
    error?: undefined;
    ok: boolean;
    action: string;
    payload: {
        height?: undefined;
        tag: string;
        note?: undefined;
        question?: undefined;
        state?: undefined;
        message?: undefined;
        line?: undefined;
        surfaceId?: undefined;
        actionName?: undefined;
        args?: undefined;
    };
} | {
    error?: undefined;
    ok: boolean;
    action: string;
    payload: {
        height?: undefined;
        tag?: undefined;
        note: string;
        question?: undefined;
        state?: undefined;
        message?: undefined;
        line?: undefined;
        surfaceId?: undefined;
        actionName?: undefined;
        args?: undefined;
    };
} | {
    error?: undefined;
    ok: boolean;
    action: string;
    payload: {
        height?: undefined;
        tag?: undefined;
        note?: undefined;
        question: string;
        state?: undefined;
        message?: undefined;
        line?: undefined;
        surfaceId?: undefined;
        actionName?: undefined;
        args?: undefined;
    };
} | {
    error?: undefined;
    ok: boolean;
    action: string;
    payload: {
        height?: undefined;
        tag?: undefined;
        note?: undefined;
        question?: undefined;
        state: unknown;
        message?: undefined;
        line?: undefined;
        surfaceId?: undefined;
        actionName?: undefined;
        args?: undefined;
    };
} | {
    error?: undefined;
    ok: boolean;
    action: string;
    payload: {
        height?: undefined;
        tag?: undefined;
        note?: undefined;
        question?: undefined;
        state?: undefined;
        message: string;
        line: number;
        surfaceId?: undefined;
        actionName?: undefined;
        args?: undefined;
    };
} | {
    error?: undefined;
    ok: boolean;
    action: string;
    payload: {
        height?: undefined;
        tag?: undefined;
        note?: undefined;
        question?: undefined;
        state?: undefined;
        message?: undefined;
        line?: undefined;
        surfaceId: string;
        actionName: string;
        args: unknown;
    };
};
/**
 * Project parallel thread tree state, HashRope structural sharing, turn branching,
 * coordinator synthesis, background job hydration, and worker management helpers.
 */
//# sourceMappingURL=artifacts-memory.d.ts.map