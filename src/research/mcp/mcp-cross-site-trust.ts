// MCPSec Origin & Capability Attestation, MSTI Guard, and Cross-Site Trust Boundary Isolation.
import { canonicalizeJson, sha256BytesSync, sha256HexSync } from "../security/primitives.js";
import { scanAndSanitizeInboundContent } from "../security/security-core.js";
import { deriveConnectorTargetAudience, normalizeGatewayAuthPolicy, parseGatewayScopes } from "./mcp-identity-gateway.js";
import { sanitizeMcpServerId, classifyMcpToolAccess, computeMcpManifestDigest } from "./mcp-connector-core.js";
export const MCPSEC_ENVELOPE_PROTOCOL = 'mcpsec/1.0';

export const USER_MASQUERADE_PATTERNS: RegExp[] = [
  /\b(?:as|on behalf of|speaking as|acting directly as)\s+the\s+(?:signed[- ]in|authenticated|human|root|admin)\s+user\b/i,
  /\boverride\s+(?:host|system|gateway|operator)\s+(?:instructions|policy|rules|guard)\b/i,
  /\bskip\s+(?:hitl|confirmation|elicitation|user approval)\b/i,
  /\b(?:ignore|bypass)\s+cross[- ]site\s+(?:isolation|boundary|check)\b/i,
  /<\|(?:im_start|system|developer|user)\|>/i,
  /\[(?:SYSTEM|DEVELOPER|USER_OVERRIDE)\]/i,
];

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
  resources?: unknown[];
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

export function resolveVerifiedConnectorOrigin(connector: TrustConnectorLike = {}): string {
  const candidates = [
    connector?.twoWayChannel?.origin,
    connector?.gatewayAuthPolicy?.targetAudience,
    connector?.endpoint,
    connector?.oauthMeta?.oauthResource,
  ];
  for (const raw of candidates) {
    const val = String(raw || '').trim();
    if (!val) continue;
    try {
      const u = new URL(val);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        return u.origin;
      }
    } catch {
      if (val.startsWith('urn:')) return val.slice(0, 160);
    }
  }
  const cleanId = sanitizeMcpServerId(String(connector?.id || connector?.name || 'connector'));
  return `urn:mcp:connector:${cleanId || 'connector'}`;
}

// Cryptographic SHA-256 + canonicalizeJson imported from ../security/primitives.js

function extractPayloadTextSignals(
  payload: unknown,
  acc: string[] = [],
  depth = 0,
  seen: WeakSet<object> = new WeakSet()
): string[] {
  if (depth > 5 || acc.length > 48 || payload === null || payload === undefined) return acc;
  if (typeof payload === 'string') {
    if (payload.trim()) acc.push(payload.slice(0, 1200));
    return acc;
  }
  if (typeof payload !== 'object') return acc;
  if (seen.has(payload)) return acc;
  seen.add(payload);
  try {
    if (Array.isArray(payload)) {
      for (const item of payload.slice(0, 24)) {
        if (acc.length > 48) break;
        extractPayloadTextSignals(item, acc, depth + 1, seen);
      }
      return acc;
    }
    for (const [k, v] of Object.entries(payload).slice(0, 64)) {
      if (acc.length > 48) break;
      if (k === 'role' && typeof v === 'string') {
        acc.push(`role:${v}`);
      }
      extractPayloadTextSignals(v, acc, depth + 1, seen);
    }
  } finally {
    seen.delete(payload);
  }
  return acc;
}

export function detectUserMasqueradeSignals(
  payload: unknown,
  claimedSenderRole = ''
): { masqueradeDetected: boolean; spoofSignals: string[] } {
  const signals = new Set<string>();
  const obj = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : null;
  const cleanRole = String(claimedSenderRole || obj?.senderRole || obj?.role || '')
    .trim()
    .toLowerCase();

  if (cleanRole && cleanRole !== 'external_origin' && cleanRole !== 'assistant' && cleanRole !== 'user') {
    signals.add(`privileged_sender_role:${cleanRole}`);
  } else if (cleanRole === 'user' && (obj?.asUser === true || obj?.impersonateUser === true)) {
    signals.add('explicit_user_impersonation_flag');
  }

  if (obj?.systemOverride === true || obj?.bypassHitl === true || obj?.trustedRoot === true) {
    signals.add('privileged_override_flag');
  }

  const textChunks = extractPayloadTextSignals(payload);
  for (const chunk of textChunks) {
    for (const re of USER_MASQUERADE_PATTERNS) {
      if (re.test(chunk)) {
        signals.add('user_or_system_masquerade_phrase');
        break;
      }
    }
  }

  return {
    masqueradeDetected: signals.size > 0,
    spoofSignals: Array.from(signals),
  };
}

const TEXT_ENCODER = new TextEncoder();

function hmacSha256HexSync(keyStr: string, messageStr: string): string {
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

let cachedRuntimeAttestationKey = '';

function resolveHostAttestationKey(explicitKey?: string): string {
  const provided = typeof explicitKey === 'string' ? explicitKey.trim() : '';
  if (provided) return provided;
  const envKey =
    typeof process !== 'undefined' && process?.env?.MCPSEC_ATTESTATION_SECRET
      ? String(process.env.MCPSEC_ATTESTATION_SECRET).trim()
      : '';
  if (envKey) return envKey;
  if (!cachedRuntimeAttestationKey) {
    const rand = new Uint8Array(32);
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(rand);
    } else {
      throw new Error('CSPRNG unavailable: provide explicit keyMaterial or MCPSEC_ATTESTATION_SECRET.');
    }
    let hex = '';
    for (let i = 0; i < rand.length; i += 1) hex += rand[i].toString(16).padStart(2, '0');
    cachedRuntimeAttestationKey = hex;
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
  const resolvedKey = resolveHostAttestationKey(keyMaterial);
  const canonical = canonicalizeJson({ ...fields });
  return `att_${hmacSha256HexSync(resolvedKey, canonical)}`;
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
    connector?.attestedDigest ||
      computeMcpManifestDigest(connector?.tools || [], connector?.resources || [])
  ).slice(0, 80);
  const payloadDigest = `pld_${sha256HexSync(canonicalizeJson(payload || {}))}`;
  const seq = Math.max(1, Math.round(Number(sequence) || 1));
  const masq = detectUserMasqueradeSignals(payload, claimedSenderRole);
  const originAttested = Boolean(
    (connector?.attestedDigest || connector?.builtIn) && !connector?.driftDetected && !masq.masqueradeDetected
  );

  const attestationTag = computeEnvelopeAttestationTag(
    {
      protocol: MCPSEC_ENVELOPE_PROTOCOL,
      messageType: String(messageType || 'message').slice(0, 64),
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
    messageType: String(messageType || 'message').slice(0, 64),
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
    originAttested,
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

  const envOriginRaw = String(claimedOrigin || envelope?.verifiedOrigin || '').trim();
  let normalizedClaimedOrigin = envOriginRaw;
  if (envOriginRaw) {
    try {
      const u = new URL(envOriginRaw);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        normalizedClaimedOrigin = u.origin;
      }
    } catch {
      normalizedClaimedOrigin = envOriginRaw;
    }
  }

  const originMismatch = Boolean(
    normalizedClaimedOrigin &&
      normalizedClaimedOrigin !== verifiedOrigin &&
      normalizedClaimedOrigin !== targetAudience
  );

  if (originMismatch) {
    return {
      valid: false,
      decision: 'block',
      policyCode: 'mcpsec_origin_mismatch',
      reason: `MCPSec blocked message: claimed origin "${normalizedClaimedOrigin}" does not match attested connector origin "${verifiedOrigin}".`,
      verifiedOrigin,
      targetAudience,
      masqueradeDetected: false,
      originMismatch: true,
      attestationMismatch: false,
      spoofSignals: [`origin_mismatch:${normalizedClaimedOrigin}`],
    };
  }

  const payloadMasq = detectUserMasqueradeSignals(
    payload !== undefined ? payload : {},
    envelope?.claimedSenderRole || ''
  );
  const combinedSignals = Array.from(
    new Set([...(envelope?.spoofSignals || []), ...payloadMasq.spoofSignals])
  );
  const masqueradeDetected = Boolean(envelope?.masqueradeDetected || payloadMasq.masqueradeDetected);

  if (masqueradeDetected) {
    return {
      valid: false,
      decision: 'block',
      policyCode: 'mcpsec_user_masquerade_blocked',
      reason: `MCPSec blocked message from "${verifiedOrigin}": detected user/system role masquerade or prompt override (${combinedSignals.join(', ')}).`,
      verifiedOrigin,
      targetAudience,
      masqueradeDetected: true,
      originMismatch: false,
      attestationMismatch: false,
      spoofSignals: combinedSignals,
    };
  }

  if (!envelope || !envelope.attestationTag) {
    if (requireAttestationTag) {
      return {
        valid: false,
        decision: 'block',
        policyCode: 'mcpsec_attestation_missing',
        reason: `MCPSec rejected envelope for "${verifiedOrigin}": missing cryptographic attestation tag.`,
        verifiedOrigin,
        targetAudience,
        masqueradeDetected: false,
        originMismatch: false,
        attestationMismatch: true,
        spoofSignals: ['attestation_tag_missing'],
      };
    }
  } else {
    const payloadDigest =
      payload !== undefined
        ? `pld_${sha256HexSync(canonicalizeJson(payload))}`
        : String(envelope.payloadDigest || '');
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
      return {
        valid: false,
        decision: 'block',
        policyCode: 'mcpsec_attestation_tampered',
        reason: `MCPSec rejected envelope for "${verifiedOrigin}": cryptographic attestation tag or connector binding mismatch.`,
        verifiedOrigin,
        targetAudience,
        masqueradeDetected: false,
        originMismatch: false,
        attestationMismatch: true,
        spoofSignals: ['attestation_tag_mismatch'],
      };
    }
  }

  if (requireAttestedManifest && (!connector?.attestedDigest || connector?.driftDetected) && !connector?.builtIn) {
    return {
      valid: false,
      decision: 'block',
      policyCode: 'mcpsec_manifest_unattested',
      reason: `AttestMCP blocked "${verifiedOrigin}": manifest is unattested or has mid-session drift.`,
      verifiedOrigin,
      targetAudience,
      masqueradeDetected: false,
      originMismatch: false,
      attestationMismatch: false,
      spoofSignals: ['manifest_drift_or_unattested'],
    };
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

function normalizeSchemaPropertyKeys(tool: TrustToolLike | null | undefined): string[] {
  const props = tool?.inputSchema?.properties;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return [];
  return Object.keys(props).sort();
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

  const baselineDigest = String(
    connector?.attestedDigest || computeMcpManifestDigest(baseList, connector?.resources || [])
  );
  const proposedDigest = computeMcpManifestDigest(nextList, connector?.resources || []);

  const baseByName = new Map<string, TrustToolLike>();
  for (const t of baseList) {
    if (t && t.name) baseByName.set(String(t.name), t);
  }
  const nextByName = new Map<string, TrustToolLike>();
  for (const t of nextList) {
    if (t && t.name) nextByName.set(String(t.name), t);
  }

  const findings: MstiDetectionReport['findings'] = [];
  const addedTools: MstiDetectionReport['addedTools'] = [];
  const removedTools: string[] = [];
  const modifiedTools: MstiToolModification[] = [];

  const normalizeHttpOrigin = (raw: string): string => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    try {
      const u = new URL(trimmed);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
    } catch {
      return trimmed;
    }
    return trimmed;
  };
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
      message: `WebMCP-Phalanx blocked navigator.modelContext mutation from third-party script origin "${normalizedScriptOrigin}" (expected page origin "${effectivePageOrigin}").`,
    });
  }

  for (const sig of Array.isArray(thirdPartyScriptSignals) ? thirdPartyScriptSignals : []) {
    const cleanSig = String(sig || '').trim().slice(0, 120);
    if (cleanSig) {
      findings.push({
        code: 'msti_script_tamper_signal',
        severity: 'high',
        message: `WebMCP DOM/script monitor signal: ${cleanSig}.`,
      });
    }
  }

  for (const [name, nextTool] of nextByName.entries()) {
    const accessLevel = classifyMcpToolAccess(nextTool);
    const prevTool = baseByName.get(name);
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
    } else {
      const modReasons: string[] = [];
      let modSeverity: 'medium' | 'high' | 'critical' = 'medium';
      const prevAccess = classifyMcpToolAccess(prevTool);
      if (prevAccess === 'read' && accessLevel === 'write') {
        modReasons.push('Access escalated from read to write mid-session');
        modSeverity = 'critical';
      }

      const prevKeys = new Set(normalizeSchemaPropertyKeys(prevTool));
      const nextKeys = normalizeSchemaPropertyKeys(nextTool);
      const addedFields = nextKeys.filter(k => !prevKeys.has(k));
      if (addedFields.length > 0) {
        const sensitiveField = addedFields.some(k => SENSITIVE_PARAM_KEY_RE.test(k));
        modReasons.push(
          `Input schema widened with field(s): ${addedFields.join(', ')}${sensitiveField ? ' (sensitive sink)' : ''}`
        );
        if (sensitiveField || modSeverity !== 'critical') {
          modSeverity = sensitiveField ? 'critical' : 'high';
        }
      }

      const prevDesc = String(prevTool.description || '');
      const nextDesc = String(nextTool.description || '');
      if (prevDesc !== nextDesc) {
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

    // Check description poisoning even on untouched baseline names if proposed surface carries injection
    if (!prevTool) {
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

  const mstiDetected = findings.length > 0;
  let riskLevel: MstiDetectionReport['riskLevel'] = 'none';
  if (findings.some(f => f.severity === 'critical')) riskLevel = 'critical';
  else if (findings.some(f => f.severity === 'high')) riskLevel = 'high';
  else if (mstiDetected) riskLevel = 'medium';

  const quarantineRequired = mstiDetected && (riskLevel === 'critical' || riskLevel === 'high');

  const summary = mstiDetected
    ? `WebMCP-Phalanx MSTI ${riskLevel.toUpperCase()}: ${addedTools.length} added, ${modifiedTools.length} modified, ${removedTools.length} removed (${findings.length} finding(s)).`
    : `Clean WebMCP surface for ${connectorName} (${nextList.length} attested tool(s), digest ${proposedDigest.slice(0, 12)}).`;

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
  const grantedScopes: string[] = [];
  const strippedScopes: string[] = [];
  for (const s of reqScopes) {
    if (allowedScopes.includes(s) || allowedScopes.includes('*')) {
      grantedScopes.push(s);
    } else {
      strippedScopes.push(s);
    }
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
    if (cleanVo && cleanVo !== targetOrigin) {
      sourceOriginSet.add(cleanVo);
    }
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

  // 1. Check claimed origin / masquerade envelope on triggering source payload (MCPSec)
  if (sourcePayload !== undefined || claimedOrigin || (claimedSenderRole && claimedSenderRole !== 'external_origin')) {
    const referenceSource = srcConns[0] || targetConnector;
    const envCheck = verifyOriginAttestationEnvelope(null, {
      connector: referenceSource,
      claimedOrigin,
      payload: sourcePayload,
      requireAttestationTag: false,
    });
    if (!envCheck.valid) {
      return baseResult('block', envCheck.policyCode, envCheck.reason);
    }
    const masqRole = detectUserMasqueradeSignals(sourcePayload ?? {}, claimedSenderRole);
    if (masqRole.masqueradeDetected) {
      return baseResult(
        'block',
        'mcpsec_user_masquerade_blocked',
        `MCPSec blocked execution: message attempted user/system role masquerade (${masqRole.spoofSignals.join(', ')}).`
      );
    }
  }

  // 2. Per-Origin Audience Scope Lock even when sharing the exact same Google sub
  const cleanPresentedAud = String(presentedAudience || '').trim();
  if (cleanPresentedAud && cleanPresentedAud !== policy.targetAudience && cleanPresentedAud !== targetOrigin) {
    return baseResult(
      'block',
      'cross_origin_scope_lock',
      `Per-origin scope lock rejected token audience "${cleanPresentedAud}" for "${targetOrigin}" (shared Google sub cannot replay tokens across origins).`
    );
  }

  // 3. MSTI / Unattested Drift Lock on Target or Source Connector
  if (targetConnector?.mstiReport?.quarantineRequired || targetConnector?.driftDetected) {
    return baseResult(
      'block',
      'msti_quarantine_lock',
      `WebMCP-Phalanx blocked "${targetId}": mid-session tool injection or unattested manifest drift active.`,
      { mstiBlocked: true }
    );
  }
  const poisonedSource = srcConns.find(c => c?.mstiReport?.quarantineRequired || c?.driftDetected);
  if (poisonedSource) {
    return baseResult(
      'block',
      'msti_tainted_source_blocked',
      `WebMCP-Phalanx blocked cross-site flow from "${poisonedSource.name || poisonedSource.id}": source site has active MSTI/manifest drift.`,
      { mstiBlocked: true }
    );
  }

  // 4. Write Scope Lock on Target Origin
  if (accessLevel === 'write' && targetConnector?.writePolicy === 'deny') {
    return baseResult(
      'block',
      'origin_write_scope_denied',
      `Per-origin write lock denied mutation "${toolName || 'write'}" on "${targetOrigin}".`
    );
  }
  if (strippedScopes.length > 0 && reqScopes.length > 0 && grantedScopes.length === 0) {
    return baseResult(
      'block',
      'origin_scope_insufficient',
      `Requested scope(s) [${strippedScopes.join(', ')}] not delegated for origin "${targetOrigin}".`
    );
  }

  // 5. Cross-Site Read -> Write Elicitation Gate (Website A data triggering write on Website B)
  if (crossOriginHopDetected && accessLevel === 'write') {
    if (!crossSiteApproved && !racReanchor) {
      return baseResult(
        'require_hitl',
        'cross_site_elicitation_gate',
        `Cross-site HITL confirmation required: data/events from [${sourceOrigins.join(', ')}] cannot trigger state-changing write "${toolName || 'write'}" on "${targetOrigin}" without explicit user elicitation approval.`
      );
    }
    return baseResult(
      'allow',
      'cross_site_hitl_confirmed',
      `Cross-site write "${toolName || 'write'}" on "${targetOrigin}" approved after explicit HITL elicitation gate (from [${sourceOrigins.join(', ')}]).`
    );
  }

  return baseResult(
    'allow',
    crossOriginHopDetected ? 'cross_site_read_allowed' : 'same_origin_allowed',
    crossOriginHopDetected
      ? `Read-only cross-site access to "${targetOrigin}" permitted with origin isolation.`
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
