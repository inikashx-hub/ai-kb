/**
 * Step 1: MCP Apps ui:// Study Artifacts & Bidirectional JSON-RPC Bridge
 *
 * Implements the io.modelcontextprotocol/ui extension contract:
 * - Tool metadata linking via _meta.ui.resourceUri (ui://study/<id>)
 * - text/html;profile=mcp-app interactive study widgets
 * - Typed bidirectional JSON-RPC 2.0 postMessage events:
 *   answer_submitted, node_clicked, request_hint, parameter_changed
 *
 * Pure zero-dependency TypeScript (browser & server safe).
 */

export * from './mcp-study-schema.js';
export * from './mcp-study-trace.js';
export * from './mcp-study-malleable.js';
export * from './mcp-study-pedagogy.js';
export * from './mcp-study-rav.js';
export * from './mcp-study-memory.js';
export * from './mcp-study-security.js';

export * from './mcp-study-ui-protocol.js';
export * from './mcp-study-ui-seeds.js';
export * from './mcp-study-ui-minify.js';
export * from './mcp-study-ui-render.js';
export * from './mcp-study-ui-store.js';

import {
  MCP_STUDY_UI_URI_PREFIX,
  MCP_STUDY_TOOL_NAMES,
  isStudyArtifactUri,
} from './mcp-study-ui-protocol.js';

export interface StudyToolLookupEntryLike {
  connector?: { id?: string; name?: string; [key: string]: unknown };
  tool?: { name?: string; [key: string]: unknown };
  accessLevel?: string;
  qualifiedName?: string;
  [key: string]: unknown;
}

export interface StudyToolBundleLike<TDecl extends { name?: string } = { name?: string }> {
  declarations: TDecl[];
  toolLookup: Map<string, StudyToolLookupEntryLike>;
  routingTrace?: Record<string, unknown>;
}

export function isStudyArtifactWidgetToolName(
  toolName: string,
  entry?: StudyToolLookupEntryLike | null
): boolean {
  const cleanName = String(toolName || '').trim();
  if (!cleanName) return false;
  const entryTool = String(entry?.tool?.name || '').trim();
  const entryConnId = String(entry?.connector?.id || '').trim().toLowerCase();
  if (entryTool && (MCP_STUDY_TOOL_NAMES as readonly string[]).includes(entryTool)) {
    return !entryConnId || entryConnId === 'study-actions';
  }
  const normalized = cleanName.startsWith('mcp__study-actions__')
    ? cleanName.slice('mcp__study-actions__'.length)
    : cleanName;
  return (MCP_STUDY_TOOL_NAMES as readonly string[]).includes(normalized);
}

export function filterStudyArtifactToolsFromBundle<TDecl extends { name?: string } = { name?: string }>(
  mcpBundle: StudyToolBundleLike<TDecl> | null | undefined,
  visualArtifacts: boolean
): StudyToolBundleLike<TDecl> {
  const baseDecls = Array.isArray(mcpBundle?.declarations) ? mcpBundle.declarations : [];
  const baseLookup = mcpBundle?.toolLookup instanceof Map ? mcpBundle.toolLookup : new Map<string, StudyToolLookupEntryLike>();
  if (visualArtifacts) {
    return {
      declarations: baseDecls,
      toolLookup: baseLookup,
      ...(mcpBundle?.routingTrace ? { routingTrace: mcpBundle.routingTrace } : {}),
    };
  }
  const nextLookup = new Map<string, StudyToolLookupEntryLike>();
  for (const [k, entry] of baseLookup.entries()) {
    if (!isStudyArtifactWidgetToolName(k, entry)) {
      nextLookup.set(k, entry);
    }
  }
  const nextDeclarations = baseDecls.filter((d) => {
    const name = String(d?.name || '');
    const entry = baseLookup.get(name) || null;
    return !isStudyArtifactWidgetToolName(name, entry);
  });
  return {
    declarations: nextDeclarations,
    toolLookup: nextLookup,
    ...(mcpBundle?.routingTrace ? { routingTrace: mcpBundle.routingTrace } : {}),
  };
}

export function extractStudyArtifactMetaFromToolResult(rawRes: unknown): {
  studyResourceUri?: string;
  studyArtifactId?: string;
  studyArtifactTitle?: string;
} {
  if (!rawRes || typeof rawRes !== 'object') return {};
  const rec = rawRes as Record<string, unknown>;
  const sc = rec.structuredContent && typeof rec.structuredContent === 'object'
    ? (rec.structuredContent as Record<string, unknown>)
    : null;
  const art = (rec.artifact && typeof rec.artifact === 'object'
    ? rec.artifact
    : sc?.artifact && typeof sc.artifact === 'object'
      ? sc.artifact
      : null) as Record<string, unknown> | null;
  const rawUri = String(
    rec.resourceUri || rec.contrastResourceUri || sc?.resourceUri || sc?.contrastResourceUri || art?.uri || ''
  ).trim();
  if (!isStudyArtifactUri(rawUri)) return {};
  const artifactId = String(art?.id || rawUri.slice(MCP_STUDY_UI_URI_PREFIX.length) || '').trim();
  const artifactTitle = String(art?.title || '').trim();
  return {
    studyResourceUri: rawUri,
    ...(artifactId ? { studyArtifactId: artifactId } : {}),
    ...(artifactTitle ? { studyArtifactTitle: artifactTitle } : {}),
  };
}


