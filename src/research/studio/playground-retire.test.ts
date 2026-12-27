import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authorizeChunkWrite,
  completeExecutionVersion,
  computeCachePrefixKey,
  createRetireState,
  failExecutionVersion,
  issueExecutionVersion,
  revokeBranchVersion,
  revokeStreamsOnRevision,
  summarizeRetireTelemetry,
} from './playground-retire';

test('computeCachePrefixKey stays stable on volatile prompt edits and changes on static prefix edits', () => {
  const k1 = computeCachePrefixKey({
    systemInstruction: 'Cite sources.',
    structuredOutput: false,
    jsonSchemaText: '',
    evidenceIds: ['distilled-all', 'sbi-po-oral-02'],
  });
  const k2 = computeCachePrefixKey({
    systemInstruction: '  Cite sources.  ',
    structuredOutput: false,
    jsonSchemaText: '{"ignored":true}',
    evidenceIds: ['distilled-all', 'sbi-po-oral-02'],
  });
  const k3 = computeCachePrefixKey({
    systemInstruction: 'Cite sources.',
    structuredOutput: false,
    jsonSchemaText: '',
    evidenceIds: ['sbi-po-oral-02', 'distilled-all'],
  });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.match(k1, /^pfx-[0-9a-f]{8}$/);
});

test('issueExecutionVersion assigns monotonic IDs, revokes prior stream, and tracks warm prefix inheritance', () => {
  const retire = createRetireState();
  const r1 = issueExecutionVersion(retire, 'A', 'pfx-11111111', 1000);
  assert.equal(r1.version.versionId, 1);
  assert.equal(r1.version.prefixWarm, false);
  assert.equal(r1.revokedPrior, null);

  // Supersede v1 mid-stream with identical static prefix -> v1 revoked, v2 inherits warm prefix!
  const r2 = issueExecutionVersion(retire, 'A', 'pfx-11111111', 1200);
  assert.equal(r2.version.versionId, 2);
  assert.equal(r2.version.prefixWarm, true);
  assert.equal(r2.revokedPrior?.versionId, 1);
  assert.equal(r2.revokedPrior?.status, 'revoked');
  assert.equal(retire.totalRevoked, 1);
  assert.equal(retire.inheritedPrefixHits, 1);

  // Stale chunk from v1 MUST be rejected and counted
  const drop = authorizeChunkWrite(retire, 'A', 1, 24, 1250);
  assert.equal(drop.allowed, false);
  assert.equal(retire.totalStaleDrops, 1);
  assert.equal(retire.history.find((v) => v.versionId === 1)?.staleDrops, 1);

  // Valid chunk from v2 is accepted and records TTFT
  const ok = authorizeChunkWrite(retire, 'A', 2, 18, 1340);
  assert.equal(ok.allowed, true);
  assert.equal(ok.isFirstToken, true);
  assert.equal(retire.activeByBranch.A?.firstTokenMs, 140);
});

test('revokeStreamsOnRevision preserves static prefix on prompt edits and invalidates on prefix edits', () => {
  const retire = createRetireState();
  issueExecutionVersion(retire, 'A', 'pfx-aaaa0000', 100);
  issueExecutionVersion(retire, 'B', 'pfx-aaaa0000', 100);

  // Volatile prompt edit: same prefixKey -> revokes streams, keeps prefix warm for successors
  const revokedPrompt = revokeStreamsOnRevision(retire, 'prompt_edited', 'pfx-aaaa0000', 200);
  assert.equal(revokedPrompt.length, 2);
  assert.equal(retire.lastValidPrefixByBranch.A, 'pfx-aaaa0000');

  const nextA = issueExecutionVersion(retire, 'A', 'pfx-aaaa0000', 250);
  assert.equal(nextA.version.prefixWarm, true);

  // Static prefix edit: different prefixKey -> revokes stream AND clears prefix warmth
  const revokedPfx = revokeStreamsOnRevision(retire, 'evidence_changed', 'pfx-bbbb1111', 300);
  assert.equal(revokedPfx.length, 1);
  assert.equal(retire.lastValidPrefixByBranch.A, '');
  const coldA = issueExecutionVersion(retire, 'A', 'pfx-bbbb1111', 350);
  assert.equal(coldA.version.prefixWarm, false);
});

test('completeExecutionVersion and failExecutionVersion ignore already-revoked streams', () => {
  const retire = createRetireState();
  issueExecutionVersion(retire, 'A', 'pfx-1', 1000);
  revokeBranchVersion(retire, 'A', 'manual_stop', { now: 1100 });

  assert.equal(completeExecutionVersion(retire, 'A', 1, 1200), false);
  assert.equal(failExecutionVersion(retire, 'A', 1, 'AbortError', 1200), false);
  assert.equal(retire.activeByBranch.A?.status, 'revoked');

  const v2 = issueExecutionVersion(retire, 'A', 'pfx-1', 1300).version;
  assert.equal(authorizeChunkWrite(retire, 'A', v2.versionId, 10, 1400).allowed, true);
  assert.equal(completeExecutionVersion(retire, 'A', v2.versionId, 1500), true);
  const summary = summarizeRetireTelemetry(retire);
  assert.equal(summary.activeStreams, 0);
  assert.equal(summary.totalRevoked, 1);
  assert.equal(summary.inheritedPrefixHits, 1);
  assert.equal(summary.medianTtftMs, 100);
});
