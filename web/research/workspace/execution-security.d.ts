/**
 * Pure runtime-agnostic Execution Security, Session Permission Modes,
 * Fine-Grained Pattern Rules (e.g. Bash(npm test:*)), OS-Level Sandbox Specs,
 * Local CLI / IDE Extension Descriptors, and Cross-Surface Teleport / Resume Bundles.
 * Zero Node/DOM globals.
 */
export type PermissionMode = 'manual' | 'accept_edits' | 'auto_bypass';
export declare const PERMISSION_MODES: PermissionMode[];
export type RuleAction = 'allow' | 'ask' | 'deny';
export type RuleToolClass = 'Bash' | 'Edit' | 'Write' | 'Read' | 'Web' | 'MCP' | 'Any';
export interface PermissionPatternRule {
    id: string;
    action: RuleAction;
    tool: RuleToolClass;
    pattern: string;
    raw: string;
    description?: string;
}
export interface PermissionPolicy {
    mode: PermissionMode;
    sandboxEnabled: boolean;
    allowCompoundShellInSandbox: boolean;
    networkIsolated: boolean;
    allowLocalPorts?: number[];
    allowRules: string[];
    askRules: string[];
    denyRules: string[];
    updatedAt?: string;
}
export interface ExecutionPermissionEvaluation {
    decision: RuleAction;
    mode: PermissionMode;
    matchedRule: string;
    reason: string;
    hardBlocked: boolean;
    toolClass: RuleToolClass;
    subject: string;
}
export type OsSandboxBackendId = 'bwrap' | 'sandbox-exec' | 'unshare' | 'constrained_exec';
export interface OsSandboxCapabilities {
    backend: OsSandboxBackendId;
    label: string;
    osIsolated: boolean;
    supportsCompoundShell: boolean;
    networkIsolated: boolean;
    filesystemConfined: boolean;
    availableBinaries: string[];
    notes: string;
}
export type PortableSurface = 'web' | 'cli' | 'desktop' | 'vscode' | 'jetbrains';
export declare const PORTABLE_SURFACES: PortableSurface[];
export interface TeleportSessionBundle {
    schemaVersion: 'aikb.teleport.v1';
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
    askRules?: string[];
    denyRules: string[];
    threadId: string;
    threadTitle: string;
    recentTurns: Array<{
        role: 'user' | 'assistant';
        text: string;
        at?: string;
    }>;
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
export interface IdeIntegrationConfig {
    ide: 'vscode' | 'jetbrains';
    displayName: string;
    extensionId: string;
    version: string;
    endpoints: {
        sessions: string;
        diff: string;
        diagnostics: string;
        exec: string;
        policy: string;
        teleport: string;
        resume: string;
    };
    commands: Array<{
        id: string;
        title: string;
        keybinding?: string;
        apiPath: string;
    }>;
    manifestJson: string;
    usageSteps: string[];
}
export declare const DEFAULT_PERMISSION_POLICY: PermissionPolicy;
export declare function normalizePermissionMode(raw?: string): PermissionMode;
export declare function getPermissionModeLabel(mode: PermissionMode): string;
export declare function normalizePortableSurface(raw?: string): PortableSurface;
/**
 * Parse a rule string such as `Bash(npm test:*)`, `Edit(src/**)`, or `deny:Bash(rm -rf:*)`.
 */
export declare function parsePermissionRule(rawRule?: string, defaultAction?: RuleAction): PermissionPatternRule | null;
/**
 * Match a pattern like `npm test:*`, `git status`, `src/**`, `*.ts` against a subject string.
 */
export declare function matchPermissionPattern(pattern?: string, subject?: string): boolean;
/**
 * Check for unconditional hard-blocked shell command patterns.
 */
export declare function detectHardBlockedCommand(commandLine?: string): {
    blocked: boolean;
    reason: string;
};
/**
 * Evaluate a tool/command request against the active permission policy.
 * Precedence: Hard-block > Deny rules > Ask rules > Allow rules > Session Mode default.
 */
export declare function evaluateExecutionPermission(policyInput: Partial<PermissionPolicy> | null | undefined, req: {
    toolName: string;
    subject: string;
    commandLine?: string;
    toolArgs?: Record<string, any>;
    isEdit?: boolean;
    isRead?: boolean;
    sandboxed?: boolean;
}): ExecutionPermissionEvaluation;
/**
 * Strip sensitive secret/token environment variables before spawning sandboxed child processes.
 */
export declare function sanitizeSandboxEnv(envObj?: Record<string, string | undefined>): Record<string, string>;
/**
 * Build a strictly parameterized (shell: false) spawn specification for an OS sandbox backend.
 * Never constructs an interpolated host shell string.
 */
export declare const SANDBOX_DENIED_CREDENTIAL_SUBPATHS: readonly ['.ssh', '.aws', '.config/gcloud', '.azure', '.gnupg', '.kube', '.docker', '.netrc', '.npmrc', '.pypirc'];
export declare function buildSandboxedSpawnSpec(opts: {
    backend: OsSandboxBackendId;
    worktreeDir: string;
    execCwd: string;
    command: string;
    args: string[];
    homeDir?: string;
    existingCredPaths?: string[];
    networkIsolated?: boolean;
    allowLocalPorts?: number[];
    allowCompoundShell?: boolean;
    compoundCommandLine?: string;
}): {
    spawnCommand: string;
    spawnArgs: string[];
    osIsolated: boolean;
    usedCompoundShell: boolean;
    backend: OsSandboxBackendId;
};
/**
 * Compute a deterministic non-cryptographic FNV-1a + length hex digest (runtime-agnostic)
 * for pure client/server bundle integrity validation when Node crypto is unavailable.
 */
export declare function computePortableBundleDigest(payload: Omit<TeleportSessionBundle, 'digest'>): string;
export declare function buildTeleportSessionBundle(input: {
    bundleId: string;
    handoffCode: string;
    sourceSurface?: PortableSurface;
    targetSurface?: PortableSurface;
    workspaceId?: string;
    sessionId?: string;
    title?: string;
    branch?: string;
    baseRef?: string;
    permissionMode?: PermissionMode;
    allowRules?: string[];
    askRules?: string[];
    denyRules?: string[];
    threadId?: string;
    threadTitle?: string;
    recentTurns?: Array<{
        role: 'user' | 'assistant';
        text: string;
        at?: string;
    }>;
    modifiedFiles?: string[];
    diffSummary?: {
        totalFiles: number;
        totalAdditions: number;
        totalDeletions: number;
    };
    diagnosticsSummary?: {
        errorCount: number;
        warningCount: number;
    };
    ttlMs?: number;
    nowMs?: number;
}): TeleportSessionBundle;
export declare function validateTeleportSessionBundle(raw: unknown, opts?: {
    nowMs?: number;
}): {
    ok: true;
    bundle: TeleportSessionBundle;
} | {
    ok: false;
    error: string;
};
export declare function buildIdeIntegrationConfig(ide: 'vscode' | 'jetbrains', origin?: string): IdeIntegrationConfig;
export declare function normalizePermissionPolicy(raw: Partial<PermissionPolicy> | null | undefined): PermissionPolicy;
//# sourceMappingURL=execution-security.d.ts.map