import type { Express, Request, Response } from 'express';
import { ThinkingLevel } from '@google/genai';
import {
  DEFAULT_PRIMARY_TEXT_MODEL,
  buildTextModelAttemptSequence,
  findNextCascadeIndex,
  formatGeminiError,
  isKeyAuthOrDisabledError,
  isModelUnavailableError,
  isModelWideOverloadError,
  isVertexExpressKey,
  resolveThinkingLevelForModel,
  shouldRotateGeminiKey,
  unwrapGeminiError,
} from '../../../server-keys.mjs';
import {
  DECISIONS_API_VERSION,
  DECISIONS_MODEL,
  buildAudioRubricRequest,
  normalizeAudioMimeType,
  parseAudioRubricAnswers,
  validateBlitzPayload,
  validateSingleAudioPayload,
} from '../../lib/decisions.js';
import { handleDecisionApiError } from '../config/env.js';
import { THINKING_LEVEL_MAP, iterateStreamWithAbort, sleepWithAbort } from '../services/ai-runtime.js';
import type { ServerRuntimeContext } from '../types.js';

type ContentPart = { text: string } | { inlineData: { mimeType: string; data: string } };

interface StreamingGeminiClientLike {
  models: {
    generateContentStream: (args: {
      model: string;
      contents: Array<{ role: string; parts: ContentPart[] }>;
      config: {
        systemInstruction: string;
        thinkingConfig: { thinkingLevel: ThinkingLevel };
        abortSignal: AbortSignal;
      };
    }) => Promise<AsyncIterable<{ text?: string }>>;
  };
}

const DECISIONS_REQUEST_TIMEOUT_MS = 15_000;

interface DecisionsClientLike {
  decisions: {
    create: (payload: Record<string, unknown>) => Promise<unknown>;
  };
}

interface TimeoutErrorWithStatus extends Error {
  status?: number;
}

async function callDecisionsWithTimeout(
  client: DecisionsClientLike,
  payload: unknown,
  timeoutMs = DECISIONS_REQUEST_TIMEOUT_MS
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const err: TimeoutErrorWithStatus = new Error(`Decisions API (${DECISIONS_MODEL}) timed out after ${timeoutMs}ms`);
        err.name = 'TimeoutError';
        err.status = 504;
        reject(err);
      }, timeoutMs);
    });
    return await Promise.race([
      Promise.resolve().then(() => client.decisions.create(payload as Record<string, unknown>)),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function registerAudioDecisionRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.post('/api/decisions/score-audio', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const checked = validateSingleAudioPayload(req.body);
    if (!checked.ok) {
      return res.status(checked.status).json({ error: checked.error });
    }

    const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quota.allowed) {
      return res.status(quota.status || 429).json({ error: quota.message, code: quota.code, quota: quota.verdict });
    }
    const keys = quota.keys;
    const tracker = ctx.getCooldownTrackerForWorkspace(tenant.workspaceId);
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;

    const orderedKeys = ctx.getOrderedKeyEntries(keys, 0, tracker);
    let lastErr: unknown = null;
    for (let pos = 0; pos < orderedKeys.length; pos++) {
      const { idx, apiKey } = orderedKeys[pos];
      const decisionsAi = await ctx.getServerAiClient({ slotIndex: idx, apiKey, apiVersion: DECISIONS_API_VERSION });
      if (!decisionsAi) continue;
      try {
        const payload = buildAudioRubricRequest(checked.value);
        const result = await callDecisionsWithTimeout(decisionsAi, payload);
        const parsed = parseAudioRubricAnswers(result, {
          initiationFocus: checked.value.initiationFocus,
        });
        tracker.setPreferredKeyIndex(idx);
        try {
          wsCtx?.recordQuotaUsage?.({
            kind: 'decisions_audio',
            model: DECISIONS_MODEL,
            tokensEst: parsed.usage?.inputTokens ?? 350,
          });
        } catch {}
        return res.json({
          ...parsed,
          title: checked.value.title,
          onsetDelaySec: checked.value.onsetDelaySec,
          durationSec: checked.value.durationSec,
        });
      } catch (err: unknown) {
        lastErr = err;
        if (pos + 1 < orderedKeys.length && shouldRotateGeminiKey(err)) {
          tracker.setPreferredKeyIndex(orderedKeys[pos + 1].idx);
          continue;
        }
        break;
      }
    }

    return handleDecisionApiError(res, lastErr);
  });

  app.post('/api/decisions/score-blitz', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const checked = validateBlitzPayload(req.body);
    if (!checked.ok) {
      return res.status(checked.status).json({ error: checked.error });
    }

    const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quota.allowed) {
      return res.status(quota.status || 429).json({ error: quota.message, code: quota.code, quota: quota.verdict });
    }
    const keys = quota.keys;
    const tracker = ctx.getCooldownTrackerForWorkspace(tenant.workspaceId);
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;

    const orderedKeys = ctx.getOrderedKeyEntries(keys, 0, tracker);
    let lastErr: unknown = null;
    for (let pos = 0; pos < orderedKeys.length; pos++) {
      const { idx, apiKey } = orderedKeys[pos];
      const decisionsAi = await ctx.getServerAiClient({ slotIndex: idx, apiKey, apiVersion: DECISIONS_API_VERSION });
      if (!decisionsAi) continue;
      try {
        const clipResults = await Promise.all(
          checked.value.clips.map(async (clip, index) => {
            const payload = buildAudioRubricRequest(clip);
            const result = await callDecisionsWithTimeout(decisionsAi, payload);
            const parsed = parseAudioRubricAnswers(result, {
              initiationFocus: clip.initiationFocus,
            });
            return {
              index: index + 1,
              title: clip.title,
              prompt: clip.prompt,
              onsetDelaySec: clip.onsetDelaySec,
              durationSec: clip.durationSec,
              ...parsed,
            };
          })
        );

        tracker.setPreferredKeyIndex(idx);
        try {
          const totalInputTokens = clipResults.reduce(
            (sum, item) => sum + (item.usage?.inputTokens ?? 350),
            0
          );
          wsCtx?.recordQuotaUsage?.({
            kind: 'decisions_blitz',
            model: DECISIONS_MODEL,
            tokensEst: totalInputTokens,
          });
        } catch {}
        const avgScore5 = Number(
          (clipResults.reduce((sum, item) => sum + item.overallScore5, 0) / clipResults.length).toFixed(2)
        );

        return res.json({
          model: DECISIONS_MODEL,
          clipCount: clipResults.length,
          averageScore5: avgScore5,
          recommendedLogScore: Math.max(1, Math.min(5, Math.round(avgScore5))),
          clips: clipResults,
        });
      } catch (err: unknown) {
        lastErr = err;
        if (pos + 1 < orderedKeys.length && shouldRotateGeminiKey(err)) {
          tracker.setPreferredKeyIndex(orderedKeys[pos + 1].idx);
          continue;
        }
        break;
      }
    }

    return handleDecisionApiError(res, lastErr);
  });

  app.post('/api/audio/audit', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const checked = validateSingleAudioPayload(req.body);
    if (!checked.ok) {
      return res.status(checked.status).json({ error: checked.error });
    }

    const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quota.allowed) {
      return res.status(quota.status || 429).json({ error: quota.message, code: quota.code, quota: quota.verdict });
    }
    const keys = quota.keys;
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;
    const audioPack = await ctx.resolveRequestDomainPackAsync(req, req.body || {}, tenant.workspaceId);
    const audioPrefix = audioPack?.capabilities?.audioPromptPrefix || `${audioPack?.name || 'Workspace'} Coach`;

    const { prompt, audioB64, mimeType, onsetDelaySec } = checked.value;
    const evalPrompt = `As a ${audioPrefix}, evaluate this spoken response for: "${prompt}". Measured start delay: ${onsetDelaySec ?? 'unknown'}s. Give crisp feedback on: (1) Hesitation/fillers in first 5s, (2) Content & structure, (3) One sharper 2-sentence model opener.`;

    const outcome = await ctx.runGenerateContentCascade({
      keys,
      workspaceId: tenant.workspaceId,
      contents: [
        {
          role: 'user',
          parts: [
            { text: evalPrompt },
            { inlineData: { mimeType, data: audioB64 } },
          ],
        },
      ],
      requestedLevel: 'HIGH',
      res,
    });

    if (outcome.aborted) return undefined;
    if (!outcome.ok) {
      const errMsg = formatGeminiError(outcome.error, 'Audio audit failed');
      const { code } = unwrapGeminiError(outcome.error);
      const status = outcome.error?.status || (code >= 400 && code < 600 ? code : 502);
      return res.status(status).json({ error: errMsg });
    }

    try {
      wsCtx?.recordQuotaUsage?.({
        kind: 'audio_audit',
        model: outcome.model,
        tokensEst: Math.max(250, Math.round(String(outcome.text || '').length / 4)),
      });
    } catch {}
    return res.json({
      feedback: outcome.text,
      model: outcome.model,
      thinkingLevel: outcome.thinkingLevel,
    });
  });

  app.post('/api/audio/blitz-audit', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const checked = validateBlitzPayload(req.body);
    if (!checked.ok) {
      return res.status(checked.status).json({ error: checked.error });
    }

    const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quota.allowed) {
      return res.status(quota.status || 429).json({ error: quota.message, code: quota.code, quota: quota.verdict });
    }
    const keys = quota.keys;
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;
    const audioPack = await ctx.resolveRequestDomainPackAsync(req, req.body || {}, tenant.workspaceId);
    const audioPrefix = audioPack?.capabilities?.audioPromptPrefix || `${audioPack?.name || 'Workspace'} Panelist`;

    const parts: ContentPart[] = [
      {
        text:
          `You are a ${audioPrefix} auditing a Rapid-Fire Q&A Blitz. For each numbered question + audio clip, score Fluency/Onset, Domain/Logical sharpness, and give 1 sharper 2-sentence model reply:\n` +
          checked.value.clips
            .map((n, i) => `Q${i + 1}: ${n.prompt} (Onset: ${n.onsetDelaySec ?? '-'}s, Dur: ${n.durationSec ?? '-'}s)`)
            .join('\n'),
      },
    ];
    for (const clip of checked.value.clips) {
      parts.push({ inlineData: { mimeType: clip.mimeType, data: clip.audioB64 } });
    }

    const outcome = await ctx.runGenerateContentCascade({
      keys,
      workspaceId: tenant.workspaceId,
      contents: [{ role: 'user', parts }],
      requestedLevel: 'HIGH',
      res,
    });

    if (outcome.aborted) return undefined;
    if (!outcome.ok) {
      const errMsg = formatGeminiError(outcome.error, 'Blitz audit failed');
      const { code } = unwrapGeminiError(outcome.error);
      const status = outcome.error?.status || (code >= 400 && code < 600 ? code : 502);
      return res.status(status).json({ error: errMsg });
    }

    try {
      wsCtx?.recordQuotaUsage?.({
        kind: 'audio_blitz',
        model: outcome.model,
        tokensEst: Math.max(400, Math.round(String(outcome.text || '').length / 4)),
      });
    } catch {}
    return res.json({
      feedback: outcome.text,
      model: outcome.model,
      thinkingLevel: outcome.thinkingLevel,
    });
  });

  app.post('/api/audio/lite-4g', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const quota = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quota.allowed) {
      return res.status(quota.status || 429).json({ error: quota.message, code: quota.code, quota: quota.verdict });
    }
    const keys = quota.keys;
    const tracker = ctx.getCooldownTrackerForWorkspace(tenant.workspaceId);
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(tenant.workspaceId) || ctx.localEdge;

    const body = req.body || {};
    const scenarioPrompt = String(body.scenarioPrompt || '').trim().slice(0, 1200);
    if (!scenarioPrompt) {
      return res.status(400).json({ error: 'scenarioPrompt string is required' });
    }

    const rawHistory = Array.isArray(body.history) ? body.history.slice(-8) : [];
    const contents: Array<{ role: string; parts: ContentPart[] }> = [];
    for (const turn of rawHistory) {
      const role = turn?.role === 'model' ? 'model' : 'user';
      const rawParts = Array.isArray(turn?.parts) ? turn.parts.slice(0, 4) : [];
      const safeParts: ContentPart[] = [];
      for (const p of rawParts) {
        if (typeof p?.text === 'string' && p.text.trim()) {
          safeParts.push({ text: p.text.slice(0, 8000) });
        } else if (p?.inlineData && typeof p.inlineData.data === 'string') {
          const mimeType = normalizeAudioMimeType(p.inlineData.mimeType || 'audio/webm');
          const b64 = String(p.inlineData.data || '').replace(/\s+/g, '');
          if (!mimeType || b64.length < 16 || b64.length > 8 * 1024 * 1024 || !/^[A-Za-z0-9+/=_-]+$/.test(b64)) {
            return res.status(400).json({ error: 'Invalid audio attachment in history.' });
          }
          safeParts.push({ inlineData: { mimeType, data: b64 } });
        }
      }
      if (safeParts.length) {
        contents.push({ role, parts: safeParts });
      }
    }
    while (contents.length && contents[0].role === 'model') contents.shift();
    while (contents.length && contents[contents.length - 1].role === 'model') contents.pop();
    if (!contents.length) {
      return res.status(400).json({ error: 'At least one user turn is required.' });
    }

    const audioPack = await ctx.resolveRequestDomainPackAsync(req, req.body || {}, tenant.workspaceId);
    const audioPrefix = audioPack?.capabilities?.audioPromptPrefix || `${audioPack?.name || 'Workspace'} Coach`;
    const systemInstruction = `You are a sharp ${audioPrefix}. Active topic: ${scenarioPrompt}. Give 1 brief reaction on clarity/logic + immediately ask 1 crisp rapid-fire follow-up question (MAX 40 words total, plain conversational text).`;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    let aborted = false;
    let activeAttemptController: AbortController | null = null;
    res.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
        activeAttemptController?.abort(new Error('Client disconnected'));
      }
    });

    const keepaliveTimer = setInterval(() => {
      if (!aborted && !res.writableEnded) {
        try {
          res.write(': keepalive\n\n');
        } catch {}
      }
    }, 4000);

    const primaryModel = 'gemini-3.5-flash-lite';
    const fallbackModels = ['gemini-3.6-flash', DEFAULT_PRIMARY_TEXT_MODEL, 'gemini-3.1-flash-lite'];
    const attempts = buildTextModelAttemptSequence({
      keys,
      workerOffset: 0,
      preferredKeyIndex: tracker.getPreferredKeyIndex(),
      primaryModel,
      fallbackModels,
      skippedModels: tracker.getSkippedModels(),
      cooldownPairs: tracker.getCooldownPairs(),
      disabledKeys: tracker.getDisabledKeySet(keys),
    } as Parameters<typeof buildTextModelAttemptSequence>[0]);
    const requestDisabledKeys = new Set<number>();
    let lastErr: unknown = null;
    let completed = false;
    let usedModel = primaryModel;
    let usedThinkingLevel = 'MINIMAL';

    try {
      for (let pos = 0; pos < attempts.length; pos++) {
        if (aborted) break;
        const step = attempts[pos];
        if (requestDisabledKeys.has(step.idx)) continue;
        if (step.delayMs > 0) {
          await sleepWithAbort(step.delayMs, () => aborted);
          if (aborted) break;
        }

        const ai = await ctx.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey });
        if (!ai) continue;

        const effectiveLevelKey = resolveThinkingLevelForModel('MINIMAL', step.model) as keyof typeof THINKING_LEVEL_MAP;
        const effectiveThinkingLevel = THINKING_LEVEL_MAP[effectiveLevelKey] || ThinkingLevel.MINIMAL;
        const attemptController = new AbortController();
        activeAttemptController = attemptController;
        let timedOut = false;
        let attemptTimer = setTimeout(() => {
          timedOut = true;
          attemptController.abort(new Error('Gemini 4G Lite request timed out'));
        }, 18000);

        const bumpStreamTimer = () => {
          clearTimeout(attemptTimer);
          attemptTimer = setTimeout(() => {
            timedOut = true;
            attemptController.abort(new Error('Gemini 4G Lite stream stalled'));
          }, 18000);
        };

        let sentAnyChunk = false;
        const runStreamWithClient = async (client: StreamingGeminiClientLike) => {
          const stream = await client.models.generateContentStream({
            model: step.model,
            contents,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
              abortSignal: attemptController.signal,
            },
          });
          for await (const chunk of iterateStreamWithAbort(stream, attemptController.signal)) {
            if (aborted) break;
            bumpStreamTimer();
            const text = chunk?.text;
            if (text) {
              sentAnyChunk = true;
              res.write(`data: ${JSON.stringify({ chunk: text })}\n\n`);
            }
          }
        };

        try {
          try {
            await runStreamWithClient(ai);
          } catch (primaryErr: unknown) {
            const { code: primaryCode } = unwrapGeminiError(primaryErr);
            const canFallbackVertex =
              !aborted &&
              !sentAnyChunk &&
              !timedOut &&
              isVertexExpressKey(step.apiKey) &&
              [400, 401, 403, 404].includes(primaryCode);
            if (!canFallbackVertex) throw primaryErr;
            const vertexAi = await ctx.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey, useVertex: true });
            if (!vertexAi) throw primaryErr;
            try {
              await runStreamWithClient(vertexAi);
            } catch (vertexErr: unknown) {
              throw isKeyAuthOrDisabledError(vertexErr) ? primaryErr : vertexErr;
            }
          }
          clearTimeout(attemptTimer);
          if (!sentAnyChunk) {
            throw new Error('Empty 4G Lite stream response.');
          }
          tracker.markSuccess(step.idx);
          usedModel = step.model;
          usedThinkingLevel = effectiveLevelKey;
          completed = true;
          break;
        } catch (err: unknown) {
          clearTimeout(attemptTimer);
          const finalErr = timedOut
            ? Object.assign(new Error(`Gemini (${step.model}) timed out under high demand`), { name: 'TimeoutError', status: 504 })
            : err;
          lastErr = finalErr;
          if (aborted || sentAnyChunk) break;

          if (isModelUnavailableError(finalErr)) {
            tracker.markModelUnavailable(step.model);
          } else if (isKeyAuthOrDisabledError(finalErr)) {
            tracker.markKeyDisabled(step.idx);
            requestDisabledKeys.add(step.idx);
          } else if (step.isFallbackModel && isModelWideOverloadError(finalErr)) {
            tracker.markFallbackOverloaded(step.model);
          } else if (!isModelWideOverloadError(finalErr) && shouldRotateGeminiKey(finalErr)) {
            tracker.markPairCooldown(step.model, step.idx);
          }

          const nextPos = findNextCascadeIndex(attempts, pos, finalErr, requestDisabledKeys);
          if (nextPos === -1) break;
          tracker.setPreferredKeyIndex(attempts[nextPos].idx);
          pos = nextPos - 1;
        } finally {
          clearTimeout(attemptTimer);
          if (activeAttemptController === attemptController) {
            activeAttemptController = null;
          }
        }
      }
    } finally {
      clearInterval(keepaliveTimer);
    }

    if (!aborted) {
      if (completed) {
        try {
          wsCtx?.recordQuotaUsage?.({ kind: 'lite_4g', model: usedModel, tokensEst: 180 });
        } catch {}
        res.write(`data: ${JSON.stringify({ meta: { model: usedModel, thinkingLevel: usedThinkingLevel } })}\n\n`);
        res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      } else {
        res.write(`data: ${JSON.stringify({ error: formatGeminiError(lastErr, '4G Lite request failed') })}\n\n`);
      }
      res.end();
    }
    return undefined;
  });
}
