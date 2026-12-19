import { type CodingToolDeclaration } from './coding-session.js';
export declare const REPO_RULE_FILENAMES: string[];
export declare function isRepoRuleFilename(name: string): boolean;
export declare function estimateTextTokens(text: string): number;
export interface RepoRuleEntry {
    path: string;
    name?: string;
    scope?: 'user' | 'root' | 'subdir';
    depth?: number;
    isLocal?: boolean;
    content: string;
}
export declare function layerRepoRuleFiles(entries?: RepoRuleEntry[], opts?: {
    maxTotalChars?: number;
}): {
    files: any[];
    totalChars: number;
    totalTokensEst: number;
    byScope: {
        user: number;
        root: number;
        subdir: number;
    };
    promptBlock: string;
};
export declare function isToolAllowedInPlanMode(toolName: string, mcpAccessLevel?: string): boolean;
export declare function filterToolsForPlanMode(tools?: CodingToolDeclaration[]): CodingToolDeclaration[];
export declare function parsePlanDraftFromResponse(text: string): {
    title: string;
    steps: string[];
    raw: string;
} | null;
export declare function computeContextBreakdown(input?: {
    maxTokens?: number;
    systemPrompt?: string;
    instructions?: string;
    repoRulesText?: string;
    repoRuleCount?: number;
    projectMemory?: string;
    messages?: any[];
    compactionSummary?: string;
    sources?: any[];
    toolDeclarations?: any[];
}): {
    maxTokens: number;
    usedTokens: any;
    remainingTokens: number;
    utilizationPct: number;
    repoRuleCount: number;
    buckets: {
        system: number;
        instructions: number;
        repoRules: number;
        memory: number;
        compactionSummary: number;
        messages: any;
        sources: any;
        tools: any;
    };
};
export declare function buildFocusedCompactionPrompt(messages?: any[], focus?: string): string;
export declare function buildDeterministicCompactionSummary(messages?: any[], focus?: string): string;
export declare function buildTurnCheckpointRecord(input: {
    checkpointId?: string;
    sessionId?: string;
    threadId?: string;
    turnIndex?: number;
    nodeCount?: number;
    lastNodeId?: string;
    label?: string;
    gitCommit?: string;
    gitBranch?: string;
    worktreeDirty?: boolean;
}): {
    checkpointId: string;
    sessionId: string;
    threadId: string;
    turnIndex: number;
    nodeCount: number;
    lastNodeId: string;
    label: string;
    gitCommit: string;
    gitBranch: string;
    worktreeDirty: boolean;
    createdAt: string;
};
export declare function computeRewindPreview(nodes?: any[], checkpoints?: any[], targetId?: string): {
    ok: boolean;
    error: string;
    target: any;
    keepCount: number;
    dropCount: number;
};
export declare function createClearUndoBuffer(thread: any): {
    threadId: string;
    nodes: any;
    activeRootId: any;
    compactionSummary: any;
    createdAt: number;
};
export declare function restoreClearedThread(thread: any, buf: any): boolean;
//# sourceMappingURL=repo-memory.d.ts.map