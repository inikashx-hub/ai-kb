import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_DRIVE_BRIDGE_CONFIG,
  buildBridgeFilename,
  buildDriveBridgeSnapshotOps,
  checkDuplicateDraft,
  classifyDriveItem,
  computeNormalizedContentHash,
  detectDriveConflict,
  diffMarkdownLines,
  enqueueDraftEntry,
  mergeDriveMarkdownThreeWay,
  normalizeDriveBridgeConfig,
  parseDriveMarkdownToPlayground,
  removeQueueEntry,
  serializePlaygroundRunToMarkdown,
  updateQueueEntry,
} from './playground-drive-bridge.js';

test('normalizeDriveBridgeConfig applies defaults and validates conflictStrategy', () => {
  const def = normalizeDriveBridgeConfig(null);
  assert.deepEqual(def, DEFAULT_DRIVE_BRIDGE_CONFIG);

  const valid = normalizeDriveBridgeConfig({
    enabled: 1,
    folderName: '  My-Playground  ',
    autoSync: true,
    conflictStrategy: 'prefer_local',
  });
  assert.deepEqual(valid, {
    enabled: true,
    folderName: 'My-Playground',
    autoSync: true,
    conflictStrategy: 'prefer_local',
  });

  const fallback = normalizeDriveBridgeConfig({
    folderName: '   ',
    conflictStrategy: 'invalid_mode',
  });
  assert.equal(fallback.folderName, DEFAULT_DRIVE_BRIDGE_CONFIG.folderName);
  assert.equal(fallback.conflictStrategy, 'manual');
});

test('buildBridgeFilename and classifyDriveItem handle metadata cleanly', () => {
  assert.equal(
    buildBridgeFilename({
      title: 'CacheWeaver Prefix Study!',
      createdAt: '2026-12-21T19:00:00Z',
    }),
    '2026-12-21-cacheweaver-prefix-study.md'
  );
  assert.equal(
    buildBridgeFilename({
      id: 'run_42',
      createdAt: '2026-12-21T00:00:00Z',
    }),
    '2026-12-21-run-42.md'
  );

  assert.equal(classifyDriveItem({ mimeType: 'application/vnd.google-apps.folder', name: 'Notes' }), 'folder');
  assert.equal(classifyDriveItem({ name: 'run.md', mimeType: 'text/plain' }), 'markdown');
  assert.equal(classifyDriveItem({ name: 'config', mimeType: 'text/markdown' }), 'markdown');
  assert.equal(classifyDriveItem({ name: 'manifest.json', mimeType: 'application/json' }), 'json');
  assert.equal(classifyDriveItem({ name: 'diagram.png', mimeType: 'image/png' }), 'other');
});

test('serializePlaygroundRunToMarkdown and parseDriveMarkdownToPlayground round-trip frontmatter and sections', () => {
  const md = serializePlaygroundRunToMarkdown({
    id: 'run_101',
    title: 'RAG Evaluation Run',
    model: 'gemini-2.5-flash',
    prompt: 'Summarize the key trade-offs.',
    output: 'Prefix caching lowers TTFT.',
    updatedAt: '2026-12-21T19:15:00Z',
  });

  const parsed = parseDriveMarkdownToPlayground(md);
  assert.equal(parsed.id, 'run_101');
  assert.equal(parsed.title, 'RAG Evaluation Run');
  assert.equal(parsed.model, 'gemini-2.5-flash');
  assert.equal(parsed.updatedAt, '2026-12-21T19:15:00Z');
  assert.equal(parsed.prompt, 'Summarize the key trade-offs.');
  assert.equal(parsed.response, 'Prefix caching lowers TTFT.');

  const ops = buildDriveBridgeSnapshotOps(parsed);
  assert.deepEqual(ops, [
    { op: 'replace', path: '/title', value: 'RAG Evaluation Run' },
    { op: 'replace', path: '/model', value: 'gemini-2.5-flash' },
    { op: 'replace', path: '/prompt', value: 'Summarize the key trade-offs.' },
    { op: 'replace', path: '/response', value: 'Prefix caching lowers TTFT.' },
  ]);

  const plainParsed = parseDriveMarkdownToPlayground('Direct body text without frontmatter');
  assert.equal(plainParsed.title, 'Imported Run');
  assert.equal(plainParsed.prompt, 'Direct body text without frontmatter');
  assert.equal(plainParsed.response, '');
});

test('computeNormalizedContentHash and queue helpers track drafts without duplicates', () => {
  const hashLf = computeNormalizedContentHash('Line 1\nLine 2  ');
  const hashCrlf = computeNormalizedContentHash('  Line 1\r\nLine 2\r\n');
  assert.equal(hashLf, hashCrlf);
  assert.match(hashLf, /^fnv1a-[0-9a-f]{8}$/);

  let queue = enqueueDraftEntry([], {
    id: 'q1',
    filename: '2026-12-21-first.md',
    markdown: '# First\nDraft content',
  });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].status, 'pending');

  const dup = checkDuplicateDraft(queue, '# First\r\nDraft content  ');
  assert.ok(dup);
  assert.equal(dup.id, 'q1');
  assert.equal(checkDuplicateDraft(queue, '# Different'), null);

  queue = updateQueueEntry(queue, 'q1', { status: 'synced' });
  assert.equal(queue[0].status, 'synced');

  queue = removeQueueEntry(queue, 'q1');
  assert.equal(queue.length, 0);
});

test('detectDriveConflict, diffMarkdownLines, and mergeDriveMarkdownThreeWay handle diverged edits', () => {
  assert.deepEqual(detectDriveConflict('h1', 'h1', 'h0'), { conflict: false, kind: 'none' });
  assert.deepEqual(detectDriveConflict('h0', 'h2', 'h0'), { conflict: false, kind: 'remote_ahead' });
  assert.deepEqual(detectDriveConflict('h1', 'h0', 'h0'), { conflict: false, kind: 'local_ahead' });
  assert.deepEqual(detectDriveConflict('h1', 'h2', 'h0'), { conflict: true, kind: 'diverged' });

  const diff = diffMarkdownLines('Line A\nLine B', 'Line A\nLine C');
  assert.deepEqual(diff, [
    { type: 'same', line: 'Line A' },
    { type: 'del', line: 'Line B' },
    { type: 'add', line: 'Line C' },
  ]);

  const cleanMerge = mergeDriveMarkdownThreeWay(
    'Line 1\nLine 2\nLine 3',
    'Line 1 (local)\nLine 2\nLine 3',
    'Line 1\nLine 2\nLine 3 (remote)'
  );
  assert.equal(cleanMerge.hasConflicts, false);
  assert.equal(cleanMerge.merged, 'Line 1 (local)\nLine 2\nLine 3 (remote)');

  const conflictedMerge = mergeDriveMarkdownThreeWay(
    'Shared line',
    'Local rewrite',
    'Remote rewrite'
  );
  assert.equal(conflictedMerge.hasConflicts, true);
  assert.ok(conflictedMerge.merged.includes('<<<<<<< LOCAL'));
  assert.ok(conflictedMerge.merged.includes('======='));
  assert.ok(conflictedMerge.merged.includes('>>>>>>> REMOTE'));
});
