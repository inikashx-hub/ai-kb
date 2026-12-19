export type PermissionMode = 'ask' | 'auto_edit' | 'allow' | 'plan' | 'deny';
export declare const SANDBOX_DENIED_CREDENTIAL_SUBPATHS: string[];
export declare const DEFAULT_PERMISSION_POLICY: {
    mode: PermissionMode;
    sandboxEnabled: boolean;
    networkIsolated: boolean;
    allowCompoundShellInSandbox: boolean;
    allowLocalPorts: number[];
    allowRules: string[];
    denyRules: string[];
    askRules: string[];
};
export declare function normalizePermissionMode(raw: any): PermissionMode;
export declare function normalizePermissionPolicy(raw?: any): {
    mode: PermissionMode;
    sandboxEnabled: boolean;
    networkIsolated: boolean;
    allowCompoundShellInSandbox: boolean;
    allowLocalPorts: any;
    allowRules: any;
    denyRules: any;
    askRules: any;
};
export declare function detectHardBlockedCommand(commandLine: string): {
    blocked: boolean;
    reason: string;
};
export declare function evaluateExecutionPermission(policyInput: any, req?: {
    toolName?: string;
    subject?: string;
    commandLine?: string;
    isRead?: boolean;
    sandboxed?: boolean;
}): {
    decision: 'deny';
    matchedRule: any;
    hardBlocked: boolean;
    mode: PermissionMode;
    reason: string;
} | {
    decision: 'allow';
    matchedRule: string;
    hardBlocked: boolean;
    mode: "allow" | "ask" | "auto_edit" | "plan";
    reason: string;
} | {
    decision: 'ask';
    matchedRule: any;
    hardBlocked: boolean;
    mode: "allow" | "ask" | "auto_edit";
    reason: string;
} | {
    decision: 'allow';
    matchedRule: any;
    hardBlocked: boolean;
    mode: "ask" | "auto_edit";
    reason: string;
};
export declare function sanitizeSandboxEnv(env?: Record<string, string | undefined>): Record<string, string>;
export declare function buildSandboxedSpawnSpec(input: {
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
}): {
    spawnCommand: string;
    spawnArgs: string[];
    isolated: boolean;
};
export declare function normalizePortableSurface(raw: any): string;
export declare function buildTeleportSessionBundle(input?: any): {
    version: number;
    exportedAt: string;
    sourceSurface: string;
    sessionId: string;
    threadId: string;
    branch: string;
    summary: string;
    files: any;
    metadata: any;
};
export declare function validateTeleportSessionBundle(bundle: any): {
    ok: boolean;
    error: string;
    bundle?: undefined;
} | {
    ok: boolean;
    bundle: any;
    error: string;
};
export declare function buildIdeIntegrationConfig(ide: string, origin?: string): {
    ide: string;
    serverUrl: string;
    mcpEndpoint: string;
    configFile: string;
    snippet: string;
};
//# sourceMappingURL=execution-security.d.ts.map