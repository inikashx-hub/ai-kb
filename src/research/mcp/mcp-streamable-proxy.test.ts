import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROXY_EXECUTION_TIERS,
  classifyMcpToolAccess,
  createJsonRpcIdMultiplexer,
  formatUnifiedProxyResponse,
  normalizeProxyExecutionTier,
  parseUnifiedProxyRequest,
  resolveProxyExecutionPlan,
} from './mcp-streamable-proxy';

test('normalizeProxyExecutionTier honors direct/confirm/sandbox with safe defaults', () => {
  assert.deepEqual([...PROXY_EXECUTION_TIERS], ['direct', 'confirm', 'sandbox']);
  assert.equal(normalizeProxyExecutionTier('CONFIRM'), 'confirm');
  assert.equal(normalizeProxyExecutionTier('sandbox'), 'sandbox');
  assert.equal(normalizeProxyExecutionTier('direct'), 'direct');
  assert.equal(normalizeProxyExecutionTier('unknown', { proxyExecutionTier: 'sandbox' }), 'sandbox');
  assert.equal(normalizeProxyExecutionTier('', null), 'direct');
});

test('createJsonRpcIdMultiplexer resolves concurrent out-of-order responses by JSON-RPC id', async () => {
  const serverEvents: any[] = [];
  const mux = createJsonRpcIdMultiplexer({
    defaultTimeoutMs: 2_000,
    onServerMessage: msg => serverEvents.push(msg),
  });
  const sent: string[] = [];

  const p1 = mux.dispatch(line => sent.push(line), { method: 'tools/call', params: { name: 'slow_op' } });
  const p2 = mux.dispatch(line => sent.push(line), { method: 'tools/call', params: { name: 'fast_op' } });
  assert.equal(mux.size(), 2);

  // Feed an unsolicited notification AND out-of-order responses in chunked pieces
  mux.feedChunk('{"jsonrpc":"2.0","method":"notifications/resources/updated","params":{"uri":"file://a"}}\n');
  mux.feedChunk('{"jsonrpc":"2.0","id":2,"result":{"ok":"second"}}');
  assert.equal(mux.size(), 2);
  mux.feedChunk('\n{"jsonrpc":"2.0","id":1,"result":{"ok":"first"}}\n');

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { jsonrpc: '2.0', id: 1, result: { ok: 'first' } });
  assert.deepEqual(r2, { jsonrpc: '2.0', id: 2, result: { ok: 'second' } });
  assert.equal(mux.size(), 0);
  assert.equal(serverEvents.length, 1);
  assert.equal(serverEvents[0].method, 'notifications/resources/updated');
  const stats = mux.getStats();
  assert.equal(stats.resolvedCount, 2);
  assert.equal(stats.outOfOrderCount, 1);
  assert.equal(stats.serverMessagesCount, 1);
});

test('createJsonRpcIdMultiplexer handles timeouts, aborts, and rejectAll cleanup', async () => {
  const mux = createJsonRpcIdMultiplexer({ defaultTimeoutMs: 60 });
  const timedOutP = mux.dispatch(() => {}, { id: 't1', method: 'ping', timeoutMs: 30 });
  await assert.rejects(timedOutP, /timed out/i);
  assert.equal(mux.size(), 0);

  const ac = new AbortController();
  const abortedP = mux.dispatch(() => {}, { id: 'a1', method: 'tools/list', timeoutMs: 5_000, signal: ac.signal });
  ac.abort();
  await assert.rejects(abortedP, /aborted/i);
  assert.equal(mux.size(), 0);

  const pendingClose = mux.dispatch(() => {}, { id: 'c1', method: 'tools/call', timeoutMs: 5_000 });
  const rejectedCount = mux.rejectAll('stdio exited');
  assert.equal(rejectedCount, 1);
  await assert.rejects(pendingClose, /stdio exited/);
});

test('createJsonRpcIdMultiplexer bounds unterminated line buffers and recovers for subsequent frames', async () => {
  const malformed: Array<{ line: string; err: unknown }> = [];
  const mux = createJsonRpcIdMultiplexer({
    maxLineBufferBytes: 1024,
    onMalformedLine: (line, err) => malformed.push({ line, err }),
  });

  mux.feedChunk('x'.repeat(2048));
  assert.equal(malformed.length, 1);
  assert.match(String(malformed[0].err), /exceeded 1024/i);

  const p = mux.dispatch(() => {}, { id: 'ok1', method: 'ping', timeoutMs: 2_000 });
  mux.feedChunk('{"jsonrpc":"2.0","id":"ok1","result":{"pong":true}}\n');
  const res = await p;
  assert.deepEqual(res, { jsonrpc: '2.0', id: 'ok1', result: { pong: true } });
});

test('resolveProxyExecutionPlan enforces direct / confirm / sandbox 3-tier execution policy', () => {
  const conn = { id: 'local-notes', name: 'Local Notes', writePolicy: 'ask', proxyExecutionTier: 'confirm' };

  // Discovery passes regardless of confirm tier
  const discPlan = resolveProxyExecutionPlan({ connector: conn, method: 'tools/list' });
  assert.equal(discPlan.decision, 'execute');
  assert.equal(discPlan.tier, 'confirm');

  // Unconfirmed tools/call pauses behind confirm challenge
  const pausePlan = resolveProxyExecutionPlan({
    connector: conn,
    method: 'tools/call',
    rawToolName: 'write_note',
    args: { text: 'hello' },
    confirmed: false,
  });
  assert.equal(pausePlan.decision, 'confirm_required');
  assert.equal(pausePlan.confirmChallenge?.toolName, 'write_note');

  // Retrying with confirmed=true proceeds cleanly
  const confirmedPlan = resolveProxyExecutionPlan({
    connector: conn,
    method: 'tools/call',
    rawToolName: 'write_note',
    args: { text: 'hello' },
    confirmed: true,
  });
  assert.equal(confirmedPlan.decision, 'execute');
  assert.equal(confirmedPlan.confirmed, true);

  // Explicit override to direct or sandbox works
  const directPlan = resolveProxyExecutionPlan({
    connector: conn,
    method: 'tools/call',
    rawToolName: 'write_note',
    requestedTier: 'direct',
  });
  assert.equal(directPlan.decision, 'execute');
  assert.equal(directPlan.tier, 'direct');
  assert.equal(directPlan.sandboxed, false);

  const sandboxPlan = resolveProxyExecutionPlan({
    connector: conn,
    method: 'tools/call',
    rawToolName: 'write_note',
    requestedTier: 'sandbox',
  });
  assert.equal(sandboxPlan.decision, 'execute');
  assert.equal(sandboxPlan.tier, 'sandbox');
  assert.equal(sandboxPlan.sandboxed, true);

  // Read-only connector still blocks writes across tiers
  const denyPlan = resolveProxyExecutionPlan({
    connector: { ...conn, writePolicy: 'deny' },
    method: 'tools/call',
    rawToolName: 'delete_note',
    accessLevel: 'write',
    requestedTier: 'direct',
  });
  assert.equal(denyPlan.decision, 'block');
});

test('parseUnifiedProxyRequest normalizes JSON-RPC, REST shorthand, and batches uniformly', () => {
  const restParsed = parseUnifiedProxyRequest(
    {
      serverId: 'study-actions',
      toolName: 'log_study_action',
      args: { subject: 'Quant', topic: 'DI' },
      executionTier: 'sandbox',
      confirmed: true,
    },
    { headerSessionId: 'sess-1' }
  );
  assert.equal(restParsed.ok, true);
  assert.equal(restParsed.isBatch, false);
  assert.equal(restParsed.items[0].isRestMode, true);
  assert.equal(restParsed.items[0].method, 'tools/call');
  assert.equal(restParsed.items[0].serverId, 'study-actions');
  assert.equal(restParsed.items[0].executionTier, 'sandbox');
  assert.equal(restParsed.items[0].confirmed, true);
  assert.equal(restParsed.items[0].sessionId, 'sess-1');

  const batchParsed = parseUnifiedProxyRequest(
    [
      { jsonrpc: '2.0', id: 10, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 11, method: 'resources/read', params: { uri: 'study://weak-radar' } },
    ],
    { routeServerId: 'study-actions' }
  );
  assert.equal(batchParsed.ok, true);
  assert.equal(batchParsed.isBatch, true);
  assert.equal(batchParsed.items.length, 2);
  assert.equal(batchParsed.items[0].serverId, 'study-actions');
  assert.equal(batchParsed.items[1].method, 'resources/read');

  const resp = formatUnifiedProxyResponse({
    id: 10,
    isRestMode: true,
    result: { tools: [] },
    executionMeta: { executionTier: 'direct', sandboxed: false },
  });
  assert.equal((resp as any).ok, true);
  assert.equal((resp as any).id, 10);
  assert.equal((resp as any).result._meta.executionTier, 'direct');
});

test('P1 regression PX-01/PX-02/CC-01: write-before-read classification, deny enforcement, and timeout clamping', async () => {
  assert.equal(classifyMcpToolAccess({ name: 'get_and_delete' }), 'write');
  assert.equal(classifyMcpToolAccess({ name: 'read_record_update' }), 'write');
  assert.equal(classifyMcpToolAccess({ name: 'delete_repo' }), 'write');
  assert.equal(classifyMcpToolAccess({ name: 'list_notes' }), 'read');

  const blocked = resolveProxyExecutionPlan({
    connector: { id: 'gh', name: 'GH', writePolicy: 'deny', proxyExecutionTier: 'direct' },
    method: 'tools/call',
    rawToolName: 'delete_repo',
    toolMeta: { name: 'delete_repo' },
  });
  assert.equal(blocked.decision, 'block');

  const blockedCompound = resolveProxyExecutionPlan({
    connector: { id: 'gh', name: 'GH', writePolicy: 'deny', proxyExecutionTier: 'direct' },
    method: 'tools/call',
    rawToolName: 'get_and_delete',
  });
  assert.equal(blockedCompound.decision, 'block');

  // timeoutMs > 2^31-1 must clamp instead of overflowing Node setTimeout to 1ms
  const mux = createJsonRpcIdMultiplexer();
  let timedOutEarly = false;
  const p = mux.register(1, { method: 'slow_op', timeoutMs: 3_000_000_000 });
  p.catch(() => {
    timedOutEarly = true;
  });
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(timedOutEarly, false);
  assert.equal(mux.size(), 1);
  mux.rejectAll('cleanup');
  await assert.rejects(p, /cleanup/);
});

test('P2 regression PX-03: parseUnifiedProxyRequest rejects batches over 20 items with -32600', () => {
  const batch20 = Array.from({ length: 20 }, (_, i) => ({
    jsonrpc: '2.0',
    id: i + 1,
    method: 'tools/list',
    params: {},
  }));
  const ok20 = parseUnifiedProxyRequest(batch20);
  assert.equal(ok20.ok, true);
  assert.equal(ok20.items.length, 20);

  const batch25 = Array.from({ length: 25 }, (_, i) => ({
    jsonrpc: '2.0',
    id: i + 1,
    method: 'tools/list',
    params: {},
  }));
  const err25 = parseUnifiedProxyRequest(batch25);
  assert.equal(err25.ok, false);
  assert.equal(err25.isBatch, true);
  assert.equal(err25.items.length, 0);
  assert.equal(err25.error?.code, -32600);
});

