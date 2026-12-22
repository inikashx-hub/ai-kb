// Dual-hypergraph misconception index linking concept hyperedges to recurring error patterns.
export function normalizeErrorCategory(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s)
        return 'unknown';
    if (/concept|gap|forgot|theory|rule|logic/.test(s))
        return 'concept_gap';
    if (/silly|careless|calc|arith|sign/.test(s))
        return 'silly_mistake';
    if (/formula|equation|identity/.test(s))
        return 'formula_slip';
    if (/time|speed|rush|timeout|slow/.test(s))
        return 'time_pressure';
    if (/misread|read|not\b|except|stem/.test(s))
        return 'misread_stem';
    if (/trap|distractor|confus|close/.test(s))
        return 'trap_option';
    return 'unknown';
}
export function normalizeConfidenceLevel(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s)
        return 'unknown';
    if (/high|sure|certain|100/.test(s))
        return 'high';
    if (/med|mod|50|70/.test(s))
        return 'medium';
    if (/low|unsure|weak/.test(s))
        return 'low';
    if (/guess|wild|random|0/.test(s))
        return 'guess';
    return 'unknown';
}
function slugify(raw) {
    return String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'general';
}
function extractTokens(raw) {
    return Array.from(new Set(String(raw || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(t => t.length >= 3))).slice(0, 12);
}
export function buildDualHypergraphIndex(input = {}) {
    const rows = [
        ...(Array.isArray(input?.mistakes) ? input.mistakes : []),
        ...(Array.isArray(input?.traps) ? input.traps : []),
        ...(Array.isArray(input?.tracks) ? input.tracks : []),
        ...(Array.isArray(input?.entries) ? input.entries : []),
    ];
    const conceptMap = new Map();
    const errorMap = new Map();
    const bridgeMap = new Map();
    let totalMistakes = 0;
    for (const row of rows) {
        if (!row || typeof row !== 'object')
            continue;
        const topicLabel = String(row.topic || row.unitKey || 'General Concept').trim();
        const subject = String(row.subject || 'general').trim().toLowerCase();
        const unitKey = String(row.unitKey || `${slugify(subject)}:${slugify(topicLabel)}`);
        const cid = `c:${slugify(unitKey)}`;
        const errCat = normalizeErrorCategory(row.errorType || row.error || row.trapSummary);
        const conf = normalizeConfidenceLevel(row.conf || row.confidence);
        const eid = `e:${errCat}:${slugify(String(row.trapSummary || row.error || row.note || errCat).slice(0, 48))}`;
        const inc = Math.max(1, Number(row.count) || 1);
        totalMistakes += inc;
        let concept = conceptMap.get(cid);
        if (!concept) {
            concept = {
                id: cid,
                label: topicLabel,
                subject,
                unitKey,
                tokens: extractTokens(`${subject} ${topicLabel}`),
                mistakeCount: 0,
            };
            conceptMap.set(cid, concept);
        }
        concept.mistakeCount += inc;
        let errorEdge = errorMap.get(eid);
        if (!errorEdge) {
            errorEdge = {
                id: eid,
                label: String(row.trapSummary || row.error || row.note || errCat.replace(/_/g, ' ')).trim(),
                errorType: errCat,
                count: 0,
                highConfCount: 0,
                topAction: String(row.action || '').trim(),
            };
            errorMap.set(eid, errorEdge);
        }
        errorEdge.count += inc;
        if (conf === 'high')
            errorEdge.highConfCount += inc;
        if (!errorEdge.topAction && row.action)
            errorEdge.topAction = String(row.action).trim();
        const bid = `${cid}|${eid}`;
        const bridge = bridgeMap.get(bid);
        if (bridge)
            bridge.weight += inc;
        else
            bridgeMap.set(bid, { conceptHyperedgeId: cid, errorHyperedgeId: eid, weight: inc });
    }
    const conceptHyperedges = Array.from(conceptMap.values());
    const errorHyperedges = Array.from(errorMap.values());
    const bridges = Array.from(bridgeMap.values()).sort((a, b) => b.weight - a.weight);
    return {
        version: 1,
        updatedAt: new Date().toISOString(),
        conceptHyperedges,
        errorHyperedges,
        bridges,
        bridgeEdges: bridges,
        stats: {
            conceptCount: conceptHyperedges.length,
            errorCount: errorHyperedges.length,
            bridgeCount: bridges.length,
            totalMistakes,
        },
    };
}
export function mergeDualHypergraphDelta(base, deltaRows = []) {
    const rebuilt = buildDualHypergraphIndex({ entries: deltaRows });
    if (!base || typeof base !== 'object')
        return rebuilt;
    const conceptMap = new Map((base.conceptHyperedges || []).map(c => [c.id, { ...c, tokens: [...(c.tokens || [])] }]));
    const errorMap = new Map((base.errorHyperedges || []).map(e => [e.id, { ...e }]));
    const bridgeMap = new Map((base.bridges || base.bridgeEdges || []).map(b => [`${b.conceptHyperedgeId}|${b.errorHyperedgeId}`, { ...b }]));
    for (const c of rebuilt.conceptHyperedges) {
        const prev = conceptMap.get(c.id);
        if (prev) {
            prev.mistakeCount += c.mistakeCount;
            prev.tokens = Array.from(new Set([...prev.tokens, ...c.tokens]));
        }
        else {
            conceptMap.set(c.id, c);
        }
    }
    for (const e of rebuilt.errorHyperedges) {
        const prev = errorMap.get(e.id);
        if (prev) {
            prev.count += e.count;
            prev.highConfCount += e.highConfCount;
            if (!prev.topAction && e.topAction)
                prev.topAction = e.topAction;
        }
        else {
            errorMap.set(e.id, e);
        }
    }
    for (const b of rebuilt.bridges) {
        const key = `${b.conceptHyperedgeId}|${b.errorHyperedgeId}`;
        const prev = bridgeMap.get(key);
        if (prev)
            prev.weight += b.weight;
        else
            bridgeMap.set(key, b);
    }
    const conceptHyperedges = Array.from(conceptMap.values());
    const errorHyperedges = Array.from(errorMap.values());
    const bridges = Array.from(bridgeMap.values()).sort((a, b) => b.weight - a.weight);
    return {
        version: (base.version || 1) + 1,
        updatedAt: new Date().toISOString(),
        conceptHyperedges,
        errorHyperedges,
        bridges,
        bridgeEdges: bridges,
        stats: {
            conceptCount: conceptHyperedges.length,
            errorCount: errorHyperedges.length,
            bridgeCount: bridges.length,
            totalMistakes: (base.stats?.totalMistakes || 0) + rebuilt.stats.totalMistakes,
        },
    };
}
export function lookupUnitMisconceptions(index, query = {}) {
    const bridgeList = index?.bridges || index?.bridgeEdges || [];
    if (!index || bridgeList.length === 0)
        return null;
    const limit = Math.max(1, Number(query.limit) || 6);
    const qTokens = extractTokens(`${query.subject || ''} ${query.topic || ''} ${query.title || ''} ${query.topicKey || ''} ${query.unitKey || ''} ${(query.keywords || []).join(' ')} ${query.text || ''}`);
    const qUnit = String(query.unitKey || query.topicKey || '').trim().toLowerCase();
    const conceptById = new Map(index.conceptHyperedges.map(c => [c.id, c]));
    const errorById = new Map(index.errorHyperedges.map(e => [e.id, e]));
    const scored = [];
    for (const bridge of bridgeList) {
        const concept = conceptById.get(bridge.conceptHyperedgeId);
        const error = errorById.get(bridge.errorHyperedgeId);
        if (!concept || !error)
            continue;
        let score = bridge.weight * 0.25 + error.highConfCount * 0.4;
        if (qUnit && concept.unitKey.toLowerCase() === qUnit)
            score += 4;
        if (query.subject && concept.subject.toLowerCase() === query.subject.trim().toLowerCase())
            score += 1.5;
        for (const qt of qTokens) {
            if (concept.tokens.includes(qt))
                score += 1.0;
        }
        if (score > 0.25)
            scored.push({ concept, error, weight: bridge.weight, score: Number(score.toFixed(3)) });
    }
    const matches = scored.sort((a, b) => b.score - a.score).slice(0, limit);
    if (matches.length === 0)
        return null;
    const top = matches[0];
    return {
        matches,
        confusableNeighbor: matches.length > 1 ? matches[1].concept.label : null,
        exactTrap: top ? top.error.label : null,
    };
}
export function extractWebTrapPatterns(text) {
    const clean = String(text || '');
    if (!clean.trim())
        return [];
    const results = [];
    const patterns = [
        { re: /\b(?:common\s+mistake|pitfall|trap|watch\s+out|misconception)[:\-\s]+([^.\n]{8,140})/gi, errorType: 'trap_option', label: 'Trap' },
        { re: /\b(?:do\s+not\s+confuse|confused\s+with|unlike)[:\-\s]+([^.\n]{8,140})/gi, errorType: 'concept_gap', label: 'Confusion' },
    ];
    for (const p of patterns) {
        let m;
        while ((m = p.re.exec(clean)) !== null) {
            const note = m[1].trim();
            if (!note)
                continue;
            results.push({
                topic: note.split(/\s+/).slice(0, 4).join(' '),
                errorType: p.errorType,
                error: `${p.label}: ${note}`,
                conf: 'medium',
                note,
            });
            if (results.length >= 12)
                return results;
        }
    }
    return results;
}
export function parseTrackTagEntries(rawText, opts = {}) {
    const clean = String(rawText || '');
    if (!clean.trim())
        return [];
    const entries = [];
    const tagRe = /\[(?:TRACK|MISTAKE|TRAP)\s*:\s*([^\]]+)\]/gi;
    let m;
    while ((m = tagRe.exec(clean)) !== null) {
        const parts = m[1].split('|').map(s => s.trim());
        const fields = {};
        for (const p of parts) {
            const eq = p.indexOf('=');
            if (eq > 0)
                fields[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).trim();
        }
        const topic = fields.topic || parts[0] || 'General';
        const subject = fields.subject || 'general';
        const error = fields.error || fields.err || fields.trap || m[1].trim();
        entries.push({
            subject,
            topic,
            errorType: normalizeErrorCategory(fields.errortype || fields.type || error),
            error,
            conf: normalizeConfidenceLevel(fields.conf || fields.confidence || ''),
            action: fields.action || fields.fix || '',
            date: fields.date || new Date().toISOString().slice(0, 10),
            note: opts.source || 'track',
        });
    }
    if (entries.length === 0) {
        for (const line of clean.split('\n')) {
            const trimmed = line.replace(/^[-*]\s*/, '').trim();
            if (!trimmed || trimmed.startsWith('#'))
                continue;
            if (trimmed.includes('|')) {
                const cols = trimmed.split('|').map(s => s.trim()).filter(Boolean);
                if (cols.length >= 2 && !/^[-:]+$/.test(cols[0])) {
                    entries.push({
                        subject: cols[0] || 'general',
                        topic: cols[1] || 'General',
                        error: cols[2] || trimmed,
                        errorType: normalizeErrorCategory(cols[2] || trimmed),
                        conf: normalizeConfidenceLevel(cols[3] || ''),
                        action: cols[4] || '',
                        note: opts.source || 'table',
                    });
                }
            }
        }
    }
    return entries;
}
//# sourceMappingURL=misconception-hypergraph.js.map