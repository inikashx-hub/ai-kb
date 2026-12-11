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

export function packBinarySignWords(vec) {
  const dim = vec?.length || 0;
  const nWords = Math.ceil(dim / 32);
  const words = new Uint32Array(nWords);
  for (let i = 0; i < dim; i++) {
    if (vec[i] >= 0) {
      words[i >>> 5] |= 1 << (i & 31);
    }
  }
  return words;
}

function popcount32(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0xff;
}

export function popcountXor32(aWords, bWords) {
  const n = Math.min(aWords?.length || 0, bWords?.length || 0);
  let dist = 0;
  for (let i = 0; i < n; i++) {
    dist += popcount32((aWords[i] ^ bWords[i]) >>> 0);
  }
  return dist;
}

export function binarySignCosEstimate(aWords, bWords, dim = 256) {
  if (!dim || !aWords?.length || !bWords?.length) return 0;
  const hamming = popcountXor32(aWords, bWords);
  // SimHash / RaBitQ angular identity: cos(theta) ~= cos(pi * hamming / dim)
  return Math.max(0, Math.cos((Math.PI * hamming) / dim));
}

export function facetToVecReason(bestFacet) {
  if (bestFacet === "trap") return "Trap Match";
  if (bestFacet === "problems") return "Problem-Hook Match";
  if (bestFacet === "mastery") return "L1 Mastery Match";
  if (bestFacet === "chapter") return "Chapter Match";
  if (bestFacet === "pattern") return "Pattern Match";
  return "";
}

/**
 * Capacity-Capped + Boilerplate-Spike-Resilient + Cardinality-Calibrated Multi-Vector MaxSim.
 * Defeats "One-Vector Hijack" (where 1 generic/footer vector wins max for all query tokens)
 * and "Lottery Ticket" cardinality bias (where huge sets beat small focused sets).
 */
export function scoreChamferMultiVec(queryVecs, docVecs, opts = {}) {
  const nQ = queryVecs?.length || 0;
  const nDoc = docVecs?.length || 0;
  if (!nQ || !nDoc) {
    return {
      chamfer: 0,
      rawChamfer: 0,
      cappedChamfer: 0,
      peakSim: 0,
      bestFacet: "",
      vecReason: "",
      spikeFlagged: false,
      maxWinnerShare: 0,
      cardinalityScale: 1,
    };
  }

  const getFloat = dv => (dv && dv.d ? dv.d : dv);
  const getFacet = dv => (dv && dv.f ? dv.f : "concept");

  const simMat = [];
  const rowTop1 = new Float32Array(nQ);
  const rowTop2Mean = new Float32Array(nQ);
  const unconstrainedWins = new Int32Array(nDoc);
  const pairs = [];

  let peakSim = 0;
  let bestFacet = "";
  let bestFacetSim = -1;

  for (let qi = 0; qi < nQ; qi++) {
    const qv = queryVecs[qi];
    const row = new Float32Array(nDoc);
    let m1 = 0;
    let m2 = 0;
    let bestDi = 0;
    for (let di = 0; di < nDoc; di++) {
      const dv = docVecs[di];
      const vec = getFloat(dv);
      if (!vec) continue;
      const sim = Math.max(0, dotFloat(qv, vec));
      row[di] = sim;
      if (sim > m1) {
        m2 = m1;
        m1 = sim;
        bestDi = di;
      } else if (sim > m2) {
        m2 = sim;
      }
      if (sim > bestFacetSim) {
        bestFacetSim = sim;
        bestFacet = getFacet(dv);
      }
      if (nQ >= 2 && nDoc >= 2) {
        pairs.push({ qi, di, sim });
      }
    }
    simMat.push(row);
    rowTop1[qi] = m1;
    rowTop2Mean[qi] = nDoc >= 2 ? 0.5 * (m1 + m2) : m1;
    unconstrainedWins[bestDi] += 1;
    if (m1 > peakSim) peakSim = m1;
  }

  let rawMean = 0;
  let top2Mean = 0;
  for (let qi = 0; qi < nQ; qi++) {
    rawMean += rowTop1[qi];
    top2Mean += rowTop2Mean[qi];
  }
  rawMean /= nQ;
  top2Mean /= nQ;

  const maxUnconstrainedWins = Math.max(...unconstrainedWins);
  const maxWinnerShare = nQ > 0 ? maxUnconstrainedWins / nQ : 0;
  const spikeFlagged = Boolean(nQ >= 3 && nDoc >= 3 && maxWinnerShare >= 0.75);

  let cappedMean = rawMean;
  let cappedPeak = peakSim;
  if (nQ >= 2 && nDoc >= 2) {
    const cap = opts.maxWinsPerDocVec ?? Math.max(1, Math.ceil(nQ / 2));
    pairs.sort((a, b) => b.sim - a.sim);
    const qAssigned = new Uint8Array(nQ);
    const qScore = new Float32Array(nQ);
    const dWins = new Int32Array(nDoc);
    let assignedCnt = 0;
    for (const p of pairs) {
      if (qAssigned[p.qi] || dWins[p.di] >= cap) continue;
      qAssigned[p.qi] = 1;
      qScore[p.qi] = p.sim;
      dWins[p.di] += 1;
      assignedCnt++;
      if (assignedCnt === nQ) break;
    }
    // Fallback for any leftover query row if nQ > nDoc * cap
    if (assignedCnt < nQ) {
      for (let qi = 0; qi < nQ; qi++) {
        if (!qAssigned[qi]) qScore[qi] = rowTop2Mean[qi];
      }
    }
    let cSum = 0;
    cappedPeak = 0;
    for (let qi = 0; qi < nQ; qi++) {
      cSum += qScore[qi];
      if (qScore[qi] > cappedPeak) cappedPeak = qScore[qi];
    }
    cappedMean = cSum / nQ;
    if (spikeFlagged) {
      // Corroborate across >=2 vectors when a single hub vector tried to win >=75% of clauses
      cappedMean = 0.55 * cappedMean + 0.45 * top2Mean;
      cappedPeak = 0.7 * cappedPeak + 0.3 * top2Mean;
    }
  }

  const cardinalityScale =
    opts.cardinalityNorm === false || nDoc <= 8
      ? 1.0
      : 1.0 / (1.0 + 0.035 * Math.log2(nDoc / 4));

  const rawChamfer = nQ > 1 ? 0.45 * peakSim + 0.55 * rawMean : peakSim;
  const baseCapped = nQ > 1 ? 0.45 * cappedPeak + 0.55 * cappedMean : cappedPeak;
  const chamfer = baseCapped * cardinalityScale;

  return {
    chamfer,
    rawChamfer,
    cappedChamfer: baseCapped,
    peakSim,
    bestFacet,
    vecReason: facetToVecReason(bestFacet),
    spikeFlagged,
    maxWinnerShare,
    cardinalityScale,
  };
}

/**
 * SiftMax-style progressive multi-vector reranking:
 * 1) Rapidly compute 1-bit Binary Sign Hamming estimates + upper confidence bounds across item clouds.
 * 2) Prune candidates whose binary upper bound sits strictly below the running refinement cutoff.
 * 3) Refine surviving / borderline / lexically-matched candidates via full float Capacity-Capped MaxSim.
 */
export function siftMaxScoreItem({
  queryVecs,
  qSignWords,
  docVecs,
  dim = 256,
  boundMargin = 0.24,
  pruneFloor = 0.24,
  forceExact = false,
}) {
  if (!queryVecs?.length || !docVecs?.length) {
    return { chamfer: 0, vecReason: "", binEst: 0, binUpper: 0, pruned: false, refined: false };
  }
  const nQ = queryVecs.length;
  const nDoc = docVecs.length;
  const qSigns = qSignWords || queryVecs.map(packBinarySignWords);

  let binPeak = 0;
  let binSum = 0;
  for (let qi = 0; qi < nQ; qi++) {
    const qs = qSigns[qi];
    let maxB = 0;
    for (let di = 0; di < nDoc; di++) {
      const dv = docVecs[di];
      if (!dv) continue;
      if (!dv.b1 && dv.d) dv.b1 = packBinarySignWords(dv.d);
      const bSim = dv.b1 ? binarySignCosEstimate(qs, dv.b1, dim) : 0;
      if (bSim > maxB) maxB = bSim;
    }
    binSum += maxB;
    if (maxB > binPeak) binPeak = maxB;
  }
  const binEst = nQ > 1 ? 0.45 * binPeak + 0.55 * (binSum / nQ) : binPeak;
  const binUpper = Math.min(1.0, binEst + boundMargin);

  if (!forceExact && binUpper < pruneFloor) {
    return { chamfer: 0, vecReason: "", binEst, binUpper, pruned: true, refined: false };
  }

  const exact = scoreChamferMultiVec(queryVecs, docVecs);
  return {
    ...exact,
    binEst,
    binUpper,
    pruned: false,
    refined: true,
  };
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

/**
 * Wide, borderline-aware Stage-1 shard router (prevents truncated rerank-count misses).
 * Keeps top `minTopics` and dynamically expands up to `maxTopics` whenever FDE / lexical tail stays competitive.
 */
export function selectStage1Shards({
  allTopics = [],
  generalShards = [],
  fdeEntries = [],
  fdeTables = null,
  queryVecs = null,
  qTokObj = { origTokens: [], synTokens: [], allTokens: [] },
  sessLexByTopic = {},
  activeExam = "",
  activeSearchSubj = "all-study",
  activeSearchTopicKey = "",
  minTopics = 4,
  maxTopics = 9,
  includeMisc = true,
  decodeEntryFde = null,
}) {
  const origTokens = qTokObj?.origTokens || [];
  const synTokens = qTokObj?.synTokens || [];
  const hasQuery = origTokens.length > 0 || Boolean(queryVecs?.length);
  const fdeTopic = {};
  const fdeGeneral = {};
  const bestClusterByTopic = {};

  const getFde = e => {
    if (decodeEntryFde) return decodeEntryFde(e);
    if (!e._decoded && e.b) e._decoded = decodeInt8B64(e.b, e.s);
    return e._decoded;
  };

  if (queryVecs?.length && fdeEntries?.length && fdeTables) {
    const fq = buildQueryMuveraFDE(queryVecs, fdeTables);
    for (const e of fdeEntries) {
      if (e.exam && activeExam && e.exam !== activeExam) continue;
      const tkey = String(e.topic_key || "");
      const isGen = tkey === "__general__" || tkey.startsWith("__general__::");
      if (isGen) {
        if (activeSearchSubj === "all-study" && (e.subject === "miscellaneous" || (e.subject === "distilled" && e.source_subject === "miscellaneous"))) {
          continue;
        }
        if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && e.subject !== activeSearchSubj && e.source_subject !== activeSearchSubj) {
          continue;
        }
        const fdeVec = getFde(e);
        if (!fdeVec) continue;
        const sim = dotFloat(fq, fdeVec);
        const gk = tkey.startsWith("__general__::") ? tkey : "__general__";
        fdeGeneral[gk] = gk in fdeGeneral ? Math.max(fdeGeneral[gk], sim) : sim;
      } else {
        if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && e.subject !== activeSearchSubj) continue;
        const fdeVec = getFde(e);
        if (!fdeVec) continue;
        const sim = dotFloat(fq, fdeVec);
        if (e.kind === "topic_cluster" && tkey) {
          const prevC = bestClusterByTopic[tkey];
          if (!prevC || sim > prevC.score) {
            bestClusterByTopic[tkey] = { label: e.label || "", url: e.cluster_url || "", score: sim };
          }
        }
        if (tkey) {
          fdeTopic[tkey] = tkey in fdeTopic ? Math.max(fdeTopic[tkey], sim) : sim;
        }
      }
    }
  }

  if (activeSearchTopicKey) {
    return {
      targetTopics: allTopics.filter(t => t.topic_key === activeSearchTopicKey),
      targetGeneral: [],
      bestClusterByTopic,
      fdeTopicScores: fdeTopic,
    };
  }

  let targetTopics = [];
  if (hasQuery) {
    const scoredTopics = allTopics
      .map(t => {
        const hay = `${t.title || ""} ${t.subject || ""} ${(t.keywords || []).join(" ")}`.toLowerCase();
        let lexHits = sessLexByTopic[t.topic_key] || 0;
        origTokens.forEach(tok => { if (hay.includes(tok)) lexHits++; });
        synTokens.forEach(tok => { if (hay.includes(tok)) lexHits += 0.5; });
        const fSc = Math.max(0, fdeTopic[t.topic_key] || 0);
        const sc = queryVecs?.length ? fSc + lexHits * 0.08 : lexHits;
        return { t, sc, fSc, lexHits };
      })
      .sort((a, b) => b.sc - a.sc || b.lexHits - a.lexHits);

    const bestSc = scoredTopics[0]?.sc || 0;
    const minCut = queryVecs?.length ? Math.max(0.14, bestSc * 0.52) : Math.max(0.8, bestSc * 0.42);
    targetTopics = scoredTopics
      .filter((x, i) => i < minTopics || (i < maxTopics && (x.sc >= minCut || x.lexHits > 0)))
      .map(x => x.t);
  } else {
    targetTopics = allTopics.slice(0, Math.min(3, minTopics));
  }

  const eligibleGen = (generalShards || []).filter(sh => {
    if (!includeMisc && sh.shard_id === "misc") return false;
    if (activeSearchSubj === "all" || activeSearchSubj === "all-study") return true;
    return (sh.subjects || []).includes(activeSearchSubj);
  });
  const targetGeneral = eligibleGen.filter(sh => {
    if (sh.shard_id !== "misc") return true;
    if (activeSearchSubj === "miscellaneous" || activeSearchSubj === "all") return true;
    return (fdeGeneral[sh.shard_key] || 0) >= 0.25;
  });

  return { targetTopics, targetGeneral, bestClusterByTopic, fdeTopicScores: fdeTopic };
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

function isolateSentencesInBlock(blk, origTokens, synTokens, qRawLow, budget) {
  if (blk.length <= budget) return blk;
  const lines = blk.split(/\r?\n/);
  const head = lines[0] || "";
  const restLines = lines.slice(1).filter(l => l.trim() !== "");
  const scoredLines = restLines.map((ln, idx) => {
    const low = normalizeCommaNumsJs(ln).toLowerCase();
    let sc = 0;
    if (qRawLow.length >= 4 && low.includes(qRawLow)) sc += 15;
    for (const t of origTokens) {
      if (low.includes(t)) sc += 4;
    }
    for (const t of synTokens) {
      if (low.includes(t)) sc += 1.5;
    }
    if (/thought[_ ]?shift|user[_ ]?trap|answer:|solution:|bottleneck|speed[_ ]?drill|\[track/i.test(ln)) {
      sc += 2.2;
    }
    return { idx, ln, sc };
  });
  const keepSet = new Set();
  const topLines = [...scoredLines].sort((a, b) => b.sc - a.sc || a.idx - b.idx);
  let used = head.length + 2;
  for (const item of topLines) {
    if (item.sc <= 0 && keepSet.size > 0) break;
    if (used + item.ln.length + 1 > budget) continue;
    keepSet.add(item.idx);
    used += item.ln.length + 1;
  }
  if (!keepSet.size) return blk.slice(0, budget).trim();
  const kept = restLines.filter((_, idx) => keepSet.has(idx));
  return [head, ...kept].join("\n").slice(0, budget).trim();
}

export function scoreAnchorBlocks(mdText, anchorOrQuery = "") {
  const full = String(mdText || "").trim();
  if (!full) return [];

  const lines = full.split(/\r?\n/);
  const isAnchorLine = ln => /^(?:#{1,3}\s+|Q\d{1,4}[.):]?\s+|\[Q\d{1,4}\]|\d{1,4}[.)]\s+)/.test(ln.trim());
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
    return blocks.slice(0, 6).map((blk, idx) => ({ idx, blk, sc: idx === 0 ? 2 : 1 }));
  }

  return blocks
    .map((blk, idx) => {
      const low = normalizeCommaNumsJs(blk).toLowerCase();
      const words = new Set(splitLexWords(low));
      // Boilerplate guard: down-weight blocks composed mostly of raw URLs or short headers
      const nonUrlChars = low.replace(/https?:\/\/\S+/g, "").trim().length;
      const isBoilerplate = nonUrlChars < 24 || /^#+\s*(?:🔗\s*)?related\b/i.test(blk);
      let sc = idx === 0 && !isBoilerplate ? 1.0 : 0;
      if (qRawLow.length >= 4 && low.includes(qRawLow)) sc += 20;

      let matchedOrig = 0;
      for (const t of origTokens) {
        if (words.has(t)) {
          sc += 4.0;
          matchedOrig += 1;
        } else if (low.includes(t) || (t.length >= 5 && low.includes(simpleStem(t)))) {
          sc += 2.2;
          matchedOrig += 0.7;
        }
      }
      for (const t of synTokens) {
        if (words.has(t) || low.includes(t)) sc += 1.0;
      }
      if (sc > 0 && origTokens.length > 1) {
        sc *= 0.65 + 0.5 * (matchedOrig / origTokens.length);
      }
      if (/thought[_ ]?shift|user[_ ]?trap|bottleneck|speed[_ ]?drill|\[track/i.test(blk)) sc += 1.6;
      if (isBoilerplate) sc *= 0.25;
      return { idx, blk, sc };
    })
    .filter(b => b.sc > 0)
    .sort((a, b) => b.sc - a.sc || a.idx - b.idx);
}

/**
 * Pattern D Stage-3 Fine-Grained Block & Sentence Isolation for RAG:
 * Ranks Q#/section blocks via hybrid TF-saturated + cognitive signals with boilerplate damping,
 * and trims oversized winning blocks to top matching sentences/lines (~67% token savings).
 */
export function sliceAnchorBlock(mdText, anchorOrQuery = "", maxChars = 4800) {
  const full = String(mdText || "").trim();
  if (!full || full.length <= maxChars) return full;

  const { origTokens, synTokens } = tokenizeQuery(anchorOrQuery);
  const qRawLow = String(anchorOrQuery || "").trim().toLowerCase();
  if (!origTokens.length && !qRawLow) {
    return full.slice(0, maxChars).trim();
  }

  const scored = scoreAnchorBlocks(full, anchorOrQuery);
  const picked = [];
  let used = 0;
  const maxSingleBlock = Math.max(400, Math.floor(maxChars * 0.55));
  for (const item of scored) {
    const candidateBlk =
      item.blk.length > maxSingleBlock && origTokens.length
        ? isolateSentencesInBlock(item.blk, origTokens, synTokens, qRawLow, Math.min(maxSingleBlock, maxChars - used))
        : item.blk;
    if (used + candidateBlk.length + 2 > maxChars) {
      if (!picked.length) picked.push(candidateBlk.slice(0, maxChars).trim());
      continue;
    }
    picked.push(candidateBlk);
    used += candidateBlk.length + 2;
    if (used >= maxChars * 0.92) break;
  }
  if (!picked.length) return full.slice(0, maxChars).trim();
  return picked.join("\n\n").slice(0, maxChars).trim();
}

export function extractPackExcerpts(mdText, queryOrTokens = "", maxExcerpts = 5) {
  const q = Array.isArray(queryOrTokens) ? queryOrTokens.join(" ") : String(queryOrTokens || "");
  const ranked = scoreAnchorBlocks(mdText, q);
  return ranked.slice(0, maxExcerpts).map(r => r.blk.slice(0, 900).trim());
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


