/**
 * Zero-external-dependency Chromium CDP Headless Browser Runner + HTTP SSRF Fallback.
 * Supports:
 * - detectBrowserCapability(): reports 'playwright' (Chromium binary) vs 'http-fallback'
 * - runWebBrowseExtract(): read-only navigation & Markdown/DOM extraction with SSRF guard
 * - runWebInteractiveStep(): HITL-gated single DOM interaction (click/fill/select/submit)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import {
  extractReadableHtmlDocument,
  validatePublicWebUrl,
} from './web/lib/web-runner-core.mjs';

const DEFAULT_CHROME_CANDIDATES = [
  process.env.CHROME_BIN || '',
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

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
 * and when Chromium fails to spawn.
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
// Minimal Direct CDP Session over WebSocket (`ws`)
// ---------------------------------------------------------------------------

async function openCdpBrowser(executablePath, timeoutMs = 12000) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-chrome-'));
  const args = [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--disable-background-networking',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];

  const proc = spawn(executablePath, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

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

  const close = async () => {
    for (const p of pending.values()) clearTimeout(p.timer);
    pending.clear();
    try {
      ws.close();
    } catch {}
    try {
      proc.kill('SIGKILL');
    } catch {}
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  };

  return { send, eventListeners, close };
}

async function navigatePageWithSsrfGuard(
  cdp,
  sessionId,
  targetUrl,
  { timeoutMs = 15000, allowLoopbackForTest = false } = {}
) {
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);

  let ssrfBlockedError = '';
  let loadResolve = null;
  const loadPromise = new Promise(r => {
    loadResolve = r;
  });

  const onEvent = async msg => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Fetch.requestPaused') {
      const reqId = msg.params?.requestId;
      const reqUrl = String(msg.params?.request?.url || '');
      const isSpecial = reqUrl === 'about:blank' || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:');
      if (!isSpecial) {
        const chk = validatePublicWebUrl(reqUrl, { allowLoopbackForTest });
        if (!chk.ok) {
          ssrfBlockedError = chk.error;
          try {
            await cdp.send('Fetch.failRequest', { requestId: reqId, errorReason: 'AccessDenied' }, sessionId);
          } catch {}
          if (loadResolve) loadResolve();
          return;
        }
      }
      try {
        await cdp.send('Fetch.continueRequest', { requestId: reqId }, sessionId);
      } catch {}
    } else if (msg.method === 'Page.loadEventFired') {
      if (loadResolve) loadResolve();
    }
  };
  cdp.eventListeners.add(onEvent);

  try {
    await cdp.send('Page.navigate', { url: targetUrl }, sessionId);
    await Promise.race([
      loadPromise,
      new Promise(r => setTimeout(r, Math.max(2500, Number(timeoutMs) || 15000))),
    ]);
    await new Promise(r => setTimeout(r, 350));
    if (ssrfBlockedError) {
      const err = new Error(ssrfBlockedError);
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

async function captureCdpViewportPreview(cdp, sessionId) {
  try {
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false },
      sessionId
    );
  } catch {}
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
  return '';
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
      cdp = await openCdpBrowser(cap.executablePath, Math.min(timeoutMs, 12000));
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await navigatePageWithSsrfGuard(cdp, sessionId, urlCheck.url, { timeoutMs, allowLoopbackForTest });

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

      const screenshotDataUrl = includeScreenshot ? await captureCdpViewportPreview(cdp, sessionId) : '';
      const extracted = extractReadableHtmlDocument(snapshot?.html || '', finalCheck.url, maxChars);
      return {
        ok: true,
        runner: 'playwright',
        url: finalCheck.url,
        title: snapshot?.title || extracted.title || finalCheck.hostname,
        textMarkdown: extracted.textMarkdown,
        headings: extracted.headings,
        links: extracted.links,
        interactiveElements: extracted.interactiveElements,
        ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
      };
    } catch (cdpErr) {
      if (cdpErr?.status === 400) throw cdpErr;
      // Graceful fallback when Chromium runtime fails to spawn inside restricted containers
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

  return {
    ok: true,
    runner: 'http-fallback',
    url: fetched.finalUrl,
    title: extracted.title || urlCheck.hostname,
    textMarkdown: extracted.textMarkdown,
    headings: extracted.headings,
    links: extracted.links,
    interactiveElements: extracted.interactiveElements,
  };
}

export async function runWebInteractiveStep(
  {
    url = '',
    action = 'click',
    selector = '',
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
  if (!cleanSelector) {
    const err = new Error('Target CSS selector is required.');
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
    cdp = await openCdpBrowser(cap.executablePath, Math.min(timeoutMs, 12000));
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await navigatePageWithSsrfGuard(cdp, sessionId, urlCheck.url, { timeoutMs, allowLoopbackForTest });

    const stepResult = await evaluateInSession(
      cdp,
      sessionId,
      `(() => {
        const selector = ${JSON.stringify(cleanSelector)};
        const action = ${JSON.stringify(cleanAction)};
        const value = ${JSON.stringify(String(value ?? ''))};
        const el = document.querySelector(selector);
        if (!el) return { found: false, error: 'Selector not found: ' + selector };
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
        return {
          found: true,
          tagName: el.tagName,
          action,
        };
      })()`
    );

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

    const screenshotDataUrl = await captureCdpViewportPreview(cdp, sessionId);
    const extracted = extractReadableHtmlDocument(snapshot?.html || '', finalCheck.url, maxChars);
    return {
      ok: true,
      runner: 'playwright',
      action: cleanAction,
      selector: cleanSelector,
      url: finalCheck.url,
      title: snapshot?.title || extracted.title || finalCheck.hostname,
      textMarkdown: extracted.textMarkdown,
      interactiveElements: extracted.interactiveElements,
      ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
    };
  } finally {
    if (cdp) await cdp.close();
  }
}
