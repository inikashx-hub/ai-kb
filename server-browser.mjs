/**
 * Headless / Persistent Chromium CDP Browser Runner & Session Runtime + Outbound Egress Proxy SSRF Guard.
 * Supports:
 * - detectBrowserCapability(): reports 'playwright' (Chromium binary) vs 'http-fallback'
 * - Isolated `--user-data-dir` outside code sandbox workspaces + narrow handoff bridge
 * - Outbound HTTP/HTTPS egress proxy (no CDP `Fetch.enable('*')` latency on subresources)
 * - CDP `Accessibility.getFullAXTree` + Set-of-Mark overlays + stable `backendNodeId` targeting
 * - Persistent `BrowserSessionRuntime` for "Take Control" + Privacy Mode keystroke/password redaction
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import {
  computeQuadCenterPoint,
  detectLoginOr2faWall,
  extractAxTreeInteractiveElements,
  extractReadableHtmlDocument,
  resolveInteractiveTargetSpec,
  resolveKeyDescriptor,
  validatePublicWebUrl,
} from './web/lib/web-runner-core.mjs';
import {
  SHADOW_API_MAX_BODY_BYTES,
  createShadowApiRouteGraph,
  extractShadowApiCandidate,
  formatShadowJsonToMarkdown,
  planShadowApiExecution,
} from './web/lib/shadow-api-core.mjs';
import {
  buildCredentialFillToolResult,
  isOriginAllowedForCredential,
} from './web/lib/credential-vault-core.mjs';
import { logSwallowed } from './lib/error-log.mjs';
export { isOriginAllowedForCredential };
import {
  createOutboundEgressProxy,
  resolveAndValidatePublicHost,
} from './server-egress-proxy.mjs';
import {
  BROWSER_PROFILE_PRUNE_AGE_MS,
  TAKEOVER_SESSION_IDLE_TTL_MS,
  TAKEOVER_STREAM_DEFAULT_MAX_FPS,
  TAKEOVER_VIEWPORT_HEIGHT,
  TAKEOVER_VIEWPORT_WIDTH,
  isSensitiveBrowserField,
  normalizePersistentBrowserSessionRecord,
  sanitizeTakeoverControlMessage,
} from './web/lib/browser-stream-core.mjs';
import { resolveSandboxIsolationPolicy } from './server-sandbox.mjs';

export class ChromiumUnavailableError extends Error {
  constructor(
    message = 'Headless Chromium browser runtime is unavailable.',
    { reason = 'chromium_unavailable', canHttpFallback = true } = {}
  ) {
    super(message);
    this.name = 'ChromiumUnavailableError';
    this.code = 'CHROMIUM_UNAVAILABLE';
    this.status = 503;
    this.reason = String(reason || 'chromium_unavailable');
    this.canHttpFallback = Boolean(canHttpFallback);
  }
}

export function pruneStaleBrowserProfiles(
  profilesRoot,
  maxAgeMs = Number(process.env.AIKB_BROWSER_PROFILE_PRUNE_DAYS || 7) * 24 * 60 * 60 * 1000 || BROWSER_PROFILE_PRUNE_AGE_MS,
  activeProfileDirs = new Set()
) {
  const root = String(profilesRoot || '').trim();
  if (!root || !fs.existsSync(root)) return [];
  const thresholdMs = Date.now() - Math.max(60_000, Number(maxAgeMs) || BROWSER_PROFILE_PRUNE_AGE_MS);
  const removed = [];
  try {
    const entries = fs.readdirSync(root, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const fullPath = path.join(root, ent.name);
      if (activeProfileDirs.has(fullPath)) continue;
      try {
        const st = fs.statSync(fullPath);
        if (st.mtimeMs < thresholdMs) {
          fs.rmSync(fullPath, { recursive: true, force: true });
          removed.push(fullPath);
        }
      } catch (_err) { logSwallowed('server-browser:L89', _err); }
    }
  } catch (_err) { logSwallowed('server-browser:L91', _err); }
  return removed;
}

const DEFAULT_CHROME_CANDIDATES = [
  process.env.CHROME_BIN || '',
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

const SHARED_PROXY_BY_MODE = new Map();
const WARM_POOL_IDLE_TTL_MS = Math.max(30_000, Number(process.env.AIKB_BROWSER_WARM_IDLE_MS || 0) || 10 * 60 * 1000);
let defaultBrowserSessionRuntime = null;

export function setDefaultBrowserSessionRuntime(runtime) {
  defaultBrowserSessionRuntime = runtime || null;
}

export function getDefaultBrowserSessionRuntime() {
  return defaultBrowserSessionRuntime;
}

export function resolveChromeExecutablePath() {
  for (const candidate of DEFAULT_CHROME_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      }
    } catch (_err) { logSwallowed('server-browser:L122', _err); }
  }
  return '';
}

export function resolveBrowserProfilesRoot() {
  const configured = String(process.env.AIKB_BROWSER_PROFILES_DIR || '').trim();
  if (configured) {
    fs.mkdirSync(configured, { recursive: true, mode: 0o700 });
    return configured;
  }
  const sysPath = '/var/lib/browser-profiles';
  try {
    fs.mkdirSync(sysPath, { recursive: true, mode: 0o700 });
    fs.accessSync(sysPath, fs.constants.W_OK);
    return sysPath;
  } catch (_err) { logSwallowed('server-browser:L138', _err); }
  const isolatedTmp = path.join(os.tmpdir(), 'aikb-browser-profiles');
  fs.mkdirSync(isolatedTmp, { recursive: true, mode: 0o700 });
  return isolatedTmp;
}

export function isPathInsideBrowserProfiles(targetPath = '') {
  const norm = path.resolve(String(targetPath || ''));
  const root = path.resolve(resolveBrowserProfilesRoot());
  return norm === root || norm.startsWith(root + path.sep) || /browser-profiles/i.test(norm);
}

async function getSharedEgressProxy({ allowLoopbackForTest = false } = {}) {
  const key = allowLoopbackForTest ? 'test-loopback' : 'strict-public';
  if (!SHARED_PROXY_BY_MODE.has(key)) {
    const p = createOutboundEgressProxy({ allowLoopbackForTest });
    SHARED_PROXY_BY_MODE.set(key, p);
  }
  return SHARED_PROXY_BY_MODE.get(key);
}

export function detectBrowserCapability() {
  const modeOverride = String(process.env.AI_KB_BROWSER_MODE || '').trim().toLowerCase();
  if (modeOverride === 'http-fallback' || modeOverride === 'fallback') {
    return {
      browserRunner: 'http-fallback',
      executablePath: '',
      reason: 'AI_KB_BROWSER_MODE=http-fallback',
    };
  }
  const executablePath = resolveChromeExecutablePath();
  if (executablePath) {
    return {
      browserRunner: 'playwright',
      executablePath,
      reason: 'headless_chromium_ready',
    };
  }
  return {
    browserRunner: 'http-fallback',
    executablePath: '',
    reason: 'chrome_binary_not_found',
  };
}

/**
 * SSRF-guarded manual redirect fetch used both standalone (Worker / http-fallback)
 * and when Chromium fails to spawn. Enforces DNS resolution checks as well as URL syntax.
 */
export async function fetchPublicHtmlWithRedirectGuard(
  rawUrl,
  { timeoutMs = 15000, signal = null, allowLoopbackForTest = false, maxRedirects = 5 } = {}
) {
  let currentUrl = String(rawUrl || '').trim();
  const initialCheck = validatePublicWebUrl(currentUrl, { allowLoopbackForTest });
  if (!initialCheck.ok) {
    const err = new Error(initialCheck.error);
    err.status = 400;
    throw err;
  }
  currentUrl = initialCheck.url;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('Web fetch timed out')), Math.max(2000, Number(timeoutMs) || 15000));
  const onParentAbort = () => ctrl.abort(signal?.reason || new Error('Aborted'));
  if (signal) {
    if (signal.aborted) onParentAbort();
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const check = validatePublicWebUrl(currentUrl, { allowLoopbackForTest });
      if (!check.ok) {
        const err = new Error(check.error);
        err.status = 400;
        throw err;
      }
      const dnsCheck = await resolveAndValidatePublicHost(check.hostname, { allowLoopbackForTest });
      if (!dnsCheck.ok) {
        const err = new Error(dnsCheck.error);
        err.status = 400;
        throw err;
      }

      const resp = await fetch(check.url, {
        method: 'GET',
        redirect: 'manual',
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AI-KB-Duet-Study/1.0)',
          Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain,application/json;q=0.9,*/*;q=0.8',
        },
      });

      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const loc = resp.headers.get('location') || '';
        if (!loc) throw new Error(`Redirect (${resp.status}) missing Location header.`);
        currentUrl = new URL(loc, check.url).toString();
        continue;
      }

      const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
      const rawBuf = new Uint8Array(await resp.arrayBuffer());
      if (!resp.ok) {
        const err = new Error(`Target site returned HTTP ${resp.status}`);
        err.status = resp.status >= 400 && resp.status < 500 ? 400 : 502;
        throw err;
      }
      const hasPdfMagic =
        rawBuf.length >= 4 &&
        rawBuf[0] === 0x25 &&
        rawBuf[1] === 0x50 &&
        rawBuf[2] === 0x44 &&
        rawBuf[3] === 0x46;
      const isPdf = contentType.includes('application/pdf') || /\.pdf(?:$|\?)/i.test(check.url) || hasPdfMagic;
      const cappedBuf = rawBuf.length > 4_000_000 ? rawBuf.subarray(0, 4_000_000) : rawBuf;
      const bodyText = isPdf ? '' : new TextDecoder('utf-8', { fatal: false }).decode(rawBuf);
      return {
        finalUrl: check.url,
        status: resp.status,
        contentType,
        isPdf,
        bodyBuffer: cappedBuf,
        body: bodyText.slice(0, 600_000),
      };
    }
    throw new Error('Too many redirects while fetching target URL.');
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

export const sharedShadowRouteGraph = createShadowApiRouteGraph();
let shadowMetaStore = null;

function persistShadowRouteGraphSnapshot() {
  if (!shadowMetaStore?.setMeta) return;
  try {
    const snap = sharedShadowRouteGraph.exportSnapshot();
    shadowMetaStore.setMeta('shadow_api_routes_v1', JSON.stringify(snap));
  } catch (_err) { logSwallowed('server-browser:L280', _err); }
}

export function getShadowRouteGraphStatus(workspaceId = '') {
  return sharedShadowRouteGraph.getStats(workspaceId || undefined);
}

export function listShadowApiRoutes(workspaceId = '') {
  return sharedShadowRouteGraph.listRoutes(workspaceId || undefined);
}

export function clearShadowApiRoutes(workspaceId = 'default') {
  const removed = sharedShadowRouteGraph.clearWorkspaceRoutes(workspaceId);
  persistShadowRouteGraphSnapshot();
  return removed;
}

/**
 * Unbrowse Path 1: Direct SSRF-guarded replay of a learned first-party Shadow API.
 * Strictly validates every hop against private/loopback/metadata IPs & DNS rebinding,
 * uses scrubbed non-credential headers only, and validates non-empty JSON responses.
 */
export async function fetchShadowApiWithRedirectGuard(
  route,
  { timeoutMs = 8000, signal = null, allowLoopbackForTest = false, maxRedirects = 4 } = {}
) {
  let currentUrl = String(route?.endpointUrl || '').trim();
  const initialCheck = validatePublicWebUrl(currentUrl, { allowLoopbackForTest });
  if (!initialCheck.ok) {
    const err = new Error(initialCheck.error);
    err.status = 400;
    throw err;
  }
  currentUrl = initialCheck.url;

  const method = String(route?.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
  const startedAt = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('Shadow API request timed out')), Math.max(1500, Number(timeoutMs) || 8000));
  const onParentAbort = () => ctrl.abort(signal?.reason || new Error('Aborted'));
  if (signal) {
    if (signal.aborted) onParentAbort();
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const check = validatePublicWebUrl(currentUrl, { allowLoopbackForTest });
      if (!check.ok) {
        const err = new Error(check.error);
        err.status = 400;
        throw err;
      }
      const dnsCheck = await resolveAndValidatePublicHost(check.hostname, { allowLoopbackForTest });
      if (!dnsCheck.ok) {
        const err = new Error(dnsCheck.error);
        err.status = 400;
        throw err;
      }

      const safeHeaders = {
        ...(route?.safeHeaders && typeof route.safeHeaders === 'object' ? route.safeHeaders : {}),
        'User-Agent': 'Mozilla/5.0 (compatible; AI-KB-Duet-Study/1.0)',
        Accept: 'application/json, application/graphql-response+json;q=0.9, text/plain;q=0.4',
      };
      if (method === 'POST' && route?.postBodyJson) {
        safeHeaders['content-type'] = safeHeaders['content-type'] || 'application/json';
      }

      const resp = await fetch(check.url, {
        method,
        redirect: 'manual',
        signal: ctrl.signal,
        headers: safeHeaders,
        ...(method === 'POST' && route?.postBodyJson ? { body: route.postBodyJson } : {}),
      });

      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const loc = resp.headers.get('location') || '';
        if (!loc) throw new Error(`Shadow API redirect (${resp.status}) missing Location header.`);
        currentUrl = new URL(loc, check.url).toString();
        continue;
      }

      if (!resp.ok) {
        const err = new Error(`Shadow API returned HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }

      const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('json') && !contentType.includes('graphql')) {
        throw new Error(`Shadow API drifted to non-JSON content-type (${contentType || 'unknown'})`);
      }

      const rawText = await resp.text();
      if (!rawText || rawText.length > SHADOW_API_MAX_BODY_BYTES * 2) {
        throw new Error('Shadow API returned empty or oversized payload.');
      }
      const payload = JSON.parse(rawText);
      if (
        payload &&
        typeof payload === 'object' &&
        !Array.isArray(payload) &&
        (payload.error || payload.errors) &&
        !payload.data &&
        !payload.items &&
        !payload.results
      ) {
        throw new Error('Shadow API returned an error envelope.');
      }

      return {
        ok: true,
        finalUrl: check.url,
        status: resp.status,
        payload,
        latencyMs: Math.max(1, Date.now() - startedAt),
      };
    }
    throw new Error('Too many redirects while replaying Shadow API.');
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Unbrowse Path 2: Passive CDP XHR/Fetch observer that learns clean JSON/GraphQL
 * shadow API routes during normal browser navigation without slowing page load.
 */
function attachShadowRouteObserver(
  cdp,
  sessionId,
  { pageUrl = '', workspaceId = 'default', allowLoopbackForTest = false, shadowGraph = sharedShadowRouteGraph } = {}
) {
  const requests = new Map();
  const pendingCaptures = [];
  let detached = false;

  cdp.send('Network.enable', {}, sessionId).catch(() => {});

  const onEvent = msg => {
    if (detached || msg.sessionId !== sessionId) return;
    if (msg.method === 'Network.requestWillBeSent') {
      if (requests.size >= 40) return;
      const reqId = String(msg.params?.requestId || '');
      const rType = String(msg.params?.type || '').toLowerCase();
      if (!reqId || (rType && !['xhr', 'fetch', 'other'].includes(rType))) return;
      const req = msg.params?.request || {};
      requests.set(reqId, {
        requestUrl: String(req.url || ''),
        method: String(req.method || 'GET'),
        requestHeaders: req.headers || {},
        postData: typeof req.postData === 'string' ? req.postData : '',
        resourceType: rType,
        startedAt: Date.now(),
      });
    } else if (msg.method === 'Network.responseReceived') {
      const reqId = String(msg.params?.requestId || '');
      const tracked = requests.get(reqId);
      if (!tracked) return;
      const resp = msg.params?.response || {};
      const status = Number(resp.status || 0);
      const mimeType = String(resp.mimeType || resp.headers?.['content-type'] || '').toLowerCase();
      if (status < 200 || status >= 300 || (!mimeType.includes('json') && !mimeType.includes('graphql'))) {
        requests.delete(reqId);
        return;
      }
      tracked.status = status;
      tracked.contentType = mimeType;
      tracked.finalUrl = String(resp.url || tracked.requestUrl);
      tracked.latencyMs = Math.max(1, Date.now() - tracked.startedAt);
    } else if (msg.method === 'Network.loadingFinished') {
      const reqId = String(msg.params?.requestId || '');
      const tracked = requests.get(reqId);
      if (!tracked || !tracked.status) return;
      requests.delete(reqId);
      if (pendingCaptures.length >= 12) return;
      const p = cdp
        .send('Network.getResponseBody', { requestId: reqId }, sessionId)
        .then(bodyRes => {
          const raw = String(bodyRes?.body || '');
          if (!raw) return null;
          const decoded = bodyRes?.base64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw;
          if (!decoded || decoded.length > SHADOW_API_MAX_BODY_BYTES) return null;
          return { ...tracked, responseBody: decoded };
        })
        .catch(() => null);
      pendingCaptures.push(p);
    } else if (msg.method === 'Network.loadingFailed') {
      const reqId = String(msg.params?.requestId || '');
      if (reqId) requests.delete(reqId);
    }
  };

  cdp.eventListeners.add(onEvent);

  const flush = async (resolvedPageUrl = pageUrl) => {
    detached = true;
    cdp.eventListeners.delete(onEvent);
    if (!pendingCaptures.length || !shadowGraph?.recordDiscovery) return [];
    const settled = await Promise.race([
      Promise.allSettled(pendingCaptures),
      new Promise(resolve => setTimeout(() => resolve([]), 350)),
    ]);
    const learned = [];
    for (const item of Array.isArray(settled) ? settled : []) {
      if (item?.status !== 'fulfilled' || !item.value) continue;
      const cand = extractShadowApiCandidate({
        workspaceId,
        pageUrl: resolvedPageUrl || pageUrl,
        requestUrl: item.value.finalUrl || item.value.requestUrl,
        method: item.value.method,
        resourceType: item.value.resourceType,
        requestHeaders: item.value.requestHeaders,
        postData: item.value.postData,
        status: item.value.status,
        contentType: item.value.contentType,
        responseBody: item.value.responseBody,
        latencyMs: item.value.latencyMs,
        allowLoopbackForTest,
      });
      if (cand) {
        const stored = shadowGraph.recordDiscovery(cand);
        if (stored) learned.push(stored);
      }
    }
    if (learned.length > 0 && shadowGraph === sharedShadowRouteGraph) {
      persistShadowRouteGraphSnapshot();
    }
    return learned;
  };

  return { flush };
}

// ---------------------------------------------------------------------------
// Direct CDP Browser Launcher & Warm Shared BrowserContext Pool
// ---------------------------------------------------------------------------

async function openCdpBrowser(
  executablePath,
  timeoutMs = 12000,
  {
    workspaceId = 'default',
    profileId = '',
    profilesRoot = '',
    persistent = false,
    allowLoopbackForTest = false,
    downloadsDir = '',
  } = {}
) {
  const effectiveProfilesRoot = String(profilesRoot || '').trim() || resolveBrowserProfilesRoot();
  const cleanWs = String(workspaceId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'default';
  const tenantProfilesRoot = path.join(effectiveProfilesRoot, cleanWs);
  fs.mkdirSync(tenantProfilesRoot, { recursive: true, mode: 0o700 });
  const userDataDir = persistent && profileId
    ? path.join(tenantProfilesRoot, String(profileId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64))
    : fs.mkdtempSync(path.join(tenantProfilesRoot, 'ephemeral-'));
  fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });

  const proxy = await getSharedEgressProxy({ allowLoopbackForTest });
  const useBrowserSandbox = String(process.env.AIKB_BROWSER_SANDBOX || '') === '1';

  const args = [
    '--headless',
    ...(useBrowserSandbox ? [] : ['--no-sandbox']),
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--proxy-server=${proxy.proxyUrl}`,
    '--proxy-bypass-list=<-loopback>',
    ...(proxy.caSpkiSha256 ? [`--ignore-certificate-errors-spki-list=${proxy.caSpkiSha256}`] : []),
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];

  const spawnOpts = {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  };
  const uid = Number(process.env.AIKB_BROWSER_UID);
  const gid = Number(process.env.AIKB_BROWSER_GID);
  if (Number.isInteger(uid) && uid > 0) spawnOpts.uid = uid;
  if (Number.isInteger(gid) && gid > 0) spawnOpts.gid = gid;

  const proc = spawn(executablePath, args, spawnOpts);

  const wsUrl = await new Promise((resolve, reject) => {
    let stderrBuf = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`Timed out waiting for headless Chromium DevTools port. ${stderrBuf.slice(-240)}`));
    }, timeoutMs);

    const onData = chunk => {
      stderrBuf += String(chunk || '');
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/i);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(m[1].trim());
      }
    };

    proc.stderr?.on('data', onData);
    proc.stdout?.on('data', onData);
    proc.once('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    proc.once('exit', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Headless Chromium exited early (code ${code}): ${stderrBuf.slice(-240)}`));
    });
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('CDP WebSocket open timeout')), 6000);
    ws.once('open', () => {
      clearTimeout(t);
      resolve();
    });
    ws.once('error', err => {
      clearTimeout(t);
      reject(err);
    });
  });

  let seq = 0;
  const pending = new Map();
  const eventListeners = new Set();

  const rejectAllPending = errMsg => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(errMsg));
    }
    pending.clear();
  };

  ws.on('close', () => rejectAllPending('CDP WebSocket closed'));
  proc.once('exit', code => rejectAllPending(`Headless Chromium exited (${code ?? 'signal'})`));

  ws.on('message', raw => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || 'CDP command failed'));
      else p.resolve(msg.result);
    } else if (msg.method) {
      for (const listener of eventListeners) {
        try {
          listener(msg);
        } catch (_err) { logSwallowed('server-browser:L657', _err); }
      }
    }
  });

  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN || proc.exitCode !== null) {
        reject(new Error(`CDP connection is not open for ${method}`));
        return;
      }
      seq += 1;
      const id = seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout calling ${method}`));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      try {
        ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(err);
      }
    });

  if (downloadsDir) {
    try {
      fs.mkdirSync(downloadsDir, { recursive: true });
      await send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: downloadsDir,
        eventsEnabled: true,
      });
    } catch (_err) { logSwallowed('server-browser:L694', _err); }
  }

  const isAlive = () => proc.exitCode === null && ws.readyState === WebSocket.OPEN;

  const close = async () => {
    rejectAllPending('CDP browser closed');
    try {
      ws.close();
    } catch (_err) { logSwallowed('server-browser:L703', _err); }
    if (proc.exitCode === null) {
      await new Promise(resolve => {
        const t = setTimeout(resolve, 600);
        proc.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
        try {
          if (process.platform !== 'win32' && proc.pid) {
            process.kill(-proc.pid, 'SIGKILL');
          } else {
            proc.kill('SIGKILL');
          }
        } catch {
          try {
            proc.kill('SIGKILL');
          } catch (_err) { logSwallowed('server-browser:L720', _err); }
          clearTimeout(t);
          resolve();
        }
      });
    }
    if (!persistent) {
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch (_err) { logSwallowed('server-browser:L729', _err); }
    }
  };

  return { send, eventListeners, close, isAlive, userDataDir, proxyUrl: proxy.proxyUrl, wsUrl };
}

/**
 * Shared Warm Headless Chromium Pool:
 * Keeps headless Chromium warm across browser tool calls and isolates each ephemeral
 * browse/step inside a fresh CDP BrowserContext (`Target.createBrowserContext`).
 */
export function createWarmBrowserPool({ idleTtlMs = WARM_POOL_IDLE_TTL_MS } = {}) {
  const entries = new Map(); // modeKey -> { cdp, executablePath, launchingPromise, activeContexts, lastUsedAt }
  const stats = {
    totalSpawns: 0,
    totalReuses: 0,
    totalDisposes: 0,
  };
  const resolvedIdleMs = Math.max(15_000, Number(idleTtlMs) || WARM_POOL_IDLE_TTL_MS);

  const ensureDaemon = async (executablePath, timeoutMs = 12000, { allowLoopbackForTest = false } = {}) => {
    const modeKey = allowLoopbackForTest ? 'test-loopback' : 'strict-public';
    let entry = entries.get(modeKey);
    if (entry?.cdp && entry.executablePath === executablePath && entry.cdp.isAlive?.()) {
      entry.lastUsedAt = Date.now();
      stats.totalReuses += 1;
      return { entry, reusedBrowser: true };
    }
    if (entry?.launchingPromise) {
      await entry.launchingPromise;
      entry = entries.get(modeKey);
      if (entry?.cdp && entry.cdp.isAlive?.()) {
        entry.lastUsedAt = Date.now();
        stats.totalReuses += 1;
        return { entry, reusedBrowser: true };
      }
    }
    if (entry?.cdp) {
      await entry.cdp.close().catch(() => {});
      entries.delete(modeKey);
    }

    const holder = {
      cdp: null,
      executablePath,
      launchingPromise: null,
      activeContexts: 0,
      lastUsedAt: Date.now(),
    };
    holder.launchingPromise = (async () => {
      const cdp = await openCdpBrowser(executablePath, timeoutMs, {
        persistent: false,
        allowLoopbackForTest,
      });
      stats.totalSpawns += 1;
      holder.cdp = cdp;
      holder.lastUsedAt = Date.now();
      return cdp;
    })();
    entries.set(modeKey, holder);

    try {
      await holder.launchingPromise;
    } catch (err) {
      entries.delete(modeKey);
      throw err;
    } finally {
      holder.launchingPromise = null;
    }
    return { entry: holder, reusedBrowser: false };
  };

  const acquireContext = async (
    executablePath,
    timeoutMs = 12000,
    { allowLoopbackForTest = false, downloadsDir = '' } = {}
  ) => {
    const { entry, reusedBrowser } = await ensureDaemon(executablePath, timeoutMs, { allowLoopbackForTest });
    const cdp = entry.cdp;
    entry.activeContexts += 1;
    entry.lastUsedAt = Date.now();

    let browserContextId = '';
    let targetId = '';
    let sessionId = '';
    try {
      const ctxRes = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
      browserContextId = String(ctxRes?.browserContextId || '');
      if (downloadsDir) {
        try {
          fs.mkdirSync(downloadsDir, { recursive: true });
          await cdp.send('Browser.setDownloadBehavior', {
            behavior: 'allow',
            downloadPath: downloadsDir,
            browserContextId: browserContextId || undefined,
            eventsEnabled: true,
          });
        } catch (_err) { logSwallowed('server-browser:L827', _err); }
      }
      const created = await cdp.send('Target.createTarget', {
        url: 'about:blank',
        ...(browserContextId ? { browserContextId } : {}),
      });
      targetId = created.targetId;
      const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      sessionId = attached.sessionId;
      await cdp.send(
        'Emulation.setDeviceMetricsOverride',
        { width: TAKEOVER_VIEWPORT_WIDTH, height: TAKEOVER_VIEWPORT_HEIGHT, deviceScaleFactor: 1, mobile: false },
        sessionId
      ).catch(() => {});
    } catch (err) {
      entry.activeContexts = Math.max(0, entry.activeContexts - 1);
      if (targetId) await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
      if (browserContextId) await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
      throw err;
    }

    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      entry.activeContexts = Math.max(0, entry.activeContexts - 1);
      entry.lastUsedAt = Date.now();
      if (cdp.isAlive?.()) {
        if (targetId) await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
        if (browserContextId) await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
      }
    };

    return {
      cdp,
      sessionId,
      targetId,
      browserContextId,
      reusedBrowser,
      release,
    };
  };

  const reapIdle = async (nowMs = Date.now()) => {
    let reaped = 0;
    for (const [modeKey, entry] of Array.from(entries.entries())) {
      if (entry.activeContexts === 0 && entry.cdp && nowMs - (entry.lastUsedAt || nowMs) >= resolvedIdleMs) {
        entries.delete(modeKey);
        await entry.cdp.close().catch(() => {});
        stats.totalDisposes += 1;
        reaped += 1;
      }
    }
    return reaped;
  };

  const timer = setInterval(() => {
    void reapIdle().catch(() => {});
  }, 60_000);
  timer.unref?.();

  const disposeAll = async () => {
    for (const [modeKey, entry] of Array.from(entries.entries())) {
      entries.delete(modeKey);
      if (entry?.cdp) {
        await entry.cdp.close().catch(() => {});
        stats.totalDisposes += 1;
      }
    }
  };

  const getStatus = () => {
    let warmCount = 0;
    let activeContexts = 0;
    for (const [modeKey, entry] of Array.from(entries.entries())) {
      if (entry.cdp?.isAlive?.()) {
        warmCount += 1;
        activeContexts += Number(entry.activeContexts || 0);
      } else {
        entries.delete(modeKey);
      }
    }
    return {
      warmCount,
      activeContexts,
      totalSpawns: stats.totalSpawns,
      totalReuses: stats.totalReuses,
      totalDisposes: stats.totalDisposes,
    };
  };

  return {
    ensureDaemon,
    acquireContext,
    reapIdle,
    disposeAll,
    getStatus,
  };
}

const sharedWarmBrowserPool = createWarmBrowserPool();

export function getBrowserPoolStatus() {
  return sharedWarmBrowserPool.getStatus();
}

export async function warmUpBrowserPool({ allowLoopbackForTest = false } = {}) {
  const cap = detectBrowserCapability();
  if (cap.browserRunner !== 'playwright' || !cap.executablePath) {
    return { ok: false, warm: false, reason: cap.reason };
  }
  await sharedWarmBrowserPool.ensureDaemon(cap.executablePath, 12000, { allowLoopbackForTest });
  return { ok: true, warm: true, ...sharedWarmBrowserPool.getStatus() };
}

export async function acquireWarmBrowserContext({
  timeoutMs = 10000,
  allowLoopbackForTest = false,
} = {}) {
  const cap = detectBrowserCapability();
  if (cap.browserRunner !== 'playwright' || !cap.executablePath) {
    return null;
  }
  return await sharedWarmBrowserPool.acquireContext(cap.executablePath, timeoutMs, { allowLoopbackForTest });
}

export async function disposeAllWarmBrowsers() {
  await sharedWarmBrowserPool.disposeAll();
}

/**
 * Wait intelligently for in-flight network requests to settle + a paint frame,
 * replacing naive fixed sleeps.
 */
async function waitForPageSettled(
  cdp,
  sessionId,
  { minSettleMs = 60, idleWindowMs = 150, maxWaitMs = 1200 } = {}
) {
  const startedAt = Date.now();
  let inflight = 0;
  let lastNetworkActivityAt = startedAt;
  const activeReqIds = new Set();

  try {
    await cdp.send('Network.enable', {}, sessionId);
  } catch (_err) { logSwallowed('server-browser:L973', _err); }

  const onEvent = msg => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Network.requestWillBeSent') {
      const reqId = msg.params?.requestId;
      if (reqId && !activeReqIds.has(reqId)) {
        activeReqIds.add(reqId);
        inflight = activeReqIds.size;
      }
      lastNetworkActivityAt = Date.now();
    } else if (msg.method === 'Network.loadingFinished' || msg.method === 'Network.loadingFailed') {
      const reqId = msg.params?.requestId;
      if (reqId) activeReqIds.delete(reqId);
      inflight = activeReqIds.size;
      lastNetworkActivityAt = Date.now();
    }
  };
  cdp.eventListeners.add(onEvent);

  try {
    await new Promise(resolve => {
      const poll = () => {
        const now = Date.now();
        const elapsed = now - startedAt;
        if (elapsed >= maxWaitMs) {
          resolve();
          return;
        }
        if (elapsed >= minSettleMs && inflight === 0 && now - lastNetworkActivityAt >= idleWindowMs) {
          resolve();
          return;
        }
        setTimeout(poll, 45);
      };
      setTimeout(poll, Math.min(minSettleMs, 60));
    });
    await evaluateInSession(
      cdp,
      sessionId,
      'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))'
    ).catch(() => {});
  } finally {
    cdp.eventListeners.delete(onEvent);
  }
}

/**
 * Navigate using outbound Egress Proxy SSRF validation instead of CDP `Fetch.enable('*')`.
 * Eliminates per-subresource CDP pause overhead while guaranteeing pre-navigation, DNS-rebinding,
 * and final destination SSRF checks.
 */
async function navigatePageWithEgressGuard(
  cdp,
  sessionId,
  targetUrl,
  { timeoutMs = 15000, allowLoopbackForTest = false } = {}
) {
  const preCheck = validatePublicWebUrl(targetUrl, { allowLoopbackForTest });
  if (!preCheck.ok) {
    const err = new Error(preCheck.error);
    err.status = 400;
    throw err;
  }
  const dnsCheck = await resolveAndValidatePublicHost(preCheck.hostname, { allowLoopbackForTest });
  if (!dnsCheck.ok) {
    const err = new Error(dnsCheck.error);
    err.status = 400;
    throw err;
  }

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId).catch(() => {});
  try {
    await cdp.send('DOM.enable', {}, sessionId);
    await cdp.send('Accessibility.enable', {}, sessionId);
  } catch (_err) { logSwallowed('server-browser:L1050', _err); }

  let loadResolve = null;
  let redirectSsrfError = '';
  const loadPromise = new Promise(r => {
    loadResolve = r;
  });

  const onEvent = msg => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Page.frameNavigated') {
      const navUrl = String(msg.params?.frame?.url || '');
      if (navUrl && navUrl !== 'about:blank' && !navUrl.startsWith('data:') && !navUrl.startsWith('blob:')) {
        const chk = validatePublicWebUrl(navUrl, { allowLoopbackForTest });
        if (!chk.ok) {
          redirectSsrfError = chk.error;
          if (loadResolve) loadResolve();
        }
      }
    } else if (msg.method === 'Page.loadEventFired') {
      if (loadResolve) loadResolve();
    }
  };
  cdp.eventListeners.add(onEvent);

  try {
    await cdp.send('Page.navigate', { url: preCheck.url }, sessionId);
    await Promise.race([
      loadPromise,
      new Promise(r => setTimeout(r, Math.max(2500, Number(timeoutMs) || 15000))),
    ]);
    await waitForPageSettled(cdp, sessionId, { minSettleMs: 60, idleWindowMs: 120, maxWaitMs: 700 });
    if (redirectSsrfError) {
      const err = new Error(redirectSsrfError);
      err.status = 400;
      throw err;
    }
  } finally {
    cdp.eventListeners.delete(onEvent);
  }
}

async function evaluateInSession(cdp, sessionId, expression) {
  const res = await cdp.send(
    'Runtime.evaluate',
    {
      expression,
      returnByValue: true,
      awaitPromise: true,
    },
    sessionId
  );
  if (res?.exceptionDetails) {
    throw new Error(res.exceptionDetails.text || res.exceptionDetails.exception?.description || 'Page script evaluation error');
  }
  return res?.result?.value;
}

async function redactPasswordInputsInDom(cdp, sessionId) {
  try {
    await evaluateInSession(
      cdp,
      sessionId,
      `(() => {
        const pwInputs = document.querySelectorAll('input[type="password"]');
        const masked = [];
        for (const el of pwInputs) {
          el.dataset.aikbRedactedOrigFilter = el.style.filter || '';
          el.dataset.aikbRedactedOrigBg = el.style.backgroundColor || '';
          el.style.filter = 'blur(8px)';
          el.style.backgroundColor = '#1e293b';
          el.setAttribute('aria-label', 'Redacted Password Input');
          masked.push(true);
        }
        return masked.length;
      })()`
    );
  } catch (_err) { logSwallowed('server-browser:L1127', _err); }
}

async function restoreRedactedPasswordInputsInDom(cdp, sessionId) {
  try {
    await evaluateInSession(
      cdp,
      sessionId,
      `(() => {
        for (const el of document.querySelectorAll('input[type="password"]')) {
          if ('aikbRedactedOrigFilter' in el.dataset) {
            el.style.filter = el.dataset.aikbRedactedOrigFilter;
            delete el.dataset.aikbRedactedOrigFilter;
          }
          if ('aikbRedactedOrigBg' in el.dataset) {
            el.style.backgroundColor = el.dataset.aikbRedactedOrigBg;
            delete el.dataset.aikbRedactedOrigBg;
          }
        }
      })()`
    );
  } catch (_err) { logSwallowed('server-browser:L1148', _err); }
}

async function collectAxElementsAndAnnotateSom(cdp, sessionId, { includeSomOverlays = false } = {}) {
  let axElements = [];
  try {
    const axTree = await cdp.send('Accessibility.getFullAXTree', { depth: 6 }, sessionId);
    axElements = extractAxTreeInteractiveElements(axTree?.nodes || []).elements;
  } catch (_err) { logSwallowed('server-browser:L1156', _err); }

  if (!axElements.length) {
    return axElements;
  }

  const targetSlice = axElements.slice(0, 32);
  const chunkSize = 8;
  for (let i = 0; i < targetSlice.length; i += chunkSize) {
    const batch = targetSlice.slice(i, i + chunkSize);
    await Promise.all(
      batch.map(async item => {
        try {
          const resolved = await cdp.send('DOM.resolveNode', { backendNodeId: item.backendNodeId }, sessionId);
          const objectId = resolved?.object?.objectId;
          if (!objectId) return;
          const meta = await cdp.send(
            'Runtime.callFunctionOn',
            {
              objectId,
              arguments: [{ value: item.somId }, { value: Boolean(includeSomOverlays) }],
              returnByValue: true,
              functionDeclaration: `function(somId, paint) {
                try {
                  const id = this.id ? ('#' + this.id) : '';
                  const tag = (this.tagName || '').toLowerCase();
                  const rect = this.getBoundingClientRect ? this.getBoundingClientRect() : null;
                  const bounds = rect && rect.width > 0 && rect.height > 0
                    ? {
                        x: Math.round(rect.left + rect.width / 2),
                        y: Math.round(rect.top + rect.height / 2),
                        width: Math.round(rect.width),
                        height: Math.round(rect.height),
                      }
                    : null;
                  if (paint && bounds && rect.bottom >= 0 && rect.right >= 0 && rect.top <= window.innerHeight && rect.left <= window.innerWidth) {
                    let root = document.getElementById('__aikb_som_overlay_root__');
                    if (!root) {
                      root = document.createElement('div');
                      root.id = '__aikb_som_overlay_root__';
                      root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
                      document.documentElement.appendChild(root);
                    }
                    const badge = document.createElement('div');
                    badge.textContent = '#' + somId;
                    badge.style.cssText =
                      'position:fixed;left:' + Math.max(2, Math.round(rect.left)) + 'px;' +
                      'top:' + Math.max(2, Math.round(rect.top)) + 'px;' +
                      'background:#f59e0b;color:#111827;font:700 11px/1.2 monospace;' +
                      'padding:1px 4px;border-radius:3px;border:1px solid #111827;';
                    root.appendChild(badge);
                  }
                  return { idSelector: id, tag, bounds };
                } catch { return null; }
              }`,
            },
            sessionId
          );
          const v = meta?.result?.value;
          if (v?.idSelector) item.selector = v.idSelector;
          if (v?.tag) item.tag = v.tag;
          if (v?.bounds) item.bounds = v.bounds;
        } catch (_err) { logSwallowed('server-browser:L1218', _err); }
      })
    );
  }
  return axElements;
}

function mergeAxAndHtmlInteractiveElements(axElements = [], htmlElements = []) {
  const merged = [];
  const seenSelectors = new Set();
  const axByLabel = new Map();
  for (const ax of Array.isArray(axElements) ? axElements : []) {
    if (!ax) continue;
    merged.push(ax);
    if (ax.selector) seenSelectors.add(ax.selector);
    if (ax.label) axByLabel.set(`${ax.label.toLowerCase()}`, ax);
  }
  for (const h of Array.isArray(htmlElements) ? htmlElements : []) {
    if (!h) continue;
    if (h.selector && !seenSelectors.has(h.selector)) {
      const matchedAx = h.label ? axByLabel.get(String(h.label).toLowerCase()) : null;
      merged.push(matchedAx ? { ...h, somId: matchedAx.somId, backendNodeId: matchedAx.backendNodeId, bounds: matchedAx.bounds } : h);
      seenSelectors.add(h.selector);
    }
  }
  return merged.slice(0, 48);
}

async function clearSomOverlays(cdp, sessionId) {
  try {
    await evaluateInSession(
      cdp,
      sessionId,
      `(() => { document.getElementById('__aikb_som_overlay_root__')?.remove(); })()`
    );
  } catch (_err) { logSwallowed('server-browser:L1253', _err); }
}

async function captureCdpViewportPreview(cdp, sessionId, { redactPasswords = true } = {}) {
  try {
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: TAKEOVER_VIEWPORT_WIDTH, height: TAKEOVER_VIEWPORT_HEIGHT, deviceScaleFactor: 1, mobile: false },
      sessionId
    );
  } catch (_err) { logSwallowed('server-browser:L1263', _err); }
  if (redactPasswords) {
    await redactPasswordInputsInDom(cdp, sessionId);
  }
  try {
    for (const quality of [68, 42]) {
      try {
        const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality }, sessionId);
        const b64 = String(shot?.data || '').trim();
        if (b64 && b64.length <= 280_000 && /^[A-Za-z0-9+/=]+$/.test(b64)) {
          return `data:image/jpeg;base64,${b64}`;
        }
      } catch (_err) { logSwallowed('server-browser:L1275', _err); return ''; }
    }
  } finally {
    if (redactPasswords) {
      await restoreRedactedPasswordInputsInDom(cdp, sessionId);
    }
  }
  return '';
}

async function resolveNativeTargetGeometry(
  cdp,
  sessionId,
  { selector = '', backendNodeId = 0, x = null, y = null } = {}
) {
  if (Number.isFinite(Number(x)) && Number.isFinite(Number(y)) && x !== null && y !== null) {
    return {
      found: true,
      x: Math.max(0, Math.min(TAKEOVER_VIEWPORT_WIDTH - 1, Math.round(Number(x)))),
      y: Math.max(0, Math.min(TAKEOVER_VIEWPORT_HEIGHT - 1, Math.round(Number(y)))),
      width: 1,
      height: 1,
      tagName: 'POINT',
      targetedBy: 'coordinates',
    };
  }

  let objectId = '';
  let resolvedBackendId = Number(backendNodeId) || 0;
  let targetedBy = resolvedBackendId > 0 ? 'backendNodeId' : 'selector';

  if (resolvedBackendId > 0) {
    await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: resolvedBackendId }, sessionId).catch(() => {});
    const resolved = await cdp.send('DOM.resolveNode', { backendNodeId: resolvedBackendId }, sessionId).catch(() => null);
    objectId = resolved?.object?.objectId || '';
  }

  if (!objectId && selector) {
    const doc = await cdp.send('DOM.getDocument', { depth: 1 }, sessionId).catch(() => null);
    const rootNodeId = doc?.root?.nodeId;
    if (rootNodeId) {
      const q = await cdp.send('DOM.querySelector', { nodeId: rootNodeId, selector }, sessionId).catch(() => null);
      if (q?.nodeId) {
        const desc = await cdp.send('DOM.describeNode', { nodeId: q.nodeId }, sessionId).catch(() => null);
        resolvedBackendId = Number(desc?.node?.backendNodeId || 0);
        await cdp.send('DOM.scrollIntoViewIfNeeded', { nodeId: q.nodeId }, sessionId).catch(() => {});
        const resolved = await cdp.send('DOM.resolveNode', { nodeId: q.nodeId }, sessionId).catch(() => null);
        objectId = resolved?.object?.objectId || '';
      }
    }
  }

  if (!objectId && selector) {
    const fallbackMeta = await evaluateInSession(
      cdp,
      sessionId,
      `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return { found: false };
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'center', inline: 'center' });
        }
        const rect = el.getBoundingClientRect();
        const cx = Math.round(rect.left + rect.width / 2);
        const cy = Math.round(rect.top + rect.height / 2);
        const topEl = (rect.width > 0 && rect.height > 0) ? document.elementFromPoint(cx, cy) : null;
        const obscured = Boolean(topEl && topEl !== el && !el.contains(topEl) && !topEl.contains(el));
        return {
          found: true,
          x: cx,
          y: cy,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          tagName: el.tagName || '',
          type: el.type || '',
          disabled: Boolean(el.disabled),
          isContentEditable: Boolean(el.isContentEditable),
          obscured,
        };
      })()`
    ).catch(() => null);
    if (!fallbackMeta?.found) {
      return { found: false, error: `Target element not found: ${selector || backendNodeId}` };
    }
    return { ...fallbackMeta, targetedBy, backendNodeId: resolvedBackendId };
  }

  if (!objectId) {
    return { found: false, error: `Target element not found: ${selector || backendNodeId || 'none'}` };
  }

  let quadPoint = null;
  if (resolvedBackendId > 0) {
    const quads = await cdp.send('DOM.getContentQuads', { backendNodeId: resolvedBackendId }, sessionId).catch(() => null);
    if (Array.isArray(quads?.quads) && quads.quads.length > 0) {
      quadPoint = computeQuadCenterPoint(quads.quads[0]);
    }
  }

  const domMetaRes = await cdp.send(
    'Runtime.callFunctionOn',
    {
      objectId,
      arguments: [{ value: quadPoint?.x ?? null }, { value: quadPoint?.y ?? null }],
      returnByValue: true,
      functionDeclaration: `function(qx, qy) {
        const el = this;
        if (!el) return { found: false };
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'center', inline: 'center' });
        }
        const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
        const cx = Number.isFinite(qx) ? qx : Math.round(rect.left + rect.width / 2);
        const cy = Number.isFinite(qy) ? qy : Math.round(rect.top + rect.height / 2);
        const topEl = (rect.width > 0 && rect.height > 0) ? document.elementFromPoint(cx, cy) : null;
        const obscured = Boolean(topEl && topEl !== el && !el.contains(topEl) && !topEl.contains(el));
        return {
          found: true,
          x: cx,
          y: cy,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          tagName: el.tagName || '',
          type: el.type || '',
          disabled: Boolean(el.disabled),
          isContentEditable: Boolean(el.isContentEditable),
          obscured,
        };
      }`,
    },
    sessionId
  ).catch(() => null);

  const meta = domMetaRes?.result?.value;
  if (!meta?.found) {
    return { found: false, error: `Target element detached: ${selector || backendNodeId}` };
  }
  return { ...meta, objectId, targetedBy, backendNodeId: resolvedBackendId };
}

async function dispatchNativeClickAt(cdp, sessionId, x, y, { clickCount = 1 } = {}) {
  const cx = Math.max(0, Math.round(Number(x) || 0));
  const cy = Math.max(0, Math.round(Number(y) || 0));
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy, button: 'none' }, sessionId);
  for (let i = 1; i <= clickCount; i += 1) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: i }, sessionId);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: i }, sessionId);
  }
}

async function dispatchNativeKey(cdp, sessionId, rawKey) {
  const desc = resolveKeyDescriptor(rawKey);
  if (!desc) return false;
  await cdp.send(
    'Input.dispatchKeyEvent',
    {
      type: 'keyDown',
      key: desc.key,
      ...(desc.code ? { code: desc.code } : {}),
      ...(desc.text ? { text: desc.text, unmodifiedText: desc.text } : {}),
      ...(desc.windowsVirtualKeyCode
        ? { windowsVirtualKeyCode: desc.windowsVirtualKeyCode, nativeVirtualKeyCode: desc.windowsVirtualKeyCode }
        : {}),
    },
    sessionId
  );
  await cdp.send(
    'Input.dispatchKeyEvent',
    {
      type: 'keyUp',
      key: desc.key,
      ...(desc.code ? { code: desc.code } : {}),
      ...(desc.windowsVirtualKeyCode
        ? { windowsVirtualKeyCode: desc.windowsVirtualKeyCode, nativeVirtualKeyCode: desc.windowsVirtualKeyCode }
        : {}),
    },
    sessionId
  );
  return true;
}

export async function performInteractiveDomAction(
  cdp,
  sessionId,
  { action, selector = '', backendNodeId = 0, value = '', key = '', x = null, y = null, deltaX = 0, deltaY = 0 } = {}
) {
  const cleanAction = String(action || 'click').trim().toLowerCase();

  if (cleanAction === 'scroll') {
    const sx = Number.isFinite(Number(x)) && x !== null ? Math.round(Number(x)) : Math.round(TAKEOVER_VIEWPORT_WIDTH / 2);
    const sy = Number.isFinite(Number(y)) && y !== null ? Math.round(Number(y)) : Math.round(TAKEOVER_VIEWPORT_HEIGHT / 2);
    const dx = Math.max(-4000, Math.min(4000, Math.round(Number(deltaX) || 0)));
    const dy = Math.max(-4000, Math.min(4000, Math.round(Number(deltaY) || (dx === 0 ? 480 : 0))));
    await cdp.send(
      'Input.dispatchMouseEvent',
      { type: 'mouseWheel', x: sx, y: sy, deltaX: dx, deltaY: dy },
      sessionId
    );
    return { found: true, tagName: 'DOCUMENT', action: 'scroll', x: sx, y: sy, deltaX: dx, deltaY: dy, inputDispatch: 'native_cdp', targetedBy: 'cdp_wheel' };
  }

  if (cleanAction === 'press' && !selector && !backendNodeId && (x === null || y === null)) {
    const pressed = await dispatchNativeKey(cdp, sessionId, key || value || 'Enter');
    if (!pressed) return { found: false, error: 'Missing key name for press action.' };
    return { found: true, tagName: 'DOCUMENT', action: 'press', key: String(key || value || 'Enter'), inputDispatch: 'native_cdp', targetedBy: 'cdp_keyboard' };
  }

  const target = await resolveNativeTargetGeometry(cdp, sessionId, { selector, backendNodeId, x, y });
  if (!target.found) {
    return target;
  }

  const hasBox = Number(target.width) > 0 && Number(target.height) > 0;

  if (cleanAction === 'hover') {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y, button: 'none' }, sessionId);
    return { found: true, tagName: target.tagName, action: 'hover', x: target.x, y: target.y, inputDispatch: 'native_cdp', targetedBy: target.targetedBy };
  }

  if (cleanAction === 'click' || cleanAction === 'dblclick') {
    if (hasBox) {
      await dispatchNativeClickAt(cdp, sessionId, target.x, target.y, { clickCount: cleanAction === 'dblclick' ? 2 : 1 });
      return { found: true, tagName: target.tagName, action: cleanAction, x: target.x, y: target.y, obscured: Boolean(target.obscured), inputDispatch: 'native_cdp', targetedBy: target.targetedBy };
    }
    if (target.objectId) {
      await cdp.send('Runtime.callFunctionOn', { objectId: target.objectId, functionDeclaration: 'function(){ this.click(); }' }, sessionId);
      return { found: true, tagName: target.tagName, action: cleanAction, inputDispatch: 'dom_fallback', targetedBy: target.targetedBy };
    }
  }

  if (cleanAction === 'fill' || cleanAction === 'type') {
    const strVal = String(value ?? '');
    if (hasBox) {
      await dispatchNativeClickAt(cdp, sessionId, target.x, target.y, { clickCount: 1 });
    }
    if (target.objectId) {
      await cdp.send(
        'Runtime.callFunctionOn',
        {
          objectId: target.objectId,
          arguments: [{ value: cleanAction === 'fill' }],
          functionDeclaration: `function(selectExisting) {
            if (typeof this.focus === 'function') this.focus();
            if (selectExisting) {
              if (typeof this.select === 'function') { try { this.select(); } catch {} }
              else if (this.isContentEditable) {
                try { document.execCommand('selectAll', false); } catch {}
              }
            }
          }`,
        },
        sessionId
      ).catch(() => {});
    } else if (selector) {
      await evaluateInSession(
        cdp,
        sessionId,
        `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (el) {
            el.focus();
            if (${cleanAction === 'fill'} && typeof el.select === 'function') el.select();
          }
        })()`
      ).catch(() => {});
    }

    if (cleanAction === 'fill') {
      await dispatchNativeKey(cdp, sessionId, 'Backspace').catch(() => {});
    }
    if (strVal) {
      await cdp.send('Input.insertText', { text: strVal }, sessionId);
    }
    return {
      found: true,
      tagName: target.tagName,
      action: cleanAction,
      x: target.x,
      y: target.y,
      inputDispatch: 'native_cdp',
      targetedBy: target.targetedBy,
    };
  }

  if (cleanAction === 'press') {
    if (hasBox) {
      await dispatchNativeClickAt(cdp, sessionId, target.x, target.y, { clickCount: 1 });
    }
    await dispatchNativeKey(cdp, sessionId, key || value || 'Enter');
    return {
      found: true,
      tagName: target.tagName,
      action: 'press',
      key: String(key || value || 'Enter'),
      x: target.x,
      y: target.y,
      inputDispatch: 'native_cdp',
      targetedBy: target.targetedBy,
    };
  }

  if (cleanAction === 'select') {
    if (hasBox) {
      await dispatchNativeClickAt(cdp, sessionId, target.x, target.y, { clickCount: 1 });
    }
    if (target.objectId) {
      await cdp.send(
        'Runtime.callFunctionOn',
        {
          objectId: target.objectId,
          arguments: [{ value: String(value ?? '') }],
          functionDeclaration: `function(val) {
            if (this.options) {
              const idx = Array.from(this.options).findIndex(o => o.value === val || o.text === val);
              if (idx >= 0) this.selectedIndex = idx;
              else this.value = val;
            } else {
              this.value = val;
            }
            this.dispatchEvent(new Event('input', { bubbles: true }));
            this.dispatchEvent(new Event('change', { bubbles: true }));
          }`,
        },
        sessionId
      );
    } else if (selector) {
      await evaluateInSession(
        cdp,
        sessionId,
        `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return;
          el.value = ${JSON.stringify(String(value ?? ''))};
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        })()`
      );
    }
    return { found: true, tagName: target.tagName, action: 'select', x: target.x, y: target.y, inputDispatch: 'native_cdp', targetedBy: target.targetedBy };
  }

  if (cleanAction === 'submit') {
    const isSubmitControl = ['BUTTON', 'INPUT'].includes(String(target.tagName || '').toUpperCase()) &&
      (target.tagName === 'BUTTON' || String(target.type || '').toLowerCase() === 'submit');
    if (isSubmitControl && hasBox) {
      await dispatchNativeClickAt(cdp, sessionId, target.x, target.y, { clickCount: 1 });
      return { found: true, tagName: target.tagName, action: 'submit', x: target.x, y: target.y, inputDispatch: 'native_cdp', targetedBy: target.targetedBy };
    }
    if (target.objectId) {
      const subRes = await cdp.send(
        'Runtime.callFunctionOn',
        {
          objectId: target.objectId,
          returnByValue: true,
          functionDeclaration: `function() {
            const form = this.tagName === 'FORM' ? this : (this.closest ? this.closest('form') : null);
            if (form && typeof form.requestSubmit === 'function') { form.requestSubmit(); return 'requestSubmit'; }
            if (form) { form.submit(); return 'submit'; }
            return 'key';
          }`,
        },
        sessionId
      ).catch(() => null);
      if (subRes?.result?.value === 'key') {
        if (hasBox) await dispatchNativeClickAt(cdp, sessionId, target.x, target.y, { clickCount: 1 });
        await dispatchNativeKey(cdp, sessionId, 'Enter');
      }
      return { found: true, tagName: target.tagName, action: 'submit', x: target.x, y: target.y, inputDispatch: 'native_cdp', targetedBy: target.targetedBy };
    }
  }

  return { found: false, error: `Unsupported interactive action: ${cleanAction}` };
}

function normalizeComparableUrl(rawUrl = '') {
  try {
    const u = new URL(String(rawUrl || ''));
    u.hash = '';
    return u.toString();
  } catch {
    return String(rawUrl || '').trim();
  }
}

export async function runWebVisualPreview(
  { url = '', selector = '', sessionId = '', maxChars = 4000, timeoutMs = 15000, signal = null, allowHttpFallback = false } = {},
  { allowLoopbackForTest = false, allowHttpFallback: optAllowHttpFallback = false, sessionRuntime = getDefaultBrowserSessionRuntime() } = {}
) {
  try {
    const out = await runWebBrowseExtract(
      {
        url,
        selector,
        sessionId,
        maxChars,
        timeoutMs,
        signal,
        includeScreenshot: true,
        bypassShadowCache: true,
        allowHttpFallback: Boolean(allowHttpFallback || optAllowHttpFallback),
      },
      { allowLoopbackForTest, sessionRuntime }
    );
    return {
      ok: Boolean(out?.ok),
      runner: out?.runner || 'http-fallback',
      url: out?.url || url,
      title: out?.title || '',
      ...(out?.sessionId ? { sessionId: out.sessionId } : {}),
      reusedBrowser: Boolean(out?.reusedBrowser),
      screenshotDataUrl: out?.screenshotDataUrl || '',
      interactiveElements: Array.isArray(out?.interactiveElements) ? out.interactiveElements : [],
      loginWall: out?.loginWall || { detected: false, reason: '' },
      ...(out?.screenshotDataUrl
        ? {}
        : { previewUnavailableReason: 'Live visual rendering uses headless Chromium; HTTP fallback extracted DOM targets only.' }),
    };
  } catch (err) {
    if (err instanceof ChromiumUnavailableError) {
      return {
        ok: false,
        runner: 'chromium-unavailable',
        chromiumUnavailable: true,
        httpFallbackAvailable: err.canHttpFallback !== false,
        reason: err.reason,
        error: err.message,
        url,
        title: '',
        screenshotDataUrl: '',
        interactiveElements: [],
        loginWall: { detected: false, reason: '' },
      };
    }
    throw err;
  }
}

export function buildOutOfBandCredentialPrompt({
  sessionId = '',
  url = '',
  reason = 'login_wall_detected',
  fields = ['username', 'password'],
  allowedOrigins = [],
  nowMs = Date.now(),
} = {}) {
  let derivedOrigin = '';
  try {
    const parsed = new URL(String(url || '').trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      derivedOrigin = parsed.origin;
    }
  } catch (_err) { logSwallowed('server-browser:L1728', _err); }
  const cleanOrigins = Array.from(
    new Set(
      (Array.isArray(allowedOrigins) ? allowedOrigins : [])
        .map(o => {
          try {
            const p = new URL(String(o || '').trim());
            return p.protocol === 'https:' || p.protocol === 'http:' ? p.origin : '';
          } catch (_err) { logSwallowed('server-browser:L1736', _err); return ''; }
        })
        .filter(Boolean)
    )
  ).slice(0, 8);
  if (!cleanOrigins.length && derivedOrigin) cleanOrigins.push(derivedOrigin);
  const allowedFields = new Set(['username', 'email', 'password', 'totp', 'otp', 'mfa']);
  const cleanFields = Array.from(
    new Set(
      (Array.isArray(fields) ? fields : ['username', 'password'])
        .map(f => String(f || '').trim().toLowerCase())
        .filter(f => allowedFields.has(f))
    )
  );
  return {
    promptId: `cred_${crypto.randomBytes(6).toString('hex')}`,
    sessionId: String(sessionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64),
    origin: derivedOrigin,
    url: String(url || '').trim().slice(0, 400),
    allowedOrigins: cleanOrigins,
    fields: cleanFields.length ? cleanFields : ['username', 'password'],
    reason: String(reason || 'login_wall_detected').trim().slice(0, 120),
    requiresOutOfBandForm: true,
    echoedToChat: false,
    createdAt: new Date(nowMs).toISOString(),
  };
}

export function compareVisualCheckSnapshots(baseline = null, current = null) {
  const cur = current && typeof current === 'object' ? current : {};
  const base = baseline && typeof baseline === 'object' ? baseline : null;
  const reasons = [];
  if (Array.isArray(cur.consoleErrors) && cur.consoleErrors.length > 0) {
    reasons.push(`console_errors:${cur.consoleErrors.length}`);
  }
  if (!base) {
    return {
      hasBaseline: false,
      regressionDetected: reasons.length > 0,
      screenshotChanged: false,
      domCountDelta: 0,
      titleChanged: false,
      reasons,
    };
  }
  const baseHash = String(base.screenshotHash || '');
  const curHash = String(cur.screenshotHash || '');
  const screenshotChanged = Boolean(baseHash && curHash && baseHash !== curHash);
  if (screenshotChanged) reasons.push('screenshot_hash_changed');
  const baseCount = Number(base.interactiveCount ?? 0);
  const curCount = Number(cur.interactiveCount ?? 0);
  const domCountDelta = curCount - baseCount;
  if (Math.abs(domCountDelta) > 0) reasons.push(`interactive_count_delta:${domCountDelta}`);
  const titleChanged = Boolean(base.title && cur.title && String(base.title) !== String(cur.title));
  if (titleChanged) reasons.push('title_changed');
  if (Boolean(base.loginWallDetected) !== Boolean(cur.loginWallDetected)) {
    reasons.push('login_wall_state_changed');
  }
  return {
    hasBaseline: true,
    regressionDetected: reasons.length > 0,
    screenshotChanged,
    domCountDelta,
    titleChanged,
    reasons,
  };
}

export async function runVisualUiRegressionCheck(
  {
    url = '',
    selector = '',
    sessionId = '',
    baseline = null,
    consoleErrors = [],
    maxChars = 4000,
    timeoutMs = 15000,
    signal = null,
    allowHttpFallback = false,
  } = {},
  {
    allowLoopbackForTest = false,
    sessionRuntime = getDefaultBrowserSessionRuntime(),
    previewRunner = null,
  } = {}
) {
  const runnerFn = typeof previewRunner === 'function' ? previewRunner : runWebVisualPreview;
  const preview = await runnerFn(
    { url, selector, sessionId, maxChars, timeoutMs, signal, allowHttpFallback },
    { allowLoopbackForTest, sessionRuntime }
  );
  const screenshotDataUrl = String(preview?.screenshotDataUrl || '');
  const screenshotHash = screenshotDataUrl
    ? crypto.createHash('sha256').update(screenshotDataUrl, 'utf8').digest('hex')
    : '';
  const interactiveElements = Array.isArray(preview?.interactiveElements) ? preview.interactiveElements : [];
  const loginWall = preview?.loginWall && typeof preview.loginWall === 'object'
    ? { detected: Boolean(preview.loginWall.detected), reason: String(preview.loginWall.reason || '') }
    : { detected: false, reason: '' };
  const cleanErrors = (Array.isArray(consoleErrors) ? consoleErrors : [])
    .map(e => String(e || '').trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 20);
  const resolvedSessionId = String(preview?.sessionId || sessionId || '').trim();
  const resolvedUrl = String(preview?.url || url || '').trim();

  const comparison = compareVisualCheckSnapshots(baseline, {
    screenshotHash,
    interactiveCount: interactiveElements.length,
    title: String(preview?.title || ''),
    loginWallDetected: loginWall.detected,
    consoleErrors: cleanErrors,
  });

  const credentialPrompt = loginWall.detected
    ? buildOutOfBandCredentialPrompt({
        sessionId: resolvedSessionId,
        url: resolvedUrl,
        reason: loginWall.reason || 'login_wall_detected',
        fields: /2fa|otp|mfa|code/i.test(loginWall.reason) ? ['totp'] : ['username', 'password'],
      })
    : null;

  return {
    ok: Boolean(preview?.ok),
    runner: String(preview?.runner || 'playwright'),
    url: resolvedUrl,
    title: String(preview?.title || ''),
    sessionId: resolvedSessionId,
    chromiumUnavailable: Boolean(preview?.chromiumUnavailable),
    screenshotDataUrl,
    screenshotHash,
    interactiveCount: interactiveElements.length,
    interactiveElements,
    loginWall,
    credentialPrompt,
    comparison,
    consoleErrors: cleanErrors,
    checkedAt: new Date().toISOString(),
    ...(preview?.error ? { error: String(preview.error) } : {}),
  };
}

export async function runWebBrowseExtract(
  {
    url = '',
    selector = '',
    sessionId: reqSessionId = '',
    keepSession = false,
    workspaceId = 'default',
    navigate = undefined,
    maxChars = 12000,
    timeoutMs = 15000,
    signal = null,
    includeScreenshot = true,
    allowHttpFallback = false,
    bypassShadowCache = false,
    allowShadowReplay = true,
  } = {},
  {
    allowLoopbackForTest = false,
    allowHttpFallback: optAllowHttpFallback = false,
    sessionRuntime = getDefaultBrowserSessionRuntime(),
    shadowRouteGraph = sharedShadowRouteGraph,
  } = {}
) {
  const urlCheck = validatePublicWebUrl(url, { allowLoopbackForTest });
  if (!urlCheck.ok) {
    const err = new Error(urlCheck.error);
    err.status = 400;
    throw err;
  }

  const activeShadowGraph = shadowRouteGraph || sharedShadowRouteGraph;
  const shadowPlan = planShadowApiExecution({
    pageUrl: urlCheck.url,
    workspaceId,
    keepSession,
    sessionId: reqSessionId,
    selector,
    bypassShadowCache,
    allowShadowReplay,
    routeGraph: activeShadowGraph,
  });

  if (shadowPlan.path === 'shadow_cache' && shadowPlan.route) {
    try {
      const replay = await fetchShadowApiWithRedirectGuard(shadowPlan.route, {
        timeoutMs: Math.min(timeoutMs, 8000),
        signal,
        allowLoopbackForTest,
      });
      const formatted = formatShadowJsonToMarkdown({
        pageUrl: urlCheck.url,
        endpointUrl: replay.finalUrl,
        payload: replay.payload,
        maxChars,
      });
      const loginWall = detectLoginOr2faWall({
        url: urlCheck.url,
        title: formatted.title,
        textMarkdown: formatted.textMarkdown,
        interactiveElements: [],
      });
      if (!loginWall.detected && formatted.textMarkdown.trim().length > 0) {
        activeShadowGraph.recordHit(shadowPlan.route.routeId, { latencyMs: replay.latencyMs });
        if (activeShadowGraph === sharedShadowRouteGraph) persistShadowRouteGraphSnapshot();
        return {
          ok: true,
          runner: 'shadow-api',
          cacheHit: true,
          url: urlCheck.url,
          title: formatted.title,
          textMarkdown: formatted.textMarkdown,
          headings: formatted.headings,
          links: formatted.links,
          interactiveElements: formatted.interactiveElements,
          loginWall,
          shadowApi: {
            routeId: shadowPlan.route.routeId,
            endpointUrl: replay.finalUrl,
            method: shadowPlan.route.method,
            latencyMs: replay.latencyMs,
            schemaKeys: shadowPlan.route.schemaKeys,
          },
        };
      }
      activeShadowGraph.recordDrift(shadowPlan.route.routeId);
      if (activeShadowGraph === sharedShadowRouteGraph) persistShadowRouteGraphSnapshot();
    } catch {
      activeShadowGraph.recordDrift(shadowPlan.route.routeId);
      if (activeShadowGraph === sharedShadowRouteGraph) persistShadowRouteGraphSnapshot();
    }
  }

  const httpFallbackApproved = Boolean(allowHttpFallback || optAllowHttpFallback);
  const cap = detectBrowserCapability();
  if (cap.browserRunner !== 'playwright' || !cap.executablePath) {
    if (!httpFallbackApproved) {
      throw new ChromiumUnavailableError(
        `Headless Chromium is unavailable (${cap.reason}). Approve HTTP fallback to fetch static HTML instead.`,
        { reason: cap.reason, canHttpFallback: true }
      );
    }
  } else {
    let ctxLease = null;
    let liveSessionRecord = null;
    let activeSessionId = String(reqSessionId || '').trim();
    const effectiveRuntime = sessionRuntime || getDefaultBrowserSessionRuntime();
    let shadowObserver = null;

    try {
      let cdp = null;
      let targetSessionId = '';
      let reusedBrowser = false;
      let reusedLivePage = false;

      const useIsolatedTenantBrowser = Boolean(
        (activeSessionId || keepSession || effectiveRuntime?.shouldIsolatePerTenant?.()) &&
        effectiveRuntime?.acquireAgentCdpSession
      );
      if (useIsolatedTenantBrowser) {
        const acquired = await effectiveRuntime.acquireAgentCdpSession({
          sessionId: activeSessionId,
          workspaceId,
          url: urlCheck.url,
          allowLoopbackForTest,
        });
        liveSessionRecord = acquired.session;
        activeSessionId = acquired.session.sessionId;
        cdp = acquired.cdp;
        targetSessionId = acquired.cdpSessionId;
        reusedBrowser = Boolean(acquired.reusedCdp);

        shadowObserver = attachShadowRouteObserver(cdp, targetSessionId, {
          pageUrl: urlCheck.url,
          workspaceId,
          allowLoopbackForTest,
          shadowGraph: activeShadowGraph,
        });

        const currentHref = await evaluateInSession(cdp, targetSessionId, 'location.href').catch(() => acquired.session.url || '');
        const samePage = Boolean(currentHref && currentHref !== 'about:blank' && normalizeComparableUrl(currentHref) === normalizeComparableUrl(urlCheck.url));
        if (samePage && navigate !== true) {
          reusedLivePage = true;
        } else if (navigate !== false) {
          await navigatePageWithEgressGuard(cdp, targetSessionId, urlCheck.url, { timeoutMs, allowLoopbackForTest });
        }
      } else {
        ctxLease = await sharedWarmBrowserPool.acquireContext(cap.executablePath, Math.min(timeoutMs, 12000), { allowLoopbackForTest });
        cdp = ctxLease.cdp;
        targetSessionId = ctxLease.sessionId;
        reusedBrowser = ctxLease.reusedBrowser;
        shadowObserver = attachShadowRouteObserver(cdp, targetSessionId, {
          pageUrl: urlCheck.url,
          workspaceId,
          allowLoopbackForTest,
          shadowGraph: activeShadowGraph,
        });
        await navigatePageWithEgressGuard(cdp, targetSessionId, urlCheck.url, { timeoutMs, allowLoopbackForTest });
      }

      const selJson = JSON.stringify(String(selector || '').trim());
      const snapshot = await evaluateInSession(
        cdp,
        targetSessionId,
        `(() => {
          const sel = ${selJson};
          const root = sel ? document.querySelector(sel) : null;
          return {
            finalUrl: location.href,
            title: document.title || '',
            html: (root ? root.outerHTML : document.documentElement?.outerHTML || '').slice(0, 600000),
          };
        })()`
      );

      const finalCheck = validatePublicWebUrl(snapshot?.finalUrl || urlCheck.url, { allowLoopbackForTest });
      if (!finalCheck.ok) {
        const err = new Error(finalCheck.error);
        err.status = 400;
        throw err;
      }

      const learnedShadowRoutes = shadowObserver ? await shadowObserver.flush(finalCheck.url) : [];
      shadowObserver = null;

      const axElements = await collectAxElementsAndAnnotateSom(cdp, targetSessionId, { includeSomOverlays: includeScreenshot });
      const screenshotDataUrl = includeScreenshot
        ? await captureCdpViewportPreview(cdp, targetSessionId, { redactPasswords: true })
        : '';
      if (includeScreenshot) await clearSomOverlays(cdp, targetSessionId);

      const extracted = extractReadableHtmlDocument(snapshot?.html || '', finalCheck.url, maxChars);
      const interactiveElements = mergeAxAndHtmlInteractiveElements(axElements, extracted.interactiveElements);
      const loginWall = detectLoginOr2faWall({
        url: finalCheck.url,
        title: snapshot?.title || extracted.title,
        textMarkdown: extracted.textMarkdown,
        interactiveElements,
      });

      if (liveSessionRecord && effectiveRuntime?.updateAgentSessionMetadata) {
        effectiveRuntime.updateAgentSessionMetadata(liveSessionRecord.sessionId, {
          url: finalCheck.url,
          title: snapshot?.title || extracted.title || finalCheck.hostname,
          screenshotDataUrl,
          interactiveElements,
        });
      }

      return {
        ok: true,
        runner: 'playwright',
        url: finalCheck.url,
        title: snapshot?.title || extracted.title || finalCheck.hostname,
        textMarkdown: extracted.textMarkdown,
        headings: extracted.headings,
        links: extracted.links,
        interactiveElements,
        ...(extracted.tables?.length ? { tables: extracted.tables } : {}),
        ...(extracted.layoutGraphSummary ? { layoutGraphSummary: extracted.layoutGraphSummary } : {}),
        ...(extracted.colpaliPatches?.length ? { colpaliPatches: extracted.colpaliPatches } : {}),
        ...(extracted.pageCount ? { pageCount: extracted.pageCount } : {}),
        loginWall,
        reusedBrowser,
        reusedLivePage,
        ...(activeSessionId ? { sessionId: activeSessionId } : {}),
        ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
        ...(learnedShadowRoutes.length
          ? {
              learnedShadowRoutes: learnedShadowRoutes.map(r => ({
                routeId: r.routeId,
                endpointUrl: r.endpointUrl,
                method: r.method,
                schemaKeys: r.schemaKeys,
              })),
            }
          : {}),
      };
    } catch (cdpErr) {
      if (shadowObserver) {
        await shadowObserver.flush(urlCheck.url).catch(() => {});
        shadowObserver = null;
      }
      if (cdpErr?.status === 400 || cdpErr?.status === 409) throw cdpErr;
      if (!httpFallbackApproved) {
        throw new ChromiumUnavailableError(
          `Chromium failed to render ${urlCheck.url} (${String(cdpErr?.message || 'launch error').slice(0, 120)}). Approve HTTP fallback to fetch static HTML instead.`,
          { reason: 'chromium_launch_failed', canHttpFallback: true }
        );
      }
    } finally {
      if (ctxLease) await ctxLease.release().catch(() => {});
    }
  }

  const fetched = await fetchPublicHtmlWithRedirectGuard(urlCheck.url, {
    timeoutMs,
    signal,
    allowLoopbackForTest,
  });
  const extracted =
    fetched.contentType.includes('text/plain') || fetched.contentType.includes('application/json')
      ? {
          title: urlCheck.hostname,
          textMarkdown: fetched.body.slice(0, maxChars),
          headings: [],
          links: [],
          interactiveElements: [],
        }
      : extractReadableHtmlDocument(fetched.body, fetched.finalUrl, maxChars);

  const loginWall = detectLoginOr2faWall({
    url: fetched.finalUrl,
    title: extracted.title,
    textMarkdown: extracted.textMarkdown,
    interactiveElements: extracted.interactiveElements,
  });

  return {
    ok: true,
    runner: 'http-fallback',
    url: fetched.finalUrl,
    title: extracted.title || urlCheck.hostname,
    textMarkdown: extracted.textMarkdown,
    headings: extracted.headings,
    links: extracted.links,
    interactiveElements: extracted.interactiveElements,
    ...(extracted.tables?.length ? { tables: extracted.tables } : {}),
    ...(extracted.layoutGraphSummary ? { layoutGraphSummary: extracted.layoutGraphSummary } : {}),
    ...(extracted.colpaliPatches?.length ? { colpaliPatches: extracted.colpaliPatches } : {}),
    ...(extracted.pageCount ? { pageCount: extracted.pageCount } : {}),
    loginWall,
  };
}

export async function runWebInteractiveStep(
  {
    url = '',
    action = 'click',
    selector = '',
    somId = 0,
    backendNodeId = 0,
    x = null,
    y = null,
    key = '',
    deltaX = 0,
    deltaY = 0,
    sessionId: reqSessionId = '',
    workspaceId = 'default',
    navigate = undefined,
    value = '',
    approved = false,
    submitConfirm = false,
    maxChars = 10000,
    timeoutMs = 15000,
  } = {},
  { allowLoopbackForTest = false, sessionRuntime = getDefaultBrowserSessionRuntime() } = {}
) {
  if (approved !== true) {
    const err = new Error('Explicit user approval (approved: true) is required before running browser interactions.');
    err.status = 403;
    throw err;
  }
  const cleanAction = String(action || '').trim().toLowerCase();
  if (!['click', 'dblclick', 'hover', 'fill', 'type', 'press', 'select', 'scroll', 'submit'].includes(cleanAction)) {
    const err = new Error(`Unsupported browser action "${cleanAction}". Use click, dblclick, hover, fill, type, press, select, scroll, or submit.`);
    err.status = 400;
    throw err;
  }
  const cleanSelector = String(selector || '').trim();
  const cleanSomId = Number(somId) || 0;
  const cleanBackendNodeId = Number(backendNodeId) || 0;
  const hasCoordinates = x !== null && y !== null && Number.isFinite(Number(x)) && Number.isFinite(Number(y));
  const needsTarget = !['scroll', 'press'].includes(cleanAction);
  if (needsTarget && !cleanSelector && !cleanSomId && !cleanBackendNodeId && !hasCoordinates) {
    const err = new Error('Target CSS selector, somId, backendNodeId, or (x, y) coordinates are required.');
    err.status = 400;
    throw err;
  }
  if (cleanAction === 'submit' && submitConfirm !== true) {
    const err = new Error('Form submission requires explicit submitConfirm: true inside approved parameters.');
    err.status = 400;
    throw err;
  }

  const urlCheck = validatePublicWebUrl(url, { allowLoopbackForTest });
  if (!urlCheck.ok) {
    const err = new Error(urlCheck.error);
    err.status = 400;
    throw err;
  }

  const cap = detectBrowserCapability();
  if (cap.browserRunner !== 'playwright' || !cap.executablePath) {
    return {
      ok: false,
      runner: 'http-fallback',
      url: urlCheck.url,
      error: 'Live interactive browser steps (click/fill/select/submit) require Express Playwright Chromium runtime.',
    };
  }

  let ctxLease = null;
  let liveSessionRecord = null;
  const activeSessionId = String(reqSessionId || '').trim();
  const effectiveRuntime = sessionRuntime || getDefaultBrowserSessionRuntime();

  try {
    let cdp = null;
    let cdpSessionId = '';
    let reusedBrowser = false;
    let reusedLivePage = false;

    const useIsolatedTenantStep = Boolean(
      (activeSessionId || effectiveRuntime?.shouldIsolatePerTenant?.()) &&
      effectiveRuntime?.acquireAgentCdpSession
    );
    if (useIsolatedTenantStep) {
      const acquired = await effectiveRuntime.acquireAgentCdpSession({
        sessionId: activeSessionId,
        workspaceId,
        url: urlCheck.url,
        allowLoopbackForTest,
      });
      liveSessionRecord = acquired.session;
      cdp = acquired.cdp;
      cdpSessionId = acquired.cdpSessionId;
      reusedBrowser = Boolean(acquired.reusedCdp);

      const currentHref = await evaluateInSession(cdp, cdpSessionId, 'location.href').catch(() => acquired.session.url || '');
      const hasLiveDom = Boolean(currentHref && currentHref !== 'about:blank');
      const sameOrigin = (() => {
        try { return new URL(currentHref).origin === new URL(urlCheck.url).origin; } catch (_err) { logSwallowed('server-browser:L2272', _err); return false; }
      })();
      if (hasLiveDom && (navigate === false || normalizeComparableUrl(currentHref) === normalizeComparableUrl(urlCheck.url) || (sameOrigin && navigate !== true))) {
        reusedLivePage = true;
        const liveChk = validatePublicWebUrl(currentHref, { allowLoopbackForTest });
        if (!liveChk.ok) {
          const err = new Error(liveChk.error);
          err.status = 400;
          throw err;
        }
      } else {
        await navigatePageWithEgressGuard(cdp, cdpSessionId, urlCheck.url, { timeoutMs, allowLoopbackForTest });
      }
    } else {
      ctxLease = await sharedWarmBrowserPool.acquireContext(cap.executablePath, Math.min(timeoutMs, 12000), { allowLoopbackForTest });
      cdp = ctxLease.cdp;
      cdpSessionId = ctxLease.sessionId;
      reusedBrowser = ctxLease.reusedBrowser;
      await navigatePageWithEgressGuard(cdp, cdpSessionId, urlCheck.url, { timeoutMs, allowLoopbackForTest });
    }

    const preAxElements = await collectAxElementsAndAnnotateSom(cdp, cdpSessionId, { includeSomOverlays: false });
    const targetSpec = resolveInteractiveTargetSpec(
      { selector: cleanSelector, somId: cleanSomId, backendNodeId: cleanBackendNodeId },
      preAxElements
    );

    const stepResult = await performInteractiveDomAction(cdp, cdpSessionId, {
      action: cleanAction,
      selector: targetSpec.selector,
      backendNodeId: targetSpec.backendNodeId,
      x,
      y,
      key,
      deltaX,
      deltaY,
      value,
    });

    if (!stepResult?.found) {
      return {
        ok: false,
        runner: 'playwright',
        url: urlCheck.url,
        ...(activeSessionId ? { sessionId: activeSessionId } : {}),
        error: stepResult?.error || 'Target element not found on page.',
      };
    }

    await waitForPageSettled(cdp, cdpSessionId, { minSettleMs: 70, idleWindowMs: 140, maxWaitMs: 900 });
    const snapshot = await evaluateInSession(
      cdp,
      cdpSessionId,
      `(() => ({
        finalUrl: location.href,
        title: document.title || '',
        html: (document.documentElement?.outerHTML || '').slice(0, 600000),
      }))()`
    );
    const finalCheck = validatePublicWebUrl(snapshot?.finalUrl || urlCheck.url, { allowLoopbackForTest });
    if (!finalCheck.ok) {
      const err = new Error(finalCheck.error);
      err.status = 400;
      throw err;
    }

    const postAxElements = await collectAxElementsAndAnnotateSom(cdp, cdpSessionId, { includeSomOverlays: true });
    const screenshotDataUrl = await captureCdpViewportPreview(cdp, cdpSessionId, { redactPasswords: true });
    await clearSomOverlays(cdp, cdpSessionId);
    const extracted = extractReadableHtmlDocument(snapshot?.html || '', finalCheck.url, maxChars);
    const interactiveElements = mergeAxAndHtmlInteractiveElements(postAxElements, extracted.interactiveElements);

    if (liveSessionRecord && effectiveRuntime?.updateAgentSessionMetadata) {
      effectiveRuntime.updateAgentSessionMetadata(liveSessionRecord.sessionId, {
        url: finalCheck.url,
        title: snapshot?.title || extracted.title || finalCheck.hostname,
        screenshotDataUrl,
        interactiveElements,
      });
    }

    return {
      ok: true,
      runner: 'playwright',
      action: cleanAction,
      inputDispatch: stepResult.inputDispatch || 'native_cdp',
      targetedBy: stepResult.targetedBy || '',
      ...(Number.isFinite(stepResult.x) ? { x: stepResult.x, y: stepResult.y } : {}),
      reusedBrowser,
      reusedLivePage,
      ...(activeSessionId ? { sessionId: activeSessionId } : {}),
      selector: targetSpec.selector || (hasCoordinates ? `point(${x},${y})` : `som:${targetSpec.somId || targetSpec.backendNodeId}`),
      url: finalCheck.url,
      title: snapshot?.title || extracted.title || finalCheck.hostname,
      textMarkdown: extracted.textMarkdown,
      interactiveElements,
      ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
    };
  } finally {
    if (ctxLease) await ctxLease.release().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Persistent BrowserSessionRuntime for Take Control + Privacy Mode
// ---------------------------------------------------------------------------

export function createBrowserSessionRuntime({
  sandboxRuntime = null,
  runtimeAdapter = null,
  enforcePerTenantProcess = undefined,
  profilesRoot = '',
  sessionStore = null,
  idleTtlMs = Number(process.env.AIKB_TAKEOVER_IDLE_TTL_MS || 0) || TAKEOVER_SESSION_IDLE_TTL_MS,
  profileMaxAgeMs = Number(process.env.AIKB_BROWSER_PROFILE_PRUNE_DAYS || 7) * 24 * 60 * 60 * 1000 || BROWSER_PROFILE_PRUNE_AGE_MS,
  allowLoopbackForTest = false,
} = {}) {
  const sessions = new Map();
  let activeStore = sessionStore || null;
  let activeRuntimeAdapter = runtimeAdapter || null;
  const isoPolicy = resolveSandboxIsolationPolicy();
  const perTenantEnforced = typeof enforcePerTenantProcess === 'boolean'
    ? enforcePerTenantProcess
    : Boolean(activeRuntimeAdapter?.openTenantBrowserCdp || isoPolicy.requireIsolation);
  const effectiveProfilesRoot = profilesRoot || resolveBrowserProfilesRoot();
  try {
    fs.mkdirSync(effectiveProfilesRoot, { recursive: true, mode: 0o700 });
  } catch (_err) { logSwallowed('server-browser:L2399', _err); }
  const resolvedIdleTtlMs = Math.max(15_000, Number(idleTtlMs) || TAKEOVER_SESSION_IDLE_TTL_MS);
  const resolvedProfileMaxAgeMs = Math.max(60_000, Number(profileMaxAgeMs) || BROWSER_PROFILE_PRUNE_AGE_MS);

  const resolveDownloadsDir = workspaceId => {
    try {
      return sandboxRuntime?.getHandoffDirs?.(workspaceId)?.downloadsDir || '';
    } catch (_err) { logSwallowed('server-browser:L2406', _err); return ''; }
  };

  const persistSessionRecord = s => {
    if (!s || !activeStore?.upsertBrowserSession) return;
    try {
      activeStore.upsertBrowserSession({
        sessionId: s.sessionId,
        workspaceId: s.workspaceId,
        runId: s.runId,
        jobId: s.jobId,
        threadId: s.threadId,
        profileDir: s.profileDir,
        handoffDownloadsDir: s.handoffDownloadsDir,
        url: s.url,
        title: s.title,
        controller: s.controller,
        privacyMode: s.privacyMode,
        reason: s.reason,
        runner: s.runner,
        interactiveElements: s.interactiveElements,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        expiresAtMs: Date.now() + resolvedProfileMaxAgeMs,
      });
    } catch (_err) { logSwallowed('server-browser:L2433', _err); }
  };

  const hydrateFromStore = () => {
    if (!activeStore) return 0;
    try {
      const rows = activeStore.listBrowserSessions?.() || [];
      let count = 0;
      for (const raw of rows) {
        const norm = normalizePersistentBrowserSessionRecord(raw);
        if (!norm || sessions.has(norm.sessionId)) continue;
        sessions.set(norm.sessionId, {
          ...norm,
          cdp: null,
          cdpSessionId: '',
          screenshotDataUrl: '',
          subscribers: new Set(),
          screencastActive: false,
          screencastListener: null,
          sensitiveFocused: false,
          lastActivityAt: Date.now(),
        });
        count += 1;
      }
      const expired = activeStore.pruneExpiredBrowserSessions?.(Date.now(), resolvedProfileMaxAgeMs) || [];
      for (const item of expired) {
        if (item.profileDir && fs.existsSync(item.profileDir) && item.profileDir.startsWith(effectiveProfilesRoot)) {
          fs.rmSync(item.profileDir, { recursive: true, force: true });
        }
      }
      const activeDirs = new Set(Array.from(sessions.values()).map(s => s.profileDir).filter(Boolean));
      pruneStaleBrowserProfiles(effectiveProfilesRoot, resolvedProfileMaxAgeMs, activeDirs);
      return count;
    } catch (_err) { logSwallowed('server-browser:L2466', _err); return 0; }
  };

  const attachSessionStore = store => {
    activeStore = store || null;
    shadowMetaStore = store || null;
    try {
      const rawShadow = store?.getMeta?.('shadow_api_routes_v1', '');
      if (rawShadow) {
        const parsed = JSON.parse(rawShadow);
        if (Array.isArray(parsed)) sharedShadowRouteGraph.hydrateSnapshot(parsed);
      }
    } catch (_err) { logSwallowed('server-browser:L2480', _err); }
    return hydrateFromStore();
  };

  if (activeStore) {
    hydrateFromStore();
  }

  const getOrHydrateSession = sessionId => {
    const id = String(sessionId || '').trim();
    if (!id) return null;
    if (sessions.has(id)) return sessions.get(id);
    const stored = activeStore?.getBrowserSession?.(id);
    if (!stored) return null;
    const norm = normalizePersistentBrowserSessionRecord(stored);
    if (!norm) return null;
    const record = {
      ...norm,
      cdp: null,
      cdpSessionId: '',
      screenshotDataUrl: '',
      subscribers: new Set(),
      screencastActive: false,
      screencastListener: null,
      sensitiveFocused: false,
      lastActivityAt: Date.now(),
    };
    sessions.set(norm.sessionId, record);
    return record;
  };

  const getSessionPublicState = sessionId => {
    const s = getOrHydrateSession(sessionId);
    if (!s) return null;
    const cap = detectBrowserCapability();
    const streamAvailable = Boolean((s.cdp && s.cdpSessionId) || (cap.browserRunner === 'playwright' && cap.executablePath));
    return {
      sessionId: s.sessionId,
      runId: s.runId,
      jobId: s.jobId,
      threadId: s.threadId,
      workspaceId: s.workspaceId,
      url: s.url,
      title: s.title,
      controller: s.controller,
      privacyMode: typeof s.privacyMode === 'boolean' ? s.privacyMode : s.controller === 'human',
      reason: s.reason || '',
      runner: s.runner || 'http-fallback',
      streamAvailable,
      streamActive: Boolean(s.screencastActive && s.subscribers?.size > 0),
      subscriberCount: Number(s.subscribers?.size || 0),
      sensitiveFocused: Boolean(s.sensitiveFocused),
      viewport: { width: TAKEOVER_VIEWPORT_WIDTH, height: TAKEOVER_VIEWPORT_HEIGHT },
      screenshotDataUrl: s.screenshotDataUrl || '',
      interactiveElements: Array.isArray(s.interactiveElements) ? s.interactiveElements : [],
      handoffDownloadsDir: s.handoffDownloadsDir || '',
      profileDir: s.profileDir || effectiveProfilesRoot,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  };

  const listSessions = () => {
    if (activeStore) hydrateFromStore();
    return Array.from(sessions.keys()).map(k => getSessionPublicState(k)).filter(Boolean);
  };

  const sendWsPayload = (ws, payload) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch (_err) { logSwallowed('server-browser:L2551', _err); }
    }
  };

  const broadcastToSessionSubscribers = (s, payload) => {
    if (!s?.subscribers?.size) return;
    const raw = JSON.stringify(payload);
    for (const ws of s.subscribers) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(raw);
        } catch (_err) { logSwallowed('server-browser:L2562', _err); }
      }
    }
  };

  const inspectActiveElementSensitivity = async s => {
    if (!s?.cdp || !s?.cdpSessionId) return false;
    try {
      const meta = await evaluateInSession(
        s.cdp,
        s.cdpSessionId,
        `(() => {
          const el = document.activeElement;
          if (!el) return null;
          return {
            tagName: el.tagName || '',
            type: el.type || '',
            name: el.name || '',
            id: el.id || '',
            autocomplete: el.autocomplete || '',
            placeholder: el.placeholder || '',
            ariaLabel: el.getAttribute ? (el.getAttribute('aria-label') || '') : '',
          };
        })()`
      );
      const sensitive = isSensitiveBrowserField(meta || {});
      s.sensitiveFocused = sensitive;
      return sensitive;
    } catch (_err) { logSwallowed('server-browser:L2590', _err); return false; }
  };

  const isCdpAlive = cdp => Boolean(cdp && (typeof cdp.isAlive !== 'function' || cdp.isAlive()));

  const acquireTenantCdpTransport = async ({
    workspaceId = 'default',
    sessionId = '',
    allowLoopback = false,
    downloadsDir = '',
  } = {}) => {
    if (activeRuntimeAdapter?.isAvailable?.() && typeof activeRuntimeAdapter.openTenantBrowserCdp === 'function') {
      return activeRuntimeAdapter.openTenantBrowserCdp({
        workspaceId,
        sessionId,
        allowLoopbackForTest: allowLoopback,
        downloadsDir,
      });
    }
    const cap = detectBrowserCapability();
    if (cap.browserRunner !== 'playwright' || !cap.executablePath) {
      return null;
    }
    if (isoPolicy.isProduction && process.env.AIKB_MICROVM_GUEST !== '1') {
      throw new ChromiumUnavailableError(
        'In-process Chromium is disabled in production (fail-closed): configure SANDBOX_WORKER_URL for per-tenant microVM browser isolation.',
        { reason: 'microvm_browser_required', canHttpFallback: true }
      );
    }
    return openCdpBrowser(cap.executablePath, 12000, {
      workspaceId,
      profileId: sessionId,
      profilesRoot: effectiveProfilesRoot,
      persistent: true,
      allowLoopbackForTest: allowLoopback,
      downloadsDir,
    });
  };

  const ensureLiveCdpSession = async (s, { allowLoopbackOverride = false } = {}) => {
    if (!s) return false;
    if (s.cdp && s.cdpSessionId && isCdpAlive(s.cdp)) return true;
    if (s.cdp && !isCdpAlive(s.cdp)) {
      await s.cdp.close().catch(() => {});
      s.cdp = null;
      s.cdpSessionId = '';
    }
    const effectiveLoopback = Boolean(allowLoopbackForTest || allowLoopbackOverride);
    let cdp = null;
    try {
      cdp = await acquireTenantCdpTransport({
        workspaceId: s.workspaceId,
        sessionId: s.sessionId,
        allowLoopback: effectiveLoopback,
        downloadsDir: s.handoffDownloadsDir || resolveDownloadsDir(s.workspaceId),
      });
      if (!cdp) return false;
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      const cdpSessionId = attached.sessionId;
      await cdp.send(
        'Emulation.setDeviceMetricsOverride',
        { width: TAKEOVER_VIEWPORT_WIDTH, height: TAKEOVER_VIEWPORT_HEIGHT, deviceScaleFactor: 1, mobile: false },
        cdpSessionId
      ).catch(() => {});

      const targetUrl = String(s.url || '').trim();
      if (targetUrl && targetUrl !== 'about:blank') {
        await navigatePageWithEgressGuard(cdp, cdpSessionId, targetUrl, { allowLoopbackForTest: effectiveLoopback });
      } else {
        await cdp.send('Page.enable', {}, cdpSessionId);
        await cdp.send('Runtime.enable', {}, cdpSessionId);
        await cdp.send('Network.enable', {}, cdpSessionId).catch(() => {});
        await cdp.send('DOM.enable', {}, cdpSessionId).catch(() => {});
        await cdp.send('Accessibility.enable', {}, cdpSessionId).catch(() => {});
      }

      if (s.privacyMode) {
        await redactPasswordInputsInDom(cdp, cdpSessionId);
      }
      s.cdp = cdp;
      s.targetId = targetId;
      s.cdpSessionId = cdpSessionId;
      s.runner = 'playwright';
      s.isolatedInMicroVm = Boolean(cdp.isolatedInMicroVm);
      s.lastActivityAt = Date.now();
      return true;
    } catch {
      if (cdp) await cdp.close().catch(() => {});
      return false;
    }
  };

  const startSessionScreencast = async s => {
    if (!s?.cdp || !s?.cdpSessionId || s.screencastActive) return;
    s.screencastActive = true;
    let lastPrivacySweepAt = 0;

    const listener = async msg => {
      if (msg.sessionId !== s.cdpSessionId) return;
      if (msg.method === 'Page.screencastFrame') {
        const frameData = String(msg.params?.data || '');
        const ackId = msg.params?.sessionId;
        if (ackId !== undefined) {
          void s.cdp.send('Page.screencastFrameAck', { sessionId: ackId }, s.cdpSessionId).catch(() => {});
        }
        if (!frameData) return;
        const now = Date.now();
        s.lastActivityAt = now;
        if (s.privacyMode && now - lastPrivacySweepAt > 900) {
          lastPrivacySweepAt = now;
          void redactPasswordInputsInDom(s.cdp, s.cdpSessionId);
          void inspectActiveElementSensitivity(s);
        }
        const meta = msg.params?.metadata || {};
        broadcastToSessionSubscribers(s, {
          type: 'frame',
          data: frameData,
          mimeType: 'image/jpeg',
          width: Number(meta.deviceWidth || TAKEOVER_VIEWPORT_WIDTH),
          height: Number(meta.deviceHeight || TAKEOVER_VIEWPORT_HEIGHT),
          url: s.url,
          title: s.title,
          privacyMode: Boolean(s.privacyMode),
          sensitiveFocused: Boolean(s.sensitiveFocused),
          ts: now,
        });
      } else if (msg.method === 'Page.frameNavigated' && msg.params?.frame?.parentId === undefined) {
        const navUrl = String(msg.params?.frame?.url || '');
        if (navUrl && navUrl !== 'about:blank') {
          s.url = navUrl;
          s.updatedAt = new Date().toISOString();
          if (s.privacyMode) void redactPasswordInputsInDom(s.cdp, s.cdpSessionId);
          persistSessionRecord(s);
          broadcastToSessionSubscribers(s, {
            type: 'meta',
            session: getSessionPublicState(s.sessionId),
          });
        }
      }
    };

    s.screencastListener = listener;
    s.cdp.eventListeners.add(listener);

    try {
      await s.cdp.send(
        'Page.startScreencast',
        {
          format: 'jpeg',
          quality: 68,
          maxWidth: TAKEOVER_VIEWPORT_WIDTH,
          maxHeight: TAKEOVER_VIEWPORT_HEIGHT,
          everyNthFrame: 1,
        },
        s.cdpSessionId
      );
      if (s.privacyMode) await redactPasswordInputsInDom(s.cdp, s.cdpSessionId);
      const initialDataUrl = await captureCdpViewportPreview(s.cdp, s.cdpSessionId, { redactPasswords: Boolean(s.privacyMode) });
      if (initialDataUrl) {
        s.screenshotDataUrl = initialDataUrl;
        const b64 = initialDataUrl.replace(/^data:image\/jpeg;base64,/, '');
        broadcastToSessionSubscribers(s, {
          type: 'frame',
          data: b64,
          mimeType: 'image/jpeg',
          width: TAKEOVER_VIEWPORT_WIDTH,
          height: TAKEOVER_VIEWPORT_HEIGHT,
          url: s.url,
          title: s.title,
          privacyMode: Boolean(s.privacyMode),
          sensitiveFocused: Boolean(s.sensitiveFocused),
          ts: Date.now(),
        });
      }
    } catch {
      s.screencastActive = false;
      if (s.screencastListener) {
        s.cdp.eventListeners.delete(s.screencastListener);
        s.screencastListener = null;
      }
    }
  };

  const stopSessionScreencast = async s => {
    if (!s) return;
    s.screencastActive = false;
    if (s.cdp && s.screencastListener) {
      s.cdp.eventListeners.delete(s.screencastListener);
      s.screencastListener = null;
    }
    if (s.cdp && s.cdpSessionId) {
      await s.cdp.send('Page.stopScreencast', {}, s.cdpSessionId).catch(() => {});
    }
  };

  const attachStreamSubscriber = async (sessionId, ws) => {
    const s = getOrHydrateSession(sessionId);
    if (!s) {
      sendWsPayload(ws, { type: 'error', error: 'Browser takeover session not found.' });
      return { ok: false, error: 'Browser takeover session not found.' };
    }
    s.subscribers = s.subscribers || new Set();
    s.subscribers.add(ws);
    s.lastActivityAt = Date.now();

    const cdpReady = await ensureLiveCdpSession(s);
    sendWsPayload(ws, {
      type: 'meta',
      session: getSessionPublicState(s.sessionId),
      maxFps: TAKEOVER_STREAM_DEFAULT_MAX_FPS,
    });

    if (!cdpReady) {
      sendWsPayload(ws, {
        type: 'stream_unavailable',
        reason: detectBrowserCapability().reason || 'chromium_unavailable',
        screenshotDataUrl: s.screenshotDataUrl || '',
      });
      return { ok: true, streamActive: false };
    }

    await startSessionScreencast(s);
    persistSessionRecord(s);
    return { ok: true, streamActive: Boolean(s.screencastActive) };
  };

  const detachStreamSubscriber = async (sessionId, ws) => {
    const s = sessions.get(String(sessionId || '').trim());
    if (!s || !s.subscribers) return;
    s.subscribers.delete(ws);
    if (s.subscribers.size === 0) {
      await stopSessionScreencast(s);
    }
  };

  /**
   * Dispatch live interactive pointer/keyboard/navigation/privacy controls over WebSocket.
   * Never stores, echoes, or logs keystrokes or masked inputs anywhere.
   */
  const dispatchLiveInput = async (sessionId, rawMsg) => {
    const s = getOrHydrateSession(sessionId);
    if (!s) return { ok: false, error: 'Browser takeover session not found.' };
    const parsed = sanitizeTakeoverControlMessage(rawMsg);
    if (!parsed.ok) return parsed;

    if (parsed.type === 'ping') {
      return { ok: true, type: 'pong', ts: Date.now() };
    }

    s.lastActivityAt = Date.now();
    s.updatedAt = new Date().toISOString();

    if (parsed.type === 'privacy') {
      s.privacyMode = Boolean(parsed.privacyMode);
      if (s.cdp && s.cdpSessionId) {
        if (s.privacyMode) await redactPasswordInputsInDom(s.cdp, s.cdpSessionId);
        else await restoreRedactedPasswordInputsInDom(s.cdp, s.cdpSessionId);
        try {
          const refreshedShot = await captureCdpViewportPreview(s.cdp, s.cdpSessionId, {
            redactPasswords: Boolean(s.privacyMode),
          });
          if (refreshedShot) s.screenshotDataUrl = refreshedShot;
        } catch (_err) {
          logSwallowed('server-browser:L2846', _err);
        }
      }
      persistSessionRecord(s);
      broadcastToSessionSubscribers(s, {
        type: 'privacy_state',
        privacyMode: Boolean(s.privacyMode),
        sensitiveFocused: Boolean(s.sensitiveFocused),
      });
      return {
        ok: true,
        privacyMode: Boolean(s.privacyMode),
        sensitiveFocused: Boolean(s.sensitiveFocused),
        session: getSessionPublicState(s.sessionId),
      };
    }

    if (s.controller !== 'human') {
      return { ok: false, error: 'Session is under agent control. Open Take Control before sending live inputs.' };
    }

    const ready = await ensureLiveCdpSession(s);
    if (!ready || !s.cdp || !s.cdpSessionId) {
      return { ok: false, error: 'Live Chromium viewport is unavailable for this session.' };
    }

    if (parsed.type === 'mouse') {
      const payload = {
        type: parsed.subtype,
        x: parsed.x,
        y: parsed.y,
        button: parsed.button,
        clickCount: parsed.clickCount,
        modifiers: parsed.modifiers,
      };
      if (parsed.subtype === 'mouseWheel') {
        payload.deltaX = parsed.deltaX;
        payload.deltaY = parsed.deltaY;
      }
      await s.cdp.send('Input.dispatchMouseEvent', payload, s.cdpSessionId).catch(() => {});
      if (parsed.subtype === 'mouseReleased') {
        const sensitive = await inspectActiveElementSensitivity(s);
        if (sensitive && !s.privacyMode) {
          s.privacyMode = true;
          await redactPasswordInputsInDom(s.cdp, s.cdpSessionId);
        }
        broadcastToSessionSubscribers(s, {
          type: 'privacy_state',
          privacyMode: Boolean(s.privacyMode),
          sensitiveFocused: sensitive,
        });
      }
      return { ok: true, type: 'mouse' };
    }

    if (parsed.type === 'key') {
      const sensitive = await inspectActiveElementSensitivity(s);
      if (sensitive && !s.privacyMode) {
        s.privacyMode = true;
        await redactPasswordInputsInDom(s.cdp, s.cdpSessionId);
        broadcastToSessionSubscribers(s, {
          type: 'privacy_state',
          privacyMode: true,
          sensitiveFocused: true,
        });
      }
      const cdpType = parsed.subtype === 'keyDown' ? 'keyDown' : parsed.subtype === 'keyUp' ? 'keyUp' : 'char';
      const keyPayload = {
        type: cdpType,
        modifiers: parsed.modifiers,
        ...(parsed.key ? { key: parsed.key } : {}),
        ...(parsed.code ? { code: parsed.code } : {}),
        ...(parsed.text && cdpType !== 'keyUp' ? { text: parsed.text, unmodifiedText: parsed.text } : {}),
        ...(parsed.windowsVirtualKeyCode ? { windowsVirtualKeyCode: parsed.windowsVirtualKeyCode, nativeVirtualKeyCode: parsed.windowsVirtualKeyCode } : {}),
      };
      await s.cdp.send('Input.dispatchKeyEvent', keyPayload, s.cdpSessionId).catch(() => {});
      return { ok: true, type: 'key', keystrokesRecorded: false };
    }

    if (parsed.type === 'masked_input') {
      s.privacyMode = true;
      await redactPasswordInputsInDom(s.cdp, s.cdpSessionId);
      await s.cdp.send('Input.insertText', { text: String(parsed.text || '') }, s.cdpSessionId).catch(() => {});
      if (parsed.pressEnter) {
        await s.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, s.cdpSessionId).catch(() => {});
        await s.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, s.cdpSessionId).catch(() => {});
      }
      return { ok: true, type: 'masked_input', keystrokesRecorded: false, passwordRedacted: true };
    }

    if (parsed.type === 'nav') {
      if (parsed.action === 'back') {
        await evaluateInSession(s.cdp, s.cdpSessionId, 'history.back()').catch(() => {});
      } else if (parsed.action === 'forward') {
        await evaluateInSession(s.cdp, s.cdpSessionId, 'history.forward()').catch(() => {});
      } else if (parsed.action === 'reload') {
        await s.cdp.send('Page.reload', { ignoreCache: false }, s.cdpSessionId).catch(() => {});
      }
      if (parsed.action !== 'refresh_frame') {
        await waitForPageSettled(s.cdp, s.cdpSessionId, { minSettleMs: 60, idleWindowMs: 120, maxWaitMs: 650 });
      }
      if (s.privacyMode) await redactPasswordInputsInDom(s.cdp, s.cdpSessionId);
      const shot = await captureCdpViewportPreview(s.cdp, s.cdpSessionId, { redactPasswords: Boolean(s.privacyMode) });
      const meta = await evaluateInSession(
        s.cdp,
        s.cdpSessionId,
        `({ url: location.href, title: document.title || '' })`
      ).catch(() => null);
      if (meta?.url) {
        const chk = validatePublicWebUrl(meta.url, { allowLoopbackForTest });
        if (chk.ok) s.url = chk.url;
      }
      if (meta?.title) s.title = meta.title;
      s.interactiveElements = await collectAxElementsAndAnnotateSom(s.cdp, s.cdpSessionId, { includeSomOverlays: false }).catch(() => s.interactiveElements);
      if (shot) {
        s.screenshotDataUrl = shot;
        const b64 = shot.replace(/^data:image\/jpeg;base64,/, '');
        broadcastToSessionSubscribers(s, {
          type: 'frame',
          data: b64,
          mimeType: 'image/jpeg',
          width: TAKEOVER_VIEWPORT_WIDTH,
          height: TAKEOVER_VIEWPORT_HEIGHT,
          url: s.url,
          title: s.title,
          privacyMode: Boolean(s.privacyMode),
          sensitiveFocused: Boolean(s.sensitiveFocused),
          ts: Date.now(),
        });
      }
      persistSessionRecord(s);
      broadcastToSessionSubscribers(s, { type: 'meta', session: getSessionPublicState(s.sessionId) });
      return { ok: true, type: 'nav', session: getSessionPublicState(s.sessionId) };
    }

    return { ok: false, error: 'Unhandled control frame.' };
  };

  const openOrParkSession = async ({
    sessionId = '',
    runId = '',
    jobId = '',
    threadId = '',
    workspaceId = 'default',
    url = '',
    title = '',
    controller = 'human',
    reason = 'login_or_2fa_wall',
    screenshotDataUrl = '',
    interactiveElements = [],
  } = {}) => {
    const cleanId = String(sessionId || `bsess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 64);
    const ctrlMode = controller === 'agent' ? 'agent' : 'human';
    const handoffDownloadsDir = resolveDownloadsDir(workspaceId);
    const nowIso = new Date().toISOString();
    const existing = sessions.get(cleanId);

    let cdp = existing?.cdp && isCdpAlive(existing.cdp) ? existing.cdp : null;
    let cdpSessionId = cdp ? (existing?.cdpSessionId || '') : '';
    let targetId = cdp ? (existing?.targetId || '') : '';
    let runner = existing?.runner || 'http-fallback';
    let finalScreenshot = screenshotDataUrl || existing?.screenshotDataUrl || '';
    let finalElements = Array.isArray(interactiveElements) && interactiveElements.length
      ? interactiveElements
      : (existing?.interactiveElements || []);
    let finalTitle = title || existing?.title || '';
    let finalUrl = url || existing?.url || '';

    const canUseMicroVmBrowser = Boolean(activeRuntimeAdapter?.isAvailable?.() && typeof activeRuntimeAdapter.openTenantBrowserCdp === 'function');
    const cap = detectBrowserCapability();
    if (((cap.browserRunner === 'playwright' && cap.executablePath) || canUseMicroVmBrowser) && finalUrl && (!cdp || (url && url !== existing?.url))) {
      try {
        if (!cdp) {
          cdp = await acquireTenantCdpTransport({
            workspaceId,
            sessionId: cleanId,
            allowLoopback: allowLoopbackForTest,
            downloadsDir: handoffDownloadsDir,
          });
          if (cdp) {
            const created = await cdp.send('Target.createTarget', { url: 'about:blank' });
            targetId = created.targetId;
            const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
            cdpSessionId = attached.sessionId;
            await cdp.send(
              'Emulation.setDeviceMetricsOverride',
              { width: TAKEOVER_VIEWPORT_WIDTH, height: TAKEOVER_VIEWPORT_HEIGHT, deviceScaleFactor: 1, mobile: false },
              cdpSessionId
            ).catch(() => {});
          }
        }
        if (cdp && cdpSessionId) {
          await navigatePageWithEgressGuard(cdp, cdpSessionId, finalUrl, { allowLoopbackForTest });
          runner = 'playwright';
          finalElements = await collectAxElementsAndAnnotateSom(cdp, cdpSessionId, { includeSomOverlays: false });
          if (!finalScreenshot) {
            finalScreenshot = await captureCdpViewportPreview(cdp, cdpSessionId, { redactPasswords: true });
          }
          const meta = await evaluateInSession(
            cdp,
            cdpSessionId,
            `({ url: location.href, title: document.title || '' })`
          ).catch(() => null);
          if (meta?.url) finalUrl = meta.url;
          if (meta?.title) finalTitle = meta.title;
        }
      } catch {
        if (cdp && !existing?.cdp) {
          await cdp.close().catch(() => {});
          cdp = null;
          targetId = '';
          cdpSessionId = '';
        }
      }
    }

    const cleanWsDir = String(workspaceId || existing?.workspaceId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'default';
    const record = {
      sessionId: cleanId,
      runId: String(runId || existing?.runId || ''),
      jobId: String(jobId || existing?.jobId || ''),
      threadId: String(threadId || existing?.threadId || ''),
      workspaceId: String(workspaceId || existing?.workspaceId || 'default'),
      url: String(finalUrl || ''),
      title: String(finalTitle || finalUrl || 'Browser Session'),
      controller: ctrlMode,
      privacyMode: ctrlMode === 'human',
      reason: String(reason || ''),
      runner,
      cdp,
      targetId,
      cdpSessionId,
      screenshotDataUrl: String(finalScreenshot || ''),
      interactiveElements: finalElements,
      handoffDownloadsDir,
      profileDir: path.join(effectiveProfilesRoot, cleanWsDir, cleanId),
      subscribers: existing?.subscribers || new Set(),
      screencastActive: Boolean(existing?.screencastActive),
      screencastListener: existing?.screencastListener || null,
      sensitiveFocused: Boolean(existing?.sensitiveFocused),
      lastActivityAt: Date.now(),
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    sessions.set(cleanId, record);
    persistSessionRecord(record);
    return getSessionPublicState(cleanId);
  };

  /**
   * Perform a human-controlled action in Privacy Mode:
   * NEVER stores `text`, keystrokes (`Input.insertText`), or password values in trace/logs.
   */
  const performHumanAction = async (
    sessionId,
    { action = 'click', selector = '', somId = 0, backendNodeId = 0, text = '', isPassword = false, privacyMode } = {}
  ) => {
    const s = getOrHydrateSession(sessionId);
    if (!s) return { ok: false, error: 'Browser takeover session not found.' };
    if (s.controller !== 'human') {
      return { ok: false, error: 'Session is not currently under human control.' };
    }
    const cleanAction = String(action || 'click').toLowerCase();
    const requestedPrivacy =
      typeof privacyMode === 'boolean'
        ? privacyMode
        : typeof s.privacyMode === 'boolean'
          ? s.privacyMode
          : true;
    const effectivePrivacy = Boolean(requestedPrivacy || isPassword || s.sensitiveFocused);
    s.privacyMode = effectivePrivacy;
    s.lastActivityAt = Date.now();
    s.updatedAt = new Date().toISOString();

    if (!s.cdp && s.url) {
      await ensureLiveCdpSession(s);
    }

    if (s.cdp && s.cdpSessionId) {
      if (cleanAction === 'insert_text' || (cleanAction === 'fill' && isPassword)) {
        const targetSpec = resolveInteractiveTargetSpec({ selector, somId, backendNodeId }, s.interactiveElements);
        if (targetSpec.backendNodeId || targetSpec.selector) {
          await performInteractiveDomAction(s.cdp, s.cdpSessionId, {
            action: 'click',
            selector: targetSpec.selector,
            backendNodeId: targetSpec.backendNodeId,
          }).catch(() => {});
        }
        await s.cdp.send('Input.insertText', { text: String(text || '') }, s.cdpSessionId).catch(() => {});
      } else {
        const targetSpec = resolveInteractiveTargetSpec({ selector, somId, backendNodeId }, s.interactiveElements);
        await performInteractiveDomAction(s.cdp, s.cdpSessionId, {
          action: cleanAction === 'insert_text' ? 'fill' : cleanAction,
          selector: targetSpec.selector,
          backendNodeId: targetSpec.backendNodeId,
          value: String(text || ''),
        }).catch(() => {});
      }
      await waitForPageSettled(s.cdp, s.cdpSessionId, { minSettleMs: 60, idleWindowMs: 120, maxWaitMs: 650 });
      s.interactiveElements = await collectAxElementsAndAnnotateSom(s.cdp, s.cdpSessionId, { includeSomOverlays: false });
      s.screenshotDataUrl = await captureCdpViewportPreview(s.cdp, s.cdpSessionId, {
        redactPasswords: effectivePrivacy,
      });
      const meta = await evaluateInSession(
        s.cdp,
        s.cdpSessionId,
        `({ url: location.href, title: document.title || '' })`
      ).catch(() => null);
      if (meta?.url) s.url = meta.url;
      if (meta?.title) s.title = meta.title;
      if (s.screenshotDataUrl) {
        broadcastToSessionSubscribers(s, {
          type: 'frame',
          data: s.screenshotDataUrl.replace(/^data:image\/jpeg;base64,/, ''),
          mimeType: 'image/jpeg',
          width: TAKEOVER_VIEWPORT_WIDTH,
          height: TAKEOVER_VIEWPORT_HEIGHT,
          url: s.url,
          title: s.title,
          privacyMode: effectivePrivacy,
          sensitiveFocused: Boolean(s.sensitiveFocused),
          ts: Date.now(),
        });
      }
    }

    persistSessionRecord(s);

    return {
      ok: true,
      privacyMode: effectivePrivacy,
      keystrokesRecorded: false,
      passwordRedacted: Boolean(effectivePrivacy || isPassword),
      action: cleanAction,
      session: getSessionPublicState(s.sessionId),
    };
  };

  const handBackToAgent = async sessionId => {
    const s = getOrHydrateSession(sessionId);
    if (!s) return { ok: false, error: 'Browser takeover session not found.' };
    s.controller = 'agent';
    s.privacyMode = false;
    s.lastActivityAt = Date.now();
    s.updatedAt = new Date().toISOString();
    await stopSessionScreencast(s);
    if (s.cdp && s.cdpSessionId) {
      s.screenshotDataUrl = await captureCdpViewportPreview(s.cdp, s.cdpSessionId, { redactPasswords: true });
    }
    persistSessionRecord(s);
    broadcastToSessionSubscribers(s, { type: 'handback', session: getSessionPublicState(s.sessionId) });
    return { ok: true, session: getSessionPublicState(s.sessionId) };
  };

  const closeSession = async sessionId => {
    const cleanId = String(sessionId || '').trim();
    const s = getOrHydrateSession(cleanId);
    if (!s) return { ok: false };
    await stopSessionScreencast(s);
    if (s.subscribers) {
      for (const ws of s.subscribers) {
        sendWsPayload(ws, { type: 'closed', sessionId: cleanId });
        try { ws.close(); } catch (_err) { logSwallowed('server-browser:L3198', _err); }
      }
      s.subscribers.clear();
    }
    sessions.delete(cleanId);
    activeStore?.deleteBrowserSession?.(cleanId);
    if (s.cdp) await s.cdp.close().catch(() => {});
    if (s.profileDir && fs.existsSync(s.profileDir) && s.profileDir.startsWith(effectiveProfilesRoot)) {
      try { fs.rmSync(s.profileDir, { recursive: true, force: true }); } catch (_err) { logSwallowed('server-browser:L3206', _err); }
    }
    return { ok: true, sessionId: cleanId };
  };

  const injectCredentialsIntoSession = async (
    sessionId = '',
    {
      url = '',
      allowedOrigins = [],
      entry = null,
      username = '',
      password = '',
      totp = '',
      fieldTypes = ['username', 'password'],
      selectors = {},
      submitAfterFill = false,
      cdpOverride = null,
    } = {}
  ) => {
    const cleanOrigins = Array.isArray(allowedOrigins) && allowedOrigins.length
      ? allowedOrigins
      : (Array.isArray(entry?.allowedOrigins) ? entry.allowedOrigins : []);
    if (url && !isOriginAllowedForCredential(url, cleanOrigins)) {
      return buildCredentialFillToolResult({
        ok: false,
        entry,
        origin: url,
        error: `Origin guard blocked credential injection: "${url}" is outside allowedOrigins.`,
      });
    }

    let cdp = cdpOverride?.cdp || null;
    let cdpSessionId = cdpOverride?.cdpSessionId || '';
    let s = null;

    if (!cdp) {
      let targetSessionId = String(sessionId || '').trim();
      s = targetSessionId ? getOrHydrateSession(targetSessionId) : null;
      if (!s) {
        const parked = await openOrParkSession({
          sessionId: targetSessionId,
          url,
          controller: 'agent',
          reason: 'credential_injection',
        });
        targetSessionId = parked.sessionId;
        s = sessions.get(targetSessionId) || getOrHydrateSession(targetSessionId);
      }
      if (!s) {
        return buildCredentialFillToolResult({
          ok: false,
          entry,
          origin: url,
          error: 'Could not initialize isolated Chromium session for credential injection.',
        });
      }
      if (!s.cdp || !s.cdpSessionId) {
        await ensureLiveCdpSession(s);
      }
      if (!s.cdp || !s.cdpSessionId) {
        return buildCredentialFillToolResult({
          ok: false,
          entry,
          origin: url,
          error: 'Headless Chromium is unavailable on this runtime for live CDP credential injection.',
        });
      }
      if (url && (!s.url || !isOriginAllowedForCredential(s.url, cleanOrigins))) {
        await navigatePageWithEgressGuard(s.cdp, s.cdpSessionId, url, { allowLoopbackForTest });
      }
      s.privacyMode = true;
      cdp = s.cdp;
      cdpSessionId = s.cdpSessionId;
    }

    const liveHref = await evaluateInSession(cdp, cdpSessionId, 'location.href').catch(() => url || s?.url || '');
    if (!isOriginAllowedForCredential(liveHref || url, cleanOrigins)) {
      return buildCredentialFillToolResult({
        ok: false,
        entry,
        origin: liveHref || url,
        error: `Live page origin "${liveHref || url}" failed allowedOrigins verification.`,
      });
    }

    await redactPasswordInputsInDom(cdp, cdpSessionId).catch(() => {});

    const focusDomField = async (kind, customSel = '') => {
      const defaults = {
        username: 'input[autocomplete="username"], input[type="email"], input[name*="user" i], input[name*="email" i], input[id*="user" i], input[id*="email" i], input[type="text"]',
        password: 'input[type="password"], input[autocomplete="current-password"], input[name*="pass" i]',
        totp: 'input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="totp" i], input[id*="otp" i], input[id*="2fa" i]',
      };
      const expr = `(() => {
        const custom = ${JSON.stringify(String(customSel || '').trim())};
        const fallback = ${JSON.stringify(defaults[kind] || 'input')};
        const list = [];
        if (custom) {
          try { const m = document.querySelector(custom); if (m) list.push(m); } catch {}
        }
        if (!list.length) {
          try {
            const cands = Array.from(document.querySelectorAll(fallback));
            for (const c of cands) {
              const r = c.getBoundingClientRect();
              if (!c.disabled && !c.readOnly && (r.width > 0 || r.height > 0 || c.offsetParent !== null)) {
                list.push(c);
                break;
              }
            }
          } catch {}
        }
        const el = list[0];
        if (!el) return false;
        el.focus();
        if (typeof el.select === 'function') { try { el.select(); } catch {} }
        el.value = '';
        return true;
      })()`;
      return Boolean(await evaluateInSession(cdp, cdpSessionId, expr).catch(() => false));
    };

    const requestedTypes = new Set(
      Array.isArray(fieldTypes) && fieldTypes.length ? fieldTypes.map(f => String(f).toLowerCase()) : ['username', 'password']
    );
    const fieldsInjected = [];

    if (requestedTypes.has('username') && username) {
      if (await focusDomField('username', selectors?.usernameSelector)) {
        await cdp.send('Input.insertText', { text: String(username) }, cdpSessionId);
        await evaluateInSession(cdp, cdpSessionId, 'document.activeElement && document.activeElement.dispatchEvent(new Event("input",{bubbles:true}))').catch(() => {});
        fieldsInjected.push('username');
      }
    }
    if (requestedTypes.has('password') && password) {
      if (await focusDomField('password', selectors?.passwordSelector)) {
        await redactPasswordInputsInDom(cdp, cdpSessionId).catch(() => {});
        await cdp.send('Input.insertText', { text: String(password) }, cdpSessionId);
        await evaluateInSession(cdp, cdpSessionId, 'document.activeElement && document.activeElement.dispatchEvent(new Event("input",{bubbles:true}))').catch(() => {});
        fieldsInjected.push('password');
      }
    }
    if (requestedTypes.has('totp') && totp) {
      if (await focusDomField('totp', selectors?.totpSelector)) {
        await cdp.send('Input.insertText', { text: String(totp) }, cdpSessionId);
        await evaluateInSession(cdp, cdpSessionId, 'document.activeElement && document.activeElement.dispatchEvent(new Event("input",{bubbles:true}))').catch(() => {});
        fieldsInjected.push('totp');
      }
    }

    if (submitAfterFill && fieldsInjected.length > 0) {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, cdpSessionId).catch(() => {});
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, cdpSessionId).catch(() => {});
      await new Promise(r => setTimeout(r, 400));
    }

    if (s) {
      s.lastActivityAt = Date.now();
      s.updatedAt = new Date().toISOString();
      await redactPasswordInputsInDom(cdp, cdpSessionId).catch(() => {});
      s.screenshotDataUrl = await captureCdpViewportPreview(cdp, cdpSessionId, { redactPasswords: true }).catch(() => s.screenshotDataUrl);
      s.interactiveElements = await collectAxElementsAndAnnotateSom(cdp, cdpSessionId, { includeSomOverlays: false }).catch(() => s.interactiveElements);
      persistSessionRecord(s);
    }

    return buildCredentialFillToolResult({
      ok: fieldsInjected.length > 0,
      entry,
      origin: liveHref || url,
      fieldsInjected,
      totpGenerated: fieldsInjected.includes('totp'),
      error: fieldsInjected.length > 0 ? '' : 'No matching input fields found on page for credential injection.',
    });
  };

  const prepareCdpInjectionTicket = async ({
    sessionId = '',
    workspaceId = 'default',
    url = '',
    allowedOrigins = [],
    entry = null,
  } = {}) => {
    const cleanOrigins = Array.isArray(allowedOrigins) && allowedOrigins.length
      ? allowedOrigins
      : (Array.isArray(entry?.allowedOrigins) ? entry.allowedOrigins : []);
    if (url && !isOriginAllowedForCredential(url, cleanOrigins)) {
      return {
        ok: false,
        error: `Origin guard blocked credential injection: "${url}" is outside allowedOrigins.`,
      };
    }
    let targetSessionId = String(sessionId || '').trim();
    let s = targetSessionId ? getOrHydrateSession(targetSessionId) : null;
    if (!s) {
      const parked = await openOrParkSession({
        sessionId: targetSessionId,
        workspaceId,
        url,
        controller: 'agent',
        reason: 'credential_injection',
      });
      targetSessionId = parked.sessionId;
      s = sessions.get(targetSessionId) || getOrHydrateSession(targetSessionId);
    }
    if (!s) {
      return { ok: false, error: 'Could not initialize isolated Chromium session for credential injection.' };
    }
    if (!s.cdp || !s.cdpSessionId) {
      await ensureLiveCdpSession(s);
    }
    if (!s.cdp || !s.cdpSessionId) {
      return { ok: false, error: 'Headless Chromium is unavailable on this runtime for live CDP credential injection.' };
    }
    if (url && (!s.url || !isOriginAllowedForCredential(s.url, cleanOrigins))) {
      await navigatePageWithEgressGuard(s.cdp, s.cdpSessionId, url, { allowLoopbackForTest });
    }
    s.privacyMode = true;
    const liveHref = await evaluateInSession(s.cdp, s.cdpSessionId, 'location.href').catch(() => url || s.url || '');
    if (!isOriginAllowedForCredential(liveHref || url, cleanOrigins)) {
      return {
        ok: false,
        error: `Live page origin "${liveHref || url}" failed allowedOrigins verification.`,
      };
    }
    if (!s.cdp.wsUrl) {
      return {
        ok: false,
        noDirectWs: true,
        sessionId: s.sessionId,
        error: 'Session CDP transport does not expose a direct WebSocket endpoint for broker attachment.',
      };
    }
    const ticketId = `cdptkt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    return {
      ok: true,
      sessionId: s.sessionId,
      ticket: {
        ticketId,
        wsUrl: s.cdp.wsUrl,
        targetId: s.targetId || '',
        cdpSessionId: s.cdpSessionId,
        expectedOrigin: liveHref || url,
        expiresAtMs: Date.now() + 20_000,
      },
    };
  };

  const finalizeCredentialInjection = async (sessionId = '', injRes = null) => {
    const s = getOrHydrateSession(sessionId);
    if (s && s.cdp && s.cdpSessionId) {
      s.lastActivityAt = Date.now();
      s.updatedAt = new Date().toISOString();
      await redactPasswordInputsInDom(s.cdp, s.cdpSessionId).catch(() => {});
      s.screenshotDataUrl = await captureCdpViewportPreview(s.cdp, s.cdpSessionId, { redactPasswords: true }).catch(() => s.screenshotDataUrl);
      s.interactiveElements = await collectAxElementsAndAnnotateSom(s.cdp, s.cdpSessionId, { includeSomOverlays: false }).catch(() => s.interactiveElements);
      persistSessionRecord(s);
    }
    return injRes;
  };

  const acquireAgentCdpSession = async ({
    sessionId = '',
    workspaceId = 'default',
    allowLoopbackForTest: allowLoopbackOverride = false,
  } = {}) => {
    const cleanRequestedId = String(sessionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    let s = cleanRequestedId ? getOrHydrateSession(cleanRequestedId) : null;
    if (s && s.controller === 'human') {
      const err = new Error(`Browser session "${cleanRequestedId}" is under human Take Control. Hand control back to agent before automating it.`);
      err.status = 409;
      throw err;
    }
    if (!s) {
      const parked = await openOrParkSession({
        sessionId: cleanRequestedId,
        workspaceId,
        url: '',
        controller: 'agent',
        reason: 'agent_multi_step',
      });
      s = sessions.get(parked.sessionId) || getOrHydrateSession(parked.sessionId);
    }
    const hadLiveCdp = Boolean(s?.cdp && s?.cdpSessionId && isCdpAlive(s.cdp));
    const ready = await ensureLiveCdpSession(s, { allowLoopbackOverride });
    if (!ready || !s?.cdp || !s?.cdpSessionId) {
      throw new ChromiumUnavailableError('Headless Chromium is unavailable to attach agent browser session.', {
        reason: detectBrowserCapability().reason || 'chromium_unavailable',
        canHttpFallback: true,
      });
    }
    s.lastActivityAt = Date.now();
    return {
      session: s,
      cdp: s.cdp,
      cdpSessionId: s.cdpSessionId,
      reusedCdp: hadLiveCdp,
    };
  };

  const updateAgentSessionMetadata = (sessionId, { url = '', title = '', screenshotDataUrl = '', interactiveElements = null } = {}) => {
    const s = getOrHydrateSession(sessionId);
    if (!s) return null;
    if (url) s.url = String(url);
    if (title) s.title = String(title);
    if (screenshotDataUrl) s.screenshotDataUrl = String(screenshotDataUrl);
    if (Array.isArray(interactiveElements)) s.interactiveElements = interactiveElements;
    s.runner = 'playwright';
    s.lastActivityAt = Date.now();
    s.updatedAt = new Date().toISOString();
    persistSessionRecord(s);
    return getSessionPublicState(s.sessionId);
  };

  const reapIdleProcesses = async (nowMs = Date.now()) => {
    let closedCount = 0;
    for (const s of sessions.values()) {
      if (!s.cdp) continue;
      if (s.subscribers && s.subscribers.size > 0 && isCdpAlive(s.cdp)) continue;
      if (!isCdpAlive(s.cdp) || nowMs - (s.lastActivityAt || nowMs) > resolvedIdleTtlMs) {
        await stopSessionScreencast(s).catch(() => {});
        await s.cdp.close().catch(() => {});
        s.cdp = null;
        s.cdpSessionId = '';
        closedCount += 1;
      }
    }
    return closedCount;
  };

  const idleTimer = setInterval(() => {
    void reapIdleProcesses().catch(() => {});
  }, 60_000);
  idleTimer.unref?.();

  const dispose = async () => {
    clearInterval(idleTimer);
    for (const s of sessions.values()) {
      await stopSessionScreencast(s).catch(() => {});
      if (s.cdp) await s.cdp.close().catch(() => {});
      s.cdp = null;
    }
  };

  const setRuntimeAdapter = adapter => {
    activeRuntimeAdapter = adapter || null;
  };

  const shouldIsolatePerTenant = () =>
    Boolean(perTenantEnforced || (activeRuntimeAdapter?.isAvailable?.() && typeof activeRuntimeAdapter.openTenantBrowserCdp === 'function'));

  const getBrowserIsolationStatus = () => {
    const hasWorker = Boolean(activeRuntimeAdapter?.isAvailable?.() && typeof activeRuntimeAdapter.openTenantBrowserCdp === 'function');
    const cap = detectBrowserCapability();
    const browserIsolationMode = hasWorker
      ? 'microvm_per_tenant'
      : isoPolicy.isProduction
        ? 'isolation_blocked'
        : perTenantEnforced
          ? 'per_tenant_subprocess'
          : (cap.browserRunner === 'playwright' ? 'shared_pool_dev' : 'http_fallback');
    return {
      browserIsolationMode,
      sharedPoolDisabled: Boolean(hasWorker || perTenantEnforced || isoPolicy.isProduction),
      microVmBrowserReady: hasWorker,
      activeSessions: sessions.size,
    };
  };

  return {
    attachSessionStore,
    setRuntimeAdapter,
    shouldIsolatePerTenant,
    getBrowserIsolationStatus,
    hydrateFromStore,
    openOrParkSession,
    acquireAgentCdpSession,
    updateAgentSessionMetadata,
    getSessionPublicState,
    listSessions,
    performHumanAction,
    handBackToAgent,
    closeSession,
    attachStreamSubscriber,
    detachStreamSubscriber,
    dispatchLiveInput,
    injectCredentialsIntoSession,
    prepareCdpInjectionTicket,
    finalizeCredentialInjection,
    reapIdleProcesses,
    dispose,
  };
}
