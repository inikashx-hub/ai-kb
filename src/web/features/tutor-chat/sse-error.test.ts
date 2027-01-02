import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBackgroundPollDelayMs,
  extractSseDataLines,
  formatBackgroundJobStatusText,
  formatStreamFailureMessage,
  isStreamTransportErrorMessage,
} from './sse-error.js';

test('isStreamTransportErrorMessage detects browser ReadableStream and network transport errors', () => {
  assert.equal(isStreamTransportErrorMessage('Error in input stream'), true);
  assert.equal(isStreamTransportErrorMessage('network error: incomplete chunked encoding'), true);
  assert.equal(isStreamTransportErrorMessage('Failed to fetch'), true);
  assert.equal(isStreamTransportErrorMessage('body stream already read'), true);
  assert.equal(isStreamTransportErrorMessage('Gemini (503): high demand'), false);
  assert.equal(isStreamTransportErrorMessage('Invalid API key'), false);
});

test('formatStreamFailureMessage formats transport errors with tool step context and partial text handling', () => {
  const noTools = formatStreamFailureMessage(new Error('Error in input stream'), {
    toolEventCount: 0,
    hasPartialText: false,
  });
  assert.match(noTools, /Connection interrupted before the final answer finished streaming/i);
  assert.match(noTools, /Error in input stream/);

  const withTools = formatStreamFailureMessage(new Error('Error in input stream'), {
    toolEventCount: 2,
    hasPartialText: false,
  });
  assert.match(withTools, /after 2 tool steps/);
  assert.match(withTools, /Error in input stream/);

  const withOneTool = formatStreamFailureMessage(new Error('Error in input stream'), {
    toolEventCount: 1,
    hasPartialText: false,
  });
  assert.match(withOneTool, /after 1 tool step /);

  const partial = formatStreamFailureMessage(new Error('Error in input stream'), {
    toolEventCount: 2,
    hasPartialText: true,
  });
  assert.match(partial, /^\n\n> Connection interrupted mid-response/);

  const truncatedNoText = formatStreamFailureMessage(new Error('ignored'), {
    toolEventCount: 2,
    hasPartialText: false,
    isTruncated: true,
  });
  assert.match(truncatedNoText, /Connection closed early after 2 tool steps/i);

  const truncatedWithText = formatStreamFailureMessage(new Error('ignored'), {
    toolEventCount: 2,
    hasPartialText: true,
    isTruncated: true,
  });
  assert.match(truncatedWithText, /^\n\n> Connection closed early after 2 tool steps/i);

  const nonTransport = formatStreamFailureMessage(new Error('Gemini (503): overload'), {
    toolEventCount: 0,
    hasPartialText: false,
  });
  assert.equal(nonTransport, 'Request failed: Gemini (503): overload');
});

test('extractSseDataLines handles CRLF, chunk remainders, comments, [DONE], and EOF flush', () => {
  const chunk1 = ': connected\r\n\r\ndata: {"chunk":"hel"}\r\n: keepalive\n\ndata: {"ch';
  const res1 = extractSseDataLines(chunk1, false);
  assert.deepEqual(res1.dataLines, ['{"chunk":"hel"}']);
  assert.equal(res1.remainder, 'data: {"ch');

  const chunk2 = `${res1.remainder}unk":"lo"}\n\ndata: [DONE]\n\ndata: {"done":true}`;
  const res2 = extractSseDataLines(chunk2, false);
  assert.deepEqual(res2.dataLines, ['{"chunk":"lo"}']);
  assert.equal(res2.remainder, 'data: {"done":true}');

  const flushed = extractSseDataLines(res2.remainder, true);
  assert.deepEqual(flushed.dataLines, ['{"done":true}']);
  assert.equal(flushed.remainder, '');
});

test('formatBackgroundJobStatusText and computeBackgroundPollDelayMs handle cooldown and running states', () => {
  const nowMs = 1_700_000_000_000;
  const cooling = formatBackgroundJobStatusText(
    {
      status: 'queued',
      retryCount: 2,
      maxRetries: 6,
      nextRetryAtMs: nowMs + 28_000,
      error: 'Gemini (503): high demand',
    },
    nowMs
  );
  assert.match(cooling, /Cooldown active \(attempt 2\/6\)/);
  assert.match(cooling, /retrying in ~28s/);
  assert.match(cooling, /switch off your phone/i);
  assert.match(cooling, /Gemini \(503\): high demand/);

  const queued = formatBackgroundJobStatusText({ status: 'queued' }, nowMs);
  assert.match(queued, /Queued on the server/i);

  const retrying = formatBackgroundJobStatusText({ status: 'running', retryCount: 2, maxRetries: 6 }, nowMs);
  assert.match(retrying, /Retrying in background \(attempt 2\/6\)/);

  const running = formatBackgroundJobStatusText({ status: 'running' }, nowMs);
  assert.match(running, /Running in background on the server/i);

  assert.equal(computeBackgroundPollDelayMs({ status: 'running' }, nowMs), 1200);
  assert.equal(computeBackgroundPollDelayMs({ status: 'queued' }, nowMs), 2500);
  assert.equal(computeBackgroundPollDelayMs({ status: 'queued', nextRetryAtMs: nowMs + 30_000 }, nowMs), 5000);
  assert.equal(computeBackgroundPollDelayMs({ status: 'queued', nextRetryAtMs: nowMs + 500 }, nowMs), 1500);
});
