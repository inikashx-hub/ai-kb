import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDocumentBreadcrumb,
  bm25fScore,
  prepItemBm25,
  tokenizeQuery,
} from './lexical';
import {
  hasUnresolvedContinuationCue,
  shouldStitchSiblingPart,
  siblingSharesHeaderOrQueryTokens,
  stitchCoherentDocumentUnits,
} from './cdu-grounding';

test('buildDocumentBreadcrumb formats title · section heading cleanly without duplication', () => {
  assert.equal(
    buildDocumentBreadcrumb({ title: 'Banking Compendium [Part 2/4 · PSL Norms]' }),
    'Banking Compendium · PSL Norms'
  );
  assert.equal(
    buildDocumentBreadcrumb({ title: 'PSL Limits', sections: ['Weaker Sections'] }),
    'PSL Limits · Weaker Sections'
  );
  assert.equal(
    buildDocumentBreadcrumb({
      title: 'Part 2: Exceptions',
      doc_title: 'Basel III Guide',
      section_title: 'Capital Buffers',
    }),
    'Basel III Guide · Capital Buffers'
  );
  assert.equal(
    buildDocumentBreadcrumb({
      title: 'Basel Norms · Tier 1 Capital',
      sections: ['Tier 1 Capital'],
    }),
    'Basel Norms · Tier 1 Capital'
  );
  assert.equal(buildDocumentBreadcrumb({ title: '', sections: ['Liquidity'] }), 'Liquidity');
});

test('prepItemBm25 prepends contextual document breadcrumb into bodyWords without inflating body_tf counts', () => {
  const splitPart = {
    doc_id: 'basel#part2',
    part_idx: 2,
    total_parts: 4,
    title: 'Capital Rules',
    doc_title: 'Basel III Compendium',
    sections: ['Countercyclical Buffer'],
    summary: 'Banks maintain 2.5% extra capital.',
    body_tf: 'capital*3',
    questions: [],
  };

  const bm = prepItemBm25(splitPart);
  assert.equal(bm.breadcrumb, 'Basel III Compendium · Countercyclical Buffer');
  assert.equal(bm.bodyWords.has('basel'), true);
  assert.equal(bm.bodyWords.has('compendium'), true);
  assert.equal(bm.bodyWords.has('countercyclical'), true);
  assert.equal(bm.bodyWords.has('buffer'), true);
  assert.equal(bm.bodyTfMap.get('capital'), 3);
  assert.equal(bm.bodyTfMap.has('basel'), false);

  const q = tokenizeQuery('basel countercyclical buffer');
  const res = bm25fScore(splitPart, q, 'basel countercyclical buffer', { basel: 2.0, countercyclical: 2.5, buffer: 1.8 }, 40);
  assert.ok(res.score > 0, 'split part must match parent doc breadcrumb context lexically');
});

test('hasUnresolvedContinuationCue detects trailing cues, colons, tables, headings, and open lists', () => {
  assert.equal(hasUnresolvedContinuationCue({ summary: 'Normal complete sentence.' }), false);
  assert.equal(hasUnresolvedContinuationCue({ summary: 'Summary for part 1' }), false);
  assert.equal(hasUnresolvedContinuationCue({ summary: 'Banking Regulation Ratios · Static Banking &…' }), false);
  assert.equal(hasUnresolvedContinuationCue({ summary: '101. The RBI increased minimum deposit amount · Covered…' }), false);
  assert.equal(hasUnresolvedContinuationCue({ summary: 'Truncated metadata preview...' }), false);
  assert.equal(hasUnresolvedContinuationCue({ text: 'Actual chunk ended mid-stream…' }), true);
  assert.equal(hasUnresolvedContinuationCue({ snippet: 'Snippet trailing off...' }), true);
  assert.equal(hasUnresolvedContinuationCue({ summary: 'Repo rate norms continued...' }), true);
  assert.equal(hasUnresolvedContinuationCue({ summary: 'The sub-limits are as follows:' }), true);
  assert.equal(hasUnresolvedContinuationCue({ summary: 'Table below:\n| Tier | Limit |\n| --- | --- |' }), true);
  assert.equal(hasUnresolvedContinuationCue({ summary: 'Intro text.\n- Agriculture 18%' }), true);
  assert.equal(hasUnresolvedContinuationCue({ summary: 'Intro text.\n- Agriculture is 18%.' }), false);
  assert.equal(hasUnresolvedContinuationCue({ summary: 'Text\n### Upcoming Exceptions' }), true);
});

test('stitchCoherentDocumentUnits blocks zero-signal trailing parts unless gated by cue, header, or query tokens', () => {
  const mk = (partIdx: number, overrides: Record<string, any> = {}) => ({
    rrf: partIdx === 1 ? 0.9 : 0.1,
    bm: 0,
    chamfer: 0.1,
    it: {
      doc_id: `manual#part${partIdx}`,
      url: `https://kb/manual-p${partIdx}.md`,
      title: `Regulatory Manual [Part ${partIdx}/3]`,
      part_idx: partIdx,
      total_parts: 3,
      chapter_num: 1,
      summary: partIdx === 1 ? 'Repo rate stands at 6.50%.' : 'Unrelated administrative footer.',
      ...(overrides.it || {}),
    },
    ...overrides,
  });

  // Ensure helper overrides merge cleanly into `it`
  const p1Plain = mk(1);
  const p2ZeroNoise = mk(2);
  const blocked = stitchCoherentDocumentUnits([p1Plain], [p1Plain, p2ZeroNoise], {
    maxUnits: 3,
    query: 'repo rate',
  });
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].isCoherentUnit, false);
  assert.equal(blocked[0].partCount, 1);

  // Explicit lexical/vector signal still stitches
  const p2WithBm = { ...p2ZeroNoise, bm: 2.5 };
  assert.equal(shouldStitchSiblingPart(p1Plain, p2WithBm), true);
  const p2WithVec = { ...p2ZeroNoise, chamfer: 0.31 };
  assert.equal(shouldStitchSiblingPart(p1Plain, p2WithVec), true);

  // Unresolved continuation cue on primary stitches next part even with zero signal
  const p1Colon = { ...p1Plain, it: { ...p1Plain.it, summary: 'The following categories apply:' } };
  const stitchedByCue = stitchCoherentDocumentUnits([p1Colon], [p1Colon, p2ZeroNoise], {
    maxUnits: 3,
    query: 'categories',
  });
  assert.equal(stitchedByCue[0].isCoherentUnit, true);
  assert.deepEqual(stitchedByCue[0].partRange, [1, 2]);

  // Shared non-boilerplate section header token stitches sibling when no query restricts it
  const p1Sec = { ...p1Plain, it: { ...p1Plain.it, sections: ['PSL Sub-targets'] } };
  const p2SameSec = { ...p2ZeroNoise, it: { ...p2ZeroNoise.it, sections: ['PSL Weaker Sections'] } };
  const p2DiffSec = { ...p2ZeroNoise, it: { ...p2ZeroNoise.it, sections: ['Section 2 Appendices'] } };
  assert.equal(siblingSharesHeaderOrQueryTokens(p1Sec.it, p2SameSec.it), true);
  assert.equal(siblingSharesHeaderOrQueryTokens(p1Sec.it, p2DiffSec.it), false);

  // When a query is supplied, shared sub-heading tokens must match the query to stitch
  assert.equal(siblingSharesHeaderOrQueryTokens(p1Sec.it, p2SameSec.it, new Set(['repo', 'rate'])), false);
  assert.equal(siblingSharesHeaderOrQueryTokens(p1Sec.it, p2SameSec.it, new Set(['psl', 'norms'])), true);

  // Repeated parent chapter_title alone never stitches zero-signal siblings (even if query matches chapter_title)
  const p1Chap = { ...p1Plain, it: { ...p1Plain.it, chapter_title: 'Monetary Policy' } };
  const p2Chap = { ...p2ZeroNoise, it: { ...p2ZeroNoise.it, chapter_title: 'Monetary Policy' } };
  assert.equal(siblingSharesHeaderOrQueryTokens(p1Chap.it, p2Chap.it), false);
  assert.equal(siblingSharesHeaderOrQueryTokens(p1Chap.it, p2Chap.it, new Set(['monetary', 'policy'])), false);
  const blockedByChapter = stitchCoherentDocumentUnits([p1Chap], [p1Chap, p2Chap], {
    maxUnits: 3,
    query: 'monetary policy repo',
  });
  assert.equal(blockedByChapter[0].isCoherentUnit, false);

  // Generic structural header words ("Section 1" vs "Section 2") do not falsely stitch
  const p1Generic = { ...p1Plain, it: { ...p1Plain.it, sections: ['Section 1'] } };
  const p2Generic = { ...p2ZeroNoise, it: { ...p2ZeroNoise.it, sections: ['Section 2'] } };
  assert.equal(siblingSharesHeaderOrQueryTokens(p1Generic.it, p2Generic.it), false);

  // Sibling sharing query token in its own content stitches; inherited base title alone does not
  const p2QueryHit = { ...p2ZeroNoise, it: { ...p2ZeroNoise.it, summary: 'Revised repo corridor notes.' } };
  const stitchedByQuery = stitchCoherentDocumentUnits([p1Plain], [p1Plain, p2QueryHit], {
    maxUnits: 3,
    query: 'repo rate',
  });
  assert.equal(stitchedByQuery[0].isCoherentUnit, true);
  assert.deepEqual(stitchedByQuery[0].partRange, [1, 2]);

  const notByInheritedTitle = stitchCoherentDocumentUnits([p1Plain], [p1Plain, p2ZeroNoise], {
    maxUnits: 3,
    query: 'regulatory manual',
  });
  assert.equal(notByInheritedTitle[0].isCoherentUnit, false);

  // Unresolved continuation cue does NOT stitch backward (partIdx - 1)
  const p2Colon = {
    ...p1Plain,
    rrf: 0.9,
    it: { ...p1Plain.it, doc_id: 'manual#part2', url: 'https://kb/manual-p2.md', part_idx: 2, summary: 'Details continue:' },
  };
  const p1PrevZero = {
    ...p2ZeroNoise,
    it: { ...p2ZeroNoise.it, doc_id: 'manual#part1', url: 'https://kb/manual-p1.md', part_idx: 1, summary: 'Older unrelated intro.' },
  };
  assert.equal(shouldStitchSiblingPart(p2Colon, p1PrevZero), false);
});
