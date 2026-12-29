import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BASELINE_LOC,
  baselineCiteGuardFlagged,
  baselineCompareLeaf,
  baselineCountValidCitations,
  baselineDetectMisconception,
  baselineEscapeContextTag,
  baselineHasContiguousHistory,
  baselineIsAllowedPath,
  baselineIsSpatialTopic,
  baselineKtHitMatches,
  baselineLcsConflictCheck,
  baselineMatchesCurriculum,
  baselineNormalizeStage,
  baselineParseOutputSection,
  baselinePatchConflict,
  baselinePrefixKey,
  baselineScrubLeak,
  baselineStripDimSteer,
  baselineStripFramingSuffix,
  baselineValidateMcpWeb,
  baselineValidateSchema,
  classifyGate1Verdict,
  isTaskGroupSaturated,
  payloadJsonBytes,
  scoreRequiredSubstrings,
} from './audit-phase19-gate1-lib';

test('classifyGate1Verdict enforces 5-action verdict matrix', () => {
  const base = {
    moduleName: 'x',
    moduleLoc: 200,
    baselineLoc: 30,
    addedLoc: 170,
    totalValueExports: 10,
    usedRuntimeExports: 8,
    pctUnusedRuntimeExports: 20,
    moduleAccuracy: 0.9,
    baselineAccuracy: 0.7,
    accuracyDelta: 0.2,
    saturated: false,
    winTieLoss: { wins: 1, ties: 0, losses: 0 },
    llmTokensModule: null,
    llmTokensBaseline: null,
    llmTokenSavingsPct: null,
    moduleLatencyMs: 1,
    baselineLatencyMs: 1,
    latencySavingsPct: 0,
    payloadBytesModule: 100,
    payloadBytesBaseline: 100,
    contractBugsCount: 0,
    hasP0OrP1Bug: false,
    moduleUniqueWin: true,
    runtimeInboundCallers: 2,
  };
  assert.equal(classifyGate1Verdict(base).verdict, 'KEEP');
  assert.equal(classifyGate1Verdict({ ...base, hasP0OrP1Bug: true, contractBugsCount: 1 }).verdict, 'FIX + RETEST');
  assert.equal(classifyGate1Verdict({ ...base, addedLoc: 900 }).verdict, 'SIMPLIFY');
  assert.equal(classifyGate1Verdict({ ...base, runtimeInboundCallers: 0, accuracyDelta: 0, moduleAccuracy: 1, baselineAccuracy: 1, saturated: true }).verdict, 'ARCHIVE');
  assert.equal(classifyGate1Verdict({ ...base, runtimeInboundCallers: 0, accuracyDelta: -0.2, moduleAccuracy: 0.6, baselineAccuracy: 0.8 }).verdict, 'DELETE');
});

test('saturated tie detector and payloadBytes helper', () => {
  assert.equal(isTaskGroupSaturated(1, 1), true);
  assert.equal(isTaskGroupSaturated(0.99, 1), false);
  assert.equal(payloadJsonBytes({ ok: true }), 11);
  assert.equal(scoreRequiredSubstrings('SMF is 10% and SLR applies', ['10%', 'slr'], ['20%']), 1);
  assert.equal(scoreRequiredSubstrings('SMF is 20% and SLR applies', ['10%', 'slr'], ['20%']), 0);
});

test('all 10 Phase 19 boring baselines behave cleanly on breaker inputs', () => {
  assert.equal(Object.keys(BASELINE_LOC).length, 10);
  assert.equal(baselineCiteGuardFlagged('Omitted claim [fake-src]', []), true);
  assert.equal(baselineValidateSchema('{"a":1}', '{bad'), false);
  assert.equal(baselineCompareLeaf(null, 'null'), 'type_mismatch');

  assert.equal(baselineValidateMcpWeb({ action: 'toggle_split', enabled: 'false' }).ok, false);
  assert.equal(baselineValidateMcpWeb({ action: 'stop_stream', branchId: 'C' }).ok, false);
  assert.equal(baselineHasContiguousHistory(0, 5, [5]), false);
  assert.ok(!baselineEscapeContextTag('a [/Bidirectional Context Loop] b').includes('[/Bidirectional Context Loop]'));

  assert.equal(baselinePatchConflict(0, 3, 0), true);
  assert.equal(baselineIsAllowedPath('/__proto__/x'), false);
  assert.equal(baselineIsAllowedPath('/prompt'), true);

  assert.ok(baselineStripDimSteer('keep me [DimSteer Calibration] unclosed').includes('unclosed'));
  assert.equal(baselineCountValidCitations('See [TODO] and [real-1]', ['real-1']), 1);

  assert.equal(baselineLcsConflictCheck('a\nb', 'top\na\nb', 'a\nb2').conflicts, 0);
  assert.equal(baselineParseOutputSection('## Prompt\nP\n## Output\nInner\n## Output\nFinal').output, 'Final');

  assert.notEqual(
    baselinePrefixKey('m', [{ id: 'c1', text: '8%' }]),
    baselinePrefixKey('m', [{ id: 'c1', text: '10%' }])
  );

  assert.ok(!baselineScrubLeak('Answer is (B) 80', 'B', '₹80').includes('80'));
  assert.notEqual(baselineDetectMisconception('20% rise then cut', '-20%'), 'additive_cancellation_fallacy');
  assert.equal(baselineDetectMisconception('20% rise then cut', '0%'), 'additive_cancellation_fallacy');

  assert.equal(baselineStripFramingSuffix('AB || CD'), 'AB || CD');
  assert.equal(baselineIsSpatialTopic('Circular Seating Puzzle with Profit'), true);

  assert.equal(baselineNormalizeStage('domain'), '');
  assert.equal(baselineNormalizeStage('remaining'), '');
  assert.equal(baselineNormalizeStage('mains'), 'mains');
  assert.equal(baselineMatchesCurriculum('SBI PO vs SBI Clerk Mains', { exams: ['sbi-po'] }), true);
  assert.equal(baselineMatchesCurriculum('Coded Blood Relation', { syllabusNodes: ['reasoning-prelims'] }), false);

  assert.equal(baselineKtHitMatches('overtime workers schedule', ['time work']), false);
  assert.equal(baselineKtHitMatches('RBI policy rates comparison', ['rbi policy rates']), true);
});
