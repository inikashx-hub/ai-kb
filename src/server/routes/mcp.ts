import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { Express, NextFunction, Request, Response } from 'express';
import {
  MCP_APP_HTML_MIME,
  MCP_STUDY_APPS_CSP,
  applyDeclarativeUiAction,
  buildDoubleIsolatedIframeSrcdoc,
  buildDynamicArtifactCsp,
  canRenderMcpAppsUi,
  classifyBridgeActionTier,
  compileMcpWebSurfaceTools,
  formatProvenanceMcpContext,
  isMcpAppsUiContent,
  isMcpUiResourceUri,
  isStudyArtifactUri,
  renderMcpUiResourceToSrcdoc,
  renderStudyArtifactHtml,
  validateStudyBridgeJsonRpcMessage,
} from '../../../web/lib/mcp-protocol-core.mjs';
import type { ServerRuntimeContext } from '../types.js';
import {
  type JsonRecord,
  type McpConnectorLike,
  asRecord,
  createMcpSurfaceRegistry,
  toErrorMessage,
} from './mcp-route-helpers.js';
import {
  invalidateRavCache,
  runClosedLoopStudyRavVerification,
} from '../services/study-rav-runner.js';
import { registerMcpOAuthRoutes } from './mcp-oauth-routes.js';
import { registerMcpBridgeRoutes } from './mcp-bridge-routes.js';
import { registerMcpGovernanceRoutes } from './mcp-governance-routes.js';
import { registerMcpRuntimeRoutes } from './mcp-runtime-routes.js';

interface StudyMcpRegistryBridge {
  listStudyArtifacts?: () => Array<JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord }>;
  getStudyArtifact?: (idOrUri: string) => (JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord }) | null;
  createStudyArtifact?: (input: JsonRecord) => {
    artifact: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
    resourceUri: string;
    mimeType: string;
    _meta: JsonRecord;
  };
  patchStudyArtifactSchema?: (
    idOrUri: string,
    ops: unknown,
    opts?: { baseVersion?: number; reason?: string }
  ) => {
    ok: boolean;
    error?: string;
    validationErrors?: string[];
    prevVersion?: number;
    version?: number;
    changedPaths?: string[];
    historyEntry?: JsonRecord;
    resourceUri?: string;
    artifact?: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
  };
  computeStudyStepTrace?: (input: JsonRecord) => {
    ok: boolean;
    error?: string;
    trace?: JsonRecord;
    resourceUri?: string;
    artifact?: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
  };
  updateStudyMalleableControls?: (
    idOrUri: string,
    controlsPatch: JsonRecord,
    opts?: { baseVersion?: number }
  ) => {
    ok: boolean;
    error?: string;
    resourceUri?: string;
    prevVersion?: number;
    version?: number;
    controls?: JsonRecord;
    changed?: boolean;
    changedPaths?: string[];
    historyEntry?: JsonRecord;
    summary?: string;
    artifact?: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
  };
  handleStudyArtifactBridgeEvent?: (
    idOrUri: string,
    eventType: string,
    payload: JsonRecord
  ) => {
    ok: boolean;
    error?: string;
    eventType?: string;
    toolName?: string;
    resourceUri?: string;
    summary?: string;
    hint?: string;
    grade?: JsonRecord;
    provenance?: JsonRecord | null;
    mcpContext?: JsonRecord | null;
    memoryEvent?: JsonRecord;
    contrastArtifact?: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
    contrastResourceUri?: string;
    state?: JsonRecord;
    artifact?: JsonRecord;
  };
  planStudyPedagogy?: (
    idOrUri: string,
    input?: { learningObjective?: string; symbolLedger?: unknown[] }
  ) => {
    ok: boolean;
    error?: string;
    resourceUri?: string;
    symbolLedger?: Array<JsonRecord>;
    pedagogyPlan?: JsonRecord;
    consistency?: JsonRecord;
    artifact?: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
  };
  escalateStudyScaffolding?: (
    idOrUri: string,
    input?: JsonRecord
  ) => {
    ok: boolean;
    error?: string;
    resourceUri?: string;
    scaffolding?: JsonRecord;
    state?: JsonRecord;
    artifact?: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
  };
  applyStudyRavRevision?: (
    idOrUri: string,
    input: JsonRecord
  ) => { ok: boolean; error?: string; resourceUri?: string; repairedLedgerCount?: number; artifact?: JsonRecord };
  recordStudyRavResult?: (idOrUri: string, summary: JsonRecord) => { ok: boolean; error?: string; artifact?: JsonRecord };
  verifyStudyArtifactStatic?: (
    idOrUri: string,
    options?: JsonRecord
  ) => JsonRecord & { ok: boolean; artifact?: JsonRecord };
  recordStudyMemoryEvent?: (input: JsonRecord) => {
    ok: boolean;
    error?: string;
    event: JsonRecord;
    snapshot: JsonRecord;
    contrastArtifact?: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
    contrastResourceUri?: string;
    jitCallouts: Array<JsonRecord>;
  };
  getStudyMemorySnapshot?: (idOrUri?: string) => JsonRecord;
  createStudyContrastArtifact?: (input?: JsonRecord) => {
    ok: boolean;
    error?: string;
    resourceUri?: string;
    contrastSpec?: JsonRecord;
    pair?: JsonRecord | null;
    artifact?: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord };
  };
  inspectStudyArtifactSecurity?: (input?: JsonRecord) => JsonRecord & {
    ok?: boolean;
    blocked?: boolean;
    score?: number;
    findings?: Array<JsonRecord>;
    csp?: JsonRecord;
  };
  getStudyArtifactEvents?: (idOrUri?: string) => Array<JsonRecord>;
  callStudyArtifactTool?: (toolName: string, args?: JsonRecord) => JsonRecord & {
    isError?: boolean;
    blocked?: boolean;
    resourceUri?: string;
    artifact?: JsonRecord;
    grade?: JsonRecord;
    content?: Array<JsonRecord>;
  };
  readStudyArtifactResource?: (uri: string) => {
    ok?: boolean;
    blocked?: boolean;
    error?: string;
    contents: Array<JsonRecord>;
  };
}

export function registerMcpRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.use('/api/mcp/apps', (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'HEAD') {
      next();
      return;
    }
    const acceptEnc = String(req.headers['accept-encoding'] || '').toLowerCase();
    const useBr = acceptEnc.includes('br');
    const useGzip = !useBr && acceptEnc.includes('gzip');
    if (!useBr && !useGzip) {
      next();
      return;
    }
    const origSend = res.send.bind(res);
    res.send = ((body?: unknown) => {
      if (
        res.headersSent ||
        res.statusCode === 204 ||
        res.statusCode === 304 ||
        body === undefined ||
        body === null
      ) {
        return origSend(body as string);
      }
      const isStr = typeof body === 'string';
      const buf = Buffer.isBuffer(body)
        ? body
        : Buffer.from(isStr ? body : JSON.stringify(body), 'utf8');
      if (buf.length < 1024) {
        return origSend(body as string);
      }
      if (!res.getHeader('Content-Type')) {
        res.type(isStr ? 'html' : 'json');
      }
      res.vary('Accept-Encoding');
      const compressed = useBr
        ? zlib.brotliCompressSync(buf, {
            params: {
              [zlib.constants.BROTLI_PARAM_QUALITY]: 6,
              [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
            },
          })
        : zlib.gzipSync(buf, { level: 6 });
      res.setHeader('Content-Encoding', useBr ? 'br' : 'gzip');
      res.setHeader('Content-Length', String(compressed.length));
      return origSend(compressed);
    }) as Response['send'];
    next();
  });

  const surfaces = createMcpSurfaceRegistry();
  const {
    getWorkspaceSurfaceStateMap,
    getWorkspaceSurfacesWithState,
    resolveDeclarativeSurface,
    buildConnectorMcpAppsList,
  } = surfaces;

  const buildHardenedStudyRender = (
    studyReg: StudyMcpRegistryBridge,
    artifact: JsonRecord & { id: string; uri: string; title: string; mimeType?: string; state?: JsonRecord; _meta?: JsonRecord },
    options: {
      bridgeNonce: string;
      allowlistScriptOrigins?: string[];
      allowlistConnectOrigins?: string[];
      reason?: string;
      ravReport?: JsonRecord | null;
      provenance?: JsonRecord | null;
      mcpContext?: JsonRecord | null;
    }
  ): { ok: true; securityReport: JsonRecord | null; rendered: JsonRecord } | { ok: false; securityReport: JsonRecord } => {
    const allowlistScriptOrigins = Array.isArray(options.allowlistScriptOrigins) ? options.allowlistScriptOrigins : [];
    const allowlistConnectOrigins = Array.isArray(options.allowlistConnectOrigins) ? options.allowlistConnectOrigins : [];
    const innerSrcdoc = renderStudyArtifactHtml(artifact as unknown as Parameters<typeof renderStudyArtifactHtml>[0], {
      bridgeNonce: options.bridgeNonce,
      allowlistScriptOrigins,
      allowlistConnectOrigins,
    });
    const securityReport = typeof studyReg.inspectStudyArtifactSecurity === 'function'
      ? studyReg.inspectStudyArtifactSecurity({
          artifactId: artifact.id,
          probeHtml: innerSrcdoc,
          allowlistScriptOrigins,
          allowlistConnectOrigins,
        })
      : null;
    if (securityReport && securityReport.blocked) {
      return { ok: false, securityReport };
    }
    const dynamicCsp = buildDynamicArtifactCsp({ allowlistScriptOrigins, allowlistConnectOrigins });
    const srcdoc = buildDoubleIsolatedIframeSrcdoc(innerSrcdoc, {
      bridgeNonce: options.bridgeNonce,
      title: artifact.title,
      allowlistScriptOrigins,
      allowlistConnectOrigins,
    });
    return {
      ok: true,
      securityReport,
      rendered: {
        uri: artifact.uri,
        artifactId: artifact.id,
        title: artifact.title,
        kind: 'study_artifact',
        mimeType: MCP_APP_HTML_MIME,
        csp: dynamicCsp.httpHeaderCsp || MCP_STUDY_APPS_CSP,
        isolationMode: 'double_sandbox_srcdoc',
        srcdoc,
        bridgeNonce: options.bridgeNonce,
        state: artifact.state,
        ...(options.ravReport ? { ravReport: options.ravReport } : {}),
        ...(securityReport ? { securityReport } : {}),
        ...(options.provenance !== undefined ? { provenance: options.provenance } : {}),
        ...(options.mcpContext !== undefined ? { mcpContext: options.mcpContext } : {}),
        artifact,
        _meta: artifact._meta,
        mcpApp: {
          isUiResource: true,
          allowed: true,
          code: 'LOCAL_STUDY_UI',
          reason: options.reason || 'Study artifact verified inside double-isolated sandbox with strict CSP.',
        },
      },
    };
  };

  app.get('/api/mcp/apps/surfaces', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    const activeSurfaces = getWorkspaceSurfacesWithState(tenant.workspaceId);
    const compiledFull = compileMcpWebSurfaceTools(activeSurfaces as unknown as Parameters<typeof compileMcpWebSurfaceTools>[0]);
    const compiledCompact = compileMcpWebSurfaceTools(activeSurfaces as unknown as Parameters<typeof compileMcpWebSurfaceTools>[0], { forceCompactIndex: true });
    const studyArtifacts = typeof studyReg.listStudyArtifacts === 'function' ? studyReg.listStudyArtifacts() : [];
    const studyEvents = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    const studyMemory = typeof studyReg.getStudyMemorySnapshot === 'function' ? studyReg.getStudyMemorySnapshot() : null;
    const studySecurity = typeof studyReg.inspectStudyArtifactSecurity === 'function'
      ? studyReg.inspectStudyArtifactSecurity({})
      : null;
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      surfaces: activeSurfaces,
      studyArtifacts,
      studyEvents: studyEvents.slice(0, 20),
      studyMemory,
      studySecurity,
      compiledFull,
      compiledCompact,
      connectorApps: buildConnectorMcpAppsList(wsMcp.listPublic() as McpConnectorLike[]),
    });
  });

  app.get('/api/mcp/apps/study/artifacts', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    const artifactId = String(req.query.artifactId || '').trim();
    const artifacts = typeof studyReg.listStudyArtifacts === 'function' ? studyReg.listStudyArtifacts() : [];
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents(artifactId) : [];
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      artifacts,
      events,
    });
  });

  app.post('/api/mcp/apps/study/create', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study artifact creation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.createStudyArtifact !== 'function') {
      return res.status(501).json({ error: 'Study artifact registry unavailable.' });
    }
    const body = asRecord(req.body);
    const title = String(body.title || '').trim();
    if (!title) {
      return res.status(400).json({ error: 'Artifact title is required.' });
    }
    const created = studyReg.createStudyArtifact({
      ...body,
      title,
    });
    let finalArtifact = created.artifact;
    let ravReport: JsonRecord | null = null;
    if (body.skipRav !== true) {
      const ravOut = await runClosedLoopStudyRavVerification({
        workspaceId: tenant.workspaceId,
        artifactId: created.artifact.id,
        registryBridge: studyReg as any,
        getServerAiClient: () => ctx.getServerAiClient(),
        getGeminiApiKeys: () => ctx.getGeminiApiKeys(),
        useVlm: body.useVlm !== false,
      });
      ravReport = ravOut as unknown as JsonRecord;
      if (ravOut.artifact) {
        finalArtifact = ravOut.artifact as unknown as typeof finalArtifact;
      }
    }
    const bridgeNonce = crypto.randomBytes(12).toString('hex');
    const allowlistScriptOrigins = Array.isArray(body.allowlistScriptOrigins) ? (body.allowlistScriptOrigins as string[]) : [];
    const allowlistConnectOrigins = Array.isArray(body.allowlistConnectOrigins) ? (body.allowlistConnectOrigins as string[]) : [];
    const initialProv = asRecord(finalArtifact.state).activeProvenance as JsonRecord | undefined;
    const initialCtx = initialProv && initialProv.sourceChunkId
      ? formatProvenanceMcpContext(initialProv as any, finalArtifact as any)
      : null;
    const hardened = buildHardenedStudyRender(studyReg, finalArtifact, {
      bridgeNonce,
      allowlistScriptOrigins,
      allowlistConnectOrigins,
      ravReport,
      provenance: initialProv || null,
      mcpContext: initialCtx as unknown as JsonRecord | null,
      reason: 'Study artifact ui:// resource verified and ready for bidirectional JSON-RPC sandbox.',
    });
    if (!hardened.ok) {
      return res.status(400).json({
        error: 'Artifact blocked by static sandbox security inspection.',
        securityReport: hardened.securityReport,
      });
    }
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.status(201).json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'create_study_artifact',
      resourceUri: finalArtifact.uri,
      mimeType: MCP_APP_HTML_MIME,
      _meta: finalArtifact._meta || created._meta,
      artifact: finalArtifact,
      ...(ravReport ? { ravReport } : {}),
      ...(hardened.securityReport ? { securityReport: hardened.securityReport } : {}),
      provenance: initialProv || null,
      mcpContext: initialCtx,
      events: events.slice(0, 20),
      rendered: hardened.rendered,
    });
  });

  app.post('/api/mcp/apps/study/patch', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study artifact patch rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.patchStudyArtifactSchema !== 'function') {
      return res.status(501).json({ error: 'Study artifact patch engine unavailable.' });
    }
    const body = asRecord(req.body);
    const targetId = String(body.artifactId || body.resourceUri || body.uri || '').trim();
    if (!targetId) {
      return res.status(400).json({ error: 'artifactId or resourceUri is required.' });
    }
    const patchOps = body.patch ?? body.ops;
    const baseVersion = body.baseVersion !== undefined && Number.isFinite(Number(body.baseVersion))
      ? Number(body.baseVersion)
      : undefined;
    const reason = typeof body.reason === 'string' ? body.reason : undefined;
    const patched = studyReg.patchStudyArtifactSchema(targetId, patchOps, { baseVersion, reason });
    if (!patched.ok || !patched.artifact) {
      const statusCode = /not found/i.test(String(patched.error || ''))
        ? 404
        : /version conflict/i.test(String(patched.error || ''))
          ? 409
          : 400;
      return res.status(statusCode).json({
        ok: false,
        error: patched.error || 'Failed patching study artifact schema.',
        ...(patched.validationErrors ? { validationErrors: patched.validationErrors } : {}),
      });
    }
    invalidateRavCache(tenant.workspaceId, patched.artifact.id);
    let finalArtifact = patched.artifact;
    let ravReport: JsonRecord | null = null;
    if (body.skipRav !== true) {
      const ravOut = await runClosedLoopStudyRavVerification({
        workspaceId: tenant.workspaceId,
        artifactId: patched.artifact.id,
        registryBridge: studyReg as any,
        getServerAiClient: () => ctx.getServerAiClient(),
        getGeminiApiKeys: () => ctx.getGeminiApiKeys(),
        useVlm: body.useVlm !== false,
      });
      ravReport = ravOut as unknown as JsonRecord;
      if (ravOut.artifact) {
        finalArtifact = ravOut.artifact as unknown as typeof finalArtifact;
      }
    }
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const hardened = buildHardenedStudyRender(studyReg, finalArtifact, {
      bridgeNonce,
      ravReport,
      reason: 'Study artifact spec patched atomically inside double-isolated sandbox.',
    });
    if (!hardened.ok) {
      return res.status(403).json({
        ok: false,
        error: 'Patched artifact blocked by static sandbox security inspection.',
        securityReport: hardened.securityReport,
      });
    }
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'patch_artifact_schema',
      resourceUri: patched.resourceUri || finalArtifact.uri,
      prevVersion: patched.prevVersion,
      version: finalArtifact.version ?? patched.version,
      changedPaths: patched.changedPaths,
      historyEntry: patched.historyEntry,
      artifact: finalArtifact,
      ...(ravReport ? { ravReport } : {}),
      ...(hardened.securityReport ? { securityReport: hardened.securityReport } : {}),
      events: events.slice(0, 20),
      rendered: hardened.rendered,
    });
  });

  app.post('/api/mcp/apps/study/trace', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study trace request rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.computeStudyStepTrace !== 'function') {
      return res.status(501).json({ error: 'Study trace solver unavailable.' });
    }
    const body = asRecord(req.body);
    const computed = studyReg.computeStudyStepTrace({
      artifactId: body.artifactId || body.resourceUri || body.uri || undefined,
      domain: body.domain || undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      parameters: body.parameters && typeof body.parameters === 'object' ? asRecord(body.parameters) : undefined,
      target: body.target !== undefined && Number.isFinite(Number(body.target)) ? Number(body.target) : undefined,
      array: Array.isArray(body.array) ? body.array : undefined,
      commit: body.commit !== false,
    });
    if (!computed.ok || !computed.trace) {
      const statusCode = /not found/i.test(String(computed.error || '')) ? 404 : 400;
      return res.status(statusCode).json({ ok: false, error: computed.error || 'Failed computing execution trace.' });
    }
    if (computed.artifact && body.commit !== false) {
      invalidateRavCache(tenant.workspaceId, computed.artifact.id);
    }
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const hardenedTrace = computed.artifact
      ? buildHardenedStudyRender(studyReg, computed.artifact, {
          bridgeNonce,
          reason: 'Study artifact execution trace verified inside double-isolated sandbox.',
        })
      : null;
    if (hardenedTrace && !hardenedTrace.ok) {
      return res.status(403).json({
        ok: false,
        error: 'Traced artifact blocked by static sandbox security inspection.',
        securityReport: hardenedTrace.securityReport,
      });
    }
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'compute_step_trace',
      ...(computed.resourceUri ? { resourceUri: computed.resourceUri } : {}),
      trace: computed.trace,
      ...(computed.artifact ? { artifact: computed.artifact } : {}),
      ...(hardenedTrace?.securityReport ? { securityReport: hardenedTrace.securityReport } : {}),
      ...(hardenedTrace ? { rendered: hardenedTrace.rendered } : {}),
    });
  });

  app.post('/api/mcp/apps/study/malleable', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study malleable update rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.updateStudyMalleableControls !== 'function') {
      return res.status(501).json({ error: 'Study malleable controls handler unavailable.' });
    }
    const body = asRecord(req.body);
    const targetId = String(body.artifactId || body.resourceUri || body.uri || '').trim();
    if (!targetId) {
      return res.status(400).json({ error: 'artifactId or resourceUri is required.' });
    }
    const controlsPatch: JsonRecord = {
      ...(body.controls && typeof body.controls === 'object' ? asRecord(body.controls) : {}),
      ...(body.depth !== undefined ? { depth: body.depth } : {}),
      ...(body.abstraction !== undefined ? { abstraction: body.abstraction } : {}),
      ...(body.scaffoldLevel !== undefined ? { scaffoldLevel: body.scaffoldLevel } : {}),
      ...(body.scaffold !== undefined ? { scaffoldLevel: body.scaffold } : {}),
      ...(body.analogyDomain !== undefined ? { analogyDomain: body.analogyDomain } : {}),
      ...(body.domain !== undefined ? { analogyDomain: body.domain } : {}),
    };
    const baseVersion =
      body.baseVersion !== undefined && Number.isFinite(Number(body.baseVersion))
        ? Number(body.baseVersion)
        : undefined;
    const updated = studyReg.updateStudyMalleableControls(targetId, controlsPatch, { baseVersion });
    if (!updated.ok || !updated.artifact) {
      const statusCode = /not found/i.test(String(updated.error || ''))
        ? 404
        : /version conflict/i.test(String(updated.error || ''))
          ? 409
          : 400;
      return res.status(statusCode).json({
        ok: false,
        error: updated.error || 'Failed updating malleable controls.',
      });
    }
    invalidateRavCache(tenant.workspaceId, updated.artifact.id);
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const hardened = buildHardenedStudyRender(studyReg, updated.artifact, {
      bridgeNonce,
      reason: 'Study artifact malleable controls updated inside double-isolated sandbox.',
    });
    if (!hardened.ok) {
      return res.status(403).json({
        ok: false,
        error: 'Updated artifact blocked by static sandbox security inspection.',
        securityReport: hardened.securityReport,
      });
    }
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'update_malleable_controls',
      resourceUri: updated.resourceUri || updated.artifact.uri,
      prevVersion: updated.prevVersion,
      version: updated.version,
      controls: updated.controls,
      changedPaths: updated.changedPaths,
      historyEntry: updated.historyEntry,
      summary: updated.summary,
      artifact: updated.artifact,
      ...(hardened.securityReport ? { securityReport: hardened.securityReport } : {}),
      events: events.slice(0, 20),
      rendered: hardened.rendered,
    });
  });

  app.post('/api/mcp/apps/study/pedagogy', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study pedagogy request rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.planStudyPedagogy !== 'function') {
      return res.status(501).json({ error: 'Study pedagogy planner unavailable.' });
    }
    const body = asRecord(req.body);
    const targetId = String(body.artifactId || body.resourceUri || body.uri || '').trim();
    if (!targetId) {
      return res.status(400).json({ error: 'artifactId or resourceUri is required.' });
    }
    const planned = studyReg.planStudyPedagogy(targetId, {
      ...(typeof body.learningObjective === 'string' ? { learningObjective: body.learningObjective } : {}),
      ...(Array.isArray(body.symbolLedger) ? { symbolLedger: body.symbolLedger } : {}),
    });
    if (!planned.ok || !planned.artifact) {
      const statusCode = /not found/i.test(String(planned.error || '')) ? 404 : 400;
      return res.status(statusCode).json({ ok: false, error: planned.error || 'Failed planning study pedagogy.' });
    }
    invalidateRavCache(tenant.workspaceId, planned.artifact.id);
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const hardened = buildHardenedStudyRender(studyReg, planned.artifact, {
      bridgeNonce,
      reason: 'Study artifact pedagogy plan verified inside double-isolated sandbox.',
    });
    if (!hardened.ok) {
      return res.status(403).json({
        ok: false,
        error: 'Artifact blocked by static sandbox security inspection.',
        securityReport: hardened.securityReport,
      });
    }
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'plan_study_pedagogy',
      resourceUri: planned.resourceUri || planned.artifact.uri,
      symbolLedger: planned.symbolLedger,
      pedagogyPlan: planned.pedagogyPlan,
      consistency: planned.consistency,
      artifact: planned.artifact,
      ...(hardened.securityReport ? { securityReport: hardened.securityReport } : {}),
      events: events.slice(0, 20),
      rendered: hardened.rendered,
    });
  });

  app.post('/api/mcp/apps/study/scaffold', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study scaffolding request rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.escalateStudyScaffolding !== 'function') {
      return res.status(501).json({ error: 'Study cognitive scaffolding handler unavailable.' });
    }
    const body = asRecord(req.body);
    const targetId = String(body.artifactId || body.resourceUri || body.uri || '').trim();
    if (!targetId) {
      return res.status(400).json({ error: 'artifactId or resourceUri is required.' });
    }
    const outcome = studyReg.escalateStudyScaffolding(targetId, {
      ...(typeof body.action === 'string' ? { action: body.action } : {}),
      ...(typeof body.targetStage === 'string' ? { targetStage: body.targetStage } : {}),
      ...(typeof body.selectedOptionId === 'string' ? { selectedOptionId: body.selectedOptionId } : {}),
    });
    if (!outcome.ok || !outcome.artifact) {
      const statusCode = /not found/i.test(String(outcome.error || '')) ? 404 : 400;
      return res.status(statusCode).json({ ok: false, error: outcome.error || 'Failed escalating scaffolding.' });
    }
    invalidateRavCache(tenant.workspaceId, outcome.artifact.id);
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const hardened = buildHardenedStudyRender(studyReg, outcome.artifact, {
      bridgeNonce,
      reason: 'Study artifact scaffolding updated inside double-isolated sandbox.',
    });
    if (!hardened.ok) {
      return res.status(403).json({
        ok: false,
        error: 'Artifact blocked by static sandbox security inspection.',
        securityReport: hardened.securityReport,
      });
    }
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'escalate_scaffolding',
      resourceUri: outcome.resourceUri || outcome.artifact.uri,
      scaffolding: outcome.scaffolding,
      state: outcome.state,
      artifact: outcome.artifact,
      ...(hardened.securityReport ? { securityReport: hardened.securityReport } : {}),
      events: events.slice(0, 20),
      rendered: hardened.rendered,
    });
  });

  app.post('/api/mcp/apps/study/verify', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study RaV verification rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.getStudyArtifact !== 'function') {
      return res.status(501).json({ error: 'Study artifact registry unavailable.' });
    }
    const body = asRecord(req.body);
    const targetId = String(body.artifactId || body.resourceUri || body.uri || '').trim();
    if (!targetId) {
      return res.status(400).json({ error: 'artifactId or resourceUri is required.' });
    }
    const existing = studyReg.getStudyArtifact(targetId);
    if (!existing) {
      return res.status(404).json({ ok: false, error: `Study artifact "${targetId}" not found.` });
    }
    const simDefect =
      body.simulateDefect === 'svg_crowding' || body.simulateDefect === 'overflow' || body.simulateDefect === 'ledger_drift'
        ? body.simulateDefect
        : null;
    try {
      const ravReport = await runClosedLoopStudyRavVerification({
        workspaceId: tenant.workspaceId,
        artifactId: existing.id,
        registryBridge: studyReg as any,
        getServerAiClient: () => ctx.getServerAiClient(),
        getGeminiApiKeys: () => ctx.getGeminiApiKeys(),
        useVlm: body.useVlm !== false,
        forceRav: true,
        simulateDefect: simDefect,
      });
      const latestArtifact = (ravReport.artifact as unknown as typeof existing) || studyReg.getStudyArtifact(existing.id) || existing;
      const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);
      const hardened = buildHardenedStudyRender(studyReg, latestArtifact, {
        bridgeNonce,
        ravReport: ravReport as unknown as JsonRecord,
        reason: 'Study artifact verified via closed-loop RaV inside double-isolated sandbox.',
      });
      if (!hardened.ok) {
        return res.status(403).json({
          ok: false,
          error: 'Verified artifact blocked by static sandbox security inspection.',
          securityReport: hardened.securityReport,
        });
      }
      const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
      return res.json({
        ok: true,
        workspaceId: tenant.workspaceId,
        toolName: 'verify_study_artifact',
        resourceUri: latestArtifact.uri,
        ravReport,
        ...(hardened.securityReport ? { securityReport: hardened.securityReport } : {}),
        artifact: latestArtifact,
        events: events.slice(0, 20),
        rendered: hardened.rendered,
      });
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: toErrorMessage(err, 'Failed running closed-loop RaV verification.') });
    }
  });

  app.get('/api/mcp/apps/study/memory', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.getStudyMemorySnapshot !== 'function') {
      return res.status(501).json({ error: 'Study adaptive memory store unavailable.' });
    }
    const artifactId = String(req.query.artifactId || '').trim();
    const memory = studyReg.getStudyMemorySnapshot(artifactId);
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      memory,
    });
  });

  app.post('/api/mcp/apps/study/memory', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study memory event rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.recordStudyMemoryEvent !== 'function') {
      return res.status(501).json({ error: 'Study adaptive memory engine unavailable.' });
    }
    const body = asRecord(req.body);
    const conceptId = String(body.conceptId || '').trim();
    if (!conceptId) {
      return res.status(400).json({ ok: false, error: 'conceptId is required.' });
    }
    const recorded = studyReg.recordStudyMemoryEvent({
      artifactId: typeof body.artifactId === 'string' ? body.artifactId : undefined,
      conceptId,
      conceptLabel: typeof body.conceptLabel === 'string' ? body.conceptLabel : undefined,
      topic: typeof body.topic === 'string' ? body.topic : undefined,
      correct: Boolean(body.correct),
      hintTier: Number.isFinite(Number(body.hintTier)) ? Number(body.hintTier) : 0,
      responseTimeMs: Number.isFinite(Number(body.responseTimeMs)) ? Number(body.responseTimeMs) : 0,
      confusedWith: typeof body.confusedWith === 'string' ? body.confusedWith : undefined,
      misconceptionTag: typeof body.misconceptionTag === 'string' ? body.misconceptionTag : undefined,
      autoContrast: body.autoContrast !== false,
    });
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    const artifacts = typeof studyReg.listStudyArtifacts === 'function' ? studyReg.listStudyArtifacts() : [];
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const contrastHardened = recorded.contrastArtifact
      ? buildHardenedStudyRender(studyReg, recorded.contrastArtifact, {
          bridgeNonce,
          reason: 'Auto-generated Side-by-Side Contrast Artifact verified inside double-isolated sandbox.',
        })
      : null;
    if (contrastHardened && !contrastHardened.ok) {
      return res.status(403).json({
        ok: false,
        error: 'Generated contrast artifact blocked by static sandbox security inspection.',
        securityReport: contrastHardened.securityReport,
      });
    }
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'record_memory_event',
      memoryEvent: recorded.event,
      memory: {
        ...recorded.snapshot,
        jitCallouts: recorded.jitCallouts,
        contrastArtifacts: artifacts.filter(a => Boolean(a.contrastSpec)),
      },
      artifacts,
      events: events.slice(0, 20),
      ...(contrastHardened?.securityReport ? { securityReport: contrastHardened.securityReport } : {}),
      ...(recorded.contrastArtifact && contrastHardened
        ? {
            contrastArtifact: recorded.contrastArtifact,
            contrastResourceUri: recorded.contrastResourceUri,
            rendered: contrastHardened.rendered,
          }
        : {}),
    });
  });

  app.post('/api/mcp/apps/study/contrast', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study contrast request rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.createStudyContrastArtifact !== 'function') {
      return res.status(501).json({ error: 'Study contrast artifact generator unavailable.' });
    }
    const body = asRecord(req.body);
    const created = studyReg.createStudyContrastArtifact({
      artifactId: typeof body.artifactId === 'string' ? body.artifactId : undefined,
      conceptAId: typeof body.conceptAId === 'string' ? body.conceptAId : undefined,
      conceptBId: typeof body.conceptBId === 'string' ? body.conceptBId : undefined,
    });
    if (!created.ok || !created.artifact) {
      return res.status(400).json({ ok: false, error: created.error || 'Failed generating contrast artifact.' });
    }
    let finalContrastArtifact = created.artifact;
    let ravReport: JsonRecord | null = null;
    if (body.skipRav !== true) {
      const ravOut = await runClosedLoopStudyRavVerification({
        workspaceId: tenant.workspaceId,
        artifactId: created.artifact.id,
        registryBridge: studyReg as any,
        getServerAiClient: () => ctx.getServerAiClient(),
        getGeminiApiKeys: () => ctx.getGeminiApiKeys(),
        useVlm: body.useVlm !== false,
      });
      ravReport = ravOut as unknown as JsonRecord;
      if (ravOut.artifact) {
        finalContrastArtifact = ravOut.artifact as unknown as typeof finalContrastArtifact;
      }
    }
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const hardened = buildHardenedStudyRender(studyReg, finalContrastArtifact, {
      bridgeNonce,
      ravReport,
      reason: 'Side-by-Side Contrast Artifact verified inside double-isolated sandbox.',
    });
    if (!hardened.ok) {
      return res.status(403).json({
        ok: false,
        error: 'Contrast artifact blocked by static sandbox security inspection.',
        securityReport: hardened.securityReport,
      });
    }
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    const artifacts = typeof studyReg.listStudyArtifacts === 'function' ? studyReg.listStudyArtifacts() : [];
    const memory = typeof studyReg.getStudyMemorySnapshot === 'function' ? studyReg.getStudyMemorySnapshot(finalContrastArtifact.id) : null;
    return res.status(201).json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'create_contrast_artifact',
      resourceUri: created.resourceUri || finalContrastArtifact.uri,
      contrastSpec: created.contrastSpec,
      pair: created.pair || null,
      artifact: finalContrastArtifact,
      ...(ravReport ? { ravReport } : {}),
      ...(hardened.securityReport ? { securityReport: hardened.securityReport } : {}),
      artifacts,
      memory,
      events: events.slice(0, 20),
      rendered: hardened.rendered,
    });
  });

  app.get('/api/mcp/apps/study/security', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.inspectStudyArtifactSecurity !== 'function') {
      return res.status(501).json({ error: 'Study security inspector unavailable.' });
    }
    const artifactId = String(req.query.artifactId || '').trim();
    const securityReport = studyReg.inspectStudyArtifactSecurity({
      ...(artifactId ? { artifactId } : {}),
    });
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      securityReport,
    });
  });

  app.post('/api/mcp/apps/study/security', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site study security scan rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    if (typeof studyReg.inspectStudyArtifactSecurity !== 'function') {
      return res.status(501).json({ error: 'Study security inspector unavailable.' });
    }
    const body = asRecord(req.body);
    const securityReport = studyReg.inspectStudyArtifactSecurity({
      ...(typeof body.artifactId === 'string' && body.artifactId.trim() ? { artifactId: body.artifactId.trim() } : {}),
      ...(Array.isArray(body.allowlistScriptOrigins) ? { allowlistScriptOrigins: body.allowlistScriptOrigins } : {}),
      ...(Array.isArray(body.allowlistConnectOrigins) ? { allowlistConnectOrigins: body.allowlistConnectOrigins } : {}),
      ...(typeof body.probeHtml === 'string' ? { probeHtml: body.probeHtml } : {}),
      ...(Array.isArray(body.probeTools) ? { probeTools: body.probeTools } : {}),
      simulatePoisoning: body.simulatePoisoning === true,
    });
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'inspect_artifact_security',
      securityReport,
    });
  });

  app.post('/api/mcp/apps/study/bridge', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Cross-site MCP UI bridge request rejected.' },
      });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) {
      return res.status(tenant.status || 401).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: tenant.error || 'Unauthorized' },
      });
    }
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    const body = asRecord(req.body);
    const rpcId = typeof body.id === 'string' || typeof body.id === 'number' || body.id === null ? body.id : null;
    const nonce = String(body.bridgeNonce || asRecord(asRecord(body.params)._meta).bridgeNonce || '').trim();
    if (!nonce) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32602, message: 'Missing required sandbox bridgeNonce.' },
      });
    }
    const checked = validateStudyBridgeJsonRpcMessage(body, nonce);
    if (!checked.ok) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32602, message: checked.error || 'Invalid bridge JSON-RPC payload.' },
      });
    }
    const params = asRecord(checked.params);
    const paramMeta = asRecord(params._meta);
    const visibility = Array.isArray(paramMeta.visibility)
      ? paramMeta.visibility.map(v => String(v || '').trim().toLowerCase())
      : undefined;

    if (checked.method === 'resources/read') {
      if (typeof studyReg.readStudyArtifactResource !== 'function') {
        return res.status(501).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32603, message: 'Study artifact resource reader unavailable.' },
        });
      }
      const resourceUri = String(params.uri || '').trim();
      if (!isStudyArtifactUri(resourceUri) && !/^study:\/\/[a-z0-9._/-]+$/i.test(resourceUri)) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: `Disallowed study bridge resource URI: ${resourceUri}` },
        });
      }
      const readPolicy = classifyBridgeActionTier({
        method: checked.method,
        visibility,
      });
      if (!readPolicy.allowed) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: readPolicy.reason },
        });
      }
      if ((readPolicy.silentAppVisibilityBlocked || readPolicy.requiresHostConfirmation) && body.hostConfirmed !== true) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: readPolicy.reason || 'Explicit host confirmation is required for this resource read.' },
        });
      }
      const readOutcome = studyReg.readStudyArtifactResource(resourceUri);
      if (readOutcome.blocked) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: readOutcome.error || 'Resource read blocked.' },
        });
      }
      if (!readOutcome.ok) {
        return res.status(404).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32002, message: `Study resource "${resourceUri}" not found.` },
        });
      }
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          ok: true,
          resourceUri,
          contents: readOutcome.contents,
        },
      });
    }

    if (checked.method === 'tools/call') {
      if (typeof studyReg.callStudyArtifactTool !== 'function') {
        return res.status(501).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32603, message: 'Study artifact tool dispatcher unavailable.' },
        });
      }
      const toolName = String(params.name || '').trim();
      const toolArgs = asRecord(params.arguments);
      const toolPolicy = classifyBridgeActionTier({
        method: checked.method,
        toolName,
        visibility,
      });
      if (!toolPolicy.allowed) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: toolPolicy.reason },
        });
      }
      if ((toolPolicy.silentAppVisibilityBlocked || toolPolicy.requiresHostConfirmation) && body.hostConfirmed !== true) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: toolPolicy.reason || 'Explicit host confirmation is required for this tool call.' },
        });
      }
      const toolRes = studyReg.callStudyArtifactTool(toolName, toolArgs);
      if (toolRes.blocked) {
        return res.status(403).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32003, message: String(asRecord(toolRes.content?.[0]).text || `Disallowed study bridge tool: ${toolName}`) },
        });
      }
      if (toolRes.isError) {
        return res.status(400).json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32602, message: String(asRecord(toolRes.content?.[0]).text || `Study tool "${toolName}" failed.`) },
        });
      }
      const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
      const artifactRec = toolRes.artifact ? asRecord(toolRes.artifact) : undefined;
      if (artifactRec?.id) {
        invalidateRavCache(tenant.workspaceId, String(artifactRec.id));
      }
      return res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          ...toolRes,
          ok: true,
          toolName,
          ...(artifactRec?.state ? { state: asRecord(artifactRec.state) } : {}),
          events: events.slice(0, 20),
        },
      });
    }

    if (checked.method !== 'ui/event' || !checked.eventType) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32601, message: `Unsupported study bridge method: ${checked.method}` },
      });
    }
    if (typeof studyReg.handleStudyArtifactBridgeEvent !== 'function') {
      return res.status(501).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32603, message: 'Study artifact bridge handler unavailable.' },
      });
    }
    const actionPolicy = classifyBridgeActionTier({
      method: checked.method,
      eventType: checked.eventType,
      visibility,
    });
    if (!actionPolicy.allowed) {
      return res.status(403).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32003, message: actionPolicy.reason },
      });
    }
    if (actionPolicy.silentAppVisibilityBlocked && body.hostConfirmed !== true) {
      return res.status(403).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32003, message: actionPolicy.reason },
      });
    }
    if (actionPolicy.requiresHostConfirmation && body.hostConfirmed !== true) {
      return res.status(403).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32003, message: 'Explicit host confirmation is required for this action.' },
      });
    }
    const targetUri = String(params.resourceUri || params.artifactId || '').trim();
    const payload = asRecord(params.payload);
    const outcome = studyReg.handleStudyArtifactBridgeEvent(targetUri, checked.eventType, payload);
    if (!outcome.ok) {
      return res.status(404).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32602, message: outcome.error || 'Failed handling study bridge event.' },
      });
    }
    if (outcome.artifact && typeof outcome.artifact === 'object') {
      const mutArtId = String((outcome.artifact as { id?: unknown }).id || '').trim();
      if (mutArtId) invalidateRavCache(tenant.workspaceId, mutArtId);
    }
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    const memory = checked.eventType === 'answer_submitted' && typeof studyReg.getStudyMemorySnapshot === 'function'
      ? studyReg.getStudyMemorySnapshot(targetUri)
      : undefined;
    const artifacts = checked.eventType === 'answer_submitted' && typeof studyReg.listStudyArtifacts === 'function'
      ? studyReg.listStudyArtifacts()
      : undefined;
    return res.json({
      jsonrpc: '2.0',
      id: rpcId,
      result: {
        ok: true,
        eventType: outcome.eventType,
        toolName: outcome.toolName,
        resourceUri: outcome.resourceUri,
        summary: outcome.summary,
        ...(outcome.hint ? { hint: outcome.hint } : {}),
        ...(outcome.grade ? { grade: outcome.grade } : {}),
        ...(outcome.memoryEvent ? { memoryEvent: outcome.memoryEvent } : {}),
        ...(outcome.contrastArtifact ? { contrastArtifact: outcome.contrastArtifact } : {}),
        ...(outcome.contrastResourceUri ? { contrastResourceUri: outcome.contrastResourceUri } : {}),
        ...(outcome.provenance !== undefined ? { provenance: outcome.provenance } : {}),
        ...(outcome.mcpContext !== undefined ? { mcpContext: outcome.mcpContext } : {}),
        ...(memory ? { memory } : {}),
        ...(artifacts ? { artifacts } : {}),
        state: outcome.state,
        artifact: outcome.artifact,
        events: events.slice(0, 20),
      },
    });
  });

  app.post('/api/mcp/apps/render', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MCP Apps UI render rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    const body = asRecord(req.body);
    const serverId = String(body.serverId || 'study-actions').trim() || 'study-actions';
    const rawUri = String(body.uri || body.surfaceId || 'ui://ai-kb/study-radar').trim();
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

    try {
      if (isStudyArtifactUri(rawUri) && typeof studyReg.getStudyArtifact === 'function') {
        const initialArt = studyReg.getStudyArtifact(rawUri);
        if (!initialArt) {
          return res.status(404).json({ error: `Study artifact "${rawUri}" not found.` });
        }
        let artifact = initialArt;
        let ravReport: JsonRecord | null = null;
        if (body.skipRav !== true) {
          const ravOut = await runClosedLoopStudyRavVerification({
            workspaceId: tenant.workspaceId,
            artifactId: initialArt.id,
            registryBridge: studyReg as any,
            getServerAiClient: () => ctx.getServerAiClient(),
            getGeminiApiKeys: () => ctx.getGeminiApiKeys(),
            useVlm: body.useVlm !== false,
            forceRav: body.forceRav === true,
          });
          ravReport = ravOut as unknown as JsonRecord;
          if (ravOut.artifact) {
            artifact = ravOut.artifact as unknown as typeof initialArt;
          }
        }
        const allowlistScriptOrigins = Array.isArray(body.allowlistScriptOrigins) ? (body.allowlistScriptOrigins as string[]) : [];
        const allowlistConnectOrigins = Array.isArray(body.allowlistConnectOrigins) ? (body.allowlistConnectOrigins as string[]) : [];
        const activeProv = asRecord(artifact.state).activeProvenance as JsonRecord | undefined;
        const activeCtx = activeProv && activeProv.sourceChunkId
          ? formatProvenanceMcpContext(activeProv as any, artifact as any)
          : null;
        const hardened = buildHardenedStudyRender(studyReg, artifact, {
          bridgeNonce,
          allowlistScriptOrigins,
          allowlistConnectOrigins,
          ravReport,
          provenance: activeProv || null,
          mcpContext: activeCtx as unknown as JsonRecord | null,
          reason: 'Study artifact ui:// resource verified inside double-isolated sandbox with strict CSP.',
        });
        if (!hardened.ok) {
          return res.status(403).json({
            error: 'Study artifact blocked by static sandbox security inspection.',
            securityReport: hardened.securityReport,
          });
        }
        return res.json({
          ok: true,
          runtime: 'express',
          workspaceId: tenant.workspaceId,
          serverId,
          ...hardened.rendered,
        });
      }

      const matchedSurface = resolveDeclarativeSurface(rawUri);
      if (matchedSurface) {
        const wsMap = getWorkspaceSurfaceStateMap(tenant.workspaceId);
        const liveState: JsonRecord = {
          ...(matchedSurface.defaultState || {}),
          ...(wsMap.get(matchedSurface.surfaceId) || {}),
          ...(body.stateOverride && typeof body.stateOverride === 'object' ? (body.stateOverride as JsonRecord) : {}),
        };
        const gate = canRenderMcpAppsUi(null, matchedSurface.uiUri);
        const reqOrigin = String(req.headers.origin || '').trim()
          || `${String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim()}://${String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim()}`;
        const rendered = renderMcpUiResourceToSrcdoc(matchedSurface, {
          bridgeNonce,
          initialState: liveState,
          parentOrigin: reqOrigin,
        });
        return res.json({
          ok: true,
          runtime: 'express',
          workspaceId: tenant.workspaceId,
          serverId,
          surfaceId: matchedSurface.surfaceId,
          state: liveState,
          mcpApp: { isUiResource: true, ...gate },
          bridgeNonce,
          ...rendered,
        });
      }

      const conn = wsMcp.getConnector(serverId);
      if (!conn) {
        return res.status(404).json({ error: `MCP connector "${serverId}" not found.` });
      }
      const gate = canRenderMcpAppsUi(conn, rawUri);
      if (!gate.allowed) {
        return res.status(403).json({
          error: gate.reason,
          code: gate.code,
          mcpApp: { isUiResource: true, ...gate },
        });
      }
      const rawRes = await wsMcp.readResource(conn.id, rawUri);
      const rendered = renderMcpUiResourceToSrcdoc(rawRes, {
        uri: rawUri,
        bridgeNonce,
        initialState: body.stateOverride && typeof body.stateOverride === 'object' ? body.stateOverride : null,
      });
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        serverId: conn.id,
        mcpApp: { isUiResource: isMcpUiResourceUri(rawUri) || isMcpAppsUiContent(rawRes), ...gate },
        bridgeNonce,
        rawResource: rawRes,
        ...rendered,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to render MCP Apps UI view.') });
    }
  });

  app.post('/api/mcp/apps/action', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MCP Apps UI action rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = asRecord(req.body);
    const surfaceId = String(body.surfaceId || body.uri || '').trim();
    const actionName = String(body.actionName || body.action || '').trim();
    const args = asRecord(body.args);
    const surface = resolveDeclarativeSurface(surfaceId);
    if (!surface) {
      return res.status(404).json({ error: `Declarative MCP-Web surface "${surfaceId}" not found.` });
    }
    const wsMap = getWorkspaceSurfaceStateMap(tenant.workspaceId);
    const curState = wsMap.get(surface.surfaceId) || surface.defaultState || {};
    const outcome = applyDeclarativeUiAction(surface as unknown as Parameters<typeof applyDeclarativeUiAction>[0], actionName, args, curState);
    if (!outcome.ok) {
      return res.status(400).json({ ok: false, error: outcome.error || 'Invalid declarative UI action.' });
    }
    wsMap.set(surface.surfaceId, (outcome.state || {}) as JsonRecord);
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const reqOrigin = String(req.headers.origin || '').trim()
      || `${String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim()}://${String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim()}`;
    const rendered = renderMcpUiResourceToSrcdoc(surface, {
      bridgeNonce,
      initialState: outcome.state,
      parentOrigin: reqOrigin,
    });
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      surfaceId: surface.surfaceId,
      uiUri: surface.uiUri,
      actionName: outcome.actionName,
      changedKeys: outcome.changedKeys,
      state: outcome.state,
      bridgeNonce,
      rendered,
    });
  });

  registerMcpOAuthRoutes(app, ctx);
  registerMcpBridgeRoutes(app, ctx);
  registerMcpGovernanceRoutes(app, ctx, surfaces);
  registerMcpRuntimeRoutes(app, ctx, surfaces);
}

