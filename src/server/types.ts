import type { Express, Request, Response } from 'express';

export type ThinkingLevelKey = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export interface KeyEntry {
  idx: number;
  apiKey: string;
}

export interface ServerEnvConfig {
  rootDir: string;
  port: number;
  host: string;
  deployPaths: {
    dataDir: string;
    sqlitePath: string;
    workspacesDir?: string;
    snapshotsDir?: string;
    [key: string]: any;
  };
  schedulerConfig: {
    enabled: boolean;
    pollIntervalMs: number;
    [key: string]: any;
  };
  localDataDbPath: string;
  allowedKbDirs: string[];
  mentorProfilePath: string;
}

export interface TenantAuthResult {
  ok: boolean;
  status?: number;
  error?: string;
  workspaceId: string;
  userId?: string;
  role?: string;
  mode?: string;
  [key: string]: any;
}

export interface ServerRuntimeContext {
  app: Express;
  config: ServerEnvConfig;
  serverCooldownTracker: any;
  coordinator: any;
  tenantObjectStore: any;
  pgPool: any;
  tenantDb: any;
  localEdge: any;
  serverJobStore: any;
  serverRunStore: any;
  distributedEnvReport: any;
  serverEgressProxy: any;
  dockerSandboxAdapter: any;
  microVmWorkerAdapter: any;
  serverSandbox: any;
  browserSessionRuntime: any;
  codingManager: any;
  companionManager: any;
  orchestrator: any;
  kernelRuntime?: any;
  mcpRegistry: any;
  mcpRegistriesByWorkspace: Map<string, any>;
  connectedBrowserClientWs: Set<any>;
  pendingBrowserClientRpcs: Map<string, any>;
  lastBrowserPreviewCache: Map<string, { dataUrl: string; ts: number }>;
  getServerAiClient: (opts?: { slotIndex?: number; apiKey?: string; apiVersion?: string; useVertex?: boolean }) => Promise<any>;
  getLiveAiClient: (apiKey: string) => any;
  getGeminiApiKeys: () => string[];
  getOrderedKeyEntries: (keys: string[], offset?: number, cooldownTracker?: any) => KeyEntry[];
  embedClausesServer: (
    clauses: string[],
    opts?: {
      keys?: string[] | null;
      workspaceId?: string;
      timeoutMs?: number;
      abortSignal?: AbortSignal | null;
      role?: 'query' | 'document';
      onError?: (err: unknown) => void;
    }
  ) => Promise<number[][]>;
  filterCandidatesServer: (opts?: any) => Promise<any>;
  runGenerateContentCascade: (opts: any) => Promise<any>;
  getCooldownTrackerForWorkspace: (workspaceId?: string) => any;
  getPilotRouterForWorkspace: (workspaceId?: string) => any;
  getCscrRouterForWorkspace: (workspaceId?: string) => any;
  getThunkPoolForWorkspace: (workspaceId?: string) => any;
  getSpeculativeCacheForWorkspace?: (workspaceId?: string) => any;
  getPlanCacheForWorkspace?: (workspaceId?: string) => any;
  getSleepComputeForWorkspace?: (workspaceId?: string) => any;
  triggerWorkspaceSleepComputeAsync?: (workspaceId?: string, opts?: any) => Promise<any>;
  getMcpRegistryForWorkspaceAsync: (workspaceId?: string) => Promise<any>;
  getMcpRegistryForWorkspace: (workspaceId?: string) => any;
  resolveEffectiveGeminiKeysForWorkspace: (workspaceId?: string) => Promise<{ keys: string[]; hasByok: boolean; byokKey: string }>;
  enforceTenantQuotaForRequest: (workspaceId?: string, opts?: any) => Promise<any>;
  resolveExpressTenantAuth: (req: Request, opts?: { minRole?: string; requireAuthenticatedIfLocked?: boolean }) => Promise<TenantAuthResult>;
  verifyExpressSameOrigin: (req: Request) => { ok: boolean; reason?: string };
  authorizeExpressSandboxRequest: (req: Request) => { ok: boolean; mode?: string; error?: string };
  authorizeExpressSandboxTenantRequest: (req: Request, requestedWorkspaceId?: any, minRole?: string) => Promise<TenantAuthResult>;
  resolveActiveDomainPackAsync: (requestedId?: string, workspaceId?: string) => Promise<any>;
  resolveActiveDomainPack: (requestedId?: string, workspaceId?: string) => any;
  resolveRequestDomainPackAsync: (req: Request, fallbackBody?: any, workspaceId?: string) => Promise<any>;
  resolveRequestDomainPack: (req: Request, fallbackBody?: any, workspaceId?: string) => any;
  resolveMergedWorkspaceTokens: (req?: Request | null, activePack?: any, seedTokens?: any, workspaceId?: string) => Promise<any>;
  buildTutorSystemPrompt: (opts?: any) => string;
  parseChatRequestParams: (body?: any, extra?: any) => any;
  runServerChatCascade: (opts?: any) => Promise<any>;
  resumeServerChatAfterApproval: (opts?: any) => Promise<any>;
  parseSynthesizeRequestParams: (body?: any, extra?: any) => any;
  runServerSynthesizeCascade: (opts?: any) => Promise<any>;
  getServerRuntimeReadiness: () => any;
  readQuotaTodaySnapshot: () => any;
  getActiveServerSandboxAdapter: () => any;
  resolveExpressRuntimeAdapter: (toolCtx?: any) => any;
  cacheBrowserPreview: (url?: string, dataUrl?: string) => void;
  dispatchBrowserClientToolLocally: (approval: any, timeoutMs?: number, workspaceId?: string) => Promise<any>;
  dispatchBrowserClientToolOverWs: (approval: any, timeoutMs?: number, workspaceId?: string) => Promise<any>;
  getCredentialBroker: () => any;
  ensureCredentialBrokerStarted: () => Promise<any>;
  bootstrapDistributedServer: () => Promise<any>;
  setWsGateway: (gw: any) => void;
  getWsGateway: () => any;
  getSkippedModels: () => any;
  getCooldownPairs: () => any;
  getDisabledKeySet: (keys: string[]) => Set<number>;
}

export type RouteRegistrar = (app: Express, ctx: ServerRuntimeContext) => void;

export type ExpressHandler = (req: Request, res: Response) => any;
