import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  auditMcpConnectorSecurity,
  classifyMcpToolAccess,
  formatMcpToolResultAsCitation,
  inspectMcpToolMetadata,
} from '../../../web/lib/mcp-core.mjs';
import {
  MCP_APP_HTML_MIME,
  MCP_APP_JSON_MIME,
  MCP_STUDY_APPS_CSP,
  buildDoubleIsolatedIframeSrcdoc,
  buildDynamicArtifactCsp,
  canRenderMcpAppsUi,
  isMcpAppsUiContent,
  isMcpUiResourceUri,
  isStudyArtifactUri,
  renderMcpUiResourceToSrcdoc,
  renderStudyArtifactHtml,
} from '../../../web/lib/mcp-protocol-core.mjs';
import { BUILTIN_WEB_SEARCH_CONNECTOR_ID } from '../../../web/lib/web-search-mcp-core.mjs';
import {
  evaluateIntentBoundToolAuth,
  evaluateSafeMcpLookahead,
  inspectOutboundPayloadDlp,
  scanAndSanitizeInboundContent,
} from '../../../web/lib/security-core.mjs';
import { validateEditedToolArgs } from '../../../web/lib/duet-core.mjs';
import type { ServerRuntimeContext } from '../types.js';
import {
  type JsonRecord,
  type McpConnectorLike,
  type McpSurfaceRegistry,
  asRecord,
  resolveWorkspaceGoogleIdentityAsync,
  toErrorMessage,
} from './mcp-route-helpers.js';

interface ToolFinding {
  label?: string;
}

interface ToolReportItem {
  toolName?: string;
  findings?: ToolFinding[];
}

interface StandingEvaluationResult {
  decision?: string;
  policy: string;
  reason: string;
  hardBlocked?: boolean;
  taintedSuspended?: boolean;
}

interface ExecutionErrorMeta {
  message?: string;
  crossSiteBlocked?: boolean;
  decision?: string;
  requiresHitl?: boolean;
  policyCode?: string;
  sourceOrigins?: unknown[];
  targetOrigin?: string;
  racBlocked?: boolean;
  violationKind?: string;
  ruleId?: string;
  ddgBlocked?: boolean;
  blockedEdge?: unknown;
  layerLabel?: string;
  etdiBlocked?: boolean;
  etdiCheck?: unknown;
}

export function registerMcpGovernanceRoutes(
  app: Express,
  ctx: ServerRuntimeContext,
  surfaces: McpSurfaceRegistry
): void {
  const { getWorkspaceSurfaceStateMap, resolveDeclarativeSurface } = surfaces;

  app.post('/api/mcp/security/evaluate', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;
    const body = asRecord(req.body);
    const serverId = String(body.serverId || '');
    const toolName = String(body.toolName || '');
    const args = asRecord(body.args);
    const userIntentText = String(body.userIntentText || '');
    const taintedReasons = Array.isArray(body.taintedReasons) ? body.taintedReasons : [];
    const isAutonomous = Boolean(body.isAutonomous);

    if (!serverId || !toolName) {
      return res.status(400).json({ error: 'serverId and toolName are required.' });
    }
    const conn = wsMcp.getConnector(serverId) as (McpConnectorLike & { writePolicy?: string; tools?: Array<{ name?: string; description?: string }> }) | null;
    if (!conn) {
      return res.status(404).json({ error: `MCP connector "${serverId}" not found.` });
    }
    const all = wsMcp.listPublic();
    const audit = auditMcpConnectorSecurity(conn, all);
    const toolMeta = (conn.tools || []).find(t => t.name === toolName) || { name: toolName };
    const toolReport =
      ((audit.toolReports || []) as ToolReportItem[]).find(r => r.toolName === toolName) ||
      inspectMcpToolMetadata(toolMeta, { connectorId: conn.id, builtIn: Boolean(conn.builtIn) });
    const accessLevel = classifyMcpToolAccess(toolMeta);
    const qualifiedName = `mcp__${conn.id}__${toolName}`;

    if (audit.driftDetected) {
      return res.json({
        ok: true,
        decision: 'block',
        riskLevel: 'critical',
        policy: 'attest_mcp_drift',
        reason: `AttestMCP blocked "${toolName}": connector "${conn.name}" has unverified manifest drift since last attestation.`,
        accessLevel,
        toolReport,
        auditStatus: audit.status,
      });
    }
    if ((audit.quarantinedTools || []).includes(toolName)) {
      const findingLabels = ((toolReport as ToolReportItem).findings || []).map(f => f.label).join('; ');
      return res.json({
        ok: true,
        decision: 'block',
        riskLevel: 'critical',
        policy: 'mcp_inspect_quarantine',
        reason: `MCPInspect quarantined "${toolName}": ${findingLabels || 'suspicious metadata'}`,
        accessLevel,
        toolReport,
        auditStatus: audit.status,
      });
    }

    const guard = evaluateSafeMcpLookahead({
      toolName: qualifiedName,
      args,
      isAutonomous,
      taintedReasons,
      accessLevel,
      userIntentText,
      connector: conn,
    });

    const intentVerdict = evaluateIntentBoundToolAuth({
      toolName: qualifiedName,
      args,
      userIntentText,
      taintedReasons,
      accessLevel,
      connector: conn,
    });

    let finalDecision = guard.decision;
    let finalReason = guard.reason;
    let finalPolicy = guard.policy || 'allow';
    let standingEvaluation: StandingEvaluationResult | null = null;
    if (finalDecision === 'allow' && accessLevel === 'write' && conn.writePolicy === 'deny') {
      finalDecision = 'block';
      finalPolicy = 'connector_read_only_policy';
      finalReason = `Blocked by connector read-only policy ("${toolName}" is a write tool).`;
    } else if (finalDecision === 'allow' && accessLevel === 'write') {
      standingEvaluation =
        (wsCtx?.evaluateStandingRuleForTool?.({
          toolName: qualifiedName,
          args,
          connectorId: conn.id,
          taintedReasons,
          meta: { rawToolName: toolName, description: toolMeta?.description || '' },
        }) as StandingEvaluationResult | null) || null;
      if (standingEvaluation?.decision === 'auto_approve') {
        finalDecision = 'allow';
        finalPolicy = standingEvaluation.policy;
        finalReason = standingEvaluation.reason;
      } else if (standingEvaluation?.hardBlocked) {
        finalDecision = 'require_hitl';
        finalPolicy = standingEvaluation.policy;
        finalReason = standingEvaluation.reason;
      } else if (standingEvaluation?.taintedSuspended) {
        finalDecision = 'require_hitl';
        finalPolicy = standingEvaluation.policy;
        finalReason = standingEvaluation.reason;
      } else {
        finalDecision = 'require_hitl';
        finalPolicy = 'mcp_write_hitl';
        finalReason = `Write tool "${toolName}" requires explicit user approval before execution.`;
      }
    }

    return res.json({
      ok: true,
      decision: finalDecision,
      riskLevel: guard.riskLevel || 'normal',
      policy: finalPolicy,
      reason: finalReason || 'Clean: passed MCPInspect, AttestMCP, DLP, and ShieldMCP/SEMFW checks.',
      intentDecision: intentVerdict.decision,
      standingEvaluation,
      accessLevel,
      toolReport,
      auditStatus: audit.status,
    });
  });

  app.get('/api/mcp/eval/metrics', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const serverId = String(req.query?.serverId || '').trim();
    const connectors = wsMcp.listPublic() as McpConnectorLike[];
    const telemetry = serverId
      ? { [serverId]: wsMcp.getTelemetry(serverId) }
      : Object.fromEntries(connectors.map(c => [c.id, c.telemetry || wsMcp.getTelemetry(c.id)]));
    return res.json({
      ok: true,
      runtime: 'express',
      telemetry,
      history: wsMcp.listEvalHistory(serverId),
    });
  });

  app.post('/api/mcp/eval/run', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const serverId = String(body.serverId || 'study-actions');
    const suites = body.suites ?? ['all'];
    try {
      const out = await wsMcp.runReliabilityBenchmark(serverId, {
        suites: Array.isArray(suites) ? suites : [String(suites || 'all')],
      });
      return res.json({ ok: true, runtime: 'express', ...out });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to run MCP reliability benchmark') });
    }
  });

  app.post('/api/mcp/connectors/:id/fault-mode', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = wsMcp.setFaultInjection(String(req.params.id || ''), asRecord(req.body));
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to set MCP fault-injection profile') });
    }
  });

  app.get('/api/mcp/design/audit', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const serverId = String(req.query?.serverId || '').trim();
      const report = wsMcp.getDesignReport(serverId);
      return res.json({ ok: true, runtime: 'express', report });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to compute MCP tool design audit') });
    }
  });

  app.post('/api/mcp/connectors/:id/interface-design', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = wsMcp.setInterfaceDesign(String(req.params.id || ''), asRecord(req.body));
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to set MCP interface design profile') });
    }
  });

  app.get('/api/mcp/ecosystem', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const query = String(req.query?.query || '').trim().slice(0, 400);
      const role = String(req.query?.role || 'worker').trim();
      const report = await wsMcp.getEcosystemReportAsync({ query, role });
      return res.json({ ok: true, runtime: 'express', report });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to compute MCP ecosystem report') });
    }
  });

  app.post('/api/mcp/routing-config', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const routingConfig = wsMcp.setRoutingConfig(asRecord(req.body));
      const report = await wsMcp.getEcosystemReportAsync({});
      return res.json({ ok: true, runtime: 'express', routingConfig, report });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to update MCP routing policy') });
    }
  });

  app.post('/api/mcp/routing/simulate', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    try {
      const query = String(body.query || '').trim().slice(0, 400);
      const role = String(body.role || 'worker').trim();
      const trace = await wsMcp.simulateRoutingAsync({ query, role });
      return res.json({ ok: true, runtime: 'express', trace });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to simulate MCP intent routing') });
    }
  });

  app.post('/api/mcp/routing/sync', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    try {
      const connectorId = String(body.connectorId || '').trim();
      const probeWellKnown = body.probeWellKnown !== false;
      const syncResult = await wsMcp.syncScaleMcpRegistry({ connectorId, probeWellKnown });
      const report = await wsMcp.getEcosystemReportAsync({});
      return res.json({ ok: true, runtime: 'express', syncResult, report });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to synchronize ScaleMCP live tools/list registry') });
    }
  });

  app.post('/api/mcp/routing/discover', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    try {
      const query = String(body.query || '').trim().slice(0, 400);
      const connectorId = String(body.connectorId || '').trim();
      const role = String(body.role || 'worker').trim();
      const limit = Number(body.limit ?? wsMcp.getRoutingConfig().topK ?? 3);
      const usedTools = Array.isArray(body.usedTools) ? body.usedTools : [];
      const disc = await wsMcp.discoverToolsForRun({ query, connectorId, role, limit, usedTools });
      const declarations = Array.isArray(disc?.declarations)
        ? (disc.declarations as Array<{ name?: string; lazySchemaStub?: boolean }>).map(d => ({
            name: d.name,
            lazySchemaStub: Boolean(d.lazySchemaStub),
          }))
        : [];
      return res.json({
        ok: Boolean(disc?.ok),
        runtime: 'express',
        discovery: {
          scoringBackend: disc?.scoringBackend || 'bm25_fallback',
          stage1MatchedSites: Array.isArray(disc?.stage1MatchedSites) ? disc.stage1MatchedSites : [],
          stage1SkippedSites: Array.isArray(disc?.stage1SkippedSites) ? disc.stage1SkippedSites : [],
          activatedTools: Array.isArray(disc?.activatedTools) ? disc.activatedTools : [],
          matchedResources: Array.isArray(disc?.matchedResources) ? disc.matchedResources : [],
          declarations,
          tokenBudget: disc?.tokenBudget || { flatTokens: 0, routedTokens: 0, savedTokens: 0, savedPct: 0 },
        },
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to run active discover_mcp_tools') });
    }
  });

  app.get('/api/mcp/pool', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const serverId = String(req.query?.serverId || '').trim();
      const pool = wsMcp.getPoolStatus(serverId);
      return res.json({ ok: true, runtime: 'express', pool });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to inspect MCP connection pool') });
    }
  });

  app.post('/api/mcp/connectors/:id/reconnect', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const pool = await wsMcp.reconnectPool(String(req.params.id || ''));
      return res.json({ ok: true, runtime: 'express', pool });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to reconnect MCP connector') });
    }
  });

  app.post('/api/mcp/pool/reset', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const pool = await wsMcp.reconnectPool('');
      return res.json({ ok: true, runtime: 'express', pool });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to reset MCP connection pool') });
    }
  });

  app.post('/api/mcp/connectors/:id/toggle', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const connector = wsMcp.toggleConnector(String(req.params.id || ''), asRecord(req.body));
      return res.json({ ok: true, runtime: 'express', connector });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to update MCP connector') });
    }
  });

  app.delete('/api/mcp/connectors/:id', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    try {
      const deleted = wsMcp.removeConnector(String(req.params.id || ''));
      if (!deleted) return res.status(404).json({ error: 'Connector not found' });
      return res.json({ ok: true, deleted: true });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Cannot delete connector') });
    }
  });

  app.post('/api/mcp/resources/read', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const serverId = String(body.serverId || 'study-actions');
    const uri = String(body.uri || '');
    const sessionId = String(body.sessionId || '');
    const renderUi = body.renderUi === true;
    try {
      const cleanUri = uri.trim();
      const conn = wsMcp.getConnector(serverId);
      const matchedSurface = resolveDeclarativeSurface(cleanUri);
      const data = matchedSurface
        ? {
            contents: [
              {
                uri: matchedSurface.uiUri,
                mimeType: MCP_APP_JSON_MIME,
                text: JSON.stringify(
                  {
                    ...matchedSurface,
                    state: {
                      ...(matchedSurface.defaultState || {}),
                      ...(getWorkspaceSurfaceStateMap(tenant.workspaceId).get(matchedSurface.surfaceId) || {}),
                    },
                  },
                  null,
                  2
                ),
              },
            ],
          }
        : await wsMcp.readResource(serverId, cleanUri);
      if (sessionId && conn && typeof wsMcp.recordSessionOriginTouch === 'function') {
        wsMcp.recordSessionOriginTouch(sessionId.slice(0, 80), conn, 'read');
      }
      const isUi = isMcpUiResourceUri(cleanUri) || isMcpAppsUiContent(data);
      const gate = canRenderMcpAppsUi(conn, cleanUri);
      let rendered: JsonRecord | null = null;
      if ((isUi || renderUi) && gate.allowed) {
        const bridgeNonce = crypto.randomBytes(12).toString('hex');
        const studyReg = wsMcp as unknown as {
          getStudyArtifact?: (idOrUri: string) => (JsonRecord & { id: string; uri: string; title: string; state?: JsonRecord; _meta?: JsonRecord }) | null;
          inspectStudyArtifactSecurity?: (input?: JsonRecord) => JsonRecord & { ok?: boolean; blocked?: boolean };
        };
        if (isStudyArtifactUri(cleanUri) && typeof studyReg.getStudyArtifact === 'function') {
          const studyArt = studyReg.getStudyArtifact(cleanUri);
          if (studyArt) {
            const innerSrcdoc = renderStudyArtifactHtml(studyArt as unknown as Parameters<typeof renderStudyArtifactHtml>[0], { bridgeNonce });
            const securityReport = typeof studyReg.inspectStudyArtifactSecurity === 'function'
              ? studyReg.inspectStudyArtifactSecurity({ artifactId: studyArt.id, probeHtml: innerSrcdoc })
              : null;
            if (securityReport && securityReport.blocked) {
              return res.status(403).json({
                error: 'Study artifact blocked by static sandbox security inspection.',
                securityReport,
              });
            }
            const dynamicCsp = buildDynamicArtifactCsp();
            const srcdoc = buildDoubleIsolatedIframeSrcdoc(innerSrcdoc, {
              bridgeNonce,
              title: studyArt.title,
            });
            rendered = {
              uri: studyArt.uri,
              artifactId: studyArt.id,
              title: studyArt.title,
              kind: 'study_artifact',
              mimeType: MCP_APP_HTML_MIME,
              csp: dynamicCsp.httpHeaderCsp || MCP_STUDY_APPS_CSP,
              isolationMode: 'double_sandbox_srcdoc',
              srcdoc,
              bridgeNonce,
              state: studyArt.state,
              ...(securityReport ? { securityReport } : {}),
              artifact: studyArt,
              _meta: studyArt._meta,
            };
          }
        }
        if (!rendered) {
          const liveState = matchedSurface
            ? {
                ...(matchedSurface.defaultState || {}),
                ...(getWorkspaceSurfaceStateMap(tenant.workspaceId).get(matchedSurface.surfaceId) || {}),
              }
            : null;
          const reqOrigin = String(req.headers.origin || '').trim()
            || `${String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim()}://${String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim()}`;
          const out = renderMcpUiResourceToSrcdoc(matchedSurface || data, {
            uri: cleanUri,
            bridgeNonce,
            initialState: liveState,
            parentOrigin: reqOrigin,
          });
          rendered = { ...(out as JsonRecord), bridgeNonce };
        }
      }
      return res.json({
        ok: true,
        runtime: 'express',
        ...data,
        mcpApp: { isUiResource: isUi, ...gate },
        ...(rendered ? { rendered } : {}),
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to read MCP resource') });
    }
  });

  app.post('/api/mcp/tools/execute', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MCP execution rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const serverId = String(body.serverId || '');
    const toolName = String(body.toolName || '');
    const args = asRecord(body.args);
    const sessionId = String(body.sessionId || '');
    const runId = String(body.runId || '');
    const racReanchor = body.racReanchor === true;
    const crossSiteApproved = body.crossSiteApproved === true;
    const presentedAudience = String(body.presentedAudience || '');

    if (!serverId || !toolName) {
      return res.status(400).json({ error: 'serverId and toolName are required.' });
    }
    try {
      const conn = wsMcp.getConnector(serverId) as (McpConnectorLike & { untrustedExternalReads?: boolean }) | null;
      const toolMeta = conn?.tools?.find(t => t.name === toolName);
      let cleanArgs = args;
      if (toolMeta?.inputSchema) {
        const checked = validateEditedToolArgs(toolMeta.inputSchema, cleanArgs);
        if (!checked.ok) {
          return res.status(400).json({ error: checked.error || 'Invalid tool arguments.' });
        }
        cleanArgs = asRecord(checked.args);
      }
      const dlp = inspectOutboundPayloadDlp(`mcp__${serverId}__${toolName}`, cleanArgs);
      if (dlp.blocked) {
        return res.status(403).json({ error: dlp.blockReason, dlpBlocked: true });
      }
      const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenant, ctx);
      const rawRes = await wsMcp.executeTool(serverId, toolName, cleanArgs, {
        ...(sessionId ? { sessionId: sessionId.slice(0, 80) } : {}),
        ...(runId ? { runId: runId.slice(0, 80) } : {}),
        ...(racReanchor ? { racReanchor: true } : {}),
        ...(crossSiteApproved ? { crossSiteApproved: true } : {}),
        ...(presentedAudience ? { presentedAudience: presentedAudience.slice(0, 180) } : {}),
        ...(body.persona ? { persona: String(body.persona) } : {}),
        googleIdentity,
      });
      const cited = formatMcpToolResultAsCitation(conn?.name || serverId, toolName, rawRes, []);
      const isUntrustedBuiltin = Boolean(conn?.untrustedExternalReads || conn?.id === BUILTIN_WEB_SEARCH_CONNECTOR_ID);
      const scan = conn?.builtIn && !isUntrustedBuiltin
        ? { wrappedText: cited.textSummary, flagged: false, risk: 'none', reasons: [] }
        : scanAndSanitizeInboundContent(cited.textSummary, {
            sourceKind: isUntrustedBuiltin ? 'web' : 'mcp',
            sourceName: `${conn?.name || serverId}:${toolName}`,
          });
      return res.json({
        ok: !rawRes?.isError,
        runtime: 'express',
        result: rawRes,
        content: scan.wrappedText || cited.textSummary,
        addedSources: cited.addedSources,
        citeKey: cited.citeKey,
        security: { flagged: scan.flagged, risk: scan.risk, reasons: scan.reasons },
      });
    } catch (err: unknown) {
      const errObj = (err && typeof err === 'object' ? err : {}) as ExecutionErrorMeta;
      if (errObj.crossSiteBlocked) {
        return res.status(403).json({
          error: toErrorMessage(err, 'Blocked by Step 5 Cross-Site Trust Boundary.'),
          crossSiteBlocked: true,
          decision: errObj.decision || 'block',
          requiresHitl: Boolean(errObj.requiresHitl),
          policyCode: errObj.policyCode || '',
          sourceOrigins: Array.isArray(errObj.sourceOrigins) ? errObj.sourceOrigins : [],
          targetOrigin: String(errObj.targetOrigin || ''),
        });
      }
      if (errObj.racBlocked) {
        return res.status(403).json({
          error: toErrorMessage(err, 'Blocked by RAC workflow-lineage guard.'),
          racBlocked: true,
          violationKind: errObj.violationKind || '',
          ruleId: errObj.ruleId || '',
        });
      }
      if (errObj.ddgBlocked) {
        return res.status(403).json({
          error: toErrorMessage(err, 'Blocked by MindGuard Decision Dependence Graph.'),
          ddgBlocked: true,
          blockedEdge: errObj.blockedEdge || null,
          layerLabel: errObj.layerLabel || 'MindGuard DDG · Poison Block',
        });
      }
      if (errObj.etdiBlocked) {
        return res.status(403).json({
          error: toErrorMessage(err, 'Blocked by ETDI immutable version or OAuth binding verification.'),
          etdiBlocked: true,
          etdiCheck: errObj.etdiCheck || null,
        });
      }
      return res.status(400).json({ error: toErrorMessage(err, 'MCP execution failed') });
    }
  });

  app.get('/api/mcp/lineage', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const sessionId = String(req.query?.sessionId || req.query?.runId || '').trim().slice(0, 80);
    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId or runId query parameter is required.' });
    }
    try {
      const report = wsMcp.getMcpLineageReport(sessionId);
      return res.json({ ok: true, runtime: 'express', report });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to inspect MCP workflow lineage') });
    }
  });

  app.post('/api/mcp/lineage/reanchor', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site RAC re-anchor rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const resolvedKey = String(body.sessionId || body.runId || '').trim().slice(0, 80);
    if (!resolvedKey) {
      return res.status(400).json({ error: 'sessionId or runId is required.' });
    }
    try {
      wsMcp.reanchorMcpLineageState(resolvedKey, {
        approvalId: String(body.approvalId || '').slice(0, 80),
        authorizedBy: tenant.userId || 'human_hitl',
        reason: String(body.reason || 'Interactive human root re-anchor').slice(0, 200),
        ...(body.targetCeiling !== undefined ? { targetCeiling: Number(body.targetCeiling) } : {}),
      });
      const report = wsMcp.getMcpLineageReport(resolvedKey);
      return res.json({ ok: true, runtime: 'express', report });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to re-anchor MCP workflow lineage') });
    }
  });

  app.post('/api/mcp/lineage/reset', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site RAC reset rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'admin' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const resolvedKey = String(body.sessionId || body.runId || '').trim().slice(0, 80);
    if (!resolvedKey) {
      return res.status(400).json({ error: 'sessionId or runId is required.' });
    }
    try {
      const deleted = wsMcp.resetMcpLineageState(resolvedKey);
      return res.json({ ok: true, runtime: 'express', reset: Boolean(deleted) });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Failed to reset MCP workflow lineage') });
    }
  });

  app.get('/api/mcp/trust-boundary/summary', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const sessionId = String(req.query?.sessionId || '').trim().slice(0, 80);
    const summary = wsMcp.getCrossSiteTrustSummary({ sessionId });
    return res.json({
      ok: true,
      runtime: 'express',
      workspaceId: tenant.workspaceId,
      summary,
    });
  });

  app.post('/api/mcp/trust-boundary/msti-check', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site MSTI check rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const serverId = String(body.serverId || '').trim();
    if (!serverId) {
      return res.status(400).json({ error: 'serverId is required.' });
    }
    try {
      const out = wsMcp.runMstiCheck(serverId, {
        proposedTools: Array.isArray(body.proposedTools) ? body.proposedTools : null,
        scriptOrigin: String(body.scriptOrigin || ''),
        thirdPartyScriptSignals: Array.isArray(body.thirdPartyScriptSignals) ? body.thirdPartyScriptSignals : [],
        applyReport: Boolean(body.applyReport),
      });
      return res.json({
        ok: true,
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'MSTI check failed.') });
    }
  });

  app.post('/api/mcp/trust-boundary/simulate', async (req: Request, res: Response) => {
    const originCheck = ctx.verifyExpressSameOrigin(req);
    if (!originCheck.ok) {
      return res.status(403).json({ error: 'Cross-site trust simulation rejected.' });
    }
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(tenant.workspaceId);
    const body = asRecord(req.body);
    const targetServerId = String(body.targetServerId || '').trim();
    if (!targetServerId) {
      return res.status(400).json({ error: 'targetServerId is required.' });
    }
    try {
      const googleIdentity = await resolveWorkspaceGoogleIdentityAsync(req, tenant, ctx);
      const out = wsMcp.simulateCrossSiteBoundary({
        sourceServerId: String(body.sourceServerId || ''),
        targetServerId,
        toolName: String(body.toolName || ''),
        toolAccessLevel: String(body.toolAccessLevel || 'write'),
        presentedAudience: String(body.presentedAudience || ''),
        requestedScopes: Array.isArray(body.requestedScopes) ? body.requestedScopes : [],
        crossSiteApproved: Boolean(body.crossSiteApproved),
        racReanchor: Boolean(body.racReanchor),
        claimedOrigin: String(body.claimedOrigin || ''),
        claimedSenderRole: String(body.claimedSenderRole || 'external_origin'),
        sourcePayload: body.sourcePayload,
        googleIdentity: googleIdentity.authenticated
          ? googleIdentity
          : {
              authenticated: true,
              subject: `google_sub_${tenant.userId || 'user'}`,
              email: 'shared-google-user@workspace.local',
            },
      });
      return res.json({
        runtime: 'express',
        workspaceId: tenant.workspaceId,
        ...out,
      });
    } catch (err: unknown) {
      return res.status(400).json({ error: toErrorMessage(err, 'Cross-site boundary simulation failed.') });
    }
  });
}
