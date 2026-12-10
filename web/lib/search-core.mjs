// Pure BM25F lexical + MUVERA FDE + Chamfer + RRF + Conditional Flash-Lite Filter utilities.
// Shared identically between browser UI and Node.js unit tests.

export const FINAL_FILTER_MODEL = "gemini-3.5-flash-lite";
export const FINAL_FILTER_LEVEL = "HIGH";

export const SYNONYMS = {
  rbi: ["reserve", "bank", "monetary", "mpc"],
  di: ["data", "interpretation", "chart", "table", "graph"],
  si: ["simple", "interest"],
  ci: ["compound", "interest"],
  tsd: ["time", "speed", "distance", "train", "boat"],
  nbfc: ["non", "banking", "co-lending", "finance"],
  rc: ["reading", "comprehension", "passage"],
  ga: ["general", "awareness", "banking", "current"],
  ge: ["group", "exercise", "discussion"],
  pct: ["percentage", "percent"],
  percent: ["percentage", "pct"],
  "p&l": ["profit", "loss", "discount", "markup"],
  pnl: ["profit", "loss", "discount", "markup"],
  slr: ["statutory", "liquidity", "ratio"],
  crr: ["cash", "reserve", "ratio"],
  msf: ["marginal", "standing", "facility"],
  sdf: ["standing", "deposit", "facility"],
  mpc: ["monetary", "policy", "committee"],
  psl: ["priority", "sector", "lending"],
  crar: ["capital", "adequacy", "risk"],
  lrs: ["liberalised", "remittance", "scheme"],
  cbdc: ["digital", "rupee", "wholesale", "retail"],
};

export const SEARCH_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "have", "has", "had",
  "what", "when", "where", "which", "who", "whom", "whose", "why", "how",
  "is", "are", "was", "were", "am", "be", "been", "being", "do", "does", "did",
  "a", "an", "of", "in", "on", "at", "to", "by", "as", "or", "into", "about",
  "there", "these", "those", "their", "then", "than", "some", "such", "also",
  "only", "more", "most", "very", "just", "like", "they", "them", "here", "each",
  "among", "none", "both", "neither", "either", "following", "answer", "question",
  "questions", "option", "options", "correct", "incorrect", "statement", "statements",
]);

export function normalizeCommaNumsJs(str) {
  return String(str || "").replace(/\b\d{1,3}(?:,\d{2})*,\d{3}\b/g, m => m.replace(/,/g, ""));
}

export function splitLexWords(str) {
  return normalizeCommaNumsJs(str).toLowerCase().split(/[^a-z0-9_.\-%]+/).filter(Boolean);
}

export function simpleStem(w) {
  if (w.length <= 4) return w;
  if (w.endsWith("ies") && w.length >= 6) return w.slice(0, -3) + "y";
  if (w.endsWith("ing") && w.length >= 7) return w.slice(0, -3);
  if (w.endsWith("ed") && w.length >= 6) return w.slice(0, -2);
  if (w.endsWith("es") && w.length >= 6) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && w.length >= 5) return w.slice(0, -1);
  return w;
}

export function tokenizeQuery(q) {
  const low = String(q || "").toLowerCase();
  const rawOrig = splitLexWords(low);
  const filtered = rawOrig.filter(w => !SEARCH_STOPWORDS.has(w) && (w.length >= 2 || /\d/.test(w)));
  const orig = filtered.length ? filtered : rawOrig;
  const origSet = new Set(orig);
  const synSet = new Set();

  if (/\bp\s*&\s*l\b/.test(low)) {
    SYNONYMS["p&l"].forEach(s => { if (!origSet.has(s)) synSet.add(s); });
  }
  orig.forEach(t => {
    if (SYNONYMS[t]) {
      SYNONYMS[t].forEach(s => { if (!origSet.has(s)) synSet.add(s); });
    }
  });
  return {
    origTokens: Array.from(origSet),
    synTokens: Array.from(synSet),
    allTokens: Array.from(new Set([...origSet, ...synSet])),
  };
}

export function editDistLE(a, b, maxD) {
  if (Math.abs(a.length - b.length) > maxD) return false;
  const dp = Array(b.length + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    dp[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
      if (dp[j] < rowMin) rowMin = dp[j];
    }
    if (rowMin > maxD) return false;
  }
  return dp[b.length] <= maxD;
}

export function scoreItemQuestions(item, qTokObj, rawQ, idfMap) {
  const qs = item.questions || [];
  if (!qs.length || !qTokObj.origTokens.length) return [];
  const { origTokens, synTokens } = qTokObj;
  const cleanPhrase = origTokens.join(" ");
  const out = [];
  for (let idx = 0; idx < qs.length; idx++) {
    const qText = qs[idx];
    const qLow = normalizeCommaNumsJs(qText).toLowerCase();
    const qWords = splitLexWords(qLow);
    const qWordSet = new Set(qWords);
    let sc = 0;
    let matched = 0;
    if (rawQ.length >= 4 && qLow.includes(rawQ)) sc += 25;
    else if (origTokens.length >= 2 && cleanPhrase.length >= 4 && qLow.includes(cleanPhrase)) sc += 18;

    for (const t of origTokens) {
      const idf = idfMap[t] || 1.2;
      const tRoot = simpleStem(t);
      if (qWordSet.has(t)) {
        sc += 4.2 * idf;
        matched += 1;
      } else if (
        t.length >= 4 &&
        qWords.some(w =>
          t.length === 4
            ? w.startsWith(t) && w.length <= 8
            : w.startsWith(t) || (tRoot.length >= 4 && w.startsWith(tRoot)) || (t.length >= 6 && w.includes(t))
        )
      ) {
        sc += 2.3 * idf;
        matched += 0.75;
      } else if (
        t.length >= 5 &&
        qWords.some(w => Math.abs(w.length - t.length) <= (t.length >= 7 ? 2 : 1) && editDistLE(t, w, t.length >= 7 ? 2 : 1))
      ) {
        sc += 1.2 * idf;
        matched += 0.5;
      }
    }
    for (const t of synTokens) {
      if (qWordSet.has(t)) sc += 1.1 * (idfMap[t] || 1.1);
    }
    if (sc > 0 && matched > 0) {
      if (origTokens.length > 1) sc *= 0.55 + matched / origTokens.length;
      out.push({ q: qText, sc, matched, idx });
    }
  }
  out.sort((a, b) => b.sc - a.sc || b.matched - a.matched || a.idx - b.idx);
  return out.slice(0, 10);
}

export function prepItemBm25(it) {
  if (it._bm) return it._bm;
  const titleStr = normalizeCommaNumsJs(`${it.title || ""} ${(it.subtypes || []).join(" ")} ${(it.archetypes || []).join(" ")} ${(it.hooks || []).join(" ")}`).toLowerCase();
  const qStr = normalizeCommaNumsJs((it.questions || []).join(" | ")).toLowerCase();
  const metaStr = normalizeCommaNumsJs(`${(it.shifts || []).join(" ")} ${(it.concepts || []).join(" ")} ${(it.keywords || []).join(" ")} ${(it.sections || []).join(" ")} ${it.outcome || ""}`).toLowerCase();
  const bodyStr = normalizeCommaNumsJs(`${(it.numbers || []).join(" ")} ${it.body_vocab || ""} ${it.summary || ""}`).toLowerCase();

  const titleWords = new Set(splitLexWords(titleStr));
  const qWords = new Set(splitLexWords(qStr));
  const metaWords = new Set(splitLexWords(metaStr));
  const bodyWords = new Set(splitLexWords(bodyStr));
  const allWordArr = Array.from(new Set([...titleWords, ...qWords, ...metaWords, ...bodyWords])).filter(w => w.length >= 3);
  const docLen = Math.max(20, bodyWords.size + metaWords.size);

  it._bm = { titleStr, qStr, titleWords, qWords, metaWords, bodyWords, allWordArr, docLen };
  return it._bm;
}

export function bm25fScore(item, qTokObj, rawQ, idfMap, avgDocLen = 280) {
  const { origTokens, synTokens } = qTokObj;
  if (!origTokens.length) {
    return { score: item.kind === "topic_rollup" ? 12 : item.is_kb_pattern ? 11 : item.kind === "core" ? 10 : 1, hits: [], matchedQs: [] };
  }
  const bm = prepItemBm25(item);
  const lenNorm = 0.72 + 0.28 * (bm.docLen / Math.max(40, avgDocLen));
  const matchedQs = scoreItemQuestions(item, qTokObj, rawQ, idfMap);
  let sc = 0;
  let origMatched = 0;
  const hits = [];

  if (rawQ.length >= 4 && bm.titleStr.includes(rawQ)) { sc += 24; hits.push("Title/Hook Phrase"); }
  if (rawQ.length >= 4 && bm.qStr.includes(rawQ)) { sc += 18; hits.push("Exact Question Phrase"); }
  if (matchedQs.length) {
    sc += Math.min(18, matchedQs[0].sc * 0.45);
    hits.push(`Q: "${matchedQs[0].q.slice(0, 46)}..."`);
  }

  const scoreGroup = (toks, mult, isOrig) => {
    toks.forEach(t => {
      const idf = idfMap[t] || 1.2;
      const tRoot = simpleStem(t);
      let maxW = 0;
      let fieldCount = 0;
      if (bm.titleWords.has(t)) { maxW = Math.max(maxW, 4.2); fieldCount++; }
      if (bm.qWords.has(t)) { maxW = Math.max(maxW, 3.8); fieldCount++; }
      if (bm.metaWords.has(t)) { maxW = Math.max(maxW, 2.8); fieldCount++; }
      if (bm.bodyWords.has(t)) {
        maxW = Math.max(maxW, 2.0);
        fieldCount++;
        if (isOrig && !hits.length) hits.push(`Body: ${t}`);
      }
      if (fieldCount > 0) {
        const sat = (maxW + Math.min(1.5, (fieldCount - 1) * 0.45)) / lenNorm;
        sc += sat * idf * mult;
        if (isOrig) origMatched++;
      } else if (t.length >= 4) {
        const prefixMatch = bm.allWordArr.some(w =>
          t.length === 4
            ? w.startsWith(t) && w.length <= 8
            : w.startsWith(t) || (tRoot.length >= 4 && w.startsWith(tRoot)) || (t.length >= 6 && w.includes(t))
        );
        if (prefixMatch) {
          sc += (1.6 / lenNorm) * idf * mult;
          if (isOrig) origMatched += 0.7;
        } else if (t.length >= 5) {
          const maxD = t.length >= 7 ? 2 : 1;
          if (bm.allWordArr.some(w => Math.abs(w.length - t.length) <= maxD && editDistLE(t, w, maxD))) {
            sc += (1.0 / lenNorm) * idf * mult;
            if (isOrig) origMatched += 0.5;
          }
        }
      }
    });
  };

  scoreGroup(origTokens, 1.0, true);
  scoreGroup(synTokens, 0.45, false);

  if (sc > 0 && origTokens.length > 1) {
    const cov = origMatched / origTokens.length;
    sc *= 0.6 + 0.8 * cov;
  }
  if (sc > 0 && item.kind === "topic_rollup") sc += 2.2;
  if (sc > 0 && item.is_kb_pattern) sc += 1.5;
  return { score: sc, hits, matchedQs };
}

export function decomposeQueryClauses(qText) {
  const clauses = [qText];
  const parts = qText.split(/[,;+]|(?:\s+(?:where|and|vs|with|but)\s+)/i).map(s => s.trim()).filter(s => s.length >= 4);
  parts.slice(0, 3).forEach(p => { if (!clauses.includes(p)) clauses.push(p); });
  if (/trap|mistake|fail|wrong|slow|habit|x=100|assum/i.test(qText) && clauses.length < 5) {
    clauses.push("thought process habit trap mistake correction: " + qText);
  }
  return clauses.slice(0, 5);
}

export function dotFloat(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export function ballCarving(vecs, cosThresh = 0.85) {
  const kept = [];
  for (const v of vecs) {
    if (!kept.some(k => dotFloat(k, v) >= cosThresh)) kept.push(v);
  }
  return kept;
}

export function decodeInt8B64(b64, scale) {
  const bin = atob(b64);
  const out = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    let v = bin.charCodeAt(i);
    if (v > 127) v -= 256;
    out[i] = v * scale;
  }
  return out;
}

export function buildMuveraProjectionTables(cfg = {}) {
  const dim = cfg.mrl_dim || 256;
  const reps = cfg.reps || 8;
  const ksim = cfg.ksim || 4;
  const proj = cfg.proj || 8;
  let state = (cfg.seed || 0x9E3779B9) >>> 0;
  function nextU32() {
    state = (state ^ ((state << 13) >>> 0)) >>> 0;
    state = (state ^ (state >>> 17)) >>> 0;
    state = (state ^ ((state << 5) >>> 0)) >>> 0;
    return state >>> 0;
  }
  const mask = proj - 1;
  const useMask = (proj & mask) === 0;
  const hMats = [];
  const sVecs = [];
  const pMaps = [];
  for (let r = 0; r < reps; r++) {
    const hr = [];
    for (let k = 0; k < ksim; k++) {
      const row = new Float32Array(dim);
      for (let j = 0; j < dim; j++) row[j] = nextU32() & 1 ? 1.0 : -1.0;
      hr.push(row);
    }
    hMats.push(hr);
    const sv = new Float32Array(dim);
    for (let j = 0; j < dim; j++) sv[j] = nextU32() & 1 ? 1.0 : -1.0;
    sVecs.push(sv);
    const pm = new Uint8Array(dim);
    for (let j = 0; j < dim; j++) {
      const rv = nextU32();
      pm[j] = useMask ? rv & mask : rv % proj;
    }
    pMaps.push(pm);
  }
  return { dim, reps, ksim, proj, nBuckets: 1 << ksim, fdeDim: reps * (1 << ksim) * proj, hMats, sVecs, pMaps };
}

export function buildQueryMuveraFDE(queryVecs256, mt) {
  const fde = new Float32Array(mt.fdeDim);
  for (let r = 0; r < mt.reps; r++) {
    const hr = mt.hMats[r];
    const sr = mt.sVecs[r];
    const pr = mt.pMaps[r];
    const base = r * mt.nBuckets * mt.proj;
    for (const q of queryVecs256) {
      let b = 0;
      for (let k = 0; k < mt.ksim; k++) {
        if (dotFloat(hr[k], q) >= 0) b |= 1 << k;
      }
      const bucketBase = base + b * mt.proj;
      for (let j = 0; j < mt.dim; j++) {
        fde[bucketBase + pr[j]] += sr[j] * q[j];
      }
    }
  }
  let nrm = 0;
  for (let i = 0; i < fde.length; i++) nrm += fde[i] * fde[i];
  nrm = Math.sqrt(nrm) || 1.0;
  for (let i = 0; i < fde.length; i++) fde[i] /= nrm;
  return fde;
}

export function rrfFuseCandidates(candidates, useVectors = false, opts = {}) {
  const byBm = [...candidates].sort((a, b) => b.bm - a.bm);
  const byCh = [...candidates].sort((a, b) => b.chamfer - a.chamfer);
  const maxBm = byBm[0]?.bm || 1;
  const maxCh = byCh[0]?.chamfer || 1;
  const bmRank = new Map(byBm.map((c, i) => [`${c.it.url}::${c.it.doc_id}`, i + 1]));
  const chRank = new Map(byCh.map((c, i) => [`${c.it.url}::${c.it.doc_id}`, i + 1]));
  const intent = String(opts.intent || "search");

  candidates.forEach(c => {
    const k = `${c.it.url}::${c.it.doc_id}`;
    const rB = c.bm > 0 ? 1 / (15 + (bmRank.get(k) || 999)) + 0.004 * (c.bm / maxBm) : 0;
    const rC = c.chamfer > 0 ? 1 / (15 + (chRank.get(k) || 999)) + 0.004 * (c.chamfer / maxCh) : 0;
    let base = rB + (useVectors ? rC * 1.15 : 0);
    if (intent === "tutor" || intent === "drill") {
      const outcome = String(c.it?.outcome || "").toUpperCase();
      if (outcome === "BOTTLENECK") base *= 1.08;
      else if (outcome === "SPEED_DRILL") base *= 1.04;
      else if (outcome === "CRUSHED") base *= 0.98;
    }
    c.rrf = base;
  });
  return [...candidates].sort((a, b) => b.rrf - a.rrf || b.bm - a.bm || (b.it.date || "").localeCompare(a.it.date || ""));
}

export function selectCandidatesForFinalFilter(candidates = [], opts = {}) {
  const query = String(opts.query || "").trim();
  const minPool = opts.minPool ?? 2;
  const maxPool = opts.maxPool ?? 6;
  const decisiveMargin = opts.decisiveMargin ?? 0.25;
  const useVectors = Boolean(opts.useVectors);

  if (!query || !Array.isArray(candidates) || candidates.length < minPool) {
    return { required: false, reason: "insufficient_candidates", borderline: [] };
  }

  const top1 = candidates[0];
  const top2 = candidates[1];
  const r1 = Number(top1?.rrf || 0);
  const r2 = Number(top2?.rrf || 0);
  const margin = r1 > 0 ? (r1 - r2) / r1 : 0;
  const hasStrongVector = !useVectors || Number(top1?.chamfer || 0) >= 0.62;

  if (margin >= decisiveMargin && Number(top1?.bm || 0) > 0 && hasStrongVector) {
    return { required: false, reason: "decisive_top_match", borderline: [] };
  }

  return {
    required: true,
    reason: useVectors ? "ambiguous_hybrid_margin" : "ambiguous_lexical_margin",
    borderline: candidates.slice(0, maxPool),
  };
}

export function buildFinalFilterPayload(query, borderline = [], opts = {}) {
  const intent = String(opts.intent || "tutor");
  const getId = c => `${c.it?.doc_id || c.it?.url || ""}#${c.it?.part_idx || 1}`;
  const candidateIds = borderline.map(getId);

  const lines = [
    `Query: ${String(query || "").trim()}`,
    `Intent: ${intent}`,
    "Select only the candidates that directly match the exact concept, trap, or calculation archetype (`keep_ids` ordered best-first) and mark false positives (`drop_ids`).",
    "",
  ];
  borderline.forEach((c, idx) => {
    const it = c.it || {};
    const arch = [...(it.archetypes || []), ...(it.subtypes || [])].slice(0, 3).join(", ");
    const snippet = (it.summary || it.hooks?.join(" | ") || "").slice(0, 150);
    lines.push(
      `${idx + 1}. id=${candidateIds[idx]} | [${it.subject || "study"}] ${it.title || it.session || "Pack"} | outcome=${it.outcome || "-"} | arch=${arch || "-"} | bm25f=${Number(c.bm || 0).toFixed(2)} | chamfer=${Number(c.chamfer || 0).toFixed(3)} | ${snippet}`
    );
  });

  const responseSchema = {
    type: "OBJECT",
    properties: {
      keep_ids: { type: "ARRAY", items: { type: "STRING" } },
      drop_ids: { type: "ARRAY", items: { type: "STRING" } },
      reason: { type: "STRING" },
    },
    required: ["keep_ids", "drop_ids"],
  };

  return { prompt: lines.join("\n"), responseSchema, candidateIds };
}

export function applyFinalFilterVerdicts(candidates = [], parsedVerdict = null) {
  if (!parsedVerdict || typeof parsedVerdict !== "object" || !Array.isArray(candidates) || !candidates.length) {
    return candidates;
  }
  const getId = c => `${c.it?.doc_id || c.it?.url || ""}#${c.it?.part_idx || 1}`;
  const keepIds = Array.isArray(parsedVerdict.keep_ids) ? parsedVerdict.keep_ids.map(x => String(x || "").trim()) : [];
  const dropSet = new Set(Array.isArray(parsedVerdict.drop_ids) ? parsedVerdict.drop_ids.map(x => String(x || "").trim()) : []);
  const keepRank = new Map(keepIds.map((id, i) => [id, i]));
  const reason = String(parsedVerdict.reason || "").trim().slice(0, 140);

  const poolSize = Math.min(candidates.length, 6);
  const head = candidates.slice(0, poolSize);
  const tail = candidates.slice(poolSize);

  let filteredHead = head.filter(c => !dropSet.has(getId(c)));
  if (!filteredHead.length) filteredHead = [...head];

  filteredHead.sort((a, b) => {
    const ka = keepRank.has(getId(a)) ? keepRank.get(getId(a)) : 999;
    const kb = keepRank.has(getId(b)) ? keepRank.get(getId(b)) : 999;
    if (ka !== kb) return ka - kb;
    return (b.rrf || 0) - (a.rrf || 0);
  });

  const stampedHead = filteredHead.map(c => ({
    ...c,
    llmVerified: keepRank.has(getId(c)),
    filterReason: reason,
  }));
  return [...stampedHead, ...tail];
}

export function sliceAnchorBlock(mdText, anchorOrQuery = "", maxChars = 4800) {
  const full = String(mdText || "").trim();
  if (!full || full.length <= maxChars) return full;

  const lines = full.split(/\r?\n/);
  const isAnchorLine = ln => /^(?:#{1,3}\s+|Q\d{1,4}\b|\[Q\d{1,4}\]|\d{1,4}[.)]\s+)/.test(ln.trim());
  const blocks = [];
  let cur = [];
  for (const ln of lines) {
    if (cur.length && isAnchorLine(ln)) {
      blocks.push(cur.join("\n").trim());
      cur = [ln];
    } else {
      cur.push(ln);
    }
  }
  if (cur.length) blocks.push(cur.join("\n").trim());

  const { origTokens, synTokens } = tokenizeQuery(anchorOrQuery);
  const qRawLow = String(anchorOrQuery || "").trim().toLowerCase();
  if (!origTokens.length && !qRawLow) {
    return full.slice(0, maxChars).trim();
  }

  const scored = blocks
    .map((blk, idx) => {
      const low = normalizeCommaNumsJs(blk).toLowerCase();
      let sc = idx === 0 ? 1.5 : 0;
      if (qRawLow.length >= 4 && low.includes(qRawLow)) sc += 20;
      for (const t of origTokens) {
        if (low.includes(t)) sc += 3;
      }
      for (const t of synTokens) {
        if (low.includes(t)) sc += 1;
      }
      if (/thought[_ ]?shift|bottleneck|trap|speed[_ ]?drill/i.test(blk)) sc += 1.2;
      return { idx, blk, sc };
    })
    .filter(b => b.sc > 0)
    .sort((a, b) => b.sc - a.sc || a.idx - b.idx);

  const picked = [];
  let used = 0;
  for (const item of scored) {
    if (used + item.blk.length + 2 > maxChars) {
      if (!picked.length) picked.push(item.blk.slice(0, maxChars).trim());
      continue;
    }
    picked.push(item.blk);
    used += item.blk.length + 2;
    if (used >= maxChars * 0.92) break;
  }
  if (!picked.length) return full.slice(0, maxChars).trim();
  return picked.join("\n\n").slice(0, maxChars).trim();
}

export const AI_STUDIO_ANSWER_PROMPT =
  "Read every URL above via URL context and answer my question with exact FILE & Q# citations. Prioritize my Out:BOTTLENECK / Out:SPEED_DRILL traps and thought-process shifts, and skip basics I already crush unless asked.";

export const AI_STUDIO_DRILL_PROMPT =
  "Search [PARTS] in these Cluster Index / L2 URLs for the exact concepts/entities/numbers below (prioritize [BOTTLENECK], [SPEED_DRILL], and [Trap] parts), and output ONE copy-ready text code block containing ONLY the L1 Mastery URL + top 6 to 12 exact matching Part URLs, followed inside that code block by:\n" +
  AI_STUDIO_ANSWER_PROMPT;

export const AI_STUDIO_SIDX_PROMPT =
  "Read ONLY the Mini Search Catalog URL above via URL context (do NOT browse nested links blindly yet). Prioritize Out:BOTTLENECK, Out:SPEED_DRILL, matching Arch: archetypes, and L1/L2 carryover:\n" +
  "- BRANCH A (Direct/Synthesis): If [HOT_BOOTSTRAP]/[TOPIC_MASTERY]/[TOPIC_ROUTERS] L1+L2 or <=14 [URL_TABLE] rows answer the question, output ONE copy-ready text code block containing ONLY those 1 to 14 full URLs, followed inside that code block by:\n" +
  AI_STUDIO_ANSWER_PROMPT +
  "\n- BRANCH B (Mega-Topic Raw Drill): If raw Q&As/examples live inside a multi-part topic in [TOPIC_ROUTERS], output ONE copy-ready text code block with L1 Mastery + up to 2 L2 Digests + ONLY the 1 to 2 matching Cluster Index URLs, followed inside that code block by:\n" +
  AI_STUDIO_DRILL_PROMPT +
  "\nQuestion: ";

export function buildAiStudioPromptExport({
  urls = [],
  mode = "smart_bundle",
  question = "",
  topicTitle = "",
  outcomesSummary = "",
} = {}) {
  const cleanUrls = Array.from(new Set((urls || []).map(u => String(u || "").trim()).filter(Boolean)));
  const q = String(question || "").trim();
  if (mode === "sidx") {
    return cleanUrls.join("\n") + "\n\n" + AI_STUDIO_SIDX_PROMPT + (q || "");
  }
  const cogLine = outcomesSummary ? `[COGNITIVE SIGNALS: ${outcomesSummary}]` : "";
  const directive =
    mode === "resume"
      ? "Read every URL above via URL context. They contain my Mentor Profile, cognitive Topic Mastery state (L1), and solved turns from prior sessions. Skip CRUSHED basics, drill BOTTLENECK/SPEED_DRILL traps, and get ready for my next question + thought process."
      : mode === "ref_bundle"
        ? "Read every URL above via URL context (Examiner Pattern Analysis + Top Matching Compendium / Study Parts). Answer precisely with exact FILE & Q# citations."
        : `Read every URL above via URL context (${topicTitle ? `${topicTitle}: ` : ""}L1 Topic Mastery + L2 Session Digests + Top L3 Exact Raw Parts). Skip basics already CRUSHED, target BOTTLENECK/SPEED_DRILL traps & thought-process shifts, and cite exact FILE & Q# markers.`;
  const parts = [cleanUrls.join("\n"), "", directive];
  if (cogLine) parts.push(cogLine);
  if (q) parts.push(`Question: ${q}`);
  else if (topicTitle && mode !== "resume") parts.push(`Analyze key traps & high-yield shifts in ${topicTitle}.`);
  return parts.filter((x, i) => !(x === "" && parts[i - 1] === "")).join("\n");
}

export function extractUrlsFromRouterOutput(rawText = "", knownUrls = [], maxUrls = 14) {
  const txt = String(rawText || "");
  const out = [];
  const seen = new Set();
  const push = u => {
    const clean = String(u || "").replace(/[),.;>`"'\]]+$/g, "").trim();
    if (!clean || !/^https?:\/\//i.test(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  // Direct URLs in text
  const urlMatches = txt.match(/https?:\/\/[^\s"'<>\]`)]+/g) || [];
  for (const m of urlMatches) {
    push(m);
    if (out.length >= maxUrls) return out;
  }

  // Optional fallback: resolve U<n> references against knownUrls array ([URL_TABLE] order 1-based)
  if (Array.isArray(knownUrls) && knownUrls.length) {
    const refMatches = txt.match(/\bU(\d{1,4})\b/g) || [];
    for (const r of refMatches) {
      const idx = Number(r.slice(1)) - 1;
      if (idx >= 0 && idx < knownUrls.length) {
        push(knownUrls[idx]);
        if (out.length >= maxUrls) break;
      }
    }
  }
  return out;
}

export function buildStep1AiStudioRouterPrompt({
  question = "",
  rootCatalogText = "",
  shardTexts = [],
  candidateFallback = [],
  maxUrls = 12,
} = {}) {
  const q = String(question || "").trim();
  const shardsBlock = (shardTexts || [])
    .filter(s => s && s.text)
    .slice(0, 2)
    .map(s => `### SHARD: ${s.label || s.url}\n${String(s.text).slice(0, 7500)}`)
    .join("\n\n");

  const candLines = (candidateFallback || []).slice(0, 12).map((c, idx) => {
    const it = c.it || c;
    const out = it.outcome ? ` Out:${it.outcome}` : "";
    const arch = Array.isArray(it.archetypes) && it.archetypes.length ? ` Arch:${it.archetypes.slice(0, 2).join("/")}` : "";
    return `${idx + 1}. ${it.url} | [${it.subject || ""}] ${it.title || ""} (${it.kind || ""}${out}${arch})`;
  });

  const promptLines = [
    "You are a precision Step-1 Google AI Studio Knowledge Base URL Router.",
    `Select 1 to ${maxUrls} exact full URLs that give Google AI Studio complete cognitive + factual context to answer the user's question without context bloat.`,
    "RULES:",
    "1. Prioritize L1 Mastery + <=2 L2 Digests + targeted L3 raw parts / Cluster Index URLs.",
    "2. Respect cognitive signals: prefer Out:BOTTLENECK and Out:SPEED_DRILL plus matching Arch: archetypes; skip Out:CRUSHED basics unless asked.",
    "3. Return ONLY valid URLs present in the catalogs/candidates below (never invent URLs). Pick branch='B' if a Cluster/Subject sub-catalog drill URL is included, else branch='A'.",
    "",
    `USER QUESTION: ${q}`,
    "",
    "--- MINI SEARCH CATALOG (sidx/root.md) ---",
    String(rootCatalogText || "").slice(0, 14000),
  ];
  if (shardsBlock) {
    promptLines.push("", "--- MATCHING SUB-CATALOG SHARDS ---", shardsBlock);
  }
  if (candLines.length) {
    promptLines.push("", "--- TOP HYBRID CANDIDATE URLS (BM25F + MUVERA + CHAMFER) ---", ...candLines);
  }

  const responseSchema = {
    type: "OBJECT",
    properties: {
      branch: { type: "STRING" },
      urls: { type: "ARRAY", items: { type: "STRING" } },
      reason: { type: "STRING" },
    },
    required: ["branch", "urls", "reason"],
  };

  return { prompt: promptLines.join("\n"), responseSchema };
}


