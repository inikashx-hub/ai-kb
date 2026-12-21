export declare function wrapExecuteCallBatchWithSelfHealing({ executeCallBatch, controller, toolDeclarations, resolveToolDeclarations, resolveToolAccessLevel, refreshDriftedSchemaFn, repairArgsWithModelFn, isAborted, sleepFn, onSelfHealingEvent, onSchemaDriftDetected, }: {
    executeCallBatch: any;
    controller?: any;
    toolDeclarations?: any[];
    resolveToolDeclarations?: any;
    resolveToolAccessLevel?: any;
    refreshDriftedSchemaFn?: any;
    repairArgsWithModelFn?: any;
    isAborted?: () => boolean;
    sleepFn?: ((ms: number) => Promise<void>) | null;
    onSelfHealingEvent?: any;
    onSchemaDriftDetected?: any;
}): any;
export declare function wrapExecuteCallBatchWithSpeculativeCache({ executeCallBatch, speculativeCache, workspaceId, executePrefetchRead, isAborted, onSpeculativeCacheHit, onSpeculativePrefetch, }: {
    executeCallBatch: any;
    speculativeCache?: any;
    workspaceId?: string;
    executePrefetchRead?: any;
    isAborted?: () => boolean;
    onSpeculativeCacheHit?: any;
    onSpeculativePrefetch?: any;
}): any;
export declare const FOCUS_TRIGGER_TOOL_RE: RegExp;
export declare function normalizeHarnessInputTurns(contents?: unknown): unknown;
export declare function mergeHarnessToolDeclarations({ decls, enableFocusTools, enableDtocTools, hasFocusState, hasDtocEntries, hasFetchArtifact, }: {
    decls?: Array<{
        name?: string;
        [key: string]: unknown;
    }>;
    enableFocusTools?: boolean | "always";
    enableDtocTools?: boolean | "always";
    hasFocusState?: boolean;
    hasDtocEntries?: boolean;
    hasFetchArtifact?: boolean;
}): {
    [key: string]: unknown;
    name?: string;
}[];
export declare function estimateHarnessPromptChars(systemInstruction?: string, arr?: unknown[]): number;
export declare function buildManagedLoopStepMeta({ targetStep, primaryModel, requestedLevel, decision, extraPlan, }: {
    targetStep: {
        model: string;
    };
    primaryModel: string;
    requestedLevel: string;
    decision?: {
        switchedFromPrimary?: boolean;
        decisionReason?: string;
        hardnessScore?: number;
        quotaPressure?: number;
        effectiveDual?: number;
    } | null;
    extraPlan?: {
        stepRole?: string;
        stepRoleInfo?: {
            reason?: string;
        } | null;
        cscrDecision?: {
            margin?: number | null;
        } | null;
    } | null;
}): {
    model: string;
    fallbackFrom: string;
    thinkingLevel: string;
    requestedThinkingLevel: string;
    proactiveRouted?: boolean | undefined;
    routingReason?: string | undefined;
    routingHardness?: number | undefined;
    routingQuotaPressure?: number | undefined;
    routingDualLambda?: number | undefined;
    stepRole?: string | undefined;
    stepRoleReason?: string | undefined;
    cscrMargin?: number | null | undefined;
};
//# sourceMappingURL=harness-wrappers.d.ts.map