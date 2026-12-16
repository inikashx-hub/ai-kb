/**
 * REMem: Reasoning with Episodic Memory in Language Agents (arXiv:2602.13530, ICLR 2026).
 *
 * Two-phase episodic memory engine:
 *   Phase 1 (Offline): Time-aware episodic gist generation, atomic temporal-causal
 *     fact indexing, and directed temporal/causal link construction.
 *   Phase 2 (Online): Iterative multi-hop agentic graph retriever over temporal order,
 *     duration, and causality across study/mistake timelines.
 */
export declare const REMEM_VERSION = 1;
export declare const REMEM_TOOL_NAME = "query_episodic_timeline";
export declare const REMEM_CAUSAL_RELATIONS: Readonly<{
    readonly PRECEDES: 'PRECEDES';
    readonly CAUSES: 'CAUSES';
    readonly REMEDIATES: 'REMEDIATES';
    readonly RECURS_AS: 'RECURS_AS';
    readonly EVOLVES_INTO: 'EVOLVES_INTO';
}>;
export declare const REMEM_OUTCOME_TAGS: readonly ["BOTTLENECK", "SPEED_DRILL", "REGRESSED", "RECURRED", "IMPROVED", "RESOLVED", "CRUSHED", "NEUTRAL"];
export declare const REMEM_TIMELINE_TOOL_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            query: {
                type: string;
                description: string;
            };
            topicScope: {
                type: string;
                description: string;
            };
            entityKey: {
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
            maxHops: {
                type: string;
                description: string;
            };
            limitEpisodes: {
                type: string;
                description: string;
            };
            direction: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export declare function formatIsoDateUtc(ms?: number): string;
export declare function parseDurationMsFromText(text?: string, explicitDurationMs?: number): number;
export declare function extractOutcomeAndMetric(text?: string, rawMeta?: Record<string, any>): {
    outcomeTag: string;
    metricValue: number;
    metricUnit: string;
};
export declare function buildTimeAwareEpisodeGist(episode?: Record<string, any>): {
    episodeId: string;
    eventDateIso: string;
    occurredAtMs: number;
    durationMs: number;
    outcomeTag: string;
    metricValue: number;
    metricUnit: string;
    gistText: string;
};
export declare function extractAtomicFactsFromEpisode(episode?: Record<string, any>, { entities, edges }?: {
    entities?: any[];
    edges?: any[];
}): any[];
export declare function buildTemporalCausalLinksForEpisodes(episodes?: any[], { maxSpanDays }?: {
    maxSpanDays?: number;
}): any[];
export declare function analyzeRememQuery(query?: string, opts?: Record<string, any>): {
    query: string;
    tokens: string[];
    needsTemporalOrder: boolean;
    needsDuration: boolean;
    needsCausality: boolean;
    shouldActivateMultiHop: boolean;
    direction: string;
};
export declare function traverseRememGraphSync(opts?: Record<string, any>): any;
export declare function runRememAgenticRetriever(opts?: Record<string, any>): Promise<any>;
//# sourceMappingURL=remem-episodic.d.ts.map