import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  createSseStreamController,
  safeStringifySsePayload,
  type SseWriterLike,
} from './sse-writer.js';

function makeMockResponse(opts: { throwOnWrite?: Error } = {}) {
  const emitter = new EventEmitter();
  const headers: Record<string, string> = {};
  const chunks: string[] = [];
  let flushed = false;
  let ended = false;
  let destroyed = false;

  const res: SseWriterLike & {
    headers: Record<string, string>;
    chunks: string[];
    isFlushed: () => boolean;
    emit: (event: string, ...args: unknown[]) => boolean;
    setDestroyed: (val: boolean) => void;
  } = {
    headers,
    chunks,
    isFlushed: () => flushed,
    emit: (event: string, ...args: unknown[]) => emitter.emit(event, ...args),
    setDestroyed: (val: boolean) => {
      destroyed = val;
    },
    get writableEnded() {
      return ended;
    },
    get destroyed() {
      return destroyed;
    },
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    flushHeaders() {
      flushed = true;
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      return emitter.on(event, listener);
    },
    write(chunk: string) {
      if (opts.throwOnWrite) throw opts.throwOnWrite;
      chunks.push(chunk);
      return true;
    },
    end() {
      ended = true;
      emitter.emit('close');
    },
  };

  return res;
}

test('safeStringifySsePayload handles normal, BigInt, and circular values', () => {
  assert.equal(safeStringifySsePayload({ ok: true, count: 2 }), '{"ok":true,"count":2}');
  assert.equal(safeStringifySsePayload({ big: 42n }), '{"big":"42"}');

  const circular: Record<string, unknown> = { name: 'node' };
  circular.self = circular;
  assert.equal(
    safeStringifySsePayload(circular),
    '{"name":"node","self":"[Circular]"}'
  );
});

test('createSseStreamController sets unbuffered SSE headers and sends initial connected comment', () => {
  const res = makeMockResponse();
  const sse = createSseStreamController(res);

  assert.equal(res.headers['Content-Type'], 'text/event-stream; charset=utf-8');
  assert.equal(res.headers['Cache-Control'], 'no-cache, no-transform');
  assert.equal(res.headers['Connection'], 'keep-alive');
  assert.equal(res.headers['X-Accel-Buffering'], 'no');
  assert.equal(res.isFlushed(), true);
  assert.equal(sse.isAborted(), false);
  assert.equal(sse.isWritable(), true);
  assert.deepEqual(res.chunks, [': connected\n\n']);

  assert.equal(sse.writeEvent({ chunk: 'hello' }), true);
  assert.equal(res.chunks[1], 'data: {"chunk":"hello"}\n\n');

  sse.writeErrorAndEnd('Upstream 503');
  assert.equal(res.chunks[2], 'data: {"error":"Upstream 503"}\n\n');
  assert.equal(res.writableEnded, true);
  assert.equal(sse.isWritable(), false);
  assert.equal(sse.writeEvent({ chunk: 'after-end' }), false);
  assert.equal(res.chunks.length, 3);
});

test('createSseStreamController absorbs write errors and marks stream aborted', () => {
  const writeErrors: unknown[] = [];
  let abortCalls = 0;
  const res = makeMockResponse({ throwOnWrite: new Error('EPIPE') });

  const sse = createSseStreamController(res, {
    onAbort: () => {
      abortCalls += 1;
    },
    onWriteError: (err) => {
      writeErrors.push(err);
    },
  });

  // Initial `: connected` write threw EPIPE and should have aborted cleanly without throwing
  assert.equal(sse.isAborted(), true);
  assert.equal(sse.isWritable(), false);
  assert.equal(abortCalls, 1);
  assert.equal(writeErrors.length, 1);
  assert.equal(sse.writeEvent({ chunk: 'ignored' }), false);
  assert.equal(writeErrors.length, 1);
});

test('createSseStreamController marks aborted on premature close and stops keepalive timer', async () => {
  let abortCalls = 0;
  const res = makeMockResponse();
  const sse = createSseStreamController(res, {
    onAbort: () => {
      abortCalls += 1;
    },
  });

  const stopKeepalive = sse.startKeepalive(1000);
  assert.equal(typeof stopKeepalive, 'function');
  stopKeepalive();

  res.emit('close');
  assert.equal(sse.isAborted(), true);
  assert.equal(abortCalls, 1);
  assert.equal(sse.isWritable(), false);
  assert.equal(sse.writeEvent({ chunk: 'late' }), false);
});
