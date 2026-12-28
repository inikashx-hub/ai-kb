import {
  type StudyArtifactSpec,
  cloneStudyArtifactSpec,
  hydrateStudyArtifactProvenance,
} from './mcp-study-schema.js';
import { checkSymbolLedgerConsistency } from './mcp-study-pedagogy.js';
import {
  DEFAULT_STUDY_RAV_VISUAL_OVERRIDES,
  sanitizeStudyRavVisualOverrides,
} from './mcp-study-rav.js';
import { buildDynamicArtifactCsp } from './mcp-study-security.js';
import { escapeHtmlSafe } from './mcp-study-ui-protocol.js';
import {
  minifyStudyInlineCss,
  minifyStudyInlineJs,
} from './mcp-study-ui-minify.js';
import { STUDY_ARTIFACT_STATIC_CSS } from './mcp-study-ui-styles.js';
import { STUDY_ARTIFACT_RUNTIME_JS } from './mcp-study-ui-runtime-js.js';

let cachedMinifiedStudyCss = '';
let cachedMinifiedStudyRuntimeJs = '';

export function renderStudyArtifactHtml(
  artifact: StudyArtifactSpec,
  {
    bridgeNonce = '',
    allowlistScriptOrigins = [],
    allowlistConnectOrigins = [],
  }: {
    bridgeNonce?: string;
    allowlistScriptOrigins?: ReadonlyArray<string>;
    allowlistConnectOrigins?: ReadonlyArray<string>;
  } = {}
): string {
  // Pedagogy-First Rendering Guard: ensure Symbol Ledger + Pedagogy Plan + color bindings exist BEFORE emitting SVG/HTML
  const plannedArtifact = hydrateStudyArtifactProvenance(cloneStudyArtifactSpec(artifact));
  const visualOverrides = sanitizeStudyRavVisualOverrides(
    plannedArtifact.visualOverrides,
    DEFAULT_STUDY_RAV_VISUAL_OVERRIDES
  );
  plannedArtifact.visualOverrides = visualOverrides;
  const consistency = checkSymbolLedgerConsistency({
    symbolLedger: plannedArtifact.symbolLedger,
    concepts: plannedArtifact.concepts,
    steps: plannedArtifact.steps,
    chartSeries: plannedArtifact.chartSeries,
  });
  const dynamicCsp = buildDynamicArtifactCsp({
    allowlistScriptOrigins,
    allowlistConnectOrigins,
  });
  const safeNonce = String(bridgeNonce || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const safeArtifactJson = JSON.stringify(plannedArtifact)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const title = escapeHtmlSafe(plannedArtifact.title);
  const cardPadPx = Math.round(12 * visualOverrides.paddingScale);

  const staticCss = cachedMinifiedStudyCss || (cachedMinifiedStudyCss = minifyStudyInlineCss(STUDY_ARTIFACT_STATIC_CSS));
  const htmlShell = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="${dynamicCsp.metaCsp.replace(/"/g, '&quot;')}" />
<title>${title}</title>
<style>:root{--card-pad:${cardPadPx}px}${staticCss}</style>
</head>
<body${visualOverrides.wrapTextCss ? ' class="rav-wrap"' : ''}>
<div class="shell" id="appRoot" data-pedagogy-planned="true" data-ledger-ok="${consistency.ok ? 'true' : 'false'}" data-rav-svg-h="${visualOverrides.svgHeight}" data-rav-wrap="${visualOverrides.wrapTextCss ? '1' : '0'}">
  <div class="head">
    <div>
      <h1 id="artTitle">${title}</h1>
      <div class="meta-line" id="artMeta">${escapeHtmlSafe(plannedArtifact.subject)} &middot; ${escapeHtmlSafe(plannedArtifact.topic)} &middot; ${escapeHtmlSafe(plannedArtifact.uri)}</div>
    </div>
    <div class="meta-line" id="artMime">text/html;profile=mcp-app &middot; v${Number(plannedArtifact.version || 1)}</div>
  </div>
  <div class="meta-line" id="artDesc">${escapeHtmlSafe(plannedArtifact.description)}</div>

  <div class="malleable-strip" id="malleableStrip" role="region" aria-label="Malleable prompting controls">
    <div class="malleable-group">
      <span class="malleable-label" id="malDepthLbl">Depth</span>
      <div class="malleable-seg" role="group" aria-labelledby="malDepthLbl" id="malDepthGroup">
        <button type="button" class="malleable-btn" data-mal-key="depth" data-mal-val="intuition" aria-pressed="false">Intuition</button>
        <button type="button" class="malleable-btn" data-mal-key="depth" data-mal-val="balanced" aria-pressed="true">Balanced</button>
        <button type="button" class="malleable-btn" data-mal-key="depth" data-mal-val="rigorous" aria-pressed="false">Rigorous</button>
      </div>
    </div>
    <div class="malleable-group">
      <span class="malleable-label" id="malAbsLbl">Abstraction</span>
      <div class="malleable-seg" role="group" aria-labelledby="malAbsLbl" id="malAbsGroup">
        <button type="button" class="malleable-btn" data-mal-key="abstraction" data-mal-val="analogy" aria-pressed="true">Analogy</button>
        <button type="button" class="malleable-btn" data-mal-key="abstraction" data-mal-val="balanced" aria-pressed="false">Balanced</button>
        <button type="button" class="malleable-btn" data-mal-key="abstraction" data-mal-val="formal" aria-pressed="false">Formal</button>
      </div>
    </div>
    <div class="malleable-group">
      <span class="malleable-label" id="malScafLbl">Scaffold</span>
      <div class="malleable-seg" role="group" aria-labelledby="malScafLbl" id="malScafGroup">
        <button type="button" class="malleable-btn" data-mal-key="scaffoldLevel" data-mal-val="worked_example" aria-pressed="false">Worked</button>
        <button type="button" class="malleable-btn" data-mal-key="scaffoldLevel" data-mal-val="hint_only" aria-pressed="true">Hint-Only</button>
        <button type="button" class="malleable-btn" data-mal-key="scaffoldLevel" data-mal-val="cold_recall" aria-pressed="false">Cold Recall</button>
      </div>
    </div>
    <div class="malleable-group">
      <label class="malleable-label" for="malDomainSel">Analogy Domain</label>
      <select class="malleable-select" id="malDomainSel" aria-label="Analogy domain">
        <option value="everyday">Everyday</option>
        <option value="finance">Finance</option>
        <option value="cooking">Cooking</option>
        <option value="sports">Sports</option>
        <option value="music">Music</option>
        <option value="software">Software</option>
      </select>
    </div>
    <span class="malleable-status" id="malStatus" role="status" aria-live="polite">v${Number(plannedArtifact.version || 1)}</span>
  </div>

  <div class="view-bar" role="tablist" aria-label="Synchronized study representations">
    <button type="button" class="view-tab" id="viewTabExplainer" data-view="explainer" role="tab" aria-selected="false">Immersive Explainer</button>
    <button type="button" class="view-tab active" id="viewTabMap" data-view="map" role="tab" aria-selected="true">Concept Map</button>
    <button type="button" class="view-tab" id="viewTabTimeline" data-view="timeline" role="tab" aria-selected="false">Step Timeline</button>
    <button type="button" class="view-tab" id="viewTabSlides" data-view="slides" role="tab" aria-selected="false">Summary Slides</button>
    <button type="button" class="view-tab" id="viewTabQuiz" data-view="quiz" role="tab" aria-selected="false">Formative Quiz</button>
  </div>

  <section class="ledger-panel" id="symbolLedgerPanel" aria-label="Pedagogy-first Symbol Ledger">
    <div class="ledger-head">
      <strong style="font-size:12px;">Symbol Ledger (Notation &amp; Color Contract)</strong>
      <span class="meta-line" id="ledgerMetaLine">Planned before render · ${consistency.coveragePct}% coverage</span>
    </div>
    <div class="ledger-grid" id="symbolLedgerGrid"></div>
  </section>

  <section class="jit-callout-bar hidden" id="jitCalloutPanel" role="region" aria-label="Just-in-time Socratic recall callouts">
    <div class="ledger-head">
      <strong style="font-size:12px;">Just-in-Time Recall Callouts (Irec Pattern)</strong>
      <span class="meta-line" id="jitCalloutMeta">Past mistake checkpoints</span>
    </div>
    <div id="jitCalloutList" class="list-stack"></div>
  </section>

  <section class="contrast-panel hidden" id="contrastPanel" role="region" aria-label="Side-by-side concept contrast">
    <div class="ledger-head">
      <strong style="font-size:12.5px;" id="contrastTitle">Side-by-Side Concept Contrast</strong>
      <span class="meta-line" id="contrastMeta"></span>
    </div>
    <div class="meta-line" id="contrastSurface"></div>
    <div class="contrast-cols" id="contrastCols"></div>
    <div style="overflow-x:auto;">
      <table class="contrast-table" id="contrastTable"></table>
    </div>
    <div class="contrast-check" id="contrastCheck"></div>
  </section>

  <div class="sync-strip" id="syncAnchorBar" aria-live="polite">
    <div>Synced across views: <strong id="syncConceptLabel"></strong></div>
    <div style="display:flex;flex-wrap:wrap;gap:5px;" id="syncBadges"></div>
  </div>

  <section class="panel view-pane hidden" id="viewExplainer" role="tabpanel" aria-labelledby="viewTabExplainer">
    <h2 class="panel-title">Immersive Explainer (analogies &amp; inline micro-checks &middot; click any passage to sync across views)</h2>
    <div class="list-stack" id="explainerList"></div>
  </section>

  <div class="view-pane" id="viewMap" role="tabpanel" aria-labelledby="viewTabMap">
    <div class="grid">
      <section class="panel" aria-label="Concept nodes">
        <h2 class="panel-title">Concept Map &amp; Knowledge Graph (click to emit node_clicked + provenance)</h2>
        <div class="kg-wrap">
          <svg id="conceptGraphSvg" viewBox="0 0 560 ${visualOverrides.svgHeight}" width="100%" height="${visualOverrides.svgHeight}" role="group" aria-label="Interactive concept knowledge graph"></svg>
        </div>
        <div class="node-grid" id="nodeGrid"></div>
        <div class="edge-row" id="edgeRow"></div>
        <div class="node-detail" id="nodeDetail"></div>
      </section>
      <section class="panel" aria-label="Interactive parameters">
        <h2 class="panel-title">Parameters &amp; Series (click a bar to emit series_clicked + provenance)</h2>
        <div id="paramWrap"></div>
        <div class="viz-wrap">
          <svg id="vizSvg" viewBox="0 0 300 ${visualOverrides.chartHeight}" width="100%" height="${visualOverrides.chartHeight}" role="group" aria-label="Parameter outcome comparison chart series"></svg>
          <div class="viz-caption" id="vizCaption"></div>
        </div>
      </section>
    </div>
  </div>

  <section class="panel view-pane hidden" id="viewTimeline" role="tabpanel" aria-labelledby="viewTabTimeline">
    <div class="step-head" style="margin-bottom:8px;">
      <h2 class="panel-title" style="margin:0;">Pre-Computed Execution Trace &amp; Step Timeline</h2>
      <div class="timeline-controls" style="margin:0;">
        <button type="button" class="btn" id="tlPrevBtn">Prev</button>
        <button type="button" class="btn btn-primary" id="tlPlayBtn">Play Trace</button>
        <button type="button" class="btn" id="tlNextBtn">Next</button>
        <button type="button" class="btn" id="traceResetBtn">Reset</button>
        <select id="traceSpeedSel" class="trace-speed" aria-label="Playback speed">
          <option value="0.5">0.5×</option>
          <option value="1" selected>1×</option>
          <option value="2">2×</option>
        </select>
      </div>
    </div>
    <div class="trace-card" id="traceCard" aria-label="Scrubbable execution trace player">
      <div class="trace-head">
        <div>
          <strong id="traceTitle" style="font-size:12.5px;">Execution Trace</strong>
          <span class="chunk-tag" id="traceDomainTag" style="margin-left:6px;"></span>
        </div>
        <span class="trace-badge" id="traceStepBadge">Step 1 / 1</span>
      </div>
      <div class="trace-scrubber-row">
        <label for="traceScrubRange" class="meta-line" style="white-space:nowrap;">Scrub</label>
        <input type="range" id="traceScrubRange" min="0" max="1" step="0.02" value="0" aria-label="Scrub pre-computed execution trace" />
      </div>
      <div class="trace-visual-stage" id="traceVisualStage" style="display:none;"></div>
      <div class="trace-bars" id="traceBars"></div>
      <div class="trace-state-grid" id="traceStateGrid"></div>
      <div class="trace-diff-row" id="traceDiffRow"></div>
      <div class="list-item-meta" id="traceAnnotation"></div>
      <code class="formula" id="traceFormula" style="display:none;"></code>
    </div>
    <div class="timeline-rail" id="timelineRail" role="group" aria-label="Timeline step selector"></div>
    <div class="tl-focus" id="timelineFocus"></div>
    <div class="subtabs" role="tablist">
      <button type="button" class="tab-btn active" id="tabStepsBtn" role="tab" aria-selected="true">Steps Walkthrough</button>
      <button type="button" class="tab-btn" id="tabSourcesBtn" role="tab" aria-selected="false">Source Refs</button>
    </div>
    <div id="stepsPane" class="list-stack"></div>
    <div id="sourcesPane" class="list-stack" style="display:none;"></div>
  </section>

  <section class="panel view-pane hidden" id="viewSlides" role="tabpanel" aria-labelledby="viewTabSlides">
    <div class="step-head" style="margin-bottom:8px;">
      <h2 class="panel-title" style="margin:0;">Summary Slides &amp; Narration Script</h2>
      <button type="button" class="btn" id="toggleNarrationBtn" aria-pressed="false">Show Narration Script</button>
    </div>
    <div class="q-tabs" id="slideDots"></div>
    <div class="slide-deck" id="slideCard"></div>
    <div class="narration-box" id="slideNarration" style="display:none;"></div>
    <div class="slide-nav">
      <button type="button" class="btn" id="slidePrevBtn">Prev Slide</button>
      <span class="meta-line" id="slideCounter"></span>
      <button type="button" class="btn btn-primary" id="slideNextBtn">Next Slide</button>
    </div>
  </section>

  <section class="panel view-pane hidden" id="viewQuiz" role="tabpanel" aria-labelledby="viewTabQuiz">
    <h2 class="panel-title">Formative Quiz &middot; Glows &amp; Grows &amp; Cognitive Scaffolding Ladder</h2>
    <div class="q-tabs" id="qTabs"></div>
    <div class="meta-line" id="qSyncNote" style="margin-bottom:6px;"></div>
    <div class="scaffold-ladder" id="scaffoldingLadder" aria-label="Symbolic cognitive scaffolding escalation">
      <div class="scaffold-head">
        <strong>Cognitive Scaffolding Escalation</strong>
        <span class="meta-line" id="scaffoldStageLabel">Cold Probe · Answer withheld</span>
      </div>
      <div class="scaffold-steps" id="scaffoldTierRail"></div>
      <div class="scaffold-meta-line" id="scaffoldStateMeta">Attempts: 0 · Hint Tier: 0/4 · Misconception: None recorded</div>
      <div class="scaffold-prompt-box" id="scaffoldPromptBox"></div>
    </div>
    <div class="scaffold-note" id="qScaffoldNote" style="display:none;"></div>
    <div id="qPrompt" style="font-weight:600;"></div>
    <div class="options" id="qOptions"></div>
    <div class="actions">
      <button type="button" class="btn btn-primary" id="submitAnswerBtn">Submit Answer</button>
      <button type="button" class="btn" id="requestHintBtn">Request Hint</button>
      <span class="stats-line" id="statsLine"></span>
    </div>
    <div id="hintBox" class="feedback hint" style="display:none;"></div>
    <div id="gradeBox" class="feedback" style="display:none;"></div>
    <div class="gg-grid" id="glowsGrowsGrid" style="display:none;">
      <div class="gg-card glows">
        <strong style="color:#86efac;">Glows (Strengths)</strong>
        <ul id="glowsList"></ul>
      </div>
      <div class="gg-card grows">
        <strong style="color:#fde68a;">Grows (Targeted Gaps)</strong>
        <ul id="growsList"></ul>
      </div>
    </div>
  </section>

  <section class="prov-panel" id="provenancePanel" aria-label="Embedded LLM-native provenance context">
    <div class="step-head">
      <strong>Embedded Provenance (LLM-Native MCP Context)</strong>
      <span class="chunk-tag" id="provChunkTag"></span>
    </div>
    <div class="meta-line" id="provTargetLine"></div>
    <div class="prov-grid">
      <div class="prov-kv">
        <div class="prov-k">Formula &amp; Derivation</div>
        <div class="prov-v prov-mono" id="provFormula"></div>
        <div class="list-item-meta" id="provDerivation"></div>
      </div>
      <div class="prov-kv">
        <div class="prov-k">Live Data Slice</div>
        <div class="prov-v prov-mono" id="provDataSlice"></div>
      </div>
    </div>
    <div class="prov-kv" style="margin-top:8px;">
      <div class="prov-k">Assumptions &amp; Source Excerpt</div>
      <ul class="prov-assumptions" id="provAssumptions"></ul>
      <div class="list-item-meta" id="provExcerpt" style="margin-top:4px;"></div>
    </div>
  </section>
</div>`.replace(/^\s+/gm, '');
  const safeHtmlShell = htmlShell.replace(/\u2028/g, '&#8232;').replace(/\u2029/g, '&#8233;');
  const staticRuntimeJs = cachedMinifiedStudyRuntimeJs || (cachedMinifiedStudyRuntimeJs = minifyStudyInlineJs(STUDY_ARTIFACT_RUNTIME_JS));
  return `${safeHtmlShell}\n<script>(function(){var NONCE=${JSON.stringify(safeNonce)};var ARTIFACT=${safeArtifactJson};\n${staticRuntimeJs}\n</script>\n</body>\n</html>`;
}
