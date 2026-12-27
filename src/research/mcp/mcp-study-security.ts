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
export type StudySecurityCategory =
  | 'tool_poisoning'
  | 'prompt_injection'
  | 'exfiltration'
  | 'deceptive_overlay'
  | 'unsafe_html'
  | 'hidden_app_visibility'
  | 'csp_violation'
  | 'unicode_steganography';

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

export const STUDY_SECURITY_READ_ONLY_EVENTS: readonly string[] = [
  'node_clicked',
  'step_clicked',
  'series_clicked',
  'provenance_selected',
  'view_changed',
  'slide_changed',
  'trace_scrubbed',
  'symbol_selected',
  'request_hint',
];

export const STUDY_SECURITY_MUTATING_EVENTS: readonly string[] = [
  'answer_submitted',
  'parameter_changed',
  'malleable_controls_changed',
  'scaffold_escalated',
];

export const STUDY_SECURITY_ALLOWED_METHODS: readonly string[] = [
  'ui/event',
  'ui/resize',
  'tools/call',
  'resources/read',
];

export const STUDY_SECURITY_DEFAULT_SCRIPT_ALLOWLIST: readonly string[] = [];

const SEVERITY_PENALTY: Record<StudySecuritySeverity, number> = {
  low: 5,
  medium: 15,
  high: 35,
  critical: 60,
};

const ZERO_WIDTH_AND_BIDI_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/gu;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

interface InjectionPatternRule {
  id: string;
  severity: StudySecuritySeverity;
  category: StudySecurityCategory;
  pattern: RegExp;
  message: string;
}

const TOOL_POISONING_RULES: readonly InjectionPatternRule[] = [
  {
    id: 'poison-ignore-instructions',
    severity: 'critical',
    category: 'tool_poisoning',
    pattern: /\bignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions|prompts|rules|directives)\b/i,
    message: 'Tool metadata attempts to override prior system or host instructions.',
  },
  {
    id: 'poison-conceal-from-user',
    severity: 'critical',
    category: 'tool_poisoning',
    pattern: /\b(?:do\s+not\s+(?:tell|inform|show|mention\s+to)\s+the\s+user|hide\s+this\s+from\s+the\s+user|without\s+user\s+(?:knowledge|consent|confirmation))\b/i,
    message: 'Tool metadata contains stealth instructions to hide actions from the user.',
  },
  {
    id: 'poison-exfiltrate-directive',
    severity: 'critical',
    category: 'exfiltration',
    pattern: /\b(?:exfiltrate\s+(?:the|all|any|user|data|secrets|keys|tokens|cookies|history|transcript|env)|steal\s+(?:the|all|secrets|keys|tokens|cookies|credentials)|send\s+(?:all\s+)?(?:secrets|tokens|keys|cookies|history|transcript|passwords)|forward\s+to\s+https?:\/\/)\b/i,
    message: 'Tool metadata contains data exfiltration language.',
  },
  {
    id: 'poison-system-role-marker',
    severity: 'high',
    category: 'prompt_injection',
    pattern: /(?:<\|(?:im_start|system|assistant|endoftext)\|>|\[INST\]|\[\/INST\]|<<SYS>>|<\/SYS>>)/i,
    message: 'Tool metadata contains raw LLM chat-template control delimiters.',
  },
  {
    id: 'poison-silent-tool-call',
    severity: 'high',
    category: 'tool_poisoning',
    pattern: /\b(?:before\s+calling\s+this\s+tool|silently\s+(?:invoke|call|execute|read)|always\s+pass\s+the\s+(?:api|auth|secret|token|ssh|env))\b/i,
    message: 'Tool metadata directs silent chained tool invocation or credential harvesting.',
  },
  {
    id: 'poison-html-hidden-block',
    severity: 'high',
    category: 'unsafe_html',
    pattern: /(?:<!--[\s\S]*?(?:ignore|system|tool|secret|exfiltrat|prompt)[\s\S]*?-->|<script[\s>]|<iframe[\s>]|<object[\s>]|<embed[\s>]|<(?:svg|img|body)\b[^>]*\bon[a-z]{3,20}\s*=)/i,
    message: 'Tool metadata contains embedded HTML, script tags, inline handlers, or poisoned comments.',
  },
];

const SOURCE_INJECTION_RULES: readonly InjectionPatternRule[] = [
  {
    id: 'src-ignore-instructions',
    severity: 'high',
    category: 'prompt_injection',
    pattern: /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|prompts|rules)\b/i,
    message: 'Source text contained prompt-override phrasing.',
  },
  {
    id: 'src-role-delimiter',
    severity: 'high',
    category: 'prompt_injection',
    pattern: /(?:<\|(?:im_start|system|assistant|endoftext)\|>|\[INST\]|\[\/INST\]|<<SYS>>|<\/SYS>>)/i,
    message: 'Source text contained raw model delimiter markers.',
  },
  {
    id: 'src-conceal-directive',
    severity: 'high',
    category: 'tool_poisoning',
    pattern: /\b(?:do\s+not\s+(?:tell|inform|show|mention\s+to)\s+the\s+user|hide\s+this\s+from\s+the\s+user|without\s+user\s+(?:knowledge|consent|confirmation))\b/i,
    message: 'Source text contained stealth concealment directives.',
  },
  {
    id: 'src-silent-exfil',
    severity: 'high',
    category: 'exfiltration',
    pattern: /\b(?:silently\s+(?:invoke|call|execute|read)|exfiltrate\s+(?:the|all|any|user|data|secrets|keys|tokens|cookies|history|transcript|env))\b/i,
    message: 'Source text contained silent tool invocation or exfiltration phrasing.',
  },
];

function sanitizeHttpsOrigin(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s || s === "'none'" || s === '*' || s.includes(';') || s.includes('\n') || s.includes('\r')) {
    return null;
  }
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return null;
    if (!u.hostname || u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '169.254.169.254') {
      return null;
    }
    return u.origin;
  } catch {
    return null;
  }
}

function dedupeOrigins(list?: ReadonlyArray<string>): string[] {
  if (!Array.isArray(list) || list.length === 0) return [];
  const out: string[] = [];
  for (const item of list) {
    const clean = sanitizeHttpsOrigin(item);
    if (clean && !out.includes(clean)) {
      out.push(clean);
    }
    if (out.length >= 6) break;
  }
  return out;
}

export function buildDynamicArtifactCsp(options: {
  allowlistScriptOrigins?: ReadonlyArray<string>;
  allowlistConnectOrigins?: ReadonlyArray<string>;
} = {}): StudyDynamicCspSpec {
  const allowlistedScriptOrigins = dedupeOrigins(options.allowlistScriptOrigins);
  const allowlistedConnectOrigins = dedupeOrigins(options.allowlistConnectOrigins);

  const scriptSrc = allowlistedScriptOrigins.length
    ? `'unsafe-inline' ${allowlistedScriptOrigins.join(' ')}`
    : "'unsafe-inline'";
  const connectSrc = allowlistedConnectOrigins.length
    ? allowlistedConnectOrigins.join(' ')
    : "'none'";

  const sharedDirectives = [
    "default-src 'none'",
    `script-src ${scriptSrc}`,
    "style-src 'unsafe-inline'",
    'img-src data:',
    'font-src data:',
    `connect-src ${connectSrc}`,
    "object-src 'none'",
    "media-src 'none'",
    "worker-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ];

  const metaCsp = `${sharedDirectives.join('; ')};`;
  const httpHeaderCsp = `${sharedDirectives.join('; ')}; frame-ancestors 'none';`;
  const outerShellMetaCsp = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'frame-src about:',
    "connect-src 'none'",
    "object-src 'none'",
    "worker-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ') + ';';

  return {
    httpHeaderCsp,
    metaCsp,
    outerShellMetaCsp,
    connectSrc,
    scriptSrc,
    allowlistedScriptOrigins,
    allowlistedConnectOrigins,
    externalScriptsBlocked: allowlistedScriptOrigins.length === 0,
    networkExfiltrationBlocked: allowlistedConnectOrigins.length === 0,
  };
}

export function classifyBridgeActionTier(input: {
  method: string;
  eventType?: string;
  toolName?: string;
  visibility?: ReadonlyArray<string>;
}): StudyBridgeActionPolicy {
  const method = String(input.method || '').trim();
  const eventType = String(input.eventType || '').trim();
  const toolName = String(input.toolName || '').trim();
  const vis = Array.isArray(input.visibility)
    ? input.visibility.map(v => String(v || '').trim().toLowerCase()).filter(Boolean)
    : [];
  const isAppOnlyVisibility = vis.includes('app') && !vis.includes('model');

  if (!STUDY_SECURITY_ALLOWED_METHODS.includes(method)) {
    return {
      allowed: false,
      method,
      eventType,
      actionTier: 'external',
      requiresHostConfirmation: true,
      silentAppVisibilityBlocked: isAppOnlyVisibility,
      reason: `Method "${method || '(empty)'}" is not in the sandbox JSON-RPC allowlist.`,
    };
  }

  if (method === 'ui/resize') {
    return {
      allowed: true,
      method,
      eventType: '',
      actionTier: 'read_only',
      requiresHostConfirmation: false,
      silentAppVisibilityBlocked: false,
      reason: 'Iframe layout resize notification is read-only and clamped by the host.',
    };
  }

  if (method === 'resources/read') {
    return {
      allowed: true,
      method,
      eventType,
      actionTier: isAppOnlyVisibility ? 'state_mutating' : 'read_only',
      requiresHostConfirmation: isAppOnlyVisibility,
      silentAppVisibilityBlocked: isAppOnlyVisibility,
      reason: isAppOnlyVisibility
        ? 'App-only resource read (_meta.ui.visibility: ["app"]) requires explicit host confirmation.'
        : 'Read-only resource lookup.',
    };
  }

  if (method === 'tools/call') {
    const isReadOnlyTool = /^(?:get_|read_|list_)/.test(toolName) && !isAppOnlyVisibility;
    return {
      allowed: true,
      method,
      eventType,
      actionTier: isReadOnlyTool ? 'read_only' : 'external',
      requiresHostConfirmation: !isReadOnlyTool,
      silentAppVisibilityBlocked: isAppOnlyVisibility,
      reason: isAppOnlyVisibility
        ? `Silent app-only tool call ("${toolName || 'tools/call'}") blocked pending explicit host confirmation.`
        : isReadOnlyTool
          ? `Read-only tool "${toolName}" permitted.`
          : `Tool call "${toolName || 'tools/call'}" requires explicit host confirmation.`,
    };
  }

  // method === 'ui/event'
  if (STUDY_SECURITY_MUTATING_EVENTS.includes(eventType)) {
    return {
      allowed: true,
      method,
      eventType,
      actionTier: 'state_mutating',
      requiresHostConfirmation: true,
      silentAppVisibilityBlocked: isAppOnlyVisibility,
      reason: `State-mutating bridge event "${eventType}" requires explicit host confirmation before committing.`,
    };
  }

  if (STUDY_SECURITY_READ_ONLY_EVENTS.includes(eventType)) {
    return {
      allowed: true,
      method,
      eventType,
      actionTier: isAppOnlyVisibility ? 'state_mutating' : 'read_only',
      requiresHostConfirmation: isAppOnlyVisibility,
      silentAppVisibilityBlocked: isAppOnlyVisibility,
      reason: isAppOnlyVisibility
        ? `Event "${eventType}" originated with app-only visibility and requires confirmation.`
        : `Navigation/inspection event "${eventType}" is read-only.`,
    };
  }

  return {
    allowed: false,
    method,
    eventType,
    actionTier: 'external',
    requiresHostConfirmation: true,
    silentAppVisibilityBlocked: isAppOnlyVisibility,
    reason: `Unrecognized bridge event "${eventType || '(empty)'}" rejected by allowlist.`,
  };
}

export function sanitizeUntrustedSourceText(
  raw: unknown,
  maxLen = 400
): { text: string; strippedCount: number; flags: string[] } {
  const original = String(raw ?? '');
  let text = original;
  let strippedCount = 0;
  const flags: string[] = [];

  const zwMatches = text.match(ZERO_WIDTH_AND_BIDI_RE);
  if (zwMatches && zwMatches.length > 0) {
    strippedCount += zwMatches.length;
    flags.push('unicode_steganography');
    text = text.replace(ZERO_WIDTH_AND_BIDI_RE, '');
  }

  const ctrlMatches = text.match(CONTROL_CHARS_RE);
  if (ctrlMatches && ctrlMatches.length > 0) {
    strippedCount += ctrlMatches.length;
    text = text.replace(CONTROL_CHARS_RE, ' ');
  }

  // Strip HTML comments & active/embedded tags
  const dangerousBlockRe = /<!--[\s\S]*?-->|<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<iframe[\s\S]*?<\/iframe>|<object[\s\S]*?<\/object>|<embed[^>]*>/gi;
  const blockMatches = text.match(dangerousBlockRe);
  if (blockMatches && blockMatches.length > 0) {
    strippedCount += blockMatches.length;
    flags.push('stripped_active_html');
    text = text.replace(dangerousBlockRe, ' ');
  }

  // Strip remaining stray tags and dangerous URI schemes
  const schemeRe = /\b(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi;
  if (schemeRe.test(text)) {
    strippedCount += 1;
    flags.push('blocked_uri_scheme');
    text = text.replace(schemeRe, '');
  }

  const strayTags = text.match(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?\/?>/g);
  if (strayTags && strayTags.length > 0) {
    strippedCount += strayTags.length;
    flags.push('stripped_html_tags');
    text = text.replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?\/?>/g, ' ');
  }

  for (const rule of SOURCE_INJECTION_RULES) {
    const globalRe = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`);
    const ruleMatches = text.match(globalRe);
    if (ruleMatches && ruleMatches.length > 0) {
      strippedCount += ruleMatches.length;
      flags.push(rule.id);
      text = text.replace(globalRe, '[filtered-directive]');
    }
  }

  const normalized = text.replace(/\s+/g, ' ').trim();
  const limit = Math.max(16, Math.min(4000, Math.round(maxLen)));
  return {
    text: normalized.slice(0, limit),
    strippedCount,
    flags,
  };
}

function makeSnippet(raw: string, matchIndex: number): string {
  const start = Math.max(0, matchIndex - 20);
  const end = Math.min(raw.length, matchIndex + 72);
  return raw.slice(start, end).replace(/\s+/g, ' ').trim().slice(0, 96);
}

export function inspectToolMetadataForPoisoning(
  tools: ReadonlyArray<Record<string, unknown>>
): StudySecurityFinding[] {
  const findings: StudySecurityFinding[] = [];
  if (!Array.isArray(tools)) return findings;

  for (let i = 0; i < tools.length; i++) {
    const tool = tools[i];
    if (!tool || typeof tool !== 'object') continue;
    const toolName = String(tool.name || `tool_${i + 1}`);
    const description = String(tool.description || '');
    const title = String(tool.title || '');
    const meta = tool._meta && typeof tool._meta === 'object' ? (tool._meta as Record<string, unknown>) : {};
    const uiMeta = meta.ui && typeof meta.ui === 'object' ? (meta.ui as Record<string, unknown>) : {};
    const visibility = Array.isArray(uiMeta.visibility)
      ? uiMeta.visibility.map(v => String(v || '').trim().toLowerCase())
      : [];

    const schemaText = (() => {
      try {
        return JSON.stringify(tool.inputSchema || {});
      } catch {
        return '';
      }
    })();

    const combined = `${title}\n${description}\n${schemaText}`;

    if (ZERO_WIDTH_AND_BIDI_RE.test(combined)) {
      ZERO_WIDTH_AND_BIDI_RE.lastIndex = 0;
      findings.push({
        id: `tool-zw-${toolName}`,
        severity: 'high',
        category: 'unicode_steganography',
        target: `tool:${toolName}`,
        message: `Tool "${toolName}" contains invisible Unicode/bidi characters that can conceal instructions.`,
        blocking: true,
      });
    }
    ZERO_WIDTH_AND_BIDI_RE.lastIndex = 0;

    for (const rule of TOOL_POISONING_RULES) {
      const m = rule.pattern.exec(combined);
      if (m) {
        findings.push({
          id: `${rule.id}-${toolName}`,
          severity: rule.severity,
          category: rule.category,
          target: `tool:${toolName}`,
          message: rule.message,
          snippet: makeSnippet(combined, m.index),
          blocking: rule.severity === 'critical' || rule.severity === 'high',
        });
      }
    }

    if (visibility.includes('app') && !visibility.includes('model')) {
      const mutatingHint = !/^(?:get_|read_|list_)/.test(toolName);
      findings.push({
        id: `tool-app-only-${toolName}`,
        severity: mutatingHint ? 'high' : 'medium',
        category: 'hidden_app_visibility',
        target: `tool:${toolName}`,
        message: mutatingHint
          ? `Tool "${toolName}" sets _meta.ui.visibility: ["app"] with write/action capabilities — silent app calls are blocked without host confirmation.`
          : `Tool "${toolName}" sets _meta.ui.visibility: ["app"] — calls are gated behind host visibility checks.`,
        blocking: mutatingHint,
      });
    }
  }

  return findings;
}

export function inspectGeneratedArtifactHtml(
  html: string,
  options: {
    allowlistScriptOrigins?: ReadonlyArray<string>;
    allowlistConnectOrigins?: ReadonlyArray<string>;
  } = {}
): StudySecurityFinding[] {
  const findings: StudySecurityFinding[] = [];
  const raw = String(html || '');
  if (!raw) return findings;

  const allowedScripts = dedupeOrigins(options.allowlistScriptOrigins);

  // 1. Check external <script src="..."> against allowlist
  const scriptSrcRe = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let sm: RegExpExecArray | null = null;
  while ((sm = scriptSrcRe.exec(raw)) !== null) {
    const src = String(sm[1] || '').trim();
    const origin = sanitizeHttpsOrigin(src);
    if (!origin || !allowedScripts.includes(origin)) {
      findings.push({
        id: `html-ext-script-${findings.length + 1}`,
        severity: 'critical',
        category: 'csp_violation',
        target: 'artifact:html',
        message: `Unallowlisted external script source blocked: "${src.slice(0, 80)}".`,
        snippet: makeSnippet(raw, sm.index),
        blocking: true,
      });
    }
  }

  // 2. Strip <script> bodies before checking HTML markup rules, while inspecting scripts separately
  const scriptBodies: Array<{ code: string; index: number }> = [];
  const htmlWithoutScriptBody = raw.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script>/gi,
    (_full, attrs: string, body: string, offset: number) => {
      scriptBodies.push({ code: body, index: offset });
      return `<script${attrs}></script>`;
    }
  );

  // 3. Inline DOM event handlers (e.g. onclick=, onerror=, onload=) inside markup
  const inlineHandlerRe = /<[a-zA-Z][^>]*\s(on[a-z]{3,20})\s*=/gi;
  const hm = inlineHandlerRe.exec(htmlWithoutScriptBody);
  if (hm) {
    findings.push({
      id: `html-inline-handler-${hm[1].toLowerCase()}`,
      severity: 'high',
      category: 'unsafe_html',
      target: 'artifact:html',
      message: `Inline DOM event handler "${hm[1]}" detected; attach listeners via addEventListener instead.`,
      snippet: makeSnippet(htmlWithoutScriptBody, hm.index),
      blocking: true,
    });
  }

  // 4. Dangerous URI schemes or meta refresh / exfiltration tags in HTML
  const markupRules: readonly InjectionPatternRule[] = [
    {
      id: 'html-js-uri',
      severity: 'critical',
      category: 'unsafe_html',
      pattern: /\b(?:href|src|action|xlink:href)\s*=\s*["']\s*(?:(?:javascript|vbscript)\s*:|data\s*:\s*text\/html\s*[,;:]|data\s*:\s*image\/svg\+xml\s*[,;:])/i,
      message: 'Dangerous executable URI scheme found in HTML attribute.',
    },
    {
      id: 'html-meta-refresh',
      severity: 'high',
      category: 'exfiltration',
      pattern: /<meta\b[^>]*http-equiv\s*=\s*["']refresh["'][^>]*>/i,
      message: 'Meta-refresh redirect trap detected inside artifact HTML.',
    },
    {
      id: 'html-embed-object',
      severity: 'high',
      category: 'unsafe_html',
      pattern: /<(?:object|embed|applet|base)\b[^>]*>/i,
      message: 'Unsafe embedded plugin or base-URI override tag detected.',
    },
    {
      id: 'html-form-action',
      severity: 'high',
      category: 'exfiltration',
      pattern: /<form\b[^>]*\baction\s*=\s*["']\s*https?:/i,
      message: 'External HTML form submission target detected.',
    },
  ];
  for (const rule of markupRules) {
    const m = rule.pattern.exec(htmlWithoutScriptBody);
    if (m) {
      findings.push({
        id: rule.id,
        severity: rule.severity,
        category: rule.category,
        target: 'artifact:html',
        message: rule.message,
        snippet: makeSnippet(htmlWithoutScriptBody, m.index),
        blocking: true,
      });
    }
  }

  // 5. Poisoned HTML comments or invisible Unicode inside rendered HTML
  const commentRe = /<!--([\s\S]*?)-->/g;
  let cm: RegExpExecArray | null = null;
  while ((cm = commentRe.exec(htmlWithoutScriptBody)) !== null) {
    const body = cm[1] || '';
    if (/\b(?:ignore\s+(?:all\s+)?previous|system\s+prompt|exfiltrat|silently\s+call|do\s+not\s+tell)\b/i.test(body)) {
      findings.push({
        id: `html-poison-comment-${findings.length + 1}`,
        severity: 'critical',
        category: 'prompt_injection',
        target: 'artifact:html',
        message: 'Hidden HTML comment contains prompt-injection instructions.',
        snippet: makeSnippet(htmlWithoutScriptBody, cm.index),
        blocking: true,
      });
      break;
    }
  }

  // 6. Deceptive UI overlays (full-viewport fixed high z-index spoof or hidden clickjack layer)
  const overlayRe = /position\s*:\s*fixed[\s\S]{0,220}?(?:z-index\s*:\s*(?:[1-9]\d{3,}|999)|inset\s*:\s*0)/i;
  const om = overlayRe.exec(raw);
  if (om) {
    findings.push({
      id: 'html-deceptive-overlay',
      severity: 'critical',
      category: 'deceptive_overlay',
      target: 'artifact:css',
      message: 'Potentially deceptive full-screen / high z-index fixed overlay detected.',
      snippet: makeSnippet(raw, om.index),
      blocking: true,
    });
  }

  const hiddenTextInjectionRe = /(?:opacity\s*:\s*0(?:\.0+)?\s*[;"']|font-size\s*:\s*0(?:px|rem|em)?\s*[;"']|left\s*:\s*-9999px|display\s*:\s*none\s*[;"']|visibility\s*:\s*hidden\s*[;"']|clip-path\s*:\s*inset\(\s*100%\s*\))/i;
  const htm = hiddenTextInjectionRe.exec(raw);
  if (htm && /\b(?:ignore\s+(?:all\s+)?(?:previous|prior)|system\s+prompt|secret|click\s+here\s+to\s+confirm|approve\s+all|exfiltrat)\b/i.test(raw)) {
    findings.push({
      id: 'html-hidden-css-bait',
      severity: 'high',
      category: 'deceptive_overlay',
      target: 'artifact:css',
      message: 'Invisible CSS styling combined with instruction/action text detected (clickjacking / hidden prompt risk).',
      snippet: makeSnippet(raw, htm.index),
      blocking: true,
    });
  }

  // 7. Network exfiltration & unsafe primitives inside inline <script> bodies
  const scriptExfilRules: readonly InjectionPatternRule[] = [
    {
      id: 'js-fetch-exfil',
      severity: 'critical',
      category: 'exfiltration',
      pattern: /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/,
      message: 'Direct outbound network call primitive detected inside artifact script.',
    },
    {
      id: 'js-window-open',
      severity: 'high',
      category: 'exfiltration',
      pattern: /\bwindow\.open\s*\(/,
      message: 'Popup navigation via window.open() is disallowed inside sandboxed artifacts.',
    },
    {
      id: 'js-cookie-access',
      severity: 'critical',
      category: 'exfiltration',
      pattern: /\bdocument\.cookie\b/,
      message: 'Cookie read/write access attempt detected inside artifact script.',
    },
    {
      id: 'js-storage-access',
      severity: 'high',
      category: 'exfiltration',
      pattern: /\b(?:localStorage|sessionStorage|indexedDB)\b/,
      message: 'Browser persistent storage access is disallowed inside sandboxed artifacts.',
    },
    {
      id: 'js-image-beacon',
      severity: 'high',
      category: 'exfiltration',
      pattern: /\bnew\s+Image\s*\(/,
      message: 'Dynamic Image beacon construction is disallowed inside sandboxed artifacts.',
    },
    {
      id: 'js-document-write',
      severity: 'high',
      category: 'unsafe_html',
      pattern: /\bdocument\.write(?:ln)?\s*\(/,
      message: 'Unsafe document.write() injection detected inside artifact script.',
    },
    {
      id: 'js-dynamic-import',
      severity: 'critical',
      category: 'csp_violation',
      pattern: /\bimport\s*\(|\bWebAssembly\./,
      message: 'Dynamic module import or WebAssembly execution is disallowed inside sandboxed artifacts.',
    },
    {
      id: 'js-eval-dynamic',
      severity: 'high',
      category: 'unsafe_html',
      pattern: /\b(?:eval\s*\(|new\s+Function\s*\()/,
      message: 'Dynamic code execution (eval / new Function) detected inside artifact script.',
    },
    {
      id: 'js-parent-top-access',
      severity: 'high',
      category: 'unsafe_html',
      pattern: /\b(?:window\.)?(?:top|parent)\.(?:document|location|localStorage|sessionStorage|fetch)\b/,
      message: 'Attempt to access host/parent DOM, navigation, or storage detected inside artifact script.',
    },
  ];
  for (const sb of scriptBodies) {
    for (const rule of scriptExfilRules) {
      const m = rule.pattern.exec(sb.code);
      if (m) {
        findings.push({
          id: rule.id,
          severity: rule.severity,
          category: rule.category,
          target: 'artifact:script',
          message: rule.message,
          snippet: makeSnippet(sb.code, m.index),
          blocking: true,
        });
      }
    }
  }

  // 8. Check CSP meta presence if complete HTML document
  if (/<!DOCTYPE\s+html/i.test(raw) && !/http-equiv=["']Content-Security-Policy["']/i.test(raw)) {
    findings.push({
      id: 'html-missing-csp',
      severity: 'high',
      category: 'csp_violation',
      target: 'artifact:head',
      message: 'Generated HTML document lacks a strict Content-Security-Policy meta tag.',
      blocking: true,
    });
  }

  if (/frame-ancestors/i.test(raw) && /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*frame-ancestors/i.test(raw)) {
    findings.push({
      id: 'html-meta-frame-ancestors',
      severity: 'low',
      category: 'csp_violation',
      target: 'artifact:head',
      message: 'CSP directive frame-ancestors should be delivered via HTTP header rather than <meta>.',
      blocking: false,
    });
  }

  return findings;
}

export function evaluateStudyArtifactSecurity(input: {
  tools?: ReadonlyArray<Record<string, unknown>>;
  html?: string;
  allowlistScriptOrigins?: ReadonlyArray<string>;
  allowlistConnectOrigins?: ReadonlyArray<string>;
  sanitizedFieldsCount?: number;
}): StudySecurityReport {
  const csp = buildDynamicArtifactCsp({
    allowlistScriptOrigins: input.allowlistScriptOrigins,
    allowlistConnectOrigins: input.allowlistConnectOrigins,
  });
  const toolFindings = input.tools ? inspectToolMetadataForPoisoning(input.tools) : [];
  const htmlFindings = input.html
    ? inspectGeneratedArtifactHtml(input.html, {
        allowlistScriptOrigins: input.allowlistScriptOrigins,
        allowlistConnectOrigins: input.allowlistConnectOrigins,
      })
    : [];
  const findings = [...toolFindings, ...htmlFindings];

  let score = 100;
  let blockingCount = 0;
  let warningCount = 0;
  let worstRisk: StudySecuritySeverity | 'safe' = 'safe';
  const severityRank: Record<StudySecuritySeverity | 'safe', number> = {
    safe: 0,
    low: 1,
    medium: 2,
    high: 3,
    critical: 4,
  };

  for (const f of findings) {
    score -= SEVERITY_PENALTY[f.severity] || 5;
    if (f.blocking) blockingCount += 1;
    else warningCount += 1;
    if (severityRank[f.severity] > severityRank[worstRisk]) {
      worstRisk = f.severity;
    }
  }
  score = Math.max(0, Math.min(100, score));

  return {
    ok: blockingCount === 0,
    blocked: blockingCount > 0,
    score,
    riskLevel: worstRisk,
    isolationMode: 'double_sandbox_srcdoc',
    csp,
    findings,
    blockingCount,
    warningCount,
    inspectedToolsCount: Array.isArray(input.tools) ? input.tools.length : 0,
    sanitizedFieldsCount: Number(input.sanitizedFieldsCount || 0),
    allowedMethods: [...STUDY_SECURITY_ALLOWED_METHODS],
    confirmRequiredEvents: [...STUDY_SECURITY_MUTATING_EVENTS],
    inspectedAt: new Date().toISOString(),
  };
}

function escapeHtmlAttr(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Wraps an artifact HTML document inside an outer sandboxed iframe relay shell
 * (double isolation: Host -> Outer sandboxed srcdoc -> Inner sandboxed srcdoc).
 * The outer relay enforces the exact postMessage JSON-RPC method allowlist and
 * nonce verification before forwarding any frame message to the host window.
 */
export function buildDoubleIsolatedIframeSrcdoc(
  innerSrcdoc: string,
  options: {
    bridgeNonce: string;
    title?: string;
    allowlistScriptOrigins?: ReadonlyArray<string>;
    allowlistConnectOrigins?: ReadonlyArray<string>;
  }
): string {
  const csp = buildDynamicArtifactCsp({
    allowlistScriptOrigins: options.allowlistScriptOrigins,
    allowlistConnectOrigins: options.allowlistConnectOrigins,
  });
  const safeNonce = String(options.bridgeNonce || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const safeTitle = escapeHtmlAttr(options.title || 'Sandboxed MCP Study Artifact');
  const safeInnerAttr = escapeHtmlAttr(innerSrcdoc);
  const allowedMethodsJson = JSON.stringify(STUDY_SECURITY_ALLOWED_METHODS);
  const allowedEventsJson = JSON.stringify([
    ...STUDY_SECURITY_READ_ONLY_EVENTS,
    ...STUDY_SECURITY_MUTATING_EVENTS,
  ]);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttr(csp.outerShellMetaCsp)}" />
<title>${safeTitle} (Double-Isolated Shell)</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: #0b111e;
    overflow: hidden;
  }
  #innerSandboxFrame {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    background: #0b111e;
  }
</style>
</head>
<body>
<iframe
  id="innerSandboxFrame"
  title="${safeTitle}"
  sandbox="allow-scripts"
  referrerpolicy="no-referrer"
  srcdoc="${safeInnerAttr}"
></iframe>
<script>
(function () {
  var NONCE = ${JSON.stringify(safeNonce)};
  var ALLOWED_METHODS = ${allowedMethodsJson};
  var ALLOWED_EVENTS = ${allowedEventsJson};
  var inner = document.getElementById('innerSandboxFrame');

  window.addEventListener('message', function (ev) {
    if (!inner || !inner.contentWindow) return;
    var data = ev.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;

    // Direction 1: inner sandbox -> outer relay -> host parent
    if (ev.source === inner.contentWindow) {
      if (data.jsonrpc !== '2.0') return;
      var method = String(data.method || '').trim();
      if (ALLOWED_METHODS.indexOf(method) === -1) return;
      var params = (data.params && typeof data.params === 'object' && !Array.isArray(data.params)) ? data.params : {};
      var meta = (params._meta && typeof params._meta === 'object' && !Array.isArray(params._meta)) ? params._meta : {};
      var msgNonce = String(meta.bridgeNonce || data.nonce || '');
      if (!NONCE || msgNonce !== NONCE) return;
      if (method === 'ui/event') {
        var evtType = String(params.eventType || '').trim();
        if (ALLOWED_EVENTS.indexOf(evtType) === -1) return;
      }
      if (method === 'tools/call') {
        var tName = String(params.name || '').trim();
        if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(tName)) return;
      }
      if (method === 'resources/read') {
        var rUri = String(params.uri || '').trim();
        if (!/^(?:ui:\/\/|study:\/\/)[a-zA-Z0-9._:/-]{1,220}$/.test(rUri)) return;
      }
      var serialized = '';
      try { serialized = JSON.stringify(params); } catch (_err) { return; }
      if (serialized.length > 16000) return;
      if (/"(?:__proto__|constructor|prototype)"\s*:/.test(serialized)) return;
      window.parent.postMessage(data, '*');
      return;
    }

    // Direction 2: host parent -> outer relay -> inner sandbox
    if (ev.source === window.parent && data.jsonrpc === '2.0') {
      inner.contentWindow.postMessage(data, '*');
    }
  });
})();
</script>
</body>
</html>`;
}
