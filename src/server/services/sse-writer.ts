import type { Response } from 'express';

export interface SseWriterLike {
  write: (chunk: string) => boolean;
  end: () => void;
  setHeader: (name: string, value: string) => void;
  flushHeaders?: () => void;
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  writableEnded?: boolean;
  destroyed?: boolean;
}

export interface SafeSseController {
  isAborted: () => boolean;
  isWritable: () => boolean;
  writeRaw: (rawFrame: string) => boolean;
  writeEvent: (payload: Record<string, unknown>) => boolean;
  writeErrorAndEnd: (message: string) => void;
  end: () => void;
  startKeepalive: (intervalMs?: number) => () => void;
}

/**
 * Safely serialize SSE payloads so circular references or BigInts cannot throw
 * mid-stream after headers are flushed (which would abruptly reset chunked SSE).
 */
export function safeStringifySsePayload(payload: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(payload, (_key, value: unknown) => {
      if (typeof value === 'bigint') return value.toString();
      if (value && typeof value === 'object') {
        if (seen.has(value)) return '[Circular]';
        seen.add(value);
      }
      return value;
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return JSON.stringify({ error: `Failed to serialize stream event: ${msg.slice(0, 200)}` });
  }
}

export function createSseStreamController(
  res: Response | SseWriterLike,
  opts: {
    onAbort?: () => void;
    onWriteError?: (err: unknown) => void;
    keepaliveMs?: number;
  } = {}
): SafeSseController {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let aborted = false;
  const markAborted = () => {
    if (aborted) return;
    aborted = true;
    opts.onAbort?.();
  };

  res.on?.('close', () => {
    if (!res.writableEnded) markAborted();
  });
  res.on?.('error', (err: unknown) => {
    opts.onWriteError?.(err);
    markAborted();
  });

  const isWritable = () => !aborted && !res.writableEnded && !res.destroyed;

  const writeRaw = (rawFrame: string): boolean => {
    if (!isWritable()) return false;
    try {
      res.write(rawFrame);
      return true;
    } catch (err) {
      opts.onWriteError?.(err);
      markAborted();
      return false;
    }
  };

  const writeEvent = (payload: Record<string, unknown>): boolean => {
    if (!isWritable()) return false;
    const serialized = safeStringifySsePayload(payload);
    return writeRaw(`data: ${serialized}\n\n`);
  };

  const end = () => {
    if (res.writableEnded || res.destroyed) return;
    try {
      res.end();
    } catch (err) {
      opts.onWriteError?.(err);
    }
  };

  const writeErrorAndEnd = (message: string) => {
    const cleanMsg = String(message || 'Stream failed unexpectedly').trim().slice(0, 600);
    writeEvent({ error: cleanMsg });
    end();
  };

  const startKeepalive = (intervalMs = opts.keepaliveMs ?? 4000): (() => void) => {
    const timer = setInterval(() => {
      if (isWritable()) {
        writeRaw(': keepalive\n\n');
      }
    }, Math.max(1000, intervalMs));
    return () => clearInterval(timer);
  };

  writeRaw(': connected\n\n');

  return {
    isAborted: () => aborted,
    isWritable,
    writeRaw,
    writeEvent,
    writeErrorAndEnd,
    end,
    startKeepalive,
  };
}
