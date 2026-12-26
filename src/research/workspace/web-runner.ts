/**
 * Pure headless web runner utilities, strict SSRF validator, HTML-to-Markdown
 * & interactive DOM locator extractor, [W#] citations, and structured Execution Trace.
 */

import { mergeToolSources } from '../studio/project-helpers.js';
import { extractLayoutAwareHtmlDocument } from '../mcp/web-search-layout.js';

export const WEB_INTERACTIVE_TOOLS: Set<string> = new Set(['web_interactive_step', 'browser_request_credential_fill']);
export const WEB_CREDENTIAL_TOOLS: Set<string> = new Set(['browser_request_credential_fill']);
export const WEB_RUNNER_TOOL_NAMES: Set<string> = new Set(['web_browse_extract', 'web_interactive_step', 'browser_request_credential_fill']);
export const TRACE_STEP_KINDS: Set<string> = new Set(['kb', 'workspace', 'browser', 'mcp', 'sandbox']);

export interface PublicWebUrlValidation {
  ok: boolean;
  error?: string;
  url?: string;
  origin?: string;
  hostname?: string;
}

export interface AxInteractiveElement {
  somId: number;
  backendNodeId: number;
  frameId: string;
  role: string;
  tag: string;
  type: string;
  label: string;
  valuePreview?: string;
  selector: string;
}

export function isWebRunnerTool(name = ''): boolean {
  return WEB_RUNNER_TOOL_NAMES.has(String(name || '').trim());
}

export function isWebInteractiveTool(name = ''): boolean {
  return WEB_INTERACTIVE_TOOLS.has(String(name || '').trim());
}

export function isWebCredentialTool(name = ''): boolean {
  return WEB_CREDENTIAL_TOOLS.has(String(name || '').trim());
}

function isPrivateOrBlockedHostname(rawHost = '', { allowLoopbackForTest = false } = {}): string {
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
    if (a === 198 && (b === 18 || b === 19)) return `Blocked benchmark/reserved IPv4 (198.18/15): ${host}`;
    if (a >= 224) return `Blocked multicast/reserved IPv4: ${host}`;
    return '';
  }

  if (host.includes(':')) {
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice(7);
      if (mapped.includes('.')) {
        return isPrivateOrBlockedHostname(mapped, { allowLoopbackForTest });
      }
      return `Blocked IPv4-mapped IPv6 address: ${host}`;
    }
    if (/^(?:fc|fd|fe[89ab]|ff)[0-9a-f]{0,2}:/i.test(host) || /^64:ff9b::/i.test(host) || /^::0*$/i.test(host)) {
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

export function validatePublicWebUrl(rawUrl = '', { allowLoopbackForTest = false } = {}): PublicWebUrlValidation {
  const s = String(rawUrl || '').trim();
  if (!s) return { ok: false, error: 'URL is required.' };
  let parsed: URL;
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

function decodeBasicHtmlEntities(raw = ''): string {
  return String(raw || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&colon;/gi, ':')
    .replace(/&(tab|newline);/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_m, n) => {
      const cp = Number(n);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveLinkUrl(rawHref = '', baseUrl = ''): string {
  const href = decodeBasicHtmlEntities(rawHref);
  const compact = href.replace(/[\x00-\x20]+/g, '');
  if (!href || /^(?:javascript|vbscript|data):/i.test(compact)) return '';
  try {
    return baseUrl ? new URL(href, baseUrl).toString() : new URL(href).toString();
  } catch {
    return href;
  }
}

function parseHtmlTagAttrs(rawAttrs = ''): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawAttrs)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeBasicHtmlEntities(val);
  }
  return attrs;
}

function escapeCssAttrValue(raw = ''): string {
  return String(raw || '').replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildHtmlElementSelector(tag: string, attrs: Record<string, string>): string {
  const id = String(attrs.id || '').trim();
  if (/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(id)) return `#${id}`;
  const name = String(attrs.name || '').trim();
  if (name) return `${tag}[name="${escapeCssAttrValue(name)}"]`;
  if (tag === 'a' && attrs.href) return `a[href="${escapeCssAttrValue(attrs.href)}"]`;
  if (attrs.type) return `${tag}[type="${escapeCssAttrValue(attrs.type.toLowerCase())}"]`;
  return tag;
}

export interface ReadableHtmlLink {
  text: string;
  href: string;
  url: string;
}

export interface ReadableHtmlInteractiveElement {
  tag: string;
  label: string;
  selector: string;
  name?: string;
  type?: string;
  href?: string;
  url?: string;
}

function extractHtmlInteractiveControls(
  rawHtml = '',
  baseUrl = '',
  maxElements = 48
): ReadableHtmlInteractiveElement[] {
  const cleanHtml = String(rawHtml || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const out: ReadableHtmlInteractiveElement[] = [];
  const seenSelectors = new Set<string>();
  const controlRe = /<(input|button|select|textarea|a)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/gi;
  let m: RegExpExecArray | null;

  while ((m = controlRe.exec(cleanHtml)) !== null && out.length < maxElements) {
    const tag = m[1].toLowerCase();
    const attrs = parseHtmlTagAttrs(m[2] || '');
    const innerText = decodeBasicHtmlEntities(String(m[3] || '').replace(/<[^>]+>/g, ' '));
    const type = String(attrs.type || (tag === 'a' ? 'link' : tag)).toLowerCase();

    if (tag === 'input' && type === 'hidden') continue;
    let url = '';
    if (tag === 'a') {
      url = resolveLinkUrl(attrs.href || '', baseUrl);
      if (!url) continue;
    }

    const selector = buildHtmlElementSelector(tag, attrs);
    if (seenSelectors.has(selector)) continue;
    seenSelectors.add(selector);

    const isPassword = type === 'password';
    const label = (
      attrs['aria-label'] ||
      innerText ||
      attrs.placeholder ||
      attrs.title ||
      attrs.name ||
      (isPassword ? 'Password input' : tag)
    ).slice(0, 120);

    out.push({
      tag,
      label,
      selector,
      ...(attrs.name ? { name: attrs.name } : {}),
      ...(type ? { type } : {}),
      ...(tag === 'a' && attrs.href ? { href: attrs.href, url } : {}),
    });
  }

  return out;
}

export function extractReadableHtmlDocument(rawHtml = '', baseUrl = '', maxChars = 12000) {
  const layout = extractLayoutAwareHtmlDocument(rawHtml, baseUrl, maxChars);
  const links: ReadableHtmlLink[] = (Array.isArray(layout.links) ? layout.links : [])
    .map(l => {
      const href = String(l?.href || '').trim();
      const url = resolveLinkUrl(href, baseUrl);
      if (!url) return null;
      return {
        text: String(l?.text || '').trim(),
        href: href || url,
        url,
      };
    })
    .filter((l): l is ReadableHtmlLink => Boolean(l));

  const interactiveElements = extractHtmlInteractiveControls(rawHtml, baseUrl, 48);

  return {
    title: layout.title,
    textMarkdown: layout.textMarkdown,
    headings: layout.headings,
    links,
    interactiveElements,
    tables: layout.tables,
    layoutGraph: layout.layoutGraph,
    layoutGraphSummary: layout.layoutGraphSummary,
    colpaliPatches: layout.colpaliPatches,
    pageCount: layout.pageCount,
    ...(layout.publishedDate ? { publishedDate: layout.publishedDate } : {}),
  };
}

export const INTERACTIVE_AX_ROLES: Set<string> = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'slider',
  'spinbutton',
]);

function readAxProperty(node: Record<string, any> = {}, propName = ''): any {
  for (const prop of Array.isArray(node?.properties) ? node.properties : []) {
    if (prop?.name === propName) return prop?.value?.value;
  }
  return undefined;
}

export function extractAxTreeInteractiveElements(
  axNodes: any[] = [],
  { maxElements = 48 }: { maxElements?: number } = {}
): { elements: AxInteractiveElement[]; bySomId: Map<number, AxInteractiveElement> } {
  const elements: AxInteractiveElement[] = [];
  const bySomId = new Map<number, AxInteractiveElement>();
  const seenBackendIds = new Set<number>();
  const cap = Math.max(4, Math.min(120, Number(maxElements) || 48));

  for (const node of Array.isArray(axNodes) ? axNodes : []) {
    if (elements.length >= cap) break;
    if (!node || node.ignored) continue;
    const role = String(node?.role?.value || '').trim().toLowerCase();
    if (!INTERACTIVE_AX_ROLES.has(role)) continue;
    if (readAxProperty(node, 'disabled') === true || readAxProperty(node, 'hidden') === true) continue;

    const backendNodeId = Number(node.backendDOMNodeId || 0);
    if (!Number.isInteger(backendNodeId) || backendNodeId <= 0) continue;
    if (seenBackendIds.has(backendNodeId)) continue;
    seenBackendIds.add(backendNodeId);

    const rawName = String(node?.name?.value || '').trim().replace(/\s+/g, ' ');
    const rawValue = String(node?.value?.value || '').trim().replace(/\s+/g, ' ');
    const somId = elements.length + 1;
    const isPassword = Boolean(readAxProperty(node, 'protected'));
    const safeLabel = (rawName || (isPassword ? 'Password input' : role)).slice(0, 120);
    const entry: AxInteractiveElement = {
      somId,
      backendNodeId,
      frameId: String(node.frameId || ''),
      role,
      tag: role,
      type: isPassword ? 'password' : role,
      label: safeLabel,
      ...(rawValue && !isPassword ? { valuePreview: rawValue.slice(0, 60) } : {}),
      selector: `[data-aikb-som="${somId}"]`,
    };
    elements.push(entry);
    bySomId.set(somId, entry);
  }

  return { elements, bySomId };
}

export function computeQuadCenterPoint(quad: number[] = []): { x: number; y: number; width: number; height: number } | null {
  if (!Array.isArray(quad) || quad.length < 8) return null;
  const xs = [Number(quad[0]), Number(quad[2]), Number(quad[4]), Number(quad[6])];
  const ys = [Number(quad[1]), Number(quad[3]), Number(quad[5]), Number(quad[7])];
  if (xs.some(n => !Number.isFinite(n)) || ys.some(n => !Number.isFinite(n))) return null;
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  if (width <= 0 || height <= 0) return null;
  return {
    x: Math.round((minX + maxX) / 2),
    y: Math.round((minY + maxY) / 2),
    width: Math.round(width),
    height: Math.round(height),
  };
}

const CDP_KEY_DESCRIPTORS: Record<string, { key: string; code: string; windowsVirtualKeyCode: number; text?: string }> = {
  enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  esc: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
  space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  end: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
};

export function resolveKeyDescriptor(rawKey = '') {
  const trimmed = String(rawKey || '').trim();
  if (!trimmed && rawKey !== ' ') return null;
  const lower = trimmed.toLowerCase();
  if (CDP_KEY_DESCRIPTORS[lower]) {
    return { ...CDP_KEY_DESCRIPTORS[lower] };
  }
  if (trimmed.length === 1) {
    const code = trimmed.toUpperCase().charCodeAt(0);
    return {
      key: trimmed,
      code: /^[a-z]$/i.test(trimmed) ? `Key${trimmed.toUpperCase()}` : (/^\d$/.test(trimmed) ? `Digit${trimmed}` : ''),
      windowsVirtualKeyCode: code,
      text: trimmed,
    };
  }
  return {
    key: trimmed.slice(0, 32),
    code: trimmed.slice(0, 32),
    windowsVirtualKeyCode: 0,
  };
}

export function resolveInteractiveTargetSpec(args: Record<string, any> = {}, elements: any[] = []) {
  const list = Array.isArray(elements) ? elements : [];
  const rawSom = args?.somId;
  let somId = Number.isInteger(Number(rawSom)) && Number(rawSom) > 0 ? Number(rawSom) : 0;
  let backendNodeId = Number.isInteger(Number(args?.backendNodeId)) && Number(args?.backendNodeId) > 0
    ? Number(args.backendNodeId)
    : 0;
  let selector = String(args?.selector || '').trim();

  if (!somId && selector) {
    const m = selector.match(/^(?:som:|#som-|@)(\d+)$/i);
    if (m) somId = Number(m[1]);
  }
  if (somId > 0 && !backendNodeId) {
    const hit = list.find(el => Number(el?.somId) === somId);
    if (hit?.backendNodeId) backendNodeId = Number(hit.backendNodeId);
    if (hit?.selector && !selector) selector = hit.selector;
  }
  return { somId, backendNodeId, selector };
}

export function detectLoginOr2faWall({
  url = '',
  title = '',
  textMarkdown = '',
  interactiveElements = [],
}: {
  url?: string;
  title?: string;
  textMarkdown?: string;
  interactiveElements?: any[];
} = {}): { detected: boolean; reason: string } {
  const urlStr = String(url || '').toLowerCase();
  const titleStr = String(title || '').toLowerCase();
  const bodyStr = String(textMarkdown || '').slice(0, 4000).toLowerCase();
  const els = Array.isArray(interactiveElements) ? interactiveElements : [];

  const hasPasswordField = els.some(el => {
    const elType = String(el?.type || '').toLowerCase();
    const elTag = String(el?.tag || '').toLowerCase();
    const elRole = String(el?.role || '').toLowerCase();
    if (elType === 'password') return true;
    const isInputLike = elTag === 'input' || elRole === 'textbox' || elRole === 'searchbox' || elType === 'text';
    return isInputLike && /password/i.test(String(el?.label || el?.selector || ''));
  });
  const urlLooksAuth = /\/(?:login|signin|sign-in|auth|oauth|sso|verify|otp|2fa|challenge)\b|accounts\.google\.com/i.test(urlStr);
  const textLooks2fa = /(?:two-factor|2fa|verification code|enter otp|one-time password|authenticator app|confirm your identity|security check|captcha)/i.test(
    `${titleStr}\n${bodyStr}`
  );
  const textLooksSignIn = /(?:sign in to continue|log in to continue|enter your password|session expired.*sign in)/i.test(
    `${titleStr}\n${bodyStr}`
  );

  if (textLooks2fa) {
    return { detected: true, reason: '2fa_or_verification_prompt' };
  }
  if (hasPasswordField && (urlLooksAuth || textLooksSignIn)) {
    return { detected: true, reason: 'login_wall_password_prompt' };
  }
  if (urlLooksAuth && textLooksSignIn) {
    return { detected: true, reason: 'sso_login_wall' };
  }
  return { detected: false, reason: '' };
}

const WEB_RUNNER_TOOL_DEFS = [
  {
    name: 'web_browse_extract',
    accessLevel: 'read',
    description: 'Read-only navigation and text extraction from a public https/http website using the warm headless Chromium runner. Pass keepSession:true to keep the live page open and receive a sessionId for multi-step interaction.',
    parameters: {
      type: 'OBJECT',
      properties: {
        url: { type: 'STRING', description: 'Public https:// or http:// URL to open and extract.' },
        selector: { type: 'STRING', description: 'Optional CSS selector to scope extraction.' },
        maxChars: { type: 'INTEGER', description: 'Maximum extracted characters (800-12000).' },
        sessionId: { type: 'STRING', description: 'Optional persistent BrowserSessionRuntime session ID to reuse.' },
        keepSession: { type: 'BOOLEAN', description: 'Keep the rendered browser tab warm and return its sessionId for subsequent steps.' },
        bypassShadowCache: { type: 'BOOLEAN', description: 'Skip cached Shadow API fast replay and force full headless Chromium rendering.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'web_interactive_step',
    accessLevel: 'write',
    description: '[HITL GATED — requires user approval] Perform an interactive browser step via native CDP input dispatch (click, dblclick, hover, fill, type, press, select, scroll, submit) on a public web page or active sessionId.',
    parameters: {
      type: 'OBJECT',
      properties: {
        url: { type: 'STRING', description: 'Public URL of the web page.' },
        action: {
          type: 'STRING',
          enum: ['click', 'dblclick', 'hover', 'fill', 'type', 'press', 'select', 'scroll', 'submit'],
          description: 'Native browser interaction type.',
        },
        selector: { type: 'STRING', description: 'Target CSS selector or "som:<id>" from web_browse_extract.' },
        somId: { type: 'INTEGER', description: 'Set-of-Mark numbered target ID (e.g. 1, 2) from AXTree overlay.' },
        backendNodeId: { type: 'INTEGER', description: 'Stable CDP backendDOMNodeId across Shadow DOM and iframes.' },
        x: { type: 'INTEGER', description: 'Optional explicit viewport X coordinate for pointer/scroll actions.' },
        y: { type: 'INTEGER', description: 'Optional explicit viewport Y coordinate for pointer/scroll actions.' },
        key: { type: 'STRING', description: 'Key name for press actions (e.g. Enter, Tab, Escape, ArrowDown).' },
        deltaX: { type: 'INTEGER', description: 'Horizontal scroll delta in pixels for scroll action.' },
        deltaY: { type: 'INTEGER', description: 'Vertical scroll delta in pixels for scroll action (e.g. 500).' },
        sessionId: { type: 'STRING', description: 'Persistent BrowserSessionRuntime session ID to preserve live DOM/cookies.' },
        value: { type: 'STRING', description: 'Input or option value (for fill/type/select).' },
        submitConfirm: { type: 'BOOLEAN', description: 'Must be true when submitting a form.' },
      },
      required: ['url', 'action'],
    },
  },
  {
    name: 'browser_request_credential_fill',
    accessLevel: 'write',
    description: '[ZERO-EXPOSURE CREDENTIAL GATE — always requires user Passkey or Push approval] Request the server Credential Vault / 1Password bridge to fill login fields or OTP directly into the isolated browser session WITHOUT ever exposing secrets to the model.',
    parameters: {
      type: 'OBJECT',
      properties: {
        url: { type: 'STRING', description: 'Exact login page URL (https://...) matching an entry allowedOrigin.' },
        sessionId: { type: 'STRING', description: 'Optional persistent BrowserSessionRuntime session ID.' },
        entryId: { type: 'STRING', description: 'Optional Credential Vault entry ID to preselect.' },
        fieldTypes: {
          type: 'ARRAY',
          items: { type: 'STRING', enum: ['username', 'password', 'totp'] },
          description: 'Fields to fill directly inside CDP (username, password, totp).',
        },
        usernameSelector: { type: 'STRING', description: 'Optional CSS selector for username/email input.' },
        passwordSelector: { type: 'STRING', description: 'Optional CSS selector for password input.' },
        totpSelector: { type: 'STRING', description: 'Optional CSS selector for 2FA/OTP input.' },
        submitAfterFill: { type: 'BOOLEAN', description: 'Whether to submit the form after credential injection.' },
      },
      required: ['url'],
    },
  },
];

export function getWebRunnerToolDeclarations({ includeInteractive = true }: { includeInteractive?: boolean } = {}) {
  return WEB_RUNNER_TOOL_DEFS
    .filter(d => includeInteractive || d.accessLevel !== 'write')
    .map(({ name, description, parameters }) => ({ name, description, parameters }));
}

export function getWebRunnerToolSchema(toolName = '') {
  const def = WEB_RUNNER_TOOL_DEFS.find(d => d.name === String(toolName || '').trim());
  if (!def) return { type: 'object', properties: {} };
  const props: Record<string, any> = {};
  for (const [k, v] of Object.entries(def.parameters.properties || {})) {
    const val = v as Record<string, any>;
    props[k] = {
      type: String(val.type || 'STRING').toLowerCase(),
      ...(val.description ? { description: val.description } : {}),
      ...(Array.isArray(val.enum) ? { enum: val.enum } : {}),
      ...(val.items ? { items: { type: String(val.items.type || 'STRING').toLowerCase(), ...(Array.isArray(val.items.enum) ? { enum: val.items.enum } : {}) } } : {}),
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
}: {
  approvalId?: string;
  callId?: string;
  args?: Record<string, any>;
  modelNodeId?: string;
  jobId?: string;
  runtime?: string;
  previewImage?: string;
} = {}) {
  const url = String(args?.url || '').slice(0, 300);
  const action = String(args?.action || 'click');
  const selector = String(args?.selector || '').slice(0, 140);
  const targetDesc = selector
    ? `"${selector}"`
    : args?.somId
      ? `som:#${args.somId}`
      : args?.backendNodeId
        ? `node:${args.backendNodeId}`
        : Number.isFinite(Number(args?.x)) && Number.isFinite(Number(args?.y))
          ? `(${Math.round(Number(args.x))}, ${Math.round(Number(args.y))})`
          : args?.key
            ? `key:${String(args.key).slice(0, 32)}`
            : action;
  const detail = `${action.toUpperCase()} ${targetDesc} on ${url || 'page'}`;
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

export function buildWebCredentialApprovalRequest({
  approvalId = '',
  callId = '',
  args = {},
  modelNodeId = '',
  jobId = '',
  runtime = 'express',
  previewImage = '',
  candidateEntries = [],
  passkeyRequired = false,
}: {
  approvalId?: string;
  callId?: string;
  args?: Record<string, any>;
  modelNodeId?: string;
  jobId?: string;
  runtime?: string;
  previewImage?: string;
  candidateEntries?: any[];
  passkeyRequired?: boolean;
} = {}) {
  const url = String(args?.url || '').slice(0, 300);
  let targetOrigin = url;
  try {
    targetOrigin = new URL(url).origin;
  } catch {}
  const fields = Array.isArray(args?.fieldTypes) && args.fieldTypes.length
    ? args.fieldTypes.join(', ')
    : 'username, password';
  const cleanPreview =
    typeof previewImage === 'string' && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]{16,420000}$/.test(previewImage.trim())
      ? previewImage.trim()
      : '';

  return {
    kind: 'mcp_write_approval',
    approvalCategory: 'credential_injection',
    requiresInput: true,
    question: `Authorize zero-exposure credential fill on ${targetOrigin || 'page'}?`,
    detail: `Inject ${fields} directly inside isolated Chromium (never revealed to AI).`,
    options: ['Authorize & Inject', 'Deny'],
    modelNodeId: String(modelNodeId || ''),
    resolvedAnswer: '',
    pendingToolAction: {
      approvalId: String(approvalId || `appr-cred-${Date.now().toString(36)}`).slice(0, 80),
      callId: String(callId || `tc-cred-${Date.now().toString(36)}`).slice(0, 80),
      kind: 'credential_injection',
      category: 'credential_injection',
      requiresInput: true,
      hardBlocked: true,
      promotionEligible: false,
      passkeyRequired: Boolean(passkeyRequired),
      url,
      targetOrigin,
      candidateEntries: Array.isArray(candidateEntries) ? candidateEntries : [],
      serverId: 'credential-vault-bridge',
      serverName: 'Zero-Exposure Credential Vault',
      toolName: 'browser_request_credential_fill',
      rawToolName: 'browser_request_credential_fill',
      args: args && typeof args === 'object' && !Array.isArray(args) ? { ...args } : {},
      inputSchema: getWebRunnerToolSchema('browser_request_credential_fill'),
      summary: `Credential Fill → ${fields} on ${targetOrigin || url}`.slice(0, 320),
      ...(cleanPreview ? { previewImage: cleanPreview } : {}),
      jobId: String(jobId || '').slice(0, 64),
      runtime: String(runtime || 'express').slice(0, 24),
    },
  };
}

export function nextWebCiteKey(existingSources: any[] = []): string {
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
}: {
  url?: string;
  title?: string;
  text?: string;
  runner?: string;
  existingSources?: any[];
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
      category: runner === 'shadow-api' ? 'Web · Shadow API' : (runner === 'http-fallback' ? 'Web · Fetch' : 'Web · Browser'),
      url: String(url || ''),
      relPath: '',
      text: cleanText,
    },
  ]);
  const assigned = merged.addedSources[0] || merged.allSources.find((s: any) => s.id === sourceId) || null;
  return {
    citeKey: assigned?.citeKey || desiredCiteKey,
    addedSources: merged.addedSources,
    allSources: merged.allSources,
  };
}

export function classifyToolTraceKind(toolName = ''): string {
  const name = String(toolName || '').trim();
  if (name.startsWith('ws_')) return 'workspace';
  if (name.startsWith('web_')) return 'browser';
  if (name.startsWith('wasm_')) return 'sandbox';
  if (name.startsWith('mcp__')) return 'mcp';
  return 'kb';
}

export function normalizeTraceStep(raw: Record<string, any> = {}) {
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
      ? raw.citeKeys.map((k: any) => String(k || '').trim()).filter(Boolean).slice(0, 6)
      : Array.isArray(raw?.addedCiteKeys)
        ? raw.addedCiteKeys.map((k: any) => String(k || '').trim()).filter(Boolean).slice(0, 6)
        : [],
    ts: String(raw?.ts || new Date().toISOString()),
  };
}

export function appendTraceStep(existingList: any[] = [], nextRaw: Record<string, any> = {}, maxEntries = 40) {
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
