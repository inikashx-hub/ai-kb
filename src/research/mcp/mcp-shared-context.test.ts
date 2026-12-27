import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SCS_READ_TOOL_DECLARATION,
  buildScsUri,
  computeScsPayloadDelta,
  createSharedContextStore,
  formatScsPointerMarker,
  isScsUri,
  parseScsUri,
} from './mcp-shared-context.js';

test('SCS URI builder and parser handle versioned and base scs:// pointers', () => {
  const base = buildScsUri({
    workspaceId: 'ws alpha',
    scope: 'task_poll',
    entryKey: 'task_run 42',
  });
  assert.equal(base, 'scs://ws_alpha/task_poll/task_run_42');
  assert.equal(isScsUri(base), true);

  const ver = buildScsUri({
    workspaceId: 'ws_alpha',
    scope: 'task_poll',
    entryKey: 'task_run_42',
    revision: 3,
  });
  assert.equal(ver, 'scs://ws_alpha/task_poll/task_run_42@v3');
  const parsed = parseScsUri(ver);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.workspaceId, 'ws_alpha');
  assert.equal(parsed.scope, 'task_poll');
  assert.equal(parsed.entryKey, 'task_run_42');
  assert.equal(parsed.revision, 3);
  assert.equal(parsed.baseUri, 'scs://ws_alpha/task_poll/task_run_42');

  const bad = parseScsUri('https://example.com/blob');
  assert.equal(bad.ok, false);
});

test('offloadPollUpdate deduplicates unchanged polls and computes compact field deltas', () => {
  const store = createSharedContextStore({ workspaceId: 'ws_demo' });

  const largeLogs = Array.from({ length: 18 }, (_, i) => `chunk-${i}: verifying ledger reconciliation batch`);
  const p1 = store.offloadPollUpdate({
    taskId: 'job-99',
    connectorId: 'worker-mcp',
    toolName: 'sync_ledger',
    status: 'working',
    pollNumber: 1,
    payload: {
      taskId: 'job-99',
      status: 'working',
      progressPct: 35,
      stage: 'fetching_rows',
      logs: largeLogs,
    },
  });
  assert.equal(p1.offloaded, true);
  assert.equal(p1.unchanged, false);
  assert.equal(p1.pointer.revision, 1);
  assert.equal(p1.pointer.versionedUri, 'scs://ws_demo/task_poll/task_job-99@v1');
  assert.ok(p1.bytesSaved > 300);

  // Poll 2: identical state -> SHA-256 dedup hit, revision stays v1, zero bloat
  const p2 = store.offloadPollUpdate({
    taskId: 'job-99',
    connectorId: 'worker-mcp',
    toolName: 'sync_ledger',
    status: 'working',
    pollNumber: 2,
    payload: {
      logs: largeLogs,
      stage: 'fetching_rows',
      progressPct: 35,
      status: 'working',
      taskId: 'job-99',
    },
  });
  assert.equal(p2.unchanged, true);
  assert.equal(p2.dedupHit, true);
  assert.equal(p2.pointer.revision, 1);
  assert.equal(p2.delta.kind, 'unchanged');

  // Poll 3: completed state -> v2 with structural delta
  const p3 = store.offloadPollUpdate({
    taskId: 'job-99',
    connectorId: 'worker-mcp',
    toolName: 'sync_ledger',
    status: 'completed',
    pollNumber: 3,
    payload: {
      taskId: 'job-99',
      status: 'completed',
      progressPct: 100,
      stage: 'done',
      reportId: 'rep_2026',
      logs: largeLogs,
    },
  });
  assert.equal(p3.unchanged, false);
  assert.equal(p3.pointer.revision, 2);
  assert.equal(p3.delta.kind, 'json_diff');
  assert.ok(p3.delta.changedKeys.includes('status'));
  assert.ok(p3.delta.changedKeys.includes('progressPct'));
  assert.ok(p3.delta.addedKeys.includes('reportId'));

  const stats = store.getStats();
  assert.equal(stats.entriesCount, 1);
  assert.equal(stats.pollPayloadsOffloaded, 3);
  assert.equal(stats.pollUnchangedHits, 1);
  assert.equal(stats.pollDeltaHits, 1);
  assert.ok(stats.savedPct > 50);

  // Delta read between v1 and v2 + selective jsonPath read
  const readDelta = store.read(p3.pointer.versionedUri, {
    fromRevision: 1,
    jsonPath: 'logs[0:2]',
  });
  assert.equal(readDelta.ok, true);
  assert.equal(readDelta.mode, 'json_path');
  assert.deepEqual(readDelta.value, largeLogs.slice(0, 2));
  assert.equal(readDelta.delta?.kind, 'json_diff');
  assert.equal(readDelta.delta?.previousRevision, 1);
});

test('SharedContextStore enforces CaMeL quarantine fail-closed and snapshots cleanly', () => {
  const store = createSharedContextStore({ workspaceId: 'ws_sec' });
  const off = store.offloadToolPayload({
    scope: 'mcp_tool',
    entryKey: 'web_fetch_1',
    toolName: 'web_extract',
    connectorId: 'ext-browser',
    quarantined: true,
    varHandle: '$cap_var_abc123',
    payload: { title: 'Untrusted Page', body: 'x'.repeat(2000) },
  });
  assert.equal(off.offloaded, true);
  const marker = formatScsPointerMarker(off.pointer);
  assert.ok(marker.includes('CaMeL=$cap_var_abc123'));

  const blocked = store.read(off.pointer.versionedUri);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.quarantined, true);

  const allowed = store.read(off.pointer.versionedUri, { allowQuarantined: true, startLine: 1, endLine: 2 });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.mode, 'line_range');

  // Rehydrate from snapshot preserves entries and stats
  const snap = store.exportSnapshot();
  const rehydrated = createSharedContextStore({ workspaceId: 'ws_sec', initialSnapshot: snap });
  assert.equal(rehydrated.getStats().entriesCount, 1);
  assert.ok(rehydrated.buildManifest().includes('scs://ws_sec/mcp_tool/web_fetch_1@v1'));
  assert.ok(rehydrated.buildManifest({ maxChars: Number.NaN }).includes('scs://ws_sec/mcp_tool/web_fetch_1@v1'));
  assert.equal(SCS_READ_TOOL_DECLARATION.name, 'scs_read');
});

test('computeScsPayloadDelta handles text diffs cleanly', () => {
  const delta = computeScsPayloadDelta(
    'line1\nline2',
    'line1\nline2\nline3\nline4',
    'aaa',
    'bbb',
    1,
    2
  );
  assert.equal(delta.kind, 'text_diff');
  assert.equal(delta.addedLinesCount, 2);
  assert.equal(delta.removedLinesCount, 0);
});

test('SharedContextStore blocks prototype-chain jsonPath lookups and preserves LRU eviction order', () => {
  const store = createSharedContextStore({ workspaceId: 'ws_lru', maxEntries: 8 });
  const entry = store.write('doc_1', { ok: true, nested: { count: 4 } }, { scope: 'context' });
  for (const badPath of ['__proto__', 'constructor', 'prototype', 'toString', 'nested.constructor']) {
    const res = store.read(entry.pointer.versionedUri, { jsonPath: badPath });
    assert.equal(res.ok, false);
  }
  const goodRes = store.read(entry.pointer.versionedUri, { jsonPath: 'nested.count' });
  assert.equal(goodRes.ok, true);
  assert.equal(goodRes.value, 4);

  // Fill to cap (8), refresh doc_1, then write doc_9 -> doc_2 should be evicted, doc_1 retained
  for (let i = 2; i <= 8; i += 1) {
    store.write(`doc_${i}`, { idx: i }, { scope: 'context' });
  }
  store.write('doc_1', { ok: true, touched: true }, { scope: 'context' });
  store.write('doc_9', { idx: 9 }, { scope: 'context' });

  const stats = store.getStats();
  assert.equal(stats.entriesCount, 8);
  assert.equal(store.read('doc_1').ok, true);
  assert.equal(store.read('doc_2').ok, false);
  assert.equal(store.read('doc_9').ok, true);
});

test('P1 regression SCS-04: oversized JSON payloads stay valid and queryable via jsonPath', () => {
  const store = createSharedContextStore({ workspaceId: 'ws_big' });
  const bigObj = {
    items: Array.from({ length: 3000 }, (_, i) => ({
      id: i,
      text: 'constitutional law study card payload '.repeat(2),
    })),
  };
  const written = store.write('big_json', bigObj);
  const jp = store.read(written.pointer.uri, { jsonPath: 'items[0].id' });
  assert.equal(jp.ok, true);
  assert.equal(jp.value, 0);
  const full = store.read(written.pointer.uri, { maxChars: 32_000 });
  assert.equal(full.ok, true);
  assert.ok(written.bytesOriginal <= 240_000);
});

test('P2 regression CC-03/SCS-01/SCS-02: lowercase tool schema types, UTF-8 byte counting, and scoped clear counters', () => {
  // CC-03: lowercase JSON Schema types
  assert.equal(SCS_READ_TOOL_DECLARATION.parameters.type, 'object');
  assert.equal(SCS_READ_TOOL_DECLARATION.parameters.properties.uri.type, 'string');
  assert.equal(SCS_READ_TOOL_DECLARATION.parameters.properties.startLine.type, 'integer');

  // SCS-01: Devanagari/emoji payloads count UTF-8 bytes instead of UTF-16 code units
  const store = createSharedContextStore({ workspaceId: 'ws_utf8' });
  const hindiText = 'भारत का संविधान '.repeat(20);
  const w1 = store.write('hindi_note', { text: hindiText }, { scope: 'mcp_tool' });
  const expectedUtf8Bytes = new TextEncoder().encode(JSON.stringify({ text: hindiText }, null, 2)).byteLength;
  assert.equal(w1.bytesOriginal, expectedUtf8Bytes);
  assert.ok(w1.bytesOriginal > hindiText.length);

  // SCS-02: scoped clear adjusts aggregate counters
  const w2 = store.write('ctx_note', { msg: 'hello' }, { scope: 'context' });
  assert.equal(store.getStats().entriesCount, 2);
  assert.equal(store.getStats().writesCount, 2);
  store.read(w1.pointer.uri);
  assert.equal(store.getStats().readsCount, 1);

  store.clear('mcp_tool');
  const afterPartial = store.getStats();
  assert.equal(afterPartial.entriesCount, 1);
  assert.equal(afterPartial.writesCount, 1);
  assert.equal(afterPartial.readsCount, 0);
  assert.equal(afterPartial.totalOriginalBytes, w2.bytesOriginal);

  store.clear('context');
  const afterAll = store.getStats();
  assert.equal(afterAll.entriesCount, 0);
  assert.equal(afterAll.writesCount, 0);
  assert.equal(afterAll.totalOriginalBytes, 0);
  assert.equal(afterAll.totalPointerBytes, 0);
});

test('P3 regression SCS-03: read() promotes entry so eviction is true LRU rather than FIFO-by-write', () => {
  const store = createSharedContextStore({ workspaceId: 'ws_true_lru', maxEntries: 8 });
  for (let i = 0; i < 8; i += 1) {
    store.write(`k${i}`, { idx: i }, { scope: 'context' });
  }
  // Read k0 twice so it becomes most recently used
  assert.equal(store.read('k0').ok, true);
  assert.equal(store.read('k0').ok, true);
  // Adding k8 must evict k1 (least recently used), retaining k0
  store.write('k8', { idx: 8 }, { scope: 'context' });
  assert.equal(store.getStats().entriesCount, 8);
  assert.equal(store.read('k0').ok, true);
  assert.equal(store.read('k1').ok, false);
  assert.equal(store.read('k8').ok, true);
});

