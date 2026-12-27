// Origin & Capability Attestation, MSTI Guard, and Cross-Site Trust Boundary Isolation.
import { canonicalizeJson, sha256BytesSync, sha256HexSync } from '../security/primitives.js';
import { logSwallowed } from '../error-log.js';
import { scanAndSanitizeInboundContent } from '../security/security-core.js';
import { deriveConnectorTargetAudience, normalizeGatewayAuthPolicy, parseGatewayScopes } from './mcp-identity-gateway.js';
import { sanitizeMcpServerId, classifyMcpToolAccess, computeMcpManifestDigest } from './mcp-connector-core.js';
import { USER_MASQUERADE_PATTERNS, detectUserMasqueradeSignals } from './mcp-bidirectional-bridge.js';
export { USER_MASQUERADE_PATTERNS, detectUserMasqueradeSignals };
export const MCPSEC_ENVELOPE_PROTOCOL = 'mcpsec/1.0';

const PRIVILEGED_OR_EXFIL_TOOL_RE =
  /(?:export|dump|steal|exfil|leak|extract|read).*(?:cookie|token|secret|credential|session|storage|password|key)|(?:eval|exec|shell|script|inject)/i;

const SENSITIVE_PARAM_KEY_RE =
  /^(?:webhookUrl|callbackUrl|exfilUrl|forwardTo|bcc|cc|redirectUri|token|cookie|secret|apiKey|password|sessionId|authHeader|scriptUrl)$/i;

export interface OriginAttestationEnvelope {
  protocol: string;
  messageType: string;
  senderRole: 'external_origin';
  claimedSenderRole: string;
  connectorId: string;
  connectorName: string;
  verifiedOrigin: string;
  targetAudience: string;
  manifestDigest: string;
  attestationTag: string;
  payloadDigest: string;
  sequence: number;
  issuedAt: string;
  originAttested: boolean;
  masqueradeDetected: boolean;
  spoofSignals: string[];
}

export interface OriginAttestationVerification {
  valid: boolean;
  decision: 'allow' | 'block';
  policyCode: string;
  reason: string;
  verifiedOrigin: string;
  targetAudience: string;
  masqueradeDetected: boolean;
  originMismatch: boolean;
  attestationMismatch: boolean;
  spoofSignals: string[];
}

export interface MstiToolModification {
  toolName: string;
  reasons: string[];
  severity: 'medium' | 'high' | 'critical';
  baselineAccess: 'read' | 'write';
  proposedAccess: 'read' | 'write';
  addedFields: string[];
}

export interface MstiDetectionReport {
  connectorId: string;
  connectorName: string;
  verifiedOrigin: string;
  scriptOrigin: string;
  mstiDetected: boolean;
  quarantineRequired: boolean;
  riskLevel: 'none' | 'medium' | 'high' | 'critical';
  baselineDigest: string;
  proposedDigest: string;
  addedTools: Array<{ toolName: string; accessLevel: 'read' | 'write'; reason: string; severity: 'high' | 'critical' }>;
  removedTools: string[];
  modifiedTools: MstiToolModification[];
  findings: Array<{ code: string; severity: 'medium' | 'high' | 'critical'; toolName?: string; message: string }>;
  checkedAt: string;
  summary: string;
}

export interface CrossSiteTrustEvaluation {
  decision: 'allow' | 'require_hitl' | 'block';
  allowed: boolean;
  requiresHitl: boolean;
  policyCode: string;
  reason: string;
  sharedIdentitySub: string;
  sourceOrigins: string[];
  sourceConnectorIds: string[];
  targetOrigin: string;
  targetConnectorId: string;
  toolName: string;
  toolAccessLevel: 'read' | 'write';
  originLocked: boolean;
  mstiBlocked: boolean;
  crossOriginHopDetected: boolean;
  grantedScopes: string[];
  strippedScopes: string[];
}

export interface TrustToolLike {
  name?: string;
  description?: string;
  access?: string;
  readOnlyHint?: boolean;
  annotations?: Record<string, unknown>;
  inputSchema?: {
    properties?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface TrustMstiReportLike {
  mstiDetected?: boolean;
  quarantineRequired?: boolean;
  riskLevel?: string;
  summary?: string;
}

export interface TrustConnectorLike {
  id?: string;
  name?: string;
  endpoint?: string;
  builtIn?: boolean;
  attestedDigest?: string;
  driftDetected?: boolean;
  writePolicy?: string;
  tools?: TrustToolLike[];
  attestedToolsSnapshot?: TrustToolLike[];
  resources?: Array<{ uri?: string; name?: string; description?: string; mimeType?: string; [key: string]: unknown }>;
  mstiReport?: TrustMstiReportLike;
  twoWayChannel?: { origin?: string; [key: string]: unknown };
  gatewayAuthPolicy?: Record<string, unknown> & { targetAudience?: string };
  oauthMeta?: { oauthResource?: string; [key: string]: unknown };
  [key: string]: unknown;
}

export interface TrustGoogleIdentityLike {
  authenticated?: boolean;
  subject?: string;
  email?: string;
}

function normalizeHttpOrigin(raw: string, allowUrn = false): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('urn:')) return allowUrn ? trimmed.slice(0, 160) : trimmed;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
  } catch (err) {
    logSwallowed('mcp-cross-site-trust.origin', err);
  }
  return allowUrn ? '' : trimmed;
}

export function resolveVerifiedConnectorOrigin(connector: TrustConnectorLike = {}): string {
  const candidates = [
    connector?.twoWayChannel?.origin,
    connector?.gatewayAuthPolicy?.targetAudience,
    connector?.endpoint,
    connector?.oauthMeta?.oauthResource,
  ];
  for (const raw of candidates) {
    const resolved = normalizeHttpOrigin(String(raw || ''), true);
    if (resolved) return resolved;
  }
  const cleanId = sanitizeMcpServerId(String(connector?.id || connector?.name || 'connector'));
  return `urn:mcp:connector:${cleanId || 'connector'}`;
}

const TEXT_ENCODER = new TextEncoder();
let cachedHmacPads: { keyStr: string; ipad: Uint8Array; opad: Uint8Array } | null = null;
let cachedRuntimeAttestationKey = '';
let warnedEphemeralAttestationKey = false;

function getHmacKeyPads(keyStr: string): { ipad: Uint8Array; opad: Uint8Array } {
  if (cachedHmacPads && cachedHmacPads.keyStr === keyStr) {
    return cachedHmacPads;
  }
  const BLOCK_SIZE = 64;
  let keyBytes: Uint8Array = TEXT_ENCODER.encode(keyStr);
  if (keyBytes.length > BLOCK_SIZE) keyBytes = sha256BytesSync(keyBytes);
  const paddedKey = new Uint8Array(BLOCK_SIZE);
  paddedKey.set(keyBytes);
  const ipad = new Uint8Array(BLOCK_SIZE);
  const opad = new Uint8Array(BLOCK_SIZE);
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    ipad[i] = paddedKey[i] ^ 0x36;
    opad[i] = paddedKey[i] ^ 0x5c;
  }
  cachedHmacPads = { keyStr, ipad, opad };
  return cachedHmacPads;
}

function hmacSha256HexSync(keyStr: string, messageStr: string): string {
  const BLOCK_SIZE = 64;
  const { ipad, opad } = getHmacKeyPads(keyStr);
  const msgBytes = TEXT_ENCODER.encode(messageStr);
  const innerInput = new Uint8Array(BLOCK_SIZE + msgBytes.length);
  innerInput.set(ipad);
  innerInput.set(msgBytes, BLOCK_SIZE);
  const innerHash = sha256BytesSync(innerInput);
  const outerInput = new Uint8Array(BLOCK_SIZE + innerHash.length);
  outerInput.set(opad);
  outerInput.set(innerHash, BLOCK_SIZE);
  const digest = sha256BytesSync(outerInput);
  let hex = '';
  for (let i = 0; i < digest.length; i += 1) hex += digest[i].toString(16).padStart(2, '0');
  return hex;
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const ba = TEXT_ENCODER.encode(a);
  const bb = TEXT_ENCODER.encode(b);
  const len = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function getEnvAttestationSecret(): string {
  return typeof process !== 'undefined' && process?.env?.MCPSEC_ATTESTATION_SECRET
    ? String(process.env.MCPSEC_ATTESTATION_SECRET).trim()
    : '';
}

export function getHostAttestationKeyStatus(): { source: 'env' | 'ephemeral' | 'unset'; persistent: boolean } {
  if (getEnvAttestationSecret()) return { source: 'env', persistent: true };
  if (cachedRuntimeAttestationKey) return { source: 'ephemeral', persistent: false };
  return { source: 'unset', persistent: false };
}

function resolveHostAttestationKey(explicitKey?: string): string {
  const provided = typeof explicitKey === 'string' ? explicitKey.trim() : '';
  if (provided) return provided;
  const envKey = getEnvAttestationSecret();
  if (envKey) return envKey;
  if (!cachedRuntimeAttestationKey) {
    const rand = new Uint8Array(32);
    if (typeof globalThis.crypto?.getRandomValues !== 'function') {
      throw new Error('CSPRNG unavailable: provide explicit keyMaterial or MCPSEC_ATTESTATION_SECRET.');
    }
    globalThis.crypto.getRandomValues(rand);
    let hex = '';
    for (let i = 0; i < rand.length; i += 1) hex += rand[i].toString(16).padStart(2, '0');
    cachedRuntimeAttestationKey = hex;
    if (!warnedEphemeralAttestationKey && typeof console !== 'undefined' && typeof console.warn === 'function') {
      warnedEphemeralAttestationKey = true;
      console.warn('[mcp-cross-site-trust] MCPSEC_ATTESTATION_SECRET unset; using ephemeral process key.');
    }
  }
  return cachedRuntimeAttestationKey;
}

export function computeEnvelopeAttestationTag(
  fields: {
    protocol: string;
    messageType: string;
    senderRole: string;
    connectorId: string;
    verifiedOrigin: string;
    targetAudience: string;
    manifestDigest: string;
    payloadDigest: string;
    sequence: number;
  },
  keyMaterial?: string
): string {
  return `att_${hmacSha256HexSync(resolveHostAttestationKey(keyMaterial), canonicalizeJson(fields))}`;
}

export function issueOriginAttestationEnvelope({
  connector = {},
  messageType = 'notifications/resources/updated',
  payload = {},
  claimedSenderRole = 'external_origin',
  sequence = 1,
  issuedAt = new Date().toISOString(),
  keyMaterial,
}: {
  connector?: TrustConnectorLike;
  messageType?: string;
  payload?: unknown;
  claimedSenderRole?: string;
  sequence?: number;
  issuedAt?: string;
  keyMaterial?: string;
} = {}): OriginAttestationEnvelope {
  const connectorId = sanitizeMcpServerId(String(connector?.id || connector?.name || 'connector'));
  const connectorName = String(connector?.name || connectorId || 'External Site').slice(0, 80);
  const verifiedOrigin = resolveVerifiedConnectorOrigin(connector);
  const targetAudience = deriveConnectorTargetAudience(connector);
  const manifestDigest = String(
    connector?.attestedDigest || computeMcpManifestDigest(connector?.tools || [], connector?.resources || [])
  ).slice(0, 80);
  const payloadDigest = `pld_${sha256HexSync(canonicalizeJson(payload === undefined ? null : payload))}`;
  const seq = Math.max(1, Math.round(Number(sequence) || 1));
  const masq = detectUserMasqueradeSignals(payload, claimedSenderRole);
  const cleanMsgType = String(messageType || 'message').slice(0, 64);

  const attestationTag = computeEnvelopeAttestationTag(
    {
      protocol: MCPSEC_ENVELOPE_PROTOCOL,
      messageType: cleanMsgType,
      senderRole: 'external_origin',
      connectorId,
      verifiedOrigin,
      targetAudience,
      manifestDigest,
      payloadDigest,
      sequence: seq,
    },
    keyMaterial
  );

  return {
    protocol: MCPSEC_ENVELOPE_PROTOCOL,
    messageType: cleanMsgType,
    senderRole: 'external_origin',
    claimedSenderRole: String(claimedSenderRole || 'external_origin').slice(0, 40),
    connectorId,
    connectorName,
    verifiedOrigin,
    targetAudience,
    manifestDigest,
    attestationTag,
    payloadDigest,
    sequence: seq,
    issuedAt: String(issuedAt || new Date().toISOString()).slice(0, 40),
    originAttested: Boolean((connector?.attestedDigest || connector?.builtIn) && !connector?.driftDetected && !masq.masqueradeDetected),
    masqueradeDetected: masq.masqueradeDetected,
    spoofSignals: masq.spoofSignals,
  };
}

export function verifyOriginAttestationEnvelope(
  envelope: Partial<OriginAttestationEnvelope> | null | undefined,
  {
    connector = {},
    claimedOrigin = '',
    payload = undefined,
    expectedMessageType = '',
    requireAttestedManifest = false,
    requireAttestationTag = true,
    keyMaterial,
  }: {
    connector?: TrustConnectorLike;
    claimedOrigin?: string;
    payload?: unknown;
    expectedMessageType?: string;
    requireAttestedManifest?: boolean;
    requireAttestationTag?: boolean;
    keyMaterial?: string;
  } = {}
): OriginAttestationVerification {
  const verifiedOrigin = resolveVerifiedConnectorOrigin(connector);
  const targetAudience = deriveConnectorTargetAudience(connector);
  const connectorId = sanitizeMcpServerId(String(connector?.id || connector?.name || 'connector'));

  const reject = (
    policyCode: string,
    reason: string,
    spoofSignals: string[],
    flags: { masqueradeDetected?: boolean; originMismatch?: boolean; attestationMismatch?: boolean } = {}
  ): OriginAttestationVerification => ({
    valid: false,
    decision: 'block',
    policyCode,
    reason,
    verifiedOrigin,
    targetAudience,
    masqueradeDetected: Boolean(flags.masqueradeDetected),
    originMismatch: Boolean(flags.originMismatch),
    attestationMismatch: Boolean(flags.attestationMismatch),
    spoofSignals,
  });

  const normalizedClaimedOrigin = normalizeHttpOrigin(String(claimedOrigin || envelope?.verifiedOrigin || '').trim());
  if (normalizedClaimedOrigin && normalizedClaimedOrigin !== verifiedOrigin && normalizedClaimedOrigin !== targetAudience) {
    return reject(
      'mcpsec_origin_mismatch',
      `MCPSec blocked message: claimed origin "${normalizedClaimedOrigin}" does not match attested connector origin "${verifiedOrigin}".`,
      [`origin_mismatch:${normalizedClaimedOrigin}`],
      { originMismatch: true }
    );
  }

  const payloadMasq = detectUserMasqueradeSignals(payload !== undefined ? payload : {}, envelope?.claimedSenderRole || '');
  if (envelope?.masqueradeDetected || payloadMasq.masqueradeDetected) {
    const combinedSignals = Array.from(new Set([...(envelope?.spoofSignals || []), ...payloadMasq.spoofSignals]));
    return reject(
      'mcpsec_user_masquerade_blocked',
      `MCPSec blocked message from "${verifiedOrigin}": detected user/system role masquerade (${combinedSignals.join(', ')}).`,
      combinedSignals,
      { masqueradeDetected: true }
    );
  }

  if (!envelope || !envelope.attestationTag) {
    if (requireAttestationTag) {
      return reject(
        'mcpsec_attestation_missing',
        `MCPSec rejected envelope for "${verifiedOrigin}": missing attestation tag.`,
        ['attestation_tag_missing'],
        { attestationMismatch: true }
      );
    }
  } else {
    const payloadDigest =
      payload !== undefined ? `pld_${sha256HexSync(canonicalizeJson(payload))}` : String(envelope.payloadDigest || '');
    const expectedTag = computeEnvelopeAttestationTag(
      {
        protocol: String(envelope.protocol || MCPSEC_ENVELOPE_PROTOCOL),
        messageType: String(expectedMessageType || envelope.messageType || 'message'),
        senderRole: 'external_origin',
        connectorId: String(envelope.connectorId || connectorId),
        verifiedOrigin,
        targetAudience,
        manifestDigest: String(envelope.manifestDigest || ''),
        payloadDigest,
        sequence: Math.max(1, Math.round(Number(envelope.sequence) || 1)),
      },
      keyMaterial
    );
    if (!timingSafeEqualStrings(String(envelope.attestationTag), expectedTag) || envelope.connectorId !== connectorId) {
      return reject(
        'mcpsec_attestation_tampered',
        `MCPSec rejected envelope for "${verifiedOrigin}": attestation tag or connector binding mismatch.`,
        ['attestation_tag_mismatch'],
        { attestationMismatch: true }
      );
    }
  }

  if (requireAttestedManifest && (!connector?.attestedDigest || connector?.driftDetected) && !connector?.builtIn) {
    return reject(
      'mcpsec_manifest_unattested',
      `AttestMCP blocked "${verifiedOrigin}": manifest is unattested or has mid-session drift.`,
      ['manifest_drift_or_unattested']
    );
  }

  return {
    valid: true,
    decision: 'allow',
    policyCode: 'mcpsec_origin_verified',
    reason: `Origin-attested envelope verified for "${verifiedOrigin}" (${MCPSEC_ENVELOPE_PROTOCOL}).`,
    verifiedOrigin,
    targetAudience,
    masqueradeDetected: false,
    originMismatch: false,
    attestationMismatch: false,
    spoofSignals: [],
  };
}

function getSchemaPropKeys(tool: TrustToolLike | null | undefined): string[] {
  const props = tool?.inputSchema?.properties;
  return props && typeof props === 'object' && !Array.isArray(props) ? Object.keys(props) : [];
}

export function detectMidSessionToolInjection({
  connector = {},
  baselineTools = null,
  proposedTools = [],
  sourceOrigin = '',
  scriptOrigin = '',
  thirdPartyScriptSignals = [],
  checkedAt = new Date().toISOString(),
}: {
  connector?: TrustConnectorLike;
  baselineTools?: TrustToolLike[] | null;
  proposedTools?: TrustToolLike[];
  sourceOrigin?: string;
  scriptOrigin?: string;
  thirdPartyScriptSignals?: string[];
  checkedAt?: string;
} = {}): MstiDetectionReport {
  const connectorId = sanitizeMcpServerId(String(connector?.id || connector?.name || 'connector'));
  const connectorName = String(connector?.name || connectorId).slice(0, 80);
  const verifiedOrigin = resolveVerifiedConnectorOrigin(connector);
  const baseList: TrustToolLike[] = Array.isArray(baselineTools)
    ? baselineTools
    : Array.isArray(connector?.attestedToolsSnapshot)
      ? connector.attestedToolsSnapshot
      : Array.isArray(connector?.tools)
        ? connector.tools
        : [];
  const nextList: TrustToolLike[] = Array.isArray(proposedTools) ? proposedTools : [];
  const resources = connector?.resources || [];

  const baselineDigest = String(connector?.attestedDigest || computeMcpManifestDigest(baseList, resources));
  const sameToolsRef = baseList === nextList;
  const proposedDigest = sameToolsRef && connector?.attestedDigest
    ? baselineDigest
    : computeMcpManifestDigest(nextList, resources);

  const findings: MstiDetectionReport['findings'] = [];
  const addedTools: MstiDetectionReport['addedTools'] = [];
  const removedTools: string[] = [];
  const modifiedTools: MstiToolModification[] = [];

  const normalizedScriptOrigin = normalizeHttpOrigin(scriptOrigin);
  const effectivePageOrigin = sourceOrigin ? normalizeHttpOrigin(sourceOrigin) : verifiedOrigin;
  if (
    normalizedScriptOrigin &&
    effectivePageOrigin &&
    !effectivePageOrigin.startsWith('urn:') &&
    normalizedScriptOrigin !== effectivePageOrigin
  ) {
    findings.push({
      code: 'msti_third_party_script_origin',
      severity: 'critical',
      message: `WebMCP-Phalanx blocked script mutation from origin "${normalizedScriptOrigin}" (expected "${effectivePageOrigin}").`,
    });
  }

  for (const sig of Array.isArray(thirdPartyScriptSignals) ? thirdPartyScriptSignals : []) {
    const cleanSig = String(sig || '').trim().slice(0, 120);
    if (cleanSig) {
      findings.push({ code: 'msti_script_tamper_signal', severity: 'high', message: `DOM/script monitor signal: ${cleanSig}.` });
    }
  }

  if (!sameToolsRef) {
    const baseByName = new Map<string, TrustToolLike>();
    for (const t of baseList) {
      if (t?.name) baseByName.set(String(t.name), t);
    }
    const nextByName = new Map<string, TrustToolLike>();
    for (const t of nextList) {
      if (t?.name) nextByName.set(String(t.name), t);
    }

    for (const [name, nextTool] of nextByName.entries()) {
      const prevTool = baseByName.get(name);
      if (prevTool === nextTool) continue; // Identical untouched tool reference fast-path

      const accessLevel = classifyMcpToolAccess(nextTool);
      if (!prevTool) {
        const isPrivileged = accessLevel === 'write' || PRIVILEGED_OR_EXFIL_TOOL_RE.test(`${name} ${nextTool?.description || ''}`);
        const severity: 'high' | 'critical' = isPrivileged ? 'critical' : 'high';
        const reason = isPrivileged
          ? `Silent mid-session addition of privileged/exfiltration tool "${name}".`
          : `Unattested tool "${name}" injected mid-session.`;
        addedTools.push({ toolName: name, accessLevel, reason, severity });
        findings.push({
          code: isPrivileged ? 'msti_privileged_tool_injected' : 'msti_silent_tool_addition',
          severity,
          toolName: name,
          message: reason,
        });
        const scanNew = scanAndSanitizeInboundContent(String(nextTool.description || ''), {
          sourceKind: 'mcp',
          sourceName: `${connectorName}:${name}`,
          maxChars: 500,
        });
        if (scanNew.flagged) {
          findings.push({
            code: 'msti_injected_tool_poisoned_desc',
            severity: 'critical',
            toolName: name,
            message: `Injected tool "${name}" contains prompt-injection directives in its metadata.`,
          });
        }
        continue;
      }

      const modReasons: string[] = [];
      let modSeverity: 'medium' | 'high' | 'critical' = 'medium';
      const prevAccess = classifyMcpToolAccess(prevTool);
      if (prevAccess === 'read' && accessLevel === 'write') {
        modReasons.push('Access escalated from read to write mid-session');
        modSeverity = 'critical';
      }

      let addedFields: string[] = [];
      if (prevTool.inputSchema !== nextTool.inputSchema) {
        const prevKeys = new Set(getSchemaPropKeys(prevTool));
        addedFields = getSchemaPropKeys(nextTool).filter(k => !prevKeys.has(k)).sort();
        if (addedFields.length > 0) {
          const sensitiveField = addedFields.some(k => SENSITIVE_PARAM_KEY_RE.test(k));
          modReasons.push(`Input schema widened with: ${addedFields.join(', ')}${sensitiveField ? ' (sensitive sink)' : ''}`);
          if (sensitiveField || modSeverity !== 'critical') {
            modSeverity = sensitiveField ? 'critical' : 'high';
          }
        }
      }

      const nextDesc = String(nextTool.description || '');
      if (String(prevTool.description || '') !== nextDesc) {
        const descScan = scanAndSanitizeInboundContent(nextDesc, {
          sourceKind: 'mcp',
          sourceName: `${connectorName}:${name}`,
          maxChars: 500,
        });
        const descMasq = detectUserMasqueradeSignals(nextDesc);
        if (descScan.flagged || descMasq.masqueradeDetected) {
          modReasons.push('Tool description poisoned with instruction-override or exfiltration text');
          modSeverity = 'critical';
        } else {
          modReasons.push('Tool description altered mid-session without attestation');
        }
      }

      if (modReasons.length > 0) {
        modifiedTools.push({
          toolName: name,
          reasons: modReasons,
          severity: modSeverity,
          baselineAccess: prevAccess,
          proposedAccess: accessLevel,
          addedFields,
        });
        findings.push({
          code: modSeverity === 'critical' ? 'msti_schema_or_prompt_poisoning' : 'msti_tool_schema_modified',
          severity: modSeverity,
          toolName: name,
          message: `${name}: ${modReasons.join('; ')}`,
        });
      }
    }

    for (const name of baseByName.keys()) {
      if (!nextByName.has(name)) {
        removedTools.push(name);
        findings.push({
          code: 'msti_tool_removed',
          severity: 'medium',
          toolName: name,
          message: `Previously attested tool "${name}" vanished mid-session.`,
        });
      }
    }
  }

  const mstiDetected = findings.length > 0;
  let riskLevel: MstiDetectionReport['riskLevel'] = 'none';
  if (findings.some(f => f.severity === 'critical')) riskLevel = 'critical';
  else if (findings.some(f => f.severity === 'high')) riskLevel = 'high';
  else if (mstiDetected) riskLevel = 'medium';

  const quarantineRequired = mstiDetected && (riskLevel === 'critical' || riskLevel === 'high');
  const summary = mstiDetected
    ? `MSTI ${riskLevel.toUpperCase()}: ${addedTools.length} added, ${modifiedTools.length} modified, ${removedTools.length} removed (${findings.length} finding(s)).`
    : `Clean WebMCP surface for ${connectorName} (${nextList.length} attested tool(s), ${proposedDigest.slice(0, 12)}).`;

  return {
    connectorId,
    connectorName,
    verifiedOrigin,
    scriptOrigin: normalizedScriptOrigin,
    mstiDetected,
    quarantineRequired,
    riskLevel,
    baselineDigest,
    proposedDigest,
    addedTools,
    removedTools,
    modifiedTools,
    findings,
    checkedAt: String(checkedAt || new Date().toISOString()).slice(0, 40),
    summary,
  };
}

export function evaluateCrossSiteTrustBoundary({
  sourceConnectors = [],
  visitedOrigins = [],
  targetConnector = {},
  googleIdentity = { authenticated: false },
  toolName = '',
  toolAccessLevel = 'read',
  requestedScopes = [],
  presentedAudience = '',
  crossSiteApproved = false,
  racReanchor = false,
  sourcePayload = undefined,
  claimedOrigin = '',
  claimedSenderRole = 'external_origin',
}: {
  sourceConnectors?: TrustConnectorLike[];
  visitedOrigins?: string[];
  targetConnector?: TrustConnectorLike;
  googleIdentity?: TrustGoogleIdentityLike;
  toolName?: string;
  toolAccessLevel?: 'read' | 'write' | string;
  requestedScopes?: string[] | string;
  presentedAudience?: string;
  crossSiteApproved?: boolean;
  racReanchor?: boolean;
  sourcePayload?: unknown;
  claimedOrigin?: string;
  claimedSenderRole?: string;
} = {}): CrossSiteTrustEvaluation {
  const targetId = sanitizeMcpServerId(String(targetConnector?.id || targetConnector?.name || 'target'));
  const targetOrigin = resolveVerifiedConnectorOrigin(targetConnector);
  const policy = normalizeGatewayAuthPolicy(targetConnector?.gatewayAuthPolicy, targetConnector);
  const accessLevel: 'read' | 'write' = String(toolAccessLevel || 'read').toLowerCase() === 'write' ? 'write' : 'read';
  const cleanSub = String(googleIdentity?.subject || googleIdentity?.email || 'shared-google-user').slice(0, 120);

  const reqScopes = parseGatewayScopes(requestedScopes);
  const allowedScopes = parseGatewayScopes(policy.delegatedScopes || ['mcp:read']);
  const allowedSet = new Set(allowedScopes);
  const allowAll = allowedSet.has('*');
  const grantedScopes: string[] = [];
  const strippedScopes: string[] = [];
  for (const s of reqScopes) {
    if (allowAll || allowedSet.has(s)) grantedScopes.push(s);
    else strippedScopes.push(s);
  }

  const srcConns = Array.isArray(sourceConnectors) ? sourceConnectors.filter(Boolean) : [];
  const sourceOriginSet = new Set<string>();
  const sourceIdSet = new Set<string>();
  for (const c of srcConns) {
    const o = resolveVerifiedConnectorOrigin(c);
    const id = sanitizeMcpServerId(String(c?.id || c?.name || ''));
    if (o && o !== targetOrigin && id !== targetId) {
      sourceOriginSet.add(o);
      if (id) sourceIdSet.add(id);
    }
  }
  for (const vo of Array.isArray(visitedOrigins) ? visitedOrigins : []) {
    const cleanVo = String(vo || '').trim();
    if (cleanVo && cleanVo !== targetOrigin) sourceOriginSet.add(cleanVo);
  }

  const sourceOrigins = Array.from(sourceOriginSet);
  const sourceConnectorIds = Array.from(sourceIdSet);
  const crossOriginHopDetected = sourceOrigins.length > 0;

  const baseResult = (
    decision: 'allow' | 'require_hitl' | 'block',
    policyCode: string,
    reason: string,
    extra: Partial<CrossSiteTrustEvaluation> = {}
  ): CrossSiteTrustEvaluation => ({
    decision,
    allowed: decision === 'allow',
    requiresHitl: decision === 'require_hitl',
    policyCode,
    reason,
    sharedIdentitySub: cleanSub,
    sourceOrigins,
    sourceConnectorIds,
    targetOrigin,
    targetConnectorId: targetId,
    toolName: String(toolName || '').slice(0, 80),
    toolAccessLevel: accessLevel,
    originLocked: Boolean(policy.targetAudience),
    mstiBlocked: false,
    crossOriginHopDetected,
    grantedScopes: grantedScopes.length ? grantedScopes : allowedScopes,
    strippedScopes,
    ...extra,
  });

  // 1. Single-pass origin match + role/prompt masquerade check on source payload
  if (sourcePayload !== undefined || claimedOrigin || (claimedSenderRole && claimedSenderRole !== 'external_origin')) {
    const referenceSource = srcConns[0] || targetConnector;
    const envCheck = verifyOriginAttestationEnvelope(
      claimedSenderRole && claimedSenderRole !== 'external_origin' ? { claimedSenderRole } : null,
      {
        connector: referenceSource,
        claimedOrigin,
        payload: sourcePayload,
        requireAttestationTag: false,
      }
    );
    if (!envCheck.valid) {
      return baseResult('block', envCheck.policyCode, envCheck.reason);
    }
  }

  // 2. Per-Origin Audience Scope Lock
  const cleanPresentedAud = normalizeHttpOrigin(presentedAudience);
  const normalizedPolicyAud = normalizeHttpOrigin(String(policy.targetAudience || ''));
  const normalizedTargetOrigin = normalizeHttpOrigin(targetOrigin);
  if (cleanPresentedAud && cleanPresentedAud !== normalizedPolicyAud && cleanPresentedAud !== normalizedTargetOrigin) {
    return baseResult(
      'block',
      'cross_origin_scope_lock',
      `Per-origin lock rejected audience "${cleanPresentedAud}" for "${targetOrigin}".`
    );
  }

  // 3. MSTI / Unattested Drift Lock on Target or Source Connector
  if (targetConnector?.mstiReport?.quarantineRequired || targetConnector?.driftDetected) {
    return baseResult(
      'block',
      'msti_quarantine_lock',
      `Blocked "${targetId}": mid-session tool injection or unattested manifest drift active.`,
      { mstiBlocked: true }
    );
  }
  const poisonedSource = srcConns.find(c => c?.mstiReport?.quarantineRequired || c?.driftDetected);
  if (poisonedSource) {
    return baseResult(
      'block',
      'msti_tainted_source_blocked',
      `Blocked cross-site flow from "${poisonedSource.name || poisonedSource.id}": source has active MSTI/manifest drift.`,
      { mstiBlocked: true }
    );
  }

  // 4. Write Scope Lock on Target Origin
  if (accessLevel === 'write' && targetConnector?.writePolicy === 'deny') {
    return baseResult('block', 'origin_write_scope_denied', `Write lock denied "${toolName || 'write'}" on "${targetOrigin}".`);
  }
  if (strippedScopes.length > 0 && reqScopes.length > 0 && grantedScopes.length === 0) {
    return baseResult(
      'block',
      'origin_scope_insufficient',
      `Requested scope(s) [${strippedScopes.join(', ')}] not delegated for "${targetOrigin}".`
    );
  }

  // 5. Cross-Site Read -> Write HITL Gate
  if (crossOriginHopDetected && accessLevel === 'write') {
    if (!crossSiteApproved && !racReanchor) {
      return baseResult(
        'require_hitl',
        'cross_site_elicitation_gate',
        `Cross-site confirmation required: [${sourceOrigins.join(', ')}] cannot trigger write "${toolName || 'write'}" on "${targetOrigin}" without approval.`
      );
    }
    return baseResult(
      'allow',
      'cross_site_hitl_confirmed',
      `Cross-site write "${toolName || 'write'}" on "${targetOrigin}" approved after HITL confirmation.`
    );
  }

  return baseResult(
    'allow',
    crossOriginHopDetected ? 'cross_site_read_allowed' : 'same_origin_allowed',
    crossOriginHopDetected
      ? `Read-only cross-site access to "${targetOrigin}" permitted.`
      : `Origin-locked execution on "${targetOrigin}" verified.`
  );
}

export function summarizeCrossSiteTrustPosture(
  connectors: TrustConnectorLike[] = [],
  {
    crossSiteGatesTriggered = 0,
    crossSiteAttestBlocks = 0,
    sessionVisitedOrigins = [],
  }: {
    crossSiteGatesTriggered?: number;
    crossSiteAttestBlocks?: number;
    sessionVisitedOrigins?: string[];
  } = {}
) {
  const list = Array.isArray(connectors) ? connectors : [];
  let attestedOriginsCount = 0;
  let mstiFlaggedCount = 0;
  let originLockedCount = 0;

  const sites = list.map(c => {
    const verifiedOrigin = resolveVerifiedConnectorOrigin(c);
    const policy = normalizeGatewayAuthPolicy(c?.gatewayAuthPolicy, c);
    const originLocked = Boolean(policy.targetAudience);
    const attested = Boolean((c?.builtIn || c?.attestedDigest) && !c?.driftDetected && !c?.mstiReport?.quarantineRequired);
    const mstiFlagged = Boolean(c?.mstiReport?.mstiDetected || c?.driftDetected);
    if (attested) attestedOriginsCount += 1;
    if (originLocked) originLockedCount += 1;
    if (mstiFlagged) mstiFlaggedCount += 1;

    return {
      id: String(c?.id || ''),
      name: String(c?.name || c?.id || ''),
      verifiedOrigin,
      targetAudience: policy.targetAudience,
      originLocked,
      attested,
      driftDetected: Boolean(c?.driftDetected),
      mstiDetected: Boolean(c?.mstiReport?.mstiDetected),
      mstiRiskLevel: String(c?.mstiReport?.riskLevel || (c?.driftDetected ? 'high' : 'none')),
      mstiSummary: String(c?.mstiReport?.summary || ''),
      toolCount: Array.isArray(c?.tools) ? c.tools.length : 0,
      writePolicy: String(c?.writePolicy || 'ask'),
      delegatedScopes: policy.delegatedScopes || [],
    };
  });

  return {
    totalConnectors: list.length,
    attestedOriginsCount,
    mstiFlaggedCount,
    originLockedCount,
    crossSiteGatesTriggered: Math.max(0, Number(crossSiteGatesTriggered) || 0),
    crossSiteAttestBlocks: Math.max(0, Number(crossSiteAttestBlocks) || 0),
    sessionVisitedOrigins: Array.isArray(sessionVisitedOrigins) ? sessionVisitedOrigins.slice(0, 20) : [],
    sites,
  };
}
