// MCP-Web Declarative Frontend State/Actions & Sandboxed MCP Apps (io.modelcontextprotocol/ui) Renderer (Step 3)
// Inspired by MCP-Web (Lekschas & Reif, arxiv.org) and io.modelcontextprotocol/ui.
// Exposes declarative UI state & actions through small JSON schemas (falling back to a compact schema index
// only for large specs) and routes ui:// views through the existing buildSandboxedArtifactSrcdoc pipeline.
import { ARTIFACT_SANDBOX_CSP, buildSandboxedArtifactSrcdoc } from '../studio/project/context-artifacts.js';
import { escapeHtml } from '../studio/studio-core.js';
export const MCP_APP_HTML_MIME = 'text/html;profile=mcp-app';
export const MCP_APP_JSON_MIME = 'application/vnd.mcp-app+json';
export const DEFAULT_COMPACT_SCHEMA_THRESHOLD_BYTES = 6144;
export const DEFAULT_MAX_FULL_UI_TOOLS = 10;
export const DEFAULT_MCP_WEB_SURFACES = [
    {
        surfaceId: 'study-radar',
        uiUri: 'ui://ai-kb/study-radar',
        title: 'Study Radar & Focus Tracker',
        description: 'Declarative weak-spot focus filter, accuracy target, and drill notes.',
        connectorId: 'automcp-express',
        stateSchema: {
            type: 'object',
            properties: {
                focusSubject: { type: 'string', description: 'Active study subject filter' },
                activeFilter: { type: 'string', enum: ['all', 'weak', 'speed_drill'], description: 'Radar view filter' },
                targetAccuracyPct: { type: 'integer', description: 'Target mock accuracy % (50-100)' },
                pinnedTopics: { type: 'array', items: { type: 'string' }, description: 'Pinned focus topics' },
                lastNote: { type: 'string', description: 'Latest study focus note' },
            },
        },
        actions: [
            {
                name: 'set_focus',
                description: 'Update the active study subject and accuracy target.',
                readOnlyHint: false,
                inputSchema: {
                    type: 'object',
                    properties: {
                        focusSubject: { type: 'string', description: 'Subject name (e.g., Quant, Reasoning, English)' },
                        targetAccuracyPct: { type: 'integer', description: 'Target accuracy percentage (50-100)' },
                    },
                    required: ['focusSubject'],
                },
            },
            {
                name: 'toggle_filter',
                description: 'Switch the study radar filter mode.',
                readOnlyHint: false,
                inputSchema: {
                    type: 'object',
                    properties: {
                        activeFilter: { type: 'string', enum: ['all', 'weak', 'speed_drill'], description: 'Filter mode' },
                    },
                    required: ['activeFilter'],
                },
            },
            {
                name: 'add_focus_note',
                description: 'Append a pinned topic or drill note to the study radar surface.',
                readOnlyHint: false,
                inputSchema: {
                    type: 'object',
                    properties: {
                        topic: { type: 'string', description: 'Topic slug or label' },
                        note: { type: 'string', description: 'Concise action note' },
                    },
                    required: ['topic', 'note'],
                },
            },
        ],
        defaultState: {
            focusSubject: 'Quant',
            activeFilter: 'weak',
            targetAccuracyPct: 85,
            pinnedTopics: ['Time-Speed-Distance', 'Data Interpretation'],
            lastNote: 'Prioritize elimination drills on Mains DI sets.',
        },
    },
    {
        surfaceId: 'make-studio',
        uiUri: 'ui://ai-kb/make-studio',
        title: 'Make Studio Deliverable Surface',
        description: 'Declarative deliverable viewer mode, format starter, and review status.',
        connectorId: 'automcp-express',
        stateSchema: {
            type: 'object',
            properties: {
                activeMode: { type: 'string', enum: ['preview', 'source', 'diff', 'runner'], description: 'Deliverable viewer tab' },
                starterFormat: { type: 'string', enum: ['markdown', 'slides', 'sheet', 'dashboard', 'html', 'quiz'], description: 'Active starter format' },
                reviewStatus: { type: 'string', enum: ['draft', 'in_review', 'approved'], description: 'Deliverable review state' },
                selectedTitle: { type: 'string', description: 'Active deliverable title' },
            },
        },
        actions: [
            {
                name: 'switch_mode',
                description: 'Switch Make Studio viewer mode.',
                readOnlyHint: false,
                inputSchema: {
                    type: 'object',
                    properties: {
                        activeMode: { type: 'string', enum: ['preview', 'source', 'diff', 'runner'], description: 'Viewer mode' },
                    },
                    required: ['activeMode'],
                },
            },
            {
                name: 'set_review_status',
                description: 'Update deliverable review state.',
                readOnlyHint: false,
                inputSchema: {
                    type: 'object',
                    properties: {
                        reviewStatus: { type: 'string', enum: ['draft', 'in_review', 'approved'], description: 'New review status' },
                        selectedTitle: { type: 'string', description: 'Optional deliverable title' },
                    },
                    required: ['reviewStatus'],
                },
            },
        ],
        defaultState: {
            activeMode: 'preview',
            starterFormat: 'html',
            reviewStatus: 'draft',
            selectedTitle: 'Interactive Study Brief',
        },
    },
    {
        surfaceId: 'mcp-workbench',
        uiUri: 'ui://ai-kb/mcp-workbench',
        title: 'MCP Workbench Execution Surface',
        description: 'Declarative inspector state for active connector, proxy tier, and UI preview count.',
        connectorId: 'automcp-express',
        stateSchema: {
            type: 'object',
            properties: {
                selectedConnectorId: { type: 'string', description: 'Inspected MCP connector ID' },
                executionTier: { type: 'string', enum: ['direct', 'confirm', 'sandbox'], description: 'Proxy execution tier' },
                renderedCount: { type: 'integer', description: 'Sandboxed ui:// views rendered in session' },
            },
        },
        actions: [
            {
                name: 'set_execution_tier',
                description: 'Preview or update the proxy execution tier.',
                readOnlyHint: false,
                inputSchema: {
                    type: 'object',
                    properties: {
                        executionTier: { type: 'string', enum: ['direct', 'confirm', 'sandbox'], description: 'Execution tier' },
                        selectedConnectorId: { type: 'string', description: 'Optional connector ID' },
                    },
                    required: ['executionTier'],
                },
            },
        ],
        defaultState: {
            selectedConnectorId: 'study-actions',
            executionTier: 'direct',
            renderedCount: 1,
        },
    },
];
function sanitizeSurfaceSlug(raw = '') {
    return String(raw || 'surface')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 32) || 'surface';
}
export function isMcpUiResourceUri(uri = '') {
    return /^ui:\/\//i.test(String(uri || '').trim());
}
export function isMcpAppsUiMime(mimeType = '') {
    const m = String(mimeType || '').trim().toLowerCase();
    if (!m)
        return false;
    return (m.includes('profile=mcp-app') ||
        m === MCP_APP_JSON_MIME ||
        m === 'text/html' ||
        m === 'application/xhtml+xml');
}
export function isMcpAppsUiContent(resourceOrBlock = {}) {
    if (!resourceOrBlock || typeof resourceOrBlock !== 'object')
        return false;
    const blocks = Array.isArray(resourceOrBlock.contents) ? resourceOrBlock.contents : [resourceOrBlock];
    return blocks.some((b) => {
        if (!b || typeof b !== 'object')
            return false;
        if (isMcpUiResourceUri(b.uri || resourceOrBlock.uri))
            return true;
        if (isMcpAppsUiMime(b.mimeType))
            return true;
        const m = String(b.mimeType || '').trim().toLowerCase();
        if (m && m !== 'application/octet-stream')
            return false;
        const text = String(b.text || '').trim();
        return /^<(?:!doctype\s+html|html|div|section|main|article|form|svg)\b/i.test(text);
    });
}
export function canRenderMcpAppsUi(connector = null, uri = '') {
    const cleanUri = String(uri || '').trim();
    if (/^ui:\/\/ai-kb\//i.test(cleanUri)) {
        return {
            allowed: true,
            code: 'LOCAL_DECLARATIVE_UI',
            reason: 'Local declarative MCP-Web surface rendered via sandboxed srcdoc pipeline.',
        };
    }
    if (!connector || connector.builtIn) {
        return {
            allowed: true,
            code: 'BUILTIN_SANDBOX_UI',
            reason: 'Built-in workspace resource rendered inside isolated srcdoc sandbox.',
        };
    }
    if (connector.driftDetected) {
        return {
            allowed: false,
            code: 'MSTI_DRIFT',
            reason: 'AttestMCP blocked MCP Apps UI rendering because manifest drift was detected. Re-attest the connector first.',
        };
    }
    if (!connector.attestedDigest) {
        return {
            allowed: false,
            code: 'UNATTESTED',
            reason: 'AttestMCP blocked MCP Apps UI rendering until this connector manifest is attested in Security.',
        };
    }
    const optIn = Boolean(connector.protocolProfile?.extensions?.mcpAppsOptIn);
    if (!optIn) {
        return {
            allowed: false,
            code: 'OPT_IN_REQUIRED',
            reason: 'Enable "Sandboxed MCP Apps (Opt-In, Attested)" in Pool & Extensions to render ui:// views from this connector.',
        };
    }
    return {
        allowed: true,
        code: 'ATTESTED_OPT_IN',
        reason: 'Attested connector with mcpAppsOptIn enabled.',
    };
}
function pruneCompactSchema(schema = {}) {
    const src = schema && typeof schema === 'object' ? schema : {};
    const rawProps = src.properties && typeof src.properties === 'object' ? src.properties : {};
    const props = {};
    for (const [k, v] of Object.entries(rawProps).slice(0, 12)) {
        if (!v || typeof v !== 'object')
            continue;
        const node = v;
        const cleanProp = {
            type: String(node.type || 'string'),
        };
        if (typeof node.description === 'string' && node.description.trim()) {
            cleanProp.description = node.description.trim().slice(0, 140);
        }
        if (Array.isArray(node.enum) && node.enum.length) {
            cleanProp.enum = node.enum.slice(0, 16);
        }
        if (cleanProp.type === 'array') {
            cleanProp.items = node.items && typeof node.items === 'object' ? { type: String(node.items.type || 'string') } : { type: 'string' };
        }
        props[k] = cleanProp;
    }
    const required = Array.isArray(src.required)
        ? src.required.map(String).filter((r) => r in props)
        : [];
    return {
        type: 'object',
        properties: props,
        ...(required.length ? { required } : {}),
    };
}
export function compileMcpWebSurfaceTools(surfaces = DEFAULT_MCP_WEB_SURFACES, opts = {}) {
    const list = Array.isArray(surfaces) ? surfaces.filter(s => s && s.surfaceId) : [];
    const thresholdBytes = Math.max(256, Number(opts.compactThresholdBytes) || DEFAULT_COMPACT_SCHEMA_THRESHOLD_BYTES);
    const maxFullTools = Math.max(2, Number(opts.maxFullTools) || DEFAULT_MAX_FULL_UI_TOOLS);
    const surfaceIndex = list.map(s => ({
        surfaceId: s.surfaceId,
        uiUri: s.uiUri,
        title: s.title,
        stateKeys: Object.keys(s.stateSchema?.properties || s.defaultState || {}),
        actions: (Array.isArray(s.actions) ? s.actions : []).map(a => ({
            name: a.name,
            required: Array.isArray(a.inputSchema?.required) ? a.inputSchema.required : [],
            readOnly: Boolean(a.readOnlyHint),
        })),
    }));
    const fullTools = [];
    for (const s of list) {
        const slug = sanitizeSurfaceSlug(s.surfaceId);
        fullTools.push({
            name: `ui_get_${slug}_state`,
            description: `Read declarative UI state for ${s.title} (${s.uiUri}).`,
            annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
            inputSchema: {
                type: 'object',
                properties: {
                    includeSchema: { type: 'boolean', description: 'Include JSON stateSchema alongside current values' },
                },
            },
            _mcpWeb: { kind: 'state', surfaceId: s.surfaceId, uiUri: s.uiUri },
        });
        for (const act of Array.isArray(s.actions) ? s.actions : []) {
            const actSlug = sanitizeSurfaceSlug(act.name);
            fullTools.push({
                name: `ui_${slug}_${actSlug}`.slice(0, 64),
                description: `[UI ${s.surfaceId}] ${String(act.description || act.name).slice(0, 180)}`,
                annotations: {
                    readOnlyHint: Boolean(act.readOnlyHint),
                    destructiveHint: false,
                    idempotentHint: Boolean(act.readOnlyHint),
                },
                inputSchema: pruneCompactSchema(act.inputSchema),
                _mcpWeb: { kind: 'action', surfaceId: s.surfaceId, actionName: act.name, uiUri: s.uiUri },
            });
        }
    }
    const surfaceIds = list.map(s => s.surfaceId);
    const compactTools = [
        {
            name: 'ui_describe_surface',
            description: 'Compact MCP-Web index: inspect state schema and action parameters for a declarative ui:// surface.',
            annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
            inputSchema: {
                type: 'object',
                properties: {
                    surfaceId: {
                        type: 'string',
                        ...(surfaceIds.length ? { enum: surfaceIds.slice(0, 32) } : {}),
                        description: 'Target UI surface ID',
                    },
                },
                required: ['surfaceId'],
            },
            _mcpWeb: { kind: 'index_describe' },
        },
        {
            name: 'ui_get_surface_state',
            description: 'Read live declarative frontend state for any indexed ui:// surface.',
            annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
            inputSchema: {
                type: 'object',
                properties: {
                    surfaceId: {
                        type: 'string',
                        ...(surfaceIds.length ? { enum: surfaceIds.slice(0, 32) } : {}),
                        description: 'Target UI surface ID',
                    },
                },
                required: ['surfaceId'],
            },
            _mcpWeb: { kind: 'index_state' },
        },
        {
            name: 'ui_dispatch_action',
            description: 'Invoke a declarative action on a ui:// surface using its indexed action name and args.',
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
            inputSchema: {
                type: 'object',
                properties: {
                    surfaceId: {
                        type: 'string',
                        ...(surfaceIds.length ? { enum: surfaceIds.slice(0, 32) } : {}),
                        description: 'Target UI surface ID',
                    },
                    action: { type: 'string', description: 'Action name from surfaceIndex' },
                    args: { type: 'object', description: 'Action input arguments matching surface schema' },
                },
                required: ['surfaceId', 'action'],
            },
            _mcpWeb: { kind: 'index_dispatch' },
        },
    ];
    const fullSchemaBytes = JSON.stringify(fullTools).length;
    const compactIndexBytes = JSON.stringify({ tools: compactTools, surfaceIndex }).length;
    const useCompact = Boolean(opts.forceCompactIndex || fullSchemaBytes > thresholdBytes || fullTools.length > maxFullTools);
    return {
        mode: useCompact ? 'compact_index' : 'full',
        tools: useCompact ? compactTools : fullTools,
        surfaceIndex,
        schemaBytes: useCompact ? compactIndexBytes : fullSchemaBytes,
        fullSchemaBytes,
        compactIndexBytes,
        thresholdBytes,
    };
}
export function applyDeclarativeUiAction(surface, actionName, rawArgs = {}, currentState = {}) {
    const cleanAction = String(actionName || '').trim();
    const actionSpec = (Array.isArray(surface?.actions) ? surface.actions : []).find(a => a.name === cleanAction);
    if (!actionSpec) {
        return {
            ok: false,
            error: `Unknown UI action "${cleanAction}" on surface "${surface?.surfaceId || ''}".`,
            surfaceId: String(surface?.surfaceId || ''),
            actionName: cleanAction,
            state: { ...(surface?.defaultState || {}), ...(currentState || {}) },
            changedKeys: [],
        };
    }
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    const schema = actionSpec.inputSchema || { type: 'object', properties: {}, required: [] };
    const props = schema.properties || {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const reqKey of required) {
        const val = args[reqKey];
        if (val === undefined || val === null || String(val).trim() === '') {
            return {
                ok: false,
                error: `Action "${cleanAction}" requires "${reqKey}".`,
                surfaceId: surface.surfaceId,
                actionName: cleanAction,
                state: { ...surface.defaultState, ...currentState },
                changedKeys: [],
            };
        }
    }
    const nextState = {
        ...(surface.defaultState || {}),
        ...(currentState && typeof currentState === 'object' ? currentState : {}),
    };
    const changedKeys = [];
    for (const [key, spec] of Object.entries(props)) {
        if (!(key in args) || args[key] === undefined)
            continue;
        const rawVal = args[key];
        const propType = String(spec?.type || 'string');
        let parsedVal = rawVal;
        if (propType === 'integer' || propType === 'number') {
            const n = Number(rawVal);
            if (!Number.isFinite(n)) {
                return {
                    ok: false,
                    error: `Field "${key}" must be a valid number.`,
                    surfaceId: surface.surfaceId,
                    actionName: cleanAction,
                    state: nextState,
                    changedKeys: [],
                };
            }
            parsedVal = propType === 'integer' ? Math.round(n) : n;
            if (key === 'targetAccuracyPct') {
                parsedVal = Math.max(50, Math.min(100, parsedVal));
            }
        }
        else if (propType === 'boolean') {
            parsedVal = Boolean(rawVal === true || String(rawVal).toLowerCase() === 'true');
        }
        else {
            parsedVal = String(rawVal).trim().slice(0, 280);
        }
        const enumVals = Array.isArray(spec?.enum) ? spec.enum : null;
        if (enumVals && !enumVals.includes(parsedVal)) {
            return {
                ok: false,
                error: `Field "${key}" must be one of: ${enumVals.join(', ')}.`,
                surfaceId: surface.surfaceId,
                actionName: cleanAction,
                state: nextState,
                changedKeys: [],
            };
        }
        // Special array merge for add_focus_note -> pinnedTopics + lastNote
        if (surface.surfaceId === 'study-radar' && cleanAction === 'add_focus_note' && key === 'topic') {
            const curList = Array.isArray(nextState.pinnedTopics) ? nextState.pinnedTopics.map(String) : [];
            if (parsedVal && !curList.includes(parsedVal)) {
                nextState.pinnedTopics = [parsedVal, ...curList].slice(0, 12);
                changedKeys.push('pinnedTopics');
            }
            continue;
        }
        if (surface.surfaceId === 'study-radar' && cleanAction === 'add_focus_note' && key === 'note') {
            nextState.lastNote = parsedVal;
            changedKeys.push('lastNote');
            continue;
        }
        nextState[key] = parsedVal;
        changedKeys.push(key);
    }
    return {
        ok: true,
        surfaceId: surface.surfaceId,
        actionName: cleanAction,
        state: nextState,
        changedKeys: Array.from(new Set(changedKeys)),
    };
}
export function buildDeclarativeSurfaceWidgetHtml(surface, liveState) {
    const state = {
        ...(surface?.defaultState || {}),
        ...(liveState && typeof liveState === 'object' ? liveState : {}),
    };
    const entries = Object.entries(state);
    const actions = Array.isArray(surface?.actions) ? surface.actions : [];
    const safeStateJson = JSON.stringify(state, null, 2).replace(/</g, '\\u003c');
    const stateCardsHtml = entries
        .map(([k, v]) => {
        const display = Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '');
        return `
        <div class="mcp-app-kv">
          <div class="mcp-app-k">${escapeHtml(k)}</div>
          <div class="mcp-app-v tabular" data-state-key="${escapeHtml(k)}">${escapeHtml(display || '—')}</div>
        </div>`;
    })
        .join('');
    const actionsHtml = actions
        .map(act => {
        const props = act.inputSchema?.properties || {};
        const fieldsHtml = Object.entries(props)
            .map(([fKey, fSpec]) => {
            const curVal = state[fKey] !== undefined ? String(state[fKey]) : '';
            if (Array.isArray(fSpec?.enum) && fSpec.enum.length) {
                const opts = fSpec.enum
                    .map((opt) => `<option value="${escapeHtml(String(opt))}" ${String(opt) === curVal ? 'selected' : ''}>${escapeHtml(String(opt))}</option>`)
                    .join('');
                return `
              <label class="mcp-app-field">
                <span>${escapeHtml(fKey)}</span>
                <select name="${escapeHtml(fKey)}">${opts}</select>
              </label>`;
            }
            const inpType = fSpec?.type === 'integer' || fSpec?.type === 'number' ? 'number' : 'text';
            return `
            <label class="mcp-app-field">
              <span>${escapeHtml(fKey)}</span>
              <input type="${inpType}" name="${escapeHtml(fKey)}" value="${escapeHtml(curVal)}" placeholder="${escapeHtml(String(fSpec?.description || fKey))}" />
            </label>`;
        })
            .join('');
        return `
        <div class="mcp-app-action-card" data-mcp-action="${escapeHtml(act.name)}">
          <div class="mcp-app-action-head">
            <strong>${escapeHtml(act.name)}</strong>
            <span class="mcp-app-badge">${escapeHtml(act.description || '')}</span>
          </div>
          <div class="mcp-app-fields">${fieldsHtml}</div>
          <button type="button" class="mcp-app-btn" data-mcp-action-btn="${escapeHtml(act.name)}">Run ${escapeHtml(act.name)}</button>
        </div>`;
    })
        .join('');
    return `
<style>
  .mcp-app-shell { display: grid; gap: 12px; }
  .mcp-app-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; border-bottom: 1px solid var(--border); padding-bottom: 10px; }
  .mcp-app-uri { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; color: #60a5fa; background: rgba(37,99,235,0.14); padding: 3px 8px; border-radius: 6px; border: 1px solid rgba(96,165,250,0.28); }
  .mcp-app-desc { color: var(--muted); font-size: 12px; margin-top: 3px; }
  .mcp-app-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
  .mcp-app-kv { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; }
  .mcp-app-k { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; color: var(--muted); }
  .mcp-app-v { font-size: 13px; font-weight: 600; color: var(--text); margin-top: 3px; word-break: break-word; }
  .mcp-app-actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; align-items: stretch; }
  .mcp-app-action-card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 10px; display: grid; grid-template-rows: auto 1fr auto; gap: 8px; }
  .mcp-app-action-head { display: grid; gap: 2px; }
  .mcp-app-badge { font-size: 11px; color: var(--muted); }
  .mcp-app-fields { display: grid; gap: 6px; align-content: start; }
  .mcp-app-field { display: grid; gap: 3px; font-size: 11px; color: var(--muted); }
  .mcp-app-field input, .mcp-app-field select { width: 100%; min-height: 32px; padding: 4px 8px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface-inset); color: var(--text); font-size: 12px; }
  .mcp-app-btn { background: var(--accent); border-color: var(--accent); color: #fff; font-size: 12px; min-height: 34px; align-self: end; cursor: pointer; }
  .mcp-app-state-pre { margin: 0; padding: 10px; border-radius: 8px; background: var(--surface-inset); border: 1px solid var(--border); font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; color: #cbd5e1; overflow-x: auto; }
  .mcp-app-status { font-size: 12px; color: #34d399; min-height: 18px; }
</style>
<div class="mcp-app-shell">
  <div class="mcp-app-head">
    <div>
      <strong>${escapeHtml(surface.title)}</strong>
      <div class="mcp-app-desc">${escapeHtml(surface.description)}</div>
    </div>
    <span class="mcp-app-uri">${escapeHtml(surface.uiUri)}</span>
  </div>
  <div class="mcp-app-grid" id="mcpAppStateGrid">${stateCardsHtml}</div>
  <div class="mcp-app-actions">${actionsHtml}</div>
  <div class="mcp-app-status" id="mcpAppStatus" role="status">Declarative MCP-Web surface active (sandboxed srcdoc).</div>
  <pre class="mcp-app-state-pre" id="mcpAppStatePre">${escapeHtml(safeStateJson)}</pre>
</div>
<script>
(function(){
  var SURFACE_ID = ${JSON.stringify(surface.surfaceId)};
  var state = ${safeStateJson};
  function dispatchCard(card) {
    if (!card) return;
    var actionName = card.getAttribute("data-mcp-action");
    var inputs = card.querySelectorAll("input, select");
    var args = {};
    for (var j = 0; j < inputs.length; j++) {
      var el = inputs[j];
      var val = el.value;
      if (el.type === "number" && val !== "") args[el.name] = Number(val);
      else if (val !== "") args[el.name] = val;
    }
    var statusEl = document.getElementById("mcpAppStatus");
    if (statusEl) statusEl.textContent = "Dispatched action " + actionName + " to host...";
    if (window.__AIKB_BRIDGE__ && typeof window.__AIKB_BRIDGE__.mcpUiAction === "function") {
      window.__AIKB_BRIDGE__.mcpUiAction(SURFACE_ID, actionName, args);
    }
  }
  var btns = document.querySelectorAll("button[data-mcp-action-btn]");
  for (var i = 0; i < btns.length; i++) {
    btns[i].addEventListener("click", function(ev) {
      var card = ev.currentTarget && ev.currentTarget.closest ? ev.currentTarget.closest("[data-mcp-action]") : null;
      dispatchCard(card);
    });
  }
  var cards = document.querySelectorAll("[data-mcp-action]");
  for (var k = 0; k < cards.length; k++) {
    cards[k].addEventListener("keydown", function(ev) {
      if (ev.key === "Enter" && ev.target && ev.target.tagName === "INPUT") {
        ev.preventDefault();
        dispatchCard(ev.currentTarget);
      }
    });
  }
  window.__MCP_APP__ = {
    surfaceId: SURFACE_ID,
    getState: function() { return state; },
    callAction: function(actionName, args) {
      if (window.__AIKB_BRIDGE__ && typeof window.__AIKB_BRIDGE__.mcpUiAction === "function") {
        window.__AIKB_BRIDGE__.mcpUiAction(SURFACE_ID, actionName, args || {});
      }
    }
  };
})();
</script>`;
}
export function renderMcpUiResourceToSrcdoc(input, opts = {}) {
    const bridgeNonce = String(opts.bridgeNonce || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    // Direct McpWebSurfaceSpec passed in
    if (input && typeof input === 'object' && input.surfaceId && input.uiUri && Array.isArray(input.actions)) {
        const html = buildDeclarativeSurfaceWidgetHtml(input, opts.initialState || input.defaultState);
        const srcdoc = buildSandboxedArtifactSrcdoc(html, {
            title: opts.title || input.title || 'MCP App UI',
            bridgeNonce,
            initialState: opts.initialState || input.defaultState || null,
        });
        return {
            ok: true,
            uri: input.uiUri,
            title: opts.title || input.title || input.uiUri,
            mimeType: MCP_APP_JSON_MIME,
            csp: ARTIFACT_SANDBOX_CSP,
            srcdoc,
            kind: 'declarative_surface',
        };
    }
    const contents = Array.isArray(input?.contents) ? input.contents : input ? [input] : [];
    const block = contents[0] || {};
    const uri = String(opts.uri || block.uri || input?.uri || 'ui://mcp-app').trim();
    const mimeType = String(block.mimeType || '').trim() || 'text/plain';
    const rawText = String(block.text || '');
    const title = String(opts.title || block.title || block._meta?.title || uri || 'MCP App UI').trim();
    // Check if declarative JSON spec payload
    if (mimeType.toLowerCase().includes('mcp-app+json') ||
        (mimeType.toLowerCase().includes('json') && rawText.trim().startsWith('{'))) {
        try {
            const parsed = JSON.parse(rawText);
            if (parsed && typeof parsed === 'object' && (parsed.surfaceId || parsed.actions || parsed.uiUri)) {
                const surf = {
                    surfaceId: String(parsed.surfaceId || 'mcp-app'),
                    uiUri: String(parsed.uiUri || uri),
                    title: String(parsed.title || title),
                    description: String(parsed.description || 'Declarative MCP App UI'),
                    stateSchema: parsed.stateSchema || { type: 'object', properties: {} },
                    actions: Array.isArray(parsed.actions) ? parsed.actions : [],
                    defaultState: parsed.state && typeof parsed.state === 'object' ? parsed.state : parsed.defaultState || {},
                };
                const html = buildDeclarativeSurfaceWidgetHtml(surf, opts.initialState || surf.defaultState);
                const srcdoc = buildSandboxedArtifactSrcdoc(html, {
                    title: surf.title,
                    bridgeNonce,
                    initialState: opts.initialState || surf.defaultState,
                });
                return {
                    ok: true,
                    uri,
                    title: surf.title,
                    mimeType,
                    csp: ARTIFACT_SANDBOX_CSP,
                    srcdoc,
                    kind: 'declarative_surface',
                };
            }
        }
        catch { }
    }
    const trimmed = rawText.trim();
    const lowerMime = mimeType.toLowerCase();
    const explicitHtmlMime = lowerMime.includes('html') || lowerMime === 'image/svg+xml';
    const explicitNonHtmlTextMime = lowerMime === 'text/plain' || lowerMime === 'text/markdown' || lowerMime.includes('json');
    const looksHtml = explicitHtmlMime ||
        (!explicitNonHtmlTextMime &&
            /^<(?:!doctype\s+html|html|div|section|main|article|form|svg|style)\b/i.test(trimmed));
    if (looksHtml) {
        const mcpShim = `
<script>
(function(){
  if (!window.__MCP_APP__) {
    window.__MCP_APP__ = {
      uri: ${JSON.stringify(uri)},
      callAction: function(actionName, args) {
        if (window.__AIKB_BRIDGE__ && typeof window.__AIKB_BRIDGE__.mcpUiAction === "function") {
          window.__AIKB_BRIDGE__.mcpUiAction(${JSON.stringify(uri)}, actionName, args || {});
        }
      },
      saveState: function(st) {
        if (window.__AIKB_BRIDGE__ && typeof window.__AIKB_BRIDGE__.saveState === "function") {
          window.__AIKB_BRIDGE__.saveState(st || {});
        }
      }
    };
  }
})();
</script>`;
        const injected = /<\/body>/i.test(trimmed)
            ? trimmed.replace(/<\/body>/i, `${mcpShim}</body>`)
            : `${trimmed}\n${mcpShim}`;
        const srcdoc = buildSandboxedArtifactSrcdoc(injected, {
            title,
            bridgeNonce,
            initialState: opts.initialState || null,
        });
        return {
            ok: true,
            uri,
            title,
            mimeType: mimeType || MCP_APP_HTML_MIME,
            csp: ARTIFACT_SANDBOX_CSP,
            srcdoc,
            kind: 'html_mcp_app',
        };
    }
    const fallbackHtml = `<div style="display:grid;gap:8px;"><div style="font-size:12px;color:#94a3b8;">${escapeHtml(uri)} · ${escapeHtml(mimeType)}</div><pre style="margin:0;white-space:pre-wrap;word-break:break-word;background:#131c2e;border:1px solid #26334d;border-radius:8px;padding:12px;font-family:ui-monospace,monospace;font-size:12px;">${escapeHtml(rawText || '(empty resource)')}</pre></div>`;
    const srcdoc = buildSandboxedArtifactSrcdoc(fallbackHtml, {
        title,
        bridgeNonce,
        initialState: opts.initialState || null,
    });
    return {
        ok: true,
        uri,
        title,
        mimeType,
        csp: ARTIFACT_SANDBOX_CSP,
        srcdoc,
        kind: 'text_preview',
    };
}
//# sourceMappingURL=mcp-apps-ui.js.map