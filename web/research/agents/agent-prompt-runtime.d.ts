/**
 * agent-prompt-runtime.ts
 *
 * Shared pure-ESM system prompt builder, artifact/memory/wait parsers,
 * workspace OAuth token merging, and checkpoint token sanitization.
 * Extracted from agent-runtime.ts to keep runtime domains modular.
 */
import { extractTrackTags } from '../studio/project-helpers.js';
export { extractTrackTags };
interface McpConnectorLike {
    id?: string;
    name?: string;
    enabled?: boolean;
    transport?: string;
    tools?: Array<{
        name?: string;
        [key: string]: unknown;
    }>;
    [key: string]: unknown;
}
interface PromptSourceLike {
    citeKey?: string;
    title?: string;
    relPath?: string;
    text?: string;
    [key: string]: unknown;
}
export declare function parseMemoryNotes(rawText: string): {
    cleanText: string;
    notes: string[];
};
export declare function mergeMemoryLines(existing: string, additions: string[], maxChars?: number): string;
export declare function parseWaitTag(rawText: string): {
    cleanText: string;
    waitRequest: null;
    pendingWait: boolean;
};
export interface ParsedArtifact {
    id: string;
    title: string;
    type: string;
    content: string;
}
export declare function parseArtifacts(rawText: string, idPrefix?: string, { artifactLabel }?: {
    artifactLabel?: string;
}): {
    cleanText: string;
    artifacts: ParsedArtifact[];
};
/**
 * Resolve effective Google Workspace OAuth tokens by merging ephemeral request
 * headers/body tokens over sealed Vault tokens (only when same-origin/internal).
 */
export declare function resolveMergedWorkspaceTokensCore({ request, activePack, seedTokens, resolveVaultedTokensAsync, allowVault, preferTransient, }?: {
    request?: unknown;
    activePack?: {
        id?: string;
        workspaceSlots?: unknown;
        [key: string]: unknown;
    } | null;
    seedTokens?: Record<string, string> | null;
    resolveVaultedTokensAsync?: ((ctx: {
        packId?: string;
        slotDefs?: unknown;
    }) => Promise<Record<string, string>>) | null;
    allowVault?: boolean;
    preferTransient?: boolean;
}): Promise<Record<string, string>>;
/**
 * Shared system prompt builder across Express and Cloudflare Worker tutors.
 */
export declare function buildTutorSystemPromptLayoutCore({ instructions, sources, conflicts, preferArtifact, visualArtifacts, projectMemory, knowledgeGraphContext, threadRole, toolsEnabled, mcpConnectors, activePack, maxSources, maxSourceChars, readDiskSource, priorSourceOrder, standingRulesPrompt, securityPolicyParts, trustedPolicyParts, untrustedDynamicSections, codingSessionContext, repoRulesContext, planMode, socraticFrictionContext, maxTotalChars, untrustedDynamicMaxChars, }?: {
    instructions?: string;
    sources?: PromptSourceLike[];
    conflicts?: Array<{
        recencyNote?: string;
        [key: string]: unknown;
    }>;
    preferArtifact?: boolean;
    visualArtifacts?: boolean;
    projectMemory?: string;
    knowledgeGraphContext?: string;
    threadRole?: string;
    toolsEnabled?: boolean;
    mcpConnectors?: McpConnectorLike[];
    activePack?: {
        id?: string;
        name?: string;
        persona?: Record<string, string | undefined>;
        [key: string]: unknown;
    } | null;
    maxSources?: number;
    maxSourceChars?: number;
    readDiskSource?: ((relPath: string) => string) | null;
    priorSourceOrder?: string[];
    standingRulesPrompt?: string;
    securityPolicyParts?: string[];
    trustedPolicyParts?: string[];
    untrustedDynamicSections?: Array<{
        heading: string;
        body: string;
    }>;
    codingSessionContext?: string;
    repoRulesContext?: string;
    planMode?: boolean;
    socraticFrictionContext?: string;
    maxTotalChars?: number;
    untrustedDynamicMaxChars?: number;
}): {
    systemInstruction: string;
    prefixText: string;
    deltaText: string;
    staticPrefixHash: string;
    fullSystemHash: string;
    deduplicatedSourceCount: number;
    prefixBytes: number;
    deltaBytes: number;
    comaPartition: {
        isolated: boolean;
        policyFloorProtected: boolean;
        truncatedDynamicChars: number;
        budgets: unknown;
    };
    sourceOrder: string[];
} | {
    systemInstruction: string;
    prefixText: string;
    deltaText: string;
    staticPrefixHash: string;
    fullSystemHash: string;
    deduplicatedSourceCount: number;
    prefixBytes: number;
    deltaBytes: number;
    comaPartition: {
        isolated: boolean;
        policyFloorProtected: boolean;
        truncatedDynamicChars: number;
        budgets: {
            policyFloorProtected: boolean;
            maxTotalChars: number;
            trustedPolicyChars: number;
            trustedWorkspaceChars: number;
            untrustedDynamicChars: number;
            untrustedDynamicMaxChars: number;
        };
    };
    sourceOrder: any[];
};
export declare function buildTutorSystemPromptCore(opts?: Parameters<typeof buildTutorSystemPromptLayoutCore>[0]): string;
/**
 * Strip raw tokens, API keys, and headers from checkpoint / serialized toolCtx objects,
 * replacing them with opaque enclave handle markers when present.
 */
export declare function sanitizeCheckpointTokens(value: unknown, depth?: number): unknown;
//# sourceMappingURL=agent-prompt-runtime.d.ts.map