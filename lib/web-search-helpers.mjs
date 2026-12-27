// Shared constants, PDF safe inflate, Gemini key/client helpers, and TTL LRU cache.

import zlib from "node:zlib";
import { GoogleGenAI } from "@google/genai";
import { isVertexExpressKey } from "../server-keys.mjs";

export const SEARCH_MODEL = "gemini-4-hydrogen";

const PDF_MAX_COMPRESSED_STREAM_BYTES = 2 * 1024 * 1024;
const PDF_MAX_DECOMPRESSED_STREAM_BYTES = 2 * 1024 * 1024;

export function safePdfInflate(compressedBytes) {
  if (!compressedBytes || !compressedBytes.length) return null;
  if (compressedBytes.length > PDF_MAX_COMPRESSED_STREAM_BYTES) return null;
  try {
    return zlib.inflateSync(compressedBytes, { maxOutputLength: PDF_MAX_DECOMPRESSED_STREAM_BYTES });
  } catch {
    try {
      return zlib.inflateRawSync(compressedBytes, { maxOutputLength: PDF_MAX_DECOMPRESSED_STREAM_BYTES });
    } catch {
      return null;
    }
  }
}

export function buildDefaultOrderedKeyEntries(keys = []) {
  return (Array.isArray(keys) ? keys : [])
    .map((apiKey, idx) => ({ idx, apiKey: String(apiKey || "").trim() }))
    .filter(e => e.apiKey);
}

export function buildDefaultAiClient({ apiKey = "", useVertex = false } = {}) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) return null;
  const opts = {
    apiKey: cleanKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  };
  if (useVertex && isVertexExpressKey(cleanKey)) {
    opts.vertexai = true;
  }
  return new GoogleGenAI(opts);
}

export function parseJsonObjectFromText(raw = "") {
  const text = String(raw || "").trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}

export function createTimedLruCache({ maxEntries = 120, nowFn = () => Date.now() } = {}) {
  const store = new Map();
  let hits = 0;
  let misses = 0;
  let invalidations = 0;

  const get = key => {
    const entry = store.get(key);
    if (!entry) {
      misses += 1;
      return null;
    }
    if (nowFn() >= entry.expiresAtMs) {
      store.delete(key);
      misses += 1;
      return null;
    }
    store.delete(key);
    store.set(key, entry);
    hits += 1;
    return entry.value;
  };

  const set = (key, value, ttlMs) => {
    const ttl = Math.max(1000, Number(ttlMs) || 60_000);
    if (store.has(key)) {
      store.delete(key);
    } else if (store.size >= maxEntries) {
      const oldest = store.keys().next().value;
      if (oldest !== undefined) store.delete(oldest);
    }
    const nowMs = nowFn();
    store.set(key, {
      value,
      cachedAtMs: nowMs,
      expiresAtMs: nowMs + ttl,
    });
  };

  const del = key => {
    if (store.delete(key)) {
      invalidations += 1;
      return true;
    }
    return false;
  };

  const invalidate = predicate => {
    if (typeof predicate !== "function") return 0;
    let removed = 0;
    for (const [key, entry] of Array.from(store.entries())) {
      if (predicate(key, entry.value)) {
        store.delete(key);
        removed += 1;
      }
    }
    invalidations += removed;
    return removed;
  };

  const clear = () => {
    const removed = store.size;
    store.clear();
    invalidations += removed;
    return removed;
  };

  const listValues = () => {
    const nowMs = nowFn();
    const out = [];
    for (const [key, entry] of store.entries()) {
      if (nowMs >= entry.expiresAtMs) {
        store.delete(key);
        continue;
      }
      out.push(entry.value);
    }
    return out;
  };

  const getStats = () => ({ size: store.size, hits, misses, invalidations });

  return { get, set, delete: del, invalidate, clear, listValues, getStats };
}
