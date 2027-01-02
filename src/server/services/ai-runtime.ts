import path from 'node:path';
import type { Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  DEFAULT_FALLBACK_TEXT_MODELS,
  DEFAULT_PRIMARY_TEXT_MODEL,
  advanceCascadeOnFailure,
  buildTextModelAttemptSequence,
  collectGeminiApiKeys,
  createCooldownTracker,
  isKeyAuthOrDisabledError,
  isModelUnavailableError,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
  shouldRotateGeminiKey,
  unwrapGeminiError,
} from '../../../server-keys.mjs';
import { startCredentialBroker } from '../../../server-credential-broker.mjs';
import {
  buildDualOrderFilterPayloads,
  fuseDualOrderFilterVerdicts,
  shouldRunDualOrderFilter,
} from '../../../web/lib/search-core.mjs';
import { DEFAULT_PERSONAL_WORKSPACE_ID } from '../../../web/lib/tenancy-core.mjs';
import { DEPLOY_PATHS, ROOT_REAL } from '../config/env.js';
import type { KeyEntry, ThinkingLevelKey } from '../types.js';

export const THINKING_LEVEL_MAP: Record<ThinkingLevelKey, ThinkingLevel> = {
  MINIMAL: ThinkingLevel.MINIMAL,
  LOW: ThinkingLevel.LOW,
  MEDIUM: ThinkingLevel.MEDIUM,
  HIGH: ThinkingLevel.HIGH,
  XHIGH: ThinkingLevel.XHIGH,
};

export function sleepWithAbort(ms: number, isAborted?: (() => boolean) | null): Promise<void> {
  const wait = Number(ms || 0);
  if (wait <= 0) return Promise.resolve();
  return new Promise(resolve => {
    const t = setTimeout(resolve, wait);
    if (isAborted && isAborted()) {
      clearTimeout(t);
      resolve();
    }
  });
}

export function raceWithAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal | null,
  timeoutMsg = 'Operation aborted or timed out'
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(Object.assign(new Error(timeoutMsg), { name: 'AbortError', status: 504 }));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(Object.assign(new Error(timeoutMsg), { name: 'AbortError', status: 504 }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      val => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      err => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export async function* iterateStreamWithAbort<T = any>(
  stream: AsyncIterable<T> | null | undefined,
  signal?: AbortSignal | null
): AsyncGenerator<T> {
  const iter = stream?.[Symbol.asyncIterator]?.();
  if (!iter) return;
  try {
    while (true) {
      if (signal?.aborted) break;
      const step = await raceWithAbort(iter.next(), signal, 'Gemini stream aborted');
      if (step?.done) break;
      yield step.value;
    }
  } finally {
    try {
      await iter.return?.();
    } catch {}
  }
}

export function extractInteractionOutputText(interaction: any): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text) {
    return interaction.output_text;
  }
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const trailing: string[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type !== 'model_output') {
      if (trailing.length > 0) break;
      continue;
    }
    const content = Array.isArray(step.content) ? step.content : [];
    const chunk = content
      .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
      .map((c: any) => c.text)
      .join('');
    if (chunk) trailing.unshift(chunk);
  }
  return trailing.join('');
}

export function convertContentsToInteractionInput(contents: any): string | any[] {
  if (typeof contents === 'string') return contents;
  if (!Array.isArray(contents)) return '';
  if (contents.length === 1 && (!contents[0]?.role || contents[0].role === 'user')) {
    const parts = Array.isArray(contents[0]?.parts) ? contents[0].parts : [];
    if (parts.length === 1 && typeof parts[0]?.text === 'string') {
      return parts[0].text;
    }
    if (typeof contents[0]?.text === 'string' && !parts.length) {
      return contents[0].text;
    }
  }
  const blocks: any[] = [];
  for (const msg of contents) {
    const parts = Array.isArray(msg?.parts) ? msg.parts : [];
    const textParts: any[] = [];
    for (const p of parts) {
      if (typeof p?.text === 'string' && p.text) {
        textParts.push({ type: 'text', text: p.text });
      } else if (p?.inlineData?.data && p?.inlineData?.mimeType) {
        const mt = String(p.inlineData.mimeType);
        const blockType = mt.startsWith('image/')
          ? 'image'
          : mt.startsWith('audio/')
            ? 'audio'
            : mt.startsWith('video/')
              ? 'video'
              : 'document';
        textParts.push({ type: blockType, mime_type: mt, data: String(p.inlineData.data) });
      }
    }
    if (!textParts.length && typeof msg?.text === 'string' && msg.text) {
      textParts.push({ type: 'text', text: msg.text });
    }
    if (!textParts.length) continue;
    blocks.push({
      type: msg?.role === 'model' || msg?.role === 'assistant' ? 'model_output' : 'user_input',
      content: textParts,
    });
  }
  if (!blocks.length) return '';
  return blocks;
}

export function isRetryableTransientError(err: unknown): boolean {
  const { code, message } = unwrapGeminiError(err);
  if ([408, 429, 500, 502, 503, 504].includes(Number(code))) return true;
  const low = String(message || (err as any)?.message || err || '').toLowerCase();
  return (
    low.includes('timeout') ||
    low.includes('timed out') ||
    low.includes('high demand') ||
    low.includes('unavailable') ||
    low.includes('overloaded') ||
    low.includes('rate limit') ||
    low.includes('resource_exhausted') ||
    low.includes('econnreset') ||
    low.includes('etimedout') ||
    low.includes('fetch failed') ||
    low.includes('socket hang up')
  );
}

export function resolveBackgroundTimeoutConfig(env: NodeJS.ProcessEnv = process.env) {
  const firstChunkMs = Math.max(
    30_000,
    Math.min(1_800_000, Number(env.AIKB_BG_FIRST_CHUNK_TIMEOUT_MS || 180_000) || 180_000)
  );
  const idleChunkMs = Math.max(
    20_000,
    Math.min(600_000, Number(env.AIKB_BG_IDLE_TIMEOUT_MS || 90_000) || 90_000)
  );
  const interactionMaxWaitMs = Math.max(
    60_000,
    Math.min(3_600_000, Number(env.AIKB_BG_HELIUM_MAX_WAIT_MS || 30 * 60 * 1000) || 30 * 60 * 1000)
  );
  const maxPrimaryRetries = Math.max(
    0,
    Math.min(6, Number(env.AIKB_BG_PRIMARY_RETRIES ?? 2))
  );
  return { firstChunkMs, idleChunkMs, interactionMaxWaitMs, maxPrimaryRetries };
}

export async function runBackgroundGeminiInteraction({
  client,
  model = DEFAULT_PRIMARY_TEXT_MODEL,
  input,
  systemInstruction = '',
  thinkingLevel = 'HIGH',
  resumeInteractionId = '',
  isAborted = () => false,
  onInteractionId,
  onChunk,
  pollIntervalMs = 2500,
  maxWaitMs,
  maxPollErrors = 8,
}: {
  client: any;
  model?: string;
  input?: string | any[];
  systemInstruction?: string;
  thinkingLevel?: string;
  resumeInteractionId?: string;
  isAborted?: () => boolean;
  onInteractionId?: (id: string, status: string) => void | Promise<void>;
  onChunk?: (text: string) => void;
  pollIntervalMs?: number;
  maxWaitMs?: number;
  maxPollErrors?: number;
}): Promise<{
  completed: boolean;
  cancelled?: boolean;
  text: string;
  interactionId: string;
  usage: any;
  error?: any;
}> {
  if (!client?.interactions || typeof client.interactions.create !== 'function' || typeof client.interactions.get !== 'function') {
    throw new Error('Interactions API is unavailable on the configured Gemini client.');
  }
  const effectiveMaxWaitMs = maxWaitMs ?? resolveBackgroundTimeoutConfig().interactionMaxWaitMs;
  const startedAt = Date.now();
  let interactionId = String(resumeInteractionId || '').trim();

  const cancelRemoteBestEffort = async () => {
    if (!interactionId || typeof client.interactions.cancel !== 'function') return;
    try {
      await client.interactions.cancel(interactionId);
    } catch {}
  };

  if (!interactionId) {
    const resolvedLevel = resolveThinkingLevelForModel(thinkingLevel || 'HIGH', model).toLowerCase();
    const createPayload: any = {
      model,
      input: convertContentsToInteractionInput(input),
      background: true,
      store: true,
    };
    if (systemInstruction) {
      createPayload.system_instruction = String(systemInstruction);
    }
    if (['minimal', 'low', 'medium', 'high', 'xhigh'].includes(resolvedLevel)) {
      createPayload.generation_config = { thinking_level: resolvedLevel };
    }
    const created = await client.interactions.create(createPayload);
    interactionId = String(created?.id || '').trim();
    const initialStatus = String(created?.status || 'in_progress');
    if (!interactionId) {
      throw new Error(`Gemini background interaction for ${model} did not return an interaction id.`);
    }
    await onInteractionId?.(interactionId, initialStatus);
    if (initialStatus === 'completed') {
      const text = extractInteractionOutputText(created);
      if (text) onChunk?.(text);
      return { completed: true, text, interactionId, usage: created?.usage || null };
    }
    if (initialStatus === 'failed' || initialStatus === 'cancelled') {
      const errMsg = String(created?.error?.message || created?.error || `Interaction ${initialStatus}`);
      return {
        completed: false,
        cancelled: initialStatus === 'cancelled',
        text: '',
        interactionId,
        usage: created?.usage || null,
        error: new Error(errMsg),
      };
    }
  } else {
    await onInteractionId?.(interactionId, 'in_progress');
  }

  let pollErrors = 0;
  let pollAttempt = 0;
  while (Date.now() - startedAt < effectiveMaxWaitMs) {
    if (isAborted()) {
      await cancelRemoteBestEffort();
      return {
        completed: false,
        cancelled: true,
        text: '',
        interactionId,
        usage: null,
        error: new Error('Background interaction cancelled by user.'),
      };
    }
    const delayMs = pollAttempt === 0
      ? Math.max(250, pollIntervalMs)
      : pollAttempt < 4
        ? Math.max(400, Math.round(pollIntervalMs * 1.4))
        : Math.max(500, Math.round(pollIntervalMs * 2.2));
    await sleepWithAbort(Math.min(delayMs, 6000), isAborted);
    if (isAborted()) {
      await cancelRemoteBestEffort();
      return {
        completed: false,
        cancelled: true,
        text: '',
        interactionId,
        usage: null,
        error: new Error('Background interaction cancelled by user.'),
      };
    }
    pollAttempt += 1;

    let current: any;
    try {
      current = await client.interactions.get(interactionId);
      pollErrors = 0;
    } catch (pollErr: unknown) {
      pollErrors += 1;
      if (!isRetryableTransientError(pollErr) || pollErrors >= maxPollErrors) {
        return {
          completed: false,
          text: '',
          interactionId,
          usage: null,
          error: pollErr,
        };
      }
      const backoffMs = Math.min(20_000, 1500 * Math.pow(2, Math.min(pollErrors, 4)));
      await sleepWithAbort(backoffMs, isAborted);
      continue;
    }

    const status = String(current?.status || '');
    if (status === 'completed') {
      const text = extractInteractionOutputText(current);
      if (!text.trim()) {
        return {
          completed: false,
          text: '',
          interactionId,
          usage: current?.usage || null,
          error: new Error(`Gemini (${model}) background interaction completed with empty output.`),
        };
      }
      onChunk?.(text);
      return { completed: true, text, interactionId, usage: current?.usage || null };
    }
    if (status === 'failed' || status === 'cancelled') {
      const errMsg = String(current?.error?.message || current?.error || `Gemini (${model}) interaction ${status}.`);
      return {
        completed: false,
        cancelled: status === 'cancelled',
        text: '',
        interactionId,
        usage: current?.usage || null,
        error: Object.assign(new Error(errMsg), { status: status === 'cancelled' ? 499 : 502 }),
      };
    }
  }

  return {
    completed: false,
    text: '',
    interactionId,
    usage: null,
    error: Object.assign(
      new Error(`Gemini (${model}) background interaction exceeded ${Math.round(effectiveMaxWaitMs / 60_000)}m max wait (interactionId=${interactionId}).`),
      { name: 'TimeoutError', status: 504 }
    ),
  };
}

export interface AiRuntimeDeps {
  getCooldownTrackerForWorkspace: (workspaceId?: string) => any;
  getMcpRegistriesByWorkspace: () => Map<string, any>;
  getDefaultMcpRegistry: () => any;
  onPersistCooldowns?: (state: any) => void;
}

export function createAiRuntime(deps: AiRuntimeDeps) {
  let persistServerCooldowns: ((state: any) => void) | null = deps.onPersistCooldowns || null;

  const serverCooldownTracker = createCooldownTracker({
    persistFn: (state: any) => {
      if (typeof persistServerCooldowns === 'function') persistServerCooldowns(state);
    },
  });

  const liveAiClients = new Map<string, GoogleGenAI>();
  let serverCredentialBroker: any = null;
  let serverCredentialBrokerInitPromise: Promise<any> | null = null;
  let lastBrokerKeySig = '';

  const setPersistServerCooldowns = (fn: ((state: any) => void) | null) => {
    persistServerCooldowns = fn;
  };

  const getSkippedModels = (): any => serverCooldownTracker.getSkippedModels();
  const getCooldownPairs = (): any => serverCooldownTracker.getCooldownPairs();
  const getDisabledKeySet = (keys: string[]): Set<number> => serverCooldownTracker.getDisabledKeySet(keys);
  const markKeyDisabled = (idx: number) => serverCooldownTracker.markKeyDisabled(idx);
  const clearKeyDisabled = (idx: number) => serverCooldownTracker.clearKeyDisabled(idx);
  const markPairCooldown = (model: string, idx: number) => serverCooldownTracker.markPairCooldown(model, idx);
  const markModelUnavailable = (model: string) => serverCooldownTracker.markModelUnavailable(model);
  const markFallbackOverloaded = (model: string) => serverCooldownTracker.markFallbackOverloaded(model);

  const getGeminiApiKeys = (): string[] => collectGeminiApiKeys(process.env);

  const getOrderedKeyEntries = (
    keys: string[],
    offset = 0,
    cooldownTracker: any = serverCooldownTracker
  ): KeyEntry[] => {
    const n = keys.length;
    if (!n) return [];
    const tracker = cooldownTracker || serverCooldownTracker;
    const disabledSet = tracker.getDisabledKeySet(keys);
    const step = Number.isInteger(offset) && offset > 0 ? offset : 0;
    const start = (((tracker.getPreferredKeyIndex() + step) % n) + n) % n;
    const healthy: KeyEntry[] = [];
    const disabled: KeyEntry[] = [];
    for (let i = 0; i < n; i++) {
      const idx = (start + i) % n;
      const entry: KeyEntry = { idx, apiKey: keys[idx] };
      if (disabledSet.has(idx)) {
        disabled.push(entry);
      } else {
        healthy.push(entry);
      }
    }
    return healthy.length > 0 ? healthy : disabled;
  };

  const createAiClient = (
    apiKey: string,
    apiVersion?: string,
    { useVertex = false }: { useVertex?: boolean } = {}
  ): GoogleGenAI | null => {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) return null;
    const opts: any = {
      apiKey: cleanKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    };
    if (useVertex && isVertexExpressKey(cleanKey) && apiVersion !== 'v1beta') {
      opts.vertexai = true;
    }
    if (apiVersion) opts.apiVersion = apiVersion;
    return new GoogleGenAI(opts);
  };

  const ensureCredentialBrokerStarted = (): Promise<any> => {
    if (serverCredentialBroker?.isReady?.()) return Promise.resolve(serverCredentialBroker);
    if (serverCredentialBrokerInitPromise) return serverCredentialBrokerInitPromise;
    const runtimeDir = path.join(DEPLOY_PATHS.dataDir || ROOT_REAL, 'credential-broker');
    const initPromise = startCredentialBroker({
      runtimeDir,
      env: process.env,
    })
      .then(async (broker: any) => {
        serverCredentialBroker = broker;
        const keys = getGeminiApiKeys();
        lastBrokerKeySig = keys.join('|');
        await broker.syncGeminiKeys(keys).catch(() => {});
        for (const reg of deps.getMcpRegistriesByWorkspace().values()) {
          await reg?.setCredentialBroker?.(broker).catch(() => {});
        }
        const defaultMcp = deps.getDefaultMcpRegistry();
        if (defaultMcp) {
          await defaultMcp?.setCredentialBroker?.(broker).catch(() => {});
        }
        return broker;
      })
      .catch((err: any) => {
        serverCredentialBrokerInitPromise = null;
        console.warn(`[credential-broker] startup skipped: ${err?.message || err}`);
        return null;
      });
    serverCredentialBrokerInitPromise = initPromise;
    return initPromise;
  };

  const getServerAiClient = async ({
    slotIndex = 0,
    apiKey = '',
    apiVersion = '',
    useVertex = false,
  }: { slotIndex?: number; apiKey?: string; apiVersion?: string; useVertex?: boolean } = {}): Promise<any> => {
    const broker = await ensureCredentialBrokerStarted();
    if (broker?.isReady?.()) {
      const keys = getGeminiApiKeys();
      const sig = keys.join('|');
      if (sig !== lastBrokerKeySig) {
        lastBrokerKeySig = sig;
        await broker.syncGeminiKeys(keys).catch(() => {});
      }
      return broker.createAiClient(slotIndex, apiVersion, { useVertex });
    }
    return createAiClient(apiKey, apiVersion, { useVertex });
  };

  const getLiveAiClient = (apiKey: string): GoogleGenAI | null => {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) return null;
    if (!liveAiClients.has(cleanKey)) {
      liveAiClients.set(
        cleanKey,
        new GoogleGenAI({
          apiKey: cleanKey,
          apiVersion: 'v1beta',
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        })
      );
    }
    return liveAiClients.get(cleanKey) || null;
  };

  const embedClausesServer = async (
    clauses: string[],
    {
      keys: providedKeys = null,
      workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
      timeoutMs = 5000,
      abortSignal = null,
      role = 'query',
      onError,
    }: {
      keys?: string[] | null;
      workspaceId?: string;
      timeoutMs?: number;
      abortSignal?: AbortSignal | null;
      role?: 'query' | 'document';
      onError?: (err: unknown) => void;
    } = {}
  ): Promise<number[][]> => {
    if (abortSignal?.aborted) return [];
    const cleanClauses = (Array.isArray(clauses) ? clauses : [])
      .map(c => String(c || '').trim().slice(0, 600))
      .filter(Boolean)
      .slice(0, 36);
    if (!cleanClauses.length) return [];
    const keys = Array.isArray(providedKeys) && providedKeys.length ? providedKeys : getGeminiApiKeys();
    if (!keys.length) return [];
    const prefix = role === 'document' ? 'title: none | text: ' : 'task: search result | query: ';
    const batches: string[][] = [];
    for (let i = 0; i < cleanClauses.length; i += 6) {
      batches.push(cleanClauses.slice(i, i + 6));
    }
    const perAttemptTimeoutMs = Math.max(1000, Math.min(20_000, Number(timeoutMs) || 5000));
    const tracker = deps.getCooldownTrackerForWorkspace(workspaceId);
    const orderedKeys = getOrderedKeyEntries(keys, 0, tracker);
    let lastErr: unknown = null;
    for (let pos = 0; pos < orderedKeys.length; pos++) {
      if (abortSignal?.aborted) return [];
      const { idx, apiKey } = orderedKeys[pos];
      const ai = await getServerAiClient({ slotIndex: idx, apiKey });
      if (!ai) continue;

      const attemptCtrl = new AbortController();
      const onCallerAbort = () => {
        try {
          attemptCtrl.abort(abortSignal?.reason || new Error('Embedding aborted by caller'));
        } catch {}
      };
      if (abortSignal) abortSignal.addEventListener('abort', onCallerAbort, { once: true });
      const attemptTimer = setTimeout(() => {
        try {
          attemptCtrl.abort(new Error(`Embedding request timed out after ${perAttemptTimeoutMs}ms`));
        } catch {}
      }, perAttemptTimeoutMs);

      const runEmbed = async (client: any) => {
        const allVectors: number[][] = [];
        for (const batch of batches) {
          const resp: any = await raceWithAbort(
            client.models.embedContent({
              model: 'gemini-embedding-2',
              contents: batch.map(c => ({ parts: [{ text: `${prefix}${c}` }] })),
              config: { outputDimensionality: 256, abortSignal: attemptCtrl.signal },
            }),
            attemptCtrl.signal,
            `Embedding request timed out after ${perAttemptTimeoutMs}ms`
          );
          const vecs = (resp?.embeddings || [])
            .map((e: any) => e?.values || [])
            .filter((v: number[]) => v.length === 256);
          allVectors.push(...vecs);
        }
        return allVectors;
      };
      try {
        let vectors: number[][];
        try {
          vectors = await runEmbed(ai);
        } catch (primaryErr: unknown) {
          if (abortSignal?.aborted) return [];
          const { code: primaryCode } = unwrapGeminiError(primaryErr);
          const canFallbackVertex =
            isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(primaryCode);
          if (!canFallbackVertex) throw primaryErr;
          const vertexAi = await getServerAiClient({ slotIndex: idx, apiKey, useVertex: true });
          if (!vertexAi) throw primaryErr;
          vectors = await runEmbed(vertexAi);
        }
        tracker.markSuccess(idx);
        return vectors;
      } catch (err: unknown) {
        lastErr = err;
        if (abortSignal?.aborted) return [];
        if (isKeyAuthOrDisabledError(err)) tracker.markKeyDisabled(idx);
        if (
          pos + 1 < orderedKeys.length &&
          Number((err as { status?: unknown })?.status) !== 504 &&
          (shouldRotateGeminiKey(err) || (isVertexExpressKey(apiKey) && isModelUnavailableError(err)))
        ) {
          tracker.setPreferredKeyIndex(orderedKeys[pos + 1].idx);
          continue;
        }
        break;
      } finally {
        clearTimeout(attemptTimer);
        if (abortSignal) abortSignal.removeEventListener('abort', onCallerAbort);
      }
    }
    if (lastErr) {
      const msg = String((lastErr as { message?: unknown })?.message || lastErr).slice(0, 240);
      console.warn(`[embedClausesServer] embedding failed: ${msg}`);
      try {
        onError?.(lastErr);
      } catch {}
    }
    return [];
  };

  const filterCandidatesServer = async ({
    query,
    intent = 'tutor',
    candidates = [],
    forceDualOrder = false,
    isAborted = null,
    timeoutMs = 5500,
    keys: providedKeys = null,
    workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
  }: any = {}) => {
    const cleanQuery = String(query || '').trim().slice(0, 600);
    const cleanCandidates = (Array.isArray(candidates) ? candidates : [])
      .slice(0, 8)
      .map((c: any) => ({
        id: String(c?.id || '').slice(0, 240),
        title: String(c?.title || '').slice(0, 140),
        subject: String(c?.subject || '').slice(0, 60),
        outcome: String(c?.outcome || '-').slice(0, 32),
        chamfer: Number(c?.chamfer || 0).toFixed(3),
        bm25f: Number(c?.bm25f || 0).toFixed(2),
        rrf: Number(c?.rrf ?? c?.bm25f ?? c?.bm ?? 0),
        ...(c?.ccScore != null && Number.isFinite(Number(c.ccScore)) ? { ccScore: Number(c.ccScore) } : {}),
        riskScore: Number(c?.riskScore || 0),
        matchedQ: String(c?.matchedQ || '').slice(0, 140),
        hooks: String(c?.hooks || '').slice(0, 160),
        summary: String(c?.summary || '').slice(0, 220),
      }))
      .filter((c: any) => c.id);

    if (!cleanQuery || cleanCandidates.length < 2) {
      return { keep_ids: [], drop_ids: [], reason: 'insufficient_candidates', modelUsed: 'gemini-3.5-flash-lite', thinkingLevel: 'LOW' };
    }

    const filterPlan = shouldRunDualOrderFilter(cleanCandidates, { forceDualOrder });
    if (!filterPlan.runFilter) {
      return {
        keep_ids: cleanCandidates.map((c: any) => c.id),
        drop_ids: [],
        debiasedConsensus: false,
        bypassed: true,
        reason: filterPlan.reason,
        modelUsed: 'gemini-3.5-flash-lite',
        thinkingLevel: 'LOW',
      };
    }

    const keys = Array.isArray(providedKeys) && providedKeys.length ? providedKeys : getGeminiApiKeys();
    if (!keys.length) {
      return null;
    }

    const dual = buildDualOrderFilterPayloads(cleanQuery, cleanCandidates, { intent });
    const listwiseSchema = {
      type: Type.OBJECT,
      properties: {
        keep_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
        drop_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
        reason: { type: Type.STRING },
      },
      required: ['keep_ids', 'drop_ids'],
    };
    const dualEndSchema = {
      type: Type.OBJECT,
      properties: {
        best_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
        worst_drop_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
        reason: { type: Type.STRING },
      },
      required: ['best_ids', 'worst_drop_ids'],
    };

    const boundedMs = Math.max(1500, Math.min(12000, Number(timeoutMs) || 5500));
    const filterTracker = deps.getCooldownTrackerForWorkspace(workspaceId);
    const orderedKeys = getOrderedKeyEntries(keys, 0, filterTracker);
    for (let pos = 0; pos < orderedKeys.length; pos++) {
      if (isAborted && isAborted()) return null;
      const { idx, apiKey } = orderedKeys[pos];
      const ai = await getServerAiClient({ slotIndex: idx, apiKey });
      if (!ai) continue;

      const attemptCtrl = new AbortController();
      const timer = setTimeout(() => {
        try {
          attemptCtrl.abort(new Error(`Filter request timed out after ${boundedMs}ms`));
        } catch {}
      }, boundedMs);

      const runPass = async (
        client: any,
        promptText: string,
        thinkingLevelEnum: ThinkingLevel,
        selectionMode: 'dual_end' | 'listwise' = 'listwise'
      ) => {
        const resp = await client.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: [{ role: 'user', parts: [{ text: promptText }] }],
          config: {
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingLevel: thinkingLevelEnum },
            abortSignal: attemptCtrl.signal,
            responseSchema: selectionMode === 'dual_end' ? dualEndSchema : listwiseSchema,
          },
        });
        const parsed = JSON.parse(String(resp?.text || '{}').trim() || '{}');
        if (selectionMode === 'dual_end' || Array.isArray(parsed.best_ids) || Array.isArray(parsed.worst_drop_ids)) {
          const bestIds = Array.isArray(parsed.best_ids) ? parsed.best_ids.map((x: any) => String(x || '').trim()).filter(Boolean) : [];
          const worstDropIds = Array.isArray(parsed.worst_drop_ids) ? parsed.worst_drop_ids.map((x: any) => String(x || '').trim()).filter(Boolean) : [];
          const keepIds = Array.isArray(parsed.keep_ids) ? parsed.keep_ids.map((x: any) => String(x || '').trim()).filter(Boolean) : bestIds;
          const dropIds = Array.isArray(parsed.drop_ids) ? parsed.drop_ids.map((x: any) => String(x || '').trim()).filter(Boolean) : worstDropIds;
          return {
            best_ids: bestIds,
            worst_drop_ids: worstDropIds,
            keep_ids: keepIds,
            drop_ids: dropIds,
            selectionMode: 'dual_end' as const,
            reason: String(parsed.reason || 'dual_end_setwise_filter').slice(0, 160),
          };
        }
        return {
          keep_ids: Array.isArray(parsed.keep_ids) ? parsed.keep_ids.map((x: any) => String(x || '').trim()).filter(Boolean) : [],
          drop_ids: Array.isArray(parsed.drop_ids) ? parsed.drop_ids.map((x: any) => String(x || '').trim()).filter(Boolean) : [],
          selectionMode: 'listwise' as const,
          reason: String(parsed.reason || 'ambiguous_rrf_margin').slice(0, 160),
        };
      };

      const runFilter = async (client: any) => {
        if (!filterPlan.dualOrder) {
          const useDualEnd = filterPlan.selectionMode === 'dual_end' && Boolean(dual.dualEnd);
          const singlePayload = useDualEnd ? dual.dualEnd! : dual.forward;
          const singleMode = useDualEnd ? 'dual_end' : 'listwise';
          const fwdVerdict = await runPass(client, singlePayload.prompt, ThinkingLevel.MINIMAL, singleMode);
          const fusedList = fuseDualOrderFilterVerdicts(cleanCandidates, fwdVerdict, null, { maxPool: cleanCandidates.length });
          const keptIdSet = new Set(fusedList.map((c: any) => c.id));
          const keepIds = fusedList.filter((c: any) => c.llmVerified).map((c: any) => c.id);
          const dropIds = cleanCandidates.map((c: any) => c.id).filter((id: string) => !keptIdSet.has(id));
          const reason = fusedList[0]?.filterReason || fwdVerdict?.reason || filterPlan.reason;
          return {
            keep_ids: keepIds,
            drop_ids: dropIds,
            ...(useDualEnd ? { best_ids: fwdVerdict.best_ids || keepIds, worst_drop_ids: fwdVerdict.worst_drop_ids || dropIds } : {}),
            forward: fwdVerdict,
            reverse: null,
            debiasedConsensus: false,
            selectionMode: singleMode,
            reason: String(reason).slice(0, 160),
            modelUsed: 'gemini-3.5-flash-lite',
            thinkingLevel: 'MINIMAL',
          };
        }
        const [fwdRes, revRes] = await Promise.allSettled([
          runPass(client, dual.forward.prompt, ThinkingLevel.HIGH, 'listwise'),
          runPass(client, dual.reverse.prompt, ThinkingLevel.HIGH, 'listwise'),
        ]);
        const fwdVerdict = fwdRes.status === 'fulfilled' ? fwdRes.value : null;
        const revVerdict = revRes.status === 'fulfilled' ? revRes.value : null;
        if (!fwdVerdict && !revVerdict) {
          throw ((fwdRes as PromiseRejectedResult).reason || (revRes as PromiseRejectedResult).reason || new Error('Dual-order filter passes failed'));
        }
        const fusedList = fuseDualOrderFilterVerdicts(cleanCandidates, fwdVerdict, revVerdict, { maxPool: cleanCandidates.length });
        const keptIdSet = new Set(fusedList.map((c: any) => c.id));
        const keepIds = fusedList.filter((c: any) => c.llmVerified).map((c: any) => c.id);
        const dropIds = cleanCandidates.map((c: any) => c.id).filter((id: string) => !keptIdSet.has(id));
        const reason = fusedList[0]?.filterReason || fwdVerdict?.reason || revVerdict?.reason || 'debiased_dual_order_consensus';
        return {
          keep_ids: keepIds,
          drop_ids: dropIds,
          forward: fwdVerdict,
          reverse: revVerdict,
          debiasedConsensus: Boolean(fwdVerdict && revVerdict),
          selectionMode: 'listwise' as const,
          reason: String(reason).slice(0, 160),
          modelUsed: 'gemini-3.5-flash-lite',
          thinkingLevel: 'HIGH',
        };
      };

      try {
        let result: any;
        try {
          result = await raceWithAbort(runFilter(ai), attemptCtrl.signal, 'Filter attempt aborted or timed out');
        } catch (primaryErr: unknown) {
          if (isAborted && isAborted()) return null;
          const { code: primaryCode } = unwrapGeminiError(primaryErr);
          const canFallbackVertex = isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(primaryCode);
          if (!canFallbackVertex) throw primaryErr;
          const vertexAi = await getServerAiClient({ slotIndex: idx, apiKey, useVertex: true });
          if (!vertexAi) throw primaryErr;
          result = await raceWithAbort(runFilter(vertexAi), attemptCtrl.signal, 'Filter attempt aborted or timed out');
        }
        clearTimeout(timer);
        filterTracker.markSuccess(idx);
        return result;
      } catch (err: unknown) {
        clearTimeout(timer);
        if (isAborted && isAborted()) return null;
        if (isKeyAuthOrDisabledError(err)) filterTracker.markKeyDisabled(idx);
        if (
          pos + 1 < orderedKeys.length &&
          (shouldRotateGeminiKey(err) || (isVertexExpressKey(apiKey) && isModelUnavailableError(err)))
        ) {
          filterTracker.setPreferredKeyIndex(orderedKeys[pos + 1].idx);
          continue;
        }
        return null;
      }
    }
    return null;
  };

  const runGenerateContentCascade = async ({
    keys,
    contents,
    systemInstruction = '',
    requestedLevel = 'HIGH',
    primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
    fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS,
    res,
    workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
  }: {
    keys: string[];
    contents: any;
    systemInstruction?: string;
    requestedLevel?: string;
    primaryModel?: string;
    fallbackModels?: string[];
    res: Response;
    workspaceId?: string;
  }) => {
    const tracker = deps.getCooldownTrackerForWorkspace(workspaceId);
    const attempts = buildTextModelAttemptSequence({
      keys,
      workerOffset: 0,
      preferredKeyIndex: tracker.getPreferredKeyIndex(),
      primaryModel,
      fallbackModels,
      skippedModels: tracker.getSkippedModels(),
      cooldownPairs: tracker.getCooldownPairs(),
      disabledKeys: tracker.getDisabledKeySet(keys),
    } as any);
    const requestDisabledKeys = new Set<number>();
    let lastErr: any = null;
    let aborted = false;
    let activeAttemptController: AbortController | null = null;
    res.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
        activeAttemptController?.abort(new Error('Client disconnected'));
      }
    });

    for (let pos = 0; pos < attempts.length; pos++) {
      if (aborted) break;
      const step = attempts[pos];
      if (requestDisabledKeys.has(step.idx)) continue;
      if (step.delayMs > 0) {
        await sleepWithAbort(step.delayMs, () => aborted);
        if (aborted) break;
      }

      const ai = await getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey });
      if (!ai) continue;

      const effectiveLevelKey = resolveThinkingLevelForModel(requestedLevel, step.model) as ThinkingLevelKey;
      const effectiveThinkingLevel = THINKING_LEVEL_MAP[effectiveLevelKey] || ThinkingLevel.HIGH;
      const hasMoreModels = attempts
        .slice(pos + 1)
        .some((a: any) => a.model !== step.model && !requestDisabledKeys.has(a.idx));
      const highBudget = effectiveLevelKey === 'HIGH' || effectiveLevelKey === 'XHIGH';
      const timeoutMs = !hasMoreModels
        ? (highBudget ? 55000 : 45000)
        : !step.isFallbackModel
        ? (highBudget ? 55000 : 32000)
        : (highBudget ? 35000 : 28000);

      const attemptController = new AbortController();
      activeAttemptController = attemptController;
      let timedOut = false;
      const attemptTimer = setTimeout(() => {
        timedOut = true;
        attemptController.abort(new Error(`Gemini request timed out after ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);

      const runWithClient = (client: any) => {
        const config: any = {
          thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
          abortSignal: attemptController.signal,
        };
        if (systemInstruction) config.systemInstruction = systemInstruction;
        return raceWithAbort(
          client.models.generateContent({
            model: step.model,
            contents,
            config,
          }),
          attemptController.signal,
          'Gemini generateContent aborted or timed out'
        );
      };

      try {
        let resp: any;
        try {
          resp = await runWithClient(ai);
        } catch (primaryErr: unknown) {
          const { code: primaryCode } = unwrapGeminiError(primaryErr);
          const canFallbackVertex =
            !aborted &&
            !timedOut &&
            isVertexExpressKey(step.apiKey) &&
            [400, 401, 403, 404].includes(primaryCode);
          if (!canFallbackVertex) throw primaryErr;
          const vertexAi = await getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey, useVertex: true });
          if (!vertexAi) throw primaryErr;
          try {
            resp = await runWithClient(vertexAi);
          } catch (vertexErr: unknown) {
            throw isKeyAuthOrDisabledError(vertexErr) ? primaryErr : vertexErr;
          }
        }
        clearTimeout(attemptTimer);
        tracker.markSuccess(step.idx);
        const text = String(resp?.text || '').trim();
        if (!text) {
          throw new Error('Gemini returned an empty response.');
        }
        return {
          ok: true,
          text,
          model: step.model,
          thinkingLevel: effectiveLevelKey,
        };
      } catch (err: unknown) {
        clearTimeout(attemptTimer);
        const finalErr = timedOut
          ? Object.assign(new Error(`Gemini (${step.model}) timed out under high demand`), { name: 'TimeoutError', status: 504 })
          : err;
        lastErr = finalErr;
        if (aborted) break;

        const nextPos = advanceCascadeOnFailure({
          attempts,
          currentPos: pos,
          err: finalErr,
          tracker,
          requestDisabledKeys,
        });
        if (nextPos === -1) break;
        pos = nextPos - 1;
      } finally {
        clearTimeout(attemptTimer);
        if (activeAttemptController === attemptController) {
          activeAttemptController = null;
        }
      }
    }

    return { ok: false, aborted, error: lastErr };
  };

  return {
    serverCooldownTracker,
    setPersistServerCooldowns,
    getSkippedModels,
    getCooldownPairs,
    getDisabledKeySet,
    markKeyDisabled,
    clearKeyDisabled,
    markPairCooldown,
    markModelUnavailable,
    markFallbackOverloaded,
    getGeminiApiKeys,
    getOrderedKeyEntries,
    createAiClient,
    ensureCredentialBrokerStarted,
    getServerAiClient,
    getLiveAiClient,
    embedClausesServer,
    filterCandidatesServer,
    runGenerateContentCascade,
    getCredentialBroker: () => serverCredentialBroker,
  };
}
