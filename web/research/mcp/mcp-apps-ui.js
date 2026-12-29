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
export const MCP_APPS_SANDBOX_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none';";
export const MCP_APPS_SANDBOX_META_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";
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
        .replace(/'/g, '&#39;')
        .replace(/\u2028/g, '&#x2028;')
        .replace(/\u2029/g, '&#x2029;');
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
function hasUnsafeUiUriTraversal(uri) {
    if (!uri)
        return false;
    if (uri.includes('\0') || /%00/i.test(uri))
        return true;
    const rawTraversalRe = /(?:^|[\\/])\.\.(?:[\\/]|$)|%2e%2e|%c0%ae|%c0%af|%e0%80%af/i;
    if (rawTraversalRe.test(uri))
        return true;
    let cur = uri;
    for (let pass = 0; pass < 16; pass += 1) {
        if (!cur.includes('%'))
            break;
        let decoded = cur;
        try {
            decoded = decodeURIComponent(cur);
        }
        catch {
            return true;
        }
        if (decoded === cur)
            break;
        if (decoded.includes('\0') || /%00/i.test(decoded) || rawTraversalRe.test(decoded))
            return true;
        cur = decoded;
        if (pass === 15 && cur.includes('%'))
            return true;
    }
    if (/%2e|%2f|%5c/i.test(cur))
        return true;
    return false;
}
export function canRenderMcpAppsUi(conn = null, uri = '') {
    const cleanUri = String(uri || '').trim();
    const isLocalSurface = DEFAULT_MCP_WEB_SURFACES.some(s => s.uiUri === cleanUri || s.surfaceId === cleanUri);
    if (cleanUri && !isLocalSurface) {
        if (hasUnsafeUiUriTraversal(cleanUri) || !isMcpUiResourceUri(cleanUri)) {
            return {
                allowed: false,
                code: 'INVALID_UI_URI',
                reason: `Blocked unsafe or non-ui:// resource URI "${cleanUri.slice(0, 80)}".`,
            };
        }
    }
    if (!conn) {
        const isValidLocalUri = isMcpUiResourceUri(cleanUri) &&
            (cleanUri.startsWith('ui://ai-kb/') || cleanUri.startsWith('ui://study/'));
        if (isLocalSurface || isValidLocalUri) {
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
    const usedToolNames = new Set();
    const allocUniqueToolName = (base) => {
        if (!usedToolNames.has(base)) {
            usedToolNames.add(base);
            return base;
        }
        let idx = 2;
        while (usedToolNames.has(`${base}_${idx}`))
            idx += 1;
        const unique = `${base}_${idx}`;
        usedToolNames.add(unique);
        return unique;
    };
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
        const safeSurfPrefix = surf.surfaceId.replace(/[^a-z0-9_]/gi, '_');
        fullTools.push({
            name: allocUniqueToolName(`mcp_ui__${safeSurfPrefix}__get_state`),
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
            const safeActName = act.name.replace(/[^a-z0-9_]/gi, '_');
            fullTools.push({
                name: allocUniqueToolName(`mcp_ui__${safeSurfPrefix}__${safeActName}`),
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
        const allowedSubjects = actSpec.argsSchema?.properties?.focusSubject?.enum;
        if (cleanArgs.focusSubject !== undefined && cleanArgs.focusSubject !== null && String(cleanArgs.focusSubject).trim() !== '') {
            const nextSubj = String(cleanArgs.focusSubject).trim().slice(0, 40);
            if (Array.isArray(allowedSubjects) && allowedSubjects.length > 0 && !allowedSubjects.includes(nextSubj)) {
                return {
                    ok: false,
                    error: `Invalid focusSubject "${nextSubj}". Allowed: ${allowedSubjects.join(', ')}.`,
                };
            }
            nextState.focusSubject = nextSubj;
        }
        if (cleanArgs.focusTopic)
            nextState.focusTopic = String(cleanArgs.focusTopic).slice(0, 120);
    }
    else if (cleanAction === 'log_drill_minutes') {
        const minSpec = actSpec.argsSchema?.properties?.minutes;
        const minBound = Number.isFinite(Number(minSpec?.minimum)) ? Number(minSpec.minimum) : 1;
        const maxBound = Number.isFinite(Number(minSpec?.maximum)) ? Number(minSpec.maximum) : 240;
        const hasMins = cleanArgs.minutes !== undefined &&
            cleanArgs.minutes !== null &&
            !(typeof cleanArgs.minutes === 'string' && cleanArgs.minutes.trim() === '');
        const rawMins = hasMins ? Number(cleanArgs.minutes) : Math.max(minBound, 15);
        if ((hasMins && typeof cleanArgs.minutes === 'boolean') ||
            !Number.isFinite(rawMins) ||
            rawMins < minBound ||
            rawMins > maxBound) {
            return {
                ok: false,
                error: `minutes must be between ${minBound} and ${maxBound}.`,
            };
        }
        if (String(minSpec?.type || '').toLowerCase() === 'integer' && !Number.isInteger(rawMins)) {
            return {
                ok: false,
                error: `minutes must be an integer.`,
            };
        }
        const addMins = Math.round(rawMins);
        const baseMins = Number(baseState.completedMins || 0);
        nextState.completedMins = Math.max(0, (Number.isFinite(baseMins) ? baseMins : 0) + addMins);
        const hasAcc = cleanArgs.accuracyPct !== undefined &&
            cleanArgs.accuracyPct !== null &&
            !(typeof cleanArgs.accuracyPct === 'string' && cleanArgs.accuracyPct.trim() === '');
        if (hasAcc) {
            const accNum = typeof cleanArgs.accuracyPct === 'boolean' ? Number.NaN : Number(cleanArgs.accuracyPct);
            if (!Number.isFinite(accNum) || accNum < 0 || accNum > 100) {
                return { ok: false, error: 'accuracyPct must be a number between 0 and 100.' };
            }
            nextState.accuracyPct = accNum;
        }
    }
    else if (cleanAction === 'toggle_sprint') {
        nextState.sprintActive =
            typeof cleanArgs.sprintActive === 'boolean' ? cleanArgs.sprintActive : !Boolean(baseState.sprintActive);
    }
    else if (cleanAction === 'record_mock') {
        if (cleanArgs.latestMock)
            nextState.latestMock = String(cleanArgs.latestMock).slice(0, 120);
        const hasMax = cleanArgs.maxScore !== undefined &&
            cleanArgs.maxScore !== null &&
            !(typeof cleanArgs.maxScore === 'string' && cleanArgs.maxScore.trim() === '');
        if (hasMax) {
            const maxNum = typeof cleanArgs.maxScore === 'boolean' ? Number.NaN : Number(cleanArgs.maxScore);
            if (!Number.isFinite(maxNum) || maxNum < 1) {
                return { ok: false, error: 'maxScore must be a finite number >= 1.' };
            }
            nextState.maxScore = maxNum;
        }
        const hasScore = cleanArgs.score !== undefined &&
            cleanArgs.score !== null &&
            !(typeof cleanArgs.score === 'string' && cleanArgs.score.trim() === '');
        if (hasScore) {
            const sVal = typeof cleanArgs.score === 'boolean' ? Number.NaN : Number(cleanArgs.score);
            if (!Number.isFinite(sVal)) {
                return { ok: false, error: 'score must be a finite number.' };
            }
            const effectiveMax = Number(nextState.maxScore);
            if (sVal < 0 || (Number.isFinite(effectiveMax) && effectiveMax > 0 && sVal > effectiveMax)) {
                return {
                    ok: false,
                    error: `score (${sVal}) must be between 0 and maxScore (${effectiveMax}).`,
                };
            }
            nextState.score = sVal;
        }
        if (cleanArgs.topTrap)
            nextState.topTrap = String(cleanArgs.topTrap).slice(0, 120);
    }
    else if (cleanAction === 'mark_calibrated') {
        nextState.calibrated =
            typeof cleanArgs.calibrated === 'boolean' ? cleanArgs.calibrated : !Boolean(baseState.calibrated);
    }
    else {
        for (const [k, v] of Object.entries(cleanArgs)) {
            if (!Object.prototype.hasOwnProperty.call(baseState, k))
                continue;
            if (typeof v === 'string') {
                nextState[k] = v.slice(0, 240);
            }
            else if (typeof v === 'number' && Number.isFinite(v)) {
                nextState[k] = v;
            }
            else if (typeof v === 'boolean') {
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
function generateScriptCspNonce() {
    const bytes = new Uint8Array(16);
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
        globalThis.crypto.getRandomValues(bytes);
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
    let out = '';
    for (let i = 0; i < 32; i++) {
        out += Math.floor(Math.random() * 16).toString(16);
    }
    return out;
}
function buildDeclarativeSurfaceCsp(scriptNonce) {
    const safeScriptNonce = scriptNonce.replace(/[^a-zA-Z0-9_-]/g, '');
    const metaCsp = `default-src 'none'; script-src 'nonce-${safeScriptNonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';`;
    const headerCsp = `${metaCsp} frame-ancestors 'none';`;
    return { headerCsp, metaCsp };
}
function sanitizeAllowedTagAttrs(rawAttrs) {
    const parts = [];
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let match;
    while ((match = attrRe.exec(rawAttrs)) !== null) {
        const name = match[1].toLowerCase();
        if (!/^(?:class|role|aria-label|title|scope|colspan|rowspan)$/.test(name))
            continue;
        const rawVal = match[2] ?? match[3] ?? match[4] ?? '';
        if (name === 'colspan' || name === 'rowspan') {
            const digits = rawVal.replace(/[^\d]/g, '').slice(0, 4);
            if (digits)
                parts.push(`${name}="${digits}"`);
            continue;
        }
        if (name === 'class') {
            const cleanCls = rawVal.replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 120);
            if (cleanCls)
                parts.push(`class="${escapeHtmlSafe(cleanCls)}"`);
            continue;
        }
        parts.push(`${name}="${escapeHtmlSafe(rawVal.slice(0, 200))}"`);
    }
    return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}
function sanitizeConnectorHtml(rawHtml) {
    const src = String(rawHtml || '').slice(0, 64000);
    const out = [];
    const openStack = [];
    let dropTag = null;
    let dropDepth = 0;
    let pos = 0;
    while (pos < src.length) {
        const lt = src.indexOf('<', pos);
        if (lt === -1) {
            if (!dropTag)
                out.push(escapeHtmlSafe(src.slice(pos)));
            break;
        }
        if (lt > pos && !dropTag) {
            out.push(escapeHtmlSafe(src.slice(pos, lt)));
        }
        if (src.startsWith('<!--', lt)) {
            const commentEnd = src.indexOf('-->', lt + 4);
            pos = commentEnd === -1 ? src.length : commentEnd + 3;
            continue;
        }
        const gt = src.indexOf('>', lt + 1);
        if (gt === -1) {
            if (!dropTag)
                out.push(escapeHtmlSafe(src.slice(lt)));
            break;
        }
        const token = src.slice(lt + 1, gt).trim();
        pos = gt + 1;
        const tagMatch = /^(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)([\s\S]*)$/.exec(token);
        if (!tagMatch) {
            if (!dropTag)
                out.push(escapeHtmlSafe(`<${token}>`));
            continue;
        }
        const isClose = tagMatch[1] === '/';
        const tagName = tagMatch[2].toLowerCase();
        const rawRest = tagMatch[3] || '';
        const isSelfClose = rawRest.trimEnd().endsWith('/');
        if (dropTag) {
            if (tagName === dropTag) {
                if (isClose) {
                    dropDepth--;
                    if (dropDepth <= 0) {
                        dropTag = null;
                        dropDepth = 0;
                    }
                }
                else if (!isSelfClose) {
                    dropDepth++;
                }
            }
            continue;
        }
        if (!isClose && /^(?:script|style|iframe|frame|frameset|object|embed|applet|svg|math|template|noscript|noembed|noframes|textarea|title|xmp|head)$/.test(tagName)) {
            if (!isSelfClose) {
                const closeRe = new RegExp(`</\\s*${tagName}\\b`, 'i');
                if (closeRe.test(src.slice(pos))) {
                    dropTag = tagName;
                    dropDepth = 1;
                }
                else {
                    // Unclosed dangerous tag: drop its payload up to the next safe block tag instead of dropping to EOF.
                    const nextSafeMatch = /<(?:div|section|main|article|header|footer|nav|aside|h[1-6]|p|ul|ol|table|blockquote)\b/i.exec(src.slice(pos));
                    pos = nextSafeMatch ? pos + nextSafeMatch.index : src.length;
                }
            }
            continue;
        }
        if (!/^(?:div|section|main|article|header|footer|nav|aside|h[1-6]|p|span|strong|em|b|i|u|s|code|pre|blockquote|ul|ol|li|dl|dt|dd|table|thead|tbody|tfoot|tr|th|td|br|hr|small|sub|sup)$/.test(tagName)) {
            continue;
        }
        if (/^(?:br|hr)$/.test(tagName)) {
            if (!isClose)
                out.push(`<${tagName} />`);
            continue;
        }
        if (isClose) {
            const idx = openStack.lastIndexOf(tagName);
            if (idx !== -1) {
                while (openStack.length > idx) {
                    const closing = openStack.pop();
                    out.push(`</${closing}>`);
                }
            }
            continue;
        }
        const cleanedRest = isSelfClose ? rawRest.replace(/\/\s*$/, '') : rawRest;
        out.push(`<${tagName}${sanitizeAllowedTagAttrs(cleanedRest)}>`);
        if (!isSelfClose) {
            openStack.push(tagName);
        }
    }
    while (openStack.length > 0) {
        out.push(`</${openStack.pop()}>`);
    }
    return out.join('');
}
function escapeInlineScriptJson(value) {
    return JSON.stringify(value ?? null)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}
function sanitizeParentOrigin(rawOrigin = '') {
    const trimmed = String(rawOrigin || '').trim();
    if (!trimmed || !/^https?:\/\//i.test(trimmed))
        return '';
    let parsed = null;
    try {
        parsed = new URL(trimmed);
    }
    catch {
        parsed = null;
    }
    if (!parsed)
        return '';
    const h = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLoopback = h === 'localhost' || h === '127.0.0.1' || h === '::1';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLoopback)) {
        return parsed.origin;
    }
    return '';
}
function buildInlineSrcdocDocument({ title, bridgeNonce, initialState, bodyHtml, includeBridge = false, parentOrigin = '', }) {
    const safeNonce = String(bridgeNonce || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const safeTargetOrigin = sanitizeParentOrigin(parentOrigin);
    const scriptNonce = includeBridge ? generateScriptCspNonce() : '';
    const cspBundle = includeBridge
        ? buildDeclarativeSurfaceCsp(scriptNonce)
        : { headerCsp: MCP_APPS_SANDBOX_CSP, metaCsp: MCP_APPS_SANDBOX_META_CSP };
    const safeInitJson = escapeInlineScriptJson(initialState);
    const bridgeScriptBlock = includeBridge
        ? `<script nonce="${scriptNonce}">
(function(){
  var bridgeNonce = ${escapeInlineScriptJson(safeNonce)};
  var TARGET_ORIGIN = ${escapeInlineScriptJson(safeTargetOrigin)};
  var INIT_STATE = ${safeInitJson};
  function send(action, payload){
    if (!TARGET_ORIGIN) return;
    try { window.parent.postMessage({ __aikbBridge: true, nonce: bridgeNonce, action: action, payload: payload || {} }, TARGET_ORIGIN); } catch (e) {}
  }
  window.__AIKB_BRIDGE__ = Object.freeze({
    initialState: INIT_STATE,
    mcpUiAction: function(surfaceId, actionName, args){
      send("mcp_ui_action", { surfaceId: String(surfaceId || ""), actionName: String(actionName || ""), args: args || {} });
    },
    reportHeight: function(){
      var h = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0);
      if (h > 0) send("resize", { height: h });
    }
  });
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
</script>`
        : '';
    const srcdoc = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${escapeHtmlSafe(cspBundle.metaCsp)}" />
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
${bridgeScriptBlock}
</head>
<body>${bodyHtml}</body>
</html>`;
    return { srcdoc, csp: cspBundle.headerCsp };
}
export function renderMcpUiResourceToSrcdoc(surfaceOrResource, { uri = '', bridgeNonce = '', initialState = null, parentOrigin = '', } = {}) {
    const src = surfaceOrResource && typeof surfaceOrResource === 'object' ? surfaceOrResource : {};
    const isSurface = Boolean(src.surfaceId && Array.isArray(src.actions));
    if (isSurface) {
        const resolvedSurfaceUri = String(src.uiUri || uri || `ui://ai-kb/${src.surfaceId}`).trim();
        if (!isMcpUiResourceUri(resolvedSurfaceUri) || hasUnsafeUiUriTraversal(resolvedSurfaceUri)) {
            throw new Error(`Invalid or unsafe MCP Apps uiUri "${resolvedSurfaceUri.slice(0, 80)}".`);
        }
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
        const doc = buildInlineSrcdocDocument({
            title: String(src.title || src.surfaceId),
            bridgeNonce,
            initialState: liveState,
            bodyHtml,
            includeBridge: true,
            parentOrigin,
        });
        return {
            uri: resolvedSurfaceUri,
            surfaceId: String(src.surfaceId),
            title: String(src.title || src.surfaceId),
            kind: 'declarative_surface',
            csp: doc.csp,
            srcdoc: doc.srcdoc,
        };
    }
    const contents = Array.isArray(src.contents) ? src.contents : [];
    const first = contents[0] || src;
    const resolvedUri = String(uri || first?.uri || 'ui://connector/view').trim();
    if (!isMcpUiResourceUri(resolvedUri) || hasUnsafeUiUriTraversal(resolvedUri)) {
        throw new Error(`Invalid or unsafe MCP Apps uiUri "${resolvedUri.slice(0, 80)}".`);
    }
    const rawText = typeof first?.text === 'string' ? first.text : JSON.stringify(first || src, null, 2);
    const declaredMime = String(first?.mimeType || '').trim();
    const isExplicitHtml = /^text\/html(?:\s*;|$)/i.test(declaredMime);
    const bodyHtml = isExplicitHtml
        ? `<div class="card">${sanitizeConnectorHtml(rawText)}</div>`
        : `<div class="card"><div style="font-weight:700;">${escapeHtmlSafe(resolvedUri)}</div><pre>${escapeHtmlSafe(rawText.slice(0, 12000))}</pre></div>`;
    const doc = buildInlineSrcdocDocument({
        title: String(first?.name || resolvedUri),
        bridgeNonce: '',
        initialState: null,
        bodyHtml,
        includeBridge: false,
    });
    return {
        uri: resolvedUri,
        title: String(first?.name || resolvedUri),
        kind: 'connector_ui',
        csp: doc.csp,
        srcdoc: doc.srcdoc,
    };
}
export * from './mcp-study-ui-bridge.js';
//# sourceMappingURL=mcp-apps-ui.js.map