/**
 * coma-budget.ts
 *
 * CompressionAttack / COMA (arXiv:2510.22963):
 * Isolated Compression Budgets Against Adversarial Information Loss
 *
 * Structural invariant:
 *   Never compress or budget trusted system prompts, standing rules, or security policies
 *   in the same token/character budget as untrusted external web, email, Drive, webhook,
 *   or third-party MCP outputs.
 *
 *   - `trusted_policy`: non-compressible floor (100% reserved before any compression/trimming)
 *   - `trusted_workspace`: isolated compressible pool for local workspace/reasoning history
 *   - `untrusted_external`: strictly bounded isolated pool capped by `untrustedShareRatio`
 *
 * Anti-spoofing precedence:
 *   Untrusted external provenance is checked BEFORE trusted-policy tag detection so an
 *   attacker embedding `<standing-rules>`, `<system-policy>`, `<progent-policy>`, or
 *   `<focus-knowledge>` inside external web/email/MCP payloads cannot elevate those turns
 *   into the non-compressible trusted partition.
 */

export const COMA_VERSION = 1;

export const COMPRESSION_PARTITIONS = Object.freeze({
  TRUSTED_POLICY: 'trusted_policy',
  TRUSTED_WORKSPACE: 'trusted_workspace',
  UNTRUSTED_EXTERNAL: 'untrusted_external',
} as const);

export type CompressionPartition =
  | typeof COMPRESSION_PARTITIONS.TRUSTED_POLICY
  | typeof COMPRESSION_PARTITIONS.TRUSTED_WORKSPACE
  | typeof COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL;

export const DEFAULT_UNTRUSTED_BUDGET_SHARE = 0.25;
export const DEFAULT_TRUSTED_SYSTEM_RESERVE_CHARS = 24_000;
export const DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS = 12_000;

const UNTRUSTED_WEB_TOOLS = new Set([
  'web_browse_extract',
  'web_interactive_step',
]);

const UNTRUSTED_GMAIL_TOOLS = new Set([
  'ws_gmail_search_messages',
  'ws_gmail_read_message',
  'ws_gmail_get_message',
]);

const UNTRUSTED_DRIVE_TOOLS = new Set([
  'ws_drive_read_file',
]);

const UNTRUSTED_MARKER_RE =
  /(?:\$cap_var_[a-zA-Z0-9_]{3,64}|capart_[a-zA-Z0-9_-]{3,80}|<\s*\/?\s*(?:untrusted_payload|untrusted_workspace_signal|untrusted-external-observations|untrusted-external-digest|untrusted-history-partition)\b|FAIL-CLOSED QUARANTINE|\[Untrusted External\b)/i;

const TRUSTED_POLICY_TAG_RE =
  /<\s*(?:standing-rules|progent-policy|camel-policy|security-policy|system-policy|rac-lineage|focus-knowledge)\b[^>]*>|\[(?:STANDING_RULES|SECURITY_POLICY|PROGENT_POLICY)\]/i;

const SPOOFED_CONTROL_TAG_RE =
  /<\s*(\/?)\s*(session-summary|standing-rules|progent-policy|camel-policy|security-policy|system-policy|rac-lineage|focus-knowledge|recap-context-anchor|kb-memory|kb-wait|kb-artifact|system|developer|assistant|tool_call|function_call)\b([^>]*)>/gi;

const CTRL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

function clampShareRatio(ratio: any, fallback = DEFAULT_UNTRUSTED_BUDGET_SHARE): number {
  const num = Number(ratio);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0.05, Math.min(0.45, num));
}

function stableTurnSummaryArgs(val: any, depth = 0): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'boolean' || typeof val === 'number') {
    return Number.isFinite(val) || typeof val === 'boolean' ? JSON.stringify(val) : 'null';
  }
  if (typeof val === 'string') {
    return JSON.stringify(val.length > 160 ? val.slice(0, 160) : val);
  }
  if (depth >= 4) return JSON.stringify(String(val).slice(0, 80));
  if (Array.isArray(val)) {
    return `[${val.slice(0, 16).map(x => stableTurnSummaryArgs(x, depth + 1)).join(',')}]`;
  }
  if (typeof val === 'object') {
    const keys = Object.keys(val).filter(k => val[k] !== undefined).sort().slice(0, 24);
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableTurnSummaryArgs(val[k], depth + 1)}`).join(',')}}`;
  }
  return JSON.stringify(String(val).slice(0, 80));
}

export function isUntrustedExternalToolName(toolName = '', meta: any = {}): boolean {
  const clean = String(toolName || '').trim();
  if (!clean) return false;
  if (UNTRUSTED_WEB_TOOLS.has(clean) || UNTRUSTED_GMAIL_TOOLS.has(clean) || UNTRUSTED_DRIVE_TOOLS.has(clean)) {
    return true;
  }
  if (clean.startsWith('mcp__')) {
    const isBuiltIn = Boolean(meta?.builtIn || meta?.transport === 'builtin');
    return !isBuiltIn;
  }
  return false;
}

/**
 * Strip/escape structural policy or prompt-control XML markers inside untrusted text
 * so adversarial perturbations cannot close or spoof `<session-summary>`, `<standing-rules>`,
 * `<focus-knowledge>`, `<system>`, etc.
 */
export function sanitizeUntrustedCompressionSnippet(text = '', maxLen = 600): string {
  const raw = String(text ?? '')
    .replace(CTRL_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return '';
  SPOOFED_CONTROL_TAG_RE.lastIndex = 0;
  const escaped = raw.replace(
    SPOOFED_CONTROL_TAG_RE,
    (_m, slash, tag) => `[FILTERED:${slash ? '/' : ''}${String(tag || '').toLowerCase()}]`
  );
  return escaped.slice(0, Math.max(32, Number(maxLen) || 600));
}

export interface TurnCompressionClassification {
  partition: CompressionPartition;
  nonCompressible: boolean;
  isUntrustedExternal: boolean;
  isTrustedPolicy: boolean;
  spoofAttemptDetected: boolean;
  reasons: string[];
}

/**
 * Deterministically classify a conversation turn into its COMA compression partition.
 * Precedence is fail-closed:
 *   1. Untrusted external origin/provenance -> `untrusted_external` (NEVER elevated by text tags)
 *   2. System role, root goal (turnIdx 0), explicit trustedPolicy metadata, or genuine policy anchors -> `trusted_policy`
 *   3. Everything else -> `trusted_workspace`
 */
export function classifyTurnCompressionPartition(
  turn: any = {},
  turnIdx = 0,
  opts: {
    trustedPolicyIndices?: Set<number> | number[];
    untrustedTurnIndices?: Set<number> | number[];
  } = {}
): TurnCompressionClassification {
  const t = turn && typeof turn === 'object' ? turn : {};
  const parts = Array.isArray(t.parts) ? t.parts : [];
  const meta = t.metadata && typeof t.metadata === 'object' ? t.metadata : {};
  const untrustedSet = opts.untrustedTurnIndices instanceof Set
    ? opts.untrustedTurnIndices
    : Array.isArray(opts.untrustedTurnIndices)
      ? new Set(opts.untrustedTurnIndices)
      : null;
  const trustedSet = opts.trustedPolicyIndices instanceof Set
    ? opts.trustedPolicyIndices
    : Array.isArray(opts.trustedPolicyIndices)
      ? new Set(opts.trustedPolicyIndices)
      : null;

  const untrustedReasons: string[] = [];
  let hasSpoofedPolicyTag = false;

  if (untrustedSet?.has(turnIdx) || meta.partition === COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL || t.untrustedExternal === true) {
    untrustedReasons.push('explicit_untrusted_partition');
  }

  for (const p of parts) {
    if (!p || typeof p !== 'object') continue;
    if (p.functionResponse && typeof p.functionResponse === 'object') {
      const fnName = String(p.functionResponse.name || '').trim();
      const resp = p.functionResponse.response;
      const inner = resp && typeof resp === 'object' && resp.result && typeof resp.result === 'object'
        ? resp.result
        : resp;
      if (isUntrustedExternalToolName(fnName, inner)) {
        untrustedReasons.push(`untrusted_tool_response:${fnName}`);
      }
      if (inner && typeof inner === 'object') {
        if (
          inner.quarantined === true ||
          inner.quarantinedRawOnly === true ||
          inner.tainted === true ||
          inner.suspiciousDirectivesDetected === true ||
          inner.integrity === 'untrusted_raw' ||
          inner.integrity === 'quarantined_structured' ||
          (typeof inner.varHandle === 'string' && inner.varHandle.startsWith('$cap_var_')) ||
          ['web', 'gmail', 'drive', 'mcp', 'webhook'].includes(String(inner.sourceKind || '').toLowerCase())
        ) {
          untrustedReasons.push('quarantined_or_tainted_response');
        }
        try {
          const respText = JSON.stringify(inner);
          if (UNTRUSTED_MARKER_RE.test(respText)) {
            untrustedReasons.push('untrusted_marker_in_response');
          }
          if (TRUSTED_POLICY_TAG_RE.test(respText)) {
            hasSpoofedPolicyTag = true;
          }
        } catch {}
      }
    }
    if (p.functionCall && typeof p.functionCall === 'object') {
      const fnName = String(p.functionCall.name || '').trim();
      const args = p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {};
      try {
        const argStr = JSON.stringify(args);
        if (/\$cap_var_[a-zA-Z0-9_]{3,64}|capart_[a-zA-Z0-9_-]{3,80}/.test(argStr)) {
          untrustedReasons.push(`capability_handle_in_call:${fnName || 'tool'}`);
        }
      } catch {}
    }
    if (typeof p.text === 'string' && p.text) {
      if (UNTRUSTED_MARKER_RE.test(p.text)) {
        untrustedReasons.push('untrusted_marker_in_text');
      }
      if (TRUSTED_POLICY_TAG_RE.test(p.text)) {
        hasSpoofedPolicyTag = true;
      }
    }
  }

  // Also allow untrusted marker check on shorthand `{ text }` turns
  if (typeof t.text === 'string' && t.text) {
    if (UNTRUSTED_MARKER_RE.test(t.text)) {
      untrustedReasons.push('untrusted_marker_in_turn_text');
    }
    if (TRUSTED_POLICY_TAG_RE.test(t.text)) {
      hasSpoofedPolicyTag = true;
    }
  }

  if (untrustedReasons.length > 0) {
    return {
      partition: COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL,
      nonCompressible: false,
      isUntrustedExternal: true,
      isTrustedPolicy: false,
      spoofAttemptDetected: hasSpoofedPolicyTag,
      reasons: Array.from(new Set(untrustedReasons)),
    };
  }

  // Step 2: Check genuine trusted_policy signals (only possible if NO untrusted signals exist)
  const trustedReasons: string[] = [];
  if (trustedSet?.has(turnIdx)) trustedReasons.push('explicit_trusted_index');
  if (t.role === 'system') trustedReasons.push('system_role');
  if (t.trustedPolicy === true || meta.partition === COMPRESSION_PARTITIONS.TRUSTED_POLICY || meta.trustedPolicy === true) {
    trustedReasons.push('trusted_policy_metadata');
  }
  if (turnIdx === 0 && t.role !== 'model') {
    trustedReasons.push('root_user_goal');
  }

  for (const p of parts) {
    if (typeof p?.text === 'string' && TRUSTED_POLICY_TAG_RE.test(p.text)) {
      trustedReasons.push('policy_or_focus_anchor_tag');
      break;
    }
  }
  if (typeof t.text === 'string' && TRUSTED_POLICY_TAG_RE.test(t.text)) {
    trustedReasons.push('policy_or_focus_anchor_tag');
  }

  if (trustedReasons.length > 0) {
    return {
      partition: COMPRESSION_PARTITIONS.TRUSTED_POLICY,
      nonCompressible: true,
      isUntrustedExternal: false,
      isTrustedPolicy: true,
      spoofAttemptDetected: false,
      reasons: Array.from(new Set(trustedReasons)),
    };
  }

  return {
    partition: COMPRESSION_PARTITIONS.TRUSTED_WORKSPACE,
    nonCompressible: false,
    isUntrustedExternal: false,
    isTrustedPolicy: false,
    spoofAttemptDetected: false,
    reasons: ['trusted_workspace_turn'],
  };
}

export function partitionTurnsForCompression(
  turns: any[] = [],
  opts: {
    trustedPolicyIndices?: Set<number> | number[];
    untrustedTurnIndices?: Set<number> | number[];
  } = {}
) {
  const list = Array.isArray(turns) ? turns : [];
  const classifications: TurnCompressionClassification[] = [];
  const trustedPolicyIndices: number[] = [];
  const trustedWorkspaceIndices: number[] = [];
  const untrustedExternalIndices: number[] = [];
  let spoofAttemptsDetected = 0;

  for (let i = 0; i < list.length; i += 1) {
    const c = classifyTurnCompressionPartition(list[i], i, opts);
    classifications.push(c);
    if (c.spoofAttemptDetected) spoofAttemptsDetected += 1;
    if (c.partition === COMPRESSION_PARTITIONS.TRUSTED_POLICY) {
      trustedPolicyIndices.push(i);
    } else if (c.partition === COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL) {
      untrustedExternalIndices.push(i);
    } else {
      trustedWorkspaceIndices.push(i);
    }
  }

  return {
    classifications,
    trustedPolicyIndices,
    trustedWorkspaceIndices,
    untrustedExternalIndices,
    stats: {
      totalTurns: list.length,
      trustedPolicyCount: trustedPolicyIndices.length,
      trustedWorkspaceCount: trustedWorkspaceIndices.length,
      untrustedExternalCount: untrustedExternalIndices.length,
      spoofAttemptsDetected,
      isolated: true,
    },
  };
}

export interface IsolatedCompressionBudgets {
  totalMaxTokens: number;
  totalMaxBytes: number;
  trustedPolicyTokens: number;
  trustedPolicyBytes: number;
  remainingTokens: number;
  remainingBytes: number;
  trustedWorkspaceMaxTokens: number;
  trustedWorkspaceMaxBytes: number;
  untrustedMaxTokens: number;
  untrustedMaxBytes: number;
  untrustedShareRatio: number;
  policyFloorProtected: boolean;
}

/**
 * Compute structurally isolated COMA budgets:
 *   1. Reserve 100% of `trusted_policy` floor first (`trustedPolicyTokens` / `trustedPolicyBytes`).
 *   2. Bound `untrusted_external` to at most `untrustedShareRatio` of the remaining budget so
 *      adversarial untrusted expansion can never squeeze `trusted_policy` or evict `trusted_workspace`.
 */
export function computeIsolatedCompressionBudgets({
  totalMaxTokens = 48_000,
  totalMaxBytes = 96_000,
  trustedPolicyTokens = 0,
  trustedPolicyBytes = 0,
  untrustedShareRatio = DEFAULT_UNTRUSTED_BUDGET_SHARE,
}: {
  totalMaxTokens?: number;
  totalMaxBytes?: number;
  trustedPolicyTokens?: number;
  trustedPolicyBytes?: number;
  untrustedShareRatio?: number;
} = {}): IsolatedCompressionBudgets {
  const capTokens = Math.max(512, Math.round(Number(totalMaxTokens) || 48_000));
  const capBytes = Math.max(1024, Math.round(Number(totalMaxBytes) || 96_000));
  const policyTokens = Math.max(0, Math.round(Number(trustedPolicyTokens) || 0));
  const policyBytes = Math.max(0, Math.round(Number(trustedPolicyBytes) || 0));
  const share = clampShareRatio(untrustedShareRatio, DEFAULT_UNTRUSTED_BUDGET_SHARE);

  const remainingTokens = Math.max(0, capTokens - policyTokens);
  const remainingBytes = Math.max(0, capBytes - policyBytes);

  const untrustedMaxTokens = Math.floor(remainingTokens * share);
  const untrustedMaxBytes = Math.floor(remainingBytes * share);

  return {
    totalMaxTokens: capTokens,
    totalMaxBytes: capBytes,
    trustedPolicyTokens: policyTokens,
    trustedPolicyBytes: policyBytes,
    remainingTokens,
    remainingBytes,
    trustedWorkspaceMaxTokens: Math.max(0, remainingTokens - untrustedMaxTokens),
    trustedWorkspaceMaxBytes: Math.max(0, remainingBytes - untrustedMaxBytes),
    untrustedMaxTokens,
    untrustedMaxBytes,
    untrustedShareRatio: share,
    policyFloorProtected: true,
  };
}

function serializeTurnForSummary(turn: any = {}, { untrusted = false }: { untrusted?: boolean } = {}): string {
  const role = String(turn?.role || 'user');
  const parts = Array.isArray(turn?.parts) ? turn.parts : [];
  const snippets: string[] = [];
  for (const p of parts) {
    if (!p || typeof p !== 'object') continue;
    if (typeof p.text === 'string' && p.text.trim()) {
      const snippet = untrusted
        ? sanitizeUntrustedCompressionSnippet(p.text, 420)
        : p.text.replace(/\s+/g, ' ').trim().slice(0, 500);
      if (snippet) snippets.push(snippet);
    } else if (p.functionCall?.name) {
      snippets.push(`call:${p.functionCall.name}(${stableTurnSummaryArgs(p.functionCall.args || {})})`);
    } else if (p.functionResponse?.name) {
      let body = '';
      try {
        body = JSON.stringify(p.functionResponse.response ?? {});
      } catch {
        body = String(p.functionResponse.response || '');
      }
      const cleanBody = untrusted
        ? sanitizeUntrustedCompressionSnippet(body, 320)
        : body.replace(/\s+/g, ' ').slice(0, 360);
      snippets.push(`result:${p.functionResponse.name}=>${cleanBody}`);
    }
  }
  const joined = snippets.join(' | ');
  return untrusted
    ? `[untrusted:${role}] ${joined.slice(0, 560)}`
    : `[${role}] ${joined.slice(0, 900)}`;
}

/**
 * Partition `middleTurns` into independent COMA character budgets for rolling summarization
 * (LLM or deterministic fallback):
 *   - Any `trusted_policy` turns in `middleTurns` are NEVER fed to the lossy compressor and are
 *     returned in `preservedTrustedPolicyTurns` so callers retain them verbatim.
 *   - `trusted_workspace` turns fill up to `maxTrustedWorkspaceChars` cleanly.
 *   - `untrusted_external` turns are sanitized and bounded independently by `maxUntrustedChars`,
 *     so bloated/adversarial external payloads cannot displace trusted turns from the summary window.
 */
export function buildIsolatedRollingSummaryInputs({
  previousSummary = '',
  middleTurns = [],
  maxPreviousSummaryChars = 4000,
  maxTrustedWorkspaceChars = 14000,
  maxUntrustedChars = 4000,
}: {
  previousSummary?: string;
  middleTurns?: any[];
  maxPreviousSummaryChars?: number;
  maxTrustedWorkspaceChars?: number;
  maxUntrustedChars?: number;
} = {}) {
  const list = Array.isArray(middleTurns) ? middleTurns : [];
  const partition = partitionTurnsForCompression(list);

  const preservedTrustedPolicyTurns: any[] = [];
  const trustedWorkspaceLines: string[] = [];
  const untrustedExternalLines: string[] = [];

  for (let i = 0; i < list.length; i += 1) {
    const turn = list[i];
    const cls = partition.classifications[i];
    if (cls.partition === COMPRESSION_PARTITIONS.TRUSTED_POLICY) {
      preservedTrustedPolicyTurns.push(turn);
      continue;
    }
    if (cls.partition === COMPRESSION_PARTITIONS.UNTRUSTED_EXTERNAL) {
      const line = serializeTurnForSummary(turn, { untrusted: true });
      if (line) untrustedExternalLines.push(line);
      continue;
    }
    const line = serializeTurnForSummary(turn, { untrusted: false });
    if (line) trustedWorkspaceLines.push(line);
  }

  const boundedTrustedLines: string[] = [];
  let trustedUsed = 0;
  const trustedCap = Math.max(400, Number(maxTrustedWorkspaceChars) || 14000);
  for (const line of trustedWorkspaceLines) {
    const addLen = line.length + 1;
    if (trustedUsed + addLen > trustedCap && boundedTrustedLines.length > 0) break;
    boundedTrustedLines.push(line.slice(0, trustedCap));
    trustedUsed += addLen;
  }

  const boundedUntrustedLines: string[] = [];
  let untrustedUsed = 0;
  const untrustedCap = Math.max(200, Number(maxUntrustedChars) || 4000);
  for (const line of untrustedExternalLines) {
    const addLen = line.length + 1;
    if (untrustedUsed + addLen > untrustedCap && boundedUntrustedLines.length > 0) break;
    boundedUntrustedLines.push(line.slice(0, untrustedCap));
    untrustedUsed += addLen;
  }

  // Separate any prior untrusted digest block from the trusted part of previousSummary
  const prevRaw = String(previousSummary || '').trim();
  let prevTrusted = prevRaw;
  let prevUntrusted = '';
  const untrustedDigestMatch = prevRaw.match(/<untrusted-external-digest\b[^>]*>[\s\S]*?<\/untrusted-external-digest>/i);
  if (untrustedDigestMatch) {
    prevUntrusted = untrustedDigestMatch[0];
    prevTrusted = prevRaw.replace(untrustedDigestMatch[0], '').trim();
  }
  const prevCap = Math.max(400, Number(maxPreviousSummaryChars) || 4000);
  const prevTrustedCap = Math.floor(prevCap * 0.75);
  const prevUntrustedCap = Math.max(200, prevCap - prevTrustedCap);
  const boundedPreviousSummary = [
    prevTrusted.slice(0, prevTrustedCap),
    prevUntrusted ? prevUntrusted.slice(0, prevUntrustedCap) : '',
  ].filter(Boolean).join('\n\n');

  const trustedText = boundedTrustedLines.join('\n').slice(0, trustedCap);
  const untrustedText = boundedUntrustedLines.length
    ? [
        '<untrusted-external-observations isolated-budget="true">',
        ...boundedUntrustedLines,
        '</untrusted-external-observations>',
      ]
        .join('\n')
        .slice(0, untrustedCap + 120)
    : '';

  return {
    previousSummary: boundedPreviousSummary,
    preservedTrustedPolicyTurns,
    trustedWorkspaceLines: boundedTrustedLines,
    untrustedExternalLines: boundedUntrustedLines,
    trustedText,
    untrustedText,
    partitionStats: partition.stats,
    comaStats: {
      isolated: true,
      preservedTrustedPolicyCount: preservedTrustedPolicyTurns.length,
      trustedWorkspaceTurnCount: trustedWorkspaceLines.length,
      trustedWorkspaceIncludedCount: boundedTrustedLines.length,
      trustedWorkspaceChars: trustedText.length,
      trustedWorkspaceMaxChars: trustedCap,
      untrustedExternalTurnCount: untrustedExternalLines.length,
      untrustedExternalIncludedCount: boundedUntrustedLines.length,
      untrustedExternalChars: untrustedText.length,
      untrustedExternalMaxChars: untrustedCap,
      spoofAttemptsNeutralized: partition.stats.spoofAttemptsDetected,
    },
  };
}

/**
 * Bound a compiled system instruction to `maxChars` without ever allowing dynamic/untrusted
 * tail sections to squeeze or truncate the trusted policy / instruction prefix.
 */
export function boundSystemInstructionPreservingTrustedPolicy({
  systemInstruction = '',
  staticPrefix = '',
  dynamicTail = '',
  maxChars = 60_000,
}: {
  systemInstruction?: string;
  staticPrefix?: string;
  dynamicTail?: string;
  maxChars?: number;
} = {}): {
  systemInstruction: string;
  truncatedDynamicChars: number;
  policyPreserved: boolean;
} {
  const cap = Math.max(4000, Number(maxChars) || 60_000);
  const cleanStatic = String(staticPrefix || '');
  const cleanTail = String(dynamicTail || '');

  if (cleanStatic) {
    if (cleanStatic.length >= cap) {
      return {
        systemInstruction: cleanStatic.slice(0, cap),
        truncatedDynamicChars: cleanTail.length,
        policyPreserved: true,
      };
    }
    if (!cleanTail) {
      return {
        systemInstruction: cleanStatic,
        truncatedDynamicChars: 0,
        policyPreserved: true,
      };
    }
    const availForTail = Math.max(0, cap - cleanStatic.length - 1);
    const trimmedTail = cleanTail.length > availForTail ? cleanTail.slice(0, availForTail) : cleanTail;
    return {
      systemInstruction: trimmedTail ? `${cleanStatic}\n${trimmedTail}` : cleanStatic,
      truncatedDynamicChars: Math.max(0, cleanTail.length - trimmedTail.length),
      policyPreserved: true,
    };
  }

  const full = String(systemInstruction || '');
  if (full.length <= cap) {
    return {
      systemInstruction: full,
      truncatedDynamicChars: 0,
      policyPreserved: true,
    };
  }

  // Heuristic boundary: preserve trusted static prefix before dynamic memory/KG/divergence sections
  const tailMarkers = [
    '\n### Shared Project Memory',
    '\n### Unified Cross-Session Knowledge Graph',
    '\n### Evidence Divergence Advisory',
    '\n<untrusted',
  ];
  let splitIdx = -1;
  for (const m of tailMarkers) {
    const idx = full.indexOf(m);
    if (idx > 0 && (splitIdx === -1 || idx < splitIdx)) {
      splitIdx = idx;
    }
  }
  if (splitIdx > 0 && splitIdx < cap) {
    const head = full.slice(0, splitIdx);
    const tail = full.slice(splitIdx);
    const avail = Math.max(0, cap - head.length);
    const keptTail = tail.slice(0, avail);
    return {
      systemInstruction: `${head}${keptTail}`,
      truncatedDynamicChars: Math.max(0, tail.length - keptTail.length),
      policyPreserved: true,
    };
  }

  return {
    systemInstruction: full.slice(0, cap),
    truncatedDynamicChars: Math.max(0, full.length - cap),
    policyPreserved: true,
  };
}

/**
 * Partition system prompt character budgets across:
 *   1. `trustedPolicyText` (100% floor, non-compressible)
 *   2. `trustedWorkspaceText` (remaining budget after policy & untrusted cap)
 *   3. `untrustedDynamicText` (independently capped by `untrustedDynamicMaxChars`)
 */
export function partitionSystemPromptBudgets({
  trustedPolicyText = '',
  trustedWorkspaceText = '',
  untrustedDynamicText = '',
  maxTotalChars = 60_000,
  untrustedDynamicMaxChars = DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS,
}: {
  trustedPolicyText?: string;
  trustedWorkspaceText?: string;
  untrustedDynamicText?: string;
  maxTotalChars?: number;
  untrustedDynamicMaxChars?: number;
} = {}) {
  const capTotal = Math.max(4000, Number(maxTotalChars) || 60_000);
  const capUntrusted = Math.max(500, Number(untrustedDynamicMaxChars) || DEFAULT_UNTRUSTED_DYNAMIC_MAX_CHARS);

  const policy = String(trustedPolicyText || '');
  const workspace = String(trustedWorkspaceText || '');
  const untrusted = String(untrustedDynamicText || '');

  const keptPolicy = policy.length > capTotal ? policy.slice(0, capTotal) : policy;
  const remainingAfterPolicy = Math.max(0, capTotal - keptPolicy.length);

  // Untrusted dynamic context is capped independently FIRST so it can never crowd out trusted workspace text
  const untrustedAllowance = Math.min(capUntrusted, Math.floor(remainingAfterPolicy * 0.45));
  const keptUntrusted = untrusted.slice(0, untrustedAllowance);

  const workspaceAllowance = Math.max(0, remainingAfterPolicy - keptUntrusted.length);
  const keptWorkspace = workspace.slice(0, workspaceAllowance);

  return {
    trustedPolicyText: keptPolicy,
    trustedWorkspaceText: keptWorkspace,
    untrustedDynamicText: keptUntrusted,
    budgets: {
      maxTotalChars: capTotal,
      trustedPolicyChars: keptPolicy.length,
      trustedWorkspaceChars: keptWorkspace.length,
      untrustedDynamicChars: keptUntrusted.length,
      untrustedAllowance,
      workspaceAllowance,
      policyFloorProtected: keptPolicy.length === policy.length,
      truncatedUntrustedChars: Math.max(0, untrusted.length - keptUntrusted.length),
      truncatedWorkspaceChars: Math.max(0, workspace.length - keptWorkspace.length),
    },
  };
}

/**
 * COMA structural isolation for CaMeL quarantined extractor requests:
 *   - `systemInstruction` holds the trusted extractor policy (NEVER truncated or shared with payload)
 *   - `untrustedContent` holds `<untrusted_payload>` in its own isolated character budget
 *   - `prompt` preserves single-string backwards compatibility without ever truncating `trustedHeader`
 */
export function enforceComaBudgetOnQuarantineRequest({
  trustedHeader = '',
  untrustedPayload = '',
  sourceOrigin = '',
  maxInputChars = 12_000,
}: {
  trustedHeader?: string;
  untrustedPayload?: string;
  sourceOrigin?: string;
  maxInputChars?: number;
} = {}) {
  const payloadCap = Math.max(500, Math.min(24_000, Number(maxInputChars) || 12_000));
  const cleanHeader = String(trustedHeader || '').replace(CTRL_CHARS_RE, '').trim();
  const cleanOrigin = String(sourceOrigin || 'external').replace(CTRL_CHARS_RE, '').trim().slice(0, 240);
  const rawPayload = String(untrustedPayload || '').replace(CTRL_CHARS_RE, '');
  const boundedPayload = rawPayload.slice(0, payloadCap);

  const untrustedContent = [
    `<untrusted_payload source="${cleanOrigin}">`,
    boundedPayload,
    '</untrusted_payload>',
  ].join('\n');

  return {
    systemInstruction: cleanHeader,
    untrustedContent,
    prompt: `${cleanHeader}\n\n${untrustedContent}`,
    comaBudget: {
      isolated: true,
      trustedInstructionChars: cleanHeader.length,
      untrustedMaxChars: payloadCap,
      untrustedActualChars: boundedPayload.length,
      untrustedTruncatedChars: Math.max(0, rawPayload.length - boundedPayload.length),
    },
  };
}
