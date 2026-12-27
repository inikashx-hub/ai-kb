export declare const THREAD_STATUS_ORDER: string[];
export declare const THREAD_STATUS_META: Record<string, {
    label: string;
    shortLabel: string;
    tagClass: string;
}>;
export declare function isValidJobId(rawId: any): boolean;
export declare const VALID_WORKERS_DEV_HOST_RE: RegExp;
export declare const EDGE_RELAY_BAD_CHARS_RE: RegExp;
export declare function normalizeEdgeRelayUrl(rawUrl: any): string;
export declare function ensureThreadSchema(rawThread: any, opts?: any): any;
export declare function ensureCoordinatorThread(rawThreads: any[], todayStr?: string, opts?: any): any[];
export declare function getActiveThreadNodes(rawThread: any): any[];
export declare function getThreadHashropeStats(rawThread: any, allThreads?: any[]): {
    prefixHash: string;
    subtreeHash: string;
    parentPrefixHash: string;
    totalTurns: number;
    byteLength: number;
    tokenEst: number;
    height: number;
    uniqueNodes: number;
    uniqueLeaves: number;
    totalLogicalNodes: number;
    sharedNodes: number;
    sharedPrefixTurns: number;
    dedupedBytes: number;
    mode: string;
};
export declare function appendTurnPairToThread(rawThread: any, { userText, modelText, sources, toolCalls, attachments, isStreaming, isError, fallbackPrompt, }: any): {
    thread: any;
    userNode: {
        id: string;
        parentId: any;
        role: string;
        text: string;
        attachments?: import("./chat-attachments.js").ChatAttachmentMeta[] | undefined;
        isStreaming: boolean;
        isError: boolean;
        activeChildId: string;
    };
    modelNode: {
        id: string;
        parentId: string;
        role: string;
        text: string;
        isStreaming: boolean;
        isError: boolean;
        fallbackPrompt: string;
        sources: any[] | undefined;
        toolCalls: import("./routing-tools.js").NormalizedToolCallRecord[] | undefined;
        activeChildId: string;
    };
};
export declare function branchFromUserNode(rawThread: any, targetUserNodeId: string, newUserText: string, { sources, toolCalls, modelText, isStreaming }?: any): {
    thread: any;
    userNode: {
        id: string;
        parentId: any;
        role: string;
        text: string;
        isStreaming: boolean;
        isError: boolean;
        activeChildId: string;
    };
    modelNode: {
        id: string;
        parentId: string;
        role: string;
        text: string;
        isStreaming: boolean;
        isError: boolean;
        sources: any[] | undefined;
        toolCalls: import("./routing-tools.js").NormalizedToolCallRecord[] | undefined;
        activeChildId: string;
    };
};
export declare function retryFromModelNode(rawThread: any, targetModelNodeId: string, { sources, toolCalls, modelText, isStreaming }?: any): {
    thread: any;
    userNode: any;
    modelNode: {
        id: string;
        parentId: any;
        role: string;
        text: string;
        isStreaming: boolean;
        isError: boolean;
        sources: any;
        toolCalls: import("./routing-tools.js").NormalizedToolCallRecord[] | undefined;
        activeChildId: string;
    };
} | null;
export declare function switchNodeBranch(rawThread: any, nodeId: string, delta: number): any;
export declare function forkThreadFromNode(rawThread: any, upToNodeId?: string, newTitle?: string, todayStr?: string): any;
export declare function organizeThreadOverview(threads: any[], runtimeRunningIds?: Set<string>): {
    coordinator: any;
    groups: {
        label: string;
        shortLabel: string;
        tagClass: string;
        status: string;
        threads: any[];
    }[];
    workerCount: number;
    pinnedWorkers: any[];
};
export declare function parseSlashCommand(inputText?: string): {
    cmd: string;
    arg: string;
};
export declare function buildWorkerSteerDirective({ workerThread, directiveText, }?: {
    workerThread?: any;
    directiveText?: string;
}): string;
export declare function parseMultiTaskInput(rawText?: string): {
    title: string;
    prompt: string;
    topicScope: string;
    preferArtifact: boolean;
}[];
export declare function summarizeBatchProgress(threads: any[], runtimeRunningIds?: Set<string>, batchId?: string): {
    total: number;
    running: number;
    readyReview: number;
    waiting: number;
    idle: number;
    resolved: number;
    settled: number;
    allSettled: boolean;
    workers: any[];
};
export declare function buildSynthesisContext({ threads, batchId, goal, workerIds, focus, journey, semanticClusters, masteryDocs, retrievalSources, externalConflicts, retrievalQuery, projectMemory, instructions, maxChars, maxEvidenceSources, }?: any): {
    goal: string;
    synthesisQuery: string;
    workersIncluded: any[];
    workerCount: number;
    workerIds: any[];
    includedSources: any[];
    conflicts: any[];
    memoryNotes: string[];
    trackTags: string[];
    artifactRefs: {
        workerTitle: string;
        title: string;
        type: string;
    }[];
    radarContext: string;
    clusterContext: string;
    masteryContext: string;
    promptText: string;
    fallbackPrompt: string;
};
export declare function buildSynthesisVerificationQuery({ goal, focus, threads, batchId, workerIds, }?: {
    goal?: string;
    focus?: string;
    threads?: any[];
    batchId?: string;
    workerIds?: string[];
}): string;
export declare function isThreadBackgroundActive(rawThread: any): boolean;
export declare function applyBackgroundJobToThread(rawThread: any, targetNodeId: string, jobSnap: any, opts?: any): {
    thread: any;
    modelNode: any;
    settled: boolean;
    completedCleanly: boolean;
    waitingApproval?: undefined;
    waitingTakeover?: undefined;
    pausedResumable?: undefined;
} | {
    thread: any;
    modelNode: any;
    settled: boolean;
    waitingApproval: boolean;
    completedCleanly: boolean;
    waitingTakeover?: undefined;
    pausedResumable?: undefined;
} | {
    waitingApproval?: undefined;
    thread: any;
    modelNode: any;
    settled: boolean;
    waitingTakeover: boolean;
    completedCleanly: boolean;
    pausedResumable?: undefined;
} | {
    waitingApproval?: undefined;
    waitingTakeover?: undefined;
    thread: any;
    modelNode: any;
    settled: boolean;
    pausedResumable: boolean;
    completedCleanly: boolean;
};
export declare function pickWorkerToReduce(threads?: any[], activeId?: string): any;
export declare function removeWorkersFromList(threads?: any[], removeIds?: any, activeId?: string): {
    nextThreads: any[];
    removedThreads: any[];
    nextActiveId: string;
};
export declare function clearResolvedWorkers(threads?: any[], activeId?: string): {
    nextThreads: any[];
    removedThreads: any[];
    nextActiveId: string;
};
export declare function removeCustomArtifactById(artifacts?: any[], targetId?: string): {
    nextArtifacts: any[];
    removedArtifact: any;
};
export declare function removeSavedTrackEntry(entries?: any[], targetRaw?: string): {
    nextEntries: any[];
    removedEntry: any;
};
export declare function resolveSplitPaneThread(threads?: any[], primaryThreadId?: string, preferredSplitId?: string): any;
export declare function resolveSideMessageSources(sideMsg?: any, fallbackSources?: any[]): any[];
export declare function buildConversationMessagesFromNodes(nodes?: any[], latestUserText?: string, excludeNodeIds?: string[]): Array<{
    role: 'user' | 'model';
    text: string;
}>;
//# sourceMappingURL=thread-dag.d.ts.map