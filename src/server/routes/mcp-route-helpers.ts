import type { Request, Response } from 'express';
import { getGoogleWorkspaceOAuthStatus } from '../../../server-oauth-mcp.mjs';
import {
  DEFAULT_MCP_WEB_SURFACES,
  MCP_APP_HTML_MIME,
  MCP_STUDY_APPS_CSP,
  buildDoubleIsolatedIframeSrcdoc,
  buildDynamicArtifactCsp,
  canRenderMcpAppsUi,
  evaluateStudyArtifactSecurity,
  isMcpUiResourceUri,
  renderStudyArtifactHtml,
} from '../../../web/lib/mcp-protocol-core.mjs';
import type { ServerRuntimeContext, TenantAuthResult } from '../types.js';

export type JsonRecord = Record<string, unknown>;

export interface McpTenantAuthLike {
  workspaceId: string;
  userId?: string;
  mode?: string;
}

export interface McpGoogleIdentity {
  authenticated: boolean;
  email: string;
  subject: string;
  displayName: string;
  provider: string;
  googleOfflineConfigured: boolean;
  hasSubjectToken: boolean;
  subjectToken: string;
}

export interface McpDeclarativeSurface {
  surfaceId: string;
  uiUri: string;
  title?: string;
  description?: string;
  defaultState?: JsonRecord;
  [key: string]: unknown;
}

export interface McpResourceEntry {
  uri?: string;
  mimeType?: string;
  [key: string]: unknown;
}

export interface McpConnectorLike {
  id: string;
  name?: string;
  transport?: string;
  builtIn?: boolean;
  attestedDigest?: string;
  driftDetected?: boolean;
  enabled?: boolean;
  proxyExecutionTier?: string;
  tools?: Array<{ name?: string; description?: string; inputSchema?: JsonRecord }>;
  resources?: McpResourceEntry[];
  telemetry?: unknown;
  protocolProfile?: {
    extensions?: {
      mcpAppsAdvertised?: boolean;
      mcpAppsOptIn?: boolean;
    };
  };
}

export interface McpSurfaceRegistry {
  getWorkspaceSurfaceStateMap: (workspaceId: string) => Map<string, JsonRecord>;
  getWorkspaceSurfacesWithState: (workspaceId: string) => Array<McpDeclarativeSurface & { state: JsonRecord }>;
  resolveDeclarativeSurface: (surfaceOrUri?: string) => McpDeclarativeSurface | null;
  buildConnectorMcpAppsList: (connectors?: McpConnectorLike[]) => Array<Record<string, unknown>>;
}

export interface ExpressRequestWithRawBody extends Request {
  rawBody?: string;
}

export function asRecord(val: unknown): JsonRecord {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as JsonRecord) : {};
}

export function toErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message || '').trim();
    if (msg) return msg;
  }
  return fallback;
}

export function getErrorStatus(err: unknown, fallback = 400): number {
  if (err && typeof err === 'object' && 'statusCode' in err) {
    const status = Number((err as { statusCode?: unknown }).statusCode);
    if (Number.isFinite(status) && status >= 100) return status;
  }
  return fallback;
}

export function extractBaseOrigin(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : '';
}

export async function resolveWorkspaceGoogleIdentityAsync(
  req: Request,
  tenant: McpTenantAuthLike | TenantAuthResult,
  ctx: ServerRuntimeContext
): Promise<McpGoogleIdentity> {
  const oauthMeta = getGoogleWorkspaceOAuthStatus(process.env);
  let user: { email?: string; firebaseUid?: string; displayName?: string } | null = null;
  try {
    if (tenant?.userId && ctx.localEdge?.authService?.getUserById) {
      user = await ctx.localEdge.authService.getUserById(tenant.userId);
    }
  } catch {}
  let vaultedTokens: Record<string, string> = {};
  try {
    const wsCtx =
      (await ctx.localEdge?.getWorkspaceContextAsync?.(tenant.workspaceId).catch(() => null)) ||
      ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) ||
      ctx.localEdge;
    if (wsCtx?.resolveVaultedTokensAsync && ctx.verifyExpressSameOrigin(req).ok) {
      vaultedTokens = (await wsCtx.resolveVaultedTokensAsync({})) || {};
    }
  } catch {}
  const firstToken = Object.values(vaultedTokens || {}).find(v => typeof v === 'string' && v.trim().length > 0) || '';
  const headerEmail = String(req.get?.('x-firebase-email') || '').trim();
  const userEmail = String(user?.email || headerEmail || '').trim();
  const hasToken = Boolean(firstToken);
  const authenticated = Boolean(
    hasToken ||
      (userEmail && !/^(default|anonymous|local)/i.test(String(tenant?.mode || ''))) ||
      user?.firebaseUid
  );
  return {
    authenticated,
    email: userEmail,
    subject: String(user?.firebaseUid || (authenticated ? tenant?.userId || '' : '')).slice(0, 128),
    displayName: String(user?.displayName || userEmail || '').slice(0, 120),
    provider: 'google',
    googleOfflineConfigured: Boolean(oauthMeta.configured),
    hasSubjectToken: hasToken,
    subjectToken: firstToken,
  };
}

export function createSamplingHostFn(workspaceId: string, ctx: ServerRuntimeContext, res: Response) {
  return async ({ isolated }: { isolated: { contents: unknown; systemInstruction?: unknown } }) => {
    const quota = await ctx.enforceTenantQuotaForRequest(workspaceId);
    if (!quota?.allowed) {
      return {
        ok: false,
        unconfigured: quota?.code === 'MISSING_API_KEY',
        error: quota?.message || 'Workspace AI quota reached.',
      };
    }
    const keys = Array.isArray(quota?.keys) ? quota.keys : [];
    if (keys.length === 0) {
      return {
        ok: false,
        unconfigured: true,
        error: 'No Gemini API key is configured on this workspace for centralized sampling/createMessage.',
      };
    }
    const outcome = await ctx.runGenerateContentCascade({
      keys,
      workspaceId,
      contents: isolated.contents,
      systemInstruction: isolated.systemInstruction,
      primaryModel: 'gemini-helium',
      fallbackModels: [],
      requestedLevel: 'LOW',
      res,
    });
    if (!outcome?.ok) {
      return {
        ok: false,
        error: String(outcome?.error?.message || outcome?.error || 'Host LLM completion failed.'),
      };
    }
    return {
      ok: true,
      text: String(outcome.text || '').trim(),
      model: String(outcome.model || ''),
    };
  };
}

export function createMcpSurfaceRegistry(): McpSurfaceRegistry {
  const mcpWebSurfaceStatesByWorkspace = new Map<string, Map<string, JsonRecord>>();
  const defaultSurfaces = DEFAULT_MCP_WEB_SURFACES as unknown as McpDeclarativeSurface[];

  const getWorkspaceSurfaceStateMap = (workspaceId: string): Map<string, JsonRecord> => {
    const key = String(workspaceId || 'default');
    let wsMap = mcpWebSurfaceStatesByWorkspace.get(key);
    if (!wsMap) {
      wsMap = new Map<string, JsonRecord>();
      for (const s of defaultSurfaces) {
        wsMap.set(s.surfaceId, { ...(s.defaultState || {}) });
      }
      mcpWebSurfaceStatesByWorkspace.set(key, wsMap);
    }
    return wsMap;
  };

  const getWorkspaceSurfacesWithState = (workspaceId: string) => {
    const wsMap = getWorkspaceSurfaceStateMap(workspaceId);
    return defaultSurfaces.map(s => ({
      ...s,
      state: { ...(s.defaultState || {}), ...(wsMap.get(s.surfaceId) || {}) },
    }));
  };

  const resolveDeclarativeSurface = (surfaceOrUri = ''): McpDeclarativeSurface | null => {
    const clean = String(surfaceOrUri || '').trim();
    if (!clean) return null;
    return defaultSurfaces.find(s => s.surfaceId === clean || s.uiUri === clean) || null;
  };

  const buildConnectorMcpAppsList = (connectors: McpConnectorLike[] = []) => {
    return (Array.isArray(connectors) ? connectors : [])
      .filter(c => {
        const resources = Array.isArray(c?.resources) ? c.resources : [];
        const hasUiRes = resources.some(r => isMcpUiResourceUri(r?.uri) || /html|mcp-app/i.test(String(r?.mimeType || '')));
        return Boolean(c?.protocolProfile?.extensions?.mcpAppsAdvertised || hasUiRes);
      })
      .map(c => {
        const resources = Array.isArray(c?.resources) ? c.resources : [];
        const gate = canRenderMcpAppsUi(c, resources[0]?.uri || 'ui://connector/view');
        return {
          id: c.id,
          name: c.name || c.id,
          transport: c.transport,
          attested: Boolean(c.builtIn || c.attestedDigest),
          driftDetected: Boolean(c.driftDetected),
          mcpAppsAdvertised: Boolean(c.protocolProfile?.extensions?.mcpAppsAdvertised),
          mcpAppsOptIn: Boolean(c.protocolProfile?.extensions?.mcpAppsOptIn),
          renderGate: gate,
          uiResources: resources.filter(r => isMcpUiResourceUri(r?.uri) || /html|mcp-app/i.test(String(r?.mimeType || ''))),
        };
      });
  };

  return {
    getWorkspaceSurfaceStateMap,
    getWorkspaceSurfacesWithState,
    resolveDeclarativeSurface,
    buildConnectorMcpAppsList,
  };
}

export interface StudySecurityInspectorLike {
  inspectStudyArtifactSecurity?: (input?: JsonRecord) => JsonRecord & { ok?: boolean; blocked?: boolean; blockingCount?: number };
}

export function buildHardenedStudyRender(
  studyReg: StudySecurityInspectorLike | null | undefined,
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
): { ok: true; securityReport: JsonRecord; rendered: JsonRecord; innerSrcdoc: string } | { ok: false; securityReport: JsonRecord } {
  const allowlistScriptOrigins = Array.isArray(options.allowlistScriptOrigins) ? options.allowlistScriptOrigins : [];
  const allowlistConnectOrigins = Array.isArray(options.allowlistConnectOrigins) ? options.allowlistConnectOrigins : [];
  const innerSrcdoc = renderStudyArtifactHtml(artifact as unknown as Parameters<typeof renderStudyArtifactHtml>[0], {
    bridgeNonce: options.bridgeNonce,
    allowlistScriptOrigins,
    allowlistConnectOrigins,
  });
  // Fail-closed: always inspect via registry hook or direct canonical evaluator.
  const securityReport = (
    studyReg && typeof studyReg.inspectStudyArtifactSecurity === 'function'
      ? studyReg.inspectStudyArtifactSecurity({
          artifactId: artifact.id,
          probeHtml: innerSrcdoc,
          allowlistScriptOrigins,
          allowlistConnectOrigins,
        })
      : (evaluateStudyArtifactSecurity({
          html: innerSrcdoc,
          allowlistScriptOrigins,
          allowlistConnectOrigins,
        }) as unknown as JsonRecord)
  ) as JsonRecord & { blocked?: boolean; blockingCount?: number };
  if (!securityReport || securityReport.blocked) {
    return { ok: false, securityReport: securityReport || { blocked: true, blockingCount: 1 } };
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
    innerSrcdoc,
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
      securityReport,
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
}
