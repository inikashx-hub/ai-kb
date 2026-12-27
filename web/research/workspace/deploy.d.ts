/**
 * Pure containerized cloud deployment & runtime path resolution module.
 * Generates 1-click deployment templates (Docker Compose, Render, Fly.io, Railway,
 * Cloudflare Workers) and summarizes sandbox + Chromium + Worker scheduler readiness.
 */
export interface DeployTargetPlatform {
    id: string;
    label: string;
    fileName: string;
    quickCommand: string;
    summary: string;
}
export interface DeployRequiredSecret {
    key: string;
    label: string;
    required: boolean;
    purpose: string;
}
export interface DeployDataPaths {
    dataDir: string;
    sqlitePath: string;
    mcpJsonPath: string;
    workspacesDir: string;
    snapshotsDir: string;
    browserProfilesDir: string;
}
export declare const DEPLOY_TARGET_PLATFORMS: DeployTargetPlatform[];
export declare const DEPLOY_REQUIRED_SECRETS: DeployRequiredSecret[];
export declare function resolveDeployDataPaths({ rootDir, env, }?: {
    rootDir?: string;
    env?: Record<string, string | undefined>;
}): DeployDataPaths;
export declare function resolveSchedulerConfig(env?: Record<string, string | undefined>): {
    enabled: boolean;
    pollIntervalMs: number;
};
export declare function buildRuntimeReadinessSummary({ browserCap, browserPool, browserIsolation, sandboxReady, dockerImage, sandboxIsolation, egressTlsMitmEnabled, schedulerEnabled, schedulerPollMs, dataDir, dataDirWritable, env, }?: {
    browserCap?: Record<string, any>;
    browserPool?: Record<string, any> | null;
    browserIsolation?: Record<string, any> | null;
    sandboxReady?: boolean;
    dockerImage?: string;
    sandboxIsolation?: Record<string, any> | null;
    egressTlsMitmEnabled?: boolean;
    schedulerEnabled?: boolean;
    schedulerPollMs?: number;
    dataDir?: string;
    dataDirWritable?: boolean;
    env?: Record<string, any>;
}): {
    ok: boolean;
    degraded: boolean;
    requiredSecretsConfigured: boolean;
    chromiumReady: boolean;
    browserWarm: boolean;
    browserPool: {
        warmCount: number;
        totalReuses: number;
        totalLaunches: number;
        idleTtlMs: number;
    } | null;
    browserRunner: string;
    browserIsolationMode: string;
    sharedBrowserPoolDisabled: boolean;
    microVmBrowserReady: boolean;
    chromePath: string;
    profilesPersistent: boolean;
    companionOptional: boolean;
    sandboxReady: boolean;
    sandboxMode: string;
    isolationTier: string;
    microVmWorkerAvailable: boolean;
    microVmDriver: string;
    kvmAvailable: boolean;
    runscAvailable: boolean;
    dockerAvailable: boolean;
    bwrapAvailable: boolean;
    requireIsolation: boolean;
    allowUnisolatedDev: boolean;
    egressTlsMitmEnabled: boolean;
    defaultNetworkPolicy: string;
    snapshotFormat: string;
    dockerImage: string;
    workerSchedulerActive: boolean;
    schedulerPollMs: number;
    dataDir: string;
    dataDirWritable: boolean;
    distributedTopology: {
        postgresConfigured: boolean;
        redisConfigured: boolean;
        objectStorageConfigured: boolean;
        firebaseAuthConfigured: boolean;
        multiTenantEnabled: boolean;
    };
    secretsChecklist: {
        key: string;
        label: string;
        required: boolean;
        purpose: string;
        configured: boolean;
    }[];
    configuredSecretsCount: number;
    totalSecretsCount: number;
};
export declare function buildDeploymentTemplates({ port, dataDir, appUrl, }?: {
    port?: number;
    dataDir?: string;
    appUrl?: string;
}): {
    docker_compose: {
        id: string;
        label: string;
        fileName: string;
        quickCommand: string;
        summary: string;
        content: string;
    };
    render: {
        id: string;
        label: string;
        fileName: string;
        quickCommand: string;
        summary: string;
        content: string;
    };
    fly_io: {
        id: string;
        label: string;
        fileName: string;
        quickCommand: string;
        summary: string;
        content: string;
    };
    cloudflare_workers: {
        id: string;
        label: string;
        fileName: string;
        quickCommand: string;
        summary: string;
        content: string;
    };
};
//# sourceMappingURL=deploy.d.ts.map