import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlaygroundEvidenceChunk } from './playground-core.js';
import {
  DEFAULT_DIMSTEER_AXES,
  buildDimSteerRewriteGuidance,
  compileDimSteerPeemPrompt,
  countActiveAxisSteers,
  describeAxisState,
  diffPlaygroundBranches,
  measureOutputAxes,
  normalizeDimSteerAxes,
  stripDimSteerBlock,
} from './playground-dimsteer.js';

const SAMPLE_CHUNKS: PlaygroundEvidenceChunk[] = [
  {
    id: 'distilled-all',
    title: 'SBI PO Core Trap Rules',
    subject: 'Distilled',
    text: 'Compound numerical modifiers before nouns never take plural forms (three-year window). Linking verbs like remained take adjective complements (skeptical). Test zero as an edge value in square root Data Sufficiency constraints.',
    sourceVersion: 'v1',
  },
  {
    id: 'c-adjectives-1863',
    title: 'Adjectives Parallelism',
    subject: 'English',
    text: 'Compare like with like using that of in comparative clauses and include other in exclusive comparatives.',
    sourceVersion: 'v1',
  },
];

test('normalizeDimSteerAxes clamps bounds and describes polarity cleanly', () => {
  const norm = normalizeDimSteerAxes({
    conciseness: 140,
    citationStrictness: -12,
    trapDepth: 'not-a-number',
    formality: 82.4,
  });
  assert.deepEqual(norm, {
    conciseness: 100,
    citationStrictness: 0,
    trapDepth: 50,
    formality: 82,
  });
  assert.equal(describeAxisState('conciseness', 100), 'Strong Ultra-Crisp');
  assert.equal(describeAxisState('citationStrictness', 0), 'Strong Flexible');
  assert.equal(describeAxisState('trapDepth', 50), 'Moderate');
  assert.equal(countActiveAxisSteers(DEFAULT_DIMSTEER_AXES), 0);
  assert.equal(countActiveAxisSteers(norm), 3);
});

test('measureOutputAxes scores citation strictness, conciseness, trap depth, and formality deterministically', () => {
  const crispStrictFormal =
    'Compound numerical modifiers remain singular before nouns (three-year window) [distilled-all]. Therefore, test zero as a non-negative edge constraint under radical expressions before concluding insufficiency [distilled-all].';
  const chattyUngrounded =
    "Hey! Let's basically walk through a super long conversational overview of grammar tips that you'll probably enjoy reading, and honestly it's pretty flexible without worrying about strict citations or edge traps at all!";

  const strictScores = measureOutputAxes(crispStrictFormal, SAMPLE_CHUNKS);
  const chattyScores = measureOutputAxes(chattyUngrounded, SAMPLE_CHUNKS);

  assert.ok(strictScores.citationStrictness > chattyScores.citationStrictness);
  assert.ok(strictScores.trapDepth > chattyScores.trapDepth);
  assert.ok(strictScores.formality > chattyScores.formality);
});

test('diffPlaygroundBranches computes word-level diff segments and per-axis deltas', () => {
  const branchA =
    'Use a three-year window for numerical modifiers [distilled-all]. Compare like with like using that of [c-adjectives-1863].';
  const branchB =
    'Always use a three-year window for compound modifiers [distilled-all]. Explicitly test zero as an edge value [distilled-all].';

  const diff = diffPlaygroundBranches({
    branchAText: branchA,
    branchBText: branchB,
    chunks: SAMPLE_CHUNKS,
    prompt: 'List high-leverage SBI PO error traps with citations.',
    systemInstruction: 'Cite sources with [source_id].',
    axes: { conciseness: 75, citationStrictness: 90, trapDepth: 80, formality: 65 },
  });

  assert.equal(diff.identical, false);
  assert.equal(diff.hasBoth, true);
  assert.ok(diff.changedTokens > 0);
  assert.ok(diff.segments.some((s) => s.kind === 'del'));
  assert.ok(diff.segments.some((s) => s.kind === 'add'));
  assert.equal(diff.axisDiffs.length, 4);

  const identicalDiff = diffPlaygroundBranches({
    branchAText: branchA,
    branchBText: branchA,
    chunks: SAMPLE_CHUNKS,
    prompt: 'List traps.',
    systemInstruction: '',
    axes: DEFAULT_DIMSTEER_AXES,
  });
  assert.equal(identicalDiff.identical, true);
  assert.equal(identicalDiff.changedTokens, 0);
});

test('compileDimSteerPeemPrompt compiles idempotently, strips prior blocks, and builds prompt diff', () => {
  const first = compileDimSteerPeemPrompt({
    prompt: 'Summarize SBI PO English and Quant traps.',
    systemInstruction: 'Cite only attached evidence.',
    responseText: 'Use a three-year window [distilled-all].',
    evidence: SAMPLE_CHUNKS,
    axes: { conciseness: 85, citationStrictness: 90, trapDepth: 80, formality: 70 },
  });

  assert.equal(first.changed, true);
  assert.equal(first.compiledPrompt.includes('[DimSteer Calibration]'), true);
  assert.equal(first.activeDirectives.length >= 4, true);
  assert.ok(first.promptDiff.some((s) => s.kind === 'add'));

  // Re-compiling with updated sliders replaces the calibration block instead of duplicating it.
  const second = compileDimSteerPeemPrompt({
    prompt: first.compiledPrompt,
    systemInstruction: 'Cite only attached evidence.',
    responseText: 'Use a three-year window [distilled-all].',
    evidence: SAMPLE_CHUNKS,
    axes: { conciseness: 25, citationStrictness: 90, trapDepth: 50, formality: 50 },
  });
  assert.equal((second.compiledPrompt.match(/\[DimSteer Calibration\]/g) || []).length, 1);
  assert.equal(stripDimSteerBlock(second.compiledPrompt), 'Summarize SBI PO English and Quant traps.');

  const guidance = buildDimSteerRewriteGuidance({ conciseness: 85, citationStrictness: 90, trapDepth: 80, formality: 70 });
  assert.equal(guidance.includes('Conciseness: 85/100'), true);
  assert.equal(guidance.includes('Citation Strictness: 90/100'), true);
});

test('precomputed CiteGuardReport matches fresh audits across PEEM, measureOutputAxes, and diffPlaygroundBranches', async () => {
  const { auditCiteGuardSentences, evaluatePeemHeuristic } = await import('./playground-core.js');
  const text =
    'Compound numerical modifiers remain singular before nouns (three-year window) [distilled-all]. Therefore, test zero as an edge constraint [distilled-all].';
  const prompt = 'List SBI PO traps with citations.';
  const sys = 'Cite with [source_id].';
  const precomputed = auditCiteGuardSentences(text, SAMPLE_CHUNKS);

  assert.deepEqual(
    measureOutputAxes(text, SAMPLE_CHUNKS, precomputed),
    measureOutputAxes(text, SAMPLE_CHUNKS)
  );
  assert.deepEqual(
    evaluatePeemHeuristic(prompt, text, SAMPLE_CHUNKS, sys, precomputed),
    evaluatePeemHeuristic(prompt, text, SAMPLE_CHUNKS, sys)
  );

  // Confirm identical branches report exact zero deltas across every metric.
  const same = diffPlaygroundBranches({
    branchAText: text,
    branchBText: text,
    chunks: SAMPLE_CHUNKS,
    prompt,
    systemInstruction: sys,
    axes: { conciseness: 75, citationStrictness: 90, trapDepth: 80, formality: 65 },
  });
  assert.equal(same.identical, true);
  assert.equal(same.deltaWords, 0);
  assert.equal(same.deltaTokens, 0);
  assert.equal(same.deltaGroundedPct, 0);
  assert.equal(same.deltaPeem, 0);
  assert.ok(same.axisDiffs.every((a) => a.delta === 0 && a.aScore === a.bScore));
});

