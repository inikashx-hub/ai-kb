/**
 * Pure runtime-agnostic Microkernel contract for isolating domain packs
 * (SBI PO, Code, Research, and future packs) over shared src/research/ primitives.
 * Zero Node/DOM globals.
 */
import type { DomainPack, WorkspaceSlotDef } from '../studio/domain-packs.js';
import type { LibOsTrustRole } from '../security/agent-libos.js';
import type { ProgentPolicy } from '../security/progent-policy.js';
import type { SlotConnectorProvider } from '../workspace/code-pack-connectors.js';
import type { CascadeAttemptStep } from '../agents/gemini-cascade.js';
export type PackProfile = 'study' | 'code' | 'research' | (string & {});
export interface PackCapabilities {
    showStudio: boolean;
    showAudioCoach: boolean;
    showCardsDueStat: boolean;
    showCodeWorkbench: boolean;
    showCodeSlashTools: boolean;
    showRepoConnectors: boolean;
    navPacksLabel: string;
    navJourneyLabel: string;
    mobileArtifactsLabel: string;
    moreMenuAriaLabel: string;
    packKindLabel: string;
}
export interface PackCommandSpec {
    name: string;
    description: string;
    scope: 'pack' | 'shared';
}
export interface PackToolPolicy {
    allowedTools: string[];
    deniedTools: string[];
    allowedDomains?: string[] | null;
    allowedReadPathPrefixes?: string[] | null;
    allowedWritePathPrefixes?: string[] | null;
    allowExternalNetwork: boolean;
    allowProcessExec: boolean;
    requireEndorsementForExec: boolean;
    onViolation: 'deny' | 'require_reauth';
    maxTimeoutMs?: number | null;
}
export interface PackMemoryPolicy {
    namespace: string;
    untrustedShareRatio: number;
    maxContextTokens: number;
    maxContextBytes: number;
    trustedPolicyTokens: number;
}
export interface PackRoutingProfile {
    primaryModel?: string;
    fallbackModels?: string[];
    thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
    preferFreeTier?: boolean;
}
export interface PackManifest {
    id: string;
    name: string;
    shortLabel: string;
    tagline: string;
    profile: PackProfile;
    version: number;
    isBuiltIn: boolean;
    uiEntry: string;
    connectorProviders: SlotConnectorProvider[];
    slots: WorkspaceSlotDef[];
    capabilities: PackCapabilities;
    commands: PackCommandSpec[];
    tools: PackToolPolicy;
    memory: PackMemoryPolicy;
    routing: PackRoutingProfile;
    domainPack: DomainPack;
}
export interface PackStorageBridgeGrant {
    id: string;
    fromPackId: string;
    toPackId: string;
    keyPrefix: string;
    reason: string;
    grantedBy: string;
    grantedAt: string;
    expiresAt?: string | null;
}
export interface KernelKvAdapter {
    get(namespacedKey: string): string | undefined | Promise<string | undefined>;
    set(namespacedKey: string, value: string): void | Promise<void>;
    delete(namespacedKey: string): boolean | Promise<boolean>;
    listKeys(prefix: string): string[] | Promise<string[]>;
}
export interface PackScopedStore {
    readonly packId: string;
    readonly namespace: string;
    get<T = unknown>(key: string): Promise<T | undefined>;
    set<T = unknown>(key: string, value: T): Promise<void>;
    delete(key: string): Promise<boolean>;
    listKeys(prefix?: string): Promise<string[]>;
    readFromBridge<T = unknown>(sourcePackId: string, key: string): Promise<{
        allowed: boolean;
        value?: T;
        reason?: string;
        grantId?: string;
    }>;
    exportSnapshot(): Promise<Record<string, unknown>>;
}
export interface ToolDispatchRequest {
    packId: string;
    runId: string;
    toolName: string;
    args?: Record<string, unknown>;
    authorRole?: LibOsTrustRole;
    claimedTrustRole?: LibOsTrustRole | '';
    confirmed?: boolean;
    effectClasses?: string[];
    workspaceProvenance?: Record<string, unknown> | null;
    targetArtifactProvenance?: Record<string, unknown> | null;
    targetContentsByPath?: Record<string, string> | null;
    ifcState?: Record<string, unknown> | null;
    policyOverride?: Partial<ProgentPolicy> | null;
    meta?: Record<string, unknown>;
}
export interface ToolDispatchResult<T = unknown> {
    allowed: boolean;
    decision: 'allow' | 'deny' | 'block' | 'require_reauth' | 'require_hitl';
    stage: 'pack' | 'allowlist' | 'progent' | 'libos' | 'handler' | 'done';
    policy: string;
    reason: string;
    requiresEndorsement?: boolean;
    requiresReauth?: boolean;
    requireHitl?: boolean;
    tampered?: boolean;
    output?: T;
    evidenceHash: string;
    evidenceSeq: number;
}
export type ToolHandler<TArgs = Record<string, unknown>, TResult = unknown> = (args: TArgs, context: {
    pack: PackManifest;
    store: PackScopedStore;
    runId: string;
    authorRole: LibOsTrustRole;
}) => TResult | Promise<TResult>;
export interface CompressionBudgetPlan {
    isolated: boolean;
    policyFloorProtected: boolean;
    totalMaxTokens: number;
    totalMaxBytes: number;
    trustedPolicyTokens: number;
    trustedPolicyBytes: number;
    remainingTokens: number;
    remainingBytes: number;
    untrustedShareRatio: number;
    untrustedMaxTokens: number;
    trustedWorkspaceMaxTokens: number;
    untrustedMaxBytes: number;
    trustedWorkspaceMaxBytes: number;
}
export interface RunRouteRequest {
    packId?: string;
    keys?: string[];
    workerOffset?: number;
    preferredKeyIndex?: number;
    skippedModels?: Set<string> | string[];
    cooldownPairs?: Set<string> | string[];
    disabledKeys?: Set<number> | number[];
    totalMaxTokens?: number;
    totalMaxBytes?: number;
    trustedPolicyTokens?: number;
    trustedPolicyBytes?: number;
}
export interface RunRoutePlan {
    packId: string;
    profile: PackProfile;
    uiEntry: string;
    memoryNamespace: string;
    primaryModel: string;
    fallbackModels: string[];
    thinkingLevel: string;
    modelSequence: CascadeAttemptStep[];
    compressionBudgets: CompressionBudgetPlan;
    allowedTools: string[];
    deniedTools: string[];
    allowedCommands: string[];
}
export interface KernelEvidenceEntry {
    runId: string;
    seq: number;
    opType: string;
    toolName: string;
    packId: string;
    decision: string;
    reason: string;
    actorRole: string;
    prevEvidenceHash: string;
    evidenceHash: string;
    ts: string;
    [key: string]: unknown;
}
export interface KernelOptions {
    kv?: KernelKvAdapter;
    sharedCommands?: PackCommandSpec[];
    toolHandlers?: Record<string, ToolHandler>;
    initialPackId?: string;
    now?: () => Date;
}
export interface Kernel {
    registerPack(manifest: PackManifest, options?: {
        replace?: boolean;
    }): PackManifest;
    unregisterPack(packId: string): boolean;
    getPack(packId: string): PackManifest | null;
    listPacks(): PackManifest[];
    setActivePack(packId: string): PackManifest;
    getActivePack(): PackManifest | null;
    canRunCommand(packId: string, command: string): {
        allowed: boolean;
        reason: string;
        command?: PackCommandSpec;
    };
    listCommandsForPack(packId: string): PackCommandSpec[];
    getPackStore(packId: string): PackScopedStore;
    grantBridge(input: Omit<PackStorageBridgeGrant, 'id' | 'grantedAt'> & {
        id?: string;
    }): PackStorageBridgeGrant;
    revokeBridge(grantId: string): boolean;
    listBridges(): PackStorageBridgeGrant[];
    registerToolHandler(toolName: string, handler: ToolHandler): void;
    derivePackProgentPolicy(packId: string, runId?: string, userIntentText?: string): ProgentPolicy;
    dispatchTool<T = unknown>(req: ToolDispatchRequest): Promise<ToolDispatchResult<T>>;
    verifyEvidence(): {
        ok: boolean;
        valid: boolean;
        entryCount: number;
        headEvidenceHash: string;
        brokenAtSeq: number | null;
        reason: string;
    };
    getEvidenceLog(): KernelEvidenceEntry[];
    computeCompressionBudgets(packId: string, overrides?: Partial<{
        totalMaxTokens: number;
        totalMaxBytes: number;
        trustedPolicyTokens: number;
        trustedPolicyBytes: number;
    }>): CompressionBudgetPlan;
    routeRun(req?: RunRouteRequest): RunRoutePlan;
}
//# sourceMappingURL=types.d.ts.map