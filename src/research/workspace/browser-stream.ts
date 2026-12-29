/**
 * Pure, zero-dependency protocol, coordinate mapping, Privacy Mode,
 * and HTTP-fallback escalation helpers for Live Streamed Browser Take Control
 * and persistent container/Chromium execution.
 */

export const TAKEOVER_VIEWPORT_WIDTH = 1280;
export const TAKEOVER_VIEWPORT_HEIGHT = 760;
export const TAKEOVER_STREAM_DEFAULT_MAX_FPS = 12;
export const TAKEOVER_SESSION_IDLE_TTL_MS = 15 * 60 * 1000;
export const BROWSER_PROFILE_PRUNE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const ALLOWED_MOUSE_SUBTYPES = new Set([
  'mouseMoved',
  'mousePressed',
  'mouseReleased',
  'mouseWheel',
]);

const ALLOWED_MOUSE_BUTTONS = new Set(['none', 'left', 'middle', 'right']);
const ALLOWED_KEY_SUBTYPES = new Set(['keyDown', 'keyUp', 'char']);
const ALLOWED_NAV_ACTIONS = new Set(['back', 'forward', 'reload', 'refresh_frame']);

export interface TakeoverPointerCoords {
  x: number;
  y: number;
}

export interface PersistentBrowserSessionRecord {
  sessionId: string;
  workspaceId: string;
  runId: string;
  jobId: string;
  threadId: string;
  profileDir: string;
  handoffDownloadsDir: string;
  url: string;
  title: string;
  controller: 'agent' | 'human';
  privacyMode: boolean;
  reason: string;
  runner: string;
  interactiveElements: any[];
  createdAt: string;
  updatedAt: string;
  expiresAtMs: number;
}

export function normalizeCanvasPointerCoordinates({
  clientX = 0,
  clientY = 0,
  rectLeft = 0,
  rectTop = 0,
  rectWidth = TAKEOVER_VIEWPORT_WIDTH,
  rectHeight = TAKEOVER_VIEWPORT_HEIGHT,
  viewportWidth = TAKEOVER_VIEWPORT_WIDTH,
  viewportHeight = TAKEOVER_VIEWPORT_HEIGHT,
}: {
  clientX?: number;
  clientY?: number;
  rectLeft?: number;
  rectTop?: number;
  rectWidth?: number;
  rectHeight?: number;
  viewportWidth?: number;
  viewportHeight?: number;
} = {}): TakeoverPointerCoords {
  const rawRectW = Number(rectWidth);
  const rawRectH = Number(rectHeight);
  const rawVpW = Number(viewportWidth);
  const rawVpH = Number(viewportHeight);
  const safeRectW = Math.max(1, Number.isFinite(rawRectW) && rawRectW > 0 ? rawRectW : TAKEOVER_VIEWPORT_WIDTH);
  const safeRectH = Math.max(1, Number.isFinite(rawRectH) && rawRectH > 0 ? rawRectH : TAKEOVER_VIEWPORT_HEIGHT);
  const safeVpW = Math.max(1, Math.round(Number.isFinite(rawVpW) && rawVpW > 0 ? rawVpW : TAKEOVER_VIEWPORT_WIDTH));
  const safeVpH = Math.max(1, Math.round(Number.isFinite(rawVpH) && rawVpH > 0 ? rawVpH : TAKEOVER_VIEWPORT_HEIGHT));

  const relX = (Number(clientX) - Number(rectLeft)) / safeRectW;
  const relY = (Number(clientY) - Number(rectTop)) / safeRectH;

  const clampedX = Math.max(0, Math.min(safeVpW - 1, Math.round(relX * safeVpW)));
  const clampedY = Math.max(0, Math.min(safeVpH - 1, Math.round(relY * safeVpH)));

  return {
    x: Number.isFinite(clampedX) ? clampedX : 0,
    y: Number.isFinite(clampedY) ? clampedY : 0,
  };
}

export function isSensitiveBrowserField(meta: Record<string, any> = {}): boolean {
  if (!meta || typeof meta !== 'object') return false;
  const type = String(meta.type || '').trim().toLowerCase();
  const auto = String(meta.autocomplete || '').trim().toLowerCase();
  const label = `${meta.name || ''} ${meta.id || ''} ${meta.ariaLabel || ''} ${meta.placeholder || ''}`.toLowerCase();

  if (type === 'password') return true;
  if (auto && /(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)/i.test(auto)) {
    return true;
  }
  if (/(?:^|[^a-z0-9])(password|passcode|pin|otp|2fa|cvv|cvc|security[ _-]*code|verification[ _-]*code)(?:$|[^a-z0-9])/i.test(label)) {
    return true;
  }
  return false;
}

export function sanitizeTakeoverControlMessage(raw: Record<string, any> = {}): Record<string, any> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid control message.' };
  }
  const type = String(raw.type || '').trim();

  if (type === 'ping') {
    return { ok: true, type: 'ping' };
  }

  if (type === 'nav') {
    const action = String(raw.action || '').trim();
    if (!ALLOWED_NAV_ACTIONS.has(action)) {
      return { ok: false, error: `Unsupported navigation action "${action}".` };
    }
    return { ok: true, type: 'nav', action };
  }

  if (type === 'privacy') {
    return {
      ok: true,
      type: 'privacy',
      privacyMode: raw.privacyMode !== false,
    };
  }

  if (type === 'mouse') {
    const subtype = String(raw.subtype || 'mouseMoved').trim();
    if (!ALLOWED_MOUSE_SUBTYPES.has(subtype)) {
      return { ok: false, error: `Unsupported mouse subtype "${subtype}".` };
    }
    const button = ALLOWED_MOUSE_BUTTONS.has(String(raw.button || 'left'))
      ? String(raw.button || 'left')
      : 'left';
    const x = Math.max(0, Math.min(TAKEOVER_VIEWPORT_WIDTH - 1, Math.round(Number(raw.x) || 0)));
    const y = Math.max(0, Math.min(TAKEOVER_VIEWPORT_HEIGHT - 1, Math.round(Number(raw.y) || 0)));
    const clickCount = Math.max(0, Math.min(3, Math.round(Number(raw.clickCount ?? 1) || 0)));
    const deltaX = Math.max(-2400, Math.min(2400, Math.round(Number(raw.deltaX) || 0)));
    const deltaY = Math.max(-2400, Math.min(2400, Math.round(Number(raw.deltaY) || 0)));
    const modifiers = Math.max(0, Math.min(15, Math.round(Number(raw.modifiers) || 0)));
    return {
      ok: true,
      type: 'mouse',
      subtype,
      x,
      y,
      button: subtype === 'mouseMoved' || subtype === 'mouseWheel' ? 'none' : button,
      clickCount: subtype === 'mousePressed' || subtype === 'mouseReleased' ? Math.max(1, clickCount) : 0,
      deltaX,
      deltaY,
      modifiers,
    };
  }

  if (type === 'key') {
    const subtype = String(raw.subtype || 'keyDown').trim();
    if (!ALLOWED_KEY_SUBTYPES.has(subtype)) {
      return { ok: false, error: `Unsupported key subtype "${subtype}".` };
    }
    const key = typeof raw.key === 'string' ? raw.key.slice(0, 32) : '';
    const code = typeof raw.code === 'string' ? raw.code.slice(0, 32) : '';
    const text = typeof raw.text === 'string' ? raw.text.slice(0, 16) : '';
    const modifiers = Math.max(0, Math.min(15, Math.round(Number(raw.modifiers) || 0)));
    const windowsVirtualKeyCode =
      raw.keyCode !== undefined && raw.keyCode !== null && raw.keyCode !== '' && typeof raw.keyCode !== 'boolean' && Number.isInteger(Number(raw.keyCode))
        ? Math.max(0, Math.min(255, Number(raw.keyCode)))
        : 0;
    return {
      ok: true,
      type: 'key',
      subtype,
      key,
      code,
      text,
      modifiers,
      windowsVirtualKeyCode,
    };
  }

  if (type === 'masked_input') {
    const text = typeof raw.text === 'string' ? raw.text.slice(0, 512) : '';
    if (!text) {
      return { ok: false, error: 'Masked input text is empty.' };
    }
    return {
      ok: true,
      type: 'masked_input',
      text,
      pressEnter: Boolean(raw.pressEnter),
    };
  }

  return { ok: false, error: `Unknown control frame type "${type}".` };
}

export function buildHttpFallbackApprovalRequest({
  approvalId = '',
  callId = '',
  args = {},
  reason = '',
  errorDetail = '',
  modelNodeId = '',
  jobId = '',
  runtime = 'express',
}: {
  approvalId?: string;
  callId?: string;
  args?: Record<string, any>;
  reason?: string;
  errorDetail?: string;
  modelNodeId?: string;
  jobId?: string;
  runtime?: string;
} = {}) {
  const url = String(args?.url || '').slice(0, 300);
  const cleanReason = String(reason || 'chromium_unavailable').slice(0, 80);
  const cleanDetail = String(errorDetail || 'Headless Chromium is unavailable on this runtime.').slice(0, 220);

  return {
    kind: 'mcp_write_approval',
    approvalCategory: 'browser_http_fallback',
    question: `Chromium unavailable for ${url || 'target URL'}. Proceed with plain HTTP fetch (no JS rendering)?`,
    detail: `${cleanDetail} Plain HTTP extraction reads static HTML only and skips client-side scripts or interactive UI.`,
    options: ['Proceed with HTTP Fetch', 'Deny'],
    modelNodeId: String(modelNodeId || ''),
    resolvedAnswer: '',
    pendingToolAction: {
      approvalId: String(approvalId || `appr-httpfb-${Date.now().toString(36)}`).slice(0, 80),
      callId: String(callId || `tc-httpfb-${Date.now().toString(36)}`).slice(0, 80),
      category: 'browser_http_fallback',
      url,
      reason: cleanReason,
      serverId: 'web-browser-runner',
      serverName: 'Browser Runtime Fallback Gate',
      toolName: 'web_browse_extract',
      rawToolName: 'web_browse_extract',
      args: args && typeof args === 'object' && !Array.isArray(args)
        ? { ...args, allowHttpFallback: true }
        : { url, allowHttpFallback: true },
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Public URL to fetch via SSRF-guarded plain HTTP.' },
          selector: { type: 'string', description: 'Optional CSS selector.' },
          maxChars: { type: 'integer', description: 'Max extracted characters.' },
          allowHttpFallback: { type: 'boolean', description: 'Explicit user consent for plain HTTP fetch.' },
        },
        required: ['url'],
      },
      summary: `HTTP Fallback Gate → Fetch static HTML from ${url || 'URL'} (${cleanReason})`.slice(0, 320),
      jobId: String(jobId || '').slice(0, 64),
      runtime: String(runtime || 'express').slice(0, 24),
    },
  };
}

export function normalizePersistentBrowserSessionRecord(row: Record<string, any> = {}): PersistentBrowserSessionRecord | null {
  if (!row || typeof row !== 'object') return null;
  const sessionId = String(row.sessionId || row.session_id || '').trim();
  if (!sessionId) return null;
  const MAX_INTERACTIVE_ELEMENTS = 200;
  let interactiveElements: any[] = [];
  let rawElements: unknown[] | null = null;
  if (Array.isArray(row.interactiveElements)) {
    rawElements = row.interactiveElements;
  } else if (typeof row.interactive_elements_json === 'string' && row.interactive_elements_json) {
    try {
      const parsed = JSON.parse(row.interactive_elements_json);
      if (Array.isArray(parsed)) rawElements = parsed;
    } catch (err) {
      console.warn('[browser-stream] malformed interactive_elements_json:', err instanceof Error ? err.message : String(err));
    }
  }
  if (rawElements) {
    for (const el of rawElements) {
      if (el && typeof el === 'object' && !Array.isArray(el)) {
        interactiveElements.push(el);
        if (interactiveElements.length >= MAX_INTERACTIVE_ELEMENTS) break;
      }
    }
  }
  const explicitPrivacy =
    typeof row.privacyMode === 'boolean'
      ? row.privacyMode
      : typeof row.privacy_mode === 'boolean'
        ? row.privacy_mode
        : undefined;
  return {
    sessionId,
    workspaceId: String(row.workspaceId || row.workspace_id || 'default').slice(0, 48),
    runId: String(row.runId || row.run_id || '').slice(0, 80),
    jobId: String(row.jobId || row.job_id || '').slice(0, 80),
    threadId: String(row.threadId || row.thread_id || '').slice(0, 80),
    profileDir: String(row.profileDir || row.profile_dir || '').slice(0, 300),
    handoffDownloadsDir: String(row.handoffDownloadsDir || row.handoff_downloads_dir || '').slice(0, 300),
    url: String(row.url || '').slice(0, 1000),
    title: String(row.title || 'Browser Session').slice(0, 220),
    controller: row.controller === 'agent' ? 'agent' : 'human',
    privacyMode: explicitPrivacy ?? (row.controller !== 'agent'),
    reason: String(row.reason || '').slice(0, 120),
    runner: String(row.runner || 'playwright').slice(0, 32),
    interactiveElements,
    createdAt: String(row.createdAt || row.created_at || new Date().toISOString()),
    updatedAt: String(row.updatedAt || row.updated_at || new Date().toISOString()),
    expiresAtMs: (() => {
      const rawExp = Number(row.expiresAtMs ?? row.expires_at_ms ?? 0);
      return Number.isFinite(rawExp) && rawExp > 0 ? rawExp : Date.now() + 24 * 60 * 60 * 1000;
    })(),
  };
}

export function parseSseLines(raw: string): Array<Record<string, any>> {
  const events: Array<Record<string, any>> = [];
  if (!raw || typeof raw !== 'string') return events;
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payloadStr = trimmed.slice(5).trim();
    if (!payloadStr) continue;
    try {
      const parsed = JSON.parse(payloadStr);
      if (parsed && typeof parsed === 'object') events.push(parsed);
    } catch {
      // ignore partial json
    }
  }
  return events;
}
