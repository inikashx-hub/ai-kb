/**
 * Step 10: Hardened ui:// Sandbox Security Engine
 * (MCPTox arXiv:2508.14925, MCP at First Glance arXiv:2506.13538,
 *  MCPXKIT arXiv:2508.12538, MCP Threat Modeling arXiv:2603.22489)
 *
 * Pure zero-dependency browser/server-safe module enforcing:
 *   1. Dynamic CSP builder (default connect-src 'none', strict script allowlist)
 *   2. Exact postMessage JSON-RPC method allowlist + confirmation tier classification
 *      (blocks silent _meta.ui.visibility: ["app"] tool invocations)
 *   3. Untrusted source text sanitization (invisible Unicode, HTML/scripts, injection markers)
 *   4. Static/schema inspection on tool metadata & generated HTML for prompt injection
 *      and deceptive UI overlays
 *   5. Double-isolated sandboxed srcdoc iframe wrapper
 */
export type StudySecuritySeverity = 'low' | 'medium' | 'high' | 'critical';
export type StudySecurityCategory = 'tool_poisoning' | 'prompt_injection' | 'exfiltration' | 'deceptive_overlay' | 'unsafe_html' | 'hidden_app_visibility' | 'csp_violation' | 'unicode_steganography';
export type StudyBridgeActionTier = 'read_only' | 'state_mutating' | 'external';
export interface StudyDynamicCspSpec {
    httpHeaderCsp: string;
    metaCsp: string;
    outerShellMetaCsp: string;
    connectSrc: string;
    scriptSrc: string;
    allowlistedScriptOrigins: string[];
    allowlistedConnectOrigins: string[];
    externalScriptsBlocked: boolean;
    networkExfiltrationBlocked: boolean;
}
export interface StudyBridgeActionPolicy {
    allowed: boolean;
    method: string;
    eventType: string;
    actionTier: StudyBridgeActionTier;
    requiresHostConfirmation: boolean;
    silentAppVisibilityBlocked: boolean;
    reason: string;
}
export interface StudySecurityFinding {
    id: string;
    severity: StudySecuritySeverity;
    category: StudySecurityCategory;
    target: string;
    message: string;
    snippet?: string;
    blocking: boolean;
}
export interface StudySecurityReport {
    ok: boolean;
    blocked: boolean;
    score: number;
    riskLevel: StudySecuritySeverity | 'safe';
    isolationMode: 'double_sandbox_srcdoc';
    csp: StudyDynamicCspSpec;
    findings: StudySecurityFinding[];
    blockingCount: number;
    warningCount: number;
    inspectedToolsCount: number;
    sanitizedFieldsCount: number;
    allowedMethods: string[];
    confirmRequiredEvents: string[];
    inspectedAt: string;
}
export declare const STUDY_SECURITY_READ_ONLY_EVENTS: readonly string[];
export declare const STUDY_SECURITY_MUTATING_EVENTS: readonly string[];
export declare const STUDY_SECURITY_ALLOWED_METHODS: readonly string[];
export declare const STUDY_SECURITY_DEFAULT_SCRIPT_ALLOWLIST: readonly string[];
export declare const STUDY_SECURITY_READ_ONLY_TOOLS: readonly string[];
export declare function buildDynamicArtifactCsp(options?: {
    allowlistScriptOrigins?: ReadonlyArray<string>;
    allowlistConnectOrigins?: ReadonlyArray<string>;
}): StudyDynamicCspSpec;
export declare function classifyBridgeActionTier(input: {
    method: string;
    eventType?: string;
    toolName?: string;
    visibility?: ReadonlyArray<string>;
}): StudyBridgeActionPolicy;
export declare function sanitizeUntrustedSourceText(raw: unknown, maxLen?: number): {
    text: string;
    strippedCount: number;
    flags: string[];
};
export declare function inspectToolMetadataForPoisoning(tools: ReadonlyArray<Record<string, unknown>>): StudySecurityFinding[];
export declare function inspectGeneratedArtifactHtml(html: string, options?: {
    allowlistScriptOrigins?: ReadonlyArray<string>;
    allowlistConnectOrigins?: ReadonlyArray<string>;
}): StudySecurityFinding[];
export declare function evaluateStudyArtifactSecurity(input: {
    tools?: ReadonlyArray<Record<string, unknown>>;
    html?: string;
    allowlistScriptOrigins?: ReadonlyArray<string>;
    allowlistConnectOrigins?: ReadonlyArray<string>;
    sanitizedFieldsCount?: number;
}): StudySecurityReport;
/**
 * Wraps an artifact HTML document inside an outer sandboxed iframe relay shell
 * (double isolation: Host -> Outer sandboxed srcdoc -> Inner sandboxed srcdoc).
 * The outer relay enforces the exact postMessage JSON-RPC method allowlist and
 * nonce verification before forwarding any frame message to the host window.
 */
export declare function buildDoubleIsolatedIframeSrcdoc(innerSrcdoc: string, options: {
    bridgeNonce: string;
    title?: string;
    allowlistScriptOrigins?: ReadonlyArray<string>;
    allowlistConnectOrigins?: ReadonlyArray<string>;
}): string;
//# sourceMappingURL=mcp-study-security.d.ts.map