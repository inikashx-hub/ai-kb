import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { STUDY_ARTIFACT_RUNTIME_JS } from './mcp-study-ui-runtime-js.js';

test('STUDY_ARTIFACT_RUNTIME_JS parses cleanly as valid JavaScript', () => {
  assert.equal(typeof STUDY_ARTIFACT_RUNTIME_JS, 'string');
  assert.ok(STUDY_ARTIFACT_RUNTIME_JS.length > 10_000);
  const wrapped = `(function() {\nvar ARTIFACT = {}, NONCE = "n";\n${STUDY_ARTIFACT_RUNTIME_JS}`;
  assert.doesNotThrow(() => new vm.Script(wrapped, { filename: 'mcp-study-ui-runtime.js' }));
});

test('STUDY_ARTIFACT_RUNTIME_JS exposes MCP UI bridge hooks and avoids dynamic code execution', () => {
  assert.match(STUDY_ARTIFACT_RUNTIME_JS, /window\.__MCP_UI_BRIDGE__/);
  assert.match(STUDY_ARTIFACT_RUNTIME_JS, /emitEvent/);
  assert.match(STUDY_ARTIFACT_RUNTIME_JS, /reportHeight/);
  assert.match(STUDY_ARTIFACT_RUNTIME_JS, /"ui\/event"/);
  assert.match(STUDY_ARTIFACT_RUNTIME_JS, /"ui\/resize"/);
  assert.match(STUDY_ARTIFACT_RUNTIME_JS, /bridgeNonce:\s*NONCE/);
  assert.doesNotMatch(STUDY_ARTIFACT_RUNTIME_JS, /\beval\s*\(/);
  assert.doesNotMatch(STUDY_ARTIFACT_RUNTIME_JS, /\bnew\s+Function\s*\(/);
});

test('Phase 14 TRL-2 P2: STUDY_ARTIFACT_RUNTIME_JS msg.error branch enforces bridgeNonce verification', () => {
  const errIdx = STUDY_ARTIFACT_RUNTIME_JS.indexOf('if (msg.error && typeof msg.error');
  assert.ok(errIdx > -1);
  const errSlice = STUDY_ARTIFACT_RUNTIME_JS.slice(errIdx, errIdx + 600);
  assert.match(errSlice, /bridgeNonce/);
  assert.match(errSlice, /pendingMalleableById/);
});

