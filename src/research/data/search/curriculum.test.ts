import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeExamMask,
  computeStageMask,
  computeSyllabusMask,
  inferSyllabusNodesFromText,
  matchesCurriculumPredicates,
  normalizeCurriculumExam,
  normalizeCurriculumPredicates,
  normalizeCurriculumStage,
  normalizeCurriculumSyllabusNode,
  resolveItemCurriculumProfile,
} from './curriculum.js';

test('normalizeCurriculumStage anchors stage tokens and rejects substrings like domain/remaining', () => {
  assert.equal(normalizeCurriculumStage('domain'), '');
  assert.equal(normalizeCurriculumStage('remaining questions'), '');
  assert.equal(normalizeCurriculumStage('remainder theorem'), '');
  assert.equal(normalizeCurriculumStage('maintain'), '');
  assert.equal(normalizeCurriculumStage('mains'), 'mains');
  assert.equal(normalizeCurriculumStage('prelims'), 'prelims');
  assert.equal(normalizeCurriculumStage('descriptive'), 'descriptive');
  assert.equal(normalizeCurriculumStage('interview'), 'interview');
});

test('resolveItemCurriculumProfile retains sbi-po in comparative titles', () => {
  const vsClerk = resolveItemCurriculumProfile({
    title: 'SBI PO vs SBI Clerk Mains Quant DI',
    text: 'Compare difficulty of SBI PO vs SBI Clerk Mains Data Interpretation.',
  });
  assert.ok(vsClerk.exams.includes('sbi-po'));
  assert.ok(vsClerk.exams.includes('sbi-clerk'));
  const pred = normalizeCurriculumPredicates({ exams: ['sbi-po'], curriculumStrict: true });
  assert.equal(matchesCurriculumPredicates({ title: 'SBI PO vs SBI Clerk Mains Quant DI' }, pred), true);

  const vsUpsc = resolveItemCurriculumProfile({
    title: 'UPSC vs SBI PO Monetary Policy',
    text: 'How RBI SDF differs for UPSC Prelims vs SBI PO GA.',
  });
  assert.ok(vsUpsc.exams.includes('sbi-po'));
  assert.ok(vsUpsc.exams.includes('upsc'));
  assert.equal(matchesCurriculumPredicates({ title: 'UPSC vs SBI PO Monetary Policy' }, pred), true);

  assert.equal(
    matchesCurriculumPredicates({ title: 'SBI Clerk Prelims Simplification', text: 'Only SBI Clerk.' }, pred),
    false
  );
});

test('coded reasoning topics are excluded from reasoning-prelims', () => {
  const coded = resolveItemCurriculumProfile({
    title: 'Coded Blood Relation Set',
    text: 'Solve coded blood relation with 8 family members.',
  });
  assert.ok(coded.syllabusNodes.includes('reasoning-mains-puzzles'));
  assert.ok(!coded.syllabusNodes.includes('reasoning-prelims'));

  const predPrelims = normalizeCurriculumPredicates({
    syllabusNodes: ['reasoning-prelims'],
    curriculumStrict: true,
  });
  assert.equal(matchesCurriculumPredicates({ title: 'Coded Blood Relation Set' }, predPrelims), false);
});

test('masks and normalizers round-trip cleanly', () => {
  assert.equal(normalizeCurriculumExam('SBI_PO'), 'sbi-po');
  assert.equal(normalizeCurriculumSyllabusNode('Quant_Arithmetic'), 'quant-arithmetic');
  assert.ok(computeExamMask(['sbi-po']) > 0);
  assert.ok(computeStageMask(['prelims', 'mains']) > 0);
  assert.ok(computeSyllabusMask(['quant-arithmetic']) > 0);
  assert.ok(inferSyllabusNodesFromText('RBI SDF Standing Deposit Facility').includes('ga-monetary-policy'));
});
