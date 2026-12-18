import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_MCP_WEB_SURFACES,
  MCP_APP_HTML_MIME,
  MCP_APP_JSON_MIME,
  applyDeclarativeUiAction,
  buildDeclarativeSurfaceWidgetHtml,
  canRenderMcpAppsUi,
  compileMcpWebSurfaceTools,
  isMcpAppsUiContent,
  isMcpAppsUiMime,
  isMcpUiResourceUri,
  renderMcpUiResourceToSrcdoc,
} from './mcp-apps-ui.js';
import {
  ARTIFACT_SANDBOX_CSP,
  validateArtifactBridgeMessage,
} from '../studio/project/context-artifacts.js';

describe('MCP-Web Declarative State/Actions & Sandboxed MCP Apps UI (Step 3)', () => {
  it('detects ui:// URIs, MCP-App MIME types, and HTML/JSON resource content', () => {
    assert.equal(isMcpUiResourceUri('ui://ai-kb/study-radar'), true);
    assert.equal(isMcpUiResourceUri('study://weak-radar'), false);
    assert.equal(isMcpAppsUiMime(MCP_APP_HTML_MIME), true);
    assert.equal(isMcpAppsUiMime(MCP_APP_JSON_MIME), true);
    assert.equal(isMcpAppsUiMime('text/plain'), false);

    assert.equal(isMcpAppsUiContent({ uri: 'ui://partner/board', text: '{}' }), true);
    assert.equal(
      isMcpAppsUiContent({ contents: [{ uri: 'https://x.test/view', mimeType: MCP_APP_HTML_MIME, text: '<div>hi</div>' }] }),
      true
    );
    assert.equal(
      isMcpAppsUiContent({ contents: [{ uri: 'study://weak-radar', mimeType: 'text/markdown', text: '# Notes' }] }),
      false
    );
  });

  it('compiles small declarative schemas in full mode and falls back to compact_index for large specs', () => {
    const full = compileMcpWebSurfaceTools(DEFAULT_MCP_WEB_SURFACES, {
      compactThresholdBytes: 12000,
      maxFullTools: 20,
    });
    assert.equal(full.mode, 'full');
    assert.ok(full.tools.some(t => t.name === 'ui_get_study_radar_state'));
    assert.ok(full.tools.some(t => t.name === 'ui_study_radar_set_focus'));
    assert.equal(full.surfaceIndex.length, DEFAULT_MCP_WEB_SURFACES.length);

    // Force compact index via small byte threshold
    const compactByThreshold = compileMcpWebSurfaceTools(DEFAULT_MCP_WEB_SURFACES, {
      compactThresholdBytes: 600,
      maxFullTools: 20,
    });
    assert.equal(compactByThreshold.mode, 'compact_index');
    assert.deepEqual(
      compactByThreshold.tools.map(t => t.name),
      ['ui_describe_surface', 'ui_get_surface_state', 'ui_dispatch_action']
    );
    assert.ok(compactByThreshold.compactIndexBytes < compactByThreshold.fullSchemaBytes);

    // Force compact index via tool-count budget or explicit flag
    const compactByCount = compileMcpWebSurfaceTools(DEFAULT_MCP_WEB_SURFACES, {
      compactThresholdBytes: 50_000,
      maxFullTools: 4,
    });
    assert.equal(compactByCount.mode, 'compact_index');

    const compactExplicit = compileMcpWebSurfaceTools(DEFAULT_MCP_WEB_SURFACES, {
      forceCompactIndex: true,
    });
    assert.equal(compactExplicit.mode, 'compact_index');
  });

  it('validates and applies declarative UI actions cleanly', () => {
    const radar = DEFAULT_MCP_WEB_SURFACES[0];
    const okFocus = applyDeclarativeUiAction(radar, 'set_focus', {
      focusSubject: 'Reasoning',
      targetAccuracyPct: 120,
    });
    assert.equal(okFocus.ok, true);
    assert.equal(okFocus.state.focusSubject, 'Reasoning');
    assert.equal(okFocus.state.targetAccuracyPct, 100);
    assert.deepEqual(okFocus.changedKeys.sort(), ['focusSubject', 'targetAccuracyPct']);

    const okNote = applyDeclarativeUiAction(
      radar,
      'add_focus_note',
      { topic: 'Syllogism', note: 'Draw Venn diagrams first' },
      okFocus.state
    );
    assert.equal(okNote.ok, true);
    assert.equal(okNote.state.pinnedTopics[0], 'Syllogism');
    assert.equal(okNote.state.lastNote, 'Draw Venn diagrams first');

    const badEnum = applyDeclarativeUiAction(radar, 'toggle_filter', { activeFilter: 'invalid_mode' });
    assert.equal(badEnum.ok, false);
    assert.match(String(badEnum.error), /must be one of/);

    const missingReq = applyDeclarativeUiAction(radar, 'set_focus', {});
    assert.equal(missingReq.ok, false);
    assert.match(String(missingReq.error), /requires "focusSubject"/);

    const unknownAction = applyDeclarativeUiAction(radar, 'delete_everything', {});
    assert.equal(unknownAction.ok, false);
  });

  it('enforces AttestMCP governance on external connectors while permitting ui://ai-kb/* local surfaces', () => {
    const localCheck = canRenderMcpAppsUi({ driftDetected: true }, 'ui://ai-kb/study-radar');
    assert.equal(localCheck.allowed, true);
    assert.equal(localCheck.code, 'LOCAL_DECLARATIVE_UI');

    const unattested = canRenderMcpAppsUi(
      { id: 'ext-1', builtIn: false, attestedDigest: '', driftDetected: false, protocolProfile: { extensions: { mcpAppsOptIn: true } } },
      'ui://partner/card'
    );
    assert.equal(unattested.allowed, false);
    assert.equal(unattested.code, 'UNATTESTED');

    const drifted = canRenderMcpAppsUi(
      { id: 'ext-1', builtIn: false, attestedDigest: 'sha256:abc', driftDetected: true, protocolProfile: { extensions: { mcpAppsOptIn: true } } },
      'ui://partner/card'
    );
    assert.equal(drifted.allowed, false);
    assert.equal(drifted.code, 'MSTI_DRIFT');

    const noOptIn = canRenderMcpAppsUi(
      { id: 'ext-1', builtIn: false, attestedDigest: 'sha256:abc', driftDetected: false, protocolProfile: { extensions: { mcpAppsOptIn: false } } },
      'ui://partner/card'
    );
    assert.equal(noOptIn.allowed, false);
    assert.equal(noOptIn.code, 'OPT_IN_REQUIRED');

    const allowed = canRenderMcpAppsUi(
      { id: 'ext-1', builtIn: false, attestedDigest: 'sha256:abc', driftDetected: false, protocolProfile: { extensions: { mcpAppsOptIn: true } } },
      'ui://partner/card'
    );
    assert.equal(allowed.allowed, true);
    assert.equal(allowed.code, 'ATTESTED_OPT_IN');
  });

  it('renders declarative specs, HTML ui:// views, and text resources into strict CSP srcdoc', () => {
    const surf = DEFAULT_MCP_WEB_SURFACES[0];
    const htmlFrag = buildDeclarativeSurfaceWidgetHtml(surf, { focusSubject: 'English' });
    assert.match(htmlFrag, /English/);
    assert.match(htmlFrag, /window\.__MCP_APP__/);

    const renderedSurf = renderMcpUiResourceToSrcdoc(surf, {
      bridgeNonce: 'nonce_step3_abc',
      initialState: { focusSubject: 'Banking GA' },
    });
    assert.equal(renderedSurf.ok, true);
    assert.equal(renderedSurf.kind, 'declarative_surface');
    assert.equal(renderedSurf.csp, ARTIFACT_SANDBOX_CSP);
    assert.match(renderedSurf.srcdoc, /Content-Security-Policy/);
    assert.match(renderedSurf.srcdoc, /nonce_step3_abc/);
    assert.match(renderedSurf.srcdoc, /Banking GA/);

    const renderedHtml = renderMcpUiResourceToSrcdoc(
      {
        contents: [
          {
            uri: 'ui://partner/widget',
            mimeType: MCP_APP_HTML_MIME,
            text: '<div id="w">Hello Widget</div>',
          },
        ],
      },
      { bridgeNonce: 'nonce_html_1' }
    );
    assert.equal(renderedHtml.kind, 'html_mcp_app');
    assert.match(renderedHtml.srcdoc, /Hello Widget/);
    assert.match(renderedHtml.srcdoc, /__MCP_APP__/);

    const renderedText = renderMcpUiResourceToSrcdoc(
      { contents: [{ uri: 'study://weak-radar', mimeType: 'text/plain', text: '<script>alert(1)</script>' }] },
      { bridgeNonce: 'nonce_txt_1' }
    );
    assert.equal(renderedText.kind, 'text_preview');
    assert.ok(!renderedText.srcdoc.includes('<pre><script>alert(1)</script>'));
    assert.match(renderedText.srcdoc, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  });

  it('validates mcp_ui_action postMessage bridge payloads with nonce and bounds', () => {
    const valid = validateArtifactBridgeMessage(
      {
        __aikbBridge: true,
        nonce: 'n_12345',
        action: 'mcp_ui_action',
        payload: {
          surfaceId: 'study-radar',
          actionName: 'set_focus',
          args: { focusSubject: 'Quant', targetAccuracyPct: 90 },
        },
      },
      'n_12345'
    );
    assert.equal(valid.ok, true);
    assert.equal(valid.action, 'mcp_ui_action');
    assert.deepEqual(valid.payload, {
      surfaceId: 'study-radar',
      actionName: 'set_focus',
      args: { focusSubject: 'Quant', targetAccuracyPct: 90 },
    });

    const wrongNonce = validateArtifactBridgeMessage(
      {
        __aikbBridge: true,
        nonce: 'wrong',
        action: 'mcp_ui_action',
        payload: { surfaceId: 'study-radar', actionName: 'set_focus', args: {} },
      },
      'n_12345'
    );
    assert.equal(wrongNonce.ok, false);

    const hugeArgs = validateArtifactBridgeMessage(
      {
        __aikbBridge: true,
        nonce: 'n_12345',
        action: 'mcp_ui_action',
        payload: {
          surfaceId: 'study-radar',
          actionName: 'set_focus',
          args: { blob: 'x'.repeat(20_000) },
        },
      },
      'n_12345'
    );
    assert.equal(hugeArgs.ok, false);
  });
});
