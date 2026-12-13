/**
 * Pure headless web runner utilities, strict SSRF validator, HTML-to-Markdown
 * & interactive DOM locator extractor, [W#] citations, and structured Execution Trace.
 */

import { mergeToolSources } from './project-core.mjs';

export const WEB_INTERACTIVE_TOOLS = new Set(['web_interactive_step']);
export const WEB_RUNNER_TOOL_NAMES = new Set(['web_browse_extract', 'web_interactive_step']);
export const TRACE_STEP_KINDS = new Set(['kb', 'workspace', 'browser', 'mcp', 'sandbox']);

export function isWebRunnerTool(name = '') {
  return WEB_RUNNER_TOOL_NAMES.has(String(name || '').trim());
}

export function isWebInteractiveTool(name = '') {
  return WEB_INTERACTIVE_TOOLS.has(String(name || '').trim());
}

// ---------------------------------------------------------------------------
// Strict Public Web URL / SSRF Guard
// ---------------------------------------------------------------------------

function isPrivateOrBlockedHostname(rawHost = '', { allowLoopbackForTest = false } = {}) {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return 'Empty host is not allowed.';

  if (allowLoopbackForTest && (host === 'localhost' || host === '127.0.0.1' || host === '::1')) {
    return '';
  }

  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host.endsWith('.arpa')
  ) {
    return `Blocked local/internal hostname: ${host}`;
  }

  // Reject single-label non-public hostnames (or integer/hex/octal obfuscated hosts not normalized)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return `Blocked numeric/obfuscated host: ${host}`;
  }

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number);
    if (octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
      return `Invalid IPv4 address: ${host}`;
    }
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return `Blocked private/loopback IPv4: ${host}`;
    if (a === 169 && b === 254) return `Blocked link-local/metadata IPv4: ${host}`;
    if (a === 172 && b >= 16 && b <= 31) return `Blocked private IPv4 (172.16/12): ${host}`;
    if (a === 192 && b === 168) return `Blocked private IPv4 (192.168/16): ${host}`;
    if (a === 100 && b >= 64 && b <= 127) return `Blocked carrier-grade NAT IPv4: ${host}`;
    if (a >= 224) return `Blocked multicast/reserved IPv4: ${host}`;
    return '';
  }

  // IPv6 ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8), mapped IPv4
  if (host.includes(':')) {
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice(7);
      if (mapped.includes('.')) {
        return isPrivateOrBlockedHostname(mapped, { allowLoopbackForTest });
      }
      return `Blocked IPv4-mapped IPv6 address: ${host}`;
    }
    if (/^(?:fc|fd|fe[89ab]|ff)[0-9a-f]{0,2}:/i.test(host) || /^::0*$/i.test(host)) {
      return `Blocked non-public IPv6 address: ${host}`;
    }
    if (!allowLoopbackForTest && /^::1$/i.test(host)) {
      return `Blocked IPv6 loopback: ${host}`;
    }
  }

  if (!host.includes('.')) {
    return `Non-FQDN host is blocked: ${host}`;
  }
  return '';
}

export function validatePublicWebUrl(rawUrl = '', { allowLoopbackForTest = false } = {}) {
  const s = String(rawUrl || '').trim();
  if (!s) return { ok: false, error: 'URL is required.' };
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return { ok: false, error: 'Malformed URL.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded credentials inside URLs are blocked.' };
  }
  const proto = parsed.protocol.toLowerCase();
  if (proto !== 'https:' && proto !== 'http:') {
    return { ok: false, error: `Unsupported URL protocol "${proto}". Only http/https allowed.` };
  }
  const hostErr = isPrivateOrBlockedHostname(parsed.hostname, { allowLoopbackForTest });
  if (hostErr) {
    return { ok: false, error: hostErr };
  }
  return {
    ok: true,
    url: parsed.toString(),
    origin: parsed.origin,
    hostname: parsed.hostname,
  };
}

// ---------------------------------------------------------------------------
// Readable HTML-to-Markdown + Interactive DOM Target Extractor
// ---------------------------------------------------------------------------

function decodeBasicHtmlEntities(str = '') {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n) || 32))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(Number.parseInt(h, 16) || 32));
}

function stripTags(html = '') {
  return decodeBasicHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTagAttributes(attrRaw = '') {
  const attrs = {};
  const re = /([a-zA-Z0-9_:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrRaw)) !== null) {
    const key = String(m[1] || '').toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeBasicHtmlEntities(val);
  }
  return attrs;
}

export function extractReadableHtmlDocument(rawHtml = '', baseUrl = '', maxChars = 12000) {
  const html = String(rawHtml || '');
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]).slice(0, 220) : '';

  // Remove non-content tags
  let bodyHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<template[\s\S]*?<\/template>/gi, ' ');

  const mainMatch = bodyHtml.match(/<(?:main|article)[^>]*>([\s\S]*?)<\/(?:main|article)>/i);
  const focusHtml = mainMatch ? mainMatch[1] : bodyHtml;

  const headings = [];
  for (const hm of focusHtml.matchAll(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const t = stripTags(hm[2]);
    if (t) headings.push({ level: Number(hm[1]), text: t.slice(0, 180) });
    if (headings.length >= 25) break;
  }

  const links = [];
  const seenLinks = new Set();
  for (const lm of focusHtml.matchAll(/<a\s+([^>]*?)>([\s\S]*?)<\/a>/gi)) {
    const attrs = parseTagAttributes(lm[1]);
    const href = String(attrs.href || '').trim();
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) continue;
    let absUrl = href;
    try {
      absUrl = baseUrl ? new URL(href, baseUrl).toString() : href;
    } catch {}
    const label = stripTags(lm[2]) || absUrl;
    if (seenLinks.has(absUrl)) continue;
    seenLinks.add(absUrl);
    links.push({ url: absUrl.slice(0, 320), text: label.slice(0, 140) });
    if (links.length >= 24) break;
  }

  const interactiveElements = [];
  for (const elMatch of bodyHtml.matchAll(/<(button|input|select|textarea)\b([^>]*?)(?:>([\s\S]*?)<\/\1>|\/?>)/gi)) {
    const tag = elMatch[1].toLowerCase();
    const attrs = parseTagAttributes(elMatch[2] || '');
    const innerText = elMatch[3] ? stripTags(elMatch[3]) : '';
    const selector = attrs.id
      ? `#${attrs.id}`
      : attrs.name
        ? `${tag}[name="${attrs.name}"]`
        : attrs['aria-label']
          ? `${tag}[aria-label="${attrs['aria-label']}"]`
          : tag;
    interactiveElements.push({
      tag,
      type: attrs.type || (tag === 'button' ? 'button' : tag),
      selector: selector.slice(0, 120),
      label: (innerText || attrs['aria-label'] || attrs.placeholder || attrs.value || attrs.name || tag).slice(0, 100),
    });
    if (interactiveElements.length >= 24) break;
  }

  // Convert structural tags to Markdown lines before stripping remaining tags
  const mdText = focusHtml
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_, t) => `\n# ${stripTags(t)}\n`)
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, t) => `\n## ${stripTags(t)}\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, t) => `\n### ${stripTags(t)}\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, t) => `\n- ${stripTags(t)}`)
    .replace(/<(?:tr|p|div|section|br|hr)[^>]*>/gi, '\n')
    .replace(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi, (_, t) => ` | ${stripTags(t)}`)
    .replace(/<[^>]+>/g, ' ');

  const cleanedLines = decodeBasicHtmlEntities(mdText)
    .split('\n')
    .map(ln => ln.replace(/\s+/g, ' ').trim())
    .filter(ln => ln.length > 0 && ln !== '|');

  const textMarkdown = cleanedLines.join('\n').slice(0, Math.max(400, Number(maxChars) || 12000));

  return {
    title,
    textMarkdown,
    headings,
    links,
    interactiveElements,
  };
}

// ---------------------------------------------------------------------------
// Gemini Function Declarations, [W#] Citations & HITL Browser Approval
// ---------------------------------------------------------------------------

const WEB_RUNNER_TOOL_DEFS = [
  {
    name: 'web_browse_extract',
    accessLevel: 'read',
    description: 'Read-only navigation and text extraction from a public https/http website (notices, exam notifications, RBI circulars, blogs without an API/MCP). Returns [W#] source + interactive element selectors.',
    parameters: {
      type: 'OBJECT',
      properties: {
        url: { type: 'STRING', description: 'Public https:// or http:// URL to open and extract.' },
        selector: { type: 'STRING', description: 'Optional CSS selector to scope extraction.' },
        maxChars: { type: 'INTEGER', description: 'Maximum extracted characters (800-12000).' },
      },
      required: ['url'],
    },
  },
  {
    name: 'web_interactive_step',
    accessLevel: 'write',
    description: '[HITL GATED — requires user approval] Perform a single interactive browser step (click, fill, select, submit) on a public web page using a selector.',
    parameters: {
      type: 'OBJECT',
      properties: {
        url: { type: 'STRING', description: 'Public URL of the web page.' },
        action: { type: 'STRING', enum: ['click', 'fill', 'select', 'submit'], description: 'Browser interaction type.' },
        selector: { type: 'STRING', description: 'Target CSS selector from web_browse_extract.' },
        value: { type: 'STRING', description: 'Input or option value (for fill/select).' },
        submitConfirm: { type: 'BOOLEAN', description: 'Must be true when submitting a form.' },
      },
      required: ['url', 'action', 'selector'],
    },
  },
];

export function getWebRunnerToolDeclarations({ includeInteractive = true } = {}) {
  return WEB_RUNNER_TOOL_DEFS
    .filter(d => includeInteractive || d.accessLevel !== 'write')
    .map(({ name, description, parameters }) => ({ name, description, parameters }));
}

export function getWebRunnerToolSchema(toolName = '') {
  const def = WEB_RUNNER_TOOL_DEFS.find(d => d.name === String(toolName || '').trim());
  if (!def) return { type: 'object', properties: {} };
  const props = {};
  for (const [k, v] of Object.entries(def.parameters.properties || {})) {
    props[k] = {
      type: String(v.type || 'STRING').toLowerCase(),
      ...(v.description ? { description: v.description } : {}),
      ...(Array.isArray(v.enum) ? { enum: v.enum } : {}),
    };
  }
  return {
    type: 'object',
    properties: props,
    required: Array.isArray(def.parameters.required) ? [...def.parameters.required] : [],
  };
}

export function buildWebInteractiveApprovalRequest({
  approvalId = '',
  callId = '',
  args = {},
  modelNodeId = '',
  jobId = '',
  runtime = 'express',
  previewImage = '',
} = {}) {
  const url = String(args?.url || '').slice(0, 300);
  const action = String(args?.action || 'click');
  const selector = String(args?.selector || '').slice(0, 140);
  const detail = `${action.toUpperCase()} "${selector}" on ${url || 'page'}`;
  const cleanPreview =
    typeof previewImage === 'string' && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]{16,420000}$/.test(previewImage.trim())
      ? previewImage.trim()
      : '';

  return {
    kind: 'mcp_write_approval',
    approvalCategory: 'browser',
    question: `Approve live browser interaction (${action})?`,
    detail,
    options: ['Approve & Run', 'Deny'],
    modelNodeId: String(modelNodeId || ''),
    resolvedAnswer: '',
    pendingToolAction: {
      approvalId: String(approvalId || `appr-web-${Date.now().toString(36)}`).slice(0, 80),
      callId: String(callId || `tc-web-${Date.now().toString(36)}`).slice(0, 80),
      category: 'browser',
      url,
      serverId: 'web-browser-runner',
      serverName: 'Headless Browser Runner',
      toolName: 'web_interactive_step',
      rawToolName: 'web_interactive_step',
      args: args && typeof args === 'object' && !Array.isArray(args) ? { ...args } : {},
      inputSchema: getWebRunnerToolSchema('web_interactive_step'),
      summary: `Browser → ${detail}`.slice(0, 320),
      ...(cleanPreview ? { previewImage: cleanPreview } : {}),
      jobId: String(jobId || '').slice(0, 64),
      runtime: String(runtime || 'express').slice(0, 24),
    },
  };
}

export function nextWebCiteKey(existingSources = []) {
  let maxNum = 0;
  for (const s of Array.isArray(existingSources) ? existingSources : []) {
    const m = String(s?.citeKey || '').match(/^W(\d+)$/i);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `W${maxNum + 1}`;
}

export function formatWebCitationSource({
  url = '',
  title = '',
  text = '',
  runner = 'playwright',
  existingSources = [],
} = {}) {
  const cleanText = String(text || '').trim().slice(0, 12000);
  if (!cleanText) {
    return {
      citeKey: '',
      addedSources: [],
      allSources: Array.isArray(existingSources) ? existingSources : [],
    };
  }
  const desiredCiteKey = nextWebCiteKey(existingSources);
  const sourceId = `web-${String(url || title || desiredCiteKey).slice(0, 80)}-${cleanText.length}`;
  const merged = mergeToolSources(existingSources, [
    {
      citeKey: desiredCiteKey,
      id: sourceId,
      title: String(title || url || 'Web Snapshot').slice(0, 160),
      category: runner === 'http-fallback' ? 'Web · Fetch' : 'Web · Browser',
      url: String(url || ''),
      relPath: '',
      text: cleanText,
    },
  ]);
  const assigned = merged.addedSources[0] || merged.allSources.find(s => s.id === sourceId) || null;
  return {
    citeKey: assigned?.citeKey || desiredCiteKey,
    addedSources: merged.addedSources,
    allSources: merged.allSources,
  };
}

// ---------------------------------------------------------------------------
// Structured Execution Trace Normalization (KB / Workspace / Browser / MCP)
// ---------------------------------------------------------------------------

export function classifyToolTraceKind(toolName = '') {
  const name = String(toolName || '').trim();
  if (name.startsWith('ws_')) return 'workspace';
  if (name.startsWith('web_')) return 'browser';
  if (name.startsWith('wasm_')) return 'sandbox';
  if (name.startsWith('mcp__')) return 'mcp';
  return 'kb';
}

export function normalizeTraceStep(raw = {}) {
  const kind = TRACE_STEP_KINDS.has(String(raw?.kind || '').toLowerCase())
    ? String(raw.kind).toLowerCase()
    : classifyToolTraceKind(raw?.toolName || raw?.name || '');
  return {
    id: String(raw?.id || `tr-${Date.now().toString(36)}`).slice(0, 80),
    kind,
    toolName: String(raw?.toolName || raw?.name || 'step').slice(0, 64),
    slot: String(raw?.slot || '').slice(0, 24),
    status: ['running', 'waiting_approval', 'done', 'error', 'denied'].includes(String(raw?.status || ''))
      ? String(raw.status)
      : 'done',
    summary: String(raw?.summary || raw?.layerLabel || '').slice(0, 260),
    durationMs: Number.isFinite(Number(raw?.durationMs)) ? Math.max(0, Math.round(Number(raw.durationMs))) : 0,
    citeKeys: Array.isArray(raw?.citeKeys)
      ? raw.citeKeys.map(k => String(k || '').trim()).filter(Boolean).slice(0, 6)
      : Array.isArray(raw?.addedCiteKeys)
        ? raw.addedCiteKeys.map(k => String(k || '').trim()).filter(Boolean).slice(0, 6)
        : [],
    ts: String(raw?.ts || new Date().toISOString()),
  };
}

export function appendTraceStep(existingList = [], nextRaw = {}, maxEntries = 40) {
  const list = Array.isArray(existingList) ? existingList.map(normalizeTraceStep) : [];
  const next = normalizeTraceStep(nextRaw);
  const idx = list.findIndex(item => item.id === next.id);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...next };
  } else {
    list.push(next);
  }
  return list.slice(-Math.max(5, Number(maxEntries) || 40));
}
