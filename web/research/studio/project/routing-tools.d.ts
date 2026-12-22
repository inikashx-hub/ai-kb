/**
 * Project 5-layer KB tool declarations, tool trace normalization,
 * and per-role Gemini model & reasoning-depth routing helpers.
 */
export declare const KB_TOOL_NAMES: string[];
export declare function getKbToolDeclarations(): ({
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            query: {
                type: string;
                description: string;
            };
            topicKey: {
                type: string;
                description: string;
            };
            subject: {
                type: string;
                description: string;
            };
            intent: {
                type: string;
                description: string;
            };
            outcomeFilter: {
                type: string;
                description: string;
            };
            dateFrom: {
                type: string;
                description: string;
            };
            dateTo: {
                type: string;
                description: string;
            };
            recencyDays: {
                type: string;
                description: string;
            };
            recencyBoost: {
                type: string;
                description: string;
            };
            exam: {
                type: string;
                description: string;
            };
            stage: {
                type: string;
                description: string;
            };
            syllabusNodes: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            topK: {
                type: string;
                description: string;
            };
            pattern?: undefined;
            mode?: undefined;
            maxPacks?: undefined;
            maxMatches?: undefined;
            urlOrDocId?: undefined;
            maxChars?: undefined;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            intent?: undefined;
            dateFrom?: undefined;
            dateTo?: undefined;
            recencyDays?: undefined;
            recencyBoost?: undefined;
            topK?: undefined;
            pattern: {
                type: string;
                description: string;
            };
            mode: {
                type: string;
                description: string;
            };
            topicKey: {
                type: string;
                description: string;
            };
            subject: {
                type: string;
                description: string;
            };
            outcomeFilter: {
                type: string;
                description: string;
            };
            exam: {
                type: string;
                description: string;
            };
            stage: {
                type: string;
                description: string;
            };
            syllabusNodes: {
                type: string;
                items: {
                    type: string;
                };
                description: string;
            };
            maxPacks: {
                type: string;
                description: string;
            };
            maxMatches: {
                type: string;
                description: string;
            };
            urlOrDocId?: undefined;
            query?: undefined;
            maxChars?: undefined;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            intent?: undefined;
            dateFrom?: undefined;
            dateTo?: undefined;
            recencyDays?: undefined;
            recencyBoost?: undefined;
            topK?: undefined;
            pattern?: undefined;
            mode?: undefined;
            outcomeFilter?: undefined;
            exam?: undefined;
            stage?: undefined;
            syllabusNodes?: undefined;
            maxPacks?: undefined;
            maxMatches?: undefined;
            topicKey: {
                type: string;
                description: string;
            };
            query: {
                type: string;
                description: string;
            };
            urlOrDocId?: undefined;
            maxChars?: undefined;
            subject?: undefined;
        };
        required?: undefined;
    };
} | {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            intent?: undefined;
            dateFrom?: undefined;
            dateTo?: undefined;
            recencyDays?: undefined;
            recencyBoost?: undefined;
            topK?: undefined;
            pattern?: undefined;
            mode?: undefined;
            outcomeFilter?: undefined;
            exam?: undefined;
            stage?: undefined;
            syllabusNodes?: undefined;
            maxPacks?: undefined;
            maxMatches?: undefined;
            topicKey?: undefined;
            urlOrDocId: {
                type: string;
                description: string;
            };
            query: {
                type: string;
                description: string;
            };
            maxChars: {
                type: string;
                description: string;
            };
            subject?: undefined;
        };
        required: string[];
    };
} | {
    name: string;
    description: string;
    parameters: {
        required?: undefined;
        type: string;
        properties: {
            intent?: undefined;
            dateFrom?: undefined;
            dateTo?: undefined;
            recencyDays?: undefined;
            recencyBoost?: undefined;
            topK?: undefined;
            pattern?: undefined;
            mode?: undefined;
            outcomeFilter?: undefined;
            exam?: undefined;
            stage?: undefined;
            syllabusNodes?: undefined;
            maxPacks?: undefined;
            maxMatches?: undefined;
            topicKey?: undefined;
            urlOrDocId?: undefined;
            query?: undefined;
            maxChars?: undefined;
            subject: {
                type: string;
                description: string;
            };
        };
    };
})[];
export interface NormalizedToolCallRecord {
    id: string;
    name: string;
    args: Record<string, any>;
    summary: string;
    layerLabel: string;
    status: string;
    durationMs: number;
    addedCiteKeys: string[];
}
export declare function normalizeToolCallRecord(rawTc: any, normalizeInterrupted?: boolean): NormalizedToolCallRecord | null;
export declare function normalizeToolCalls(rawList: any, normalizeInterrupted?: boolean): NormalizedToolCallRecord[];
export declare function upsertToolCallEvent(existingList: any[], incomingEvent: any): NormalizedToolCallRecord[];
export declare function formatToolArgsPreview(args: any): string;
export declare function formatToolTraceSummary(toolCalls?: any[]): {
    count: number;
    runningCount: number;
    addedCount: number;
    layersText: string;
    label: string;
};
export declare function extractGeminiFunctionCalls(candidateOrResponse: any): {
    content: any;
    functionCalls: {
        id?: string;
        name: string;
        args: Record<string, any>;
    }[];
    text: string;
};
export declare const ROLE_ROUTING_ROLES: string[];
export declare const SPECIALIST_ROLE_KEYS: string[];
export interface RoutableTextModelMeta {
    id: string;
    label: string;
    shortLabel: string;
    tier: string;
    paid: boolean;
    supportsXHigh: boolean;
}
export declare const ROUTABLE_TEXT_MODELS: RoutableTextModelMeta[];
export declare const DEFAULT_ROLE_ROUTING: {
    coordinator: {
        model: string;
        thinkingLevel: string;
    };
    worker: {
        model: string;
        thinkingLevel: string;
    };
    side: {
        model: string;
        thinkingLevel: string;
    };
    filter: {
        model: string;
        thinkingLevel: string;
        enabled: boolean;
    };
};
export declare const DEFAULT_SPECIALIST_ROLE_ROUTING: Record<string, {
    model: string;
    thinkingLevel: string;
}>;
export declare const ROLE_ROUTING_PRESETS: {
    balanced_free: {
        label: string;
        routing: {
            coordinator: {
                model: string;
                thinkingLevel: string;
            };
            worker: {
                model: string;
                thinkingLevel: string;
            };
            side: {
                model: string;
                thinkingLevel: string;
            };
            filter: {
                model: string;
                thinkingLevel: string;
                enabled: boolean;
            };
        };
    };
    deep_free: {
        label: string;
        routing: {
            coordinator: {
                model: string;
                thinkingLevel: string;
            };
            worker: {
                model: string;
                thinkingLevel: string;
            };
            side: {
                model: string;
                thinkingLevel: string;
            };
            filter: {
                model: string;
                thinkingLevel: string;
                enabled: boolean;
            };
        };
    };
    speed_quota: {
        label: string;
        routing: {
            coordinator: {
                model: string;
                thinkingLevel: string;
            };
            worker: {
                model: string;
                thinkingLevel: string;
            };
            side: {
                model: string;
                thinkingLevel: string;
            };
            filter: {
                model: string;
                thinkingLevel: string;
                enabled: boolean;
            };
        };
    };
};
export declare function normalizeRoutableModelId(rawModel: any, fallbackModel?: string, allowOff?: boolean): string;
export declare function normalizeRoleThinkingLevel(rawLevel: any, fallbackLevel?: string, allowXHigh?: boolean): string;
export declare function normalizeRoleRouting(raw: any): Record<string, any>;
export declare function buildRoleFallbackModels(primaryModel: string, role?: string): string[];
export declare function resolveRoleExecutionRoute(roleRouting: any, role?: string, overrides?: any): {
    role: string;
    primaryModel: any;
    thinkingLevel: any;
    enabled: boolean;
    fallbackModels: string[];
    isPaidModel: boolean;
};
export declare function formatCompactModelName(modelId?: string): string;
export declare function formatRoleRoutingSummary(roleRouting: any): string;
//# sourceMappingURL=routing-tools.d.ts.map