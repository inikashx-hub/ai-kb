import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MENTOR_FALLBACK,
  cleanMentorProfileInstructions,
  pickPreservedSourceSignals,
  mergeExternalAndSliceConflicts,
  normalizeArtifactType,
  normalizeArtifactKey,
  parseArtifactsFromResponse,
  mergeProjectMemory,
  parseTrackTagFields,
  validateArtifactBridgeMessage,
  buildSandboxedArtifactSrcdoc,
  ARTIFACT_SANDBOX_CSP,
} from './context-artifacts.js';

test('cleanMentorProfileInstructions strips comments and falls back when empty', () => {
  assert.equal(cleanMentorProfileInstructions('   <!-- hidden -->  '), DEFAULT_MENTOR_FALLBACK);
  assert.equal(
    cleanMentorProfileInstructions('markdown\n# Custom Mentor\n<!-- note -->\nKeep it concise.'),
    '# Custom Mentor\n\nKeep it concise.'
  );
});

test('pickPreservedSourceSignals normalizes casing and caps array lengths', () => {
  const out = pickPreservedSourceSignals({
    subject: ' Quant ',
    topic_key: 'ratio-di',
    granularity: 'l2',
    outcome: 'trap',
    hits: Array.from({ length: 12 }, (_, i) => `h${i}`),
    hooks: ['a', '', 'b', 'c', 'd', 'e', 'f', 'g'],
  });
  assert.equal(out.subject, 'Quant');
  assert.equal(out.topicKey, 'ratio-di');
  assert.equal(out.granularity, 'L2');
  assert.equal(out.outcome, 'TRAP');
  assert.equal(out.hits.length, 8);
  assert.equal(out.hooks.length, 5);
});

test('mergeExternalAndSliceConflicts deduplicates overlapping claims and enriches citeKeys', () => {
  const merged = mergeExternalAndSliceConflicts(
    [
      {
        unit: '%',
        topicLabel: 'Repo Rate',
        claims: [{ normVal: '6.5' }, { normVal: '6.25' }],
      },
    ],
    [
      {
        unit: '%',
        topicLabel: 'Repo Rate',
        claims: [{ normVal: '6.25' }, { normVal: '6.5' }],
      },
      {
        unit: 'bps',
        topicLabel: 'CRR Cut',
        claims: [{ docId: 'doc-1', valueText: '50' }],
      },
    ],
    [{ id: 'doc-1', title: 'RBI Update', citeKey: 'S1' }],
    4
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[1].claims[0].citeKey, 'S1');
});

test('normalizeArtifactType and normalizeArtifactKey canonicalize aliases and slugs', () => {
  assert.equal(normalizeArtifactType('py'), 'python');
  assert.equal(normalizeArtifactType('deck'), 'slides');
  assert.equal(normalizeArtifactType('csv'), 'sheet');
  assert.equal(normalizeArtifactType('', '<!DOCTYPE html><html></html>'), 'html');
  assert.equal(normalizeArtifactType('', '| a | b |\n|---|---|'), 'table');
  assert.equal(normalizeArtifactType('', 'plain notes'), 'markdown');
  assert.equal(normalizeArtifactKey('', 'SBI PO: Ratio & DI!'), 'sbi-po-ratio-di');
});

test('parseArtifactsFromResponse extracts closed, fenced, and streaming pending artifacts', () => {
  const md = [
    'Intro text.',
    '<kb-artifact title="DI Cheat Sheet" type="markdown" key="di-sheet" version="2">Formula body</kb-artifact>',
    '```artifact type="python" title="Solver"\nprint(42)\n```',
    '<artifact title="In Progress" type="html"><div>partial',
  ].join('\n\n');
  const parsed = parseArtifactsFromResponse(md, 't1');
  assert.equal(parsed.artifacts.length, 2);
  assert.equal(parsed.artifacts[0].id, 't1-1');
  assert.equal(parsed.artifacts[0].artifactKey, 'di-sheet');
  assert.equal(parsed.artifacts[0].version, 2);
  assert.equal(parsed.artifacts[1].type, 'python');
  assert.match(parsed.cleanText, /\[\[ARTIFACT:t1-1\|DI Cheat Sheet\|markdown\]\]/);
  assert.match(parsed.cleanText, /\[\[ARTIFACT:t1-2\|Solver\|python\]\]/);
  assert.equal(parsed.pendingArtifact?.title, 'In Progress');
  assert.equal(parsed.pendingArtifact?.type, 'html');
});

test('mergeProjectMemory deduplicates bullet notes and drops trivial entries', () => {
  const out = mergeProjectMemory('- Watch denominator in Ratio DI', [
    'watch denominator in ratio di',
    'hi',
    'Practice approximation before exact division',
  ]);
  assert.equal(
    out,
    '- Watch denominator in Ratio DI\n- Practice approximation before exact division'
  );
});

test('parseTrackTagFields extracts structured mentor fields with defaults', () => {
  const fields = parseTrackTagFields(
    '[TRACK | Subject: Quant | Topic: Boats | Error: Time-Trap | Action: Drill 10 sets]'
  );
  assert.equal(fields.subject, 'Quant');
  assert.equal(fields.topic, 'Boats');
  assert.equal(fields.platform, 'Tutor');
  assert.equal(fields.error, 'Time-Trap');
  assert.equal(fields.action, 'Drill 10 sets');
});

test('validateArtifactBridgeMessage enforces marker, nonce, action limits, and sanitization', () => {
  assert.equal(validateArtifactBridgeMessage(null, 'n1').ok, false);
  assert.equal(validateArtifactBridgeMessage({ action: 'resize' }, 'n1').ok, false);
  assert.equal(
    validateArtifactBridgeMessage({ __aikbBridge: true, nonce: 'wrong', action: 'resize' }, 'n1').ok,
    false
  );

  const resize = validateArtifactBridgeMessage(
    { __aikbBridge: true, nonce: 'n1', action: 'resize', payload: { height: 5000 } },
    'n1'
  );
  assert.equal(resize.ok, true);
  assert.equal(resize.payload?.height, 1600);

  const track = validateArtifactBridgeMessage(
    {
      __aikbBridge: true,
      nonce: 'n1',
      action: 'emit_track',
      payload: { subject: 'Quant|bad', topic: 'DI<x>', error: 'Calc', action: 'Revise' },
    },
    'n1'
  );
  assert.equal(track.ok, true);
  assert.match(track.payload?.tag || '', /^\[TRACK \| Subject: Quant bad \| Topic: DI x/);

  const mem = validateArtifactBridgeMessage(
    { __aikbBridge: true, nonce: 'n1', action: 'emit_memory', payload: { note: '<b>hi</b>' } },
    'n1'
  );
  assert.equal(mem.ok, false);

  const bigState = validateArtifactBridgeMessage(
    { __aikbBridge: true, nonce: 'n1', action: 'save_state', payload: { state: 'x'.repeat(25_000) } },
    'n1'
  );
  assert.equal(bigState.ok, false);

  const mcpAction = validateArtifactBridgeMessage(
    {
      __aikbBridge: true,
      nonce: 'n1',
      action: 'mcp_ui_action',
      payload: { surfaceId: 'surf-1!', actionName: 'select_tab', args: { tab: 'quiz' } },
    },
    'n1'
  );
  assert.equal(mcpAction.ok, true);
  assert.equal(mcpAction.payload?.surfaceId, 'surf-1');
  assert.equal(mcpAction.payload?.actionName, 'select_tab');
});

test('buildSandboxedArtifactSrcdoc injects CSP, nonce bridge, and wraps fragments', () => {
  const html = buildSandboxedArtifactSrcdoc('<div>Hello Quiz</div>', { bridgeNonce: 'abc123' });
  assert.ok(html.includes(ARTIFACT_SANDBOX_CSP));
  assert.ok(html.includes('abc123'));
  assert.ok(html.includes('<div>Hello Quiz</div>'));
});
