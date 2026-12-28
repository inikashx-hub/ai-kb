import { buildDefaultChartSeries, cloneStudyArtifactSpec, hydrateStudyArtifactProvenance, } from './mcp-study-schema.js';
import { validateStudyExecutionTrace } from './mcp-study-trace.js';
import { validateSymbolLedger } from './mcp-study-pedagogy.js';
import { MCP_APP_HTML_MIME, STUDY_BRIDGE_EVENT_TYPES, ALLOWED_STUDY_BRIDGE_METHODS, cleanText, sanitizeStudyArtifactId, buildStudyArtifactUri, extractStudyArtifactIdFromUri, } from './mcp-study-ui-protocol.js';
export function buildSeedArtifacts() {
    const nowIso = '2026-01-15T09:00:00.000Z';
    const diId = 'seed-di-ratios';
    const diUri = buildStudyArtifactUri(diId);
    const concepts = [
        {
            id: 'base',
            label: 'Initial Base',
            summary: 'Start from a clean reference value (100 units) so every change stays proportional and mental-math friendly.',
            formula: 'B_0 = 100',
            role: 'foundation',
        },
        {
            id: 'rise',
            label: 'Step 1: Markup (+r%)',
            summary: 'Multiply the base by (1 + r/100). Notice the new reference base is now larger than B_0.',
            formula: 'B_1 = B_0 × (1 + r/100)',
            role: 'mechanism',
        },
        {
            id: 'drop',
            label: 'Step 2: Discount (−d%)',
            summary: 'Apply the discount to B_1 (not B_0). Equal rise and fall percentages always produce a net decrease.',
            formula: 'B_2 = B_1 × (1 − d/100)',
            role: 'edge_case',
        },
        {
            id: 'net',
            label: 'Net Change',
            summary: 'Combine both factors directly to read the exact net percentage shift without computing intermediates.',
            formula: 'Net % = r − d − (r × d) / 100',
            role: 'transfer',
        },
    ];
    const edges = [
        { id: 'e-base-rise', sourceId: 'base', targetId: 'rise', label: '× (1 + r/100)', relation: 'leads_to' },
        { id: 'e-rise-drop', sourceId: 'rise', targetId: 'drop', label: '× (1 − d/100)', relation: 'leads_to' },
        { id: 'e-drop-net', sourceId: 'drop', targetId: 'net', label: 'compare to B_0', relation: 'applies_to' },
    ];
    const steps = [
        {
            id: 'step-1',
            order: 1,
            title: 'Anchor Reference Base',
            detail: 'Set B_0 = 100 so percentage changes map directly onto unit differences.',
            conceptId: 'base',
            formula: 'B_0 = 100',
        },
        {
            id: 'step-2',
            order: 2,
            title: 'Apply Markup Factor',
            detail: 'Scale B_0 upward by (1 + r/100). At r = 20%, B_1 becomes 120.',
            conceptId: 'rise',
            formula: 'B_1 = 100 × 1.20 = 120',
        },
        {
            id: 'step-3',
            order: 3,
            title: 'Apply Discount to New Base',
            detail: 'Take d% off B_1 rather than B_0. At d = 20%, subtracting 24 from 120 yields 96.',
            conceptId: 'drop',
            formula: 'B_2 = 120 × 0.80 = 96',
        },
        {
            id: 'step-4',
            order: 4,
            title: 'Read Direct Net Shift',
            detail: 'Compare B_2 back to 100 to verify the cross-term −(r×d)/100 = −4%.',
            conceptId: 'net',
            formula: 'Net % = 20 − 20 − (20×20)/100 = −4%',
        },
    ];
    const question = {
        id: 'q-di-net',
        prompt: 'A quantity increases by 20% and then decreases by 20%. What is the exact net percentage change?',
        options: [
            { id: 'a', label: '0% (no net change)' },
            { id: 'b', label: '−4% (net decrease)' },
            { id: 'c', label: '+4% (net increase)' },
            { id: 'd', label: '−2% (net decrease)' },
        ],
        correctOptionId: 'b',
        conceptId: 'drop',
        explanation: '100 × 1.20 = 120, then 120 × 0.80 = 96. The formula gives 20 − 20 − (20×20)/100 = −4%.',
        hints: [
            'Check whether the 20% decrease applies to 100 or to the new raised value 120.',
            'Compute 100 × 1.20 × 0.80, or apply Net % = r − d − (r × d) / 100.',
            'With r = 20 and d = 20: (20 × 20) / 100 = 4, so the result is a 4% decrease.',
        ],
    };
    const sourceRefs = [
        {
            id: 'src-di-1',
            sourceChunkId: 'quant-pct-01',
            title: 'Successive Change Multiplier Rule',
            excerpt: 'Sequential percentage shifts compose multiplicatively: (1 + r/100)(1 − d/100) = 1 + (r − d − rd/100)/100.',
            location: 'Quant Pack · §2.1',
        },
        {
            id: 'src-di-2',
            sourceChunkId: 'quant-pct-02',
            title: 'Base-Shift Trap Note',
            excerpt: 'When r = d, the net change is always −r²/100% because the reduction operates on a larger intermediate base.',
            location: 'Error Log · DI Base Shift',
        },
    ];
    const seedParams = { markupPct: 20, discountPct: 20 };
    const seedSpec = {
        id: diId,
        uri: diUri,
        title: 'Successive Percentage & Base-Shift Lab',
        subject: 'Quant',
        topic: 'Percentage Change & Ratios',
        description: 'Explore how multiplying factors compose when a base rises and then falls, then answer a targeted check.',
        mimeType: MCP_APP_HTML_MIME,
        version: 1,
        concepts,
        nodes: concepts.map(c => ({ ...c })),
        edges,
        steps,
        questions: [question],
        question: { ...question, options: question.options.map(o => ({ ...o })), hints: [...question.hints] },
        parameters: [
            { key: 'markupPct', label: 'Markup (r%)', min: 0, max: 60, step: 5, value: 20, unit: '%' },
            { key: 'discountPct', label: 'Discount (d%)', min: 0, max: 60, step: 5, value: 20, unit: '%' },
        ],
        chartSeries: buildDefaultChartSeries({
            id: diId,
            topic: 'Percentage Change & Ratios',
            parameters: seedParams,
            sourceRefs,
        }),
        sourceRefs,
        state: {
            selectedNodeId: 'base',
            selectedStepId: 'step-1',
            selectedSeriesId: 'series-base',
            activeView: 'map',
            activeSlideIndex: 0,
            activeQuestionIndex: 0,
            parameters: seedParams,
            hintTier: 0,
            lastAnswerOptionId: '',
            lastAnswerCorrect: null,
            lastFeedback: '',
            lastGlows: [],
            lastGrows: [],
            attempts: 0,
            correctCount: 0,
            streak: 0,
            lastEventType: 'initialized',
            activeProvenance: null,
            updatedAt: nowIso,
        },
        patchHistory: [],
        createdAt: nowIso,
        _meta: {
            ui: {
                resourceUri: diUri,
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
    };
    return [hydrateStudyArtifactProvenance(seedSpec)];
}
export function buildDefaultArtifactFromInput(rawInput, id) {
    const nowIso = new Date().toISOString();
    const title = cleanText(rawInput.title || 'Interactive Study Widget', 100) || 'Interactive Study Widget';
    const subject = cleanText(rawInput.subject || 'General', 40) || 'General';
    const topic = cleanText(rawInput.topic || title, 80) || title;
    const description = cleanText(rawInput.description ||
        `Interactive MCP ui:// study artifact for ${topic}. Click nodes, tune parameters, request progressive hints, and submit answers over JSON-RPC postMessage.`, 280) || '';
    const uri = buildStudyArtifactUri(id);
    const rawConceptSource = Array.isArray(rawInput.concepts) && rawInput.concepts.length >= 2
        ? rawInput.concepts
        : Array.isArray(rawInput.nodes)
            ? rawInput.nodes
            : [];
    const validConceptRoles = [
        'foundation',
        'mechanism',
        'edge_case',
        'transfer',
    ];
    const providedRoles = [];
    const nodes = rawConceptSource.length >= 2
        ? rawConceptSource.slice(0, 6).map((n, idx) => {
            const obj = n && typeof n === 'object' ? n : {};
            const roleRaw = typeof obj.role === 'string' ? obj.role : '';
            providedRoles.push(validConceptRoles.includes(roleRaw)
                ? roleRaw
                : undefined);
            return {
                id: sanitizeStudyArtifactId(obj.id || `node-${idx + 1}`) || `node-${idx + 1}`,
                label: cleanText(obj.label || `Concept ${idx + 1}`, 48),
                summary: cleanText(obj.summary || `Key relationship for ${topic}.`, 240),
                formula: obj.formula ? cleanText(obj.formula, 80) : undefined,
                ...(typeof obj.symbol === 'string' && obj.symbol.trim() ? { symbol: cleanText(obj.symbol, 16) } : {}),
                ...(typeof obj.colorToken === 'string' && obj.colorToken.trim() ? { colorToken: obj.colorToken.trim() } : {}),
                ...(typeof obj.colorHex === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(obj.colorHex.trim()) ? { colorHex: obj.colorHex.trim() } : {}),
                ...(typeof obj.units === 'string' && obj.units.trim() ? { units: cleanText(obj.units, 16) } : {}),
            };
        })
        : [
            {
                id: 'definition',
                label: 'Core Definition',
                summary: `Anchor what ${topic} measures and verify the units or input domain before computing.`,
                formula: 'f(x; k) = k · x',
            },
            {
                id: 'mechanism',
                label: 'Key Mechanism',
                summary: `Observe how adjusting the scaling parameter shifts output magnitude inside ${subject}.`,
                formula: 'Δy = k · Δx',
            },
            {
                id: 'boundary',
                label: 'Edge Case',
                summary: 'Test extreme parameter values to catch sign flips, division by zero, or base-rate traps.',
                formula: 'x → 0 or k = 0',
            },
            {
                id: 'transfer',
                label: 'Applied Check',
                summary: 'Link the visual shift directly to the formative question below without guessing.',
            },
        ];
    const parseFiniteOpt = (v) => {
        if (v === null || v === undefined || (typeof v === 'string' && v.trim() === ''))
            return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
    };
    const rawParams = Array.isArray(rawInput.parameters) ? rawInput.parameters : [];
    const parameters = rawParams.length >= 1
        ? rawParams.slice(0, 4).map((p, idx) => {
            const obj = p && typeof p === 'object' ? p : {};
            const min = parseFiniteOpt(obj.min) ?? 0;
            const maxRaw = parseFiniteOpt(obj.max) ?? 100;
            const max = maxRaw > min ? maxRaw : min + 100;
            const stepParsed = parseFiniteOpt(obj.step);
            const stepRaw = stepParsed !== null && stepParsed > 0 ? stepParsed : 1;
            const valueRaw = parseFiniteOpt(obj.value) ?? Math.round((min + max) / 2);
            return {
                key: String(obj.key || `param${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32) || `param${idx + 1}`,
                label: cleanText(obj.label || `Parameter ${idx + 1}`, 40),
                min,
                max,
                step: stepRaw,
                value: Math.max(min, Math.min(max, valueRaw)),
                unit: obj.unit ? cleanText(obj.unit, 12) : '',
            };
        })
        : [
            { key: 'scale', label: 'Scale factor (k)', min: 1, max: 10, step: 1, value: 3, unit: '×' },
            { key: 'offset', label: 'Offset (b)', min: -20, max: 40, step: 5, value: 10, unit: '' },
        ];
    const firstQ = Array.isArray(rawInput.questions) && rawInput.questions[0] && typeof rawInput.questions[0] === 'object'
        ? rawInput.questions[0]
        : null;
    const rawOptions = Array.isArray(rawInput.options)
        ? rawInput.options
        : firstQ && Array.isArray(firstQ.options)
            ? firstQ.options
            : [];
    const usedOptionIds = new Set();
    const options = rawOptions.length >= 2
        ? rawOptions.slice(0, 6).map((opt, idx) => {
            const obj = opt && typeof opt === 'object' ? opt : {};
            const baseId = sanitizeStudyArtifactId(obj.id || String.fromCharCode(97 + idx)) || String.fromCharCode(97 + idx);
            let id = baseId;
            let suffix = 2;
            while (usedOptionIds.has(id)) {
                id = `${baseId}-${suffix}`;
                suffix += 1;
            }
            usedOptionIds.add(id);
            return {
                id,
                label: cleanText(obj.label || `Option ${idx + 1}`, 120),
            };
        })
        : [
            { id: 'a', label: 'The output doubles immediately' },
            { id: 'b', label: 'The output changes proportionally to the scaling factor (k)' },
            { id: 'c', label: 'The output stays fixed regardless of k' },
            { id: 'd', label: 'The relationship becomes undefined for positive inputs' },
        ];
    const rawCorrect = sanitizeStudyArtifactId(rawInput.correctOptionId || firstQ?.correctOptionId || '');
    const correctOptionId = options.some(o => o.id === rawCorrect) ? rawCorrect : options[Math.min(1, options.length - 1)].id;
    const rawHints = Array.isArray(rawInput.hints)
        ? rawInput.hints
        : firstQ && Array.isArray(firstQ.hints)
            ? firstQ.hints
            : [];
    const hints = rawHints.length > 0
        ? rawHints.slice(0, 4).map(h => cleanText(h, 200)).filter(Boolean)
        : [
            `Compare what changes in ${topic} when you move the parameter slider from its minimum to maximum.`,
            'Notice whether the slope or baseline changes when the parameter shifts.',
            'Check how the intermediate state scales from baseline before evaluating the final value.',
        ];
    const paramState = {};
    for (const param of parameters) {
        paramState[param.key] = param.value;
    }
    const concepts = nodes.map((n, idx) => ({
        ...n,
        role: providedRoles[idx] ||
            (idx === 0 ? 'foundation' : idx === 1 ? 'mechanism' : idx === 2 ? 'edge_case' : 'transfer'),
    }));
    const validEdgeRelations = [
        'leads_to',
        'depends_on',
        'contrasts',
        'applies_to',
    ];
    const rawEdges = Array.isArray(rawInput.edges) ? rawInput.edges : [];
    const conceptIdSet = new Set(concepts.map(c => c.id));
    const edges = rawEdges.length
        ? rawEdges
            .slice(0, 16)
            .map((e, idx) => {
            const obj = e && typeof e === 'object' ? e : {};
            const sourceId = sanitizeStudyArtifactId(obj.sourceId || obj.from || '');
            const targetId = sanitizeStudyArtifactId(obj.targetId || obj.to || '');
            if (!conceptIdSet.has(sourceId) || !conceptIdSet.has(targetId))
                return null;
            const relRaw = typeof obj.relation === 'string' ? obj.relation : '';
            const relation = validEdgeRelations.includes(relRaw)
                ? relRaw
                : 'leads_to';
            return {
                id: sanitizeStudyArtifactId(obj.id || `edge-${idx + 1}`) || `edge-${idx + 1}`,
                sourceId,
                targetId,
                label: cleanText(obj.label || 'leads to', 48),
                relation,
            };
        })
            .filter((item) => item !== null)
        : concepts.slice(0, -1).map((c, idx) => ({
            id: `edge-${idx + 1}`,
            sourceId: c.id,
            targetId: concepts[idx + 1].id,
            label: idx === 0 ? 'drives' : idx === 1 ? 'tests' : 'verifies',
            relation: idx === 2 ? 'applies_to' : 'leads_to',
        }));
    const rawSteps = Array.isArray(rawInput.steps) ? rawInput.steps : [];
    const steps = rawSteps.length
        ? rawSteps.slice(0, 10).map((s, idx) => {
            const obj = s && typeof s === 'object' ? s : {};
            return {
                id: sanitizeStudyArtifactId(obj.id || `step-${idx + 1}`) || `step-${idx + 1}`,
                order: Number.isFinite(Number(obj.order)) ? Math.max(1, Math.trunc(Number(obj.order))) : idx + 1,
                title: cleanText(obj.title || `Step ${idx + 1}`, 80),
                detail: cleanText(obj.detail || `Walk through part ${idx + 1} of ${topic}.`, 280),
                conceptId: obj.conceptId && conceptIdSet.has(sanitizeStudyArtifactId(obj.conceptId))
                    ? sanitizeStudyArtifactId(obj.conceptId)
                    : concepts[Math.min(idx, concepts.length - 1)]?.id,
                formula: obj.formula ? cleanText(obj.formula, 80) : undefined,
            };
        })
        : concepts.map((c, idx) => ({
            id: `step-${idx + 1}`,
            order: idx + 1,
            title: c.label,
            detail: c.summary,
            conceptId: c.id,
            ...(c.formula ? { formula: c.formula } : {}),
        }));
    const rawSourceRefs = Array.isArray(rawInput.sourceRefs) ? rawInput.sourceRefs : [];
    const sourceRefs = rawSourceRefs.length
        ? rawSourceRefs.slice(0, 10).map((r, idx) => {
            const obj = r && typeof r === 'object' ? r : {};
            return {
                id: sanitizeStudyArtifactId(obj.id || `src-${idx + 1}`) || `src-${idx + 1}`,
                sourceChunkId: cleanText(obj.sourceChunkId || `chunk-${id}-${idx + 1}`, 64),
                title: cleanText(obj.title || `Source Note ${idx + 1}`, 120),
                excerpt: cleanText(obj.excerpt || `Grounded note for ${topic}.`, 320),
                location: obj.location ? cleanText(obj.location, 80) : undefined,
            };
        })
        : [
            {
                id: `src-${id}-1`,
                sourceChunkId: `chunk-${id}-1`,
                title: `${subject} Core Concept Note`,
                excerpt: `Canonical task-driven spec for ${topic}. Use JSON Patch operations to evolve steps, refs, or questions without regenerating HTML.`,
                location: `${subject} · Generated Spec`,
            },
        ];
    const primaryQuestion = {
        id: `q-${id}`,
        prompt: cleanText(rawInput.questionPrompt ||
            firstQ?.prompt ||
            `In "${title}", which statement accurately describes how the core model behaves when you vary the primary parameter?`, 280) || `Check your understanding of ${topic}.`,
        options,
        correctOptionId,
        explanation: cleanText(rawInput.explanation ||
            `In ${topic}, varying the primary parameter adjusts the output directly along the modeled relationship shown above.`, 280) || '',
        hints,
    };
    return hydrateStudyArtifactProvenance({
        id,
        uri,
        title,
        subject,
        topic,
        description,
        mimeType: MCP_APP_HTML_MIME,
        version: 1,
        concepts,
        nodes: concepts.map(c => ({ ...c })),
        edges,
        steps,
        questions: [primaryQuestion],
        question: { ...primaryQuestion, options: primaryQuestion.options.map(o => ({ ...o })), hints: [...primaryQuestion.hints] },
        parameters,
        ...(rawInput.trace && typeof rawInput.trace === 'object' && validateStudyExecutionTrace(rawInput.trace).ok
            ? { trace: rawInput.trace }
            : {}),
        ...(Array.isArray(rawInput.symbolLedger) && rawInput.symbolLedger.length > 0 && validateSymbolLedger(rawInput.symbolLedger).ok
            ? { symbolLedger: rawInput.symbolLedger }
            : {}),
        chartSeries: buildDefaultChartSeries({
            id,
            topic,
            parameters: paramState,
            sourceRefs,
        }),
        sourceRefs,
        state: {
            selectedNodeId: concepts[0]?.id || '',
            selectedStepId: steps[0]?.id || '',
            selectedSeriesId: 'series-base',
            activeView: 'map',
            activeSlideIndex: 0,
            activeQuestionIndex: 0,
            parameters: paramState,
            hintTier: 0,
            lastAnswerOptionId: '',
            lastAnswerCorrect: null,
            lastFeedback: '',
            lastGlows: [],
            lastGrows: [],
            attempts: 0,
            correctCount: 0,
            streak: 0,
            lastEventType: 'initialized',
            activeProvenance: null,
            updatedAt: nowIso,
        },
        patchHistory: [],
        createdAt: nowIso,
        _meta: {
            ui: {
                resourceUri: uri,
                mimeType: MCP_APP_HTML_MIME,
                visibility: ['model', 'app'],
            },
        },
    });
}
export function cloneArtifact(a) {
    return cloneStudyArtifactSpec(a);
}
export function buildStudyBridgeJsonRpcRequest({ id = `rpc-${Date.now().toString(36)}`, method, params = {}, nonce, }) {
    const existingMeta = params._meta && typeof params._meta === 'object' && !Array.isArray(params._meta)
        ? params._meta
        : {};
    return {
        jsonrpc: '2.0',
        id,
        method,
        params: {
            ...params,
            _meta: {
                ...existingMeta,
                bridgeNonce: String(nonce || ''),
            },
        },
    };
}
export function validateStudyBridgeJsonRpcMessage(data, expectedNonce = '') {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, error: 'Invalid JSON-RPC envelope.' };
    }
    const msg = data;
    if (msg.jsonrpc !== '2.0') {
        return { ok: false, error: 'Expected jsonrpc "2.0".' };
    }
    const method = String(msg.method || '').trim();
    if (!ALLOWED_STUDY_BRIDGE_METHODS.includes(method)) {
        return { ok: false, error: `Disallowed bridge method "${method}".` };
    }
    const rawParams = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)
        ? msg.params
        : {};
    let serialized = '';
    try {
        serialized = JSON.stringify(rawParams);
    }
    catch {
        return { ok: false, error: 'Unserializable bridge params.' };
    }
    if (serialized.length > 16_000) {
        return { ok: false, error: 'Bridge params exceed 16 KB limit.' };
    }
    if (/"(?:__proto__|constructor|prototype)"\s*:/.test(serialized)) {
        return { ok: false, error: 'Forbidden prototype-pollution key detected in bridge params.' };
    }
    const meta = rawParams._meta && typeof rawParams._meta === 'object' && !Array.isArray(rawParams._meta)
        ? rawParams._meta
        : {};
    const rawMetaNonce = Object.prototype.hasOwnProperty.call(meta, 'bridgeNonce') ? meta.bridgeNonce : undefined;
    const msgNonce = typeof rawMetaNonce === 'string' ? rawMetaNonce : '';
    if (!expectedNonce || !msgNonce || msgNonce !== String(expectedNonce)) {
        return { ok: false, error: 'Invalid sandbox bridge nonce.' };
    }
    const id = typeof msg.id === 'string' || typeof msg.id === 'number' || msg.id === null
        ? msg.id
        : null;
    if (method === 'ui/resize') {
        const rawHeight = rawParams.height;
        const parsedHeight = rawHeight === null || rawHeight === undefined || (typeof rawHeight === 'string' && rawHeight.trim() === '')
            ? 460
            : Number.isFinite(Number(rawHeight))
                ? Number(rawHeight)
                : 460;
        const height = Math.max(220, Math.min(1400, Math.round(parsedHeight)));
        return { ok: true, id, method, height, params: { height } };
    }
    const rawVis = Array.isArray(meta.visibility)
        ? meta.visibility.map(v => String(v || '').trim().toLowerCase()).filter(Boolean)
        : undefined;
    if (method === 'ui/event') {
        const eventType = String(rawParams.eventType || '').trim();
        if (!STUDY_BRIDGE_EVENT_TYPES.includes(eventType)) {
            return { ok: false, error: `Unsupported bridge eventType "${eventType}".` };
        }
        const cleanPayload = rawParams.payload && typeof rawParams.payload === 'object' && !Array.isArray(rawParams.payload)
            ? rawParams.payload
            : {};
        return {
            ok: true,
            id,
            method,
            eventType,
            params: {
                artifactId: extractStudyArtifactIdFromUri(rawParams.artifactId || rawParams.resourceUri || ''),
                resourceUri: cleanText(rawParams.resourceUri || '', 120),
                eventType,
                payload: JSON.parse(JSON.stringify(cleanPayload)),
                ...(rawVis ? { _meta: { visibility: rawVis } } : {}),
            },
        };
    }
    if (method === 'tools/call') {
        const toolName = String(rawParams.name || '').trim();
        if (!toolName || !/^[a-zA-Z0-9_.-]{1,80}$/.test(toolName)) {
            return { ok: false, error: 'tools/call requires a valid tool name.' };
        }
        const toolArgs = rawParams.arguments && typeof rawParams.arguments === 'object' && !Array.isArray(rawParams.arguments)
            ? JSON.parse(JSON.stringify(rawParams.arguments))
            : {};
        return {
            ok: true,
            id,
            method,
            params: {
                name: toolName,
                arguments: toolArgs,
                ...(rawVis ? { _meta: { visibility: rawVis } } : {}),
            },
        };
    }
    if (method === 'resources/read') {
        const uri = String(rawParams.uri || '').trim();
        if (!/^(?:ui:\/\/|study:\/\/)[a-zA-Z0-9._:/-]{1,220}$/.test(uri) || uri.includes('..')) {
            return { ok: false, error: 'resources/read requires a valid ui:// or study:// resource URI.' };
        }
        return {
            ok: true,
            id,
            method,
            params: {
                uri,
                ...(rawVis ? { _meta: { visibility: rawVis } } : {}),
            },
        };
    }
    return {
        ok: true,
        id,
        method,
        params: JSON.parse(serialized),
    };
}
//# sourceMappingURL=mcp-study-ui-seeds.js.map