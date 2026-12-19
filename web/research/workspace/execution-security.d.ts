/**
 * Pure runtime-agnostic execution security policy, sandboxed spawn helpers,
 * portable teleport/resume bundles, and IDE bridge config builders.
 */
export type PermissionMode = 'ask' | 'auto' | 'plan' | 'read-only';
export type PortableSurface = 'web' | 'cli' | 'ide' | 'desktop';
export interface PermissionPolicy {
    mode: PermissionMode;
    sandboxEnabled: boolean;
    networkIsolated: boolean;
    allowCompoundShellInSandbox: boolean;
    allowRules: string[];
    askRules: string[];
    denyRules: string[];
}
export declare const SANDBOX_DENIED_CREDENTIAL_SUBPATHS: string[];
export declare const DEFAULT_PERMISSION_POLICY: PermissionPolicy;
export declare function normalizePermissionMode(raw?: string): PermissionMode;
export declare function normalizePermissionPolicy(raw?: Partial<PermissionPolicy>): PermissionPolicy;
export declare function normalizePortableSurface(raw?: string): PortableSurface;
export declare function detectHardBlockedCommand(commandLine?: string): {
    blocked: boolean;
    reason: string;
};
export declare function evaluateExecutionPermission(policy?: Partial<PermissionPolicy>, { toolName, subject, commandLine, isEdit, }?: {
    toolName?: string;
    subject?: string;
    commandLine?: string;
    isEdit?: boolean;
}): {
    decision: 'allow' | 'ask' | 'deny';
    matchedRule: string;
    reason: string;
};
export declare function sanitizeSandboxEnv(env?: Record<string, any>): Record<string, string>;
export declare function buildSandboxedSpawnSpec({ backend, worktreeDir, execCwd, command, args, cwd, homeDir, existingCredPaths, sandboxEnabled, networkIsolated, allowLocalPorts, allowCompoundShell, compoundCommandLine, deniedPaths, }?: {
    backend?: string;
    worktreeDir?: string;
    execCwd?: string;
    command?: string;
    args?: string[];
    cwd?: string;
    homeDir?: string;
    existingCredPaths?: string[];
    sandboxEnabled?: boolean;
    networkIsolated?: boolean;
    allowLocalPorts?: number[];
    allowCompoundShell?: boolean;
    compoundCommandLine?: string;
    deniedPaths?: string[];
}): {
    spawnCommand: string;
    spawnArgs: string[];
    command: string;
    args: string[];
    cwd: string;
    worktreeDir: string;
    homeDir: string;
    sandboxEnabled: boolean;
    networkIsolated: boolean;
    allowLocalPorts: number[];
    deniedPaths: string[];
    wrapped: boolean;
    backend: string;
};
export declare function buildTeleportSessionBundle({ sessionId, workspaceId, branch, sourceSurface, targetSurface, threadId, threadTitle, recentTurns, modifiedFiles, }?: Record<string, any>): {
    version: number;
    bundleId: string;
    code: string;
    sessionId: string;
    workspaceId: string;
    branch: string;
    sourceSurface: PortableSurface;
    targetSurface: PortableSurface;
    threadId: string;
    threadTitle: string;
    recentTurns: any[];
    modifiedFiles: string[];
    createdAt: string;
};
export declare function validateTeleportSessionBundle(raw: any): {
    ok: boolean;
    error: string;
    bundle: any;
} | {
    error?: undefined;
    ok: boolean;
    bundle: any;
};
export declare function buildIdeIntegrationConfig(ide?: string, origin?: string): {
    ide: string;
    filename: string;
    config: {
        mcpServers: {
            aikb: {
                url: string;
            };
        };
        servers?: undefined;
    };
} | {
    ide: string;
    filename: string;
    config: {
        mcpServers?: undefined;
        servers: {
            name: string;
            transport: string;
            url: string;
        }[];
    };
} | {
    ide: string;
    filename: string;
    config: {
        mcpServers?: undefined;
        servers: {
            aikb: {
                type: string;
                url: string;
            };
        };
    };
};
//# sourceMappingURL=execution-security.d.ts.map