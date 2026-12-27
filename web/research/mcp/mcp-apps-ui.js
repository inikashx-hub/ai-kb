/**
 * MCP-Web Declarative UI Surfaces & AttestMCP ui:// Sandbox Renderer
 * (Step 3: arXiv MCP-Web — Lekschas & Reif)
 *
 * Compiles small declarative frontend state & action schemas into MCP tools
 * (with automatic compact-index fallback for large schemas) and renders
 * ui:// resources into CSP-locked srcdoc HTML compatible with __AIKB_BRIDGE__.
 *
 * Pure zero-dependency TypeScript.
 */
export const MCP_APP_JSON_MIME = 'application/vnd.mcp-app+json';
export const MCP_APPS_SANDBOX_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none';";
export const MCP_APPS_SANDBOX_META_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";
export const DEFAULT_MCP_WEB_SURFACES = [
    {
        surfaceId: 'study-radar',
        uiUri: 'ui://ai-kb/study-radar',
        title: 'SBI PO Study Radar & Weak-Area Focus',
        description: 'Tracks high-leverage weak topics, daily sprint target, and verified accuracy posture.',
        defaultState: {
            focusSubject: 'Quant',
            focusTopic: 'Data Interpretation (Missing Table)',
            dailyTargetMins: 90,
            completedMins: 35,
            accuracyPct: 74,
            sprintActive: false,
            lastAction: 'initialized',
        },
        stateSchema: {
            type: 'object',
            properties: {
                focusSubject: { type: 'string', enum: ['Quant', 'Reasoning', 'English', 'GA'] },
                focusTopic: { type: 'string' },
                dailyTargetMins: { type: 'integer', minimum: 15, maximum: 360 },
                completedMins: { type: 'integer', minimum: 0, maximum: 600 },
                accuracyPct: { type: 'number', minimum: 0, maximum: 100 },
                sprintActive: { type: 'boolean' },
                lastAction: { type: 'string' },
            },
        },
        actions: [
            {
                name: 'set_focus',
                title: 'Switch Focus Subject',
                description: 'Update the active exam subject and focus topic.',
                argsSchema: {
                    type: 'object',
                    properties: {
                        focusSubject: { type: 'string', enum: ['Quant', 'Reasoning', 'English', 'GA'] },
                        focusTopic: { type: 'string' },
                    },
                    required: ['focusSubject'],
                },
                presetArgs: { focusSubject: 'Reasoning', focusTopic: 'Uncertain Linear Seating Puzzle' },
            },
            {
                name: 'log_drill_minutes',
                title: '+15m Sprint Log',
                description: 'Add completed minutes and update accuracy snapshot.',
                argsSchema: {
                    type: 'object',
                    properties: {
                        minutes: { type: 'integer', minimum: 5, maximum: 120 },
                        accuracyPct: { type: 'number', minimum: 0, maximum: 100 },
                    },
                    required: ['minutes'],
                },
                presetArgs: { minutes: 15 },
            },
            {
                name: 'toggle_sprint',
                title: 'Toggle Sprint Mode',
                description: 'Toggle active timed drill mode on or off.',
                argsSchema: {
                    type: 'object',
                    properties: {
                        sprintActive: { type: 'boolean' },
                    },
                },
                presetArgs: {},
            },
        ],
    },
    {
        surfaceId: 'mock-triage',
        uiUri: 'ui://ai-kb/mock-triage',
        title: 'Mock Scorecard Triage Board',
        description: 'Summarizes recent mock accuracy, speed traps, and next calibration drill.',
        defaultState: {
            latestMock: 'Oliveboard SBI PO Mains #4',
            score: 112.5,
            maxScore: 200,
            topTrap: 'Time-Trap in LR Puzzle',
            calibrated: false,
            lastAction: 'initialized',
        },
        stateSchema: {
            type: 'object',
            properties: {
                latestMock: { type: 'string' },
                score: { type: 'number', minimum: 0 },
                maxScore: { type: 'number', minimum: 1 },
                topTrap: { type: 'string' },
                calibrated: { type: 'boolean' },
                lastAction: { type: 'string' },
            },
        },
        actions: [
            {
                name: 'record_mock',
                title: 'Update Mock Score',
                description: 'Record latest mock exam score and primary bottleneck.',
                argsSchema: {
                    type: 'object',
                    properties: {
                        latestMock: { type: 'string' },
                        score: { type: 'number', minimum: 0 },
                        maxScore: { type: 'number', minimum: 1 },
                        topTrap: { type: 'string' },
                    },
                    required: ['score'],
                },
                presetArgs: { score: 121.5, topTrap: 'Approximation Sign Error' },
            },
            {
                name: 'mark_calibrated',
                title: 'Mark Calibrated',
                description: 'Toggle calibration flag after reviewing error log.',
                argsSchema: {
                    type: 'object',
                    properties: {
                        calibrated: { type: 'boolean' },
                    },
                },
                presetArgs: { calibrated: true },
            },
        ],
    },
];
function escapeHtmlSafe(val = '') {
    return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
export function isMcpUiResourceUri(uri = '') {
    return /^ui:\/\/[a-z0-9._:/-]+$/i.test(String(uri || '').trim());
}
export function isMcpAppsUiContent(rawRes) {
    if (!rawRes || typeof rawRes !== 'object')
        return false;
    if (typeof rawRes.uiUri === 'string' && isMcpUiResourceUri(rawRes.uiUri))
        return true;
    if (typeof rawRes.uri === 'string' && isMcpUiResourceUri(rawRes.uri))
        return true;
    if (typeof rawRes.mimeType === 'string' && /html|mcp-app/i.test(rawRes.mimeType))
        return true;
    const contents = Array.isArray(rawRes.contents) ? rawRes.contents : [];
    return contents.some((b) => b &&
        typeof b === 'object' &&
        (isMcpUiResourceUri(b.uri) ||
            (typeof b.mimeType === 'string' && /html|mcp-app/i.test(b.mimeType)) ||
            (typeof b.text === 'string' && b.text.includes('"uiUri"') && b.text.includes('"actions"'))));
}
export function canRenderMcpAppsUi(conn = null, uri = '') {
    const cleanUri = String(uri || '').trim();
    const isLocalSurface = DEFAULT_MCP_WEB_SURFACES.some(s => s.uiUri === cleanUri || s.surfaceId === cleanUri);
    if (!conn) {
        if (isLocalSurface || cleanUri.startsWith('ui://ai-kb/') || cleanUri.startsWith('ui://study/')) {
            return {
                allowed: true,
                code: 'LOCAL_DECLARATIVE_UI',
                reason: 'Local MCP Apps ui:// resource ready for sandboxed srcdoc rendering.',
            };
        }
        return {
            allowed: false,
            code: 'NO_CONNECTOR',
            reason: 'Select a valid MCP connector or local ui://ai-kb or ui://study surface.',
        };
    }
    if (conn.driftDetected) {
        return {
            allowed: false,
            code: 'DRIFT_BLOCKED',
            reason: `AttestMCP blocked ui:// render for "${conn.name || conn.id}": manifest drift detected.`,
        };
    }
    if (conn.builtIn) {
        return {
            allowed: true,
            code: 'LOCAL_DECLARATIVE_UI',
            reason: 'Built-in workspace connector allowed for sandboxed MCP-Web rendering.',
        };
    }
    const attested = Boolean(conn.attestedDigest);
    if (!attested) {
        return {
            allowed: false,
            code: 'NOT_ATTESTED',
            reason: `Connector "${conn.name || conn.id}" must pass AttestMCP attestation before rendering external ui:// resources.`,
        };
    }
    const optIn = Boolean(conn.protocolProfile?.extensions?.mcpAppsOptIn);
    if (!optIn) {
        return {
            allowed: false,
            code: 'OPT_IN_REQUIRED',
            reason: `Enable io.modelcontextprotocol/ui opt-in on "${conn.name || conn.id}" to render its ui:// views.`,
        };
    }
    return {
        allowed: true,
        code: 'ATTESTED_OPT_IN',
        reason: `AttestMCP & io.modelcontextprotocol/ui opt-in verified for "${conn.name || conn.id}".`,
    };
}
function utf8ByteLength(value) {
    if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(value).length;
    }
    return value.length;
}
export function compileMcpWebSurfaceTools(surfaces = DEFAULT_MCP_WEB_SURFACES, { forceCompactIndex = false, largeThresholdBytes = 2400, } = {}) {
    const list = Array.isArray(surfaces) ? surfaces : [];
    const fullTools = [];
    const surfaceIndex = [];
    for (const surf of list) {
        if (!surf?.surfaceId)
            continue;
        const stateObj = surf.state && typeof surf.state === 'object' ? surf.state : surf.defaultState || {};
        const stateKeys = Object.keys(stateObj);
        const actions = Array.isArray(surf.actions) ? surf.actions : [];
        surfaceIndex.push({
            surfaceId: surf.surfaceId,
            uiUri: surf.uiUri,
            title: surf.title,
            stateKeys,
            actions: actions.map(a => ({ name: a.name, required: a.argsSchema?.required || [] })),
        });
        fullTools.push({
            name: `mcp_ui__${surf.surfaceId.replace(/[^a-z0-9_]/gi, '_')}__get_state`,
            description: `Read current declarative state for "${surf.title}" (${surf.uiUri}).`,
            inputSchema: {
                type: 'object',
                properties: {
                    surfaceId: { type: 'string', enum: [surf.surfaceId] },
                },
                required: ['surfaceId'],
            },
            _mcpWeb: {
                kind: 'state_read',
                surfaceId: surf.surfaceId,
                uiUri: surf.uiUri,
            },
        });
        for (const act of actions) {
            const schema = act.argsSchema && typeof act.argsSchema === 'object'
                ? act.argsSchema
                : { type: 'object', properties: {} };
            fullTools.push({
                name: `mcp_ui__${surf.surfaceId.replace(/[^a-z0-9_]/gi, '_')}__${act.name.replace(/[^a-z0-9_]/gi, '_')}`,
                description: `${surf.title}: ${act.description || act.title}`,
                inputSchema: schema,
                _mcpWeb: {
                    kind: 'ui_action',
                    surfaceId: surf.surfaceId,
                    uiUri: surf.uiUri,
                    actionName: act.name,
                },
            });
        }
    }
    const fullSchemaBytes = utf8ByteLength(JSON.stringify(fullTools));
    const shouldCompact = Boolean(forceCompactIndex || fullSchemaBytes > Math.max(400, Number(largeThresholdBytes) || 2400));
    if (!shouldCompact) {
        return {
            mode: 'full',
            tools: fullTools,
            surfaceIndex,
            schemaBytes: fullSchemaBytes,
            fullSchemaBytes,
        };
    }
    const compactTools = [
        {
            name: 'mcp_web_invoke_surface_action',
            description: 'Invoke a declarative action on any active ui://ai-kb surface using the compact surfaceIndex.',
            inputSchema: {
                type: 'object',
                properties: {
                    surfaceId: { type: 'string', enum: surfaceIndex.map(s => s.surfaceId) },
                    actionName: { type: 'string' },
                    args: { type: 'object' },
                },
                required: ['surfaceId', 'actionName'],
            },
            _mcpWeb: {
                kind: 'compact_router',
                surfaceCount: surfaceIndex.length,
            },
        },
    ];
    const compactSchemaBytes = utf8ByteLength(JSON.stringify({ tools: compactTools, surfaceIndex }));
    return {
        mode: 'compact_index',
        tools: compactTools,
        surfaceIndex,
        schemaBytes: compactSchemaBytes,
        fullSchemaBytes,
    };
}
export function applyDeclarativeUiAction(surface, actionName = '', args = {}, curState = {}) {
    if (!surface || typeof surface !== 'object') {
        return { ok: false, error: 'Missing declarative surface specification.' };
    }
    const cleanAction = String(actionName || '').trim();
    const actSpec = (surface.actions || []).find(a => a.name === cleanAction);
    if (!actSpec) {
        return { ok: false, error: `Unknown UI action "${cleanAction}" for surface "${surface.surfaceId}".` };
    }
    const baseState = { ...(surface.defaultState || {}), ...(curState || {}) };
    const nextState = { ...baseState };
    const cleanArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    if (cleanAction === 'set_focus') {
        if (cleanArgs.focusSubject)
            nextState.focusSubject = String(cleanArgs.focusSubject).slice(0, 40);
        if (cleanArgs.focusTopic)
            nextState.focusTopic = String(cleanArgs.focusTopic).slice(0, 120);
    }
    else if (cleanAction === 'log_drill_minutes') {
        const addMins = Math.max(1, Math.min(240, Math.round(Number(cleanArgs.minutes) || 15)));
        nextState.completedMins = Math.max(0, Number(baseState.completedMins || 0) + addMins);
        if (Number.isFinite(Number(cleanArgs.accuracyPct))) {
            nextState.accuracyPct = Math.max(0, Math.min(100, Number(cleanArgs.accuracyPct)));
        }
    }
    else if (cleanAction === 'toggle_sprint') {
        nextState.sprintActive =
            typeof cleanArgs.sprintActive === 'boolean' ? cleanArgs.sprintActive : !Boolean(baseState.sprintActive);
    }
    else if (cleanAction === 'record_mock') {
        if (cleanArgs.latestMock)
            nextState.latestMock = String(cleanArgs.latestMock).slice(0, 120);
        if (Number.isFinite(Number(cleanArgs.score)))
            nextState.score = Math.max(0, Number(cleanArgs.score));
        if (Number.isFinite(Number(cleanArgs.maxScore)))
            nextState.maxScore = Math.max(1, Number(cleanArgs.maxScore));
        if (cleanArgs.topTrap)
            nextState.topTrap = String(cleanArgs.topTrap).slice(0, 120);
    }
    else if (cleanAction === 'mark_calibrated') {
        nextState.calibrated =
            typeof cleanArgs.calibrated === 'boolean' ? cleanArgs.calibrated : !Boolean(baseState.calibrated);
    }
    else {
        for (const [k, v] of Object.entries(cleanArgs)) {
            if (k in baseState && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
                nextState[k] = v;
            }
        }
    }
    nextState.lastAction = cleanAction;
    const changedKeys = Object.keys(nextState).filter(k => nextState[k] !== baseState[k]);
    return {
        ok: true,
        actionName: cleanAction,
        state: nextState,
        changedKeys,
    };
}
function buildInlineSrcdocDocument({ title, bridgeNonce, initialState, bodyHtml, }) {
    const safeNonce = String(bridgeNonce || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const safeInitJson = JSON.stringify(initialState ?? null).replace(/</g, '\\u003c');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${MCP_APPS_SANDBOX_META_CSP}" />
<title>${escapeHtmlSafe(title)}</title>
<style>
  :root { color-scheme: dark; --bg:#0b111e; --surface:#131c2e; --border:#26334d; --text:#e2e8f0; --muted:#94a3b8; --accent:#2563eb; }
  * { box-sizing: border-box; }
  body { margin:0; padding:14px; background:var(--bg); color:var(--text); font-family: system-ui, -apple-system, sans-serif; font-size:13px; line-height:1.45; }
  .card { background:var(--surface); border:1px solid var(--border); border-radius:8px; padding:12px; }
  .row { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:10px; }
  .kv { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:8px; margin-top:10px; }
  .kv-cell { background:#0e1626; border:1px solid var(--border); border-radius:6px; padding:8px; }
  .kv-k { font-size:11px; color:var(--muted); text-transform:uppercase; letter-spacing:.04em; }
  .kv-v { font-size:13px; font-weight:600; margin-top:2px; word-break:break-word; }
  button { min-height:32px; padding:6px 10px; border-radius:6px; border:1px solid var(--border); background:#19243a; color:var(--text); cursor:pointer; font-weight:600; }
  button:hover { border-color:var(--accent); }
  pre { margin:10px 0 0; padding:10px; background:#0e1626; border:1px solid var(--border); border-radius:6px; overflow:auto; font-size:12px; }
</style>
<script>
(function(){
  var NONCE = ${JSON.stringify(safeNonce)};
  var INIT_STATE = ${safeInitJson};
  function send(action, payload){
    try { window.parent.postMessage({ __aikbBridge: true, nonce: NONCE, action: action, payload: payload || {} }, "*"); } catch (e) {}
  }
  window.__AIKB_BRIDGE__ = {
    nonce: NONCE,
    initialState: INIT_STATE,
    mcpUiAction: function(surfaceId, actionName, args){
      send("mcp_ui_action", { surfaceId: String(surfaceId || ""), actionName: String(actionName || ""), args: args || {} });
    },
    reportHeight: function(){
      var h = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0);
      if (h > 0) send("resize", { height: h });
    }
  };
  document.addEventListener("click", function(ev){
    var btn = ev.target && ev.target.closest ? ev.target.closest("[data-mcp-ui-action]") : null;
    if (!btn) return;
    var sid = btn.getAttribute("data-surface-id") || "";
    var act = btn.getAttribute("data-mcp-ui-action") || "";
    var rawArgs = btn.getAttribute("data-args") || "{}";
    var parsedArgs = {};
    try { parsedArgs = JSON.parse(rawArgs); } catch (e) {}
    window.__AIKB_BRIDGE__.mcpUiAction(sid, act, parsedArgs);
  });
  window.addEventListener("load", function(){ window.__AIKB_BRIDGE__.reportHeight(); });
})();
</script>
</head>
<body>${bodyHtml}</body>
</html>`;
}
export function renderMcpUiResourceToSrcdoc(surfaceOrResource, { uri = '', bridgeNonce = '', initialState = null, } = {}) {
    const src = surfaceOrResource && typeof surfaceOrResource === 'object' ? surfaceOrResource : {};
    const isSurface = Boolean(src.surfaceId && Array.isArray(src.actions));
    if (isSurface) {
        const liveState = { ...(src.defaultState || {}), ...(src.state || {}), ...(initialState || {}) };
        const kvCells = Object.entries(liveState)
            .map(([k, v]) => `<div class="kv-cell"><div class="kv-k">${escapeHtmlSafe(k)}</div><div class="kv-v">${escapeHtmlSafe(typeof v === 'object' ? JSON.stringify(v) : String(v))}</div></div>`)
            .join('');
        const actionBtns = (src.actions || [])
            .map((a) => `<button type="button" data-surface-id="${escapeHtmlSafe(src.surfaceId)}" data-mcp-ui-action="${escapeHtmlSafe(a.name)}" data-args="${escapeHtmlSafe(JSON.stringify(a.presetArgs || {}))}">${escapeHtmlSafe(a.title || a.name)}</button>`)
            .join('');
        const bodyHtml = `
      <div class="card">
        <div style="font-weight:700;font-size:14px;">${escapeHtmlSafe(src.title || src.surfaceId)}</div>
        <div style="color:#94a3b8;font-size:12px;margin-top:2px;">${escapeHtmlSafe(src.description || '')}</div>
        <div class="kv">${kvCells}</div>
        <div class="row">${actionBtns}</div>
      </div>`;
        return {
            uri: String(src.uiUri || uri || `ui://ai-kb/${src.surfaceId}`),
            surfaceId: String(src.surfaceId),
            title: String(src.title || src.surfaceId),
            kind: 'declarative_surface',
            csp: MCP_APPS_SANDBOX_CSP,
            srcdoc: buildInlineSrcdocDocument({
                title: String(src.title || src.surfaceId),
                bridgeNonce,
                initialState: liveState,
                bodyHtml,
            }),
        };
    }
    const contents = Array.isArray(src.contents) ? src.contents : [];
    const first = contents[0] || src;
    const resolvedUri = String(uri || first?.uri || 'ui://connector/view');
    const rawText = typeof first?.text === 'string' ? first.text : JSON.stringify(first || src, null, 2);
    const looksHtml = /text\/html/i.test(String(first?.mimeType || '')) || /<(?:div|html|body|section|main|h1|p)\b/i.test(rawText);
    const bodyHtml = looksHtml
        ? rawText
        : `<div class="card"><div style="font-weight:700;">${escapeHtmlSafe(resolvedUri)}</div><pre>${escapeHtmlSafe(rawText.slice(0, 12000))}</pre></div>`;
    return {
        uri: resolvedUri,
        title: String(first?.name || resolvedUri),
        kind: 'connector_ui',
        csp: MCP_APPS_SANDBOX_CSP,
        srcdoc: buildInlineSrcdocDocument({
            title: String(first?.name || resolvedUri),
            bridgeNonce,
            initialState,
            bodyHtml,
        }),
    };
}
export * from './mcp-study-ui-bridge.js';
//# sourceMappingURL=mcp-apps-ui.js.map