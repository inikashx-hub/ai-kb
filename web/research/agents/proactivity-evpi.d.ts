export interface EvpiClarificationChoice {
    id: string;
    label: string;
    description: string;
    argsPatch: Record<string, unknown>;
    isDefault?: boolean;
}
export interface AssessQueryClarificationEvpiOptions {
    queryText?: string;
    topicScope?: string;
    domainPack?: {
        id?: string;
        [key: string]: unknown;
    } | null;
    toolsEnabled?: boolean;
    threadRole?: string;
    isAutonomous?: boolean;
    isBackground?: boolean;
    clarificationResolved?: boolean;
    priorTurnsCount?: number;
    lastAssistantAskedQuestion?: boolean;
    hasSleepDirectServe?: boolean;
    knowledgeGraphContext?: string;
    codingSessionActive?: boolean;
}
export declare function assessQueryClarificationEvpi({ queryText, topicScope, domainPack, toolsEnabled, threadRole, isAutonomous, isBackground, clarificationResolved, priorTurnsCount, lastAssistantAskedQuestion, hasSleepDirectServe, knowledgeGraphContext, codingSessionActive, }?: AssessQueryClarificationEvpiOptions): {
    shouldAsk: boolean;
    action: 'ask_kb_wait' | 'act_autonomously';
    reason: string;
    evpi: number;
    ambiguityScore: number;
    infoAsymmetry: number;
    preferenceKind: string;
    question: string;
    detail: string;
    choiceOptions: EvpiClarificationChoice[];
};
export declare function applyEvpiChoiceToTurnParams({ choice, choiceId, pendingAction, promptText, topicScope, preferArtifact, }?: {
    choice?: Partial<EvpiClarificationChoice> | null;
    choiceId?: string;
    pendingAction?: {
        choiceOptions?: EvpiClarificationChoice[];
    } | null;
    promptText?: string;
    topicScope?: string;
    preferArtifact?: boolean;
}): {
    applied: boolean;
    selectedOption: Partial<EvpiClarificationChoice>;
    augmentedPrompt: string;
    topicScope: string;
    preferArtifact: boolean;
    depth: string;
};
/**
 * Derive an AeroSketch longitudinal observation vector from workspace study telemetry
 * and current quota summary.
 */
export declare function summarizeTelemetryForAeroSketch({ telemetry, quotaSummary, queryHardness, retrievalLatencyMs, tsMs, }?: {
    telemetry?: Record<string, unknown>;
    quotaSummary?: {
        peakRatio?: unknown;
    } | null;
    queryHardness?: number;
    retrievalLatencyMs?: number;
    tsMs?: number;
}): {
    tsMs: number;
    mistakeRate: number;
    queryHardness: number;
    retrievalLatencyMs: number;
    budgetUtil: number;
    quotaPressure: number;
    selectivityInv: number;
    topic: string;
    source: string;
};
/**
 * Feedback-Driven Adaptive Timing with Lightweight State Bounds (arXiv:2511.18842):
 * Computes a bounded dwell delay (ms) before surfacing a boundary nudge using
 * recent acceptance/dismissal feedback, consecutive dismissals, and posture.
 */
export declare function computeAdaptiveNudgeDelayMs(calibration?: Record<string, unknown>, { minMs, baseMs, maxMs }?: {
    minMs?: number;
    baseMs?: number;
    maxMs?: number;
}): number;
/**
 * Workflow-Boundary Gating (arXiv:2601.10253):
 * Suppresses mid-task interruptions and only emits boundary triggers when transitioning
 * out of an active focus state or landing on an explicit completion boundary.
 */
export declare function detectWorkflowBoundaryTransition({ prevFocusState, nextFocusState, eventKind, calibration, }?: {
    prevFocusState?: string;
    nextFocusState?: string;
    eventKind?: string;
    calibration?: Record<string, unknown>;
}): {
    isBoundary: boolean;
    boundaryKind: string;
    suppressReason: string;
    dwellDelayMs: number;
};
/**
 * Build a normalized local studyState snapshot from client Studio/Quiz/Calc/SM-2 state
 * so workflow-boundary proactivity works offline without extra server round-trips.
 */
export declare function buildLocalStudyStateSnapshot({ quizItems, quizState, calcStore, dueCards, recentPracticedTopics, ingestedEvents, domainPack, nowMs, }?: {
    quizItems?: Array<{
        id?: string;
        correctKey?: string;
        subject?: string;
        title?: string;
        topic?: string;
        label?: string;
    }>;
    quizState?: {
        answers?: Record<string, unknown>;
        checked?: Record<string, unknown>;
        timings?: Record<string, unknown>;
    };
    calcStore?: {
        recentSessions?: Array<{
            accuracyPct?: unknown;
            presetId?: string;
            mode?: string;
        }>;
    };
    dueCards?: number;
    recentPracticedTopics?: Record<string, number>;
    ingestedEvents?: unknown[];
    domainPack?: {
        id?: string;
        [key: string]: unknown;
    } | null;
    nowMs?: number;
}): {
    mistakes: {
        subject: string;
        topic: string;
        tag: string;
        note: string;
    }[];
    mocks: {
        title: string;
        section: string;
        subject: string;
        weakest_area: string;
        accuracyPct: number;
    }[];
    calcHistory: {
        mode: string;
        topic: string;
        accuracyPct: number;
    }[];
    dueCards: number;
    pendingReviews: number;
    nextMilestoneDays: number;
    prelimsDays: number;
    milestoneLabel: string;
    historySignals: {
        recentPracticedTopics: Record<string, number>;
    };
    ingestedEvents: unknown[];
};
//# sourceMappingURL=proactivity-evpi.d.ts.map