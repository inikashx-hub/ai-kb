import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  MCP_APP_HTML_MIME,
  MCP_STUDY_APPS_CSP,
  applyDeclarativeUiAction,
  canRenderMcpAppsUi,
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
  getStudyArtifactEvents?: (idOrUri?: string) => Array<JsonRecord>;
}

export function registerMcpRoutes(app: Express, ctx: ServerRuntimeContext): void {
  const surfaces = createMcpSurfaceRegistry();
  const {
    getWorkspaceSurfaceStateMap,
    getWorkspaceSurfacesWithState,
    resolveDeclarativeSurface,
    buildConnectorMcpAppsList,
  } = surfaces;

  app.get('/api/mcp/apps/surfaces', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const studyReg = wsMcp as unknown as StudyMcpRegistryBridge;
    const activeSurfaces = getWorkspaceSurfacesWithState(tenant.workspaceId);
    const compiledFull = compileMcpWebSurfaceTools(activeSurfaces);
    const compiledCompact = compileMcpWebSurfaceTools(activeSurfaces, { forceCompactIndex: true });
    const studyArtifacts = typeof studyReg.listStudyArtifacts === 'function' ? studyReg.listStudyArtifacts() : [];
    const studyEvents = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      surfaces: activeSurfaces,
      studyArtifacts,
      studyEvents: studyEvents.slice(0, 20),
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
    const srcdoc = renderStudyArtifactHtml(finalArtifact, { bridgeNonce });
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    const initialProv = asRecord(finalArtifact.state).activeProvenance as JsonRecord | undefined;
    const initialCtx = initialProv && initialProv.sourceChunkId
      ? formatProvenanceMcpContext(initialProv as any, finalArtifact as any)
      : null;
    return res.status(201).json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'create_study_artifact',
      resourceUri: finalArtifact.uri,
      mimeType: MCP_APP_HTML_MIME,
      _meta: finalArtifact._meta || created._meta,
      artifact: finalArtifact,
      ...(ravReport ? { ravReport } : {}),
      provenance: initialProv || null,
      mcpContext: initialCtx,
      events: events.slice(0, 20),
      rendered: {
        uri: finalArtifact.uri,
        artifactId: finalArtifact.id,
        title: finalArtifact.title,
        kind: 'study_artifact',
        mimeType: MCP_APP_HTML_MIME,
        csp: MCP_STUDY_APPS_CSP,
        srcdoc,
        bridgeNonce,
        state: finalArtifact.state,
        ...(ravReport ? { ravReport } : {}),
        provenance: initialProv || null,
        mcpContext: initialCtx,
        _meta: finalArtifact._meta || created._meta,
        mcpApp: {
          isUiResource: true,
          allowed: true,
          code: 'LOCAL_STUDY_UI',
          reason: 'Study artifact ui:// resource verified and ready for bidirectional JSON-RPC sandbox.',
        },
      },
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
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const srcdoc = renderStudyArtifactHtml(patched.artifact, { bridgeNonce });
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'patch_artifact_schema',
      resourceUri: patched.resourceUri || patched.artifact.uri,
      prevVersion: patched.prevVersion,
      version: patched.version,
      changedPaths: patched.changedPaths,
      historyEntry: patched.historyEntry,
      artifact: patched.artifact,
      events: events.slice(0, 20),
      rendered: {
        uri: patched.artifact.uri,
        artifactId: patched.artifact.id,
        title: patched.artifact.title,
        kind: 'study_artifact',
        mimeType: MCP_APP_HTML_MIME,
        csp: MCP_STUDY_APPS_CSP,
        srcdoc,
        bridgeNonce,
        state: patched.artifact.state,
        artifact: patched.artifact,
        _meta: patched.artifact._meta,
        mcpApp: {
          isUiResource: true,
          allowed: true,
          code: 'LOCAL_STUDY_UI',
          reason: 'Study artifact spec patched atomically.',
        },
      },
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
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex'))
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    const rendered = computed.artifact
      ? {
          uri: computed.artifact.uri,
          artifactId: computed.artifact.id,
          title: computed.artifact.title,
          kind: 'study_artifact',
          mimeType: MCP_APP_HTML_MIME,
          csp: MCP_STUDY_APPS_CSP,
          srcdoc: renderStudyArtifactHtml(computed.artifact, { bridgeNonce }),
          bridgeNonce,
          state: computed.artifact.state,
          artifact: computed.artifact,
          _meta: computed.artifact._meta,
        }
      : undefined;
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'compute_step_trace',
      ...(computed.resourceUri ? { resourceUri: computed.resourceUri } : {}),
      trace: computed.trace,
      ...(computed.artifact ? { artifact: computed.artifact } : {}),
      ...(rendered ? { rendered } : {}),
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
    const srcdoc = renderStudyArtifactHtml(updated.artifact, { bridgeNonce });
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
      events: events.slice(0, 20),
      rendered: {
        uri: updated.artifact.uri,
        artifactId: updated.artifact.id,
        title: updated.artifact.title,
        kind: 'study_artifact',
        mimeType: MCP_APP_HTML_MIME,
        csp: MCP_STUDY_APPS_CSP,
        srcdoc,
        bridgeNonce,
        state: updated.artifact.state,
        artifact: updated.artifact,
        _meta: updated.artifact._meta,
      },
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
    const srcdoc = renderStudyArtifactHtml(planned.artifact, { bridgeNonce });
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
      events: events.slice(0, 20),
      rendered: {
        uri: planned.artifact.uri,
        artifactId: planned.artifact.id,
        title: planned.artifact.title,
        kind: 'study_artifact',
        mimeType: MCP_APP_HTML_MIME,
        csp: MCP_STUDY_APPS_CSP,
        srcdoc,
        bridgeNonce,
        state: planned.artifact.state,
        artifact: planned.artifact,
        _meta: planned.artifact._meta,
      },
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
    const srcdoc = renderStudyArtifactHtml(outcome.artifact, { bridgeNonce });
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
    return res.json({
      ok: true,
      workspaceId: tenant.workspaceId,
      toolName: 'escalate_scaffolding',
      resourceUri: outcome.resourceUri || outcome.artifact.uri,
      scaffolding: outcome.scaffolding,
      state: outcome.state,
      artifact: outcome.artifact,
      events: events.slice(0, 20),
      rendered: {
        uri: outcome.artifact.uri,
        artifactId: outcome.artifact.id,
        title: outcome.artifact.title,
        kind: 'study_artifact',
        mimeType: MCP_APP_HTML_MIME,
        csp: MCP_STUDY_APPS_CSP,
        srcdoc,
        bridgeNonce,
        state: outcome.artifact.state,
        artifact: outcome.artifact,
        _meta: outcome.artifact._meta,
      },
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
      const srcdoc = renderStudyArtifactHtml(latestArtifact, { bridgeNonce });
      const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
      return res.json({
        ok: true,
        workspaceId: tenant.workspaceId,
        toolName: 'verify_study_artifact',
        resourceUri: latestArtifact.uri,
        ravReport,
        artifact: latestArtifact,
        events: events.slice(0, 20),
        rendered: {
          uri: latestArtifact.uri,
          artifactId: latestArtifact.id,
          title: latestArtifact.title,
          kind: 'study_artifact',
          mimeType: MCP_APP_HTML_MIME,
          csp: MCP_STUDY_APPS_CSP,
          srcdoc,
          bridgeNonce,
          state: latestArtifact.state,
          ravReport,
          artifact: latestArtifact,
          _meta: latestArtifact._meta,
          mcpApp: {
            isUiResource: true,
            allowed: true,
            code: 'LOCAL_STUDY_UI',
            reason: 'Study artifact verified via closed-loop RaV.',
          },
        },
      });
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: toErrorMessage(err, 'Failed running closed-loop RaV verification.') });
    }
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
    const checked = validateStudyBridgeJsonRpcMessage(body, nonce || 'server-bypass-guard');
    if (!checked.ok) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32602, message: checked.error || 'Invalid bridge JSON-RPC payload.' },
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
    const params = asRecord(checked.params);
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
    const events = typeof studyReg.getStudyArtifactEvents === 'function' ? studyReg.getStudyArtifactEvents() : [];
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
        ...(outcome.provenance !== undefined ? { provenance: outcome.provenance } : {}),
        ...(outcome.mcpContext !== undefined ? { mcpContext: outcome.mcpContext } : {}),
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
        const srcdoc = renderStudyArtifactHtml(artifact, { bridgeNonce });
        const activeProv = asRecord(artifact.state).activeProvenance as JsonRecord | undefined;
        const activeCtx = activeProv && activeProv.sourceChunkId
          ? formatProvenanceMcpContext(activeProv as any, artifact as any)
          : null;
        return res.json({
          ok: true,
          runtime: 'express',
          workspaceId: tenant.workspaceId,
          serverId,
          uri: artifact.uri,
          artifactId: artifact.id,
          title: artifact.title,
          kind: 'study_artifact',
          mimeType: MCP_APP_HTML_MIME,
          csp: MCP_STUDY_APPS_CSP,
          srcdoc,
          bridgeNonce,
          state: artifact.state,
          ...(ravReport ? { ravReport } : {}),
          provenance: activeProv || null,
          mcpContext: activeCtx,
          artifact,
          _meta: artifact._meta,
          mcpApp: {
            isUiResource: true,
            allowed: true,
            code: 'LOCAL_STUDY_UI',
            reason: 'Study artifact ui:// resource verified and ready for bidirectional JSON-RPC sandbox.',
          },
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
        const rendered = renderMcpUiResourceToSrcdoc(matchedSurface, {
          bridgeNonce,
          initialState: liveState,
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
    const outcome = applyDeclarativeUiAction(surface, actionName, args, curState);
    if (!outcome.ok) {
      return res.status(400).json({ ok: false, error: outcome.error || 'Invalid declarative UI action.' });
    }
    wsMap.set(surface.surfaceId, outcome.state);
    const bridgeNonce = String(body.bridgeNonce || crypto.randomBytes(12).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const rendered = renderMcpUiResourceToSrcdoc(surface, {
      bridgeNonce,
      initialState: outcome.state,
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

