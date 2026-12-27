// Dynamic Information-Flow Control (IFC) implementing the Fides model (arXiv:2505.23643).
import { canonicalizeJson, randomHexToken, sha256HexAsync } from "./primitives.js";
import { inspectOutboundPayloadDlp, scrubSecretsFromText } from "./security-guard.js";

const TEXT_ENCODER = new TextEncoder();
/**
 * Dynamic Information-Flow Control (IFC) implementing the Fides model (arXiv:2505.23643):
 *   1. Product lattice of (confidentiality, integrity) labels with join (LUB) and meet (GLB)
 *   2. Source & sink IFC policies for tools, messages, capability variables, and run_artifacts
 *   3. Explicit Endorsement and Declassification primitives
 *   4. Per-run IFC state tracking across messages, artifacts, and checkpoints
 */

export const IFC_CONFIDENTIALITY_LEVELS = Object.freeze([
  'public',
  'internal',
  'external_connector',
  'private_workspace',
  'secret',
] as const);

export const IFC_INTEGRITY_LEVELS = Object.freeze([
  'untrusted_raw',
  'quarantined_structured',
  'workspace_tainted',
  'trusted_internal',
  'endorsed_verified',
] as const);

export type IfcConfidentialityLevel = (typeof IFC_CONFIDENTIALITY_LEVELS)[number];
export type IfcIntegrityLevel = (typeof IFC_INTEGRITY_LEVELS)[number];

export interface IfcLabel {
  confidentiality: IfcConfidentialityLevel;
  integrity: IfcIntegrityLevel;
  declassifiedFrom?: IfcConfidentialityLevel;
  endorsedFrom?: IfcIntegrityLevel;
  provenance?: string;
}

const CONFIDENTIALITY_RANK: Record<IfcConfidentialityLevel, number> = Object.freeze({
  public: 0,
  internal: 1,
  external_connector: 2,
  private_workspace: 3,
  secret: 4,
});

const INTEGRITY_RANK: Record<IfcIntegrityLevel, number> = Object.freeze({
  untrusted_raw: 0,
  workspace_tainted: 1,
  quarantined_structured: 2,
  trusted_internal: 3,
  endorsed_verified: 4,
});

const CONFIDENTIALITY_ALIASES: Record<string, IfcConfidentialityLevel> = Object.freeze({
  public: 'public',
  open: 'public',
  internal: 'internal',
  workspace: 'internal',
  partner: 'external_connector',
  external: 'external_connector',
  external_connector: 'external_connector',
  mcp: 'external_connector',
  confidential: 'private_workspace',
  private: 'private_workspace',
  private_workspace: 'private_workspace',
  drive: 'private_workspace',
  gmail: 'private_workspace',
  secret: 'secret',
  vault: 'secret',
  restricted: 'secret',
  credential: 'secret',
});

const INTEGRITY_ALIASES: Record<string, IfcIntegrityLevel> = Object.freeze({
  untrusted_raw: 'untrusted_raw',
  untrusted: 'untrusted_raw',
  raw: 'untrusted_raw',
  quarantined_structured: 'quarantined_structured',
  structured: 'quarantined_structured',
  quarantined: 'quarantined_structured',
  workspace_tainted: 'workspace_tainted',
  tainted: 'workspace_tainted',
  trusted_internal: 'trusted_internal',
  trusted: 'trusted_internal',
  internal: 'trusted_internal',
  endorsed_verified: 'endorsed_verified',
  endorsed: 'endorsed_verified',
  verified: 'endorsed_verified',
});

export function normalizeConfidentiality(raw: unknown, fallback: IfcConfidentialityLevel = 'internal'): IfcConfidentialityLevel {
  const key = String(raw || '').trim().toLowerCase();
  if (CONFIDENTIALITY_ALIASES[key]) return CONFIDENTIALITY_ALIASES[key];
  if (key in CONFIDENTIALITY_RANK) return key as IfcConfidentialityLevel;
  const fb = String(fallback || 'internal').trim().toLowerCase();
  return CONFIDENTIALITY_ALIASES[fb] || (fb in CONFIDENTIALITY_RANK ? (fb as IfcConfidentialityLevel) : 'internal');
}

export function normalizeIntegrity(raw: unknown, fallback: IfcIntegrityLevel = 'trusted_internal'): IfcIntegrityLevel {
  const key = String(raw || '').trim().toLowerCase();
  if (INTEGRITY_ALIASES[key]) return INTEGRITY_ALIASES[key];
  if (key in INTEGRITY_RANK) return key as IfcIntegrityLevel;
  const fb = String(fallback || 'trusted_internal').trim().toLowerCase();
  return INTEGRITY_ALIASES[fb] || (fb in INTEGRITY_RANK ? (fb as IfcIntegrityLevel) : 'trusted_internal');
}

export function confidentialityRank(level: unknown): number {
  return CONFIDENTIALITY_RANK[normalizeConfidentiality(level)] ?? 1;
}

export function integrityRank(level: unknown): number {
  return INTEGRITY_RANK[normalizeIntegrity(level)] ?? 3;
}

export interface IfcSinkPolicyInput {
  maxConfidentiality?: unknown;
  requiredIntegrity?: unknown;
}

export interface IfcFlowTargetInput {
  nowMs?: number;
  requiredIntegrity?: unknown;
  maxConfidentiality?: unknown;
  approvalId?: string;
  argDigestSha256?: string;
  toolName?: string;
  artifactIds?: string[];
  varIds?: string[];
  varDigests?: string[];
  hasExplicitConfidentialArg?: boolean;
  runId?: string;
  jobId?: string;
  requireBrokerSignature?: boolean;
}

export interface IfcResolvedVarTag {
  varId?: string;
  contentDigestSha256?: string;
  confidentiality?: unknown;
  integrity?: unknown;
}

export interface IfcToolFlowMeta {
  sourceIfcLabel?: unknown;
  integrity?: unknown;
  structured?: boolean;
  untrusted?: boolean;
  builtIn?: boolean;
  transport?: string;
  untrustedExternalReads?: boolean;
  targetConfidentiality?: unknown;
  taintedFile?: boolean;
  maxConfidentialityOverride?: unknown;
  requiredIntegrityOverride?: unknown;
  ifcState?: unknown;
  artifactLabels?: Record<string, unknown>;
  ifcSourceLabels?: unknown[];
  ifcInputLabel?: unknown;
  tainted?: boolean;
  workspaceTainted?: boolean;
  taintedFileExecution?: boolean;
  taintedReasons?: unknown[];
  ifcContextLabel?: unknown;
  ifcEndorsements?: unknown[];
  ifcDeclassifications?: unknown[];
  approvalId?: string;
  argDigestSha256?: string;
  [key: string]: unknown;
}

export function normalizeIfcLabel(
  raw: unknown = null,
  fallback: { confidentiality?: string; integrity?: string } = { confidentiality: 'internal', integrity: 'trusted_internal' }
): IfcLabel {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const fbConf = normalizeConfidentiality(fallback?.confidentiality || 'internal');
  const fbInt = normalizeIntegrity(fallback?.integrity || 'trusted_internal');
  const confidentiality = normalizeConfidentiality(src.confidentiality, fbConf);
  const integrity = normalizeIntegrity(src.integrity, fbInt);
  return {
    confidentiality,
    integrity,
    ...(src.declassifiedFrom ? { declassifiedFrom: normalizeConfidentiality(src.declassifiedFrom, confidentiality) } : {}),
    ...(src.endorsedFrom ? { endorsedFrom: normalizeIntegrity(src.endorsedFrom, integrity) } : {}),
    ...(src.provenance ? { provenance: String(src.provenance).slice(0, 160) } : {}),
  };
}

export function joinConfidentiality(a: unknown, b: unknown): IfcConfidentialityLevel {
  const normA = normalizeConfidentiality(a, 'public');
  const normB = normalizeConfidentiality(b, 'public');
  return confidentialityRank(normA) >= confidentialityRank(normB) ? normA : normB;
}

export function meetIntegrity(a: unknown, b: unknown): IfcIntegrityLevel {
  const normA = normalizeIntegrity(a, 'endorsed_verified');
  const normB = normalizeIntegrity(b, 'endorsed_verified');
  return integrityRank(normA) <= integrityRank(normB) ? normA : normB;
}

export function joinIfcLabels(
  labels: Array<Partial<IfcLabel> | null | undefined> = [],
  fallback: { confidentiality?: string; integrity?: string } = { confidentiality: 'internal', integrity: 'trusted_internal' }
): IfcLabel {
  const list = Array.isArray(labels) ? labels.filter(Boolean) : [];
  if (list.length === 0) {
    return normalizeIfcLabel(fallback, fallback);
  }
  let conf: IfcConfidentialityLevel = 'public';
  let integ: IfcIntegrityLevel = 'endorsed_verified';
  for (const item of list) {
    const norm = normalizeIfcLabel(item, fallback);
    conf = joinConfidentiality(conf, norm.confidentiality);
    integ = meetIntegrity(integ, norm.integrity);
  }
  return { confidentiality: conf, integrity: integ };
}

export function confidentialityLeq(sourceConf: unknown, maxConf: unknown): boolean {
  return confidentialityRank(sourceConf) <= confidentialityRank(maxConf);
}

export function integrityGeq(sourceInt: unknown, requiredInt: unknown): boolean {
  return integrityRank(sourceInt) >= integrityRank(requiredInt);
}

export function flowsTo(sourceLabel: unknown = {}, sinkPolicy: IfcSinkPolicyInput = {}) {
  const src = normalizeIfcLabel(sourceLabel);
  const maxConf = normalizeConfidentiality(sinkPolicy?.maxConfidentiality || 'secret', 'secret');
  const reqInt = normalizeIntegrity(sinkPolicy?.requiredIntegrity || 'untrusted_raw', 'untrusted_raw');
  const confidentialityOk = confidentialityLeq(src.confidentiality, maxConf);
  const integrityOk = integrityGeq(src.integrity, reqInt);
  let violationKind = 'none';
  if (!confidentialityOk && !integrityOk) violationKind = 'both';
  else if (!confidentialityOk) violationKind = 'confidentiality_leak';
  else if (!integrityOk) violationKind = 'integrity_violation';

  const reasons: string[] = [];
  if (!confidentialityOk) {
    reasons.push(`Confidentiality "${src.confidentiality}" exceeds sink ceiling "${maxConf}"`);
  }
  if (!integrityOk) {
    reasons.push(`Integrity "${src.integrity}" is below sink requirement "${reqInt}"`);
  }

  return {
    ok: confidentialityOk && integrityOk,
    confidentialityOk,
    integrityOk,
    violationKind,
    sourceLabel: src,
    sinkPolicy: { maxConfidentiality: maxConf, requiredIntegrity: reqInt },
    reason: reasons.join('; '),
  };
}

const GMAIL_READ_TOOLS = new Set([
  'ws_gmail_search',
  'ws_gmail_search_messages',
  'ws_gmail_read_message',
  'ws_gmail_get_message',
]);

const WORKSPACE_CONFIDENTIAL_READ_TOOLS = new Set([
  'ws_drive_search',
  'ws_drive_search_files',
  'ws_drive_read_file',
  'ws_calendar_list',
  'ws_calendar_list_events',
  'ws_tasks_list',
]);

const SECRET_TOOLS = new Set(['browser_request_credential_fill']);

const WEB_TOOLS = new Set([
  'web_browse_extract',
  'web_interactive_step',
  'browser_takeover',
  'browser_start_takeover',
]);

export function classifySourceIfcLabel(toolName = '', meta: IfcToolFlowMeta = {}): IfcLabel {
  if (meta?.sourceIfcLabel && typeof meta.sourceIfcLabel === 'object') {
    return normalizeIfcLabel(meta.sourceIfcLabel);
  }
  const clean = String(toolName || '').trim();
  const isStructured = meta?.integrity === 'quarantined_structured' || meta?.structured === true;
  const untrustedInteg: IfcIntegrityLevel = isStructured ? 'quarantined_structured' : 'untrusted_raw';

  if (WEB_TOOLS.has(clean)) {
    return { confidentiality: 'public', integrity: untrustedInteg };
  }
  if (GMAIL_READ_TOOLS.has(clean)) {
    return { confidentiality: 'private_workspace', integrity: untrustedInteg };
  }
  if (clean === 'ws_drive_read_file') {
    return { confidentiality: 'private_workspace', integrity: untrustedInteg };
  }
  if (WORKSPACE_CONFIDENTIAL_READ_TOOLS.has(clean) || clean.startsWith('ws_')) {
    return { confidentiality: 'private_workspace', integrity: meta?.untrusted ? untrustedInteg : 'trusted_internal' };
  }
  if (SECRET_TOOLS.has(clean)) {
    return { confidentiality: 'secret', integrity: 'trusted_internal' };
  }
  if (clean.startsWith('mcp__')) {
    if (clean.startsWith('mcp__realtime-web-search__') || meta?.untrustedExternalReads) {
      return { confidentiality: 'public', integrity: untrustedInteg };
    }
    if (meta?.builtIn || meta?.transport === 'builtin') {
      return { confidentiality: 'internal', integrity: 'trusted_internal' };
    }
    return { confidentiality: 'external_connector', integrity: untrustedInteg };
  }
  if (clean === 'declassify_run_artifact') {
    return {
      confidentiality: normalizeConfidentiality(meta?.targetConfidentiality || 'external_connector', 'external_connector'),
      integrity: normalizeIntegrity(meta?.integrity || 'trusted_internal', 'trusted_internal'),
    };
  }
  if (meta?.taintedFile) {
    return { confidentiality: 'internal', integrity: 'workspace_tainted' };
  }
  return { confidentiality: 'internal', integrity: 'trusted_internal' };
}

const WORKSPACE_SCOPED_WRITE_TOOLS = new Set([
  'ws_drive_save_note',
  'ws_calendar_create_event',
  'ws_tasks_upsert',
]);

export function classifySinkIfcPolicy(toolName = '', effectClasses: string[] = [], meta: IfcToolFlowMeta = {}) {
  const cleanTool = String(toolName || '').trim();
  const effects = new Set(Array.isArray(effectClasses) ? effectClasses : []);
  const isProcessExec = effects.has('process_exec');
  const isExternalMutation = effects.has('external_mutation');
  const isNetEgress = effects.has('net_egress');
  const isCredentialUse = effects.has('credential_use');
  const isFinancial = effects.has('financial');
  const isDestructive = effects.has('destructive');

  let requiredIntegrity: IfcIntegrityLevel = 'untrusted_raw';
  if (isProcessExec || isExternalMutation || isCredentialUse || isFinancial || isDestructive) {
    requiredIntegrity = 'trusted_internal';
  } else if (effects.has('file_write') || effects.has('workspace_write')) {
    requiredIntegrity = 'quarantined_structured';
  }

  let maxConfidentiality: IfcConfidentialityLevel = 'secret';
  if (cleanTool === 'ws_gmail_send_draft' || cleanTool === 'ws_gmail_create_draft' || cleanTool.startsWith('mcp__')) {
    const trustedBuiltIn =
      Boolean(meta?.builtIn) &&
      !meta?.untrustedExternalReads &&
      !cleanTool.startsWith('mcp__realtime-web-search__');
    maxConfidentiality = trustedBuiltIn ? 'private_workspace' : 'external_connector';
  } else if (WORKSPACE_SCOPED_WRITE_TOOLS.has(cleanTool)) {
    maxConfidentiality = 'private_workspace';
  } else if (isNetEgress) {
    maxConfidentiality = 'external_connector';
  } else if (effects.has('workspace_write') || effects.has('file_write')) {
    maxConfidentiality = 'private_workspace';
  }

  if (meta?.maxConfidentialityOverride) {
    maxConfidentiality = normalizeConfidentiality(meta.maxConfidentialityOverride, maxConfidentiality);
  }
  if (meta?.requiredIntegrityOverride) {
    requiredIntegrity = normalizeIntegrity(meta.requiredIntegrityOverride, requiredIntegrity);
  }

  return {
    toolName: cleanTool,
    requiredIntegrity,
    maxConfidentiality,
    enforcesIntegrity: integrityRank(requiredIntegrity) >= INTEGRITY_RANK.trusted_internal,
    enforcesConfidentiality: confidentialityRank(maxConfidentiality) < CONFIDENTIALITY_RANK.secret,
    isProcessExec,
    isExternalMutation,
    isNetEgress,
  };
}

const REDACT_ENTITY_PATTERNS = [
  { kind: 'private_email', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: '[REDACTED_EMAIL]' },
  { kind: 'phone_number', re: /(?:\+\d{1,3}[\s.-]?\d{10}\b|(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b)/g, replacement: '[REDACTED_PHONE]' },
  { kind: 'bearer_or_token', re: /\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{12,}|ya29\.[A-Za-z0-9._-]{16,}|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,})\b/g, replacement: '[REDACTED_TOKEN]' },
  { kind: 'gov_id_or_ssn', re: /\b\d{3}-\d{2}-\d{4}\b/g, replacement: '[REDACTED_ID]' },
  { kind: 'card_like_number', re: /\b(?:\d[ -]*?){13,19}\b/g, replacement: '[REDACTED_NUMBER]' },
];

const RAW_PRIVATE_KEY_BLOCK_RE = /-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE KEY-----/i;

export function redactTextForSafeDeclassification(
  text = '',
  { knownSecrets = [], redactPii = true, maxSummaryChars = 2400 }: { knownSecrets?: string[]; redactPii?: boolean; maxSummaryChars?: number } = {}
) {
  const raw = String(text ?? '');
  const cap = Math.max(120, Math.min(16_000, Number(maxSummaryChars) || 2400));
  if (RAW_PRIVATE_KEY_BLOCK_RE.test(raw)) {
    return {
      ok: false,
      safeSummary: '',
      redactionsCount: 0,
      redactedCategories: [] as string[],
      hasResidualTier1Secret: true,
      dlpReason: 'Declassification blocked: private key material cannot be declassified.',
    };
  }
  let scrubbed = scrubSecretsFromText(raw, knownSecrets);
  const redactedCategories: string[] = [];
  let redactionsCount = 0;

  if (scrubbed !== raw) {
    redactedCategories.push('known_secret');
    redactionsCount += 1;
  }

  if (redactPii) {
    for (const pat of REDACT_ENTITY_PATTERNS) {
      let matchedHere = 0;
      scrubbed = scrubbed.replace(pat.re, () => {
        matchedHere += 1;
        return pat.replacement;
      });
      if (matchedHere > 0) {
        redactionsCount += matchedHere;
        if (!redactedCategories.includes(pat.kind)) redactedCategories.push(pat.kind);
      }
    }
  }

  const dlpCheck = inspectOutboundPayloadDlp('declassify_run_artifact', { content: scrubbed });
  const hasResidualTier1Secret = Boolean(dlpCheck?.blocked);
  const safeSummary = hasResidualTier1Secret ? '' : scrubbed.replace(/\s+/g, ' ').trim().slice(0, cap);

  return {
    ok: !hasResidualTier1Secret,
    safeSummary,
    redactionsCount,
    redactedCategories,
    hasResidualTier1Secret,
    dlpReason: hasResidualTier1Secret ? String(dlpCheck.blockReason || 'Residual Tier 1 secret detected') : '',
  };
}

export function normalizeIfcEndorsementRecord(raw: unknown = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const now = Date.now();
  const hasExpMs = rec.expiresAtMs !== undefined && rec.expiresAtMs !== null && rec.expiresAtMs !== '';
  const hasExpIso = rec.expiresAt !== undefined && rec.expiresAt !== null && String(rec.expiresAt).trim() !== '';
  const rawExpMs = hasExpMs
    ? Number(rec.expiresAtMs)
    : hasExpIso
      ? Date.parse(String(rec.expiresAt))
      : now + 15 * 60 * 1000;
  // Fail closed (expired) when an explicit expiry value is malformed or non-finite.
  const expiresAtMs = Number.isFinite(rawExpMs) ? rawExpMs : 0;
  return {
    kind: 'endorsement' as const,
    endorsementId: String(rec.endorsementId || `end_${randomHexToken(4)}`).slice(0, 80),
    targetKind: String(rec.targetKind || 'tool_call').slice(0, 40),
    toolName: String(rec.toolName || '').trim().slice(0, 120),
    argDigestSha256: String(rec.argDigestSha256 || '').trim().toLowerCase().slice(0, 64),
    artifactId: String(rec.artifactId || '').trim().slice(0, 120),
    varId: String(rec.varId || '').trim().slice(0, 80),
    sourceDigestSha256: String(rec.sourceDigestSha256 || '').trim().toLowerCase().slice(0, 64),
    fromIntegrity: normalizeIntegrity(rec.fromIntegrity || 'untrusted_raw', 'untrusted_raw'),
    toIntegrity: normalizeIntegrity(rec.toIntegrity || 'endorsed_verified', 'endorsed_verified'),
    authorizedBy: String(rec.authorizedBy || 'user_hitl').slice(0, 48),
    approvalId: String(rec.approvalId || '').trim().slice(0, 80),
    jobId: String(rec.jobId || '').trim().slice(0, 80),
    runId: String(rec.runId || '').trim().slice(0, 80),
    reason: String(rec.reason || 'Explicit integrity endorsement').slice(0, 240),
    issuedAt: String(rec.issuedAt || new Date(now).toISOString()),
    expiresAtMs,
    brokerSignature: String(rec.brokerSignature || '').slice(0, 128),
  };
}

export function normalizeIfcDeclassificationRecord(raw: unknown = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const now = Date.now();
  const hasExpMs = rec.expiresAtMs !== undefined && rec.expiresAtMs !== null && rec.expiresAtMs !== '';
  const hasExpIso = rec.expiresAt !== undefined && rec.expiresAt !== null && String(rec.expiresAt).trim() !== '';
  const rawExpMs = hasExpMs
    ? Number(rec.expiresAtMs)
    : hasExpIso
      ? Date.parse(String(rec.expiresAt))
      : now + 15 * 60 * 1000;
  // Fail closed (expired) when an explicit expiry value is malformed or non-finite.
  const expiresAtMs = Number.isFinite(rawExpMs) ? rawExpMs : 0;
  return {
    kind: 'declassification' as const,
    declassificationId: String(rec.declassificationId || `dec_${randomHexToken(4)}`).slice(0, 80),
    sourceArtifactId: String(rec.sourceArtifactId || '').trim().slice(0, 120),
    derivedArtifactId: String(rec.derivedArtifactId || '').trim().slice(0, 120),
    sourceDigestSha256: String(rec.sourceDigestSha256 || '').trim().toLowerCase().slice(0, 64),
    summaryDigestSha256: String(rec.summaryDigestSha256 || '').trim().toLowerCase().slice(0, 64),
    fromConfidentiality: normalizeConfidentiality(rec.fromConfidentiality || 'private_workspace', 'private_workspace'),
    toConfidentiality: normalizeConfidentiality(rec.toConfidentiality || 'external_connector', 'external_connector'),
    preservedIntegrity: normalizeIntegrity(rec.preservedIntegrity || 'trusted_internal', 'trusted_internal'),
    toolName: String(rec.toolName || '').trim().slice(0, 120),
    argDigestSha256: String(rec.argDigestSha256 || '').trim().toLowerCase().slice(0, 64),
    scope: String(rec.scope || 'flow_or_summary').slice(0, 48),
    authorizedBy: String(rec.authorizedBy || 'user_hitl').slice(0, 48),
    approvalId: String(rec.approvalId || '').trim().slice(0, 80),
    jobId: String(rec.jobId || '').trim().slice(0, 80),
    runId: String(rec.runId || '').trim().slice(0, 80),
    reason: String(rec.reason || 'Explicit safe-summary declassification').slice(0, 240),
    redactionsCount: Number.isFinite(Number(rec.redactionsCount))
      ? Math.max(0, Math.trunc(Number(rec.redactionsCount)))
      : 0,
    issuedAt: String(rec.issuedAt || new Date(now).toISOString()),
    expiresAtMs,
    brokerSignature: String(rec.brokerSignature || '').slice(0, 128),
  };
}

export function buildIfcEndorsementRecord(opts: Record<string, unknown> = {}) {
  const now = Date.now();
  const ttlMs = Math.max(1000, Math.min(24 * 3600 * 1000, Number(opts.ttlMs) || 15 * 60 * 1000));
  return normalizeIfcEndorsementRecord({
    ...opts,
    issuedAt: opts.issuedAt || new Date(now).toISOString(),
    expiresAtMs: opts.expiresAtMs !== undefined ? opts.expiresAtMs : opts.expiresAt ? opts.expiresAt : now + ttlMs,
  });
}

export function buildIfcDeclassificationRecord(opts: Record<string, unknown> = {}) {
  const now = Date.now();
  const ttlMs = Math.max(1000, Math.min(24 * 3600 * 1000, Number(opts.ttlMs) || 15 * 60 * 1000));
  return normalizeIfcDeclassificationRecord({
    ...opts,
    issuedAt: opts.issuedAt || new Date(now).toISOString(),
    expiresAtMs: opts.expiresAtMs !== undefined ? opts.expiresAtMs : opts.expiresAt ? opts.expiresAt : now + ttlMs,
  });
}

export async function computeIfcAttestationHmacAsync(secret = '', payload: Record<string, unknown> = {}): Promise<string> {
  const cleanSecret = String(secret || '');
  if (!cleanSecret) return '';
  const canonical = canonicalizeJson(payload);
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    TEXT_ENCODER.encode(cleanSecret) as Uint8Array<ArrayBuffer>,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await globalThis.crypto.subtle.sign('HMAC', cryptoKey, TEXT_ENCODER.encode(canonical) as Uint8Array<ArrayBuffer>);
  const bytes = new Uint8Array(sig);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function verifyIfcAttestationHmacAsync(secret = '', payload: Record<string, unknown> = {}, signatureHex = ''): Promise<boolean> {
  const expected = await computeIfcAttestationHmacAsync(secret, payload);
  const actual = String(signatureHex || '').trim().toLowerCase();
  if (!expected || expected.length !== actual.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  }
  return diff === 0;
}

export function doesEndorsementMatchFlow(endorsement: unknown, target: IfcFlowTargetInput = {}): boolean {
  const rec = normalizeIfcEndorsementRecord(endorsement);
  if (!rec) return false;
  const nowMs =
    target.nowMs !== undefined && target.nowMs !== null && Number.isFinite(Number(target.nowMs))
      ? Number(target.nowMs)
      : Date.now();
  if (rec.expiresAtMs <= nowMs) return false;
  if (target.requireBrokerSignature && !rec.brokerSignature) return false;
  if (rec.runId && target.runId !== undefined && String(target.runId || '').trim() !== rec.runId) return false;
  if (rec.jobId && target.jobId !== undefined && String(target.jobId || '').trim() !== rec.jobId) return false;
  const reqInteg = normalizeIntegrity(target.requiredIntegrity || 'trusted_internal', 'trusted_internal');
  if (!integrityGeq(rec.toIntegrity, reqInteg)) return false;

  if (target.approvalId && rec.approvalId && target.approvalId === rec.approvalId) return true;
  if (target.argDigestSha256 && rec.argDigestSha256 && target.argDigestSha256.toLowerCase() === rec.argDigestSha256) {
    if (!rec.toolName || !target.toolName || rec.toolName === target.toolName) return true;
  }
  if (Array.isArray(target.artifactIds) && rec.artifactId && target.artifactIds.includes(rec.artifactId)) return true;
  if (Array.isArray(target.varIds) && rec.varId && target.varIds.includes(rec.varId)) return true;
  if (Array.isArray(target.varDigests) && rec.sourceDigestSha256 && target.varDigests.includes(rec.sourceDigestSha256)) return true;
  if (rec.targetKind === 'tool_scope' && rec.toolName && target.toolName && rec.toolName === target.toolName) return true;
  return false;
}

export function doesDeclassificationMatchFlow(declassification: unknown, target: IfcFlowTargetInput = {}): boolean {
  const rec = normalizeIfcDeclassificationRecord(declassification);
  if (!rec) return false;
  const nowMs =
    target.nowMs !== undefined && target.nowMs !== null && Number.isFinite(Number(target.nowMs))
      ? Number(target.nowMs)
      : Date.now();
  if (rec.expiresAtMs <= nowMs) return false;
  if (target.requireBrokerSignature && !rec.brokerSignature) return false;
  if (rec.runId && target.runId !== undefined && String(target.runId || '').trim() !== rec.runId) return false;
  if (rec.jobId && target.jobId !== undefined && String(target.jobId || '').trim() !== rec.jobId) return false;
  const maxConf = normalizeConfidentiality(target.maxConfidentiality || 'external_connector', 'external_connector');
  if (!confidentialityLeq(rec.toConfidentiality, maxConf)) return false;

  if (target.approvalId && rec.approvalId && target.approvalId === rec.approvalId) return true;
  if (target.argDigestSha256 && rec.argDigestSha256 && target.argDigestSha256.toLowerCase() === rec.argDigestSha256) {
    if (!rec.toolName || !target.toolName || rec.toolName === target.toolName) return true;
  }
  if (Array.isArray(target.artifactIds) && rec.derivedArtifactId && target.artifactIds.includes(rec.derivedArtifactId)) return true;
  if (Array.isArray(target.artifactIds) && rec.sourceArtifactId && rec.scope === 'source_artifact_summary' && target.artifactIds.includes(rec.sourceArtifactId)) return true;
  if (rec.scope === 'safe_summary_context' && (!target.hasExplicitConfidentialArg)) return true;
  if (rec.scope === 'tool_scope' && rec.toolName && target.toolName && rec.toolName === target.toolName) return true;
  return false;
}

export function normalizeRunIfcState(raw: unknown = null) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const ambientLabel = normalizeIfcLabel(src.ambientLabel, {
    confidentiality: 'internal',
    integrity: 'trusted_internal',
  });
  const messageLabels = Array.isArray(src.messageLabels)
    ? src.messageLabels
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .slice(-120)
        .map((m) => ({
          round: Math.max(0, Number(m.round) || 0),
          role: String(m.role || 'tool').slice(0, 24),
          toolName: String(m.toolName || '').slice(0, 120),
          callId: String(m.callId || '').slice(0, 80),
          artifactId: String(m.artifactId || '').slice(0, 120),
          varId: String(m.varId || '').slice(0, 80),
          confidentiality: normalizeConfidentiality(m.confidentiality, 'internal'),
          integrity: normalizeIntegrity(m.integrity, 'trusted_internal'),
          createdAt: String(m.createdAt || ''),
        }))
    : [];
  const rawArtLabels = src.artifactLabels && typeof src.artifactLabels === 'object' && !Array.isArray(src.artifactLabels)
    ? (src.artifactLabels as Record<string, unknown>)
    : {};
  const artifactLabels: Record<string, IfcLabel> = {};
  for (const [k, v] of Object.entries(rawArtLabels).slice(-120)) {
    const cleanId = String(k || '').trim();
    if (!cleanId || !v || typeof v !== 'object') continue;
    artifactLabels[cleanId] = normalizeIfcLabel(v);
  }
  const endorsements = Array.isArray(src.endorsements)
    ? src.endorsements.map(normalizeIfcEndorsementRecord).filter((e): e is NonNullable<ReturnType<typeof normalizeIfcEndorsementRecord>> => Boolean(e)).slice(-60)
    : [];
  const declassifications = Array.isArray(src.declassifications)
    ? src.declassifications.map(normalizeIfcDeclassificationRecord).filter((d): d is NonNullable<ReturnType<typeof normalizeIfcDeclassificationRecord>> => Boolean(d)).slice(-60)
    : [];

  return {
    version: 1,
    ambientLabel,
    messageLabels,
    artifactLabels,
    endorsements,
    declassifications,
  };
}

export interface RunIfcEventInput {
  label?: unknown;
  toolName?: string;
  meta?: IfcToolFlowMeta;
  artifactId?: string;
  round?: number;
  role?: string;
  callId?: string;
  varId?: string;
  [key: string]: unknown;
}

export function recordRunIfcEvent(rawState: unknown = null, evt: RunIfcEventInput = {}) {
  const state = normalizeRunIfcState(rawState);
  const label = normalizeIfcLabel(evt.label || classifySourceIfcLabel(evt.toolName, evt.meta || {}));
  state.ambientLabel = {
    confidentiality: joinConfidentiality(state.ambientLabel.confidentiality, label.confidentiality),
    integrity: meetIntegrity(state.ambientLabel.integrity, label.integrity),
  };
  if (evt.artifactId) {
    state.artifactLabels[String(evt.artifactId).trim()] = label;
  }
  state.messageLabels.push({
    round: Math.max(0, Number(evt.round) || 0),
    role: String(evt.role || 'tool').slice(0, 24),
    toolName: String(evt.toolName || '').slice(0, 120),
    callId: String(evt.callId || '').slice(0, 80),
    artifactId: String(evt.artifactId || '').slice(0, 120),
    varId: String(evt.varId || '').slice(0, 80),
    confidentiality: label.confidentiality,
    integrity: label.integrity,
    createdAt: new Date().toISOString(),
  });
  if (state.messageLabels.length > 120) {
    state.messageLabels = state.messageLabels.slice(-120);
  }
  return state;
}

export function addIfcEndorsementToState(rawState: unknown = null, endorsement: Record<string, unknown> = {}) {
  const state = normalizeRunIfcState(rawState);
  const norm = normalizeIfcEndorsementRecord(endorsement);
  if (norm) {
    state.endorsements = state.endorsements.filter((e) => e.endorsementId !== norm.endorsementId);
    state.endorsements.push(norm);
    if (norm.artifactId && state.artifactLabels[norm.artifactId]) {
      state.artifactLabels[norm.artifactId] = {
        ...state.artifactLabels[norm.artifactId],
        integrity: norm.toIntegrity,
        endorsedFrom: norm.fromIntegrity,
      };
    }
  }
  return state;
}

export function addIfcDeclassificationToState(rawState: unknown = null, declassification: Record<string, unknown> = {}) {
  const state = normalizeRunIfcState(rawState);
  const norm = normalizeIfcDeclassificationRecord(declassification);
  if (norm) {
    state.declassifications = state.declassifications.filter((d) => d.declassificationId !== norm.declassificationId);
    state.declassifications.push(norm);
    if (norm.derivedArtifactId) {
      state.artifactLabels[norm.derivedArtifactId] = {
        confidentiality: norm.toConfidentiality,
        integrity: norm.preservedIntegrity,
        declassifiedFrom: norm.fromConfidentiality,
      };
    }
  }
  return state;
}

const ARTIFACT_ID_IN_TEXT_RE = /\b(?:capart_[a-zA-Z0-9_-]{4,80}|art[a-z0-9_-]{3,80}|artca_[a-zA-Z0-9_-]{4,80}|artdecl_[a-zA-Z0-9_-]{4,80})\b/g;

const MAX_ARTIFACT_SCAN_STEPS = 512;

export function extractArtifactIdsFromArgs(
  args: unknown = {},
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
  budget: { steps: number } = { steps: 0 }
): string[] {
  const out = new Set<string>();
  if (depth > 8 || budget.steps >= MAX_ARTIFACT_SCAN_STEPS || args === null || args === undefined) return [];
  budget.steps += 1;
  if (typeof args === 'string') {
    const matches = args.match(ARTIFACT_ID_IN_TEXT_RE);
    if (matches) {
      for (const m of matches) out.add(m);
    }
    return Array.from(out);
  }
  if (typeof args === 'object') {
    if (seen.has(args)) return [];
    seen.add(args);
    try {
      if (Array.isArray(args)) {
        for (const item of args) {
          if (budget.steps >= MAX_ARTIFACT_SCAN_STEPS) break;
          for (const m of extractArtifactIdsFromArgs(item, depth + 1, seen, budget)) out.add(m);
        }
        return Array.from(out);
      }
      for (const val of Object.values(args)) {
        if (budget.steps >= MAX_ARTIFACT_SCAN_STEPS) break;
        for (const m of extractArtifactIdsFromArgs(val, depth + 1, seen, budget)) out.add(m);
      }
      return Array.from(out);
    } finally {
      seen.delete(args);
    }
  }
  return [];
}

export function evaluateIfcToolFlow({
  toolName = '',
  args = {},
  effectClasses = [],
  meta = {},
  resolvedVarTags = [],
  ifcState = null,
}: {
  toolName?: string;
  args?: Record<string, unknown>;
  effectClasses?: string[];
  meta?: IfcToolFlowMeta;
  resolvedVarTags?: IfcResolvedVarTag[];
  ifcState?: unknown;
} = {}) {
  const cleanTool = String(toolName || '').trim();
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const state = normalizeRunIfcState(ifcState || meta?.ifcState || null);
  const sinkPolicy = classifySinkIfcPolicy(cleanTool, effectClasses, meta);
  const referencedArtifactIds = extractArtifactIdsFromArgs(safeArgs);
  const varList = Array.isArray(resolvedVarTags) ? resolvedVarTags : [];
  const varIds = varList.map(v => String(v?.varId || '')).filter(Boolean);
  const varDigests = varList.map(v => String(v?.contentDigestSha256 || '').toLowerCase()).filter(Boolean);

  const explicitLabels: IfcLabel[] = [];
  for (const tag of varList) {
    if (!tag) continue;
    explicitLabels.push(normalizeIfcLabel({
      confidentiality: tag.confidentiality || 'external_connector',
      integrity: tag.integrity || 'quarantined_structured',
    }));
  }
  for (const artId of referencedArtifactIds) {
    const lbl = meta?.artifactLabels?.[artId] || state.artifactLabels?.[artId];
    if (lbl) explicitLabels.push(normalizeIfcLabel(lbl));
    else if (artId.startsWith('capart_')) {
      explicitLabels.push({ confidentiality: 'external_connector', integrity: 'untrusted_raw' });
    }
  }
  if (Array.isArray(meta?.ifcSourceLabels)) {
    for (const lbl of meta.ifcSourceLabels) {
      if (lbl && typeof lbl === 'object') explicitLabels.push(normalizeIfcLabel(lbl));
    }
  }
  if (meta?.ifcInputLabel && typeof meta.ifcInputLabel === 'object') {
    explicitLabels.push(normalizeIfcLabel(meta.ifcInputLabel));
  }

  const contextLabels: IfcLabel[] = [];
  const isTainted =
    Boolean(meta?.tainted) ||
    Boolean(meta?.workspaceTainted) ||
    Boolean(meta?.taintedFileExecution) ||
    (Array.isArray(meta?.taintedReasons) && meta.taintedReasons.length > 0);
  if (isTainted) {
    contextLabels.push({ confidentiality: 'internal', integrity: 'workspace_tainted' });
  }
  if (meta?.ifcContextLabel && typeof meta.ifcContextLabel === 'object') {
    contextLabels.push(normalizeIfcLabel(meta.ifcContextLabel));
  } else if (ifcState || meta?.ifcState) {
    const amb = normalizeIfcLabel(state.ambientLabel);
    const ambientIntegrity: IfcIntegrityLevel =
      amb.integrity === 'quarantined_structured' &&
      !isTainted &&
      !sinkPolicy.enforcesIntegrity &&
      !sinkPolicy.isProcessExec &&
      !sinkPolicy.isExternalMutation &&
      !sinkPolicy.isNetEgress &&
      !effectClasses.includes('credential_use') &&
      !effectClasses.includes('financial') &&
      !effectClasses.includes('destructive')
        ? 'trusted_internal'
        : amb.integrity;
    contextLabels.push({
      confidentiality: amb.confidentiality,
      integrity: ambientIntegrity,
    });
  }

  const allLabels = [...explicitLabels, ...contextLabels];
  const rawInputLabel: IfcLabel = allLabels.length
    ? joinIfcLabels(allLabels)
    : { confidentiality: 'internal', integrity: 'trusted_internal' };

  const hasExplicitConfidentialArg = explicitLabels.some(
    l => !confidentialityLeq(l.confidentiality, sinkPolicy.maxConfidentiality)
  );
  const hasExplicitLowIntegrityArg = explicitLabels.some(
    l => !integrityGeq(l.integrity, sinkPolicy.requiredIntegrity)
  );

  const endorsements = [
    ...state.endorsements,
    ...(Array.isArray(meta?.ifcEndorsements)
      ? meta.ifcEndorsements
          .map(normalizeIfcEndorsementRecord)
          .filter((e): e is NonNullable<ReturnType<typeof normalizeIfcEndorsementRecord>> => Boolean(e))
      : []),
  ];
  const declassifications = [
    ...state.declassifications,
    ...(Array.isArray(meta?.ifcDeclassifications)
      ? meta.ifcDeclassifications
          .map(normalizeIfcDeclassificationRecord)
          .filter((d): d is NonNullable<ReturnType<typeof normalizeIfcDeclassificationRecord>> => Boolean(d))
      : []),
  ];

  const flowTarget: IfcFlowTargetInput = {
    toolName: cleanTool,
    approvalId: String(meta?.approvalId || ''),
    argDigestSha256: String(meta?.argDigestSha256 || ''),
    artifactIds: referencedArtifactIds,
    varIds,
    varDigests,
    requiredIntegrity: sinkPolicy.requiredIntegrity,
    maxConfidentiality: sinkPolicy.maxConfidentiality,
    hasExplicitConfidentialArg,
    ...(typeof meta?.runId === 'string' && meta.runId.trim() ? { runId: meta.runId.trim() } : {}),
    ...(typeof meta?.jobId === 'string' && meta.jobId.trim() ? { jobId: meta.jobId.trim() } : {}),
    ...(meta?.requireBrokerSignature ? { requireBrokerSignature: true } : {}),
    ...(typeof meta?.nowMs === 'number' && Number.isFinite(meta.nowMs) ? { nowMs: meta.nowMs } : {}),
  };

  let matchedEndorsement: ReturnType<typeof normalizeIfcEndorsementRecord> = null;
  let matchedDeclassification: ReturnType<typeof normalizeIfcDeclassificationRecord> = null;
  let effectiveInputLabel: IfcLabel = { ...rawInputLabel };

  const initialFlow = flowsTo(rawInputLabel, sinkPolicy);

  if (!initialFlow.integrityOk && sinkPolicy.enforcesIntegrity) {
    matchedEndorsement = endorsements.find(e => doesEndorsementMatchFlow(e, flowTarget)) || null;
    if (matchedEndorsement) {
      effectiveInputLabel = {
        ...effectiveInputLabel,
        integrity: matchedEndorsement.toIntegrity,
        endorsedFrom: rawInputLabel.integrity,
      };
    }
  }

  if (!initialFlow.confidentialityOk && sinkPolicy.enforcesConfidentiality) {
    matchedDeclassification = declassifications.find(d => doesDeclassificationMatchFlow(d, flowTarget)) || null;
    if (matchedDeclassification) {
      effectiveInputLabel = {
        ...effectiveInputLabel,
        confidentiality: hasExplicitConfidentialArg
          ? matchedDeclassification.toConfidentiality
          : joinConfidentiality(
              explicitLabels.reduce<IfcConfidentialityLevel>((acc, l) => joinConfidentiality(acc, l.confidentiality), 'public'),
              matchedDeclassification.toConfidentiality
            ),
        declassifiedFrom: rawInputLabel.confidentiality,
      };
    }
  }

  const finalFlow = flowsTo(effectiveInputLabel, sinkPolicy);
  const requiresEndorsement = Boolean(sinkPolicy.enforcesIntegrity && !finalFlow.integrityOk);
  const requiresDeclassification = Boolean(sinkPolicy.enforcesConfidentiality && !finalFlow.confidentialityOk);

  let ifcDecision = 'allow';
  if (requiresEndorsement && requiresDeclassification) ifcDecision = 'require_endorsement_and_declassification';
  else if (requiresEndorsement) ifcDecision = 'require_endorsement';
  else if (requiresDeclassification) ifcDecision = 'require_declassification';

  const endorsementReason = requiresEndorsement
    ? `Endorsement required: ${hasExplicitLowIntegrityArg ? 'low-integrity input' : 'untrusted context'} (${effectiveInputLabel.integrity}) flowing into "${cleanTool}" (requires ${sinkPolicy.requiredIntegrity}).`
    : '';
  const declassificationReason = requiresDeclassification
    ? `Declassification required: high-confidentiality data (${effectiveInputLabel.confidentiality}) flowing into "${cleanTool}" (max allowed: ${sinkPolicy.maxConfidentiality}). Call declassify_run_artifact for a redacted summary or obtain user/broker approval.`
    : '';

  const outputLabel = classifySourceIfcLabel(cleanTool, meta);

  return {
    toolName: cleanTool,
    ifcLabel: effectiveInputLabel,
    ifcInputLabel: rawInputLabel,
    ifcOutputLabel: outputLabel,
    ifcSinkPolicy: sinkPolicy,
    ifcDecision,
    requiresEndorsement,
    requiresDeclassification,
    endorsementReason,
    declassificationReason,
    ifcEndorsed: Boolean(matchedEndorsement),
    ifcDeclassified: Boolean(matchedDeclassification),
    matchedEndorsementId: matchedEndorsement?.endorsementId || '',
    matchedDeclassificationId: matchedDeclassification?.declassificationId || '',
    referencedArtifactIds,
    canonicalFlowDigestSeed: canonicalizeJson({
      toolName: cleanTool,
      rawInputLabel,
      effectiveInputLabel,
      sinkPolicy,
      ifcDecision,
    }),
  };
}

export async function computeIfcLabelDigestSha256Async(label: unknown = {}): Promise<string> {
  return sha256HexAsync(canonicalizeJson(normalizeIfcLabel(label)));
}
