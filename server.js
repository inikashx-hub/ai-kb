import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  buildAudioRubricRequest,
  parseAudioRubricAnswers,
  validateBlitzPayload,
  validateSingleAudioPayload,
} from './lib/decisions.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

function createDecisionsClient() {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function handleDecisionApiError(res, err) {
  const rawStatus = Number(err?.status || err?.statusCode || err?.code);
  const status =
    Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 600
      ? rawStatus
      : 502;
  const message =
    err?.message && typeof err.message === 'string'
      ? err.message
      : 'Decisions API request failed.';
  console.error(`[decisions-api] HTTP ${status}: ${message}`);
  res.status(status).json({ error: message });
}

app.use(express.json({ limit: '28mb' }));

app.post('/api/decisions/score-audio', async (req, res) => {
  const checked = validateSingleAudioPayload(req.body);
  if (!checked.ok) {
    return res.status(checked.status).json({ error: checked.error });
  }

  const decisionsAi = createDecisionsClient();
  if (!decisionsAi) {
    return res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY in server environment secrets to score audio with Gemini Decision 1.',
    });
  }

  try {
    const payload = buildAudioRubricRequest(checked.value);
    const result = await decisionsAi.decisions.create(payload);
    const parsed = parseAudioRubricAnswers(result, {
      initiationFocus: checked.value.initiationFocus,
    });
    return res.json({
      ...parsed,
      title: checked.value.title,
      onsetDelaySec: checked.value.onsetDelaySec,
      durationSec: checked.value.durationSec,
    });
  } catch (err) {
    return handleDecisionApiError(res, err);
  }
});

app.post('/api/decisions/score-blitz', async (req, res) => {
  const checked = validateBlitzPayload(req.body);
  if (!checked.ok) {
    return res.status(checked.status).json({ error: checked.error });
  }

  const decisionsAi = createDecisionsClient();
  if (!decisionsAi) {
    return res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY in server environment secrets to score blitz clips with Gemini Decision 1.',
    });
  }

  try {
    const clipResults = await Promise.all(
      checked.value.clips.map(async (clip, index) => {
        const payload = buildAudioRubricRequest(clip);
        const result = await decisionsAi.decisions.create(payload);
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

    const avgScore5 = Number(
      (
        clipResults.reduce((sum, item) => sum + item.overallScore5, 0) /
        clipResults.length
      ).toFixed(2)
    );

    return res.json({
      model: 'gemini-decision-1',
      clipCount: clipResults.length,
      averageScore5: avgScore5,
      recommendedLogScore: Math.max(1, Math.min(5, Math.round(avgScore5))),
      clips: clipResults,
    });
  } catch (err) {
    return handleDecisionApiError(res, err);
  }
});

app.use(
  express.static(__dirname, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.md') || filePath.endsWith('.txt')) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      }
    },
  })
);

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`AI KB server listening at http://${HOST}:${PORT}`);
});
