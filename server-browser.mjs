/**
 * Headless / Persistent Chromium CDP Browser Runner & Session Runtime + Outbound Egress Proxy SSRF Guard.
 * Supports:
 * - detectBrowserCapability(): reports 'playwright' (Chromium binary) vs 'http-fallback'
 * - Isolated `--user-data-dir` outside code sandbox workspaces + narrow handoff bridge
 * - Outbound HTTP/HTTPS egress proxy (no CDP `Fetch.enable('*')` latency on subresources)
 * - CDP `Accessibility.getFullAXTree` + Set-of-Mark overlays + stable `backendNodeId` targeting
 * - Persistent `BrowserSessionRuntime` for "Take Control" + Privacy Mode keystroke/password redaction
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import {
  detectLoginOr2faWall,
  extractAxTreeInteractiveElements,
  extractReadableHtmlDocument,
  resolveInteractiveTargetSpec,
  validatePublicWebUrl,
} from './web/lib/web-runner-core.mjs';
import {
  createOutboundEgressProxy,
  resolveAndValidatePublicHost,
} from './server-egress-proxy.mjs';

const DEFAULT_CHROME_CANDIDATES = [
  process.env.CHROME_BIN || '',
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

const SHARED_PROXY_BY_MODE = new Map();

export function resolveChromeExecutablePath() {
  for (const candidate of DEFAULT_CHROME_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      }
    } catch {}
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
  } catch {}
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
          Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.8',
        },
      });

      if ([301, 302, 303, 307, 308].includes(resp.status)) {
        const loc = resp.headers.get('location') || '';
        if (!loc) throw new Error(`Redirect (${resp.status}) missing Location header.`);
        currentUrl = new URL(loc, check.url).toString();
        continue;
      }

      const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
      const bodyText = await resp.text();
      if (!resp.ok) {
        const err = new Error(`Target site returned HTTP ${resp.status}`);
        err.status = resp.status >= 400 && resp.status < 500 ? 400 : 502;
        throw err;
      }
      return {
        finalUrl: check.url,
        status: resp.status,
        contentType,
        body: bodyText.slice(0, 600_000),
      };
    }
    throw new Error('Too many redirects while fetching target URL.');
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

// ---------------------------------------------------------------------------
// Direct CDP Browser Launcher with Isolated Profile + Outbound Egress Proxy
// ---------------------------------------------------------------------------

async function openCdpBrowser(
  executablePath,
  timeoutMs = 12000,
  {
    profileId = '',
    persistent = false,
    allowLoopbackForTest = false,
    downloadsDir = '',
  } = {}
) {
  const profilesRoot = resolveBrowserProfilesRoot();
  const userDataDir = persistent && profileId
    ? path.join(profilesRoot, String(profileId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64))
    : fs.mkdtempSync(path.join(profilesRoot, 'ephemeral-'));
  fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });

  const proxy = await getSharedEgressProxy({ allowLoopbackForTest });

  const args = [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--disable-background-networking',
    '--remote-debugging-port=0',
    `--proxy-server=${proxy.proxyUrl}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];

  const spawnOpts = {
    stdio: ['ignore', 'pipe', 'pipe'],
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
        } catch {}
      }
    }
  });

  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
      seq += 1;
      const id = seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout calling ${method}`));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
    });

  if (downloadsDir) {
    try {
      fs.mkdirSync(downloadsDir, { recursive: true });
      await send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: downloadsDir,
        eventsEnabled: true,
      });
    } catch {}
  }

  const close = async () => {
    for (const p of pending.values()) clearTimeout(p.timer);
    pending.clear();
    try {
      ws.close();
    } catch {}
    try {
      proc.kill('SIGKILL');
    } catch {}
    if (!persistent) {
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      } catch {}
    }
  };

  return { send, eventListeners, close, userDataDir, proxyUrl: proxy.proxyUrl };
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
  try {
    await cdp.send('DOM.enable', {}, sessionId);
    await cdp.send('Accessibility.enable', {}, sessionId);
  } catch {}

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
    await new Promise(r => setTimeout(r, 350));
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
  } catch {}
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
  } catch {}
}

async function collectAxElementsAndAnnotateSom(cdp, sessionId, { includeSomOverlays = false } = {}) {
  let axElements = [];
  try {
    const axTree = await cdp.send('Accessibility.getFullAXTree', { depth: 6 }, sessionId);
    axElements = extractAxTreeInteractiveElements(axTree?.nodes || []).elements;
  } catch {}

  if (!axElements.length) {
    return axElements;
  }

  for (const item of axElements.slice(0, 32)) {
    try {
      const resolved = await cdp.send('DOM.resolveNode', { backendNodeId: item.backendNodeId }, sessionId);
      const objectId = resolved?.object?.objectId;
      if (!objectId) continue;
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
              if (paint) {
                const rect = this.getBoundingClientRect ? this.getBoundingClientRect() : null;
                if (rect && rect.width > 0 && rect.height > 0) {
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
              }
              return { idSelector: id, tag };
            } catch { return null; }
          }`,
        },
        sessionId
      );
      if (meta?.result?.value?.idSelector) {
        item.selector = meta.result.value.idSelector;
      }
      if (meta?.result?.value?.tag) {
        item.tag = meta.result.value.tag;
      }
    } catch {}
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
      merged.push(matchedAx ? { ...h, somId: matchedAx.somId, backendNodeId: matchedAx.backendNodeId } : h);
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
  } catch {}
}

async function captureCdpViewportPreview(cdp, sessionId, { redactPasswords = true } = {}) {
  try {
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false },
      sessionId
    );
  } catch {}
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
      } catch {
        return '';
      }
    }
  } finally {
    if (redactPasswords) {
      await restoreRedactedPasswordInputsInDom(cdp, sessionId);
    }
  }
  return '';
}

async function performInteractiveDomAction(
  cdp,
  sessionId,
  { action, selector = '', backendNodeId = 0, value = '' } = {}
) {
  if (backendNodeId > 0) {
    try {
      const resolved = await cdp.send('DOM.resolveNode', { backendNodeId }, sessionId);
      const objectId = resolved?.object?.objectId;
      if (objectId) {
        const res = await cdp.send(
          'Runtime.callFunctionOn',
          {
            objectId,
            arguments: [{ value: action }, { value: String(value ?? '') }],
            returnByValue: true,
            functionDeclaration: `function(action, value) {
              const el = this;
              if (!el) return { found: false };
              if (typeof el.scrollIntoView === 'function') {
                el.scrollIntoView({ block: 'center', inline: 'center' });
              }
              if (action === 'click') {
                el.click();
              } else if (action === 'fill') {
                el.focus();
                el.value = value;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
              } else if (action === 'select') {
                el.value = value;
                el.dispatchEvent(new Event('change', { bubbles: true }));
              } else if (action === 'submit') {
                const form = el.tagName === 'FORM' ? el : (el.closest ? el.closest('form') : null);
                if (form && typeof form.requestSubmit === 'function') form.requestSubmit(el.tagName === 'BUTTON' ? el : undefined);
                else if (form) form.submit();
                else el.click();
              }
              return { found: true, tagName: el.tagName || '', action, targetedBy: 'backendNodeId' };
            }`,
          },
          sessionId
        );
        if (res?.result?.value?.found) {
          return res.result.value;
        }
      }
    } catch {}
  }

  return evaluateInSession(
    cdp,
    sessionId,
    `(() => {
      const selector = ${JSON.stringify(selector)};
      const action = ${JSON.stringify(action)};
      const value = ${JSON.stringify(String(value ?? ''))};
      const el = selector ? document.querySelector(selector) : null;
      if (!el) return { found: false, error: 'Target element not found: ' + (selector || 'backendNodeId') };
      el.scrollIntoView({ block: 'center', inline: 'center' });
      if (action === 'click') {
        el.click();
      } else if (action === 'fill') {
        el.focus();
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (action === 'select') {
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (action === 'submit') {
        const form = el.tagName === 'FORM' ? el : el.closest('form');
        if (form && typeof form.requestSubmit === 'function') form.requestSubmit(el.tagName === 'BUTTON' ? el : undefined);
        else if (form) form.submit();
        else el.click();
      }
      return { found: true, tagName: el.tagName, action, targetedBy: 'selector' };
    })()`
  );
}

export async function runWebVisualPreview(
  { url = '', selector = '', maxChars = 4000, timeoutMs = 15000, signal = null } = {},
  { allowLoopbackForTest = false } = {}
) {
  const out = await runWebBrowseExtract(
    { url, selector, maxChars, timeoutMs, signal, includeScreenshot: true },
    { allowLoopbackForTest }
  );
  return {
    ok: Boolean(out?.ok),
    runner: out?.runner || 'http-fallback',
    url: out?.url || url,
    title: out?.title || '',
    screenshotDataUrl: out?.screenshotDataUrl || '',
    interactiveElements: Array.isArray(out?.interactiveElements) ? out.interactiveElements : [],
    loginWall: out?.loginWall || { detected: false, reason: '' },
    ...(out?.screenshotDataUrl
      ? {}
      : { previewUnavailableReason: 'Live visual rendering requires headless Chromium; extracted interactive DOM targets instead.' }),
  };
}

export async function runWebBrowseExtract(
  { url = '', selector = '', maxChars = 12000, timeoutMs = 15000, signal = null, includeScreenshot = true } = {},
  { allowLoopbackForTest = false } = {}
) {
  const urlCheck = validatePublicWebUrl(url, { allowLoopbackForTest });
  if (!urlCheck.ok) {
    const err = new Error(urlCheck.error);
    err.status = 400;
    throw err;
  }

  const cap = detectBrowserCapability();
  if (cap.browserRunner === 'playwright' && cap.executablePath) {
    let cdp = null;
    try {
      cdp = await openCdpBrowser(cap.executablePath, Math.min(timeoutMs, 12000), { allowLoopbackForTest });
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await navigatePageWithEgressGuard(cdp, sessionId, urlCheck.url, { timeoutMs, allowLoopbackForTest });

      const selJson = JSON.stringify(String(selector || '').trim());
      const snapshot = await evaluateInSession(
        cdp,
        sessionId,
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

      const axElements = await collectAxElementsAndAnnotateSom(cdp, sessionId, { includeSomOverlays: includeScreenshot });
      const screenshotDataUrl = includeScreenshot
        ? await captureCdpViewportPreview(cdp, sessionId, { redactPasswords: true })
        : '';
      if (includeScreenshot) await clearSomOverlays(cdp, sessionId);

      const extracted = extractReadableHtmlDocument(snapshot?.html || '', finalCheck.url, maxChars);
      const interactiveElements = mergeAxAndHtmlInteractiveElements(axElements, extracted.interactiveElements);
      const loginWall = detectLoginOr2faWall({
        url: finalCheck.url,
        title: snapshot?.title || extracted.title,
        textMarkdown: extracted.textMarkdown,
        interactiveElements,
      });
      return {
        ok: true,
        runner: 'playwright',
        url: finalCheck.url,
        title: snapshot?.title || extracted.title || finalCheck.hostname,
        textMarkdown: extracted.textMarkdown,
        headings: extracted.headings,
        links: extracted.links,
        interactiveElements,
        loginWall,
        ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
      };
    } catch (cdpErr) {
      if (cdpErr?.status === 400) throw cdpErr;
    } finally {
      if (cdp) await cdp.close();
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
    value = '',
    approved = false,
    submitConfirm = false,
    maxChars = 10000,
    timeoutMs = 15000,
  } = {},
  { allowLoopbackForTest = false } = {}
) {
  if (approved !== true) {
    const err = new Error('Explicit user approval (approved: true) is required before running browser interactions.');
    err.status = 403;
    throw err;
  }
  const cleanAction = String(action || '').trim().toLowerCase();
  if (!['click', 'fill', 'select', 'submit'].includes(cleanAction)) {
    const err = new Error(`Unsupported browser action "${cleanAction}". Use click, fill, select, or submit.`);
    err.status = 400;
    throw err;
  }
  const cleanSelector = String(selector || '').trim();
  const cleanSomId = Number(somId) || 0;
  const cleanBackendNodeId = Number(backendNodeId) || 0;
  if (!cleanSelector && !cleanSomId && !cleanBackendNodeId) {
    const err = new Error('Target CSS selector, somId, or backendNodeId is required.');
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

  let cdp = null;
  try {
    cdp = await openCdpBrowser(cap.executablePath, Math.min(timeoutMs, 12000), { allowLoopbackForTest });
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await navigatePageWithEgressGuard(cdp, sessionId, urlCheck.url, { timeoutMs, allowLoopbackForTest });

    const preAxElements = await collectAxElementsAndAnnotateSom(cdp, sessionId, { includeSomOverlays: false });
    const targetSpec = resolveInteractiveTargetSpec(
      { selector: cleanSelector, somId: cleanSomId, backendNodeId: cleanBackendNodeId },
      preAxElements
    );

    const stepResult = await performInteractiveDomAction(cdp, sessionId, {
      action: cleanAction,
      selector: targetSpec.selector,
      backendNodeId: targetSpec.backendNodeId,
      value,
    });

    if (!stepResult?.found) {
      return {
        ok: false,
        runner: 'playwright',
        url: urlCheck.url,
        error: stepResult?.error || 'Target element not found on page.',
      };
    }

    await new Promise(r => setTimeout(r, 900));
    const snapshot = await evaluateInSession(
      cdp,
      sessionId,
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

    const postAxElements = await collectAxElementsAndAnnotateSom(cdp, sessionId, { includeSomOverlays: true });
    const screenshotDataUrl = await captureCdpViewportPreview(cdp, sessionId, { redactPasswords: true });
    await clearSomOverlays(cdp, sessionId);
    const extracted = extractReadableHtmlDocument(snapshot?.html || '', finalCheck.url, maxChars);
    const interactiveElements = mergeAxAndHtmlInteractiveElements(postAxElements, extracted.interactiveElements);
    return {
      ok: true,
      runner: 'playwright',
      action: cleanAction,
      selector: targetSpec.selector || `som:${targetSpec.somId || targetSpec.backendNodeId}`,
      url: finalCheck.url,
      title: snapshot?.title || extracted.title || finalCheck.hostname,
      textMarkdown: extracted.textMarkdown,
      interactiveElements,
      ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
    };
  } finally {
    if (cdp) await cdp.close();
  }
}

// ---------------------------------------------------------------------------
// Persistent BrowserSessionRuntime for Take Control + Privacy Mode
// ---------------------------------------------------------------------------

export function createBrowserSessionRuntime({
  sandboxRuntime = null,
  profilesRoot = '',
  allowLoopbackForTest = false,
} = {}) {
  const sessions = new Map();
  const effectiveProfilesRoot = profilesRoot || resolveBrowserProfilesRoot();

  const resolveDownloadsDir = workspaceId => {
    try {
      return sandboxRuntime?.getHandoffDirs?.(workspaceId)?.downloadsDir || '';
    } catch {
      return '';
    }
  };

  const getSessionPublicState = sessionId => {
    const id = String(sessionId || '').trim();
    const s = sessions.get(id);
    if (!s) return null;
    return {
      sessionId: s.sessionId,
      runId: s.runId,
      jobId: s.jobId,
      threadId: s.threadId,
      workspaceId: s.workspaceId,
      url: s.url,
      title: s.title,
      controller: s.controller,
      privacyMode: s.controller === 'human' || Boolean(s.privacyMode),
      reason: s.reason || '',
      runner: s.runner || 'http-fallback',
      screenshotDataUrl: s.screenshotDataUrl || '',
      interactiveElements: Array.isArray(s.interactiveElements) ? s.interactiveElements : [],
      handoffDownloadsDir: s.handoffDownloadsDir || '',
      profileDir: s.profileDir || effectiveProfilesRoot,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  };

  const listSessions = () => Array.from(sessions.keys()).map(k => getSessionPublicState(k)).filter(Boolean);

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

    let cdp = null;
    let cdpSessionId = '';
    let runner = 'http-fallback';
    let finalScreenshot = screenshotDataUrl;
    let finalElements = Array.isArray(interactiveElements) ? interactiveElements : [];
    let finalTitle = title;
    let finalUrl = url;

    const cap = detectBrowserCapability();
    if (cap.browserRunner === 'playwright' && cap.executablePath && url) {
      try {
        cdp = await openCdpBrowser(cap.executablePath, 12000, {
          profileId: cleanId,
          persistent: true,
          allowLoopbackForTest,
          downloadsDir: handoffDownloadsDir,
        });
        const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
        const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        cdpSessionId = attached.sessionId;
        await navigatePageWithEgressGuard(cdp, cdpSessionId, url, { allowLoopbackForTest });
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
      } catch {
        if (cdp) {
          await cdp.close().catch(() => {});
          cdp = null;
        }
      }
    }

    const record = {
      sessionId: cleanId,
      runId: String(runId || ''),
      jobId: String(jobId || ''),
      threadId: String(threadId || ''),
      workspaceId: String(workspaceId || 'default'),
      url: String(finalUrl || ''),
      title: String(finalTitle || finalUrl || 'Browser Session'),
      controller: ctrlMode,
      privacyMode: ctrlMode === 'human',
      reason: String(reason || ''),
      runner,
      cdp,
      cdpSessionId,
      screenshotDataUrl: String(finalScreenshot || ''),
      interactiveElements: finalElements,
      handoffDownloadsDir,
      profileDir: path.join(effectiveProfilesRoot, cleanId),
      createdAt: sessions.get(cleanId)?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    sessions.set(cleanId, record);
    return getSessionPublicState(cleanId);
  };

  /**
   * Perform a human-controlled action in Privacy Mode:
   * NEVER stores `text`, keystrokes (`Input.insertText`), or password values in trace/logs.
   */
  const performHumanAction = async (
    sessionId,
    { action = 'click', selector = '', somId = 0, backendNodeId = 0, text = '', isPassword = false } = {}
  ) => {
    const s = sessions.get(String(sessionId || ''));
    if (!s) return { ok: false, error: 'Browser takeover session not found.' };
    if (s.controller !== 'human') {
      return { ok: false, error: 'Session is not currently under human control.' };
    }
    const cleanAction = String(action || 'click').toLowerCase();
    s.privacyMode = true;
    s.updatedAt = new Date().toISOString();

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
        // Dispatch via CDP Input.insertText directly WITHOUT storing or echoing keystrokes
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
      await new Promise(r => setTimeout(r, 350));
      s.interactiveElements = await collectAxElementsAndAnnotateSom(s.cdp, s.cdpSessionId, { includeSomOverlays: false });
      s.screenshotDataUrl = await captureCdpViewportPreview(s.cdp, s.cdpSessionId, { redactPasswords: true });
      const meta = await evaluateInSession(
        s.cdp,
        s.cdpSessionId,
        `({ url: location.href, title: document.title || '' })`
      ).catch(() => null);
      if (meta?.url) s.url = meta.url;
      if (meta?.title) s.title = meta.title;
    }

    // Strict Privacy Mode return: never return keystroke text / password content
    return {
      ok: true,
      privacyMode: true,
      keystrokesRecorded: false,
      passwordRedacted: true,
      action: cleanAction,
      session: getSessionPublicState(s.sessionId),
    };
  };

  const handBackToAgent = async sessionId => {
    const s = sessions.get(String(sessionId || ''));
    if (!s) return { ok: false, error: 'Browser takeover session not found.' };
    s.controller = 'agent';
    s.privacyMode = false;
    s.updatedAt = new Date().toISOString();
    if (s.cdp && s.cdpSessionId) {
      s.screenshotDataUrl = await captureCdpViewportPreview(s.cdp, s.cdpSessionId, { redactPasswords: true });
    }
    return { ok: true, session: getSessionPublicState(s.sessionId) };
  };

  const closeSession = async sessionId => {
    const s = sessions.get(String(sessionId || ''));
    if (!s) return { ok: false };
    sessions.delete(String(sessionId));
    if (s.cdp) await s.cdp.close().catch(() => {});
    return { ok: true, sessionId };
  };

  return {
    openOrParkSession,
    getSessionPublicState,
    listSessions,
    performHumanAction,
    handBackToAgent,
    closeSession,
  };
}
