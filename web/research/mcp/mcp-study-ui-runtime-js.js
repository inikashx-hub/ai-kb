export const STUDY_ARTIFACT_RUNTIME_JS = `
  var selectedOptionId = (ARTIFACT.state && ARTIFACT.state.lastAnswerOptionId) || "";
  var reqCounter = 0;

  function sendRpc(method, params) {
    reqCounter += 1;
    var reqId = "ui_" + reqCounter + "_" + Date.now().toString(36);
    var p = params && typeof params === "object" ? Object.assign({}, params) : {};
    p._meta = { bridgeNonce: NONCE };
    var envelope = { jsonrpc: "2.0", id: reqId, method: method, params: p };
    try {
      window.parent.postMessage(envelope, "*");
    } catch (e) {
      if (typeof console !== "undefined" && console && typeof console.warn === "function") {
        console.warn("[study-ui] postMessage failed:", e && e.message ? e.message : String(e));
      }
    }
    return reqId;
  }

  function emitEvent(eventType, payload) {
    return sendRpc("ui/event", {
      artifactId: ARTIFACT.id,
      resourceUri: ARTIFACT.uri,
      eventType: eventType,
      payload: payload || {}
    });
  }

  function reportHeight() {
    var h = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0);
    if (h > 0) sendRpc("ui/resize", { height: h });
  }

  window.__MCP_UI_BRIDGE__ = {
    nonce: NONCE,
    artifactId: ARTIFACT.id,
    resourceUri: ARTIFACT.uri,
    emitEvent: emitEvent,
    reportHeight: reportHeight
  };

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  var activeTab = "steps";
  var activeView = (ARTIFACT.state && ARTIFACT.state.activeView) || "map";
  var activeSlideIdx = (ARTIFACT.state && Number(ARTIFACT.state.activeSlideIndex)) || 0;
  var activeQIdx = (ARTIFACT.state && Number(ARTIFACT.state.activeQuestionIndex)) || 0;
  var questionStartedAt = Date.now();
  var showNarration = false;
  var microAnswers = {};
  var pendingMalleableById = {};
  var lastPendingMalleableId = "";
  var playTimer = null;
  var traceRafId = null;
  var tracePlayLastTs = 0;
  var tracePos = (ARTIFACT.state && Number(ARTIFACT.state.activeTraceStep)) || 0;
  var traceSpeed = 1;

  function getConcepts() {
    return Array.isArray(ARTIFACT.concepts) && ARTIFACT.concepts.length ? ARTIFACT.concepts : (ARTIFACT.nodes || []);
  }
  function getSteps() {
    return Array.isArray(ARTIFACT.steps) ? ARTIFACT.steps : [];
  }
  function getTrace() {
    return ARTIFACT.trace && Array.isArray(ARTIFACT.trace.snapshots) && ARTIFACT.trace.snapshots.length
      ? ARTIFACT.trace
      : null;
  }
  function getTraceSnapshots() {
    var tr = getTrace();
    return tr ? tr.snapshots : [];
  }
  function getExplainers() {
    return Array.isArray(ARTIFACT.explainerSegments) ? ARTIFACT.explainerSegments : [];
  }
  function getSlides() {
    return Array.isArray(ARTIFACT.slides) ? ARTIFACT.slides : [];
  }
  function getQuestions() {
    return Array.isArray(ARTIFACT.questions) && ARTIFACT.questions.length ? ARTIFACT.questions : [ARTIFACT.question];
  }
  function getActiveQuestion() {
    var qs = getQuestions();
    if (activeQIdx >= qs.length) activeQIdx = 0;
    return qs[activeQIdx] || qs[0];
  }
  function stopTracePlayer() {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
    }
    if (traceRafId) {
      cancelAnimationFrame(traceRafId);
      traceRafId = null;
    }
    tracePlayLastTs = 0;
    var btn = document.getElementById("tlPlayBtn");
    if (btn) btn.textContent = "Play Trace";
  }
  function syncByConcept(conceptId, explicitStepId) {
    var concepts = getConcepts();
    var steps = getSteps();
    var slides = getSlides();
    var qs = getQuestions();
    var targetId = conceptId || (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id) || "";
    ARTIFACT.state.selectedNodeId = targetId;
    if (explicitStepId) {
      ARTIFACT.state.selectedStepId = explicitStepId;
    } else {
      var st = steps.find(function(s) { return s.conceptId === targetId; });
      if (st) ARTIFACT.state.selectedStepId = st.id;
    }
    var sIdx = slides.findIndex(function(sl) { return sl.conceptId === targetId; });
    if (sIdx >= 0) {
      activeSlideIdx = sIdx;
      ARTIFACT.state.activeSlideIndex = sIdx;
    }
    var qIdx = qs.findIndex(function(q) { return q.conceptId === targetId; });
    if (qIdx >= 0) {
      if (qIdx !== activeQIdx) selectedOptionId = "";
      activeQIdx = qIdx;
      ARTIFACT.state.activeQuestionIndex = qIdx;
    }
    var snaps = getTraceSnapshots();
    if (snaps.length && !traceRafId) {
      var tIdx = snaps.findIndex(function(sn) { return sn.conceptId === targetId; });
      if (tIdx >= 0) {
        tracePos = tIdx;
        ARTIFACT.state.activeTraceStep = tIdx;
      }
    }
  }

  function getMalleableControls() {
    var mc = ARTIFACT.malleableControls || {};
    return {
      depth: mc.depth || "balanced",
      abstraction: mc.abstraction || "analogy",
      scaffoldLevel: mc.scaffoldLevel || "hint_only",
      analogyDomain: mc.analogyDomain || "everyday"
    };
  }

  function renderMalleableStrip(statusText) {
    var mc = getMalleableControls();
    var btns = document.querySelectorAll("[data-mal-key]");
    btns.forEach(function(btn) {
      var k = btn.getAttribute("data-mal-key");
      var v = btn.getAttribute("data-mal-val");
      var isAct = mc[k] === v;
      if (isAct) btn.classList.add("active");
      else btn.classList.remove("active");
      btn.setAttribute("aria-pressed", String(isAct));
    });
    var sel = document.getElementById("malDomainSel");
    if (sel && sel.value !== mc.analogyDomain) sel.value = mc.analogyDomain;
    var stEl = document.getElementById("malStatus");
    if (stEl) stEl.textContent = statusText || ("Spec v" + Number(ARTIFACT.version || 1));
  }

  function renderHeader() {
    var titleEl = document.getElementById("artTitle");
    var metaEl = document.getElementById("artMeta");
    var mimeEl = document.getElementById("artMime");
    var descEl = document.getElementById("artDesc");
    if (titleEl) titleEl.textContent = ARTIFACT.title || "";
    if (metaEl) metaEl.textContent = (ARTIFACT.subject || "") + " · " + (ARTIFACT.topic || "") + " · " + (ARTIFACT.uri || "");
    if (mimeEl) mimeEl.textContent = "text/html;profile=mcp-app · v" + Number(ARTIFACT.version || 1);
    if (descEl) descEl.textContent = ARTIFACT.description || "";
    renderMalleableStrip();
  }



  function buildLiveDataSlice(seriesId) {
    var p = (ARTIFACT.state && ARTIFACT.state.parameters) || {};
    if (typeof p.markupPct === "number" || typeof p.discountPct === "number") {
      var r = Number(p.markupPct || 0);
      var d = Number(p.discountPct || 0);
      var afterRise = Number((100 * (1 + r / 100)).toFixed(2));
      var finalVal = Number((afterRise * (1 - d / 100)).toFixed(2));
      var netPct = Number((finalVal - 100).toFixed(2));
      var crossTerm = Number(((-r * d) / 100).toFixed(2));
      var slice = {
        B_0: 100,
        markupPct: r,
        discountPct: d,
        B_1_afterMarkup: afterRise,
        B_2_final: finalVal,
        netPct: netPct,
        crossTermPct: crossTerm
      };
      if (seriesId === "series-base") slice.focusedValue = 100;
      else if (seriesId === "series-rise") slice.focusedValue = afterRise;
      else if (seriesId === "series-drop") slice.focusedValue = finalVal;
      return slice;
    }
    if (typeof p.principal === "number" || typeof p.ratePct === "number" || typeof p.periods === "number") {
      var principal = Math.max(1, Number(p.principal !== undefined ? p.principal : 1000));
      var ratePct = Number(p.ratePct !== undefined ? p.ratePct : 10);
      var periods = Math.max(1, Math.min(20, Math.round(Number(p.periods !== undefined ? p.periods : 5))));
      var growthFactor = Number(Math.pow(1 + ratePct / 100, periods).toFixed(4));
      var afterOne = Number((principal * (1 + ratePct / 100)).toFixed(2));
      var cgFinal = Number((principal * growthFactor).toFixed(2));
      var cgSlice = {
        principal: principal,
        ratePct: ratePct,
        periods: periods,
        afterPeriod1: afterOne,
        finalBalance: cgFinal,
        totalInterest: Number((cgFinal - principal).toFixed(2)),
        growthFactor: growthFactor
      };
      if (seriesId === "series-base") cgSlice.focusedValue = principal;
      else if (seriesId === "series-rise") cgSlice.focusedValue = afterOne;
      else if (seriesId === "series-drop") cgSlice.focusedValue = cgFinal;
      return cgSlice;
    }
    if (typeof p.lr === "number" || typeof p.x0 === "number") {
      var x0 = Number(p.x0 !== undefined ? p.x0 : 8);
      var targetVal = Number(p.target !== undefined ? p.target : 2);
      var lr = Number(p.lr !== undefined ? p.lr : 0.25);
      var iterations = Math.max(1, Math.min(20, Math.round(Number(p.iterations !== undefined ? p.iterations : 6))));
      var initLoss = Number(Math.pow(x0 - targetVal, 2).toFixed(4));
      var x1 = Number((x0 - lr * 2 * (x0 - targetVal)).toFixed(4));
      var xFinal = x0;
      for (var i = 0; i < iterations; i += 1) xFinal = xFinal - lr * 2 * (xFinal - targetVal);
      xFinal = Number(xFinal.toFixed(4));
      var finalLoss = Number(Math.pow(xFinal - targetVal, 2).toFixed(4));
      var gdSlice = {
        x0: x0,
        target: targetVal,
        lr: lr,
        iterations: iterations,
        x1: x1,
        xFinal: xFinal,
        initialLoss: initLoss,
        finalLoss: finalLoss,
        lossDelta: Number((finalLoss - initLoss).toFixed(4))
      };
      if (seriesId === "series-base") gdSlice.focusedValue = initLoss;
      else if (seriesId === "series-rise") gdSlice.focusedValue = Number(Math.pow(x1 - targetVal, 2).toFixed(4));
      else if (seriesId === "series-drop") gdSlice.focusedValue = finalLoss;
      return gdSlice;
    }
    if (typeof p.target === "number" && typeof p.length === "number") {
      var len = Math.max(1, Math.round(Number(p.length)));
      var maxProbes = Math.max(1, Math.ceil(Math.log(len + 1) / Math.LN2));
      var halfWin = Math.max(1, Math.floor(len / 2));
      var bsSlice = { target: Number(p.target), length: len, halfWindow: halfWin, maxProbes: maxProbes };
      if (seriesId === "series-base") bsSlice.focusedValue = len;
      else if (seriesId === "series-rise") bsSlice.focusedValue = halfWin;
      else if (seriesId === "series-drop") bsSlice.focusedValue = maxProbes;
      return bsSlice;
    }
    var keys = Object.keys(p);
    var kKey = keys[0] || "scale";
    var bKey = keys[1] || "offset";
    var k = keys.length ? Number(p[kKey] || 1) : 1;
    var b = keys.length > 1 ? Number(p[bKey] || 0) : 0;
    var scaled = Number((10 * k).toFixed(2));
    var out = Number((scaled + b).toFixed(2));
    var gen = { x: 10, scaled_kx: scaled, output: out };
    gen[kKey] = k;
    if (keys.length > 1) gen[bKey] = b;
    if (seriesId === "series-base") gen.focusedValue = 10;
    else if (seriesId === "series-rise") gen.focusedValue = scaled;
    else if (seriesId === "series-drop") gen.focusedValue = out;
    return gen;
  }

  function cloneProvWithLiveSlice(prov, seriesId) {
    if (!prov || typeof prov !== "object") return null;
    var copy = Object.assign({}, prov);
    var baseSlice = prov.dataSlice && typeof prov.dataSlice === "object" ? prov.dataSlice : {};
    copy.dataSlice = Object.assign({}, baseSlice, buildLiveDataSlice(seriesId || (prov.entityType === "series" ? prov.entityId : "")));
    copy.assumptions = Array.isArray(prov.assumptions) ? prov.assumptions.slice() : [];
    return copy;
  }

  function getActiveProvenance() {
    if (ARTIFACT.state && ARTIFACT.state.activeProvenance && ARTIFACT.state.activeProvenance.sourceChunkId) {
      return cloneProvWithLiveSlice(ARTIFACT.state.activeProvenance);
    }
    var concepts = getConcepts();
    var activeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id);
    var match = concepts.find(function(c) { return c.id === activeId; }) || concepts[0];
    return match && match.provenance ? cloneProvWithLiveSlice(match.provenance) : null;
  }

  function renderProvenancePanel(explicitProv) {
    var prov = explicitProv ? cloneProvWithLiveSlice(explicitProv) : getActiveProvenance();
    var chunkEl = document.getElementById("provChunkTag");
    var targetEl = document.getElementById("provTargetLine");
    var formulaEl = document.getElementById("provFormula");
    var derivEl = document.getElementById("provDerivation");
    var sliceEl = document.getElementById("provDataSlice");
    var assumpEl = document.getElementById("provAssumptions");
    var excerptEl = document.getElementById("provExcerpt");
    if (!chunkEl || !targetEl) return;
    if (!prov) {
      chunkEl.textContent = "unanchored";
      targetEl.textContent = "Click any node, chart bar, or step card to inspect embedded provenance.";
      return;
    }
    chunkEl.textContent = "chunk:" + prov.sourceChunkId;
    targetEl.textContent = prov.entityType + ":" + prov.entityId + (prov.sourceLocation ? " · " + prov.sourceLocation : "") + (prov.sourceTitle ? " · " + prov.sourceTitle : "");
    formulaEl.textContent = prov.formula || "—";
    derivEl.textContent = prov.derivation || "";
    sliceEl.textContent = JSON.stringify(prov.dataSlice || {});
    assumpEl.textContent = "";
    var list = Array.isArray(prov.assumptions) && prov.assumptions.length ? prov.assumptions : ["Standard model assumptions apply"];
    list.forEach(function(item) {
      assumpEl.appendChild(el("li", "", item));
    });
    excerptEl.textContent = prov.sourceExcerpt ? "Source: " + prov.sourceExcerpt : "";
  }

  function renderSyncStrip() {
    var conceptLbl = document.getElementById("syncConceptLabel");
    var badgesEl = document.getElementById("syncBadges");
    if (!conceptLbl || !badgesEl) return;
    var concepts = getConcepts();
    var steps = getSteps();
    var slides = getSlides();
    var qs = getQuestions();
    var activeNodeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id);
    var activeNode = concepts.find(function(c) { return c.id === activeNodeId; }) || concepts[0];
    var activeStepId = (ARTIFACT.state && ARTIFACT.state.selectedStepId) || (steps[0] && steps[0].id);
    var activeStepIdx = Math.max(0, steps.findIndex(function(s) { return s.id === activeStepId; }));
    var activeStep = steps[activeStepIdx] || steps[0];
    conceptLbl.textContent = activeNode ? activeNode.label : "Overview";
    badgesEl.textContent = "";
    if (activeStep) badgesEl.appendChild(el("span", "sync-badge", "Step " + (activeStep.order || activeStepIdx + 1)));
    if (slides.length) badgesEl.appendChild(el("span", "sync-badge", "Slide " + (Math.min(slides.length - 1, activeSlideIdx) + 1) + "/" + slides.length));
    if (qs.length) badgesEl.appendChild(el("span", "sync-badge", "Q" + (Math.min(qs.length - 1, activeQIdx) + 1)));
    if (activeNode && activeNode.provenance && activeNode.provenance.sourceChunkId) {
      badgesEl.appendChild(el("span", "sync-badge", "chunk:" + activeNode.provenance.sourceChunkId));
    }
  }

  function renderViewTabs() {
    var views = ["explainer", "map", "timeline", "slides", "quiz"];
    if (views.indexOf(activeView) < 0) activeView = "map";
    var tabIds = { explainer: "viewTabExplainer", map: "viewTabMap", timeline: "viewTabTimeline", slides: "viewTabSlides", quiz: "viewTabQuiz" };
    var paneIds = { explainer: "viewExplainer", map: "viewMap", timeline: "viewTimeline", slides: "viewSlides", quiz: "viewQuiz" };
    views.forEach(function(v) {
      var tb = document.getElementById(tabIds[v]);
      var pn = document.getElementById(paneIds[v]);
      var isAct = v === activeView;
      if (tb) {
        tb.className = "view-tab" + (isAct ? " active" : "");
        tb.setAttribute("aria-selected", String(isAct));
      }
      if (pn) {
        if (isAct) pn.classList.remove("hidden");
        else pn.classList.add("hidden");
      }
    });
  }

  function getSymbolLedger() {
    return Array.isArray(ARTIFACT.symbolLedger) ? ARTIFACT.symbolLedger : [];
  }

  function findLedgerEntryForConcept(concept) {
    if (!concept) return null;
    var ledger = getSymbolLedger();
    return (
      ledger.find(function(e) { return e.conceptId && e.conceptId === concept.id; }) ||
      (concept.symbol ? ledger.find(function(e) { return e.symbol === concept.symbol; }) : null) ||
      null
    );
  }

  function findLedgerEntryForSeries(seriesId) {
    var ledger = getSymbolLedger();
    return ledger.find(function(e) { return e.seriesId && e.seriesId === seriesId; }) || null;
  }

  function findLedgerEntryForParam(param) {
    if (!param) return null;
    var ledger = getSymbolLedger();
    var k = String(param.key || "");
    var map = { markupPct: "r", discountPct: "d", ratePct: "r%", periods: "t", lr: "η", x0: "x₀", target: "tgt", length: "n", principal: "P₀" };
    var mappedSym = map[k] || "";
    return (
      (mappedSym ? ledger.find(function(e) { return e.symbol === mappedSym; }) : null) ||
      ledger.find(function(e) { return k && e.symbol.toLowerCase() === k.slice(0, 8).toLowerCase(); }) ||
      null
    );
  }

  function findLedgerEntryForTraceKey(traceKey) {
    var ledger = getSymbolLedger();
    var k = String(traceKey || "");
    var map = { B0: "B₀", B1: "B₁", B2: "B₂", P0: "P₀", P1: "P₁", Pt: "Pₜ", x0: "x₀", x1: "x₁", loss: "L(x)", r: "r", d: "d", crossTermPct: "−r·d/100", mid: "mid", target: "tgt" };
    var mappedSym = map[k] || "";
    return (
      (mappedSym ? ledger.find(function(e) { return e.symbol === mappedSym; }) : null) ||
      ledger.find(function(e) { return k && e.symbol.toLowerCase() === k.toLowerCase(); }) ||
      null
    );
  }

  function renderSymbolLedger() {
    var gridEl = document.getElementById("symbolLedgerGrid");
    var metaEl = document.getElementById("ledgerMetaLine");
    if (!gridEl) return;
    gridEl.textContent = "";
    var ledger = getSymbolLedger();
    var plan = ARTIFACT.pedagogyPlan || {};
    var activeNodeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || "";
    var activeSeriesId = (ARTIFACT.state && ARTIFACT.state.selectedSeriesId) || "";
    if (metaEl) {
      metaEl.textContent = plan.notationRule || ("Locked notation · " + ledger.length + " symbols registered");
    }
    ledger.forEach(function(entry) {
      var isAct =
        (entry.conceptId && entry.conceptId === activeNodeId) ||
        (entry.seriesId && entry.seriesId === activeSeriesId);
      var btn = el("button", "ledger-item" + (isAct ? " active" : ""));
      btn.type = "button";
      btn.setAttribute("data-symbol-id", entry.id);
      btn.setAttribute("data-symbol", entry.symbol);
      var sw = el("span", "ledger-swatch");
      sw.style.background = entry.colorHex || "#3b82f6";
      btn.appendChild(sw);
      var body = el("div");
      var topLine = el("div");
      topLine.appendChild(el("span", "ledger-sym", entry.symbol));
      topLine.appendChild(el("span", "ledger-units", " · " + entry.colorToken + " · " + entry.units));
      body.appendChild(topLine);
      body.appendChild(el("div", "ledger-meaning", entry.meaning));
      btn.appendChild(body);
      btn.addEventListener("click", function() {
        if (entry.conceptId) syncByConcept(entry.conceptId);
        if (entry.seriesId && ARTIFACT.state) ARTIFACT.state.selectedSeriesId = entry.seriesId;
        var concepts = getConcepts();
        var linked = concepts.find(function(c) { return c.id === entry.conceptId; });
        var prov = linked && linked.provenance ? cloneProvWithLiveSlice(linked.provenance) : null;
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("symbol_selected", {
          symbolId: entry.id,
          symbol: entry.symbol,
          colorToken: entry.colorToken,
          units: entry.units,
          conceptId: entry.conceptId || "",
          seriesId: entry.seriesId || "",
          provenance: prov
        });
      });
      gridEl.appendChild(btn);
    });
  }

  function renderConceptGraph() {
    var svg = document.getElementById("conceptGraphSvg");
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var ns = "http://www.w3.org/2000/svg";
    var concepts = getConcepts();
    var edges = Array.isArray(ARTIFACT.edges) ? ARTIFACT.edges : [];
    var activeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id);
    if (!concepts.length) return;

    var defs = document.createElementNS(ns, "defs");
    function addMarker(id, fill) {
      var marker = document.createElementNS(ns, "marker");
      marker.setAttribute("id", id);
      marker.setAttribute("viewBox", "0 0 10 10");
      marker.setAttribute("refX", "8");
      marker.setAttribute("refY", "5");
      marker.setAttribute("markerWidth", "6");
      marker.setAttribute("markerHeight", "6");
      marker.setAttribute("orient", "auto-start-reverse");
      var path = document.createElementNS(ns, "path");
      path.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
      path.setAttribute("fill", fill);
      marker.appendChild(path);
      defs.appendChild(marker);
    }
    addMarker("kgArrow", "#64748b");
    addMarker("kgArrowActive", "#60a5fa");
    svg.appendChild(defs);

    var count = concepts.length;
    var vo = ARTIFACT.visualOverrides || {};
    var gapScale = Math.max(1, Number(vo.nodeGapScale || 1));
    var baseSvgH = Math.max(110, Number(vo.svgHeight || 124));
    var compact = Boolean(vo.compactLabels);
    var useMultiRow = count > 4 || gapScale > 1.15 || baseSvgH >= 168;
    var pos = {};
    var finalSvgH = baseSvgH;
    if (useMultiRow) {
      var cols = count <= 4 ? 2 : 3;
      var rows = Math.ceil(count / cols);
      var gapX = Math.round(18 * gapScale);
      var gapY = Math.round(18 * gapScale);
      var nodeW = Math.min(148, Math.floor((524 - (cols - 1) * gapX) / cols));
      var nodeH = 50;
      var rowW = cols * nodeW + (cols - 1) * gapX;
      var startXGrid = Math.max(12, Math.round((560 - rowW) / 2));
      finalSvgH = Math.max(baseSvgH, 16 + rows * (nodeH + gapY));
      concepts.forEach(function(c, i) {
        var r = Math.floor(i / cols);
        var col = i % cols;
        pos[c.id] = { x: startXGrid + col * (nodeW + gapX), y: 12 + r * (nodeH + gapY), w: nodeW, h: nodeH };
      });
    } else {
      var gap = Math.round(16 * gapScale);
      var nodeW = Math.min(132, Math.floor((544 - (count - 1) * gap) / Math.max(1, count)));
      var totalW = count * nodeW + (count - 1) * gap;
      var startX = Math.max(8, Math.round((560 - totalW) / 2));
      concepts.forEach(function(c, i) {
        pos[c.id] = { x: startX + i * (nodeW + gap), y: i % 2 === 0 ? 14 : 60, w: nodeW, h: 48 };
      });
    }
    svg.setAttribute("viewBox", "0 0 560 " + finalSvgH);
    svg.setAttribute("height", String(finalSvgH));

    edges.forEach(function(edge) {
      var s = pos[edge.sourceId];
      var t = pos[edge.targetId];
      if (!s || !t) return;
      var activeEdge = edge.sourceId === activeId || edge.targetId === activeId;
      var line = document.createElementNS(ns, "line");
      if (t.x > s.x + 8) {
        line.setAttribute("x1", String(s.x + s.w));
        line.setAttribute("y1", String(s.y + s.h / 2));
        line.setAttribute("x2", String(t.x - 2));
        line.setAttribute("y2", String(t.y + t.h / 2));
      } else {
        line.setAttribute("x1", String(s.x + s.w / 2));
        line.setAttribute("y1", String(s.y + s.h));
        line.setAttribute("x2", String(t.x + t.w / 2));
        line.setAttribute("y2", String(t.y - 2));
      }
      line.setAttribute("stroke", activeEdge ? "#60a5fa" : "#475569");
      line.setAttribute("stroke-width", activeEdge ? "2" : "1.4");
      line.setAttribute("marker-end", activeEdge ? "url(#kgArrowActive)" : "url(#kgArrow)");
      svg.appendChild(line);
    });

    concepts.forEach(function(n, idx) {
      var p = pos[n.id];
      var ledgerEntry = findLedgerEntryForConcept(n);
      var hexColor = n.colorHex || (ledgerEntry && ledgerEntry.colorHex) || "#3b82f6";
      var symText = n.symbol || (ledgerEntry && ledgerEntry.symbol) || ("N" + (idx + 1));
      var g = document.createElementNS(ns, "g");
      g.setAttribute("class", "kg-node" + (n.id === activeId ? " active" : ""));
      g.setAttribute("role", "button");
      g.setAttribute("tabindex", "0");
      g.setAttribute("aria-label", "Graph node " + n.label + " (" + symText + ")");
      g.setAttribute("data-entity-type", "concept");
      g.setAttribute("data-entity-id", n.id);
      if (n.provenance && n.provenance.sourceChunkId) {
        g.setAttribute("data-source-chunk", n.provenance.sourceChunkId);
      }
      var rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", String(p.x));
      rect.setAttribute("y", String(p.y));
      rect.setAttribute("width", String(p.w));
      rect.setAttribute("height", String(p.h));
      rect.setAttribute("rx", "7");
      rect.setAttribute("fill", "#192338");
      rect.setAttribute("stroke", n.id === activeId ? hexColor : "#334155");
      rect.setAttribute("stroke-width", n.id === activeId ? "2" : "1.2");
      g.appendChild(rect);

      var accentBar = document.createElementNS(ns, "rect");
      accentBar.setAttribute("x", String(p.x + 2));
      accentBar.setAttribute("y", String(p.y + 6));
      accentBar.setAttribute("width", "4");
      accentBar.setAttribute("height", String(p.h - 12));
      accentBar.setAttribute("rx", "2");
      accentBar.setAttribute("fill", hexColor);
      g.appendChild(accentBar);

      var roleLbl = document.createElementNS(ns, "text");
      roleLbl.setAttribute("x", String(p.x + p.w / 2 + 2));
      roleLbl.setAttribute("y", String(p.y + 17));
      roleLbl.setAttribute("text-anchor", "middle");
      roleLbl.setAttribute("fill", hexColor);
      roleLbl.setAttribute("font-size", compact ? "9" : "9.5");
      roleLbl.setAttribute("font-weight", "700");
      roleLbl.textContent = symText + ((compact || p.w < 108) ? (" · #" + (idx + 1)) : (" · NODE " + (idx + 1)));
      g.appendChild(roleLbl);

      var rawNodeLbl = String(n.label || "").replace(/^Step \\d+:\\s*/i, "").trim();
      var txt = document.createElementNS(ns, "text");
      txt.setAttribute("x", String(p.x + p.w / 2 + 2));
      txt.setAttribute("text-anchor", "middle");
      txt.setAttribute("fill", n.id === activeId ? "#dbeafe" : "#e2e8f0");
      txt.setAttribute("font-size", compact ? "9" : "9.5");
      txt.setAttribute("font-weight", "600");
      var lineLimit = compact ? 15 : 18;
      if (rawNodeLbl.length <= lineLimit) {
        txt.setAttribute("y", String(p.y + 34));
        txt.textContent = rawNodeLbl;
      } else {
        var words = rawNodeLbl.split(" ");
        var l1 = "", l2 = "";
        words.forEach(function(wd) {
          if ((l1 + " " + wd).trim().length <= lineLimit && !l2) {
            l1 = (l1 + " " + wd).trim();
          } else {
            l2 = (l2 + " " + wd).trim();
          }
        });
        if (!l1) { l1 = rawNodeLbl.slice(0, lineLimit); l2 = rawNodeLbl.slice(lineLimit); }
        if (l2.length > lineLimit + 2) l2 = l2.slice(0, lineLimit + 1) + "…";
        txt.setAttribute("y", String(p.y + 29));
        var t1 = document.createElementNS(ns, "tspan");
        t1.setAttribute("x", String(p.x + p.w / 2 + 2));
        t1.textContent = l1;
        var t2 = document.createElementNS(ns, "tspan");
        t2.setAttribute("x", String(p.x + p.w / 2 + 2));
        t2.setAttribute("dy", "11");
        t2.textContent = l2;
        txt.appendChild(t1);
        txt.appendChild(t2);
      }
      g.appendChild(txt);

      function selectNode() {
        syncByConcept(n.id);
        var prov = cloneProvWithLiveSlice(n.provenance);
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("node_clicked", { nodeId: n.id, label: n.label, provenance: prov });
      }
      g.addEventListener("click", selectNode);
      g.addEventListener("keydown", function(ev) {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selectNode(); }
      });
      svg.appendChild(g);
    });
  }

  function renderExplainer() {
    var listEl = document.getElementById("explainerList");
    if (!listEl) return;
    listEl.textContent = "";
    var segs = getExplainers();
    var activeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || "";
    var concepts = getConcepts();
    segs.forEach(function(seg) {
      var isAct = seg.conceptId === activeId;
      var card = el("div", "explainer-card" + (isAct ? " active" : ""));
      card.setAttribute("data-source-chunk", seg.sourceChunkId || "");
      var spanBtn = el("button", "explainer-span-btn");
      spanBtn.type = "button";
      spanBtn.setAttribute("data-entity-type", "concept");
      spanBtn.setAttribute("data-entity-id", seg.conceptId);
      var head = el("div", "step-head");
      var segConcept = concepts.find(function(x) { return x.id === seg.conceptId; });
      var segLedger = findLedgerEntryForConcept(segConcept);
      var segSym = (segConcept && segConcept.symbol) || (segLedger && segLedger.symbol) || "";
      var segColor = (segConcept && segConcept.colorHex) || (segLedger && segLedger.colorHex) || "";
      if (segSym || segColor) {
        var titleWrap = el("div", "sym-inline-tag");
        var sDot = el("span", "sym-dot");
        sDot.style.background = segColor || "#3b82f6";
        titleWrap.appendChild(sDot);
        titleWrap.appendChild(el("strong", "", seg.heading + (segSym ? " [" + segSym + "]" : "")));
        head.appendChild(titleWrap);
      } else {
        head.appendChild(el("strong", "", seg.heading));
      }
      head.appendChild(el("span", "chunk-tag", seg.sourceChunkId || "chunk"));
      spanBtn.appendChild(head);
      var bodyParts = String(seg.body || "").split(" || ");
      spanBtn.appendChild(el("div", "list-item-meta", bodyParts[0] || ""));
      if (bodyParts.length > 1 && bodyParts[1]) {
        spanBtn.appendChild(el("div", "adapt-note", bodyParts.slice(1).join(" · ")));
      }
      spanBtn.addEventListener("click", function() {
        syncByConcept(seg.conceptId);
        var c = concepts.find(function(x) { return x.id === seg.conceptId; });
        var prov = c && c.provenance ? cloneProvWithLiveSlice(c.provenance) : null;
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("node_clicked", { nodeId: seg.conceptId, label: seg.heading, provenance: prov });
      });
      card.appendChild(spanBtn);
      if (seg.analogy) {
        var isFormalAnchor = seg.analogy.indexOf("Formal anchor") === 0;
        card.appendChild(el("div", "analogy-box", isFormalAnchor ? seg.analogy : ("Analogy: " + seg.analogy)));
      }
      if (seg.microCheckPrompt && Array.isArray(seg.microCheckOptions) && seg.microCheckOptions.length) {
        var mc = el("div", "micro-check");
        mc.appendChild(el("div", "meta-line", seg.microCheckPrompt));
        var optsWrap = el("div", "micro-opts");
        var chosen = microAnswers[seg.id] || "";
        seg.microCheckOptions.forEach(function(opt) {
          var cls = "micro-opt";
          if (chosen === opt.id) cls += opt.id === seg.microCheckAnswerId ? " ok" : " err";
          var ob = el("button", cls, opt.label);
          ob.type = "button";
          ob.addEventListener("click", function() {
            microAnswers[seg.id] = opt.id;
            renderExplainer();
          });
          optsWrap.appendChild(ob);
        });
        mc.appendChild(optsWrap);
        if (chosen) {
          mc.appendChild(el("div", "list-item-meta", chosen === seg.microCheckAnswerId ? "Spot on — anchored to this passage." : "Re-read the analogy above and compare the core formula."));
        }
        card.appendChild(mc);
      }
      listEl.appendChild(card);
    });
  }

  function renderSlides() {
    var dotsEl = document.getElementById("slideDots");
    var cardEl = document.getElementById("slideCard");
    var narrEl = document.getElementById("slideNarration");
    var counterEl = document.getElementById("slideCounter");
    var toggleBtn = document.getElementById("toggleNarrationBtn");
    var slides = getSlides();
    if (!dotsEl || !cardEl) return;
    dotsEl.textContent = "";
    cardEl.textContent = "";
    if (!slides.length) {
      cardEl.appendChild(el("div", "meta-line", "No summary slides available."));
      return;
    }
    if (activeSlideIdx >= slides.length) activeSlideIdx = slides.length - 1;
    if (activeSlideIdx < 0) activeSlideIdx = 0;
    var slide = slides[activeSlideIdx];
    var concepts = getConcepts();
    var matchedConcept = concepts.find(function(c) { return c.id === slide.conceptId; });

    slides.forEach(function(sl, idx) {
      var dot = el("button", "tab-btn" + (idx === activeSlideIdx ? " active" : ""), "Slide " + (idx + 1));
      dot.type = "button";
      dot.addEventListener("click", function() {
        activeSlideIdx = idx;
        syncByConcept(sl.conceptId);
        var c = concepts.find(function(x) { return x.id === sl.conceptId; });
        var prov = c && c.provenance ? cloneProvWithLiveSlice(c.provenance) : null;
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("slide_changed", { slideIndex: idx, slideId: sl.id, conceptId: sl.conceptId, provenance: prov });
      });
      dotsEl.appendChild(dot);
    });

    var slideLedger = findLedgerEntryForConcept(matchedConcept);
    var slideSym = (matchedConcept && matchedConcept.symbol) || (slideLedger && slideLedger.symbol) || "";
    var slideColor = (matchedConcept && matchedConcept.colorHex) || (slideLedger && slideLedger.colorHex) || "";
    var head = el("div", "step-head");
    if (slideSym || slideColor) {
      var slTitleWrap = el("div", "sym-inline-tag");
      var slDot = el("span", "sym-dot");
      slDot.style.background = slideColor || "#3b82f6";
      slTitleWrap.appendChild(slDot);
      slTitleWrap.appendChild(el("strong", "", slide.title + (slideSym ? " [" + slideSym + "]" : "")));
      head.appendChild(slTitleWrap);
    } else {
      head.appendChild(el("strong", "", slide.title));
    }
    head.appendChild(el("span", "chunk-tag", slide.sourceChunkId || "chunk"));
    cardEl.appendChild(head);
    if (matchedConcept) {
      cardEl.appendChild(el("div", "meta-line", "Synced concept: " + matchedConcept.label + (slideSym ? " · " + slideSym + " (" + (matchedConcept.units || (slideLedger && slideLedger.units) || "units") + ")" : "")));
    }
    var ul = el("ul", "slide-bullets");
    (slide.bullets || []).forEach(function(b) { ul.appendChild(el("li", "", b)); });
    cardEl.appendChild(ul);
    if (slide.keyFormula) cardEl.appendChild(el("code", "formula", slide.keyFormula));
    if (narrEl) {
      narrEl.style.display = showNarration ? "block" : "none";
      narrEl.textContent = "Narration Script: " + String(slide.narrationScript || "").split(" || ").join(" — ");
    }
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-pressed", String(showNarration));
      toggleBtn.textContent = showNarration ? "Hide Narration Script" : "Show Narration Script";
    }
    if (counterEl) counterEl.textContent = "Slide " + (activeSlideIdx + 1) + " of " + slides.length;
  }

  function renderNodes() {
    renderConceptGraph();
    var grid = document.getElementById("nodeGrid");
    var edgeRow = document.getElementById("edgeRow");
    var detail = document.getElementById("nodeDetail");
    var concepts = getConcepts();
    var edges = Array.isArray(ARTIFACT.edges) ? ARTIFACT.edges : [];
    var labelById = {};
    grid.textContent = "";
    var activeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || (concepts[0] && concepts[0].id);
    var activeNode = concepts[0];
    concepts.forEach(function(n) {
      labelById[n.id] = n.label;
      var ledgerEntry = findLedgerEntryForConcept(n);
      var btn = el("button", "node-btn" + (n.id === activeId ? " active" : ""));
      btn.type = "button";
      btn.setAttribute("data-entity-type", "concept");
      btn.setAttribute("data-entity-id", n.id);
      if (n.provenance && n.provenance.sourceChunkId) {
        btn.setAttribute("data-source-chunk", n.provenance.sourceChunkId);
      }
      var topRow = el("div", "sym-inline-tag");
      var dot = el("span", "sym-dot");
      dot.style.background = n.colorHex || (ledgerEntry && ledgerEntry.colorHex) || "#3b82f6";
      topRow.appendChild(dot);
      topRow.appendChild(el("span", "", (n.symbol || (ledgerEntry && ledgerEntry.symbol) || "") + " · " + (n.units || (ledgerEntry && ledgerEntry.units) || "units")));
      btn.appendChild(topRow);
      btn.appendChild(el("div", "", n.label));
      btn.addEventListener("click", function() {
        syncByConcept(n.id);
        var prov = cloneProvWithLiveSlice(n.provenance);
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderAll();
        emitEvent("node_clicked", { nodeId: n.id, label: n.label, provenance: prov });
      });
      grid.appendChild(btn);
      if (n.id === activeId) activeNode = n;
    });
    if (edgeRow) {
      edgeRow.textContent = "";
      edges.forEach(function(edge) {
        var txt = (labelById[edge.sourceId] || edge.sourceId) + " -> " + (labelById[edge.targetId] || edge.targetId) + " (" + edge.label + ")";
        edgeRow.appendChild(el("span", "edge-chip", txt));
      });
    }
    detail.textContent = "";
    if (activeNode) {
      detail.appendChild(el("div", "", activeNode.summary));
      if (activeNode.formula) {
        detail.appendChild(el("code", "formula", activeNode.formula));
      }
    }
  }

  function interpolateTraceClient(snaps, rawPos) {
    var maxIdx = Math.max(0, snaps.length - 1);
    var pos = Math.max(0, Math.min(maxIdx, isFinite(rawPos) ? rawPos : 0));
    var fromIdx = Math.floor(pos);
    var toIdx = Math.min(maxIdx, Math.ceil(pos));
    var alpha = fromIdx === toIdx ? 0 : pos - fromIdx;
    var fromSnap = snaps[fromIdx];
    var toSnap = snaps[toIdx];
    var activeSnap = snaps[Math.round(pos)] || fromSnap;
    var bounds = {};
    var numKeys = [];
    var seen = {};
    snaps.forEach(function(sn) {
      var st = sn.state || {};
      Object.keys(st).forEach(function(k) {
        var v = st[k];
        if (typeof v === "number" && isFinite(v)) {
          if (!seen[k]) { seen[k] = true; numKeys.push(k); }
          if (!bounds[k]) bounds[k] = { min: Math.min(0, v), max: Math.max(1, v) };
          else {
            bounds[k].min = Math.min(bounds[k].min, v);
            bounds[k].max = Math.max(bounds[k].max, v);
          }
        }
      });
    });
    var display = {};
    var srcState = activeSnap.state || {};
    Object.keys(srcState).forEach(function(k) { display[k] = srcState[k]; });
    var numeric = {};
    numKeys.forEach(function(k) {
      var a = typeof (fromSnap.state && fromSnap.state[k]) === "number" ? fromSnap.state[k] : 0;
      var b = typeof (toSnap.state && toSnap.state[k]) === "number" ? toSnap.state[k] : a;
      var v = Math.round((a + (b - a) * alpha) * 100) / 100;
      numeric[k] = v;
      display[k] = v;
    });
    return { pos: pos, activeSnap: activeSnap, activeIdx: Math.round(pos), numeric: numeric, display: display, bounds: bounds, numKeys: numKeys };
  }

  function svgMake(ns, tag, attrs, text) {
    var node = document.createElementNS(ns, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function(k) {
        node.setAttribute(k, String(attrs[k]));
      });
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function findLedgerColorBySymbol(sym, fallbackHex) {
    var list = Array.isArray(ARTIFACT.symbolLedger) ? ARTIFACT.symbolLedger : [];
    var target = String(sym || "").toLowerCase();
    for (var idx = 0; idx < list.length; idx += 1) {
      var item = list[idx];
      if (item && String(item.symbol || "").toLowerCase() === target && item.colorHex) {
        return String(item.colorHex);
      }
    }
    return fallbackHex;
  }

  function renderDomainTraceVisual(tr, snaps, frame) {
    var stage = document.getElementById("traceVisualStage");
    if (!stage) return;
    stage.textContent = "";
    var domain = String((tr && tr.domain) || "");
    var ns = "http://www.w3.org/2000/svg";
    var activeIdx = frame.activeIdx;
    var activeSnap = frame.activeSnap || {};
    var st = activeSnap.state || {};

    if (domain === "circular_seating") {
      stage.style.display = "flex";
      var inColor = findLedgerColorBySymbol("IN", "#38bdf8");
      var outColor = findLedgerColorBySymbol("OUT", "#f59e0b");
      var seats = Math.max(4, Math.min(12, Number((tr.parameters && tr.parameters.seats) || 8)));
      var svg = svgMake(ns, "svg", {
        viewBox: "0 0 560 220",
        width: "100%",
        height: "220",
        "class": "domain-visual-svg",
        role: "img",
        "aria-label": "Circular seating facing polarity diagram"
      });
      var cx = 190, cy = 110, r = 74;
      svg.appendChild(svgMake(ns, "circle", { cx: cx, cy: cy, r: r, fill: "none", stroke: "#334155", "stroke-width": 2, "stroke-dasharray": "4 4" }));
      svg.appendChild(svgMake(ns, "circle", { cx: cx, cy: cy, r: 22, fill: "#121d33", stroke: "#475569", "stroke-width": 1.2 }));
      svg.appendChild(svgMake(ns, "text", { x: cx, y: cy + 4, "text-anchor": "middle", fill: "#94a3b8", "font-size": 9, "font-weight": 700 }, "CENTER"));

      var placed = {};
      for (var sIdx = 0; sIdx <= activeIdx && sIdx < snaps.length; sIdx += 1) {
        var ss = (snaps[sIdx] && snaps[sIdx].state) || {};
        if (ss.seat && ss.activeEntity) {
          placed[Number(ss.seat)] = {
            entity: String(ss.activeEntity),
            facing: String(ss.facing || "IN"),
            isActive: sIdx === activeIdx
          };
        }
      }
      var activeSeat = Number(st.seat || 0);
      var prevSeat = activeIdx > 0 && snaps[activeIdx - 1] && snaps[activeIdx - 1].state ? Number(snaps[activeIdx - 1].state.seat || 0) : 0;

      for (var i = 1; i <= seats; i += 1) {
        var ang = ((i - 1) / seats) * Math.PI * 2 - Math.PI / 2;
        var sx = cx + Math.cos(ang) * r;
        var sy = cy + Math.sin(ang) * r;
        var info = placed[i];
        var fill = info ? (info.isActive ? "#1d4ed8" : "#1e293b") : "#0f172a";
        var stroke = info ? (info.facing === "OUT" ? outColor : inColor) : "#334155";
        svg.appendChild(svgMake(ns, "circle", {
          cx: sx.toFixed(1), cy: sy.toFixed(1), r: info && info.isActive ? 16 : 13,
          fill: fill, stroke: stroke, "stroke-width": info && info.isActive ? 2.5 : 1.5
        }));
        svg.appendChild(svgMake(ns, "text", {
          x: sx.toFixed(1), y: (sy + 4).toFixed(1), "text-anchor": "middle",
          fill: info ? "#f8fafc" : "#64748b", "font-size": 10.5, "font-weight": 700
        }, info ? info.entity : String(i)));
        var lx = cx + Math.cos(ang) * (r + 33);
        var ly = cy + Math.sin(ang) * (r + 33) + 3;
        svg.appendChild(svgMake(ns, "text", { x: lx.toFixed(1), y: ly.toFixed(1), "text-anchor": "middle", fill: "#64748b", "font-size": 8.5 }, "S" + i));

        if (info) {
          var dir = info.facing === "OUT" ? 1 : -1;
          var ax1 = sx + Math.cos(ang) * dir * 14;
          var ay1 = sy + Math.sin(ang) * dir * 14;
          var ax2 = sx + Math.cos(ang) * dir * 24;
          var ay2 = sy + Math.sin(ang) * dir * 24;
          svg.appendChild(svgMake(ns, "line", {
            x1: ax1.toFixed(1), y1: ay1.toFixed(1), x2: ax2.toFixed(1), y2: ay2.toFixed(1),
            stroke: stroke, "stroke-width": 2.4, "stroke-linecap": "round"
          }));
        }
      }
      if (prevSeat > 0 && activeSeat > 0 && prevSeat !== activeSeat) {
        var pa = ((prevSeat - 1) / seats) * Math.PI * 2 - Math.PI / 2;
        var aa = ((activeSeat - 1) / seats) * Math.PI * 2 - Math.PI / 2;
        svg.appendChild(svgMake(ns, "line", {
          x1: (cx + Math.cos(pa) * (r - 16)).toFixed(1), y1: (cy + Math.sin(pa) * (r - 16)).toFixed(1),
          x2: (cx + Math.cos(aa) * (r - 16)).toFixed(1), y2: (cy + Math.sin(aa) * (r - 16)).toFixed(1),
          stroke: "#22c55e", "stroke-width": 2, "stroke-dasharray": "3 3"
        }));
      }

      svg.appendChild(svgMake(ns, "text", { x: 345, y: 52, fill: "#e2e8f0", "font-size": 12, "font-weight": 700 }, "Facing Polarity Legend"));
      svg.appendChild(svgMake(ns, "rect", { x: 345, y: 68, width: 12, height: 12, rx: 3, fill: inColor }));
      svg.appendChild(svgMake(ns, "text", { x: 365, y: 78, fill: "#cbd5e1", "font-size": 11 }, "IN (center): Right = CCW (−1), Left = CW (+1)"));
      svg.appendChild(svgMake(ns, "rect", { x: 345, y: 92, width: 12, height: 12, rx: 3, fill: outColor }));
      svg.appendChild(svgMake(ns, "text", { x: 365, y: 102, fill: "#cbd5e1", "font-size": 11 }, "OUT (away): Right = CW (+1), Left = CCW (−1)"));
      svg.appendChild(svgMake(ns, "text", { x: 345, y: 138, fill: "#93c5fd", "font-size": 11.5, "font-weight": 700 },
        "Active: " + String(st.activeEntity || "?") + " at Seat " + String(activeSeat || "?") + " (" + String(st.facing || "IN") + ")"));
      svg.appendChild(svgMake(ns, "text", { x: 345, y: 160, fill: "#86efac", "font-size": 10.5 },
        "Move delta: " + (Number(st.stepDelta || 0) >= 0 ? "+" : "") + String(st.stepDelta || 0) + " seats mod " + seats));

      stage.appendChild(svg);
      stage.appendChild(el("div", "trace-visual-caption", "Clockwise ring 1→" + seats + " · Colors synced directly to Symbol Ledger (IN & OUT)."));
      return;
    }

    if (domain === "floor_constraint") {
      stage.style.display = "flex";
      var total = Math.max(4, Math.min(10, Number((tr.parameters && tr.parameters.totalFloors) || 7)));
      var svgH = total * 28 + 32;
      var svgF = svgMake(ns, "svg", {
        viewBox: "0 0 560 " + svgH,
        width: "100%",
        height: String(svgH),
        "class": "domain-visual-svg",
        role: "img",
        "aria-label": "Vertical floor stack and vacant slot diagram"
      });
      var occupant = {};
      if (Number(st.floorP) > 0) occupant[Number(st.floorP)] = { label: "P", color: "#38bdf8" };
      if (Number(st.floorQ) > 0) occupant[Number(st.floorQ)] = { label: "Q", color: "#34d399" };
      if (Number(st.vacantFloor) > 0) occupant[Number(st.vacantFloor)] = { label: "VACANT", color: "#f59e0b" };
      if (activeIdx >= 2) occupant[4] = { label: "R", color: "#818cf8" };
      if (activeIdx >= 3) {
        occupant[2] = { label: "S", color: "#a78bfa" };
        occupant[5] = { label: "U", color: "#2dd4bf" };
        occupant[7] = { label: "T", color: "#22c55e" };
      }

      for (var f = total; f >= 1; f -= 1) {
        var rowIdx = total - f;
        var y = 14 + rowIdx * 28;
        var occ = occupant[f];
        var isVac = occ && occ.label === "VACANT";
        svgF.appendChild(svgMake(ns, "text", { x: 46, y: y + 17, "text-anchor": "end", fill: "#94a3b8", "font-size": 10.5, "font-weight": 700 }, "F" + f));
        svgF.appendChild(svgMake(ns, "rect", {
          x: 58, y: y, width: 220, height: 24, rx: 4,
          fill: isVac ? "#271b08" : (occ ? "#132238" : "#0b1220"),
          stroke: occ ? occ.color : "#334155",
          "stroke-width": occ ? 1.8 : 1,
          "stroke-dasharray": isVac ? "4 3" : "none"
        }));
        svgF.appendChild(svgMake(ns, "text", {
          x: 168, y: y + 16, "text-anchor": "middle",
          fill: occ ? occ.color : "#475569", "font-size": 11, "font-weight": 700
        }, occ ? (isVac ? "∅ VACANT SLOT" : occ.label) : "— open —"));
      }
      if (Number(st.floorP) > 0 && Number(st.floorQ) > 0) {
        var yp = 14 + (total - Number(st.floorP)) * 28 + 12;
        var yq = 14 + (total - Number(st.floorQ)) * 28 + 12;
        svgF.appendChild(svgMake(ns, "line", { x1: 294, y1: yp, x2: 294, y2: yq, stroke: "#34d399", "stroke-width": 2 }));
        svgF.appendChild(svgMake(ns, "line", { x1: 286, y1: yp, x2: 294, y2: yp, stroke: "#34d399", "stroke-width": 2 }));
        svgF.appendChild(svgMake(ns, "line", { x1: 286, y1: yq, x2: 294, y2: yq, stroke: "#34d399", "stroke-width": 2 }));
        svgF.appendChild(svgMake(ns, "text", { x: 304, y: ((yp + yq) / 2 + 4).toFixed(1), fill: "#86efac", "font-size": 11, "font-weight": 700 },
          "2 floors strictly between (F4, F5)"));
      }
      svgF.appendChild(svgMake(ns, "text", { x: 304, y: 34, fill: "#e2e8f0", "font-size": 12, "font-weight": 700 }, "Tower Deduction State"));
      svgF.appendChild(svgMake(ns, "text", { x: 304, y: 54, fill: "#cbd5e1", "font-size": 11 }, "Placed: " + String(st.placedCount || 0) + " / " + (total - 1) + " people"));
      svgF.appendChild(svgMake(ns, "text", { x: 304, y: 74, fill: "#fbbf24", "font-size": 11 }, "Vacant floor: " + (Number(st.vacantFloor) > 0 ? ("Floor " + st.vacantFloor) : "TBD")));
      stage.appendChild(svgF);
      stage.appendChild(el("div", "trace-visual-caption", "Every physical floor brick is shown (1 bottom → " + total + " top) so vacant-slot gaps never hide off-by-one shifts."));
      return;
    }

    if (domain === "mixture_replacement") {
      stage.style.display = "flex";
      var vol = Math.max(1, Number((tr.parameters && tr.parameters.volume) || 80));
      var drawn = Number((tr.parameters && tr.parameters.drawn) || 16);
      var milk = Number(frame.numeric.milkL !== undefined ? frame.numeric.milkL : (st.milkL || vol));
      var water = Math.max(0, vol - milk);
      var tankH = 140;
      var milkH = Math.max(0, Math.min(tankH, (milk / vol) * tankH));
      var waterH = tankH - milkH;
      var svgM = svgMake(ns, "svg", {
        viewBox: "0 0 560 190",
        width: "100%",
        height: "190",
        "class": "domain-visual-svg",
        role: "img",
        "aria-label": "Milk and water vessel decay visualization"
      });
      svgM.appendChild(svgMake(ns, "rect", { x: 46, y: 20, width: 112, height: tankH, rx: 8, fill: "#0f172a", stroke: "#64748b", "stroke-width": 2 }));
      if (waterH > 0.5) {
        svgM.appendChild(svgMake(ns, "rect", { x: 48, y: 20, width: 108, height: waterH.toFixed(1), fill: "#0284c7", opacity: "0.75" }));
      }
      if (milkH > 0.5) {
        svgM.appendChild(svgMake(ns, "rect", { x: 48, y: (20 + waterH).toFixed(1), width: 108, height: milkH.toFixed(1), fill: "#f59e0b", opacity: "0.9" }));
      }
      svgM.appendChild(svgMake(ns, "text", { x: 102, y: 178, "text-anchor": "middle", fill: "#cbd5e1", "font-size": 11, "font-weight": 700 },
        "Vessel (" + vol + " L) · Cycle " + Math.round(Number(st.cycle || activeIdx))));
      svgM.appendChild(svgMake(ns, "text", { x: 102, y: (20 + waterH + milkH / 2 + 4).toFixed(1), "text-anchor": "middle", fill: "#0f172a", "font-size": 11, "font-weight": 700 },
        milk.toFixed(2) + " L milk"));
      if (waterH > 18) {
        svgM.appendChild(svgMake(ns, "text", { x: 102, y: (20 + waterH / 2 + 4).toFixed(1), "text-anchor": "middle", fill: "#e0f2fe", "font-size": 10.5, "font-weight": 700 },
          water.toFixed(2) + " L water"));
      }
      // Mini exponential vs linear comparison bars
      var gx = 215, gy = 30, gw = 300;
      svgM.appendChild(svgMake(ns, "text", { x: gx, y: gy, fill: "#e2e8f0", "font-size": 12, "font-weight": 700 }, "Exponential Decay vs Linear Trap"));
      snaps.forEach(function(sn, idx) {
        var rowY = gy + 20 + idx * 32;
        var mVal = Number((sn.state && sn.state.milkL) || 0);
        var linVal = Math.max(0, vol - idx * drawn);
        svgM.appendChild(svgMake(ns, "text", { x: gx, y: rowY + 12, fill: idx === activeIdx ? "#f8fafc" : "#94a3b8", "font-size": 10.5, "font-weight": idx === activeIdx ? 700 : 400 }, "C" + idx));
        svgM.appendChild(svgMake(ns, "rect", { x: gx + 28, y: rowY, width: Math.max(2, (mVal / vol) * (gw - 90)).toFixed(1), height: 10, rx: 3, fill: idx === activeIdx ? "#f59e0b" : "#b45309" }));
        svgM.appendChild(svgMake(ns, "rect", { x: gx + 28, y: rowY + 12, width: Math.max(2, (linVal / vol) * (gw - 90)).toFixed(1), height: 6, rx: 2, fill: "#ef4444", opacity: "0.55" }));
        svgM.appendChild(svgMake(ns, "text", { x: gx + gw - 52, y: rowY + 12, fill: "#fde68a", "font-size": 10 }, mVal.toFixed(2) + " vs " + linVal.toFixed(0)));
      });
      stage.appendChild(svgM);
      stage.appendChild(el("div", "trace-visual-caption", "Amber = true diluted decay (Mₙ = V·(1−x/V)ⁿ) · Red = naive linear subtraction trap (V − n·x)."));
      return;
    }

    if (domain === "successive_percent" || domain === "compound_growth") {
      stage.style.display = "flex";
      var svgW = svgMake(ns, "svg", {
        viewBox: "0 0 560 155",
        width: "100%",
        height: "155",
        "class": "domain-visual-svg",
        role: "img",
        "aria-label": "Running base waterfall diagram"
      });
      var vals = snaps.map(function(sn) {
        var s = sn.state || {};
        return Number(s.value !== undefined ? s.value : (s.current !== undefined ? s.current : (s.balance !== undefined ? s.balance : 100)));
      });
      var maxV = Math.max(100, ...vals, 1);
      var colW = Math.min(88, Math.floor(420 / Math.max(1, snaps.length)));
      var gap = 22;
      var baseLineY = 124;
      svgW.appendChild(svgMake(ns, "line", { x1: 40, y1: baseLineY, x2: 520, y2: baseLineY, stroke: "#334155", "stroke-width": 1.2 }));
      var startY = baseLineY - (vals[0] / maxV) * 86;
      svgW.appendChild(svgMake(ns, "line", { x1: 40, y1: startY.toFixed(1), x2: 520, y2: startY.toFixed(1), stroke: "#64748b", "stroke-dasharray": "4 4", "stroke-width": 1 }));
      snaps.forEach(function(sn, idx) {
        var v = vals[idx];
        var h = Math.max(4, (v / maxV) * 86);
        var x = 58 + idx * (colW + gap);
        var y = baseLineY - h;
        var active = idx === activeIdx;
        svgW.appendChild(svgMake(ns, "rect", {
          x: x, y: y.toFixed(1), width: colW, height: h.toFixed(1), rx: 4,
          fill: active ? "#38bdf8" : (v >= vals[0] ? "#1e40af" : "#b45309"),
          stroke: active ? "#e0f2fe" : "none", "stroke-width": active ? 2 : 0
        }));
        svgW.appendChild(svgMake(ns, "text", { x: x + colW / 2, y: (y - 6).toFixed(1), "text-anchor": "middle", fill: "#f8fafc", "font-size": 10.5, "font-weight": 700 }, v.toFixed(1)));
        svgW.appendChild(svgMake(ns, "text", { x: x + colW / 2, y: baseLineY + 14, "text-anchor": "middle", fill: "#94a3b8", "font-size": 9.5 }, "Step " + (idx + 1)));
      });
      stage.appendChild(svgW);
      stage.appendChild(el("div", "trace-visual-caption", "Dashed line marks starting base (" + vals[0].toFixed(1) + ") so cross-term drift above/below baseline is immediately visible."));
      return;
    }

    if (domain === "dijkstra_shortest_path") {
      stage.style.display = "flex";
      var edgeW = Math.round(Number((tr.parameters && tr.parameters.edgeWeight) || 2));
      var settledStr = String(st.settled || "S");
      var settledMap = {};
      settledStr.split(",").forEach(function(k) { if (k) settledMap[k.trim()] = true; });
      var activePop = String(st.popped || "S");
      var relaxedTxt = String(st.relaxedEdge || "");
      var svgD = svgMake(ns, "svg", {
        viewBox: "0 0 560 190",
        width: "100%",
        height: "190",
        "class": "domain-visual-svg",
        role: "img",
        "aria-label": "Dijkstra shortest-path weighted graph relaxation diagram"
      });
      var nodes = {
        S: { x: 64, y: 95, d: st.distS },
        A: { x: 205, y: 42, d: st.distA },
        B: { x: 205, y: 148, d: st.distB },
        T: { x: 348, y: 95, d: st.distT }
      };
      var gEdges = [
        { u: "S", v: "A", w: "4", key: "S->A" },
        { u: "S", v: "B", w: "1", key: "S->B" },
        { u: "B", v: "A", w: String(edgeW), key: "B->A" },
        { u: "A", v: "T", w: "1", key: "A->T" },
        { u: "B", v: "T", w: "6", key: "B->T" }
      ];
      gEdges.forEach(function(ed) {
        var p1 = nodes[ed.u], p2 = nodes[ed.v];
        var isRel = relaxedTxt.indexOf(ed.key) >= 0;
        svgD.appendChild(svgMake(ns, "line", {
          x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
          stroke: isRel ? "#f59e0b" : "#334155",
          "stroke-width": isRel ? 2.6 : 1.6,
          "stroke-dasharray": isRel ? "5 3" : "none"
        }));
        var mx = (p1.x + p2.x) / 2;
        var my = (p1.y + p2.y) / 2 - 5;
        if (ed.key === "B->A") mx += 14;
        svgD.appendChild(svgMake(ns, "text", {
          x: mx.toFixed(1), y: my.toFixed(1), "text-anchor": "middle",
          fill: isRel ? "#fde68a" : "#94a3b8", "font-size": 10.5, "font-weight": 700
        }, "w=" + ed.w));
      });
      ["S", "A", "B", "T"].forEach(function(id) {
        var nd = nodes[id];
        var locked = Boolean(settledMap[id]);
        var isPop = activePop === id;
        var distLabel = Number(nd.d) >= 99 ? "∞" : String(nd.d);
        svgD.appendChild(svgMake(ns, "circle", {
          cx: nd.x, cy: nd.y, r: isPop ? 22 : 19,
          fill: isPop ? "#1d4ed8" : (locked ? "#0f2e2b" : "#111827"),
          stroke: isPop ? "#93c5fd" : (locked ? "#14b8a6" : "#475569"),
          "stroke-width": isPop ? 2.5 : 1.8
        }));
        svgD.appendChild(svgMake(ns, "text", { x: nd.x, y: nd.y - 2, "text-anchor": "middle", fill: "#f8fafc", "font-size": 11, "font-weight": 700 }, id));
        svgD.appendChild(svgMake(ns, "text", { x: nd.x, y: nd.y + 11, "text-anchor": "middle", fill: locked ? "#5eead4" : "#94a3b8", "font-size": 9.5, "font-weight": 700 }, "d=" + distLabel));
      });
      svgD.appendChild(svgMake(ns, "text", { x: 400, y: 58, fill: "#e2e8f0", "font-size": 11.5, "font-weight": 700 }, "Priority Queue State"));
      svgD.appendChild(svgMake(ns, "text", { x: 400, y: 80, fill: "#93c5fd", "font-size": 11 }, "Popped: " + activePop));
      svgD.appendChild(svgMake(ns, "text", { x: 400, y: 100, fill: "#5eead4", "font-size": 11 }, "Settled: {" + settledStr + "}"));
      svgD.appendChild(svgMake(ns, "text", { x: 400, y: 120, fill: "#fde68a", "font-size": 10.5 }, "Relaxed: " + (relaxedTxt || "none")));
      stage.appendChild(svgD);
      stage.appendChild(el("div", "trace-visual-caption", "Teal nodes are permanently locked; amber dashed edges are relaxing right now."));
      return;
    }

    if (domain === "binary_search") {
      stage.style.display = "flex";
      var lo = Number(st.lo !== undefined ? st.lo : 0);
      var hi = Number(st.hi !== undefined ? st.hi : 7);
      var mid = Number(st.mid !== undefined ? st.mid : Math.floor((lo + hi) / 2));
      var target = st.target !== undefined ? String(st.target) : "?";
      var count = Math.max(8, hi + 1);
      var svgB = svgMake(ns, "svg", {
        viewBox: "0 0 560 112",
        width: "100%",
        height: "112",
        "class": "domain-visual-svg",
        role: "img",
        "aria-label": "Binary search active window and midpoint diagram"
      });
      var boxW = Math.min(48, Math.floor(460 / count));
      var startXb = Math.round((560 - count * (boxW + 6)) / 2);
      for (var bi = 0; bi < count; bi += 1) {
        var bx = startXb + bi * (boxW + 6);
        var inWin = bi >= lo && bi <= hi;
        var isMid = bi === mid;
        svgB.appendChild(svgMake(ns, "rect", {
          x: bx, y: 34, width: boxW, height: 34, rx: 5,
          fill: isMid ? "#1d4ed8" : (inWin ? "#132238" : "#0b1220"),
          stroke: isMid ? "#93c5fd" : (inWin ? "#14b8a6" : "#334155"),
          "stroke-width": isMid ? 2.2 : 1.2
        }));
        svgB.appendChild(svgMake(ns, "text", {
          x: bx + boxW / 2, y: 55, "text-anchor": "middle",
          fill: inWin ? "#f8fafc" : "#475569", "font-size": 10.5, "font-weight": 700
        }, String(bi)));
        if (isMid) {
          svgB.appendChild(svgMake(ns, "text", { x: bx + boxW / 2, y: 24, "text-anchor": "middle", fill: "#93c5fd", "font-size": 9.5, "font-weight": 700 }, "mid"));
        }
        if (bi === lo) {
          svgB.appendChild(svgMake(ns, "text", { x: bx + boxW / 2, y: 84, "text-anchor": "middle", fill: "#5eead4", "font-size": 9 }, "lo"));
        }
        if (bi === hi) {
          svgB.appendChild(svgMake(ns, "text", { x: bx + boxW / 2, y: 96, "text-anchor": "middle", fill: "#fbbf24", "font-size": 9 }, "hi"));
        }
      }
      stage.appendChild(svgB);
      stage.appendChild(el("div", "trace-visual-caption", "Active search window [" + lo + ", " + hi + "] · mid=" + mid + " · target=" + target));
      return;
    }

    stage.style.display = "none";
  }

  function renderTracePlayer() {
    var card = document.getElementById("traceCard");
    if (!card) return;
    var tr = getTrace();
    var snaps = getTraceSnapshots();
    if (!tr || !snaps.length) {
      card.style.display = "none";
      return;
    }
    card.style.display = "block";
    var maxIdx = Math.max(0, snaps.length - 1);
    tracePos = Math.max(0, Math.min(maxIdx, tracePos));
    var frame = interpolateTraceClient(snaps, tracePos);
    renderDomainTraceVisual(tr, snaps, frame);

    var titleEl = document.getElementById("traceTitle");
    var domainEl = document.getElementById("traceDomainTag");
    var badgeEl = document.getElementById("traceStepBadge");
    var rangeEl = document.getElementById("traceScrubRange");
    var barsEl = document.getElementById("traceBars");
    var gridEl = document.getElementById("traceStateGrid");
    var diffEl = document.getElementById("traceDiffRow");
    var annEl = document.getElementById("traceAnnotation");
    var formEl = document.getElementById("traceFormula");

    if (titleEl) titleEl.textContent = tr.title || "Execution Trace";
    if (domainEl) domainEl.textContent = String(tr.domain || "trace").replace(/_/g, " ");
    if (badgeEl) {
      badgeEl.textContent = "Step " + (frame.activeIdx + 1) + " / " + snaps.length + " · t=" + frame.pos.toFixed(2);
    }
    if (rangeEl) {
      rangeEl.max = String(maxIdx);
      rangeEl.value = String(frame.pos);
    }
    if (barsEl) {
      barsEl.textContent = "";
      frame.numKeys.slice(0, 4).forEach(function(k) {
        var val = frame.numeric[k];
        var b = frame.bounds[k] || { min: 0, max: 1 };
        var pct;
        if (b.min < 0) {
          var maxAbs = Math.max(1e-6, Math.abs(b.min), Math.abs(b.max));
          pct = Math.abs(val) < 1e-6 ? 2 : Math.max(3, Math.min(100, (Math.abs(val) / maxAbs) * 100));
        } else {
          var span = Math.max(1e-6, b.max - b.min);
          pct = Math.abs(val - b.min) < 1e-6 ? 2 : Math.max(3, Math.min(100, ((val - b.min) / span) * 100));
        }
        var trEntry = findLedgerEntryForTraceKey(k);
        var row = el("div", "trace-bar-row");
        var lblWrap = el("span", "trace-bar-label sym-inline-tag");
        if (trEntry) {
          var trDot = el("span", "sym-dot");
          trDot.style.background = trEntry.colorHex;
          lblWrap.appendChild(trDot);
        }
        lblWrap.appendChild(el("span", "", trEntry ? (trEntry.symbol + " (" + k + ")") : k));
        row.appendChild(lblWrap);
        var track = el("div", "trace-bar-track");
        var fillCls = "trace-bar-fill" + (k === frame.activeSnap.highlightKey ? " highlight" : (val < 0 ? " neg" : ""));
        var fill = el("div", fillCls);
        fill.style.width = pct.toFixed(1) + "%";
        if (trEntry && k !== frame.activeSnap.highlightKey) fill.style.background = trEntry.colorHex;
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "trace-bar-val", Number(val).toFixed(2)));
        barsEl.appendChild(row);
      });
    }
    if (gridEl) {
      gridEl.textContent = "";
      Object.keys(frame.display).forEach(function(k) {
        var kv = el("div", "trace-kv");
        kv.appendChild(el("div", "trace-kv-k", k));
        var v = frame.display[k];
        kv.appendChild(el("div", "trace-kv-v", typeof v === "number" ? Number(v).toFixed(2) : String(v)));
        gridEl.appendChild(kv);
      });
    }
    if (diffEl) {
      diffEl.textContent = "";
      (frame.activeSnap.diff || []).forEach(function(d) {
        var neg = typeof d.delta === "number" && d.delta < 0;
        var label = d.key + ": " + (d.before === null ? "∅" : String(d.before)) + " → " + String(d.after);
        if (typeof d.delta === "number") label += " (" + (d.delta >= 0 ? "+" : "") + d.delta + ")";
        diffEl.appendChild(el("span", "trace-diff-chip" + (neg ? " neg" : ""), label));
      });
    }
    if (annEl) annEl.textContent = frame.activeSnap.label + " — " + frame.activeSnap.annotation;
    if (formEl) {
      if (frame.activeSnap.formula) {
        formEl.style.display = "inline-block";
        formEl.textContent = frame.activeSnap.formula;
      } else {
        formEl.style.display = "none";
      }
    }
  }

  function renderStepsAndSources() {
    renderTracePlayer();
    var stepsBtn = document.getElementById("tabStepsBtn");
    var srcBtn = document.getElementById("tabSourcesBtn");
    var stepsPane = document.getElementById("stepsPane");
    var srcPane = document.getElementById("sourcesPane");
    var steps = Array.isArray(ARTIFACT.steps) ? ARTIFACT.steps : [];
    var refs = Array.isArray(ARTIFACT.sourceRefs) ? ARTIFACT.sourceRefs : [];
    var activeStepId = (ARTIFACT.state && ARTIFACT.state.selectedStepId) || (steps[0] && steps[0].id) || "";
    var activeIdx = Math.max(0, steps.findIndex(function(s) { return s.id === activeStepId; }));
    var railEl = document.getElementById("timelineRail");
    var focusEl = document.getElementById("timelineFocus");
    if (railEl) {
      railEl.textContent = "";
      steps.forEach(function(st, idx) {
        var cls = "tl-dot" + (idx < activeIdx ? " done" : "") + (idx === activeIdx ? " active" : "");
        var db = el("button", cls, (st.order || idx + 1) + ". " + st.title);
        db.type = "button";
        db.addEventListener("click", function() {
          stopTracePlayer();
          syncByConcept(st.conceptId || "", st.id);
          var prov = cloneProvWithLiveSlice(st.provenance);
          if (prov) ARTIFACT.state.activeProvenance = prov;
          renderAll();
          emitEvent("step_clicked", { stepId: st.id, order: st.order || idx + 1, title: st.title, conceptId: st.conceptId || "", provenance: prov });
        });
        railEl.appendChild(db);
      });
    }
    if (focusEl && steps[activeIdx]) {
      var cur = steps[activeIdx];
      focusEl.textContent = "";
      var fh = el("div", "step-head");
      var fhWrap = el("div", "sym-inline-tag");
      var fhDot = el("span", "sym-dot");
      fhDot.style.background = cur.colorHex || "#3b82f6";
      fhWrap.appendChild(fhDot);
      fhWrap.appendChild(el("strong", "", "Trace Step " + (cur.order || activeIdx + 1) + " of " + steps.length + " · " + cur.title + (cur.symbol ? " [" + cur.symbol + "]" : "")));
      fh.appendChild(fhWrap);
      if (cur.provenance && cur.provenance.sourceChunkId) fh.appendChild(el("span", "chunk-tag", cur.provenance.sourceChunkId));
      focusEl.appendChild(fh);
      var curParts = String(cur.detail || "").split(" || ");
      focusEl.appendChild(el("div", "list-item-meta", curParts[0] || ""));
      if (curParts.length > 1 && curParts[1]) {
        focusEl.appendChild(el("div", "adapt-note", curParts.slice(1).join(" · ")));
      }
      if (cur.formula) focusEl.appendChild(el("code", "formula", cur.formula));
    }
    if (stepsBtn) {
      stepsBtn.textContent = "Steps (" + steps.length + ")";
      stepsBtn.className = "tab-btn" + (activeTab === "steps" ? " active" : "");
      stepsBtn.setAttribute("aria-selected", String(activeTab === "steps"));
    }
    if (srcBtn) {
      srcBtn.textContent = "Source Refs (" + refs.length + ")";
      srcBtn.className = "tab-btn" + (activeTab === "sources" ? " active" : "");
      srcBtn.setAttribute("aria-selected", String(activeTab === "sources"));
    }
    if (stepsPane) {
      stepsPane.style.display = activeTab === "steps" ? "flex" : "none";
      stepsPane.textContent = "";
      steps.forEach(function(st, idx) {
        var row = el("button", "list-item step-card" + (st.id === activeStepId ? " active" : ""));
        row.type = "button";
        row.setAttribute("data-entity-type", "step");
        row.setAttribute("data-entity-id", st.id);
        if (st.provenance && st.provenance.sourceChunkId) {
          row.setAttribute("data-source-chunk", st.provenance.sourceChunkId);
        }
        var head = el("div", "step-head");
        var titleWrap = el("div", "sym-inline-tag");
        var stDot = el("span", "sym-dot");
        stDot.style.background = st.colorHex || "#3b82f6";
        titleWrap.appendChild(stDot);
        titleWrap.appendChild(el("strong", "", (st.order || idx + 1) + ". " + st.title + (st.symbol ? " [" + st.symbol + "]" : "")));
        head.appendChild(titleWrap);
        if (st.provenance && st.provenance.sourceChunkId) {
          head.appendChild(el("span", "chunk-tag", st.provenance.sourceChunkId));
        }
        row.appendChild(head);
        var stParts = String(st.detail || "").split(" || ");
        row.appendChild(el("div", "list-item-meta", stParts[0] || ""));
        if (stParts.length > 1 && stParts[1]) {
          row.appendChild(el("div", "adapt-note", stParts.slice(1).join(" · ")));
        }
        if (st.formula) row.appendChild(el("code", "formula", st.formula));
        row.addEventListener("click", function() {
          stopTracePlayer();
          syncByConcept(st.conceptId || "", st.id);
          var prov = cloneProvWithLiveSlice(st.provenance);
          if (prov) ARTIFACT.state.activeProvenance = prov;
          renderAll();
          emitEvent("step_clicked", { stepId: st.id, order: st.order || idx + 1, title: st.title, conceptId: st.conceptId || "", provenance: prov });
        });
        stepsPane.appendChild(row);
      });
    }
    if (srcPane) {
      srcPane.style.display = activeTab === "sources" ? "flex" : "none";
      srcPane.textContent = "";
      if (!refs.length) {
        srcPane.appendChild(el("div", "list-item-meta", "No source references attached."));
      } else {
        refs.forEach(function(r) {
          var row = el("div", "list-item");
          row.setAttribute("data-source-chunk", r.sourceChunkId || r.id);
          row.appendChild(el("strong", "", r.title));
          row.appendChild(el("div", "list-item-meta", r.excerpt));
          row.appendChild(el("div", "list-item-meta", (r.location ? r.location + " · " : "") + "chunk:" + (r.sourceChunkId || r.id)));
          srcPane.appendChild(row);
        });
      }
    }
  }

  function seriesLedgerColor(seriesId, fallbackMeta, fallbackHex) {
    var entry = findLedgerEntryForSeries(seriesId);
    if (entry && entry.colorHex) return entry.colorHex;
    if (fallbackMeta && fallbackMeta.color) return fallbackMeta.color;
    return fallbackHex;
  }

  function computeVizValues() {
    var p = (ARTIFACT.state && ARTIFACT.state.parameters) || {};
    var seriesMeta = Array.isArray(ARTIFACT.chartSeries) ? ARTIFACT.chartSeries : [];
    if (typeof p.markupPct === "number" || typeof p.discountPct === "number") {
      var r = Number(p.markupPct || 0);
      var d = Number(p.discountPct || 0);
      var afterRise = 100 * (1 + r / 100);
      var finalVal = afterRise * (1 - d / 100);
      var netPct = finalVal - 100;
      return {
        bars: [
          { id: "series-base", label: "B₀ Base", val: 100, color: seriesLedgerColor("series-base", seriesMeta[0], "#94a3b8"), meta: seriesMeta[0] },
          { id: "series-rise", label: "B₁ +" + r + "%", val: afterRise, color: seriesLedgerColor("series-rise", seriesMeta[1], "#14b8a6"), meta: seriesMeta[1] },
          { id: "series-drop", label: "B₂ −" + d + "%", val: finalVal, color: seriesLedgerColor("series-drop", seriesMeta[2], "#22c55e"), meta: seriesMeta[2] }
        ],
        maxVal: Math.max(120, afterRise, finalVal),
        caption: "Net result B₂: " + finalVal.toFixed(1) + " units (" + (netPct >= 0 ? "+" : "") + netPct.toFixed(2) + "% vs B₀ = 100) · Symbol colors locked to ledger"
      };
    }
    var tr = getTrace();
    var tDom = tr && tr.domain ? String(tr.domain) : "";
    if (tDom === "circular_seating") {
      var totSeats = Math.max(4, Number(p.seats || (tr.parameters && tr.parameters.seats) || 8));
      var snapsC = getTraceSnapshots();
      var placedC = Math.min(totSeats, snapsC.length);
      var inCnt = snapsC.filter(function(s) { return s && s.state && s.state.facing === "IN"; }).length;
      var outCnt = snapsC.filter(function(s) { return s && s.state && s.state.facing === "OUT"; }).length;
      return {
        bars: [
          { id: "series-base", label: "Seats (" + totSeats + ")", val: totSeats, color: findLedgerColorBySymbol("mod", "#94a3b8"), meta: seriesMeta[0] },
          { id: "series-rise", label: "Facing IN", val: inCnt, color: findLedgerColorBySymbol("IN", "#14b8a6"), meta: seriesMeta[1] },
          { id: "series-drop", label: "Facing OUT", val: outCnt, color: findLedgerColorBySymbol("OUT", "#f59e0b"), meta: seriesMeta[2] }
        ],
        maxVal: Math.max(totSeats, inCnt, outCnt, 1),
        caption: totSeats + "-seat ring · " + placedC + " traced steps (" + inCnt + " IN, " + outCnt + " OUT) · Colors locked to ledger"
      };
    }
    if (tDom === "floor_constraint") {
      var totF = Math.max(4, Number(p.totalFloors || (tr.parameters && tr.parameters.totalFloors) || 7));
      return {
        bars: [
          { id: "series-base", label: "Floors", val: totF, color: seriesLedgerColor("series-base", seriesMeta[0], "#94a3b8"), meta: seriesMeta[0] },
          { id: "series-rise", label: "Occupied", val: Math.max(1, totF - 1), color: seriesLedgerColor("series-rise", seriesMeta[1], "#14b8a6"), meta: seriesMeta[1] },
          { id: "series-drop", label: "Vacant", val: 1, color: seriesLedgerColor("series-drop", seriesMeta[2], "#f59e0b"), meta: seriesMeta[2] }
        ],
        maxVal: Math.max(totF, 1),
        caption: totF + "-floor building · " + (totF - 1) + " occupied + 1 vacant slot · Colors locked to ledger"
      };
    }
    if (tDom === "mixture_replacement") {
      var volM = Number((tr.parameters && tr.parameters.volume) || 80);
      var snapsM = getTraceSnapshots();
      var lastM = snapsM[snapsM.length - 1] && snapsM[snapsM.length - 1].state ? Number(snapsM[snapsM.length - 1].state.milkL || volM) : volM;
      var watM = Math.max(0, volM - lastM);
      return {
        bars: [
          { id: "series-base", label: "Vessel V", val: volM, color: findLedgerColorBySymbol("V", "#3b82f6"), meta: seriesMeta[0] },
          { id: "series-rise", label: "Milk left", val: lastM, color: findLedgerColorBySymbol("Mₙ", "#f59e0b"), meta: seriesMeta[1] },
          { id: "series-drop", label: "Water added", val: watM, color: seriesLedgerColor("series-drop", seriesMeta[2], "#0284c7"), meta: seriesMeta[2] }
        ],
        maxVal: Math.max(volM, 1),
        caption: "After " + (snapsM.length - 1) + " cycle(s): " + lastM.toFixed(2) + " L milk, " + watM.toFixed(2) + " L water"
      };
    }
    if (tDom === "dijkstra_shortest_path") {
      var snapsD = getTraceSnapshots();
      var finD = (snapsD[snapsD.length - 1] && snapsD[snapsD.length - 1].state) || {};
      return {
        bars: [
          { id: "series-base", label: "dist[B]", val: Number(finD.distB || 1), color: seriesLedgerColor("series-base", seriesMeta[0], "#14b8a6"), meta: seriesMeta[0] },
          { id: "series-rise", label: "dist[A]", val: Number(finD.distA || 3), color: seriesLedgerColor("series-rise", seriesMeta[1], "#f59e0b"), meta: seriesMeta[1] },
          { id: "series-drop", label: "dist[T]", val: Number(finD.distT || 4), color: seriesLedgerColor("series-drop", seriesMeta[2], "#3b82f6"), meta: seriesMeta[2] }
        ],
        maxVal: Math.max(6, Number(finD.distA || 3), Number(finD.distT || 4)),
        caption: "Shortest paths from S=0 (B→A=" + Number((tr.parameters && tr.parameters.edgeWeight) || 2) + ")"
      };
    }
    var keys = Object.keys(p);
    var k = keys.length ? Number(p[keys[0]] || 1) : 1;
    var b = keys.length > 1 ? Number(p[keys[1]] || 0) : 0;
    var base = 10;
    var out = base * k + b;
    return {
      bars: [
        { id: "series-base", label: "x₀ Input", val: base, color: seriesLedgerColor("series-base", seriesMeta[0], "#94a3b8"), meta: seriesMeta[0] },
        { id: "series-rise", label: "y₁ Scaled", val: Math.max(0, base * k), color: seriesLedgerColor("series-rise", seriesMeta[1], "#14b8a6"), meta: seriesMeta[1] },
        { id: "series-drop", label: "y Final", val: Math.max(0, out), color: seriesLedgerColor("series-drop", seriesMeta[2], "#22c55e"), meta: seriesMeta[2] }
      ],
      maxVal: Math.max(20, Math.abs(base * k), Math.abs(out)),
      caption: "Output y at x₀=10: " + out.toFixed(1) + " units (k=" + k + ", b=" + b + ") · Symbol colors locked to ledger"
    };
  }

  function renderViz() {
    var svg = document.getElementById("vizSvg");
    var cap = document.getElementById("vizCaption");
    var data = computeVizValues();
    var activeSeriesId = (ARTIFACT.state && ARTIFACT.state.selectedSeriesId) || "";
    var vo = ARTIFACT.visualOverrides || {};
    var chartH = Math.max(76, Number(vo.chartHeight || 76));
    var compact = Boolean(vo.compactLabels);
    var rowStep = Math.max(22, Math.floor((chartH - 12) / Math.max(1, data.bars.length)));
    svg.setAttribute("viewBox", "0 0 300 " + chartH);
    svg.setAttribute("height", String(chartH));
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var ns = "http://www.w3.org/2000/svg";
    data.bars.forEach(function(bar, idx) {
      var y = 8 + idx * rowStep;
      var w = Math.max(4, Math.min(168, (bar.val / data.maxVal) * 168));
      var g = document.createElementNS(ns, "g");
      g.setAttribute("class", "viz-series-btn" + (activeSeriesId === bar.id ? " active" : ""));
      g.setAttribute("role", "button");
      g.setAttribute("tabindex", "0");
      g.setAttribute("aria-label", "Inspect provenance for " + bar.label + " (" + bar.val.toFixed(1) + ")");
      g.setAttribute("data-entity-type", "series");
      g.setAttribute("data-entity-id", bar.id);
      if (bar.meta && bar.meta.provenance && bar.meta.provenance.sourceChunkId) {
        g.setAttribute("data-source-chunk", bar.meta.provenance.sourceChunkId);
      }

      var hit = document.createElementNS(ns, "rect");
      hit.setAttribute("x", "0");
      hit.setAttribute("y", String(y - 2));
      hit.setAttribute("width", "300");
      hit.setAttribute("height", String(Math.max(19, rowStep - 2)));
      hit.setAttribute("fill", "transparent");
      g.appendChild(hit);

      var barLabelText = String(bar.label || "");
      if (compact && barLabelText.length > 11) barLabelText = barLabelText.slice(0, 10) + "…";
      var lbl = document.createElementNS(ns, "text");
      lbl.setAttribute("x", "4");
      lbl.setAttribute("y", String(y + 11));
      lbl.setAttribute("fill", "#94a3b8");
      lbl.setAttribute("font-size", compact ? "9.5" : "10");
      lbl.textContent = barLabelText;
      g.appendChild(lbl);

      var rect = document.createElementNS(ns, "rect");
      rect.setAttribute("class", "bar-fill");
      rect.setAttribute("x", "88");
      rect.setAttribute("y", String(y + 1));
      rect.setAttribute("width", String(w.toFixed(1)));
      rect.setAttribute("height", "12");
      rect.setAttribute("rx", "3");
      rect.setAttribute("fill", bar.color);
      g.appendChild(rect);

      var valT = document.createElementNS(ns, "text");
      valT.setAttribute("x", String(Math.min(264, 94 + w).toFixed(1)));
      valT.setAttribute("y", String(y + 11));
      valT.setAttribute("fill", "#e2e8f0");
      valT.setAttribute("font-size", "10");
      valT.textContent = bar.val.toFixed(1);
      g.appendChild(valT);

      function selectBar() {
        ARTIFACT.state.selectedSeriesId = bar.id;
        var prov = bar.meta && bar.meta.provenance ? cloneProvWithLiveSlice(bar.meta.provenance, bar.id) : null;
        if (prov) ARTIFACT.state.activeProvenance = prov;
        renderViz();
        renderProvenancePanel(prov);
        emitEvent("series_clicked", { seriesId: bar.id, label: bar.label, value: Number(bar.val.toFixed(2)), provenance: prov });
      }
      g.addEventListener("click", selectBar);
      g.addEventListener("keydown", function(ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          selectBar();
        }
      });
      svg.appendChild(g);
    });
    cap.textContent = data.caption;
  }

  function renderParams() {
    var wrap = document.getElementById("paramWrap");
    wrap.textContent = "";
    ARTIFACT.parameters.forEach(function(param) {
      var cur = (ARTIFACT.state && ARTIFACT.state.parameters && typeof ARTIFACT.state.parameters[param.key] === "number")
        ? ARTIFACT.state.parameters[param.key]
        : param.value;
      var row = el("div", "param-row");
      var pEntry = findLedgerEntryForParam(param);
      var head = el("div", "param-head");
      if (pEntry) {
        var pWrap = el("span", "sym-inline-tag");
        var pDot = el("span", "sym-dot");
        pDot.style.background = pEntry.colorHex;
        pWrap.appendChild(pDot);
        pWrap.appendChild(el("span", "", param.label + " [" + pEntry.symbol + "]"));
        head.appendChild(pWrap);
      } else {
        head.appendChild(el("span", "", param.label));
      }
      var valSpan = el("span", "", String(cur) + (param.unit || ""));
      head.appendChild(valSpan);
      var input = document.createElement("input");
      input.type = "range";
      input.min = String(param.min);
      input.max = String(param.max);
      input.step = String(param.step);
      input.value = String(cur);
      input.setAttribute("aria-label", param.label);
      input.addEventListener("input", function() {
        var nextVal = Number(input.value);
        ARTIFACT.state.parameters[param.key] = nextVal;
        valSpan.textContent = String(nextVal) + (param.unit || "");
        renderViz();
        renderProvenancePanel();
      });
      input.addEventListener("change", function() {
        var nextVal = Number(input.value);
        ARTIFACT.state.parameters[param.key] = nextVal;
        renderProvenancePanel();
        emitEvent("parameter_changed", { key: param.key, value: nextVal, parameters: ARTIFACT.state.parameters, provenance: getActiveProvenance() });
      });
      row.appendChild(head);
      row.appendChild(input);
      wrap.appendChild(row);
    });
    renderViz();
  }

  function renderGlowsGrows(glows, grows) {
    var grid = document.getElementById("glowsGrowsGrid");
    var gl = document.getElementById("glowsList");
    var gr = document.getElementById("growsList");
    if (!grid || !gl || !gr) return;
    var gList = Array.isArray(glows) ? glows : [];
    var rList = Array.isArray(grows) ? grows : [];
    if (!gList.length && !rList.length) {
      grid.style.display = "none";
      return;
    }
    grid.style.display = "grid";
    gl.textContent = "";
    gr.textContent = "";
    gList.forEach(function(item) { gl.appendChild(el("li", "", item)); });
    rList.forEach(function(item) { gr.appendChild(el("li", "", item)); });
  }

  function renderQuestion() {
    var qs = getQuestions();
    var activeQ = getActiveQuestion();
    var qTabsEl = document.getElementById("qTabs");
    var qSyncNote = document.getElementById("qSyncNote");
    var promptEl = document.getElementById("qPrompt");
    var optsEl = document.getElementById("qOptions");
    var statsEl = document.getElementById("statsLine");
    var hintBox = document.getElementById("hintBox");
    var gradeBox = document.getElementById("gradeBox");
    var activeNodeId = (ARTIFACT.state && ARTIFACT.state.selectedNodeId) || "";
    var concepts = getConcepts();

    if (qTabsEl) {
      qTabsEl.textContent = "";
      if (qs.length > 1) {
        qs.forEach(function(q, idx) {
          var matched = q.conceptId && q.conceptId === activeNodeId;
          var tb = el("button", "tab-btn" + (idx === activeQIdx ? " active" : "") + (matched ? " q-tab-matched" : ""), "Q" + (idx + 1) + (matched ? " ●" : ""));
          tb.type = "button";
          tb.addEventListener("click", function() {
            activeQIdx = idx;
            questionStartedAt = Date.now();
            ARTIFACT.state.activeQuestionIndex = idx;
            selectedOptionId = "";
            if (q.conceptId) syncByConcept(q.conceptId);
            renderAll();
            reportHeight();
          });
          qTabsEl.appendChild(tb);
        });
      }
    }
    if (qSyncNote) {
      var qConcept = activeQ.conceptId ? concepts.find(function(c) { return c.id === activeQ.conceptId; }) : null;
      qSyncNote.textContent = qConcept
        ? "Linked concept: " + qConcept.label + (qConcept.id === activeNodeId ? " (matches active selection)" : "")
        : "";
    }

    promptEl.textContent = activeQ.prompt;
    optsEl.textContent = "";
    activeQ.options.forEach(function(opt) {
      var btn = el("button", "opt-btn" + (selectedOptionId === opt.id ? " selected" : ""), opt.id.toUpperCase() + ". " + opt.label);
      btn.type = "button";
      btn.addEventListener("click", function() {
        selectedOptionId = opt.id;
        renderQuestion();
      });
      optsEl.appendChild(btn);
    });

    var st = ARTIFACT.state || {};
    var mc = getMalleableControls();
    var hints = Array.isArray(activeQ.hints) ? activeQ.hints : [];
    var scaf = (st && st.scaffolding) || {};
    var attemptCount = Number(scaf.attemptCount !== undefined ? scaf.attemptCount : (st.attemptCount !== undefined ? st.attemptCount : (st.attempts || 0)));
    var scafTier = Number(scaf.hintTier !== undefined ? scaf.hintTier : (st.hintTier || 0));
    var scafStage = String(scaf.stage || (scafTier <= 0 ? "initial" : scafTier === 1 ? "socratic_question" : scafTier === 2 ? "structural_hint" : scafTier === 3 ? "faded_worked_example" : "full_reveal"));
    var misTag = String(scaf.misconceptionTag || st.misconceptionTag || "none");
    var misLabel = String(scaf.misconceptionLabel || (misTag === "none" ? "None recorded" : misTag));
    var atMaxReveal = scafTier >= 4 || scafStage === "full_reveal";
    var scaffoldNote = document.getElementById("qScaffoldNote");
    var hintBtn = document.getElementById("requestHintBtn");
    if (scaffoldNote) {
      if (mc.scaffoldLevel === "worked_example") {
        scaffoldNote.style.display = "block";
        scaffoldNote.textContent = scaf.answerWithheld === false
          ? ("Worked example verified: " + (activeQ.explanation || "All ledger steps confirmed."))
          : ("Worked example scaffold: inspect each ledger symbol (" + (scaf.activePrompt || "trace the intermediate step before evaluating the final ratio") + ") — answer stays withheld until solved or Tier 4.");
      } else if (mc.scaffoldLevel === "cold_recall") {
        scaffoldNote.style.display = "block";
        scaffoldNote.textContent = "Cold recall mode: commit an answer from memory before unlocking hints.";
      } else {
        scaffoldNote.style.display = "none";
      }
    }
    if (hintBtn) {
      hintBtn.disabled = atMaxReveal;
      hintBtn.textContent = atMaxReveal
        ? "Tier 4 · Solution Revealed"
        : (mc.scaffoldLevel === "cold_recall" ? "Unlock Socratic Hint" : "Request Hint");
    }
    var tierNames = [
      { key: "socratic_question", lbl: "1. Socratic" },
      { key: "structural_hint", lbl: "2. Structural" },
      { key: "faded_worked_example", lbl: "3. Faded Example" },
      { key: "full_reveal", lbl: "4. Full Reveal" }
    ];
    var railEl = document.getElementById("scaffoldTierRail");
    if (railEl) {
      railEl.textContent = "";
      tierNames.forEach(function(tn, idx) {
        var tierNum = idx + 1;
        var cls = "scaffold-tier-cell" + (scafStage === tn.key ? " active" : (scafTier > tierNum ? " done" : ""));
        railEl.appendChild(el("div", cls, tn.lbl));
      });
    }
    var scafStageLbl = document.getElementById("scaffoldStageLabel");
    if (scafStageLbl) {
      var stageText = scafStage === "initial" ? "Cold Probe" : (tierNames.find(function(x) { return x.key === scafStage; }) || {}).lbl || scafStage;
      scafStageLbl.textContent = stageText + (scaf.answerWithheld === false ? " · Solution revealed" : " · Answer withheld");
    }
    var scafMetaEl = document.getElementById("scaffoldStateMeta");
    if (scafMetaEl) {
      scafMetaEl.textContent = "Attempts: " + attemptCount + " · Hint Tier: " + scafTier + "/4 · Misconception: " + misLabel;
    }
    var scafBox = document.getElementById("scaffoldPromptBox");
    if (scafBox) {
      var promptTxt = scaf.activePrompt || "Explore the Symbol Ledger first, then click Request Hint for Tier 1 (Socratic question).";
      scafBox.className = "scaffold-prompt-box" + (scaf.answerWithheld === false ? " revealed" : "");
      scafBox.textContent = promptTxt;
    }
    statsEl.textContent = "Attempts: " + attemptCount + " · Streak: " + Number(st.streak || 0) + " · Tier: " + scafTier + "/4";

    if (scafTier > 0 && (scaf.activePrompt || hints.length)) {
      var hIdx = Math.min(Math.max(0, hints.length - 1), Math.max(0, scafTier - 1));
      var tierLabel = scafStage === "full_reveal" ? "Tier 4 (Full Reveal)" : ("Tier " + scafTier);
      hintBox.style.display = "block";
      hintBox.textContent = scaf.activePrompt ? (tierLabel + ": " + scaf.activePrompt) : ("Hint " + (hIdx + 1) + ": " + hints[hIdx]);
    } else {
      hintBox.style.display = "none";
    }

    if (st.lastFeedback) {
      gradeBox.style.display = "block";
      gradeBox.className = "feedback " + (st.lastAnswerCorrect ? "ok" : "err");
      gradeBox.textContent = st.lastFeedback;
    } else {
      gradeBox.style.display = "none";
    }
    renderGlowsGrows(st.lastGlows, st.lastGrows);
  }

  function renderJitCallouts() {
    var panel = document.getElementById("jitCalloutPanel");
    var listEl = document.getElementById("jitCalloutList");
    var metaEl = document.getElementById("jitCalloutMeta");
    if (!panel || !listEl) return;
    var items = Array.isArray(ARTIFACT.jitCallouts) ? ARTIFACT.jitCallouts : [];
    listEl.textContent = "";
    if (!items.length) {
      panel.classList.add("hidden");
      return;
    }
    panel.classList.remove("hidden");
    if (metaEl) metaEl.textContent = items.length + " active insight" + (items.length === 1 ? "" : "s") + " from prior slips";
    items.slice(0, 3).forEach(function(item) {
      var box = document.createElement("div");
      box.className = "jit-callout-item " + (item.severity === "high" ? "high" : (item.severity === "info" ? "info" : ""));
      var head = document.createElement("div");
      head.className = "jit-callout-head";
      head.textContent = String(item.headline || "Recall Checkpoint");
      var body = document.createElement("div");
      body.className = "jit-callout-body";
      body.textContent = String(item.socraticPrompt || "");
      box.appendChild(head);
      box.appendChild(body);
      listEl.appendChild(box);
    });
  }

  function renderContrastPanel() {
    var panel = document.getElementById("contrastPanel");
    var colsEl = document.getElementById("contrastCols");
    var tableEl = document.getElementById("contrastTable");
    if (!panel || !colsEl || !tableEl) return;
    var cs = ARTIFACT.contrastSpec;
    if (!cs || !cs.conceptA || !cs.conceptB) {
      panel.classList.add("hidden");
      return;
    }
    panel.classList.remove("hidden");
    var titleEl = document.getElementById("contrastTitle");
    var metaEl = document.getElementById("contrastMeta");
    var surfEl = document.getElementById("contrastSurface");
    var checkEl = document.getElementById("contrastCheck");
    if (titleEl) titleEl.textContent = "Side-by-Side Contrast: " + cs.conceptA.label + " vs. " + cs.conceptB.label;
    if (metaEl) {
      metaEl.textContent =
        "Interference " + Math.round(Number(cs.interferenceScore || 0) * 100) + "% · Semantic " +
        Math.round(Number(cs.semanticSimilarity || 0) * 100) + "% · Co-mistakes: " + Number(cs.coMistakeCount || 0);
    }
    if (surfEl) surfEl.textContent = String(cs.sharedSurface || "") + " — " + String(cs.keyDiscriminator || "");
    colsEl.textContent = "";
    [ { data: cs.conceptA, cls: "a", badge: "Missed / Target Concept A" }, { data: cs.conceptB, cls: "b", badge: "Confusable Sibling B" } ].forEach(function(side) {
      var col = document.createElement("div");
      col.className = "contrast-col " + side.cls;
      var k = document.createElement("div");
      k.className = "meta-line";
      k.textContent = side.badge;
      var h = document.createElement("div");
      h.className = "contrast-col-title";
      h.textContent = String(side.data.label || "");
      var rule = document.createElement("div");
      rule.textContent = String(side.data.coreRule || "");
      var fm = document.createElement("code");
      fm.className = "formula";
      fm.textContent = String(side.data.formula || "");
      var trap = document.createElement("div");
      trap.className = "meta-line";
      trap.textContent = "Trap: " + String(side.data.typicalTrap || "");
      col.appendChild(k);
      col.appendChild(h);
      col.appendChild(rule);
      col.appendChild(fm);
      col.appendChild(trap);
      colsEl.appendChild(col);
    });
    tableEl.textContent = "";
    var thead = document.createElement("thead");
    var hr = document.createElement("tr");
    ["Dimension", cs.conceptA.label, cs.conceptB.label, "Discriminator"].forEach(function(label) {
      var th = document.createElement("th");
      th.textContent = label;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    tableEl.appendChild(thead);
    var tbody = document.createElement("tbody");
    (Array.isArray(cs.comparisonRows) ? cs.comparisonRows : []).forEach(function(r) {
      var tr = document.createElement("tr");
      [r.dimension, r.conceptAValue, r.conceptBValue, r.discriminator].forEach(function(val) {
        var td = document.createElement("td");
        td.textContent = String(val || "");
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tableEl.appendChild(tbody);
    if (checkEl) checkEl.textContent = "Socratic Self-Check: " + String(cs.socraticCheck || "");
  }

  function renderAll() {
    renderHeader();
    renderViewTabs();
    renderSymbolLedger();
    renderJitCallouts();
    renderContrastPanel();
    renderSyncStrip();
    renderExplainer();
    renderNodes();
    renderStepsAndSources();
    renderSlides();
    renderParams();
    renderQuestion();
    renderProvenancePanel();
  }

  ["viewTabExplainer", "viewTabMap", "viewTabTimeline", "viewTabSlides", "viewTabQuiz"].forEach(function(tid) {
    var elTab = document.getElementById(tid);
    if (!elTab) return;
    elTab.addEventListener("click", function() {
      var nextView = elTab.getAttribute("data-view") || "map";
      stopTracePlayer();
      activeView = nextView;
      if (nextView === "quiz") questionStartedAt = Date.now();
      ARTIFACT.state.activeView = nextView;
      renderViewTabs();
      renderSyncStrip();
      reportHeight();
      emitEvent("view_changed", { view: nextView, selectedNodeId: ARTIFACT.state.selectedNodeId || "" });
    });
  });

  function emitMalleableUpdate(patch) {
    var cur = getMalleableControls();
    var next = Object.assign({}, cur, patch || {});
    ARTIFACT.malleableControls = next;
    renderMalleableStrip("Updating...");
    var reqId = emitEvent("malleable_controls_changed", next);
    if (reqId) {
      pendingMalleableById[reqId] = { prev: cur };
      lastPendingMalleableId = reqId;
    }
  }

  document.querySelectorAll("[data-mal-key]").forEach(function(btn) {
    btn.addEventListener("click", function() {
      var key = btn.getAttribute("data-mal-key");
      var val = btn.getAttribute("data-mal-val");
      if (!key || !val) return;
      var cur = getMalleableControls();
      if (cur[key] === val) return;
      var p = {};
      p[key] = val;
      emitMalleableUpdate(p);
    });
  });

  var malDomainSel = document.getElementById("malDomainSel");
  if (malDomainSel) {
    malDomainSel.addEventListener("change", function() {
      var val = malDomainSel.value;
      if (!val) return;
      var cur = getMalleableControls();
      if (cur.analogyDomain === val) return;
      emitMalleableUpdate({ analogyDomain: val });
    });
  }

  function syncTraceToStepIndex(idx) {
    var snaps = getTraceSnapshots();
    if (!snaps.length) return;
    tracePos = Math.max(0, Math.min(snaps.length - 1, idx));
    if (ARTIFACT.state) ARTIFACT.state.activeTraceStep = Math.round(tracePos);
  }
  function stepTimelineBy(delta) {
    var steps = getSteps();
    var snaps = getTraceSnapshots();
    if (!steps.length && !snaps.length) return;
    if (steps.length) {
      var curId = (ARTIFACT.state && ARTIFACT.state.selectedStepId) || steps[0].id;
      var idx = Math.max(0, steps.findIndex(function(s) { return s.id === curId; }));
      var nextIdx = (idx + delta + steps.length) % steps.length;
      var st = steps[nextIdx];
      syncByConcept(st.conceptId || "", st.id);
      syncTraceToStepIndex(nextIdx);
      var prov = cloneProvWithLiveSlice(st.provenance);
      if (prov) ARTIFACT.state.activeProvenance = prov;
      renderAll();
      emitEvent("step_clicked", { stepId: st.id, order: st.order || nextIdx + 1, title: st.title, conceptId: st.conceptId || "", provenance: prov });
    } else {
      var nextT = Math.max(0, Math.min(snaps.length - 1, Math.round(tracePos) + delta));
      syncTraceToStepIndex(nextT);
      renderTracePlayer();
      emitEvent("trace_scrubbed", { stepIndex: nextT, position: tracePos });
    }
  }
  document.getElementById("tlPrevBtn").addEventListener("click", function() { stopTracePlayer(); stepTimelineBy(-1); });
  document.getElementById("tlNextBtn").addEventListener("click", function() { stopTracePlayer(); stepTimelineBy(1); });
  document.getElementById("traceResetBtn").addEventListener("click", function() {
    stopTracePlayer();
    syncTraceToStepIndex(0);
    var steps = getSteps();
    if (steps[0]) syncByConcept(steps[0].conceptId || "", steps[0].id);
    renderAll();
    emitEvent("trace_scrubbed", { stepIndex: 0, position: 0 });
  });
  document.getElementById("traceSpeedSel").addEventListener("change", function(ev) {
    var val = Number(ev.target.value);
    if (isFinite(val) && val > 0) traceSpeed = val;
  });
  document.getElementById("traceScrubRange").addEventListener("input", function(ev) {
    stopTracePlayer();
    var snaps = getTraceSnapshots();
    if (!snaps.length) return;
    tracePos = Math.max(0, Math.min(snaps.length - 1, Number(ev.target.value)));
    var nearest = Math.round(tracePos);
    var snap = snaps[nearest];
    if (snap && snap.conceptId && snap.conceptId !== (ARTIFACT.state && ARTIFACT.state.selectedNodeId)) {
      syncByConcept(snap.conceptId);
      renderViewTabs();
      renderSyncStrip();
      renderNodes();
    }
    renderTracePlayer();
  });
  document.getElementById("traceScrubRange").addEventListener("change", function(ev) {
    var snaps = getTraceSnapshots();
    if (!snaps.length) return;
    var pos = Math.max(0, Math.min(snaps.length - 1, Number(ev.target.value)));
    var nearest = Math.round(pos);
    tracePos = pos;
    if (ARTIFACT.state) ARTIFACT.state.activeTraceStep = nearest;
    emitEvent("trace_scrubbed", { stepIndex: nearest, position: Number(pos.toFixed(2)) });
  });
  document.getElementById("tlPlayBtn").addEventListener("click", function() {
    var btn = document.getElementById("tlPlayBtn");
    if (traceRafId || playTimer) {
      stopTracePlayer();
      return;
    }
    var snaps = getTraceSnapshots();
    var maxIdx = Math.max(0, snaps.length - 1);
    if (snaps.length > 1) {
      if (tracePos >= maxIdx - 0.01) tracePos = 0;
      btn.textContent = "Pause";
      tracePlayLastTs = 0;
      var lastSyncedIdx = Math.round(tracePos);
      function tick(ts) {
        if (!tracePlayLastTs) tracePlayLastTs = ts;
        var dt = Math.min(0.1, (ts - tracePlayLastTs) / 1000);
        tracePlayLastTs = ts;
        tracePos = Math.min(maxIdx, tracePos + dt * 0.72 * traceSpeed);
        var nearest = Math.round(tracePos);
        if (nearest !== lastSyncedIdx) {
          lastSyncedIdx = nearest;
          var snap = snaps[nearest];
          if (ARTIFACT.state) ARTIFACT.state.activeTraceStep = nearest;
          if (snap && snap.conceptId) {
            syncByConcept(snap.conceptId);
            renderSyncStrip();
            renderNodes();
          }
        }
        renderTracePlayer();
        if (tracePos >= maxIdx) {
          stopTracePlayer();
          emitEvent("trace_scrubbed", { stepIndex: maxIdx, position: maxIdx });
          return;
        }
        traceRafId = requestAnimationFrame(tick);
      }
      traceRafId = requestAnimationFrame(tick);
      return;
    }
    btn.textContent = "Pause";
    playTimer = setInterval(function() {
      var steps = getSteps();
      var curId = (ARTIFACT.state && ARTIFACT.state.selectedStepId) || (steps[0] && steps[0].id);
      var idx = steps.findIndex(function(s) { return s.id === curId; });
      if (idx >= steps.length - 1) {
        stopTracePlayer();
        return;
      }
      stepTimelineBy(1);
    }, 1800);
  });

  document.getElementById("toggleNarrationBtn").addEventListener("click", function() {
    showNarration = !showNarration;
    renderSlides();
    reportHeight();
  });
  function moveSlideBy(delta) {
    var slides = getSlides();
    if (!slides.length) return;
    activeSlideIdx = Math.max(0, Math.min(slides.length - 1, activeSlideIdx + delta));
    var sl = slides[activeSlideIdx];
    syncByConcept(sl.conceptId);
    var c = getConcepts().find(function(x) { return x.id === sl.conceptId; });
    var prov = c && c.provenance ? cloneProvWithLiveSlice(c.provenance) : null;
    if (prov) ARTIFACT.state.activeProvenance = prov;
    renderAll();
    emitEvent("slide_changed", { slideIndex: activeSlideIdx, slideId: sl.id, conceptId: sl.conceptId, provenance: prov });
  }
  document.getElementById("slidePrevBtn").addEventListener("click", function() { moveSlideBy(-1); });
  document.getElementById("slideNextBtn").addEventListener("click", function() { moveSlideBy(1); });

  document.getElementById("tabStepsBtn").addEventListener("click", function() {
    activeTab = "steps";
    renderStepsAndSources();
    reportHeight();
  });
  document.getElementById("tabSourcesBtn").addEventListener("click", function() {
    activeTab = "sources";
    renderStepsAndSources();
    reportHeight();
  });

  document.getElementById("submitAnswerBtn").addEventListener("click", function() {
    var gradeBox = document.getElementById("gradeBox");
    if (!selectedOptionId) {
      gradeBox.style.display = "block";
      gradeBox.className = "feedback hint";
      gradeBox.textContent = "Select an option before submitting.";
      reportHeight();
      return;
    }
    var activeQ = getActiveQuestion();
    var responseTimeMs = Math.max(150, Date.now() - (questionStartedAt || Date.now()));
    var chosenOpt = (activeQ.options || []).find(function(o) { return o.id === selectedOptionId; });
    var confusedWith = "";
    if (chosenOpt && activeQ.correctOptionId && selectedOptionId !== activeQ.correctOptionId) {
      var optTxt = String(chosenOpt.label || "").toLowerCase();
      var sibs = getConcepts().filter(function(c) { return c.id !== (activeQ.conceptId || ""); });
      var bestScore = 0;
      sibs.forEach(function(c) {
        var tokens = (String(c.label || "") + " " + String(c.summary || "")).toLowerCase().split(/[^a-z0-9%]+/).filter(function(t) { return t.length >= 3; });
        var hits = tokens.reduce(function(acc, tok) { return acc + (optTxt.indexOf(tok) >= 0 ? 1 : 0); }, 0);
        if (hits > bestScore) { bestScore = hits; confusedWith = c.id; }
      });
    }
    emitEvent("answer_submitted", {
      questionId: activeQ.id,
      selectedOptionId: selectedOptionId,
      responseTimeMs: responseTimeMs,
      ...(confusedWith ? { confusedWith: confusedWith } : {}),
      provenance: cloneProvWithLiveSlice(activeQ.provenance)
    });
  });

  document.getElementById("requestHintBtn").addEventListener("click", function() {
    var activeQ = getActiveQuestion();
    var st = ARTIFACT.state || {};
    var curTier = Number(st.scaffolding && st.scaffolding.hintTier !== undefined ? st.scaffolding.hintTier : (st.hintTier || 0));
    var nextTier = Math.min(4, curTier + 1);
    emitEvent("request_hint", { questionId: activeQ.id, nextTier: nextTier, provenance: cloneProvWithLiveSlice(activeQ.provenance) });
  });

  window.addEventListener("message", function(ev) {
    if (!ev || ev.source !== window.parent) return;
    var msg = ev.data;
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
    if (msg.method === "ui/spec_patched" && msg.params && msg.params.artifact) {
      var patchMeta = msg.params._meta || {};
      if (NONCE && patchMeta.bridgeNonce !== NONCE) return;
      pendingMalleableById = {};
      lastPendingMalleableId = "";
      ARTIFACT = msg.params.artifact;
      activeView = (ARTIFACT.state && ARTIFACT.state.activeView) || activeView;
      activeSlideIdx = (ARTIFACT.state && Number(ARTIFACT.state.activeSlideIndex)) || 0;
      if (ARTIFACT.state && typeof ARTIFACT.state.activeQuestionIndex === "number" && ARTIFACT.state.activeQuestionIndex !== activeQIdx) {
        activeQIdx = ARTIFACT.state.activeQuestionIndex;
        selectedOptionId = "";
      }
      if (ARTIFACT.state && typeof ARTIFACT.state.activeTraceStep === "number" && !traceRafId) {
        tracePos = ARTIFACT.state.activeTraceStep;
      }
      renderAll();
      reportHeight();
      return;
    }
    if (msg.error && typeof msg.error === "object") {
      var errMeta = (msg.params && typeof msg.params === "object" && msg.params._meta) || msg._meta || msg.error._meta || {};
      var errNonce = errMeta && typeof errMeta.bridgeNonce === "string" ? errMeta.bridgeNonce : "";
      var hasMatchedPendingId = Boolean(msg.id && pendingMalleableById[msg.id]);
      if (NONCE) {
        if (errNonce ? errNonce !== NONCE : !hasMatchedPendingId) return;
      }
      var errReqId = hasMatchedPendingId ? msg.id : (errNonce === NONCE && !msg.id ? lastPendingMalleableId : "");
      var pendingMal = errReqId ? pendingMalleableById[errReqId] : null;
      if (pendingMal) {
        delete pendingMalleableById[errReqId];
        if (lastPendingMalleableId === errReqId) lastPendingMalleableId = "";
        ARTIFACT.malleableControls = pendingMal.prev;
        renderMalleableStrip(msg.error.code === -32003 ? "Cancelled by host" : "Update failed");
        reportHeight();
        return;
      }
      var gbErr = document.getElementById("gradeBox");
      if (gbErr && msg.error.message) {
        gbErr.style.display = "block";
        gbErr.className = "feedback err";
        gbErr.textContent = String(msg.error.message);
        reportHeight();
      }
      return;
    }
    var res = msg.result;
    if (!res || typeof res !== "object") return;
    if (msg.id && pendingMalleableById[msg.id]) {
      delete pendingMalleableById[msg.id];
      if (lastPendingMalleableId === msg.id) lastPendingMalleableId = "";
    }
    if (res.artifact) {
      ARTIFACT = res.artifact;
      if (res.artifact.state && res.artifact.state.activeView) activeView = res.artifact.state.activeView;
      if (res.artifact.state && typeof res.artifact.state.activeSlideIndex === "number") activeSlideIdx = res.artifact.state.activeSlideIndex;
      if (res.artifact.state && typeof res.artifact.state.activeQuestionIndex === "number" && res.artifact.state.activeQuestionIndex !== activeQIdx) {
        activeQIdx = res.artifact.state.activeQuestionIndex;
        selectedOptionId = "";
      }
      if (
        res.artifact.state &&
        typeof res.artifact.state.activeTraceStep === "number" &&
        !traceRafId &&
        res.eventType !== "trace_scrubbed" &&
        Math.round(tracePos) !== res.artifact.state.activeTraceStep
      ) {
        tracePos = res.artifact.state.activeTraceStep;
      }
      renderAll();
      reportHeight();
    } else if (res.state) {
      ARTIFACT.state = res.state;
      if (res.state.activeView) activeView = res.state.activeView;
      if (typeof res.state.activeSlideIndex === "number") activeSlideIdx = res.state.activeSlideIndex;
      if (typeof res.state.activeQuestionIndex === "number" && res.state.activeQuestionIndex !== activeQIdx) {
        activeQIdx = res.state.activeQuestionIndex;
        selectedOptionId = "";
      }
      if (
        typeof res.state.activeTraceStep === "number" &&
        !traceRafId &&
        res.eventType !== "trace_scrubbed" &&
        Math.round(tracePos) !== res.state.activeTraceStep
      ) {
        tracePos = res.state.activeTraceStep;
      }
      renderViewTabs();
      renderSymbolLedger();
      renderSyncStrip();
      renderExplainer();
      renderNodes();
      renderStepsAndSources();
      renderSlides();
      renderParams();
      renderQuestion();
      renderProvenancePanel(res.provenance || res.state.activeProvenance);
      reportHeight();
    }
    if (res.hint && typeof res.hint === "string") {
      var hb = document.getElementById("hintBox");
      hb.style.display = "block";
      hb.textContent = "Hint " + Number((ARTIFACT.state && ARTIFACT.state.hintTier) || 1) + ": " + res.hint;
      reportHeight();
    }
    if (res.grade && res.grade.feedback) {
      questionStartedAt = Date.now();
      var gb = document.getElementById("gradeBox");
      gb.style.display = "block";
      gb.className = "feedback " + (res.grade.correct ? "ok" : "err");
      gb.textContent = res.grade.feedback;
      renderGlowsGrows(res.grade.glows, res.grade.grows);
      reportHeight();
    }
  });

  renderAll();
  window.addEventListener("load", function() {
    reportHeight();
    if (typeof ResizeObserver === "function" && document.body) {
      new ResizeObserver(reportHeight).observe(document.body);
    }
  });
})();`;
//# sourceMappingURL=mcp-study-ui-runtime-js.js.map