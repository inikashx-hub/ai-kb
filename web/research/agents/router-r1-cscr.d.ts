/**
 * Pure-ESM Router-R1 (arXiv:2506.09033) & CSCR Cost-Aware Contrastive Routing (arXiv:2508.12491).
 */
import { type PilotArmDefinition } from './pilot-bandit-router.js';
export declare const CSCR_ROUTER_VERSION = 1;
export declare const CSCR_DIM = 12;
export declare const STEP_ROLES: Readonly<{
    readonly PLANNING: 'planning';
    readonly CODE_SYNTHESIS: 'code_synthesis';
    readonly TOOL_OUTPUT_PARSING: 'tool_output_parsing';
    readonly SCHEMA_REPAIR: 'schema_repair';
    readonly ERROR_RECOVERY: 'error_recovery';
    readonly AGGREGATION_SYNTHESIS: 'aggregation_synthesis';
    readonly GENERAL_REASONING: 'general_reasoning';
}>;
export declare const DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES: Record<string, number[]>;
export declare const DEFAULT_CSCR_CONFIG: {
    kNeighbors: number;
    maxExperiences: number;
    contrastiveTemp: number;
    costPenaltyWeight: number;
    knnWeight: number;
    protoLearningRate: number;
};
export declare function l2Normalize(vec: number[]): number[];
export declare function cosineSimilarity(a: number[], b: number[]): number;
/**
 * Extract recent tool response diagnostics from conversation turns.
 */
export declare function inspectLastTurnToolSignals(activeContents?: any[]): {
    hasLastToolResponses: boolean;
    lastToolCount: number;
    lastToolNames: string[];
    lastToolOutputChars: number;
    lastTurnHadError: boolean;
    hasSchemaOrValidationErr: boolean;
    hasDeepLogicOrSecurityErr: boolean;
    hasCodeExecOrPatch: boolean;
    recentErrorRounds: number;
    totalToolCalls: number;
};
/**
 * Router-R1 Step-Role Classifier.
 */
export declare function classifyRoundStepRole({ round, activeContents, traceSteps, taskQuery, qbatFeatures, isFinalSynthesis, toolDeclarations, threadRole, }?: any): {
    stepRole: "aggregation_synthesis";
    recommendedTier: string;
    allowDowngrade: boolean;
    forceEscalate: boolean;
    confidence: number;
    reason: string;
    diagnostics: {
        hasLastToolResponses: boolean;
        lastToolCount: number;
        lastToolNames: string[];
        lastToolOutputChars: number;
        lastTurnHadError: boolean;
        hasSchemaOrValidationErr: boolean;
        hasDeepLogicOrSecurityErr: boolean;
        hasCodeExecOrPatch: boolean;
        recentErrorRounds: number;
        totalToolCalls: number;
    };
} | {
    stepRole: "schema_repair";
    recommendedTier: string;
    allowDowngrade: boolean;
    forceEscalate: boolean;
    confidence: number;
    reason: string;
    diagnostics: {
        hasLastToolResponses: boolean;
        lastToolCount: number;
        lastToolNames: string[];
        lastToolOutputChars: number;
        lastTurnHadError: boolean;
        hasSchemaOrValidationErr: boolean;
        hasDeepLogicOrSecurityErr: boolean;
        hasCodeExecOrPatch: boolean;
        recentErrorRounds: number;
        totalToolCalls: number;
    };
} | {
    stepRole: "error_recovery";
    recommendedTier: string;
    allowDowngrade: boolean;
    forceEscalate: boolean;
    confidence: number;
    reason: string;
    diagnostics: {
        hasLastToolResponses: boolean;
        lastToolCount: number;
        lastToolNames: string[];
        lastToolOutputChars: number;
        lastTurnHadError: boolean;
        hasSchemaOrValidationErr: boolean;
        hasDeepLogicOrSecurityErr: boolean;
        hasCodeExecOrPatch: boolean;
        recentErrorRounds: number;
        totalToolCalls: number;
    };
} | {
    stepRole: "code_synthesis";
    recommendedTier: string;
    allowDowngrade: boolean;
    forceEscalate: boolean;
    confidence: number;
    reason: string;
    diagnostics: {
        hasLastToolResponses: boolean;
        lastToolCount: number;
        lastToolNames: string[];
        lastToolOutputChars: number;
        lastTurnHadError: boolean;
        hasSchemaOrValidationErr: boolean;
        hasDeepLogicOrSecurityErr: boolean;
        hasCodeExecOrPatch: boolean;
        recentErrorRounds: number;
        totalToolCalls: number;
    };
} | {
    stepRole: "tool_output_parsing";
    recommendedTier: string;
    allowDowngrade: boolean;
    forceEscalate: boolean;
    confidence: number;
    reason: string;
    diagnostics: {
        hasLastToolResponses: boolean;
        lastToolCount: number;
        lastToolNames: string[];
        lastToolOutputChars: number;
        lastTurnHadError: boolean;
        hasSchemaOrValidationErr: boolean;
        hasDeepLogicOrSecurityErr: boolean;
        hasCodeExecOrPatch: boolean;
        recentErrorRounds: number;
        totalToolCalls: number;
    };
} | {
    stepRole: "planning";
    recommendedTier: string;
    allowDowngrade: boolean;
    forceEscalate: boolean;
    confidence: number;
    reason: string;
    diagnostics: {
        hasLastToolResponses: boolean;
        lastToolCount: number;
        lastToolNames: string[];
        lastToolOutputChars: number;
        lastTurnHadError: boolean;
        hasSchemaOrValidationErr: boolean;
        hasDeepLogicOrSecurityErr: boolean;
        hasCodeExecOrPatch: boolean;
        recentErrorRounds: number;
        totalToolCalls: number;
    };
} | {
    stepRole: "general_reasoning";
    recommendedTier: string;
    allowDowngrade: boolean;
    forceEscalate: boolean;
    confidence: number;
    reason: string;
    diagnostics: {
        hasLastToolResponses: boolean;
        lastToolCount: number;
        lastToolNames: string[];
        lastToolOutputChars: number;
        lastTurnHadError: boolean;
        hasSchemaOrValidationErr: boolean;
        hasDeepLogicOrSecurityErr: boolean;
        hasCodeExecOrPatch: boolean;
        recentErrorRounds: number;
        totalToolCalls: number;
    };
};
/**
 * CSCR Prompt Contrastive Encoder:
 * Encodes the current round step into the shared R^12 L2-normalized embedding space.
 */
export declare function encodeStepPromptContrastive({ stepRole, round, taskQuery, qbatFeatures, isFinalSynthesis, promptChars, toolCount, quotaPressure, diagnostics, }?: any): number[];
interface CscrExperience {
    model: string;
    stepRole: string;
    z: number[];
    reward: number;
    ok: boolean;
    atMs: number;
}
/**
 * Create a persistent CSCR Cost-Aware Contrastive Router.
 */
export declare function createCscrRouter({ initialState, persistFn, nowFn, config, armCatalog, }?: {
    initialState?: any;
    persistFn?: ((state: any) => void) | null;
    nowFn?: () => number;
    config?: Partial<typeof DEFAULT_CSCR_CONFIG>;
    armCatalog?: PilotArmDefinition[];
}): {
    routeStep: ({ primaryModel, fallbackModels, skippedModels, stepRoleInfo, round, activeContents, taskQuery, qbatFeatures, isFinalSynthesis, promptChars, toolCount, quotaPressure, threadRole, toolDeclarations, }?: any) => {
        selectedModel: any;
        orderedModels: string[];
        switchedFromPrimary: boolean;
        stepRole: any;
        recommendedTier: any;
        reason: any;
        zPrompt: number[];
        margin: number;
        neighborCount: number;
        modelScores: {
            model: string;
            tier: string;
            unitCost: number;
            protoSim: number;
            knnTerm: number;
            roleBonus: number;
            costPenalty: number;
            cscrScore: number;
        }[];
        routingElapsedMs: number;
    };
    recordContrastiveOutcome: ({ model, zPrompt, stepRole, ok, latencyMs, qualityScore, }?: any) => {
        model: string;
        stepRole: any;
        reward: number;
        experienceCount: number;
    } | null;
    getTelemetry: () => {
        version: number;
        dim: number;
        totalRoutes: number;
        experienceCount: number;
        roleDistribution: {
            [x: string]: number;
        };
        prototypes: {
            [k: string]: number[];
        };
    };
    loadState: (raw: any) => void;
    toJSON: () => {
        version: number;
        dim: number;
        totalRoutes: number;
        roleDistribution: {
            [x: string]: number;
        };
        prototypes: {
            [k: string]: number[];
        };
        experiences: CscrExperience[];
        updatedAtMs: number;
    };
    reset: () => void;
};
export {};
//# sourceMappingURL=router-r1-cscr.d.ts.map