import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { DEFAULT_PRIMARY_TEXT_MODEL, formatGeminiError, isKeyAuthOrDisabledError, shouldRotateGeminiKey } from '../../server-keys.mjs';
import { executeServerKbTool } from '../../server-kb-tools.mjs';
import { createOrchestrationService } from '../../server-orchestrator.mjs';
import { attachWebSocketGateway } from '../../server-ws.mjs';
import { disposeAllWarmBrowsers } from '../../server-browser.mjs';
import { extractTransientWorkspaceTokens } from '../../web/lib/workspace-core.mjs';
import { ROOT_REAL, SERVER_ENV_CONFIG, SERVER_HOST, SERVER_PORT } from './config/env.js';
import { isAllowedPublicStaticPath } from './config/static-allowlist.js';
import { createWorkspaceRuntime } from './services/workspace-runtime.js';
import { createToolApprovalService } from './services/tool-approval.js';
import { createChatLoopService } from './services/chat-loop.js';
import { createKernelRuntime } from './services/kernel-runtime.js';
import { registerHealthDeployRoutes } from './routes/health-deploy.js';
import { registerWorkspaceProxyRoutes } from './routes/workspace-proxy.js';
import { registerBrowserTakeoverRoutes } from './routes/browser-takeover.js';
import { registerProjectChatRoutes } from './routes/project-chat.js';
import { registerDomainPackRoutes } from './routes/domain-packs.js';
import { registerEdgeRelayRoutes } from './routes/edge-relay.js';
import { registerMcpRoutes } from './routes/mcp.js';
import { registerSearchPackRoutes } from './routes/search-pack.js';
import { registerAudioDecisionRoutes } from './routes/audio-decisions.js';
import { registerSandboxCodingRoutes } from './routes/sandbox-coding.js';
import { registerShareRoutes } from './routes/shares.js';
import { registerPlaygroundRoutes } from './routes/playground.js';
import type { ServerRuntimeContext } from './types.js';
import { logSwallowed } from './services/error-log.js';

export function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '28mb',
      verify: (req: any, _res, buf) => {
        const url = String(req?.originalUrl || req?.url || '');
        if (
          url.includes('/events/ingest')
          || url.includes('/two-way/webhook')
          || url.includes('/reverse/rpc')
          || url.includes('/webhooks/')
        ) {
          req.rawBody = buf.toString('utf8');
        }
      },
    })
  );

  let orchestrator: any = null;
  let wsGateway: any = null;

  const wsRuntime = createWorkspaceRuntime({
    getOrchestrator: () => orchestrator,
    getWsGateway: () => wsGateway,
  });
  const ai = wsRuntime.aiRuntime;

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!wsRuntime.getLocalEdge() && !req.path.startsWith('/healthz')) {
      return res.status(503).json({
        error: 'AI KB server is initializing distributed clusters. Please retry in a few seconds.',
        code: 'SERVER_INITIALIZING',
      });
    }
    return next();
  });

  const kernelRuntime = createKernelRuntime();

  const toolApproval = createToolApprovalService({
    getGeminiApiKeys: ai.getGeminiApiKeys,
    getOrderedKeyEntries: ai.getOrderedKeyEntries,
    getServerAiClient: ai.getServerAiClient,
    serverCooldownTracker: ai.serverCooldownTracker,
    markKeyDisabled: ai.markKeyDisabled,
    getServerRunStore: wsRuntime.getServerRunStore,
    getServerSandbox: () => wsRuntime.serverSandbox,
    getDockerSandboxAdapter: wsRuntime.getDockerSandboxAdapter,
    getLocalEdge: wsRuntime.getLocalEdge,
    getLastBrowserPreviewCache: () => wsRuntime.lastBrowserPreviewCache,
    evaluateKernelTool: kernelRuntime.evaluateToolWithKernel,
  });

  const chatLoop = createChatLoopService({
    getLocalEdge: wsRuntime.getLocalEdge,
    getServerJobStore: wsRuntime.getServerJobStore,
    getServerRunStore: wsRuntime.getServerRunStore,
    getServerEgressProxy: wsRuntime.getServerEgressProxy,
    getServerSandbox: () => wsRuntime.serverSandbox,
    getDockerSandboxAdapter: wsRuntime.getDockerSandboxAdapter,
    getBrowserSessionRuntime: () => wsRuntime.browserSessionRuntime,
    getCodingManager: () => wsRuntime.codingManager,
    getConnectedBrowserClientWs: () => wsRuntime.connectedBrowserClientWs,
    getMcpRegistryForWorkspace: wsRuntime.getMcpRegistryForWorkspace,
    getMcpRegistryForWorkspaceAsync: wsRuntime.getMcpRegistryForWorkspaceAsync,
    getCooldownTrackerForWorkspace: wsRuntime.getCooldownTrackerForWorkspace,
    getPilotRouterForWorkspace: wsRuntime.getPilotRouterForWorkspace,
    getCscrRouterForWorkspace: wsRuntime.getCscrRouterForWorkspace,
    getThunkPoolForWorkspace: wsRuntime.getThunkPoolForWorkspace,
    getSpeculativeCacheForWorkspace: wsRuntime.getSpeculativeCacheForWorkspace,
    getPlanCacheForWorkspace: wsRuntime.getPlanCacheForWorkspace,
    getSleepComputeForWorkspace: wsRuntime.getSleepComputeForWorkspace,
    triggerWorkspaceSleepComputeAsync: wsRuntime.triggerWorkspaceSleepComputeAsync,
    getOrderedKeyEntries: ai.getOrderedKeyEntries,
    getServerAiClient: ai.getServerAiClient,
    ensureCredentialBrokerStarted: ai.ensureCredentialBrokerStarted,
    getCredentialBroker: ai.getCredentialBroker,
    embedClausesServer: ai.embedClausesServer,
    filterCandidatesServer: ai.filterCandidatesServer,
    resolveActiveDomainPack: wsRuntime.resolveActiveDomainPack,
    buildTutorSystemPrompt: wsRuntime.buildTutorSystemPrompt,
    readQuotaTodaySnapshot: wsRuntime.readQuotaTodaySnapshot,
    resolveExpressRuntimeAdapter: wsRuntime.resolveExpressRuntimeAdapter,
    dispatchBrowserClientToolOverWs: wsRuntime.dispatchBrowserClientToolOverWs,
    cacheBrowserPreview: wsRuntime.cacheBrowserPreview,
    toolApproval,
  });

  orchestrator = createOrchestrationService({
    defaultPrimaryModel: DEFAULT_PRIMARY_TEXT_MODEL,
    getServerJobStore: wsRuntime.getServerJobStore,
    getServerRunStore: wsRuntime.getServerRunStore,
    getLocalEdge: wsRuntime.getLocalEdge,
    getCoordinator: () => wsRuntime.coordinator,
    getMcpRegistryForWorkspaceAsync: wsRuntime.getMcpRegistryForWorkspaceAsync,
    getGeminiApiKeys: ai.getGeminiApiKeys,
    resolveEffectiveGeminiKeysForWorkspace: wsRuntime.resolveEffectiveGeminiKeysForWorkspace,
    enforceTenantQuotaForRequest: wsRuntime.enforceTenantQuotaForRequest,
    resolveExpressTenantAuth: wsRuntime.resolveExpressTenantAuth,
    verifyExpressSameOrigin: wsRuntime.verifyExpressSameOrigin,
    extractTransientWorkspaceTokens,
    resolveActiveDomainPack: wsRuntime.resolveActiveDomainPack,
    resolveActiveDomainPackAsync: wsRuntime.resolveActiveDomainPackAsync,
    resolveRequestDomainPackAsync: wsRuntime.resolveRequestDomainPackAsync,
    resolveMergedWorkspaceTokens: wsRuntime.resolveMergedWorkspaceTokens,
    parseChatRequestParams: chatLoop.parseChatRequestParams,
    parseSynthesizeRequestParams: chatLoop.parseSynthesizeRequestParams,
    runServerChatCascade: chatLoop.runServerChatCascade,
    runServerSynthesizeCascade: chatLoop.runServerSynthesizeCascade,
    resumeServerChatAfterApproval: chatLoop.resumeServerChatAfterApproval,
    formatGeminiError,
    getCredentialBroker: ai.getCredentialBroker,
    getEgressProxy: wsRuntime.getServerEgressProxy,
    getServerSandbox: () => wsRuntime.serverSandbox,
    getServerAiClient: ai.getServerAiClient,
  } as any);

  const ctx: ServerRuntimeContext = {
    app,
    config: SERVER_ENV_CONFIG,
    serverCooldownTracker: ai.serverCooldownTracker,
    coordinator: wsRuntime.coordinator,
    tenantObjectStore: wsRuntime.tenantObjectStore,
    get pgPool() {
      return wsRuntime.getPgPool();
    },
    get tenantDb() {
      return wsRuntime.getTenantDb();
    },
    get localEdge() {
      return wsRuntime.getLocalEdge();
    },
    get serverJobStore() {
      return wsRuntime.getServerJobStore();
    },
    get serverRunStore() {
      return wsRuntime.getServerRunStore();
    },
    get distributedEnvReport() {
      return wsRuntime.getDistributedEnvReport();
    },
    get serverEgressProxy() {
      return wsRuntime.getServerEgressProxy();
    },
    get dockerSandboxAdapter() {
      return wsRuntime.getDockerSandboxAdapter();
    },
    get microVmWorkerAdapter() {
      return wsRuntime.getMicroVmWorkerAdapter();
    },
    serverSandbox: wsRuntime.serverSandbox,
    browserSessionRuntime: wsRuntime.browserSessionRuntime,
    codingManager: wsRuntime.codingManager,
    companionManager: wsRuntime.companionManager,
    orchestrator,
    kernelRuntime,
    get mcpRegistry() {
      return wsRuntime.getMcpRegistry();
    },
    mcpRegistriesByWorkspace: wsRuntime.mcpRegistriesByWorkspace,
    connectedBrowserClientWs: wsRuntime.connectedBrowserClientWs,
    pendingBrowserClientRpcs: wsRuntime.pendingBrowserClientRpcs,
    lastBrowserPreviewCache: wsRuntime.lastBrowserPreviewCache,
    getServerAiClient: ai.getServerAiClient,
    getLiveAiClient: ai.getLiveAiClient,
    getGeminiApiKeys: ai.getGeminiApiKeys,
    getOrderedKeyEntries: ai.getOrderedKeyEntries,
    embedClausesServer: ai.embedClausesServer,
    filterCandidatesServer: ai.filterCandidatesServer,
    runGenerateContentCascade: ai.runGenerateContentCascade,
    getCooldownTrackerForWorkspace: wsRuntime.getCooldownTrackerForWorkspace,
    getPilotRouterForWorkspace: wsRuntime.getPilotRouterForWorkspace,
    getCscrRouterForWorkspace: wsRuntime.getCscrRouterForWorkspace,
    getThunkPoolForWorkspace: wsRuntime.getThunkPoolForWorkspace,
    getSpeculativeCacheForWorkspace: wsRuntime.getSpeculativeCacheForWorkspace,
    getPlanCacheForWorkspace: wsRuntime.getPlanCacheForWorkspace,
    getSleepComputeForWorkspace: wsRuntime.getSleepComputeForWorkspace,
    triggerWorkspaceSleepComputeAsync: wsRuntime.triggerWorkspaceSleepComputeAsync,
    getMcpRegistryForWorkspaceAsync: wsRuntime.getMcpRegistryForWorkspaceAsync,
    getMcpRegistryForWorkspace: wsRuntime.getMcpRegistryForWorkspace,
    resolveEffectiveGeminiKeysForWorkspace: wsRuntime.resolveEffectiveGeminiKeysForWorkspace,
    enforceTenantQuotaForRequest: wsRuntime.enforceTenantQuotaForRequest,
    resolveExpressTenantAuth: wsRuntime.resolveExpressTenantAuth,
    verifyExpressSameOrigin: wsRuntime.verifyExpressSameOrigin,
    authorizeExpressSandboxRequest: wsRuntime.authorizeExpressSandboxRequest,
    authorizeExpressSandboxTenantRequest: wsRuntime.authorizeExpressSandboxTenantRequest,
    resolveActiveDomainPackAsync: wsRuntime.resolveActiveDomainPackAsync,
    resolveActiveDomainPack: wsRuntime.resolveActiveDomainPack,
    resolveRequestDomainPackAsync: wsRuntime.resolveRequestDomainPackAsync,
    resolveRequestDomainPack: wsRuntime.resolveRequestDomainPack,
    resolveMergedWorkspaceTokens: wsRuntime.resolveMergedWorkspaceTokens,
    buildTutorSystemPrompt: wsRuntime.buildTutorSystemPrompt,
    parseChatRequestParams: chatLoop.parseChatRequestParams,
    runServerChatCascade: chatLoop.runServerChatCascade,
    resumeServerChatAfterApproval: chatLoop.resumeServerChatAfterApproval,
    parseSynthesizeRequestParams: chatLoop.parseSynthesizeRequestParams,
    runServerSynthesizeCascade: chatLoop.runServerSynthesizeCascade,
    getServerRuntimeReadiness: wsRuntime.getServerRuntimeReadiness,
    readQuotaTodaySnapshot: wsRuntime.readQuotaTodaySnapshot,
    getActiveServerSandboxAdapter: wsRuntime.getActiveServerSandboxAdapter,
    resolveExpressRuntimeAdapter: wsRuntime.resolveExpressRuntimeAdapter,
    cacheBrowserPreview: wsRuntime.cacheBrowserPreview,
    dispatchBrowserClientToolLocally: wsRuntime.dispatchBrowserClientToolLocally,
    dispatchBrowserClientToolOverWs: wsRuntime.dispatchBrowserClientToolOverWs,
    getCredentialBroker: ai.getCredentialBroker,
    ensureCredentialBrokerStarted: ai.ensureCredentialBrokerStarted,
    bootstrapDistributedServer: wsRuntime.bootstrapDistributedServer,
    setWsGateway: (gw: any) => {
      wsGateway = gw;
    },
    getWsGateway: () => wsGateway,
    getSkippedModels: ai.getSkippedModels,
    getCooldownPairs: ai.getCooldownPairs,
    getDisabledKeySet: ai.getDisabledKeySet,
  };

  orchestrator.mountOrchestrationRoutes(app);

  registerHealthDeployRoutes(app, ctx);
  registerWorkspaceProxyRoutes(app, ctx);
  registerBrowserTakeoverRoutes(app, ctx);
  registerProjectChatRoutes(app, ctx);
  registerDomainPackRoutes(app, ctx);
  registerEdgeRelayRoutes(app, ctx);
  registerMcpRoutes(app, ctx);
  registerSearchPackRoutes(app, ctx);
  registerAudioDecisionRoutes(app, ctx);
  registerSandboxCodingRoutes(app, ctx);
  registerShareRoutes(app, ctx);
  registerPlaygroundRoutes(app, ctx);

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!isAllowedPublicStaticPath(req.path)) {
      return res.status(404).type('text/plain').send('Not Found');
    }
    return next();
  });

  app.use(
    express.static(ROOT_REAL, {
      dotfiles: 'ignore',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.md') || filePath.endsWith('.txt')) {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        }
      },
    })
  );

  app.get('/', (_req: Request, res: Response) => {
    res.sendFile(path.join(ROOT_REAL, 'index.html'));
  });

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[express] Unhandled route error:', err?.stack || err?.message || err);
    if (res.headersSent) return;
    const status = Number(err?.status || err?.statusCode || 500);
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: String(err?.message || 'Internal server error'),
    });
  });

  const server = http.createServer(app);
  wsGateway = attachWebSocketGateway({
    server,
    rootReal: ROOT_REAL,
    getLocalEdge: wsRuntime.getLocalEdge,
    getCoordinator: () => wsRuntime.coordinator,
    getMcpRegistryForWorkspaceAsync: wsRuntime.getMcpRegistryForWorkspaceAsync,
    getCooldownTrackerForWorkspace: wsRuntime.getCooldownTrackerForWorkspace,
    enforceTenantQuotaForRequest: wsRuntime.enforceTenantQuotaForRequest,
    resolveActiveDomainPackAsync: wsRuntime.resolveActiveDomainPackAsync,
    verifyExpressSameOrigin: wsRuntime.verifyExpressSameOrigin,
    getOrderedKeyEntries: ai.getOrderedKeyEntries,
    getLiveAiClient: ai.getLiveAiClient,
    formatGeminiError,
    isKeyAuthOrDisabledError,
    shouldRotateGeminiKey,
    executeServerKbTool,
    browserSessionRuntime: wsRuntime.browserSessionRuntime,
    codingManager: wsRuntime.codingManager,
    companionManager: wsRuntime.companionManager,
    connectedBrowserClientWs: wsRuntime.connectedBrowserClientWs,
    pendingBrowserClientRpcs: wsRuntime.pendingBrowserClientRpcs,
  } as any);

  process.on('unhandledRejection', (reason: any) => {
    console.error('[server] Unhandled promise rejection:', reason?.stack || reason?.message || reason);
  });

  server.on('error', (err: any) => {
    console.error(`[startup] HTTP server error on ${SERVER_HOST}:${SERVER_PORT}:`, err?.stack || err?.message || err);
    process.exitCode = 1;
  });

  wsRuntime
    .bootstrapDistributedServer()
    .then(() => {
      server.listen(SERVER_PORT, SERVER_HOST, () => {
        console.log(`AI KB server listening at http://${SERVER_HOST}:${SERVER_PORT}`);
        setTimeout(() => {
          void orchestrator.reapStaleAndRecoverOnBoot();
        }, 1500).unref?.();
        orchestrator.startReaper();
      });
    })
    .catch((err: any) => {
      console.error('[startup] Failed to bootstrap distributed runtime:', err);
      process.exitCode = 1;
    });

  const shutdownBrowserPools = () => {
    orchestrator.stopReaper();
    const forceExitTimer = setTimeout(() => process.exit(0), 4000);
    forceExitTimer.unref?.();
    void (async () => {
      try {
        await orchestrator.checkpointAndDrainForShutdown?.();
      } catch (err) {
        console.warn('[shutdown] checkpointAndDrainForShutdown failed:', (err as Error)?.message || err);
      }
      try {
        wsGateway?.close?.();
      } catch (_err) { logSwallowed('index:L345', _err); }
      try {
        server.closeAllConnections?.();
      } catch (_err) { logSwallowed('index:L348', _err); }
      try {
        server.close();
      } catch (_err) { logSwallowed('index:L351', _err); }
      try {
        await wsRuntime.getServerJobStore()?.flushPendingWrites?.();
      } catch (_err) { logSwallowed('index:L354', _err); }
      try {
        await wsRuntime.getServerRunStore()?.flushPendingWrites?.();
      } catch (_err) { logSwallowed('index:L357', _err); }
      try {
        await wsRuntime.getLocalEdge()?.flushPendingWrites?.();
      } catch (_err) { logSwallowed('index:L360', _err); }
      for (const reg of wsRuntime.mcpRegistriesByWorkspace.values()) {
        try {
          await reg?.flushPendingWrites?.();
        } catch (_err) { logSwallowed('index:L364', _err); }
        try {
          reg?.close?.();
        } catch (_err) { logSwallowed('index:L367', _err); }
      }
      await Promise.allSettled([
        Promise.resolve(wsRuntime.codingManager?.dispose?.()),
        Promise.resolve(ai.getCredentialBroker()?.close?.()),
        Promise.resolve(wsRuntime.getServerEgressProxy()?.close?.()),
        Promise.resolve(wsRuntime.browserSessionRuntime?.dispose?.()),
        Promise.resolve(disposeAllWarmBrowsers?.()),
        Promise.resolve(wsRuntime.getLocalEdge()?.close?.()),
        Promise.resolve(wsRuntime.coordinator?.close?.()),
        Promise.resolve(wsRuntime.getPgPool()?.end?.()),
      ]);
      clearTimeout(forceExitTimer);
      process.exit(0);
    })();
  };

  process.once('SIGTERM', shutdownBrowserPools);
  process.once('SIGINT', shutdownBrowserPools);

  return { app, server, ctx };
}

startServer();
