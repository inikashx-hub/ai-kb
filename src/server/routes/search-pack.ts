import type { Express, Request, Response } from 'express';
import {
  formatGeminiError,
  isKeyAuthOrDisabledError,
  isModelUnavailableError,
  isVertexExpressKey,
  shouldRotateGeminiKey,
  unwrapGeminiError,
} from '../../../server-keys.mjs';
import { executeServerKbTool } from '../../../server-kb-tools.mjs';
import { ROOT_REAL } from '../config/env.js';
import { raceWithAbort } from '../services/ai-runtime.js';
import type { ServerRuntimeContext } from '../types.js';

export function registerSearchPackRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.post('/api/project/embed', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quota.allowed) {
      return res.status(quota.status || 429).json({ error: quota.message, code: quota.code, quota: quota.verdict });
    }
    const keys = quota.keys;
    const tracker = ctx.getCooldownTrackerForWorkspace(tenant.workspaceId);
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;

    const { clauses, photo } = req.body || {};
    const isPhoto = Boolean(photo && typeof photo.b64 === 'string' && photo.b64.length > 0);
    if (isPhoto && photo.b64.length > 12 * 1024 * 1024) {
      return res.status(413).json({ error: 'photo payload exceeds maximum allowed size' });
    }
    const cleanClauses = !isPhoto
      ? (Array.isArray(clauses) ? clauses : [])
          .map((c: any) => String(c || '').trim().slice(0, 600))
          .filter(Boolean)
          .slice(0, 6)
      : [];

    if (!isPhoto && !cleanClauses.length) {
      return res.status(400).json({ error: 'clauses or photo is required' });
    }

    const ALLOWED_EMBED_IMAGE_MIMES = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/heic',
      'image/heif',
    ]);
    const rawPhotoMime = typeof photo?.mime === 'string' ? photo.mime.split(';')[0].trim().toLowerCase() : '';
    if (isPhoto && rawPhotoMime && !ALLOWED_EMBED_IMAGE_MIMES.has(rawPhotoMime)) {
      return res.status(400).json({ error: 'Unsupported photo MIME type. Use JPEG, PNG, WebP, GIF, HEIC, or HEIF.' });
    }
    const mimeType = isPhoto && rawPhotoMime ? rawPhotoMime : 'image/jpeg';

    let clientClosed = false;
    const routeAbortCtrl = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        try {
          routeAbortCtrl.abort(new Error('Client aborted request'));
        } catch {}
      }
    });

    const orderedKeys = ctx.getOrderedKeyEntries(keys, 0, tracker);
    let lastErr: any = null;
    const perAttemptTimeoutMs = 5000;

    for (let pos = 0; pos < orderedKeys.length; pos++) {
      if (clientClosed) return undefined;
      const { idx, apiKey } = orderedKeys[pos];
      const ai = await ctx.getServerAiClient({ slotIndex: idx, apiKey });
      if (!ai) continue;

      const attemptCtrl = new AbortController();
      const onRouteAbort = () => {
        try {
          attemptCtrl.abort(new Error('Client closed'));
        } catch {}
      };
      routeAbortCtrl.signal.addEventListener('abort', onRouteAbort, { once: true });
      const attemptTimer = setTimeout(() => {
        try {
          attemptCtrl.abort(new Error(`Embedding request timed out after ${perAttemptTimeoutMs}ms`));
        } catch {}
      }, perAttemptTimeoutMs);

      const runEmbedWithClient = async (client: any) => {
        const embedPromise = (async () => {
          if (isPhoto) {
            const resp = await client.models.embedContent({
              model: 'gemini-embedding-2',
              contents: [
                {
                  role: 'user',
                  parts: [
                    { text: 'task: search result | query: match banking exam question concept and trap' },
                    { inlineData: { mimeType, data: photo.b64 } },
                  ],
                },
              ],
              config: { outputDimensionality: 256, abortSignal: attemptCtrl.signal },
            });
            const vals = resp?.embeddings?.[0]?.values || resp?.embedding?.values || [];
            return { vectors: vals.length === 256 ? [vals] : [] };
          }

          const resp = await client.models.embedContent({
            model: 'gemini-embedding-2',
            contents: cleanClauses.map((c: string) => ({ parts: [{ text: `task: search result | query: ${c}` }] })),
            config: { outputDimensionality: 256, abortSignal: attemptCtrl.signal },
          });
          const vectors = (resp?.embeddings || [])
            .map((e: any) => e?.values || [])
            .filter((v: any[]) => v.length === 256);
          return { vectors };
        })();

        return raceWithAbort(embedPromise, attemptCtrl.signal, 'Embedding attempt timed out');
      };

      try {
        let payload: any;
        try {
          payload = await runEmbedWithClient(ai);
        } catch (primaryErr: unknown) {
          if (clientClosed) return undefined;
          const { code: primaryCode } = unwrapGeminiError(primaryErr);
          const canFallbackVertex =
            isVertexExpressKey(apiKey) && [400, 401, 403, 404].includes(primaryCode);
          if (!canFallbackVertex) throw primaryErr;
          const vertexAi = await ctx.getServerAiClient({ slotIndex: idx, apiKey, useVertex: true });
          if (!vertexAi) throw primaryErr;
          try {
            payload = await runEmbedWithClient(vertexAi);
          } catch (vertexErr: unknown) {
            throw isKeyAuthOrDisabledError(vertexErr) ? primaryErr : vertexErr;
          }
        }
        if (clientClosed || res.writableEnded) return undefined;
        tracker.markSuccess(idx);
        try {
          wsCtx?.recordQuotaUsage?.({ kind: 'embed', model: 'gemini-embedding-2', tokensEst: 80 });
        } catch {}
        return res.json(payload);
      } catch (err: unknown) {
        if (clientClosed || res.writableEnded) return undefined;
        lastErr = err;
        if (isKeyAuthOrDisabledError(err)) {
          tracker.markKeyDisabled(idx);
        }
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
        routeAbortCtrl.signal.removeEventListener('abort', onRouteAbort);
      }
    }

    if (clientClosed || res.writableEnded) return undefined;
    return res.status(lastErr?.status || 502).json({
      error: formatGeminiError(lastErr, 'Embedding request failed'),
    });
  });

  app.post('/api/project/filter', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quota.allowed) {
      return res.status(quota.status || 429).json({ error: quota.message, code: quota.code, quota: quota.verdict });
    }

    const { query, intent, candidates } = req.body || {};
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery || !Array.isArray(candidates) || candidates.length < 2) {
      return res.status(400).json({ error: 'query and at least 2 candidates are required' });
    }

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) clientClosed = true;
    });

    const result = await ctx.filterCandidatesServer({
      query: cleanQuery,
      intent: String(intent || 'tutor'),
      candidates,
      isAborted: () => clientClosed,
      keys: quota.keys,
      workspaceId: tenant.workspaceId,
    });
    if (clientClosed || res.writableEnded) return undefined;
    if (!result) {
      return res.status(502).json({ error: 'Flash-Lite candidate filter failed across server keys' });
    }
    return res.json(result);
  });

  app.post('/api/project/search', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body || {};
    const query = String(body.query || '').trim().slice(0, 800);
    const topicKey = String(body.topicKey || '').trim().slice(0, 120);
    if (!query && !topicKey) {
      return res.status(400).json({ error: 'query or topicKey is required' });
    }

    const topK = Math.max(1, Math.min(8, Number(body.topK) || 5));
    const wantsVectors = body.useVectors !== false && Boolean(query);
    const includeRadar = Boolean(body.includeRadar);
    const subject = String(body.subject || '').trim().slice(0, 60);
    const intent = String(body.intent || '').trim().slice(0, 40);
    const outcomeFilter = String(body.outcomeFilter || '').trim().slice(0, 40);

    let effectiveSearchKeys: string[] = [];
    if (wantsVectors) {
      effectiveSearchKeys = (await ctx.resolveEffectiveGeminiKeysForWorkspace(tenant.workspaceId)).keys || [];
    }
    const useVectors = wantsVectors && effectiveSearchKeys.length > 0;
    const filterEnabled = body.filterEnabled !== false && useVectors && Boolean(query);

    const ac = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        ac.abort();
      }
    });

    try {
      const toolCtx = {
        rootDir: ROOT_REAL,
        workspaceId: tenant.workspaceId,
        topicScope: topicKey,
        ...(intent ? { defaultIntent: intent } : {}),
        filterEnabled,
        abortSignal: ac.signal,
        citedSources: [] as Array<Record<string, unknown>>,
        embedClauses: useVectors
          ? (clauses: string[]) =>
              ctx.embedClausesServer(clauses, {
                keys: effectiveSearchKeys,
                workspaceId: tenant.workspaceId,
                abortSignal: ac.signal,
              })
          : null,
        filterCandidates: filterEnabled
          ? (payload: Record<string, unknown>) =>
              ctx.filterCandidatesServer({
                ...payload,
                keys: effectiveSearchKeys,
                workspaceId: tenant.workspaceId,
                isAborted: () => Boolean(clientClosed || ac.signal.aborted),
              })
          : null,
      };

      const [searchOut, radarOut] = await Promise.all([
        executeServerKbTool(
          'search_kb_hybrid',
          {
            query,
            topicKey,
            ...(subject ? { subject } : {}),
            ...(intent ? { intent } : {}),
            ...(outcomeFilter ? { outcomeFilter } : {}),
            topK,
          },
          toolCtx
        ),
        includeRadar
          ? executeServerKbTool('get_weak_radar_and_clusters', { subject }, {
              rootDir: ROOT_REAL,
              workspaceId: tenant.workspaceId,
              abortSignal: ac.signal,
              citedSources: [],
            })
          : Promise.resolve(null),
      ]);

      if (clientClosed || res.writableEnded) return undefined;
      return res.json({
        ok: true,
        layerLabel: searchOut.layerLabel,
        durationMs: searchOut.durationMs,
        ...searchOut.toolResult,
        ...(radarOut ? { radar: radarOut.toolResult } : {}),
      });
    } catch (err: unknown) {
      const errObj = err as { name?: string; message?: unknown };
      if (clientClosed || res.writableEnded || errObj?.name === 'AbortError') return undefined;
      return res.status(500).json({ error: String(errObj?.message || 'KB search failed') });
    }
  });

  app.post('/api/project/pack', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body || {};
    const mode = body.mode === 'mastery' ? 'mastery' : 'pack';
    const urlOrDocId = String(body.urlOrDocId || '').trim().slice(0, 600);
    const topicKey = String(body.topicKey || '').trim().slice(0, 120);
    const query = String(body.query || '').trim().slice(0, 500);

    if (mode === 'pack' && !urlOrDocId) {
      return res.status(400).json({ error: 'urlOrDocId is required when reading a pack section' });
    }
    if (mode === 'mastery' && !topicKey) {
      return res.status(400).json({ error: 'topicKey is required when reading topic mastery' });
    }

    const ac = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        ac.abort();
      }
    });

    try {
      const out =
        mode === 'mastery'
          ? await executeServerKbTool(
              'read_topic_mastery',
              { topicKey, query },
              { rootDir: ROOT_REAL, workspaceId: tenant.workspaceId, abortSignal: ac.signal, citedSources: [] }
            )
          : await executeServerKbTool(
              'read_pack_section',
              {
                urlOrDocId,
                query,
                maxChars: Number(body.maxChars) || 4800,
                includeSiblings: body.includeSiblings !== false,
              },
              { rootDir: ROOT_REAL, workspaceId: tenant.workspaceId, abortSignal: ac.signal, citedSources: [] }
            );

      if (clientClosed || res.writableEnded) return undefined;
      const status = out.toolResult?.found === false ? 404 : 200;
      return res.status(status).json({
        ok: status === 200,
        layerLabel: out.layerLabel,
        durationMs: out.durationMs,
        ...out.toolResult,
      });
    } catch (err: unknown) {
      const errObj = err as { name?: string; message?: unknown };
      if (clientClosed || res.writableEnded || errObj?.name === 'AbortError') return undefined;
      return res.status(500).json({ error: String(errObj?.message || 'Pack read failed') });
    }
  });

  app.post('/api/project/grep', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const body = req.body || {};
    const pattern = String(body.pattern || '').trim().slice(0, 160);
    if (!pattern) {
      return res.status(400).json({ error: 'pattern is required for corpus grep' });
    }

    const mode = ['literal', 'numeric', 'regex'].includes(String(body.mode || '').toLowerCase())
      ? String(body.mode).toLowerCase()
      : 'literal';
    const topicKey = String(body.topicKey || '').trim().slice(0, 120);
    const subject = String(body.subject || '').trim().slice(0, 60);
    const outcomeFilter = String(body.outcomeFilter || '').trim().slice(0, 40);
    const maxPacks = Math.max(1, Math.min(16, Number(body.maxPacks) || 6));
    const maxMatches = Math.max(1, Math.min(50, Number(body.maxMatches) || 12));

    const ac = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        ac.abort();
      }
    });

    try {
      const clientPolicy =
        body.policy && typeof body.policy === 'object' && !Array.isArray(body.policy)
          ? (body.policy as Record<string, unknown>)
          : {};
      const toolCtx = {
        rootDir: ROOT_REAL,
        workspaceId: tenant.workspaceId,
        policy: {
          ...clientPolicy,
          tenantId: tenant.workspaceId,
          workspaceId: tenant.workspaceId,
        },
        abortSignal: ac.signal,
        citedSources: [] as any[],
      };

      const out = await executeServerKbTool(
        'grep_kb_corpus',
        {
          pattern,
          mode,
          ...(topicKey ? { topicKey } : {}),
          ...(subject ? { subject } : {}),
          ...(outcomeFilter ? { outcomeFilter } : {}),
          maxPacks,
          maxMatches,
        },
        toolCtx
      );

      if (clientClosed || res.writableEnded) return undefined;
      return res.json({
        ok: true,
        layerLabel: out.layerLabel,
        durationMs: out.durationMs,
        ...out.toolResult,
        citedSources: toolCtx.citedSources || [],
      });
    } catch (err: unknown) {
      const errObj = err as { name?: string; message?: unknown };
      if (clientClosed || res.writableEnded || errObj?.name === 'AbortError') return undefined;
      return res.status(500).json({ error: String(errObj?.message || 'Corpus grep failed') });
    }
  });
}
