export declare const TIER1_TRIAGE_MODEL = "gemini-3.5-flash-lite";
export declare const TIER1_TRIAGE_THINKING_LEVEL = "LOW";
export declare const ZERO_LLM_WAKE_GATE_TIER = "zero_llm_wake_gate";
export declare function buildTier1EventTriagePayload(event?: any, intentions?: any[], _opts?: any): {
    prompt: string;
    responseSchema: {
        type: string;
        properties: {
            verdict: {
                type: string;
            };
            urgency: {
                type: string;
            };
            suggestedRole: {
                type: string;
            };
            expectedUtility: {
                type: string;
            };
            confidence: {
                type: string;
            };
            reason: {
                type: string;
            };
            entities: {
                type: string;
                items: {
                    type: string;
                    properties: {
                        kind: {
                            type: string;
                        };
                        name: {
                            type: string;
                        };
                        relation: {
                            type: string;
                        };
                    };
                    required: string[];
                };
            };
        };
        required: string[];
    };
    model: string;
    thinkingLevel: string;
};
export declare function parseTier1EventTriageResult(raw?: any): {
    verdict: string;
    urgency: string;
    suggestedRole: string;
    expectedUtility: number;
    confidence: number;
    reason: string;
    entities: any;
} | null;
export declare function runTier1TriageWithCascade({ event, intentions, keys, cooldownTracker, callGeminiFn, fetchImpl, timeoutMs, signal, nowMs, }?: any): Promise<{
    verdict: string;
    urgency: string;
    suggestedRole: string;
    expectedUtility: number;
    confidence: number;
    reason: string;
    entities: any[];
    triageTier: string;
    triageModel: string;
    fallbackUsed: boolean;
    fallbackReason: string;
    failedAttempts: number;
    triageError?: string | undefined;
} | {
    verdict: string;
    urgency: string;
    suggestedRole: string;
    expectedUtility: number;
    confidence: number;
    reason: string;
    entities: any;
    triageTier: string;
    triageModel: string;
    keyIndex: number;
}>;
/**
 * Zero-LLM Wake Gating (arXiv:2605.30152):
 * Encode an incoming signal as a compact (actor, verb, object, timestamp) tuple
 * with deterministic keyword tokens and noise flags before any LLM triage.
 */
export declare function encodeEventSignalAtom(event?: any, { nowMs }?: any): {
    actor: string;
    verb: string;
    object: string;
    timestamp: number;
    sourceKind: string;
    tokens: string[];
    isNoiseLike: boolean;
};
export declare function buildZeroLlmGateVerdict(gateResult?: any, event?: any): {
    verdict: string;
    urgency: string;
    suggestedRole: string;
    expectedUtility: number;
    confidence: number;
    reason: string;
    entities: any[];
    triageTier: string;
    triageModel: string;
    wakeGated: boolean;
    wakeDecision: string;
    gateReason: string;
    deliverableToOutbox: boolean;
    skipKgProjection: boolean;
    signalAtom: any;
    matchedAnchors: any;
};
/**
 * Zero-LLM Wake Gate (arXiv:2605.30152):
 * Runs a fast deterministic trigger + context-anchor graph pass on (actor, verb, object, timestamp)
 * atoms so noisy or unanchored Gmail/Calendar/webhook deltas never wake the Tier-1 LLM.
 */
export declare function evaluateZeroLlmWakeGate({ event, signalAtom, diffStatus, intentions, eventRoutines, telemetry, kgAnchors, recentDecisions, calibration, targetRoutineId, autoTriage, nowMs, }?: any): {
    wakeLlm: boolean;
    gateDecision: string;
    verdict: any;
    gateReason: any;
    deliverableToOutbox: any;
    skipKgProjection: any;
    triggerCleared: boolean;
    contextAnchorCleared: boolean;
    triggerReasons: string[];
    matchedAnchors: string[];
    matchedEventRoutines: string[];
    signalAtom: any;
    reason: any;
};
export declare function evaluateIngestedEventCandidate({ event, intentions, focusState, calibration, recentDecisions, tier1Verdict, nowMs, }?: any): {
    event: any;
    matchingIntention: {
        id: string;
        title: string;
        triggerType: string;
        subject: string;
        topicPattern: string;
        threshold: number;
        cooldownHours: number;
        suggestedAction: string;
        actionPrompt: string;
        targetRoutineId: string;
        enabled: boolean;
        createdAt: string;
    } | null;
    tier1Verdict: any;
    candidate: {
        id: string;
        title: string;
        topicKey: string;
        expectedUtility: number;
        confidence: number;
        cooldownHours: number;
        deliverableToOutbox: any;
        contentHash: string;
    };
    posdp: {
        decision: string;
        netValue: number;
        expectedUtility: number;
        interruptionCost: number;
        optionValueOfWaiting: number;
        staleReason: string;
        rationale: any;
    };
};
export declare function evaluateProspectiveIntentions({ intentions, studyState, focusState, calibration, recentDecisions, nowMs, }?: any): {
    evaluatedCount: number;
    matchedCount: number;
    results: any[];
    topIntervene: any;
};
export declare function runHistoricalReplayCheck(intention?: any, studyState?: any): {
    intentionId: string;
    totalHistoricalEvents: number;
    matchedEvents: number;
    wouldTriggerCount: number;
    wouldAbstainCount: number;
    estimatedPrecisionPct: number;
    sampleMatches: any[];
};
export declare function evaluateClarificationNeed({ ambiguityScore, reversibility, infoAsymmetry, expectedSteps, questionCost, }?: any): {
    action: string;
    reason: string;
    score: number;
    evpi: number;
    threshold: number;
};
//# sourceMappingURL=proactivity-triage.d.ts.map