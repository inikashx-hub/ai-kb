/**
 * Pure headless web runner utilities, strict SSRF validator, HTML-to-Markdown
 * & interactive DOM locator extractor, [W#] citations, and structured Execution Trace.
 */
import { mergeToolSources } from '../studio/project-helpers.js';
import { extractLayoutAwareHtmlDocument } from '../mcp/web-search-layout.js';
export const WEB_INTERACTIVE_TOOLS = new Set(['web_interactive_step', 'browser_request_credential_fill']);
export const WEB_CREDENTIAL_TOOLS = new Set(['browser_request_credential_fill']);
export const WEB_RUNNER_TOOL_NAMES = new Set(['web_browse_extract', 'web_interactive_step', 'browser_request_credential_fill']);
export const TRACE_STEP_KINDS = new Set(['kb', 'workspace', 'browser', 'mcp', 'sandbox']);
export function isWebRunnerTool(name = '') {
    return WEB_RUNNER_TOOL_NAMES.has(String(name || '').trim());
}
export function isWebInteractiveTool(name = '') {
    return WEB_INTERACTIVE_TOOLS.has(String(name || '').trim());
}
export function isWebCredentialTool(name = '') {
    return WEB_CREDENTIAL_TOOLS.has(String(name || '').trim());
}
function parseIpv6Groups(raw) {
    let addr = raw.toLowerCase();
    if (!addr.includes(':'))
        return null;
    if (addr.includes('.')) {
        const lastColon = addr.lastIndexOf(':');
        const tail = addr.slice(lastColon + 1);
        const m = tail.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (!m)
            return null;
        const octets = m.slice(1).map(Number);
        if (octets.some(n => !Number.isInteger(n) || n < 0 || n > 255))
            return null;
        const hi = ((octets[0] << 8) | octets[1]).toString(16);
        const lo = ((octets[2] << 8) | octets[3]).toString(16);
        addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
    }
    const halves = addr.split('::');
    if (halves.length > 2)
        return null;
    const parsePart = (p) => {
        if (!p)
            return [];
        const tokens = p.split(':');
        const nums = [];
        for (const tok of tokens) {
            if (!/^[0-9a-f]{1,4}$/.test(tok))
                return null;
            nums.push(parseInt(tok, 16));
        }
        return nums;
    };
    const left = parsePart(halves[0]);
    if (!left)
        return null;
    if (halves.length === 1) {
        return left.length === 8 ? left : null;
    }
    const right = parsePart(halves[1]);
    if (!right)
        return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1)
        return null;
    return [...left, ...new Array(missing).fill(0), ...right];
}
function isPrivateOrBlockedHostname(rawHost = '', { allowLoopbackForTest = false } = {}) {
    const host = String(rawHost || '')
        .trim()
        .toLowerCase()
        .replace(/^\[|\]$/g, '')
        .replace(/\.+$/, '');
    if (!host)
        return 'Empty host is not allowed.';
    if (host.includes('..'))
        return `Malformed hostname: ${host}`;
    if (allowLoopbackForTest && (host === 'localhost' || host === '127.0.0.1' || host === '::1')) {
        return '';
    }
    if (host === 'localhost' ||
        host === '0.0.0.0' ||
        host === '::' ||
        host === '::1' ||
        host === 'metadata.google.internal' ||
        host === 'metadata' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.localhost') ||
        host.endsWith('.arpa')) {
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
        if (a === 0 || a === 10 || a === 127)
            return `Blocked private/loopback IPv4: ${host}`;
        if (a === 169 && b === 254)
            return `Blocked link-local/metadata IPv4: ${host}`;
        if (a === 172 && b >= 16 && b <= 31)
            return `Blocked private IPv4 (172.16/12): ${host}`;
        if (a === 192 && b === 168)
            return `Blocked private IPv4 (192.168/16): ${host}`;
        if (a === 100 && b >= 64 && b <= 127)
            return `Blocked carrier-grade NAT IPv4: ${host}`;
        if (a === 198 && (b === 18 || b === 19))
            return `Blocked benchmark/reserved IPv4 (198.18/15): ${host}`;
        if (a >= 224)
            return `Blocked multicast/reserved IPv4: ${host}`;
        return '';
    }
    if (host.includes(':')) {
        const groups = parseIpv6Groups(host);
        if (!groups)
            return `Invalid/blocked IPv6 address: ${host}`;
        const isAllZero = groups.every(g => g === 0);
        const isLoopback = groups.slice(0, 7).every(g => g === 0) && groups[7] === 1;
        if (isLoopback) {
            return allowLoopbackForTest ? '' : `Blocked IPv6 loopback: ${host}`;
        }
        if (isAllZero)
            return `Blocked unspecified IPv6 address: ${host}`;
        const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
        // ::/96 deprecated IPv4-compatible IPv6
        if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
            return `Blocked IPv4-compatible IPv6 address: ${host}`;
        }
        // ::ffff:0:0/96 IPv4-mapped IPv6
        if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
            const a = (g6 >> 8) & 0xff;
            const b = g6 & 0xff;
            const c = (g7 >> 8) & 0xff;
            const d = g7 & 0xff;
            return isPrivateOrBlockedHostname(`${a}.${b}.${c}.${d}`, { allowLoopbackForTest });
        }
        // NAT64 (64:ff9b::/96 and 64:ff9b:1::/48)
        if (g0 === 0x0064 && g1 === 0xff9b && ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 1)) {
            return `Blocked NAT64 IPv6 address: ${host}`;
        }
        // Discard-only (100::/64)
        if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
            return `Blocked discard-only IPv6 address: ${host}`;
        }
        // Teredo (2001:0000::/32), benchmarking (2001:2::/48), documentation (2001:db8::/32)
        if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8 || (g1 === 0x0002 && g2 === 0))) {
            return `Blocked special-use IPv6 address: ${host}`;
        }
        // 6to4 (2002::/16) can embed private IPv4
        if (g0 === 0x2002) {
            return `Blocked 6to4 IPv6 address: ${host}`;
        }
        // ULA (fc00::/7), link-local (fe80::/10), site-local (fec0::/10), multicast (ff00::/8)
        if ((g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0 || (g0 & 0xff00) === 0xff00) {
            return `Blocked non-public IPv6 address: ${host}`;
        }
        return '';
    }
    if (!host.includes('.')) {
        return `Non-FQDN host is blocked: ${host}`;
    }
    return '';
}
export function validatePublicWebUrl(rawUrl = '', { allowLoopbackForTest = false } = {}) {
    const s = String(rawUrl || '').trim();
    if (!s)
        return { ok: false, error: 'URL is required.' };
    let parsed;
    try {
        parsed = new URL(s);
    }
    catch {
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
let webTokenSeq = 0;
function makeWebToken(prefix) {
    webTokenSeq += 1;
    const rand = typeof globalThis.crypto?.randomUUID === 'function'
        ? globalThis.crypto.randomUUID().slice(0, 8)
        : Math.floor(Math.random() * 0xffffffff).toString(36);
    return `${prefix}-${Date.now().toString(36)}-${webTokenSeq.toString(36)}-${rand}`;
}
function parseStrictInt(value) {
    if (typeof value === 'boolean' || value === null || value === undefined)
        return 0;
    if (typeof value === 'string' && !value.trim())
        return 0;
    const num = Number(value);
    return Number.isInteger(num) && num > 0 ? num : 0;
}
function parseStrictFinite(value) {
    if (typeof value === 'boolean' || value === null || value === undefined)
        return null;
    if (typeof value === 'string' && !value.trim())
        return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}
function fnv1aHex(input) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i += 1) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}
const NAMED_HTML_ENTITIES = {
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    colon: ':',
    tab: ' ',
    newline: ' ',
};
function decodeBasicHtmlEntities(raw = '') {
    return String(raw || '')
        .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
        if (body[0] === '#') {
            const isHex = body[1] === 'x' || body[1] === 'X';
            const cp = isHex ? parseInt(body.slice(2), 16) : Number(body.slice(1));
            return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
        }
        const key = body.toLowerCase();
        return Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, key)
            ? NAMED_HTML_ENTITIES[key]
            : match;
    })
        .replace(/\s+/g, ' ')
        .trim();
}
function resolveLinkUrl(rawHref = '', baseUrl = '', decodeEntities = true) {
    const href = decodeEntities ? decodeBasicHtmlEntities(rawHref) : String(rawHref || '').trim();
    const compact = href.replace(/[\x00-\x20]+/g, '');
    if (!href || /^(?:javascript|vbscript|data):/i.test(compact))
        return '';
    try {
        const parsed = baseUrl ? new URL(href, baseUrl) : new URL(href);
        const proto = parsed.protocol.toLowerCase();
        if (proto !== 'http:' && proto !== 'https:')
            return '';
        return parsed.toString();
    }
    catch {
        return '';
    }
}
function parseHtmlTagAttrs(rawAttrs = '') {
    const attrs = {};
    const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = re.exec(rawAttrs)) !== null) {
        const key = m[1].toLowerCase();
        const val = m[2] ?? m[3] ?? m[4] ?? '';
        attrs[key] = decodeBasicHtmlEntities(val);
    }
    return attrs;
}
function escapeCssAttrValue(raw = '') {
    return String(raw || '').replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}
function buildHtmlElementSelector(tag, attrs) {
    const id = String(attrs.id || '').trim();
    if (/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(id))
        return `#${id}`;
    const name = String(attrs.name || '').trim();
    if (name)
        return `${tag}[name="${escapeCssAttrValue(name)}"]`;
    if (tag === 'a' && attrs.href)
        return `a[href="${escapeCssAttrValue(attrs.href)}"]`;
    if (attrs.type)
        return `${tag}[type="${escapeCssAttrValue(attrs.type.toLowerCase())}"]`;
    return tag;
}
const INTERACTIVE_CLOSE_TAG_RE = {
    button: /<\/button\s*>/i,
    select: /<\/select\s*>/i,
    textarea: /<\/textarea\s*>/i,
    a: /<\/a\s*>/i,
};
function extractHtmlInteractiveControls(rawHtml = '', baseUrl = '', maxElements = 48) {
    const cleanHtml = String(rawHtml || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<noscript\b[^>]*>[\s\S]*?<\/noscript>|<template\b[^>]*>[\s\S]*?<\/template>|<!--[\s\S]*?-->/gi, ' ');
    const out = [];
    const seenSelectors = new Set();
    const controlOpenRe = /<(input|button|select|textarea|a)\b([^>]*)>/gi;
    const maxInnerScan = 2048;
    let m;
    while ((m = controlOpenRe.exec(cleanHtml)) !== null && out.length < maxElements) {
        const tag = m[1].toLowerCase();
        const attrs = parseHtmlTagAttrs(m[2] || '');
        let innerRaw = '';
        if (tag !== 'input') {
            const afterOpen = controlOpenRe.lastIndex;
            const windowStr = cleanHtml.slice(afterOpen, afterOpen + maxInnerScan);
            const closeRe = INTERACTIVE_CLOSE_TAG_RE[tag];
            const closeMatch = closeRe ? closeRe.exec(windowStr) : null;
            if (closeMatch) {
                innerRaw = windowStr.slice(0, closeMatch.index);
                controlOpenRe.lastIndex = afterOpen + closeMatch.index + closeMatch[0].length;
            }
        }
        const innerText = decodeBasicHtmlEntities(innerRaw.replace(/<[^>]+>/g, ' '));
        const type = String(attrs.type || (tag === 'a' ? 'link' : tag)).toLowerCase();
        if (tag === 'input' && type === 'hidden')
            continue;
        let url = '';
        if (tag === 'a') {
            url = resolveLinkUrl(attrs.href || '', baseUrl, false);
            if (!url)
                continue;
        }
        const selector = buildHtmlElementSelector(tag, attrs);
        if (seenSelectors.has(selector))
            continue;
        seenSelectors.add(selector);
        const isPassword = type === 'password';
        const label = (attrs['aria-label'] ||
            innerText ||
            attrs.placeholder ||
            attrs.title ||
            attrs.name ||
            (isPassword ? 'Password input' : tag)).slice(0, 120);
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
    const sanitizedHtml = String(rawHtml || '').replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>|<template\b[^>]*>[\s\S]*?<\/template>/gi, ' ');
    const layout = extractLayoutAwareHtmlDocument(sanitizedHtml, baseUrl, maxChars);
    const links = (Array.isArray(layout.links) ? layout.links : [])
        .map(l => {
        const href = String(l?.href || '').trim();
        const url = resolveLinkUrl(href, baseUrl, true);
        if (!url)
            return null;
        return {
            text: String(l?.text || '').trim(),
            href: href || url,
            url,
        };
    })
        .filter((l) => Boolean(l));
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
export const INTERACTIVE_AX_ROLES = new Set([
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
function readAxProperty(node = {}, propName = '') {
    for (const prop of Array.isArray(node?.properties) ? node.properties : []) {
        if (prop?.name === propName)
            return prop?.value?.value;
    }
    return undefined;
}
export function extractAxTreeInteractiveElements(axNodes = [], { maxElements = 48 } = {}) {
    const elements = [];
    const bySomId = new Map();
    const seenBackendIds = new Set();
    const cap = Math.max(4, Math.min(120, Number(maxElements) || 48));
    for (const node of Array.isArray(axNodes) ? axNodes : []) {
        if (elements.length >= cap)
            break;
        if (!node || node.ignored)
            continue;
        const role = String(node?.role?.value || '').trim().toLowerCase();
        if (!INTERACTIVE_AX_ROLES.has(role))
            continue;
        if (readAxProperty(node, 'disabled') === true || readAxProperty(node, 'hidden') === true)
            continue;
        const backendNodeId = Number(node.backendDOMNodeId || 0);
        if (!Number.isInteger(backendNodeId) || backendNodeId <= 0)
            continue;
        if (seenBackendIds.has(backendNodeId))
            continue;
        seenBackendIds.add(backendNodeId);
        const rawName = String(node?.name?.value || '').trim().replace(/\s+/g, ' ');
        const rawValue = String(node?.value?.value || '').trim().replace(/\s+/g, ' ');
        const somId = elements.length + 1;
        const isPassword = Boolean(readAxProperty(node, 'protected'));
        const safeLabel = (rawName || (isPassword ? 'Password input' : role)).slice(0, 120);
        const entry = {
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
export function computeQuadCenterPoint(quad = []) {
    if (!Array.isArray(quad) || quad.length < 8)
        return null;
    const xs = [Number(quad[0]), Number(quad[2]), Number(quad[4]), Number(quad[6])];
    const ys = [Number(quad[1]), Number(quad[3]), Number(quad[5]), Number(quad[7])];
    if (xs.some(n => !Number.isFinite(n)) || ys.some(n => !Number.isFinite(n)))
        return null;
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const width = Math.max(0, maxX - minX);
    const height = Math.max(0, maxY - minY);
    if (width <= 0 || height <= 0)
        return null;
    return {
        x: Math.round((minX + maxX) / 2),
        y: Math.round((minY + maxY) / 2),
        width: Math.round(width),
        height: Math.round(height),
    };
}
const CDP_KEY_DESCRIPTORS = {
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
    if (!trimmed && rawKey !== ' ')
        return null;
    const lower = trimmed.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(CDP_KEY_DESCRIPTORS, lower)) {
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
export function resolveInteractiveTargetSpec(args = {}, elements = []) {
    const list = Array.isArray(elements) ? elements : [];
    let somId = parseStrictInt(args?.somId);
    let backendNodeId = parseStrictInt(args?.backendNodeId);
    let selector = String(args?.selector || '').trim();
    if (!somId && selector) {
        const m = selector.match(/^(?:som:|#som-|@)(\d+)$/i);
        if (m)
            somId = Number(m[1]);
    }
    if (somId > 0 && !backendNodeId) {
        const hit = list.find(el => Number(el?.somId) === somId);
        if (hit?.backendNodeId)
            backendNodeId = Number(hit.backendNodeId);
        if (hit?.selector && !selector)
            selector = hit.selector;
    }
    return { somId, backendNodeId, selector };
}
export function detectLoginOr2faWall({ url = '', title = '', textMarkdown = '', interactiveElements = [], } = {}) {
    const urlStr = String(url || '').toLowerCase();
    const titleStr = String(title || '').toLowerCase();
    const bodyStr = String(textMarkdown || '').slice(0, 4000).toLowerCase();
    const els = Array.isArray(interactiveElements) ? interactiveElements : [];
    const hasPasswordField = els.some(el => {
        const elType = String(el?.type || '').toLowerCase();
        const elTag = String(el?.tag || '').toLowerCase();
        const elRole = String(el?.role || '').toLowerCase();
        if (elType === 'password')
            return true;
        const isInputLike = elTag === 'input' || elRole === 'textbox' || elRole === 'searchbox' || elType === 'text';
        return isInputLike && /password/i.test(String(el?.label || el?.selector || ''));
    });
    const urlLooksAuth = /\/(?:login|signin|sign-in|auth|oauth|sso|verify|otp|2fa|challenge)\b|accounts\.google\.com/i.test(urlStr);
    const textLooks2fa = /(?:enter (?:the |your )?(?:6-digit |one-time )?(?:verification code|otp|2fa code)|enter otp|open your authenticator app|confirm your identity|security check required|complete the captcha)/i.test(`${titleStr}\n${bodyStr}`);
    const textLooksSignIn = /(?:sign in to continue|log in to continue|enter your password|session expired.*sign in)/i.test(`${titleStr}\n${bodyStr}`);
    if (textLooks2fa && (hasPasswordField || urlLooksAuth || els.length > 0)) {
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
export function getWebRunnerToolDeclarations({ includeInteractive = true } = {}) {
    return WEB_RUNNER_TOOL_DEFS
        .filter(d => includeInteractive || d.accessLevel !== 'write')
        .map(({ name, description, parameters }) => ({ name, description, parameters }));
}
export function getWebRunnerToolSchema(toolName = '') {
    const def = WEB_RUNNER_TOOL_DEFS.find(d => d.name === String(toolName || '').trim());
    if (!def)
        return { type: 'object', properties: {} };
    const props = {};
    for (const [k, v] of Object.entries(def.parameters.properties || {})) {
        const val = v;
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
const PREVIEW_IMAGE_DATA_URL_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]{16,420000}$/;
function sanitizePreviewImage(previewImage = '') {
    if (typeof previewImage !== 'string')
        return '';
    const trimmed = previewImage.trim();
    return PREVIEW_IMAGE_DATA_URL_RE.test(trimmed) ? trimmed : '';
}
export function buildWebInteractiveApprovalRequest({ approvalId = '', callId = '', args = {}, modelNodeId = '', jobId = '', runtime = 'express', previewImage = '', } = {}) {
    const url = resolveLinkUrl(String(args?.url || '').slice(0, 300), '', false);
    const action = String(args?.action || 'click');
    const selector = String(args?.selector || '').slice(0, 140);
    const somId = parseStrictInt(args?.somId);
    const backendNodeId = parseStrictInt(args?.backendNodeId);
    const coordX = parseStrictFinite(args?.x);
    const coordY = parseStrictFinite(args?.y);
    const targetDesc = selector
        ? `"${selector}"`
        : somId
            ? `som:#${somId}`
            : backendNodeId
                ? `node:${backendNodeId}`
                : coordX !== null && coordY !== null
                    ? `(${Math.round(coordX)}, ${Math.round(coordY)})`
                    : args?.key
                        ? `key:${String(args.key).slice(0, 32)}`
                        : action;
    const detail = `${action.toUpperCase()} ${targetDesc} on ${url || 'page'}`;
    const cleanPreview = sanitizePreviewImage(previewImage);
    return {
        kind: 'mcp_write_approval',
        approvalCategory: 'browser',
        question: `Approve live browser interaction (${action})?`,
        detail,
        options: ['Approve & Run', 'Deny'],
        modelNodeId: String(modelNodeId || ''),
        resolvedAnswer: '',
        pendingToolAction: {
            approvalId: String(approvalId || makeWebToken('appr-web')).slice(0, 80),
            callId: String(callId || makeWebToken('tc-web')).slice(0, 80),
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
export function buildWebCredentialApprovalRequest({ approvalId = '', callId = '', args = {}, modelNodeId = '', jobId = '', runtime = 'express', previewImage = '', candidateEntries = [], passkeyRequired = false, } = {}) {
    const url = String(args?.url || '').slice(0, 300);
    let targetOrigin = '';
    try {
        const parsed = new URL(url);
        const proto = parsed.protocol.toLowerCase();
        if (proto === 'https:' || proto === 'http:') {
            targetOrigin = parsed.origin;
        }
    }
    catch {
        targetOrigin = '';
    }
    const fields = Array.isArray(args?.fieldTypes) && args.fieldTypes.length
        ? args.fieldTypes.join(', ')
        : 'username, password';
    const cleanPreview = sanitizePreviewImage(previewImage);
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
            approvalId: String(approvalId || makeWebToken('appr-cred')).slice(0, 80),
            callId: String(callId || makeWebToken('tc-cred')).slice(0, 80),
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
            summary: `Credential Fill → ${fields} on ${targetOrigin || 'invalid origin'}`.slice(0, 320),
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
        if (m)
            maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `W${maxNum + 1}`;
}
export function formatWebCitationSource({ url = '', title = '', text = '', runner = 'playwright', existingSources = [], } = {}) {
    const cleanText = String(text || '').trim().slice(0, 12000);
    if (!cleanText) {
        return {
            citeKey: '',
            addedSources: [],
            allSources: Array.isArray(existingSources) ? existingSources : [],
        };
    }
    const desiredCiteKey = nextWebCiteKey(existingSources);
    const fullKey = `${String(url || title || desiredCiteKey)}\0${cleanText}`;
    const sourceId = `web-${fnv1aHex(fullKey)}-${cleanText.length}`;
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
    const assigned = merged.addedSources[0] || merged.allSources.find((s) => s.id === sourceId) || null;
    return {
        citeKey: assigned?.citeKey || desiredCiteKey,
        addedSources: merged.addedSources,
        allSources: merged.allSources,
    };
}
export function classifyToolTraceKind(toolName = '') {
    const name = String(toolName || '').trim();
    if (name.startsWith('ws_') || name.startsWith('vm_'))
        return 'workspace';
    if (name.startsWith('web_') || name.startsWith('browser_'))
        return 'browser';
    if (name.startsWith('wasm_'))
        return 'sandbox';
    if (name.startsWith('mcp__'))
        return 'mcp';
    return 'kb';
}
export function normalizeTraceStep(raw = {}) {
    const kind = TRACE_STEP_KINDS.has(String(raw?.kind || '').toLowerCase())
        ? String(raw.kind).toLowerCase()
        : classifyToolTraceKind(raw?.toolName || raw?.name || '');
    return {
        id: String(raw?.id || makeWebToken('tr')).slice(0, 80),
        kind,
        toolName: String(raw?.toolName || raw?.name || 'step').slice(0, 64),
        slot: String(raw?.slot || '').slice(0, 24),
        status: ['running', 'waiting_approval', 'done', 'error', 'denied'].includes(String(raw?.status || ''))
            ? String(raw.status)
            : 'done',
        summary: String(raw?.summary || raw?.layerLabel || '').slice(0, 260),
        durationMs: Number.isFinite(Number(raw?.durationMs)) ? Math.max(0, Math.round(Number(raw.durationMs))) : 0,
        citeKeys: Array.isArray(raw?.citeKeys)
            ? raw.citeKeys.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 6)
            : Array.isArray(raw?.addedCiteKeys)
                ? raw.addedCiteKeys.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 6)
                : [],
        ts: String(raw?.ts || new Date().toISOString()),
    };
}
function isNormalizedTraceStep(item) {
    if (!item || typeof item !== 'object')
        return false;
    if (typeof item.id !== 'string' || item.id.length === 0 || item.id.length > 80)
        return false;
    if (typeof item.kind !== 'string' || !TRACE_STEP_KINDS.has(item.kind))
        return false;
    if (typeof item.toolName !== 'string' || item.toolName.length === 0 || item.toolName.length > 64)
        return false;
    if (typeof item.slot !== 'string' || item.slot.length > 24)
        return false;
    if (item.status !== 'running' &&
        item.status !== 'waiting_approval' &&
        item.status !== 'done' &&
        item.status !== 'error' &&
        item.status !== 'denied') {
        return false;
    }
    if (typeof item.summary !== 'string' || item.summary.length > 260)
        return false;
    if (typeof item.durationMs !== 'number' || !Number.isFinite(item.durationMs) || item.durationMs < 0)
        return false;
    if (typeof item.ts !== 'string' || item.ts.length === 0)
        return false;
    if (!Array.isArray(item.citeKeys) || item.citeKeys.length > 6)
        return false;
    for (let i = 0; i < item.citeKeys.length; i += 1) {
        const k = item.citeKeys[i];
        if (typeof k !== 'string' || k.length === 0 || k !== k.trim())
            return false;
    }
    return true;
}
export function appendTraceStep(existingList = [], nextRaw = {}, maxEntries = 40) {
    const list = Array.isArray(existingList)
        ? existingList.map((item) => (isNormalizedTraceStep(item) ? item : normalizeTraceStep(item)))
        : [];
    const next = normalizeTraceStep(nextRaw);
    const idx = list.findIndex(item => item.id === next.id);
    if (idx >= 0) {
        list[idx] = { ...list[idx], ...next };
    }
    else {
        list.push(next);
    }
    const safeMaxEntries = Number.isFinite(Number(maxEntries)) && Number(maxEntries) > 0
        ? Math.max(5, Math.floor(Number(maxEntries)))
        : 40;
    return list.slice(-safeMaxEntries);
}
//# sourceMappingURL=web-runner.js.map