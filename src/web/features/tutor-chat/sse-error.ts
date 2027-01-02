export interface StreamFailureContext {
  toolEventCount?: number;
  hasPartialText?: boolean;
  isTruncated?: boolean;
}

export function isStreamTransportErrorMessage(raw: string): boolean {
  const low = String(raw || '').toLowerCase();
  return (
    low.includes('error in input stream') ||
    low.includes('incomplete chunked') ||
    low.includes('network error') ||
    low.includes('networkerror') ||
    low.includes('failed to fetch') ||
    low.includes('load failed') ||
    low.includes('body stream') ||
    low.includes('stream closed') ||
    low.includes('terminated')
  );
}

/**
 * Turn opaque browser ReadableStream / transport errors into clear, honest user copy
 * while preserving the underlying reason and any tool-execution context.
 */
export function formatStreamFailureMessage(
  err: unknown,
  ctx: StreamFailureContext = {}
): string {
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message?: unknown }).message || '')
        : String(err || '');
  const cleanMsg = rawMsg.trim() || 'network error';
  const toolCount = Math.max(0, Number(ctx.toolEventCount) || 0);
  const stepPhrase = toolCount > 0 ? ` after ${toolCount} tool step${toolCount === 1 ? '' : 's'}` : '';

  if (ctx.isTruncated) {
    if (ctx.hasPartialText) {
      return `\n\n> Connection closed early${stepPhrase} before the response finished. Resend to retry.`;
    }
    return `Connection closed early${stepPhrase} before the final answer finished streaming. Check your connection and resend to retry.`;
  }

  if (isStreamTransportErrorMessage(cleanMsg)) {
    if (ctx.hasPartialText) {
      return `\n\n> Connection interrupted mid-response (${cleanMsg}). Resend to continue.`;
    }
    return `Connection interrupted${stepPhrase} before the final answer finished streaming (${cleanMsg}). Check your connection and resend to retry.`;
  }

  if (ctx.hasPartialText) {
    return `\n\n> Stream error (${cleanMsg}).`;
  }
  return `Request failed: ${cleanMsg}`;
}

/**
 * Drain SSE `data:` lines from an accumulated buffer. When `flush` is true, also
 * emit the final trailing line even if the stream ended without a newline.
 */
export function extractSseDataLines(
  buffer: string,
  flush = false
): { dataLines: string[]; remainder: string } {
  const parts = String(buffer || '').split('\n');
  const remainder = flush ? '' : parts.pop() || '';
  const dataLines: string[] = [];
  for (const rawLine of parts) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    dataLines.push(payload);
  }
  return { dataLines, remainder };
}

export interface BackgroundJobStatusInput {
  status?: string;
  retryCount?: number;
  maxRetries?: number;
  nextRetryAtMs?: number;
  error?: string;
}

export function formatBackgroundJobStatusText(
  job: BackgroundJobStatusInput | null | undefined,
  nowMs = Date.now()
): string {
  if (!job) return '';
  const status = String(job.status || '').toLowerCase();
  const retryCount = Math.max(0, Math.floor(Number(job.retryCount) || 0));
  const maxRetries = Math.max(0, Math.floor(Number(job.maxRetries) || 0));
  const nextRetryAtMs = Math.max(0, Math.floor(Number(job.nextRetryAtMs) || 0));
  const attemptLabel = maxRetries > 0 ? `attempt ${retryCount}/${maxRetries}` : `attempt ${retryCount}`;
  const errNote = String(job.error || '').trim();

  if (status === 'queued' && (retryCount > 0 || nextRetryAtMs > nowMs)) {
    const remSec = nextRetryAtMs > nowMs ? Math.max(1, Math.ceil((nextRetryAtMs - nowMs) / 1000)) : 0;
    const retryWhen = remSec > 0 ? `retrying in ~${remSec}s` : 'retrying shortly';
    const base = `> Cooldown active (${attemptLabel}) — ${retryWhen}. You can switch off your phone; this task will keep running on the server.`;
    return errNote ? `${base}\n> Last error: ${errNote}` : base;
  }
  if (status === 'queued') {
    return '> Queued on the server. You can switch off your phone; this task will run automatically.';
  }
  if (status === 'running' && retryCount > 0) {
    return `> Retrying in background (${attemptLabel})... Safe to switch off your phone.`;
  }
  if (status === 'running') {
    return '> Running in background on the server. Safe to lock or switch off your phone.';
  }
  return '';
}

export function computeBackgroundPollDelayMs(
  job: BackgroundJobStatusInput | null | undefined,
  nowMs = Date.now()
): number {
  const status = String(job?.status || '').toLowerCase();
  const nextRetryAtMs = Math.max(0, Math.floor(Number(job?.nextRetryAtMs) || 0));
  if (status === 'queued' && nextRetryAtMs > nowMs) {
    return Math.max(1500, Math.min(5000, nextRetryAtMs - nowMs));
  }
  if (status === 'queued') return 2500;
  return 1200;
}

