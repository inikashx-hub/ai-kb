import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeAssayContentDigest,
  computeAssayManifestHash,
  createEmptyAssayLedger,
  evaluateAssayEvidenceDecay,
  formatAssayEvidencePromptBlock,
  getAssayVerificationStatus,
  normalizeAssayLedger,
  recordAssayEvidence,
} from './assay-evidence.js';

test('Assay content digests and manifest hashes are deterministic and order-independent', () => {
  const d1 = computeAssayContentDigest('export const x = 1;\n');
  const d2 = computeAssayContentDigest('export const x = 1;\n');
  const d3 = computeAssayContentDigest('export const x = 2;\n');

  assert.equal(d1, d2);
  assert.notEqual(d1, d3);
  assert.equal(d1.length, 32);

  const mA = computeAssayManifestHash({
    'src/b.ts': 'hash_b',
    'src/a.ts': 'hash_a',
  });
  const mB = computeAssayManifestHash({
    'src/a.ts': 'hash_a',
    'src/b.ts': 'hash_b',
  });
  const mC = computeAssayManifestHash({
    'src/a.ts': 'hash_a_modified',
    'src/b.ts': 'hash_b',
  });

  assert.equal(mA, mB);
  assert.notEqual(mA, mC);
});

test('Assay preserves fresh evidence across unrelated edits and epoch bumps, and decays only when bound files change or disappear', () => {
  let ledger = createEmptyAssayLedger();
  const hAuth = computeAssayContentDigest('auth v1');
  const hUtil = computeAssayContentDigest('util v1');

  const recorded = recordAssayEvidence(ledger, {
    kind: 'tests',
    command: 'npm test auth',
    passed: true,
    summary: '3 passed',
    fileHashes: {
      'src/auth.ts': hAuth,
      'src/util.ts': hUtil,
    },
    worktreeEpoch: 1,
    nowIso: '2026-12-19T10:00:00.000Z',
  });
  ledger = recorded.ledger;

  // Unrelated file change + epoch bump must NOT decay bound evidence
  const unrelatedReport = evaluateAssayEvidenceDecay(
    ledger,
    {
      'src/auth.ts': hAuth,
      'src/util.ts': hUtil,
      'README.md': computeAssayContentDigest('updated readme'),
    },
    { currentWorktreeEpoch: 4, nowIso: '2026-12-19T10:01:00.000Z' }
  );
  assert.equal(unrelatedReport.newlyDecayedIds.length, 0);
  assert.equal(unrelatedReport.freshRecords.length, 1);
  assert.equal(unrelatedReport.decayedRecords.length, 0);

  // Modifying a bound file decays the record and pinpoints the exact file
  const modifiedReport = evaluateAssayEvidenceDecay(
    unrelatedReport.ledger,
    {
      'src/auth.ts': computeAssayContentDigest('auth v2'),
      'src/util.ts': hUtil,
    },
    { currentWorktreeEpoch: 5, nowIso: '2026-12-19T10:02:00.000Z' }
  );
  assert.equal(modifiedReport.newlyDecayedIds.length, 1);
  assert.deepEqual(modifiedReport.decayedRecords[0].decayedByFiles, ['src/auth.ts']);
  assert.deepEqual(modifiedReport.needsRerunKinds, ['tests']);

  // Fail-closed: reverting back to old hash does NOT silently un-decay a decayed record
  const revertReport = evaluateAssayEvidenceDecay(
    modifiedReport.ledger,
    {
      'src/auth.ts': hAuth,
      'src/util.ts': hUtil,
    },
    { currentWorktreeEpoch: 6, nowIso: '2026-12-19T10:03:00.000Z' }
  );
  assert.equal(revertReport.newlyDecayedIds.length, 0);
  assert.equal(revertReport.decayedRecords.length, 1);
  assert.equal(revertReport.decayedRecords[0].decayState, 'decayed');

  // Deleting a bound file also triggers decay
  const delRec = recordAssayEvidence(createEmptyAssayLedger(), {
    kind: 'security',
    command: 'security:diff',
    passed: true,
    fileHashes: { 'src/auth.ts': hAuth },
    worktreeEpoch: 2,
  });
  const delReport = evaluateAssayEvidenceDecay(delRec.ledger, {}, { currentWorktreeEpoch: 3 });
  assert.equal(delReport.newlyDecayedIds.length, 1);
  assert.deepEqual(delReport.decayedRecords[0].decayedByFiles, ['src/auth.ts']);
  assert.match(delReport.decayedRecords[0].decayedReason, /src\/auth\.ts/);
});

test('Assay decays unscoped records conservatively on epoch bump, supersedes (kind, command), and formats status/prompt blocks', () => {
  let ledger = createEmptyAssayLedger();
  ledger = recordAssayEvidence(ledger, {
    kind: 'diagnostics',
    command: 'tsc',
    passed: true,
    summary: '0 errors',
    fileHashes: {},
    worktreeEpoch: 2,
  }).ledger;

  // Same epoch keeps unscoped evidence fresh
  const sameEpoch = evaluateAssayEvidenceDecay(ledger, {}, { currentWorktreeEpoch: 2 });
  assert.equal(sameEpoch.decayedRecords.length, 0);

  // Higher epoch decays unscoped evidence conservatively
  const bumpedEpoch = evaluateAssayEvidenceDecay(ledger, {}, { currentWorktreeEpoch: 3 });
  assert.equal(bumpedEpoch.newlyDecayedIds.length, 1);
  assert.equal(bumpedEpoch.decayedRecords[0].decayState, 'decayed');
  assert.match(bumpedEpoch.decayedRecords[0].decayedReason, /worktreeEpoch 2 -> 3/);

  // Re-running same (kind, command) supersedes the decayed record with fresh pass
  const rerun = recordAssayEvidence(bumpedEpoch.ledger, {
    kind: 'diagnostics',
    command: 'tsc',
    passed: true,
    summary: 'clean after rerun',
    fileHashes: { 'src/index.ts': computeAssayContentDigest('index v2') },
    worktreeEpoch: 3,
  }).ledger;
  assert.equal(rerun.records.length, 1);
  assert.equal(rerun.records[0].decayState, 'fresh');

  const status = getAssayVerificationStatus(rerun, ['diagnostics', 'tests']);
  assert.equal(status.freshCount, 1);
  assert.equal(status.decayedCount, 0);
  assert.deepEqual(status.freshPassedKinds, ['diagnostics']);
  assert.deepEqual(status.missingKinds, ['tests']);
  assert.equal(status.allRequiredFreshPassed, false);

  const normalized = normalizeAssayLedger(rerun);
  assert.equal(normalized.records.length, 1);
  const block = formatAssayEvidencePromptBlock(normalized);
  assert.match(block, /\[ASSAY diagnostics:FRESH_PASS\]/);
  assert.match(block, /clean after rerun/);
});
