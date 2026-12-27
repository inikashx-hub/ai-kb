/**
 * Focus: Active Context Compression — Autonomous Memory Management in LLM Agents
 * (arXiv:2601.07190)
 *
 * Gives coding and research agents explicit memory-control primitives
 * (`start_focus`, `complete_focus`, `checkpoint_focus`) so the model proactively
 * brackets exploration/debugging phases, distills verified findings into a
 * persistent `<focus-knowledge>` block, and prunes raw intermediate tool logs
 * (verbose file reads, searches, test logs) immediately upon subtask success
 * without waiting for `compactionByteThreshold`.
 */
export declare const FOCUS_MEMORY_VERSION = 1;
export declare const DEFAULT_FOCUS_MAX_BLOCKS = 24;
export declare const DEFAULT_FOCUS_MAX_KNOWLEDGE_CHARS = 8000;
export declare const FOCUS_TOOL_NAMES: readonly string[];
export declare const FOCUS_TOOL_NAME_SET: Set<string>;
export declare function isFocusMemoryTool(toolName?: string): boolean;
export declare const START_FOCUS_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            phaseLabel: {
                type: string;
                description: string;
            };
            objective: {
                type: string;
                description: string;
            };
            targetScope: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
        };
        required: string[];
    };
};
export declare const COMPLETE_FOCUS_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            knowledgeSummary: {
                type: string;
                description: string;
            };
            phaseId: {
                type: string;
                description: string;
            };
            verifiedFacts: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            fileRefs: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            artifactIds: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            outcome: {
                type: string;
                description: string;
            };
            pruneRawLogs: {
                type: string;
                description: string;
            };
            keepRecentTurns: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export declare const CHECKPOINT_FOCUS_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            phaseLabel: {
                type: string;
                description: string;
            };
            knowledgeSummary: {
                type: string;
                description: string;
            };
            verifiedFacts: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            fileRefs: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            artifactIds: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            outcome: {
                type: string;
                description: string;
            };
            keepRecentTurns: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export declare function getFocusToolDeclarations({ includeStartComplete, includeCheckpoint, }?: {
    includeCheckpoint?: boolean | undefined;
    includeStartComplete?: boolean | undefined;
}): any[];
export declare function isFocusKnowledgeTurn(turn?: any): boolean;
export declare function normalizeFocusState(raw?: any): {
    version: number;
    activePhase: {
        phaseId: string;
        phaseLabel: string;
        objective: string;
        targetScope: string[];
        startTurnIdx: number;
        startTurnHash: string;
        startedRound: number;
        startBytes: number;
        startedAt: string;
    } | null;
    knowledgeBlocks: any[];
    stats: {
        phasesStarted: number;
        phasesCompleted: number;
        totalPrunedTurns: number;
        totalPrunedBytes: number;
        knowledgeChars: number;
    };
};
export declare function renderFocusKnowledgeBlockMarkdown(knowledgeBlocks?: any[], activePhase?: any, { maxChars }?: {
    maxChars?: number | undefined;
}): string;
/**
 * Start a bracketed Focus exploration phase.
 */
export declare function startFocusPhase({ focusState, args, contents, round, protectedTailCount, }?: any): {
    focusState: {
        version: number;
        activePhase: {
            phaseId: string;
            phaseLabel: string;
            objective: string;
            targetScope: string[];
            startTurnIdx: number;
            startTurnHash: string;
            startedRound: number;
            startBytes: number;
            startedAt: string;
        } | null;
        knowledgeBlocks: any[];
        stats: {
            phasesStarted: number;
            phasesCompleted: number;
            totalPrunedTurns: number;
            totalPrunedBytes: number;
            knowledgeChars: number;
        };
    };
    phase: {
        phaseId: string;
        phaseLabel: string;
        objective: string;
        targetScope: string[];
        startTurnIdx: number;
        startTurnHash: string;
        startedRound: number;
        startBytes: any;
        startedAt: string;
    };
    result: {
        ok: boolean;
        phaseId: string;
        phaseLabel: string;
        objective: string;
        startTurnIdx: number;
        startedRound: number;
        previousPhaseReplaced: boolean;
    };
};
/**
 * Complete / checkpoint a Focus phase: distills verified findings into the persistent
 * `<focus-knowledge>` block and prunes verbose intermediate tool logs inside the bracket.
 */
export declare function consolidateFocusPhase({ focusState, toolName, args, contents, currentRound, protectedTailCount, keepRecentTurns, }?: any): {
    focusState: {
        version: number;
        activePhase: {
            phaseId: string;
            phaseLabel: string;
            objective: string;
            targetScope: string[];
            startTurnIdx: number;
            startTurnHash: string;
            startedRound: number;
            startBytes: number;
            startedAt: string;
        } | null;
        knowledgeBlocks: any[];
        stats: {
            phasesStarted: number;
            phasesCompleted: number;
            totalPrunedTurns: number;
            totalPrunedBytes: number;
            knowledgeChars: number;
        };
    };
    contents: any[];
    compacted: boolean;
    prunedTurnCount: number;
    prunedBytes: number;
    savedBytes: number;
    knowledgeBlock: {
        blockId: string;
        phaseId: string;
        phaseLabel: string;
        objective: string;
        summary: string;
        verifiedFacts: string[];
        fileRefs: string[];
        artifactIds: string[];
        outcome: "blocked" | "failed" | "partial" | "succeeded";
        startedRound: number;
        completedRound: number;
        prunedTurnCount: number;
        prunedBytes: number;
        digest61: string;
        createdAt: string;
    };
    knowledgeMarkdown: string;
    result: {
        ok: boolean;
        blockId: string;
        phaseId: string;
        phaseLabel: string;
        outcome: "blocked" | "failed" | "partial" | "succeeded";
        prunedTurns: number;
        prunedBytes: number;
        savedBytes: number;
        totalKnowledgeBlocks: number;
        totalPrunedTurns: number;
        knowledgeChars: number;
        comaProtectedPolicyCount: number;
        untrustedPrunedCount: number;
    };
};
//# sourceMappingURL=focus-compression.d.ts.map