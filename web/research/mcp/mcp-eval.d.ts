export declare const MCP_FAULT_PROFILES: {
    id: string;
    label: string;
    description: string;
    retryable: boolean;
}[];
export declare const MCP_EVAL_SUITES: {
    id: string;
    label: string;
}[];
export declare function normalizeFaultInjectionConfig(cfg?: any): {
    mode: string;
    probability: number;
    recoverOnRetry: boolean;
    delayMs: number;
    warnings?: string[] | undefined;
};
export declare function isRetryableMcpFault(mode?: string): boolean;
export declare function evaluateInjectedMcpFault(faultCfg?: any, attempt?: number): {
    inject: boolean;
    recovered: boolean;
    delayMs: number;
    mode: string;
    retryable: boolean;
    message: string;
};
export declare function validateMcpToolOutputContract(result: any): {
    ok: boolean;
    error: string;
};
export declare function summarizeConnectorMetrics(entries?: any[]): {
    totalCalls: number;
    successCount: number;
    errorCount: number;
    recoveredCount: number;
    successRatePct: number;
    avgLatencyMs: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    lastFaultMode: string;
};
export declare function runMcpConnectorReliabilityBenchmark({ connector, allConnectors, executeToolFn, readResourceFn, suites, }?: {
    connector?: any;
    allConnectors?: any[];
    executeToolFn?: ((connectorId: string, toolName: string, args: any, opts: any) => Promise<any>) | null;
    readResourceFn?: ((connectorId: string, uri: string) => Promise<any>) | null;
    suites?: string[];
}): Promise<{
    runId: string;
    serverId: string;
    serverName: string;
    ranAt: string;
    durationMs: number;
    overallScorePct: number;
    passedCount: number;
    totalCount: number;
    dimensions: {
        id: string;
        label: string;
        passed: number;
        total: number;
        scorePct: number;
        avgLatencyMs: number;
    }[];
    cases: any[];
}>;
//# sourceMappingURL=mcp-eval.d.ts.map