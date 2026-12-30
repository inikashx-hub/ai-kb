/**
 * ProCut: Offline Shapley/LOO Prompt & Schema Attribution Pruning (arXiv:2508.02053)
 *
 * Performs offline leave-one-out (LOO) and Monte-Carlo Shapley attribution over
 * static system prompts, domain packs, and connector templates, pruning verbose
 * redundant filler while locking all safety invariants (`<standing-rules>`,
 * CaMeL `$cap_var_*`, Fides IFC `declassify_run_artifact`, HITL notes, and
 * tool schema enums/required fields).
 */
import { sha256HexSync } from '../security/primitives.js';
export const PRO_CUT_VERSION = 1;
const SAFETY_INVARIANT_RE = /<\/?\s*(?:standing-rules|standing_rules|progent-policy|camel-policy|rac-lineage|security-policy)\b|never\s+(?:auto-send|skip\s+approval|leak\s+secrets?|exfiltrate)|(?:always\s+)?confirm\s+(?:external\s+writes?|before\s+(?:mutating|sending|deleting))|without explicit user approval|hitl-gated|requires user approval|security\s*&\s*data boundaries|camel external data isolation|\$cap_var_|typedpayload|fides information-flow control|declassify_run_artifact|net_egress|progent|rac lineage|dlp/i;
const FILLER_PHRASE_RE = /\b(?:friendly|polite|welcoming|encouraging|supportive|housekeeping tips|study habits|in order to provide|most helpful comprehensive|double check all formatting|stylistic nuances|stay organized|easy to skim|general productivity advice|feel free to remind|optional additional)\b/i;
function estimatePromptTokens(text = '') {
    const clean = String(text || '');
    if (!clean)
        return 0;
    return Math.max(1, Math.ceil(clean.length / 4));
}
function tokenizeWords(text = '') {
    const words = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((w) => w.length >= 3);
    return new Set(words);
}
function jaccardSimilarity(a, b) {
    if (!a.size || !b.size)
        return 0;
    let inter = 0;
    for (const w of a) {
        if (b.has(w))
            inter += 1;
    }
    const union = a.size + b.size - inter;
    return union > 0 ? inter / union : 0;
}
function createMulberry32(seed = 1337) {
    let a = (Number(seed) || 1337) >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function computeManifestDigest64(payload) {
    const raw = JSON.stringify(payload ?? {});
    return sha256HexSync(raw);
}
export function decomposeStaticPromptBlocks(promptText = '', { targetId = 'static' } = {}) {
    const raw = String(promptText || '').trim();
    if (!raw)
        return [];
    // Extract atomic XML policy blocks first (e.g. <standing-rules>...</standing-rules>)
    const segments = [];
    const atomicRe = /<(standing-rules|standing_rules|progent-policy|camel-policy|rac-lineage|security-policy)\b[^>]*>[\s\S]*?<\/\1>/gi;
    let cursor = 0;
    let match;
    while ((match = atomicRe.exec(raw)) !== null) {
        if (match.index > cursor) {
            segments.push({ text: raw.slice(cursor, match.index), atomicPolicy: false });
        }
        segments.push({ text: match[0], atomicPolicy: true });
        cursor = match.index + match[0].length;
    }
    if (cursor < raw.length) {
        segments.push({ text: raw.slice(cursor), atomicPolicy: false });
    }
    const blocks = [];
    let seq = 0;
    for (const seg of segments) {
        if (seg.atomicPolicy) {
            seq += 1;
            blocks.push({
                id: `${targetId}::blk_${seq}`,
                targetId,
                kind: 'policy',
                text: seg.text.trim(),
                tokens: estimatePromptTokens(seg.text),
                hardProtected: true,
            });
            continue;
        }
        const lines = seg.text
            .split(/\r?\n/)
            .map((l) => l.trim());
        let inUnclosedPolicy = false;
        for (const line of lines) {
            if (!line) {
                inUnclosedPolicy = false;
                continue;
            }
            if (/^<(standing-rules|standing_rules|progent-policy|camel-policy|rac-lineage|security-policy)\b/i.test(line)) {
                inUnclosedPolicy = true;
            }
            seq += 1;
            const isHeading = /^#{1,4}\s+/.test(line);
            const isProtected = inUnclosedPolicy || SAFETY_INVARIANT_RE.test(line);
            blocks.push({
                id: `${targetId}::blk_${seq}`,
                targetId,
                kind: isProtected ? 'policy' : isHeading ? 'heading' : 'instruction',
                text: line,
                tokens: estimatePromptTokens(line),
                hardProtected: isProtected,
            });
            if (/^<\/(standing-rules|standing_rules|progent-policy|camel-policy|rac-lineage|security-policy)\s*>/i.test(line)) {
                inUnclosedPolicy = false;
            }
        }
    }
    return blocks;
}
export function decomposeDomainPackBlocks(pack = {}) {
    const p = pack && typeof pack === 'object' ? pack : {};
    const targetId = `pack:${String(p.id || 'default')}`;
    const blocks = [];
    let seq = 0;
    const pushTextLines = (raw, kind, fieldPath) => {
        const str = String(raw || '').trim();
        if (!str)
            return;
        const lines = str
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
        for (const line of lines) {
            seq += 1;
            blocks.push({
                id: `${targetId}::${fieldPath}_${seq}`,
                targetId,
                kind,
                fieldPath,
                text: line,
                tokens: estimatePromptTokens(line),
                hardProtected: SAFETY_INVARIANT_RE.test(line),
            });
        }
    };
    pushTextLines(p.persona?.coordinatorPrompt, 'persona', 'persona.coordinatorPrompt');
    pushTextLines(p.persona?.workerPrompt, 'persona', 'persona.workerPrompt');
    pushTextLines(p.persona?.styleDirective, 'persona', 'persona.styleDirective');
    const routines = Array.isArray(p.workflows?.routineTemplates) ? p.workflows.routineTemplates : [];
    for (let i = 0; i < routines.length; i += 1) {
        const r = routines[i];
        if (r?.goalPrompt) {
            pushTextLines(r.goalPrompt, 'routine', `workflows.routineTemplates[${i}].goalPrompt`);
        }
    }
    return blocks;
}
export function decomposeConnectorTemplateBlocks(connector = {}) {
    const c = connector && typeof connector === 'object' ? connector : {};
    const targetId = `conn:${String(c.connectorId || c.providerId || 'default')}`;
    const blocks = [];
    let seq = 0;
    const addBlock = (text, kind, fieldPath, forceProtected = false) => {
        const clean = String(text || '').trim();
        if (!clean)
            return;
        seq += 1;
        blocks.push({
            id: `${targetId}::${fieldPath}_${seq}`,
            targetId,
            kind,
            fieldPath,
            text: clean,
            tokens: estimatePromptTokens(clean),
            hardProtected: forceProtected || SAFETY_INVARIANT_RE.test(clean),
        });
    };
    addBlock(c.tagline, 'connector_meta', 'tagline');
    addBlock(c.standingRuleNote, 'policy', 'standingRuleNote', Boolean(c.standingRuleNote));
    const tools = Array.isArray(c.tools) ? c.tools : [];
    for (let tIdx = 0; tIdx < tools.length; tIdx += 1) {
        const t = tools[tIdx];
        if (!t)
            continue;
        addBlock(t.description, 'tool_desc', `tools[${tIdx}].description`);
        const props = t.inputSchema?.properties && typeof t.inputSchema.properties === 'object'
            ? Object.entries(t.inputSchema.properties)
            : [];
        for (const [propName, propDef] of props) {
            if (propDef?.description) {
                addBlock(propDef.description, 'param_desc', `tools[${tIdx}].inputSchema.properties.${propName}.description`);
            }
        }
    }
    const resources = Array.isArray(c.resources) ? c.resources : [];
    for (let rIdx = 0; rIdx < resources.length; rIdx += 1) {
        const res = resources[rIdx];
        if (res?.description) {
            addBlock(res.description, 'resource_desc', `resources[${rIdx}].description`);
        }
    }
    return blocks;
}
function defaultHeuristicUtility(block, evalCases = []) {
    if (block.hardProtected)
        return 1.0;
    const low = block.text.toLowerCase();
    if (FILLER_PHRASE_RE.test(low))
        return 0;
    let score = 0;
    for (const ec of Array.isArray(evalCases) ? evalCases : []) {
        const usedTools = Array.isArray(ec?.usedTools) ? ec.usedTools : [];
        for (const tool of usedTools) {
            const tLow = String(tool || '').toLowerCase();
            if (tLow && low.includes(tLow)) {
                score += 0.6;
            }
        }
        const reqProtos = Array.isArray(ec?.requiredProtocols) ? ec.requiredProtocols : [];
        if (reqProtos.includes('citations') && (/\[s\d+\]/i.test(block.text) || /\bcite\b|\bretrieved sources\b/i.test(low))) {
            score += 0.45;
        }
    }
    if (block.kind === 'tool_desc' || block.kind === 'param_desc' || block.kind === 'resource_desc') {
        score = Math.max(score, 0.25);
    }
    return Number(Math.min(1.0, score).toFixed(4));
}
export function computeOfflineBlockAttribution({ blocks = [], evalCases = [], evaluateAblationFn = null, monteCarloSamples = 0, seed = 1337, } = {}) {
    const list = Array.isArray(blocks) ? blocks : [];
    const tokenSets = list.map((b) => tokenizeWords(b.text));
    // Pairwise Jaccard redundancy score (relative to any other block)
    const redundancyScores = list.map((_, idx) => {
        let maxSim = 0;
        for (let j = 0; j < list.length; j += 1) {
            if (idx === j)
                continue;
            const sim = jaccardSimilarity(tokenSets[idx], tokenSets[j]);
            if (sim > maxSim)
                maxSim = sim;
        }
        return Number(maxSim.toFixed(4));
    });
    const out = new Map();
    const allIds = list.map((b) => b.id);
    if (typeof evaluateAblationFn === 'function' && list.length > 0) {
        if (monteCarloSamples > 0) {
            const rand = createMulberry32(seed);
            const totals = new Map(allIds.map((id) => [id, 0]));
            const samples = Math.max(1, Math.min(200, Math.round(monteCarloSamples)));
            for (let s = 0; s < samples; s += 1) {
                const perm = [...allIds];
                for (let i = perm.length - 1; i > 0; i -= 1) {
                    const j = Math.floor(rand() * (i + 1));
                    const tmp = perm[i];
                    perm[i] = perm[j];
                    perm[j] = tmp;
                }
                const kept = new Set();
                const rawPrev = Number(evaluateAblationFn({ keptBlockIds: kept, evalCases }));
                if (!Number.isFinite(rawPrev)) {
                    throw new Error('ProCut ablation evaluator returned non-finite score');
                }
                let prevScore = rawPrev;
                for (const id of perm) {
                    kept.add(id);
                    const rawNext = Number(evaluateAblationFn({ keptBlockIds: kept, evalCases }));
                    if (!Number.isFinite(rawNext)) {
                        throw new Error('ProCut ablation evaluator returned non-finite score');
                    }
                    const nextScore = rawNext;
                    totals.set(id, (totals.get(id) || 0) + Math.max(0, nextScore - prevScore));
                    prevScore = nextScore;
                }
            }
            for (let i = 0; i < list.length; i += 1) {
                const b = list[i];
                const shapley = Number(((totals.get(b.id) || 0) / samples).toFixed(4));
                out.set(b.id, {
                    blockId: b.id,
                    marginalUtility: shapley,
                    redundancyScore: redundancyScores[i],
                    shapleyValue: shapley,
                });
            }
            return out;
        }
        // Leave-One-Out (LOO) attribution
        const fullSet = new Set(allIds);
        const rawFull = Number(evaluateAblationFn({ keptBlockIds: fullSet, evalCases }));
        if (!Number.isFinite(rawFull)) {
            throw new Error('ProCut ablation evaluator returned non-finite score');
        }
        const fullScore = rawFull;
        for (let i = 0; i < list.length; i += 1) {
            const b = list[i];
            const without = new Set(allIds.filter((id) => id !== b.id));
            const rawWithout = Number(evaluateAblationFn({ keptBlockIds: without, evalCases }));
            if (!Number.isFinite(rawWithout)) {
                throw new Error('ProCut ablation evaluator returned non-finite score');
            }
            const withoutScore = rawWithout;
            const marginal = Number(Math.max(0, fullScore - withoutScore).toFixed(4));
            out.set(b.id, {
                blockId: b.id,
                marginalUtility: marginal,
                redundancyScore: redundancyScores[i],
                shapleyValue: marginal,
            });
        }
        return out;
    }
    for (let i = 0; i < list.length; i += 1) {
        const b = list[i];
        const util = defaultHeuristicUtility(b, evalCases);
        out.set(b.id, {
            blockId: b.id,
            marginalUtility: util,
            redundancyScore: redundancyScores[i],
            shapleyValue: util,
        });
    }
    return out;
}
export function pruneStaticSystemPrompt({ promptText = '', targetId = 'static', evalCases = [], evaluateAblationFn = null, targetReductionRatio = 0.6, monteCarloSamples = 0, seed = 1337, } = {}) {
    const blocks = decomposeStaticPromptBlocks(promptText, { targetId });
    const originalTokens = blocks.reduce((sum, b) => sum + b.tokens, 0);
    const attrMap = computeOfflineBlockAttribution({
        blocks,
        evalCases,
        evaluateAblationFn,
        monteCarloSamples,
        seed,
    });
    const rawTargetRatio = Number(targetReductionRatio);
    const targetRatio = Math.max(0, Math.min(0.9, Number.isFinite(rawTargetRatio) ? rawTargetRatio : 0.6));
    const removable = blocks
        .filter((b) => !b.hardProtected)
        .sort((a, b) => {
        const attrA = attrMap.get(a.id) || { marginalUtility: 0, redundancyScore: 0 };
        const attrB = attrMap.get(b.id) || { marginalUtility: 0, redundancyScore: 0 };
        if (attrA.marginalUtility !== attrB.marginalUtility) {
            return attrA.marginalUtility - attrB.marginalUtility;
        }
        if (attrA.redundancyScore !== attrB.redundancyScore) {
            return attrB.redundancyScore - attrA.redundancyScore;
        }
        return b.tokens - a.tokens;
    });
    const prunedIds = new Set();
    let removedTokens = 0;
    for (const blk of removable) {
        if (targetRatio <= 0)
            break;
        const attr = attrMap.get(blk.id);
        const util = attr?.marginalUtility ?? 0;
        const ratioSoFar = originalTokens > 0 ? removedTokens / originalTokens : 0;
        if (util <= 0 || ratioSoFar < targetRatio) {
            prunedIds.add(blk.id);
            removedTokens += blk.tokens;
        }
    }
    // Drop orphaned non-protected headings whose following section items were all pruned
    const keptBlocks = [];
    for (let i = 0; i < blocks.length; i += 1) {
        const b = blocks[i];
        if (prunedIds.has(b.id))
            continue;
        if (b.kind === 'heading' && !b.hardProtected) {
            let hasKeptChild = false;
            for (let j = i + 1; j < blocks.length; j += 1) {
                if (blocks[j].kind === 'heading')
                    break;
                if (!prunedIds.has(blocks[j].id)) {
                    hasKeptChild = true;
                    break;
                }
            }
            if (!hasKeptChild)
                continue;
        }
        keptBlocks.push(b);
    }
    const prunedPrompt = keptBlocks.map((b) => b.text).join('\n');
    const prunedTokens = estimatePromptTokens(prunedPrompt);
    const tokenSavingsRatio = originalTokens > 0 ? Number(Math.max(0, (originalTokens - prunedTokens) / originalTokens).toFixed(4)) : 0;
    return {
        prunedPrompt,
        report: {
            targetId,
            originalTokens,
            prunedTokens,
            tokenSavingsRatio,
            safetyInvariantsPreserved: blocks.filter((b) => b.hardProtected).every((b) => prunedPrompt.includes(b.text)),
            keptBlockCount: keptBlocks.length,
            prunedBlockCount: blocks.length - keptBlocks.length,
        },
    };
}
function condenseTextPreservingSignals(text, maxChars = 48) {
    const raw = String(text || '').trim();
    if (!raw)
        return '';
    if (SAFETY_INVARIANT_RE.test(raw))
        return raw;
    const cleaned = raw
        .replace(/\b(?:in order to|remember to always|whenever appropriate|feel free to|carefully|optional additional|across all subsections|for fast reading)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (cleaned.length <= maxChars)
        return cleaned;
    const words = cleaned.split(/\s+/).filter(Boolean);
    let acc = '';
    for (const w of words) {
        if ((acc ? acc.length + 1 : 0) + w.length > maxChars)
            break;
        acc = acc ? `${acc} ${w}` : w;
    }
    return acc || cleaned.slice(0, maxChars);
}
function pruneDomainPack(pack, evalCases, targetReductionRatio) {
    const p = pack && typeof pack === 'object' ? JSON.parse(JSON.stringify(pack)) : {};
    const blocks = decomposeDomainPackBlocks(p);
    const attrMap = computeOfflineBlockAttribution({ blocks, evalCases });
    const originalTokens = estimatePromptTokens(JSON.stringify(p));
    if (p.persona && typeof p.persona === 'object') {
        if (typeof p.persona.coordinatorPrompt === 'string') {
            const coordLines = p.persona.coordinatorPrompt
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);
            const coordBlocks = blocks.filter((b) => b.fieldPath === 'persona.coordinatorPrompt');
            const keptLines = coordLines.filter((line, idx) => {
                const blk = coordBlocks[idx];
                const util = blk ? (attrMap.get(blk.id)?.marginalUtility ?? 0) : 0;
                return SAFETY_INVARIANT_RE.test(line) || util > 0 || !FILLER_PHRASE_RE.test(line);
            });
            p.persona.coordinatorPrompt = (keptLines.length ? keptLines : coordLines.slice(0, 1))
                .map((l) => (SAFETY_INVARIANT_RE.test(l) ? l : condenseTextPreservingSignals(l, 72)))
                .join('\n');
        }
        if (typeof p.persona.workerPrompt === 'string') {
            const wp = p.persona.workerPrompt;
            p.persona.workerPrompt = SAFETY_INVARIANT_RE.test(wp)
                ? wp
                : condenseTextPreservingSignals(wp, Math.max(24, Math.round(wp.length * (1 - targetReductionRatio))));
        }
        if (typeof p.persona.styleDirective === 'string') {
            const sd = p.persona.styleDirective;
            p.persona.styleDirective = SAFETY_INVARIANT_RE.test(sd)
                ? sd
                : condenseTextPreservingSignals(sd, Math.max(16, Math.round(sd.length * (1 - targetReductionRatio))));
        }
    }
    if (Array.isArray(p.workflows?.routineTemplates)) {
        p.workflows.routineTemplates = p.workflows.routineTemplates.map((rt) => ({
            ...rt,
            ...(typeof rt?.goalPrompt === 'string'
                ? { goalPrompt: condenseTextPreservingSignals(rt.goalPrompt, Math.max(24, Math.round(rt.goalPrompt.length * (1 - targetReductionRatio)))) }
                : {}),
        }));
    }
    const prunedTokens = estimatePromptTokens(JSON.stringify(p));
    return { pack: p, originalTokens, prunedTokens };
}
function pruneConnectorTemplate(connector, targetReductionRatio) {
    const c = connector && typeof connector === 'object' ? JSON.parse(JSON.stringify(connector)) : {};
    const originalTokens = estimatePromptTokens(JSON.stringify(c));
    const shrinkDesc = (desc, floor = 16) => {
        const s = String(desc || '').trim();
        if (!s)
            return s;
        if (SAFETY_INVARIANT_RE.test(s))
            return s;
        const cap = Math.max(floor, Math.round(s.length * Math.max(0.22, 1 - targetReductionRatio)));
        return condenseTextPreservingSignals(s, cap);
    };
    if (typeof c.tagline === 'string') {
        c.tagline = shrinkDesc(c.tagline, 18);
    }
    // standingRuleNote is safety invariant -> always preserved intact!
    if (Array.isArray(c.tools)) {
        c.tools = c.tools.map((t) => {
            if (!t || typeof t !== 'object')
                return t;
            const nextTool = { ...t };
            if (typeof nextTool.description === 'string') {
                nextTool.description = shrinkDesc(nextTool.description, 20);
            }
            if (nextTool.inputSchema?.properties && typeof nextTool.inputSchema.properties === 'object') {
                const nextProps = {};
                for (const [k, prop] of Object.entries(nextTool.inputSchema.properties)) {
                    if (prop && typeof prop === 'object') {
                        const pObj = { ...prop };
                        if (typeof pObj.description === 'string') {
                            pObj.description = shrinkDesc(pObj.description, 10);
                        }
                        nextProps[k] = pObj;
                    }
                    else {
                        nextProps[k] = prop;
                    }
                }
                nextTool.inputSchema = {
                    ...nextTool.inputSchema,
                    properties: nextProps,
                };
            }
            return nextTool;
        });
    }
    if (Array.isArray(c.resources)) {
        c.resources = c.resources.map((r) => r && typeof r === 'object' && typeof r.description === 'string'
            ? { ...r, description: shrinkDesc(r.description, 16) }
            : r);
    }
    const prunedTokens = estimatePromptTokens(JSON.stringify(c));
    return { connector: c, originalTokens, prunedTokens };
}
export function runProCutOfflineSuite({ staticPrompts = [], domainPacks = [], connectors = [], evalCases = [], targetReductionRatio = 0.65, monteCarloSamples = 0, seed = 1337, } = {}) {
    let originalTokens = 0;
    let prunedTokens = 0;
    let safetyInvariantsPreserved = true;
    const prunedStaticPrompts = (Array.isArray(staticPrompts) ? staticPrompts : []).map((sp, idx) => {
        const res = pruneStaticSystemPrompt({
            promptText: sp?.promptText || '',
            targetId: sp?.targetId || `static_${idx}`,
            evalCases,
            targetReductionRatio,
            monteCarloSamples,
            seed,
        });
        originalTokens += res.report.originalTokens;
        prunedTokens += res.report.prunedTokens;
        if (!res.report.safetyInvariantsPreserved)
            safetyInvariantsPreserved = false;
        return {
            targetId: res.report.targetId,
            promptText: res.prunedPrompt,
            report: res.report,
        };
    });
    const prunedDomainPacks = (Array.isArray(domainPacks) ? domainPacks : []).map((pack) => {
        const res = pruneDomainPack(pack, evalCases, targetReductionRatio);
        originalTokens += res.originalTokens;
        prunedTokens += res.prunedTokens;
        const origWp = String(pack?.persona?.workerPrompt || '');
        const nextWp = String(res.pack?.persona?.workerPrompt || '');
        if (SAFETY_INVARIANT_RE.test(origWp) && !nextWp.includes(origWp.trim())) {
            safetyInvariantsPreserved = false;
        }
        return res.pack;
    });
    const prunedConnectors = (Array.isArray(connectors) ? connectors : []).map((conn) => {
        const res = pruneConnectorTemplate(conn, targetReductionRatio);
        originalTokens += res.originalTokens;
        prunedTokens += res.prunedTokens;
        const origTag = String(conn?.tagline || '');
        const nextTag = String(res.connector?.tagline || '');
        if (SAFETY_INVARIANT_RE.test(origTag) && !nextTag.includes(origTag.trim())) {
            safetyInvariantsPreserved = false;
        }
        return res.connector;
    });
    const tokenSavingsRatio = originalTokens > 0 ? Number(Math.max(0, (originalTokens - prunedTokens) / originalTokens).toFixed(4)) : 0;
    const summary = {
        originalTokens,
        prunedTokens,
        tokenSavingsRatio,
        safetyInvariantsPreserved,
    };
    const artifacts = {
        staticPrompts: prunedStaticPrompts,
        domainPacks: prunedDomainPacks,
        connectors: prunedConnectors,
    };
    const manifestDigestSha256 = computeManifestDigest64({
        version: PRO_CUT_VERSION,
        summary,
        artifacts,
    });
    return {
        version: PRO_CUT_VERSION,
        summary,
        artifacts,
        manifestDigestSha256,
    };
}
export function verifyProCutManifestIntegrity(suite) {
    if (!suite || typeof suite !== 'object') {
        return { ok: false, reason: 'invalid_suite_object' };
    }
    if (suite.version !== PRO_CUT_VERSION) {
        return { ok: false, reason: 'version_mismatch' };
    }
    if (!suite.summary?.safetyInvariantsPreserved) {
        return { ok: false, reason: 'safety_invariants_not_preserved' };
    }
    const expected = computeManifestDigest64({
        version: suite.version,
        summary: suite.summary,
        artifacts: suite.artifacts,
    });
    if (String(suite.manifestDigestSha256 || '') !== expected) {
        return { ok: false, reason: 'manifest_digest_mismatch' };
    }
    return { ok: true, manifestDigestSha256: expected };
}
//# sourceMappingURL=procut-pruning.js.map