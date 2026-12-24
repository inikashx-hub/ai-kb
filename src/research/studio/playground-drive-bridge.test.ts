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
  detectMarkerState,
  diffMarkdownLines,
  enqueueDraftEntry,
  mergeDriveMarkdownThreeWay,
  normalizeDriveBridgeConfig,
  parseDriveMarkdownToPlayground,
  removeQueueEntry,
  serializePlaygroundRunToMarkdown,
  stripReplayFooter,
  updateQueueEntry,
} from './playground-drive-bridge.js';

test('detectMarkerState recognizes filename and folder trigger modes case-insensitively', () => {
  const filenameCfg = normalizeDriveBridgeConfig({
    triggerMode: 'filename',
    triggerMarker: 'append ai-kb',
  });
  assert.equal(
    detectMarkerState({ name: '2026-12-21-cache-notes APPEND_AI-KB.md', config: filenameCfg }),
    'triggered'
  );
  assert.equal(
    detectMarkerState({
      name: '2026-12-21-draft-notes.md',
      config: filenameCfg,
      isAppCreated: true,
    }),
    'draft'
  );
  assert.equal(
    detectMarkerState({ name: 'AI Studio Chat Export.md', config: filenameCfg }),
    'external'
  );

  const folderCfg = normalizeDriveBridgeConfig({
    triggerMode: 'folder',
    triggerMarker: 'append ai-kb',
    inboxFolderId: 'fld_inbox_1',
    inboxFolderName: 'AI Studio - Append AI-KB',
  });
  assert.equal(
    detectMarkerState({
      name: 'notes.md',
      parents: ['fld_inbox_1'],
      config: folderCfg,
    }),
    'triggered'
  );
  assert.equal(
    detectMarkerState({
      name: 'notes.md',
      parents: ['fld_other'],
      config: folderCfg,
    }),
    'external'
  );
});

test('buildBridgeFilename formats with and without trigger marker cleanly', () => {
  const cfg = DEFAULT_DRIVE_BRIDGE_CONFIG;
  const marked = buildBridgeFilename({
    title: 'CacheWeaver Prefix Study!',
    createdAt: '2026-12-21T19:00:00Z',
    applyMarker: true,
    config: cfg,
  });
  assert.equal(marked, '2026-12-21-cacheweaver-prefix-study-append ai-kb.md');

  const unmarked = buildBridgeFilename({
    title: 'CacheWeaver Prefix Study!',
    createdAt: '2026-12-21T19:00:00Z',
    applyMarker: false,
    config: cfg,
  });
  assert.equal(unmarked, '2026-12-21-cacheweaver-prefix-study.md');
});

test('serializePlaygroundRunToMarkdown and parseDriveMarkdownToPlayground round-trip cleanly', () => {
  const md = serializePlaygroundRunToMarkdown({
    title: 'RAG Evaluation Run',
    systemInstruction: 'Cite sources inline.',
    prompt: 'Summarize the key trade-offs.',
    output: 'Prefix caching lowers TTFT [1].',
    citations: [{ title: 'CacheWeaver Paper', url: 'https://arxiv.org/abs/2501.00001' }],
    createdAt: '2026-12-21T19:15:00Z',
    replayMeta: {
      model: 'gemini-helium',
      thinkingLevel: 'medium',
      branchId: 'A',
      sourceRevision: 4,
      prefixKey: 'pfx-deadbeef',
    },
    includeReplayFooter: true,
  });

  const stripped = stripReplayFooter(md);
  assert.equal(stripped.cleanMarkdown.includes('aikb-playground-meta'), false);
  assert.equal(stripped.replayMeta?.model, 'gemini-helium');
  assert.equal(stripped.replayMeta?.sourceRevision, 4);

  const parsed = parseDriveMarkdownToPlayground(md, 'ignored.md');
  assert.equal(parsed.title, 'RAG Evaluation Run');
  assert.equal(parsed.systemInstruction, 'Cite sources inline.');
  assert.equal(parsed.prompt, 'Summarize the key trade-offs.');
  assert.equal(parsed.output, 'Prefix caching lowers TTFT [1].');
  assert.equal(parsed.replayMeta?.branchId, 'A');

  const ops = buildDriveBridgeSnapshotOps({ branchId: 'B', parsed });
  assert.deepEqual(ops, [
    { op: 'replace', path: '/systemInstruction', value: 'Cite sources inline.' },
    { op: 'replace', path: '/prompt', value: 'Summarize the key trade-offs.' },
    { op: 'replace', path: '/branchB/outputText', value: 'Prefix caching lowers TTFT [1].' },
  ]);
});

test('parseDriveMarkdownToPlayground handles Apps Script User/Model transcript markdown', () => {
  const transcript = [
    '# AI Studio Transcript',
    '',
    '**User:**',
    'Explain conformal recall filtering.',
    '',
    '**Model:**',
    'It retains chunks above a calibrated nonconformity threshold.',
  ].join('\n');

  const parsed = parseDriveMarkdownToPlayground(transcript, 'transcript.md');
  assert.equal(parsed.title, 'AI Studio Transcript');
  assert.equal(parsed.prompt, 'Explain conformal recall filtering.');
  assert.equal(parsed.output, 'It retains chunks above a calibrated nonconformity threshold.');
  assert.equal(parsed.replayMeta, null);
});

test('content hashing ignores trailing whitespace and replay metadata footer for deduplication', () => {
  const base = serializePlaygroundRunToMarkdown({
    title: 'Dedup Check',
    prompt: 'Hello',
    output: 'World',
    replayMeta: { model: 'gemini-helium', sourceRevision: 1 },
    includeReplayFooter: true,
  });
  const alteredFooterAndWhitespace = serializePlaygroundRunToMarkdown({
    title: 'Dedup Check',
    prompt: 'Hello   ',
    output: 'World  ',
    replayMeta: { model: 'gemini-4-neon', sourceRevision: 9 },
    includeReplayFooter: true,
  });

  const hashA = computeNormalizedContentHash(base);
  const hashB = computeNormalizedContentHash(alteredFooterAndWhitespace);
  assert.equal(hashA, hashB);

  const item = classifyDriveItem(
    {
      id: 'file_1',
      name: '2026-12-21-dedup-check-append ai-kb.md',
      mimeType: 'text/markdown',
      modifiedTime: '2026-12-21T19:00:00Z',
      appProperties: { aikbSource: 'playground', aikbHash: hashA },
      canEdit: true,
    },
    DEFAULT_DRIVE_BRIDGE_CONFIG
  );
  assert.equal(item.ownership, 'app_created');
  assert.equal(item.markerState, 'triggered');

  const dupDrive = checkDuplicateDraft({
    contentHash: hashB,
    queueEntries: [],
    driveItems: [item],
  });
  assert.equal(dupDrive.isDuplicate, true);
  assert.equal(dupDrive.reason, 'matches_drive');
  assert.equal(dupDrive.matchedId, 'file_1');
});

test('detectDriveConflict and queue helpers track edits and lifecycle safely', () => {
  const linked = {
    fileId: 'file_9',
    name: 'note.md',
    mimeType: 'text/markdown',
    modifiedTime: '2026-12-21T10:00:00Z',
    contentHash: 'md-11111111',
    ownership: 'app_created' as const,
  };
  assert.equal(
    detectDriveConflict({
      linkedDoc: linked,
      remoteModifiedTime: '2026-12-21T10:00:00Z',
      remoteContentHash: 'md-11111111',
    }).hasConflict,
    false
  );
  assert.equal(
    detectDriveConflict({
      linkedDoc: linked,
      remoteModifiedTime: '2026-12-21T12:00:00Z',
      remoteContentHash: 'md-22222222',
    }).reason,
    'both_changed'
  );

  let q = enqueueDraftEntry([], {
    queueId: 'q1',
    branchId: 'A',
    title: 'First',
    targetFileName: 'first-append ai-kb.md',
    targetFolderId: '',
    applyMarker: true,
    markdownBody: '# First',
    contentHash: 'md-aaaaaaaa',
    duplicateOfFileId: null,
    duplicateOfName: null,
    status: 'pending',
    sourceRevision: 2,
    linkedFileId: null,
    linkedCanEdit: false,
    createdAt: '2026-12-21T19:00:00Z',
  });
  assert.equal(q.length, 1);
  q = updateQueueEntry(q, 'q1', { status: 'written', writtenFileId: 'drv_1' });
  assert.equal(q[0].status, 'written');
  assert.equal(q[0].writtenFileId, 'drv_1');
  q = removeQueueEntry(q, 'q1');
  assert.equal(q.length, 0);
});

test('detectDriveConflict detects headRevisionId changes even without aikbHash drift', () => {
  const linked = {
    fileId: 'file_rev',
    name: '2026-12-21-study-append ai-kb.md',
    mimeType: 'text/markdown',
    modifiedTime: '2026-12-21T10:00:00Z',
    headRevisionId: 'rev_10',
    contentHash: 'md-11111111',
    ownership: 'app_created' as const,
  };
  assert.equal(
    detectDriveConflict({
      linkedDoc: linked,
      remoteModifiedTime: '2026-12-21T10:00:00Z',
      remoteHeadRevisionId: 'rev_11',
    }).reason,
    'head_revision_changed'
  );
  assert.equal(
    detectDriveConflict({
      linkedDoc: linked,
      remoteModifiedTime: '2026-12-21T10:00:00Z',
      remoteHeadRevisionId: 'rev_10',
      remoteContentHash: 'md-11111111',
    }).hasConflict,
    false
  );
});

test('mergeDriveMarkdownThreeWay auto-merges disjoint sections and disjoint lines, flags overlapping conflicts', () => {
  const base = {
    systemInstruction: 'Cite retrieved sources inline.\nKeep answers factual.',
    prompt: 'Explain CacheWeaver prefix ordering.',
    output: 'Line 1: Static prefix goes first.\nLine 2: Dynamic context follows.',
  };

  // Case 1: Disjoint sections (local edited prompt, remote Apps Script appended output)
  const disjointSections = mergeDriveMarkdownThreeWay({
    base,
    local: {
      systemInstruction: base.systemInstruction,
      prompt: 'Explain CacheWeaver prefix ordering cleanly with bullets.',
      output: base.output,
    },
    remote: {
      systemInstruction: base.systemInstruction,
      prompt: base.prompt,
      output: `${base.output}\nLine 3: TTFT drops significantly.`,
    },
  });
  assert.equal(disjointSections.hasConflicts, false);
  assert.equal(disjointSections.hasAnyChanges, true);
  assert.equal(
    disjointSections.mergedSections.prompt,
    'Explain CacheWeaver prefix ordering cleanly with bullets.'
  );
  assert.equal(
    disjointSections.mergedSections.output,
    'Line 1: Static prefix goes first.\nLine 2: Dynamic context follows.\nLine 3: TTFT drops significantly.'
  );

  // Case 2: Same section, disjoint lines edited
  const disjointLines = mergeDriveMarkdownThreeWay({
    base,
    local: {
      systemInstruction: 'Cite retrieved sources inline cleanly.\nKeep answers factual.',
      prompt: base.prompt,
      output: base.output,
    },
    remote: {
      systemInstruction: 'Cite retrieved sources inline.\nKeep answers factual.\nNever extrapolate unverified claims.',
      prompt: base.prompt,
      output: base.output,
    },
  });
  assert.equal(disjointLines.hasConflicts, false);
  assert.equal(
    disjointLines.sections.find((s) => s.field === 'systemInstruction')?.status,
    'auto_merged'
  );
  assert.equal(
    disjointLines.mergedSections.systemInstruction,
    'Cite retrieved sources inline cleanly.\nKeep answers factual.\nNever extrapolate unverified claims.'
  );

  // Case 3: Overlapping edit on same line produces conflict markers
  const overlapping = mergeDriveMarkdownThreeWay({
    base,
    local: {
      ...base,
      prompt: 'Local prompt rewrite A.',
    },
    remote: {
      ...base,
      prompt: 'Remote Docs prompt rewrite B.',
    },
  });
  assert.equal(overlapping.hasConflicts, true);
  assert.deepEqual(overlapping.conflictFields, ['prompt']);
  assert.ok(overlapping.mergedSections.prompt.includes('<<<<<<< Local Playground'));
  assert.ok(overlapping.mergedSections.prompt.includes('>>>>>>> Google Drive'));

  const diff = diffMarkdownLines('Line A\nLine B', 'Line A\nLine C');
  assert.deepEqual(diff, [
    { kind: 'same', line: 'Line A' },
    { kind: 'del', line: 'Line B' },
    { kind: 'add', line: 'Line C' },
  ]);
});

test('extended replay footer preserves structuredOutput, targetRecall, and dimSteerAxes without altering content hash', () => {
  const axes = { conciseness: 80, citationStrictness: 95, trapDepth: 35, formality: 60 };
  const withExtended = serializePlaygroundRunToMarkdown({
    title: 'Full State Roundtrip',
    systemInstruction: 'Use JSON.',
    prompt: 'List 3 metrics.',
    output: '{"metrics":["TTFT","TPOT","Recall"]}',
    createdAt: '2026-12-21T20:00:00Z',
    includeReplayFooter: true,
    replayMeta: {
      model: 'gemini-helium',
      thinkingLevel: 'high',
      structuredOutput: true,
      targetRecall: 0.92,
      dimSteerAxes: axes,
      branchId: 'A',
      sourceRevision: 7,
    },
  });
  const withoutFooter = serializePlaygroundRunToMarkdown({
    title: 'Full State Roundtrip',
    systemInstruction: 'Use JSON.',
    prompt: 'List 3 metrics.',
    output: '{"metrics":["TTFT","TPOT","Recall"]}',
    createdAt: '2026-12-21T20:00:00Z',
    includeReplayFooter: false,
  });

  assert.equal(computeNormalizedContentHash(withExtended), computeNormalizedContentHash(withoutFooter));
  const parsed = parseDriveMarkdownToPlayground(withExtended, 'full.md');
  const ops = buildDriveBridgeSnapshotOps({ branchId: 'A', parsed });
  assert.deepEqual(ops, [
    { op: 'replace', path: '/systemInstruction', value: 'Use JSON.' },
    { op: 'replace', path: '/prompt', value: 'List 3 metrics.' },
    { op: 'replace', path: '/branchA/outputText', value: '{"metrics":["TTFT","TPOT","Recall"]}' },
    { op: 'replace', path: '/structuredOutput', value: true },
    { op: 'replace', path: '/targetRecall', value: 0.92 },
    { op: 'replace', path: '/dimSteerAxes', value: axes },
  ]);
});

test('mergeDriveMarkdownThreeWay trims prefix/suffix so >200-line docs auto-merge localized edits without false conflicts', () => {
  const baseLines = Array.from({ length: 300 }, (_, i) => `Line ${i}: rule [src-${i % 5}]`);
  const localLines = [...baseLines];
  localLines[40] = 'Line 40: LOCAL EDIT A';
  localLines[220] = 'Line 220: LOCAL EDIT B';
  const remoteLines = [...baseLines];
  remoteLines[150] = 'Line 150: REMOTE EDIT';

  const result = mergeDriveMarkdownThreeWay({
    base: { systemInstruction: '', prompt: '', output: baseLines.join('\n') },
    local: { systemInstruction: '', prompt: '', output: localLines.join('\n') },
    remote: { systemInstruction: '', prompt: '', output: remoteLines.join('\n') },
  });

  assert.equal(result.hasConflicts, false);
  assert.equal(result.autoMergedCount, 1);
  const mergedLines = result.mergedSections.output.split('\n');
  assert.equal(mergedLines.length, 300);
  assert.equal(mergedLines[40], 'Line 40: LOCAL EDIT A');
  assert.equal(mergedLines[150], 'Line 150: REMOTE EDIT');
  assert.equal(mergedLines[220], 'Line 220: LOCAL EDIT B');

  // Verify single-line edit on a 500-line doc (250,000 cells untrimmed, 1 cell trimmed) merges cleanly
  const bigBase = Array.from({ length: 500 }, (_, i) => `Entry ${i}`);
  const bigLocal = [...bigBase];
  bigLocal[10] = 'Entry 10 local';
  const bigRemote = [...bigBase];
  bigRemote[490] = 'Entry 490 remote';

  const bigResult = mergeDriveMarkdownThreeWay({
    base: { systemInstruction: '', prompt: '', output: bigBase.join('\n') },
    local: { systemInstruction: '', prompt: '', output: bigLocal.join('\n') },
    remote: { systemInstruction: '', prompt: '', output: bigRemote.join('\n') },
  });
  assert.equal(bigResult.hasConflicts, false);
  const bigMerged = bigResult.mergedSections.output.split('\n');
  assert.equal(bigMerged[10], 'Entry 10 local');
  assert.equal(bigMerged[490], 'Entry 490 remote');
});

