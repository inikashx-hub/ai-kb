import test from 'node:test';
import assert from 'node:assert/strict';

import { computeGitCoChangeEdges } from './stratum-memory.js';

test('computeGitCoChangeEdges parses __STRATUM_COMMIT__%H|%aI output from readGitLogCoChangeRaw', () => {
  const raw = [
    '__STRATUM_COMMIT__aaaa1111bbbb2222cccc3333dddd4444eeee5555|2026-12-19T10:00:00-08:00',
    '',
    'src/a.ts',
    'src/b.ts',
    'src/c.ts',
    '',
    '__STRATUM_COMMIT__1111aaaa2222bbbb3333cccc4444dddd5555eeee|2026-12-18T09:30:00-08:00',
    '',
    'src\\b.ts',
    'src\\a.ts',
    '',
    '__STRATUM_COMMIT__9999888877776666555544443333222211110000|2026-12-17T08:00:00-08:00',
    '',
    'src/only.ts',
  ].join('\n');

  const res = computeGitCoChangeEdges(raw);
  assert.equal(res.commitsParsed, 3);
  assert.equal(res.newestCommitHash, 'aaaa1111bbbb2222cccc3333dddd4444eeee5555');
  assert.equal(res.edges.length, 3);

  const ab = res.edges.find(e => e.a === 'src/a.ts' && e.b === 'src/b.ts');
  assert.ok(ab);
  assert.equal(ab.weight, 2);
  assert.equal(ab.lastCommit, 'aaaa1111bbbb2222cccc3333dddd4444eeee5555');
});

test('computeGitCoChangeEdges respects stopAtCommit with __STRATUM_COMMIT__ headers', () => {
  const raw = [
    '__STRATUM_COMMIT__aaaa1111bbbb2222cccc3333dddd4444eeee5555|2026-12-19T10:00:00Z',
    'src/new1.ts',
    'src/new2.ts',
    '',
    '__STRATUM_COMMIT__bbbb2222cccc3333dddd4444eeee5555ffff6666|2026-12-18T10:00:00Z',
    'src/old1.ts',
    'src/old2.ts',
  ].join('\n');

  const res = computeGitCoChangeEdges(
    raw,
    [{ a: 'src/existing1.ts', b: 'src/existing2.ts', weight: 3, lastCommit: 'bbbb2222cccc3333dddd4444eeee5555ffff6666' }],
    { stopAtCommit: 'bbbb2222cccc3333dddd4444eeee5555ffff6666' }
  );

  assert.equal(res.commitsParsed, 1);
  assert.equal(res.newestCommitHash, 'aaaa1111bbbb2222cccc3333dddd4444eeee5555');
  assert.ok(res.edges.some(e => e.a === 'src/new1.ts' && e.b === 'src/new2.ts'));
  assert.ok(res.edges.some(e => e.a === 'src/existing1.ts' && e.b === 'src/existing2.ts' && e.weight === 3));
  assert.ok(!res.edges.some(e => e.a === 'src/old1.ts'));
});

test('computeGitCoChangeEdges preserves legacy __COMMIT__, COMMIT:, and bare hash formats', () => {
  const raw = [
    '__COMMIT__abc1234',
    'src/x.ts',
    'src/y.ts',
    'COMMIT: def5678',
    'src/x.ts',
    'src/y.ts',
    '0123456789abcdef',
    'src/y.ts',
    'src/z.ts',
  ].join('\n');

  const res = computeGitCoChangeEdges(raw);
  assert.equal(res.commitsParsed, 3);
  assert.equal(res.newestCommitHash, 'abc1234');
  const xy = res.edges.find(e => e.a === 'src/x.ts' && e.b === 'src/y.ts');
  assert.ok(xy);
  assert.equal(xy.weight, 2);
});
