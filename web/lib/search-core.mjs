// Pure BM25F lexical + MUVERA FDE + Chamfer + RRF search utilities.
// Shared identically between browser UI and Node.js unit tests.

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
  const titleStr = normalizeCommaNumsJs(`${it.title || ""} ${(it.subtypes || []).join(" ")} ${(it.hooks || []).join(" ")}`).toLowerCase();
  const qStr = normalizeCommaNumsJs((it.questions || []).join(" | ")).toLowerCase();
  const metaStr = normalizeCommaNumsJs(`${(it.shifts || []).join(" ")} ${(it.concepts || []).join(" ")} ${(it.keywords || []).join(" ")} ${(it.sections || []).join(" ")}`).toLowerCase();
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

export function rrfFuseCandidates(candidates, useVectors = false) {
  const byBm = [...candidates].sort((a, b) => b.bm - a.bm);
  const byCh = [...candidates].sort((a, b) => b.chamfer - a.chamfer);
  const maxBm = byBm[0]?.bm || 1;
  const maxCh = byCh[0]?.chamfer || 1;
  const bmRank = new Map(byBm.map((c, i) => [`${c.it.url}::${c.it.doc_id}`, i + 1]));
  const chRank = new Map(byCh.map((c, i) => [`${c.it.url}::${c.it.doc_id}`, i + 1]));

  candidates.forEach(c => {
    const k = `${c.it.url}::${c.it.doc_id}`;
    const rB = c.bm > 0 ? 1 / (15 + (bmRank.get(k) || 999)) + 0.004 * (c.bm / maxBm) : 0;
    const rC = c.chamfer > 0 ? 1 / (15 + (chRank.get(k) || 999)) + 0.004 * (c.chamfer / maxCh) : 0;
    c.rrf = rB + (useVectors ? rC * 1.15 : 0);
  });
  return [...candidates].sort((a, b) => b.rrf - a.rrf || b.bm - a.bm || (b.it.date || "").localeCompare(a.it.date || ""));
}
