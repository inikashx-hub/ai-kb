export type PermissionMode = 'auto' | 'auto_edit' | 'manual' | 'plan' | 'acceptEdits' | 'read_only';
export type PortableSurface = 'web' | 'cli' | 'ide' | 'mobile';
export interface PermissionPolicy {
    mode: PermissionMode;
    sandboxEnabled: boolean;
    networkIsolated: boolean;
    allowCompoundShellInSandbox: boolean;
    allowLocalPorts: number[];
    egressAllowlist: string[];
    preferMicroVm: boolean;
    allowRules: string[];
    askRules: string[];
    denyRules: string[];
    updatedAt?: string;
}
export declare const DEFAULT_EGRESS_NETWORK_POLICY = "offline";
export declare const DEFAULT_LINUX_SECCOMP_DENIED_SYSCALLS: readonly string[];
export declare const ALLOWED_PERMISSION_MODES: ReadonlySet<string>;
export declare const SANDBOX_DENIED_CREDENTIAL_SUBPATHS: readonly string[];
export declare const DEFAULT_PERMISSION_POLICY: PermissionPolicy;
export declare function normalizePermissionMode(raw: unknown): PermissionMode;
export declare function normalizePortableSurface(raw: unknown): PortableSurface;
export declare function normalizeEgressAllowlist(raw: unknown): string[];
export declare function normalizePermissionPolicy(raw?: any): PermissionPolicy;
export declare function detectHardBlockedCommand(commandLine: string): {
    blocked: boolean;
    reason: string;
    rule?: string;
};
export interface ExecutionPermissionEvaluation {
    decision: 'allow' | 'ask' | 'deny';
    mode: PermissionMode;
    matchedRule: string;
    reason: string;
    hardBlocked: boolean;
}
export declare function evaluateExecutionPermission(policyRaw: Partial<PermissionPolicy> | null | undefined, input?: {
    toolName?: string;
    subject?: string;
    commandLine?: string;
    isRead?: boolean;
    isEdit?: boolean;
    sandboxed?: boolean;
}): ExecutionPermissionEvaluation;
export declare function redactBrokeredSecretsFromOutput(text?: string, extraSecrets?: string[]): string;
export declare function sanitizeSandboxEnv(sourceEnv?: Record<string, any>, extraOpts?: {
    egressEnv?: Record<string, string> | null;
    networkPolicy?: string;
}): Record<string, string>;
export interface AllowlistedEgressResult {
    networkPolicy: 'offline' | 'allowlisted_egress';
    allowlistedDomains: string[];
    proxyActive: boolean;
    env: Record<string, string>;
}
export declare function buildAllowlistedEgressEnv(opts?: {
    networkIsolated?: boolean;
    allowlistedDomains?: string[];
    egressProxyUrl?: string;
    caCertPath?: string;
}): AllowlistedEgressResult;
export interface SandlockProfile {
    scheme: 'landlock_seccomp_v1';
    networkPolicy: 'offline' | 'allowlisted_egress';
    landlock: {
        readOnlyPaths: string[];
        readWritePaths: string[];
        deniedPaths: string[];
        abiTarget: number;
    };
    seccomp: {
        defaultAction: 'allow';
        denySyscalls: string[];
        noNewPrivs: true;
    };
    allowlistedDomains: string[];
    allowLocalPorts: number[];
}
export declare function buildSandlockProfile(opts: {
    worktreeDir: string;
    execCwd?: string;
    existingCredPaths?: string[];
    networkIsolated?: boolean;
    allowLocalPorts?: number[];
    egressProxyUrl?: string;
    allowlistedDomains?: string[];
}): SandlockProfile;
export declare function buildSandboxedSpawnSpec(opts: {
    backend?: string;
    worktreeDir: string;
    execCwd?: string;
    command: string;
    args?: string[];
    homeDir?: string;
    existingCredPaths?: string[];
    networkIsolated?: boolean;
    allowLocalPorts?: number[];
    allowCompoundShell?: boolean;
    compoundCommandLine?: string;
    egressProxyUrl?: string;
    egressCaCertPath?: string;
    allowlistedDomains?: string[];
    dockerImage?: string;
}): {
    spawnCommand: string;
    spawnArgs: string[];
    backend: string;
    osIsolated: boolean;
    networkPolicy: 'offline' | 'allowlisted_egress';
    sandlockProfile: SandlockProfile;
};
export interface TeleportSessionBundle {
    version: number;
    bundleId: string;
    handoffCode: string;
    createdAt: string;
    expiresAt: string;
    sourceSurface: PortableSurface;
    targetSurface: PortableSurface;
    workspaceId: string;
    sessionId: string;
    title: string;
    branch: string;
    baseRef: string;
    permissionMode: PermissionMode;
    allowRules: string[];
    askRules: string[];
    denyRules: string[];
    threadId: string;
    threadTitle: string;
    recentTurns: any[];
    modifiedFiles: string[];
    diffSummary: {
        totalFiles: number;
        totalAdditions: number;
        totalDeletions: number;
    };
    diagnosticsSummary: {
        errorCount: number;
        warningCount: number;
    };
    digest: string;
    serverSignature?: string;
}
export declare function computePortableBundleDigest(bundle?: Partial<TeleportSessionBundle>): string;
export declare function buildTeleportSessionBundle(input?: Partial<TeleportSessionBundle> & {
    nowMs?: number;
    ttlMs?: number;
}): TeleportSessionBundle;
export declare function validateTeleportSessionBundle(raw: unknown, opts?: {
    nowMs?: number;
}): {
    ok: boolean;
    bundle?: TeleportSessionBundle;
    error?: string;
};
export declare function buildIdeIntegrationConfig(ide?: string, origin?: string): {
    ide: string;
    displayName: string;
    endpoint: string;
    configPath: string;
    settings: {
        serverUrl: string;
        teleportEndpoint: string;
        resumeEndpoint: string;
        permissionMode: string;
        'aikb.coding.serverUrl'?: undefined;
        'aikb.coding.teleportEndpoint'?: undefined;
        'aikb.coding.resumeEndpoint'?: undefined;
        'aikb.coding.permissionMode'?: undefined;
    };
    installHint: string;
} | {
    ide: string;
    displayName: string;
    endpoint: string;
    configPath: string;
    settings: {
        serverUrl?: undefined;
        teleportEndpoint?: undefined;
        resumeEndpoint?: undefined;
        permissionMode?: undefined;
        'aikb.coding.serverUrl': string;
        'aikb.coding.teleportEndpoint': string;
        'aikb.coding.resumeEndpoint': string;
        'aikb.coding.permissionMode': string;
    };
    installHint: string;
};
export interface CredentialPromptDescriptor {
    promptId: string;
    sessionId: string;
    origin: string;
    url: string;
    allowedOrigins: string[];
    fields: string[];
    reason: string;
    requiresOutOfBandForm: true;
    echoedToChat: false;
    createdAt: string;
}
export declare function buildCredentialPromptDescriptor({ sessionId, url, reason, fields, allowedOrigins, nowMs, }?: {
    sessionId?: string;
    url?: string;
    reason?: string;
    fields?: string[];
    allowedOrigins?: string[];
    nowMs?: number;
}): CredentialPromptDescriptor;
export declare function buildUnifiedTasksSnapshot({ workspaceId, backgroundTasks, browserSessions, teleportBundles, codingSessions, nowMs, }?: {
    workspaceId?: string;
    backgroundTasks?: any[];
    browserSessions?: any[];
    teleportBundles?: any[];
    codingSessions?: any[];
    nowMs?: number;
}): {
    ok: boolean;
    workspaceId: string;
    counts: {
        runningTasks: number;
        totalTasks: number;
        pendingCredentialPrompts: number;
        teleportBundles: number;
        activeSessions: number;
    };
    tasks: {
        taskId: string;
        sessionId: string;
        kind: string;
        label: string;
        status: string;
        exitCode: any;
        durationMs: number;
        startedAt: string;
        finishedAt: string;
        canStop: boolean;
    }[];
    credentialPrompts: CredentialPromptDescriptor[];
    teleportBundles: {
        bundleId: string;
        handoffCode: string;
        sessionId: string;
        title: string;
        branch: string;
        sourceSurface: string;
        targetSurface: string;
        permissionMode: string;
        createdAt: string;
        expiresAt: string;
        expired: boolean;
        digestPrefix: string;
        cliResumeCommand: string;
        resumeSurfaces: string[];
    }[];
    sessions: {
        sessionId: string;
        title: string;
        branch: string;
        worktreeEpoch: number;
        isGitWorktree: boolean;
        updatedAt: string;
    }[];
    generatedAt: string;
};
//# sourceMappingURL=execution-security.d.ts.map